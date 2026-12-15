#!/usr/bin/env python3
"""Run from a disposable directory containing clean soc/ and single-issue/ clones.
Set CROSS to the RISC-V toolchain prefix. Requires Verilator, numpy, make.
python3 capture_replay.py run && python3 capture_replay.py export
Only the test stimulus and simulation harness get temporary companions.
"""
import hashlib
import json
import os
import re
import subprocess as sp
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import tool_process

SOC = "1b76001fa6293f4de9ac0cd3bb10e0ae4dc4e678"
CORE = "6347db3f710ded93924461f94d4d3d599018920a"
FLAGS = ("BRANCH=single-issue ICACHE=4 DCACHE=4 ICACHE_LINE=32 DCACHE_LINE=32 "
         "SRAM_SP=1 SDRAM_CTRL=1 SDRAM_DQ=16 WSRAM_AW=0 JOBS=4 EXTRA_VFLAGS=--public-flat-rw")
TESTS = {"timer-uart": "timer_irq", "plic-irq": "plic_irq",
         "dma-coherence": "dma_irq_demo", "nor-sdram": "nor_ram"}
TEST = Path("soc/tests/build").resolve()
BOOT = Path("soc/sw/boot/build").resolve()
CROSS = os.environ.get("CROSS", "riscv32-none-elf-")
FIELDS = {"t": "cycles"}
AXI = ("arvalid arready araddr arlen arid rvalid rready rdata rresp rid rlast "
       "awvalid awready awaddr awlen awid wvalid wready wdata wstrb wlast bvalid bready bresp bid")


def add(group, path, names, pins=False):
    for name in names.split():
        sig = (path + name).replace(".", "__DOT__")
        FIELDS[group + "." + name] = "top->" + sig if pins else f"CPU({sig})"


add("core", "", "dbg_fetch_pc dbg_minstret dbg_mcycle dbg_mcause dbg_mepc irq_timer irq_software irq_external")
add("core", "u_top.u_core.", "inst_valid inst_ready inst_bits inst_addr alu_valid bru_valid csr_valid "
    "mlu_valid dvu_valid lsu_valid alu_wb_valid bru_retire csr_retire mlu_wb_valid dvu_wb_valid "
    "lsu_wb_valid lsu_store_retire retire_cnt trap_valid trap_mepc trap_mcause trap_pending "
    "csr_redirect_valid csr_redirect_pc dbus_valid dbus_addr dbus_cbo dbus_write dbus_ready "
    "bru_in_flight csr_in_flight mlu_in_flight dvu_in_flight lsu_in_flight")
add("core", "u_top.u_core.u_dispatch.", "dispatch_fire")
add("reset", "", "rst rst_core reset_vector")
add("straps", "", "boot_vector rst_n", True)
add("tcm", "", "ext_valid ext_write ext_addr ext_grant ext_rdata")
add("tcm", "u_tcm_slave.", "state")
add("rom", "u_bootrom.", "rd_busy")
add("sram", "g_sram_sp.u_sram.", "r_busy w_busy rd_go")
add("m0", "c_", AXI)
add("m1", "d_", AXI)
add("xbar", "u_xbar.", "ar_g ar_v ar_t ar_fire s0_art s1_art s0_awt s1_awt r_sel0 r_sel1 "
    "wr_busy wr_g wr_t w_t w_g aw_v aw_fire w_fire b_fire")
add("bridge", "u_apb.", "state addr win")
add("bridge", "", "psel penable pwrite paddr pwdata pstrb pready")
FIELDS["bridge.prdata"] = "CPU(psel) ? CPU(prdata)[__builtin_ctz(CPU(psel))] : 0"
add("plic", "", "uart_irq nor_irq gpio_irq spi_irq i2c_irq dma_irq")
add("plic", "u_plic.", "pending enable claimed threshold best_id best_prio claim_fire wr_complete w_fire")
for i in range(8):
    FIELDS[f"plic.prio{i+1}"] = f"CPU(u_plic__DOT__prio)[{i}]"
add("clint", "u_clint.", "mtime mtimecmp msip wr_addr rd_addr")
for field in ("mtime", "mtimecmp"):
    FIELDS["clint." + field + "_hi"] = FIELDS["clint." + field] + " >> 32"
add("uart", "u_uart.", "tx_cnt rx_cnt lsr ier lcr wbyte thr_wr thr_push loopback tx_busy")
add("uart", "", "uart_txd uart_rxd", True)
add("gpio", "u_gpio.", "led seg pending enable")
add("gpio", "", "gpio_in gpio_out seg_out", True)
add("spi", "u_spi.", "char_len busy bits_left divider ss")
add("spi", "", "spi_mosi spi_miso spi_sck spi_ss_n", True)
add("i2c", "u_i2c.", "prer en ien txr rxr state busy tip")
add("i2c", "", "i2c_scl_in i2c_sda_in i2c_scl_oe i2c_sda_oe", True)
add("sys", "u_sysctrl.", "rvec core_rst scratch")
add("dma", "u_dma.", "src_r dst_r len_r ie_r busy_r done_r err_r state cur_src cur_dst left chunk rbeat wbeat start")
add("nor", "u_nor.", "state opcode address owner_xip remaining data_pos rd_busy rd_ready rd_left "
    "refill_data byte_pending lock done error")
add("nor", "", "nor_cs_n nor_sck nor_io_in nor_io_out nor_io_oe", True)
add("sdram", "g_sdram_ctrl.u_sdram.", "state cmd_r open_rb ref_due wr_off rd_iss_off run_write rd_busy")
add("sdram", "", "sdram_cke sdram_cs_n sdram_ras_n sdram_cas_n sdram_we_n sdram_addr sdram_ba "
    "sdram_dqm sdram_dq_in sdram_dq_out sdram_dq_oe", True)


def output(*args):
    return tool_process.check_output(args, timeout=30, text=True).strip()


def verify_sources():
    for folder, expected in (("soc", SOC), ("single-issue", CORE)):
        assert output("git", "-C", folder, "rev-parse", "HEAD") == expected
        tool_process.run(["git", "-C", folder, "diff", "--exit-code", "HEAD", "--"], timeout=30, check=True)


def probe():
    # main.cpp settles the SoC and both external models before this clock edge.
    main = Path("soc/sim/main.cpp").read_text()
    edge = "        top->clk = 1; top->eval();"
    assert main.count(edge) == 1
    Path("soc/sim/replay.cpp").write_text(main.replace(edge, '        #include "capture.inc"\n' + edge))
    row = ",\n".join(f"static_cast<uint32_t>({v})" for v in FIELDS.values())
    Path("soc/sim/capture.inc").write_text("""
if (top->rst_n) {
    static FILE *dump = getenv("SOC_DUMP") ? fopen(getenv("SOC_DUMP"),"wb") : nullptr;
    if (dump) {
        const uint32_t row[] = {
""" + row + """
        };
        if (fwrite(row, sizeof(row), 1, dump) != 1) abort();
    }
}
""")


def run():
    verify_sources()
    probe()
    test = Path("soc/tests/dma_coherence.c").read_text()
    ctrl = "wr32(DMA_BASE + 0x0c, 1);"
    assert test.count(ctrl) == 1
    Path("soc/tests/dma_irq_demo.c").write_text(test.replace(ctrl, ctrl.replace(", 1", ", 3")))
    tool_process.run(["make", "-C", "soc/sw/boot", BOOT/"rom.hex", BOOT/"stage2.bin"], timeout=1200, check=True)
    tool_process.run(["make", "-C", "soc/tests", "-j3", *(TEST/(x+".bin") for x in
            ("dma_coherence", "timer_irq", "plic_irq", "dma_irq_demo", "nor_access.ram"))], timeout=1200, check=True)
    tool_process.run(["python3", "soc/sw/tools/boot_image.py", "pack", "--stage2", BOOT/"stage2.bin",
            "--app", TEST/"nor_access.ram.bin", "--output", "nor_ram.bin"], timeout=120, check=True)
    tool_process.run(["make", "-C", "soc/sim", *FLAGS.split(),
            "CSRCS="+str(Path("soc/sim/replay.cpp").resolve())], timeout=1200, check=True)
    for test in ["dma_coherence", *TESTS.values()]:
        args = ["nor_ram.bin"] if test == "nor_ram" else ["-b", "0x30000000", TEST/(test+".bin")]
        env = os.environ.copy()
        if test != "dma_coherence":
            env["SOC_DUMP"] = test+".raw"
        with open(test+".log", "wb") as log:
            tool_process.run(["soc/build/single-issue/Vsoc", *args, "-m", "10000000", "-p", "0"], timeout=180,
                   stdout=log, stderr=sp.STDOUT, env=env, check=True)
        assert "HIT GOOD TRAP" in Path(test+".log").read_text()


def columns(test):
    raw = np.memmap(test+".raw", dtype="<u4", mode="r").reshape(-1, len(FIELDS))
    return {key: raw[:, i] for i, key in enumerate(FIELDS)}


# Absolute pre-edge windows in these exact binaries. Each bookmark is asserted
# against the sample by check_soc_traces.mjs. Do not concatenate windows into fictitious clocks.
WINDOWS = {
    "timer_irq": [(39742, 39823), (42144, 42215), (73952, 74044), (98888, 98934), (99462, 99519)],
    "plic_irq": [(41680, 41759), (56121, 56200), (68652, 68731), (71063, 71142)],
    "dma_irq_demo": [(30497, 30536), (36806, 36857), (45602, 45653), (48012, 48138),
                     (48856, 48917), (51272, 51325)],
    "nor_ram": [(80720, 81006), (531884, 531927), (622127, 622180), (622324, 622365)],
}
MARKS = {
    "timer_irq": [(39754, "写 mtimecmp", "Write mtimecmp"), (39762, "定时中断", "Timer trap"),
                  (42153, "进入服务程序", "Enter ISR"), (73970, "置位 msip", "Set msip"),
                  (73973, "软件中断", "Software trap"), (98902, "串口输出", "UART output")],
    "plic_irq": [(41696, "UART 拉高 IRQ1", "UART raises IRQ1"), (41699, "外部中断", "External trap"),
                 (56138, "读 CLAIM", "Read CLAIM"), (68670, "清除中断源", "Clear source"),
                 (71083, "写 COMPLETE", "Write COMPLETE")],
    "dma_irq_demo": [(30511, "CPU 写源数据", "CPU store"), (36819, "清理 D-Cache", "Clean D-Cache"),
                     (48026, "启动 DMA", "Start DMA"),
                     (48105, "双主控并发", "M0 + M1"), (48881, "完成 · IRQ6", "Done · IRQ6"),
                     (51292, "失效目标行", "Invalidate line")],
    "nor_ram": [(80726, "XIP 读请求", "XIP request"), (80928, "NOR 串行读", "NOR serial read"),
                (531896, "SDRAM 写", "SDRAM write"), (622143, "SDRAM 读", "SDRAM read"),
                (622159, "预充电", "Precharge"), (622341, "刷新", "Refresh")],
}


def digest(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def instructions(c, elfs):
    asm = {}
    for elf in elfs:
        disasm = output(CROSS+"objdump", "-d", "-M", "no-aliases", elf)
        for line in disasm.splitlines():
            match = re.match(r"\s*(\w+):\s+([0-9a-f]{8})\s+(.+)", line)
            if match:
                pc, word, op = match.groups()
                asm[int(pc, 16), int(word, 16)] = " ".join(op.split("#")[0].split("<")[0].split())
    units = ("alu", "bru", "csr", "mlu", "dvu", "lsu")
    issues = {u: np.flatnonzero(c[f"core.{u}_valid"] & c["core.dispatch_fire"]) for u in units}
    assert np.array_equal(np.diff(c["core.dbg_minstret"]), c["core.retire_cnt"][:-1])

    def at(i):
        active = []
        for u in units:
            fire = c[f"core.{u}_valid"][i] and c["core.dispatch_fire"][i]
            done = c[f"core.{u}_"+("retire" if u in ("bru", "csr") else "wb_valid")][i]
            if u == "lsu":
                done = done or c["core.lsu_store_retire"][i]
            if done or (u != "alu" and c[f"core.{u}_in_flight"][i]):
                idx = issues[u].searchsorted(i) - 1
                assert idx >= 0
                active.append((u, int(issues[u][idx]), "retire" if done else "ex"))
            if fire:
                active.append((u, i, "issue"))
        assert sum(stage == "retire" for _, _, stage in active) == c["core.retire_cnt"][i]
        result = []
        for u, t, stage in active:
            pc, word = int(c["core.inst_addr"][t]), int(c["core.inst_bits"][t])
            assert (pc, word) in asm, (t, hex(pc), hex(word))
            result.append(dict(unit=u, issue=t, pc=pc, word=word, asm=asm[pc, word], stage=stage))
        return result
    return at


def dma_audit(c):
    def beats(channel, fields):
        idx = np.flatnonzero(c["m1."+channel+"valid"] & c["m1."+channel+"ready"])
        return [[int(t), *(int(c["m1."+name][t]) for name in fields.split())] for t in idx]
    ledger = {ch: beats(ch, fields) for ch, fields in dict(ar="araddr arlen", aw="awaddr awlen",
              r="rdata rlast rresp", w="wdata wlast wstrb", b="bresp").items()}
    assert [r[1] for r in ledger["r"]] == [w[1] for w in ledger["w"]]
    assert "dma_coherence: PASS" in Path("dma_coherence.log").read_text()
    def accepted(m):
        return np.bitwise_or.reduce([c[f"{m}.{ch}valid"] & c[f"{m}.{ch}ready"]
                                     for ch in ("ar", "aw", "r", "w", "b")])
    ledger["concurrent"] = np.flatnonzero(accepted("m0") & accepted("m1")).tolist()
    ledger["baseline"] = "dma_coherence: PASS"
    ledger["stimulus"] = "DMA CTRL 1 -> 3 (enable IRQ6, preserve polling)"
    return ledger


def extract(name, test):
    c = columns(test)
    log = Path(test+".log").read_bytes()
    uart = log.split(b"\n", 1)[1].split(b"\n[soc] HALTED")[0]
    writes = [[int(t), int(c["uart.wbyte"][t])] for t in np.flatnonzero(c["uart.thr_wr"] & ~c["uart.loopback"])]
    assert bytes(v for _, v in writes) == uart and b": PASS" in uart and b"HIT GOOD TRAP" in log
    count = int(re.search(rb"HALTED after (\d+) cycles", log)[1])
    assert np.array_equal(c["t"], np.arange(count))
    elfs = [TEST/(test+".elf")] if test != "nor_ram" else [BOOT/"rom.elf", BOOT/"stage2.elf", TEST/"nor_access.ram.elf"]
    at = instructions(c, elfs)
    windows = WINDOWS[test]
    frames = []
    for start, end in windows:
        previous = {}
        for t in range(start, end+1):
            values = {k: int(col[t]) for k, col in c.items() if k != "t"}
            # PRDATA is the selected slice of a packed 16-slave vector.
            # With no PSEL there is no such slice, including at a window start.
            if not values["bridge.psel"]:
                values["bridge.prdata"] = None
            delta = {k: v for k, v in values.items() if k not in previous or previous[k] != v}
            frames.append(dict(t=t, delta=delta, instructions=at(t)))
            previous = values
    params = Path("soc/build/single-issue/Vprotosoc__verFiles.dat").read_text()
    options = {k: int(v) for k, v in re.findall(r"-G(\w+)=(\d+)", params)}
    assert "PROTOSOC_PLAIN_CORE" in params
    options.setdefault("EXTERNAL_SDRAM", 0)  # locked protosoc.v default
    options["BOOTROM_INIT"] = "sw/boot/build/rom.hex"
    trace = dict(schema="proto-soc-replay/v1", id=name, soc=SOC, core=CORE, flags=FLAGS,
                 parameters=options, verilator=output("verilator", "--version"),
                 compiler=output(CROSS+"gcc", "--version").splitlines()[0],
                 source="tests/"+dict(nor_ram="nor_access", dma_irq_demo="dma_coherence").get(test, test)+".c",
                 elf={p.name: digest(p) for p in elfs}, log_sha256=digest(test+".log"), cycles=count,
                 boot="ROM → stage2 → SDRAM" if test == "nor_ram" else "XIP 0x30000000",
                 sample="pre-rising-edge", start_cycle=windows[0][0], end_cycle=windows[-1][1],
                 windows=windows, bookmarks=MARKS[test], uart=writes, uartText=uart.decode("ascii"),
                 frames=frames)
    if test == "dma_irq_demo":
        trace["dmaAudit"] = dma_audit(c)
    trace["source_sha256"] = digest(Path("soc")/trace["source"])
    trace["uart_sha256"] = hashlib.sha256(uart).hexdigest()
    trace["result"] = "HIT GOOD TRAP"
    trace["stimulus_sha256"] = digest("soc/tests/dma_irq_demo.c") if test == "dma_irq_demo" else trace["source_sha256"]
    trace["image_sha256"] = digest("nor_ram.bin" if test == "nor_ram" else TEST/(test+".bin"))
    path = Path("traces")/(name+".json")
    path.write_text(json.dumps(trace, ensure_ascii=False, separators=(",", ":"))+"\n", encoding="utf8")
    print(name, count, len(frames), path.stat().st_size)


def export():
    verify_sources()
    Path("traces").mkdir(exist_ok=True)
    for name, test in TESTS.items():
        extract(name, test)


if __name__ == "__main__":
    if sys.argv[1] == "run":
        run()
    elif sys.argv[1] == "export":
        export()
