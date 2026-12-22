import { startArchitectureWorkbench } from "./architecture-workbench.js?v=wide-programs-1";
import { draw } from "./workbench-dom.js?v=5e832a8284d1e9ce";
import { phrase } from "./workbench-i18n.js?v=5e832a8284d1e9ce";
import { singleText, singleCaption, bindSinglePanels, nodeRole } from "./single-panel-text.js?v=si-replay-review";
import { arrangeSingleShell, mountArchitectureSwitch, mountCycleActivity, mountReader } from "./single-cycle-activity.js?v=perip-tcm-1";
import { mountDispatchControl } from "./single-dispatch-control.js?v=si-canvas-2";
import { pipelineTiming, timingText } from "./single-timing.js?v=si-replay-review";
import { SingleDataflow } from "./single-dataflow.js?v=si-replay-review";
import { portDiagram } from "./single-internals.js";
import { Model } from "./model.js";
import { loadJson } from "./data.js?v=5e832a8284d1e9ce";
import { stateFocus, updateNodeDecorations as updateDispatch } from "./single-issue-dispatch.js?v=si-canvas-2";
import { createPipelineProgram } from "./single-issue-program.js?v=wide-programs-1";
import { resultLogicGeometry } from "./writeback.js?v=5e832a8284d1e9ce";
import { bindMachine, busMachines, faultPending, singleDivider, lsuMachine, systemStatusPins } from "./proto-core-fsm.js?v=5e832a8284d1e9ce";

import { bindCacheTopology } from "./single-cache.js?v=split-cache-1";
import { cacheMachines, cacheActivity, cacheConfiguration } from "./multi-cache.js?v=5e832a8284d1e9ce";

import {singlePrograms,wideProgramScenes,programArch} from "./soc-single-programs.js?v=wide-programs-1";
import {pipelineConfig} from "./pipeline-config.js";

const config=pipelineConfig(document.documentElement.dataset.arch);
const directory=config.directory, timing=pipelineTiming(config);
const drillDataVersion="?v=wide-ds-2";
const scenes={
  ...singlePrograms,
  "core-datapath":["核心指令流（Datapath）","Core instruction stream (Datapath)"],
  "core-datapath-dual":["核心指令流（Dual · 64-bit · 165 拍）","Core stream (Dual · 64-bit · 165 cycles)"],
  "core-datapath-quad":["核心指令流（Quad · 128-bit · 147 拍）","Core stream (Quad · 128-bit · 147 cycles)"],
  ...wideProgramScenes,
  "timer-uart":["定时中断与串口","Timer & UART"],
  "plic-irq":["外设中断与 PLIC","Peripheral IRQ & PLIC"],
  "dma-coherence":["DMA 与缓存一致性","DMA & cache coherence"],
  "nor-sdram":["NOR 启动与 SDRAM","NOR XIP & SDRAM"]
};
const supportsScene=id=>programArch(id)===config.key;
const sceneLabel=id=>phrase(...scenes[id]);
const core=id=>config.wide ? !["irouter","drouter","icache","dcache","arbiter","axi","system"].includes(id) : id.startsWith("top.u_core.") || Object.hasOwn(operators,id) && id!=="i_request_gate";
const operators={
  redirect_select:["select","MUX"],wb0_select:["select","MUX"],score_clear:["mask","MASK"],
  ex_interlocks:["qualify","EN"],trap_hold:["reduce","OR"],retire_count:["sum","Σ"],i_request_gate:["qualify","EN"]
};

function bindOperator(n,operator) {
  [n.operation,n.badge]=operator;
  n.kindLabel="Combinational logic";
  n.geometry=resultLogicGeometry(n.w,n.h,n.operation==="select",Math.round(n.w*.1),n.outputSide);
  n.subtitle=n.sub;
}

function reserveTerminals(n) {
  if (n.terminals?.length) n.faceRightInset=n.w-Math.min(...n.terminals.map(port=>port.x))+3;
}

function bindNode(n, design, topology) {
  reserveTerminals(n);
  if (design.cacheIntegration && n.cacheIntegration) Object.assign(n,n.cacheIntegration);
  if (design.cacheIntegration) n.symbolOptions={cachePath:true};
  [n.description,n.roleEnglish]=nodeRole(n.description || n.sub,n.symbol ?? n.id);
  n.architecture="single-issue";
  n.tracePath=n.rtlPath;
  if (n.symbol==="dispatch") n.alternateDiagram={label:"Dispatch Gate",build:(t,k)=>portDiagram("gates",t,k)};
  const type = n.symbol ?? n.id;
  const machine = busMachines[type] ?? cacheMachines[type] ?? {lsu:lsuMachine,dvu:singleDivider,fault_ctrl:faultPending}[type];
  if (cacheMachines[type]) {
    n.configuration = cacheConfiguration;
    n.activity = (trace,k,state)=>cacheActivity(type,n.rtlPath,trace,k,state);
  }
  n.stateMachine = bindMachine(machine,n.rtlPath,topology.revision);
  if (design.cacheIntegration && ["ibus_router","dbus_router"].includes(type)) {
    // Project the sampled response selector onto the configured external cache port.
    // D-side code 0 is the reset selection, not an accepted local-memory request.
    const data=type==="dbus_router", ext=data ? "dext_" : "iext_";
    n.stateMachine={...n.stateMachine,title:"Response selector",codes:data ? {0:"DEFAULT",2:"EXTERNAL"} : {0:"EXTERNAL"},
      states:data ? [["DEFAULT",72,46],["EXTERNAL",246,46]] : [["EXTERNAL",162,46]],
      edges:data ? [["DEFAULT","EXTERNAL","M112 46 H202","dext_valid && dext_ready"]] : [],
      observedSelector:true, height:85, fields:["valid","ready","addr","rdata"].map(pin=>ext+pin),
      reset:{...n.stateMachine.reset,state:data ? "DEFAULT" : "EXTERNAL"}};
  }
  if (type==="lsu") n.inspectorDiagram=(trace,k)=>portDiagram("wb1",trace,k);
  if (n.stateMachine) n.stateMachine.windowCodes={CLEAR:"CLEAR",EXTERNAL:"EXT",DEFAULT:"DEF"};
  const pins = systemStatusPins[type] ?? {
    alu:"valid_q op_q rs1 rs2 result wb_valid", bru:"valid_q taken redirect_valid redirect_pc target_q",
    mlu:"valid_q valid2_q op_q result_q wb_valid", ifu:"fetch_pc occupancy pend_valid skid_valid inst_valid inst_ready",
    csr:"valid_q addr_q csr_wr rdval wrval trap_valid", scoreboard:"busy busy_after_clear set_mask score_clear_mask score_hazard",
    regfile:"wb0_valid wb0_addr wb1_valid wb1_addr rf_rs1_data rf_rs2_data",
    dispatch:"inst_valid inst_ready dispatch_fire undef_fire target_ready blocked"
  }[type];
  if (pins) n.statusPins = pins.split(" ").map(name=>n.rtlPath+"."+name);
  if (operators[n.id]) n.statusTitle = "Combinational signals";
  if (type==="ifu") n.statusBadge=(program,k)=>{
    const t=program.trace, prefix=n.rtlPath+".";
    if (t.bit(prefix+"ibus_valid",k)) {
      const ready=t.int(prefix+"ibus_ready",k);
      return ready===1 ? "FETCH" : ready===0 ? "IF WAIT" : "IF REQ";
    }
    if(t.bit(prefix+"inst_valid",k)) return "OUTPUT";
    if(t.int(prefix+"occupancy",k)>0) return "BUFFERED";
    return "";
  };
  if (type === "dispatch") {
    n.statusTitle = "Dispatch decision";
    n.statusLabel = (p,k) => p.frames[k].gate.state+" · "+p.frames[k].gate.label;
  }
  const sourceBase="https://github.com/openecos-projects/proto-core/blob/"+topology.revision+"/";
  n.source={href:sourceBase+n.file+(n.sourceLine ? "#L"+n.sourceLine : "")};
  if (n.children) n.children=n.children.map(c=>({...c,source:{href:sourceBase+c.file,label:c.label+" RTL ↗"}}));
  if (operators[n.id]) {
    bindOperator(n,operators[n.id]);
    if(n.id==="wb0_select") {
      n.internalType="wb0";
      n.internalModel=(t,k)=>portDiagram("wb0",t,k);
      const scale=Math.min(n.w/520,n.h/320);
      n.geometry.interiorScale=scale;
      n.geometry.interiorTransform=`translate(${(n.w-scale*520)/2} ${(n.h-scale*320)/2}) scale(${scale})`;
    }
  } else {
    n.module=n.symbol;
    n.fitFace=true;
    n.kindLabel=n.id==="proto_core_nic400" ? "Simulation boundary" : "RTL instance";
    n.writePorts=2;
    if (n.symbol==="regfile") n.registerBank={path:n.id,hardwiredZero:true,name:"regs",array:32,width:32,
      title:"regs[32] · ABI 名称与采样值",get note(){return phrase("x0 的读端口固定返回零。","Both read ports return zero for x0.");}};
  }
}
function bindWideNode(n,design,topology) {
  reserveTerminals(n);
  n.tracePath=n.rtlPath;
  n.fitFace=true;
  n.architecture=config.id;
  n.lanes=config.lanes;
  n.readPorts=config.readPorts;
  n.writePorts=config.writePorts;
  n.symbolOptions={issueWidth:config.lanes};
  n.kindLabel=n.id==="axi" ? "Simulation boundary" : n.kind==="local" ? "Combinational logic" : "RTL instance";
  n.module=n.symbol;
  if(n.id==="redirect" || n.id==="writeback") bindOperator(n,["select","MUX"]);
  if(n.id==="axi") n.sub=config.axiDataWidth+"-bit AXI · "+(256/config.axiDataWidth)+" beats / 32 B";
  n.source={href:"https://github.com/openecos-projects/proto-core/blob/"+topology.revision+"/"+n.file+"#L"+n.sourceLine};
  if(n.id==="regfile") n.registerBank={path:n.rtlPath,hardwiredZero:true,name:"regs",array:32,width:32,title:"GPR"};
  if(cacheMachines[n.symbol]) n.stateMachine=bindMachine(cacheMachines[n.symbol],n.rtlPath,topology.revision);
}
function decorate(entry,graph) {
  const {g,node}=entry;
  if (node.geometry?.specimen) {
    const cx=(node.w-(node.faceRightInset ?? 0))/2;
    const spec=config.wide && ["dispatch","ifu","regfile"].includes(node.id);
    if(spec) draw(g,"text",{class:"wide-node-spec",x:cx,y:node.h/2+15,"text-anchor":"middle"},node.sub);
    draw(g,"text",{class:"overview-module-name",x:cx,y:node.h/2-(spec ? 6 : 0),
      "text-anchor":"middle","dominant-baseline":"central"},node.overviewLabel ?? node.label);
  }
  for (const port of node.terminals ?? []) {
    const links=port.links.map(id=>graph.session.topology.links[id]);
    const name=({IL:"EX interlocks",TH:"Trap / IRQ hold",TR:"Exception events / CSR trap record"})[port.code];
    const target=config.wide ? (port.code==="IL" ? "dispatch" : "fault_ctrl") : ({IL:"ex_interlocks",TH:"trap_hold",TR:"top.u_core.u_fault_ctrl"})[port.code];
    const badge=draw(g,"g",{class:"pipeline-terminal",transform:`translate(${port.x} ${port.y})`,
      role:"button",tabindex:0,"aria-label":name,"data-terminal-code":port.code});
    // A wide bundle also carries commands. Only its sampled feedback flags drive the terminal.
    const drivePins=port.bindings && [...new Set(Object.values(port.bindings).flat()
      .map(field=>field.split(" → ")[0]).filter(pin=>/(?:_valid|_in_flight|_active|\.trap_pending|\.int_request|\.int_cfg_wr)$/.test(pin)))];
    (entry.terminals ??= []).push({badge,port,drivePins});
    draw(badge,"rect",{width:port.w,height:port.h,rx:3});
    draw(badge,"text",{x:port.w/2,y:port.h/2,"text-anchor":"middle","dominant-baseline":"central"},port.code);
    const signals=port.bindings ? "\n"+Object.values(port.bindings).flat().join("\n") : "";
    draw(badge,"title",{},name+" · "+links.map(e=>e.label).join(" / ")+signals);
    const inspect=ev=>{
      ev.stopPropagation();
      if (graph.session.timing?.active && badge.hasAttribute("data-sta-step")) {
        graph.session.timing.revealTerminal(Number(badge.dataset.staStep),Boolean(port.bindings));
        return;
      }
      if (port.links.length===1) graph.activateWire(graph.linkEls.get(port.links[0]).e,ev);
      else graph.select("node",target);
    };
    badge.addEventListener("pointerdown",ev=>ev.stopPropagation());
    badge.addEventListener("click",inspect);
    badge.addEventListener("keydown",ev=>{if (["Enter"," "].includes(ev.key)) {ev.preventDefault();inspect(ev);}});
  }
  if (entry.node.id==="retire_count") entry.counterValue=entry.g.querySelector(".sub");
  if (node.symbol==="dvu") {
    const strip=draw(g,"g",{class:"si-divider-progress",display:"none"});
    const width=node.w-80, bar={x:14,y:node.h-16,height:5,rx:2};
    draw(strip,"rect",{...bar,class:"div-track",width});
    const fill=draw(strip,"rect",{...bar,class:"div-fill",width:0});
    const label=draw(strip,"text",{x:node.w-17,y:node.h-9,"text-anchor":"end"});
    entry.divider={strip,fill,label,width};
  }
  const capacity=/^([\d.]+\s*(?:KiB|MiB))\b/.exec(node.sub ?? "");
  if(capacity) draw(g,"text",{class:"si-capacity",x:node.w-8,y:14,"text-anchor":"end"},capacity[1]);
  if (entry.node.kind==="memory") {
    entry.g.classList.add("memory-captioned");
    draw(entry.g,"text",{class:"memory-caption",x:entry.node.w/2,y:entry.node.h*.25,
      "text-anchor":"middle"},entry.node.label);
  }
}
function updateNodeDecorations(session) {
  if(!config.wide) updateDispatch(session);
  session.graph.dataflow?.syncWireCaptions?.();
  const toggle=document.getElementById("cycleFocusToggle"), player=session.player;
  const active=!session.timing?.active && !player?.replay.isOpen() && player?.program?.frames[player.k]?.active;
  for(const {terminals} of session.graph.nodeEls.values())
    for(const {badge,port,drivePins} of terminals ?? []) {
      const driven=active && (drivePins ? drivePins.some(pin=>player.program.trace.bit(pin,player.k)) : port.links.some(link=>active.has(link)));
      badge.toggleAttribute("data-cycle-driven",Boolean(driven));
    }
  const dvu=session.graph.nodeEls.get(config.node("dvu"));
  if (dvu?.divider) {
    const {strip,fill,label,width}=dvu.divider;
    const division=player?.program?.frames[player.k]?.division;
    strip.setAttribute("display",division?.rounds!=null ? "inline" : "none");
    if (division && !session.timing?.active) {
      if (division.writeback!==null) dvu.g.classList.toggle("cycle-wait",division.writeback===0);
      if (division.rounds!==null) {
        fill.setAttribute("width",width*division.rounds/32);
        label.textContent=division.rounds+"/32";
      }
    }
  }
  if(toggle) {
    const active=player?.program?.frames[player.k];
    toggle.disabled=session.timing?.active || !active || document.documentElement.dataset.authoring==="1" || active.phase==="reset" ||
      !(active.modules.length || active.active.size);
    const on=!toggle.disabled && toggle.dataset.enabled==="true";
    toggle.setAttribute("aria-pressed",String(on)); session.graph.svg.classList.toggle("mc-cycle-focus",on);
  }
  const counter=session.graph.nodeEls.get("retire_count")?.counterValue;
  if (!counter) return;
  const trace=player?.program?.trace;
  const path="top.u_core.retire_cnt";
  const value=trace?.has(path) ? trace.value(path,player.k) : null;
  counter.textContent="retire_cnt = "+(value ?? "—");
}
function explorerSections(graph) {
  const sections=new Map(["Fetch & issue","Execution","Exception control","Memory system"].map(k=>[k,[]]));
  const members={ifu:"Fetch & issue",dispatch:"Fetch & issue",scoreboard:"Fetch & issue",regfile:"Fetch & issue",
    redirect_select:"Fetch & issue",score_clear:"Fetch & issue",ex_interlocks:"Fetch & issue",
    trap_hold:"Exception control",fault_ctrl:"Exception control"};
  const badges={redirect_select:"PC",regfile:"RF",wb0_select:"WB",ibus_router:"IR",dbus_router:"DR",icache:"IC",dcache:"DC",proto_core_nic400:"IO"};
  for (const [id,e] of graph.nodeEls) {
    const n=e.node, group=core(id) ? members[n.symbol ?? id] ?? "Execution" : "Memory system";
    sections.get(group).push({id,e,badge:badges[n.symbol ?? id],copy:[n.label,n.sub || n.kindLabel,...(n.children ?? []).map(c=>c.label)]});
  }
  return sections;
}
function logicGroups(view, model) {
  const groups=new Map();
  for (const n of model.nodes.filter(n=>n.operation)) {
    const routes=model.links.filter(e=>e.from===n.id || e.to===n.id).map(e=>e.id);
    if (!routes.length) continue;
    groups.set(n.id,{id:n.id,node:n.id,name:n.label,reads:n.pins.join(" · "),routes,source:n.source});
  }
  return groups;
}
function wirePins(edge) {
  return [...new Set((edge.signals ?? []).flatMap(binding=>binding.split(" → ")))];
}
// Old pipeline layouts can contain a moved counter and hand-routed counter
// pins. Its new detail canvas has its own coordinate system and layout history.
function isRetireRoute(key) {
  return /(?:^|:)retire_count--|--retire_count(?:$|[:#])/.test(key);
}
async function loadDrilldown(url,scene) {
  const style=document.createElement("link");
  style.rel="stylesheet";
  style.href="css/soc-core-pipeline.css?v=wide-programs-1";
  const styled=new Promise((resolve,reject)=>{
    style.onload=resolve;
    style.onerror=()=>reject(Error("Stylesheet · "+style.href));
  });
  document.head.append(style);
  const opened=Promise.all([
    import("./soc-core-pipeline.js?v=wide-programs-1"),
    import("./soc-core-apb.js?v=wide-programs-1"),
    loadJson("data/proto-soc/core-traces/"+scene+".json"+drillDataVersion),
    config.wide?loadJson("data/proto-soc/traces/"+scene+".json"+drillDataVersion):null
  ]).then(([{openDrilldown},apb,data,soc])=>openDrilldown(url,()=>data,phrase,apb,soc));
  const [drilldown]=await Promise.all([opened,styled]);
  return drilldown;
}
function pipelineEntry(url) {
  const query=url.searchParams, hash=new URLSearchParams(url.hash.slice(1));
  const mode=query.get("mode"), explicit=query.get("socScene");
  if(query.has("trace") && !hash.has("t")) hash.set("t",query.get("trace"));
  if(mode==="timing" && !hash.has("timing")) hash.set("timing","global");
  if(mode==="replay" && !hash.has("r") && !hash.has("op")) {hash.set("lib","1");hash.set("op","addi");}
  // Old links can name a local cycle, instruction or library without a trace id.
  const independent=hash.has("t") ? hash.get("t")!=="soc" :
    ["c","r","op","lib","a","timing"].some(key=>hash.has(key));
  let scene=null;
  if(Object.hasOwn(scenes,explicit)&&supportsScene(explicit)) scene=explicit;
  else if(explicit===null && !independent) scene=config.wide?`core-datapath-${config.key}`:"core-datapath";
  query.set("arch",config.key);
  if(!config.wide){
    query.set("lang",phrase("zh","en"));
    query.set("theme",document.documentElement.dataset.theme);
  }
  for(const key of ["mode","trace","socTrace"])query.delete(key);
  if(scene) {
    query.set("socScene",scene);
    if(hash.get("t")!=="soc" && mode!=="timing")
      for(const key of ["timing","tm","tr","step","pin"])hash.delete(key);
  } else {
    query.delete("socScene");
    query.delete("t");
    if(!["datapath","trap","file"].includes(hash.get("t")))hash.set("t","datapath");
  }
  url.hash=hash;
  if(url.href!==location.href)history.replaceState(null,"",url);
  return scene;
}

function mountSingleTraces(session) {
  const {app,player}=session, select=app.querySelector("#traceSelect");
  const menu=app.querySelector("#sessionMenu");
  const linked=Object.keys(scenes).filter(supportsScene).map(id=>{
    const option=new Option("",id);
    option.dataset.socScene=id;
    return option;
  });
  const local=session.architecture.traces.filter(trace=>trace.id!=="soc");
  const standalone=local.map(trace=>new Option("",trace.id));
  select.autocomplete="off";
  app.querySelector("#cycleSlider").autocomplete="off";
  select.replaceChildren(...linked,...standalone);
  if(!player.program && session.cancelImportBookmark){
    const file=new Option("JSON","file");
    file.disabled=true;
    select.add(file);
  }
  const current=()=>player.traceOption()??"file";
  function refresh(){
    for(const option of linked)option.textContent="SoC · "+sceneLabel(option.value);
    standalone.forEach((option,i)=>option.textContent=phrase("独立核","Standalone core")+" · "+local[i].label);
    select.value=current();
    if(player.program)player.updateTraceNote();
  }
  select.onchange=()=>{
    const id=select.value;
    menu.open=false;
    if(id===current() || id==="file")return;
    player.stop();
    player.replay.pause();
    // Preserve the previous document's actual cycle for Back, including bfcache.
    select.value=current();
    const target=new URL(location.href), query=target.searchParams;
    target.hash="";
    for(const key of ["t","trace","mode","socScene","socTrace"])query.delete(key);
    query.set("lang",phrase("zh","en"));
    query.set("theme",document.documentElement.dataset.theme);
    query.set(Object.hasOwn(scenes,id)?"socScene":"trace",id);
    location.assign(target);
  };
  window.addEventListener("workbench-language",refresh);
  window.addEventListener("pageshow",()=>{
    if(player.program)app.querySelector("#cycleSlider").value=player.k;
    refresh();
  });
  // A manually followed same-document bookmark must go through the same routing
  // and lazy-loading decisions as a pasted URL. replaceState does not fire this.
  window.addEventListener("hashchange",()=>location.reload());
  refresh();
}

async function start() {
  const url=new URL(location.href), scene=pipelineEntry(url);
  document.title="Proto-Core · "+config.title;
  const drilldown=scene ? loadDrilldown(url,scene) : null;
  const layoutUrl = name => {
    const path=directory+name+".json";
    if (drilldown && (name==="topology" || name==="pipeline")) return path+drillDataVersion;
    return path+(config.wide ? "?v=wide-fault-inputs-1" : name === "pipeline" ? "?v=split-cache-1" : "");
  };
  const architecture={
    id:config.id,config,lazyViews:true,maxZoom:14,compactReader:true,showStateWindow:true,arrangeShell:arrangeSingleShell,
    async prepareProgram() {
      if (config.wide) {
        const [{createWideProgram}, {mountWideDispatch, wideFocus}] = await Promise.all([
          import("./wide-program.js"), import("./pipeline-controls.js")
        ]);
        this.mountStatePanel = mountWideDispatch;
        this.stateFocus = wideFocus;
        this.createProgram = (raw,revision,links) => createWideProgram(raw,config,links,revision);
      } else {
        const model = new Model(await loadJson("data/structure.json"+(drilldown ? drillDataVersion : "")));
        this.mountStatePanel = mountDispatchControl;
        this.stateFocus = stateFocus;
        this.createProgram = (raw,revision,links) => createPipelineProgram(raw,model,links);
      }
    },
    timing,translate:timingText,sceneLabel,
    mountCycleActivity,mountReader,phrase,caption:singleCaption,inspectorText:singleText,diagramText:singleText,panelText:singleText,bindPanelLanguage:bindSinglePanels,
    createDataflow:(graph,pins)=>new SingleDataflow(graph,pins),
    bindTopology(topology){if(!config.wide)bindCacheTopology(topology);timing.bind(topology);},initialCycles:{datapath:0,trap:0},overviewInsets:[44,16],compactOverviewInsets:[34,10],label:config.title+" · RISC-V",sourceLabel:config.id,topology:layoutUrl("topology"),
    layoutFormat:"proto-core-single-issue-workbench-layout",
    views:[{id:"pipeline",label:"Pipeline",url:layoutUrl("pipeline"),trace:"datapath",
      layoutFormat:"proto-core-single-issue-horizontal-layout",layoutReference:"horizontal-column"},
      {id:"control",label:"Exception Control",url:layoutUrl("control"),trace:"datapath"},
      {id:"retirement",label:"Instruction retirement",url:layoutUrl("retirement"),trace:"datapath",
        detail:{owner:config.node("csr"),field:"minstret",sample:"top.u_core.u_csr.minstret_r",
          get action(){return phrase("查看提交计数来源","Inspect retirement sources");},get back(){return phrase("返回 CSR","Back to CSR");}}}],
    scopes:[{id:"all",label:"Whole system"},{id:"core",label:"Core",node:n=>core(n.id),region:r=>r.group!=="memory"}],
    stages:[["IF","Fetch","--tl-fetch"],["ID","Decode / issue","--tl-head"],["EX","Execute","--tl-alu"],
      ["WB","Writeback","--active"],["S","Stall","--tl-stall"],["T","Trap","--tl-bad"],["K","Kill · wrong path","--tl-bad"]],
    layers:{instruction:"Instruction / command",operand:"Operands",writeback:"Writeback",memory:"Memory interface",
      control:"Control",feedback:"Feedback"},isCore:core,
    peer:{href:"../../interactive/proto-core-visual-lab/#catalog/single-issue",label:"Module catalog ↗"},
    cameraIds(kind,ids) {
      if (kind==="core") return ids.filter(core);
      if (kind==="memory") return ids.filter(id=>!core(id));
      if (kind==="fault") return ids.filter(id=>[config.node("fault_ctrl"),config.node("csr"),"trap_hold"].includes(id));
      return ids;
    },
    stateId:config.node("dispatch"),stateLabel:"Dispatch Control",
    get stateHint(){return phrase("派发结果、阻塞条件与 RTL 采样","Dispatch decision, blockers and RTL samples");},
    decorateNode:decorate,updateNodeDecorations,wirePins,explorerSections,logicGroups,
    topologyLabel:(n,e,nodes)=>{
      const folded=nodes.filter(node=>node.representedBy).length;
      return phrase("RTL 拓扑 · "+(n-folded)+" 个模块"+(folded ? " + "+folded+" 个折叠节点" : "")+" · "+e+" 条连接",
        "RTL topology · "+(n-folded)+" modules"+(folded ? " + "+folded+" folded nodes" : "")+" · "+e+" links");
    },
    samplePins(sel,session) {
      if (sel.kind==="node") return session.graph.model.nodeById.get(sel.id)?.pins ?? [];
      if (sel.kind==="logic") return session.topology.nodes[sel.id].pins;
    },
    migrateBookmark(bookmark,view,graph) {
      const {player}=graph.session;
      // Local instruction ids repeat in different windows. A replay bookmark
      // can only restore a step belonging to the requested absolute sample.
      if(player.source==="soc" && (bookmark.has("r")||bookmark.has("op"))){
        const id=bookmark.get("r"), step=bookmark.get("rc")??"0";
        const row=/^\d+$/.test(id)&&/^\d+$/.test(step) ? player.program.build(Number(id)) : null;
        if(row?.cycles[Number(step)]?.cycle!==player.k)
          for(const key of ["r","rc","rs","op","tr"])bookmark.delete(key);
      }
      if (view==="pipeline" && (bookmark.get("n")==="retire_count" || bookmark.get("logic")==="retire_count" ||
          ["e","b"].some(key=>isRetireRoute(bookmark.get(key) ?? "")))) return graph.session.showView("retirement");
    },
    model:{node:config.wide ? bindWideNode : bindNode,link:(_,e)=>({
      routeChannel:e.routeChannel ?? (e.from===config.node("dispatch") && e.layer==="instruction" ? "issue" : null),
      sinkChannel:e.sinkChannel ?? ((config.wide ? e.to===config.node("writeback") :
        ["wb0_select","score_clear"].includes(e.to) && e.from.startsWith("top.u_core.u_")) ? "EX results / clear" : null)
    })},
    describeTrace:(trace,source)=>source==="soc" ?
      "SoC · "+sceneLabel(trace.meta.socScene)+" · "+phrase("上升沿前采样","Pre-rising-edge samples") :
      trace.meta.memory_config==="split-cache-4k" ?
      phrase("4 KiB I/D-Cache · 32 B/行","4 KiB I/D-Cache · 32 B/line")+" · "+
      (trace.meta.stop_reason==="tohost-pass" ? phrase("tohost 通过","tohost passed") : trace.meta.stop_reason ?? "—") :
      phrase("导入的 Trace · "+trace.cycles+" 拍","Imported trace · "+trace.cycles+" cycles"),
    replayLibraryView: "pipeline",
    replayLibrary:directory+"isa-replay-trace.json",
    traces:[{id:"datapath",label:"Datapath",url:directory+"datapath-trace.json"},
      {id:"trap",label:"Trap handler",url:directory+"trap-trace.json"}],
    createReplay:program=>program.replay
  };
  const traceReady=drilldown?.then(controller=>controller.configure(architecture));
  const session=await startArchitectureWorkbench(architecture,traceReady);
  const socLink=mountArchitectureSwitch(session,config);
  if(drilldown) (await drilldown).mount(session,socLink);
  mountSingleTraces(session);
  session.app.inert = false;
  session.app.dataset.ready = "true";
  const boot = document.getElementById("boot");
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) boot.remove();
  else {
    boot.style.pointerEvents = "none";
    boot.animate([{opacity:1},{opacity:0}], {duration:150,easing:"ease-out"}).finished.then(() => boot.remove());
  }
}
start().catch(error=>{
  window.showPipelineBootError(error.message);
  console.error(error);
});
