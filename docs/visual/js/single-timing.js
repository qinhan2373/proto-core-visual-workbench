import { phrase, translate } from "./workbench-i18n.js?v=5e832a8284d1e9ce";
import { addText } from "./workbench-dom.js?v=5e832a8284d1e9ce";
import { timingDecision } from "./multi-analysis.js?v=si-hier-1";

const labels = {
  "Module input":"模块输入", "Module output":"模块输出", "Core logic":"核内逻辑",
  "Module declaration":"模块声明", "Mapped cell source":"映射单元源码", "Declaration":"信号声明",
  "Shown as terminal badges":"本视图通过端子表示",
  "Launch · Q":"发射 · Q", "Capture · D":"捕获 · D",
  "No verified canvas wire for this interval.":"这段引脚路径没有可核验的画布直连。",
  "Reported pin":"报告引脚", "Source location":"源码位置", "View RTL on GitHub ↗":"查看上游 RTL ↗",
  "Pin / net":"引脚 / 网络", "Cell":"单元", "clock":"时钟", "Arrival (ns)":"到达时间 (ns)",
  "Pipeline":"流水线", "Exception Control":"异常控制", "Instruction retirement":"指令提交"
};
export const timingText = key => labels[key] ? phrase(labels[key],key) : translate(key);
const queries = {alu:"ALU",multiply:"Multiply",divide:"Divide",branch:"Branch",lsu:"LSU",
  scoreboard:"Dispatch / Scoreboard",writeback:"Writeback",trap:"Trap / CSR"};

function statusBand(view) {
  const {scenario,evidence}=view, band=view.app.querySelector(".si-sta-band");
  band.replaceChildren();
  addText(band,"strong","STA");
  const stage=timingText(scenario.stage==="synth" ? "Post-synthesis" : "Post-route");
  addText(band,"span",[stage,scenario.corner.toUpperCase(),scenario.mode==="setup" ? "Setup" : "Hold"].join(" · "));
  addText(band,"small","OpenSTA "+evidence.tools.opensta+" · "+evidence.period_ns+" ns");
}

function conditions(report,scene) {
  const {physical,tools}=report;
  const lines=[
    "core · "+report.clock+" · "+report.period_ns+" ns · RTL "+report.revision,
    tools.yosys+" · OpenSTA "+tools.opensta,
    "core.v SHA256 "+report.netlist_sha256,
    "core.json SHA256 "+report.yosys_json_sha256,
    "Liberty SHA256 "+report.libraries[scene.corner].sha256,
    "SDC SHA256 "+report.inputs["synth/core.sdc"],
    "OpenSTA (global) SHA256 "+scene.report_sha256.global
  ];
  if (scene.stage==="routed") {
    const unloaded=physical.annotation[scene.corner].unloaded_drivers.length;
    lines.push("OpenROAD "+physical.openroad+" · DRC "+physical.drc_violations,
      phrase("由 LEF 提取标称 RC，三个角使用同一份 SPEF。","Nominal LEF RC extraction. All three corners use the same SPEF."),
      phrase("全部带负载网络已标注。无负载驱动 "+unloaded+" 个。","All loaded nets annotated. "+unloaded+" unloaded drivers."),
      "SPEF SHA256 "+physical.spef_sha256, "Tech LEF SHA256 "+physical.tech_lef_sha256,
      "Cell LEF SHA256 "+physical.cell_lef_sha256);
  }
  return lines.join("\n");
}

export function pipelineTiming(config) {
  const laneQueries=Object.fromEntries(Array.from({length:config.lanes},(_,i)=>["alu"+i,"ALU "+i]));
  let instances=new Map();
  return {
  bind(topology){instances=new Map(Object.entries(topology.nodes).map(([id,n])=>[n.rtlPath?.replace(/^top\.u_core\./,""),id]));},
  schema:config.schema, url:config.directory+"timing.json?v=wide-sta-1",
  filename:"timing.json", lazy:true, defaultScenario:"synth-ss-setup",
  design:config.title, scope:"core", sourceFirst:true, corners:{ss:"SS",tt:"TT",ff:"FF"},
  queries:{...queries,...(config.wide?laneQueries:{})}, timingDecision, hideZeroUnattributed:true, timingNode:instance=>instances.get(instance) ?? (config.wide ? undefined : "top.u_core."+instance), selectOnWire:true,
  statusBand, conditions
  };
}
