import { phrase, translate } from "./workbench-i18n.js?v=5e832a8284d1e9ce";
import { addText } from "./workbench-dom.js?v=5e832a8284d1e9ce";
import { timingDecision } from "./multi-analysis.js?v=si-hier-1";

const labels = {
  "Data bank mapping":"数据存储体映射",
  "Module input":"模块输入", "Module output":"模块输出", "Core logic":"核内逻辑",
  "Module declaration":"模块声明", "Mapped cell source":"映射单元源码", "Declaration":"信号声明",
  "Shown as terminal badges":"本视图通过端子表示",
  "Launch · Q":"发射 · Q", "Capture · D":"捕获 · D",
  "No verified canvas wire for this interval.":"这段引脚路径没有可核验的画布直连。",
  "Reported pin":"报告引脚", "Source location":"源码位置", "View RTL on GitHub ↗":"查看上游 RTL ↗",
  "Pin / net":"引脚 / 网络", "Cell":"单元", "clock":"时钟", "Arrival (ns)":"到达时间 (ns)",
  "Pipeline":"流水线", "Exception Control":"异常控制", "Instruction retirement":"指令提交",
  "I-Cache":"I-Cache 指令缓存", "D-Cache":"D-Cache 数据缓存",
  "I-Bus Router":"I-Bus 路由器", "D-Bus Router":"D-Bus 路由器", "AXI Arbiter":"AXI 仲裁器"
};
export function timingText(key) {
  if (key?.startsWith("Capture · ")) return phrase(key.replace("Capture","捕获"),key);
  return labels[key] ? phrase(labels[key],key) : translate(key);
}
const queries = {alu:"ALU",multiply:"Multiply",divide:"Divide",branch:"Branch",lsu:"LSU",
  scoreboard:"Dispatch / Scoreboard",writeback:"Writeback",trap:"Trap / CSR"};
const cacheQueries = {icache:"I-Cache",dcache:"D-Cache",irouter:"I-Bus Router",drouter:"D-Bus Router",arbiter:"AXI Arbiter"};
const cacheNodes = {"top.g_icache.u_icache":"icache","top.g_dcache.u_dcache":"dcache",
  "top.u_ibus_router":"irouter","top.u_dbus_router":"drouter","top.u_axi_arbiter":"arbiter"};

function memorySummary(sram) {
  const {ITCM_ADDR_WIDTH:i,DTCM_ADDR_WIDTH:d}=sram.parameters;
  const count=Object.keys(sram.instances).length;
  const role=sram.tag_storage==="FF" ? "Data SRAM · Tag FF" : "SRAM (Tag + Data)";
  return count+" "+role+" · ITCM "+(4*2**i)+" B · DTCM "+(4*2**d)+" B";
}

function statusBand(view) {
  const {scenario,evidence}=view, band=view.app.querySelector(".si-sta-band");
  band.replaceChildren();
  addText(band,"strong","STA");
  const stage=timingText(scenario.stage==="synth" ? "Post-synthesis" : "Post-route");
  addText(band,"span",[stage,scenario.corner.toUpperCase(),scenario.mode==="setup" ? "Setup" : "Hold"].join(" · "));
  addText(band,"small",evidence.top+" · OpenSTA "+evidence.tools.opensta+" · "+evidence.period_ns+" ns");
  if (evidence.sram) {
    const {ICACHE_KB,DCACHE_KB}=evidence.sram.parameters;
    addText(band,"small",`I ${ICACHE_KB} KiB · D ${DCACHE_KB} KiB · ${memorySummary(evidence.sram)}`);
  }
}

function optimizationSummary(opt) {
  const lines=[
    phrase("ABC 扇出缓冲与驱动尺寸优化 · BUFX4H7L 输入驱动 · 10 fF 负载",
      "ABC buffering and gate sizing · BUFX4H7L input driver · 10 fF load"),
    phrase("OpenROAD 布线前修复 · repair_design · repair_timing（Setup / Hold）",
      "OpenROAD pre-route repair · repair_design · repair_timing (Setup / Hold)"),
    phrase("理想时钟，未做时钟树综合。最大扇出不含时钟。",
      "Ideal clock without CTS. Maximum fanout excludes the clock.")
  ];
  for (const [key,label] of [["baseline",phrase("优化前","Baseline")],
    ["synth",timingText("Post-synthesis")],["routed",timingText("Post-route")]]) {
    if (!opt[key]) continue;
    const {standard_cells:n,buffers,max_fanout:f}=opt[key];
    const share=(buffers*100/n).toFixed(1)+"%";
    lines.push(label+" · "+phrase(`${n} 单元 · ${buffers} 缓冲器 (${share}) · 最大扇出 ${f}`,
      `${n} cells · ${buffers} buffers (${share}) · max fanout ${f}`));
  }
  return lines;
}

function conditions(report,scene) {
  const {physical,tools,top,sram,optimization:opt}=report;
  const cells=opt?.[scene.stage] ?? sram;
  const lines=[
    top+" · "+report.clock+" · "+report.period_ns+" ns · RTL "+report.revision,
    tools.yosys+" · OpenSTA "+tools.opensta,
    ...(opt ? optimizationSummary(opt) : []),
    top+".v SHA256 "+report.netlist_sha256,
    top+".json SHA256 "+report.yosys_json_sha256,
    ...(physical?.routed_netlist_sha256 ? ["top_routed.v SHA256 "+physical.routed_netlist_sha256,
      "top_routed.json SHA256 "+physical.routed_yosys_json_sha256] : []),
    "Liberty SHA256 "+report.libraries[scene.corner].sha256,
    "SDC SHA256 "+report.inputs["synth/core.sdc"],
    "OpenSTA (global) SHA256 "+scene.report_sha256.global
  ];
  if (sram) {
    const count=Object.keys(sram.instances).length;
    lines.push(
      phrase(`顶层 top · ${cells.standard_cells} 个标准单元 · ${sram.flip_flops} 个触发器 · ${count} 个 SRAM 宏`,
        `Design top · ${cells.standard_cells} standard cells · ${sram.flip_flops} FFs · ${count} SRAM macros`),
      `SRAM · ${scene.sram.clock_pins} CLK → Q · ${scene.sram.capture_pins} A/D/WEB/CEB/GWEB`,
      phrase("I-Cache 数据宏 D 直接连接外部 axi_rdata。SDC 未指定输入延迟，该端口无寄存器发射路径。",
        "I-Cache data D connects directly to external axi_rdata. No input delay is specified and no register launches this path."),
      memorySummary(sram),
      phrase("停放区 TCM 参与全局 STA，画布仅展示分离缓存。",
        "Global STA includes the parked TCMs outside the split-cache schematic."));
    if (sram.shim_sha256) lines.push("Shim SHA256 "+sram.shim_sha256);
    if (sram.tag_storage==="FF") {
      const cycles=Object.values(sram.equivalence).reduce((n,test)=>n+test.compared,0);
      lines.push(phrase("Tag 保留组合读，使用触发器实现。","Combinational-read tags use flip-flops."),
        "Core "+sram.core_ff+" FF · I-Cache Tag "+sram.tag_ff.icache+" FF · D-Cache Tag "+sram.tag_ff.dcache+" FF",
        phrase("缓存单测中，原 RTL 与宏模型逐拍比对一致，共 "+cycles+" 拍。",
          "Cache tests matched the original RTL over "+cycles+" sampled cycles."));
      for (const [file,hash] of Object.entries(sram.overlay_sha256))
        lines.push("Overlay "+file+" SHA256 "+hash);
    }
    for (const [name,macro] of Object.entries(sram.libraries)) {
      const lib=macro.liberty[scene.corner];
      lines.push(name, lib.file, "Liberty SHA256 "+lib.sha256, "LEF SHA256 "+macro.lef_sha256);
    }
  }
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
  bind(topology){
    instances=new Map(Object.entries(topology.nodes).filter(([,n])=>n.rtlPath && n.kind!=="local")
      .map(([id,n])=>[n.rtlPath.replace(/^top\./,""),id]));
  },
  schema:config.schema, url:config.directory+"timing.json?v=sta-optimized-1",
  filename:"timing.json", lazy:true, defaultScenario:"synth-ss-setup",
  design:config.title, scope:"all", showPathWires:config.wide, sourceFirst:true, corners:{ss:"SS",tt:"TT",ff:"FF"},
  queries:{...queries,...(config.wide?laneQueries:{}),...cacheQueries}, timingDecision, hideZeroUnattributed:true,
  selectPreferred:config.wide,
  preferredQuery:config.wide ? Object.fromEntries(Object.keys(cacheQueries).map(id=>[id,id])) : cacheNodes,
  timingNode(instance,hierarchy) {
    if(instance==="u_core") return hierarchy.length>2 ? instances.get("u_core."+hierarchy[1]) : null;
    return instances.get(instance) ?? instance;
  },
  landmark(step,pin) {
    const unit=pin?.instance?.split("/")[0];
    if(!step.node && /^u_[id]tcm(?:_arbiter)?$/.test(unit))
      return unit+" · "+phrase("停放区，画布外","parked, off schematic");
  },
  selectOnWire:true,
  statusBand, conditions
  };
}
