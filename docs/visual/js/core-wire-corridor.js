import { $, draw } from "./workbench-dom.js?v=5e832a8284d1e9ce";
import { boundaryPoint } from "./symbols.js?v=5e832a8284d1e9ce";
import { roundedPath, simplify } from "./routing.js?v=5e832a8284d1e9ce";

const leaf = path => path.split(".").at(-1);
const axi = ["AW","W","B","AR","R"];
const bus = ["REQ","WDATA","RSP"];
const phase = name => name.match(/_(aw|ar|w|b|r)(?:valid|ready|addr|len|size|burst|prot|id|data|strb|last|resp|cache|lock|qos)$/)?.[1].toUpperCase();

function body(graph,id) {
  const owner=graph.model.canvasId(id);
  return graph.logicBlocks?.byMember.get(owner) ?? graph.model.nodeById.get(owner);
}

// A port binding is one field, not two signals. A mux can also list the
// same select input once per output. Keep all paths for the sample table.
function fieldsFor(graph, edges, start) {
  const fields = new Map();
  function visit(edge) {
    const pins = edge.pins ?? edge.signals;
    if (!pins && edge.members) {
      for (const id of edge.members) visit(graph.linkEls.get(id).e);
      return;
    }
    const reverse = body(graph,edge.from) !== start;
    for (const [i,pin] of (pins ?? graph.session.pins(edge)).entries()) {
      const [path,target] = pin.replace("（经组合逻辑）","").split(" → ");
      const member = graph.linkEls.get(edge.members?.[i])?.e;
      const back = reverse !== !!member?.reverse;
      const key = (back ? "-" : "+")+path;
      if (!fields.has(key)) fields.set(key,{path,name:leaf(path),back,edge,paths:new Set([path])});
      const field = fields.get(key);
      if (target) field.paths.add(target);
      for (const driver of edge.fieldDrivers?.[i] ?? []) field.paths.add(driver);
    }
  }
  edges.forEach(visit);
  return [...fields.values()];
}

function role({name:n,back,edge},has) {
  if (/^(npc|pc|pc_plus4)$/.test(n)) return n==="npc" ? "NPC" : "PC";
  if (back && has(/^(bru|lsu|csr|dvu|mlu)_op$/)) return "INTERLOCK";
  if (/^dbus_wdata$/.test(n)) return "WDATA";
  if (/^[id]bus_rdata$/.test(n)) return "RDATA";
  if (/^score_/.test(n)) return n.includes("hazard") ? "HAZARD" : n.includes("mark") ? "MARK" : "QUERY";
  if (/^inst_/.test(n) && has(/^inst_ready$/)) return n==="inst_ready" ? "READY" : "INST";
  if (/redirect/.test(n)) return /valid/.test(n) ? "VALID" : "TARGET";
  if (/^(?:rf_)?rs[12]/.test(n)) return n.match(/rs[12]/)[0].toUpperCase();
  if (/^wb\d?_/.test(n)) {
    if (has(/fault|mis_|trap|retire|redirect|interlock/)) return "WB";
    return /data/.test(n) ? "WDATA" : "ADDR/EN";
  }
  if (back && /ready|active|in_flight|request|cfg_wr/.test(n)) return "READY/CTRL";
  if (/fault|trap|^mis_/.test(n) && has(/^wb/)) return /fault|trap/.test(n) ? "FAULT" : "CTRL";
  if (/^(?:alu|mul)_[ab]$|^[ab]_q$|^divi(?:dend|sor)$/.test(n))
    return /_a$|^a_q|dividend/.test(n) ? "A" : "B";
  if (/^irq_/.test(n)) return n.slice(4).toUpperCase();
  if (n==="mtvec") return "MTVEC";
  if (n==="trap_mepc") return "MEPC";
  if (n==="int_request") return "IRQ";
  if (has(/^int_cause$/) && /^trap_m(cause|tval)$/.test(n)) return "TRAP";
  if (/cause/.test(n)) return "CAUSE";
  if (/tval/.test(n)) return "TVAL";
  if (/^d_|^is_/.test(n)) {
    if (/load|store|cbo/.test(edge.classFlag ?? n)) return "MEM";
    if (/csr/.test(n)) return "CSR";
    if (/mul|div|rem/.test(n)) return "MUL/DIV";
    return "OP/CTRL";
  }
  if (/^imm_|_(imm|pc|target|inst)$/.test(n)) return "IMM/PC";
  if (/^writes_rd$/.test(n)) return "EN";
  if (/(^|_)rd$/.test(n)) return "RD";
  if (/valid$/.test(n) && !has(/_op$/)) return "VALID";
  if (/addr/.test(n) && !has(/_op$/)) return "ADDR";
  if (/target|result|taken|done|known/.test(n)) return n.split("_").at(-1).toUpperCase();
  return "OP/CTRL";
}

export function splitLanes(graph,edges,carrier) {
  const fields = fieldsFor(graph,edges,body(graph,carrier.e.from));
  if (fields.length < 2) return null;
  const has = re => fields.some(f=>re.test(f.name));
  const order = has(/_(?:aw|ar)valid$/) ? axi :
    has(/_(?:rdata|fault)$/) && has(/_valid$/) && has(/_ready$/) ? bus : null;
  const lanes = [];
  for (const f of fields) {
    let name, back = f.back;
    if (order === axi) {
      name = phase(f.name);
      if (!name) return null;
      back = name==="R" || name==="B";
    } else if (order === bus) {
      back = /_(ready|rdata|fault)$/.test(f.name);
      name = back ? "RSP" : /_(wdata|wmask)$/.test(f.name) ? "WDATA" : "REQ";
    } else name = role(f,has);
    let lane = lanes.find(l=>l.name===name && l.back===back);
    if (!lane) {
      lane = {name,back,fields:[]};
      lanes.push(lane);
    }
    lane.fields.push(f);
  }
  if (has(/_op$/)) {
    const roles=["OP/CTRL","IMM/PC","RD","INTERLOCK"];
    lanes.sort((a,b)=>roles.indexOf(a.name)-roles.indexOf(b.name));
  }
  if (order) lanes.sort((a,b)=>order.indexOf(a.name)-order.indexOf(b.name));
  else if (lanes.length===1) {
    // A homogeneous bundle still has distinct pins. Use the real field
    // names for small groups, and keep larger opcode families together.
    const [{back}] = lanes;
    return fields.length<=4 ? fields.map(f=>({name:f.name.toUpperCase(),back,fields:[f]})) :
      [fields.slice(0,1),fields.slice(1)].map((group,i)=>({name:i ? "OTHER" : group[0].name.toUpperCase(),back,fields:group}));
  }
  while (lanes.length>4 && !order) {
    const last = lanes.pop();
    const peer = lanes.find(l=>l.back===last.back && l.name==="OTHER") ?? lanes.findLast(l=>l.back===last.back);
    if (!peer) { lanes.unshift(last); continue; }
    peer.name="OTHER";
    peer.fields.push(...last.fields);
  }
  return lanes;
}

const nonzero = f => f.value!=null && /[1-9a-f]/i.test(f.value);
const payloadName = /(?:addr|data|resp|bits|target|_pc|(?:^|_)rd|(?:^|_)rs[12]|_op|cause)$/;

function payloadField(lane,available,trace) {
  const candidates=available.filter(f=>trace.width(f.path)>1 && payloadName.test(f.name));
  if (lane.name!=="QUERY") return candidates[0];
  // Instruction bits may alias a nonzero rs index even when that port is unused.
  const used=candidates.filter(f=>{
    const enable=f.name.replace(/_(rd|rs[12])$/,(_,reg)=>reg==="rd" ? "_writes_rd" : "_uses_"+reg);
    const gate=lane.fields.find(g=>g.name===enable);
    return !gate || gate.value==="1";
  });
  return used.find(f=>nonzero(f) && f.changed) ?? used.find(nonzero) ?? used[0];
}

function sampleLanes(lanes,graph) {
  const {program,k} = graph.session.player, {trace} = program;
  const read = path => trace.has(path) ? trace.value(path,k) : null;
  const fields = lanes.flatMap(l=>l.fields);
  for (const f of fields) {
    const raw = read(f.path);
    f.value = raw!=null && /^[0-9a-f]+$/i.test(raw) ? raw : null;
    const before = k && f.value!=null && trace.value(f.path,k-1);
    f.changed = f.value!=null && !!before && /^[0-9a-f]+$/i.test(before) && raw!==before;
  }
  const bit = (list,re) => list.find(f=>re.test(f.name))?.value;
  const memory = lanes.some(l=>l.name==="REQ");
  const instruction = lanes.some(l=>l.name==="INST");
  for (const lane of lanes) {
    const local = lane.fields;
    const channel = axi.includes(lane.name) && phase(local[0].name);
    const controls = memory || instruction ? fields : local;
    const valid = bit(controls,/valid$/), ready = bit(controls,/ready$/);
    const writing = bit(fields,/_write$/)==="1";
    const enabled = !memory || lane.name!=="WDATA" || writing;
    const waiting = (channel || memory || instruction) && enabled && valid==="1" && ready==="0";
    const returning = memory && lane.name==="RSP" && !waiting && !writing &&
      graph.dataflow.events.some(e=>e.bus===local[0].edge && e.state==="fired" &&
        e.fields.some(f=>/rdata$/.test(f.src) && (f.cycle==null || f.cycle===k)));
    let active;
    if (channel || memory || instruction) {
      active = returning || enabled && valid==="1" && ready==="1";
    } else {
      const driven=local.some(f=>graph.dataflow.active.has(f.edge.id));
      const changed=local.some(f=>f.changed);
      active=driven || (changed && local.some(nonzero));
      const valids=local.filter(f=>/valid$/.test(f.name));
      if (valids.length && lane.name!=="INTERLOCK") active=valids.some(f=>f.value==="1");
    }
    const available = local.filter(f=>f.value!=null && (!memory || !/rdata$/.test(f.name) || returning));
    const flags=local.every(f=>trace.has(f.path) && trace.width(f.path)===1);
    const asserted=flags ? available.find(f=>f.changed && nonzero(f)) ?? available.find(nonzero) : null;
    let data=asserted ?? payloadField(lane,available,trace);
    if (!data && lane.name!=="QUERY")
      data=available.find(f=>/ready$/.test(f.name)) ?? available.find(f=>f.changed) ?? available.find(nonzero) ?? available[0];
    lane.status = !data ? "idle" : waiting ? "wait" : active ? "active" : "idle";
    if (asserted) lane.value=asserted.name.replace(/^(?:d_|is_|irq_|score_)/,"").toUpperCase();
    else if (data) lane.value=trace.width(data.path)>1 ? "0x"+data.value.replace(/^0+(?=.)/,"") : data.value;
    else lane.value="—";
    lane.title = [...new Set(local.flatMap(f=>[...f.paths]))].map(path=>{
      const raw=read(path);
      return path+" · "+(raw==null ? "—" : "0x"+raw);
    }).join("\n");
  }
}

const clamp = (v,lo,hi) => Math.max(lo,Math.min(hi,v));

// Work entirely in diagram coordinates. Intersect neighbouring offset runs
// at each elbow, then dock each individual rail on the actual symbol outline.
function layout(entry,ends,count) {
  const points = simplify(entry.points), mid=(count-1)/2;
  const runs = points.slice(1).map((b,i)=>{
    const a=points[i], vertical=a.x===b.x;
    const [axis,cross]=vertical ? ["y","x"] : ["x","y"];
    const sign=Math.sign(b[axis]-a[axis]);
    return {axis,cross,vertical,sign,normal:vertical ? -sign : sign,
      length:Math.abs(b[axis]-a[axis]),center:a[cross],lo:-Infinity,hi:Infinity};
  });
  const longest = runs.reduce((a,b)=>a.length>=b.length ? a : b);

  for (const [i,end] of ends.entries()) {
    const run=i ? runs.at(-1) : runs[0], c=run.cross;
    const size=run.vertical ? end.w : end.h;
    run.lo=Math.max(run.lo,end[c]+4);
    run.hi=Math.min(run.hi,end[c]+size-4);
  }
  for (const [i,r] of runs.entries()) {
    // Keep the inner track on its own side of short terminal stubs.
    if (i===1 || i===runs.length-2) {
      for (const j of new Set([0,runs.length-1])) {
        if (Math.abs(i-j)!==1) continue;
        const tip=points[j ? points.length-1 : 0][r.cross], sign=runs[j].sign*(j ? -1 : 1);
        if (sign>0) r.lo=Math.max(r.lo,tip+7);
        else r.hi=Math.min(r.hi,tip-7);
      }
    }
    r.pitch=Math.min(longest.length<55 ? 11 : 14,Math.max(3,(r.hi-r.lo)/(count-1)));
    r.center=clamp(r.center,r.lo+mid*r.pitch,r.hi-mid*r.pitch);
  }
  // For a U-turn the two offsets eat into the same run. Shrink that
  // pair of pitches together before the innermost elbow can fold back.
  for (let i=1;i<runs.length-1;i++) {
    const a=runs[i-1], b=runs[i+1];
    const length=(b.center-a.center)*runs[i].sign;
    const cost=mid*Math.abs(a.pitch*a.normal-b.pitch*b.normal);
    if (cost && cost>length-2) {
      const factor=clamp((length-2)/cost,0,1);
      a.pitch*=factor;
      b.pitch*=factor;
    }
  }
  function track(offset) {
    const path=points.map((p,i)=>{
      const q={...p};
      for (const r of [runs[i-1],runs[i]]) if(r) q[r.cross]=r.center+r.normal*r.pitch*offset;
      return q;
    });
    for (const [i,end] of ends.entries()) {
      const r=i ? runs.at(-1) : runs[0], q=i ? path.at(-1) : path[0];
      const dir=(i ? -1 : 1)*r.sign;
      const side=r.vertical ? (dir>0?"bottom":"top") : (dir>0?"right":"left");
      const fraction=(q[r.cross]-end[r.cross])/(r.vertical ? end.w : end.h);
      const dock=boundaryPoint(end.geometry,side,fraction);
      q[r.axis]=end[r.axis]+dock[r.axis];
    }
    return path;
  }
  const tracks=Array.from({length:count},(_,i)=>track(i-mid));
  // Docking can shorten the nominal longest run. Use the longest straight
  // interval shared by all rails, leaving the marker and both bends free.
  const best=runs.map(({axis,cross,vertical,pitch,sign,normal},index)=>{
    const spans=tracks.map(path=>[path[index][axis],path[index+1][axis]].sort((a,b)=>a-b));
    const start=Math.max(...spans.map(a=>a[0])), end=Math.min(...spans.map(a=>a[1]));
    // Reserve the six-unit marker, the outline stroke and a clear gap.
    const inset=Math.min(10,(end-start)/3);
    const lo=start+inset, hi=end-inset;
    return {index,axis,cross,vertical,pitch,lo,hi,sign,normal};
  }).reduce((a,b)=>a.hi-a.lo>=b.hi-b.lo ? a : b);
  if (best.normal<0) tracks.reverse();
  return {...best,tracks,center:track(0)};
}

const translate = (x,y) => "translate("+x+"px,"+y+"px)";
function capsule(parent,cls,vertical,length,thickness) {
  const g=draw(parent,"g",{class:cls});
  const [width,height]=vertical ? [thickness,length] : [length,thickness];
  draw(g,"rect",{x:-width/2,y:-height/2,width,height,rx:Math.min(3,thickness/2)});
  const text=draw(g,"text",{"text-anchor":"middle","dominant-baseline":"central"});
  return {g,set(label) {
    text.replaceChildren();
    if (!label) return;
    const size=Math.min(7.4,thickness*.82);
    if (vertical) {
      const step=Math.min(7,(height-2)/label.length);
      text.style.fontSize=Math.min(size,step)+"px";
      Array.from(label,(ch,i)=>draw(text,"tspan",{x:0,y:(i-(label.length-1)/2)*step},ch));
    } else {
      text.style.fontSize=Math.min(size,(width-2)/(label.length*.63))+"px";
      text.textContent=label;
    }
  }};
}

function drawTracks(root,layout,lanes) {
  const {tracks,center,index,axis,cross,vertical,pitch,lo,hi,sign}=layout;
  const marker=draw(draw(root,"defs",{}),"marker",{id:"core-lane-tip",markerUnits:"userSpaceOnUse",
    markerWidth:6,markerHeight:6,refX:1,refY:3,orient:"auto"});
  draw(marker,"path",{d:"M0 0L6 3L0 6Z",fill:"context-stroke"});
  draw(root,"path",{class:"lane-sheet",d:roundedPath(center),"stroke-width":pitch*(lanes.length-1)+11});
  const room=Math.max(0,hi-lo), compact=room<52;
  // Measure the same monospace face once per label, only when routing.
  const metrics=vertical ? null : document.createElement("canvas").getContext("2d");
  if (!vertical) metrics.font="650 6.72px ui-monospace, monospace";
  return lanes.map((lane,i)=>{
    const path=tracks[i],dir=sign*(lane.back ? -1 : 1);
    const group=draw(root,"g",{"data-corridor-lane":lane.name,"data-dir":lane.back?"←":"→","data-index":i});
    const title=draw(group,"title",{});
    const rail=lane.back ? path.slice().reverse() : path.slice();
    const end=rail.at(-1),prev=rail.at(-2),along=end.x===prev.x?"y":"x";
    rail[rail.length-1]={...end,[along]:end[along]-Math.sign(end[along]-prev[along])*5};
    draw(group,"path",{class:"lane-rail",d:roundedPath(rail),"marker-end":"url(#core-lane-tip)"});
    draw(group,"path",{class:"lane-hit",d:roundedPath(path),"stroke-width":pitch});
    const at=along=>{
      const p={[axis]:along,[cross]:path[index][cross]};
      return translate(p.x,p.y);
    };
    if (room<8) return {group,title};
    const short=({QUERY:"QRY",HAZARD:"HAZ",MARK:"MRK",INTERLOCK:"ILK",READY:"RDY",TARGET:"TGT",
      VALID:"VAL","OP/CTRL":"OP","IMM/PC":"IMM",WDATA:"WD","ADDR/EN":"ADR","MUL/DIV":"M/D",
      D_CBO_INVAL:"INV",D_CBO_CLEAN:"CLN",D_CBO_FLUSH:"FLS",IS_STORE:"ST",IS_LOAD:"LD",IS_CBO:"CBO"})[lane.name] ?? lane.name;
    const length=vertical ? (room<30 ? 1 : 3) : compact ? 4 : 6;
    const label=(lane.name.length>length ? short : lane.name).slice(0,length);
    const natural=vertical ? 3+6*label.length : 7+metrics.measureText(label).width;
    const tagSize=Math.min(natural,room*.4);
    const tag=capsule(group,"lane-tag",vertical,tagSize,Math.min(pitch-1.6,vertical?8.5:8.2));
    tag.set(label);
    const origin=dir>0 ? lo : hi;
    tag.g.style.transform=at(origin+dir*tagSize/2);
    const gap=Math.min(2,room*.15);
    const free=room-tagSize-gap;
    const size=Math.min(vertical ? 29 : 46,free-Math.max(1,free*.08));
    const pill=capsule(group,"lane-packet",vertical,size,Math.min(pitch-1.6,10));
    const start=at(origin+dir*(tagSize+gap+size/2)),stop=at((dir>0 ? hi : lo)-dir*size/2);
    pill.g.style.transform=stop;
    return {group,title,pill,start,stop,limit:Math.max(1,Math.floor((size-2)/(vertical ? 4.5 : 3.4)))};
  });
}

function brief(value,limit) {
  if (limit===1 && value.length>1) return "…";
  if (value.length<=limit) return value;
  if (!value.startsWith("0x")) return value.slice(0,limit-1)+"…";
  const hex=value.slice(2);
  if (limit>=5) return "0x…"+hex.slice(3-limit);
  return "…"+hex.slice(1-limit);
}

export class CoreWireCorridor {
  constructor(graph) {
    this.graph=graph;
    const cancel=()=>clearTimeout(this.pending);
    window.addEventListener("pointerdown",cancel,true);
    window.addEventListener("keydown",ev=>{
      cancel();
      if (ev.key==="Escape" && this.open) {
        ev.preventDefault();
        ev.stopPropagation();
        graph.select(null);
      }
    },true);
    for (const id of ["edit","editWiringToggle"]) $(id).addEventListener("change",()=>{
      if (this.open) graph.select(null);
    },true);
    // Even a delayed replaceState can force SVG layout between two slow
    // slider inputs. Keep the bookmark at the last committed cycle until up.
    const {session}=graph, sync=session.syncLocation.bind(session);
    session.syncLocation=()=>{
      if (!this.dragging) sync();
    };
    $("cycleSlider").addEventListener("pointerdown",()=>{
      if (!this.open) return;
      this.stop();
      clearTimeout(session.locationTimer);
      this.dragging=true;
    });
    const released=()=>{
      if (!this.dragging) return;
      this.dragging=false;
      graph.dataflow.invalidate();
      sync();
    };
    for (const event of ["pointerup","pointercancel","blur"]) window.addEventListener(event,released);
    $("speedSelect").addEventListener("change",()=>{
      const speed=+$("speedSelect").value;
      if (speed>=4) this.stop();
      else for (const a of this.animations) a.updatePlaybackRate(speed*a.effect.getTiming().duration/360);
    });
    matchMedia("(prefers-reduced-motion: reduce)").addEventListener("change",()=>this.stop());
  }

  animations=[];
  get available() {
    const g=this.graph;
    return g.readerWires?.reading && !g.authoring && !g.logic && !g.session.player?.replayStep;
  }

  describe(kind,id) {
    const g=this.graph;
    if (!this.available || $("wireVisibility").value==="none") return null;
    const edges=g.readerWires.edges({kind,id});
    if (!edges?.length) return null;
    const first=g.linkEls.get(edges[0].id);
    const carrier=kind==="pair" ? g.pairWires.conductor(first) : first;
    if (!carrier.points?.length || carrier.blockInternal || g.wireHidden(carrier.e.id)) return null;
    const endpoint=key=>body(g,key);
    const ends=[endpoint(carrier.e.from),endpoint(carrier.e.to)];
    if (kind==="wireGroup" && !edges.every(e=>ends.includes(endpoint(e.from)) && ends.includes(endpoint(e.to)))) return null;
    const lanes=splitLanes(g,edges,carrier);
    return lanes && {kind,id,carrier,edges,ends,lanes};
  }

  // Defer the probe and Fit until the second click can no longer be
  // intercepted by the newly opened inspector, a card or a moved path.
  pick(edge,event,select) {
    if (!this.available || !event?.detail) return false;
    const g=this.graph, pair=g.readerWires.pair(edge);
    const spec=this.describe(pair ? "pair" : edge.members ? "bundle" : "link",pair?.id ?? edge.id);
    return this.pickSpec(spec,event,select);
  }

  pickSpec(spec,event,select) {
    if (!spec || !event?.detail) return false;
    clearTimeout(this.pending);
    if (event.detail===2) {
      window.getSelection()?.removeAllRanges();
      this.expand(spec);
    }
    else this.pending=setTimeout(select,280);
    return true;
  }

  expand(spec,index) {
    const g=this.graph;
    if (!this.available) return;
    this.close();
    this.open=spec;
    this.selected=index;
    const {kind,id,edges,carrier,ends}=spec;
    for (const e of edges) if (g.expanded.has(e.id)) g.setBundleOpen(e.id,false);
    this.ids=new Set(edges.map(e=>e.id));
    for (const [key,card] of g.probes.cards)
      if (this.ids.has(card.target) || (card.kind===kind && card.target===id)) g.probes.close(key);
    g.hideTip();
    g.hoverConnections(null);
    g.svg.classList.add("corridor-on");
    for (const end of ends) (end.g ?? g.nodeEls.get(end.id).g).classList.add("corridor-end");
    for (const e of edges) g.linkEls.get(e.id).g.classList.add("corridor-source");
    for (const [key,el] of g.captions)
      if (g.captionOwners.get(key).every(id=>this.ids.has(id))) el.classList.add("corridor-source");
    this.root=draw(g.root,"g",{class:"core-corridor reference-bundle layer-"+carrier.e.layer});
    this.root.addEventListener("pointerdown",ev=>ev.stopPropagation());
    this.root.addEventListener("click",ev=>{
      const target=ev.target.closest("[data-index]");
      if (target) this.highlight(+target.dataset.index,true);
    });
    g.dataflow.invalidate();
    this.inspect();
    if ($("inspectorPanel").classList.contains("is-collapsed")) $("inspectorRail").click();
    // Only pan if the new panel would cover a terminal. Inspecting either
    // endpoint afterwards leaves the current zoom and pan untouched.
    const {x,y,k}=g.view, width=g.visibleWidth(), height=g.visibleHeight();
    const boxes=ends.map(end=>end.g ? end : g.body(end.id));
    const dx=Math.min(0,width-16-x-k*Math.max(...boxes.map(b=>b.x+b.w)));
    const dy=Math.min(0,height-16-y-k*Math.max(...boxes.map(b=>b.y+b.h)));
    if (dx || dy) g.setCameraView({x:x+dx,y:y+dy,k});
  }

  inspect() {
    this.graph.select(this.open.kind,this.open.id);
  }

  matches(selection) {
    return !!selection && this.open?.kind === selection.kind && this.open?.id === selection.id;
  }

  beforeSelect(kind,id) {
    clearTimeout(this.pending);
    if (!this.open || this.matches({kind,id})) return;
    if (kind==="node" && this.open.ends.includes(body(this.graph,id))) return;
    this.close();
  }

  stop() {
    for (const a of this.animations) a.cancel();
    this.animations=[];
  }

  close() {
    clearTimeout(this.pending);
    if (!this.open) return;
    this.stop();
    this.root.remove();
    this.dragging=false;
    const g=this.graph;
    g.svg.classList.remove("corridor-on");
    for (const node of g.svg.querySelectorAll(".corridor-end,.corridor-source"))
      node.classList.remove("corridor-end","corridor-source");
    this.open=this.root=this.ids=this.tracks=this.points=this.selected=this.cycle=this.program=null;
    g.dataflow.invalidate();
  }

  highlight(index,scroll) {
    this.selected=index;
    if (scroll && !this.matches(this.graph.selected)) this.inspect();
    this.tracks.forEach(({group},i)=>group.classList.toggle("lane-selected",i===index));
    for (const b of $("content").querySelectorAll("[data-lane-group]")) {
      const on=+b.dataset.laneGroup===index;
      b.setAttribute("aria-pressed",String(on));
      if (scroll && on) b.scrollIntoView({block:"center"});
    }
  }

  sample(spec) {
    if (this.graph.session.player?.program) sampleLanes(spec.lanes,this.graph);
    else for (const lane of spec.lanes) {
      lane.status="idle";
      lane.value="—";
      lane.title="";
      for (const field of lane.fields) {field.value=null;field.changed=false;}
    }
    return spec.lanes;
  }

  sync() {
    if (!this.open) return;
    const g=this.graph, {carrier,lanes,ends}=this.open;
    if (!this.available || g.wireHidden(carrier.e.id) || $("wireVisibility").value==="none") {
      this.close();
      if (g.readerWires?.reading && g.selected) g.session.inspector.inspect(g.selected.kind,g.selected.id,false);
      return;
    }
    // The Dispatch strip is underneath the focused sheet. Hide its owner
    // too so the deferred strip measurer has no work while scrubbing.
    if (g.gating) g.gating.root.hidden=true;

    for (const part of [...g.fanoutParts,...g.routeMarks])
      if (part.owners.every(id=>this.ids.has(id))) part.el.classList.add("corridor-source");
    const {k,program,scrubbing}=g.session.player ?? {};
    const moved=this.points!==carrier.points;
    if (moved) {
      this.points=carrier.points;
      this.root.replaceChildren();
      const bodies=ends.map(end=>end.g ? end : {...end,...g.body(end.id)});
      this.tracks=drawTracks(this.root,layout(carrier,bodies,lanes.length),lanes);
      this.highlight(this.selected,false);
    }
    if (!moved && this.cycle===k && this.program===program) return;
    this.stop();
    const speed=+$("speedSelect").value;
    const animate=!moved && this.cycle!==k && this.program===program && !scrubbing && !this.dragging &&
      !g.dragged && !g.dataflow.reduced && speed<4;
    this.cycle=k;
    this.program=program;
    this.sample(this.open).forEach(({name,status,title,value},i)=>{
      const {group,title:tip,pill,start,stop,limit}=this.tracks[i];
      group.dataset.state=status;
      tip.textContent=name+" "+group.dataset.dir+" · "+status.toUpperCase()+"\n"+title;
      if (!pill) return;
      if (status==="idle") {
        pill.set("");
        return;
      }
      pill.set(brief(status==="wait" ? "WAIT" : value,limit));
      if (animate && status==="active")
        this.animations.push(pill.g.animate([{transform:start},{transform:stop}],{duration:360/speed,easing:"ease-out"}));
    });
  }
}
