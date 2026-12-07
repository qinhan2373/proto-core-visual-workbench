"""Map, route and audit one pinned wide core. Use synth → route → export."""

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
    p.add_argument("stage", choices=["synth", "route", "analyze-synth", "analyze-route", "export"])
    for key in ("rtl", "build", "pdk", "data"):
        p.add_argument("--" + key, type=lambda s: Path(s).resolve(), required=True)
    for key in ("yosys", "openroad", "sta"):
        p.add_argument("--" + key, default=key)
    args = p.parse_args()
    lanes = next(n for n, arch in ARCH.items() if arch == args.data.name)
    if inputs(args)[0] != REVISIONS[lanes]:
        raise ValueError("Expected pinned wide RTL revision")
    args.output = args.data / "timing.json"
    args.routed = True
    args.build.mkdir(exist_ok=True, parents=True)
    native(args, queries(lanes))
