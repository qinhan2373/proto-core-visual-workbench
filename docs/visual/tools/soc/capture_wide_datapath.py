#!/usr/bin/env python3
"""Build pinned wide Proto-SoCs and export same-edge core-datapath samples."""

import argparse
from itertools import groupby
import json
import os
import struct
from pathlib import Path
import re
import subprocess
import tempfile

import capture_core_companion as capture
import capture_datapath as datapath
import capture_replay as replay
import export_core_companion as export
from capture_wide import REVISIONS
from single_events import parse_disasm
from wide_events import CORE, reconstruct

DATA = capture.DATA
BASELINE = DATA / "proto-soc/traces/core-datapath.json"
DS = "g_core_downsizer.u_downsizer."
AXI = ("arvalid arready araddr arlen arsize arburst arid rvalid rready rdata rresp rid rlast "
       "awvalid awready awaddr awlen awsize awburst awid wvalid wready wdata wstrb wlast "
       "bvalid bready bresp bid").split()
DS_STATE = ("rst rd_busy rd_size rd_idx rd_amod rd_fixed rd_acc rd_resp rd_lane rd_last_w "
            "ar_nlen wr_busy wr_size wr_nlen wr_amod wr_fixed w_idx w_done w_size w_nlen "
            "aw_nlen w_lane w_gate w_last_w").split()
MEMBERS = re.compile(capture.HEADER_FIELD.pattern.replace(
    r"(protosoc__DOT__u_top__DOT__\w+)", r"(protosoc__DOT__\w+)"))
BUILD_FLAGS = ("--public-flat-rw --output-split 12000 --output-split-cfuncs 300 -DRISCV_FORMAL")


def model_signals(model):
    header = (model / "Vprotosoc___024root.h").read_text()
    signals = {}
    for constant, hi, lo, count, member in MEMBERS.findall(header):
        name = member.removeprefix("protosoc__DOT__").replace("__DOT__", ".")
        name = name.replace("__BRA__", "[").replace("__KET__", "]")
        expression = ("Vprotosoc___024root::" if constant else "top->rootp->") + member
        for i in range(int(count)) if count else (None,):
            key = f"{name}[{i}]" if i is not None else name
            expr = f"{expression}[{i}]" if i is not None else expression
            signals[key] = int(hi) - int(lo) + 1, expr
    if any(".u_wsram." in k for k in signals):
        raise ValueError("Unexpected wide SRAM instance")
    return signals


def words(fields):
    for width, expr in fields.values():
        if width <= 64:
            yield expr
            if width > 32:
                yield f"({expr}) >> 32"
        else:
            yield from (f"({expr})[{i}]" for i in range((width + 31) // 32))


def streams(model, descriptors, fields=None):
    available = model_signals(model)
    ports = {name: int(hi) - int(lo) + 1 for name, hi, lo in re.findall(
        r"VL_(?:IN|OUT|INOUT)(?:8|16|64|W)?\(&([a-z_0-9]+),(\d+),(\d+)(?:,\d+)?\);",
        (model / "Vprotosoc.h").read_text())}
    soc = {}
    for name, expr in (fields or datapath.boundary_fields()).items():
        if name == "core.alu_valid":
            expr = "CPU(u_top__DOT__u_core__DOT__alu_valid_lanes)"
        if name == "core.dispatch_fire":
            expr = "CPU(u_top__DOT__u_core__DOT__u_dispatch__DOT__l_fire)"
        match = re.fullmatch(r"CPU\((\w+)\)", expr)
        path = match[1].replace("__DOT__", ".") if match else None
        if path:
            width = available[path][0]
        elif expr.startswith("top->"):
            width = ports[expr.removeprefix("top->")]
        else:
            width = 32
        # The legacy fields explicitly split these native words into two halves.
        if name in ("clint.mtime", "clint.mtimecmp", "sram.a_wd"):
            width = 32
        soc[name] = width, expr
    for side in ("s", "m"):
        for pin in [*AXI, "arprot", "awprot"]:
            field = f"{side}_{pin}"
            soc[f"ds.{field}"] = available[DS + field]
    for field in DS_STATE:
        soc["ds." + field] = available[DS + field]
    for pin in ("arsize", "arburst", "awsize", "awburst"):
        soc["m0." + pin] = available["c_" + pin]

    core = {d["path"]: available["u_top." + d["path"].removeprefix("top.")]
            for d in descriptors}
    # These are independently read from the receiving instances, including idle pins.
    for pin in AXI:
        core["xbar.s0_" + pin] = available["u_xbar.s0_" + pin]
    core["xbar.rst"] = available["u_xbar.rst"]
    core["resetSync.rst_n_async"] = available["u_rst_sync.rst_n_async"]
    # M0 has no AxPROT pins. Sample those two outputs at the SoC interconnect wires.
    for pin in ("arprot", "awprot"):
        core["interconnect.c_" + pin] = available["c_" + pin]
    rvfi = "u_top.u_core.u_rvfi."
    execute = "ex1_order" if rvfi + "ex1_order" in available else "ex_order"
    for name in ("order_cnt", execute, "h_order", "lsu_cur_order", "b_order"):
        core[CORE + "u_rvfi." + name] = available[rvfi + name]
    return soc, core


def make_probe(source, target, soc, core):
    def core_probe(source, target, signals, *, fields, windows):
        del signals, fields, windows
        main = source.read_text()
        command = "    Verilated::commandArgs(argc, argv);"
        edge = "        top->clk = 1; top->eval();"
        if main.count(command) != 1 or main.count(edge) != 1:
            raise ValueError("Unexpected simulator entry or sample edge")
        main = main.replace(command, "    Verilated::threadContextp()->threads(1);\n"
                            "    Verilated::threadContextp()->randSeed(1);\n" + command)
        row = ",\n".join(f"static_cast<uint32_t>({expr})" for expr in words(core))
        target.write_text(main.replace(edge, """
        if (top->rst_n) {
            static FILE *core = fopen("core.raw", "wb");
            const uint32_t row[] = {
""" + row + """
            };
            if (!core || fwrite(row, sizeof row, 1, core) != 1) abort();
        }
""" + edge))
    datapath.make_probe(source, target, [], fields=soc, core_probe=core_probe, soc_words=words(soc))


def read_rows(path, fields):
    result = {}
    sizes = [(w + 31) // 32 for w, _ in fields.values()]
    raw = replay.np.fromfile(path, dtype="<u4").reshape(-1, sum(sizes))
    offset = 0
    for (key, (width, _)), size in zip(fields.items(), sizes):
        column = [sum(int(x) << (32 * i) for i, x in enumerate(row))
                  for row in raw[:, offset:offset + size]]
        if any(x >> width for x in column):
            raise ValueError(f"Sample wider than {width} bits: {key}")
        result[key] = column
        offset += size
    return result


def rle(values):
    return [[sum(1 for _ in run), format(x, "x")] for x, run in groupby(values)]


def compile_probe(source, model, kit, run, soc, core, probe=make_probe):
    entry = run / "replay.cpp"
    probe(source / "soc/sim/main.cpp", entry, soc, core)
    inc = kit / "include"
    capture.bounded(["g++", "-std=c++17", "-O1", "-DVERILATOR=1",
        "-DVM_TRACE=0", "-DVM_SC=0", "-DVM_TIMING=0", "-DVM_COVERAGE=0",
        "-DPROTOSOC_ROM_AW=24", "-DPROTOSOC_CLK_HZ=40000000", "-DPROTOSOC_SDRAM_CTRL=1",
        "-DPROTOSOC_SDRAM_DQ=16", "-I", model, "-I", inc, "-I", inc / "vltstd",
        "-I", source / "soc/sim", "-c", entry, "-o", run / "replay.o"],
        run, run / "compile.log", 45)
    objects = [model / x for x in ("verilated.o", "verilated_dpi.o", "verilated_threads.o",
                                   "Vprotosoc__ALL.a")]
    capture.bounded(["g++", run / "replay.o", *objects, "-pthread", "-latomic", "-o", run / "Vsoc"],
                    run, run / "link.log", 15)


def wide_core(samples, fields, descriptors, lanes, disasm, meta, *, stop_on_kill=True):
    count = len(samples[CORE + "inst_valid"])
    codes = {name: i for i, name in enumerate(samples)}
    columns = [[format(x, "b") for x in values] for values in samples.values()]
    rows, fetches, events, retired, mailbox = reconstruct(
        list(zip(*columns)), codes, lanes, disasm, mailbox_addr=datapath.REPORT)
    occupancy = [dict(slots=[], execution=[], completions=[]) for _ in range(count)]
    for row in rows:
        end = row["complete"] if row["complete"] is not None else count - 1
        if stop_on_kill and row["killed"] is not None:
            end = row["killed"]
        issue = row["dispatch"]
        if issue is not None:
            occupancy[issue]["slots"].append(dict(lane=row["lane"], unit=row["unit"], inst=row["id"]))
            for k in range(issue + 1, end + 1):
                occupancy[k]["execution"].append(dict(unit=row["unit"], inst=row["id"]))
        if row["retired"]:
            occupancy[end]["completions"].append(row["id"])
    signals = [dict(path=d["path"], width=fields[d["path"]][0]) for d in descriptors]
    values = [rle(samples[d["path"]]) for d in signals]
    extra = {k: dict(width=width, runs=rle(samples[k])) for k, (width, _) in fields.items()
             if k.startswith(("xbar.", "resetSync.", "interconnect."))}
    meta.update(boundary=extra, dynamicDispatches=sum(i["dispatch"] is not None for i in rows),
                absCycles=list(range(count)))
    return dict(meta=meta, occupancy=occupancy, cycles=count, signals=signals, values=values,
                instructions=rows, fetches=fetches, events=events, disasm=disasm,
                summary=dict(instructions=len(rows), retired_by_model=retired,
                    tohost_cycle=mailbox[0], tohost=mailbox[1],
                    minstret_rtl=samples[CORE + "u_csr.minstret_r"][-1],
                    retire_mismatch_cycles=0, missing_signals=[], problems=[]))


def wide_frames(s, soc, companion):
    count = len(s["t"])
    frames = []
    previous = {}
    narrow_read_beats = 0
    for t in range(count):
        state = {k: f"{v[t]:x}" if soc[k][0] > 32 else v[t] for k, v in s.items() if k != "t"}
        # RTL exposes the consumed index and (for W) the selected length.
        # R length is latched here from the observed narrow AR handshake.
        state["dsProgress.readRemaining"] = narrow_read_beats - state["ds.rd_idx"] if state["ds.rd_busy"] else 0
        state["dsProgress.writeRemaining"] = (
            state["ds.w_nlen"] + 1 - state["ds.w_idx"] if state["ds.w_gate"] else 0)
        if state["ds.m_arvalid"] and state["ds.m_arready"]:
            narrow_read_beats = state["ds.m_arlen"] + 1
        if not state["bridge.psel"]:
            state["bridge.prdata"] = None
        delta = {k: v for k, v in state.items() if k not in previous or v != previous[k]}
        occupancy = companion["occupancy"][t]
        instructions = []
        for stage, ids in (("issue", [x["inst"] for x in occupancy["slots"]]),
                           ("ex", [x["inst"] for x in occupancy["execution"]
                                   if x["inst"] not in occupancy["completions"]]),
                           ("retire", occupancy["completions"])):
            for i in ids:
                item = companion["instructions"][i]
                instructions.append(dict(unit=item["unit"], lane=item["lane"], issue=item["dispatch"],
                    pc=int(item["pc"], 16), word=int(item["inst"], 16), asm=item["asm"], stage=stage))
        frames.append(dict(t=t, delta=delta, instructions=instructions))
        previous = state
    return frames


def model_parameters(source, model, ref, dw):
    flags = (model / "Vprotosoc__verFiles.dat").read_text().splitlines()[1]
    parameters = {k: int(v) for k, v in re.findall(r"-G(\w+)=(\d+)", flags)}
    parameters.update(EXTERNAL_SDRAM=0, BOOTROM_INIT="sw/boot/build/rom.hex")
    rom = source / "soc/sw/boot/build/rom.hex"
    baseline_core = json.loads((DATA / "proto-soc/core-traces/core-datapath.json").read_text())
    if (parameters != dict(ref["parameters"], CORE_AXI_DW=dw)
            or "+define+PROTOSOC_PLAIN_CORE" not in flags or str(rom) not in flags
            or capture.sha(rom) != baseline_core["meta"]["provenance"]["bootRomSha256"]):
        raise ValueError("Model parameters or boot ROM differ from the pinned baseline")
    return parameters


def capture_wide(arch, source, model, kit, firmware, run, destination):
    lanes = {"dual": 2, "quad": 4}[arch]
    dw = lanes * 32
    revision = REVISIONS[lanes]
    ref = json.loads(BASELINE.read_text())
    parameters = model_parameters(source, model, ref, dw)
    run.mkdir()
    elf = firmware / "core-datapath.elf"
    image = firmware / "core-datapath.bin"
    stimulus = Path(__file__).with_name("core-datapath.S")
    if (ref["elf"] != {elf.name: capture.sha(elf)} or ref["image_sha256"] != capture.sha(image)
            or ref["stimulus_sha256"] != capture.sha(stimulus)):
        raise ValueError("Firmware differs from the recorded Single-Issue stimulus")
    capture.bounded([replay.CROSS + "objcopy", "-O", "binary", elf, run / "linked.bin"],
                    run, run / "objcopy.log", 10)
    if (run / "linked.bin").read_bytes() != image.read_bytes():
        raise ValueError("Image differs from the supplied ELF")
    descriptors = json.loads((DATA / f"{arch}-issue/datapath-trace.json").read_text())["signals"]
    soc, core = streams(model, descriptors)
    compile_probe(source, model, kit, run, soc, core)
    capture.bounded([run / "Vsoc", "-b", hex(datapath.BASE), image, "-p", "0", "-m",
                     str(datapath.LIMIT)], run, run / "run.log", 10)
    s = read_rows(run / "soc.raw", soc)
    c = read_rows(run / "core.raw", core)
    count = len(s["t"])
    if (s["t"] != list(range(count)) or len(c[CORE + "inst_valid"]) != count
            or f"cycles={count} stable=3 halted=0" not in (run / "run.log").read_text()
            or s["sram.mem_2000"][-3:] != [1, 1, 1]
            or any(s["core.trap_valid"]) or any(s["uart.thr_push"])):
        raise ValueError("Unexpected capture window or stop")
    capture.bounded([replay.CROSS + "objdump", "-d", "-M", "no-aliases", elf],
                    run, run / "disassembly.txt", 10)
    image_words = {datapath.BASE + 4*i: word for i, (word,) in
                   enumerate(struct.iter_unpack("<I", image.read_bytes()))}
    disasm = {f"{int(pc, 16):08x}": text for pc, text in parse_disasm(run / "disassembly.txt").items()}
    scene = f"core-datapath-{arch}"
    meta = dict(coreArch=arch, coreAxiDw=dw, downsizerActive=True, totalCycles=count)
    verilator = replay.output("verilator", "--version")
    # Preserve the published datapath occupancy convention for squashed slots.
    companion = wide_core(c, core, descriptors, lanes, disasm,
        dict(meta, socScene=scene, sampling="settled pre-rising-edge Verilator, two-state simulation",
             hierarchy=dict(top="protosoc.u_top"), simulator=verilator, architecture=f"{arch}-issue",
             rtl_revision=revision, socRevision=replay.SOC, name=stimulus.name,
             elf_sha256=capture.sha(elf), source_sha256=capture.sha(stimulus), seed=1,
             stop_reason="sram-pass-stable", memory_config="split-cache-4k",
             sampleSha256=capture.sha(run / "core.raw")), stop_on_kill=False)
    for row in companion["instructions"]:
        if row["dispatch"] is not None and (not row["asm"] or
                image_words.get(int(row["pc"], 16)) != int(row["inst"], 16)):
            raise ValueError(f"Dispatched instruction differs from the linked image: {row['pc']}")
    meta["dynamicDispatches"] = companion["meta"]["dynamicDispatches"]
    frames = wide_frames(s, soc, companion)

    def addresses(channel, addr):
        return next(t for t in range(count) if s[f"ds.m_{channel}addr"][t] == addr
                    and s[f"ds.m_{channel}valid"][t] and s[f"ds.m_{channel}ready"][t])
    trace = dict(ref, id=scene, core=revision, flags=f"BRANCH={arch}-issue ICACHE=4 DCACHE=4 "
        "ICACHE_LINE=32 DCACHE_LINE=32 SRAM_SP=1 SDRAM_CTRL=1 SDRAM_DQ=16 WSRAM_AW=0 "
        "EXTRA_VFLAGS=--public-flat-rw,-DRISCV_FORMAL", parameters=parameters, verilator=verilator,
        log_sha256=capture.sha(run / "run.log"), cycles=count, end_cycle=count-1,
        windows=[[0,count-1]], meta=dict(meta, boundaryWidths={k: w for k,(w,_) in soc.items()},
            sampleSha256=capture.sha(run / "soc.raw"),
            derivedFields={
                "dsProgress.readRemaining": "Accepted narrow ARLEN + 1 minus rd_idx while rd_busy",
                "dsProgress.writeRemaining": "w_nlen + 1 minus w_idx while w_gate",
            }),
        bookmarks=[[addresses("ar", datapath.BASE), "首次取指", "First fetch"],
                   [addresses("aw", datapath.REPORT + 4), "字写入 SRAM", "Word store to SRAM"],
                   [addresses("aw", datapath.REPORT), "写入 PASS", "Store PASS"]], frames=frames)
    for folder, payload in (("traces", trace), ("core-traces", companion)):
        path = destination / folder / (scene + ".json")
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(export.compact_json(payload) + "\n", encoding="utf-8")
    print(scene, count, meta["dynamicDispatches"], flush=True)


def archive(repository, revision, destination):
    destination.mkdir()
    with tempfile.TemporaryFile(dir=destination.parent) as payload:
        replay.tool_process.run(["git", "-C", repository, "archive", revision],
                                stdout=payload, timeout=35, check=True)
        payload.seek(0)
        replay.tool_process.run(["tar", "-x", "-C", destination], stdin=payload,
                                timeout=35, check=True)


def build_model(work, soc_repo, core_repo, arch, jobs=2):
    lanes = {"dual": 2, "quad": 4}[arch]
    branch = arch + "-issue"
    archive(soc_repo, replay.SOC, work / "soc")
    archive(core_repo, REVISIONS[lanes], work / branch)
    model = work / "soc/build" / branch
    sources = sorted(p for p in (work / branch / "rtl/core").rglob("*.v")
                     if not p.name.startswith("."))
    try:
        with (work / "build.log").open("wb") as log:
            replay.tool_process.run(["nice", "-n", "10", "prlimit", "--as=4294967296", "--core=0",
                "--", "make", "-C", work / "soc/sim", "BRANCH=" + branch,
                f"CORE_AXI_DW={lanes * 32}", "CORE_PLAIN=1", "ICACHE=4", "DCACHE=4",
                "ICACHE_LINE=32", "DCACHE_LINE=32", "SRAM_SP=1", "SRAM_AW=14", "SDRAM_CTRL=1",
                "SDRAM_DQ=16", "WSRAM_AW=0", f"JOBS={jobs}", "EXTRA_VFLAGS=" + BUILD_FLAGS,
                "CROSS=" + replay.CROSS, "SRCS_CORE=" + " ".join(map(str, sources))],
                cwd=work, env=dict(os.environ, TMPDIR=str(work), OMP_NUM_THREADS="1"),
                stdout=log, stderr=subprocess.STDOUT, timeout=330, check=True)
    except subprocess.CalledProcessError as exc:
        log_tail = (work / "build.log").read_text(errors="replace").splitlines()[-14:]
        raise RuntimeError("Verilator build failed:\n" + "\n".join(
            line.replace(str(work), "<build>") for line in log_tail) + "\n") from exc
    return model


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--arch", choices=("dual", "quad"), required=True)
    for name in ("soc-repo", "core-repo", "kit", "firmware", "output"):
        parser.add_argument("--" + name, type=lambda value: Path(value).resolve(), required=True)
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(dir="/tmp", prefix="vis-soc-wide-") as d:
        work = Path(d)
        model = build_model(work, args.soc_repo, args.core_repo, args.arch)
        capture_wide(args.arch, work, model, args.kit, args.firmware, work / "run", args.output)


if __name__ == "__main__":
    main()
