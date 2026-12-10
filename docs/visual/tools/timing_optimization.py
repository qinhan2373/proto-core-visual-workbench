"""Resolve hierarchical OpenROAD writer aliases against the actual routed OpenDB pins."""

from collections import Counter
import json
import re

from build_single_timing import sha
from single_timing_report import Netlist, sta_name


def escape_ports(text):
    # Resizer introduces scalar ports named e.g. \\csr_addr[10] . The writer
    # escapes the declaration but sometimes emits a bus select at its uses.
    def module(match):
        body = match[0]
        scalars = set(re.findall(r"^\s*(?:input|output|wire)\s+\\(\S+\[\d+\])\s+;", body, re.M))

        def escape(m):
            name = m[0].lstrip("\\").replace(" ", "")
            return "\\" + name + " " if name in scalars else m[0]
        body = re.sub(r"\\\S+ +\[\d+\]|(?<![\w\\])\w+\[\d+\]", escape, body) if scalars else body
        # A rebuffered duplicate output bit can retain its old child port
        # connection in addition to the explicit new driver assignment.
        # Keep that pre-buffer port internal. The OpenDB bijection below
        # rejects any split, short or missing terminal, including top I/O.
        if body.startswith("module top "):
            for lhs in re.findall(r"^ assign (\w+\[\d+\]) = \\\S+\[\d+\]\d+ ;", body, re.M):
                temp = "prebuffer_" + lhs.replace("[", "_").replace("]", "")
                body = re.sub(" " + re.escape(lhs) + "(?=[,}])", " " + temp, body)
                body = body.replace("endmodule", f"wire {temp};\nendmodule")
        return body
    return re.sub(r"(?ms)^module .*?^endmodule", module, text)


def electrical_aliases(n, table):
    """Reconcile OpenDB flat nets and Verilog hierarchy by pin membership, never by name similarity."""
    native = {}
    for line in table.read_text().splitlines():
        inst, pin, net = sta_name(line).split()
        native[inst, pin] = net
    by_bit, by_net = {}, {}

    def match(inst, pin, scope, bits):
        for i, bit in enumerate(bits):
            key = inst, pin + (f"[{i}]" if len(bits) > 1 else "")
            root = n.root((scope, bit))
            net = native.pop(key)
            if not isinstance(bit, int) or by_bit.setdefault(root, net) != net or by_net.setdefault(net, root) != root:
                raise ValueError(f"OpenDB / Verilog conflict at {key}: {net} {root} {by_bit.get(root)}")

    for inst, (scope, cell) in n.leaves.items():
        for pin, bits in cell["connections"].items():
            match(inst, pin, scope, bits)
    for pin, port in n.scopes[""]["ports"].items():
        match("-", pin, "", port["bits"])
    if native:
        raise ValueError(f"Unmapped OpenDB pin: {next(iter(native))}")
    # For renamed/resized nets, use OpenSTA's first alias in lexical
    # order at the highest connected scope, including native netNNN names.
    logical, choices = {}, {}
    for bit, labels in n.names.items():
        root = n.root(bit)
        for name, idx, _ in labels:
            key = bit[0] + name
            if idx is None:
                logical[key + "[0]"] = root
            name = key if idx is None else f"{key}[{idx}]"
            logical[name] = root
            # The union-find representative need not be in the highest scope.
            candidate = (bit[0].count("/"), name)
            choices[root] = min(candidate, choices.get(root, candidate))
    aliases = {}
    for net, root in by_net.items():
        if logical.get(net) != root or re.fullmatch(r"(?:.*/)?net\d+", net):
            if root in choices and net != choices[root][1]:
                aliases[net] = choices[root][1]
    return aliases


def align_spef(text, aliases):
    # Only change identifiers in *NAME_MAP. No RC, connection or net indices change.
    header, body = text.split("\n*PORTS", 1)

    def name(match):
        old = match[2].replace("\\", "")
        if old not in aliases:
            return match[0]
        new = re.sub(r"([.\[\]])", r"\\\1", aliases[old])
        return match[1] + re.sub(r"\\\[(\d+)\\\]$", r"[\1]", new)
    return re.sub(r"^(\*\d+ )(\S+)$", name, header, flags=re.M) + "\n*PORTS" + body


def mapped(path):
    return Netlist(json.loads(path.read_bytes())["modules"], "top")


def align(build):
    aliases = electrical_aliases(mapped(build / "top_routed.json"), build / "native.tsv")
    raw = (build / "extracted.spef").read_text()
    (build / "top.spef").write_text(align_spef(raw, aliases))
    (build / "aliases.json").write_text(json.dumps(aliases, sort_keys=True, indent=2) + "\n")


# Count BUFs separately from hold delay cells. Count leaf sinks once across
# hierarchical aliases, and each output pad as one load. CLK has no CTS.
BUFFER = re.compile(r"^(?:CLK)?BUFX")
DELAY = re.compile(r"^DLY\d+X")
DRIVE = re.compile(r"X(\d+(?:P\d+)?)H7L$")


def audit_cells(n):
    loads, cells, drives = Counter(), Counter(), Counter()
    drivers = {}
    for inst, (scope, cell) in n.leaves.items():
        kind = cell["type"]
        if not kind.startswith("ics55_ecos_sram_"):
            cells[kind] += 1
            strength = DRIVE.search(kind)
            if strength:
                drives[strength[1]] += 1
        for pin, bits in cell["connections"].items():
            for i, bit in enumerate(bits):
                key = n.root((scope, bit))
                if cell["port_directions"][pin] == "input":
                    loads[key] += 1
                else:
                    drivers[key] = (inst + "/" + pin + (f"[{i}]" if len(bits) > 1 else ""), kind)
    for name, port in n.scopes[""]["ports"].items():
        for i, bit in enumerate(port["bits"]):
            key = n.root(("", bit))
            if port["direction"] == "output":
                loads[key] += 1
            else:
                drivers[key] = (name + (f"[{i}]" if len(port["bits"]) > 1 else ""), "input")
    (clk,) = n.scopes[""]["ports"]["clk"]["bits"]
    clock = loads.pop(n.root(("", clk)))
    worst = max(loads, key=loads.get)
    pin, driver = drivers[worst]
    return dict(standard_cells=sum(cells.values()), drive_strengths=dict(sorted(drives.items())),
                buffers=sum(v for k, v in cells.items() if BUFFER.match(k)),
                delay_cells=sum(v for k, v in cells.items() if DELAY.match(k)),
                max_fanout=loads[worst], driver_pin=pin, driver_cell=driver, clock_loads=clock,
                over_32=sum(v > 32 for v in loads.values()))


def logical_connections(n):
    """Compare all named functional loads after contracting only BUF/delay chains."""
    sources, buffers, sinks = {}, {}, {}
    for pin, port in n.scopes[""]["ports"].items():
        for i, bit in enumerate(port["bits"]):
            root = n.root(("", bit))
            if port["direction"] == "input":
                sources[root] = ("", pin, i)
            else:
                sinks["", pin, i] = root
    for inst, (scope, cell) in n.leaves.items():
        kind = cell["type"]
        if BUFFER.match(kind) or DELAY.match(kind):
            pins = cell["connections"]
            a, y = (n.root((scope, pins[p][0])) for p in ("A", "Y"))
            buffers[y] = a
            continue
        for pin, bits in cell["connections"].items():
            for i, bit in enumerate(bits):
                root = n.root((scope, bit))
                if cell["port_directions"][pin] == "input":
                    sinks[inst, pin, i] = root
                else:
                    sources[root] = inst, pin, i
    for key, root in sinks.items():
        seen = set()
        while root in buffers:
            if root in seen:
                raise ValueError(f"Buffer loop reaching {key}")
            seen.add(root)
            root = buffers[root]
        sinks[key] = sources[root]
    return sinks


def compare_cells(original, routed):
    # No combinational substitutions or cloning are enabled. Original flops
    # and macro instances must survive intact, even when drive strength changes.
    def is_buffer(kind):
        return BUFFER.match(kind) or DELAY.match(kind)
    added = removed = resized = 0
    for inst, (_, cell) in original.leaves.items():
        kind = cell["type"]
        if inst not in routed.leaves:
            if not is_buffer(kind):
                raise ValueError(f"Missing routed instance: {inst} ({kind})")
            removed += 1
            continue
        after = routed.leaves[inst][1]["type"]
        if kind != after:
            if DRIVE.sub("", kind) != DRIVE.sub("", after):
                raise ValueError(f"Changed logical cell: {inst} {kind} -> {after}")
            resized += 1
    for inst in routed.leaves.keys() - original.leaves.keys():
        if not is_buffer(routed.leaves[inst][1]["type"]):
            raise ValueError(f"Unexpected physical cell: {inst}")
        added += 1
    logical = logical_connections(original)
    if logical != logical_connections(routed):
        raise ValueError("Physical repair changed functional driver/load relationships")
    return dict(resized=resized, inserted=added, removed=removed, verified_loads=len(logical))


def optimization(build, synth, routed):
    log = (build / "yosys.log").read_text()
    for step in ["buffer", "upsize -D 5000", "dnsize -D 5000"]:
        if "ABC: + " + step not in log:
            raise ValueError(f"Missing ABC pass: {step}")
    control = (build / "baseline/map.ys").read_text()
    if control != (build / "map.ys").read_text().replace(" -constr abc.constr", ""):
        raise ValueError("Inconsistent ABC control build")
    ref = audit_cells(mapped(build / "baseline/top.json"))
    ref.update(netlist_sha256=sha(build / "baseline/top.v"), yosys_json_sha256=sha(build / "baseline/top.json"))
    result = dict(baseline=ref, synth=audit_cells(synth), abc_constraints_sha256=sha(build / "abc.constr"),
                  abc_constraints=(build / "abc.constr").read_text().strip().splitlines(),
                  abc_passes=["buffer", "upsize", "dnsize"], yosys_log_sha256=sha(build / "yosys.log"))
    if routed:
        log = (build / "route.log").read_text()
        if "Repair move sequence:" not in log or "hold violations" not in log:
            raise ValueError("Missing OpenROAD setup or hold repair evidence")
        result.update(routed=audit_cells(routed), repair=compare_cells(synth, routed),
                      physical_passes=["repair_design", "repair_timing -setup", "repair_timing -hold"])
    return result
