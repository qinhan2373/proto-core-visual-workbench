"""Build hierarchy-preserving single-issue timing evidence in a separate work directory."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess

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


def run(cmd, cwd, log):
    with (cwd / log).open("w") as out:
        subprocess.run(
            cmd,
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
    revision = subprocess.check_output(["git", "-C", rtl, "rev-parse", "HEAD"], text=True).strip()
    if revision != json.loads((args.data / "topology.json").read_text())["revision"]:
        raise ValueError("RTL and topology revisions differ")
    sdc = rtl / "synth/core.sdc"
    files = sorted((rtl / "rtl/core").rglob("*.v")) + sorted((rtl / "rtl/core").rglob("*.vh")) + [sdc]
    for path in files:
        if path.read_bytes() != subprocess.check_output(
            ["git", "-C", rtl, "show", f"HEAD:{path.relative_to(rtl)}"]
        ):
            raise ValueError(f"Modified input: {path}")
    return revision, files, sdc


def native(args, queries=QUERIES):
    revision, files, sdc = inputs(args)
    b = args.build
    cell_dir = args.pdk / "IP/STD_cell/ics55_LLSC_H7C_V1p10C100/ics55_LLSC_H7CL"
    libs = {k: cell_dir / f"liberty/ics55_LLSC_H7CL_{v}_nldm.lib" for k, v in CORNERS.items()}
    if args.stage == "synth":
        sources = " ".join(f'"{p}"' for p in files if p.suffix == ".v")
        script = (
            f"read_verilog -sv -I{args.rtl}/rtl/core {sources}\nhierarchy -check -top core\nsynth -top core\n"
            f'dfflibmap -liberty "{libs["ss"]}"\nabc -liberty "{libs["ss"]}" -D 5000\nclean\n'
            "hilomap -hicell TIEHIH7L Z -locell TIELOH7L Z\nrename -enumerate\n"
            "write_verilog -noattr -noexpr -nohex -nodec core.v\nwrite_json core.json\n"
        )
        (b / "map.ys").write_text(script)
        run([args.yosys, "-Q", "-q", "-l", "yosys.log", "map.ys"], b, "synthesis.log")
    if args.stage == "route":
        tech = args.pdk / "prtech/techLEF/N551P6M_ecos.lef"
        cell = cell_dir / "lef/ics55_LLSC_H7CL_ecos.lef"
        (b / "route-inputs.tcl").write_text(
            "".join(
                f"set {k} {{{v}}}\n"
                for k, v in dict(tech_lef=tech, cell_lef=cell, liberty=libs["ss"], sdc=sdc).items()
            )
        )
        run(
            [
                args.openroad,
                "-threads",
                "6",
                "-no_init",
                "-exit",
                str(HERE / "route_single_timing.tcl"),
            ],
            b,
            "route.log",
        )
        if (b / "core.drc").read_text().strip():
            raise ValueError("Nonzero DRC")
    if args.stage in ("synth", "route", "analyze-synth", "analyze-route"):
        stage = "routed" if args.stage.endswith("route") else "synth"
        for corner, lib in libs.items():
            work = b / f"{stage}-{corner}"
            work.mkdir(exist_ok=True)
            lines = [
                f"read_liberty {{{lib}}}",
                f"read_verilog {{{b}/core.v}}",
                "link_design core",
                f"read_sdc {{{sdc}}}",
            ]
            if stage == "routed":
                lines += [
                    f"read_spef {{{b}/core.spef}}",
                    "report_parasitic_annotation -report_unannotated > annotation.txt",
                ]
            for mode, delay in (("setup", "max"), ("hold", "min")):
                sub = work / mode
                sub.mkdir(exist_ok=True)
                lines.append(f"cd {{{sub}}}")
                for query, port in queries.items():
                    if port:
                        lines.append(f"set pins [get_pins {{{port}}}]")
                        lines.append(f'if {{![llength $pins]}} {{error "Missing through pins: {query}"}}')
                    select = "-through $pins" if port else "-group_path_count 8"
                    check = f"report_checks -from [all_registers -clock_pins] -to [all_registers -data_pins] {select} -path_delay {delay} -sort_by_slack"
                    lines.extend(
                        [
                            f"{check} -format json -fields {{net input_pin}} > {query}.json",
                            f"{check} -format full -digits 6 -fields input_pin > {query}.rpt",
                        ]
                    )
            (work / "checks.tcl").write_text("\n".join(lines) + "\n")
            run([args.sta, "-no_init", "-exit", "checks.tcl"], work, "sta.log")
    else:
        from single_timing_report import export

        export(args, revision, files, libs, queries)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("stage", choices=["synth", "route", "export"])
    for key in ("rtl", "pdk", "build"):
        parser.add_argument("--" + key, type=lambda s: Path(s).resolve(), required=True)
    parser.add_argument("--data", type=Path, default=DATA)
    parser.add_argument("--output", type=Path, default=DATA / "timing.json")
    parser.add_argument(
        "--routed",
        action="store_true",
        help="Include routed reports after checking DRC and SPEF coverage",
    )
    for name in ("yosys", "sta", "openroad"):
        parser.add_argument("--" + name, default=name)
    args = parser.parse_args()
    args.build.mkdir(exist_ok=True, parents=True)
    native(args)
