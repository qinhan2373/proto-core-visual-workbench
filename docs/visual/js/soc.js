import {nodes,links,ruleNodes,aliases} from "./soc-map.js?v=soc-a1";
import {drawing,mountCamera,inks} from "./soc-drawing.js?v=soc-a1";
import {panel} from "./soc-panels.js?v=soc-a1";

const $=selector=>document.querySelector(selector);
const root=document.documentElement, app=$("#app"), modal=$("#socModal");
const url=new URL(location.href);
const L=(zh,en)=>root.lang==="en"?en:zh;
const initial=url.searchParams.get("mode");
const defaults={arch:"modules",sta:"top",sdc:"rules"};
const mode=Object.hasOwn(defaults,initial)?initial:"arch";
const state={mode,view:defaults[mode],node:"xbar",step:0,rule:"sdram_in",mhz:"40",corner:"ss",check:"setup",
  ip:"axi_xbar",query:"all",sort:"area",lens:"all",selected:false};
const hidden=new Set();
const scene=$("#socScene"),graph=$("#socGraph");
let camera,timing,rules,level=100;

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
function zoomLabel(percent) {
  level=percent;
  if($("#zoomLevel"))$("#zoomLevel").textContent=percent+"%";
}
function render() {
  const {mode,view,node,lens}=state;
  const {tabs,band,content,metric,ids,edges}=panel(state,timing,rules,L);
  app.dataset.mode=mode;
  const modes={arch:L("架构学习","Architecture"),sta:L("外设时序","Peripherals & STA"),sdc:L("SDC 约束","SDC Rules")};
  $(".mode-switch").innerHTML=Object.entries(modes).map(([key,title])=>
    `<button class="mode-button ${mode===key?"on":""}" data-mode="${key}" aria-pressed="${mode===key}">${title}</button>`).join("");
  $(".back-link").title=L("返回首页","Back to Visual Lab");
  $("#socTheme").textContent=root.dataset.theme==="dark"?"☀":"☾";
  $("#socLang").innerHTML=L("<b>中</b> / EN","中 / <b>EN</b>");
  for(const [key,label] of Object.entries({Lang:"中 / EN",Theme:L("切换主题","Switch theme"),Full:L("全屏","Fullscreen"),Help:L("帮助","Help"),Expand:L("展开检视器","Expand inspector")})) {
    const control=$("#soc"+key);
    control.title=label;control.setAttribute("aria-label",label);
  }
  $("#socBand").innerHTML=band;
  $("#socTabs").innerHTML=tabs.map(([v,title])=>`<button data-view="${v}" aria-pressed="${view===v}">${title}</button>`).join("")+
    `<button id="collapse" title="${L("收起","Collapse")}">›</button>`;
  $("#socContent").innerHTML=content;
  $("#socContent").scrollTop=0;
  const lenses={all:L("全芯片","Whole SoC"),masters:L("主控与 AXI","Masters & AXI"),memory:L("存储与 I/O","Memory & I/O"),apb:L("APB 外设岛","APB Island")};
  $("#socLens").innerHTML=`<select data-field="lens" aria-label="View">${Object.entries(lenses).map(([k,v])=>
    `<option value="${k}" ${lens===k?"selected":""}>${v}</option>`).join("")}</select>
    <button data-zoom="out">−</button><span id="zoomLevel">${level}%</span><button data-zoom="in">+</button><button data-zoom="fit">Fit</button>`;
  scene.innerHTML=drawing({metric,ids,edges,hidden,L,sta:mode==="sta"});
  for(const device of scene.querySelectorAll("[data-node]")){
    const id=device.dataset.node;
    device.classList.toggle("muted-out",!!ids.length&&!ids.includes(id));
    device.classList.toggle("lit",ids.includes(id));
    device.classList.toggle("primary",mode==="arch"&&(view==="modules"||view==="map"||view==="irq")&&id===node);
  }
  const terms={axi:"AXI4",apb:"APB4",irq:L("中断","IRQ"),tcm:L("TCM 旁路","TCM bypass"),control:L("控制","Control"),pin:L("引脚","Pins")};
  $("#socFoot").innerHTML=`<span>${L("RTL 拓扑","RTL topology")} · ${Object.keys(nodes).length} ${L("节点","nodes")} · ${links.length} ${L("连接","links")}</span>
    <small>${L("拖动画布平移 · 滚轮缩放","Drag to pan · Scroll to zoom")}</small><div class="soc-key">${Object.entries(inks).map(([kind,color])=>
      `<button data-layer="${kind}" style="--ink:${color}" aria-pressed="${!hidden.has(kind)}"><i></i>${terms[kind]}</button>`).join("")}</div>
    <button id="socLegend">${L("图例","Legend")} ⌃</button>`;
  url.searchParams.set("mode",mode);
  for(const key of ["theme","lang"])url.searchParams.delete(key);
  url.searchParams.delete("node");
  history.replaceState(null,"",url);
}
function drawer(open) {
  $("#socDrawer").hidden=!open;
  $("#socExpand").hidden=open;
  app.classList.toggle("shut",!open);
}
function choose(view) {
  Object.assign(state,{view,selected:false,query:"all"});
  if(view==="map"){state.node="sram";state.slot=null;}
  if(view==="irq")state.node="uart";
  if(view==="modules"&&!nodes[state.node])state.node="xbar";
}
function changeMode(key) {
  state.mode=key;
  choose(defaults[key]);
  drawer(true);
}
function showIP(ip) {
  changeMode("sta");
  if(ip!=="protosoc"){state.view="ip";state.ip=ip;}
}
function pick(id) {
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
function guide(legend) {
  const help=L("点选模块查看地址与寄存器。在地址空间、中断链路或启动流程中选择目标，沿高亮线路追踪来源与去向。",
    "Select a block for its address and registers. Choose an address, interrupt or boot step to trace the highlighted route.");
  popup(legend?L("图例与显示","Legend & display"):"Proto-SoC",`<p>${help}</p>
    <p>${L("实线表示总线，红色虚线为中断，灰线为片外引脚。虚框 Downsizer 仅用于宽核。点击底栏色标开关相应连线，当前选中路径始终可见。","Solid lines show buses, red dashed lines carry interrupts and grey lines lead to pins. The dashed downsizer is for wide cores only. Toggle layers in the footer. Selected paths remain visible.")}</p>
    <p>${L("洋红表示综合后时序路径。独立 IP 与顶层的约束和负载不同，面积不能直接相加。负裕量表示未满足约束。","Magenta traces a post-synthesis timing path. Standalone IPs and the top have different loads and constraints. Areas are not additive. Negative slack is a timing violation.")}</p>
    <p>${L("拖拽平移，滚轮缩放。Fit 重新适配镜头。","Drag to pan and use the wheel to zoom. Fit restores the selected view.")}</p>`);
}
app.addEventListener("change",e=>{
  const key=e.target.dataset.field;
  if(!key)return;
  state[key]=e.target.value;
  if(key==="lens")camera.fit(state.lens);
  else render();
});
app.addEventListener("click",async e=>{
  if(e.target.closest("a"))return;
  const button=e.target.closest("button,[data-node],[data-ip]");
  if(!button)return;
  const d=button.dataset;
  if(button.id==="collapse"||button.id==="socExpand")return drawer(button.id==="socExpand");
  if(button.id==="socHelp"||button.id==="socLegend")return guide(button.id==="socLegend");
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
  else if(d.layer)hidden.has(d.layer)?hidden.delete(d.layer):hidden.add(d.layer);
  else return;
  render();
});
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
  [timing,rules]=await Promise.all(["timing","sdc-rules"].map(name=>read("data/proto-soc/"+name+".json")));
  preferences();
  camera=mountCamera(graph,scene,zoomLabel);
  if(url.searchParams.get("node")==="core")pick("core");
  render();camera.fit();
  app.dataset.ready="true";
  const boot=$("#boot");
  await boot.animate([{opacity:1},{opacity:0}],{duration:matchMedia("(prefers-reduced-motion: reduce)").matches?0:160}).finished;
  boot.remove();
}
start().catch(error=>window.showSocBootError(error.message));
