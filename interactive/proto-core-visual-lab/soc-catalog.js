import { nodes, slots } from "../../docs/visual/js/soc-map.js?v=soc-sta-5";
import { lessons, registers, addressValue, hexAddress, addressConfig, romCapacity, memorySize } from "../../docs/visual/js/soc-lessons.js?v=soc-address-a2";
import { escape, text } from "./svg-text.js?v=5e832a8284d1e9ce";

const revision = "1b76001fa6293f4de9ac0cd3bb10e0ae4dc4e678";

// Cycle numbers are absolute, sampled just before the rising edge.
const modules = {
  xbar: {
    group: "fabric", family: "interface", stage: "2M × 8S",
    summary: "CPU 和 DMA 共用 32 位 AXI4 总线，地址译码选出 S0 至 S7。",
    details: [
      "M0 和 M1 轮询仲裁。每拍最多接收一个读地址，写通道从 AW 授权到 B 握手只处理一笔事务。",
      "请求 ID 高位标记主设备。每个主设备独立选择读返回通道，保持到突发末拍。",
      "地址与掩码按位相与后匹配基址。全部失配时，内部默认从设备返回 DECERR。",
    ],
    replay: ["core-datapath", 61, "M0 向 S2 写入 0x0000_0015"],
  },
  down: {
    group: "fabric", family: "interface", stage: "64 / 128 → 32",
    summary: "写通道将宽数据拆成 32 位字，读通道将各字拼成 64 位或 128 位数据。",
    details: [
      "每拍超过 4 字节时，起始地址须按字对齐，突发类型须为 INCR。拆分后最多 256 拍。",
      "写通道按字位置选出 32 位 WDATA 和 4 位 WSTRB。读通道用 rd_acc 暂存前几个字，末字到达时送出整拍。",
      "每拍不超过 4 字节时，地址、长度、传输宽度和突发类型透传。MMIO 单拍传输不拆分。",
      "单发射顶层直连 32 位总线。独立综合的宽口为 64 位，四发射回放为 128 位。",
    ],
    replay: ["core-datapath-quad", 9, "第 4 个 32 位字与前 3 个字拼成 128 位"],
  },
  bridge: {
    title: "AXI → APB Bridge", group: "fabric", family: "interface", stage: "S3 · APB 0–15",
    summary: "每个 AXI 数据拍对应一次 APB4 传输。",
    details: [
      "地址位 [15:12] 选择 4 KiB 槽，低 12 位送到 PADDR。接入外设的槽号为 " + slots.map(([,n]) => n).join("、") + "。",
      "建立阶段置 PSEL，访问阶段再置 PENABLE。PREADY 为低时保持地址和控制信号。",
      "槽位未接入或外设置 PSLVERR 时，桥向 AXI 侧返回 SLVERR。",
    ],
    replay: ["uart-hello", 90, "槽 0 完成 APB 写入，PSTRB = 0001"],
  },
  reset: {
    group: "fabric", family: "control", stage: "异步置位",
    summary: "rst_n_async 拉低时异步置位，两级触发器同步释放复位。",
    details: [
      "异步输入为低时，sync[1:0] 置为 11，输出 rst 为高。",
      "输入回到高电平后，连续两个时钟上升沿将 sync 从 11 移到 10，再移到 00。",
      "顶层将 rst 与 SYSCTRL 的 core_reset_req 相或，产生 rst_core。",
    ],
    replay: ["core-datapath", 0, "rst 和 rst_core 均为高电平"],
  },
  sram: {
    group: "memory", family: "storage",
    summary: "单端口阵列存放 2048 个 64 位字，AXI 每拍访问其中半个字。",
    details: [
      "S2 译码窗口为 128 KiB。阵列只取地址低 14 位，0x0f00_4000 与基址指向同一位置。",
      "读写争用时先读。地址位 2 选择高半字或低半字，写选通映射到对应的 4 个字节。",
      "读数据经两项队列送到 R 通道。最后一拍写入后，下一拍返回 B 响应。",
    ],
    replay: ["core-datapath", 61, "阵列第 1024 行写高 32 位，字节选通为 0xf0"],
  },
  rom: {
    group: "memory", family: "storage", stage: "S7 · 只读",
    summary: "复位向量指向 0x2000_0000 时，处理器从只读启动区取指。",
    details: [
      "顶层将 axi_ram 的 READ_ONLY 置 1。写数据被丢弃，写响应为 SLVERR。",
      "每拍最多读 4 字节。地址未按传输宽度对齐或突发越过容量时返回 SLVERR。",
      "启动固件检查 NOR 镜像头，将二级引导程序复制到 SRAM。CRC 校验通过后跳到入口地址。",
    ],
    replay: ["nor-sdram", 80720, "S7 读突发末拍握手，读地址握手在采样窗口外"],
  },
  tcm: {
    group: "memory", family: "interface",
    summary: "DMA 经 ext_* 端口借用处理器空闲周期读写 ITCM 和 DTCM。",
    details: [
      "0x8000_0000 和 0x8010_0000 分别为 ITCM 和 DTCM 的起始地址。每个槽占 1 MiB，当前各实现 64 B。",
      "从端一次处理一笔 AXI 事务。每个数据拍置 ext_valid，等待 ext_grant。",
      "写请求带 4 位字节掩码。读授权后下一拍取回 ext_rdata，ext_fault 置位时返回 SLVERR。",
    ],
    replay: ["dma-tcm", 64, "ext_grant 有效，首字写入 ITCM"],
  },
  nor: {
    group: "memory", family: "composite", stage: "S4 · APB 1",
    summary: "XIP 读口和 APB 命令口共用一组串行 Flash 引脚。",
    details: [
      "一次 AXI INCR 读突发对应一次连续串行传输。1 KiB 响应缓冲区暂存读数据。",
      "XIP 窗口只读。擦写程序在 ROM 或 RAM 中执行，先置 LOCK，再从 APB 口发命令。",
      "间接命令使用独立的 256 字节缓冲区。IRQ_EN 置位后，DONE 或 ERR 置位即请求中断。",
    ],
    replay: ["nor-sdram", 80854, "XIP 占用串行口，片选有效，读命令为 0x03"],
  },
  sdram: {
    group: "memory", family: "composite", stage: "S5 · DQ16",
    summary: "一个 32 位 AXI 数据拍对应两次 16 位 SDRAM 数据传输。",
    details: [
      "地址偏移的 [25:13] 选行，[12:11] 选存储体，[10:1] 选列。",
      "ACTIVATE 打开目标行。同一行连续读写时保持行打开，突发结束、跨行或刷新前发 PRECHARGE。",
      "读队列可存 8 个字。队列有空位时才发 READ 命令。",
    ],
    replay: ["nor-sdram", 531896, "WRITE 命令有效，DQ 输出 0x4117"],
  },
  clint: {
    group: "control", family: "control", stage: "S0 · MTIP / MSIP",
    summary: "64 位计数器产生定时中断，MSIP 位控制软件中断。",
    details: [
      "复位时 mtime 清零，mtimecmp 全置 1。未写入时 mtime 每拍加 1。",
      "mtime 大于或等于 mtimecmp 时置 MTIP。将比较值写到当前计数之后即可撤销请求。",
      "WSTRB[0] 有效时，写 MSIP[0] 可置位或清除软件中断。两路请求均直达处理器。",
    ],
    replay: ["timer-uart", 39762, "mtime = 0x9b50，超过比较值 0x95d4，MTIP 有效"],
  },
  plic: {
    group: "control", family: "control", stage: "S1 · MEIP",
    summary: "从已使能的挂起源中选出优先级最高的中断，向处理器置 MEIP。",
    details: [
      "IRQ1 至 IRQ6 依次接 UART、NOR、GPIO、SPI、I2C 和 DMA。IRQ7、IRQ8 接低电平。",
      "优先级为 3 位，须严格大于阈值。同级时选编号较小的源。",
      "读 CLAIM 握手后清除该源的挂起位。先在外设清源，再向 COMPLETE 写回编号，否则该源可再次挂起。",
    ],
    replay: ["gpio-led-irq", 118, "CLAIM 读握手返回 IRQ3"],
  },
  dma: {
    group: "control", family: "composite", stage: "M1 · APB 14",
    summary: "APB 寄存器指定源、目的和字节数，M1 先读一组字，再写到目的地址。",
    details: [
      "源地址、目的地址和长度须按 4 字节对齐。忙时忽略新的 START 请求。",
      "每次 INCR 突发最多搬运 8 个字，源和目的均不得跨越 4 KiB 边界。",
      "IE 和 DONE 同时为 1 时拉高 IRQ6。向 STATUS 的 DONE 或 ERR 位写 1 可清除对应标志。",
    ],
    replay: ["dma-coherence", 48105, "M1 接收第 8 个字，M0 同拍读回 DMA 状态"],
  },
  sys: {
    group: "control", family: "control",
    summary: "锁存启动向量，控制处理器复位，返回系统配置。",
    details: [
      "复位时将 boot_vector 装入 RESET_VECTOR。软件可按字节改写该寄存器。",
      "CORE_CTRL[0] 置 1 时保持处理器复位。STATUS[0] 读出 core_halted。",
      "ID 返回 0x5053_4f43，MAP_VERSION 返回 3。容量和缓存行长度以字节计。",
    ],
    replay: ["spi-i2c", 25, "M0 读回 ID，数据为 0x5053_4f43"],
  },
  uart: {
    group: "peripherals", family: "interface",
    summary: "收发各用 16 字节 FIFO，串行帧格式为 8N1。",
    details: [
      "PADDR[2:0] 选字节寄存器。DLAB 为 0 时，读 RBR 弹出接收字节，写 THR 将字节送入未满的发送 FIFO。",
      "DLAB 为 1 时，偏移 0 和 1 分别访问 DLL 和 DLM。分频值为 1 时，每位占 16 个时钟。",
      "IER[0] 使能接收数据可用中断，IER[1] 使能发送保持寄存器空中断。",
    ],
    replay: ["uart-hello", 90, "THR 接收 0x48，字符 H 进入发送 FIFO"],
  },
  gpio: {
    group: "peripherals", family: "interface",
    summary: "驱动 16 位 GPIO 和 32 位数码管输出，检测输入上升沿。",
    details: [
      "写 LED 和 SEG 分别更新 gpio_out 和 seg_out。读 SWITCH 返回 gpio_in。",
      "输入由 0 变为 1 时，置位对应的 PENDING 位。按字节选通写 1 清除。",
      "PENDING 与 ENABLE 按位相与，只要有一位为 1 就拉高 IRQ3。",
    ],
    replay: ["gpio-led-irq", 108, "gpio_in[0] 出现上升沿，下一拍拉高 IRQ3"],
  },
  spi: {
    group: "peripherals", family: "interface",
    summary: "128 位移位寄存器在 SCK 边沿送出 MOSI 并采样 MISO。",
    details: [
      "CHAR_LEN 为 0 表示传输 128 位。空闲时选通 PSTRB[1] 并写 GO_BSY = 1 才启动。",
      "SCK 频率为 clk / (2 × (DIVIDER + 1))。SS 选择低有效片选线。",
      "TX_NEG 和 RX_NEG 分别选择发送与采样边沿，置 1 选下降沿，清零选上升沿。",
    ],
    replay: ["spi-i2c", 88, "片选 0 有效，MOSI 和 MISO 同时翻到高电平"],
  },
  i2c: {
    group: "peripherals", family: "interface",
    summary: "按 CR 命令产生起始和停止条件，经 SDA 逐位收发数据。",
    details: [
      "SCL 和 SDA 为开漏输出。输出使能为 1 时下拉，释放后由外部电阻上拉。SCL 回读为高才继续。",
      "EN = 1、TIP = 0 时，选通 PSTRB[0] 写 CR。STA、STO、RD、WR 至少一位置 1 才启动。",
      "发送地址后在第九位采样 SDA。回放中没有从机拉低 SDA，主机收到 NACK。",
      "IF 与 IEN 同时为 1 时拉高 IRQ5。写 IACK = 1 清 IF。",
    ],
    replay: ["spi-i2c", 301, "第九位采到 SDA = 1，地址无应答"],
  },
};

// Offsets, names and fields come from the workbench table. Each access
// qualifier below applies to the named row, including banked UART registers.
const access = {
  clint: { MSIP: "RW", MTIMECMP: "RW", MTIME: "RW" },
  plic: { PRIORITY: "RW", PENDING: "RO", ENABLE: "RW", THRESHOLD: "RW", CLAIM: "RO", COMPLETE: "WO" },
  dma: { SRC: "RW", DST: "RW", LEN: "RW", CTRL: "RW", STATUS: "R/W1C" },
  nor: { STATUS: "R/W1C", CONFIG: "RW", DIVIDER: "RW", COMMAND: "WO", ADDRESS: "RW", LENGTH: "RW", TIMEOUT: "RW", IRQ_EN: "RW", BUFFER: "RW" },
  sys: { RESET_VECTOR: "RW", CORE_CTRL: "RW", SCRATCH: "RW" },
  uart: { "RBR / THR": "R / W", IER: "RW", DLL: "RW", DLM: "RW", "IIR / FCR": "R / W", LCR: "RW", MCR: "RW", LSR: "RO", MSR: "RO", SCR: "RW" },
  gpio: { LED: "RW", SWITCH: "RO", SEG: "RW", PENDING: "R/W1C", ENABLE: "RW" },
  spi: { "TX0–3 / RX0–3": "W / R", CTRL: "RW", DIVIDER: "RW", SS: "RW" },
  i2c: { PRER: "RW", CTR: "RW", "TXR / RXR": "W / R", "CR (W)": "WO", "SR (R)": "RO" },
};

const registerPurpose = {
  MSIP: "软件中断", MTIMECMP: "比较值", MTIME: "计数值", PRIORITY: "源优先级",
  THRESHOLD: "阈值", CLAIM: "认领", COMPLETE: "完成", PENDING: "挂起位", ENABLE: "使能位",
  SRC: "源地址", DST: "目的地址", LEN: "传输长度", "RBR / THR": "收发数据", "IIR / FCR": "中断标识 / 清 FIFO",
  MSR: "固定返回 0xb0", SCR: "暂存", SCRATCH: "暂存", RESET_VECTOR: "复位向量", CLK_HZ: "时钟频率",
  PRER: "预分频值", CTR: "控制", "TXR / RXR": "发送 / 接收字节", "CR (W)": "命令", "SR (R)": "状态",
  DIVIDER: "分频值", SS: "片选", ADDRESS: "命令地址", LENGTH: "数据长度", TIMEOUT: "超时计数",
  IRQ_EN: "中断使能", BUFFER: "命令缓冲区",
};

function registerRows(id) {
  const table = registers[id === "nor" ? "norctl" : id] ?? [];
  return table.map(([offset, name, fields]) => {
    const mode = access[id][name] ?? (id === "sys" ? "RO" : "");
    const purpose = registerPurpose[name] ?? (/_BYTES$|_LINE$/.test(name) ? "字节数" : "");
    const bits = fields === mode ? "" : fields.replace(/^[RW] \/ [RW] · /, "");
    return [offset, name.replace(/ \([WR]\)$/, ""), mode, [purpose, bits].filter(Boolean).join(" · ")];
  });
}

// rtl/mem/axi_ram.v, instantiated by rtl/protosoc.v:607 with ID_W = 5.
// This read-only instance has no standalone netlist in timing.json.
const romPorts = {
  input: "clk rst s_awvalid s_awaddr[31:0] s_awlen[7:0] s_awsize[2:0] s_awburst[1:0] s_awid[4:0] s_wvalid s_wdata[31:0] s_wstrb[3:0] s_wlast s_bready s_arvalid s_araddr[31:0] s_arlen[7:0] s_arsize[2:0] s_arburst[1:0] s_arid[4:0] s_rready",
  output: "s_awready s_wready s_bvalid s_bresp[1:0] s_bid[4:0] s_arready s_rvalid s_rdata[31:0] s_rresp[1:0] s_rlast s_rid[4:0]",
};

function groupedPorts(ports) {
  const buses = new Map();
  for (const [pin, dir] of Object.entries(ports)) {
    const [, name, index] = /^(\w+)(?:\[(\d+)\])?$/.exec(pin);
    if (!buses.has(name)) buses.set(name, {dir, bits: []});
    if (index != null) buses.get(name).bits.push(Number(index));
  }
  return [...buses].map(([name, {dir, bits}]) => {
    // PLIC src is [8:1]. Keep the actual lower bound.
    const range = bits.length ? `[${Math.max(...bits)}:${Math.min(...bits)}]` : "";
    return [name + range, dir];
  });
}

function windowLabel({port, base, mask, irq}) {
  const end = addressValue(base) + 0xffffffff - addressValue(mask);
  return `${port} · 0x${base} – ${hexAddress(end)}${irq ? " · IRQ" + irq : ""}`;
}

export async function loadCatalog() {
  const response = await fetch(new URL("../../docs/visual/data/proto-soc/timing.json", import.meta.url));
  if (!response.ok) throw new Error("Timing HTTP " + response.status);
  const timing = await response.json();
  if (timing.revisions.soc !== revision) throw new Error("Unexpected Proto-SoC revision");
  const entries = Object.entries(modules).map(([id, data]) => {
    const node = nodes[id], type = id === "rom" ? "axi_ram" : node.ip;
    const design = timing.designs[type];
    const file = Object.keys(timing.sha256)
      .find(path => path.startsWith("soc/rtl/") && path.endsWith("/" + type + ".v")).slice(4);
    const pins = id === "rom"
      ? Object.entries(romPorts).flatMap(([dir, names]) => names.split(" ").map(name => [name, dir]))
      : groupedPorts(design.ports);
    const addresses = [node, nodes[id + "ctl"]].filter(n => n?.base).map(windowLabel);
    const rows = registerRows(id);
    const details = [...data.details];
    if (id === "rom") {
      const capacity = mode => memorySize(romCapacity(addressConfig(mode, timing)));
      details.push(`启动回放使用 ${capacity("arch")} 固件区。综合顶层只保留 ${capacity("sta")} 接口，未加载固件。`);
    }
    const keywords = [...details, ...rows.flat(), ...addresses, ...addresses.map(a => a.replaceAll("_", "")),
      ...data.replay, id === "i2c" ? "I²C" : ""].join(" | ");
    const stage = data.stage ?? node.port + (node.irq ? " · IRQ" + node.irq : "");
    return {id, title: node.title, ...data, stage,
      type, file, pins, rows, addresses, details, keywords, stats: design?.stats, paths: [],
      shape: lessons[id][0] + " · " + data.replay[2]};
  });
  return {entries, revision, renderSymbol, specs, reference};
}

function specs({id, file, stats, addresses, replay: [scene, cycle]}) {
  const values = stats
    ? `<div class="soc-stats"><span>标准单元 <b>${stats.standard_cells}</b></span><span>FF <b>${stats.ff}</b></span><span>面积 <b>${stats.area_um2.total} µm²</b></span></div>`
    : "<p>Boot ROM 未单独综合。端口取自 axi_ram，ID_W = 5。</p>";
  const url = `../../docs/visual/soc.html?mode=replay&amp;scene=${scene}&amp;t=${cycle}`;
  return `<div class="soc-specs">
    ${addresses.map(label => `<code>${label}</code>`).join("")}
    <h3>${id === "rom" ? "顶层实例 · u_bootrom" : "独立综合"}<a class="catalog-source" href="https://github.com/till-sat/proto-soc/blob/${revision}/${file}" target="_blank" rel="noopener noreferrer">${file} ↗</a></h3>
    ${values}
    <a class="button soc-replay" href="${url}">在 SoC 回放中查看 · ${scene} T${cycle} →</a>
  </div>`;
}

function reference({rows, pins, id}) {
  const table = rows.length ? `<details class="catalog-bindings soc-registers" open><summary>寄存器速查 · ${rows.length}</summary>
    <table><thead><tr><th>+Hex</th><th>寄存器</th><th>读写</th><th>功能与位域</th></tr></thead>
    <tbody>${rows.map(row => "<tr>" + row.map(value => `<td>${escape(value)}</td>`).join("") + "</tr>").join("")}</tbody></table></details>` : "";
  const ports = ["input", "output"].map(dir => `<h4>${dir === "input" ? "输入" : "输出"}</h4>
    <div>${pins.filter(([, side]) => side === dir).map(([pin]) => `<code>${escape(pin)}</code>`).join(" ")}</div>`).join("");
  return table + `<details class="catalog-bindings soc-ports" ${rows.length ? "" : "open"}>
    <summary>RTL 端口 · ${pins.length} · ${id === "rom" ? "axi_ram.v" : "timing.json"}</summary>${ports}</details>`;
}

// The five silhouettes share a 520 × 310 canvas. Coordinates below are
// drawing units, including the pins so a label toggle never moves a wire.
const pillar = [164, 284], strip = [316, 132], bridge = [248, 196];
const horizontal = [320, 180], external = [320, 198], island = [260, 190];

const line = d => `<path d="${d}"/>`;
const label = (x, y, value, size = 19, cls = "") =>
  text(x, y, value, size, "currentColor", `class="${cls}" text-anchor="middle"`);
const circle = (x, y, r, cls = "") =>
  `<circle class="${cls}" cx="${x}" cy="${y}" r="${r}"/>`;
const box = (x, y, w, h) =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}"/>`;
const repeat = (n, draw) => Array.from({length: n}, (_, i) => draw(i)).join("");
const flow = (x, y, end, inset = 0) => {
  const direction = Math.sign(end - x);
  const dx = -7 * direction;
  const tip = end - direction * inset;
  return line(`M${x} ${y}H${end}M${tip + dx} ${y - 5}l${-dx} 5l${dx} 5`);
};
const bothWays = (x, y, end) => flow(x, y, end) + line(`M${x + 7} ${y - 5}l-7 5l7 5`);
const cells = (x, y, count, width, height) =>
  box(x, y, count * width, height) +
  repeat(count - 1, i => line(`M${x + (i + 1) * width} ${y}v${height}`));

// Follow the vertical order of the AXI links in soc-map.js. The two
// masters enter from opposite ends of the matrix, outside the select rows.
const outputs = [0, 4, 1, 2, 5, 7, 6, 3].map((s, i) => [99 + 20 * i, "S" + s]);
function crossbar() {
  return line("M178 84H234V239 M178 254H286V99") +
    outputs.map(([y]) => line(`M234 ${y}H342`) +
      circle(234, y, 5.5, "soc-select") + circle(286, y, 5.5, "soc-select")).join("") +
    label(260, 276, "RR / DECERR", 18);
}

function downsizer() {
  return line("M102 160H138m-9 -8l-8 16 M138 138H304L374 153V167L304 182H138Z M374 160H418") +
    cells(150, 148, 4, 36, 24) +
    bothWays(170, 201, 211) + label(260, 201, "4 × 32b", 18) + bothWays(309, 201, 350);
}

function apbBridge() {
  return line("M136 127H187m-18 -7l-8 14 M275 127H384") +
    label(231, 127, "[15:12]") +
    label(188, 168, "SETUP") + flow(229, 168, 266) + label(320, 168, "ACCESS") +
    line("M320 147V138H370V158H384") + line("M384 207H320V188l-5 7m5 -7l5 7");
}

function synchronizer() {
  const dff = x => box(x, 143, 88, 63) + circle(x + 44, 138, 5) +
    line(`M${x} 184l9 7l-9 7`) + label(x + 17, 161, "D", 17) + label(x + 71, 161, "Q", 17);
  return line("M100 122H340V133 M195 122V133") + circle(195, 122, 3, "soc-dot") +
    dff(151) + dff(296) + label(128, 161, "0") + line("M140 161H151") +
    flow(239, 161, 296) + flow(384, 161, 420, 8) +
    line("M100 216H278V191H296 M136 216V191H151") + circle(136, 216, 3, "soc-dot") +
    label(195, 233, "sync[0]", 17) + label(340, 233, "sync[1]", 17);
}

const arrayRows = () => box(160, 116, 200, 42) +
  line("M160 130H360 M160 144H360 M210 116V158 M260 116V158 M310 116V158");

function sram() {
  return arrayRows() + line("M100 137H160 M360 137H420") +
    label(260, 180, "2048 × 64b") +
    line("M260 158v4 M260 196v4H180v5 M260 200H340v5") +
    label(180, 225, "[31:0]") + label(340, 225, "[63:32]");
}

function bootRom() {
  return arrayRows() + line("M100 137H160 M360 137H420") +
    label(260, 181, "READ_ONLY") +
    line("M100 214H193 M199 204l-12 20 M211 204l-12 20") + flow(234, 214, 420, 8);
}

function tcm() {
  return box(142, 130, 102, 36) + label(193, 148, "ITCM", 18) +
    box(276, 130, 102, 36) + label(327, 148, "DTCM", 18) +
    line("M100 121H327V130 M193 121V130") + circle(193, 121, 3, "soc-dot") +
    label(205, 187, "ext_valid") + flow(260, 187, 420, 8) +
    label(205, 218, "ext_grant") + flow(420, 218, 260);
}

function nor() {
  return label(192, 143, "XIP 1 KiB") + label(192, 205, "CMD 256 B") +
    flow(100, 143, 140) + flow(100, 205, 132) + line("M243 143H270 M252 205H270") +
    line("M270 117L332 142V206L270 231Z") + label(299, 174, "MUX", 17) +
    line("M332 152H363V133H420 M332 174H420 M332 196H363V215H420");
}

function sdram() {
  return cells(137, 109, 3, 82, 37) +
    ["Row", "Bank", "Col"].map((v, i) => label(178 + 82 * i, 128, v)).join("") +
    line("M100 128H137 M383 128H420 M260 146v16l-5 -6m5 6l5 -6") +
    label(250, 181, "ACT · RD · WR · PRE", 18) + line("M364 181H420") +
    label(260, 222, "2 × 16b") + flow(316, 222, 420, 8) + flow(204, 222, 100, 8) +
    line("M323 217l-7 5l7 5 M197 217l7 5l-7 5");
}

function clint() {
  return label(201, 137, "mtime") + line("M140 137V115H254V137") +
    flow(140, 137, 160) + label(123, 117, "+1", 17) + circle(254, 137, 3, "soc-dot") +
    label(196, 181, "mtimecmp") + line("M240 137H292 M251 181H292 M100 181H136") +
    line("M292 116L363 139V179L292 202Z") + label(326, 159, "≥", 28) +
    flow(363, 159, 420, 8) + label(196, 221, "MSIP[0]") + flow(243, 221, 420, 8);
}

// IRQ7 and IRQ8 are tied low. Draw each of the six connected sources.
const irqPins = Array.from({length: 6}, (_, i) => [126 + i * 12, "IRQ" + (i + 1)]);
function plic() {
  return irqPins.map(([y]) => line(`M100 ${y}H190`)).join("") +
    line("M190 118L263 140V172L190 194Z") + label(221, 156, "PRI", 18) +
    flow(263, 156, 292) + label(333, 156, "> thr") + flow(371, 156, 420, 8) +
    line("M100 219H156") + label(260, 219, "CLAIM / COMPLETE");
}

function dma() {
  return label(260, 134, "8 × 32b", 18) + cells(202, 155, 8, 14.5, 38) +
    label(143, 174, "RD 8W", 17) + label(377, 174, "WR 8W", 17) +
    flow(175, 174, 202) + flow(318, 174, 344) + line("M377 190V207H420m-16 -5l7 5l-7 5");
}

function sysctrl() {
  return ["RESET_VECTOR", "CORE_CTRL", "STATUS"].map((v, i) => {
    const y = 124 + 47 * i;
    return box(157, y - 17, 206, 34) + label(260, y, v, 18, "mono");
  }).join("") + line("M130 124H157 M363 124H390 M363 171H390 M130 218H157");
}

function uart() {
  return line("M130 132H151 M151 176H130") +
    label(171, 132, "TX") + cells(199, 120, 16, 9, 24) + flow(343, 132, 390, 8) +
    label(171, 176, "RX") + cells(199, 164, 16, 9, 24) + flow(390, 176, 343) +
    line("M157 222h17v-13h17v13h17 M312 222h17v-13h17v13h17") +
    label(260, 216, "DLL/DLM", 18);
}

function gpio() {
  return repeat(16, i => circle(155 + 14 * i, 128, 4.5)) +
    repeat(8, i => line(`M${153 + 27 * i} 168l2 -14h16l-4 28h-16z m0 0h16`)) +
    line("M130 216H185V200H216 M369.5 128H390 M358 168H390") + flow(226, 209, 282) + label(326, 209, "IRQ3");
}

function spi() {
  return cells(156, 122, 8, 26, 25) + flow(130, 134, 156) + flow(364, 134, 390, 8) +
    label(260, 169, "128b") + line("M159 203h21v-14h22v14h22v-14h22v14h22v-14h22v14h100") +
    label(225, 231, "SS", 17) + flow(249, 231, 390, 8);
}

function i2c(right) {
  // Each pad has its own external pull-up and an isolated NMOS gate.
  const pad = (y, gate) =>
    line(`M255 ${gate}H278V${y + 22}H310m0 -11v22 M317 ${y + 11}v22h20v9m-12 0h24m-20 5h16m-12 5h8`) +
    line(`M317 ${y + 11}H337V${y}H390`) +
    label(424, y - 59, "VDD", 18) +
    line(`M412 ${y - 40}h24m-12 0v5l-6 3l12 6l-12 6l12 6l-6 3V${y}`) + circle(424, y, 4, "soc-dot");
  return box(156, 113, 99, 36) + label(205, 131, "PRER") +
    line("M205 149V166l-5 -6m5 6l5 -6") + box(156, 166, 99, 62) + label(205, 197, "FSM") +
    line("M130 197H156") + pad(right[0][0], 180) + pad(right[1][0], 213);
}

const symbols = {
  xbar: {shape: pillar, role: "compute", draw: crossbar,
    left: [[84,"M0"],[254,"M1"]], right: outputs},
  down: {shape: strip, role: "compute", draw: downsizer,
    left: [[160,"64 / 128","bit"]], right: [[160,"32 bit"]]},
  bridge: {shape: bridge, role: "compute", draw: apbBridge,
    left: [[127,"AXI4"]], right: [[127,"PSEL"],[158,"PENABLE"],[207,"PREADY"]]},
  reset: {shape: [320, 186], role: "control", draw: synchronizer,
    left: [[122,"rst_n"],[216,"clk"]], right: [[161,"rst"]], pad: [156,"RST"]},
  sram: {shape: horizontal, draw: sram, left: [[137,"AXI4"]], right: [[137,"RDATA"]]},
  rom: {shape: horizontal, draw: bootRom,
    left: [[137,"AR"],[214,"AW / W"]], right: [[137,"RDATA"],[214,"SLVERR"]]},
  tcm: {shape: horizontal, draw: tcm, left: [[121,"AXI4"]], pad: [156,"TCM"],
    right: [[187,"valid"],[218,"grant"]]},
  nor: {shape: external, draw: nor, pad: [260,"APB +0x1000"],
    left: [[143,"XIP"],[205,"APB 1"]], right: [[133,"CS_N"],[174,"SCK"],[215,"IO[3:0]"]]},
  sdram: {shape: external, draw: sdram, left: [[128,"AXI4"],[222,"32 bit"]],
    right: [[128,"BA / A"],[181,"CMD"],[222,"DQ"]]},
  clint: {shape: horizontal, role: "control", draw: clint,
    left: [[181,"AXI4"]], right: [[159,"MTIP"],[221,"MSIP"]]},
  plic: {shape: horizontal, role: "control", draw: plic, pad: [364,"IRQ"],
    left: [...irqPins, [219,"AXI4"]], right: [[156,"MEIP"]]},
  dma: {shape: horizontal, role: "frontend", draw: dma, pad: [260,"APB +0xe000"],
    right: [[207,"M1"]]},
  sys: {shape: island, draw: sysctrl, left: [[124,"boot"],[218,"halted"]],
    right: [[124,"vector"],[171,"reset req"]]},
  uart: {shape: island, draw: uart,
    left: [[132,"THR"],[176,"RBR"]], right: [[132,"TXD"],[176,"RXD"]]},
  gpio: {shape: island, draw: gpio, left: [[216,"gpio_in"]],
    right: [[128,"gpio_out"],[168,"seg_out"]]},
  spi: {shape: island, draw: spi, left: [[134,"MISO"]],
    right: [[134,"MOSI"],[203,"SCK"],[231,"SS_N"]]},
  i2c: {shape: island, draw: i2c, left: [[197,"APB 4"]],
    right: [[105,"SCL"],[191,"SDA"]]},
};

function pins(id, list, x, side) {
  return list.map(([y, name, unit]) => {
    const bend = id === "xbar" && name === "S3";
    const length = bend ? 46 : id === "i2c" && side > 0 ? 56 : 15;
    const tip = x + side * length;
    const space = Math.min(tip, 520 - tip) - 10;
    const size = Math.min(id === "xbar" ? 17 : 19, space / (0.61 * name.length));
    const contact = line(`M${x} ${y}` + (bend ? "h24v27h22" : `H${tip}`)) +
      box(x - 3.5, y - 3.5, 7, 7);
    if (id === "plic" && name.startsWith("IRQ")) {
      return contact + (name === "IRQ1" ? label(45, 156, "IRQ1–6", 18, "mono") : "");
    }
    if (unit) return contact + label(46, y - 15, name) + label(46, y + 16, unit, 17);
    return contact + text(tip + side * 6, bend ? y + 27 : y, name, size, "currentColor",
      `class="mono" text-anchor="${side > 0 ? "start" : "end"}"`);
  }).join("");
}

function terminal(y, pad) {
  if (!pad) return "";
  const [x, code] = pad, width = code.length * 11 + 18;
  return `<g class="soc-terminal"><rect x="${x - width / 2}" y="${y - 12}" width="${width}" height="24" rx="4"/>` +
    label(x, y, code, 17, "mono") + "</g>";
}

function renderSymbol({id, title, family}, {labels, interior}) {
  const node = nodes[id];
  const {shape: [w, h], role = "memory", draw, left = [], right = [], pad} = symbols[id];
  const x = (520 - w) / 2, y = (310 - h) / 2, end = x + w, bottom = y + h;
  const badge = node.irq ? [335, "IRQ" + node.irq] : pad;
  const shell = id === "bridge"
    ? `M${x} ${y}h${w - 24}l24 20V${bottom - 24}L${x} ${bottom}Z`
    : `M${x} ${y + 12}l16.5 -12H${end - 16.5}l16.5 12V${bottom - 12}l-16.5 12H${x + 16.5}l-16.5 -12Z`;
  const heading = interior ? y + (badge ? 36 : 28) : 137;
  const sub = id === "xbar" ? "2M × 8S" : node.sub;
  return `<svg class="symbol-svg soc-symbol${labels ? "" : " no-port-labels"}${interior ? "" : " outline-only"}"
    data-module-role="${role}" data-family="${family}" role="img" aria-label="${escape(title)} 结构图" viewBox="0 0 520 310">
    <path class="symbol-shell" d="${shell}"/>
    ${label(260, heading, node.title, 24, "soc-shell-title")}
    ${!interior || id === "xbar" ? label(260, interior ? 66 : 175, sub, 19, "soc-shell-sub mono") : ""}
    <g class="symbol-interior">${draw(right)}</g>
    <g class="symbol-ports">${pins(id, left, x, -1)}${pins(id, right, end, 1)}${terminal(y, badge)}</g></svg>`;
}
