import {textWidth,fontRevision} from "./svg-metrics.js?v=svg-perf-1";
import {wireEndpoint,nodes,regions,links,slots,timingSegments} from "./soc-map.js?v=soc-sta-5";

export const inks={axi:"var(--bus)",apb:"var(--wire-writeback)",irq:"var(--bad)",tcm:"var(--active)",control:"var(--stall)",pin:"var(--muted)"};
const text=(x,y,value,cls="")=>`<text x="${x}" y="${y}" class="${cls}">${value}</text>`;
const rect=(x,y,w,h,cls,r=6)=>`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" class="${cls}"/>`;
const roles={core:"frontend",dma:"frontend",xbar:"compute",bridge:"compute",down:"compute",
  reset:"control",clint:"control",plic:"control"};

function terminal(x,y,code,hot) {
  const w=code.length*7+10;
  return `<g class="pipeline-terminal${hot?" lit":""}">${rect(x-w/2,y-8,w,16,"pad",3)}${text(x,y+3.5,code)}</g>`;
}
// Stay inside the lower left contour, away from the selection mark and IRQ pads.
function handshakeCorner({id,group,w,h}){
  if(id==="bridge")return `M7 ${h-20}V${h-8}l17 ${-17*12/w}`;
  // The compact peripheral title can occupy the full width at Fit.
  if(group==="island")return `M8 ${h-10}l6 4H25`;
  return `M7 ${h-19}V${h-11}l6 4H24`;
}

// Seven segments, ordered clockwise from the top, then the middle bar.
const digitMasks=[0x3f,0x06,0x5b,0x4f,0x66,0x6d,0x7d,0x07,0x7f,0x6f,0x77,0x7c,0x39,0x5e,0x79,0x71];
const bars=["M2 0h6","M10 2v5","M10 11v5","M8 18H2","M0 16v-5","M0 7V2","M2 9h6"];
function gpioDisplay({leds,digits,pressed}){
  const lamps=Array.from({length:16},(_,i)=>
    `<circle cx="${12+i*6}" cy="30" r="2.1" class="pin-led${leds&(1<<(15-i))?" on":""}"/>`).join("");
  const display=[...digits].map((d,i)=>{
    const mask=digitMasks[parseInt(d,16)];
    return `<path transform="translate(${13+i*15} 47)" d="${bars.filter((_,j)=>mask&(1<<j)).join("")}"/>`;
  }).join("");
  return rect(6,23,102,14,"pin-board",4)+lamps+rect(6,41,69,30,"pin-screen",4)+
    `<g class="pin-digits" aria-label="${digits}">${display}</g>`+
    rect(79,41,29,30,pressed?"pin-button pressed":"pin-button",5)+text(93.5,60,"BTN","pin-btn-label");
}

function pinWidget(widget){
  const {lamp,on,note,tracks,badge,status,warn}=widget;
  let svg="";
  if(lamp)svg+=text(lamp==="TXD"?83:90,16,lamp,"pin-label")+`<circle class="pin-led${on?" on":""}" cx="105" cy="12" r="3"/>`;
  if(note)svg+=text(78,16,note,"pin-label");
  if(widget.digits)svg+=gpioDisplay(widget);
  else if(widget.console!=null)
    svg+=rect(6,23,102,30,"pin-screen",4)+text(12,44,"&gt; "+widget.console+"_","pin-console");
  else if(badge)svg+=rect(6,23,102,30,"pin-command "+badge,5)+text(57,44,badge,"pin-command-label");
  else {
    svg+=rect(6,22,102,33,"pin-screen",4);
    tracks.forEach(({label,values},i)=>{
      let path="";
      values.forEach((high,j)=>{
        if(high==null)return;
        const start=values[j-1]==null?"M"+(104-4*(values.length-j))+" ":"V";
        path+=start+(26+16*i+(high?0:9))+"h4";
      });
      svg+=text(23,35+i*16,label,"pin-axis")+`<path class="pin-wave" d="${path}"/>`;
    });
  }
  if(warn)svg+=rect(6,57,102,17,"pin-alert",4);
  if(status)svg+=text(57,70,status,"pin-status");
  return `<g class="pin-widget">${svg}</g>`;
}

function symbol(n,tag,L,active,downCaption,handshake,drilldown,wide,widget,fabric="",halos) {
  const {x,y,w,h,id,group,title,sub}=n,c=w/2,m=h/2-(tag&&h<=54?3:0);
  const pins=group==="pins";
  const cut=id==="bridge"?`M0 0H${w-12}L${w} 10V${h-12}L0 ${h}Z`:
    `M0 8L11 0H${w-11}L${w} 8V${h-8}L${w-11} ${h}H11L0 ${h-8}Z`;
  const shell=cls=>pins||id==="down"&&!wide?rect(0,0,w,h,cls,4):`<path class="${cls}" d="${cut}"/>`;
  const role=roles[id]??"memory";
  if(halos)halos.push(`<g class="soc-wire-end-halo" data-module-role="${role}" transform="translate(${x} ${y})">${shell("halo")}</g>`);
  const caption=(v,yy)=>text(c,yy,v,"detail");
  let body=text(c,m-3,title,"title")+caption(sub,m+15),pads="";
  if(widget){
    // Reserve the right end for CS and its LED, even in the compact view.
    const header=widget.lamp==="CS"?
      `<text x="42" y="12" class="title" textLength="72" lengthAdjust="spacingAndGlyphs">${title}</text>`:
      text(widget.lamp?39:widget.note?27:c,12,title,"title");
    body=header+pinWidget(widget);
  }else if(id==="core"){
    body=text(c,34,title,"title")+caption(n.sub,56)+
      (drilldown?
        `<a id="socCoreGraphLink" tabindex="0" href="${drilldown.href.replaceAll("&","&amp;")}">${text(wide?c-13:c,wide?78:81,drilldown.label,"jump")}</a>`+
        ((drilldown.quiet||drilldown.focus)?text(c,99,drilldown.quiet||drilldown.focus,"sr-core-focus"):""):
        drilldown===null?"":`<a href="pipeline.html?arch=single">${text(c,84,L("打开流水线 ↗","Open pipeline ↗"),"jump")}</a>`);
    pads=terminal(31,0,"RST",active.has("reset-core"))+terminal(w-40,0,"IRQ",active.has("plic-core")||active.has("clint-core"))+
      terminal(wide?w:w-12,85,"TCM",active.has("tcm-core"));
  } else if(id==="xbar"){
    // The replay lanes turn vertically on both sides of the fabric.
    // Keep the heading above the through traffic so words stay full size.
    body=drilldown?text(c,23,title,"title")+caption(sub,40)+caption("RR / DECERR",55):
      text(c,m-16,title,"title")+caption(sub,m+7)+caption("RR / DECERR",m+26);
  } else if(id==="bridge"){
    body=text(c,m-10,title,"title")+caption("Bridge",m+8)+caption(sub,m+25);
  } else if(id==="nor"||id==="sdram"){
    body=text(c,m-13,title,"title")+caption(n.ip,m+7)+caption((id==="nor"?"XIP ":"")+sub,m+25);
  } else if(id==="sram")body=text(c,m-3,title,"title")+caption(sub+" · 1 SRAM",m+15);
  else if(id==="down")body=text(c,m-3,title,"title")+caption(wide?sub:downCaption??L("宽核 · 64/128 → 32",sub),m+14);
  if(id==="nor"||id==="dma")pads=terminal(c,0,id==="nor"?"APB +0x1000":"APB +0xe000",active.has(id+"ctl-"+id));
  if(n.irq)pads=terminal(w-21,0,"IRQ"+n.irq,active.has(id+"-plic"));
  if(id==="plic")pads=terminal(w-23,0,"IRQ",slots.some(([key])=>active.has(key+"-plic")));
  if(id==="tcm"||id==="reset")pads=terminal(32,0,id==="reset"?"RST":"TCM",active.has(id+"-core"));
  if(id==="xbar"&&drilldown&&tag)body+=text(c,h-19,tag,"sr-strobe");
  else if(tag)body+=rect(c-51,h-7,102,14,"metric",3)+text(c,h+4,tag,"number");
  return `<g class="device ${pins?"interface":"symbol-node"} ${group}${widget?` has-pin-widget pin-widget-${widget.active?"active":"idle"}`:""}" data-module-role="${role}"
    transform="translate(${x} ${y})" data-node="${id}" tabindex="0" role="button" aria-label="${title}">
    <title>${title} · ${n.instance??(id==="down"?downCaption:null)??sub}</title>${halos?"":shell("halo")}${shell("outline box")}${fabric}
    <path class="selection-corner" d="M2 16V9L10 2H17Z"/>
    ${handshake?`<path class="sr-handshake" d="${handshakeCorner(n)}"/>`:""}${body}${pads}</g>`;
}

// Cut the lower-priority stroke at true crossings. Common trunks and T-junctions stay solid.
function traceRuns(w,wires,active) {
  const rank=e=>(active.has(e.id)?10:0)+({axi:6,apb:5,irq:4,pin:3,tcm:2,control:1,leader:0})[e.kind];
  const runs=[[w.points[0]]];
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
    for(const d of [...cuts].sort((x,y)=>x-y)){
      runs.at(-1).push(point(d-3.6));
      runs.push([point(d+3.6)]);
    }
    runs.at(-1).push(b);
  }
  return runs;
}
const tracePath=runs=>runs.map(run=>"M"+run.join("L")).join("");

// Put the tip at the outer edge of the outline. The Core IRQ pad projects
// 8 units above it, leaving 13 units on wide cores. The replay PLIC turn
// has 11. Leave room at both bends for half of the incoming 5-wide stroke.
const heads={};
for(const kind of ["axi","apb","control","tcm","irq"])heads[kind]={width:10,ref:10.75};
heads["irq-pad"]={width:9,ref:17.75};
heads["irq-short"]={width:7,ref:7.75};
const traceMarkers=Object.entries(heads).map(([kind,{width,ref}])=>
  `<marker id="arrow-${kind}" markerWidth="${width}" markerHeight="10" refX="${ref}" refY="5"
    orient="auto-start-reverse" markerUnits="userSpaceOnUse"><path d="M0 0L${width} 5L0 10Z" fill="context-stroke"/></marker>`).join("");

// Only shorten the painted runs. The full route carries the markers and hit
// area, including the original crossing gaps. Never move a bend or a cut.
function traceBody(runs,end,start,dashed){
  let tails="";
  function trim(run,i,j,head){
    const [x,y]=run[i],[u,v]=run[j],length=Math.hypot(u-x,v-y);
    const point=d=>{
      const scale=Math.min(1,(heads[head].ref+d)/length);
      return [x+(u-x)*scale,y+(v-y)*scale];
    };
    // Two units inside either base there is room for a 5-wide butt cap.
    run[i]=point(-2);
    // Bridge a possible three-unit dash gap without shifting the shared IRQ phase.
    if(dashed)tails+=`<path d="M${point(3)}L${run[i]}" stroke-dasharray="none"/>`;
  }
  const last=runs.at(-1);
  trim(last,last.length-1,last.length-2,end);
  if(start)trim(runs[0],0,1,start);
  return `<path d="${tracePath(runs)}"/>`+tails;
}

function passPoints({edge,lane,reverse}){
  const points=edge.points.map(p=>p.slice());
  // Offset the entire route on the same side of each directed run. At a
  // bend its two runs contribute different axes to their shared corner.
  const offset=lane*(points.length===2?14:12);
  for(let i=1;i<points.length;i++){
    const [x,y]=edge.points[i-1],[u,v]=edge.points[i];
    for(const p of [points[i-1],points[i]]){
      p[0]-=Math.sign(v-y)*offset;
      p[1]+=Math.sign(u-x)*offset;
    }
  }
  if(lane&&edge.id==="xbar-bridge"){
    // Leave the Xbar chamfer and enough room for an arrow at the bridge.
    points[0][1]-=4;points[1][1]-=4;
    points.at(-3)[1]-=3;points.at(-2)[1]-=3;
  }
  // The IRQ pad extends above the Core outline.
  if(edge.id==="clint-core")points.at(-1)[1]-=8;
  return reverse?points.reverse():points;
}
function timingOverlay(segments){
  return segments.map(segment=>{
    const {order,from,to,edge,lane,reverse,source,target}=segment,points=passPoints(segment);
    // Stagger step numbers along the longest run, even when traversed backwards.
    let longest=0,x,y;
    for(let j=1;j<points.length;j++){
      const [a,b]=points[j-1],[c,d]=points[j],length=Math.abs(c-a)+Math.abs(d-b);
      if(length<=longest)continue;
      longest=length;
      x=(a+c)/2+(b===d?lane*25:0);
      y=(b+d)/2+(a===c?lane*25:0);
    }
    // Keep numbers out of the downsizer and the narrow gaps between slaves.
    if(edge.id==="xbar-bridge")x=312+lane*28;
    if(edge.id==="xbar-tcm")x=558;
    if(edge.id==="xbar-nor"||edge.id==="xbar-sdram")x=858;
    return `<g class="sta-pass" data-order="${order}" data-link="${edge.id}" data-from="${from}" data-to="${to}"
      data-direction="${reverse?"reverse":"forward"}" data-source="${source}" data-target="${target}">
      <path d="M${points.join("L")}" marker-end="url(#arrow-sta)"/>
      <circle cx="${x}" cy="${y}" r="10.5"/>${text(x,y,order,"step-number")}</g>`;
  }).join("");
}

// Reserve a full word of space beside the Xbar in replay only. Keep the
// ports on their original rows and share the new endpoints with the beads.
export function replaySheet(meta){
  if(!meta)return {nodes,links};
  const sheet=masterSheet(meta),devices={...sheet.nodes};
  const left=700,right=854;
  for(const id of ["clint","plic","sram","rom","tcm"]){
    devices[id]={...devices[id],x:left,w:right-left};
  }
  const wires=sheet.links.map(edge=>{
    const {a,b,points}=edge;
    if(devices[a]===sheet.nodes[a]&&devices[b]===sheet.nodes[b])return edge;
    const run=points.map(p=>p.slice());
    if(a==="xbar")run.at(-1)[0]=left;
    else if(b==="plic")run.at(-1)[0]=right;
    else if(a==="plic"){
      run[0][0]=right;
      run[1][0]=run[2][0]=right+22;
    }else if(a==="clint")run[0][0]=run[1][0]=left+59;
    else if(a==="tcm")run[0][0]=left;
    else if(b==="tcm")run.at(-1)[0]=left;
    return {...edge,points:run};
  });
  return {nodes:devices,links:wires};
}

function masterSheet(meta){
  if(meta?.downsizerActive!==true)return {nodes,links};
  const arch=meta.coreArch==="quad"?"Quad":"Dual",bits=meta.coreAxiDw;
  const devices={...nodes,
    core:{...nodes.core,y:88,sub:arch+"-Issue · "+bits+"-bit AXI"},
    down:{...nodes.down,x:102,y:216,w:180,h:64,sub:bits+" → 32 bits"},
    dma:{...nodes.dma,y:338,h:54},
    reset:{...nodes.reset,y:414,h:46}};
  const paths={
    "dma-xbar":[[282,365],[348,365]],
    "clint-core":[[681,86],[681,67],[250,67],[250,88]],
    "plic-core":[[816,181],[835,181],[835,50],[213,50],[213,88]],
    "tcm-core":[[622,409],[606,409],[606,464],[325,464],[325,173],[282,173]],
    "dmactl-dma":[[875,597],[875,494],[308,494],[308,380],[282,380]],
    "reset-core":[[52,437],[36,437],[36,159],[52,159]],
    "reset-tcm":[[282,437],[294,437],[294,481],[598,481],[598,431],[622,431]],
    "clock-reset":[[66,750],[66,736],[14,736],[14,470],[82,470],[82,460]]
  };
  const wires=links.filter(w=>w.id!=="core-xbar").map(w=>paths[w.id]?{...w,points:paths[w.id]}:w);
  wires.push({id:"core-down",kind:"axi",a:"core",b:"down",points:[[67,194],[67,248],[102,248]]},
    {id:"down-xbar",kind:"axi",a:"down",b:"xbar",points:[[282,248],[348,248]]});
  return {nodes:devices,links:wires};
}

const flowLaneScale=.72;
const flowHalfSpread=count=>count>1?((count-1)/2)*14*flowLaneScale:0;

function roundedPath(points,stops){
  const clean=[points[0]];
  for(let i=1;i<points.length;i++){
    const prev=clean.at(-1),curr=points[i];
    if(Math.hypot(curr[0]-prev[0],curr[1]-prev[1])>.2)clean.push(curr);
  }
  let d="M"+clean[0];
  stops?.push(clean[0]);
  for(let i=1;i<clean.length-1;i++){
    const a=clean[i-1],b=clean[i],c=clean[i+1];
    const inLen=Math.hypot(b[0]-a[0],b[1]-a[1]),outLen=Math.hypot(c[0]-b[0],c[1]-b[1]);
    if(!inLen||!outLen)continue;
    const r=Math.min(13,inLen/2,outLen/2);
    const toward=(p,len)=>b.map((v,j)=>v+(p[j]-v)*r/len);
    const start=toward(a,inLen),end=toward(c,outLen);
    d+="L"+start+"Q"+b+" "+end;
    // Sample the same quadratic turns for WAAPI without reading SVG layout.
    if(stops)for(let j=0;j<=6;j++){
      const t=j/6;
      stops.push(b.map((v,k)=>(1-t)**2*start[k]+2*(1-t)*t*v+t*t*end[k]));
    }
  }
  stops?.push(clean.at(-1));
  return d+"L"+clean.at(-1);
}

function flowArrow(points,pos=.5){
  // Use the longest straight run, clear of ports, bends and master packet leaders.
  let a,b,length=0;
  for(let i=1;i<points.length;i++){
    const p=points[i-1],q=points[i],run=Math.hypot(q[0]-p[0],q[1]-p[1]);
    if(run>length){a=p;b=q;length=run;}
  }
  if(length<18)return "";
  const x=a[0]+(b[0]-a[0])*pos,y=a[1]+(b[1]-a[1])*pos,angle=Math.atan2(b[1]-a[1],b[0]-a[0])*180/Math.PI;
  if(angle===-90)
    return `<path class="sr-flow-arrow" transform="translate(${x} ${y})" d="M-4 4L0 -2L4 4"/>`;
  return '<path class="sr-flow-arrow" transform="translate('+x+' '+y+') rotate('+angle+')" d="M-4 -4L2 0L-4 4"/>';
}

function routeXbarBand(items,left,right,rails,marginL,marginR,stepX){
  // Items are strictly ordered top-to-bottom at both entry (y0) and exit (y1).
  // Concentric elbow ordering eliminates all same-band crossings on both sides.
  const leftDown=[],leftUp=[],rightUp=[],rightDown=[];
  items.forEach((item,i)=>{
    item.rail=rails[i];
    if(item.rail>item.y0+.5)leftDown.push(item);
    else if(item.rail<item.y0-.5)leftUp.push(item);
    if(item.y1<item.rail-.5)rightUp.push(item);
    else if(item.y1>item.rail+.5)rightDown.push(item);
  });
  leftDown.forEach((item,pos)=>{item.xL=left+marginL+(leftDown.length-1-pos)*stepX;});
  leftUp.forEach((item,pos)=>{item.xL=left+marginL+pos*stepX;});
  rightUp.forEach((item,pos)=>{item.xR=right-marginR-(rightUp.length-1-pos)*stepX;});
  rightDown.forEach((item,pos)=>{item.xR=right-marginR-pos*stepX;});
  const plan=new Map();
  for(const item of items){
    const xL=item.xL??left+marginL,xR=item.xR??right-marginR;
    plan.set(item.route,[[left,item.y0],[xL,item.y0],[xL,item.rail],[xR,item.rail],[xR,item.y1],[right,item.y1]]);
  }
  return {
    plan,
    usedL:marginL+Math.max(0,leftDown.length-1,leftUp.length-1)*stepX,
    usedR:marginR+Math.max(0,rightUp.length-1,rightDown.length-1)*stepX,
    bottom:rails.length?Math.max(...rails):0
  };
}

function planXbarRoutes(ordered,edgesByRoute,runsByRoute){
  const plan=new Map(),stepX=11,stepY=12;
  const groups={0:[],1:[]};
  for(const route of ordered){
    const edges=edgesByRoute.get(route),runs=runsByRoute.get(route);
    if(edges.length!==2||edges[0].b!=="xbar"||edges[1].a!=="xbar")continue;
    const entry=runs[0].at(-1),exit=runs[1][0];
    groups[route.m===1?1:0].push({route,wide:edges[0].id==="down-xbar",left:entry[0],y0:entry[1],right:exit[0],y1:exit[1]});
  }
  let m0UsedL=12,m0UsedR=12,m0Bottom=280;
  const m0=groups[0].sort((a,b)=>a.y1-b.y1||a.y0-b.y0);
  if(m0.length){
    const left=m0[0].left,right=m0[0].right,wide=m0[0].wide;
    if(!wide){
      // Single-Issue M0 enters at y≈160: keep upper targets (S0/S4/S1) in the
      // clear upper band above the Xbar title instead of diving below it.
      const upper=m0.filter(x=>x.y1<=198),lower=m0.filter(x=>x.y1>198);
      if(upper.length){
        const ceiling=lower.length?Math.min(...lower.map(x=>x.y0))-10:182;
        const center=Math.min(ceiling-(upper.length-1)*stepY/2,158);
        const rails=upper.map((_,i)=>center+(i-(upper.length-1)/2)*stepY);
        const res=routeXbarBand(upper,left,right,rails,14,14,stepX);
        res.plan.forEach((pts,r)=>plan.set(r,pts));
        m0UsedL=Math.max(m0UsedL,res.usedL);
        m0UsedR=Math.max(m0UsedR,res.usedR);
      }
      if(lower.length){
        const startY=288;
        const rails=lower.map((_,i)=>startY+i*stepY);
        const res=routeXbarBand(lower,left,right,rails,14,14,stepX);
        res.plan.forEach((pts,r)=>plan.set(r,pts));
        m0UsedL=Math.max(m0UsedL,res.usedL);
        m0UsedR=Math.max(m0UsedR,res.usedR);
        m0Bottom=Math.max(m0Bottom,res.bottom);
      }
    }else{
      const startY=m0.length===1?296:m0.length===2?290:286;
      const rails=m0.map((_,i)=>startY+i*stepY);
      const res=routeXbarBand(m0,left,right,rails,12,12,stepX);
      res.plan.forEach((pts,r)=>plan.set(r,pts));
      m0UsedL=Math.max(m0UsedL,res.usedL);
      m0UsedR=Math.max(m0UsedR,res.usedR);
      m0Bottom=Math.max(m0Bottom,res.bottom);
    }
  }
  const m1=groups[1].sort((a,b)=>a.y1-b.y1||a.y0-b.y0);
  if(m1.length){
    const left=m1[0].left,right=m1[0].right;
    const marginL=Math.min(52,m0.length?m0UsedL+12:24);
    const marginR=Math.min(52,m0.length?m0UsedR+12:24);
    const floorY=m0.length?m0Bottom+14:288;
    const rails=m1.length===1
      ?[Math.min(352,Math.max(floorY,m1[0].y1))]
      :m1.map((_,i)=>Math.min(352-(m1.length-1)*stepY,Math.max(floorY,324))+i*stepY);
    const res=routeXbarBand(m1,left,right,rails,marginL,marginR,stepX);
    res.plan.forEach((pts,r)=>plan.set(r,pts));
  }
  return plan;
}

function groupFlows(flows,byId,expanded){
  const routes=new Map(),uses=new Map();
  for(const flow of flows){
    const split=expanded&&flow.links.includes(expanded);
    const key=JSON.stringify([flow.links,flow.reverse,flow.wait,split&&flow.channel]);
    if(routes.has(key)){
      routes.get(key).channels.add(flow.channel);
      continue;
    }
    const route={...flow,channels:new Set([flow.channel])};
    routes.set(key,route);
    for(const link of flow.links){
      if(!uses.has(link))uses.set(link,[]);
      uses.get(link).push(route);
    }
  }
  const targetY=route=>{
    const exit=byId.get(route.links.length===2?route.links[1]:route.links[0]);
    return exit?exit.points[0][1]:0;
  };
  const compare=(a,b)=>targetY(a)-targetY(b)||(a.m??0)-(b.m??0)||Number(!!a.reverse)-Number(!!b.reverse)||
    Number(!!a.wait)-Number(!!b.wait)||[...a.channels].sort().join(",").localeCompare([...b.channels].sort().join(","));
  for(const list of uses.values())list.sort(compare);
  return {routes,uses};
}

const beadDuration=(base,speed)=>Math.round(base/Math.min(2,Math.max(.25,speed)));

// SMIL uses the SVG document clock. Preserve fractional progress (including
// each bead's stagger) when changing duration on an already running route.
export function setBeadSpeed(scene,speed){
  const now=scene.ownerSVGElement.getCurrentTime()*1000;
  for(const flow of scene.querySelectorAll(".sr-flow.moving,.wire-corridor [data-base-dur]")){
    const base=+flow.dataset.baseDur;
    const duration=flow.hasAttribute("data-corridor-lane")?Math.round(base/speed):beadDuration(base,speed);
    for(const bead of flow.querySelectorAll("animateMotion")){
      const old=parseFloat(bead.getAttribute("dur"));
      if(old===duration)continue;
      const phase=((now-parseFloat(bead.getAttribute("begin")))/old)%1;
      bead.setAttribute("begin",(now-phase*duration).toFixed(3)+"ms");
      bead.setAttribute("dur",duration+"ms");
    }
  }
}

function drawFlows(flows,links,grouped,speed,motion,guide){
  const byId=new Map(links.map(edge=>[edge.id,edge]));
  const {routes,uses}=grouped??groupFlows(flows,byId,guide?.link);
  const lane=(link,route)=>{
    const list=uses.get(link);
    return list.indexOf(route)-(list.length-1)/2;
  };
  const ordered=[...routes.values()].sort((a,b)=>Number(!!b.background)-Number(!!a.background)||Number(b.wait)-Number(a.wait));
  const edgesByRoute=new Map(),runsByRoute=new Map();
  for(const flow of ordered){
    const edges=flow.links.map(id=>byId.get(id));
    edgesByRoute.set(flow,edges);
    const runs=edges.map(edge=>passPoints({edge,lane:lane(edge.id,flow)*flowLaneScale,reverse:false}));
    // Plan the turn from the actual channel mouth at the Xbar boundary.
    const index=guide?flow.links.indexOf(guide.link):-1;
    if(index>=0){
      const slot=guide.lanes.findIndex(lane=>lane.name===flow.channel);
      runs[index]=guide.layout.tracks[slot];
    }
    runsByRoute.set(flow,runs);
  }
  const xbarPlan=planXbarRoutes(ordered,edgesByRoute,runsByRoute);
  return ordered.map((flow,i)=>{
    const ids=flow.links;
    const edges=edgesByRoute.get(flow),runs=runsByRoute.get(flow);
    const inside=xbarPlan.get(flow)??null;
    if(guide&&inside&&ids.includes(guide.link)){
      // The Xbar is an opaque foreground endpoint. Paint its internal turn
      // inside the symbol, and only the opposite external leg behind it.
      const keep=ids[0]===guide.link?1:0;
      guide.fabric+=flowPath(flow,[{id:"xbar",a:"xbar",b:"xbar",kind:"axi"}],[inside],null,speed,null,"fabric-"+i);
      return flowPath(flow,[edges[keep]],[runs[keep]],null,speed,null,"guide-"+i);
    }
    return flowPath(flow,edges,runs,inside,speed,motion,guide?"guide-"+i:i);
  }).join("");
}

function flowPath({reverse,wait,m,background,channels,fault,latched},edges,runs,inside,speed,motion,i){
  const directed=points=>reverse?points.toReversed():points;
  const points=directed(inside?[...runs[0],...inside.slice(1,-1),...runs[1]]:runs[0]);
  const ids=edges.map(e=>e.id);
  const first=reverse?edges.at(-1).b:edges[0].a,last=reverse?edges[0].a:edges.at(-1).b;
  const length=points.slice(1).reduce((sum,p,j)=>sum+Math.hypot(p[0]-points[j][0],p[1]-points[j][1]),0);
  if(motion&&!wait)motion.routes.push({ids,channels,reverse,points,runs});
  const baseDur=Math.min(2600,Math.max(850,length*3.4)),duration=beadDuration(baseDur,speed);
  const count=background?2:inside?Math.max(3,Math.ceil(length/115)):Math.max(1,Math.ceil(length/115));
  const ink=fault?"var(--bad)":m===1?"var(--sr-dma)":inks[edges[0].kind],id="sr-flow-"+i;
  const beads=wait||latched?"":Array.from({length:count},(_,j)=>
    '<g class="sr-flow-bead"><circle class="sr-bead-rim" r="4.2"/><circle class="sr-bead-center" r="1.9"/>'+
    '<animateMotion dur="'+duration+'ms" begin="'+(-(j+.28)*duration/count).toFixed(1)+'ms" repeatCount="indefinite"><mpath href="#'+id+'"/></animateMotion></g>').join("");
  const arrows=wait?"":[
    ...runs.map((run,idx)=>{
      const isShortMaster=edges[idx].b==="xbar"&&edges[idx].a!=="xbar";
      return flowArrow(directed(edges[idx].id==="xbar"?run.slice(2,4):run),isShortMaster?(reverse?.28:.72):.5);
    }),
    ...(inside?[flowArrow(directed(inside.slice(2,4)),.5)]:[])
  ].join("");
  return '<g class="sr-flow '+(latched?"latched":wait?"waiting":"moving")+(background?" background":"")+'" data-base-dur="'+baseDur+'" data-links="'+ids.join(" ")+'" data-channels="'+[...channels].join(" ")+'" data-from="'+first+'" data-to="'+last+'" style="--flow-ink:'+ink+'">'+
    '<path id="'+id+'" class="sr-flow-path" d="'+roundedPath(points)+'"/>'+arrows+beads+'</g>';
}

function packetText(label){
  const escaped=label.replaceAll("&","&amp;").replaceAll("<","&lt;");
  return escaped.split(/(0x[\da-fA-F]+|'[^']*'|OKAY|DECERR|SLVERR|(?<==)\d+)/)
    .map((part,i)=>part?`<tspan class="${i%2?"packet-value":"packet-name"}">${part}</tspan>`:"").join("");
}

// Offset the supporting lines, then intersect each adjacent pair. Adjust
// only corridor axes. The sheet and its crossing/packet routes stay intact.
function corridorRuns({points,a,b},nodes,count){
  const offsets=count===5?[-17,-9,-1,9,17]:count===3?[-11,0,11]:[-6.5,6.5];
  const span=offsets.at(-1);
  const runs=points.slice(1).map((p,i)=>{
    const start=points[i],axis=Number(start[0]===p[0]),cross=1-axis;
    const sign=Math.sign(p[axis]-start[axis]);
    return {axis,cross,sign,normal:axis?-sign:sign,center:start[cross],span,
      length:Math.abs(p[axis]-start[axis])};
  });
  // Straight sides start after the chamfers. Leave room for a thick stroke
  // and keep the innermost turn clear of a short terminal stub.
  function dock(node,run,end,neighbor,inward){
    const {cross}=run,bridge=node.id==="bridge";
    const base=cross?node.y:node.x,size=cross?node.h:node.w;
    const cut=bridge?(cross?10:12):cross?8:11;
    let lo=base+cut+2,hi=base+size-cut-2;
    if(neighbor){
      const limit=end[cross]+neighbor.sign*inward*6;
      if(neighbor.sign*inward>0)lo=Math.max(lo,limit);
      else hi=Math.min(hi,limit);
    }
    run.span=Math.min(span,(hi-lo)/2);
    run.center=clamp(run.center,lo+run.span,hi-run.span);
  }
  dock(nodes[a],runs[0],points.at(-1),runs.length===2?runs[1]:null,-1);
  dock(nodes[b],runs.at(-1),points[0],runs.length===2?runs[0]:null,1);
  for(const i of [0,runs.length-1]){
    const run=runs[i],other=runs[i===0?1:i-1];
    if(!other)continue;
    const end=points[i===0?0:points.length-1][run.axis];
    const sign=i===0?run.sign:-run.sign;
    other.center=end+sign*Math.max(sign*(other.center-end),other.span+6);
  }
  const path=offset=>points.map((p,i)=>{
    const q=p.slice();
    for(const r of [runs[i-1],runs[i]])if(r)q[r.cross]=r.center+r.normal*offset*r.span/span;
    return q;
  });
  const longest=runs.reduce((a,b)=>a.length>=b.length?a:b);
  return {center:path(0),tracks:offsets.map(path),span,axis:longest.axis,index:runs.indexOf(longest)};
}

// Give the label run a full pill pitch. Keep the existing port spacing
// wherever a short device side cannot accept the entire expanded bundle.
function spreadLanes(edge,nodes,layout){
  const {tracks,center,index,axis}=layout;
  const mid=(tracks.length-1)/2,pitch=17;
  // Keep AR above the core's TCM pad even with the larger Fit labels.
  if(edge.id==="core-xbar")for(const p of center)p[1]-=6;
  const delta=center[index+1][axis]-center[index][axis],cross=1-axis;
  const origin=center[index][cross],sign=Math.sign(delta);
  layout.span=mid*pitch;
  layout.stops=tracks.map((run,i)=>{
    const offset=(i-mid)*pitch;
    if(edge.id==="core-down"){
      // The gap under the core is only 22 units high. Enter the left
      // side of the downsizer around the outside of the core instead.
      const port=run.at(-1),turn=port[0]-8+Math.max(0,mid-i)*2;
      const x=nodes.core.x-20-i*6,y=center.at(-1)[1]-3+offset;
      const start=nodes.core.y+78-i*12;
      return {index:2,points:[[nodes.core.x,start],[x,start],[x,y],[turn,y],[turn,port[1]],port]};
    }
    if(edge.kind==="apb"){
      // Step up from the bridge before turning down to the selected slot.
      const x=run[0][0]+4+i*6,y=nodes.bridge.y+20+offset;
      const u=center.at(-1)[0]+8-offset;
      return {index:2,points:[[run[0][0],y+11],[x,y+11],[x,y],[u,y],[u,run.at(-1)[1]]]};
    }
    const points=run.map(p=>p.slice()),line=origin+sign*(axis?-offset:offset);
    // On wide cores the return leaves just above the TCM terminal.
    if(axis&&edge.id==="tcm-core"&&i===1)
      points.at(-1)[1]=points.at(-2)[1]=nodes.core.y+65;
    let stop=index;
    // Work backwards so inserting a dogleg cannot change the other index.
    for(const j of [index+1,index]){
      const p=points[j],node=j===0?nodes[edge.a]:j===points.length-1?nodes[edge.b]:null;
      const lo=node&&(axis?node.x:node.y),hi=node&&lo+(axis?node.w:node.h);
      if(!node||i===mid||origin-layout.span>=lo+11&&origin+layout.span<=hi-11){
        p[cross]=line;
        continue;
      }
      // Fan the entire side in order. Moving just one outer rail can
      // leave two channels sharing a segment at the port.
      const inset=(4-Math.abs(i-mid))*(Math.abs(delta)>120?6:2);
      const bend=p.slice();
      bend[axis]+=(j===0?1:-1)*sign*inset;
      const join=bend.slice();
      join[cross]=line;
      if(j===0){points.splice(1,0,bend,join);stop+=2;}
      else points.splice(j,0,join,bend);
    }
    return {points,index:stop};
  });
  layout.tracks=layout.stops.map(t=>t.points);
  if(edge.kind==="apb"||edge.id==="core-down"){
    layout.center=layout.tracks[mid];
    layout.index=2;
    layout.axis=0;
  }
}

function laneCapsule({name,status,packet},direction,room){
  const prefix=(packet.name??name)+" "+(status==="fire"?(packet.error?"!":"✓"):status.toUpperCase());
  const title=prefix+" "+(packet.title??packet.value);
  const font=room<72?6.8:7.2;
  const measure=value=>textWidth(prefix+" ",font,600)+textWidth(value,font,700);
  let value=packet.value;
  if(room<76&&measure(value)>room-12&&/^0x[\da-f…]+$/i.test(value)){
    value=value.replace(/^0x0+(?=.)/,"0x");
    if(value.length>7&&measure(value)>room-12)value=packet.value.slice(0,4)+"…"+packet.value.slice(-2);
  }
  const size=measure(value),w=Math.min(room,Math.ceil(size)+10),h=10;
  const arrow=`<polygon fill="var(--ink)" transform="scale(${direction} 1) translate(${w/2-4} 0)" points="-1.6,-2.4 2,0 -1.6,2.4"/>`;
  const label=`<text class="packet-text" x="${-direction*2}" y="0" style="font-size:${font}px;text-rendering:geometricPrecision" textLength="${Math.min(w-9,size)}" lengthAdjust="spacingAndGlyphs"><tspan class="packet-name">${prefix} </tspan><tspan class="packet-value">${value}</tspan></text>`;
  return {w,body:`<title>${title}</title>${rect(-w/2,-h/2,w,h,"packet-face",h/2)}${label}${arrow}`};
}

// Scale a single stack of upright glyphs together to avoid rounding each
// tiny line box independently at Fit.
function verticalCapsule(label,title,direction){
  const data=direction!=null,width=data?9:8.5;
  const step=14.5,pitch=!data?5:label.length===1?7:6;
  const arrow=direction?6.5:0,height=label.length*pitch+arrow+(data?4.5:2);
  const face=rect(-width/2,-height/2,width,height,data?"packet-face":"lane-tag",3);
  const letters=Array.from(label,(ch,i)=>
    `<tspan x="0" y="${(i-(label.length-1)/2)*step}">${ch}</tspan>`).join("");
  const text=`<text class="${data?"packet-text vertical-data":"lane-name"}" transform="translate(0 ${direction?-direction*arrow/2:0}) scale(${data ? .56 : .46} ${pitch/step})" style="font-size:12px;text-rendering:geometricPrecision">${letters}</text>`;
  const tip=direction?`<polygon fill="var(--ink)" transform="scale(1 ${direction}) translate(0 ${height/2-5})" points="-2.4,-1.6 0,2 2.4,-1.6"/>`:"";
  return {height,body:`<title>${title}</title>`+face+text+tip};
}

const pinLabels={"SCK/CS":"SCK","CS/SCK":"SCK","IO[3:0]":"IO","CMD/ADDR":"CMD","OUT/SEG":"OUT"};

function drawCorridor(edge,{lanes,selected},speed,{center,tracks,span,axis,index,stops}){
  const path=points=>"M"+points.join("L");
  const band=cls=>`<path class="${cls}" d="${path(center)}" stroke-width="${2*span+18}"/>`;
  const length=Math.abs(center[index+1][axis]-center[index][axis]);
  const stagger=lanes.length===5;
  const narrow=length<60;
  const height=8.2;
  const hit=stagger?8:span*2/(lanes.length-1);
  const column=length>=120?22:length>=80?17:13.5;
  const labels=[],packets=[],rails=lanes.map(({name,dir,data,status="static",reverse=dir==="←",packet},i)=>{
    const points=tracks[i],d=path(points),active=status==="fire";
    const size=points.slice(1).reduce((sum,[x,y],j)=>sum+Math.hypot(x-points[j][0],y-points[j][1]),0);
    const base=Math.max(850,Math.round(size*4)),dur=Math.round(base/speed);
    const count=Math.max(2,Math.ceil(size/90));
    const motion=active?Array.from({length:count},(_,j)=>
      `<g class="lane-bead"><circle r="2.2"/><circle r="1"/>
        <animateMotion path="${reverse?path(points.toReversed()):d}" dur="${dur}ms" begin="-${(j+.25)*dur/count}ms" repeatCount="indefinite"/></g>`).join(""):"";
    const segment=stops?.[i].index??index;
    const ends=[points[segment][axis],points[segment+1][axis]];
    const along=stops?(ends[0]+ends[1])/2:(center[index][axis]+center[index+1][axis])/2;
    const at=points[segment].slice();
    const forward=Math.sign(ends[1]-ends[0]);
    const direction=forward*(reverse?-1:1);
    const props=`data-state="${status}"${selected===name?' class="lane-selected"':""}`;
    const straight=points.length===2;
    let top=Math.min(...ends),bottom=Math.max(...ends);
    if(axis){
      // Keep pin names at the controller. On folded TCM routes use the
      // receiving bend so incoming packets can follow every turn.
      const tag=verticalCapsule(pinLabels[name]??name,name+" "+dir);
      const upper=straight||dir!=="←";
      const inset=3+tag.height/2;
      const y=upper?top+inset:bottom-inset;
      labels.push(`<g data-lane-tag="${name}" ${props} transform="translate(${at[0]} ${y})">${tag.body}</g>`);
      if(upper)top+=3+tag.height;
      else bottom-=3+tag.height;
    }
    if(packet){
      const ink=packet.error?"var(--bad)":active||status==="level"?"var(--active-ink)":"var(--stall)";
      const start=reverse?points.slice(segment+1).reverse():points.slice(0,segment+1);
      let body,extent;
      if(axis){
        const label=packet.name??name;
        const mark=packet.sample?"=":active?(packet.error?"!":"✓"):status.toUpperCase();
        const value=packet.short??packet.value.replaceAll(" ","");
        const title=label+" "+mark+" "+(packet.title??packet.value);
        const pill=verticalCapsule(value,title,packet.undirected?0:direction);
        body=pill.body;
        extent=pill.height;
        at[1]=(top+bottom)/2;
        if(straight){
          // Reserve the full face and stroke at both ends, even at launch.
          const inset=extent/2+5,lo=top+inset,hi=bottom-inset;
          start[0]=[at[0],direction>0?lo:hi];
          at[1]=direction>0?hi:lo;
        }
      }else{
        // The core's TCM pad protrudes over the lower port at Fit.
        const pad=edge.id==="core-xbar"&&name==="R"?8:0;
        const room=Math.abs(ends[1]-ends[0])-6-pad;
        const pill=laneCapsule(lanes[i],direction,room);
        body=pill.body;
        extent=pill.w;
        at[0]=along+pad/2+direction*Math.min(15,(room-extent)/2);
      }
      if(packet.advance??active)stops[i].trip={points:[...start,at],axis,extent};
      packets.push(`<g class="soc-packet${selected===name?" lane-selected":""}${packet.error?" sr-error":""}" data-packet-lane="${name}" data-track="${i}" data-state="${status}" transform="translate(${at.join(" ")}) rotate(0)" style="--ink:${ink}">${body}</g>`);
    }else if(!axis){
      const width=name.length*4.5+(dir==="⇄"?15:10);
      const shift=narrow?(i%2?8:-13):stagger?(i%2?column:-column):0;
      // An inside bend shortens just this lane (notably the TCM approach).
      const margin=width/2+2;
      at[axis]=clamp(along+shift,Math.min(...ends)+margin,Math.max(...ends)-margin);
      const arrow=sign=>`<path transform="scale(${sign} 1) translate(${width/2-3.5} 0)" d="M-1.5 -2.3L2 0L-1.5 2.3Z"/>`;
      labels.push(`<g data-lane-tag="${name}" ${props} transform="translate(${at.join(" ")}) rotate(0)">
        ${rect(-width/2,-height/2,width,height,"lane-tag",2.5)}
        <text class="lane-name" x="${dir==="⇄"?0:-direction*2.5}" transform="scale(1 .9)" style="font-size:7px;text-rendering:geometricPrecision">${name}</text>
        ${arrow(direction)}${dir==="⇄"?arrow(-direction):""}</g>`);
    }
    return `<g data-corridor-lane="${name}" ${props} data-dir="${dir}" data-base-dur="${base}">
      <title>${name} ${dir}</title><path class="lane-rail${data?" payload":""}" d="${d}"/>${motion}
      <path class="lane-hit" d="${d}" stroke-width="${hit}"/></g>`;
  });
  return `<g class="wire-corridor" style="--bus-ink:${inks[edge.kind]}">
    ${band("lane-sheet")}${band("lane-tint")}${rails.join("")}${labels.join("")}${packets.join("")}</g>`;
}

const oneWay=w=>w.kind==="irq"||w.a==="clock"||w.a==="straps"||w.a==="reset";

export function drawing({ids,edges,metric,interactive=false,link,corridor,captions,reverse:returns,forward,waiting,bus,handshakes,pinWidgets,hidden,L,sta,allWires,segments,downCaption,coreDrilldown,flows=[],meta,speed=1,motion}) {
  const sheet=replaySheet(meta),{nodes,links}=sheet,wide=meta?.downsizerActive===true;
  if(motion)motion.sheet=sheet;
  const byId=new Map(links.map(edge=>[edge.id,edge]));
  const edge=corridor&&byId.get(link);
  const layout=edge&&corridorRuns(edge,nodes,corridor.lanes.length);
  const context=corridor?.context??[],guide={link,fabric:"",layout,lanes:corridor?.lanes};
  const legs=new Set(context.flatMap(flow=>flow.links));
  const secondary=new Set([...legs].flatMap(id=>id.split("-")));
  secondary.delete(edge?.a);
  secondary.delete(edge?.b);
  if(layout){
    if(layout.axis||motion||corridor.lanes.some(l=>l.packet))spreadLanes(edge,nodes,layout);
    if(motion)motion.corridor=layout;
  }
  const guides=context.length?drawFlows(context,links,null,speed,null,guide):"";
  // The guide owns its legs, including any shared with an unrelated beat.
  // Never run background beads through a latched source or the open bundle.
  if(context.length)flows=flows.filter(flow=>!flow.links.some(id=>legs.has(id)));
  const groupedFlows=flows.length?groupFlows(flows,byId):null;
  const active=new Set(edges.map(e=>e.id)),flowLinks=new Set(flows.flatMap(flow=>flow.links)),focused=!!captions||ids.length>0;
  segments??=sta?timingSegments(ids,edges):[];
  const paired=segments.some(s=>s.edge.a==="flash");
  const groups=regions.map(([kind,x,y,w,h,zh,en])=>
    `<g style="--tone:${inks[kind]}">${rect(x,y,w,h,"zone",9)}${text(x+(kind==="axi"?15:25),y+24,L(zh,en),"region")}</g>`).join("");
  const shown=links.filter(w=>w.id===link||legs.has(w.id)||active.has(w.id)||flowLinks.has(w.id)||(!hidden.has(w.kind)&&(allWires||!w.folded)));
  // The six PLIC inputs turn onto the same spine. Keep their separate
  // branches visible when another input owns the highlighted arrow.
  const irq=interactive&&shown.find(w=>w.kind==="irq"&&w.b==="plic");
  const branches=irq?`<clipPath id="irq-branches"><rect y="${irq.points[1][1]-3}" width="${frames.all[2]}" height="${frames.all[3]}"/></clipPath>`:"";
  const defs=branches+traceMarkers+
    `<marker id="arrow-sta" markerWidth="9" markerHeight="9" refX="8.5" refY="4.5"
    orient="auto-start-reverse" markerUnits="userSpaceOnUse"><path d="M0 0L9 4.5L0 9Z" fill="var(--soc-sta)"/></marker>`;
  const hint=w=>{
    const protocol=w.kind==="axi"?"AXI4 "+(w.id==="core-down"?meta.coreAxiDw:32)+"-bit":
      w.kind==="apb"?"APB4":w.kind==="pin"?"Chip I/O":w.kind==="control"?L("控制","Control"):w.kind.toUpperCase();
    return wireEndpoint(w.a,L)+" "+(oneWay(w)?"→":"⇄")+" "+wireEndpoint(w.b,L)+" · "+protocol+" · "+L("点击查看信号束","Click to inspect signals");
  };
  const wires=shown.toSorted((a,b)=>Number(active.has(a.id))-Number(active.has(b.id))).map(w=>{
    const hot=active.has(w.id),faint=focused&&!hot;
    const flowing=flowLinks.has(w.id),overlay=flowing||legs.has(w.id);
    if(flowing&&!interactive)return "";
    if(sta&&hot)return ""; // The directed overlay replaces this undirected base edge.
    if(sta&&paired&&w.id==="norctl-nor")return "";
    const {kind}=w,ink=inks[kind];
    // APB PRDATA reaches the bridge before the AXI R beat reaches a master.
    const reverse=kind==="apb"?bus?.fire&&!bus.write&&w.b===bus.id:returns?.has(w.id);
    const runs=!flowing&&traceRuns(reverse?{...w,points:w.points.toReversed()}:w,shown,active);
    const plic=kind==="irq"&&w.b==="plic";
    const short=plic&&Math.abs(w.points.at(-1)[0]-w.points.at(-2)[0])<14;
    const end=overlay||kind==="pin"||waiting?.has(w.id)?null:
      w.id==="clint-core"?"irq-pad":short?"irq-short":kind;
    // A read return can coincide with AW or W on the same physical route.
    const start=end&&reverse&&forward?.has(w.id)?kind:null;
    // Align the six IRQ dashes at the PLIC end of the shared spine.
    const phase=plic?
      -(Math.abs(w.points[1][1]-w.points[0][1])+Math.abs(w.points[1][0]-w.points[2][0])):0;
    // A live flow replaces the base trace. Follow each displaced lane, stopping
    // at the module boundary even when a flow continues through the crossbar.
    const lanes=groupedFlows?.uses.get(w.id);
    const route=flowing?lanes.map((_,i)=>roundedPath(passPoints({edge:w,lane:(i-(lanes.length-1)/2)*flowLaneScale}))).join(""):tracePath(runs);
    const body=end?traceBody(runs,end,start,["irq","control","tcm"].includes(kind)):`<path d="${route}"/>`;
    // Hide only the stroke paint so context-stroke still sees the trace ink.
    const marker=end?`marker-end="url(#arrow-${end})"`:"";
    const both=start?`marker-start="url(#arrow-${start})"`:"";
    const hit=interactive?`class="trace-hit" data-wire-hit="${w.id}"`:"";
    const ends=marker||interactive?`<path d="${route}" stroke-opacity="0" ${marker} ${both} ${hit}>${interactive?`<title>${hint(w)}</title>`:""}</path>`:"";
    const style=overlay?" flow-lanes":hot?" hot":faint?" faint":"";
    return `<g class="trace ${w.kind}${style}${link===w.id?" wire-selected":""}" data-link="${w.id}" style="--ink:${ink};stroke-dashoffset:${phase}">
      ${body}${ends}</g>`;
  }).join("");
  const apb=shown.filter(w=>w.kind==="apb");
  const reach=Math.max(...apb.filter(w=>active.has(w.id)).map(w=>w.points[1][0]));
  const dots=apb.slice(0,-1).map(w=>{
    const [x,y]=w.points[1];
    const color=focused&&x>reach?"var(--line-dark)":sta&&x<=reach?"var(--soc-sta)":inks.apb;
    return `<circle cx="${x}" cy="${y}" r="4" fill="${color}"/>`;
  }).join("");
  const ports=[];
  const notes=shown.filter(w=>w.kind==="axi").map(w=>{
    if(w.id==="core-down"||corridor&&w.id===link)return "";
    const fromMaster=w.b==="xbar",n=nodes[fromMaster?w.a:w.b];
    const label=fromMaster?(w.a==="dma"?"M1":"M0"):n.port;
    const hot=active.has(w.id)||flowLinks.has(w.id)||legs.has(w.id);
    const repeated=hot&&sta&&segments.some(s=>s.edge===w&&s.lane!==0);
    if(repeated&&w.b==="bridge")return text(573,385,label,"wire-note sta");
    if(hot&&sta&&w.b==="tcm")return text(583,359,label,"wire-note sta");
    if(repeated&&w.b==="sram")return text(524,235,label,"wire-note sta");
    // A data packet may cover most of a short lane. Its port label stays
    // accessible. Keep the tooltip outside the measured text element.
    const note=(x,y)=>{
      const tag=text(x,y,label,"wire-note "+(hot&&sta?"sta":focused&&!hot&&link!==w.id?"dimmed":"axi"));
      const markup=interactive?`<g data-wire-label="${w.id}"><title>${hint(w)}</title>${tag}</g>`:tag;
      if(!legs.has(w.id))return markup;
      ports.push(markup);
      return "";
    };
    if(w.b==="bridge"&&!repeated)return note(532,401);
    const spread=flowHalfSpread(groupedFlows?.uses.get(w.id)?.length??0);
    const sending=captions&&!fromMaster&&w.b!=="tcm"&&groupedFlows?.uses.get(w.id)?.some(r=>!r.wait&&!r.reverse);
    const lift=hot&&sta&&(fromMaster||repeated)?25:Math.max(fromMaster&&captions?10:7,Math.ceil(spread+(sending?21:8)));
    return note(fromMaster?315:532,w.points[0][1]-lift);
  }).join("");
  const chips=(captions??[]).map(({x,y,kind,label,maxWidth=322,link,channel,wire})=>{
    if(wide&&link==="core-xbar"){
      x=172;y=305;link="down-xbar";
    }
    if(wire==="xbar-plic")x=(nodes.xbar.x+nodes.xbar.w+nodes.plic.x)/2;
    return `<g class="soc-packet${kind==="fault"?" sr-error":""}" data-x="${x}" data-y="${y}" data-width="${maxWidth}"${channel==="APB"?' data-apb=""':""}${link?` data-link="${link}"`:""} style="--ink:${kind==="fault"?"var(--bad)":inks[kind]}">
      ${rect(0,0,0,0,"packet-face",0)}${text(0,0,packetText(label),"packet-text")}</g>`;
  }).join("");
  const pairLink=paired?`<g class="sta-pair" data-instance="u_nor"><path d="M${links.find(e=>e.id==="norctl-nor").points.join("L")}"/>
    ${text(898,242,"u_nor","wire-note sta")}</g>`:"";
  const flowOverlay=flows.length?'<g aria-hidden="true" class="sr-flows">'+drawFlows(flows,links,groupedFlows,speed,motion)+'</g>':"";
  const fabric=guide.fabric?`<g class="corridor-context" transform="translate(${-nodes.xbar.x} ${-nodes.xbar.y})">${guide.fabric}</g>`:"";
  // Paint the endpoint glows below the selected trace so their translucent
  // node colour cannot tint the tips. Keep device outlines above the wires.
  const halos=[],selected=!edge&&byId.get(link);
  const behind=n=>selected&&selected.kind!=="pin"&&(n.id===selected.a||n.id===selected.b);
  const device=n=>symbol(n,metric(n),L,active,downCaption,handshakes?.has(n.id),coreDrilldown,wide,pinWidgets?.[n.id],n.id==="xbar"?fabric:"",behind(n)?halos:null);
  const guidance=guides?`<g class="corridor-context">${[...secondary].map(id=>device(nodes[id])).join("")}${guides}${ports.join("")}</g>`:"";
  const devices=Object.values(nodes).filter(n=>!edge||n.id!==edge.a&&n.id!==edge.b&&!secondary.has(n.id)).map(device).join("");
  const background=`${groups}${halos.join("")}${wires}${dots}${pairLink}${timingOverlay(segments)}${flowOverlay?"":notes}
    ${text(243,524,"0x1000_0000 · 16 × 4 KiB","island-label")}
    ${devices}${flowOverlay}${flowOverlay?notes:""}${chips}`;
  const layer=edge?`<g class="wire-background">${background}</g>${guidance}${drawCorridor(edge,corridor,speed,layout)}${device(nodes[edge.a])}${device(nodes[edge.b])}`:background;
  return `<defs>${defs}</defs>${layer}`;
}

const frames={all:[0,0,1246,851],axi:[0,0,1246,489],apb:[0,491,1118,199],pins:[0,575,1246,276]};
const clamp=(value,min,max)=>Math.min(max,Math.max(min,value));

// The channel is the anchor. Prefer a short vertical leader over moving the
// packet sideways onto the next port. Obstacles are in sheet coordinates.
export function placePacket({x,y,w,h},obstacles,search){
  const pad=3,dx=w/2+pad,dy=h/2+pad;
  const free=(cx,cy)=>cx>=dx&&cx<=frames.all[2]-dx&&cy>=dy&&cy<=frames.all[3]-dy&&
    !obstacles.some(b=>cx+dx>b.x&&cx-dx<b.x+b.w&&cy+dy>b.y&&cy-dy<b.y+b.h);
  const box=(cx,cy)=>({x:cx-w/2,y:cy-h/2,w,h});
  if(search)return search(free,box,dx,dy);
  // First allow fine adjustment within the channel, then clear the wire
  // completely, with room for a visible leader back to its anchor.
  for(let d=0;d<=80;d++){
    if(d>6&&d<dy+6)continue;
    for(const side of [0,-4,4,-8,8,-12,12,-16,16]){
      if(free(x+side,y-d))return box(x+side,y-d);
      if(free(x+side,y+d))return box(x+side,y+d);
    }
  }
  return null;
}

// The master-to-Xbar run is shorter than even a single data word. Park
// the caption below its master and join its right rim to the middle of
// that run, clear of both arrowheads. Leave breaks at wire crossings.
function masterPacket(edge,{x,y,w,h,shared,held},obstacles,wires,nodes,laneCount=0){
  const master=nodes[edge.a],top=master.y+master.h;
  const [[start,portY],[end]]=edge.points;
  const portX=laneCount?Math.min((start+end)/2,start+16):(start+end)/2;
  const anchorY=portY+(laneCount?flowHalfSpread(laneCount)+2:0);
  // The downsizer pushes M1 against Reset Sync. The wide sheet leaves
  // a free bay beneath the Xbar, between the TCM bypass and APB trunk.
  if(master.id==="dma"&&nodes.down.y<master.y){
    const left=nodes.xbar.x,cy=nodes.xbar.y+nodes.xbar.h+30;
    const points=[[portX,anchorY],[portX,cy],[left,cy]];
    const span=nodes.xbar.w+26;
    if(shared){
      w=Math.min(w,span/2-4);
      if(held)return {x:left+span/2+4,y:cy-h/2,w,h,sharedWith:edge.id};
    }
    return {x:left,y:cy-h/2,w:Math.min(w,span),h,portX,
      leader:tracePath(traceRuns({points,kind:"leader"},wires,new Set()))};
  }
  let bottom=2*y-top;
  for(const b of obstacles){
    if(b.sharedWith===edge.id)continue;
    if(b.y>top&&b.x<start&&b.x+b.w>master.x)bottom=Math.min(bottom,b.y);
  }
  // At overview scales the APB terminal above DMA grows into this gap.
  const cy=(top+bottom)/2,right=portX-12;
  let left=regions[0][1]+8;
  for(const {points} of wires){
    for(let i=1;i<points.length;i++){
      const [a,b]=points[i-1],[c,d]=points[i];
      if(a===c&&a<x&&Math.min(b,d)<cy+h/2&&Math.max(b,d)>cy-h/2)left=Math.max(left,a+6);
    }
  }
  // A simultaneous response needs the half nearest the incoming port.
  if(shared){
    w=Math.min(w,(right-left)/2-4);
    if(held)return {x:(left+right)/2-4-w,y:cy-h/2,w,h,sharedWith:edge.id};
  }
  w=Math.min(w,right-left);
  const points=[[portX,anchorY],[portX,cy],[right,cy]];
  return {x:right-w,y:cy-h/2,w,h,portX,leader:tracePath(traceRuns({points,kind:"leader"},wires,new Set()))};
}

// Lane counts can move notes on every beat. Use sheet coordinates and
// cached canvas metrics even on a cold frame, without querying SVG layout.
function packetObstacles(scene,nodes,k){
  const obstacles=Object.values(nodes);
  for(const rect of scene.querySelectorAll(".pipeline-terminal rect")){
    const n=nodes[rect.closest(".device").dataset.node];
    obstacles.push({owner:n.id,x:n.x+Number(rect.getAttribute("x")),y:n.y+Number(rect.getAttribute("y")),
      w:+rect.getAttribute("width"),h:+rect.getAttribute("height")});
  }
  const port=Math.min(17.2,9/k);
  for(const el of scene.querySelectorAll(".wire-note,.region,.island-label")){
    const region=el.classList.contains("region"),island=el.classList.contains("island-label");
    if(island&&k<.75)continue;
    const size=island?12:Math.max(region?15:12,port);
    const w=textWidth(el.textContent,size,island?550:650,region?"sans":"mono");
    obstacles.push({x:+el.getAttribute("x")-(island||region?0:w/2),y:+el.getAttribute("y")-size,w,h:size*1.35});
  }
  return obstacles;
}

const flights=new WeakMap();
export function cancelPacketMotion(scene){
  for(const animation of flights.get(scene)??[])animation.cancel();
  flights.delete(scene);
}

// Search the slave run from its port back to the Xbar. The APB trunk
// runs right-to-left under the fabric, unlike the straight memory exits.
function slavePacket(route,size,obstacles,nodes){
  const run=route.runs[1],left=nodes.xbar.x+nodes.xbar.w;
  const gap=nodes.sram.x-left;
  for(let i=run.length-1;i>0;i--){
    const [x,y]=run[i-1],[u,v]=run[i];
    if(y!==v)continue;
    const span=Math.abs(u-x);
    if(span<gap&&i!==run.length-1)continue;
    const w=Math.min(size.w,u<x?span-12:gap-10);
    const anchor=u<x?u+w/2+6:Math.min(u,nodes.sram.x)-w/2-5;
    const b=placePacket({...size,w,x:anchor,y},obstacles);
    if(b)return {...b,anchorY:y,leg:i};
  }
}

// Project only onto the selected exit leg. The nearest part of the whole
// route may be inside the Xbar, especially on the folded APB trunk.
function packetStops(route,edge,box,cx,cy){
  if(edge){
    if(box.leg){
      const end=route.points.length-route.runs[1].length+box.leg;
      return [...route.points.slice(0,end),[cx,box.anchorY],[cx,cy]];
    }
    if(!route.reverse)return;
    const points=route.points.slice(0,-1);
    return [...points,[box.portX,points.at(-1)[1]],[box.portX,cy],[cx,cy]];
  }
  const points=route.points;
  // Project the dock onto the nearest segment, preserving every earlier bend.
  let distance=Infinity,stops;
  for(let i=1;i<points.length;i++){
    const [x,y]=points[i-1],[u,v]=points[i];
    const a=clamp(cx,Math.min(x,u),Math.max(x,u)),b=clamp(cy,Math.min(y,v),Math.max(y,v));
    const d=Math.hypot(cx-a,cy-b);
    if(d<distance){
      distance=d;
      stops=[...points.slice(0,i),[a,b],[cx,cy]];
    }
  }
  return stops;
}

function flightPath(points,{w,h}){
  const [,,width]=frames.all,stops=[],path=[];
  roundedPath(points,stops);
  for(const [u,v] of stops){
    // The pin link ends at the rim. Keep the travelling face above it.
    const x=clamp(u,w/2,width-w/2),y=clamp(v,h/2,nodes.serial.y-h/2-3);
    const prev=path.at(-1),span=prev?Math.hypot(x-prev.x,y-prev.y):0;
    if(!prev||span)path.push({x,y,d:prev?prev.d+span:0});
  }
  return path;
}

// All packets use the same animation clock. Try uniform travel first,
// then earlier or later progress on the same lane to clear a crossing.
function planFlights(jobs,fixed){
  if(!jobs.length)return;
  const steps=Math.ceil(Math.max(...jobs.map(j=>j.path.at(-1).d))/3);
  const separation=(a,b,p,q)=>Math.max(
    (Math.abs(p.x-q.x)-4)*2/(a.w+b.w),(Math.abs(p.y-q.y)-4)*2/(a.h+b.h));
  for(const job of jobs){
    const {path,box}=job;
    let best=-Infinity;
    for(const pace of [t=>t,t=>t*t,t=>1-(1-t)**2,t=>t**3,t=>1-(1-t)**3]){
      let j=1,clearance=Infinity;
      const samples=[];
      for(let i=0;i<=steps;i++){
        const d=pace(i/steps)*path.at(-1).d;
        while(j<path.length-1&&path[j].d<d)j++;
        const a=path[j-1],b=path[j],t=(d-a.d)/(b.d-a.d);
        const point={x:a.x+t*(b.x-a.x),y:a.y+t*(b.y-a.y),scale:1};
        for(const other of jobs){
          if(other===job)break;
          clearance=Math.min(clearance,separation(box,other.box,point,other.samples[i]));
        }
        samples.push(point);
      }
      if(clearance>best){best=clearance;job.samples=samples;}
      if(best>=1)break;
    }
  }
  // Contract around the lane centre only through a narrow passage.
  for(const [index,{samples,box}] of jobs.entries()){
    for(const [i,p] of samples.entries()){
      for(const label of fixed){
        const dx=Math.abs(p.x-label.x)-label.w/2,dy=Math.abs(p.y-label.y)-label.h/2;
        p.scale=Math.min(p.scale,Math.max(.06,2*dx/box.w,2*dy/box.h));
      }
      for(let j=0;j<index;j++){
        const other=jobs[j],q=other.samples[i],room=Math.max(.06,separation(box,other.box,p,q));
        p.scale=Math.min(p.scale,room);
        q.scale=Math.min(q.scale,room);
      }
    }
  }
}

function glide(scene,{packet,line,box,samples},duration,easing){
  const cx=box.x+box.w/2,cy=box.y+box.h/2;
  // Ease into and out of each clearance without changing the centre path.
  const limit=(a,b)=>{a.scale=Math.min(a.scale,b.scale+Math.hypot(a.x-b.x,a.y-b.y)/36);};
  for(let i=1;i<samples.length;i++)limit(samples[i],samples[i-1]);
  for(let i=samples.length-2;i>=0;i--)limit(samples[i],samples[i+1]);
  samples.at(-1).scale=1;
  const keyframes=samples.map(({x,y,scale},i)=>({
    offset:i/(samples.length-1),translate:`${x-cx}px ${y-cy}px`,
    transform:`translate(${cx}px,${cy}px) scale(${scale})`
  }));
  keyframes[0].opacity=.15;
  // An opacity-only keyframe leaves the arc-length interpolation intact.
  keyframes.splice(keyframes.findIndex(f=>f.offset>=.14),0,{offset:.14,opacity:1});
  Object.assign(keyframes.at(-1),{translate:"0px 0px",opacity:1});
  const running=flights.get(scene)??[];
  // Anchor both effects to this frame. A pending asynchronous start can
  // briefly expose the unanimated dock when the timeline rounds below zero.
  const start=scene.ownerDocument.timeline.currentTime;
  function play(element,keys,easing){
    const animation=element.animate(keys,{duration,easing,fill:"none"});
    if(start!=null)animation.startTime=start;
    running.push(animation);
  }
  play(packet,keyframes,easing);
  if(line)play(line,[{opacity:0},{offset:.75,opacity:0},{opacity:.55}],"linear");
  flights.set(scene,running);
}

function mountPacket(scene,p,b,size,anchorX,anchorY){
  const label=p.querySelector("text"),face=p.querySelector("rect");
  const {w,h}=b,cx=b.x+w/2,cy=b.y+h/2;
  p.setAttribute("transform",`translate(${cx} ${cy})`);
  face.setAttribute("x",-w/2);face.setAttribute("y",-h/2);
  face.setAttribute("width",w);face.setAttribute("height",h);
  face.setAttribute("rx",h/2);face.setAttribute("ry",h/2);
  // In narrow channels spend the side padding before condensing the glyphs.
  if(size>w-10){
    label.setAttribute("lengthAdjust","spacingAndGlyphs");
    label.setAttribute("textLength",w-10);
  }
  let line;
  if(!p.closest(".wire-background")&&(b.leader||(anchorY!=null&&!b.sharedWith&&Math.abs(anchorY-cy)>h/2))){
    line=document.createElementNS(scene.namespaceURI,"path");
    line.setAttribute("class","packet-leader");
    line.setAttribute("stroke",p.style.getPropertyValue("--ink"));
    line.setAttribute("d",b.leader??`M${anchorX} ${anchorY}V${cy-Math.sign(cy-anchorY)*h/2}`);
    p.before(line);
  }
  return {cx,cy,line};
}

// Use the same polyline as the rail, hit path and beads. Enter small at
// the port and open to full width as the face clears the last corner.
function glideLane(scene,packet,{points,axis,extent},duration){
  // Straight pins already reserve both ends for the full-size packet.
  const pin=axis&&points.length===2;
  const turnScale=Math.min(.1,16/extent);
  if(!pin){
    const [x,y]=points[0],[u,v]=points[1];
    const inset=Math.min(axis?5:3,Math.hypot(u-x,v-y)-1);
    points[0]=[x+Math.sign(u-x)*inset,y+Math.sign(v-y)*inset];
  }
  let distance=0;
  const keys=[];
  function add(x,y,scale){
    keys.push({offset:distance,transform:`translate(${x}px,${y}px) rotate(0deg) scale(${scale})`});
  }
  add(...points[0],pin?1:0);
  for(let i=1;i<points.length;i++){
    const [x,y]=points[i],[u,v]=points[i-1],leg=Math.hypot(x-u,y-v);
    const last=i===points.length-1,clear=extent/2+6;
    if(!pin&&last&&leg>clear){
      distance+=clear;
      add(u+(x-u)*clear/leg,v+(y-v)*clear/leg,1);
      distance-=clear;
    }
    distance+=leg;
    add(x,y,last?1:axis?turnScale:Math.min(.1,leg/extent));
  }
  for(const key of keys)key.offset/=distance;
  keys.at(-2).easing="cubic-bezier(.33,.33,.67,1)";
  if(!pin){
    keys[0].opacity=.15;
    keys.at(-1).opacity=1;
    keys.splice(keys.findIndex(key=>key.offset>=.14),0,{offset:.14,opacity:1});
  }
  const animation=packet.animate(keys,{duration,fill:"none"});
  const start=scene.ownerDocument.timeline.currentTime;
  if(start!=null)animation.startTime=start;
  const running=flights.get(scene)??[];
  running.push(animation);
  flights.set(scene,running);
}

function layoutPackets(scene,fontSize,{nodes,links},packets,obstacles,motion,fixed){
  if(!packets.length)return;
  // Reserve each leg before parking background captions. A wide-core M0
  // request can otherwise land on the horizontal approach to the TCM bend.
  if(motion?.corridor?.axis){
    for(const run of motion.corridor.tracks){
      for(let i=1;i<run.length;i++){
        const [x,y]=run[i-1],[u,v]=run[i];
        obstacles.push({x:Math.min(x,u)-8,y:Math.min(y,v)-8,w:Math.abs(x-u)+16,h:Math.abs(y-v)+16});
      }
    }
  }
  const visible=new Set([...scene.querySelectorAll(".trace")].map(g=>g.dataset.link));
  const flowCounts=new Map();
  for(const g of scene.querySelectorAll(".sr-flow[data-links]")){
    for(const id of g.dataset.links.split(" ")){
      visible.add(id);
      flowCounts.set(id,(flowCounts.get(id)??0)+1);
    }
  }
  const wires=links.filter(edge=>visible.has(edge.id));
  const sizes=packets.map(p=>Math.ceil([...p.querySelectorAll("tspan")].reduce((sum,part)=>
    sum+textWidth(part.textContent,Math.max(13,fontSize),part.classList.contains("packet-value")?700:600),0)));
  const jobs=[],h=clamp(Math.round(fontSize*2.1),22,25);
  packets.forEach((p,i)=>{
    const x=Number(p.dataset.x),y=Number(p.dataset.y);
    const caption=motion?.captions[i],edge=p.dataset.link&&wires.find(e=>e.id===p.dataset.link);
    const plic=caption?.wire==="xbar-plic";
    const route=caption?.channel&&motion.routes.find(r=>r.ids.includes(edge?.id??caption.wire)&&
      r.channels.has(caption.channel)&&r.reverse===caption.reverse);
    const size={x,y:plic?y+30:p.hasAttribute("data-apb")?y-32:y,w:Math.min(Number(p.dataset.width),sizes[i]+14),h,
      shared:caption?.shared,held:!caption?.channel};
    const forward=edge&&route&&!route.reverse&&route.ids.length===2;
    const dock=forward&&slavePacket(route,size,obstacles,nodes);
    const b=dock||(edge?masterPacket(edge,size,obstacles,wires,nodes,flowCounts.get(edge.id)??0):placePacket(size,obstacles));
    if(!b){p.setAttribute("visibility","hidden");return;}
    p.removeAttribute("visibility");
    obstacles.push(b);
    const {cx,cy,line}=mountPacket(scene,p,b,sizes[i],dock?b.x+b.w/2:x,b.anchorY??y);
    // Dimmed captions stay parked while the selected lanes carry the beat.
    if(!motion?.duration||motion.corridor)return;
    // CLAIM and COMPLETE follow just the PLIC leg on a parallel lane.
    // Start at the sending port, offset vertically from the AXI payload.
    const leg=plic&&route?.runs[1];
    const points=leg?[[leg.at(route.reverse?-1:0)[0],cy],[cx,cy]]:route&&packetStops(route,edge,b,cx,cy);
    const path=points&&flightPath(points,b);
    if(path?.length>1)jobs.push({packet:p,line,box:b,path,forward});
    else fixed.push({x:cx,y:cy,w:w+6,h:h+6});
  });
  planFlights(jobs,fixed);
  // The pipeline curve clears the fabric too early on outbound trips.
  // Keep concurrent packets on one clock so planned clearances hold.
  const easing=jobs.some(j=>j.forward)?"cubic-bezier(.34,.29,.57,1)":"cubic-bezier(.22,.61,.36,1)";
  for(const job of jobs)glide(scene,job,motion.duration,easing);
}

// One layout per mounted scene. Zoom changes replace the previous entry
// instead of accumulating a cache for every intermediate wheel position.
const labelLayouts=new WeakMap();

// Keep useful screen sizes at Fit without enlarging the underlying modules.
export function layoutLabels(scene,k,motion){
  cancelPacketMotion(scene);
  const downsizerActive=!!scene.querySelector(".active-downsizer");
  const sheet=motion?.sheet??replaySheet();
  const root=scene.ownerDocument.documentElement;
  const key=[k,!!motion,downsizerActive,root.lang,root.dataset.theme,fontRevision()].join("|");
  let cache=labelLayouts.get(scene);
  if(cache?.key!==key){
    cache={key,titles:new Map()};
    labelLayouts.set(scene,cache);
  }
  const {nodes}=sheet;
  const compact=k<.75;
  const eventSize=Math.min(18,9.5/k);
  scene.classList.toggle("overview",compact);
  scene.style.setProperty("--event-size",eventSize+"px");
  scene.style.setProperty("--handshake-width",Math.min(2,5*k)+"px");
  scene.style.setProperty("--name-size",Math.min(21,11/k)+"px");
  scene.style.setProperty("--port-size",Math.min(17.2,9/k)+"px");
  for(const line of scene.querySelectorAll(".packet-leader"))line.remove();
  for(const label of scene.querySelectorAll("[textLength]:not(.has-pin-widget .title,.wire-corridor text)"))label.removeAttribute("textLength");
  for(const g of scene.querySelectorAll(".pipeline-terminal")){
    const pad=g.querySelector("rect"),label=g.querySelector("text");
    const size=Math.min(17.2,Math.max(10.5,9/k)),h=Math.ceil(size)+6;
    const width=Math.ceil(label.textContent.length*size*.62)+11;
    const cx=+label.getAttribute("x");
    pad.setAttribute("width",width);pad.setAttribute("x",cx-width/2);
    pad.setAttribute("height",h);pad.setAttribute("y",+label.getAttribute("y")-3.5-h/2);
  }
  // Instrument headers have a fixed single line, independent of compact labels.
  const titles=[...scene.querySelectorAll(".device:not(.has-pin-widget) .title")];
  for(const el of titles){
    const n=nodes[el.parentNode.dataset.node];
    let layout=cache.titles.get(n.id);
    if(!layout){
      const i=compact&&n.group==="pins"?n.title.lastIndexOf(" "):-1;
      const lines=i<0?"":`<tspan x="${n.w/2}" dy="-0.52em">${n.title.slice(0,i)} </tspan><tspan x="${n.w/2}" dy="1.04em">${n.title.slice(i+1)}</tspan>`;
      layout={lines};
      cache.titles.set(n.id,layout);
    }
    if(layout.lines&&!el.childElementCount)el.innerHTML=layout.lines;
    else if(!layout.lines&&el.childElementCount)el.textContent=n.title;
    if(!el.dataset.base)el.dataset.base=el.getAttribute("y");
    if(compact&&n.id!=="xbar"&&n.id!=="core"){
      const shift=el.parentNode.querySelector(".pipeline-terminal")?4:0;
      el.setAttribute("y",n.h/2+shift);
    }else el.setAttribute("y",el.dataset.base);
  }
  // Batch cold measurements before applying any textLength or transforms.
  const packets=[...scene.querySelectorAll(".soc-packet:not([data-packet-lane])")];
  const obstacles=packets.length?packetObstacles(scene,nodes,k):[];
  for(const el of titles){
    const layout=cache.titles.get(el.parentNode.dataset.node);
    if(!layout.lines)layout.width??=el.getComputedTextLength();
  }
  for(const el of titles){
    const id=el.parentNode.dataset.node,w=nodes[id].w-10;
    if(cache.titles.get(id).width>w){
      el.setAttribute("lengthAdjust","spacingAndGlyphs");
      el.setAttribute("textLength",w);
    }
  }
  const keepClear=motion?.duration&&packets.length?titles.map(el=>{
    const id=el.parentNode.dataset.node,n=nodes[id],size=Math.max(16,Math.min(21,11/k));
    const w=Math.min(cache.titles.get(id).width??n.w,n.w-10);
    const y=n.y+Number(el.getAttribute("y"))+(compact?(id==="xbar"?22:id==="core"?10:0):-size*.32);
    return {x:n.x+n.w/2,y,w:w+10,h:size+10};
  }):[];
  layoutPackets(scene,eventSize,sheet,packets,obstacles,motion,keepClear);
  if(motion?.corridor&&motion.duration){
    for(const p of scene.querySelectorAll("[data-packet-lane]")){
      const {trip}=motion.corridor.stops[p.dataset.track];
      if(trip)glideLane(scene,p,trip,motion.duration);
    }
  }
}

// Presets fit the new space. Manual views retain their world-space centre.
export function layoutView(area,preset,old,view){
  const cx=area.l+area.w/2,cy=area.t+area.h/2;
  if(preset){
    const [l,t,w,h]=frames[preset],k=Math.min(area.w/w,area.h/h);
    return {x:cx-(l+w/2)*k,y:cy-(t+h/2)*k,k};
  }
  return {x:view.x+cx-(old.l+old.w/2),y:view.y+cy-(old.t+old.h/2),k:view.k};
}

// A normal pick pans only the clipped axes. Only explicit focus can zoom in.
export function frameTarget(area,view,target,focus=false){
  const {l,t,w,h}=area;
  const k=Math.min(focus?2.5:view.k,w/target.w,h/target.h);
  const axis=(origin,size,start,length,pos)=>{
    if(focus)return origin+size/2-(start+length/2)*k;
    const center=origin+size/2;
    return clamp(center+(pos-center)*k/view.k,origin-start*k,origin+size-(start+length)*k);
  };
  return {k,x:axis(l,w,target.l,target.w,view.x),y:axis(t,h,target.t,target.h,view.y)};
}

export function mountCamera(svg,scene,onZoom) {
  let x=0,y=0,k=1,preset="all",drag,area,context;
  const views=new Map();
  const app=svg.closest("#app");
  const [nav,rail,drawer,foot,transport]=[".mc-canvas-nav",".atlas-rail","#socDrawer","#socFoot","#socTransport"].map(s=>app.querySelector(s));
  const legend=app.querySelector("#socLegendCard");
  let flight;
  const paint=()=>{
    flight?.cancel();
    scene.setAttribute("transform",`translate(${x} ${y}) scale(${k})`);
    const {l,t,w,h}=area;
    onZoom(Math.round(100*k),{x:(l-x)/k,y:(t-y)/k,width:w/k,height:h/k},preset,k);
  };
  function position(cx,cy){
    const {l,t,w,h}=area;
    x=l+w/2-cx*k;y=t+h/2-cy*k;paint();
  }
  // Measure in SVG viewport pixels. Its origin already excludes both top bars.
  function layout(){
    const box=svg.getBoundingClientRect();
    const left=rail.getBoundingClientRect().width;
    const right=drawer.hidden?box.right:drawer.getBoundingClientRect().left;
    const top=nav.getBoundingClientRect().bottom;
    const bottom=Math.min(foot.getBoundingClientRect().top,transport.hidden?box.bottom:transport.getBoundingClientRect().top);
    const old=area;
    // The replay sheet includes its own top and bottom zone margins.
    const inset=transport.hidden?10:2;
    area={l:left+12,t:top-box.top+inset,w:Math.max(1,right-box.left-left-24),h:Math.max(1,bottom-top-2*inset)};
    Object.assign(legend.style,{right:box.right-right+12+"px",bottom:box.bottom-bottom+10+"px",
      maxWidth:area.w+"px",maxHeight:area.h+"px"});
    legend.classList.toggle("compact",area.w<290||area.h<410);
    ({x,y,k}=layoutView(area,preset,old,{x,y,k}));
    paint();
  }
  function fit(name="all"){
    preset=name;
    layout();
  }
  // Keep the old usable rectangle with the transform. layoutView then restores
  // its world centre even when the new mode has different rails or transport.
  function activate(key){
    if(context===key)return;
    if(context)views.set(context,{area,preset,x,y,k});
    context=key;
    const saved=views.get(key);
    if(saved)({area,preset,x,y,k}=saved);
    else preset="all";
    layout();
  }
  function reveal(elements,focus=false){
    const transform=()=>`translate(${x}px,${y}px) scale(${k})`;
    const start=transform();
    frame(elements,focus);
    if(focus&&scene.querySelector(".wire-corridor")&&!matchMedia("(prefers-reduced-motion: reduce)").matches)
      flight=scene.animate({transform:[start,transform()]},{duration:280,easing:"ease-out"});
  }
  function frame(elements,focus){
    if(!elements.length)return;
    layout();
    const box=svg.getBoundingClientRect();
    // Changing scale can move terminal labels and re-park packets. Check
    // their final SVG bounds once more, without zooming in a second time.
    for(let pass=0;pass<2;pass++){
      const rects=elements.filter(el=>el.isConnected&&el.getAttribute("visibility")!=="hidden")
        .map(el=>el.getBoundingClientRect()).filter(r=>r.width||r.height);
      if(!rects.length)return;
      const edge=(side,reduce)=>reduce(...rects.map(r=>r[side]));
      const left=edge("left",Math.min),top=edge("top",Math.min);
      const target={l:(left-box.left-x)/k,t:(top-box.top-y)/k,
        w:(edge("right",Math.max)-left)/k,h:(edge("bottom",Math.max)-top)/k};
      if(focus&&scene.querySelector(".wire-corridor")){
        // Include the outline, halo and overhanging terminal pads at Focus.
        target.l-=12;target.t-=12;target.w+=24;target.h+=24;
      }
      const next=frameTarget(area,{x,y,k},target,focus&&pass===0);
      const resized=Math.abs(next.k-k)>1e-6;
      if(!resized&&Math.abs(next.x-x)<.01&&Math.abs(next.y-y)<.01)return;
      preset=null;
      ({x,y,k}=next);
      paint();
      if(!resized)return;
    }
  }
  function zoom(factor,left,top) {
    preset=null;
    const {l,t,w,h}=area;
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
    // Delay capture on a wire so a stationary click reaches its path.
    const wire=e.target.closest("[data-wire-hit],[data-wire-label],[data-corridor-lane],[data-lane-tag],[data-packet-lane]");
    if(!wire)svg.setPointerCapture(e.pointerId);
    drag={dx:e.clientX-x,dy:e.clientY-y,wire,id:e.pointerId};
  });
  svg.addEventListener("pointermove",e=>{
    if(!drag||drag.id!==e.pointerId)return;
    if(!e.buttons){drag=null;return;}
    if(drag.wire){
      if(Math.hypot(e.clientX-drag.dx-x,e.clientY-drag.dy-y)<4)return;
      svg.setPointerCapture(e.pointerId);
      drag.wire=null;
    }
    preset=null;
    const cx=area.l+area.w/2,cy=area.t+area.h/2;
    x=clamp(e.clientX-drag.dx,cx-frames.all[2]*k,cx);
    y=clamp(e.clientY-drag.dy,cy-frames.all[3]*k,cy);
    paint();
  });
  for(const event of ["pointerup","pointercancel","lostpointercapture"])
    svg.addEventListener(event,()=>{drag=null;});
  const observer=new ResizeObserver(layout);
  for(const el of [svg,nav,rail,drawer,foot,transport])observer.observe(el);
  return {activate,fit,layout,zoom,reveal,center(cx,cy){preset=null;position(cx,cy);}};
}
