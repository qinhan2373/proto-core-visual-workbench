"""Verify native OpenSTA checks against the mapped hierarchy and export canvas landmarks."""

from collections import defaultdict
from itertools import groupby
import json
from pathlib import Path
import re

import tool_process
from build_single_timing import QUERIES, sha

CORE = "top.u_core."


def sta_name(name):
    # report_parasitic_annotation and full reports escape generate indices;
    # native JSON and Yosys use literal square brackets for the same pins.
    return name.replace(r"\[", "[").replace(r"\]", "]")


class Netlist:
    def __init__(self, modules, top="core"):
        self.top = top
        self.scopes = {}
        self.leaves = {}
        self.parent = {}
        self.names = defaultdict(list)

        def walk(scope, mod):
            self.scopes[scope] = mod
            for name, cell in mod["cells"].items():
                path = scope + name
                child = modules.get(cell["type"])
                if child is None or int(str(child["attributes"].get("blackbox", "0")), 2):
                    self.leaves[path] = scope, cell
                    continue
                for port, outer in cell["connections"].items():
                    inner = child["ports"][port]["bits"]
                    if len(inner) != len(outer):
                        raise ValueError(f"Port width mismatch: {path}/{port}")
                    for a, b in zip(inner, outer):
                        x, y = self.root((path + "/", a)), self.root((scope, b))
                        if x != y:
                            self.parent[x] = y
                walk(path + "/", child)
            for name, info in mod["netnames"].items():
                if info.get("hide_name"):
                    continue
                for i, bit in enumerate(info["bits"]):
                    self.names[scope, bit].append(
                        (
                            name,
                            i + info.get("offset", 0) if len(info["bits"]) > 1 else None,
                            info["attributes"].get("src"),
                        )
                    )

        walk("", modules[top])

    def root(self, bit):
        while bit in self.parent:
            bit = self.parent[bit]
        return bit

    def leaf(self, point):
        inst, pin = point["pin"].rsplit("/", 1)
        scope, cell = self.leaves[inst]
        if inst != point["instance"] or cell["type"] != point["cell"]:
            raise ValueError("Netlist instance mismatch: " + point["pin"])
        port, index = re.fullmatch(r"(\w+)(?:\[(\d+)\])?", pin).groups()
        bits = cell["connections"][port]
        if index is None:
            (bit,) = bits
        else:
            bit = bits[int(index)]
        return scope, bit

    def unloaded_pins(self):
        # Module boundary ports are aliases. Count leaf pins and top-level IO only.
        pins = defaultdict(list)
        for inst, (scope, cell) in self.leaves.items():
            for pin, bits in cell["connections"].items():
                for i, bit in enumerate(bits):
                    suffix = f"[{i}]" if len(bits) > 1 else ""
                    pins[self.root((scope, bit))].append(inst + "/" + pin + suffix)
        for name, port in self.scopes[""]["ports"].items():
            for i, bit in enumerate(port["bits"], start=port.get("offset", 0)):
                pin = f"{name}[{i}]" if len(port["bits"]) > 1 else name
                pins[self.root(("", bit))].append(pin)
        return {net[0] for net in pins.values() if len(net) == 1}

    def signal_bits(self, signal):
        signal = signal.replace("proto_core_nic400.u_top.", "top.")
        scope, _, name = signal.removeprefix("top." if self.top == "top" else CORE).rpartition(".")
        # Generated instances such as g_alu[0].u_alu remain one Yosys cell name.
        if self.top == "top" and scope.startswith("u_core."):
            scope = scope.replace("u_core.", "u_core/", 1)
        if scope:
            scope = (scope if scope + "/" in self.scopes else scope.replace(".", "/")) + "/"
        net = self.scopes.get(scope, {}).get("netnames", {}).get(name)
        return {self.root((scope, bit)) for bit in net["bits"]} if net else set()


def check_connectivity(check, netlist):
    points = check["source_path"]
    if (points[0]["pin"], points[-1]["pin"]) != (check["startpoint"], check["endpoint"]):
        raise ValueError("Wrong register endpoints")
    nets = [netlist.root(netlist.leaf(p)) for p in points]
    for i in range(1, len(points)):
        if points[i - 1]["instance"] != points[i]["instance"] and nets[i - 1] != nets[i]:
            raise ValueError(f"Disconnected {points[i-1]['pin']} → {points[i]['pin']}")
    return nets


def native_checks(folder, query):
    checks = json.loads((folder / (query + ".json")).read_text())["checks"]
    precise = {}
    for block in re.split(r"(?=^Startpoint: )", (folder / (query + ".rpt")).read_text(), flags=re.M):
        if not block.startswith("Startpoint: "):
            continue

        def number(label):
            return re.search(r"^\s*([-+\d.]+)\s+" + label, block, re.M)

        arrival, required, slack = (
            number("data arrival time"),
            number("data required time"),
            number(r"slack \("),
        )
        rows = re.findall(r"^\s*[-+\d.]+\s+([-+\d.]+)\s+[v^] (\S+) \(", block[: arrival.start()], re.M)[
            1:
        ]
        seq = tuple(sta_name(pin) for _, pin in rows)
        if seq in precise:
            raise ValueError("Duplicate native path")
        precise[seq] = dict(
            arrival_ns=float(arrival[1]),
            required_ns=float(required[1]),
            slack_ns=float(slack[1]),
            point_ns=[float(t) for t, _ in rows],
        )
    for check in checks:
        timing = precise.pop(tuple(p["pin"] for p in check["source_path"]))
        margin = timing["required_ns"] - timing["arrival_ns"]
        # Each of the three float32 times is independently converted to ns
        # and rounded to six decimal places in the native text report.
        magnitude = sum(abs(timing[k]) for k in ("arrival_ns", "required_ns", "slack_ns"))
        tolerance = max(0.00001, magnitude * 2**-23 + 0.000002)
        if abs((margin if check["path_type"] == "max" else -margin) - timing["slack_ns"]) > tolerance:
            raise ValueError(f"Inconsistent native slack: {folder}/{query}.rpt")
        yield check, timing
    if precise:
        raise ValueError("Unmatched precise report")


class Projection:
    def __init__(self, netlist, rtl, files, data, revision):
        self.netlist = self.active = netlist
        self.rtl = rtl
        self.topology = json.loads((data / "topology.json").read_text())
        self.views = {
            v: json.loads((data / (v + ".json")).read_text())
            for v in ("pipeline", "control", "retirement")
        }
        self.node_ids = {v.get("rtlPath", key).replace("proto_core_nic400.u_top.", "top."): key
                         for key, v in self.topology["nodes"].items()
                         if v.get("kind") != "local"}
        self.bindings = defaultdict(list)
        self.terminals = {}
        for view, layout in self.views.items():
            folded = defaultdict(set)
            for node in layout["nodes"].values():
                for terminal in node.get("terminals", []):
                    # Per-field badges annotate a visible bundle; its STA route still exists.
                    if terminal.get("bindings"):
                        continue
                    for wire in terminal["links"]:
                        folded[wire].add(terminal["code"])
            self.terminals[view] = folded
        for key, edge in self.topology["links"].items():
            for index, signal in enumerate(edge.get("signals", [])):
                reverse = index in edge.get("reverseFields", [])
                if reverse and (netlist.top != "top" or not edge.get("bidirectional")):
                    continue
                src, dst = signal.split(" → ")
                pair = edge["from"], edge["to"]
                self.bindings[pair[::-1] if reverse else pair].append(
                    (key, signal, netlist.signal_bits(src), netlist.signal_bits(dst))
                )
        self.virtual = {
            s.removeprefix(CORE): node
            for node, info in self.topology["nodes"].items()
            if info["kind"] == "local"
            for s in info["pins"]
            if s.startswith(CORE) and "." not in s[len(CORE) :]
        }
        self.source = dict(revision=revision, files={}, locations=[], nets={})
        self.refs = {}
        for file in files:
            if file.suffix == ".v":
                name = file.relative_to(rtl).as_posix()
                lines = file.read_text().splitlines()
                self.source["files"][name] = dict(
                    lines=lines,
                    line_count=len(lines),
                    sha256=sha(file),
                    module=file.stem,
                    upstream_url=f"https://github.com/openecos-projects/proto-core/blob/{revision}/{name}",
                )

    def upstream(self, filename):
        path = Path(filename)
        if path.parent.name == "overlay" and path.name in ("icache.v", "dcache.v"):
            # The overlays replace only the banks, preserving all line numbers.
            return "rtl/cache/" + path.name
        return path.relative_to(self.rtl).as_posix()

    def location(self, source, signal, kind):
        # Keep module fallback explicitly labelled as hierarchy context.
        for span in source.split("|"):
            m = re.fullmatch(r"(.+\.v):(\d+)\.\d+-(\d+)\.\d+", span)
            if not m:
                continue
            file = self.upstream(m[1])
            line, end = int(m[2]), int(m[3])
            if not 1 <= line <= end <= len(self.source["files"][file]["lines"]):
                raise ValueError(f"Invalid source span: {span}")
            if kind == "Module declaration":
                end = line
            key = (file, line, end, signal, kind)
            if key not in self.refs:
                self.refs[key] = len(self.source["locations"])
                self.source["locations"].append(
                    dict(zip(("file", "line", "end", "signal", "kind"), key))
                )
            return self.refs[key]
        raise ValueError("Missing source span: " + source)

    def original_pin(self, point):
        # Stage-specific connectivity has already checked the actual master.
        # Source names belong to the unresized instance in the synthesis JSON.
        cell = self.netlist.leaves[point["instance"]][1]
        return dict(point, cell=cell["type"])

    def references(self, point, capture=False):
        scope, bit = self.netlist.leaf(self.original_pin(point))
        inst = point["instance"]
        cell = self.netlist.leaves[inst][1]
        if "wide_cache_bank" in self.netlist.scopes[scope]["attributes"].get("hdlname", ""):
            # The physical port belongs to the overlay. The upstream source
            # link identifies the actual read/write site, not a fictitious macro.
            parent, _, adapter = scope.rstrip("/").rpartition("/")
            instance = self.netlist.scopes[parent + "/"]["cells"][adapter]
            pin = point["pin"].rsplit("/", 1)[1]
            ref = self.location(instance["attributes"]["src"], adapter, "Data bank mapping")
            if cell["type"].startswith("ics55_ecos_sram_"):
                port, index = re.fullmatch(r"(\w+)(?:\[(\d+)\])?", pin).groups()
                return dict(signal=scope + port, bit=int(index) if index else None), [ref]
            if capture:
                (bit,) = cell["connections"]["Q"]
            aliases = self.netlist.names[scope, bit]
            name, index = aliases[0][:2] if aliases else (point["pin"], None)
            return dict(signal=scope + name if aliases else name, bit=index), [ref]
        if cell["type"].startswith("ics55_ecos_sram_"):
            # Use the precise adapter port, but link to the instantiation in
            # sram_sp.v. The physical macro has no upstream Verilog body.
            parent, _, adapter = scope.rstrip("/").rpartition("/")
            instance = self.netlist.scopes[parent + "/"]["cells"][adapter]
            pin = point["pin"].rsplit("/", 1)[1]
            port, index = re.fullmatch(r"(\w+)(?:\[(\d+)\])?", pin).groups()
            ref = self.location(instance["attributes"]["src"], pin, "Mapped cell source")
            return dict(signal=scope + port, bit=int(index) if index else None), [ref]
        if capture:
            (bit,) = cell["connections"]["Q"]
        aliases = self.netlist.names[scope, bit]
        mod = self.netlist.scopes[scope]
        # A register may also drive a packed bus or a generated wire (e.g.
        # head_oh and g_lane[0].sel). Prefer the declared storage on that bit.
        if aliases and (capture or point["pin"].endswith("/Q")):
            file = mod["attributes"]["src"].split(".v:")[0] + ".v"
            lines = self.source["files"][self.upstream(file)]["lines"]
            for name, index, _ in aliases:
                base = re.sub(r"\[\d+\]$", "", name)
                decl = re.compile(r"^\s*reg\s+(?:\[[^\]]+\]\s+)?" + re.escape(base) + r"\s*(?:\[[^\]]+\])?\s*;")
                matches = [i for i, line in enumerate(lines, 1) if decl.match(line)]
                if len(matches) == 1:
                    line = matches[0]
                    ref = self.location(f"{file}:{line}.1-{line}.1", base, "Declaration")
                    return dict(signal=scope + name, bit=index), [ref]
        sourced = [alias for alias in aliases if alias[2]]
        if sourced:
            name, index, src = min(sourced, key=lambda a: (a[0] in mod["ports"], a[0]))
            ref = self.location(src, name, "Declaration")
            return dict(signal=scope + name, bit=index), [ref]
        # A memory lowered to registers retains its word and bit in the net name
        # even when Yosys drops the per-net src. Resolve only an exact declaration.
        for name, index, _ in aliases:
            word = re.fullmatch(r"(\w+)\[(\d+)\]", name)
            if not word:
                continue
            filename = mod["attributes"]["src"].split(".v:")[0] + ".v"
            lines = self.source["files"][self.upstream(filename)]["lines"]
            decl = re.compile(
                r"^\s*reg\s+(?:\[[^\]]+\]\s+)?"
                + re.escape(word[1])
                + r"\s*\[\s*(\d+)\s*:\s*(\d+)\s*\]\s*;"
            )
            matches = [(line, m) for line, text in enumerate(lines, 1) if (m := decl.match(text))]
            if len(matches) == 1:
                line, m = matches[0]
                lo, hi = sorted(map(int, m.groups()))
                if lo <= int(word[2]) <= hi:
                    ref = self.location(f"{filename}:{line}.1-{line}.1", word[1], "Declaration")
                    return dict(signal=scope + name, bit=index), [ref]
        if capture and aliases:
            name, index, _ = aliases[0]
            signal = dict(signal=scope + name, bit=index)
        else:
            signal = dict(signal=point.get("net") or point["pin"], bit=None)
        src = cell["attributes"].get("src")
        if src:
            ref = self.location(src, inst, "Mapped cell source")
        else:
            ref = self.location(
                mod["attributes"]["src"], scope.rstrip("/") or self.netlist.top, "Module declaration"
            )
        return signal, [ref]

    def transparent_route(self, left, right, net, sink):
        # Pure wire assignments disappear from OpenSTA's cell sequence.
        # Both hops must bind to the very same mapped bit, in order.
        # A packed LSU writeback lane can also be a direct assignment
        # through the local Writeback node with no intervening cell.
        for via in (self.node_ids.get("top.u_ibus_router"), self.node_ids.get("top.u_dbus_router"),
                    self.virtual.get("wb_data")):
            if via is None:
                continue
            hops = []
            for pair in ((left, via), (via, right)):
                matches = [(edge, signal) for edge, signal, a, b in self.bindings[pair]
                           if net in a and net in b]
                if len(matches) > 1 and pair[1] == right:
                    # Quad forwards LSU data to both wb_data and late_data_in.
                    # Only the traversed hierarchy pin identifies the sink.
                    inputs = {"top." + re.sub(r"\[\d+\]$", "", pin).replace("/", ".")
                              for pin in sink.get("hier_pins", [])}
                    matches = [(key, sig) for key, sig in matches if sig.split(" → ")[1] in inputs]
                if len(matches) != 1:
                    break
                edge, binding = matches[0]
                hops.append(dict(edge=edge, binding=binding,
                                 reverse=self.topology["links"][edge]["to"] != pair[1]))
            if len(hops) == 2:
                return hops
        return None

    def annotate(self, check, timing, query, rank, scenario):
        points = check["source_path"]
        # Verify ALL actual pins, including both sides of every inserted cell.
        nets = check_connectivity(check, self.active)
        logical = []
        for i, point in enumerate(points):
            if point["instance"] in self.netlist.leaves:
                logical.append(i)
                if self.active is not self.netlist:
                    nets[i] = self.netlist.root(self.netlist.leaf(self.original_pin(point)))
            else:
                # compare_cells permits only new non-inverting buffers/delays.
                # Keep their real points/delays, and inherit the driving RTL
                # context only for the logical projection onto the schematic.
                point["physical"] = "OpenROAD buffer"
                point["context_point"] = logical[-1]
                nets[i] = nets[logical[-1]]

        def module(i):
            inst = points[i]["instance"]
            if self.netlist.top == "top":
                parts = inst.split("/")[:-1]
                depth = 2 if parts[:1] == ["u_core"] else 1
                return self.node_ids.get("top." + ".".join(parts[:depth]))
            name = CORE + inst.split("/")[0] if "/" in inst else None
            return self.node_ids.get(name, name)

        steps = []

        def add(i, node, label, edge=None, binding=None):
            _, refs = self.references(points[i], capture=i == len(points) - 1)
            step = dict(point=i, node=node, label=label, edge=edge, rtl=refs)
            if edge:
                link = self.topology["links"][edge]
                pair = link["from"], link["to"]
                if link["signals"].index(binding) in link.get("reverseFields", []):
                    step["reverse"] = True
                    pair = pair[::-1]
                if (steps[-1]["node"], node) != pair:
                    raise ValueError("Canvas endpoints differ: " + edge)
                step["binding"] = binding
                step["wirePoints"] = {edge: i}
                step["routes"] = {
                    k: ([edge] if edge in v["routes"] and edge not in self.terminals[k] else [])
                    for k, v in self.views.items()
                }
                folded = {
                    k: sorted(terminals[edge])
                    for k, terminals in self.terminals.items()
                    if edge in terminals
                }
                if folded:
                    step["terminals"] = folded
            elif steps and steps[-1]["node"] != node:
                hops = None
                if self.netlist.top == "top" and nets[i-1] == nets[i]:
                    hops = self.transparent_route(steps[-1]["node"], node, nets[i], points[i])
                if hops:
                    step["series"] = hops
                    step["wirePoints"] = {h["edge"]: i for h in hops}
                    step["routes"] = {k: [h["edge"] for h in hops if h["edge"] in v["routes"]]
                                      for k, v in self.views.items()}
                else:
                    step["gap"] = "No verified canvas wire for this interval."
            steps.append(step)

        last = None
        for node, indices in groupby(logical, module):
            seq = list(indices)
            first, end = seq[0], seq[-1]
            anchor = first
            if node is None:
                net = points[end].get("net", "")
                if self.netlist.top == "core" or net.startswith("u_core/"):
                    node = self.virtual.get(re.sub(r"\[\d+\]$", "", net.removeprefix("u_core/")))
                anchor = end if node else first
            if first == 0:
                add(0, module(0), "Launch · Q")
            if anchor > 0:
                edge = binding = None
                if last is not None:
                    matches = [
                        (k, s)
                        for k, s, a, b in self.bindings[last, node]
                        if nets[first - 1] in a and nets[anchor] in b
                    ]
                    if len({k for k, _ in matches}) == 1:
                        edge, binding = matches[0]
                add(anchor, node, "Module input" if module(anchor) else "Core logic", edge, binding)
            if end > steps[-1]["point"] and end < len(points) - 1:
                add(end, node, "Module output" if module(end) else "Core logic")
            last = node
        if steps[-1]["point"] == len(points) - 1:
            steps[-1]["label"] = "Capture · D"
        else:
            add(len(points) - 1, module(len(points) - 1), "Capture · D")
        if points[-1]["cell"].startswith("ics55_ecos_sram_"):
            steps[-1]["label"] = "Capture · " + points[-1]["pin"].rsplit("/", 1)[1]
        launch, _ = self.references(points[0])
        capture, _ = self.references(points[-1], capture=True)
        if points[-1]["cell"].startswith("ics55_ecos_sram_"):
            capture["port"] = points[-1]["pin"].rsplit("/", 1)[1].split("[")[0]
        launch["node"], capture["node"] = steps[0]["node"], steps[-1]["node"]
        for point in points:
            if "context_point" in point:
                point["rtl"] = points[point["context_point"]]["rtl"]
            else:
                _, point["rtl"] = self.references(point)
        return dict(
            id=f"{scenario}-{query}-{rank}",
            scenario=scenario,
            query=query,
            rank=rank,
            launch=launch,
            capture=capture,
            steps=steps,
            timing=timing,
            report=check,
        )


def export(args, revision, files, libs, queries=QUERIES, stats=None):
    b = args.build
    top = "top" if stats else "core"
    modules = json.loads((b / f"{top}.json").read_text())["modules"]
    proj = Projection(Netlist(modules, top), args.rtl, files, args.data, revision)
    core = proj.netlist.scopes["u_core/" if stats else ""]
    if stats:
        import single_cache_timing as cache
    # Verify all expected unit types even if the drawing omits a node.
    expected = {"u_"+u:u for u in ("ifu","dispatch","scoreboard","regfile","bru","mlu","dvu","csr","lsu","fault_ctrl")}
    lanes = proj.topology.get("lanes", 1)
    alus = [f"g_alu[{i}].u_alu" for i in range(4)] if lanes == 4 else ["u_alu","u_alu1"][:lanes]
    expected.update(dict.fromkeys(alus, "alu"))
    for inst, unit in expected.items():
        cell = core["cells"][inst]
        if modules[cell["type"]]["attributes"].get("hdlname", cell["type"]) != unit:
            raise ValueError(f"Wrong module type for {inst}")
    for node in proj.topology["nodes"].values():
        path = node.get("rtlPath", "")
        if path.startswith(CORE) and node["kind"] == "unit":
            inst = path[len(CORE):]
            if inst not in core["cells"]:
                raise ValueError("Missing instance: " + inst)
    scenarios, paths = [], []
    physical = None
    periods, clocks = set(), set()
    routed = None
    if stats:
        import timing_optimization as opt
        if args.routed:
            routed = opt.mapped(b / "top_routed.json")
        optimization = opt.optimization(b, proj.netlist, routed)
    if args.routed:
        unloaded = (routed or proj.netlist).unloaded_pins()
        if (b / f"{top}.drc").read_text().strip():
            raise ValueError("Routing DRC violations")
        physical = dict(
            drc_violations=0,
            spef_sha256=sha(b / f"{top}.spef"),
            method="Detailed route · nominal LEF RC",
            openroad=tool_process.check_output([args.openroad, "-version"], timeout=30, text=True).strip(),
            tech_lef_sha256=sha(args.pdk / "prtech/techLEF/N551P6M_ecos.lef"),
            cell_lef_sha256=sha(
                next(args.pdk.glob("IP/STD_cell/*/ics55_LLSC_H7CL/lef/ics55_LLSC_H7CL_ecos.lef"))
            ),
        )
        if routed:
            aliases = opt.electrical_aliases(routed, b / "native.tsv")
            if (b / "top_routed.v").read_text() != opt.escape_ports((b / "openroad.v").read_text()):
                raise ValueError("Routed netlist differs from the OpenROAD export")
            if aliases != json.loads((b / "aliases.json").read_text()):
                raise ValueError("SPEF alias audit differs from physical pins")
            if (b / "top.spef").read_text() != opt.align_spef((b / "extracted.spef").read_text(), aliases):
                raise ValueError("SPEF is not the routed extraction with verified aliases")
            physical.update(routed_netlist_sha256=sha(b / "top_routed.v"),
                            routed_yosys_json_sha256=sha(b / "top_routed.json"),
                            openroad_verilog_sha256=sha(b / "openroad.v"),
                            extracted_spef_sha256=sha(b / "extracted.spef"),
                            routed_pins_sha256=sha(b / "native.tsv"),
                            aliases_sha256=sha(b / "aliases.json"),
                            routed_db_sha256=sha(b / "routed.odb"),
                            route_log_sha256=sha(b / "route.log"))
            # Extraction can be repeated from the saved, fully routed database.
            # Preserve both logs when it is a separate OpenROAD invocation.
            if (b / "finish.tcl").exists():
                physical["reextraction"] = dict(script_sha256=sha(b / "finish.tcl"),
                                                log_sha256=sha(b / "finish.log"))
    for stage in ["synth", "routed"] if args.routed else ["synth"]:
        proj.active = routed if routed and stage == "routed" else proj.netlist
        for corner, lib in libs.items():
            work = b / f"{stage}-{corner}"
            if routed:
                script = (work / "checks.tcl").read_text().splitlines()
                verilog = b / ("top_routed.v" if stage == "routed" else "top.v")
                spefs = [f"read_spef {{{b / 'top.spef'}}}"] if stage == "routed" else []
                if ([s for s in script if s.startswith("read_verilog ")] != [f"read_verilog {{{verilog}}}"]
                        or [s for s in script if s.startswith("read_spef ")] != spefs):
                    raise ValueError(f"Wrong STA inputs in {work}")
            if stage == "routed":
                annotation = (work / "annotation.txt").read_text()
                if not re.search(r"Found 0 partially unannotated drivers", annotation):
                    raise ValueError("Partial SPEF annotation")
                missing = int(re.search(r"Found (\d+) unannotated drivers", annotation)[1])
                unannotated = {sta_name(p) for p in re.findall(r"^ (\S+)$", annotation, re.M)}
                if missing != len(unannotated):
                    raise ValueError("Incomplete annotation audit")
                if unannotated - unloaded:
                    raise ValueError(
                        f"Missing SPEF on loaded drivers: {sorted(unannotated - unloaded)}"
                    )
                physical.setdefault("annotation", {})[corner] = dict(
                    unloaded_drivers=sorted(unannotated),
                    unannotated_loaded_drivers=0,
                    partial_drivers=0,
                    report_sha256=sha(work / "annotation.txt"),
                )
            for mode in ("setup", "hold"):
                scenario = f"{stage}-{corner}-{mode}"
                reports = {}
                scenarios.append(
                    dict(
                        id=scenario,
                        stage=stage,
                        corner=corner,
                        mode=mode,
                        liberty=lib.name,
                        report_sha256=reports,
                    )
                )
                if mode == "setup":
                    captures = re.findall(
                        r"^\s*[-+\d.]+\s+([-+\d.]+)\s+clock (\S+) \(rise edge\)",
                        (work / mode / "global.rpt").read_text(),
                        re.M,
                    )
                    if len(captures) != 16:
                        raise ValueError("Missing launch/capture clocks")
                    clocks.update(name for _, name in captures)
                    periods.update(float(b[0]) - float(a[0]) for a, b in zip(captures[::2], captures[1::2]))
                for query in queries:
                    reports[query] = sha(work / mode / (query + ".rpt"))
                    checks = sorted(
                        native_checks(work / mode, query), key=lambda item: item[1]["slack_ns"]
                    )
                    if not checks:
                        raise ValueError(f"No constrained path for {scenario}/{query}")
                    if query == "global" and len(checks) != 8:
                        raise ValueError("Missing ranked paths")
                    for rank, (check, timing) in enumerate(checks, 1):
                        if stage == "routed" and any(
                            p["pin"] in unannotated for p in check["source_path"]
                        ):
                            raise ValueError("Missing SPEF on reported path")
                        paths.append(proj.annotate(check, timing, query, rank, scenario))
                if stats:
                    scenarios[-1]["script_sha256"] = sha(work / "checks.tcl")
                    scenarios[-1]["sram"] = cache.audit_scene(proj, stats, work / mode, scenario, paths)
    if len(clocks) != 1 or len(periods) != 1 or min(periods) <= 0:
        raise ValueError(f"Inconsistent clock periods: {periods}")
    architecture = {1: "single-issue", 2: "dual-issue", 4: "quad-issue"}[lanes]
    report = dict(
        schema=f"{architecture}-timing/v3",
        revision=revision,
        queries=queries,
        top=top,
        clock=clocks.pop(),
        period_ns=periods.pop(),
        physical=physical,
        scenarios=scenarios,
        paths=paths,
        rtl_source=proj.source,
        tools={
            k: tool_process.check_output([tool, flag], timeout=30, text=True).strip()
            for k, tool, flag in [("yosys", args.yosys, "-V"), ("opensta", args.sta, "-version")]
        },
        netlist_sha256=sha(b / f"{top}.v"),
        yosys_json_sha256=sha(b / f"{top}.json"),
        libraries={k: {"file": lib.name, "sha256": sha(lib)} for k, lib in libs.items()},
        inputs={p.relative_to(args.rtl).as_posix(): sha(p) for p in files},
    )
    if stats:
        report["sram"] = cache.evidence(args, stats)
        report["optimization"] = optimization
    args.output.write_text(json.dumps(report, separators=(",", ":"), ensure_ascii=False) + "\n")
