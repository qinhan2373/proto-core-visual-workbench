import {nodes,regions,links} from "./soc-map.js?v=soc-a1";

export const inks={axi:"var(--bus)",apb:"var(--wire-writeback)",irq:"var(--bad)",tcm:"var(--active)",control:"var(--stall)",pin:"var(--muted)"};
const tones={master:inks.axi,fabric:"var(--wire-valid)",memory:inks.tcm,island:inks.apb,pins:inks.pin};
const text=(x,y,value,cls="")=>`<text x="${x}" y="${y}" class="${cls}">${value}</text>`;
const rect=(x,y,w,h,cls)=>`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="6" class="${cls}"/>`;

function symbol(n,tag,L) {
  const {x,y,w,h,id,group,title,sub}=n,c=w/2;
  const inside=(v,i)=>rect(13,76+i*67,w-26,49,"unit")+text(c,97+i*67,v[0],"label")+text(c,114+i*67,v[1],"detail");
  let body;
  if(id==="xbar") {
    body=text(c,32,title,"title")+text(c,54,sub,"detail")+
      [["BASE / MASK",L("地址译码","Address decode")],["Round-Robin",L("同目标仲裁","Per-target grant")],
       ["Read / Write",L("读重叠 · 写串行","Overlap / serialize")],["DECERR",L("未映射地址","Unmapped access")]].map(inside).join("");
  } else if(id==="core") {
    body=text(c,29,title,"title")+text(c,49,sub+" · M0","detail")+
      rect(12,60,w-24,44,"unit")+text(c,78,"4 KiB I/D-Cache","label")+text(c,95,"4 SRAM · Tag + Data","detail")+
      text(c,123,"ITCM / DTCM · 64 B","detail")+
      `<a href="pipeline.html?arch=single">${text(c,150,L("打开流水线 ↗","Open pipeline ↗"),"jump")}</a>`;
  } else {
    const mid=h/2-(tag?3:0);
    body=text(c,mid-4,title,"title")+text(c,mid+15,id==="down"?L("宽核适配 · 64/128 → 32",sub):
      id==="sram"?sub+" · 1 SRAM":id==="nor"?"XIP "+sub:sub,"detail");
  }
  if(tag) body+=rect(c-55,h-5,110,16,"metric")+text(c,h+7,tag,"number");
  return `<g class="device ${group}" transform="translate(${x} ${y})" style="--tone:${tones[group]}" data-node="${id}" tabindex="0" role="button" aria-label="${title}">
    <title>${title} · ${n.instance??sub}</title>${rect(0,0,w,h,"outline")}${body}</g>`;
}

export function drawing({ids,edges,metric,hidden,L,sta}) {
  const focus=new Set(ids),active=new Set(edges.map(e=>e.id));
  const groups=regions.map(([id,x,w,title])=>`<g style="--tone:${tones[id]}">${rect(x,54,w,572,"zone")}${text(x+w/2,81,title.toUpperCase(),"region")}</g>`).join("");
  function line(w) {
    const hot=active.has(w.id),ink=hot&&sta?"var(--soc-sta)":inks[w.kind];
    const pts=w.points.map(p=>p.join(",")).join(" ");
    const arrow=w.kind==="irq"?' marker-end="url(#irqArrow)"':"";
    // Align dash patterns along the shared IRQ spine at the PLIC end.
    const phase=w.kind==="irq"&&w.b==="plic"?-(w.points[0][1]+38):0;
    return `<g class="trace ${w.kind}${hot?" hot":focus.size?" faint":""}" data-link="${w.id}" style="--ink:${ink};stroke-dashoffset:${phase}">
      <polyline points="${pts}"${arrow}/></g>`;
  }
  const wires=links.filter(w=>!hidden.has(w.kind)||active.has(w.id))
    .sort((a,b)=>Number(active.has(a.id))-Number(active.has(b.id))).map(line).join("");
  function note(kind,match,x,y,caption) {
    const lit=edges.some(w=>w.kind===kind&&match(w));
    if(hidden.has(kind)&&!lit)return "";
    const style=lit&&sta?"sta":focus.size&&!lit?"dimmed":kind;
    return text(x,y,caption,"wire-note "+style);
  }
  const legend=note("irq",w=>w.a==="clint",392,14,"CLINT · timer / software")+
    note("irq",w=>w.a==="plic",392,34,"PLIC · external")+note("irq",w=>w.b==="plic",964,39,"IRQ 1–6");
  const labels=[["core",282,204],["dma",282,387],["clint",534,128],["plic",534,200],["sram",534,272],
    ["rom",534,380],["nor",560,452],["sdram",558,524],["tcm",554,596]].map(([id,x,y])=>
      note("axi",w=>w.a===id||w.b===id,x,y,nodes[id].port??(id==="core"?"M0":"M1"))).join("");
  return `<defs><marker id="irqArrow" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto" markerUnits="userSpaceOnUse"><path d="M0 0L6 3L0 6Z" fill="${inks.irq}"/></marker></defs>
    ${groups}${rect(2,696,1154,84,"terminal-zone")}${wires}${legend}${labels}
    ${note("apb",()=>true,681,325,"APB4 · 0x1000_0000")}
    ${note("tcm",()=>true,396,646,"TCM · ext_*")}
    ${text(124,702,"EXTERNAL PINS","wire-note")}
    ${Object.values(nodes).map(n=>symbol(n,metric(n),L)).join("")}`;
}

const frames={all:[-10,-6,1180,800],masters:[-10,0,562,650],memory:[300,40,870,754],apb:[790,41,370,610]};
export function mountCamera(svg,scene,onZoom) {
  let x=0,y=0,k=1,preset="all",drag;
  const paint=()=>{
    scene.setAttribute("transform",`translate(${x} ${y}) scale(${k})`);
    onZoom(Math.round(100*k));
  };
  function fit(name=preset) {
    preset=name;
    const [l,t,w,h]=frames[name];
    k=Math.min((svg.clientWidth-20)/w,(svg.clientHeight-12)/h);
    x=(svg.clientWidth-k*w)/2-k*l;
    y=(svg.clientHeight-k*h)/2-k*t;
    paint();
  }
  function zoom(factor,left=svg.clientWidth/2,top=svg.clientHeight/2) {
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
  return {fit,zoom};
}
