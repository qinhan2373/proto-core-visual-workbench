#!/usr/bin/env python3
"""Capture the single-issue Datapath scene on the pinned, built replay SoC.

Set CROSS to the RV32 tool prefix and put the matching Verilator on PATH.
Use --original for the read-only directory containing soc/ and single-issue/,
--kit for share/verilator and --run for a fresh directory outside the site.
Only the two JSONs under export/ belong in data/proto-soc.
"""
import argparse
import fcntl
import hashlib
import json
import os
from pathlib import Path
import subprocess
import tempfile

import capture_core_companion as capture
import capture_replay as replay
import export_core_companion as companion

SCENE = "core-datapath"
BASE = 0x0f000000
REPORT = BASE + 0x2000
LIMIT = 1024
SOURCE = capture.VISUAL / "programs/multi-datapath.S"
SRAM = "g_sram_sp__DOT__u_sram__DOT__"
ICACHE = "top.g_icache.u_icache."
DCACHE = "top.g_dcache.u_dcache."


def require(condition, message):
    if not condition:
        raise ValueError(message)


def firmware(run):
    # Keep even the original comments unchanged. Only the LUI immediate moves.
    old = b"lui  s0, 0x80100"
    original = SOURCE.read_bytes()
    require(original.count(old) == 1, f"Expected exactly one {old!r} in {SOURCE.name}")
    adapted = Path(__file__).with_name(f"{SCENE}.S").read_bytes()
    require(adapted == original.replace(old, b"lui  s0, 0x0f002"),
            "core-datapath.S must match multi-datapath.S with only the LUI immediate changed to 0x0f002")
    (run / f"{SCENE}.S").write_bytes(adapted)
    (run / "sram.ld").write_text("""ENTRY(_start)
SECTIONS {
  .text 0x0f000000 : { KEEP(*(.text.init)) *(.text .text.*) }
  ASSERT(. <= 0x0f002000, "Program overlaps mailbox")
}
""")
    gcc = [replay.CROSS + "gcc", "-march=rv32im_zicsr_zifencei", "-mabi=ilp32",
           "-nostdlib", "-static", "-fno-pic"]
    for name, src in (("reference", SOURCE), (SCENE, f"{SCENE}.S")):
        # A single GCC invocation records a random ccXXXXXX.o in the ELF
        # symbol table. Use a stable basename so the provenance is repeatable.
        obj = name + ".o"
        capture.bounded([*gcc, "-c", src, "-o", obj], run, run / (name + ".build"), 10)
        capture.bounded([*gcc, "-Wl,--no-relax,--build-id=none", "-T", "sram.ld",
                         obj, "-o", name + ".elf"], run, run / (name + ".link"), 10)
        (run / obj).unlink()
        capture.bounded([replay.CROSS + "objcopy", "-O", "binary", name + ".elf", name + ".bin"],
                        run, run / (name + ".copy"), 10)
    ref = (run / "reference.bin").read_bytes()
    code = (run / f"{SCENE}.bin").read_bytes()
    require(len(code) == len(ref) == 45 * 4 and
            int.from_bytes(ref[16:20], "little") == 0x80100437 and
            code == ref[:16] + (0x0f002437).to_bytes(4, "little") + ref[20:],
            "Unexpected linked instruction or additional change")
    capture.bounded([replay.CROSS + "objdump", "-d", "-M", "no-aliases", f"{SCENE}.elf"],
                    run, run / "disassembly.txt", 10)


def lane(index):
    return f"CPU({SRAM}u_array__DOT__g_lane__BRA__{index}__KET____DOT__mem)"


def memory_word(offset):
    """Read a word aligned to four bytes in the eight independent SRAM lanes."""
    require(offset % 4 == 0 and 0 <= offset < 0x4000, "Unaligned or out-of-range SRAM word")
    return "(" + " | ".join(
        f"(uint32_t({lane((offset + j) % 8)}[{offset // 8}]) << {8 * j})"
        for j in range(4)) + ")"


def boundary_fields():
    fields = replay.FIELDS.copy()
    for name in "w_fire w_addr w_hi a_en a_we a_idx a_ws a_wd b_pend".split():
        fields["sram." + name] = f"CPU({SRAM}{name})"
    fields["sram.a_wd_hi"] = fields["sram.a_wd"] + " >> 32"
    for offset in (0x2000, 0x2004, 0x2008):
        fields[f"sram.mem_{offset:x}"] = memory_word(offset)
    for cache, names in (("icache", "ibus_fire ibus_addr hit"), ("dcache", "cacheable u_start")):
        for name in names.split():
            fields[f"{cache}.{name}"] = f"CPU(u_top__DOT__g_{cache}__DOT__u_{cache}__DOT__{name})"
    return fields


def make_probe(source, target, signals, *, fields, core_probe=capture.probe, soc_words=None):
    # Preserve the upstream reset, clock, models, and Stage 1 sample site.
    core_probe(source, target, signals, fields=fields, windows={SCENE: [(0, LIMIT-1)]})
    main = target.read_text()

    def replace(start, end, value):
        nonlocal main
        begin = main.index(start)
        main = main[:begin] + value + main[main.index(end, begin):]

    # Load only the linked instructions before reset. The data/report words
    # are never initialized by the harness. All later accesses use the RTL.
    replace("    FILE *fp = fopen(img", "    top->boot_vector = boot;", """
    const auto code = read_file(img);
    if (code.empty() || code.size() > 0x2000 || boot != 0x0f000000u) return 2;
    Vprotosoc *top = new Vprotosoc;
    uint8_t *lanes[] = {
""" + ",\n".join(f"        &{lane(i)}[0]" for i in range(8)) + """
    };
    for (size_t i = 0; i < code.size(); ++i) lanes[i % 8][i / 8] = code[i];
    unsigned stable = 0;
""")
    # Read a separate SoC snapshot directly from hardware. Neither decoder
    # reads the other's JSON. The second stream includes full native CPU pins
    # and the previous dispatch for each unit, from capture.probe above.
    edge = "        top->clk = 1; top->eval();"
    require(main.count(edge) == 1, "Unknown clock site")
    if soc_words is None:
        soc_words = fields.values()
    words = ",\n".join(f"static_cast<uint32_t>({expr})" for expr in soc_words)
    main = main.replace(edge, """
        if (top->rst_n) {
            static FILE *soc = fopen("soc.raw", "wb");
            const uint32_t boundary[] = {
""" + words + """
            };
            if (!soc || fwrite(boundary, sizeof boundary, 1, soc) != 1) abort();
            stable = """ + memory_word(0x2000) + """ == 1 ? stable + 1 : 0;
        }
""" + edge)
    # This program ends in a report loop, never ebreak. Stop only after
    # observing the real array value on consecutive pre-rising edges.
    replace("        if (top->halted)", "    if (trace) fclose(trace);", """
        if (stable >= 3 || top->halted) break;
    }
    printf("[soc] cycles=%llu stable=%u halted=%u minstret=%llu\\n",
           (unsigned long long)cycles, stable, unsigned(top->halted),
           (unsigned long long)CPU(dbg_minstret));
    const bool good = stable >= 3 && !top->halted;
""")
    target.write_text(main.replace("    if(recovered) return 0;\n", ""))


def simulate(source, kit, run):
    capture.pinned(source)
    scene = run / SCENE
    scene.mkdir()
    firmware(scene)
    with tempfile.TemporaryDirectory(prefix="build-", dir=run) as directory:
        work = Path(directory)
        mapping = capture.setup_model(source, kit, work, run, fields=boundary_fields(),
                                      make_probe=make_probe)
        baseline = json.loads((capture.DATA / "proto-soc/core-traces/timer-uart.json").read_text())
        expected = baseline["meta"]["provenance"]
        require(mapping["modelSha256"]["Vprotosoc__ALL.a"] == expected["modelArchiveSha256"]
                and mapping["romSha256"] == expected["bootRomSha256"],
                "Unexpected replay model or boot ROM")
        env = dict(os.environ, SOC_CORE_TEST=SCENE)
        args = [work / "Vsoc", "-b", hex(BASE), scene / f"{SCENE}.bin", "-p", "0", "-m"]
        try:
            capture.bounded([*args, "64"], work, scene / "probe.log", 10, env)
        except subprocess.CalledProcessError as exc:
            if exc.returncode != 1 or "cycles=64 stable=0 halted=0" not in (scene / "probe.log").read_text():
                raise
        else:
            raise ValueError("Unexpected early stop")
        prefix = {name: (work / name).read_bytes() for name in ("sample.raw", "soc.raw")}
        capture.bounded([*args, str(LIMIT)], work, scene / "run.log", 10, env)
        for name, start in prefix.items():
            raw = work / name
            require(start and raw.read_bytes().startswith(start), f"Probe drift in {name}")
            raw.rename(scene / ("samples.raw" if name == "sample.raw" else name))


def check_samples(rows, samples):
    """Compare the full boundary streams and the matching CPU pins independently."""
    aliases = {"core.dbg_fetch_pc": "top.u_core.u_ifu.fetch_pc",
               "core.dispatch_fire": "top.u_core.u_dispatch.dispatch_fire",
               "reset.rst_core": "top.rst", "reset.reset_vector": "top.reset_vector"}
    for counter in ("mcycle", "minstret", "mepc", "mcause"):
        aliases["core.dbg_" + counter] = "top.u_core.u_csr." + counter + "_r"
    prefix = {"core": "top.u_core.", "m0": "top.axi_", "icache": ICACHE, "dcache": DCACHE}
    for key in rows[0]:
        group, _, member = key.partition(".")
        if group in prefix:
            aliases.setdefault(key, prefix[group] + member)
    quiet = ("core.irq_timer core.irq_external core.irq_software core.trap_valid core.trap_pending "
             "bridge.psel tcm.ext_valid rom.rd_busy dma.busy_r uart.thr_wr "
             "m1.arvalid m1.rvalid m1.awvalid m1.wvalid m1.bvalid").split()
    quiet.extend(k for k in rows[0] if k.startswith("plic."))
    for t, (state, (boundary, pins, _)) in enumerate(zip(rows, samples, strict=True)):
        require(state["t"] == t and state == boundary, f"Boundary drift at T{t}")
        for key, pin in aliases.items():
            require(state[key] == pins[pin], f"{key} differs from {pin} at T{t}")
        require(state["straps.boot_vector"] == state["reset.reset_vector"] == BASE and
                state["straps.rst_n"] and state["reset.rst"] == state["reset.rst_core"] == (t < 2)
                and not pins["top.clk"], f"Reset/edge at T{t}")
        require(not any(state[key] for key in quiet), f"Unexpected trap, IRQ or device at T{t}")
        if state["core.dbus_valid"]:
            require(not state["dcache.cacheable"] and REPORT <= state["core.dbus_addr"] <= REPORT+9,
                    f"Wrong data route at T{t}")


def fire(row, channel):
    return row[f"m0.{channel}valid"] and row[f"m0.{channel}ready"]


def bookmarks(rows):
    """Find handshakes, array writes, a loop hit and a CSR transfer in the samples."""
    ar, aw, w, b = ([r for r in rows if fire(r, ch)] for ch in ("ar", "aw", "w", "b"))
    require(ar[0]["m0.araddr"] == BASE and ar[0]["m0.arid"] == 1 and
            all(r["xbar.s0_art"] == 2 and BASE <= r["m0.araddr"] < BASE + 0x4000 for r in ar),
            "Expected instruction fetch and SRAM-only reads")
    require([r["m0.araddr"] - REPORT for r in ar if not r["m0.arid"]] == [4, 8, 8, 9, 9],
            "Expected LW, LH, LHU, LB and LBU")
    require([r["t"] for r in rows if r["sram.a_en"] and r["sram.a_we"]] ==
            [r["t"] for r in w], "Array write without W transfer")
    expected = [(4, 21, 15), (8, 0xffffff04, 3), (0, 1, 15)]
    for a, data, resp, (offset, value, mask) in zip(aw, w, b, expected, strict=True):
        addr = REPORT + offset
        require(a["t"] < data["t"] < resp["t"] and a["m0.awaddr"] == addr and
                a["xbar.s0_awt"] == 2 and a["xbar.aw_fire"] and not a["m0.awlen"] and
                all(r["xbar.wr_busy"] and not r["xbar.wr_g"] and r["xbar.wr_t"] == 2
                    for r in (data, resp)) and resp["xbar.b_fire"] and not resp["m0.bresp"] and
                resp["core.lsu_store_retire"], f"AW/B route for {addr:#x}")
        require(data["xbar.w_fire"] and data["sram.w_fire"] and data["m0.wlast"] and
                data["m0.wstrb"] == mask and data["sram.a_ws"] == mask << (offset % 8) and
                data["m0.wdata"] == data["sram.a_wd"] == data["sram.a_wd_hi"] == value and
                data["sram.w_addr"] == addr - BASE and data["sram.a_idx"] == (addr - BASE) >> 3,
                f"SRAM lanes for {addr:#x}")
        word = f"sram.mem_{addr-BASE:x}"
        stored = value & (0xffff if mask == 3 else 0xffffffff)
        require(all(r[word] == (0 if r["t"] <= data["t"] else stored) for r in rows),
                f"Unexpected stored data for {addr:#x}")
    require(len(rows) - w[2]["t"] - 1 >= 3, "Report not stable")
    loop = next(r for r in rows if r["icache.hit"] and r["icache.ibus_fire"] and
                r["icache.ibus_addr"] == BASE + 0x94 and r["core.bru_valid"] and
                r["core.dispatch_fire"] and not r["m0.arvalid"])
    csr = next(r for r in rows if r["core.csr_valid"] and r["core.dispatch_fire"] and
               r["core.csr_retire"] and r["core.inst_addr"] == BASE + 0x6c)
    return [[ar[0]["t"], "首次取指", "First fetch"], [w[0]["t"], "字写入 SRAM", "Word store to SRAM"],
            [loop["t"], "循环取指命中", "Loop I-cache hit"], [w[1]["t"], "半字写入", "Halfword store"],
            [csr["t"], "读写 mscratch", "Access mscratch"], [w[2]["t"], "写入 PASS", "Store PASS"]]


def check_path(core, samples):
    # Compare the observed dispatch stream with the program's successful path.
    # The final jump starts another report, still in flight at the stop edge.
    issued = [i for i in core["instructions"] if i["dispatch"] is not None]
    # Zero-based word indices: through jal, sum_multiples and three loop
    # iterations, ret, the remaining checks, then report/j/report.
    path = [*range(10), 35, 36] + [37, 38, 39, 40] * 3 + [41, *range(10, 35), 43, 44, 43]
    require([int(i["pc"], 16) for i in issued] == [BASE + 4*n for n in path] and
            all(i["retired"] and not i["fault"] for i in issued[:-1]) and
            issued[-1]["complete"] is None and issued[-1]["dispatch"] == len(samples)-1,
            "Incorrect instruction path or retirement")
    rejected = [i for i in core["instructions"] if i["dispatch"] is None]
    require(len(rejected) == 1 and int(rejected[0]["pc"], 16) == BASE + 0xa8 and
            rejected[0]["killed"] is not None and not rejected[0]["retired"] and
            rejected[0]["wb"] is None, "Incorrect speculative fail path")
    for i in issued:
        word = int(i["inst"], 16)
        rd = None if (word & 0x7f) in (0x23, 0x63) else (word >> 7) & 31
        require(i["rd"] == rd, f"Incorrect rd for {i['pc']}")
        require(bool(i["wb"]) == bool(rd), f"Incorrect writeback for {i['pc']}")
        if i["wb"]:
            k = i["wb"]["cycle"]
            require(i["wb"]["addr"] == rd and
                    samples[k+1][1][f"top.u_core.u_regfile.regs[{rd}]"] == int(i["wb"]["data"], 16),
                    f"Register write at T{k}")
    require([i["wb"]["data"] for i in issued if i["op"] in ("lw", "lh", "lhu", "lb", "lbu")] ==
            ["00000015", "ffffff04", "0000ff04", "ffffffff", "000000ff"], "Load results")
    require([i["wb"]["data"] for i in issued if i["unit"] == "csr" and i["wb"]] ==
            ["0000007e", "0000007f", "0000007e"], "mscratch results")


def export(source, run, scene):
    mapping = json.loads((run / "signal-map.json").read_text())
    fields = mapping["boundary"]
    raw = replay.np.fromfile(scene / "soc.raw", dtype="<u4").reshape(-1, len(fields))
    rows = [dict(zip(fields, map(int, row))) for row in raw]
    for state in rows:
        if not state["bridge.psel"]:
            state["bridge.prdata"] = None
    samples = list(companion.decode(scene, mapping))
    check_samples(rows, samples)
    elf = scene / f"{SCENE}.elf"
    image = scene / f"{SCENE}.bin"
    # SoC owners are found by searching preceding issues in the boundary
    # stream. CPU owners use the separately sampled per-unit issue context.
    at = replay.instructions(dict(zip(fields, raw.T)), [elf])
    frames = []
    previous = {}
    for t, state in enumerate(rows):
        delta = {k: v for k, v in state.items() if k != "t" and (k not in previous or previous[k] != v)}
        frames.append(dict(t=t, delta=delta, instructions=at(t)))
        previous = state
    count = len(rows)
    require(f"cycles={count} stable=3 halted=0" in (scene / "run.log").read_text(),
            "Unexpected capture stop")
    soc = dict(schema="proto-soc-replay/v1", id=SCENE, soc=replay.SOC, core=replay.CORE,
               flags=replay.FLAGS, parameters=mapping["parameters"],
               verilator=replay.output("verilator", "--version"),
               compiler=replay.output(replay.CROSS + "gcc", "--version").splitlines()[0],
               source="programs/" + SOURCE.name, elf={elf.name: capture.sha(elf)},
               log_sha256=capture.sha(scene / "run.log"), cycles=count, boot=f"SRAM 0x{BASE:08x}",
               sample="pre-rising-edge", start_cycle=0, end_cycle=count-1, windows=[[0, count-1]],
               bookmarks=bookmarks(rows), uart=[], uartText="", frames=frames,
               source_sha256=capture.sha(SOURCE), stimulus_sha256=capture.sha(scene / f"{SCENE}.S"),
               image_sha256=capture.sha(image), uart_sha256=hashlib.sha256(b"").hexdigest(), result="PASS")
    verified = dict(scene=SCENE, frames=count, sampleSha256=capture.sha(scene / "samples.raw"),
                    socSha256=capture.sha(scene / "soc.raw"), elf=soc["elf"],
                    imageSha256=soc["image_sha256"], logSha256=soc["log_sha256"],
                    comparison={k: dict(equal=count, mismatch=0, firstMismatch=None) for k in fields[1:]})
    asm = companion.read_asm(replay.CROSS + "objdump", [elf])
    enums = companion.parse_ops(source / "single-issue/rtl/core/ops.vh")
    core = companion.build_companion(soc, mapping, verified, samples, asm, enums)
    check_path(core, samples)
    (scene / "comparison.json").write_text(json.dumps(verified, indent=2) + "\n")
    dest = run / "export"
    dest.mkdir()
    for folder in ("traces", "core-traces"):
        (dest / folder).mkdir()
    (dest / "traces" / f"{SCENE}.json").write_text(companion.compact_json(soc) + "\n", encoding="utf-8")
    companion.write_companion(core, dest / "core-traces" / f"{SCENE}.json")
    print(f"{SCENE}: {count} frames, {len(fields)-1} boundary fields, {len(core['signals'])} pins, "
          f"bookmarks {[t for t, _, _ in soc['bookmarks']]}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--original", type=Path, required=True)
    parser.add_argument("--kit", type=Path, required=True)
    parser.add_argument("--run", type=Path, required=True)
    args = parser.parse_args()
    os.umask(0o077)
    os.environ["GIT_OPTIONAL_LOCKS"] = "0"
    run = args.run.resolve()
    source = args.original.resolve()
    require(not run.is_relative_to(capture.VISUAL) and not run.is_relative_to(source),
            "Use a separate private capture directory")
    with (run.parent / "capture.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        run.mkdir(mode=0o700)
        os.environ["TMPDIR"] = str(run)
        simulate(source, args.kit.resolve(), run)
        export(source, run, run / SCENE)


if __name__ == "__main__":
    main()
