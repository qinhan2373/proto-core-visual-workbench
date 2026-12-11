// Reviewed against address-map.md, sw/include/soc_map.h and the RTL at the report revision.
// Register offsets below are byte offsets, including the byte-addressed 16550.
export const lessons = {
  core:["AXI4 · M0","单发射核通过 32 位 AXI 访问片上系统。指令和数据各有 4 KiB 两路缓存，每侧用一颗 Tag 和一颗 Data SRAM。核内直接访问 ITCM / DTCM，绕过缓存与交叉开关。","The single-issue core is the 32-bit AXI master M0. Each 4 KiB two-way cache uses a tag and a data SRAM. Local ITCM and DTCM accesses bypass both the caches and the crossbar."],
  dma:["AXI4 · M1 / APB 14","先经 APB 写入源地址、目的地址和字节数，再启动搬运。DMA 作为第二个 AXI 主设备，先读再写，每个突发最多 8 个字，不跨 4 KiB 边界。","Program the source, destination and byte count over APB. DMA then reads and writes as the second AXI master, in bursts of up to eight words that never cross a 4 KiB boundary."],
  reset:["rst_n → rst → rst_core","低电平异步复位，时钟同步释放。SYSCTRL 的复位请求可单独保持处理器复位。进入同步域后的复位路径仍须检查。","Reset asserts asynchronously and releases on clock edges. SYSCTRL can keep the CPU in reset separately. Paths after synchronization still require timing checks."],
  xbar:["AXI4 · 2M × 8S","Core 和 DMA 共用 8 个从端口。地址与掩码按位相与后匹配基址，同一目标有争用时轮询仲裁。读事务可以重叠，写事务串行化。未命中任何窗口时返回 DECERR。","Core and DMA share eight slave ports. The crossbar matches each masked address to a base, then arbitrates competing requests round-robin. Reads may overlap. Writes are serialized. An unmapped address returns DECERR."],
  down:["AXI4 · 64 / 128 → 32","宽核接入 32 位互连时拆分宽传输。当前 Single-Issue 已是 32 位，顶层未实例化该模块。可单独查看它的综合报告。","Splits wide transfers for a 32-bit fabric. This 32-bit Single-Issue top bypasses the adapter. Its STA report is from an independent build."],
  bridge:["AXI4 → APB4","地址位 [15:12] 选择 16 个 4 KiB 槽中的一个，低 12 位交给外设。只有槽 0–4、14、15 接入设备。","Address bits [15:12] select a 4 KiB slot. The peripheral decodes the low 12 bits. Only slots 0–4, 14 and 15 are populated."],
  clint:["AXI4 · MTIP / MSIP","mtime 每个系统时钟递增一次，达到 mtimecmp 后发出定时中断。软件写 msip 可单独请求软件中断，两路均直达核。","mtime increments every system clock. Reaching mtimecmp asserts the timer interrupt. Software can set msip separately. Both interrupts reach the core directly."],
  plic:["AXI4 · MEIP","8 个源位中接入 6 路。只仲裁已使能且优先级高于阈值的挂起源，优先级相同时小编号优先。读 CLAIM 认领，处理后写回编号完成。","Six of eight sources are wired. Enabled pending sources above threshold compete by priority, with the lowest ID breaking ties. Read CLAIM to claim a source and write its ID back to complete."],
  sram:["AXI4 · RWX","128 KiB 解码窗口内仅实现 16 KiB。单端口 2048×64 SRAM 保存第二阶段引导程序。超出实际容量返回 SLVERR。","Only 16 KiB of the 128 KiB decode window is implemented. A single-port 2048×64 SRAM holds the stage 2 loader. Access beyond physical capacity returns SLVERR."],
  rom:["AXI4 · RX","默认启动向量指向这里。正常固件校验 NOR 中的二级引导镜像。本次 STA 仅保留 64 B 只读 AXI 接口，未初始化固件，也没有 ROM 硬宏。","The default reset vector points here. Boot firmware normally validates the second stage in NOR. STA uses a 64 B read-only AXI interface without initialized firmware or a ROM macro."],
  nor:["AXI4 XIP · RX / APB 1","取指或读取数据时，控制器将 AXI 突发读转成串行 Flash 访问。XIP 窗口只读。擦写使用同一控制器的 APB 命令口。","The controller converts AXI burst reads into serial flash transactions. Its 16 MiB XIP window is read-only. Erase and program operations use the APB command port of the same controller."],
  sdram:["AXI4 · RWX / DQ16","控制器将 32 位 AXI 请求转换为 16 位 SDRAM 访问。64 MiB 地址窗口可执行，数据侧可写回缓存。STA 只评估片上控制器和引脚预算。","The controller converts 32-bit AXI requests to a 16-bit SDRAM interface. The 64 MiB window supports execution and write-back caching. STA covers the on-chip controller and pin budgets."],
  tcm:["AXI4 → ext_*","DMA 经此端口利用 CPU 空闲周期访问紧耦合存储。低、高各 1 MiB 分别为 ITCM 与 DTCM 槽位，本配置各仅停放 64 B。核内访问走本地端口。","DMA borrows idle core cycles through this external TCM port. The lower and upper 1 MiB slots select ITCM and DTCM. Each holds only 64 B here. CPU accesses use local ports."],
  uart:["APB4 · 8N1","收发各有 16 字节 FIFO。每位持续 16 倍分频值个时钟。LCR 的 DLAB 位切换数据口和分频寄存器。","Separate 16-byte TX and RX FIFOs. Each bit takes 16 times the divisor in clocks. DLAB in LCR selects the divisor registers in place of data and interrupt enable."],
  norctl:["APB4 → axi_nor","与 NOR XIP 共用控制器。执行间接命令前先从 ROM 或 RAM 运行驱动并持有 LOCK，使用 256 字节缓冲区收发数据。","Shares the XIP controller. Run the driver from ROM or RAM and hold LOCK before indirect commands. A 256-byte buffer stages the data."],
  gpio:["APB4 · GPIO","开关输入的上升沿置位 pending。与中断使能按位相与后，任一有效位即可请求中断。写 1 清除相应挂起位。","Rising switch inputs set pending bits. Any enabled pending bit requests an interrupt. Write a one to clear the matching bit."],
  spi:["APB4 · SPI","通用串行控制器以 128 位移位寄存器收发数据，片选低有效。microSD 使用这组引脚，与 NOR 串行接口独立。","A 128-bit shift register sends and receives data with active-low chip selects. The microSD interface is independent of the dedicated NOR pins."],
  i2c:["APB4 · I²C","开漏引脚依靠上拉释放到高电平。先设预分频并使能，再发起 START、读写和 STOP。TIP 为 1 时命令写入无效。","Open-drain pins rely on pull-ups for a high level. Program the prescaler, enable the interface and issue START, read/write and STOP. Command writes are ignored while TIP is set."],
  dmactl:["APB4 → DMA","这是 DMA 主设备的编程端口。源地址、目的地址与长度必须按字对齐。控制器在忙时不接收新启动请求。","Programming port of the DMA master. Source, destination and length must be word-aligned. New start requests are ignored while busy."],
  sys:["APB4 → rst_core","复位时从 boot_vector 取启动向量。软件能单独复位 CPU，并读取地址图版本、实际存储容量与系统时钟。","Samples boot_vector at reset. Software can hold the CPU in reset and read the map version, effective memory sizes and system clock."],
  clock:["clk / rst_n","系统时钟约束同步路径，异步复位只在进入复位同步器之前豁免。","The system clock constrains synchronous paths. Only the asynchronous input to the reset synchronizer is exempt."],
  straps:["boot_vector[31:0]","板级在复位时给出启动地址。启动绑带在正常运行时保持稳定。","The board supplies the reset vector. Boot straps remain stable during normal operation."],
  mem:["mem_*","此评估启用片上 SDRAM 控制器，外部 AXI 存储器接口停用。","The on-chip SDRAM controller is enabled. The external AXI memory interface is inactive."],
  dramio:["sdram_*","读数据送入 DQ 输入端，命令、地址和写数据经输出端送往片外 SDRAM。","DQ inputs return read data. Commands, addresses and write data leave the chip through the SDRAM outputs."],
  flash:["nor_*","16 MiB 串行 Flash。XIP 与间接命令共用同一组片选、时钟和数据线。","16 MiB serial flash. XIP and indirect commands share the chip select, clock and data pins."],
  sd:["spi_*","片选和时钟由主机驱动，MOSI 发送，MISO 返回。","The host drives chip select and clock. MOSI sends data and MISO returns it."],
  twi:["i2c_*","SCL 和 SDA 分别采样引脚电平，输出使能控制下拉。","SCL and SDA sample the pads. Output enables control the pull-downs."],
  serial:["uart_*","异步收发线路通过波特率约定采样节奏。","The baud rate determines sampling on these asynchronous serial pins."],
  pads:["gpio_* / seg_out","板级开关输入与 LED、数码管输出独立于系统时钟。","Board switches, LEDs and seven-segment displays have no synchronous external timing reference."]
};

export const registers={
  clint:[["0000","MSIP","[0] MSIP"],["4000 / 4004","MTIMECMP","Lo / Hi · 64 bit"],["bff8 / bffc","MTIME","Lo / Hi · 64 bit"]],
  plic:[["04–20","PRIORITY","4 × ID · [2:0]"],["1000","PENDING","[8:1]"],["2000","ENABLE","[8:1]"],["200000","THRESHOLD","[2:0]"],["200004","CLAIM / DONE","R / W · ID"]],
  uart:[["00","RBR / THR","R / W · DLL¹"],["01","IER","[1] THRE [0] RDA · DLM¹"],["02","IIR / FCR","R / W · [2:1] FIFO reset"],["03","LCR","[7] DLAB¹"],["04","MCR","[4] Loopback"],["05","LSR","[5] THRE [0] DR"],["06","MSR","R"],["07","SCR","[7:0]"]],
  dma:[["00","SRC","[31:0]"],["04","DST","[31:0]"],["08","LEN","Bytes · 4B aligned"],["0c","CTRL","[1] IE [0] START"],["10","STATUS","[2:1] ERR/DONE W1C · [0] BUSY"]],
  norctl:[["00","STATUS","[3:0] LOCK ERR DONE BUSY"],["04","CONFIG","[1] QUAD [0] LOCK"],["08","DIVIDER","[7:0]"],["0c","COMMAND","[31] START [9] READ [8] ADDR [7:0] OP"],["10","ADDRESS","Flash"],["14","LENGTH","≤ 256 B"],["18","TIMEOUT","Cycles"],["1c","IRQ EN","[0]"],["100–1ff","BUFFER","256 B"]],
  gpio:[["00","LED","GPIO OUT"],["04","SWITCH","GPIO IN"],["08","SEG","SEG OUT"],["10","PENDING","W1C"],["14","ENABLE","IRQ mask"]],
  spi:[["00–0c","TX0–3 / RX0–3","W / R · 128 bit"],["10","CTRL","[13] ASS [12] IE [11] LSB [8] GO [6:0] LEN"],["14","DIVIDER","[15:0]"],["18","SS","[7:0]"]],
  i2c:[["00","PRER","[15:0]"],["04","CTR","[7] EN [6] IEN"],["08","TXR / RXR","W / R · [7:0]"],["0c","CR / SR","[7:4] STA STO RD WR · [1] TIP [0] IF"]],
  sys:["RESET_VECTOR","CORE_CTRL","STATUS","SCRATCH","ID","MAP_VERSION","ITCM_BYTES","DTCM_BYTES","SRAM_BYTES","FLASH_BYTES","SDRAM_BYTES","DCACHE_LINE","ICACHE_LINE","BOOTROM_BYTES","CLK_HZ"].map((name,i)=>[(4*i).toString(16).padStart(2,"0"),name,["boot_vector","[0] RESET","[0] HALTED","R/W","0x5053_4f43","3"][i]??"RO"])
};
export const boot=[
  ["rom","从复位向量开始执行，读取 NOR 镜像头。","Start at the reset vector and read the NOR image header."],
  ["nor","校验二级引导镜像并复制到片内 SRAM。镜像无效时进入串口恢复。","Validate stage 2 and copy it into SRAM. Invalid images enter UART recovery."],
  ["sram","跳到 SRAM，启用四线读取，由 DMA 把应用搬到 SDRAM。","Jump to SRAM, enable quad reads and use DMA to copy the application to SDRAM."],
  ["sdram","校验应用镜像，跳转至 SDRAM 中的入口。","Verify the application image and jump to its entry in SDRAM."]
];
