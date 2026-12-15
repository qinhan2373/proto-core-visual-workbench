"""Build hierarchy-preserving single-issue timing evidence in a separate work directory.

For the split-cache top, pass --macros <ECOS root> for each of: synth,
route, analyze-synth, analyze-route, export --routed. Use one fresh --build
directory throughout. The synth step also builds a no-sizing control under
baseline/. The route step keeps OpenROAD's raw openroad.v / extracted.spef
and exports top_routed.v / top_routed.json / top.spef after pin matching.
Without --macros the core-only flow is unchanged.
"""

import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess

import tool_process

HERE = Path(__file__).resolve().parent
DATA = HERE.parent / "data/single-issue"
CORNERS = {"ss": "ss_rcworst_1p08_125", "tt": "typ_tt_1p2_25", "ff": "ff_rcbest_1p32_m40"}
# Each through-pin is an actual port of an elaborated core instance.
QUERIES = {
    "global": None,
    "alu": "u_alu/rf_rs1_data*",
    "multiply": "u_mlu/rf_rs1_data*",
    "divide": "u_dvu/rf_rs1_data*",
    "branch": "u_bru/redirect_pc*",
    "lsu": "u_lsu/rf_rs1_data*",
    "scoreboard": "u_dispatch/score_hazard",
    "writeback": "u_regfile/wb0_data*",
    "trap": "u_fault_ctrl/csr_fault_valid",
}


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def run(cmd, cwd, log, *, timeout):
    with (cwd / log).open("w") as out:
        tool_process.run(
            cmd, timeout=timeout,
            cwd=cwd,
            stdout=out,
            stderr=subprocess.STDOUT,
            check=True,
            env={**os.environ, "CLK_PORT_NAME": "clk", "CLK_FREQ_MHZ": "200"},
        )
    if re.search(r"^Error:", (cwd / log).read_text(), re.M):
        raise RuntimeError(str(cwd / log))


def inputs(args):
    rtl = args.rtl
    revision = tool_process.check_output(["git", "-C", rtl, "rev-parse", "HEAD"], timeout=30, text=True).strip()
    if revision != json.loads((args.data / "topology.json").read_text())["revision"]:
        raise ValueError("RTL and topology revisions differ")
    sdc = rtl / "synth/core.sdc"
    root = rtl / ("rtl" if getattr(args, "macros", None) else "rtl/core")
    files = sorted(root.rglob("*.v")) + sorted(root.rglob("*.vh")) + [sdc]
    for path in files:
        if path.read_bytes() != tool_process.check_output(
            ["git", "-C", rtl, "show", f"HEAD:{path.relative_to(rtl)}"], timeout=30
        ):
            raise ValueError(f"Modified input: {path}")
    return revision, files, sdc


def native(args, queries=QUERIES):
    revision, files, sdc = inputs(args)
    b = args.build
    cell_dir = args.pdk / "IP/STD_cell/ics55_LLSC_H7C_V1p10C100/ics55_LLSC_H7CL"
    libs = {k: cell_dir / f"liberty/ics55_LLSC_H7CL_{v}_nldm.lib" for k, v in CORNERS.items()}
    top = "top" if getattr(args, "macros", None) else "core"
    if top == "top":
        import single_cache_timing as cache
        if args.stage == "synth":
            return cache.synth(args, files, libs["ss"])
        queries = cache.top_queries(queries)
        stats = cache.inventory(args, libs["ss"])
    if args.stage == "synth":
        sources = " ".join(f'"{p}"' for p in files if p.suffix == ".v")
        script = (
            f"read_verilog -sv -I{args.rtl}/rtl/core {sources}\nhierarchy -check -top core\nsynth -top core\n"
            f'dfflibmap -liberty "{libs["ss"]}"\nabc -liberty "{libs["ss"]}" -D 5000\nclean\n'
            "hilomap -hicell TIEHIH7L Z -locell TIELOH7L Z\nrename -enumerate\n"
            "write_verilog -noattr -noexpr -nohex -nodec core.v\nwrite_json core.json\n"
        )
        (b / "map.ys").write_text(script)
        run([args.yosys, "-Q", "-q", "-l", "yosys.log", "map.ys"], b, "synthesis.log", timeout=900)
    if args.stage == "route":
        tech = args.pdk / "prtech/techLEF/N551P6M_ecos.lef"
        cell = cell_dir / "lef/ics55_LLSC_H7CL_ecos.lef"
        routing = dict(tech_lef=tech, cell_lef=cell, liberty=libs["ss"], sdc=sdc, design=top)
        if top == "top":
            routing.update(cache.route_inputs(args, stats))
        (b / "route-inputs.tcl").write_text(
            "".join(
                f"set {k} {{{v}}}\n"
                for k, v in routing.items()
            )
        )
        # Tcl reads the script incrementally during long routing runs.
        # Freeze a build-local copy before launching the router.
        (b / "route.tcl").write_bytes((HERE / "route_single_timing.tcl").read_bytes())
        threads = 12 if routing.get("lanes") == 4 else 6
        # Macro placement and detailed routing can take substantially longer than core-only routing.
        run([args.openroad, "-threads", str(threads), "-no_init", "-exit", "route.tcl"],
            b, "route.log", timeout=7200 if top == "top" else 1800)
        if (b / f"{top}.drc").read_text().strip():
            raise ValueError("Nonzero DRC")
        if top == "top":
            cache.read_routed(args, libs["ss"])
            return
    if args.stage in ("synth", "route", "analyze-synth", "analyze-route"):
        stage = "routed" if args.stage.endswith("route") else "synth"
        netlist = "top_routed" if top == "top" and stage == "routed" else top
        jobs = []
        for corner, lib in libs.items():
            work = b / f"{stage}-{corner}"
            work.mkdir(exist_ok=True)
            lines = [f"read_liberty {{{lib}}}"]
            if top == "top":
                for name in cache.macro_names(args):
                    macro_lib = cache.macro_files(args.macros, name)[2][corner]
                    lines.append(f"read_liberty {{{macro_lib}}}")
            lines += [
                f"read_verilog {{{b}/{netlist}.v}}",
                f"link_design {top}",
                f"read_sdc {{{sdc}}}",
            ]
            if stage == "routed":
                lines += [
                    f"read_spef {{{b}/{top}.spef}}",
                    "report_parasitic_annotation -report_unannotated > annotation.txt",
                ]
            if top == "top":
                lines.extend(cache.audit_commands(stats))
            for mode, delay in (("setup", "max"), ("hold", "min")):
                sub = work / mode
                sub.mkdir(exist_ok=True)
                lines.append(f"cd {{{sub}}}")
                for query, port in queries.items():
                    if port:
                        # Cache rankings include internal and boundary paths.
                        selected = f"$cache({query})" if query in ("icache", "dcache") else f"[get_pins {{{port}}}]"
                        lines.append(f"set pins {selected}")
                        lines.append(f'if {{![llength $pins]}} {{error "Missing through pins: {query}"}}')
                    select = "-through $pins" if port else "-group_path_count 8"
                    check = f"report_checks -from [all_registers -clock_pins] -to [all_registers -data_pins] {select} -path_delay {delay} -sort_by_slack"
                    lines.extend(
                        [
                            f"{check} -format json -fields {{net input_pin}} > {query}.json",
                            f"{check} -format full -digits 6 -fields input_pin > {query}.rpt",
                        ]
                    )
                if top == "top":
                    lines.extend(cache.macro_checks(stats, delay))
            (work / "checks.tcl").write_text("\n".join(lines) + "\n")
            jobs.append(work)
        # Each PVT corner owns a separate report directory and STA process.
        tool_process.run_parallel(
            lambda work: run([args.sta, "-no_init", "-exit", "checks.tcl"], work, "sta.log",
                             timeout=900 if top == "top" else 300),
            jobs, max_workers=getattr(args, "sta_jobs", 1),
        )
    else:
        from single_timing_report import export

        export(args, revision, files, libs, queries, stats if top == "top" else None)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("stage", choices=["synth", "route", "analyze-synth", "analyze-route", "export"])
    parser.add_argument("--sta-jobs", type=int, choices=[1, 2, 3], default=1)
    parser.add_argument("--macros", type=lambda s: Path(s).resolve(), help="ICS55 ECOS macro root for top-level STA")
    for key in ("rtl", "pdk", "build"):
        parser.add_argument("--" + key, type=lambda s: Path(s).resolve(), required=True)
    parser.add_argument("--data", type=Path, default=DATA)
    parser.add_argument("--output", type=Path, default=DATA / "timing.json")
    parser.add_argument(
        "--routed",
        action="store_true",
        help="Include routed reports after checking DRC and SPEF coverage",
    )
    for name in ("yosys", "sta", "openroad", "iverilog", "vvp"):
        parser.add_argument("--" + name, default=name)
    args = parser.parse_args()
    args.build.mkdir(exist_ok=True, parents=True)
    native(args)
