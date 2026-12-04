import {phrase, onLanguage} from "./workbench-i18n.js?v=5e832a8284d1e9ce";

const words = {
  "Flow off":"数据流已关闭","Editing wiring":"正在编辑连线","Reduced motion":"已减弱动效","Waiting":"等待","No visible transfer":"无可见传输",
  "Waiting for handshake · no transfer":"等待握手，本拍无传输",
  "No known sample for this action":"该动作无已知采样值",
  "In-block register update · no cross-module wire":"块内寄存更新，无跨模块走线",
  "Post-edge register sample · no cross-module wire":"沿后寄存器采样，无跨模块走线",
  "Signal sample · no cross-module transfer":"本拍信号采样，无跨模块传输",
  "Click cell: locate this action":"点击单元格定位动作",
  Fetch:"取指", Decode:"译码", "Latch / RegRead":"锁存预读", Execute:"执行", Memory:"访存", Divide:"除法", Writeback:"写回", Trap:"异常", Halt:"停机",
  "Bus wait":"总线等待", "Fetch wait":"I-Bus 等待", "Memory wait":"D-Bus 等待", "Divide wait":"除法等待",
  "Single Replay":"单指令回放", "No instruction":"未选择指令", Inst:"指令", Speed:"速度",
  CYCLES:"周期", ACTIONS:"动作", "real clock":"采样时钟", "parallel steps":"拍内步骤",
  "Cycle Flow":"数据流", "0% source · 100% sink":"0% 发送端 · 100% 接收端",
  "Ctrl+wheel zoom · click a cell for actions":"Ctrl + 滚轮缩放，点击单元格查看动作",
  "wheel: rows · shift+wheel: cycles · ctrl+wheel: zoom":"滚轮切换指令，Shift + 滚轮平移周期，Ctrl + 滚轮缩放",
  "T = RTL cycle · S = step within the instruction · click a card to highlight its route":"T 为 RTL 周期，步号为指令内的采样顺序。点击卡片高亮通路。",
  "T is the RTL cycle. Actions in the same cycle share one clock edge. The last sample shows the observed writeback or trap state when available.":"T 表示 RTL 周期，同拍动作共享时钟沿。末拍显示已采样的写回或异常状态。",
  "Trace one instruction through real cycles":"逐拍查看一条指令", "Select instruction":"选择指令", "Single-instruction replay":"单指令回放",
  "Replay speed":"回放速度", "Replay controls":"回放控制", "Instruction cycles":"指令周期", "Cycle actions":"本拍动作",
  "Cycle dataflow progress":"本拍数据流进度", "Previous cycle (←)":"上一拍（←）", "Next cycle (→)":"下一拍（→）",
  "Play / pause (Space)":"播放或暂停（空格）", "Previous step in this cycle (Shift+←)":"上一步（Shift+←）",
  "Next step in this cycle (Shift+→)":"下一步（Shift+→）", Restart:"从头播放", "Exit Replay and return to Program":"退出回放，返回程序",
  "Collapse replay panel":"收起回放面板", "Expand replay panel":"展开回放面板", "Exit Replay (Esc)":"退出回放（Esc）",
  "Zoom out cycles":"缩小时间轴", "Zoom in cycles":"放大时间轴", "Switch to detailed program view":"切换时间轴视图",
  Compact:"紧凑", Detail:"详情", Instruction:"指令", "Detailed program schedule":"指令详细时间轴",
  "No action this cycle":"本拍无动作", "No sampled value for this instruction in this cycle":"本条指令在该拍没有采样值",
  "Data sample":"数据采样", "Level sample":"电平采样", "Recorded action":"采样动作", Handshake:"握手", Wait:"等待",
  "GPR write":"通用寄存器写回", "CSR after write":"CSR 写后状态", "Restored mstatus":"恢复 mstatus",
  "Trap entry":"进入异常", Committed:"已提交", Halted:"已停机", "Post-edge trap CSRs and PC":"时钟沿后的异常 CSR 和 PC",
  "Post-edge PC after Writeback":"写回时钟沿后的 PC", "End of capture":"采样结束", Interrupted:"指令中断",
  "The capture ends here, before a completion edge was observed.":"采样结束时尚未观察到完成沿。",
  "This instruction's sampled activity ends here.":"该指令的采样活动到此结束。",
  "Fetch request":"取指请求", "Store request":"写请求", "Cache request":"缓存请求", "Data request":"数据请求",
  "Access fault":"访问异常", "Returned instruction":"取指应答", "Register read ports":"读取寄存器",
  "Select register read ports":"指令字段选通读口", "Classify instruction":"组合逻辑判定指令类别",
  "Decode latched IR":"译码 IR 中的指令", "Decode held IR":"译码保持 IR", "Divider operands":"除法操作数",
  "Divider class":"除法译码", "Start divider":"启动除法器", "Multiply operands":"乘法操作数", "Multiply result":"乘法结果",
  "Address base":"地址基址", "Address generation":"计算访存地址", "CSR read":"读取 CSR", "CSR register source":"CSR 寄存器操作数",
  "CSR immediate source":"CSR 立即数", "CSR write value":"CSR 写入值", "Branch operands":"分支操作数", "Branch target":"分支目标",
  "Branch decision":"分支判定", "Sequential PC":"顺序 PC", "Return target":"返回地址", "Exception detected":"检测到异常",
  "Fault address":"异常地址", "Faulting target":"异常目标", "Faulting instruction":"异常指令", "Instruction fetch flush":"刷新取指",
  "System instruction":"系统指令", "ALU register operands":"ALU 寄存器操作数", "PC operand":"PC 操作数",
  "ALU immediate":"ALU 立即数", "ALU result":"ALU 结果", "Store operand":"写操作数", "Store register operand":"写寄存器操作数",
  "Divider result":"除法结果", "Divide iteration":"除法迭代", "Load return":"读应答", "CSR write input":"CSR 写输入",
  "Restore interrupt state":"恢复中断状态", "Next PC":"下一 PC", "Trap cause and value":"异常原因和值",
  "Faulting PC":"异常 PC", "Trap vector":"异常向量", "Trap CSR inputs":"异常 CSR 输入"
};
export function panelText(value) {
  if (!value || phrase("zh","en")==="en") return value;
  if (words[value]) return words[value];
  if (value.endsWith(" · wait")) return panelText(value.slice(0,-7))+" · 等待";
  return value.replace(/^Start DIV · /,"启动 DIV · ").replace(/^Write request · /,"写入请求 ").replace(/^Inside /,"模块内部 · ").replace(/^GPR write input · /,"写回输入 · ").replace(/^(AXI \w+) handshake$/,"$1 握手")
    .replace("sampled write edge","采样写入沿").replace("write port and post-edge register","写端口与沿后寄存器");
}

// Capture only static chrome. The timeline and replay render their live data in the active language.
export function bindPanelLanguage(player) {
  const root=player.app.querySelector(".timeline-wrap");
  root.querySelector("#detailLegend .hint").textContent="T = RTL cycle · S = step within the instruction · click a card to highlight its route";
  const copies=[];
  for(const el of root.querySelectorAll(".timeline-hint,.legend>span,.rp-kicker,.rp-pick>span,.rp-speed>span,.rp-rail-label,.rp-rail-label small,.rp-scrub>span,.rp-foot")) {
    for(const node of el.childNodes) if(node.nodeType===Node.TEXT_NODE && node.textContent.trim()) {
      const original=node.textContent.trim(), stage=/^(\S+) (.+)$/.exec(original);
      copies.push(()=>{node.textContent=el.closest("#compactLegend") && stage && words[stage[2]]
        ? stage[1]+" "+panelText(stage[2]) : panelText(original);});
    }
  }
  for(const el of [root,...root.querySelectorAll("[title],[aria-label]")]) {
    for(const attr of ["title","aria-label"]) {
      const original=el.getAttribute(attr);
      if(words[original] && el.id!=="rpCollapse") copies.push(()=>{
        if(attr!=="title" || !el.disabled) el.setAttribute(attr,panelText(original));
      });
    }
  }
  player.app.querySelector("nav.toolband").prepend(root.querySelector(".rp-foot"));
  function refresh() {
    copies.forEach(update=>update());
    if (player.program) {
      player.updateTraceNote();
      player.list.setCycle(player.k, false);
    }
    const toggle=root.querySelector("#programViewToggle");
    toggle.textContent=panelText(toggle.getAttribute("aria-pressed")==="true" ? "Compact" : "Detail");
    toggle.title=phrase("切换时间轴视图","Switch timeline view")+" · "+root.querySelector(".timeline-hint").textContent.trim();
    root.querySelector("#rpCollapse").title=panelText(player.app.classList.contains("replay-collapsed") ? "Expand replay panel" : "Collapse replay panel");
    if(player.detail.model) player.detail.render();
    if(player.replay.isOpen() && player.replay.inst) player.replay.render(true);
  }
  refresh(); onLanguage(refresh);
}
