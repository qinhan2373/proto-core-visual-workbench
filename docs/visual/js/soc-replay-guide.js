// Bookmark keys come from the capture. A sampling window can span several
// phases or provide additional context without a bookmark of its own.
const guides={
  "timer-uart":{
    intro:["CPU 配置 CLINT 定时与软件中断，进入 Trap 处理程序，并通过 APB 驱动 UART16550 输出字符。",
      "Trace CLINT timer and software interrupts through CPU trap handling and UART16550 output over APB."],
    windows:[
      ["定时比较与中断","Timer compare & IRQ"],["Trap 上下文保存","Trap context save"],
      ["软件中断","Software IRQ"],["串口结果输出","UART result"],["串口行结束符","UART CR/LF"]
    ],
    phases:{
      "Write mtimecmp":[["配置比较值","Set timer compare"],
        ["CPU 写入 mtimecmp 低位，使其小于 mtime。","The CPU sets the low word of mtimecmp so the threshold falls below mtime."],
        ["Proto-Core → AXI4 Xbar → CLINT 及比较进度。","Follow the write through AXI4 Xbar to the CLINT comparator."]],
      "Timer trap":[["触发定时中断","Timer interrupt"],
        ["mtime 已达到比较值，CPU 响应定时中断。","The timer has reached its threshold. The CPU takes the interrupt."],
        ["CLINT → Proto-Core 的 MTIP 与 irq_timer。","Check MTIP from CLINT to Proto-Core and the irq_timer indicator."]],
      "Enter ISR":[["进入 Trap 处理程序","Trap handler entry"],
        ["CPU 派发处理程序首条指令，准备分配栈帧。","The CPU issues the first handler instruction to allocate a stack frame."],
        ["Proto-Core 派发记录中的 addi sp,sp,-64。","Locate addi sp,sp,-64 in the Proto-Core issue record."]],
      "Set msip":[["置位软件中断","Set MSIP"],
        ["CPU 向 CLINT 的 msip 写 1，请求软件中断。","The CPU writes 1 to the CLINT msip register to request an interrupt."],
        ["AXI 写数据通道 M0 W 与下一周期的 msip。","Compare M0 W with msip in the next cycle."]],
      "Software trap":[["触发软件中断","Software interrupt"],
        ["CPU 响应 MSIP 请求，转入软件中断处理。","The CPU takes the software interrupt signaled by MSIP."],
        ["MSIP → Core 中断线与 irq_software。","Check MSIP → Core and the irq_software indicator."]],
      "UART output":[["串口输出","UART TX"],
        ["CPU 经 APB 写入串口发送保持寄存器。","The CPU writes to the UART transmit holding register over APB."],
        ["APB W → UART16550 与终端的 PASS 输出。","Check APB W to UART16550 and PASS in the TX console."]]
    }
  },
  "plic-irq":{
    intro:["验证 UART 回环接收触发外部中断后，CPU 通过 PLIC 认领中断、清除请求并提交完成通知的过程。",
      "Follow a UART loopback interrupt through PLIC selection, claim, clearing and completion."],
    windows:[
      ["UART 中断请求","UART interrupt"],["中断认领","PLIC claim"],
      ["清除中断源","Source clearing"],["中断完成通知","PLIC completion"]
    ],
    phases:{
      "UART raises IRQ1":[["UART 触发 IRQ1","UART asserts IRQ1"],
        ["UART 收到回环字节，向 PLIC 置位 IRQ1。","A loopback byte reaches the UART, asserting IRQ1 to the PLIC."],
        ["UART16550 → PLIC 的 IRQ1 与 UART 行。","Trace IRQ1 from UART16550 to the UART row in the PLIC monitor."]],
      "External trap":[["触发外部中断","External interrupt"],
        ["PLIC 选中中断源 1，CPU 响应外部中断。","PLIC selects source 1. The CPU takes the external interrupt."],
        ["PLIC → Proto-Core 的中断线与 Best ID。","Check the PLIC interrupt line to the CPU and Best ID."]],
      "Read CLAIM":[["读取 CLAIM","Read CLAIM"],
        ["CPU 读取 CLAIM，返回值 1 标识 UART 中断。","A CLAIM read returns source ID 1, identifying the UART."],
        ["CLAIM 1 与下一周期 UART 行的 Pend、Claim。","Check CLAIM 1, then Pend and Claim in the UART row next cycle."]],
      "Clear source":[["清除中断源","Clear IRQ source"],
        ["CPU 读出接收数据，UART 撤销 IRQ1。","Reading the received byte deasserts UART IRQ1."],
        ["PLIC 的 UART 行中 IRQ 复位，Claim 仍有效。","In the UART row, IRQ is low while Claim remains asserted."]],
      "Write COMPLETE":[["写 COMPLETE","Write COMPLETE"],
        ["CPU 将中断源编号 1 写回 PLIC，完成中断处理。","The CPU writes source ID 1 to PLIC to complete the interrupt."],
        ["COMPLETE 1 与下一周期撤销的 Claim。","Check COMPLETE 1 and the cleared Claim bit next cycle."]]
    }
  },
  "dma-coherence":{
    intro:["验证 DMA 传输前后的缓存一致性维护，并观察 CPU 轮询状态与 DMA 访问 SDRAM 的并发过程。",
      "Inspect cache maintenance before and after DMA, then compare CPU and DMA bus activity."],
    windows:[
      ["源数据写入","Source store"],["缓存行写回","Cache clean"],["DMA 参数配置","DMA setup"],
      ["启动与并发访问","Start & overlap"],["传输完成","Completion"],["目标行失效","Invalidation"]
    ],
    phases:{
      "CPU store":[["写入源数据","Store source data"],
        ["CPU 执行存储指令，将数据写入源缓冲区。","A CPU store writes the source buffer before DMA starts."],
        ["Proto-Core 的 sw 提交记录与源地址。","Match the retired sw in Proto-Core to the source address above."]],
      "Clean D-Cache":[["清理 D-Cache","Clean D-Cache"],
        ["CPU 执行 cbo.clean，将源缓存行的修改写回内存。","The CPU uses cbo.clean to write back modified source data for DMA."],
        ["Proto-Core 的 cbo.clean 与源缓存行地址。","Check cbo.clean in Proto-Core and the source line address."]],
      "Start DMA":[["APB 启动 DMA","Start DMA via APB"],
        ["CPU 配置源地址、目标地址和长度后写 CTRL，启动 DMA 并使能完成中断。","The CPU programs SRC, DST and LEN, then writes CTRL to start DMA with interrupts enabled."],
        ["AXI → APB → DMA Ctrl 与 SRC、DST、LEN。","Trace the APB write to DMA Ctrl and verify SRC, DST and LEN."]],
      "M0 + M1":[["双主控并发","Concurrent masters"],
        ["CPU 读状态，DMA 同拍接收 SDRAM 数据。","The CPU reads DMA status as DMA receives SDRAM data in the same cycle."],
        ["AXI4 Xbar 左侧的 M0 R 与 M1 R 返回通路。","Compare the M0 R and M1 R return paths at the AXI4 Xbar."]],
      "Done · IRQ6":[["完成并触发 IRQ6","DMA done · IRQ6"],
        ["DMA 传输完成，置位 DONE 并向 PLIC 请求中断。","DMA sets DONE and asserts IRQ6 to PLIC on transfer completion."],
        ["DMA 的 DONE、IRQ6 与通向 PLIC 的中断线。","Check DONE, IRQ6 and the interrupt line to PLIC."]],
      "Invalidate line":[["失效目标缓存行","Invalidate dest. line"],
        ["CPU 执行 cbo.inval，避免后续读取旧缓存副本。","The CPU uses cbo.inval to prevent a stale destination read."],
        ["对照 cbo.inval 的地址与 DMA 的 DST。","Compare the cbo.inval address with DMA's DST."]]
    }
  },
  "nor-sdram":{
    intro:["跟踪 CPU 通过 XIP 访问 NOR 闪存的读请求，并观察 SDRAM 的突发读写、行预充电与自动刷新。",
      "Trace a NOR flash read over XIP, then inspect SDRAM burst transfers, row precharge and auto refresh."],
    windows:[
      ["NOR 映射读取","NOR XIP read"],["SDRAM 写突发","SDRAM write burst"],
      ["读突发与预充电","Read & precharge"],["自动刷新","Auto refresh"]
    ],
    phases:{
      "XIP request":[["XIP 读请求","XIP read request"],
        ["CPU 发出 AXI 读地址，交叉开关将请求路由至 NOR 控制器。","The AXI4 Xbar routes the CPU read request to the NOR controller."],
        ["M0 AR → AXI4 Xbar → NOR Controller。","Follow M0 AR through the Xbar to the NOR Controller."]],
      "NOR serial read":[["NOR 串行读","NOR serial read"],
        ["片选有效，NOR 闪存随串行时钟返回数据。","With chip select active, NOR flash returns serial data on SCK."],
        ["NOR DATA 与 CS_N、SCK 引脚波形。","Compare NOR DATA with the CS_N and SCK waveforms."]],
      "SDRAM write":[["SDRAM 写突发","SDRAM write burst"],
        ["控制器发出写命令，将 DMA 数据写入 SDRAM。","The controller issues a write command for the DMA data burst."],
        ["SDRAM WR、Bank 和列地址 Col。","Check SDRAM WR, Bank and the column address."]],
      "SDRAM read":[["SDRAM 读突发","SDRAM read burst"],
        ["CPU 请求读取内存，控制器向 SDRAM 发出读命令。","The controller issues an SDRAM read command for the CPU request."],
        ["SDRAM RD 与下方 CAS_N、WE_N 波形。","Compare SDRAM RD with CAS_N and WE_N in the pin traces."]],
      "Precharge":[["行预充电","Row precharge"],
        ["控制器发出 PRE 命令，关闭已激活的行。","The controller issues PRE to close the active row."],
        ["SDRAM PRE 与 RAS_N、WE_N 波形。","Check SDRAM PRE against RAS_N and WE_N."]],
      "Refresh":[["自动刷新","Auto refresh"],
        ["控制器发出 REF 命令，刷新 SDRAM 存储单元。","The controller issues REF to restore charge in the SDRAM cells."],
        ["SDRAM REF 与最近 16 个周期的命令记录。","Check SDRAM REF in the last 16 cycles of command history."]]
    }
  }
};

export function replayGuide(trace,frames,L){
  const guide=guides[trace.id];
  const phases=trace.bookmarks.map(([t,,key])=>{
    const [title,action,watch]=guide.phases[key];
    const index=frames.findIndex(f=>f.t===t);
    if(index<0)throw Error(L("阶段采样缺失","Missing phase sample")+" · "+key);
    return {t,index,title:L(...title),action:L(...action),watch:L(...watch)};
  });
  // Keep absolute RTL cycles for provenance and contiguous frame indices for playback.
  const windows=trace.windows.map(([first,last],i)=>{
    const start=frames.findIndex(f=>f.t===first),end=start+last-first;
    if(start<0||frames[end]?.t!==last||frames[end].segment!==i)
      throw Error(L("采集窗口不连续","Non-contiguous capture window")+" · "+(i+1));
    return {first,last,start,end,title:L(...guide.windows[i])};
  });
  // Use absolute distances, not slider offsets across gaps in the capture.
  const nearest=t=>phases.reduce((best,phase,i)=>
    Math.abs(t-phase.t)<Math.abs(t-phases[best].t)?i:best,0);
  return {intro:L(...guide.intro),phases,windows,nearest};
}
