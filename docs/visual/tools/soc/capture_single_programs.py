#!/usr/bin/env python3
"""Capture a group of SRAM programs with one pinned Single-Issue Verilator model.

As for capture_datapath.py, set CROSS and PATH, pass the original clean
replay build (--original), Verilator share directory (--kit), and a fresh
private output directory (--run). Use --group peripherals for spi-i2c and
dma-tcm. Publish only the JSON pairs under export/.
"""
import argparse
import hashlib
import json
import os
from functools import partial
from pathlib import Path
import tempfile

import capture_core_companion as capture
import capture_datapath as dp
import capture_replay as replay
import export_core_companion as companion
from capture_datapath import BASE, REPORT, fire, require

GROUPS = {
    "basic": ("uart-hello", "gpio-led-irq", "bus-fault-trap"),
    "peripherals": ("spi-i2c", "dma-tcm"),
}


def boundary_fields(group):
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
    if group == "peripherals":
        for prefix, path, names in (
            ("spi", "u_spi.", "ie tx_neg rx_neg lsb sample"),
            ("i2c", "u_i2c.", "phase sample rxack intf al"),
            ("tcm", "", "ext_fault ext_wdata ext_wmask"),
            ("tcm", "u_top.", "ext_itcm_go ext_dtcm_go itcm_enable itcm_addr itcm_ready itcm_rdata "
             "dtcm_enable dtcm_addr dtcm_write dtcm_rdata iext_valid dext_valid ibus_addr"),
            ("core", "u_top.", "iflush dcache_flush_busy"),
        ):
            for name in names.split():
                fields[prefix + "." + name] = "CPU(" + (path + name).replace(".", "__DOT__") + ")"
        fields["spi.sr0"] = "CPU(u_spi__DOT__sr)[0]"
    return fields


def make_probe(source, target, signals, *, fields, group):
    def core_probe(source, target, signals, *, fields, windows):
        capture.probe(source, target, signals, fields=fields,
                      windows={name: [(0, dp.LIMIT - 1)] for name in GROUPS[group]})

    dp.make_probe(source, target, signals, fields=fields, core_probe=core_probe)
    loopback = "top->spi_miso = top->spi_mosi;" if group == "peripherals" else None
    stimulate(target, loopback, """CPU(u_top__DOT__u_core__DOT__u_dispatch__DOT__dispatch_fire) &&
            CPU(u_top__DOT__u_core__DOT__inst_bits) == 0x00098063u""")


def stimulate(target, loopback, wait):
    main = target.read_text()

    def replace(old, new):
        nonlocal main
        require(main.count(old) == 1, "Unknown simulator entry")
        main = main.replace(old, new)

    # Install the SRAM load image after the reset ticks, before sampling T0.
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
            """ + wait + """) // beq s3,zero,.
            rise = cycles + 3;
        top->gpio_in = rise && cycles >= rise && cycles < rise + 8;
        top->eval();""")
    if loopback:
        # Settle all external inputs together before either pre-edge snapshot.
        pullups = """        top->i2c_scl_in = !top->i2c_scl_oe;
        top->i2c_sda_in = !top->i2c_sda_oe;"""
        replace(pullups, pullups + """
        """ + loopback + """
        top->eval();""")
    target.write_text(main)


def build(source, kit, work, run, group):
    capture.pinned(source)
    mapping = capture.setup_model(source, kit, work, run, fields=boundary_fields(group),
                                  make_probe=partial(make_probe, group=group))
    baseline = json.loads((capture.DATA / "proto-soc/core-traces/core-datapath.json").read_text())["meta"]
    provenance = baseline["provenance"]
    require(mapping["parameters"] == baseline["parameters"] and
            mapping["modelSha256"]["Vprotosoc__ALL.a"] == provenance["modelArchiveSha256"] and
            mapping["romSha256"] == provenance["bootRomSha256"], "Wrong model, parameters or ROM")
    binary = work / "Vprotosoc"
    (work / "Vsoc").rename(binary)
    return binary, capture.sha(binary), mapping


def simulate(binary, digest, scene, *, wide=False):
    scene.mkdir()
    name = scene.name
    src = name + ".S"
    (scene / src).write_bytes(Path(__file__).with_name(src).read_bytes())
    # objcopy uses load addresses. Only DMA writes the ITCM, while objdump
    # sees the real execution PCs in both independent instruction decoders.
    itcm = """
  .pattern 0x0f000ff0 : { *(.rodata) }
  ASSERT(SIZEOF(.pattern) == 16, "Invalid DMA pattern")
  image = .;
  .itcm 0x80000000 : AT(image) { *(.itcm) }
  ASSERT(SIZEOF(.itcm) == 16 && image + 16 <= 0x0f002000, "Invalid ITCM image")
""" if name == "dma-tcm" else ""
    (scene / "sram.ld").write_text("""ENTRY(_start)
SECTIONS {
  .text 0x0f000000 : { *(.text) }
  ASSERT(. <= 0x0f002000, "Program overlaps mailbox")
""" + itcm + """}
""")
    gcc = [replay.CROSS + "gcc", "-march=rv32im_zicsr_zifencei", "-mabi=ilp32",
           "-nostdlib", "-static", "-fno-pic"]
    capture.bounded([*gcc, "-c", src, "-o", name + ".o"], scene, scene / "build.log", 10)
    capture.bounded([*gcc, "-Wl,--no-relax,--build-id=none", "-T", "sram.ld", name + ".o",
                     "-o", name + ".elf"], scene, scene / "link.log", 10)
    extra = ["-j", ".pattern", "-j", ".itcm"] if itcm else []
    capture.bounded([replay.CROSS + "objcopy", "-O", "binary", "-j", ".text", *extra,
                     name + ".elf", name + ".bin"], scene, scene / "copy.log", 10)
    require(capture.sha(binary) == digest, "Simulator changed between runs")
    capture.bounded([binary, "-b", hex(BASE), name + ".bin", "-p", "0", "-m", str(dp.LIMIT)],
                    scene, scene / "run.log", 10, dict(os.environ, SOC_CORE_TEST=name))
    if not wide:
        (scene / "sample.raw").rename(scene / "samples.raw")


def serial_bookmarks(rows, first, changes):
    samples = [r for r in rows if r["spi.sample"]]
    require(len(samples) == 8 and all(r["spi.spi_ss_n"] == 0xfe and not r["spi.spi_sck"]
            and r["spi.spi_miso"] == (0x5a >> (7-i) & 1) for i, r in enumerate(samples)),
            "SPI mode 0 loopback")
    start, stop = [t for t in changes("i2c.i2c_sda_in")
                   if rows[t-1]["i2c.i2c_scl_in"] and rows[t]["i2c.i2c_scl_in"]]
    bits = [r for r in rows if r["i2c.state"] == 2 and r["i2c.sample"]]
    require(len(bits) == 8 and all(r["i2c.i2c_scl_in"] and
            r["i2c.i2c_sda_in"] == (0x4e >> (7-i) & 1) for i, r in enumerate(bits)),
            "I2C address bits")
    nack = first({"i2c.state": 3, "i2c.sample": 1, "i2c.i2c_scl_in": 1, "i2c.i2c_sda_in": 1})
    require(start < nack < stop and rows[nack+1]["i2c.rxack"], "I2C NACK")
    return [
        [first({"m0.rvalid": 1, "m0.rready": 1, "m0.rid": 0, "m0.rdata": 0x50534f43}),
         "读回 PSOC 标识", "PSOC ID response"],
        [first({"sys.scratch": 0x50534f43}), "暂存器更新", "SCRATCH updated"],
        [first({"spi.spi_ss_n": 0xfe}), "选中 SPI 从机 0", "Assert SPI SS0"],
        [changes("spi.spi_sck")[0], "SCK 首个上升沿", "First SCK rising edge"],
        [changes("spi.spi_mosi")[0], "MOSI 与 MISO 同步翻转", "MOSI and MISO toggle together"],
        [first({"plic.spi_irq": 1}), "SPI 拉高 IRQ4", "SPI raises IRQ4"],
        [first({"plic.pending": 8}), "PLIC 锁存 IRQ4", "PLIC latches IRQ4"],
        [first({"m0.rvalid": 1, "m0.rready": 1, "m0.rid": 0, "m0.rdata": 0x5a5a}),
         "RX0 低字节回送 0x5a", "RX0 loopback byte 0x5a"],
        [start, "I²C 起始条件", "I²C START"],
        [bits[0]["t"], "采样地址首位", "Sample first address bit"],
        [nack, "第九位采到无应答", "Sample NACK on the ninth clock"],
        [first({"plic.i2c_irq": 1}), "I²C 拉高 IRQ5", "I²C raises IRQ5"],
        [first({"plic.pending": 0x18}), "PLIC 锁存 IRQ5", "PLIC latches IRQ5"],
        [stop, "I²C 停止条件", "I²C STOP"],
        [changes("plic.i2c_irq")[-1], "清除 I²C 中断源", "Clear the I²C interrupt source"],
    ]


def tcm_bookmarks(rows, first, dispatch):
    grants = [r for r in rows if r["tcm.ext_valid"] and r["tcm.ext_grant"]]
    code = [0x00151293, 0x00550533, 0x00550513, 0x00008067]
    itcm, dtcm = 0x80000000, 0x80100000
    pattern = [itcm, dtcm, REPORT, 0x1000e000]
    for i, (r, word) in enumerate(zip(grants, code + pattern + pattern, strict=True)):
        bank = "itcm" if i < 4 else "dtcm"
        value = r["tcm.ext_wdata"] if i < 8 else rows[r["t"]+1]["tcm.ext_rdata"]
        require(not r["tcm.ext_fault"] and r[f"tcm.ext_{bank}_go"] and
                r["tcm.ext_addr"] == (itcm if i < 4 else dtcm) + 4*(i % 4) and
                r["tcm.ext_write"] == (i < 8) and value == word, "Invalid TCM grant")
    return [
        [first({"dma.start": 1}), "启动代码搬运", "Start code DMA"],
        [grants[0]["t"], "ITCM 旁路写入首字", "First ITCM external write grant"],
        [first({"dma.done_r": 1}), "代码搬运完成", "Code DMA done"],
        [first({"core.iflush": 1}), "执行指令屏障", "Execute fence.i"],
        [dispatch("inst_bits", 0x000980e7)[0],
         "跳入 ITCM", "Dispatch jalr to ITCM"],
        [first({"tcm.itcm_enable": 1}), "本地 ITCM 取指", "Local ITCM fetch"],
        [dispatch("inst_addr", 0x80000000)[0],
         "派发移位指令", "Dispatch slli from ITCM"],
        [first({"sram.mem_2004": 26}), "返回值 26 已写入", "Return value 26 in SRAM"],
        [grants[4]["t"], "DTCM 旁路写入首字", "First DTCM external write grant"],
        [first({"tcm.dtcm_enable": 1}), "CPU 本地读 DTCM", "Local CPU read from DTCM"],
        [grants[8]["t"], "DTCM 旁路读取首字", "First DTCM external read grant"],
        [grants[8]["t"]+1, "DTCM 首字返回旁路", "DTCM returns first word to external port"],
        [first({"sram.mem_2014": pattern[-1]}), "四字写回 SRAM", "All four words in SRAM"],
        [first({"m0.rvalid": 1, "m0.rready": 1, "m0.rid": 0, "m0.rdata": pattern[-1]}),
         "CPU 读回末字", "CPU receives last word"],
    ]


def events(name, rows):
    def first(pins):
        return next(r["t"] for r in rows if all(r[k] == v for k, v in pins.items()))

    def changes(key):
        return [b["t"] for a, b in zip(rows, rows[1:]) if a[key] != b[key]]

    def dispatch(field, value):
        return [r["t"] for r in rows for lane in range(r["core.dispatch_fire"].bit_length())
                if r["core.dispatch_fire"] & (1 << lane) and
                (r["core." + field] >> (32 * lane)) & 0xffffffff == value]

    marks = []
    metadata = {}
    traps = [r for r in rows if r["core.trap_valid"]]
    returns = dispatch("inst_bits", 0x30200073)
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
        wait = dispatch("inst_bits", 0x00098063)[0]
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
    elif name in GROUPS["peripherals"]:
        require(not traps and not returns, "Unexpected trap")
        metadata["pinStimulus"] = dict(spi_miso="spi_mosi", i2c_scl_in="!i2c_scl_oe",
                                       i2c_sda_in="!i2c_sda_oe", i2cSlaves=[], gpio_in=0)
        for r in rows:
            require(r["spi.spi_miso"] == r["spi.spi_mosi"] and not r["gpio.gpio_in"] and
                    all(r[f"i2c.i2c_{pin}_in"] == 1 - r[f"i2c.i2c_{pin}_oe"] for pin in ("scl", "sda")),
                    f"External wiring at T{r['t']}")
        marks = serial_bookmarks(rows, first, changes) if name == "spi-i2c" else tcm_bookmarks(rows, first, dispatch)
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
    if "pinStimulus" in soc:
        core["meta"]["pinStimulus"] = soc["pinStimulus"]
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
    parser.add_argument("--group", choices=GROUPS, default="basic")
    args = parser.parse_args()
    source, run = args.original.resolve(), args.run.resolve()
    require(not run.is_relative_to(capture.VISUAL) and not run.is_relative_to(source),
            "Use a separate private capture directory")
    os.umask(0o077)
    os.environ["GIT_OPTIONAL_LOCKS"] = "0"
    run.mkdir(mode=0o700)
    os.environ["TMPDIR"] = str(run)
    with tempfile.TemporaryDirectory(dir=run) as work:
        binary, digest, mapping = build(source, args.kit.resolve(), Path(work), run, args.group)
        for name in GROUPS[args.group]:
            simulate(binary, digest, run / name)
            export(source, run / name, mapping, digest)


if __name__ == "__main__":
    main()
