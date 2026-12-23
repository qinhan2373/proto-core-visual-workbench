import {nodes,regions} from "./soc-map.js?v=soc-sta-5";
import {resolveLookup,lookupLabel} from "./soc-lessons.js?v=soc-address-a2";

const entries={
  core:["CPU","处理器 核心"],dma:["DMA","直接存储器访问 搬运"],reset:["RST","复位同步"],
  xbar:["XBR","交叉开关 总线"],bridge:["APB","APB Bridge 协议桥"],down:["DW","降宽器"],
  clint:["CLN","本地中断 定时器 软件"],plic:["PLC","平台外部中断控制器"],
  sram:["SRM","片上静态存储器"],nor:["NOR","闪存控制器"],sdram:["SDR","内存控制器"],
  tcm:["TCM","紧耦合存储器"],rom:["ROM","启动只读存储器"],
  uart:["URT","串口"],norctl:["FLS","闪存寄存器"],gpio:["GIO","通用输入输出"],
  spi:["SPI","串行外设接口"],i2c:["I2C","两线总线"],dmactl:["DMC","搬运控制"],sys:["SYS","系统控制"],
  clock:["CLK","时钟复位"],straps:["BTV","启动向量"],serial:["TXD","串口引脚"],flash:["XIP","片外闪存"],
  pads:["LED","通用引脚 数码管"],sd:["SD","存储卡"],twi:["SDA","两线引脚"],mem:["RAM","外部内存"],dramio:["DQ","内存引脚"]
};
const norm=s=>s.toLowerCase().replace(/[ _-]/g,"");
// List sections mix reset with masters and interrupt controllers with memory.
const groupRoles={master:"frontend",fabric:"compute",memory:"memory",island:"peripheral",pins:"neutral"};
const badgeRole=n=>["reset","clint","plic"].includes(n.id)?"control":groupRoles[n.group];

export function mountAtlas(app,camera,L,getConfig){
  const $=s=>app.querySelector(s), map=$("#atlasMap"),list=$(".atlas-modules"),search=$("#atlasSearch");
  const boxes=Object.values(nodes);
  const rect=(x,y,w,h,cls,id)=>`<rect x="${x}" y="${y}" width="${w}" height="${h}" class="${cls}"${id?` data-map-node="${id}"`:""}/>`;
  map.innerHTML=regions.map(([,x,y,w,h])=>rect(x,y,w,h,"map-region")).join("")+
    boxes.map(n=>rect(n.x,n.y,n.w,n.h,n.group==="memory"?"map-memory":"map-core",n.id)).join("")+
    '<rect class="map-viewport" vector-effect="non-scaling-stroke"/>';
  map.addEventListener("click",e=>{
    const p=new DOMPoint(e.clientX,e.clientY).matrixTransform(map.getScreenCTM().inverse());
    camera.center(p.x,p.y);
  });
  const markers=map.querySelectorAll("[data-map-node]");
  let selected=null,previewId=null,keyboard=false,match=null;
  function preview(id,key=false){
    const next=id===selected?null:id??null;
    if(next===previewId&&key===keyboard)return;
    previewId=next;
    keyboard=key;
    app.classList.toggle("atlas-key-preview",keyboard&&!!next);
    app.querySelectorAll("#socGraph .device").forEach(el=>el.classList.toggle("preview",el.dataset.node===next));
    markers.forEach(el=>el.classList.toggle("map-preview",el.dataset.mapNode===next));
  }
  for(const area of [list,$("#socGraph")]){
    const locate=e=>preview(area===list?e.target.closest("[data-module]")?.dataset.module:e.target.closest("[data-node]")?.dataset.node,
      e.type==="focusin"&&e.target.matches(":focus-visible"));
    area.addEventListener("pointerover",locate);
    area.addEventListener("pointerleave",()=>preview(null));
    area.addEventListener("focusin",locate);
    area.addEventListener("focusout",()=>preview(null));
  }
  function render(id=selected){
    preview(null);
    selected=id;
    markers.forEach(el=>el.classList.toggle("map-selected",el.dataset.mapNode===id));
    $(".atlas-rail h2").innerHTML=L("模块","Modules")+`<span>${boxes.length} ${L("个模块与引脚组","blocks & I/O groups")}</span>`;
    search.placeholder=L("模块、地址、IRQ…","Name, address, IRQ…");
    search.setAttribute("aria-label",search.placeholder);
    $(".atlas-map-wrap span").textContent=L("全图导航","OVERVIEW");
    const groups={master:L("主控与复位","Masters & reset"),fabric:L("互连","Interconnect"),
      memory:L("中断与存储","Interrupts & memory"),island:"APB4",pins:L("片外引脚","Pins")};
    const q=norm(search.value);
    match=resolveLookup(search.value);
    const hint=match&&lookupLabel(match,getConfig(),L);
    list.innerHTML=Object.entries(groups).map(([key,title])=>{
      const items=boxes.filter(n=>n.group===key&&(match?n.id===match.id:
        norm([n.id,n.sub,n.title,n.ip,n.instance,n.base&&"0x"+n.base,...entries[n.id]].join(" ")).includes(q)));
      if(!items.length)return "";
      return `<section><h3>${title}</h3>${items.map(n=>`<button class="atlas-module${n.id===id?" selected":""}${match?" resolved":""}"
        data-module="${n.id}" data-module-role="${badgeRole(n)}" title="${n.instance??n.sub}"><i>${entries[n.id][0]}</i><span><strong>${n.title}</strong>
        <small>${hint??(n.base?"0x"+n.base:n.sub)}</small></span></button>`).join("")}</section>`;
    }).join("")||`<p id="atlasEmpty">${hint??L("没有匹配的模块。","No matching modules.")}</p>`;
  }
  search.addEventListener("input",()=>render());
  function revealSelected(id){
    if(id!==selected||search.value.trim()||app.classList.contains("atlas-collapsed"))return;
    const row=list.querySelector(".atlas-module.selected");
    if(!row||!list.clientHeight)return;
    // Keep the scroll local to the list and leave visible rows in place.
    const bounds=list.getBoundingClientRect(),r=row.getBoundingClientRect();
    if(r.top<bounds.top)list.scrollTop-=Math.ceil(bounds.top-r.top);
    else if(r.bottom>bounds.bottom)list.scrollTop+=Math.ceil(r.bottom-bounds.bottom);
  }
  search.addEventListener("keydown",e=>{
    if(e.key!=="Enter"||e.isComposing)return;
    const results=list.querySelectorAll("[data-module]");
    if(results.length===1){e.preventDefault();results[0].click();}
  });
  function viewport(pct,box){
    $(".atlas-map-wrap small").textContent=pct+"%";
    const r=map.querySelector(".map-viewport");
    for(const [k,v] of Object.entries(box))r.setAttribute(k,v);
    // Fit may include whitespace outside the chip bounds.
    map.setAttribute("viewBox",[-8+Math.min(0,box.x),-8+Math.min(0,box.y),
      Math.max(1246,box.x+box.width)-Math.min(0,box.x)+16,
      Math.max(851,box.y+box.height)-Math.min(0,box.y)+16].join(" "));
  }
  return {render,viewport,revealSelected,get match(){return match;},get previewId(){return previewId;},toggle(){
    const closed=app.classList.toggle("atlas-collapsed");
    $("#atlasToggle").setAttribute("aria-expanded",!closed);
    preview(null);camera.layout();
  }};
}
