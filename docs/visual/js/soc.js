import {nodes,links,ruleNodes,aliases,ipNodes} from "./soc-map.js?v=soc-b1";
import {drawing,mountCamera,inks} from "./soc-drawing.js?v=soc-focus-1";
import {mountReplay} from "./soc-replay.js?v=soc-terms-1";
import {mountAtlas} from "./soc-atlas.js?v=soc-focus-1";
import {panel} from "./soc-panels.js?v=soc-b1";

const $=selector=>document.querySelector(selector);
const root=document.documentElement, app=$("#app"), modal=$("#socModal");
const url=new URL(location.href);
const L=(zh,en)=>root.lang==="en"?en:zh;
const initial=url.searchParams.get("mode");
const defaults={replay:"live",arch:"modules",sta:"top",sdc:"rules"};
const mode=Object.hasOwn(defaults,initial)?initial:"arch";
const state={mode,view:defaults[mode],node:"xbar",step:0,rule:"sdram_in",mhz:"40",corner:"ss",check:"setup",
  ip:"axi_xbar",query:"all",sort:"area",lens:"all",selected:false,allWires:false};
const hidden=new Set();
const scene=$("#socScene"),graph=$("#socGraph");
let camera,atlas,replay,timing,rules,level=100;
const legend=$("#socLegendCard");
function flyout(which){
  legend.hidden=which!==legend;
  $("#socLegend")?.setAttribute("aria-expanded",!legend.hidden);
}
function primaryNode(){
  const {mode,view,node,ip}=state;
  if(mode==="sta"&&view==="ip")return ipNodes[ip];
  if(mode==="arch"&&view!=="boot"||mode==="replay"&&view==="samples")return node;
  return null;
}
function paintGraph({metric,ids,edges,captions,reverse}) {
  const {mode,allWires}=state,primary=primaryNode();
  // The APB face and the AXI face share one physical peripheral.
  if(mode==="sta"&&ids.includes("nor")&&ids.includes("flash"))ids=[...ids,"norctl"];
  scene.innerHTML=drawing({metric,ids,edges,captions,reverse,hidden,L,sta:mode==="sta",allWires});
  for(const device of scene.querySelectorAll("[data-node]")){
    const id=device.dataset.node;
    device.classList.toggle("muted-out",id!==primary&&(mode==="replay"||!!ids.length)&&!ids.includes(id));
    device.classList.toggle("lit",ids.includes(id));
    device.classList.toggle("primary",id===primary);
    device.classList.toggle("preview",id===atlas.previewId);
  }
}

function preferences() {
  localStorage.setItem("vis-flow:multi-cycle:lang",L("zh","en"));
  localStorage.setItem("proto-core-rtl-symbol-theme-v1",root.dataset.theme);
  for(const a of document.querySelectorAll(".issue-switch a[href^=pipeline]")){
    const target=new URL(a.href);
    target.searchParams.set("lang",L("zh","en"));
    target.searchParams.set("theme",root.dataset.theme);
    a.href=target.href;
  }
}
function zoomLabel(percent,box) {
  atlas.viewport(percent,box);
  level=percent;
  if($("#zoomLevel"))$("#zoomLevel").textContent=percent+"%";
}
function render() {
  const {mode,view,lens}=state;
  const switching=app.dataset.mode!==mode;
  const live=mode==="replay";
  const {tabs,band,content,metric,ids,edges}=live?{tabs:replay.tabs()}:panel(state,timing,rules,L);
  app.dataset.mode=mode;
  const modes={replay:L("系统回放","Replay"),arch:L("架构学习","Architecture"),sta:L("外设时序","Peripherals & STA"),sdc:L("SDC 约束","SDC Rules")};
  $(".mode-switch").innerHTML=Object.entries(modes).map(([key,title])=>
    `<button class="mode-button ${mode===key?"on":""}" data-mode="${key}" aria-pressed="${mode===key}">${title}</button>`).join("");
  $(".back-link").title=L("返回首页","Back to Visual Lab");
  $("#socTheme").textContent=root.dataset.theme==="dark"?"☀":"☾";
  $("#socLang").innerHTML=L("<b>中</b> / EN","中 / <b>EN</b>");
  for(const [key,label] of Object.entries({Lang:"中 / EN",Theme:L("切换主题","Switch theme"),Full:L("全屏","Fullscreen"),Help:L("帮助","Help"),Expand:L("展开检视器","Expand inspector")})) {
    const control=$("#soc"+key);
    control.title=label;control.setAttribute("aria-label",label);
  }
  if(!live)$("#socBand").innerHTML=band;
  $("#socTabs").innerHTML=tabs.map(([v,title])=>`<button data-view="${v}" aria-pressed="${view===v}">${title}</button>`).join("")+
    `<button id="collapse" title="${L("收起","Collapse")}">›</button><button id="dismiss" title="${L("关闭","Close")}">×</button>`;
  if(!live)$("#socContent").innerHTML=content;
  $("#socContent").scrollTop=0;
  const lenses={all:L("全芯片","Whole SoC"),axi:"AXI",apb:"APB",pins:L("引脚","Pins")};
  $("#socLens").innerHTML=`<div class="camera-switch">${Object.entries(lenses).map(([k,v])=>
    `<button data-lens="${k}" aria-pressed="${lens===k}" class="${lens===k?"on":""}">${v}</button>`).join("")}</div>
    <span id="zoomLevel">${level}%</span><button data-zoom="out">−</button><button data-zoom="in">+</button><button data-zoom="fit">Fit</button>`;
  $("#atlasToggle").textContent=L("模块","Modules");
  atlas.render(primaryNode());
  if(!live)paintGraph(app.classList.contains("closed")?{metric:()=>"",ids:[],edges:[]}:{metric,ids,edges});
  const terms={axi:"AXI4",apb:"APB4",irq:L("中断","IRQ"),tcm:L("TCM 旁路","TCM bypass"),control:L("控制","Control"),pin:L("引脚","Pins")};
  $("#socFoot>span").textContent=`${L("RTL 拓扑","RTL topology")} · ${Object.keys(nodes).length} ${L("节点","nodes")} · ${links.length} ${L("连接","links")}`;
  $("#socDisplay").innerHTML=`
    <button id="allWiresBtn" aria-pressed="${state.allWires}">${L("完整连线","All wires")}</button>
    <button id="socLegend" aria-expanded="${!legend.hidden}">${L("图例","Legend")}</button>`;
  legend.innerHTML=`<h3>${L("图例与显示","Legend & display")}</h3><div class="soc-key">${Object.entries(inks).map(([kind,color])=>
    `<button data-layer="${kind}" style="--ink:${color}" aria-pressed="${!hidden.has(kind)}"><i></i>${terms[kind]}</button>`).join("")}</div>
    <small>${L("点击切换连线。选中路径始终可见。","Toggle layers here. Selected paths stay visible.")}</small>
    ${live?replay.legend():""}`;
  url.searchParams.set("mode",mode);
  for(const key of ["theme","lang"])url.searchParams.delete(key);
  url.searchParams.delete("node");
  if(!live)url.searchParams.delete("scene");
  history.replaceState(null,"",url);
  if(switching){
    $(live?"#socTransport":"#socFoot").append($("#socDisplay"));
    replay.layout();
  }
  if(live){
    if(switching)return replay.enter();
    replay.stop();replay.render();
  }
}
function drawer(open,closed=false) {
  const changed=$("#socDrawer").hidden===open;
  $("#socDrawer").hidden=!open;
  $("#socExpand").hidden=open||closed;
  app.classList.toggle("shut",!open);
  app.classList.toggle("closed",closed);
  if(changed)camera.fit();
}
function choose(view) {
  Object.assign(state,{view,selected:false,query:"all"});
  if(view==="map"){state.node="sram";state.slot=null;}
  if(view==="irq")state.node="uart";
  if(view==="modules"&&!nodes[state.node])state.node="xbar";
}
function changeMode(key) {
  if(state.mode==="replay"&&key!=="replay")replay.leave();
  state.mode=key;
  choose(defaults[key]);
  drawer(true);
}
function showIP(ip) {
  changeMode("sta");
  if(ip!=="protosoc"){state.view="ip";state.ip=ip;}
}
function pick(id) {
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
  changeMode("arch");
  state.node=id;state.selected=true;
}
function popup(title,body) {
  modal.innerHTML=`<div class="drawer-heading"><h2>${title}</h2><button id="closeDialog">×</button></div>${body}`;
  $("#closeDialog").onclick=()=>modal.close();
  modal.showModal();
}
function guide() {
  const help=L("点选模块查看地址与寄存器。在地址空间、中断链路或启动流程中选择目标，沿高亮线路追踪来源与去向。",
    "Select a block for its address and registers. Choose an address, interrupt or boot step to trace the highlighted route.");
  popup("Proto-SoC",`<p>${help}</p>
    <p>${L("系统回放中，播放、拖动和逐拍操作仅限当前采集窗口。用「下一阶段」定位关键周期，或展开「事件时间轴」切换窗口。悬停在底栏进度计数上可查看原始仿真周期号。","Playback, scrubbing and single-cycle steps stay in the current capture window. Select Next phase to reach a key event or open Events to switch windows. Hover over the progress count for the original simulation cycle.")}</p>
    <p>${L("实线表示总线，红色虚线为中断，灰线为片外引脚。虚框 Downsizer 仅用于宽核。打开图例可切换各类连线，当前选中路径始终可见。","Solid lines show buses, red dashed lines carry interrupts and grey lines lead to pins. The dashed downsizer is for wide cores only. Toggle layers in the legend. Selected paths remain visible.")}</p>
    <p>${L("洋红表示综合后时序路径。独立 IP 与顶层的约束和负载不同，面积不能直接相加。负裕量表示未满足约束。","Magenta traces a post-synthesis timing path. Standalone IPs and the top have different loads and constraints. Areas are not additive. Negative slack is a timing violation.")}</p>
    <p>${L("模块延迟按 OpenSTA 报告中相邻模块边界的到达时间差计算。原始报告的精度可能影响末位。","Module delays use the difference in arrival times at successive hierarchy boundaries. OpenSTA report precision can affect the last digit.")}</p>
    <p>${L("拖拽平移，滚轮缩放。Fit 重新适配镜头。","Drag to pan and use the wheel to zoom. Fit restores the selected view.")}</p>`);
}
app.addEventListener("change",e=>{
  const key=e.target.dataset.field;
  if(!key)return;
  state[key]=e.target.value;
  render();
});
app.addEventListener("click",async e=>{
  if(e.target.closest("a"))return;
  const button=e.target.closest("button,[data-node],[data-ip]");
  if(button?.id==="atlasToggle")return atlas.toggle();
  if(button?.id==="socLegend")return flyout(legend.hidden?legend:null);
  if(!legend.contains(e.target))flyout(null);
  if(!button)return;
  const d=button.dataset;
  if(button.id==="collapse"||button.id==="socExpand")return drawer(button.id==="socExpand");
  if(button.id==="dismiss") {
    drawer(false,true);
    if(state.mode!=="replay")paintGraph({metric:()=>"",ids:[],edges:[]});
    return;
  }
  if(button.id==="socHelp")return guide();
  if(button.id==="allWiresBtn"||d.layer) {
    if(d.layer)hidden.has(d.layer)?hidden.delete(d.layer):hidden.add(d.layer);
    else state.allWires=!state.allWires;
    button.setAttribute("aria-pressed",d.layer?!hidden.has(d.layer):state.allWires);
    if(state.mode==="replay")return replay.refresh();
    paintGraph(app.classList.contains("closed")?{metric:()=>"",ids:[],edges:[]}:panel(state,timing,rules,L));
    return;
  }
  if(d.lens){
    state.lens=d.lens;
    for(const item of app.querySelectorAll("[data-lens]")){
      item.classList.toggle("on",item===button);
      item.setAttribute("aria-pressed",item===button);
    }
    return camera.fit(d.lens);
  }
  if(button.id==="socFull")return document.fullscreenElement?document.exitFullscreen():root.requestFullscreen();
  if(d.zoom)return d.zoom==="fit"?camera.fit():camera.zoom(d.zoom==="in"?1.2:1/1.2);
  if(d.raw!==undefined) {
    const path="tools/soc/protosoc.sdc";
    popup("protosoc.sdc",`<a href="${path}" download>↓ ${L("下载原文件","Download")}</a><pre></pre>`);
    try { $("#socModal pre").textContent=await read(path,false); }
    catch(err) { $("#socModal pre").textContent=err.message; }
    return;
  }
  if(button.id==="socLang"||button.id==="socTheme") {
    if(button.id==="socLang")root.lang=L("en","zh-CN");
    else root.dataset.theme=root.dataset.theme==="light"?"dark":"light";
    preferences();
  } else if(d.mode)changeMode(d.mode);
  else if(d.view)choose(d.view);
  else if(d.step!=null)state.step=Number(d.step);
  else if(d.pick){
    state.slot=["itcm","dtcm"].includes(d.pick)?d.pick:null;
    state.node=state.slot?"tcm":d.pick;
  }
  else if(d.node){drawer(true);pick(d.node);}
  else if(d.ip)showIP(d.ip);
  else if(d.sort)state.sort=d.sort;
  else if(d.rule){changeMode("sdc");state.rule=d.rule;}
  else if(d.query){changeMode("sta");state.query=d.query;}
  else if(d.module){
    drawer(true);pick(d.module);
    state.lens="all";camera.fit("all");
  }
  else return;
  render();
});
document.addEventListener("keydown",e=>{if(e.key==="Escape")flyout(null);});
graph.addEventListener("keydown",e=>{
  if(e.target.matches("[data-node]")&&["Enter"," "].includes(e.key)){
    e.preventDefault();drawer(true);pick(e.target.dataset.node);render();
  }
});
async function read(path,json=true) {
  const response=await fetch(path);
  if(!response.ok)throw Error(path+" · HTTP "+response.status);
  return json?response.json():response.text();
}
async function start() {
  const [report,constraints,delays]=await Promise.all([read("data/proto-soc/timing.json"),read("data/proto-soc/sdc-rules.json"),read("reports/proto-soc-delay.tsv?v=soc-b1",false)]);
  timing=report;rules=constraints;
  state.delays=new Map(delays.trim().split("\n").map(line=>{
    const [hash,...spans]=line.trim().split("\t");
    return [hash,spans];
  }));
  preferences();
  camera=mountCamera(graph,scene,zoomLabel);
  atlas=mountAtlas(app,camera,L);
  replay=mountReplay({app,L,read,paintGraph,camera,state,url,
    showLive(){drawer(true);choose("live");render();}
  });
  if(url.searchParams.get("node")==="core"&&state.mode==="arch")pick("core");
  await render();camera.fit();
  app.dataset.ready="true";
  const boot=$("#boot");
  await boot.animate([{opacity:1},{opacity:0}],{duration:matchMedia("(prefers-reduced-motion: reduce)").matches?0:160}).finished;
  boot.remove();
}
start().catch(error=>window.showSocBootError(error.message));
