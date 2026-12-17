#!/usr/bin/env python3
"""Capture pre-edge core and SoC samples using the original local replay model."""
import argparse
import fcntl
import hashlib
import json
import os
import re
import subprocess
import tempfile
from pathlib import Path

import capture_replay as replay

VISUAL = Path(__file__).resolve().parents[2]
DATA = VISUAL / "data"
HEADER_FIELD = re.compile(
    r"(?m)^\s*(?:(static constexpr) )?(?:VlUnpacked<)?"
    r"(?:[CSIQ]Data|VlWide<\d+>)/\*(\d+):(\d+)\*/"
    r"(?:, (\d+)>)? (protosoc__DOT__u_top__DOT__\w+)(?=;|\s*=)"
)
GENVARS = (
    (r"top\.g_iext_region\[\d+\]\.gi", "top.v", "instruction execute region"),
    (r"top\.g_dcache\.u_dcache\.g_bank\[\d+\]\.b", "cache/dcache.v", "data bank"),
    (r"top\.g_dcache\.u_dcache\.g_bank\[\d+\]\.g_way\[\d+\]\.y",
     "cache/dcache.v", "data bank way"),
    (r"top\.g_dcache\.u_dcache\.g_u_lane\[\d+\]\.l", "cache/dcache.v", "uncached byte lane"),
    (r"top\.g_(?:i|d)cache\.u_(?:i|d)cache\.(?:g_bank\[\d+\]\.)?"
     r"u_(?:tag|data)\.g_lane\[\d+\]\.l", "mem/sram_sp.v", "behavioral SRAM lane"),
)
MODEL = "Vprotosoc"
BOOT = "soc/sw/boot/build"
TEST = "soc/tests/build"
UNITS = ("alu", "bru", "csr", "mlu", "dvu", "lsu")


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def pinned(replay_dir):
    for folder, revision in (("soc", replay.SOC), ("single-issue", replay.CORE)):
        cmd = ["git", "-C", str(replay_dir / folder)]
        head = replay.tool_process.check_output(cmd + ["rev-parse", "HEAD"], timeout=5, text=True)
        if head.strip() != revision:
            raise ValueError(f"Unexpected {folder} revision")
        replay.tool_process.run(cmd + ["diff", "--no-ext-diff", "--exit-code", "HEAD", "--"],
                                timeout=10, check=True, stdout=subprocess.DEVNULL)


def core_columns(model):
    header = (model / (MODEL + "___024root.h")).read_text()
    available = {}
    for constant, high, low, count, member in HEADER_FIELD.findall(header):
        path = "top." + member.removeprefix("protosoc__DOT__u_top__DOT__")
        path = path.replace("__DOT__", ".").replace("__BRA__", "[").replace("__KET__", "]")
        width = abs(int(high) - int(low)) + 1
        expr = (MODEL + "___024root::" if constant else "top->rootp->") + member
        kind = "constexpr" if constant else "runtime"
        if count:
            available.update({f"{path}[{i}]": (width, f"{expr}[{i}]", kind)
                              for i in range(int(count))})
        else:
            available[path] = width, expr, kind
    descriptors = json.loads((DATA / "single-issue/datapath-trace.json").read_text())["signals"]
    selected = []
    missing = []
    for signal in descriptors:
        path, width = signal["path"], signal["width"]
        observed = available.get(path)
        if observed is None:
            for pattern, source, role in GENVARS:
                if re.fullmatch(pattern, path):
                    missing.append(dict(signal, kind="genvar", reason=(
                        f"{source}: {role} generate index; elaborated into instance names "
                        "with no C++ member")))
                    break
            else:
                raise ValueError(f"Unclassified absent model member: {path}")
        else:
            selected.append(dict(signal, width=observed[0], referenceWidth=width,
                                 expression=observed[1], kind=observed[2]))
    gprs = {f"top.u_core.u_regfile.regs[{i}]" for i in range(32)}
    if not gprs <= {s["path"] for s in selected}:
        raise ValueError("Missing architectural register storage")
    expected_wide = {s["path"]: s["width"] for s in descriptors if s["width"] > 32}
    actual_wide = {s["path"]: s["width"] for s in selected if s["width"] > 32}
    if expected_wide != actual_wide:
        raise ValueError("Wide signal coverage or native width changed")
    return selected, missing


def probe(source, target, signals, *, fields=replay.FIELDS, windows=replay.WINDOWS):
    edge = "        top->clk = 1; top->eval();"
    main = source.read_text()
    if main.count(edge) != 1 or main.count("    Verilated::commandArgs(argc, argv);") != 1:
        raise ValueError("Unexpected simulator entry or sample edge")
    main = main.replace("    Verilated::commandArgs(argc, argv);",
                        "    Verilated::threadContextp()->threads(1);\n"
                        "    Verilated::commandArgs(argc, argv);")
    words = list(fields.values())
    for signal in signals:
        expr, width = signal["expression"], signal["width"]
        if width <= 32:
            words.append(expr)
        elif width <= 64:
            words.extend([expr, f"({expr}) >> 32"])
        else:
            words.extend(f"({expr})[{j}]" for j in range((width + 31) // 32))
    words.extend(f"last_issue[{i}][{j}]" for i in range(len(UNITS)) for j in range(3))
    row = ",\n".join(f"static_cast<uint32_t>({word})" for word in words)
    bounds = ",\n".join(
        f'{{"{test}", {first}, {last}}}'
        for test, ranges in windows.items() for first, last in ranges
    )
    statement = """
        if (top->rst_n) {
            static uint32_t last_issue[6][3] = {};
            static FILE* dump = fopen("sample.raw", "wb");
            static const char* scene = getenv("SOC_CORE_TEST");
            static const struct { const char* test; unsigned first, last; } windows[] = {
""" + bounds + """
            };
            if (!dump || !scene) abort();
            for (const auto& window : windows) {
                if (cycles < window.first || cycles > window.last || strcmp(scene, window.test))
                    continue;
                const uint32_t row[] = {
""" + row + """
                };
                if (fwrite(row, sizeof(row), 1, dump) != 1) abort();
                break;
            }
            if (CPU(u_top__DOT__u_core__DOT__u_dispatch__DOT__dispatch_fire)) {
                const bool issued[] = {
""" + ",\n".join(f"CPU(u_top__DOT__u_core__DOT__{u}_valid) != 0" for u in UNITS) + """
                };
                for (unsigned i = 0; i < sizeof(issued) / sizeof(issued[0]); ++i) {
                    if (!issued[i]) continue;
                    last_issue[i][0] = static_cast<uint32_t>(cycles) + 1;
                    last_issue[i][1] = CPU(u_top__DOT__u_core__DOT__inst_addr);
                    last_issue[i][2] = CPU(u_top__DOT__u_core__DOT__inst_bits);
                }
            }
        }
"""
    target.write_text(main.replace(edge, statement + edge))


def bounded(command, work, logfile, timeout, env=None):
    cpu = min(os.sched_getaffinity(0))
    args = ["taskset", "-c", str(cpu), "prlimit", "--as=1610612736", "--fsize=16777216",
            "--cpu=60", "--core=0", "--nofile=64", "--", *command]
    with logfile.open("xb") as log:
        replay.tool_process.run(args, cwd=work, env=dict(os.environ if env is None else env,
                                                       TMPDIR=str(work)), stdout=log,
                                stderr=subprocess.STDOUT, timeout=timeout, check=True)
    return args


def setup_model(source, kit, work, evidence, *, fields=replay.FIELDS, make_probe=probe):
    model = source / "soc/build/single-issue"
    signals, missing = core_columns(model)
    build_args = (model / (MODEL + "__verFiles.dat")).read_text().splitlines()[1]
    options = {k: int(v) for k, v in re.findall(r"-G(\w+)=(\d+)", build_args)}
    options.update(EXTERNAL_SDRAM=0, BOOTROM_INIT="sw/boot/build/rom.hex")
    ref = json.loads((DATA / "proto-soc/traces/timer-uart.json").read_text())
    rom = source / BOOT / "rom.hex"
    if options != ref["parameters"] or "PROTOSOC_PLAIN_CORE" not in build_args or str(rom) not in build_args:
        raise ValueError("Original generated model parameter or ROM path mismatch")
    entry = work / "replay.cpp"
    make_probe(source / "soc/sim/main.cpp", entry, signals, fields=fields)
    inc = kit / "include"
    cmd = ["g++", "-std=c++17", "-O1", "-DVERILATOR=1",
           "-DVM_TRACE=0", "-DVM_SC=0", "-DVM_TIMING=0", "-DVM_COVERAGE=0",
           "-DPROTOSOC_ROM_AW=24", "-DPROTOSOC_CLK_HZ=40000000",
           "-DPROTOSOC_SDRAM_CTRL=1", "-DPROTOSOC_SDRAM_DQ=16",
           "-I", model, "-I", inc, "-I", inc / "vltstd", "-I", source / "soc/sim",
           "-c", entry, "-o", work / "replay.o"]
    compile_args = bounded(cmd, work, evidence / "compile.log", 45)
    objects = [model / x for x in ("verilated.o", "verilated_dpi.o", "verilated_threads.o",
                                   MODEL + "__ALL.a")]
    link_args = bounded(["g++", work / "replay.o", *objects,
                         "-pthread", "-latomic", "-o", work / "Vsoc"],
                        work, evidence / "link.log", 15)
    metadata = dict(signals=signals, missing=missing, boundary=list(fields),
                    issueContext=dict(units=UNITS, fields=["cyclePlusOne", "pc", "word"]),
                    parameters=options, romSha256=sha(rom), harnessSha256=sha(entry),
                    headerSha256=sha(model / (MODEL + "___024root.h")),
                    modelSha256={p.name: sha(p) for p in objects}, originalArgs=build_args,
                    compileArgs=list(map(str, compile_args)), linkArgs=list(map(str, link_args)))
    (evidence / "signal-map.json").write_text(json.dumps(metadata, indent=2) + "\n")
    return metadata


def capture(scene, source, work, evidence, metadata, small_probe=False):
    test = replay.TESTS[scene]
    ref = json.loads((DATA / f"proto-soc/traces/{scene}.json").read_text())
    image = source / ("nor_ram.bin" if test == "nor_ram" else f"{TEST}/{test}.bin")
    elfs = {name: source / (BOOT if name in ("rom.elf", "stage2.elf") else TEST) / name
            for name in ref["elf"]}
    if {name: sha(p) for name, p in elfs.items()} != ref["elf"] or sha(image) != ref["image_sha256"]:
        raise ValueError(f"{scene}: original firmware fingerprint mismatch")
    stimulus = "tests/dma_irq_demo.c" if test == "dma_irq_demo" else ref["source"]
    if (sha(source / "soc" / ref["source"]) != ref["source_sha256"]
            or sha(source / "soc" / stimulus) != ref["stimulus_sha256"]):
        raise ValueError(f"{scene}: original source or stimulus fingerprint mismatch")
    args = ([] if test == "nor_ram" else ["-b", "0x30000000"]) + [image]
    env = dict(os.environ, SOC_CORE_TEST=test, TMPDIR=str(work))
    scene_dir = evidence / scene
    scene_dir.mkdir(mode=0o700)
    log = scene_dir / "run.log"
    if small_probe:
        try:
            bounded([work / "Vsoc", *args, "-m", "100", "-p", "0"], work,
                    scene_dir / "probe.log", 10, env)
        except subprocess.CalledProcessError as exc:
            if exc.returncode != 1 or "TIMEOUT after 100 cycles" not in (scene_dir / "probe.log").read_text():
                raise
        (work / "sample.raw").unlink()
    raw = work / "sample.raw"
    try:
        run_args = bounded([work / "Vsoc", *args, "-m", str(ref["cycles"]), "-p", "0"],
                           work, log, 60, env)
    finally:
        if raw.exists():
            raw.rename(scene_dir / "samples.raw")
    message = log.read_text()
    if "HIT GOOD TRAP" not in message or f"HALTED after {ref['cycles']} cycles" not in message:
        raise ValueError(f"{scene}: simulator did not reproduce the original stop")
    columns = (len(metadata["boundary"]) + sum((s["width"] + 31) // 32
               for s in metadata["signals"]) + 3 * len(UNITS))
    rows = replay.np.fromfile(scene_dir / "samples.raw", dtype="<u4").reshape(-1, columns)
    if list(map(int, rows[:, 0])) != [frame["t"] for frame in ref["frames"]]:
        raise ValueError(f"{scene}: mismatched sampling cycles")
    state = {}
    stats = {key: dict(equal=0, mismatch=0, firstMismatch=None)
             for key in replay.FIELDS if key != "t"}
    for frame, row in zip(ref["frames"], rows):
        state.update(frame["delta"])
        fresh = dict(zip(metadata["boundary"], map(int, row)))
        if not fresh["bridge.psel"]:
            fresh["bridge.prdata"] = None
        for key, stat in stats.items():
            if fresh[key] == state[key]:
                stat["equal"] += 1
            else:
                stat["mismatch"] += 1
                if stat["firstMismatch"] is None:
                    stat["firstMismatch"] = dict(cycle=frame["t"], expected=state[key], actual=fresh[key])
    report = dict(scene=scene, frames=len(rows), sampleSha256=sha(scene_dir / "samples.raw"),
                  elf=ref["elf"], imageSha256=sha(image), logSha256=sha(log),
                  args=list(map(str, run_args)), comparison=stats)
    (scene_dir / "comparison.json").write_text(json.dumps(report, indent=2) + "\n")
    mismatches = sum(s["mismatch"] for s in stats.values())
    print(f"{scene}: {len(rows)} rows, {len(stats)} boundary fields, {mismatches} mismatches", flush=True)
    if mismatches:
        raise ValueError(f"{scene}: see comparison report")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--original", type=Path, required=True)
    parser.add_argument("--kit", type=Path, required=True)
    parser.add_argument("--evidence", type=Path, required=True)
    parser.add_argument("--edge", type=Path, required=True, help="directory with the browser guard")
    parser.add_argument("scenes", choices=tuple(replay.TESTS), nargs="+")
    args = parser.parse_args()
    os.umask(0o077)
    evidence = args.evidence.resolve()
    source = args.original.resolve()
    with (evidence.parent / "capture.lock").open("rb") as lock, \
            (args.edge / "serial.lock").open("rb") as browser_lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        fcntl.flock(browser_lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        if os.path.lexists(args.edge / "pending"):
            parser.exit(75, "Browser cleanup is still pending\n")
        evidence.mkdir(mode=0o700)
        pinned(source)
        with tempfile.TemporaryDirectory(prefix="build-", dir=evidence) as directory:
            work = Path(directory)
            metadata = setup_model(source, args.kit.resolve(), work, evidence)
            for index, scene in enumerate(args.scenes):
                capture(scene, source, work, evidence, metadata, small_probe=index == 0)


if __name__ == "__main__":
    main()
