#!/usr/bin/env python3
"""Capture three SRAM programs with one pinned Single-Issue Verilator model.

As for capture_datapath.py, set CROSS and PATH, pass the original clean
replay build (--original), Verilator share directory (--kit), and a fresh
private output directory (--run). Publish only the six files under export/.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import tempfile

import capture_core_companion as capture
import capture_datapath as dp
import capture_replay as replay
import export_core_companion as companion
from capture_datapath import BASE, REPORT, fire, require

SCENES = ("uart-hello", "gpio-led-irq", "bus-fault-trap")


def boundary_fields():
    fields = dp.boundary_fields()
    for offset in (0x200c, 0x2010, 0x2014):
        fields[f"sram.mem_{offset:x}"] = dp.memory_word(offset)
    fields.update({
        "core.trap_mtval": "CPU(u_top__DOT__u_core__DOT__trap_mtval)",
        "core.dbg_mtval": "CPU(dbg_mtval)",
        "uart.dll": "CPU(u_uart__DOT__dll)",
        "uart.dlm": "CPU(u_uart__DOT__dlm)",
        "bridge.present": "CPU(u_apb__DOT__present)",
        "bridge.p_err": "CPU(u_apb__DOT__p_err)",
    })
    return fields


def make_probe(source, target, signals, *, fields):
    def core_probe(source, target, signals, *, fields, windows):
        capture.probe(source, target, signals, fields=fields,
                      windows={name: [(0, dp.LIMIT - 1)] for name in SCENES})

    dp.make_probe(source, target, signals, fields=fields, core_probe=core_probe)
    main = target.read_text()

    def replace(old, new):
        nonlocal main
        require(main.count(old) == 1, "Unknown simulator entry")
        main = main.replace(old, new)

    # Install just the ELF code after the reset ticks, before sampling T0.
    load = "    for (size_t i = 0; i < code.size(); ++i) lanes[i % 8][i / 8] = code[i];"
    replace(load, """
    const char *test = getenv("SOC_CORE_TEST");
    if (!test) return 2;
    const bool button = !strcmp(test, "gpio-led-irq");
    uint64_t rise = 0;
""")
    release = "    top->rst_n = 1;\n"
    replace(release, load + "\n" + release)
    # Remove the simulator's GPIO output loopback. Arm only when the CPU
    # dispatches the wait loop's self-branch after enabling the input.
    replace("    top->gpio_in = top->gpio_out | (force_recovery ? 0x8000 : 0);", """
        if (button && !rise && top->rst_n && CPU(u_gpio__DOT__enable) == 1 &&
            CPU(u_top__DOT__u_core__DOT__u_dispatch__DOT__dispatch_fire) &&
            CPU(u_top__DOT__u_core__DOT__inst_bits) == 0x00098063u) // beq s3,zero,.
            rise = cycles + 3;
        top->gpio_in = rise && cycles >= rise && cycles < rise + 8;
        top->eval();""")
    target.write_text(main)


def build(source, kit, work, run):
    capture.pinned(source)
    mapping = capture.setup_model(source, kit, work, run, fields=boundary_fields(), make_probe=make_probe)
    baseline = json.loads((capture.DATA / "proto-soc/core-traces/core-datapath.json").read_text())["meta"]
    provenance = baseline["provenance"]
    require(mapping["parameters"] == baseline["parameters"] and
            mapping["modelSha256"]["Vprotosoc__ALL.a"] == provenance["modelArchiveSha256"] and
            mapping["romSha256"] == provenance["bootRomSha256"], "Wrong model, parameters or ROM")
    binary = work / "Vprotosoc"
    (work / "Vsoc").rename(binary)
    return binary, capture.sha(binary), mapping


def simulate(binary, digest, scene):
    scene.mkdir()
    name = scene.name
    src = name + ".S"
    (scene / src).write_bytes(Path(__file__).with_name(src).read_bytes())
    (scene / "sram.ld").write_text("""ENTRY(_start)
SECTIONS {
  .text 0x0f000000 : { *(.text) }
  ASSERT(. <= 0x0f002000, "Program overlaps mailbox")
}
""")
    gcc = [replay.CROSS + "gcc", "-march=rv32im_zicsr_zifencei", "-mabi=ilp32",
           "-nostdlib", "-static", "-fno-pic"]
    capture.bounded([*gcc, "-c", src, "-o", name + ".o"], scene, scene / "build.log", 10)
    capture.bounded([*gcc, "-Wl,--no-relax,--build-id=none", "-T", "sram.ld", name + ".o",
                     "-o", name + ".elf"], scene, scene / "link.log", 10)
    capture.bounded([replay.CROSS + "objcopy", "-O", "binary", "-j", ".text",
                     name + ".elf", name + ".bin"], scene, scene / "copy.log", 10)
    require(capture.sha(binary) == digest, "Simulator changed between runs")
    capture.bounded([binary, "-b", hex(BASE), name + ".bin", "-p", "0", "-m", str(dp.LIMIT)],
                    scene, scene / "run.log", 10, dict(os.environ, SOC_CORE_TEST=name))
    (scene / "sample.raw").rename(scene / "samples.raw")


def events(name, rows):
    def first(pins):
        return next(r["t"] for r in rows if all(r[k] == v for k, v in pins.items()))

    def changes(key):
        return [b["t"] for a, b in zip(rows, rows[1:]) if a[key] != b[key]]

    marks = []
    metadata = {}
    traps = [r for r in rows if r["core.trap_valid"]]
    returns = [r["t"] for r in rows if r["core.dispatch_fire"] and r["core.inst_bits"] == 0x30200073]
    uart = [[r["t"], r["uart.wbyte"]] for r in rows if r["uart.thr_wr"]]
    payload = bytes(v for _, v in uart)
    require(payload == (b"HI\n" if name == "uart-hello" else b""), "Unexpected THR writes")
    if name == "uart-hello":
        require(not traps and not returns, "Unexpected trap")
        marks.append([first({"uart.lcr": 3}), "分频 1，8N1", "Divisor 1, 8N1"])
        # TXD is measured separately from THR. A frame starts on the first
        # falling edge after the shifter becomes busy, with 16 clocks/bit.
        starts = [t for t in changes("uart.uart_txd")
                  if not rows[t]["uart.uart_txd"] and not rows[t-2]["uart.tx_busy"]]
        frames = []
        for (t, byte), start, label in zip(uart, starts, ("H", "I", "LF"), strict=True):
            r = rows[t]
            require(t < start and r["uart.thr_push"] and not r["uart.loopback"] and
                    (r["uart.dll"], r["uart.dlm"], r["uart.lcr"]) == (1, 0, 3), "UART setup")
            bits = [0] + [(byte >> i) & 1 for i in range(8)] + [1]
            frame = rows[start:start+160]
            require(all(x["uart.uart_txd"] == bits[i//16] and x["uart.tx_busy"]
                        for i, x in enumerate(frame)), f"Invalid TXD frame at T{start}")
            frames.append(dict(byte=byte, start=start, stop=start+144 if len(frame) > 144 else None,
                               complete=len(frame) == 160))
            marks.extend([[t, f"THR 接收 {label}", f"THR accepts {label}"],
                          [start, f"{label} 起始位", f"{label} start bit"]])
        require(all(f["complete"] for f in frames[:2]), "Truncated greeting")
        metadata["txdFrames"] = frames
    elif name == "gpio-led-irq":
        rise, fall = changes("gpio.gpio_in")
        wait = first({"core.dispatch_fire": 1, "core.inst_bits": 0x00098063})
        require(rise == wait + 3 and fall == rise + 8 and rows[wait]["gpio.enable"] and
                all(r["gpio.gpio_in"] == int(rise <= r["t"] < fall) for r in rows), "Button pulse")
        metadata["gpioStimulus"] = dict(pin="gpio_in[0]", waitDispatch=wait, rise=rise, fall=fall)
        trap, = traps
        ret, = returns
        require(trap["core.trap_mcause"] == 0x8000000b, "Expected external interrupt")
        marks.extend([
            [first({"gpio.led": 0xa5}), "点亮 LED", "Light LEDs"],
            [first({"gpio.seg": 0x2026}), "显示 2026", "Display 2026"],
            [rise, "按键上升沿", "Button rising edge"],
            [first({"plic.gpio_irq": 1}), "GPIO 拉高 IRQ3", "GPIO raises IRQ3"],
            [first({"core.irq_external": 1, "plic.best_id": 3}), "PLIC 通知 CPU", "PLIC signals CPU"],
            [trap["t"], "进入外部中断", "External interrupt trap"],
            [first({"plic.claim_fire": 1, "m0.rdata": 3}), "认领 IRQ3", "Claim IRQ3"],
            [changes("gpio.pending")[-1], "清除按键挂起", "Clear button pending"],
            [first({"plic.w_fire": 1, "plic.wr_complete": 1, "m0.wdata": 3}),
             "完成 IRQ3", "Complete IRQ3"],
            [ret, "中断返回", "Return from interrupt"],
            [first({"gpio.led": 255, "gpio.seg": 1}), "更新灯和数码管", "Update LEDs and display"],
        ])
    else:
        for trap, ret, channel, resp, cause, address, label in zip(
                traps, returns, ("r", "b"), (3, 2), (5, 7), (0x90000000, 0x10006000),
                ("DECERR", "SLVERR"), strict=True):
            err, = [r for r in rows if fire(r, channel) and r[f"m0.{channel}resp"] == resp]
            require(err["t"] < trap["t"] < ret and trap["core.trap_mcause"] == cause and
                    trap["core.trap_mtval"] == address and rows[ret+1]["core.csr_redirect_pc"] ==
                    trap["core.trap_mepc"] + 4, f"Invalid {label} trap or recovery")
            marks.extend([[err["t"], f"{label} 响应", f"{label} response"],
                          [trap["t"], f"访问异常，原因 {cause}", f"Access fault, cause {cause}"],
                          [ret, "跳过故障指令", "Return past faulting instruction"]])
        values = [5, 0x90000000, 7, 0x10006000, 0x5a5]
        require([rows[-1][f"sram.mem_{offset:x}"] for offset in range(0x2004, 0x2018, 4)] == values,
                "SRAM fault log or recovery word")
        reads = [r for r in rows if fire(r, "r") and not r["m0.rid"] and not r["m0.rresp"]]
        require([r["m0.rdata"] for r in reads] == values, "SRAM readback")
        marks.extend([[reads[3]["t"], "读回第二个故障地址", "Read back second fault address"],
                      [reads[4]["t"], "正常 SRAM 读回", "Successful SRAM readback"]])

    write = rows[-4]
    require(fire(write, "w") and write["sram.w_fire"] and write["sram.a_we"] and
            write["sram.w_addr"] == REPORT-BASE and write["m0.wdata"] == 1 and
            all(r["sram.mem_2000"] == int(r["t"] > write["t"]) for r in rows), "Unstable PASS")
    marks.append([write["t"], "写入 PASS", "Store PASS"])
    return dict(metadata, bookmarks=sorted(marks), uart=uart, uartText=payload.decode("ascii"),
                uart_sha256=hashlib.sha256(payload).hexdigest())


def export(source, scene, mapping, digest):
    name = scene.name
    fields = mapping["boundary"]
    raw = replay.np.fromfile(scene / "soc.raw", dtype="<u4").reshape(-1, len(fields))
    samples = list(companion.decode(scene, mapping))
    rows, frames, previous = [], [], {}
    elf = scene / (name + ".elf")
    at = replay.instructions(dict(zip(fields, raw.T)), [elf])
    for t, (words, (boundary, pins, _)) in enumerate(zip(raw, samples, strict=True)):
        state = dict(zip(fields, map(int, words)))
        if not state["bridge.psel"]:
            state["bridge.prdata"] = None
        require(state["t"] == t and state == boundary, f"{name} boundary mismatch at T{t}")
        require(state["straps.boot_vector"] == state["reset.reset_vector"] == BASE and
                state["reset.rst"] == state["reset.rst_core"] == (t < 2) and
                state["straps.rst_n"] and not pins["top.clk"], f"{name} reset/edge at T{t}")
        delta = {k: v for k, v in state.items() if k != "t" and (k not in previous or previous[k] != v)}
        frames.append(dict(t=t, delta=delta, instructions=at(t)))
        rows.append(state)
        previous = state
    count = len(rows)
    log = scene / "run.log"
    require(f"cycles={count} stable=3 halted=0" in log.read_text(), "Unexpected stop")
    src = scene / (name + ".S")
    soc = dict(schema="proto-soc-replay/v1", id=name, soc=replay.SOC, core=replay.CORE,
               flags=replay.FLAGS, parameters=mapping["parameters"],
               verilator=replay.output("verilator", "--version"),
               compiler=replay.output(replay.CROSS + "gcc", "--version").splitlines()[0],
               source="tools/soc/" + src.name, elf={elf.name: capture.sha(elf)},
               log_sha256=capture.sha(log), cycles=count, boot=f"SRAM 0x{BASE:08x}",
               sample="pre-rising-edge", start_cycle=0, end_cycle=count-1, windows=[[0, count-1]],
               source_sha256=capture.sha(src), stimulus_sha256=capture.sha(src),
               image_sha256=capture.sha(scene / (name + ".bin")), simulator_sha256=digest,
               raw_sha256=capture.sha(scene / "soc.raw"), **events(name, rows), frames=frames, result="PASS")
    verified = dict(sampleSha256=capture.sha(scene / "samples.raw"), logSha256=soc["log_sha256"],
                    elf=soc["elf"], comparison=fields[1:])
    asm = companion.read_asm(replay.CROSS + "objdump", [elf])
    enums = companion.parse_ops(source / "single-issue/rtl/core/ops.vh")
    core = companion.build_companion(soc, mapping, verified, samples, asm, enums)
    core["meta"]["provenance"]["simulatorSha256"] = digest
    dest = scene.parent / "export"
    for folder in ("traces", "core-traces"):
        (dest / folder).mkdir(parents=True, exist_ok=True)
    (dest / "traces" / (name + ".json")).write_text(companion.compact_json(soc) + "\n", encoding="utf-8")
    companion.write_companion(core, dest / "core-traces" / (name + ".json"))
    print(name, count, "cycles,", sum(r["core.dispatch_fire"] for r in rows), "dispatches,",
          count * (len(fields)-1), "boundary values matched")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for key in ("original", "kit", "run"):
        parser.add_argument("--" + key, type=Path, required=True)
    args = parser.parse_args()
    source, run = args.original.resolve(), args.run.resolve()
    require(not run.is_relative_to(capture.VISUAL) and not run.is_relative_to(source),
            "Use a separate private capture directory")
    os.umask(0o077)
    os.environ["GIT_OPTIONAL_LOCKS"] = "0"
    run.mkdir(mode=0o700)
    os.environ["TMPDIR"] = str(run)
    with tempfile.TemporaryDirectory(dir=run) as work:
        binary, digest, mapping = build(source, args.kit.resolve(), Path(work), run)
        for name in SCENES:
            simulate(binary, digest, run / name)
            export(source, run / name, mapping, digest)


if __name__ == "__main__":
    main()
