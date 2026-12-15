"""Extract the cache-testbench hierarchy and canvas interfaces from Yosys RTLIL bits."""

import argparse
from collections import defaultdict
import json
from pathlib import Path
import re
import tempfile

import tool_process

from capture_wide import REVISIONS
from wide_issue_layout import floorplan, focused_layout

CORE = "top.u_core"
MEMORY = {
    "ibus_router": "irouter",
    "dbus_router": "drouter",
    "icache": "icache",
    "dcache": "dcache",
    "axi_arbiter": "arbiter",
}
LABEL = {
    "irouter": "I-Bus Router",
    "drouter": "D-Bus Router",
    "icache": "I-Cache",
    "dcache": "D-Cache",
    "arbiter": "AXI Arbiter",
    "fault_ctrl": "Fault Ctrl",
    "ifu": "IFU",
    "dispatch": "Dispatch",
    "scoreboard": "Scoreboard",
    "regfile": "Regfile",
    "axi": "External AXI",
    "system": "System pins",
    "redirect": "Redirect select",
    "writeback": "Writeback",
}


def elaborate(rtl, lanes, work):
    params = {
        "ICACHE_KB": 4,
        "DCACHE_KB": 4,
        "ICACHE_LINE_BYTES": 32,
        "DCACHE_LINE_BYTES": 32,
        "SIM_HALT": 1,
        "EBREAK_HALT": 0,
        "AXI_DATA_WIDTH": lanes * 32,
        "ITCM_BASE_ADDR": 0x04000000,
        "DTCM_BASE_ADDR": 0x04010000,
        "DCACHE_BASE": 0x80000000,
        "DCACHE_MASK": 0x80000000,
    }
    params.update({"TCM_ADDR_WIDTH": 2} if lanes == 2 else {"ITCM_ADDR_WIDTH": 3, "DTCM_ADDR_WIDTH": 2})
    files = " ".join(f'"{f}"' for f in sorted((rtl / "rtl").rglob("*.v")))
    options = " ".join(f"-set {k} {v}" for k, v in params.items())
    (work / "structure.ys").write_text(
        f"read_verilog -sv -I{rtl}/rtl/core {files}\n"
        f"chparam {options} top\nhierarchy -check -top top\nproc\nwrite_json structure.json\n"
    )
    tool_process.run(["yosys", "-Q", "-q", "structure.ys"], timeout=900, cwd=work, check=True)
    return json.loads((work / "structure.json").read_text())["modules"]


def location(attrs):
    src = attrs["src"].split("|")[0].replace("\\", "/")
    m = re.search(r"(rtl/[^:]+):(\d+)\.", src)
    return dict(file=m[1], sourceLine=int(m[2]))


def build(modules, lanes):
    top = modules["top"]
    core = modules[top["cells"]["u_core"]["type"]]
    enclosing = {"top": top, CORE: core}
    nodes, pins, drivers, sinks, deps = {}, {}, defaultdict(set), [], defaultdict(set)
    aliases = {}
    for name, port in core["ports"].items():
        for inside, outside in zip(
            port["bits"], top["cells"]["u_core"]["connections"][name], strict=True
        ):
            aliases[CORE, inside] = ("top", outside)

    def bit(scope, b):
        return aliases.get((scope, b), (scope, b))

    def node(key, scope, attrs, kind, symbol=None):
        label = LABEL.get(key, key.upper())
        nodes[key] = dict(label=label, kind=kind, rtlPath=scope, pins=[], **location(attrs))
        if symbol:
            nodes[key]["symbol"] = symbol
        pins[key] = []

    def pin(key, scope, name, direction, wires, attrs):
        path = nodes[key]["rtlPath"] + "." + name
        nodes[key]["pins"].append(path)
        pins[key].append([name, direction, path])
        nodes[key].setdefault("portInfo", {})[name] = dict(width=len(wires), **location(attrs))
        bits = [bit(scope, i) for i in wires if isinstance(i, int)]
        if direction == "out":
            for i in bits:
                drivers[i].add((key, path))
        else:
            sinks.append((key, path, bits))

    for scope, module in enclosing.items():
        for inst, cell in module["cells"].items():
            celltype, conn = cell["type"], cell["connections"]
            if celltype not in modules:
                # Only follow combinational logic. A clocked boundary is not a wire.
                if "ff" in celltype or "latch" in celltype or "Y" not in conn:
                    continue
                for off, y in enumerate(conn["Y"]):
                    for port, wires in conn.items():
                        if port == "Y":
                            continue
                        if celltype in {"$mux", "$and", "$or", "$xor", "$not"} and port in {"A", "B"}:
                            wires = wires[off : off + 1]
                        deps[bit(scope, y)].update(bit(scope, i) for i in wires if isinstance(i, int))
                continue
            child = modules[celltype]
            symbol = child["attributes"].get("hdlname", celltype)
            if scope == "top" and symbol not in MEMORY:
                continue
            key = MEMORY.get(symbol, symbol)
            if symbol == "alu":
                lane = int(re.search(r"\[(\d+)\]", inst)[1]) if lanes == 4 else int(inst == "u_alu1")
                key = f"alu{lane}"
            node(
                key,
                f"{scope}.{inst}",
                child["attributes"],
                "memory" if scope == "top" else "unit",
                symbol,
            )
            nodes[key]["instanceSource"] = location(cell["attributes"])
            for name, port in child["ports"].items():
                if name not in {"clk", "rst"}:
                    pin(
                        key,
                        scope,
                        name,
                        "out" if port["direction"] == "output" else "in",
                        conn[name],
                        child["netnames"][name]["attributes"],
                    )
    for key in ("axi", "system"):
        node(key, "top", top["attributes"], "interface")
    for name, port in top["ports"].items():
        if name.startswith(("axi_", "irq_")) or name == "halted":
            pin(
                "axi" if name.startswith("axi_") else "system",
                "top",
                name,
                "out" if port["direction"] == "input" else "in",
                port["bits"],
                top["netnames"][name]["attributes"],
            )

    cut_drivers = defaultdict(set)
    for key, names in {
        "redirect": ["ifu_redirect_pc", "ifu_redirect_valid"],
        "writeback": ["wb_valid", "wb_addr", "wb_data", "score_clear_mask", "retire_cnt"],
    }.items():
        node(key, CORE, core["netnames"][names[0]]["attributes"], "local")
        for name in names:
            wires = core["netnames"][name]["bits"]
            pin(key, CORE, name, "in", wires, core["netnames"][name]["attributes"])
            for i in wires:
                if isinstance(i, int):
                    cut_drivers[bit(CORE, i)].add((key, CORE + "." + name))

    bindings = defaultdict(set)
    for target, sink, todo in sinks:
        todo = list(todo)
        seen = set()
        while todo:
            i = todo.pop()
            if i in seen:
                continue
            seen.add(i)
            cuts = cut_drivers.get(i, ())
            source = cuts if cuts and target not in {"redirect", "writeback"} else drivers.get(i, ())
            if source:
                for unit, origin in source:
                    if unit != target:
                        bindings[unit, target].add((origin, sink))
            else:
                todo.extend(deps.get(i, ()))
    nodes["writeback"]["sub"] = f"{lanes+2} write ports"
    nodes["regfile"]["sub"] = f"{lanes*2}R / {lanes+2}W"
    for key, sub in {
        "icache": "4 KiB · 2-way", "dcache": "4 KiB · 2-way", "ifu": f"{4*lanes} B / fetch",
        "dispatch": f"{lanes}× decode / issue", "bru": "branch", "csr": "machine CSRs",
        "mlu": "multiply", "dvu": "divide", "lsu": "load / store", "fault_ctrl": "trap capture / delivery",
    }.items():
        nodes[key]["sub"] = sub
    layout, links = floorplan(lanes, nodes, bindings)
    topology = dict(
        revision=REVISIONS[lanes],
        lanes=lanes,
        aluCount=lanes,
        rfReadPorts=2 * lanes,
        rfWritePorts=lanes + 2,
        axiDataWidth=32 * lanes,
        nodes=nodes,
        links=links,
        pins=pins,
    )
    return {
        "topology": topology,
        "pipeline": layout,
        **{view: focused_layout(view, layout, links) for view in ("control", "retirement")},
    }


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--rtl", type=Path, required=True)
    p.add_argument("--output", type=Path, required=True)
    args = p.parse_args()
    revision = tool_process.check_output(["git", "-C", args.rtl, "rev-parse", "HEAD"], timeout=30, text=True).strip()
    lanes = next(n for n, sha in REVISIONS.items() if sha == revision)
    if tool_process.check_output(["git", "-C", args.rtl, "status", "--porcelain", "--", "rtl"], timeout=30):
        raise ValueError("Modified RTL sources")
    with tempfile.TemporaryDirectory() as tmp:
        assets = build(elaborate(args.rtl.resolve(), lanes, Path(tmp)), lanes)
    args.output.mkdir(exist_ok=True, parents=True)
    for name, asset in assets.items():
        (args.output / (name + ".json")).write_text(
            json.dumps(asset, ensure_ascii=False, indent=1) + "\n"
        )
