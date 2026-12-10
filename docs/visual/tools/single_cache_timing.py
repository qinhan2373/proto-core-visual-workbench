"""Physical and STA inputs for the 4 KiB split-cache single-issue top."""

from collections import Counter
import json
import re
import subprocess

from build_single_timing import QUERIES, run, sha
from single_cache_macros import MACROS, CORNERS, SHIM, verify

PARAMETERS = dict(ICACHE_KB=4, DCACHE_KB=4, ICACHE_WAYS=2, DCACHE_WAYS=2,
                  ICACHE_LINE_BYTES=32, DCACHE_LINE_BYTES=32, ITCM_ADDR_WIDTH=4,
                  DTCM_ADDR_WIDTH=4, ITCM_BASE_ADDR=0x04000000, DTCM_BASE_ADDR=0x04010000)

TOP_QUERIES = {key: "u_core/" + port if port else None for key, port in QUERIES.items()}
TOP_QUERIES.update(icache="g_icache.u_icache/*", dcache="g_dcache.u_dcache/*",
                   irouter="u_ibus_router/iext*", drouter="u_dbus_router/dext*",
                   arbiter="u_axi_arbiter/*arvalid")
INPUTS = ("A", "D", "WEB", "CEB", "GWEB")


def macro_files(root, name):
    base = root / name
    return (base / "verilog" / (name + "_stub.v"), base / "lef" / (name + ".lef"),
            {k: base / "lib" / f"{name}_{suffix}.lib" for k, suffix in CORNERS.items()})


def synth(args, files, ss):
    verify(args.rtl, args.macros, args.build / "equivalence", args.iverilog, args.vvp)
    commands = [f'read_liberty -lib -ignore_miss_func "{ss}"']
    for name in MACROS:
        stub, _, libs = macro_files(args.macros, name)
        commands += [f'read_verilog -lib "{stub}"', f'read_liberty -lib -overwrite "{libs["ss"]}"']
    sources = " ".join(f'"{p}"' for p in files if p.suffix == ".v")
    commands += [f'read_verilog -defer -sv -DPROTOSOC_SRAM_ICS55 -I{args.rtl}/rtl/core {sources} "{SHIM}"',
                 "hierarchy -check -top top " + " ".join(f"-chparam {k} {v}" for k,v in PARAMETERS.items()),
                 "synth -top top", f'dfflibmap -liberty "{ss}"', f'abc -liberty "{ss}" -D 5000',
                 "clean", "hilomap -hicell TIEHIH7L Z -locell TIELOH7L Z", "rename -enumerate",
                 "write_verilog -noattr -noexpr -nohex -nodec top.v", "write_json top.json"]
    (args.build / "map.ys").write_text("\n".join(commands) + "\n")
    run([args.yosys, "-Q", "-q", "-l", "yosys.log", "map.ys"], args.build, "synthesis.log")
    print(json.dumps(inventory(args.build, ss), indent=2))


def inventory(build, ss):
    modules = json.loads((build / "top.json").read_bytes())["modules"]
    params = modules["top"]["parameter_default_values"]
    if any(int(params[k], 2) != v for k, v in PARAMETERS.items()):
        raise ValueError("Wrong cache or TCM parameters")
    counts, macros = Counter(), {}

    def walk(module, prefix):
        for name, cell in module["cells"].items():
            path, kind = prefix + name, cell["type"]
            child = modules.get(kind)
            if kind in MACROS:
                macros[path] = kind
            elif child and not int(str(child["attributes"].get("blackbox", "0")), 2):
                walk(child, path + "/")
            else:
                counts[kind] += 1

    walk(modules["top"], "")
    expected = {
        "g_icache.u_icache/u_data": MACROS[0], "g_icache.u_icache/u_tag": MACROS[1],
        "g_dcache.u_dcache/g_bank[0].u_data": MACROS[0], "g_dcache.u_dcache/u_tag": MACROS[1],
    }
    found = {"/".join(path.split("/")[:2]): macro for path, macro in macros.items()}
    if len(macros) != 4 or found != expected:
        raise ValueError(f"Incorrect SRAM instances: {macros}")
    cells = re.split(r"\bcell\s*\(\s*\"?([\w]+)\"?\s*\)\s*\{", ss.read_text())
    lib = dict(zip(cells[1::2], cells[2::2]))
    if counts.keys() - lib.keys():
        raise ValueError(f"Unmapped leaf cells: {counts.keys() - lib.keys()}")
    ff = sum(n for k,n in counts.items() if re.search(r"\bff\s*\(", lib[k]))
    if not 0 < ff < 65536:
        raise ValueError(f"Unexpected scalar FF count: {ff}")
    return dict(standard_cells=sum(counts.values()), flip_flops=ff, instances=macros)


def route_inputs(args, stats):
    print(json.dumps(stats, indent=2), flush=True)
    files = [macro_files(args.macros, name) for name in MACROS]
    return dict(sram_lefs=" ".join(str(lef) for _, lef, _ in files),
                sram_libs=" ".join(str(libs["ss"]) for _, _, libs in files))


def macro_key(instance):
    return instance.split(".")[0][2:] + ("-tag" if "/u_tag/" in instance else "-data")


def audit_commands(stats):
    # Select actual sequential checks, including SRAMs. External AXI input
    # ports have no specified input delay and are outside the register ranking.
    lines = [
        "set clocks [all_registers -clock_pins]",
        "set captures [all_registers -data_pins]",
        "foreach p [get_pins -hierarchical *] {",
        "  set n [get_full_name $p]",
        "  if {[string match g_icache.u_icache/* $n]} { lappend cache(icache) $p }",
        "  if {[string match g_dcache.u_dcache/* $n]} { lappend cache(dcache) $p }",
        "}",
        "foreach p [concat $clocks $captures] {",
        "  set n [get_full_name $p]",
        "  if {[regexp {^(.+/u_sram)/(CLK|A|D|WEB|CEB|GWEB)(?:\\[[0-9]+\\])?$} $n -> inst kind]} {",
        "    lappend checked($inst,$kind) $p",
        "  }",
        "}",
        "set audit [open sram-pins.txt w]",
    ]
    for inst, name in stats["instances"].items():
        key = macro_key(inst)
        width = 64 if name == MACROS[0] else 42
        lines.append(f"set inst {{{inst}}}")
        for port, size in dict(CLK=1, A=9 if width == 64 else 6, D=width, WEB=width, CEB=1, GWEB=1).items():
            lines += [f"set sram({key},{port}) $checked($inst,{port})",
                      f'if {{[llength $sram({key},{port})] != {size}}} {{error "Missing {key} {port} checks"}}',
                      f'foreach p $sram({key},{port}) {{puts $audit [get_full_name $p]}}']
    return lines + ["close $audit"]


def macro_checks(stats, delay):
    lines = []
    for inst in stats["instances"]:
        key = macro_key(inst)
        for port in ("Q", *INPUTS):
            pins = (f"-from $sram({key},CLK) -to $captures" if port == "Q" else
                    f"-from $clocks -to $sram({key},{port})")
            check = f"report_checks {pins} -path_delay {delay} -sort_by_slack"
            lines += [f"{check} -format json -fields {{net input_pin}} > {key}-{port}.json",
                      f"{check} -format full -digits 6 -fields input_pin > {key}-{port}.rpt"]
    return lines


def evidence(args, stats):
    libraries = {}
    for name in MACROS:
        stub, lef, libs = macro_files(args.macros, name)
        libraries[name] = dict(
            stub_sha256=sha(stub), lef_sha256=sha(lef), model_sha256=sha(stub.with_name(name + ".v")),
            liberty={k: dict(file=p.name, sha256=sha(p)) for k, p in libs.items()},
        )
    tests = {}
    for case in ("512x8x8", "512x2x32", "64x2x21"):
        log = args.build / "equivalence" / f"sram-{case}.log"
        match = re.search(r"^sram_sp_macro: ALL PASS .* (\d+) compared\)", log.read_text(), re.M)
        if not match:
            raise ValueError("Missing SRAM equivalence result: " + case)
        tests[case] = dict(compared=int(match[1]), log_sha256=sha(log))
    version = subprocess.check_output([args.iverilog, "-V"], text=True, stderr=subprocess.DEVNULL)
    return dict(**stats, parameters=PARAMETERS, libraries=libraries, shim_sha256=sha(SHIM),
                equivalence=tests, iverilog=version.splitlines()[0],
                testbench_sha256=sha(args.rtl / "tb/unit/sram_sp_macro_tb.v"))


def audit_scene(proj, stats, folder, scenario, paths):
    """Audit every port group. Publish the worst capture and launch per SRAM in the picker."""
    from single_timing_report import check_connectivity, native_checks, sta_name

    pin_file = folder.parent / "sram-pins.txt"
    pins = [sta_name(p) for p in pin_file.read_text().splitlines()]
    expected, groups = set(), {}
    netlist = proj.netlist
    for inst, macro in stats["instances"].items():
        scope, cell = netlist.leaves[inst]
        key = macro_key(inst)
        cache, role = key.split("-")
        if cell["type"] != macro:
            raise ValueError("Wrong macro type: " + inst)
        for port in ("CLK", *INPUTS):
            size = len(cell["connections"][port])
            for i in range(size):
                expected.add(inst + "/" + port + (f"[{i}]" if size > 1 else ""))
        selected = {}
        for port in ("Q", *INPUTS):
            name = key + "-" + port
            entry = groups[name] = dict(report_sha256=sha(folder / (name + ".rpt")))
            checks = list(native_checks(folder, name))
            if name == "icache-data-D" and not checks:
                # No input delay in core.sdc. Verify both copies are directly
                # wired to the top-level bus before recording the exclusion.
                bus = netlist.scopes[""]["ports"]["axi_rdata"]["bits"]
                data = cell["connections"]["D"]
                if len(bus) != 32 or len(data) != 64 or any(
                    netlist.root((scope, bit)) != netlist.root(("", ext))
                    for bit, ext in zip(data, bus + bus)
                ):
                    raise ValueError("Unexplained missing SRAM data path")
                entry["external_input"] = "axi_rdata[31:0]"
                continue
            (check, timing), = checks
            check_connectivity(check, netlist)
            launch = port == "Q"
            pin = check["startpoint" if launch else "endpoint"]
            clock = check["source_clock_path" if launch else "target_clock_path"][-1]["pin"]
            if clock != inst + "/CLK" or not re.fullmatch(
                re.escape(inst + "/" + port) + r"(?:\[\d+\])?", pin
            ):
                raise ValueError("Unexpected SRAM timing arc: " + name)
            entry.update(startpoint=check["startpoint"], endpoint=check["endpoint"],
                         slack_ns=timing["slack_ns"])
            if launch not in selected or timing["slack_ns"] < selected[launch][1]["slack_ns"]:
                selected[launch] = check, timing, port
        for check, timing, port in selected.values():
            existing = [p for p in paths if p["scenario"] == scenario and p["query"] == cache]
            sequence = [point["pin"] for point in check["source_path"]]
            path = next((p for p in existing if
                         [point["pin"] for point in p["report"]["source_path"]] == sequence), None)
            if not path:
                path = proj.annotate(check, timing, cache, len(existing) + 1, scenario)
                paths.append(path)
            path["sramPort"] = role.title() + " · " + port
    if len(pins) != len(expected) or set(pins) != expected:
        raise ValueError("SRAM sequential pins differ from the mapped netlist")
    return dict(pin_report_sha256=sha(pin_file), clock_pins=len(stats["instances"]),
                capture_pins=len(pins) - len(stats["instances"]), checks=groups)
