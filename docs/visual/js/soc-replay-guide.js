// The trace owns the order, cycle numbers and step names. Key the teaching notes
// by bookmark name so inserting a new cut cannot shift the rest of the story.
const stories={
  "timer-uart":{
    intro:["CPU 给 CLINT 设闹钟，再触发一次软件中断。两次中断都处理好后，串口打印 PASS。",
      "The CPU sets a timer in CLINT, then triggers a software interrupt. After handling both, it prints PASS over UART."],
    steps:{
      "Write mtimecmp":[
        ["CPU 写入新门限，计时值已超过这个数。","The CPU sets a deadline the timer has already passed."],
        ["看 M0 W → CLINT，点底部 › 看 irq_timer 亮起。","Follow M0 W to CLINT. Click › below to see irq_timer light up."]],
      "Timer trap":[
        ["闹钟响了，CPU 暂停当前程序，响应定时中断。","The timer interrupts the CPU, pausing the running program."],
        ["看 CLINT 返回 CPU 的 MTIP 红线。","Trace the red MTIP line from CLINT to the CPU."]],
      "Enter ISR":[
        ["CPU 开始执行中断服务程序，先在栈上留出空间。","The interrupt handler starts by reserving stack space."],
        ["看下方 Proto-Core 的 addi sp,sp,-64。","Find addi sp,sp,-64 in the Proto-Core monitor below."]],
      "Set msip":[
        ["CPU 向 msip 写 1，主动请求一次软件中断。","The CPU requests a software interrupt by writing 1 to msip."],
        ["看 M0 W 写入 CLINT，下一拍看 msip 变为 1。","Follow M0 W to CLINT. Check msip on the next cycle."]],
      "Software trap":[
        ["CPU 响应软件中断，这次请求来自 msip。","The CPU takes the software interrupt requested by msip."],
        ["看 MSIP → Core 和 CLINT 的 irq_software 灯。","Look for MSIP → Core and the irq_software light in CLINT."]],
      "UART output":[
        ["CPU 写入最后一个 S，串口终端显示 PASS。","The CPU writes the final S, completing PASS on the console."],
        ["看 APB W 到 UART16550，再看下方终端。","Follow APB W to UART16550 and check the console below."]]
    }
  },
  "plic-irq":{
    intro:["串口收到一个字节，通知 CPU 来处理。跟着 PLIC 看 CPU 怎样认领中断、读走数据，再通知处理完成。",
      "The CPU claims a UART interrupt from PLIC, reads the byte and signals completion."],
    steps:{
      "UART raises IRQ1":[
        ["串口收到了回环字节，向 PLIC 发出中断请求。","A looped-back byte reaches the UART, which raises IRQ1."],
        ["沿 UART16550 的红线看向 PLIC 的 IRQ1。","Follow the red IRQ1 line from UART16550 to PLIC."]],
      "External trap":[
        ["PLIC 选中串口请求，CPU 开始处理外部中断。","PLIC picks the UART request. The CPU takes the interrupt."],
        ["看 PLIC 到 CPU 的红线和 Best ID。","Check the red line to the CPU and the PLIC Best ID."]],
      "Read CLAIM":[
        ["CPU 读到编号 1，认领串口中断。","The CPU reads ID 1 to claim the UART interrupt."],
        ["看 CLAIM 1，下一拍看 UART 从 Pend 转到 Claim。","Find CLAIM 1. Step one cycle to see UART move from Pend to Claim."]],
      "Clear source":[
        ["CPU 读走字节，串口撤销请求，认领仍然有效。","Reading the byte clears the UART request. The claim still stands."],
        ["看 PLIC 的 UART 行，IRQ 灯灭，Claim 灯亮。","In the UART row, IRQ is off and Claim is still on."]],
      "Write COMPLETE":[
        ["CPU 写回编号 1，通知 PLIC 处理完毕。","The CPU writes ID 1 back to PLIC to finish servicing the interrupt."],
        ["看 COMPLETE 1，下一拍看 Claim 灯熄灭。","Find COMPLETE 1. The Claim light goes out next cycle."]]
    }
  },
  "dma-coherence":{
    intro:["CPU 写好数据，交给 DMA 搬运。看 CPU 怎样在搬运前写回源数据、搬运后丢弃旧副本，读到新内容。",
      "The CPU prepares data for DMA to copy. See why it cleans the source cache lines first and discards stale copies afterward."],
    steps:{
      "CPU store":[
        ["CPU 先把要搬运的数据写进源缓冲区。","The CPU stores the data to be copied in the source buffer."],
        ["看左上角 Proto-Core 和下方提交的 sw 指令。","Find Proto-Core at upper left and the retired sw below."]],
      "Clean D-Cache":[
        ["CPU 清理源缓存行，让 DMA 能从内存读到新数据。","The CPU cleans the source line so DMA can read fresh data from memory."],
        ["看 Proto-Core 的 cbo.clean 和上方源地址。","Check cbo.clean under Proto-Core and the address in the top bar."]],
      "Start DMA":[
        ["CPU 写入控制寄存器，启动搬运并使能完成中断。","The CPU starts DMA and enables its completion interrupt."],
        ["沿 APB W 找到 DMA Ctrl，核对下方 SRC 和 DST。","Follow APB W to DMA Ctrl. Compare SRC and DST below."]],
      "M0 + M1":[
        ["CPU 读回 DMA 状态，DMA 同时收到内存数据。","The CPU reads DMA status while DMA receives data from SDRAM."],
        ["看 Xbar 左侧 M0 R 和 M1 R 两条返回通路。","Compare the M0 R and M1 R returns on the left of the Xbar."]],
      "Done · IRQ6":[
        ["全部数据搬完，DMA 通过 IRQ6 通知 PLIC。","DMA has copied all the data and signals PLIC on IRQ6."],
        ["看 DONE、IRQ6 两盏灯和通向 PLIC 的红线。","Check DONE, IRQ6 and the red line to PLIC."]],
      "Invalidate line":[
        ["CPU 丢弃目标地址的旧缓存行，下次读就能取到新数据。","The CPU invalidates the stale destination line before reading the copy."],
        ["对照上方 cbo.inval 的地址和下方 DMA 的 DST。","Match the cbo.inval address above to DMA's DST below."]]
    }
  },
  "nor-sdram":{
    intro:["先看 CPU 怎样从 NOR 闪存读出启动代码，再看 SDRAM 怎样写入、读出和刷新数据。",
      "Follow a boot read from NOR flash, then see how SDRAM writes, reads and refreshes data."],
    steps:{
      "XIP request":[
        ["CPU 直接访问映射到 NOR 闪存的地址。","The CPU reads an address mapped directly to NOR flash."],
        ["沿 M0 AR 从 CPU 经 Xbar 找到 NOR Controller。","Follow M0 AR through the Xbar to the NOR Controller."]],
      "NOR serial read":[
        ["闪存被选中，数据随串行时钟逐位传回。","The selected flash returns data one bit at a time."],
        ["看 NOR DATA，再看下方 CS_N 低电平和 SCK 波形。","Find NOR DATA. Check that CS_N is low and SCK is toggling."]],
      "SDRAM write":[
        ["控制器向 SDRAM 发出写命令，送出 DMA 搬来的数据。","The controller issues a write to SDRAM with data from DMA."],
        ["看 SDRAM WR 和下方的 Bank、Col。","Find SDRAM WR and check Bank and Col below."]],
      "SDRAM read":[
        ["CPU 请求读内存，控制器向 SDRAM 发出读命令。","The CPU requests data. The controller issues an SDRAM read."],
        ["看 SDRAM RD，再看下方命令和引脚波形。","Find SDRAM RD and compare the command with the pin traces below."]],
      "Precharge":[
        ["控制器关闭已打开的行，为下次访问做准备。","The controller closes the open row ahead of the next access."],
        ["看 SDRAM PRE 和下方的 RAS_N、WE_N。","Find SDRAM PRE and check RAS_N and WE_N below."]],
      "Refresh":[
        ["控制器发出刷新命令，帮助存储单元保持数据。","The controller refreshes SDRAM so its cells retain their data."],
        ["看 SDRAM REF 和下方的命令记录。","Find SDRAM REF and the recent command history below."]]
    }
  }
};

export function replayGuide(trace,frames,L){
  const story=stories[trace.id];
  const steps=trace.bookmarks.map(([t,zh,en])=>{
    const [action,watch]=story.steps[en];
    const index=frames.findIndex(f=>f.t===t);
    if(index<0)throw Error(L("找不到书签拍","Missing bookmark")+" T"+t);
    return {t,index,title:L(zh,en),action:L(...action),watch:L(...watch)};
  });
  // Compare absolute cycles, never slider offsets across omitted intervals.
  const nearest=t=>steps.reduce((best,step,i)=>
    Math.abs(t-step.t)<Math.abs(t-steps[best].t)?i:best,0);
  return {intro:L(...story.intro),steps,nearest};
}
