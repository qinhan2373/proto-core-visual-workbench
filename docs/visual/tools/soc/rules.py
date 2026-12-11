"""SDC documentation and an independent port-by-port coverage audit."""
import re
from build_soc import HERE, sha

# Each bit has one primary class. Clock/electrical modifiers also apply to
# other classes. check_setup reports missing delays on intentional exceptions.
RULES = {
    "clock": ("clk", "protosoc",
              "系统时钟驱动片内寄存器，虚拟 SDRAM 时钟给板外接口同周期参考。缺少时钟会漏查同步路径。",
              "The system clock times internal registers. A same-period virtual clock references SDRAM. Missing clocks hide synchronous paths."),
    "uncertainty": (None, "sys_clk sdram_clk",
                    "建立留 0.30 ns、保持留 0.15 ns，片内时钟边沿设 0.15 ns。忽略抖动与边沿会使裕量过于乐观。",
                    "Reserve 0.30 ns for setup and 0.15 ns for hold with 0.15 ns clock slew. Ideal edges overstate margin."),
    "electrical": (None, "protosoc",
                   "按 BUFX4H7L.Y 驱动受检输入，每个输出负载 10 fF，扇出目标 32。理想输入和空载会低估延迟，扇出目标需另查网表。",
                   "Model timed inputs with BUFX4H7L.Y and 10 fF per output. Ideal drive and zero load hide delay. Audit fanout against 32 separately."),
    "reset": ("rst_n", "u_rst_sync",
              "外部复位异步置位，无法按主时钟定相。只豁免输入，释放后的 rst 和 rst_core 仍需同步收敛。异步恢复与移除需要另行验证。",
              "External assertion is asynchronous. Timing it as synchronous creates spurious paths. Check released rst and rst_core normally. Verify recovery/removal separately."),
    "sdram_in": ("sdram_dq_in", "genblk3.g_sdram_ctrl.u_sdram",
                 "读数据相对板外参考在 2.5–6 ns 到达。遗漏最晚或最早到达会漏查建立或保持。",
                 "Read data arrives 2.5–6 ns after the external reference. Both limits are needed to check setup and hold."),
    "sdram_out": ("sdram_(cke|cs_n|ras_n|cas_n|we_n|ba|addr|dqm|dq_out|dq_oe)", "genblk3.g_sdram_ctrl.u_sdram",
                  "给地址、命令、写数据和方向预留 1.5 ns 建立和 0.8 ns 保持。只检查片内寄存器无法发现板外采样风险。",
                  "Allow 1.5 ns setup and 0.8 ns hold for commands, addresses and writes. Internal register checks alone miss off-chip capture risk."),
    "straps": ("boot_vector|sdram_rd_lat_sel|sdram_wr_lag", "u_top genblk3.g_sdram_ctrl.u_sdram",
               "假定启动向量和相位选择在运行前稳定，避免把常量当作逐拍输入。若运行时改变，需要重新约束并检查跨域。",
               "Assume boot and latency straps are stable before operation. Timing them as per-cycle data creates false failures. Revisit if changed live."),
    "nor_in": ("nor_io_in", "u_nor/u_serial",
               "按 W25Q128JV 读出最早 1.5 ns、最晚 6 ns 加 0.5 ns 走线预算。忽略器件读出时间会高估采样裕量。",
               "Budget W25Q128JV data valid at 1.5–6 ns plus up to 0.5 ns routing. Ignoring flash delay overstates receive slack."),
    "nor_out": ("nor_(cs_n|sck|io_out|io_oe)", "u_nor",
                "按 NOR 片选与数据的保守包络预留 3 ns 建立、2 ns 保持及最多 0.5 ns 走线。漏约束会掩盖过早撤销数据的风险。",
                "Reserve 3 ns setup, 2 ns hold and up to 0.5 ns routing for flash outputs. Omitting min delay can mask early release."),
    "spi_in": ("spi_miso", "u_spi",
               "按默认速率存储卡读出 0–14 ns 加最多 0.5 ns 走线。忽略从设备延迟会误判高速读入能力。",
               "Use a default-speed card envelope of 0–14 ns plus up to 0.5 ns routing. Omitting slave delay exaggerates read speed."),
    "spi_out": ("spi_(sck|mosi|ss_n)", "u_spi",
                "按存储卡接口示例预留 5 ns 建立、5 ns 保持和最多 0.5 ns 走线。未指定分频器工作点，不能假定多周期豁免。",
                "Use 5 ns setup and hold plus up to 0.5 ns routing. Assuming an unspecified SPI divider could hide interface failures."),
    "i2c": ("i2c_.*", "u_i2c",
            "开漏总线由外部上拉和协议定时决定。按 sys_clk 定相会误报，需另查上升时间和跨域。",
            "Pull-ups and bus protocol govern these open-drain pins. Synchronous assumptions give false checks. Verify rise time and CDC separately."),
    "uart": ("uart_.*", "u_uart",
             "串口按波特率异步采样，外部没有同相时钟。强行同步检查会误报，另查波特率偏差与同步器。",
             "UART samples asynchronously. A synchronous budget would be misleading. Verify baud tolerance and synchronizers separately."),
    "gpio": ("gpio_.*|seg_out|halted", "u_gpio u_top",
             "GPIO、显示和状态脚按异步观察处理。虚设同步参考会误报，接同步外设时必须重设约束。",
             "GPIO, display and status are asynchronous here. A fictitious launch clock creates invalid checks. Rebudget for synchronous peripherals."),
    "memory_off": ("mem_.*", "g_no_external_memory",
                   "EXTERNAL_SDRAM=0，备用主机口输出绑零、输入未使用。对停用接口加时序预算会混淆真实 SDRAM 路径。",
                   "EXTERNAL_SDRAM=0 ties spare AXI outputs low and leaves inputs unused. Timing this interface would obscure the active SDRAM controller."),
}
IO = {"sdram_in", "sdram_out", "nor_in", "nor_out", "spi_in", "spi_out"}
EXCEPTIONS = {"reset", "straps", "uart", "gpio", "i2c", "memory_off"}
CONSTANT = {"sdram_cke", "sdram_cs_n", "nor_io_oe[1]", "nor_io_out[1]", "nor_io_out[2]", "nor_io_out[3]"}


def classify(pin):
    base = pin.split("[")[0]
    matches = [key for key, (pat, *_) in RULES.items() if pat and re.fullmatch(pat, base)]
    assert len(matches) == 1, pin
    return matches[0]


def audit(work, ports, top):
    reported = {"missing_inputs": [], "missing_outputs": [], "unconstrained": []}
    for line in (work / "audit.txt").read_text().splitlines():
        if line.startswith("Warning:"):
            if "missing set_input_delay" in line:
                group = "missing_inputs"
            elif "missing set_output_delay" in line:
                group = "missing_outputs"
            elif "unconstrained endpoint" in line:
                group = "unconstrained"
            else:
                raise ValueError(line)
        elif line.strip():
            reported[group].append(line.strip())
    expected = {p for p in ports if classify(p) in EXCEPTIONS} if top else {"rst_n_async"} & ports.keys()
    unexpected = set().union(*reported.values()) - expected
    assert not unexpected, (work, unexpected)
    for key, names in reported.items():
        direction = "input" if key == "missing_inputs" else "output"
        expected_names = {p for p in expected if ports[p] == direction and not
                          (direction == "output" and p.startswith("mem_"))}
        assert set(names) == expected_names, (key, set(names) ^ expected_names)
    return dict(**reported, unexpected=sorted(unexpected))


def explain(top):
    sdc = HERE / "protosoc.sdc"
    parts = re.split(r"^# @rule (\w+)\n", sdc.read_text(), flags=re.M)
    sections = dict(zip(parts[1::2], parts[2::2]))
    assert sections.keys() == RULES.keys()
    bits = top["ports"]
    rules = []
    for key, (_, blocks, zh, en) in RULES.items():
        pins = sorted(p for p in bits if classify(p) == key)
        if key == "electrical":
            pins = sorted(p for p in bits if bits[p] == "output" or classify(p) in IO)
        elif key == "uncertainty":
            pins = ["clk"]
        query = None if key in EXCEPTIONS else key if key in IO else "all"
        results = {}
        for scene, report in top["scenarios"].items():
            results[scene] = {}
            for side in ("setup", "hold"):
                path = report[side][query] if query else None
                results[scene][side] = dict(endpoints=path["endpoints"] if path else 0,
                                            slack_ns=path["slack_ns"] if path else None)
        rules.append(dict(id=key, sdc=sections[key].rstrip(), ports=pins, modules=blocks.split(),
                          zh=zh, en=en, query=query, checks=results))
    return dict(schema="protosoc-sdc/v1", sdc_sha256=sha(sdc), port_bits=len(bits),
                port_classes={p: classify(p) for p in bits}, constant_outputs=sorted(CONSTANT),
                external_budget=dict(board_max_ns=0.5, board_min_ns=0, measured=False,
                    nor="https://www.mouser.com/catalog/specsheets/Winbond-Electronics-Corporation_W25Q128JV_Series.pdf#page=66",
                    spi="https://project-homedo.oss-cn-shanghai.aliyuncs.com/product_attachment/100548093_Lexar%20microSD%20Card%20Product%20Specification_Commercial_OEM%2032GB~128GB.pdf#page=11"),
                rules=rules)
