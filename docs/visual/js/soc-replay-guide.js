import {apb,byte,command,hex,pair,sramWord} from "./soc-transactions.js?v=wide-programs-1";
import {busFault,programBase} from "./soc-single-programs.js?v=wide-programs-1";

const continuous=[["全程连续回放（启动至 PASS）","Continuous replay (reset to PASS)"]];
// First column indexes the full event list in Single captures. Wide
// captures provide a separate, ordered six-entry lesson list.
const programs={
  "spi-i2c":{
    windows:continuous,
    intro:["读取 PSOC 标识 → SPI 环回 0x5a → I²C 探空总线收 NACK → 核对挂起位 PASS","Verify PSOC ID → SPI 0x5a loopback → I²C empty-bus NACK → Check pending & PASS"],
    lessons:[
      [0,"读取 PSOC 标识","Read PSOC ID","程序先经 APB 读取 SYSCTRL 芯片标识 0x50534f43（PSOC），再通过读写暂存寄存器 SCRATCH 完成自检。",
        "Firmware reads SYSCTRL ID 0x50534f43 (PSOC) over APB, then writes and reads back SCRATCH."],
      [2,"SPI 环回 0x5a","SPI 0x5a loopback","拉低 SS0 选中 microSD 接口。测试将 MOSI 接回 MISO，发出的 0x5a 逐位移出又移回，验证收发链路。",
        "SS0 selects the microSD slot. With MOSI looped to MISO, 0x5a shifts out and back in bit by bit to test the link."],
      [5,"SPI 拉高 IRQ4","SPI asserts IRQ4","传输完 8 位后，SPI 拉高 IRQ4，PLIC 随后锁存挂起位。外部中断未使能，CPU 轮询挂起位并核对回送的 0x5a。",
        "After eight bits, SPI raises IRQ4 and the PLIC latches it. With delivery disabled, the CPU polls the pending bit and checks 0x5a."],
      [8,"I²C 起始与寻址","I²C START & addr","探测 I²C 总线时，SCL 保持高电平，SDA 下降形成 START。控制器随后发送 0x4e（7 位从机地址 0x27 + 写位 0）。",
        "SDA falls while SCL is high (START). The I²C controller then sends 0x4e (7-bit address 0x27 + write bit 0)."],
      [10,"空总线收 NACK","Empty-bus NACK","总线上未接从机，第 9 个时钟周期内 SDA 保持高电平，表示未应答。控制器置位 RxACK，随后拉高 IRQ5，PLIC 锁存挂起位。",
        "With no slave attached, SDA stays high on the ninth clock (NACK). The controller sets RxACK and raises IRQ5, which the PLIC latches."],
      [13,"停止与 PASS","STOP & PASS","确认收到预期的 NACK 后，程序发出 STOP 释放总线，清除中断源并将自检结果存入 SRAM，最后写入 PASS。",
        "After the expected NACK, firmware issues STOP, clears the interrupt source, saves the results to SRAM and writes PASS."]
    ]
  },
  "dma-tcm":{
    windows:continuous,
    intro:["DMA 旁路载入函数至 ITCM → 本地取指计算 f(7)=26 → DMA 读写 DTCM 校验 → PASS","DMA loads function to ITCM → Local fetch for f(7)=26 → DMA round-trips DTCM → PASS"],
    lessons:[
      [0,"DMA 载入 ITCM","DMA to ITCM","DMA 从 SRAM 读出函数的 4 条指令，经 TCM Slave 旁路直接写入核内 ITCM。",
        "DMA reads a 4-instruction function from SRAM and writes ITCM via the TCM bypass."],
      [3,"fence.i 刷缓存","Flush w/ fence.i","搬运完成后，CPU 执行 fence.i 同步指令流，等待 D-Cache 刷新完成，确保后续取指能够读取新代码。",
        "After DMA completes, the CPU executes fence.i and waits for the D-Cache flush so subsequent fetches see the new code."],
      [4,"ITCM 执行 f(7)=26","ITCM f(7)=26","jalr 跳入 ITCM 后，核心通过本地端口取指，计算 3×7+5=26 并写回 a0。本地取指不发起 AXI 请求。",
        "After jalr, the core fetches locally from ITCM and writes 3×7+5=26 to a0. These fetches issue no AXI requests."],
      [8,"DMA 写入 DTCM","DMA to DTCM","DMA 经旁路将 4 个特征字写入 DTCM，CPU 再通过核内本地端口读取首尾两字进行核对。",
        "DMA writes 4 marker words via bypass, and the CPU checks the first and last locally without AXI."],
      [10,"DMA 读回 DTCM","DMA reads DTCM","DMA 旁路读请求获准后，DTCM 同步返回数据。TCM Slave 再经 M1 的 R 通道将数据交给 DMA。",
        "After the bypass grant, DTCM returns the word synchronously. The TCM slave then delivers it to DMA over M1 R."],
      [12,"核对与 PASS","Verify & PASS","DMA 将 4 个字写回 SRAM 后，CPU 逐字核对 0x0f002008 至 0x0f002014 全部一致，最后写入 PASS。",
        "DMA writes all 4 words back to SRAM; the CPU checks 0x0f002008 through 0x0f002014 and writes 1 (PASS)."]
    ]
  },
  "uart-hello":{
    windows:continuous,
    intro:["配置串口 8N1 → 依次写入 H / I / 换行 → 引脚逐位慢速发送 → 结果字 (PASS)","Configure 8N1 → Queue H, I, LF → Shift bits out on TXD → Store PASS"],
    lessons:[
      [0,"配置串口 8N1","Configure 8N1","程序通过串口输出“HI”。先设置波特率分频系数 DLL=1、DLM=0，再写入 LCR=3，选择 8N1 帧格式。",
        "To print “HI”, firmware sets DLL=1 and DLM=0 for the baud rate, then writes LCR=3 for 8N1 framing."],
      [1,"写入字符 H","Queue 'H'","CPU 确认发送队列为空后，将字符 H 写入 THR。终端随即显示 H，TXD 则在移位器装载完成后开始发送。",
        "After polling LSR.THRE, the CPU writes H to THR. The console shows H immediately. TXD starts after the shifter loads."],
      [2,"TXD 发送 H","TXD shifts 'H'","TXD 拉低，开始发送 H 的起始位。每位持续 16 个周期，CPU 写入 I 时，H 仍在发送。",
        "TXD falls for the start bit of H. Each bit lasts 16 cycles, so H is still on the wire when the CPU queues I."],
      [4,"接力发送 I","TXD shifts 'I'","H 的停止位结束后，移位器装载并发送 I。随后写入的换行符暂存在发送 FIFO 中。",
        "After the stop bit of H, the shifter loads and sends I. The line feed waits in the TX FIFO."],
      [6,"发送换行符","TXD shifts LF","I 发送完成后，移位器开始逐位发送换行符。此时发送 FIFO 已空，TXD 仍在输出。",
        "Once I finishes, the shifter starts sending the line feed. The TX FIFO is empty while TXD is still active."],
      [7,"队列空写 PASS","Store PASS","程序检查到发送 FIFO 为空（THRE=1）便写入 PASS。采样结束时，换行符仍在发送。",
        "Firmware writes PASS once the TX FIFO is empty (THRE=1). The line feed is still in progress when sampling ends."]
    ]
  },
  "gpio-led-irq":{
    windows:continuous,
    intro:["待机亮灯(0x00a5 / 2026) → 等待按键 → 按键触发中断 → 低 8 位全亮(0x00ff / 0001)","Standby (0x00a5 / 2026) → Wait for button → Handle IRQ3 → Confirm (0x00ff / 0001)"],
    lessons:[
      [0,"待机亮 4 灯","Standby 4 LEDs","启动后写入待机图案 0x00a5（二进制 10100101），点亮其中 4 颗 LED，表示系统已启动，正在等待按键。",
        "Startup writes standby pattern 0x00a5 (binary 10100101), lighting four LEDs to show the board is waiting."],
      [1,"待机显示 2026","Standby 2026","程序向数码管寄存器写入 2026 作为待机显示，随后使能 IRQ3，进入按键等待循环。",
        "Firmware sets the display to 2026, enables IRQ3 and waits for a button press."],
      [2,"按键触发中断","Button IRQ","0 号按键出现上升沿后，GPIO 拉高 IRQ3。PLIC 锁存请求并向核心置位 MEIP，核心随后进入外部中断处理程序。",
        "A rising edge on button 0 makes GPIO assert IRQ3. The PLIC latches it and asserts MEIP. The core then enters the external interrupt handler."],
      [6,"认领 IRQ3","Claim IRQ3","中断处理程序读取 CLAIM，返回值 3 表明中断来自按键。下一拍 PLIC 撤销 MEIP，GPIO 挂起位仍需软件清除。",
        "The handler reads CLAIM=3 to identify the button interrupt. PLIC drops MEIP next cycle while GPIO pending remains set."],
      [7,"清源与返回","Clear & return","软件写 1 清除 GPIO 挂起位，IRQ3 随之撤销。随后写 COMPLETE 释放中断源，设置完成标志并执行 mret 返回。",
        "Software clears the GPIO pending bit to deassert IRQ3, writes COMPLETE to release the source, sets the done flag and returns via mret."],
      [10,"全亮确认按键","Confirm display","主程序退出等待循环，点亮低 8 位 LED（0x00ff），将数码管切换为 0001，最后写入 PASS。",
        "Main exits the wait loop, lights the low eight LEDs (0x00ff), sets the display to 0001 and writes PASS."]
    ]
  },
  "bus-fault-trap":{
    windows:continuous,
    intro:["越界读(DECERR) → 捕获并跳过 → 写空 APB 槽(SLVERR) → 核对日志与正常访存 PASS","Read unmapped addr (DECERR) → Trap & skip → Write empty APB (SLVERR) → Check log & SRAM"],
    lessons:[
      [0,"越界读 DECERR","Read DECERR","程序读取未映射地址 0x90000000。由于没有从设备响应，Xbar 直接通过 R 通道返回 DECERR。",
        "The CPU reads unmapped address 0x90000000. No slave matches, so the Xbar returns DECERR on R."],
      [1,"捕获读异常","Trap load fault","核心触发读访问异常（mcause=5）。处理程序将原因和故障地址记入 SRAM，把 mepc 加 4 跳过出错的 lw，再执行 mret 返回。",
        "The core takes a load access fault (mcause=5). The handler logs the cause and address in SRAM, advances mepc by 4 to skip lw and returns via mret."],
      [3,"空槽写 SLVERR","Write SLVERR","程序写入 APB 保留槽 0x10006000。桥内未选中外设（PSEL=0），随后通过 B 通道返回 SLVERR。",
        "Firmware writes reserved APB slot 0x10006000. The bridge selects no device (PSEL=0) and returns SLVERR on B."],
      [4,"捕获写异常","Trap store fault","核心触发写访问异常（mcause=7）。异常处理程序再次记录现场，把 mepc 加 4 跳过出错的 sw，然后返回主程序。",
        "The core takes a store access fault (mcause=7). The handler logs it, advances mepc by 4 to skip sw and returns to main."],
      [7,"验证总线正常","Verify SRAM","主程序核对 SRAM 中的两次异常记录，再写入并读回 0x5a5，证明经历总线报错后系统仍能正常工作。",
        "Main checks both logged faults in SRAM, then writes and reads back 0x5a5 to prove normal bus access still works."],
      [8,"容错通过 PASS","Store PASS","两次异常、恢复流程与后续访存均验证通过。程序向结果字写入 1，标记测试 PASS。",
        "Both fault recoveries and the subsequent memory checks succeed. Firmware writes 1 to the report word for PASS."]
    ]
  }
};

// Bookmark keys come from the capture. A sampling window can span several
// phases or provide additional context without a bookmark of its own.
const guides={
  ...programs,
  "core-datapath":{
    intro:["SRAM 取指 → 整字存取 → 循环求和 → 窄访存 → mscratch → 结果字 (PASS)",
      "Fetch from SRAM → Store & load → Sum loop → Narrow accesses → mscratch → Report"],
    windows:[["全程连续回放（启动至 PASS）","Reset through stable report"]],
    // Both views use the titles from the same ordered capture bookmarks.
    explanations:[
      ["从 0x0f000000 启动。AR 请求一行指令，R 分拍返回。取指后还要等核内派发。",
        "Boot at 0x0f000000. AR requests a cache line and R returns it in beats. Dispatch follows fetch."],
      ["sw t3,4(s0) 把除法结果写到 0x0f002004，lw 随后读回校验。SRAM 数据访问不缓存。",
        "sw t3,4(s0) stores the quotient at 0x0f002004. An lw reads it back. SRAM data accesses are uncached."],
      ["循环累加 21、42、63。I-Cache 命中时可在核内取指，无需发起新的 AXI 读请求。",
        "The loop sums 21, 42 and 63. An I-Cache hit supplies the instruction without a new AXI read."],
      ["sh 将 −252 的低 16 位写到 0x0f002008。lh 和 lb 做符号扩展，lhu 和 lbu 做零扩展。",
        "sh stores the low 16 bits of −252 at 0x0f002008. lh and lb sign-extend, while lhu and lbu zero-extend."],
      ["csrrsi 和 csrrci 先后置位、清零 mscratch 的最低位，并将各自读到的旧值写回寄存器。",
        "csrrsi sets the low bit of mscratch and csrrci clears it. Each returns the previous value to a register."],
      ["sw a0,0(s0) 向 0x0f002000 写入 1 表示 PASS。以 SRAM PASS 结果字的实测值判定结果。",
        "sw a0,0(s0) writes 1 to 0x0f002000 for PASS. The sampled SRAM report word confirms the result."]
    ]
  },
  "core-datapath-dual":{
    intro:["首次 64-bit 取指 → Downsizer 1:2 → SRAM 写入 → I-Cache 命中 → 窄访存 → mscratch → 结果字 (PASS)","64-bit fetch → Downsizer 1:2 → SRAM store → I-Cache hit → narrow access → mscratch → PASS"],
    windows:[["全程连续回放（启动至 PASS）","Reset through PASS"]],
  },
  "core-datapath-quad":{
    intro:["首次 128-bit 取指 → Downsizer 1:4 → SRAM 写入 → I-Cache 命中 → 窄访存 → mscratch → 结果字 (PASS)","128-bit fetch → Downsizer 1:4 → SRAM store → I-Cache hit → narrow access → mscratch → PASS"],
    windows:[["全程连续回放（启动至 PASS）","Reset through PASS"]],
  },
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

// Compare adjacent pre-edge samples only. Bookmarks label the lesson,
// while the two samples determine what has actually changed.
function programEvidence(frame,d,next,L){
  const {program,s,t,tx}=frame;
  const uart=program==="uart-hello",gpio=program==="gpio-led-irq";
  const fields=uart?["uart.uart_txd","uart.tx_cnt","uart.tx_busy","uart.lcr","uart.thr_push"]:
    frame.io?["sys.scratch","spi.spi_ss_n","spi.busy","spi.spi_sck","spi.spi_mosi","spi.spi_miso","spi.bits_left",
      "plic.spi_irq","i2c.rxack","plic.i2c_irq","plic.pending","i2c.busy","i2c.tip","i2c.i2c_scl_in","i2c.i2c_sda_in","i2c.txr","i2c.sample"]:
    frame.tcm?["tcm.ext_valid","tcm.ext_grant","tcm.itcm_enable","tcm.dtcm_enable","core.iflush","core.dcache_flush_busy",
      "dma.busy_r","dma.done_r","dma.left","sram.mem_2004","sram.mem_2008","sram.mem_200c","sram.mem_2010","sram.mem_2014"]:
    gpio?["gpio.gpio_in","gpio.led","gpio.seg","gpio.pending","gpio.enable","plic.gpio_irq","core.irq_external","plic.claimed"]:
    ["core.dbg_mcause","core.dbg_mepc","core.dbg_mtval","sram.mem_2004","sram.mem_2008","sram.mem_200c","sram.mem_2010","sram.mem_2014"];
  const labels={"spi.spi_sck":"SCK","spi.spi_mosi":"MOSI","spi.spi_miso":"MISO","spi.spi_ss_n":"SS_N",
    "i2c.i2c_scl_in":"SCL","i2c.i2c_sda_in":"SDA","i2c.rxack":"RxACK","plic.spi_irq":"IRQ4","plic.i2c_irq":"IRQ5",
    "plic.pending":"PLIC pending","uart.tx_cnt":"TX FIFO","plic.gpio_irq":"IRQ3","core.irq_external":"MEIP","sram.mem_2000":L("结果字","Result")};
  const trap=sample=>{
    const cause=sample["core.trap_mcause"];
    return "Trap · mcause="+(cause>9?hex(cause):cause)+" · mepc="+hex(sample["core.trap_mepc"]);
  };
  const pending=sample=>L("异常待处理","Trap pending")+" · mcause="+sample["core.trap_mcause"];
  const {fault,signal,bus}=d;
  let now=d.summary;
  if(s["reset.rst_core"]||frame.changed.has("reset.rst_core"))
    now=s["reset.rst_core"]?L("核心复位中","Core in reset"):L("复位释放","Reset released");
  else if(s["core.trap_valid"])now=trap(s);
  else if(program==="bus-fault-trap"&&s["core.trap_pending"])now=pending(s);
  else if(fault?.channel)now="M0 · "+fault.channel+" ← "+(fault.node==="bridge"?"APB Bridge":"Xbar")+" · "+fault.code;
  else if(fault)now="P"+s["bridge.win"]+" · present="+s["bridge.present"]+" · PSEL="+s["bridge.psel"]+" · p_err="+s["bridge.p_err"];
  else if(s["plic.claim_fire"])now="PLIC · CLAIM="+s["plic.best_id"]+" · MEIP="+s["core.irq_external"];
  else if(frame.datapath.write){
    const {address,data}=frame.datapath.write;
    now="SRAM["+hex(address)+"] ← "+hex(data)+(address===0x0f002000&&data===1?" · PASS":"");
  }else if(s["sram.mem_2000"]===1)now=L("结果字 (PASS)","Result word (PASS)")+" · 0x0f002000 = 1";
  else if(uart&&bus?.id==="uart"&&bus.fire&&bus.write&&s["uart.thr_push"])
    now="THR ← "+byte(s["uart.wbyte"])+(tx?" · "+signal.text:"");
  else if(uart&&frame.changed.has("uart.lcr"))
    now="LCR="+hex(s["uart.lcr"],2)+(s["uart.lcr"]===3?" · 8N1":" · DLAB="+(s["uart.lcr"]>>7));
  else if(signal)now=signal.text;
  else if(gpio&&(frame.changed.has("gpio.led")||frame.changed.has("gpio.seg")))
    now="LED="+hex(s["gpio.led"],4)+" · SEG="+hex(s["gpio.seg"],4);
  else if(gpio&&s["plic.gpio_irq"])now="IRQ3 → PLIC · MEIP="+s["core.irq_external"];
  else if(gpio&&frame.changed.has("plic.gpio_irq"))now="PENDING="+s["gpio.pending"]+" · IRQ3="+s["plic.gpio_irq"];
  if(frame.tcm?.refill){
    const origin="T"+frame.tcm.refill.t;
    now+=" · "+L("SRAM 返回 "+origin+" 的缓存行数据","SRAM returns data for the "+origin+" refill");
  }
  if(!next)return {now,follow:L("已到采样末拍","End of capture")};
  let follow;
  const error=program==="bus-fault-trap"&&busFault(next);
  if(next["core.trap_valid"])follow=trap(next);
  else if(program==="bus-fault-trap"&&next["core.trap_pending"])follow=pending(next);
  else if(gpio&&s["plic.claim_fire"]&&(next["plic.claimed"]&4))follow=L("IRQ3 已认领","IRQ3 claimed")+" · MEIP="+next["core.irq_external"];
  else if(error)follow=error.channel?error.channel+" · "+error.code:"APB · p_err="+next["bridge.p_err"];
  else if(frame.tcm?.external&&s["tcm.ext_grant"]&&!frame.tcm.write&&next["tcm.state"]===2)
    follow="ext_rdata="+hex(next["tcm.ext_rdata"]);
  else if(frame.tcm?.returned&&next["m1.rvalid"]&&next["m1.rready"])follow="M1 R ✓ · "+hex(next["m1.rdata"]);
  else if(frame.tcm?.load&&next["core.lsu_wb_valid"])follow="dtcm_rdata="+hex(next["tcm.dtcm_rdata"]);
  else if(frame.tcm?.fetch)follow="itcm_rdata="+hex(next["tcm.itcm_rdata"],frame.tcm.fetchBits/4);
  else if(frame.io&&next["spi.sample"]&&!s["spi.sample"])
    follow=L("SPI 采样 MISO","SPI samples MISO")+" = "+next["spi.spi_miso"];
  else if(frame.io?.condition==="NACK"&&next["i2c.rxack"]&&!s["i2c.rxack"])
    follow="RxACK=1 · "+L("锁存无应答","NACK latched");
  else if(frame.io&&next["plic.pending"]!==s["plic.pending"])
    follow=L("PLIC 锁存挂起位","PLIC latches pending bit")+" · MEIP="+next["core.irq_external"];
  else if(next["plic.claim_fire"])follow="CLAIM="+next["plic.best_id"];
  else if(next["uart.thr_push"]&&apb(next)?.fire)follow="THR ← "+byte(next["uart.wbyte"]);
  else{
    const changes=["reset.rst_core","sram.mem_2000",...fields,"core.csr_redirect_pc"]
      .filter(key=>s[key]!==next[key]&&(key!=="core.csr_redirect_pc"||next["core.csr_redirect_valid"]));
    follow=changes.slice(0,3).map(key=>{
      const v=next[key],label=labels[key]??key.split(".")[1];
      return label+"="+(v>9?hex(v,key.startsWith("gpio.")?4:8):v);
    }).join(" · ");
  }
  if(!follow&&tx)follow=L("TXD 保持为 ","TXD stays at ")+next["uart.uart_txd"];
  return {now,follow:"T"+(t+1)+" · "+(follow||L("关键状态保持不变","Key state unchanged"))};
}

// Separate the sampled transfer, any confirmed change at t+1 and the
// explanation from firmware/RTL. Never infer completion from a bookmark.
function evidence(id,frame,d,prev,next,L){
  const {s,instructions}=frame,{bus}=d;
  if(id.startsWith("core-datapath")){
    const {write,fetch}=frame.datapath;
    const accepted=ch=>d.axi.find(x=>!x.m&&x.ch===ch&&x.fire);
    const response=accepted("B"),address=accepted("AW"),read=accepted("AR");
    if(write){
      const before=sramWord(s,write.address),after=next&&sramWord(next,write.address);
      const word=value=>"SRAM["+hex(write.address)+"]="+hex(value);
      const narrow=accepted("W")?.strb===3;
      const refill=accepted("R")?.readId===1?L("同拍 R 返回取指数据。"," R returns instruction data in parallel."):"";
      return {fact:before!=null?word(before):"",
        follow:after!=null?word(after)+(write.address===0x0f002000&&after===1?" · PASS":""):"",
        why:narrow?L("WSTRB 选中低两字节，SRAM 只写入 "+hex(write.data&65535,4)+"。",
          "WSTRB selects the low two bytes. SRAM writes only "+hex(write.data&65535,4)+".")+refill:
          L("W 经 AXI4 Xbar 送达，SRAM 在上升沿写入整字。B 握手才结束写事务。",
            "SRAM writes W data on the rising edge. B completes the transaction.")};
    }
    if(response){
      const addr=response.aw?.address,word=addr!=null?sramWord(s,addr):null;
      return {fact:word!=null?"SRAM["+hex(addr)+"]="+hex(word)+(addr===0x0f002000&&word===1?" · PASS":""):"",
        why:L("B 返回写响应。响应码 0 表示 OKAY，本拍没有再次写入 SRAM。",
          "B returns the write response. Code 0 means OKAY. No further SRAM write occurs this cycle.")};
    }
    if(address&&d.axi.some(x=>!x.m&&x.ch==="W"&&!x.fire))return {
      why:L("AW 经 AXI4 Xbar 将写地址送至 SRAM。WREADY 为 0，数据仍在等待，本拍没有写入。",
        "AW passes the address through the AXI4 Xbar to SRAM. WREADY is low, so the data is pending and SRAM is unchanged.")};
    if(d.axi.some(x=>!x.m&&x.ch==="W"&&!x.fire))return {
      why:L("WVALID 有效，WREADY 为 0。写数据仍在等待，SRAM 尚未写入。",
        "WVALID is high and WREADY is low. Write data is pending and SRAM has not been written.")};
    if(s["reset.rst_core"])return {why:L("内核仍处于复位。复位释放后从 SRAM 的 0x0f000000 启动。",
      "The core is in reset. Execution starts at SRAM address 0x0f000000 after reset releases.")};
    if(s["dcache.u_start"]&&!s["dcache.cacheable"]&&s["core.dbus_valid"])
      return {why:L("SRAM 数据访问走非缓存路径。用 M0 的 VALID 和 READY 判断 AXI 各通道是否握手。",
        "SRAM data accesses are uncached. Check VALID and READY on each M0 channel for AXI handshakes.")};
    if(read?.readId===1)return {fact:"ARLEN="+s["m0.arlen"]+" · "+read.beats+L(" 拍取指填充"," instruction refill beats")};
    if(read&&read.id==="sram")return {why:L("SRAM 数据访问不缓存。AR 接收读地址，读数从 R 通道返回。",
      "SRAM data reads are uncached. AR accepts the address and R returns the data.")};
    if(s["sram.mem_2000"]===1)return {fact:"SRAM[0x0f002000]=1 · PASS",
      why:L("PASS 结果字已为 1。回跳后再次派发 sw，仍需独立的 AW 和 W 握手才能写入。",
        "The report word is 1. A store issued after the loop back needs fresh AW and W handshakes to write again.")};
    if(fetch?.hit&&d.axi.length)return {fact:L("I-Cache 命中 ","I-Cache hit ")+hex(fetch.address)};
  }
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

// A cache hit at boot is not a loop iteration. Decode a backwards B-type
// branch and match the target fetch during that instruction's lifetime.
function loopHit(frames){
  for(const frame of frames){
    for(const {stage,word,pc,issue} of frame.instructions){
      if(stage!=="issue"||(word&127)!==0x63||!(word>>>31))continue;
      const offset=-4096+((word>>>7&1)<<11)+((word>>>25&63)<<5)+((word>>>8&15)<<1);
      const target=pc+offset;
      const retire=frames.find(f=>f.instructions.some(i=>i.stage==="retire"&&i.issue===issue&&i.pc===pc));
      const hit=retire&&frames.find(f=>f.t>=issue&&f.t<=retire.t&&
        f.datapath.fetch?.hit&&f.datapath.fetch.address===target);
      if(hit)return {hit,pc,target};
    }
  }
  throw Error("No sampled backward branch target hit");
}

export function wideBookmarks(frames){
  const marks=[];
  function mark(frame,labelZh,labelEn,why){
    if(!frame)throw Error("Missing wide capture event · "+labelEn);
    marks.push({cycle:frame.t,labelZh,labelEn,why});
  }
  const fetch=frames.find(f=>f.ds.requests.some(r=>r.ch==="AR"&&r.size>2)&&f.s["ds.s_arid"]===1);
  const {size,len}=fetch.ds.requests.find(r=>r.ch==="AR");
  const ratio=2**(size-2),beats=len+1;
  mark(fetch,"首次宽取指 · 1:"+ratio,"First wide fetch · 1:"+ratio,
    ["I-Cache 请求一行指令。Downsizer 将 "+beats+" 拍 "+32*ratio+" 位读取拆成 "+beats*ratio+" 拍 32 位读取。",
     "The I-Cache requests a line. The Downsizer converts "+beats+" × "+32*ratio+" bits to "+beats*ratio+" × 32 bits."]);
  const store=address=>frames.find(f=>f.datapath.write?.address===address&&
    f.ds.narrow.some(c=>c.ch==="W"&&c.fire));
  const word=store(0x0f002004);
  mark(word,"字写入 SRAM","Word store to SRAM",
    ["sw 单拍透传至 0x0f002004，WSTRB "+word.ds.mask+"。","sw passes through in one beat to 0x0f002004 with WSTRB "+word.ds.mask+"."]);
  const {hit,pc,target}=loopHit(frames);
  const edge=hex(pc)+" → "+hex(target);
  mark(hit,"循环取指命中","Loop fetch hit",
    ["循环回边 "+edge+"，取指握手并命中 I-Cache。","Loop back edge "+edge+" with an accepted I-Cache hit."]);
  const why=guides["core-datapath"].explanations;
  mark(store(0x0f002008),"窄访存","Narrow access",why[3]);
  mark(frames.find(f=>f.instructions.some(i=>i.stage==="issue"&&i.asm.includes("mscratch"))),
    "更新 mscratch","Update mscratch",why[4]);
  mark(store(0x0f002000),"写入结果字 (PASS)","Store PASS",why[5]);
  return marks;
}

export function replayGuide(trace,frames,L){
  const guide=guides[trace.id]??guides[programBase(trace.id)];
  const phases=guide.lessons?guide.lessons.map(([event,zh,en,whyZh,whyEn],i)=>{
    const t=trace.bookmarks[trace.meta?.downsizerActive?i:event]?.[0];
    const index=frames.findIndex(f=>f.t===t);
    if(index<0)throw Error("Missing lesson bookmark "+(i+1)+" · "+trace.id);
    return {t,index,title:L(zh,en),why:L(whyZh,whyEn)};
  }):trace.meta?.downsizerActive===true?wideBookmarks(frames).map(({cycle:t,labelZh,labelEn,why})=>
    ({t,index:frames.findIndex(f=>f.t===t),title:L(labelZh,labelEn),why:L(...why)})):trace.bookmarks.map(([t,zh,key],order)=>{
    const [title,why]=guide.explanations?[[zh,key],guide.explanations[order]]:guide.phases[key];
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
    const title=!current?L("启动准备中","Before phase 1"):
      current.title+" · "+(exact?count:L(count+" · 后续拍","After phase "+(i+1)+"/"+phases.length));
    // Unmarked windows (DMA setup, UART CR/LF) have their own context.
    // A phase explains the mechanism, never the activity of a nearby frame.
    const crossWindow=!!next&&next.t>window.last;
    const index=window.start+t-window.first;
    if(guide.lessons){
      const mark=(trace.eventBookmarks??trace.bookmarks).find(([cycle])=>cycle>t);
      const watch=mark?"T"+mark[0]+" · "+L(mark[1],mark[2]):L("已到达最后一个关键事件。","Last key event reached.");
      const sample=programEvidence(frame,detail,adjacentSample(frames,index,1),L);
      const phase=detail.fault&&!detail.fault.channel?next:current;
      const context=phase?.why??L("复位释放后，核心从 SRAM 取指并执行程序。","After reset the core fetches the program from SRAM.");
      return {...cursor,title,count,context,...sample,watch,jump:"",gap:""};
    }
    const {fact,follow,why}=evidence(trace.id,frame,detail,adjacentSample(frames,index,-1),adjacentSample(frames,index,1),L);
    const phase=frame.datapath?(current??next):(exact||!next||crossWindow?current:next);
    const context=frame.ds&&exact?current.why:why??window.why??phase?.why;
    const watch=next?next.title+" · T"+next.t.toLocaleString("en-US"):
      L("已到达最后一个关键事件。","Last key event reached.");
    const jump=crossWindow?L("跨至窗口 ","To window ")+(frames[next.index].segment+1):"";
    const now=detail.now+(fact?" · "+fact:"");
    return {...cursor,title,count,context,now,follow:follow||"",gap:breaks.get(t)??"",watch,jump};
  }
  return {intro:L(...guide.intro),phases,windows,position,reading};
}
