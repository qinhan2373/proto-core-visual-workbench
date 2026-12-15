"""Check the pinned RTL against the same SRAM cells used for top-level STA."""

import argparse
from pathlib import Path
import re

import tool_process

SHIM = Path(__file__).with_name("single_cache_sram_shim.v").resolve()
MACROS = ("ics55_ecos_sram_512x64_m4", "ics55_ecos_sram_64x42_m4")
CORNERS = {"ss": "ss1p08v125ccmax", "tt": "tt1p2v25cctyp", "ff": "ff1p32vm40ccmin"}
REVISION = "6347db3f710ded93924461f94d4d3d599018920a"


def verify(rtl, macros, build, iverilog, vvp):
    revision = tool_process.check_output(["git", "-C", rtl, "rev-parse", "HEAD"], timeout=30, text=True).strip()
    if revision != REVISION or tool_process.check_output(
        ["git", "-C", rtl, "status", "--porcelain", "--", "rtl", "tb/unit/sram_sp_macro_tb.v"], timeout=30
    ):
        raise ValueError("Expected clean pinned single-issue RTL and SRAM testbench")
    build.mkdir(exist_ok=True, parents=True)
    source = rtl / "rtl/mem/sram_sp.v"
    tb = rtl / "tb/unit/sram_sp_macro_tb.v"
    ref = build / "sram_sp_ref.v"
    tool_process.run([iverilog, "-g2012", "-E", "-o", ref, source], timeout=120, check=True)
    code, count = re.subn(r"\bmodule sram_sp\b", "module sram_sp_ref", ref.read_text())
    if count != 1:
        raise ValueError("Missing behavioural reference")
    ref.write_text(code)
    models = [macros / name / "verilog" / (name + ".v") for name in MACROS]
    failures = []
    for words, lanes, bits in ((512, 8, 8), (512, 2, 32), (64, 2, 21)):
        name = f"sram-{words}x{lanes}x{bits}"
        binary = build / (name + ".vvp")
        parameters = {"WORDS": words, "LANES": lanes, "LANE_BITS": bits}
        tool_process.run([iverilog, "-g2012", "-DPROTOSOC_SRAM_ICS55", "-s", "sram_sp_macro_tb",
                        *[f"-Psram_sp_macro_tb.{key}={value}" for key, value in parameters.items()],
                        "-o", binary, ref, source, SHIM, *models, tb], timeout=120, check=True)
        result = tool_process.run([vvp, binary], timeout=180, cwd=build, text=True, capture_output=True, check=True)
        (build / (name + ".log")).write_text(result.stdout + result.stderr)
        print(result.stdout.strip(), flush=True)
        if not re.search(r"^sram_sp_macro: ALL PASS ", result.stdout, re.M):
            failures.append(name)
    if failures:
        raise ValueError("SRAM behavioural equivalence failed: " + ", ".join(failures))


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    for key in ("rtl", "macros", "build"):
        p.add_argument("--" + key, type=lambda s: Path(s).resolve(), required=True)
    p.add_argument("--iverilog", default="iverilog")
    p.add_argument("--vvp", default="vvp")
    verify(**vars(p.parse_args()))
