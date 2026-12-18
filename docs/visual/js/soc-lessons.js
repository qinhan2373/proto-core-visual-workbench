import {nodes,windows,slots} from "./soc-map.js?v=soc-sta-5";

// Reviewed against address-map.md, sw/include/soc_map.h and the RTL at the report revision.
// Register offsets below are byte offsets, including the byte-addressed 16550.
export const lessons = {
  core:["AXI4 · M0","单发射核通过 32 位 AXI 访问片上系统。指令和数据各有 4 KiB 两路缓存，每侧用一颗 Tag 和一颗 Data SRAM。核内直接访问 ITCM / DTCM，绕过缓存与交叉开关。","The single-issue core is the 32-bit AXI master M0. Each 4 KiB two-way cache uses a tag and a data SRAM. Local ITCM and DTCM accesses bypass both the caches and the crossbar."],
  dma:["AXI4 · M1 / APB 14","先经 APB 写入源地址、目的地址和字节数，再启动搬运。DMA 作为第二个 AXI 主设备，先读再写，每个突发最多 8 个字，不跨 4 KiB 边界。","Program the source, destination and byte count over APB. DMA then reads and writes as the second AXI master, in bursts of up to eight words that never cross a 4 KiB boundary."],
  reset:["rst_n → rst → rst_core","低电平异步复位，时钟同步释放。SYSCTRL 的复位请求可单独保持处理器复位。进入同步域后的复位路径仍须检查。","Reset asserts asynchronously and releases on clock edges. SYSCTRL can keep the CPU in reset separately. Paths after synchronization still require timing checks."],
  xbar:["AXI4 · 2M × 8S","Xbar 在 CPU 和 DMA 间轮询，即使目标不同，每拍也最多一次读地址（AR）握手。各从设备可并行处理已接收的请求，读数据按主控分别选择返回，直至各自的突发结束。写事务串行处理。地址与掩码按位相与后匹配基址，未命中任何窗口时返回 DECERR。","The crossbar arbitrates between CPU and DMA round-robin. It accepts at most one read address (AR) per cycle, even for different targets. Slaves can work in parallel. The crossbar selects a read response stream per master until the burst ends. Writes are serialized. If the masked address matches no window, the crossbar returns DECERR."],
  down:["AXI4 · 64 / 128 → 32","宽核接入 32 位互连时拆分宽传输。当前 Single-Issue 已是 32 位，顶层未实例化该模块。可单独查看它的综合报告。","Splits wide transfers for a 32-bit fabric. This 32-bit Single-Issue top bypasses the adapter. Its STA report is from an independent build."],
  bridge:["AXI4 → APB4","地址位 [15:12] 选择 16 个 4 KiB 槽中的一个，低 12 位交给外设。只有槽 0–4、14、15 接入设备。","Address bits [15:12] select a 4 KiB slot. The peripheral decodes the low 12 bits. Only slots 0–4, 14 and 15 are populated."],
  clint:["AXI4 · MTIP / MSIP","mtime 每拍递增，达到或超过 mtimecmp 时拉高 MTIP。将比较值调到未来可撤销请求。写 msip 的第 0 位可置位或清除 MSIP。两路均直达 CPU，不经过 PLIC。","mtime increments each cycle. MTIP asserts when mtime reaches or exceeds mtimecmp. Move the compare value ahead to deassert it. Write bit 0 of msip to set or clear MSIP. Both go directly to the CPU, bypassing the PLIC."],
  plic:["AXI4 · MEIP","仅已使能且优先级严格大于阈值的挂起源参与仲裁。等于阈值时不触发，同优先级小编号优先。读 CLAIM 认领后，先在外设清源，再向 COMPLETE 写回同一编号。写 COMPLETE 只释放认领，未清的源可再次挂起。IRQ7/8 未接入。","Only enabled pending sources with priority strictly above the threshold qualify. Equality does not qualify. The lowest ID wins ties. Read CLAIM, clear the source at the peripheral, then write the same ID to COMPLETE. COMPLETE only releases the claim. An asserted source can pend again. IRQ7/8 are unused."],
  sram:["AXI4 · RWX","片内 SRAM 保存第二阶段引导程序。","On-chip SRAM holds the second-stage loader."],
  rom:["AXI4 · RX","从 Boot ROM 启动时，固件读取并校验 NOR 中的二级引导镜像。","When booting from ROM, firmware reads and verifies the second-stage image in NOR."],
  nor:["AXI4 XIP · RX / APB 1","取指或读取数据时，控制器将 AXI 突发读转成串行 Flash 访问。XIP 窗口只读。擦写使用同一控制器的 APB 命令口。","The controller converts AXI burst reads into serial flash transactions. Its 16 MiB XIP window is read-only. Erase and program operations use the APB command port of the same controller."],
  sdram:["AXI4 · RWX / DQ16","控制器将 32 位 AXI 请求转换为 16 位 SDRAM 访问。64 MiB 地址窗口可执行，数据侧可写回缓存。STA 只评估片上控制器和引脚预算。","The controller converts 32-bit AXI requests to a 16-bit SDRAM interface. The 64 MiB window supports execution and write-back caching. STA covers the on-chip controller and pin budgets."],
  tcm:["AXI4 → ext_*","DMA 经此端口利用 CPU 空闲周期访问紧耦合存储。低、高各 1 MiB 分别为 ITCM 与 DTCM 槽位，本配置各仅保留 64 B 占位。核内访问走本地端口。","DMA borrows idle core cycles through this external TCM port. The lower and upper 1 MiB slots select ITCM and DTCM. Each holds only 64 B here. CPU accesses use local ports."],
  uart:["APB4 · 8N1","收发各有 16 字节 FIFO，每位占用 16 × 分频值个时钟。LCR.DLAB=0 时，+00 读 RBR、写 THR，+01 读写 IER。LCR.DLAB=1 时，+00 和 +01 分别读写分频值的低字节 DLL 和高字节 DLM。","Separate 16-byte TX and RX FIFOs use 16 × divisor clocks per bit. With LCR.DLAB=0, read RBR or write THR at +00 and access IER at +01. With LCR.DLAB=1, +00 and +01 access the low (DLL) and high (DLM) bytes of the divisor."],
  norctl:["APB4 → axi_nor","与 NOR XIP 共用控制器。执行间接命令前先从 ROM 或 RAM 运行驱动并持有 LOCK，使用 256 字节缓冲区收发数据。","Shares the XIP controller. Run the driver from ROM or RAM and hold LOCK before indirect commands. A 256-byte buffer stages the data."],
  gpio:["APB4 · GPIO","开关输入的上升沿置位 pending。与中断使能按位相与后，任一有效位即可请求中断。写 1 清除相应挂起位。","Rising switch inputs set pending bits. Any enabled pending bit requests an interrupt. Write a one to clear the matching bit."],
  spi:["APB4 · SPI","microSD 使用独立于 NOR 的低有效片选。+0x10 的 GO_BSY 读出 BUSY，空闲时写 1 才启动（PSTRB[1]=1）。CHAR_LEN=0 表示传输 128 位。RX_NEG 和 TX_NEG 置 1 时，分别在下降沿采样 MISO、更新 MOSI，置 0 时用上升沿。","microSD uses active-low chip select on a separate bus from NOR. At +0x10, GO_BSY reads as BUSY. Write 1 with PSTRB[1]=1 to start only when idle. CHAR_LEN=0 selects 128 bits. RX_NEG and TX_NEG select the falling edge when set, rising when clear, for sampling MISO and changing MOSI respectively."],
  i2c:["APB4 · I²C","+0x0C 写 CR、读 SR。有效 APB 写须选中低字节（PSTRB[0]=1）。仅当 EN=1、TIP=0 且 STA、STO、RD、WR 中至少一项为 1 时启动。读数据后，ACK=0 应答，ACK=1 不应答。写 IACK=1 可独立清 IF，即使 TIP=1 或 EN=0 也有效。","Write CR and read SR at +0x0C. A valid APB write must select the low byte (PSTRB[0]=1). A command starts only with EN=1, TIP=0 and at least one of STA, STO, RD or WR set. After a read, ACK=0 sends an ACK and ACK=1 sends a NACK. Writing IACK=1 independently clears IF even with TIP=1 or EN=0."],
  dmactl:["APB4 → DMA","这是 DMA 主设备的编程端口。源地址、目的地址与长度必须按字对齐。控制器在忙时不接收新启动请求。","Programming port of the DMA master. Source, destination and length must be word-aligned. New start requests are ignored while busy."],
  sys:["APB4 → rst_core","复位时从 boot_vector 取启动向量。软件能单独复位 CPU，并读取地址图版本、实际存储容量与系统时钟。","Samples boot_vector at reset. Software can hold the CPU in reset and read the map version, effective memory sizes and system clock."],
  clock:["clk / rst_n","系统时钟约束同步路径，异步复位只在进入复位同步器之前豁免。","The system clock constrains synchronous paths. Only the asynchronous input to the reset synchronizer is exempt."],
  straps:["boot_vector[31:0]","板级在复位时给出启动地址。启动配置引脚 (Boot Straps) 在正常运行时保持稳定。","The board supplies the reset vector. Boot straps remain stable during normal operation."],
  mem:["mem_*","此评估启用片上 SDRAM 控制器，外部 AXI 存储器接口停用。","The on-chip SDRAM controller is enabled. The external AXI memory interface is inactive."],
  dramio:["sdram_*","读数据送入 DQ 输入端，命令、地址和写数据经输出端送往片外 SDRAM。","DQ inputs return read data. Commands, addresses and write data leave the chip through the SDRAM outputs."],
  flash:["nor_*","16 MiB 串行 Flash。XIP 与间接命令共用同一组片选、时钟和数据线。","16 MiB serial flash. XIP and indirect commands share the chip select, clock and data pins."],
  sd:["spi_*","片选和时钟由主机驱动，MOSI 发送，MISO 返回。","The host drives chip select and clock. MOSI sends data and MISO returns it."],
  twi:["i2c_*","SCL 和 SDA 分别采样引脚电平，输出使能控制下拉。","SCL and SDA sample the pads. Output enables control the pull-downs."],
  serial:["uart_*","异步收发线路通过波特率约定采样节奏。","The baud rate determines sampling on these asynchronous serial pins."],
  pads:["gpio_* / seg_out","板级开关输入与 LED、数码管输出独立于系统时钟。","Board switches, LEDs and seven-segment displays have no synchronous external timing reference."]
};

// The APB face drives the PLIC input. Clearing that input and completing a
// claim are separate operations, including on the dual-interface NOR and DMA.
export const irqSources={
  uart:[
    ["IER[0] 使能接收 FIFO 非空中断（RDA），IER[1] 使能发送 FIFO 变空中断（THRE）。",
     "IER[0] enables the RX data available interrupt (RDA). With IER[1] set, an emptying TX FIFO triggers THRE."],
    ["读 RBR 直到接收 FIFO 为空，或写 FCR[1]=1 复位接收 FIFO。读 IIR 或写 THR 清除 THRE 挂起位。",
     "Drain RBR or reset the RX FIFO with FCR[1]=1 to clear RDA. Read IIR or write THR to clear the THRE interrupt."]],
  norctl:[
    ["IRQ_EN[0]=1 时，间接命令完成（DONE）或串行访问超时（ERR，含 XIP）均可触发。",
     "With IRQ_EN[0]=1, indirect command completion (DONE) or a serial timeout (ERR, including XIP) asserts IRQ."],
    ["向 STATUS[1] 写 1 清 DONE，向 STATUS[2] 写 1 清 ERR。两位都清零后请求撤销。",
     "Write 1 to STATUS[1] to clear DONE and to STATUS[2] to clear ERR. Both must clear to release the request."]],
  gpio:[
    ["输入上升沿置位 PENDING。任一挂起位与对应 ENABLE 位同时为 1 即触发。",
     "Each rising input edge sets its PENDING bit. Any pending bit with its ENABLE bit set asserts IRQ."],
    ["向 PENDING 的对应位写 1 清除。若还有其他已使能的挂起位，请求保持有效。",
     "Write 1 to clear each matching PENDING bit. Other enabled pending bits keep IRQ asserted."]],
  spi:[
    ["传输结束时若 CTRL.IE=1，控制器锁存中断请求。",
     "If CTRL.IE=1 at transfer completion, the controller latches the interrupt."],
    ["写 CTRL（+0x10）清除请求。只读 BUSY 或写 TX 不会清除。若同拍又产生中断，置位优先。",
     "Write CTRL (+0x10) to clear IRQ. Reading BUSY or writing TX does not clear it. A new interrupt on the same cycle takes priority."]],
  i2c:[
    ["命令完成或仲裁丢失时置位 SR.IF。IF 与 CTR.IEN 同时为 1 时触发。",
     "Command completion or arbitration loss sets SR.IF. IRQ asserts when both IF and CTR.IEN are set."],
    ["有效低字节写 CR.IACK=1 清 IF（PSTRB[0]=1），不受 EN 或 TIP 限制。若同拍产生新事件，IF 仍置位。",
     "Write CR.IACK=1 with PSTRB[0]=1 to clear IF regardless of EN or TIP. A new event in the same cycle sets IF again."]],
  dmactl:[
    ["CTRL.IE=1 且 STATUS.DONE=1 时触发。传输出错也会置 DONE，ERR 本身不驱动中断。",
     "IRQ requires CTRL.IE=1 and STATUS.DONE=1. Failed transfers also set DONE. ERR alone does not drive IRQ."],
    ["向 STATUS[1] 写 1 清 DONE。若有错误，另向 STATUS[2] 写 1 清 ERR。只清 ERR 不会撤销请求。",
     "Write 1 to STATUS[1] to clear DONE. Write 1 to STATUS[2] separately to clear ERR if set. Clearing ERR alone leaves IRQ asserted."]]
};

export const registers={
  clint:[["0000","MSIP","[0] MSIP"],["4000 / 4004","MTIMECMP","Lo / Hi · 64 bits"],["bff8 / bffc","MTIME","Lo / Hi · 64 bits"]],
  plic:[["04–20","PRIORITY","4 × ID · [2:0]"],["1000","PENDING","[8:1]"],["2000","ENABLE","[8:1]"],["200000","THRESHOLD","[2:0]"],
    ["200004","CLAIM","R · ID"],["200004","COMPLETE","W · ID"]],
  uart:[["00","RBR / THR","DLAB=0 · R / W"],["01","IER","DLAB=0 · [1] THRE [0] RDA"],
    ["00","DLL","DLAB=1 · R/W · [7:0]"],["01","DLM","DLAB=1 · R/W · [7:0]"],
    ["02","IIR / FCR","R / W · [2:1] FIFO reset"],["03","LCR","[7] DLAB"],["04","MCR","[4] Loopback"],["05","LSR","[5] THRE [0] DR"],["06","MSR","R"],["07","SCR","[7:0]"]],
  dma:[["00","SRC","[31:0]"],["04","DST","[31:0]"],["08","LEN","Bytes · 4B aligned"],["0c","CTRL","[1] IE [0] START"],["10","STATUS","[2:1] ERR/DONE W1C · [0] BUSY"]],
  norctl:[["00","STATUS","[3] LOCK [2] ERR [1] DONE [0] BUSY"],["04","CONFIG","[1] QUAD [0] LOCK"],["08","DIVIDER","[7:0]"],["0c","COMMAND","[31] START [9] READ [8] ADDR [7:0] OP"],["10","ADDRESS","Flash"],["14","LENGTH","≤ 256 B"],["18","TIMEOUT","Cycles"],["1c","IRQ_EN","[0]"],["100–1ff","BUFFER","256 B"]],
  gpio:[["00","LED","GPIO OUT"],["04","SWITCH","GPIO IN"],["08","SEG","SEG OUT"],["10","PENDING","W1C"],["14","ENABLE","IRQ mask"]],
  spi:[["00–0c","TX0–3 / RX0–3","W / R · 128 bits"],["10","CTRL","[13] ASS [12] IE [11] LSB [10] TX_NEG [9] RX_NEG [8] GO_BSY [6:0] CHAR_LEN"],["14","DIVIDER","[15:0]"],["18","SS","[7:0]"]],
  i2c:[["00","PRER","[15:0]"],["04","CTR","[7] EN [6] IEN"],["08","TXR / RXR","W / R · [7:0]"],
    ["0c","CR (W)","[7] STA [6] STO [5] RD [4] WR [3] ACK [0] IACK"],
    ["0c","SR (R)","[7] RxACK [6] BUSY [5] AL [1] TIP [0] IF"]],
  sys:["RESET_VECTOR","CORE_CTRL","STATUS","SCRATCH","ID","MAP_VERSION","ITCM_BYTES","DTCM_BYTES","SRAM_BYTES","FLASH_BYTES","SDRAM_BYTES","DCACHE_LINE","ICACHE_LINE","BOOTROM_BYTES","CLK_HZ"].map((name,i)=>[(4*i).toString(16).padStart(2,"0"),name,["boot_vector","[0] RESET","[0] HALTED","R/W","0x5053_4f43","3"][i]??"RO"])
};
export const boot=[
  ["rom","从复位向量开始执行，读取 NOR 镜像头。","Start at the reset vector and read the NOR image header."],
  ["nor","校验二级引导镜像并复制到片内 SRAM。镜像无效时进入串口恢复。","Validate stage 2 and copy it into SRAM. Invalid images enter UART recovery."],
  ["sram","跳到 SRAM，启用四线读取，由 DMA 把应用搬到 SDRAM。","Jump to SRAM, enable quad reads and use DMA to copy the application to SDRAM."],
  ["sdram","校验应用镜像，跳转至 SDRAM 中的入口。","Verify the application image and jump to its entry in SDRAM."]
];

// Each step may use several paths. Only a participant unique to one step
// identifies it unambiguously when picked outside the step list.
export const bootPaths=[
  [["core","xbar","rom"]],
  [["core","xbar","nor"],["flash","nor"],["norctl","nor"],["xbar","sram"]],
  [["nor","xbar","dma","xbar","sdram"],["core","xbar","sram"]],
  [["core","xbar","sdram"]]
];

// The address target, IRQ source or boot step owns the highlighted path.
// Other picks offer an explicit inspection without changing that path.
export function selectLesson(state,id,hit=null){
  const {view}=state;
  const pick={node:id,hit,slot:hit?.slot??null,candidate:null,selected:true};
  if(view==="map"&&!nodes[id].base)return {candidate:id};
  if(view==="irq"&&id!=="clint"&&!nodes[id].irq)return {candidate:id};
  if(view==="boot"){
    const steps=bootPaths.flatMap((paths,i)=>paths.some(path=>path.includes(id))?[i]:[]);
    if(steps.length!==1)return {candidate:id};
    pick.step=steps[0];
  }
  return pick;
}

export const addressValue=s=>parseInt(s.replaceAll("_",""),16);
export const hexAddress=n=>"0x"+n.toString(16).padStart(8,"0").replace(/(.{4})/,"$1_");
const contains=(id,address)=>((address & addressValue(nodes[id].mask))>>>0)===addressValue(nodes[id].base);

// protosoc.v:54,486,607 and sim/Makefile:129. The replay build sets
// BOOTROM_INIT but omits BOOTROM_AW. Never edit trace.parameters or treat
// the small, uninitialised STA interface as the firmware address range.
const reviewedSoc="1b76001fa6293f4de9ac0cd3bb10e0ae4dc4e678";
export function addressConfig(mode,timing,trace){
  if(mode==="replay"){
    const p=trace?.parameters??{};
    if(Object.hasOwn(p,"BOOTROM_AW"))return {...p,romSource:"trace"};
    if(trace?.soc===reviewedSoc&&trace.schema==="proto-soc-replay/v1"&&
       p.BOOTROM_INIT==="sw/boot/build/rom.hex"&&trace.flags?.includes("EXTRA_VFLAGS=--public-flat-rw")&&
       !trace.flags.includes("BOOTROM_AW"))
      return {...p,BOOTROM_AW:13,romSource:"inherited"};
    return p;
  }
  const p=timing.designs.protosoc.parameters;
  if(mode==="sta"||mode==="sdc")return {...p,romSource:"sta"};
  // These memory parameters are common to the workbench builds.
  const {SRAM_SP,SRAM_AW,ITCM_AW,DTCM_AW}=p;
  const shared={SRAM_SP,SRAM_AW,ITCM_AW,DTCM_AW};
  return timing.revisions.soc===reviewedSoc?{...shared,BOOTROM_AW:13,romSource:"rtl"}:shared;
}

export function romCapacity({BOOTROM_AW:aw}){
  return Number.isInteger(aw)&&aw>=6&&aw<=16?2**aw:null;
}
export const memorySize=bytes=>bytes>=1024?bytes/1024+" KiB":bytes+" B";
const romWindow=()=>memorySize(2**32-addressValue(nodes.rom.mask));
export function romSummary(params,L){
  const bytes=romCapacity(params),window="S7 · "+romWindow()+L(" 译码"," decode");
  if(!bytes)return window+" · "+L("ROM 容量未知","ROM capacity unknown");
  const origin={
    rtl:L("RTL 默认","RTL default"),
    inherited:L("仿真沿用 RTL 默认","Sim · RTL default"),
    trace:L("Trace 参数","Trace parameter"),
    sta:params.BOOTROM_INIT==="none"?L("STA 占位","STA parked"):"STA"
  }[params.romSource];
  return [window, memorySize(bytes)+" ROM",origin].filter(Boolean).join(" · ");
}

// Partial addresses still use the atlas text search. A complete key resolves
// to one port (or an explicit decode miss), never to both faces of an IP.
export function resolveLookup(text){
  const q=text.trim(),irq=/^irq\s*(\d+)$/i.exec(q);
  if(irq){
    const id=slots.find(([key])=>nodes[key].irq===Number(irq[1]))?.[0];
    return {id,irq:Number(irq[1])};
  }
  if(!/^(?:0x)?[\da-f](?:_?[\da-f]){7}$/i.test(q))return null;
  const address=addressValue(q);
  let id=windows.find(([key])=>contains(key,address))?.[0];
  if(id==="bridge")id=slots.find(([key])=>contains(key,address))?.[0]??id;
  const slot=id==="tcm"?(address & 0x100000?"dtcm":"itcm"):null;
  return {id,address,slot};
}

// Offsets in the reviewed register table are hexadecimal. Multiple rows may
// describe the same address (read/write or banked registers).
function matchesRegister(off,offset){
  return off.split(" / ").some(part=>{
    const [first,last]=part.split("–").map(addressValue);
    return last==null?offset===first:offset>=first&&offset<=last&&offset%4===0;
  });
}
const offsetText=value=>"+0x"+value.toString(16).padStart(2,"0");
// Mirror select bits and byte lanes are independent. Dropping [1:0] for
// word selection does not make all byte writes equivalent to a word write.
export function decodeRegister(id,offset){
  const table=registers[id==="dmactl"?"dma":id];
  if(!table)return null;
  if(id==="norctl"&&offset%4)return {unaligned:true};
  const local=id==="uart"?offset&7:id==="dmactl"?offset&63:offset;
  const lane=id==="uart"?0:local%4,base=local-lane;
  const names=table.filter(([off])=>matchesRegister(off,base)).map(([,name])=>name);
  let name=names.join(" / ");
  if(id==="spi"&&base<16)name="TX"+base/4+" / RX"+base/4;
  if(name==="PRIORITY")name+="["+base/4+"]";
  if(name==="MTIMECMP"||name==="MTIME")name+=base%8?"[63:32]":"[31:0]";
  return {base,lane,name,alias:offset!==local};
}

// Explain what the selected register can do, not what a particular access
// did. An address alone does not specify direction, strobes, DLAB or BUSY.
export function registerAccess({id,address},L){
  if(address==null||!nodes[id]?.base)return "";
  const reg=decodeRegister(id,address-addressValue(nodes[id].base));
  if(!reg||reg.unaligned||!reg.name)return "";
  const {base}=reg;
  if(id==="uart"){
    const action=[
      L("DLAB=0 时读 RBR 弹出可用字节，写 THR 发送。DLAB=1 时读写 DLL。","With DLAB=0, read RBR to pop an available byte or write THR to transmit. DLAB=1 selects DLL."),
      L("DLAB=0 读写 IER，DLAB=1 读写 DLM。","DLAB=0 selects IER, DLAB=1 selects DLM."),
      L("读 IIR 清 THRE 挂起。写 FCR[1]/[2] 为 1 分别复位 RX/TX FIFO。","Reading IIR clears THRE pending. Write ones to FCR[1]/[2] to reset the RX/TX FIFOs respectively."),
      L("LCR[7] 选择 DLAB。","LCR[7] selects DLAB."),
      L("MCR[4] 控制回环。","MCR[4] controls loopback."),
      L("LSR 只读，读状态不弹出数据。","LSR is read-only. Reading status does not pop data."),
      L("MSR 只读。","MSR is read-only."),
      L("SCR 可读写。","SCR is read/write.")
    ][base];
    return L("paddr[2:0] 选字节寄存器，写须使能对应 PSTRB。","paddr[2:0] selects one byte. Writes require the matching PSTRB. ")+action;
  }
  if(id==="dmactl"){
    const action=base===16?L("PSTRB[0]=1 时写 1 清 DONE[1] / ERR[2]，BUSY[0] 只读。","With PSTRB[0]=1, write ones to clear DONE[1] / ERR[2]. BUSY[0] is read-only."):
      base===12?L("PSTRB[0]=1 时可写 IE[1]，空闲时写 START[0]=1 才启动。","PSTRB[0] selects IE[1] and START[0]. Writing START=1 launches DMA only when idle."):
      L("空闲时按 PSTRB 写入，忙时写入无效。","Writes use PSTRB and are ignored while busy.");
    return L("paddr[5:2] 选 32 位寄存器。","paddr[5:2] selects a 32-bit register. ")+action;
  }
  if(id==="norctl")return L("按 paddr[11:0] 译码，须字对齐。","Full paddr[11:0] decode. Use word-aligned addresses. ")+
    (base===0?L("DONE / ERR 写 1 清除。","Write ones to clear DONE / ERR."):
      base===12?L("COMMAND 只写，启动须持有 LOCK。","COMMAND is write-only. Starting requires LOCK."):
      base>=256?L("写缓冲区须持有 LOCK 且控制器空闲。","Buffer writes require LOCK and an idle controller."):"");
  if(id==="plic"&&base===0x200004)return L("读 CLAIM 可认领中断。写 COMPLETE 需 WSTRB[0] 有效，写入已认领的 ID。","A CLAIM read can claim an interrupt. Write the claimed ID to COMPLETE with WSTRB[0] enabled.");
  if(id==="plic"&&(base<=32||base===0x200000))return L("仅低 3 位有效，写入需 WSTRB[0]=1。","Only bits [2:0] are implemented. Writes require WSTRB[0]=1.");
  if(id==="gpio"&&base===16)return L("PENDING 按字节选通，写 1 清对应位。","Write ones to clear PENDING bits in enabled byte lanes.");
  if(id==="i2c"&&base===12)return L("读 SR，写 CR。PSTRB[0]=1 时写 IACK=1 清 IF。","Read SR or write CR. Write IACK=1 with PSTRB[0] to clear IF.");
  if(id==="spi"&&base<16)return L("读 RX，写 TX。忙时忽略写入。","Read RX or write TX. Writes are ignored while busy.");
  if(id==="spi"&&base===16)return L("读 BUSY，写 CTRL 清 IRQ。空闲时 PSTRB[1]=1 且写 GO_BSY=1 才启动。","Read BUSY. Writing CTRL clears IRQ. To start, write GO_BSY=1 with PSTRB[1] enabled while idle.");
  if(id==="sys"&&base===4)return L("PSTRB[0]=1 时写位 0 控制核复位。","Write bit 0 with PSTRB[0] enabled to control core reset.");
  if((id==="sys"&&base!==0&&base!==12)||(id==="gpio"&&base===4)||(id==="plic"&&base===0x1000))
    return L("只读，写入无效。","Read-only. Writes are ignored.");
  return L("按字选择寄存器，访问宽度和字节选通决定有效字段。","Word decode. Access width and byte strobes determine the affected fields.");
}

export function lookupLabel({id,address,slot,irq},params,L){
  if(irq!=null)return "IRQ"+irq+" · "+(id?nodes[id].port:L("无已连接的中断源","No connected source"));
  if(!id)return L("未命中地址窗口","Unmapped address")+" · DECERR";
  const offset=address-addressValue(nodes[id].base);
  if(id==="bridge")return "APB "+(offset>>>12)+" · "+L("保留","Reserved")+" · SLVERR";
  if(id==="sram"&&params.SRAM_SP===1&&offset>=2**params.SRAM_AW)
    return L("SRAM 镜像","SRAM alias")+" → "+hexAddress(addressValue(nodes[id].base)+offset%2**params.SRAM_AW);
  if(slot){
    const aw=params[slot.toUpperCase()+"_AW"];
    if(!Number.isInteger(aw))return slot.toUpperCase()+" · "+L("容量未知","Capacity unknown");
    const size=4*2**aw;
    return slot.toUpperCase()+" · "+(offset%0x100000<size?size+" B":L("超出物理范围","Outside physical range")+" · SLVERR");
  }
  if(id==="rom"){
    const bytes=romCapacity(params);
    return romSummary(params,L)+(bytes==null?"":offset<bytes?L(" · 范围内"," · In range"):L(" · 超出 ROM 容量"," · Outside ROM capacity"));
  }
  const reg=decodeRegister(id,offset);
  if(!reg)return nodes[id].port+" · "+L("窗口偏移","Window offset")+" "+offsetText(offset);
  if(reg.unaligned)return offsetText(offset)+" · "+L("未按字对齐","Unaligned")+" · PSLVERR";
  if(!reg.name)return L("保留 · 无独立寄存器","Reserved · No distinct register")+" "+offsetText(offset)+
    (id==="norctl"?L(" · 读零，写 PSLVERR"," · Reads zero, writes raise PSLVERR"):"");
  return reg.name+" "+offsetText(offset)+(reg.alias?L(" · 镜像"," · Alias"):"")+
    (reg.lane?L(" · 字节 "," · Byte lane ")+reg.lane:"")+
    (reg.alias||reg.lane?L(" · 建议用 "," · Use ")+offsetText(reg.base):"");
}
