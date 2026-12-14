import {nodes,regions,links,slots} from "./soc-map.js?v=soc-b1";

export const inks={axi:"var(--bus)",apb:"var(--wire-writeback)",irq:"var(--bad)",tcm:"var(--active)",control:"var(--stall)",pin:"var(--muted)"};
const text=(x,y,value,cls="")=>`<text x="${x}" y="${y}" class="${cls}">${value}</text>`;
const rect=(x,y,w,h,cls,r=6)=>`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" class="${cls}"/>`;
const roles={core:"frontend",dma:"frontend",xbar:"compute",bridge:"compute",down:"compute",
  reset:"control",clint:"control",plic:"control"};

function terminal(x,y,code,hot) {
  const w=code.length*7+10;
  return `<g class="pipeline-terminal${hot?" lit":""}">${rect(x-w/2,y-8,w,16,"pad",3)}${text(x,y+3.5,code)}</g>`;
}
function symbol(n,tag,L,active) {
  const {x,y,w,h,id,group,title,sub}=n,c=w/2,m=h/2-(tag&&h<=54?3:0);
  const pins=group==="pins";
  const cut=id==="bridge"?`M0 0H${w-12}L${w} 10V${h-12}L0 ${h}Z`:
    `M0 8L11 0H${w-11}L${w} 8V${h-8}L${w-11} ${h}H11L0 ${h-8}Z`;
  const shell=cls=>pins||id==="down"?rect(0,0,w,h,cls,4):`<path class="${cls}" d="${cut}"/>`;
  const caption=(v,yy)=>text(c,yy,v,"detail");
  let body=text(c,m-3,title,"title")+caption(sub,m+15),pads="";
  if(id==="core"){
    body=text(c,34,title,"title")+caption("Single-Issue · 4 KiB Cache · 4 SRAM",56)+
      `<a href="pipeline.html?arch=single">${text(c,84,L("打开流水线 ↗","Open pipeline ↗"),"jump")}</a>`;
    pads=terminal(31,0,"RST",active.has("reset-core"))+terminal(w-40,0,"IRQ",active.has("plic-core")||active.has("clint-core"))+
      terminal(w-12,85,"TCM",active.has("tcm-core"));
  } else if(id==="xbar"){
    body=text(c,m-16,title,"title")+caption(sub,m+7)+caption("RR / DECERR",m+26);
  } else if(id==="bridge"){
    body=text(c,m-10,title,"title")+caption("Bridge",m+8)+caption(sub,m+25);
  } else if(id==="nor"||id==="sdram"){
    body=text(c,m-13,title,"title")+caption(n.ip,m+7)+caption((id==="nor"?"XIP ":"")+sub,m+25);
  } else if(id==="sram")body=text(c,m-3,title,"title")+caption(sub+" · 1 SRAM",m+15);
  else if(id==="down")body=text(c,m-3,title,"title")+caption(L("宽核 · 64/128 → 32",sub),m+14);
  if(id==="nor"||id==="dma")pads=terminal(c,0,id==="nor"?"APB +0x1000":"APB +0xe000",active.has(id+"ctl-"+id));
  if(n.irq)pads=terminal(w-21,0,"IRQ"+n.irq,active.has(id+"-plic"));
  if(id==="plic")pads=terminal(w-23,0,"IRQ",slots.some(([key])=>active.has(key+"-plic")));
  if(id==="tcm"||id==="reset")pads=terminal(32,0,id==="reset"?"RST":"TCM",active.has(id+"-core"));
  if(tag)body+=rect(c-51,h-7,102,14,"metric",3)+text(c,h+4,tag,"number");
  return `<g class="device ${pins?"interface":"symbol-node"} ${group}" data-module-role="${roles[id]??"memory"}"
    transform="translate(${x} ${y})" data-node="${id}" tabindex="0" role="button" aria-label="${title}">
    <title>${title} · ${n.instance??sub}</title>${shell("halo")}${shell("outline box")}${body}${pads}</g>`;
}

// Cut the lower-priority stroke at true crossings. Common trunks and T-junctions stay solid.
function tracePath(w,wires,active) {
  const rank=e=>(active.has(e.id)?10:0)+({axi:6,apb:5,irq:4,pin:3,tcm:2,control:1})[e.kind];
  let path="M"+w.points[0];
  for(let i=1;i<w.points.length;i++){
    const a=w.points[i-1],b=w.points[i],axis=a[0]===b[0]?1:0,across=1-axis;
    const sign=Math.sign(b[axis]-a[axis]),length=Math.abs(b[axis]-a[axis]),cuts=new Set();
    for(const other of wires){
      if(other===w||rank(w)>rank(other)||rank(w)===rank(other)&&w.id>other.id)continue;
      for(let j=1;j<other.points.length;j++){
        const u=other.points[j-1],v=other.points[j];
        if(u[axis]!==v[axis]||(u[across]-a[across])*(v[across]-a[across])>=0)continue;
        const offset=sign*(u[axis]-a[axis]);
        if(offset>3&&offset<length-3)cuts.add(offset);
      }
    }
    const point=d=>axis?[a[0],a[1]+d*sign]:[a[0]+d*sign,a[1]];
    for(const d of [...cuts].sort((x,y)=>x-y))path+="L"+point(d-3.6)+"M"+point(d+3.6);
    path+="L"+b;
  }
  return path;
}

export function drawing({ids,edges,metric,captions,reverse:returns,hidden,L,sta,allWires}) {
  const active=new Set(edges.map(e=>e.id)),focused=!!captions||ids.length>0;
  const groups=regions.map(([kind,x,y,w,h,zh,en])=>
    `<g style="--tone:${inks[kind]}">${rect(x,y,w,h,"zone",9)}${text(x+(kind==="axi"?15:25),y+24,L(zh,en),"region")}</g>`).join("");
  const shown=links.filter(w=>active.has(w.id)||(!hidden.has(w.kind)&&(allWires||!w.folded)));
  const arrow=(kind,ink)=>`<marker id="arrow-${kind}" markerWidth="9" markerHeight="9" refX="8.5" refY="4.5"
    orient="auto" markerUnits="userSpaceOnUse"><path d="M0 0L9 4.5L0 9Z" fill="${ink}"/></marker>`;
  const defs=Object.entries({...inks,sta:"var(--soc-sta)",faint:"var(--line-dark)"}).map(a=>arrow(...a)).join("");
  const wires=shown.toSorted((a,b)=>Number(active.has(a.id))-Number(active.has(b.id))).map(w=>{
    const hot=active.has(w.id),faint=focused&&!hot;
    const kind=faint?"faint":hot&&sta?"sta":w.kind;
    const ink=kind==="sta"?"var(--soc-sta)":inks[w.kind];
    const marker=w.kind!=="pin"?`marker-end="url(#arrow-${kind})"`:"";
    const reverse=sta&&hot&&ids.indexOf(w.b)<ids.indexOf(w.a)||returns?.has(w.id);
    const path=tracePath(reverse?{...w,points:w.points.toReversed()}:w,shown,active);
    // Align the six IRQ dashes at the PLIC end of the shared spine.
    const phase=w.kind==="irq"&&w.b==="plic"?
      -(Math.abs(w.points[1][1]-w.points[0][1])+Math.abs(w.points[1][0]-w.points[2][0])):0;
    return `<g class="trace ${w.kind}${hot?" hot":faint?" faint":""}" data-link="${w.id}" style="--ink:${ink};stroke-dashoffset:${phase}">
      <path d="${path}" ${marker}/></g>`;
  }).join("");
  const apb=shown.filter(w=>w.kind==="apb");
  const reach=Math.max(...apb.filter(w=>active.has(w.id)).map(w=>w.points[1][0]));
  const dots=apb.slice(0,-1).map(w=>{
    const [x,y]=w.points[1];
    const color=focused&&x>reach?"var(--line-dark)":sta&&x<=reach?"var(--soc-sta)":inks.apb;
    return `<circle cx="${x}" cy="${y}" r="4" fill="${color}"/>`;
  }).join("");
  const notes=shown.filter(w=>w.kind==="axi").map(w=>{
    const fromMaster=w.b==="xbar",n=nodes[fromMaster?w.a:w.b];
    const label=fromMaster?(w.a==="core"?"M0":"M1"):n.port;
    const hot=active.has(w.id);
    return text(fromMaster?312:532,w.points[0][1]-5,label,"wire-note "+(hot&&sta?"sta":focused&&!hot?"dimmed":"axi"));
  }).join("");
  // Dedicated open lanes on this fixed sheet, away from the terminals and pins.
  const chips=(captions??[]).map(({x,y,kind,label})=>{
    const width=label.length*8.5+17;
    return `<g class="soc-packet" style="--ink:${inks[kind]}" transform="translate(${x} ${y})">
      ${rect(-width/2,-12,width,24,"packet-face",6)}${text(0,4.5,label.replaceAll("&","&amp;").replaceAll("<","&lt;"),"packet-text")}</g>`;
  }).join("");
  return `<defs>${defs}</defs>${groups}${wires}${dots}${notes}
    ${text(243,524,"0x1000_0000 · 16 × 4 KiB","island-label")}
    ${Object.values(nodes).map(n=>symbol(n,metric(n),L,active)).join("")}${chips}`;
}

const frames={all:[0,0,1246,825],axi:[0,0,1246,489],apb:[0,491,1118,199],pins:[0,575,1246,250]};
export function mountCamera(svg,scene,onZoom) {
  let x=0,y=0,k=1,preset="all",drag;
  const app=svg.closest("#app");
  function space(){
    const css=getComputedStyle(app);
    const left=parseFloat(css.getPropertyValue("--atlas-rail"))+12;
    const right=parseFloat(css.getPropertyValue("--reserve"))+12;
    const bottom=parseFloat(css.getPropertyValue("--transport"))+48;
    // Narrow screens use overlay drawers. Never fit into a negative rectangle.
    const overlay=svg.clientWidth-left-right<220;
    return {l:overlay?8:left,t:48,w:svg.clientWidth-(overlay?16:left+right),h:Math.max(100,svg.clientHeight-48-bottom)};
  }
  const paint=()=>{
    scene.setAttribute("transform",`translate(${x} ${y}) scale(${k})`);
    const {l,t,w,h}=space();
    onZoom(Math.round(100*k),{x:(l-x)/k,y:(t-y)/k,width:w/k,height:h/k});
  };
  function center(cx,cy){
    const {l,t,w,h}=space();
    x=l+w/2-cx*k;y=t+h/2-cy*k;paint();
  }
  function fit(name=preset) {
    preset=name;
    const [l,t,w,h]=frames[name],area=space();
    k=Math.min(area.w/w,area.h/h);
    center(l+w/2,t+h/2);
  }
  function zoom(factor,left,top) {
    const {l,t,w,h}=space();
    left??=l+w/2;top??=t+h/2;
    const next=Math.min(5,Math.max(.15,k*factor));
    x=left+(x-left)*next/k;y=top+(y-top)*next/k;k=next;paint();
  }
  svg.addEventListener("wheel",e=>{
    e.preventDefault();
    const bounds=svg.getBoundingClientRect();
    zoom(Math.exp(-e.deltaY*.0014),e.clientX-bounds.x,e.clientY-bounds.y);
  },{passive:false});
  svg.addEventListener("pointerdown",e=>{
    if(e.button || e.target.closest("[data-node]")) return;
    svg.setPointerCapture(e.pointerId);
    drag={dx:e.clientX-x,dy:e.clientY-y};
  });
  svg.addEventListener("pointermove",e=>{
    if(!drag)return;
    x=e.clientX-drag.dx;y=e.clientY-drag.dy;paint();
  });
  svg.addEventListener("lostpointercapture",()=>{drag=null;});
  new ResizeObserver(()=>fit()).observe(svg);
  return {fit,zoom,center};
}
