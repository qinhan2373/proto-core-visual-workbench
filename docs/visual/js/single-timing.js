import { adaptSingleSta } from "./single-sta-report.js?v=si-sta-1";
import { phrase, translate } from "./workbench-i18n.js?v=5e832a8284d1e9ce";
import { addText } from "./workbench-dom.js?v=5e832a8284d1e9ce";
import { rtlModuleLabel } from "./rtl-source.js?v=5e832a8284d1e9ce";

const data = "data/single-issue/";
const url = data+"sta-paths.json?v=ad97c0e4";
const labels = {
  "RTL candidate":"RTL 声明候选", "Synthesis source hint":"综合源码线索",
  "Point order differs from the report. No RTL excerpt is shown.":"映射文件与该报告的引脚顺序不符，此路径无可用的源码摘录。",
  "No source location for this pin. Only the reported hierarchy is available.":"此引脚没有源码位置，仅有报告层次。",
  "report points":"报告点", "Reported pin":"报告引脚", "Source location":"源码位置", "View RTL on GitHub ↗":"查看上游 RTL ↗",
  "STA data path":"STA 数据路径明细", "Pin / net":"引脚 / 网络", "Cell":"单元", "clock":"时钟",
  "Pipeline":"流水线", "Exception Control":"异常控制", "Instruction retirement":"指令退休"
};
export const timingText = key => key === "post-synthesis" ? translate("Post-synthesis") :
  labels[key] ? phrase(labels[key],key) : translate(key);
const metric = (value,unit,positive=false) => Number.isFinite(value) ?
  (positive && value >= 0 ? "+" : "")+value.toFixed(3)+" "+unit : "—";

function timingDecision(view,host) {
  const {path:p,scenario} = view, kpi = addText(host,"div","");
  kpi.className = "si-sta-kpis";
  const timing = p.timing;
  for (const [title,text,detail,tone] of [
    ["Slack",metric(timing.slack_ns,"ns",true),scenario.mode === "hold" ? "Hold" : "Setup",
      Number.isFinite(timing.slack_ns) ? (timing.slack_ns < 0 ? "bad" : "good") : ""],
    ["Arrival",metric(timing.arrival_ns,"ns"),"Required "+metric(timing.required_ns,"ns")],
    ["Fmax",metric(timing.freq_mhz,"MHz"),scenario.mode === "hold" ? phrase("Hold 检查","Hold check") : phrase("报告频率","Reported")]
  ]) {
    const card=addText(kpi,"div","");
    addText(card,"span",title);
    addText(card,"strong",text).className=tone ?? "";
    addText(card,"small",detail);
  }
  const section=addText(host,"section","");
  section.className="si-sta-breakdown";
  const head=addText(section,"div","");
  addText(head,"strong",phrase("模块延迟 (ns)","Module delay (ns)"));
  addText(head,"small",phrase("按综合层次","Netlist hierarchy"));
  const bar=addText(section,"div","");bar.className="si-delay-bar";
  const measured = p.modules.filter(part => Number.isFinite(part.cell_delay_ns) && Number.isFinite(part.net_delay_ns));
  const total = measured.reduce((sum,part) => sum + part.cell_delay_ns + part.net_delay_ns, 0);
  if (!total) addText(section,"span","—");
  for (const part of measured) {
    const value=part.cell_delay_ns+part.net_delay_ns;
    if (value<=0) continue;
    const percentage=value*100/total;
    const b=addText(bar,"button","");
    b.type="button";b.dataset.module=part.module;b.style.flexGrow=percentage;
    const label=part.module==="core" ? phrase("核内逻辑","Core logic") : rtlModuleLabel(part.module);
    b.title=label+" · "+metric(value,"ns")+" · "+percentage.toFixed(1)+"%";b.ariaLabel=b.title;
    // Focus the longest reported interval owned by this hierarchy.
    const times=timing.point_ns;
    let longest=-1, index=-1;
    p.steps.forEach((s,i)=>{
      const delta=times[s.point]-(i ? times[p.steps[i-1].point] : 0);
      if(s.module===part.module && delta>longest){index=i;longest=delta;}
    });
    b.disabled=index<0;
    b.onclick=()=>view.focus(index,false);
    const item=addText(section,"span",label+" "+value.toFixed(3));
    item.className="si-delay-label";item.dataset.module=part.module;item.title=b.title;
  }
  const note=addText(host,"p",p.mapped ?
    phrase("源码按候选位置显示。实线对应同名网络，虚线对应候选 RTL 绑定。","Source locations are candidates. Solid wires match reported nets; dashed wires mark candidate RTL bindings.") :
    timingText(p.sourceNote));
  note.className="si-sta-note";
}

function statusBand(view) {
  const {scenario,evidence}=view;
  const band=view.app.querySelector(".si-sta-band");
  band.replaceChildren();
  addText(band,"strong","STA");
  addText(band,"span",phrase("综合后","Post-synthesis")+" · "+singleTiming.corners[scenario.corner]+" · "+(scenario.mode==="setup"?"Setup":"Hold"));
  addText(band,"small",evidence.engine+" · "+evidence.period_ns+" ns · "+(evidence.reportStatus==="provisional" ? phrase("暂定报告","Provisional") : evidence.reportStatus));
}

export const singleTiming = {
  schema:"proto-core-sta-paths/v2", url, filename:"sta-paths.json", lazy:true,
  design:"Single-Issue",scope:"core",sourceFirst:true,evidenceLabel:"STA data path",pointUnit:"report points",statusBand,
  corners:{typical:"TT",slow:"SS",fast:"FF"},timingDecision,
  async load(read,topology) {
    const [report,mapping,context] = await Promise.all([read(url),
      read(data+"rtl-netlist-mapping.json?v=6c865693"), read(data+"rtl-context.json?v=476b3c2e")]);
    return adaptSingleSta(report,mapping,context,topology);
  },
  conditions(e,scene) {
    const a=e.analysis, config=e.design.configuration, count=e.paths.filter(p=>p.scenario===scene.id).length;
    return phrase("当前角点和检查类型收录 "+count+" 条排序路径。仅约束时钟，未布局布线，未提取 SPEF。",
      count+" ranked paths for this corner and check. Clock-only constraints, before placement, routing and SPEF extraction.")+
      " "+e.design.top+" · I/D-Cache "+(config.icache_kb ?? "—")+"/"+(config.dcache_kb ?? "—")+" KiB · "+e.clock+" "+e.period_ns+" ns · "+a.clock.frequency_mhz+" MHz.";
  }
};
