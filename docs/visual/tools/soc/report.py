"""Export auditable paths, not schematic guesses. Times in ns, areas in µm²."""
from collections import Counter, defaultdict
from functools import lru_cache
import json
from pathlib import Path
import re
import subprocess

from build_soc import (CORNERS, HERE, IPS, MACROS, MAIN_RAM, PARAMS, SOC_REV, TOP,
                       cache, libraries, macro_files, save, sha, sources)
import tool_process
from rules import audit, explain, IO, CONSTANT, classify
from single_timing_report import Netlist, sta_name
from timing_optimization import audit_cells, BUFFER


def liberty(a):
    cells = {}
    for lib in libraries(a, TOP, "ss"):
        text = lib.read_text()
        if lib == libraries(a, TOP, "ss")[0]:
            assert re.search(r"capacitive_load_unit\s*\(\s*1\s*,\s*pf\s*\)", text, re.I)
        chunks = re.split(r'^\s*cell\s*\(\s*"?(\w+)"?\s*\)\s*{', text, flags=re.M)
        for name, body in zip(chunks[1::2], chunks[2::2]):
            area = re.search(r"^\s*area\s*:\s*([\d.]+)", body, re.M)
            if area:
                group = "macro" if name in MACROS else "sequential" if re.search(
                    r"^\s*(ff|latch)\s*\(", body, re.M) else "combinational"
                cells[name] = (group, float(area[1]))
            if name == "BUFX4H7L":
                assert re.search(r'pin\s*\(\s*"?Y"?\s*\)', body)
    return cells


def statistics(n, cells):
    stats = audit_cells(n)
    areas = dict(combinational=0, sequential=0, macro=0)
    macros, levels = {}, defaultdict(Counter)
    for inst, (_, cell) in n.leaves.items():
        name = cell["type"]
        group, area = cells[name]
        areas[group] += area
        levels[inst.split("/")[0] if "/" in inst else "local"][group] += 1
        if group == "macro":
            macros[inst] = name
        if group == "sequential":
            assert "DFF" in name, name
    counts = Counter(macros.values())
    expected = {MACROS[0]: 2, MACROS[1]: 2, MAIN_RAM: 1} if n.top == TOP else (
        {MAIN_RAM: 1} if n.top == "axi_ram_sp" else {})
    assert counts == expected, counts
    areas["total"] = sum(areas.values())
    stats.update(ff=sum(c["sequential"] for c in levels.values()), macros=macros,
                 area_um2={k: round(v, 6) for k, v in areas.items()})
    assert stats["ff"] + len(macros) == stats["clock_loads"]
    if n.top == TOP:
        stats["by_instance"] = levels
        assert levels["u_bootrom"]["sequential"] < 512
    return stats


def port_map(n):
    bits = {}
    for key, p in n.scopes[""]["ports"].items():
        for i, bit in enumerate(p["bits"], p.get("offset", 0)):
            pin = key if len(p["bits"]) == 1 else f"{key}[{i}]"
            bits[pin] = (p["direction"], n.root(("", bit)))
    return bits


@lru_cache(None)
def lines(path):
    return path.read_text().splitlines()


class Evidence:
    def __init__(self, a, n):
        self.n = n
        self.roots = {"soc": a.soc, "core": a.core}
        self.ports = port_map(n)
        self.refs = {}
        self.buffers = defaultdict(list)
        for scope, c in n.leaves.values():
            if BUFFER.match(c["type"]):
                self.buffers[scope, c["connections"]["A"][0]].append(c["connections"]["Y"][0])

    def source(self, pin):
        if pin in self.refs:
            return
        n = self.n
        signal, src, kind = "", None, "port"
        if pin in self.ports:
            signal = pin
            src = n.scopes[""]["netnames"][pin.split("[")[0]]["attributes"]["src"]
        else:
            inst, _ = pin.rsplit("/", 1)
            scope, cell = n.leaves[inst]
            if cell["type"] in MACROS:
                parent, _, child = scope.rstrip("/").rpartition("/")
                mod = n.scopes[parent + "/" if parent else ""]
                src = mod["cells"][child]["attributes"]["src"]
                kind = "macro_instance"
            else:
                # Array DFFs may have no src. Walk non-inverting buffer
                # aliases only, never guess a bit from an instance number.
                todo = list(cell["connections"].get("Q", []))
                while todo and not src:
                    bit = todo.pop()
                    for name, index, loc in n.names[scope, bit]:
                        mod = n.scopes[scope]
                        array = mod["netnames"][name]["attributes"].get("read_array")
                        if array or name == "state":
                            # FSM state indices after recoding are not RTL bit indices.
                            base = array or name
                            file = Path(mod["attributes"]["src"].split(":")[0])
                            pattern = r"^\s*reg\b.*\b" + re.escape(base) + r"\s*[\[;]"
                            hits = [i for i, line in enumerate(lines(file), 1) if re.search(pattern, line)]
                            if len(hits) == 1:
                                src = f"{file}:{hits[0]}.1"
                                kind = "array_read_address" if array else "state_register"
                                signal = base
                                break
                        if loc or re.match(r"\w+\[\d+\]$", name):
                            signal = name + (f"[{index}]" if index is not None else "")
                            src, kind = loc, "signal"
                            if not loc:
                                base = name.split("[")[0]
                                file = Path(n.scopes[scope]["attributes"]["src"].split(":")[0])
                                pattern = r"^\s*reg\b.*\b" + re.escape(base) + r"\s*\["
                                matches = [i for i, s in enumerate(lines(file), 1) if re.search(pattern, s)]
                                if len(matches) == 1:
                                    src, kind = f"{file}:{matches[0]}.1", "array"
                            if src:
                                break
                    todo.extend(self.buffers[scope, bit])
                if not src:
                    src, kind = cell["attributes"].get("src"), "process"
                if not src:
                    src, kind = n.scopes[scope]["attributes"]["src"], "module_context"
        m = re.search(r"([^|]+\.v):(\d+)\.", src)
        file, line = Path(m[1]), int(m[2])
        root = next(r for r, d in self.roots.items() if file.is_relative_to(d))
        rel = file.relative_to(self.roots[root]).as_posix()
        self.refs[pin] = dict(file=f"{root}/{rel}", line=line, kind=kind, signal=signal,
                              excerpt=lines(file)[line-1].strip())

    def checked_path(self, folder, row, period):
        side, key, count, end, *times = row
        arrival, required, slack = map(float, times)
        assert int(count) > 0 and abs((required-arrival if side == "max" else arrival-required)-slack) < 0.00002
        path_file = folder / f"{side}.{key}.json"
        choices = json.loads(path_file.read_text())["checks"]
        path = next(c for c in choices if sta_name(c["endpoint"]) == sta_name(end)
                    and abs(c["slack"] * 1e9 - slack) < 0.006)
        pts = path["source_path"]
        pins = [sta_name(p["pin"]) for p in pts]
        assert [pins[0], pins[-1]] == [sta_name(path[k]) for k in ("startpoint", "endpoint")]
        last = None
        for p, pin in zip(pts, pins):
            inst = sta_name(p["instance"])
            net = self.ports[pin][1] if pin in self.ports else self.n.root(
                self.n.leaf(dict(p, pin=pin, instance=inst)))
            if last is not None and last[0] != inst:
                assert last[1] == net, (folder, key, last, pin)
            last = inst, net
        for pin in (pins[0], pins[-1]):
            self.source(pin)
        data = dict(endpoints=int(count), start=pins[0], end=pins[-1], pins=pins,
                    arrival_ns=round(arrival, 6), required_ns=round(required, 6),
                    slack_ns=round(slack, 6), group=path["path_group"],
                    report_sha256=sha(path_file))
        if side == "max":
            data["equivalent_mhz"] = round(1000 / (period-slack), 4)
        return data


def macro_check(n, clocks, capture, endpoints):
    expected = set()
    audit = []
    for i, clk in enumerate(clocks):
        inst = clk.rsplit("/", 1)[0]
        _, cell = n.leaves[inst]
        groups = {}
        for key in ["A", "D", "WEB", "CEB", "GWEB"]:
            width = len(cell["connections"][key])
            pins = {inst+"/"+key+(f"[{j}]" if width > 1 else "") for j in range(width)}
            assert pins <= endpoints, sorted(pins - endpoints)[:5]
            expected.update(pins)
            groups[key] = width
        audit.append(dict(clk=clk, capture=groups, launch_query=f"sram_launch_{i}"))
    assert expected == set(capture)
    return audit


def scenario(n, evidence, folder, mhz):
    top = n.top == TOP
    ports, clocks, capture = {}, [], []
    out = dict(period_ns=1000 / mhz, setup={}, hold={})
    tables = [folder / "summary.tsv"]
    if top:
        tables.append(folder / "direct/pairs.tsv")
    for table in tables:
        records = table.read_text().splitlines()
        assert records[-1] == "done"
        for line in records[:-1]:
            row = line.split("\t")
            if row[0] == "port":
                ports[sta_name(row[2])] = row[1]
            elif row[0] == "macro":
                clocks.append(sta_name(row[1]))
            elif row[0] == "capture":
                capture.append(sta_name(row[1]))
            else:
                assert row[0] in ("max", "min") and len(row) == 7, row
                out["setup" if row[0] == "max" else "hold"][row[1]] = evidence.checked_path(
                    table.parent, row, 1000 / mhz)
    assert ports == {k: v[0] for k, v in evidence.ports.items()}, ports.keys() ^ evidence.ports.keys()
    out["audit"] = audit(folder, ports, top)
    for side in ("max", "min"):
        paths = out["setup" if side == "max" else "hold"]
        endpoints = {sta_name(p) for p in (folder / (side+".endpoints")).read_text().splitlines()}
        assert len(endpoints) == paths["all"]["endpoints"]
        if top:
            timed_out = {p for p in ports if classify(p) in IO and ports[p] == "output"}
            assert timed_out - endpoints == CONSTANT, timed_out - endpoints
        macros = macro_check(n, clocks, capture, endpoints)
        assert len(macros) == sum(c["type"] in MACROS for _, c in n.leaves.values())
        for m in macros:
            assert paths[m["launch_query"]]["start"].startswith(m["clk"][:-3]+"Q[")
        if side == "max":
            out["sram"] = macros
        assert out["sram"] == macros
    return out


def design_report(a, design, cells):
    folder = a.build / design
    n = Netlist(json.loads((folder / "mapped.json").read_text())["modules"], design)
    evidence = Evidence(a, n)
    params = n.scopes[""].get("parameter_default_values", {})
    params = {k: int(v, 2) if re.fullmatch("[01]+", v) else v for k, v in params.items()}
    for k, v in PARAMS.get(design, {}).items():
        assert params[k] == (int(v.split("'h")[1], 16) if "'h" in str(v) else v), (k, params[k], v)
    params = {k: hex(v) if isinstance(v, int) and v >= 2**53 else v for k, v in params.items()}
    stats = statistics(n, cells)
    log = (folder / "yosys.log").read_text()
    abc = {op: log.count("ABC: + "+op+" ") for op in ("buffer", "upsize", "dnsize")}
    assert all(abc.values()) or design == "rst_sync"
    scenes = {}
    for mhz in (40, 100):
        for corner in CORNERS:
            key = f"{mhz}-{corner}"
            scenes[key] = scenario(n, evidence, folder / key, mhz)
    print(design, stats["standard_cells"], stats["ff"], Counter(r["kind"] for r in evidence.refs.values()), flush=True)
    return dict(parameters=params, stats=stats, abc=abc, netlist_sha256=sha(folder / "mapped.v"),
                ports={k: v[0] for k, v in evidence.ports.items()}, scenarios=scenes, rtl=evidence.refs)


def fingerprints(a):
    manifest = {}

    def add(prefix, base, paths):
        for p in sorted(set(paths)):
            manifest[prefix + "/" + p.relative_to(base).as_posix()] = sha(p)

    for name, root, tb in (("soc", a.soc, "tb/axi_ram_sp_vtb.v"), ("core", a.core, "tb/unit/sram_sp_macro_tb.v")):
        add(name, root, [p for p in sources(a, TOP) if p.is_relative_to(root)] +
            list((root / "rtl").rglob("*.vh")) + [root / tb])
    add("tools", HERE.parent, [p for p in HERE.iterdir() if p.suffix in {".py", ".v", ".sdc", ".tcl"}] +
        [cache.SHIM, cache.SHIM.with_name("single_cache_macros.py"), HERE.parent / "timing_optimization.py",
         HERE.parent / "build_single_timing.py", HERE.parent / "single_timing_report.py"])
    add("pdk", a.pdk, [libraries(a, TOP, corner)[0] for corner in CORNERS])
    for name in MACROS:
        add("macros", a.macros, macro_files(a, name).values())
    for design in [TOP, *IPS]:
        root = a.build / design
        files = [root / file for file in ("mapped.v", "mapped.json", "map.ys", "yosys.log", "abc.constr")]
        for mhz in (40, 100):
            for corner in CORNERS:
                scene = root / f"{mhz}-{corner}"
                files.extend(scene / f for f in ("audit.txt", "max.endpoints", "min.endpoints", "summary.tsv",
                                                 "checks.tcl", "sta.log"))
                if design == TOP:
                    files.extend(scene / "direct" / f for f in ("pairs.tsv", "checks.tcl", "sta.log"))
        add("build", a.build, files)
    folder = a.build / "equivalence"
    add("build", a.build, [folder / x for x in ("axi_ram_sp_vtb.v", "result.json", "macro.log", "reference.log",
        "observe.sv", "compare.sv", "sram_sp_ref.v", "transactions.txt", "crosscheck.json", "compare.log",
        "sram-512x8x8.log", "sram-512x2x32.log", "sram-64x2x21.log")])
    return manifest


def export(a):
    if not __debug__:
        raise RuntimeError("Run verification with assertions enabled")
    cells = liberty(a)
    designs = {name: design_report(a, name, cells) for name in [*IPS, TOP]}
    folder = a.build / "equivalence"
    eq = json.loads((folder / "result.json").read_text())
    eq["original_bench_replay"] = json.loads((folder / "crosscheck.json").read_text())
    eq["cache"] = [next(line for line in f.read_text().splitlines() if "ALL PASS" in line)
                   for f in sorted(folder.glob("sram-*.log"))]
    assert len(eq["cache"]) == 3
    assert eq["reference"]["samples_sha256"] == eq["macro"]["samples_sha256"]
    assert eq["original_tb_sha256"] == sha(a.soc / "tb/axi_ram_sp_vtb.v")
    eq["method"] = "Icarus automatic pick task + monitor. Separate unmodified Verilator reference bench replayed on four-state Icarus macro."
    versions = {}
    for name, flag in (("yosys", "-V"), ("sta", "-version"), ("iverilog", "-V"), ("verilator", "-V"),
                       ("yosys-abc", "-c version")):
        output = tool_process.check_output([name, *flag.split()], timeout=30, stderr=subprocess.STDOUT, text=True).strip()
        versions[name] = output.splitlines()[-1 if name == "yosys-abc" else 0]
    rules = explain(designs[TOP])
    a.out.mkdir(parents=True, exist_ok=True)
    save(a.out / "sdc-rules.json", rules)
    save(a.out / "timing.json", dict(schema="protosoc-timing/v1", top=TOP,
         revisions=dict(soc=SOC_REV, core=cache.REVISION), tools=versions, corners=CORNERS,
         stage="post-synthesis", abc_target_ps=25000, stress_sdc_only=True,
         bootrom="64 B read-only AXI interface, INIT=0, no firmware contents. Not a timed ROM macro.",
         timing_basis="All IP interfaces use ip.sdc. Top uses protosoc.sdc. Equivalent MHz = 1000 / (period_ns - setup slack_ns). Hold is independent.",
         query_basis="reg2reg includes clocked SRAM. direct_* fixes both register hierarchies. Other bus queries measure paths through interface pins.",
         equivalence=eq, rules_sha256=sha(a.out / "sdc-rules.json"), sha256=fingerprints(a), designs=designs))
