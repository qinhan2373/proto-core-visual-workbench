import {programArch} from "./soc-single-programs.js?v=wide-programs-1";
import {nodes,links,ruleNodes,aliases,ipNodes} from "./soc-map.js?v=soc-sta-5";
import {drawing,layoutLabels,cancelPacketMotion,setBeadSpeed,mountCamera,inks} from "./soc-drawing.js?v=corridor-4";
import {mountAtlas} from "./soc-atlas.js?v=pin-widgets-1";
import {boot,selectLesson,addressConfig} from "./soc-lessons.js?v=soc-address-a2";
import {panel,downsizerWidth,mountWire} from "./soc-panels.js?v=soc-parity-02";

const $=selector=>document.querySelector(selector);
const root=document.documentElement, app=$("#app"), modal=$("#socModal");
const url=new URL(location.href);
const L=(zh,en)=>root.lang==="en"?en:zh;
const initial=url.searchParams.get("mode");
const defaults={replay:"live",arch:"modules",sta:"top",sdc:"rules"};
const mode=Object.hasOwn(defaults,initial)?initial:"arch";
// A non-replay entry can be restored without the page cache. Only its own
// history entry supplies a fallback. Replay validates the scene and cycle.
const resume=history.state?.socReplay;
if(mode!=="replay"&&resume?.scene&&!url.searchParams.has("scene")&&!url.searchParams.has("t")){
  url.searchParams.set("scene",resume.scene);
  if(resume.t!=null)url.searchParams.set("t",resume.t);
}
const state={mode,view:defaults[mode],node:"xbar",step:0,rule:"sdram_in",mhz:"40",corner:"ss",check:"setup",
  ip:"axi_xbar",query:"all",sort:"area",lens:"all",selected:false,allWires:false,link:null,corridor:false,endpoint:false,lane:null,wireFolds:new Map()};
const hidden=new Set();
const scene=$("#socScene"),graph=$("#socGraph");
let camera,atlas,replay,replayLoading,timing,rules,savedLesson,level=100,scale=1;
let staticReports,packetLayout,modeRequest=0;
const pipelineLinks=new Map([...document.querySelectorAll(".issue-switch a[href^=pipeline]")]
  .map(a=>[new URL(a.href).searchParams.get("arch"),a]));
let coreLink=$("#socCoreTopLink");
for(const event of ["pointerdown","click"])$(".issue-switch").addEventListener(event,()=>{
  if(state.mode==="replay")replay?.stop();
});
const legend=$("#socLegendCard");
function flyout(which){
  legend.hidden=which!==legend;
  $("#socLegend")?.setAttribute("aria-expanded",!legend.hidden);
}
function primaryNode(){
  if(state.link&&!state.endpoint||app.classList.contains("closed"))return null;
  const {mode,view,node,ip}=state;
  if(mode==="sta"&&view==="ip")return ipNodes[ip];
  if(mode==="arch"||mode==="replay"&&view==="samples")return node;
  return null;
}
const device=id=>scene.querySelector(`.device[data-node="${id}"]`);
function revealActivity(focus=false){
  if(state.link)return camera.reveal([...scene.querySelectorAll(".device.wire-end,.trace.wire-selected,.wire-corridor")],focus);
  camera.reveal([...scene.querySelectorAll(".device.lit,.trace.hot,.sta-pass,.sta-pair,.soc-packet,.packet-leader")],focus);
}
function revealSelection(id,focus=false){
  if(state.link)return revealActivity(focus);
  // A click in STA chooses a report. Its endpoints can differ from the
  // clicked module, particularly on an input pin or the APB face of an IP.
  if(id&&state.mode!=="sta")return camera.reveal([device(id)],focus);
  const pass=scene.querySelector(".sta-pass.isolated");
  if(pass){
    const {source,target,from,to}=pass.dataset;
    const targets=[pass,device(source),device(target)];
    // The pin-side NOR symbol and the reported instance share one stage.
    if(source!==from||target!==to)targets.push(device(from),device(to),scene.querySelector(".sta-pair"));
    return camera.reveal(targets.filter(Boolean),focus);
  }
  if(["modules","samples","ip"].includes(state.view))
    return camera.reveal([...scene.querySelectorAll(".device.primary")],focus);
  revealActivity(focus);
}
function focusPass(order) {
  for(const pass of scene.querySelectorAll(".sta-pass")){
    pass.classList.toggle("subdued",!!order&&pass.dataset.order!==order);
    pass.classList.toggle("isolated",pass.dataset.order===order);
  }
}
function selectPass(button,active) {
  for(const b of app.querySelectorAll("[data-pass]"))b.setAttribute("aria-pressed",active&&b===button);
  focusPass(active?button.dataset.pass:null);
  const description=$("#staDirection");
  description.textContent=active?button.getAttribute("aria-label"):L("全部传播段","All timing steps");
  if(active){
    const pins=document.createElement("code");
    pins.textContent=button.dataset.pins;
    description.append(pins);
  }
}
function syncCoreLink(coreDrilldown){
  const scene=url.searchParams.get("scene"),t=url.searchParams.get("t");
  const arch=programArch(scene);
  if(coreLink!==pipelineLinks.get(arch)){
    coreLink.removeAttribute("id");
    coreLink.removeAttribute("aria-disabled");
    coreLink=pipelineLinks.get(arch);
    coreLink.id="socCoreTopLink";
    updatePipelineLinks();
  }
  // The graph, monitor and switch must all point to the same sampled cycle.
  // A scene in flight has no resolved sample yet.
  if(state.mode==="replay"&&!coreDrilldown){
    coreLink.removeAttribute("href");
    coreLink.setAttribute("aria-disabled","true");
    return;
  }
  coreLink.removeAttribute("aria-disabled");
  if(coreDrilldown){
    coreLink.setAttribute("href",coreDrilldown.href);
    return;
  }
  const query=new URLSearchParams({arch,lang:L("zh","en"),theme:root.dataset.theme});
  if((replay||resume)&&scene&&/^\d+$/.test(t)){
    query.set("socScene",scene);
    query.set("t",t);
  }
  coreLink.setAttribute("href","pipeline.html?"+query);
}
function paintGraph({metric,ids,edges,fault,segments,captions,reverse,forward,waiting,bus,handshakes,pinWidgets,coreDrilldown,flows,context,meta,speed,duration}) {
  // Keep the directed lanes for camera re-layout, even on a scrub or at 4×.
  const motion=captions?{duration,captions,routes:[]}:null;
  const {mode,allWires}=state,primary=primaryNode();
  const active=mode==="replay"&&meta?.downsizerActive===true;
  $("#socFoot>span").textContent=`${L("RTL 拓扑","RTL topology")} · ${Object.keys(nodes).length} ${L("节点","nodes")} · ${links.length+Number(active)} ${L("连接","links")}`;
  syncCoreLink(coreDrilldown);
  const sta=mode==="sta";
  const downCaption=sta?(state.view==="top"?L("顶层未实例化","Not instantiated"):L("独立","IP")+" · "+downsizerWidth(timing)+L(" 位"," bits")):null;
  const focused=document.activeElement?.id==="socCoreGraphLink";
  scene.classList.toggle("wire-inspection",!!state.link);
  const corridor=state.corridor&&(mode==="arch"||motion)&&{lanes:state.wireLanes,selected:state.lane,context};
  scene.innerHTML=drawing({corridor,metric,ids,edges,interactive:mode==="arch"||mode==="replay"&&!!motion,link:state.link,segments,captions,reverse,forward,waiting,bus,handshakes,pinWidgets,hidden,L,sta,allWires,downCaption,meta:motion?meta??{}:null,coreDrilldown,flows,speed,motion});
  if(state.link)for(const flow of scene.querySelectorAll(".sr-flow"))
    flow.classList.toggle("wire-flow",flow.dataset.links.split(" ").includes(state.link));
  scene.querySelector('[data-node="down"]')?.classList.toggle("active-downsizer",active);
  if(mode!=="replay")scene.querySelector('[data-node="core"] a')?.setAttribute("href",coreLink.getAttribute("href"));
  if(focused)$("#socCoreGraphLink")?.focus({preventScroll:true});
  // The current drawer owns selection. Layer redraws retain it, a new report resets it.
  if(segments?.length)focusPass($('#socContent [data-pass][aria-pressed="true"]')?.dataset.pass);
  const lit=new Set(state.link?state.link.split("-"):ids);
  for(const segment of segments??[]){
    lit.add(segment.source);
    lit.add(segment.target);
  }
  if(waiting?.size)for(const wire of scene.querySelectorAll(".trace.hot"))
    wire.classList.toggle("sr-waiting",waiting.has(wire.dataset.link));
  for(const device of scene.querySelectorAll("[data-node]")){
    const id=device.dataset.node;
    const secondary=corridor&&device.parentNode.classList.contains("corridor-context");
    device.classList.toggle("muted-out",!secondary&&id!==primary&&(mode==="replay"||!!lit.size)&&!lit.has(id));
    device.classList.toggle("lit",lit.has(id));
    device.classList.toggle("wire-end",!!state.link&&lit.has(id));
    device.classList.toggle("sr-error",fault?.node===id);
    device.classList.toggle("primary",id===primary);
    device.classList.toggle("preview",id===atlas.previewId);
  }
  layoutLabels(scene,scale,motion);
  packetLayout=motion&&{...motion,duration:0};
  $('[data-zoom="focus"]').disabled=!primary&&!lit.size&&!edges.length;
}

function preferences() {
  $("#socTheme").textContent=root.dataset.theme==="dark"?"☾":"☼";
  $("#socLang").innerHTML=L("<b>中</b> / EN","中 / <b>EN</b>");
  localStorage.setItem("vis-flow:multi-cycle:lang",L("zh","en"));
  localStorage.setItem("proto-core-rtl-symbol-theme-v1",root.dataset.theme);
  updatePipelineLinks();
}
function updatePipelineLinks(){
  for(const [arch,a] of pipelineLinks){
    if(a!==coreLink)a.href="pipeline.html?"+new URLSearchParams({arch,lang:L("zh","en"),theme:root.dataset.theme});
  }
}
function zoomLabel(percent,box,lens,k) {
  cancelPacketMotion(scene);
  if(k!==scale){
    scale=k;
    layoutLabels(scene,k,packetLayout);
  }
  atlas.viewport(percent,box);
  level=percent;
  if($("#zoomLevel"))$("#zoomLevel").textContent=percent+"%";
  state.lens=lens;
  for(const item of app.querySelectorAll("[data-lens]")){
    item.classList.toggle("on",item.dataset.lens===lens);
    item.setAttribute("aria-pressed",item.dataset.lens===lens);
  }
}
function inspectorHandle(){
  const closed=app.classList.contains("closed"),handle=$("#socExpand");
  const label=closed?L("恢复检视器","Restore inspector"):L("展开检视器","Expand inspector");
  handle.hidden=!$("#socDrawer").hidden;
  handle.textContent=label;
  handle.title=label;handle.setAttribute("aria-label",label);
}
function syncLocation(){
  url.searchParams.set("mode",state.mode);
  url.searchParams.set("lang",L("zh","en"));
  url.searchParams.set("theme",root.dataset.theme);
  if(state.mode==="arch"&&state.view==="modules"&&state.selected&&primaryNode())url.searchParams.set("node",state.node);
  else url.searchParams.delete("node");
  if(state.mode==="replay")return history.replaceState(null,"",url);
  const visible=new URL(url),scene=url.searchParams.get("scene");
  const bookmark=scene?{socReplay:{scene,t:url.searchParams.get("t")}}:null;
  for(const key of ["scene","t","theme","lang"])visible.searchParams.delete(key);
  history.replaceState(bookmark,"",visible);
}
async function render(keepInspection=false,requestedMode) {
  // Keep the current mode (including its live trace and controls) intact until
  // the new panel can be painted. A later mode click supersedes this one.
  if(requestedMode&&requestedMode!==state.mode)cancelPacketMotion(scene);
  const request=requestedMode ? ++modeRequest : modeRequest;
  if((requestedMode??state.mode)!=="replay"&&!timing){
    replay?.stop();
    try {
      await ensureStaticReports();
    } catch(error) {
      if(!app.dataset.ready)throw error;
      if(request===modeRequest)popup(L("报告加载失败","Report load failed"),"");
      return;
    }
    if(request!==modeRequest)return;
  }
  if(requestedMode){
    if(requestedMode===state.mode&&$("#socDrawer").hidden)return toggleInspector("socExpand");
    changeMode(requestedMode);
  }
  if(!state.link){state.corridor=false;state.lane=null;}
  if(!state.corridor)state.endpoint=false;
  const {mode,view,lens}=state;
  const switching=app.dataset.mode!==mode;
  const live=mode==="replay";
  if(live&&!replay){
    syncCoreLink();
    replayLoading??=loadReplay().finally(()=>{replayLoading=null;});
    return replayLoading;
  }
  const scroll=keepInspection?$("#socContent").scrollTop:0;
  const pass=keepInspection&&$('#socContent [data-pass][aria-pressed="true"]')?.dataset.pass;
  const {tabs,band,content,metric,ids,edges,segments}=live?{tabs:replay.tabs()}:panel(state,timing,rules,L);
  app.dataset.mode=mode;
  const modes={replay:L("系统回放","Replay"),arch:L("架构学习","Architecture"),sta:L("外设时序","Peripherals & STA"),sdc:L("SDC 约束","SDC Rules")};
  $(".mode-switch").innerHTML=Object.entries(modes).map(([key,title])=>
    `<button class="mode-button ${mode===key?"on":""}" data-mode="${key}" aria-pressed="${mode===key}">${title}</button>`).join("");
  $(".back-link").title=L("返回首页","Back to Visual Lab");
  inspectorHandle();
  for(const [key,label] of Object.entries({Lang:L("切换为英文","Switch to Chinese"),Theme:L("切换浅色或深色","Switch light or dark theme"),Full:L("全屏","Fullscreen"),Help:L("帮助","Help")})) {
    const control=$("#soc"+key);
    control.title=label;control.setAttribute("aria-label",label);
  }
  if(!live)$("#socBand").innerHTML=band;
  $("#socTabs").innerHTML=tabs.map(([v,title])=>`<button data-view="${v}" aria-pressed="${(!state.link||state.endpoint)&&view===v}">${title}</button>`).join("")+
    `<button id="collapse" title="${L("收起并保留选择","Collapse and keep selection")}">›</button><button id="dismiss" title="${L("关闭并清除选择","Close and clear selection")}">×</button>`;
  if(!live){
    if(state.link)mountWire($("#socContent"),state,L,timing.designs.protosoc.parameters,false,content);
    else $("#socContent").innerHTML=content;
  }
  const lenses={all:L("全芯片","Whole SoC"),axi:"AXI",apb:"APB",pins:L("引脚","Pins")};
  $("#socLens").innerHTML=`<div class="camera-switch">${Object.entries(lenses).map(([k,v])=>
    `<button data-lens="${k}" aria-pressed="${lens===k}" class="${lens===k?"on":""}">${v}</button>`).join("")}</div>
    <button data-zoom="focus" title="${L("聚焦选中模块或当前路径","Focus selected module or current path")}">${L("聚焦","Focus")}</button>
    <span id="zoomLevel">${level}%</span><button data-zoom="out">−</button><button data-zoom="in">+</button><button data-zoom="fit" title="${L("适配全芯片","Fit the whole SoC")}">Fit</button>`;
  $("#atlasToggle").textContent=L("模块","Modules");
  $("#socTryUart").hidden=!!state.link||mode!=="arch"||view!=="modules"||state.selected||state.node!=="xbar";
  $("#socTryUart").textContent=L("跟踪 CPU 访问 UART","Trace CPU access to UART")+" →";
  atlas.render(primaryNode());
  if(!live)paintGraph(app.classList.contains("closed")?{metric:()=>"",ids:[],edges:[]}:{metric,ids,edges,segments});
  const terms={axi:"AXI4",apb:"APB4",irq:L("中断","IRQ"),tcm:L("TCM 旁路","TCM bypass"),control:L("控制","Control"),pin:L("引脚","Pins")};

  $("#socDisplay").innerHTML=`
    <button id="allWiresBtn" aria-pressed="${state.allWires}">${L("完整连线","All wires")}</button>
    <button id="socLegend" aria-expanded="${!legend.hidden}">${L("图例","Legend")}</button>`;
  legend.innerHTML=`<h3>${L("图例与显示","Legend & display")}</h3><div class="soc-key">${Object.entries(inks).map(([kind,color])=>
    `<button data-layer="${kind}" style="--ink:${color}" aria-pressed="${!hidden.has(kind)}"><i></i>${terms[kind]}</button>`).join("")}</div>
    <small>${L("加粗表示关联或活动通路，红色虚线表示中断。","Bold lines mark related or active routes. Red dashes indicate IRQs.")}
      ${mode==="sta"?L("洋红编号箭头表示 STA 传播顺序。","Numbered magenta arrows show STA propagation."):
        L("点击切换连线，选中路径始终可见。","Toggle layers here. Selected paths stay visible.")}</small>
    ${live?replay.legend():""}`;
  syncLocation();
  if(switching){
    $(live?"#socTransport":"#socFoot").append($("#socDisplay"));
    if(replay)replay.layout();
    if(!live)camera.activate(mode);
  }
  if(live){
    if(switching)return replay.enter();
    if(!keepInspection)replay.stop();
    replay.render();
  }else if(pass){
    const button=$(`#socContent [data-pass="${pass}"]`);
    if(button)selectPass(button,true);
  }
  $("#socContent").scrollTop=scroll;
}
function drawer(open,closed=false) {
  const changed=$("#socDrawer").hidden===open;
  $("#socDrawer").hidden=!open;
  app.classList.toggle("shut",!open);
  app.classList.toggle("closed",closed);
  inspectorHandle();
  if(changed)camera.layout();
}
function toggleInspector(action){
  const restore=app.classList.contains("closed"),close=action==="dismiss";
  drawer(action==="socExpand",close);
  // Collapsing changes only the available space. Closing removes inspection
  // styling, keeping the live transaction and report intact for restoration.
  if(close&&state.link){
    state.link=null;
    render();
  }else if(close||restore){
    atlas.render(primaryNode());
    if(state.mode==="replay")replay?.refresh();
    else paintGraph(close?{metric:()=>"",ids:[],edges:[]}:panel(state,timing,rules,L));
    syncLocation();
  }
  $(action==="socExpand"?"#collapse":"#socExpand").focus({preventScroll:true});
}
function choose(view) {
  Object.assign(state,{view,link:null,selected:false,query:"all",slot:null,hit:null,candidate:null,returnTo:null});
}
function bootStep(step){
  Object.assign(state,{step,node:boot[step][0],candidate:null,hit:null,selected:true});
}
function lessonState(){
  const {view,node,step,slot,hit,candidate,selected}=state;
  return {view,node,step,slot,hit,candidate,selected};
}
function inspect(id){
  state.returnTo=lessonState();
  state.view="modules";
  Object.assign(state,selectLesson(state,id,state.hit?.id===id?state.hit:null));
}
function lessonTab(view){
  if(view===state.view)return;
  if(view==="modules")return inspect(state.candidate??state.node);
  if(view===state.returnTo?.view){
    Object.assign(state,state.returnTo,{returnTo:null});
    return;
  }
  const {node,hit}=state;
  choose(view);
  if(view==="boot")return bootStep(state.step);
  const fallback=view==="map"?"sram":"uart";
  const choice=selectLesson(state,node,hit);
  Object.assign(state,choice.candidate?selectLesson(state,fallback):choice);
}
function changeMode(key) {
  if(key==="arch"&&state.mode===key)return drawer(true);
  if(state.mode==="arch")savedLesson={...lessonState(),returnTo:state.returnTo};
  if(state.mode==="replay"&&key!=="replay")replay?.leave();
  state.mode=key;
  choose(defaults[key]);
  if(key==="arch")Object.assign(state,savedLesson??{node:"xbar"});
  drawer(true);
}
function showIP(ip) {
  changeMode("sta");
  if(ip!=="protosoc"){state.view="ip";state.ip=ip;}
}
function pick(id,hit=null) {
  if(state.corridor&&state.link?.split("-").includes(id)){
    state.endpoint=true;
    Object.assign(state,selectLesson(state,id,hit));
    return;
  }
  state.link=null;
  if(state.mode==="replay"){state.node=id;choose("samples");return;}
  if(state.mode==="sta") {
    const ip=nodes[aliases[id]??id].ip;
    if(state.view!=="top"&&ip)return showIP(ip);
    const query={core:"reg2reg",xbar:"direct_core_xbar",bridge:"direct_xbar_apb",dma:"direct_dma_sram",
      sram:"sram_launch_0",sdram:"sdram_in",dramio:"sdram_in",nor:"nor_in",flash:"nor_in",spi:"spi_in",
      sd:"spi_in",reset:"rst",clock:"rst",clint:"clint_timer",plic:"plic",sys:"rst_core"}[id];
    if(query){choose("top");state.query=query;return;}
    if(ip)return showIP(ip);
  }
  if(state.mode==="sdc") {
    const rule=Object.keys(ruleNodes).find(k=>k!=="electrical"&&k!=="straps"&&ruleNodes[k][0]===id) ??
      Object.keys(ruleNodes).find(k=>!["electrical","clock","uncertainty","straps"].includes(k)&&ruleNodes[k].includes(id));
    state.rule=({straps:"straps",sdram:"sdram_in",sys:"straps",nor:"nor_in",spi:"spi_in",core:"clock"})[id]??rule??"electrical";
    choose("rules");return;
  }
  if(state.mode!=="arch"){changeMode("arch");choose("modules");}
  Object.assign(state,selectLesson(state,id,hit));
}
function selectDevice(id){
  const learning=state.mode==="arch";
  drawer(true);pick(id);render();
  if(!state.endpoint)revealSelection(id);
  if(learning)atlas.revealSelected(id);
}
function popup(title,body,actions="") {
  if(state.mode==="replay")replay?.stop();
  modal.setAttribute("aria-labelledby","socModalTitle");
  modal.innerHTML=`<div class="drawer-heading"><h2 id="socModalTitle">${title}</h2>${actions}<button id="closeDialog" aria-label="${L("关闭","Close")}">×</button></div><div class="modal-body" tabindex="0">${body}</div>`;
  $("#closeDialog").onclick=()=>modal.close();
  modal.showModal();
}
function guide() {
  const help=L("点选模块查看地址与寄存器。在地址空间、中断链路或启动流程中选择目标，沿高亮线路追踪来源与去向。",
    "Select a block for its address and registers. Choose an address, interrupt or boot step to trace the highlighted route.");
  popup("Proto-SoC",`<p>${help}</p>
    <p>${L("系统回放按原始仿真周期定位。上一阶段、下一阶段分别跳至当前拍之前、之后的关键拍。逐拍查看时，可用「返回关键拍」回到最近已到达的阶段。最后一个关键事件后可返回阶段 1。","Previous and Next phase jump to the key cycles strictly before and after the current sample. Key cycle returns to the most recent phase reached. After the last event, use Back to phase 1 to restart.")}</p>
    <p>${L("底栏显示窗口内进度与原始周期。播放、拖动和逐拍操作仅限当前窗口，重播从窗口首拍开始。展开「事件时间轴」查看各窗口的首末周期，∥ 表示窗口间未采样。","The footer shows the position in the window and the original cycle. Playback, scrubbing and stepping stay within that window. Replay starts at its first sample. Open Events for cycle ranges. ∥ marks unsampled gaps.")}</p>
    <p>${L("实线表示总线，红色虚线为中断，灰线为片外引脚。虚框 Downsizer 仅用于宽核。打开图例可切换各类连线，当前选中路径始终可见。","Solid lines show buses, red dashed lines carry interrupts and grey lines lead to pins. The dashed downsizer is for wide cores only. Toggle layers in the legend. Selected paths remain visible.")}</p>
    <p>${L("洋红表示综合后时序路径。独立 IP 与顶层的约束和负载不同，面积不能直接相加。负裕量表示未满足约束。","Magenta traces a post-synthesis timing path. Standalone IPs and the top have different loads and constraints. Areas are not additive. Negative slack is a timing violation.")}</p>
    <p>${L("模块延迟按 OpenSTA 报告中相邻模块边界的到达时间差计算。原始报告的精度可能影响末位。","Module delays use the difference in arrival times at successive hierarchy boundaries. OpenSTA report precision can affect the last digit.")}</p>
    <p>${L("拖拽平移，滚轮缩放。聚焦可放大选中模块或当前路径，Fit 返回全芯片。","Drag to pan and scroll to zoom. Focus frames the selected module or path. Fit shows the whole SoC.")}</p>`);
}
app.addEventListener("change",e=>{
  const key=e.target.dataset.field;
  if(!key)return;
  state[key]=e.target.value;
  render();
  if(["ip","query","rule","mhz","corner","check"].includes(key))revealSelection();
  if(state.mode==="sdc"||state.mode==="sta")app.querySelector(`select[data-field="${key}"]`)?.focus({preventScroll:true});
});
function toggleCorridor(){
  if(state.endpoint)state.link=null;
  state.corridor=!state.corridor;
  state.lane=null;
  render();
}
function showWire(){
  drawer(true);
  if(state.endpoint){
    state.endpoint=false;
    render();
  }
}
function pickLane(name){
  showWire();
  state.lane=name;
  for(const el of scene.querySelectorAll("[data-corridor-lane],[data-lane-tag],[data-packet-lane]"))
    el.classList.toggle("lane-selected",(el.dataset.corridorLane??el.dataset.laneTag??el.dataset.packetLane)===name);
  const groups=[...app.querySelectorAll(".wire-panel details")];
  for(const [i,group] of groups.entries()){
    const match=group.dataset.group===name;
    group.classList.toggle("lane-selected",match);
    if(!match)continue;
    state.wireFolds.set(i,true);
    group.open=true;
    group.scrollIntoView({block:"nearest"});
  }
}
app.addEventListener("click",async e=>{
  if(e.target.closest("a"))return;
  const button=e.target.closest("button,[data-node],[data-ip],[data-wire-hit],[data-wire-label],[data-corridor-lane],[data-lane-tag],[data-packet-lane]");
  if(button?.id==="atlasToggle")return atlas.toggle();
  if(button?.id==="socLegend")return flyout(legend.hidden?legend:null);
  if(!legend.contains(e.target))flyout(null);
  if(!button)return;
  const d=button.dataset;
  if(["collapse","socExpand","dismiss"].includes(button.id))return toggleInspector(button.id);
  if(button.id==="wireToggle")return toggleCorridor();
  if(button.id==="wireReturn")return showWire();
  if(d.corridorLane||d.laneTag||d.packetLane){
    if(e.detail===2)return toggleCorridor();
    return pickLane(d.corridorLane??d.laneTag??d.packetLane);
  }
  if(d.wireHit||d.wireLabel){
    // The first click rebuilds the SVG. Use the second click's count and
    // logical wire identity instead of relying on the removed DOM target.
    if(e.detail===2&&state.link===(d.wireHit??d.wireLabel)&&state.wireLanes.length)return toggleCorridor();
    state.corridor=false;
    state.lane=null;
    drawer(true);
    choose(state.mode==="arch"?"modules":"samples");
    state.link=d.wireHit??d.wireLabel;
    state.wireFolds.clear();
    await render();
    revealActivity();
    return;
  }
  if(button.id==="socHelp")return guide();
  if(button.id==="allWiresBtn"||d.layer) {
    if(d.layer)hidden.has(d.layer)?hidden.delete(d.layer):hidden.add(d.layer);
    else state.allWires=!state.allWires;
    button.setAttribute("aria-pressed",d.layer?!hidden.has(d.layer):state.allWires);
    if(state.mode==="replay")return replay?.refresh();
    paintGraph(app.classList.contains("closed")?{metric:()=>"",ids:[],edges:[]}:panel(state,timing,rules,L));
    return;
  }
  if(d.pass){
    const active=button.getAttribute("aria-pressed")!=="true";
    selectPass(button,active);
    revealSelection();
    return;
  }
  if(d.lens)return camera.fit(d.lens);
  if(button.id==="socFull")return document.fullscreenElement?document.exitFullscreen():root.requestFullscreen();
  if(d.zoom==="focus")return revealSelection(null,true);
  if(d.zoom)return d.zoom==="fit"?camera.fit():camera.zoom(d.zoom==="in"?1.2:1/1.2);
  if(d.raw!==undefined) {
    const path="tools/soc/protosoc.sdc",rule=state.rule;
    button.focus({preventScroll:true});
    popup("protosoc.sdc · "+rule,`<pre class="sdc-source"></pre>`,
      `<a href="${path}" download>↓ ${L("下载原文件","Download")}</a>`);
    const pre=modal.querySelector("pre");
    pre.parentElement.focus({preventScroll:true});
    try {
      const raw=await read(path,false);
      if(!modal.open||!pre.isConnected)return;
      const sections=Array.from(raw.matchAll(/^# @rule (\w+)\b/gm));
      const i=sections.findIndex(match=>match[1]===rule);
      if(i<0){pre.textContent=raw;return;}
      const start=sections[i].index,end=sections[i+1]?.index??raw.length;
      const mark=document.createElement("mark");
      mark.textContent=raw.slice(start,end);
      pre.append(raw.slice(0,start),mark,raw.slice(end));
      mark.scrollIntoView({block:"center",behavior:"instant"});
    }catch(err){pre.textContent=err.message;}
    return;
  }
  if(button.id==="socLang"||button.id==="socTheme") {
    if(button.id==="socLang")root.lang=L("en","zh-CN");
    else root.dataset.theme=root.dataset.theme==="light"?"dark":"light";
    preferences();
    return render(true);
  } else if(d.mode)await render(false,d.mode);
  else if(button.id==="socTryUart"){
    drawer(true);choose("map");pick("uart");
  }
  else if(d.view){
    if(state.endpoint&&d.view===state.view)return;
    state.link=null;
    if(state.mode==="arch")lessonTab(d.view);
    else choose(d.view);
  }
  else if(d.inspect)inspect(d.inspect);
  else if(d.resume)lessonTab(d.resume);
  else if(d.step!=null)bootStep(Number(d.step));
  else if(d.pick){
    if(["itcm","dtcm"].includes(d.pick)){pick("tcm");state.slot=d.pick;}
    else pick(d.pick);
  }
  else if(d.node&&graph.contains(button))return selectDevice(d.node);
  else if(d.node){drawer(true);pick(d.node);}
  else if(d.ip)showIP(d.ip);
  else if(d.sort)state.sort=d.sort;
  else if(d.rule){changeMode("sdc");state.rule=d.rule;}
  else if(d.query){
    changeMode("sta");
    Object.assign(state,{query:d.query,mhz:d.mhz,corner:d.corner,check:d.check});
  }
  else if(d.module){
    drawer(true);pick(d.module,atlas.match);
  }
  else return;
  if(!d.mode)await render();
  if(d.mode&&state.mode!==d.mode)return;
  if(d.mode&&e.detail===0&&document.activeElement===document.body)
    $('.mode-switch [aria-pressed="true"]')?.focus({preventScroll:true});
  if(d.mode&&state.mode!=="replay")revealSelection(primaryNode());
  else if((d.module||d.node)&&!state.endpoint)revealSelection(d.module??d.node);
  else if(d.resume||d.inspect||d.pick||d.step!=null)revealSelection(primaryNode());
  else if(d.view&&state.mode!=="replay"||d.ip||d.query||d.rule||button.id==="socTryUart")revealSelection();
  if(!d.mode&&state.mode==="arch"&&e.detail===0&&(!button.isConnected||button.hidden)){
    const target=d.module?`[data-module="${d.module}"]`:d.inspect?"[data-resume]":
      d.step!=null?".boot-step[aria-pressed=true]":d.pick||d.node||d.resume?"#socContent [data-inspect]":
      "#socTabs [aria-pressed=true]";
    ($(target)??$("#socTabs [aria-pressed=true]")).focus({preventScroll:true});
  }
});
document.addEventListener("keydown",e=>{
  if(e.key!=="Escape")return;
  flyout(null);
  if(state.corridor&&!modal.open)toggleCorridor();
});
graph.addEventListener("keydown",e=>{
  if(e.target.matches("[data-node]")&&["Enter"," "].includes(e.key)){
    const id=e.target.dataset.node;
    e.preventDefault();selectDevice(id);
    graph.querySelector(`[data-node="${id}"]`)?.focus({preventScroll:true});
  }
});
async function read(path,json=true) {
  const response=await fetch(path);
  if(!response.ok)throw Error(path+" · HTTP "+response.status);
  return json?response.json():response.text();
}
async function loadReplay() {
  const {mountReplay}=await import("./soc-replay.js?v=corridor-4");
  if(state.mode!=="replay")return;
  replay=mountReplay({app,L,read,paintGraph,camera,state,url,popup,revealActivity,
    cancelGlide(){if(state.corridor)cancelPacketMotion(scene);},
    onSpeed(speed){setBeadSpeed(scene,speed);},
    onTraceLoaded(){atlas.render(primaryNode());},
    showLive(){drawer(true);if(!state.link)choose("live");render();}
  });
  return render();
}
function ensureStaticReports() {
  return staticReports??=Promise.all([
    read("data/proto-soc/timing.json"),
    read("data/proto-soc/sdc-rules.json"),
    read("reports/proto-soc-delay.tsv?v=soc-b1",false)
  ]).then(([report,constraints,delays])=>{
    state.delays=new Map(delays.trim().split("\n").map(line=>{
      const [hash,...spans]=line.trim().split("\t");
      return [hash,spans];
    }));
    timing=report;
    rules=constraints;
  });
}
async function start() {
  preferences();
  camera=mountCamera(graph,scene,zoomLabel);
  atlas=mountAtlas(app,camera,L,()=>addressConfig(state.mode,timing,replay?.trace));
  const target=url.searchParams.get("node");
  if(state.mode==="arch"&&Object.hasOwn(nodes,target))pick(target);
  await render();
  app.dataset.ready="true";
  const boot=$("#boot");
  boot.style.pointerEvents="none";
  await boot.animate([{opacity:1},{opacity:0}],{duration:matchMedia("(prefers-reduced-motion: reduce)").matches?0:60}).finished;
  boot.remove();
}
start().catch(error=>window.showSocBootError(error.message));
