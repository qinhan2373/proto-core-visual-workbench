import {phrase, caption, inspectorText, onLanguage} from "./workbench-i18n.js?v=5e832a8284d1e9ce";
import {bindPanelLanguage, panelText} from "./multi-panel-text.js?v=5e832a8284d1e9ce";

const diagramEnglish = {
  "返回可直达 hold；skid 在 hold 忙时保存":"Return to hold, or buffer in skid while hold is busy",
  "组合连接，不保存额外状态":"Combinational path, no stored state"
};
const terms = {
  "Simulation boundary":"仿真顶层接口", "Kill · wrong path":"冲刷 · 错误路径",
  Current:"当前", state:"状态", "No writeback":"无写回", "Dispatch idle":"派发空闲", idle:"空闲",
  "illegal instruction":"非法指令", "illegal instruction accepted":"非法指令已被接收",
  "illegal instruction not issued":"非法指令未派发", "LSU memory wait":"等待 LSU 访存",
  "MLU / DVU active":"MLU / DVU 正在执行", "Fault Ctrl active":"异常控制有效",
  "redirect / flush":"重定向 / 冲刷", "issue held":"派发暂停", "one or more checks failed":"存在阻塞条件",
  "Scoreboard operand dependency":"Scoreboard 操作数依赖", "Target unit can accept a new instruction":"执行单元能否接收指令",
  "MLU / DVU still active, or LSU memory wait":"乘除法单元占用或 LSU 等待访存",
  "Redirect, trap or interrupt suppresses issue":"重定向、异常或中断抑制派发",
  "Sampled dispatch_fire / undef_fire":"本拍采样的 dispatch_fire / undef_fire",
  "Fetch & issue":"取指与派发", Execution:"执行", "Exception control":"异常控制", "Memory system":"存储系统",
  "RTL instance":"RTL 实例", "Combinational logic":"组合逻辑", "System interface":"系统接口",
  "Dispatch decision":"派发判定", "State machine":"状态机", "Module signals":"模块信号",
  "Response selector":"应答选择", "Control register":"控制寄存器", "Decode / issue":"译码 / 派发", Stall:"Stall",
  "D-Bus request":"D-Bus 请求", "D-Bus wait":"等待 D-Bus", "Fetch Request":"取指请求", "Fetch Return":"取指应答", "Output Dispatch":"指令送达 Dispatch", "Deliver Inst":"指令送达",
  "Dispatch wait":"等待派发", "Clear busy":"清除占用", "Mark busy":"标记占用", "Fetch Drop":"取指作废",
  Issue:"派发", "Dispatch not ready":"Dispatch 未就绪", "IFU hold":"IFU 保持", "IFU skid":"IFU 缓冲",
  "Complete":"完成", retired:"已提交", killed:"已冲刷", "instruction retired":"指令已提交",
  "scoreboard clear busy":"Scoreboard 清除占用", "No valid instruction":"无有效指令", "Cause unsampled":"未采样原因",
  "Missing decision sample":"缺少派发采样", "Scoreboard hazard":"Scoreboard 冒险", "LSU hold":"LSU 等待",
  "Instruction accepted":"已接受指令", "Illegal instruction accepted":"已接受非法指令", "Issue blocked":"派发受阻",
  "Decision sample unavailable":"未采样派发判定", "Missing RTL samples":"缺少 RTL 采样",
  Hold:"保持", "Ready":"就绪", "Fire":"已派发", Signals:"信号", Reset:"复位", Clear:"清除", Pass:"通过", Fail:"阻塞", Warn:"注意", Unknown:"未知",
  "Reset: no instruction in Dispatch":"复位，Dispatch 无指令", "No instruction in Dispatch this cycle":"本拍 Dispatch 无指令",
  "pc + fetch buffer":"PC 与取指缓冲", "2 read / 2 write":"两个读端口、两个写端口", "machine CSRs":"机器级 CSR",
  integer:"整数运算", branch:"分支判定", multiply:"整数乘法", divide:"整数除法", "load / store":"访存",
  "data":"数据通路","fetch":"取指通路", "trap capture / delivery":"异常捕获与递交", "decode / issue":"译码与派发",
  "hold / kill / ready":"保持、冲刷与就绪", "State register not sampled":"未采样状态寄存器",
  "Held in IFU skid/drop buffer":"指令暂存在 IFU 缓冲区",
  "Dispatch did not accept this cycle (inst_ready=0)":"本拍未接受派发（inst_ready=0）",
  "returned word matches this instruction; no valid/ready pair on this path":"取回的指令字与记录相符，应答线无独立握手",
  "command":"命令","read addr":"读地址","busy mark":"忙位置位",
  "In IFU, waiting for dispatch":"指令在 IFU 中等待派发", "At Dispatch head, not fired":"指令在 Dispatch 等待派发",
  "unit level sample included":"执行单元电平采样", "Regfile → unit operand path matches this cycle input":"Regfile 操作数与本拍执行单元输入相符",
  "Dispatch blocked this cycle":"本拍派发受阻", "Regfile write port":"Regfile 写端口",
  "ibus_fire; address matches this PC":"ibus_fire，取指地址与当前 PC 相符",
  "returned word matches this instruction; no valid/ready pair":"取回指令字与记录相符，此通路无 valid/ready 握手",
  "output address and word match this instruction":"输出地址和指令字与当前指令相符",
  "instruction address matches PC":"指令地址与 PC 相符", "inst_addr matches this PC":"inst_addr 与当前 PC 相符",
  "score_mark_addr matches this rd":"score_mark_addr 与目的寄存器相符", "read address matches this operand":"读地址与源寄存器相符",
  "command rd matches this rd":"命令与当前指令的目的寄存器相符", "gate idle":"门控空闲", "no hazard":"无冒险",
  "operand hazard":"操作数冒险", "target not ready":"目标未就绪", "no instruction":"无指令", "no valid instruction":"无有效指令"
};

export function singleText(text) {
  if (!text) return text;
  if (phrase("zh","en")==="en") return diagramEnglish[text] ?? inspectorText(text);
  if (terms[text]) return terms[text];
  const match=text.match(/^((?:command|read addr|busy mark)(?: \/ (?:command|read addr|busy mark))*) all match this instruction$/);
  if(match) return match[1].split(" / ").map(key=>terms[key]).join("、")+"均与本指令相符";
  const shared=panelText(text);
  if(shared!==text) return shared;
  if (text.includes(" · ")) return text.split(" · ").map(singleText).join(" · ");
  return text.replace(/^Waiting for (.+)$/,"等待 $1").replace(/^(\w+) exec$/,"$1 执行")
    .replace(/^(\w+) in flight$/,"$1 正在执行").replace(/^(\w+) not ready$/,"$1 未就绪")
    .replace(/^(\w+) Dispatch$/,"派发至 $1").replace(/^Read (rs[12]) /,"读取 $1 ")
    .replace(/^Mark (x\d+) busy$/,"标记 $1 占用").replace(/^WB (x\d+)$/,"写回 $1")
    .replace(/^Trap mcause=/,"异常 · mcause=").replace(/^Occupies /,"占用 ").replace(/^Next PC = /,"下一 PC = ").replace(/^Redirect → /,"重定向 → ")
    .replace(/^wait: /,"等待 ").replace(/^Regfile write-port sample: (wb[01])_valid \/ addr \/ data match this writeback$/,
      "Regfile 写入采样：$1 的有效位、地址和数据均相符");
}

export function linkToSoc(link,core=false) {
  const update=()=>{
    const url=new URL("soc.html",location.href);
    if(link.dataset.socScene) {
      url.searchParams.set("mode","replay");
      url.searchParams.set("scene",link.dataset.socScene);
      url.searchParams.set("t",link.dataset.socCycle);
    } else if(core)url.searchParams.set("node","core");
    url.searchParams.set("lang",phrase("zh","en"));
    url.searchParams.set("theme",document.documentElement.dataset.theme);
    link.href=url.href;
  };
  update();
  link.addEventListener("click",update);
  link.addEventListener("contextmenu",update);
  return update;
}

export function singleCaption(node,key,suffix="") {
  if (!terms[key]) return caption(node,key,suffix);
  if (key==="Simulation boundary" && node.tagName==="CODE") {
    const link=document.createElement("a");
    const update=linkToSoc(link,true);
    link.dataset.socLink="";
    link.textContent=phrase("在 Proto-SoC 中查看 ↗","View in Proto-SoC ↗");
    link.updateSocLink = (trace,k) => {
      link.dataset.socScene = trace.meta.absCycles ? trace.meta.socScene ?? "" : "";
      link.dataset.socCycle = trace.displayCycle(k);
      update();
    };
    node.after(link);
  }
  node.dataset.siCaption=key;
  node.dataset.siSuffix=suffix;
  node.textContent=singleText(key)+suffix;
}

export function bindSinglePanels(player) {
  bindPanelLanguage(player);
  const legends=["compactLegend","detailLegend"].flatMap(id=>
    [...player.app.querySelectorAll("#"+id+" > span:has(i)")].map((el,index)=>({el,index,compact:id==="compactLegend"})));
  const foot=player.app.querySelector("nav.toolband .rp-foot");
  const refresh=()=>{
    foot.textContent=phrase("T 表示 RTL 采样拍。回放仅显示所选指令的动作，同拍动作共享时钟沿。",
      "T is the sampled RTL cycle. Replay follows one instruction. Actions in the same cycle share a clock edge.");
    for (const link of player.app.querySelectorAll("[data-soc-link]"))
      link.textContent=phrase("在 Proto-SoC 中查看 ↗","View in Proto-SoC ↗");
    for (const node of player.app.querySelectorAll("[data-si-caption]"))
      node.textContent=singleText(node.dataset.siCaption)+node.dataset.siSuffix;
    for (const {el,index,compact} of legends) {
      const [code,name]=player.architecture.stages[index];
      el.lastChild.textContent=(compact ? code+" " : "")+singleText(name);
    }
  };
  refresh(); onLanguage(refresh);
}

const memoryRoles = {
  icache:["缓存取指数据；缺失时经 AXI 读通道回填缓存行。","Caches instruction words and refills missed lines over the AXI read channel."],
  dcache:["处理 Load / Store，管理脏行写回和缓存行回填。","Services loads and stores, writes back dirty lines and refills cache lines."],
  ibus_router:["将核侧取指请求转发给 I-Cache，并向 IFU 返回数据或故障。","Routes instruction requests to I-Cache and returns data or faults to the IFU."],
  dbus_router:["在此配置中，核侧读写经外部数据端口送入 D-Cache。","Routes core reads and writes through the external data port to D-Cache in this configuration."],
  axi_arbiter:["仲裁两个 Cache 的读地址，按 ID 分发读响应，并转发 D-Cache 写事务。","Arbitrates cache read addresses, steers read responses by ID and forwards D-Cache writes."],
  proto_core_nic400:["CPU 的 AXI 主接口。在 top.axi_* 引脚上观察内核与存储系统之间的事务。","The CPU's AXI master interface. The top.axi_* pins show transactions between the core and the memory system."]
};
export function nodeRole(description="",type) {
  if(memoryRoles[type]) return memoryRoles[type];
  return [terms[description] ?? terms[description.toLowerCase()] ?? description,description];
}
