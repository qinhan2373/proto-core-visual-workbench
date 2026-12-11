"""Run all corners against ONE immutable SS-mapped netlist per design."""
from build_soc import CORNERS, HERE, TOP, libraries, run


def analyze(a, design, direct=False):
    base = a.build / design
    sdc = HERE / ("protosoc.sdc" if design == TOP else "ip.sdc")
    for mhz in (40, 100):
        for corner in CORNERS:
            work = base / f"{mhz}-{corner}"
            if direct:
                work = work / "direct"
            script = "direct.tcl" if direct else "checks.tcl"
            work.mkdir(parents=True, exist_ok=True)
            lines = ["read_liberty {" + str(lib) + "}" for lib in libraries(a, design, corner)]
            lines += [f"read_verilog {{{base / 'mapped.v'}}}", f"link_design {design}",
                      f"read_sdc {{{sdc}}}", f"set design {design}", f"source {{{HERE / script}}}"]
            (work / "checks.tcl").write_text("\n".join(lines) + "\n")
            run(["sta", "-no_init", "-exit", "checks.tcl"], work, "sta.log", CLK_FREQ_MHZ=str(mhz))
            if not (work / ("pairs.tsv" if direct else "summary.tsv")).read_text().endswith("done\n"):
                raise RuntimeError(f"Incomplete STA: {work}")
            print(design, mhz, corner, script, "complete", flush=True)
    if design == TOP and not direct:
        analyze(a, TOP, direct=True)
