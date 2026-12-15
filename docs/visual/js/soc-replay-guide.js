import {apb,command,hex,pair} from "./soc-transactions.js?v=soc-address-a1";

// Bookmark keys come from the capture. A sampling window can span several
// phases or provide additional context without a bookmark of its own.
const guides={
  "timer-uart":{
    intro:["设置 mtimecmp → 处理 3 次定时中断 → 软件中断 → 向 UART 写入 PASS",
      "Set mtimecmp → Handle 3 timer IRQs → Software IRQ → Write PASS to UART"],
    windows:[
      ["定时比较与中断","Timer compare & IRQ"],["Trap 上下文保存","Trap context save"],
      ["软件中断","Software IRQ"],["串口结果输出","UART result"],["串口行结束符","UART CR/LF",
        ["回车和换行也通过 THR 写入，串口按字节发送。","Carriage return and line feed also pass through THR, one byte at a time."]]
    ],
    phases:{
      "Write mtimecmp":[["配置比较值","Set timer compare"],
        ["上升沿锁存新的比较值。只要 mtime ≥ mtimecmp，CLINT 就拉高 MTIP，CPU 是否响应还取决于中断使能。","The rising edge latches the new threshold. CLINT asserts MTIP while mtime ≥ mtimecmp. CPU interrupt enables control trap entry."]],
      "Timer trap":[["CPU 响应定时中断","CPU takes timer IRQ"],
        ["mtime ≥ mtimecmp 时 MTIP 有效。CPU 还需使能中断才能响应请求。","MTIP is active while mtime ≥ mtimecmp. The CPU must enable interrupts to take the trap."]],
      "Enter ISR":[["进入 Trap 处理程序","Trap handler entry"],
        ["处理程序先分配栈帧。前两次定时中断重新设置比较值，第三次将比较值高位置为全 1，撤销请求。","The handler allocates a stack frame. It reschedules the first two timer interrupts, then sets the compare high word to all ones to clear the third request."]],
      "Set msip":[["置位软件中断","Set MSIP"],
        ["软件通过 CLINT 的 msip 位请求或撤销软件中断，与定时比较无关。","Writing the CLINT msip bit controls the software interrupt independently of the timer."]],
      "Software trap":[["CPU 响应软件中断","CPU takes SW IRQ"],
        ["CPU 进入 Trap 时记录 mcause 和 mepc。处理程序向 msip 写 0，撤销软件中断请求。","Trap entry saves mcause and mepc. The handler writes zero to msip to clear the software interrupt."]],
      "UART output":[["串口输出","UART TX"],
        ["CPU 通过 APB 写入 UART 的 THR。写入字符和从 TX 引脚发完字符发生在不同时刻。","The CPU writes the UART THR over APB. Sending that byte on TX takes additional cycles."]]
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
        ["回环把发送数据送回接收 FIFO。使能接收中断后，FIFO 非空即可请求 IRQ1。","Loopback feeds TX into the RX FIFO. With receive interrupts enabled, a nonempty FIFO asserts IRQ1."]],
      "External trap":[["CPU 响应外部中断","CPU takes ext. IRQ"],
        ["已使能的挂起源优先级高于阈值时，PLIC 发出外部中断请求。CPU 通过 mcause 识别中断类型。","The PLIC asserts MEIP for an enabled pending source above threshold. mcause identifies the interrupt type."]],
      "Read CLAIM":[["读取 CLAIM","Read CLAIM"],
        ["外部中断可来自多个外设。读 CLAIM 才能得到获选源编号，并锁定该源的认领状态。","Several devices share MEIP. Reading CLAIM identifies the winning source and claims it."]],
      "Clear source":[["清除中断源","Clear IRQ source"],
        ["读 RBR 取走接收 FIFO 中的字节。FIFO 读空后 UART 撤销 IRQ1，PLIC 仍保留认领，直到软件写 COMPLETE。","Reading RBR drains the RX FIFO and deasserts IRQ1. The PLIC keeps the claim until software writes COMPLETE."]],
      "Write COMPLETE":[["写 COMPLETE","Write COMPLETE"],
        ["写回源编号只释放 PLIC 的认领，使该源可以再次挂起。UART 请求已通过读 RBR 清除。","Writing the ID releases only the PLIC claim so the source can pend again. Reading RBR cleared the UART request."]]
    }
  },
  "dma-coherence":{
    intro:["清理源和目标缓存行 → 启动 DMA → 轮询 BUSY 至 0 → 检查 DONE=1、ERR=0 → 失效目标行后校验",
      "Clean source and destination → Start DMA → Poll until BUSY=0 → Check DONE=1, ERR=0 → Invalidate destination and verify"],
    windows:[
      ["源数据写入","Source store"],["缓存行写回","Cache clean"],["DMA 参数配置","DMA setup",
        ["DMA 需要源地址、目标地址和长度。可在下方对照 SRC、DST 和 LEN 的当前值。","DMA needs a source, destination and length. Compare the current SRC, DST and LEN below."]],
      ["启动与并发访问","Start & overlap"],["传输完成","Completion"],["目标行失效","Invalidation"]
    ],
    phases:{
      "CPU store":[["写入源数据","Store source data"],
        ["CPU 写入的数据可能只在 D-Cache 中。DMA 从 SDRAM 取数，不能直接读取核内的脏行。","A store can leave data in a dirty D-Cache line. DMA reads SDRAM and cannot snoop that line."]],
      "Clean D-Cache":[["清理 D-Cache","Clean D-Cache"],
        ["固件对源和目标都执行 cbo.clean。源数据写回后 DMA 才能读到，目标脏行也不会在稍后写回时覆盖搬运结果。","Firmware cleans both ranges. DMA can read the updated source, and a later dirty eviction cannot overwrite its destination."]],
      "Start DMA":[["APB 启动 DMA","Start DMA via APB"],
        ["演示将 CTRL 从 1 改为 3，仅额外使能 DMA 的 IRQ6 输出。CPU 仍轮询 STATUS.BUSY。","The demo changes CTRL from 1 to 3 only to enable DMA’s IRQ6 output. The CPU still polls STATUS.BUSY."]],
      "M0 + M1":[["双主控并发","Concurrent masters"],
        ["CPU 通过 APB 轮询 STATUS.BUSY，DMA 独立访问 SDRAM。Xbar 可以同时向两个主控返回读数据。","The CPU polls STATUS.BUSY via APB while DMA accesses SDRAM. The Xbar can return read data to both masters at once."]],
      "Done · IRQ6":[["完成并触发 IRQ6","DMA done · IRQ6"],
        ["DMA 收到最后的写响应后置 DONE。IE 与 DONE 同时为 1 时输出 IRQ6。CPU 仍需轮询到 BUSY=0，再检查 DONE 和 ERR。","The final write response sets DONE. IE and DONE assert IRQ6. Firmware polls until BUSY clears, then checks DONE and ERR."]],
      "Invalidate line":[["使目标缓存行失效","Invalidate dest. line"],
        ["DMA 写内存不会更新 CPU 的缓存副本。校验前需用 cbo.inval 使目标行失效。","DMA writes bypass the CPU cache. Invalidate the destination line with cbo.inval before verification."]]
    }
  },
  "nor-sdram":{
    intro:["ROM 从 NOR 加载并校验 Stage2 → Stage2 启动 DMA 搬入 SDRAM → 校验应用 CRC → 跳转至应用",
      "ROM loads and checks Stage2 from NOR → Stage2 starts DMA to SDRAM → Verify app CRC → Jump to app"],
    windows:[
      ["NOR 映射读取","NOR XIP read"],["SDRAM 写突发","SDRAM write burst"],
      ["读突发与预充电","Read & precharge"],["自动刷新","Auto refresh"]
    ],
    phases:{
      "XIP request":[["XIP 读请求","XIP read request"],
        ["Boot ROM 经 XIP 读取镜像头，将 Stage2 复制到 SRAM。CRC 校验通过后才跳转到 Stage2。","Boot ROM reads the header via XIP, copies Stage2 to SRAM and jumps to it only after checking its CRC."]],
      "NOR serial read":[["NOR 串行读","NOR serial read"],
        ["NOR 通过串行引脚传输数据。控制器需要按 SCK 收集数据，才能拼成 AXI 读返回。","The controller clocks in serial data with SCK and assembles it into AXI read beats."]],
      "SDRAM write":[["SDRAM 写突发","SDRAM write burst"],
        ["Stage2 用 DMA 搬运应用。控制器用 ACT 打开行，再用 WR 指定写入列。引脚发出 WR 与 AXI 接受 W 数据有各自的时序。","Stage2 uses DMA to copy the app. ACT opens a row and WR selects a column. SDRAM WR and the AXI W handshake have separate timing."]],
      "SDRAM read":[["SDRAM 读突发","SDRAM read burst"],
        ["固件读回应用以校验 CRC。控制器用 ACT 打开行，RD 选择列，经过 CAS 延迟才返回数据。","Firmware reads back the app to verify its CRC. ACT opens a row, RD selects a column and data follow after the CAS latency."]],
      "Precharge":[["行预充电","Row precharge"],
        ["PRE 关闭已打开的行。A10=0 仅选择指定 Bank，A10=1 选择全部 Bank。刷新由控制器独立定时。","PRE closes an open row. A10=0 selects one bank, A10=1 all banks. The controller schedules refresh independently."]],
      "Refresh":[["自动刷新","Auto refresh"],
        ["控制器定时发出 REF 保持数据，要求所有 Bank 已预充电。刷新独立于固件的 CRC 校验和跳转。","The controller schedules REF for data retention after all banks are precharged. Refresh is independent of the firmware CRC check and jump."]]
    }
  }
};

// A neighbouring array entry can be thousands of cycles away.
export function adjacentSample(frames,index,offset){
  const f=frames[index],other=frames[index+offset];
  return other?.segment===f.segment&&other.t===f.t+offset?other.s:null;
}

const rxLevels=s=>`RX FIFO=${s["uart.rx_cnt"]} · IRQ1=${s["plic.uart_irq"]} · Claim=${s["plic.claimed"]&1}`;
const bridgeRead=d=>d.axi.find(x=>!x.m&&x.ch==="R"&&x.id==="bridge"&&x.fire);
const rbrRead=(bus,s)=>bus?.id==="uart"&&bus.fire&&!bus.write&&bus.offset===0&&!(s["uart.lcr"]&128);
const statusRead=bus=>bus?.id==="dmactl"&&bus.fire&&!bus.write&&bus.offset===16;

// Separate the sampled transfer, any confirmed change at t+1 and the
// explanation from firmware/RTL. Never infer completion from a bookmark.
function evidence(id,frame,d,prev,next,L){
  const {s,instructions}=frame,{bus}=d;
  if(id==="timer-uart"){
    const w=d.axi.find(x=>x.id==="clint"&&x.fire&&x.ch==="W");
    if(w&&[0x4000,0x4004].includes(s["clint.wr_addr"]))return {
      fact:L("mtimecmp 原值 ","Previous mtimecmp ")+pair(s,"clint.mtimecmp")+" · WDATA="+w.value,
      follow:next&&`mtimecmp=${pair(next,"clint.mtimecmp")} · MTIP=${next["core.irq_timer"]}`
    };
    if(w&&s["clint.wr_addr"]===0&&next)return {follow:`msip=${next["clint.msip"]} · MSIP=${next["core.irq_software"]}`};
  }
  if(id==="plic-irq"){
    const claim=s["plic.claim_fire"],complete=s["plic.w_fire"]&&s["plic.wr_complete"];
    if(claim||complete){
      const source=claim?s["plic.best_id"]:s["m0.wdata"];
      if(source>0&&source<=8){
        const flags=a=>`IRQ${source} · Pending=${a["plic.pending"]>>(source-1)&1} · Claim=${a["plic.claimed"]>>(source-1)&1}`;
        return {fact:flags(s),follow:next&&flags(next)};
      }
    }
    const current=rbrRead(bus,s),prior=prev&&apb(prev);
    const returning=rbrRead(prior,prev)&&bridgeRead(d)?.value===prior.value;
    const read=current?bus:returning?prior:null;
    if(read){
      const byte=hex(read.value&255,2);
      const lbu=instructions.some(i=>i.unit==="lsu"&&(i.word&0x707f)===0x4003);
      const copy=L(`RBR 的 1 个字节 ${byte} 复制到 4 个字节通道。`,`One RBR byte (${byte}) is replicated across all four byte lanes. `);
      const extend=lbu?L("按指令定义，lbu 只取 1 字节并零扩展。","By definition, lbu zero-extends one byte."):"";
      const cleared=returning&&prev["plic.uart_irq"]&&!s["plic.uart_irq"]&&(s["plic.claimed"]&1);
      return {fact:current?`PRDATA=${hex(read.value)} · RX FIFO=${s["uart.rx_cnt"]}`:
        `RX FIFO ${prev["uart.rx_cnt"]} → ${s["uart.rx_cnt"]} · IRQ1=${s["plic.uart_irq"]} · Claim=${s["plic.claimed"]&1}`,
        follow:current&&next&&rxLevels(next),
        why:copy+extend+(cleared?L("UART 已清源，PLIC 仍待 COMPLETE。"," The UART request has cleared. COMPLETE is still pending."):"")};
    }
  }
  if(id==="dma-coherence"){
    if(s["dma.start"]&&next)return {follow:`BUSY=${next["dma.busy_r"]} · left=${next["dma.left"]} B`};
    if(s["dma.busy_r"]&&!s["dma.chunk"])return {
      why:L("DMA 已装载剩余字节数，正在计算下一突发长度。长度就绪后才会拉高 ARVALID。",
        "DMA has loaded the remaining byte count. It computes the next burst length before asserting ARVALID.")
    };
    const response=bridgeRead(d),prior=prev&&apb(prev);
    const returning=statusRead(prior)&&response?.value===prior.value;
    const status=statusRead(bus)?bus.value:returning?response.value:null;
    if(status!=null)return {
      fact:`STATUS=${status} · BUSY=${status&1} · DONE=${status>>1&1} · ERR=${status>>2&1}`,
      why:!(status&1)?L("CPU 轮询到 BUSY 清零后，检查 DONE=1、ERR=0，再使目标缓存行失效并校验数据。","Once BUSY clears, firmware checks DONE=1 and ERR=0, invalidates the destination lines and verifies the data."):
        returning&&d.axi.some(x=>x.m===1&&x.fire&&x.ch==="R")?
          L("Xbar 同拍向 CPU 返回 STATUS，向 DMA 返回源数据。BUSY=1，CPU 继续轮询。","The Xbar returns STATUS to the CPU and source data to DMA in the same cycle. BUSY=1, so polling continues."):
          L("BUSY 仍为 1，CPU 继续轮询。DMA 可同时访问 SDRAM。","BUSY is still set. CPU polling can overlap DMA transfers to SDRAM.")
    };
    // IRQ6 stays high during later cache maintenance. Explain its assertion
    // only on the observed edge, not on every subsequent instruction.
    if(prev&&!prev["plic.dma_irq"]&&s["plic.dma_irq"]&&!(s["plic.enable"]&32)&&!s["core.irq_external"])return {
      fact:`IRQ6=${s["plic.dma_irq"]} · PLIC enable=${s["plic.enable"]} · irq_external=${s["core.irq_external"]}`,
      why:L("DMA 的 DONE 与 IE 拉高 IRQ6。PLIC 未使能该源，CPU 不进入中断处理程序，仍通过轮询检查结果。",
        "DONE and IE assert IRQ6. The PLIC masks this source, so firmware checks the result by polling.")
    };
  }
  if(id==="nor-sdram"){
    const cmd=command(s);
    if(cmd==="PRE")return {fact:`Bank ${s["sdram.sdram_ba"]} · A10=${s["sdram.sdram_addr"]>>10&1}`};
    if(cmd==="ACT")return {why:L("ACT 选择 Bank 并打开指定行。控制器等待满足行到列延迟后才能发出 RD 或 WR。",
      "ACT opens the addressed row in the selected bank. The controller waits for the row-to-column delay before RD or WR.")};
  }
  return {};
}

export function replayGuide(trace,frames,L){
  const guide=guides[trace.id];
  const phases=trace.bookmarks.map(([t,,key])=>{
    const [title,why]=guide.phases[key];
    const index=frames.findIndex(f=>f.t===t);
    if(index<0)throw Error(L("阶段采样缺失","Missing phase sample")+" · "+key);
    return {t,index,title:L(...title),why:L(...why)};
  });
  if(!phases.length||phases.some((p,i)=>i&&phases[i-1].t>=p.t))
    throw Error(L("阶段周期必须严格递增","Phase cycles must increase strictly"));
  // Keep absolute RTL cycles for provenance and contiguous frame indices for playback.
  const windows=trace.windows.map(([first,last],i)=>{
    const start=frames.findIndex(f=>f.t===first),end=start+last-first;
    if(start<0||frames[end]?.t!==last||frames[end].segment!==i)
      throw Error(L("采集窗口不连续","Non-contiguous capture window")+" · "+(i+1));
    const [zh,en,why]=guide.windows[i];
    return {first,last,start,end,title:L(zh,en),why:why&&L(...why)};
  });
  // A PRE and REF can be neighbouring bookmarks without being consecutive
  // commands. Count the actual omitted cycles, not the bookmark interval.
  const breaks=new Map();
  if(trace.id==="nor-sdram")for(const [i,p] of phases.entries()){
    const prev=phases[i-1];
    if(!prev||command(frames[prev.index].s)!=="PRE"||command(frames[p.index].s)!=="REF")continue;
    const span=p.t-prev.t,missing=span-(p.index-prev.index);
    if(missing<=0)continue;
    const label=L(`PRE 与 REF 相隔 ${span} 周期，中间 ${missing} 周期未采样。`,
      `PRE and REF are ${span} cycles apart, with ${missing} cycles not captured.`);
    breaks.set(prev.t,label);
    breaks.set(p.t,label);
  }
  // Bookmarks are ordered in RTL time. Never select a future phase while scrubbing.
  function position(t){
    const i=phases.findLastIndex(p=>p.t<=t);
    const current=phases[i],exact=current?.t===t;
    const next=phases[i+1];
    return {i,current,exact,previous:phases[exact?i-1:i],reference:exact?undefined:current,next,forward:next??phases[0]};
  }
  function reading(frame,detail){
    const {t,segment}=frame;
    const cursor=position(t),{i,current,exact,next}=cursor,window=windows[segment];
    const count=L("阶段 ","Phase ")+(i+1)+"/"+phases.length;
    const title=!current?L("尚未到达第一阶段","Before phase 1"):
      current.title+" · "+(exact?count:L(count+" 后","After phase "+(i+1)+"/"+phases.length));
    // Unmarked windows (DMA setup, UART CR/LF) have their own context.
    // A phase explains the mechanism, never the activity of a nearby frame.
    const crossWindow=!!next&&next.t>window.last;
    const index=window.start+t-window.first;
    const {fact,follow,why}=evidence(trace.id,frame,detail,adjacentSample(frames,index,-1),adjacentSample(frames,index,1),L);
    const context=why??window.why??(exact||!next||crossWindow?current:next)?.why;
    const watch=next?next.title+" · T"+next.t.toLocaleString("en-US"):
      L("已到达最后一个关键事件。","Last key event reached.");
    const jump=crossWindow?L("跨至窗口 ","To window ")+(frames[next.index].segment+1):"";
    const now=detail.now+(fact?" · "+fact:"");
    return {...cursor,title,count,context,now,follow:follow||"",gap:breaks.get(t)??"",watch,jump};
  }
  return {intro:L(...guide.intro),phases,windows,position,reading};
}
