"""Overlay only the synchronous data banks of the two pinned wide cores."""

import hashlib
import json
from pathlib import Path
import re
import subprocess

import tool_process

from build_single_timing import sha
from capture_wide import REVISIONS

BANK = Path(__file__).with_name("wide_cache_bank.v").resolve()


def macro(lanes):
    return f"ics55_ecos_sram_{512 // lanes}x64_m4"


def defines(lanes):
    return [f"-DCACHE_DATA_MACRO={macro(lanes)}", f"-DCACHE_ROW_BITS={8 if lanes == 2 else 7}"]


def replace_lines(text, pattern, replacement):
    """Preserve upstream file line numbers for all unmodified declarations."""
    match, = re.finditer(pattern, text, re.M | re.S)
    extra = match[0].count("\n") - replacement.count("\n")
    if extra < 0:
        raise ValueError("Overlay would invalidate RTL line references")
    return text[:match.start()] + replacement + "\n"*extra + text[match.end():]


def overlay(args, lanes):
    folder = args.build / "overlay"
    folder.mkdir(exist_ok=True)
    src = args.rtl / "rtl/cache"
    inst = ("wide_cache_bank #(.ADDR_WIDTH(BANK_AW)) {name} (.clk(clk), .enable(r_fire || ibus_fire),\n"
            "        .write(r_fire), .addr(r_fire ? wr_idx[BANK_AW-1:0] : {idx}[BANK_AW-1:0]),\n"
            "        .wdata(axi_rdata[{word} +: 32]), .wmask(4'hf), .rdata({q}));")
    code = (src / "icache.v").read_text()
    if lanes == 2:
        code = replace_lines(code, r"    reg  \[31:0\] bank0 \[.*?bank0_q, bank1_q;",
                             "    wire [31:0] bank0_q, bank1_q;")
        for bank in range(2):
            code = replace_lines(code, rf"    always @\(posedge clk\) begin\n        if \(r_fire\)    bank{bank}\[.*?\n    end",
                                 "    " + inst.format(name=f"bank{bank}", idx=f"rd_idx{bank}",
                                                     word=32*bank, q=f"bank{bank}_q"))
    else:
        code = replace_lines(code, r"        reg  \[31:0\]       mem \[.*?\n        end\n        assign bank_q\[b\] = q;",
                             "        " + inst.format(name="u_data", idx="ridx", word="32*b", q="bank_q[b]"))
    (folder / "icache.v").write_text(code)
    code = (src / "dcache.v").read_text()
    code = replace_lines(code, r"        tcm #\(\n            \.ADDR_WIDTH \(DAT_AW\)",
                         "        wide_cache_bank #(\n            .ADDR_WIDTH (DAT_AW)")
    (folder / "dcache.v").write_text(code)
    return [BANK, folder / "icache.v", folder / "dcache.v"]


def checked_inputs(args, lanes):
    tb = args.rtl / ("tb/unit" if lanes == 2 else "tb")
    tests = [tb / (name + ".v") for name in ("icache_tb", "dcache_tb", "dcache_wberr_tb")]
    if lanes == 2:
        tests.append(args.rtl / "tb/axi_lanes.vh")
    return {p.relative_to(args.rtl).as_posix(): sha(p) for p in tests}


def compare(args, lanes, bench, size, model, folder):
    # Sample all cache outputs and every data-bank read register on the
    # falling edge, after macro propagation and before the next transaction.
    name = bench.stem
    unit = "icache" if name == "icache_tb" else "dcache"
    original = args.rtl / "rtl/cache" / (unit + ".v")
    outputs = re.findall(r"^\s*output\s+(?:reg\s+)?(?:\[.*?\]\s*)?(\w+)\s*[,]?\s*$",
                         original.read_text().split("module " + unit + " #(", 1)[1].split(");", 1)[0], re.M)
    if not outputs or "axi_arvalid" not in outputs:
        raise ValueError("Missing output port list")
    if unit == "icache":
        outputs.extend(["bank0_q", "bank1_q"] if lanes == 2 else [f"bank_q[{b}]" for b in range(4)])
    else:
        outputs.append("d_rdata")
    signals = ", ".join("dut." + key for key in outputs)
    monitor = 'always @(negedge clk) $display("SAMPLE %b", {' + signals + '});\n'
    if unit == "icache":
        monitor += 'always @(posedge clk) if (dut.ibus_fire && dut.r_fire) $fatal(1, "Concurrent bank access");\n'
    # Icarus does not parse a direct slice of a system-function result.
    text = bench.read_text().replace("$urandom[3:0]", "($urandom & 4'hf)")
    if size == 4:
        text, count = re.subn(r"\.SIZE_KB\(1\)", ".SIZE_KB(4)", text)
        if count != 1:
            raise ValueError("Wrong unit test cache geometry")
    test = folder / f"{name}-{size}k.v"
    test.write_text("`timescale 1ns/1ps\n" + text.replace("endmodule", monitor + "endmodule"))
    samples = None
    for target in ("rtl", "macro"):
        binary = folder / f"{test.stem}-{target}.vvp"
        src = original if target == "rtl" else args.build / "overlay" / original.name
        code = src.read_text()
        if unit == "icache":
            # Icarus requires declarations before net initializers. Move
            # identical declarations in both simulation copies only.
            declarations = re.findall(r"^    reg +\[.*?\] (?:rf_idx|rf_way|rf_beat|hit_enc)[^;]*;", code, re.M)
            for declaration in declarations:
                code = code.replace(declaration, "")
            start = code.index("    wire [31:0] req_idx_x")
            code = code[:start] + "\n".join(declarations) + "\n" + code[start:]
        else:
            code = re.sub(r"^    wire +\[AXI_DATA_WIDTH-1:0\] +d_rdata;", "", code, flags=re.M)
            code = re.sub(r"^    wire +\[31:0\] +d_word +=", "    assign d_word =", code, flags=re.M)
            start = code.index("    localparam integer WORDS")
            code = code[:start] + "    wire [AXI_DATA_WIDTH-1:0] d_rdata; wire [31:0] d_word;\n" + code[start:]
        simulation = folder / f"{unit}-{target}.v"
        simulation.write_text(code)
        sources = [simulation] if target == "rtl" else [simulation, BANK, model]
        tool_process.run([args.iverilog, "-g2012", "-I", args.rtl / "tb", "-s", name,
                        *defines(lanes), "-o", binary, test, *sources, args.rtl / "rtl/mem/tcm.v"], timeout=120, check=True)
        result = tool_process.run([args.vvp, binary], timeout=180, cwd=folder, check=True, text=True,
                                stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
        log = binary.with_suffix(".log")
        log.write_text(result.stdout)
        lines = result.stdout.splitlines()
        trace = [line for line in lines if line.startswith("SAMPLE ")]
        if not trace or not any(": ALL PASS " in line for line in lines):
            raise ValueError(f"Failed {log}: {[x for x in lines if not x.startswith('SAMPLE ')][-5:]}")
        if samples is None:
            samples = trace
        elif samples != trace:
            mismatch = next((n for n,(a,b) in enumerate(zip(samples,trace)) if a != b), min(len(samples),len(trace)))
            raise ValueError(f"{test.stem} cycle {mismatch} differs; inspect {folder}")
    print(f"{test.stem} ALL PASS: {len(samples)} identical cycles", flush=True)
    return dict(compared=len(samples), signals=outputs,
                samples_sha256=hashlib.sha256("\n".join(samples).encode()).hexdigest(),
                logs={k:sha(folder / f"{test.stem}-{k}.log") for k in ("rtl","macro")})


def verify(args, lanes):
    rev = tool_process.check_output(["git","-C",args.rtl,"rev-parse","HEAD"], timeout=30,text=True).strip()
    if rev != REVISIONS[lanes] or tool_process.check_output(
        ["git","-C",args.rtl,"status","--porcelain","--","rtl","tb","synth/core.sdc"], timeout=30
    ):
        raise ValueError("Expected clean pinned upstream cache RTL and tests")
    files = overlay(args, lanes)
    model = args.macros / macro(lanes) / "verilog" / (macro(lanes) + ".v")
    folder = args.build / "equivalence"
    folder.mkdir(exist_ok=True)
    inputs = checked_inputs(args, lanes)
    results = {}
    for source in inputs:
        if not source.endswith("_tb.v"):
            continue
        bench = args.rtl / source
        for size in ([1] if bench.stem == "dcache_wberr_tb" else [1,4]):
            results[f"{bench.stem}-{size}k"] = compare(args, lanes, bench, size, model, folder)
    summary = dict(revision=rev, tests=results, testbenches=inputs, model_sha256=sha(model),
                   overlay={p.name:sha(p) for p in files}, defines=defines(lanes),
                   iverilog=tool_process.check_output([args.iverilog,"-V"], timeout=30,text=True,
                                                    stderr=subprocess.DEVNULL).splitlines()[0])
    (folder / "results.json").write_text(json.dumps(summary,indent=2)+"\n")


def verified_inputs(args):
    """Bind synthesis and export to the exact bank RTL and paired simulation logs."""
    folder = args.build / "equivalence"
    report = json.loads((folder / "results.json").read_text())
    lanes = args.lanes
    files = [BANK, args.build / "overlay/icache.v", args.build / "overlay/dcache.v"]
    name = macro(lanes)
    if (report["revision"] != REVISIONS[lanes] or report["defines"] != defines(lanes)
            or report["overlay"] != {p.name: sha(p) for p in files}
            or report["model_sha256"] != sha(args.macros / name / "verilog" / (name + ".v"))
            or report["testbenches"] != checked_inputs(args, lanes)):
        raise ValueError("Unverified cache inputs: rerun verify")
    cases = {"icache_tb-1k", "icache_tb-4k", "dcache_tb-1k", "dcache_tb-4k", "dcache_wberr_tb-1k"}
    if set(report["tests"]) != cases:
        raise ValueError("Incomplete cache tests")
    for case, test in report["tests"].items():
        for target in ("rtl", "macro"):
            log = folder / f"{case}-{target}.log"
            if test["compared"] <= 0 or sha(log) != test["logs"][target]:
                raise ValueError(f"Missing or stale equivalence log: {log}")
    return report
