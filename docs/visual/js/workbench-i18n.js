const key = "vis-flow:multi-cycle:lang";
const requested = new URLSearchParams(location.search).get("lang");
let language = ["zh","en"].includes(requested) ? requested : localStorage.getItem(key) === "en" ? "en" : "zh";
const listeners = new Set();
export const phrase = (zh,en) => language === "zh" ? zh : en;
export const onLanguage = fn => listeners.add(fn);

const labels = {
  "RTL source for this report revision is unavailable.":"当前报告版本没有对应的 RTL 源码。",
  "Mapped cell. The netlist retains no source location for this pin.":"网表未保留此映射引脚的 RTL 源码位置。",
  "Q feeds the D input of the same mapped register. The RTL lists its write sites.":"Q 反馈到同一寄存器的 D 输入，可在 RTL 中查看写入位置。",
  "RTL cycle sample · gate delays below come from static analysis.":"此处为逐拍 RTL 采样，下方门延迟来自静态时序分析。",
  "Synthesized interval · inspect pins":"综合逻辑区间，可展开查看引脚",
  "JALR decode feeds synthesized trap-selection logic. The reported pins do not retain a named boundary for the trap detector or cause/value mux.":"JALR 译码信号进入综合后的异常选择逻辑。报告中的引脚未保留异常检测器和 cause/value 选择器的命名边界。",
  "Module internals":"模块内部视图", "Upstream RTL source":"上游 RTL 源码",
  "Whole system": "整机",
  "ALU datapath": "ALU 通路",
  "Datapath overview": "数据通路全览",
  "Core Instances": "Core 实例",
  "Memory System": "存储系统",
  "Core Logic & Interfaces": "Core 逻辑与接口",
  "Core RTL instance": "核内 RTL 实例",
  "Memory system RTL instance": "存储系统 RTL 实例",
  "Core logic": "核内逻辑",
  "Interface": "接口",
  "Clock register": "时钟寄存器",
  "Connected paths": "相连路径",
  "Instance port bindings": "实例端口绑定",
  "RTL connection audit": "RTL 连接核对",
  "Input ports":"输入端口", "Output ports":"输出端口", "Local logic":"局部逻辑",
  "ALU operand & opcode select": "ALU 操作数与操作码选择",
  "Multiply mode": "乘法模式",
  "Divide start & mode": "除法启动与模式",
  "Branch compare & target": "分支比较与目标地址",
  "Next PC select": "下一 PC 选择",
  "Effective address": "有效地址",
  "Access alignment": "访问对齐",
  "D-Bus request format": "D-Bus 请求格式",
  "Load alignment & extension": "Load 对齐与扩展",
  "Execution result select": "执行结果选择",
  "Writeback data select": "写回数据选择",
  "CSR read-modify-write": "CSR 读改写",
  "CSR write port": "CSR 写端口",
  "Illegal CSR access": "非法 CSR 访问",
  "Fetch fault & interrupt": "取指故障与中断",
  "Execute exception priority": "执行异常优先级",
  "Memory access fault": "访存故障",
  "Fetch request enable": "取指请求使能",
  "Instruction cache flush": "指令缓存刷新",
  "Trap entry & return": "Trap 进入与返回",
  "Stage": "阶段",
  "Check": "检查类型",
  "Post-synthesis": "综合后",
  "Post-route": "布线后",
  "Module": "模块",
  "All paths": "全部路径",
  "Report path": "时序路径",
  "Propagation": "传播路径",
  "Fit path": "居中显示",
  "Landmark": "节点",
  "Interval": "区间",
  "Report scope & inputs": "报告配置",
  "Download timing report": "下载时序报告",
  "RTL source": "RTL 源码",
  "Previous": "上一个",
  "Next": "下一个",
  "Full file": "完整文件",
  "lines": "行",
  "Interval evidence": "延迟明细",
  "pins": "引脚",
  "OpenSTA evidence": "OpenSTA 明细",
  "Return to Program": "返回程序",
  "Back to Program": "返回程序",
  "Return to Replay": "返回回放",
  "Return to Structure": "返回结构视图",
  "Ranked": "排序",
  "Targeted": "指定路径",
  "paths": "条路径",
  "Reported endpoint bit and slack": "报告端点位与 Slack",
  "No reported path crosses this module in this scenario.": "当前场景中没有经过此模块的时序路径。",
  "Show full": "显示完整范围",
  "Open in": "切换至",
  "ALU result": "ALU 结果",
  "Multiply": "乘法",
  "Divide iteration": "除法迭代",
  "Trap value capture": "Trap 值锁存",
  "Branch → next PC": "分支 → 下一 PC",
  "Longest interval": "最长区间"
};
export const translate = key => language === "zh" ? labels[key] ?? key : key;

// Preserve option values, RTL paths and counts when changing the display language.
export function caption(node, key, suffix = "") {
  node.dataset.mcCaption = key;
  if (suffix) node.dataset.mcSuffix = suffix;
  node.textContent = translate(key) + suffix;
}

export function bindLanguage(button) {
  const apply = () => {
    document.documentElement.lang = phrase("zh-CN","en");
    for (const node of document.querySelectorAll("[data-mc-caption]"))
      node.textContent = translate(node.dataset.mcCaption) + (node.dataset.mcSuffix ?? "");
    for (const role of document.querySelectorAll("[data-role-en]")) role.textContent=phrase(role.dataset.roleZh,role.dataset.roleEn);
    for (const fn of listeners) fn();
    window.dispatchEvent(new Event("workbench-language"));
  };
  button.onclick = () => {
    language = phrase("en","zh");
    localStorage.setItem(key, language);
    const url = new URL(location.href);
    if (url.searchParams.has("lang")) {
      url.searchParams.set("lang",language);
      history.replaceState(null,"",url);
    }
    apply();
  };
  apply();
}

const inspectorTerms = {
  "regs[32] · ABI 名称与采样值":"regs[32] · ABI names and sampled values",
  "regs[0] 显示底层存储的采样值。读取 x0 时，两个端口都返回 0。":"regs[0] shows the sampled storage cell. Both read ports return zero for x0.",
  "未采样状态寄存器":"State register not sampled","状态含 X/Z 或未定义编码":"Unknown or undefined state",
  "初始状态":"First sample","复位":"Reset","采样状态对无已映射的 RTL 转移":"No mapped RTL transition for this state pair",
  "保持":"Hold","转移":"Transition","Cache 通路握手":"Cache handshake","请求已送达，等待 Cache 应答":"Waiting for cache response",
  "Cache 请求有效":"Cache request valid","等待总线请求":"Waiting for bus request","本拍无外部 Cache 请求":"No external cache request","缺少 Cache 请求采样":"Cache request not sampled",
  "数据容量":"Capacity","组相联":"Associativity","64 组 × 2 路":"64 sets × 2 ways","缓存行":"Cache line","32 B / 行":"32 B / line",
  "接收请求":"Request","写回应答":"Write response","扫描脏行":"Dirty scan","写回脏行":"Writeback","回填地址":"Refill address",
  "维护应答":"CBO response","读脏行标签":"Dirty tag","回填数据":"Refill data","非缓存读地址":"Read address","非缓存读数据":"Read data","非缓存写请求":"Write request","非缓存写应答":"Write response",
  "复位，清除缓存行有效位":"Reset clears valid bits","缓存行回填，读数据握手":"Refill read handshake","缓存行回填，等待读数据":"Waiting for refill data","缓存行回填":"Cache refill",
  "AXI 读地址":"AXI read address","AXI 回填读地址":"AXI refill address","通过 AXI 写回脏行":"Write dirty line over AXI","等待 AXI 写回响应":"Waiting for writeback response",
  "发送非缓存读地址":"Issue uncached read address","接收非缓存读数据":"Receive uncached data","发送非缓存写地址与数据":"Issue uncached write","接收非缓存写响应":"Receive uncached write response",
  "扫描缓存行，查找需要写回的脏行":"Scan for dirty lines","读取待写回行的标签":"Read victim tag","向 D-Bus 返回缓存块操作结果":"Return cache-block operation response",
  "FENCE.I 使指令行失效":"FENCE.I invalidates instruction lines","暂停取指，等待 D-Cache 刷新":"Fetch held during D-Cache flush","向 I-Bus 返回取指故障":"Return fetch fault on I-Bus",
  "取指命中，I-Bus 握手":"Fetch hit and I-Bus handshake","取指缺失，准备回填":"Fetch miss, start refill","查找指令所在的缓存行":"Look up instruction line","等待取指请求":"Waiting for fetch request",
  "准备扫描缓存行":"Prepare cache scan","Load 命中，读取缓存行":"Load hit, read cache line","Store 命中，更新数据并置脏":"Store hit, update and mark dirty",
  "访存缺失，选择替换行":"Cache miss, select victim","启动非缓存访问":"Start uncached access","处理缓存块操作":"Process cache-block request","处理 D-Bus 请求":"Process D-Bus request","等待 Load / Store 请求":"Waiting for load or store"
};
export function inspectorText(text) {
  if(language==="zh" || !text) return text;
  const base=text.replace(/ · 第 (\d+) \/ (\d+) 拍$/,"").replace(/(AXI .*地址)(等待握手|握手)$/,"$1");
  const extra=text.slice(base.length).replace(/ · 第 (\d+) \/ (\d+) 拍/," · beat $1 / $2").replace("等待握手"," pending").replace("握手"," accepted");
  return (inspectorTerms[base] ?? base)+extra;
}
