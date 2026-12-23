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

// All symbols use the same pin rails. Keep labels outside the shell so
// hiding the port group or the interior never moves a wire.
const label = (x, y, value, size = 19) =>
  text(x, y, value, size, "currentColor", 'text-anchor="middle"');
const wire = d => `<path d="${d}" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round" fill="none"/>`;
const dot = (x, y) => `<circle cx="${x}" cy="${y}" r="4" fill="currentColor"/>`;
const arrow = (x, y, end) => {
  const dx = end > x ? -7 : 7;
  return wire(`M${x} ${y}H${end}m${dx} -5l${-dx} 5l${dx} 5`);
};
const block = (x, y, w, h, ...lines) =>
  `<rect class="soc-block" x="${x}" y="${y - h / 2}" width="${w}" height="${h}" rx="4"/>` +
  lines.map((line, i) => label(x + w / 2, y + (i - (lines.length - 1) / 2) * 31, line)).join("");
const row = (y, ...lines) => block(118, y, 284, 44, ...lines);
const pair = (y, a, b, reverse = false) => block(118, y, 126, 48, a) +
  (reverse ? arrow(276, y, 244) : arrow(244, y, 276)) + block(276, y, 126, 48, b);
const join = (x, y, end) => wire(`M${x} ${y}V${end}m-5 -7l5 7l5 -7`);

function pins(list, right, length = 14) {
  const x = right ? 420 : 100, step = right ? 1 : -1;
  return list.map(([y, name]) =>
    wire(`M${x} ${y}h${step * length}`) +
    `<rect class="soc-block" x="${x - 3.5}" y="${y - 3.5}" width="7" height="7"/>` +
    text(x + step * (length + 6), y, name, Math.min(18, 121 / name.length), "currentColor",
      `class="mono" text-anchor="${right ? "start" : "end"}"`)).join("");
}

const xbarOutputs = Array.from({length: 8}, (_, i) => [58 + i * 22, "S" + i]);

function crossbar() {
  // Feed the two columns from opposite ends, outside the eight select rows.
  const select = (x, y) =>
    `<circle cx="${x}" cy="${y}" r="7" fill="var(--soc-face)" stroke="currentColor" stroke-width="2.2"/>`;
  const routes = xbarOutputs.map(([y]) =>
    wire(`M278 ${y}H420`) + select(278, y) + select(346, y)).join("");
  return block(122, 130, 126, 134, "轮询仲裁", "2 × 8", "空心圈可选") +
    wire("M100 46H278V212 M100 226H346V58") + routes +
    label(260, 248, "(addr & MASK) == BASE");
}

function downsizer() {
  return row(60, "INCR · LEN / SIZE") + join(181, 82, 99) + join(339, 82, 99) +
    block(118, 132, 126, 66, "写拆拍", "WSTRB") + block(276, 132, 126, 66, "读拼接", "rd_acc") +
    join(181, 165, 186) + wire("M339 186V165m-5 7l5 -7l5 7") +
    [0,1,2,3].map(i => block(120 + i * 70, 210, 70, 48, "字 " + i)).join("");
}

function i2c(right) {
  // Each pad has an NMOS pull-down inside the die and its own pull-up outside.
  const openDrain = y =>
    label(292, y + 8, "开漏") +
    wire(`M246 ${y + 30}H337m0 -13v26 M344 ${y + 17}v26h22v10m-12 0h24m-20 5h16m-12 5h8`) +
    wire(`M344 ${y + 17}H366V${y}H420`);
  const pullup = y =>
    label(446, y - 72, "VDD", 17) +
    wire(`M434 ${y - 56}h24m-12 0v8l-6 4l12 8l-12 8l12 8l-6 4V${y}`) + dot(446, y);
  return block(116, 62, 130, 44, "PRER 分频") + join(181, 84, 104) +
    block(116, 166, 130, 124, "CR / SR", "状态机", "TXR / RXR") +
    label(181, 247, "IF ∧ IEN") +
    right.map(([y]) => openDrain(y) + pullup(y)).join("");
}

const symbols = {
  xbar: {
    left: [[46,"M0"],[226,"M1"]], right: [...xbarOutputs,[243,"DECERR"]],
    draw: crossbar,
  },
  down: {
    left: [[110,"64 bit"],[156,"128 bit"]], right: [[132,"32 bit"]],
    draw: downsizer,
  },
  bridge: {
    left: [[63,"AXI4"],[207,"R / B"]], right: [[63,"PSEL"],[142,"PENABLE"],[207,"PREADY"]],
    draw: () => row(63, "地址译码 [15:12]") + join(260, 85, 118) +
      pair(142, "SETUP", "ACCESS") + join(339, 166, 185) + row(207, "读数据 / 错误响应"),
  },
  reset: {
    left: [[72,"rst_n"],[221,"clk"]], right: [[145,"rst"]],
    draw: () => label(260, 52, "异步置 1") + wire("M100 72H340V106 M181 72V106 M100 221H340V184 M181 221V184") +
      dot(181,72) + dot(181,221) + block(123,145,116,78,"D    Q","sync[0]") +
      block(282,145,116,78,"D    Q","sync[1]") + arrow(239,145,282) + wire("M398 145H420") +
      label(260,245,"同步移入 0",17),
  },
  sram: {
    left: [[64,"AXI4"],[211,"WSTRB"]], right: [[211,"RDATA"]],
    draw: () => row(64,"读优先 · 单端口") + join(260,86,108) +
      block(118,139,284,62,"2048 × 64 bit") + join(260,170,189) +
      block(118,211,142,44,"低 32 位") + block(260,211,142,44,"高 32 位"),
  },
  rom: {
    left: [[64,"AR"],[224,"AW / W"]], right: [[142,"RDATA"],[224,"SLVERR"]],
    draw: () => row(64,"对齐 / 范围检查") + join(260,86,111) +
      block(118,142,284,62,"启动固件 · 只读") + row(224,"写请求 → 丢弃数据"),
  },
  tcm: {
    left: [[65,"AXI4"],[218,"R / B"]], right: [[65,"valid"],[142,"grant"],[218,"rdata"]],
    draw: () => pair(65,"逐拍请求","ext_valid") + join(339,89,118) +
      pair(142,"授权","等待空拍",true) + join(181,166,196) + row(218,"读返回 / 写响应"),
  },
  nor: {
    left: [[72,"XIP"],[186,"APB 1"]], right: [[76,"CS_N"],[132,"SCK"],[188,"IO[3:0]"]],
    draw: () => block(118,72,144,64,"读响应","1 KiB") + block(118,186,144,70,"命令缓冲","256 B") +
      arrow(262,72,292) + arrow(262,186,292) + block(292,129,110,174,"串行口","仲裁","SPI") + label(260,243,"LOCK / QUAD",17),
  },
  sdram: {
    left: [[62,"AXI4"],[220,"32 bit"]], right: [[62,"BA / A"],[140,"CMD"],[220,"DQ16"]],
    draw: () => row(62,"行 / 存储体 / 列") + join(260,84,118) + row(140,"激活 · 读写 · 预充电") +
      join(339,162,196) + pair(220,"读队列","2 × 16 位",true),
  },
  clint: {
    left: [[64,"clk"],[143,"AXI4"]], right: [[103,"MTIP"],[222,"MSIP"]],
    draw: () => block(118,64,167,46,"mtime + 1") + block(118,143,167,46,"mtimecmp") +
      wire("M285 64H353V73 M285 143H353V133") + block(313,103,80,60,"≥") + wire("M393 103H420") + row(222,"MSIP[0]"),
  },
  plic: {
    left: [[64,"IRQ1–6"],[222,"AXI4"]], right: [[143,"MEIP"],[222,"ID"]],
    draw: () => pair(64,"挂起 ∧ 使能","优先级") + wire("M339 88V103H181") + join(181,103,119) + pair(143,"> 阈值","Best ID") +
      join(339,167,200) + row(222,"Claim / Complete"),
  },
  dma: {
    left: [[64,"APB 14"]], right: [[144,"M1"]],
    draw: () => row(64,"SRC · DST · LEN") + join(181,86,120) + pair(144,"突发读","突发写") +
      join(181,168,200) + wire("M339 200V168m-5 7l5 -7l5 7") + row(222,"8 字缓冲区"),
  },
  sys: {
    left: [[64,"boot"],[144,"APB 15"],[222,"halted"]], right: [[64,"向量"],[144,"核复位"]],
    draw: () => row(64,"RESET_VECTOR") + row(144,"CORE_CTRL[0]") + pair(222,"STATUS","读回"),
  },
  uart: {
    left: [[64,"THR"],[143,"RBR"],[222,"APB 0"]], right: [[64,"TXD"],[143,"RXD"]],
    draw: () => pair(64,"TX FIFO","移位发送") + pair(143,"RX FIFO","移位接收",true) + row(222,"波特率分频 · DLL / DLM"),
  },
  gpio: {
    left: [[84,"APB 2"],[166,"gpio_in"]], right: [[61,"gpio_out"],[112,"seg_out"]],
    draw: () => row(61,"LED · 16 位") + row(112,"SEG · 32 位") + pair(166,"上升沿","PENDING") +
      join(339,190,205) + row(227,"PENDING ∧ ENABLE"),
  },
  spi: {
    left: [[65,"APB 3"],[216,"MISO"]], right: [[65,"SCK"],[141,"SS_N"],[216,"MOSI"]],
    draw: () => pair(65,"分频器","时钟") + pair(141,"SS","片选") + row(216,"128 位移位寄存器"),
  },
  i2c: {
    left: [[62,"APB 4"]], right: [[92,"SCL"],[190,"SDA"]], pinLength: 42,
    draw: i2c,
  },
};

// Match soc-drawing.js independently of the catalog's functional filters.
const roles = {
  xbar: "compute", down: "compute", bridge: "compute", dma: "frontend",
  reset: "control", clint: "control", plic: "control",
};

function terminal(id) {
  const pad = {
    nor: [260, "APB +0x1000"], dma: [260, "APB +0xe000"],
    reset: [163, "RST"], tcm: [163, "TCM"], plic: [362, "IRQ"],
  }[id] ?? (nodes[id].irq && [362, "IRQ" + nodes[id].irq]);
  if (!pad) return "";
  const [x, code] = pad, width = code.length * 11 + 18;
  return `<g class="soc-terminal"><rect class="soc-block" x="${x - width / 2}" y="10" width="${width}" height="24" rx="4"/>` +
    text(x, 22, code, 17, "currentColor", 'class="mono" text-anchor="middle"') + "</g>";
}

function renderSymbol({id, title, family}, {labels, interior}) {
  const {left, right, pinLength, draw} = symbols[id];
  // Scale the 11 × 8 corners by 2 and the bridge's 12 × 10 bevel by 2.5.
  const shell = id === "bridge"
    ? "M100 22H390L420 47V238L100 268Z"
    : "M100 38L122 22H398L420 38V252L398 268H122L100 252Z";
  return `<svg class="symbol-svg soc-symbol${labels ? "" : " no-port-labels"}${interior ? "" : " outline-only"}"
    data-module-role="${roles[id] ?? "memory"}" data-family="${family}" role="img" aria-label="${escape(title)} 结构图" viewBox="0 0 520 290">
    <path class="symbol-shell" d="${shell}"/>
    <g class="symbol-interior">${draw(right)}</g>
    <g class="symbol-ports">${pins(left, false)}${pins(right, true, pinLength)}${terminal(id)}</g></svg>`;
}
