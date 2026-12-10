"""Build top-level timing for one pinned dual- or quad-issue checkout.

Run verify → synth → route → analyze-synth → analyze-route → export with
the same --rtl, --pdk, --macros, --data (dual-issue or quad-issue) and
a fresh --build directory per architecture. Only export writes timing.json.
Audit the output with check_single_sta.mjs <arch>-issue <build> <rtl> <pdk> <macros>.

Only synchronous data banks use hard macros. The native Tag reads remain
combinational. As in the single-issue flow, all PVT corners use the same
nominal LEF RC extraction and ideal clock. OpenROAD repairs timing before routing, without CTS.
"""

import argparse
from pathlib import Path

from build_single_timing import QUERIES, native, inputs
from capture_wide import ARCH, REVISIONS


def queries(lanes):
    ports = dict(QUERIES)
    del ports["alu"]
    for lane in range(lanes):
        # Wildcards avoid interpreting square brackets in generated instance names.
        instance = ("u_alu" + ("1" if lane else "")) if lanes == 2 else f"g_alu*{lane}*.u_alu"
        ports[f"alu{lane}"] = f"{instance}/rf_rs1_data*"
    ports["writeback"] = "u_regfile/wb_data*"
    ports["scoreboard"] = "u_dispatch/score_hazard*"
    return ports


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("stage", choices=["verify", "synth", "route", "analyze-synth", "analyze-route", "export"])
    for key in ("rtl", "build", "pdk", "data"):
        p.add_argument("--" + key, type=lambda s: Path(s).resolve(), required=True)
    p.add_argument("--macros", type=lambda s: Path(s).resolve(), required=True)
    for key in ("yosys", "openroad", "sta", "iverilog", "vvp"):
        p.add_argument("--" + key, default=key)
    p.add_argument("--sta-jobs", type=int, choices=(1, 2, 3), default=1,
                   help="Concurrent independent PVT corners")
    args = p.parse_args()
    lanes = next(n for n, arch in ARCH.items() if arch == args.data.name)
    if inputs(args)[0] != REVISIONS[lanes]:
        raise ValueError("Expected pinned wide RTL revision")
    args.output = args.data / "timing.json"
    args.routed = True
    args.build.mkdir(exist_ok=True, parents=True)
    args.lanes = lanes
    if args.stage == "verify":
        from wide_cache_macros import verify
        verify(args, lanes)
    else:
        native(args, queries(lanes))
