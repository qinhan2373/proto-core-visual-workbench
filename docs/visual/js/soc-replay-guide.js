// Bookmark keys come from the capture. A sampling window can span several
// phases or provide additional context without a bookmark of its own.
const guides={
  "timer-uart":{
    intro:["配置 mtimecmp → 定时中断 ×3（ISR 清源） → 软件中断 → UART 输出 PASS",
      "Set mtimecmp → ISR clears 3 timer IRQs → Software IRQ → UART prints PASS"],
    windows:[
      ["定时比较与中断","Timer compare & IRQ"],["Trap 上下文保存","Trap context save"],
      ["软件中断","Software IRQ"],["串口结果输出","UART result"],["串口行结束符","UART CR/LF"]
    ],
    phases:{
      "Write mtimecmp":[["配置比较值","Set timer compare"],
        ["受 XIP 取指延迟影响，CPU 经 AXI 写入 mtimecmp=38,356 时，mtime 已达 39,752。",
          "XIP delays the AXI write. When mtimecmp gets 38,356, mtime is already 39,752."],
        ["写入后的首拍，计时值已超过比较值，CLINT 拉高 MTIP。CPU 使能中断后即响应。",
          "CLINT asserts MTIP one cycle after the write. The CPU takes the IRQ once enabled."]],
      "Timer trap":[["触发定时中断","Timer interrupt"],
        ["CPU 响应 MTIP，清除 MIE 并记录 mepc=0x30000494、mcause=0x80000007。",
          "On MTIP, the CPU clears MIE and sets mepc=0x30000494 and mcause=0x80000007."],
        ["CPU 按 mtvec 从 NOR 取指。ISR 须调高 mtimecmp 清除 MTIP，否则 mret 后会重入。",
          "mtvec points to NOR. The ISR raises mtimecmp to clear MTIP and avoid reentry on mret."]],
      "Enter ISR":[["进入 Trap 处理程序","Trap handler entry"],
        ["CPU 派发入口首条指令 addi sp,sp,-64，分配 64 B 栈帧以保存寄存器。",
          "The ISR issues addi sp,sp,-64 to reserve a 64 B stack frame for saved registers."],
        ["第三次定时中断时，ISR 将 mtimecmp 高字置为 0xffffffff。mret 后转测软件中断。",
          "On the third trap the ISR sets mtimecmp[63:32] to 0xffffffff, then returns via mret."]],
      "Set msip":[["置位软件中断","Set MSIP"],
        ["定时中断已响应三次，mtimecmp 高字全为 1。主程序向 CLINT 写入 msip=1。",
          "After three timer IRQs, mtimecmp[63:32] is all ones. The CPU writes 1 to msip."],
        ["写入后一拍，CLINT 拉高 MSIP。本次仿真中，CPU 在写入后三拍响应软件中断。",
          "After the write, CLINT asserts MSIP at +1 cycle and the CPU takes the trap at +3."]],
      "Software trap":[["触发软件中断","Software interrupt"],
        ["MSIP 使 CPU 转向 mtvec，保存 mepc=0x30000508，写入 mcause=0x80000003。",
          "MSIP redirects the CPU to mtvec with mepc=0x30000508 and mcause=0x80000003."],
        ["ISR 计数并写 msip=0 清源后返回。主程序再验证中断屏蔽与恢复，通过后输出结果。",
          "The ISR counts the IRQ, clears msip and returns. The CPU tests masking before reporting PASS."]],
      "UART output":[["串口输出","UART TX"],
        ["CPU 经 AXI → APB 桥向 UART16550 的 THR 写入末尾的 ‘S’，补全 timer_irq: PASS。",
          "The CPU sends the last ‘S’ of timer_irq: PASS via AXI → APB to the UART16550 THR."],
        ["程序追加回车和换行。UART 按设定波特率从 TX 逐位发送，报告测试结果。",
          "The program appends CR and LF. The UART shifts the bytes out on TX at the selected baud rate."]]
    }
  },
  "plic-irq":{
    intro:["UART 回环触发 IRQ1 → PLIC 仲裁外部中断 → 读 CLAIM → 读 RX 清源 → 写 COMPLETE 释放",
      "UART loopback IRQ1 → PLIC selects IRQ → Read CLAIM → Drain RX → Write COMPLETE"],
    windows:[
      ["UART 中断请求","UART interrupt"],["中断认领","PLIC claim"],
      ["清除中断源","Source clearing"],["中断完成通知","PLIC completion"]
    ],
    phases:{
      "UART raises IRQ1":[["UART 触发 IRQ1","UART asserts IRQ1"],
        ["回环模式下，UART 收到自身发出的 ‘A’。接收 FIFO 非空，向 PLIC 拉高 IRQ1。",
          "The UART receives its own ‘A’ in loopback. A nonempty RX FIFO asserts IRQ1 to the PLIC."],
        ["PLIC 将源 1 置为 Pending。优先级 1 高于阈值 0，因此拉高外部中断线。",
          "IRQ1 becomes pending. Priority 1 exceeds threshold 0, so the PLIC asserts MEIP."]],
      "External trap":[["触发外部中断","External interrupt"],
        ["PLIC 选中源 1，外部中断有效。CPU 保存 mepc，写 mcause=0x8000000b 并转向 mtvec。",
          "The PLIC selects ID 1. The CPU saves mepc, sets mcause=0x8000000b and jumps to mtvec."],
        ["mcause 只标识机器外部中断。ISR 需读取 PLIC 的 CLAIM 寄存器，才能确定请求来自哪个外设。",
          "mcause identifies a machine external interrupt. The ISR reads PLIC CLAIM to identify the device."]],
      "Read CLAIM":[["读取 CLAIM","Read CLAIM"],
        ["ISR 读到源 1（UART）。读握手完成后，PLIC 清除该源的 Pending 并置位 Claim。",
          "The ISR reads ID 1 (UART). On the clock edge the PLIC clears Pending and sets Claim for IRQ1."],
        ["认领期间，源 1 不能再次挂起。ISR 须先读空 UART 接收 FIFO，避免释放后立即重触发。",
          "The claim blocks IRQ1 only. The ISR drains RX before releasing it to avoid a retrigger."]],
      "Clear source":[["清除中断源","Clear IRQ source"],
        ["ISR 用 lbu 读回 ‘A’。UART 接收 FIFO 已空，IRQ1 撤销，PLIC 仍保持 Claim。",
          "The ISR reads ‘A’ with lbu. The RX FIFO is empty and IRQ1 drops, but the PLIC still holds Claim."],
        ["撤销外设请求后，ISR 还须将源编号写回 COMPLETE，PLIC 才能再次接收该源的中断。",
          "The ISR must write the source ID to COMPLETE so the PLIC can accept another UART request."]],
      "Write COMPLETE":[["写 COMPLETE","Write COMPLETE"],
        ["ISR 向 PLIC 写回源编号 1。下一拍 Claim 清零，UART 可再次请求中断。",
          "The ISR writes ID 1 to the PLIC. Claim clears next cycle, allowing UART requests again."],
        ["ISR 执行 mret 返回主程序，随后验证 DMA 完成中断和多个中断源同时挂起时的优先级仲裁。",
          "After mret, the test checks the DMA interrupt and priority among pending sources."]]
    }
  },
  "dma-coherence":{
    intro:["CPU 写源区 → cbo.clean 写回 SDRAM → DMA 搬运与 CPU 轮询 → IRQ6 → cbo.inval 后校验",
      "CPU stores → cbo.clean to SDRAM → DMA + CPU polling → IRQ6 → cbo.inval → Verify"],
    windows:[
      ["源数据写入","Source store"],["缓存行写回","Cache clean"],["DMA 参数配置","DMA setup"],
      ["启动与并发访问","Start & overlap"],["传输完成","Completion"],["目标行失效","Invalidation"]
    ],
    phases:{
      "CPU store":[["写入源数据","Store source data"],
        ["CPU 提交 sw，向 512 B 源区写入首个校验字。新值先保留在 D-Cache 脏行中。",
          "The CPU retires sw. The first word of the 512 B test pattern is in a dirty D-Cache line."],
        ["DMA 通过 AXI 读取 SDRAM，不查询 CPU 缓存。搬运前必须将脏行写回，否则会读到旧值。",
          "DMA reads SDRAM over AXI without checking the CPU cache. Dirty lines must reach memory first."]],
      "Clean D-Cache":[["清理 D-Cache","Clean D-Cache"],
        ["CPU 提交 cbo.clean，源区首行的脏数据已写回 SDRAM，该缓存行仍有效。",
          "cbo.clean writes the first dirty source line to SDRAM and keeps the cached copy valid."],
        ["源区和目标区逐行写回后再启动 DMA。源数据已可见，目标区的旧零值仍缓存在核内。",
          "Cleaning both buffers lets DMA read fresh data. The CPU still caches destination zeros."]],
      "Start DMA":[["APB 启动 DMA","Start DMA via APB"],
        ["源、目标地址和 512 B 长度已配置。CPU 经 APB 写 CTRL=3，启动搬运并使能 IRQ6。",
          "With SRC, DST and LEN=512 B set, APB CTRL=3 starts DMA and enables IRQ6."],
        ["DMA（M1）通过多次 AXI 突发搬运 128 个字。CPU（M0）同时轮询搬运状态。",
          "DMA (M1) copies 128 words in AXI bursts while the CPU (M0) polls DMA status."]],
      "M0 + M1":[["双主控并发","Concurrent masters"],
        ["AXI4 Xbar 同拍返回两路数据。CPU（M0）从 APB 读到 BUSY，DMA（M1）收到 SDRAM 数据。",
          "The Xbar returns APB status to M0 (CPU) and SDRAM data to M1 (DMA) in one cycle."],
        ["读地址请求按轮询方式仲裁。最后一笔写响应返回后，DMA 置位 DONE 并拉高 IRQ6。",
          "Read requests use round-robin arbitration. DMA sets DONE and IRQ6 on the last write response."]],
      "Done · IRQ6":[["完成并触发 IRQ6","DMA done · IRQ6"],
        ["128 个字搬运完成。DMA 清除 BUSY、置位 DONE，并向 PLIC 拉高 IRQ6。",
          "All 128 words have moved. DMA clears BUSY, sets DONE and asserts IRQ6 to the PLIC."],
        ["SDRAM 目标区已更新，D-Cache 仍可能命中旧的零值。校验前须先丢弃这些旧副本。",
          "SDRAM now holds the copy. The CPU must invalidate cached zeros before checking it."]],
      "Invalidate line":[["使目标缓存行失效","Invalidate dest. line"],
        ["CPU 提交 cbo.inval，丢弃目标区首行的旧副本。下次读取将从 SDRAM 重新填充。",
          "The CPU retires cbo.inval for the first destination line. The next read refills it from SDRAM."],
        ["目标行失效后，CPU 逐字核对数据。若全部匹配，UART 输出 dma_coherence: PASS。",
          "The CPU checks each word against the pattern. If all match, UART prints dma_coherence: PASS."]]
    }
  },
  "nor-sdram":{
    intro:["Boot ROM 经 XIP 读 NOR → Stage2 启动 DMA → 写 SDRAM → 读回校验 → 预充电 → 自动刷新",
      "ROM → NOR XIP → Stage2 DMA to SDRAM → CRC readback → Precharge → Refresh"],
    windows:[
      ["NOR 映射读取","NOR XIP read"],["SDRAM 写突发","SDRAM write burst"],
      ["读突发与预充电","Read & precharge"],["自动刷新","Auto refresh"]
    ],
    phases:{
      "XIP request":[["XIP 读请求","XIP read request"],
        ["Boot ROM 在 0x200005c0 执行 lw。AXI4 Xbar 将 M0 对 0x30000000 的读请求送往 NOR。",
          "Boot ROM executes lw at 0x200005c0. The Xbar routes M0’s AXI read of 0x30000000 to NOR."],
        ["NOR 控制器将 AXI 读请求转换为 SPI 命令。CS_N 拉低后，依次发送读操作码 0x03 和地址。",
          "The NOR controller drives CS_N low and sends SPI read opcode 0x03 and the address."]],
      "NOR serial read":[["NOR 串行读","NOR serial read"],
        ["CS_N 保持低电平。W25Q128JV 随 SCK 逐位返回数据，控制器将其组装为 AXI 读数据。",
          "With CS_N low, the controller clocks bits from the W25Q128JV on SCK and assembles AXI data."],
        ["Boot ROM 将 Stage2 载入 16 KiB SRAM。Stage2 再启动 DMA，将应用从 NOR 搬到 SDRAM。",
          "ROM loads Stage2 into 16 KiB SRAM. Stage2 uses DMA to copy the app to SDRAM."]],
      "SDRAM write":[["SDRAM 写突发","SDRAM write burst"],
        ["Stage2 在 0x0f0007c0 检查 DMA 状态。控制器发出 WR，从 Bank 0 第 0 列写入数据。",
          "Stage2 checks DMA at 0x0f0007c0. The controller issues WR to bank 0, column 0 for DMA data."],
        ["DMA 搬完应用镜像后，Stage2 从 SDRAM 读回数据计算 CRC，校验通过才跳转执行。",
          "When DMA finishes, Stage2 reads back the image and verifies its CRC before jumping to it."]],
      "SDRAM read":[["SDRAM 读突发","SDRAM read burst"],
        ["Stage2 用 lbu 读取镜像字节。控制器发出 RD，SDRAM 在 CAS 延迟后返回突发数据。",
          "Stage2 issues lbu. After RD and the CAS delay, SDRAM returns a burst of data."],
        ["最后一条读命令发出后，控制器用 PRE 关闭当前行，为访问其他行或刷新做准备。",
          "After the last read command, PRE closes the active row so the bank can switch rows or refresh."]],
      "Precharge":[["行预充电","Row precharge"],
        ["RAS_N 和 WE_N 同时拉低，控制器发出 PRE。A10=0，仅关闭 Bank 0 的当前行。",
          "RAS_N and WE_N go low for PRE. With A10=0, the command closes the open row in bank 0 only."],
        ["所有 Bank 都完成预充电并满足 tRP 后，控制器才能在突发间隙处理刷新请求。",
          "Refresh requires all banks to be precharged. The controller services it between bursts after tRP."]],
      "Refresh":[["自动刷新","Auto refresh"],
        ["刷新请求到期。控制器同时拉低 RAS_N 和 CAS_N，发出 REF，恢复存储单元电荷。",
          "Refresh is due. The controller drives RAS_N and CAS_N low to issue REF and restore cell charge."],
        ["刷新结束后恢复读写。Stage2 校验通过后跳入 SDRAM，运行 nor_access 测试并输出 PASS。",
          "Access resumes. After CRC validation, nor_access runs in SDRAM and prints PASS."]]
    }
  }
};

export function replayGuide(trace,frames,L){
  const guide=guides[trace.id];
  const phases=trace.bookmarks.map(([t,,key])=>{
    const [title,now,next]=guide.phases[key];
    const index=frames.findIndex(f=>f.t===t);
    if(index<0)throw Error(L("阶段采样缺失","Missing phase sample")+" · "+key);
    return {t,index,title:L(...title),now:L(...now),next:L(...next)};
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
