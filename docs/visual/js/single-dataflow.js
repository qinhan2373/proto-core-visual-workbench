import { WorkbenchDataflow } from "./workbench-dataflow.js?v=si-canvas-2";
import { axiPhase } from "./multi-bus.js?v=5e832a8284d1e9ce";
import { parsePathPoints } from "./dataflow.js?v=si-owners-1";
import { formatValue } from "./data.js?v=5e832a8284d1e9ce";
import { placeSignalLabels } from "./signal-labels.js?v=5e832a8284d1e9ce";
import { updateSharedInk } from "./single-wire-ink.js?v=si-owners-1";
import { animateCoreChips, coreOwners, drawCoreFlows, placeCoreArrows } from "./core-flow-beads.js";

const unitValid = /^(bru|alu|lsu|mlu|dvu|csr)_valid$/;
const shortNames = {
  rf_rs1_read_addr:"rs1", rf_rs2_read_addr:"rs2", rf_rs1_data:"v1", rf_rs2_data:"v2",
  inst_bits:"", inst_addr:"pc", alu_op:"op", wb_data:"wb", wb0_data:"wb", wb1_data:"wb",
  alu_rd:"rd", lsu_rd:"rd", mlu_rd:"rd", dvu_rd:"rd", csr_rd:"rd",
  score_mark_addr:"mark", score_mark_valid:"mark_en", score_clear_mask:"clr", score_hazard:"hazard"
};

function compactValue(value,width) {
  return formatValue(value,width).replace(/ /g,"").replace(/^0x0+(?=[\da-f])/i,"0x");
}

function corePriority(bus) {
  if ([bus.from,bus.to].some(n=>n==="redirect_select" || n==="redirect")) return 0;
  if (bus.layer === "writeback") return 0.2;
  if (bus.layer === "operand") return 1;
  if (bus.id === "ifu--dispatch") return 1.1;
  if (bus.layer === "instruction") return 1.2;
  return 1.5;
}

// Relay the sampled wb0 mux handoff; cache channels have independent handshakes.
export class SingleDataflow extends WorkbenchDataflow {
  followValues = true;
  tokenClearance = 8;
  labelLimit = 16;
  get restrictToSelection() {
    return this.graph.session.app.classList.contains("atlas-spotlight");
  }
  foldedFeedback = true;

  constructor(graph,pins) {
    super(graph,pins);
    if (!graph.session.architecture.config.wide) import("./core-wire-corridor.js").then(({CoreWireCorridor})=>{
      graph.corridor=new CoreWireCorridor(graph);
    });
    globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").addEventListener("change",event=>{
      this.reduced=event.matches;
      this.sync(true);
    });
    const target=el=>el?.closest?.(".flow-chip[data-si-instruction], .si-dispatch-control [data-si-instruction]");
    const hover=el=>{
      if(this.hoverSource===el) return;
      const wasBoard=this.hoverSource?.closest(".wide-control");
      this.hoverSource=el;
      if(this.program?.config?.wide && (wasBoard || el?.closest(".wide-control"))) this.sync(true);
      else this.syncInstructionFocus();
    };
    // An SVG path or caption may be replaced while under the pointer. In that
    // case the removed element receives no pointerleave.
    graph.svg.closest(".graph-wrap").append(graph.tooltip);
    const dismiss=()=>graph.hideTip();
    graph.session.app.addEventListener("pointerdown",dismiss,true);
    graph.session.app.addEventListener("click",dismiss,true);
    graph.session.app.addEventListener("focusin",event=>{ if(!graph.svg.contains(event.target)) dismiss(); });
    graph.svg.addEventListener("pointerleave",dismiss);
    graph.session.app.addEventListener("pointerover",event=>{
      if(!event.target.closest(".edge,.mc-caption,.flow-chip,.shared-branch,.operand-tap,.class-tap")) dismiss();
    });
    graph.session.app.addEventListener("pointerover",ev=>hover(target(ev.target)));
    graph.session.app.addEventListener("pointerout",ev=>hover(target(ev.relatedTarget)));
  }

  gateFocus() {
    const {gating,selected,session}=this.graph;
    if(selected?.kind!=="state")return false;
    const player=session.player;
    if(player?.program?.config?.wide && !player.program.frames[player.k]?.byInstruction.has(session.dispatchCheck?.instruction))return false;
    return gating?.open ? gating.focus : session.dispatchCheck?.focus;
  }

  trackedInstruction() {
    const {session}=this.graph, player=session.player;
    const hovering=this.hoverSource?.isConnected ? Number(this.hoverSource.dataset.siInstruction) : null;
    if(!player?.program || (!player.program.config?.wide && this.gateFocus())) return null;
    const locked=this.gateFocus() ? session.dispatchCheck?.instruction : null;
    const id=locked ?? hovering ?? this.graph.stepReading?.trackedId ?? (!this.graph.selected && !session.app.classList.contains("timeline-collapsed") ? player.detail?.selected : null);
    return player.program.frames[player.k]?.byInstruction.has(id) ? id : null;
  }

  syncInstructionFocus() {
    const {svg,session,model,linkEls,nodeEls,captionOwners,captions,pairWires}=this.graph;
    const player=session.player, id=this.trackedInstruction();
    const frame=player?.program?.frames[player.k];
    const parts=!session.app.matches(".mc-timing,.single-mode") && frame?.byInstruction.get(id);
    if(!parts && !svg.classList.contains("si-instruction-focus")) return;
    const marked=new Set();
    if(parts) {
      for(const node of parts.residents) marked.add(nodeEls.get(model.canvasId(node))?.g);
      const wires=new Set(parts.links);
      for(const link of parts.links) {
        const entry=linkEls.get(link);
        if(!entry) continue;
        // Endpoints of a retirement-only route do not participate on Pipeline.
        for(const node of [entry.e.from,entry.e.to]) marked.add(nodeEls.get(model.canvasId(node))?.g);
        const carrier=pairWires?.conductor(entry) ?? entry;
        wires.add(carrier.e.id);
        marked.add(carrier.g);
      }
      // One folded conductor may carry several instructions. Include its
      // physical wire even when the packet belongs to a cache-side hop.
      for(const item of svg.querySelectorAll("[data-flow-link]")) {
        if(!item.dataset.siInstruction?.split(" ").includes(String(id))) continue;
        marked.add(item);
        if(item.classList.contains("core-flow")) {
          wires.add(item.dataset.flowLink);
          marked.add(linkEls.get(item.dataset.flowLink)?.g);
        }
      }
      for(const [key,caption] of captions ?? [])
        if(captionOwners.get(key).some(link=>wires.has(link))) marked.add(caption);
    }
    for(const item of svg.querySelectorAll(".si-instruction-member"))
      if(!marked.has(item)) item.classList.remove("si-instruction-member");
    for(const item of marked) item?.classList.add("si-instruction-member");
    svg.classList.toggle("si-instruction-focus",Boolean(parts));
    this.syncSharedInk();
  }

  routeAttrs(item) {
    const attrs=super.routeAttrs(item);
    if(Number.isInteger(item?.instruction) && item.captionPrefix) attrs["data-si-instruction"]=item.instruction;
    return attrs;
  }

  sync(force) {
    super.sync(force);
    this.syncCameraInk();
    this.syncInstructionFocus();
  }

  syncCameraInk() {
    const {svg,linkEls,captions,captionOwners}=this.graph;
    // Include the core-facing request/response wires in the memory camera.
    if (this.graph.workbench?.camera==="memory") {
      for (const {e,g} of linkEls.values()) if (e.layer==="memory") g.classList.remove("camera-dim");
    }
    const dimmed=id=>linkEls.get(id)?.g.classList.contains("camera-dim");
    for (const ink of svg.querySelectorAll("[data-flow-link]"))
      ink.classList.toggle("camera-dim",!!dimmed(ink.dataset.flowLink));
    for (const {el,owners} of this.graph.routeMarks ?? []) el.classList.toggle("camera-dim",owners.every(dimmed));
    for (const [id,caption] of captions ?? []) {
      const owners=captionOwners.get(id);
      caption.classList.toggle("camera-dim",!!owners?.length && owners.every(dimmed));
    }
  }

  syncSharedInk() {
    updateSharedInk(this.graph);
  }

  syncWireCaptions() {
    this.syncSharedInk();
    const {svg,selected,session,captions,captionOwners,linkEls,pairWires} = this.graph;
    const state=selected?.kind==="state" && !session.app.matches(".mc-timing,.single-mode");
    svg.classList.toggle("si-dispatch-overview",Boolean(state && !this.gateFocus()));
    svg.classList.toggle("si-gate-focus",Boolean(state && this.gateFocus()));
    for (const [id,caption] of captions ?? []) {
      const owners = captionOwners.get(id).map(key=>linkEls.get(key)).filter(Boolean)
        .map(entry=>(pairWires?.conductor(entry) ?? entry).g.classList);
      if(state) caption.classList.toggle("selected",owners.some(c=>c.contains("selected")));
      caption.classList.toggle("cycle-active",owners.some(c => c.contains("cycle-active") || c.contains("cycle-wait")));
      caption.classList.toggle("muted",owners.every(c => c.contains("muted")));
      caption.classList.toggle("touches",owners.some(c => c.contains("touches")));
      for (const state of ["mc-cursor","mc-visited"]) caption.classList.toggle(state,owners.some(c => c.contains(state)));
    }
    this.clearGateOverlap();
    this.syncInstructionFocus();
  }

  placeBranchLabels(wires,boxes,options,font) {
    // Reserve a readable footprint in schematic units. Changing magnification
    // resizes the lettering in that footprint, never the chosen branch or dot.
    const reference = 10.5;
    const labels = wires.map(w=>{
      let points=w.points;
      if (w.e.routeChannel || w.e.layer==="operand" && w.e.from.endsWith(".u_regfile"))
        points=points.slice(-2);
      else if (w.e.sinkChannel) points=points.slice(0,2);
      return {...w,points,width:w.label.length*reference*.61+7,height:reference+2};
    });
    const positions=placeSignalLabels(labels,boxes,options);
    for(const p of positions.values()) {
      const scale=Math.min(1,font/reference), b=p.box;
      b.x+=b.w*(1-scale)/2; b.y+=b.h*(1-scale)/2;
      b.w*=scale; b.h*=scale;
      const end=p.leader.at(-1);
      end.x=p.x+(end.x-p.x)*scale; end.y=p.y+(end.y-p.y)*scale;
      p.scale=(p.scale ?? 1)*reference*scale/font;
    }
    return positions;
  }

  measureOverlays() {
    const overlays=super.measureOverlays();
    for(const el of this.graph.svg.closest(".graph-wrap").querySelectorAll(".canvas-status,.gating-panel:not([hidden])")) {
      if (el.getClientRects().length) overlays.push(el.getBoundingClientRect());
    }
    return overlays;
  }

  wireObstacles(project) {
    const runs=[];
    if(this.graph.captionDetail!==2) return runs;
    for(const {g,points} of this.graph.linkEls.values()) {
      if(!points || g.style.display==="none" || !g.classList.contains("cycle-active")) continue;
      for(let i=1;i<points.length;i++) {
        const a=project(points[i-1]), b=project(points[i]);
        if(a.x===b.x && a.y===b.y) continue;
        runs.push({x:Math.min(a.x,b.x)-1,y:Math.min(a.y,b.y)-1,w:Math.abs(a.x-b.x)+2,h:Math.abs(a.y-b.y)+2});
      }
    }
    return runs;
  }

  captionObstacle() {
    const {gating,view,session} = this.graph;
    if (!gating?._metrics || gating.root.hidden || gating.strip.style.visibility === "hidden" ||
        session.app.matches(".mc-timing,.single-mode")) return null;
    const {svgRect,wrapRect,strip} = gating._metrics;
    // Both the SVG labels and the docked strip move with the camera. Use the
    // strip's cached screen geometry, including clamping near the viewport edge.
    const x = (parseFloat(gating.strip.style.left) + wrapRect.left - svgRect.left - view.x) / view.k;
    const y = (parseFloat(gating.strip.style.top) + wrapRect.top - svgRect.top - view.y) / view.k;
    return Number.isFinite(x+y) ? {x,y,w:strip.w/view.k,h:strip.h/view.k} : null;
  }

  clearGateOverlap() {
    const {captions,captionPositions} = this.graph;
    const gate = this.captionObstacle();
    for (const [id,caption] of captions ?? []) {
      const b = captionPositions.get(id).box;
      caption.classList.toggle("under-gate",Boolean(gate && b.x < gate.x+gate.w &&
        b.x+b.w > gate.x && b.y < gate.y+gate.h && b.y+b.h > gate.y));
    }
  }

  viewChanged() {
    super.viewChanged();
    this.clearGateOverlap();
  }

  shellSignature() {
    // Unlike a fixed toolbar, the Dispatch strip moves with the schematic.
    const gate=this.graph.gating;
    return super.shellSignature()+"|"+(gate && !gate.root.hidden ? gate.strip.style.cssText : "");
  }

  setSamples(program,k,instruction) {
    if (this.program!==program || this.k!==k) this.graph.hideTip();
    super.setSamples(program,k,instruction);
  }

  clear() {
    super.clear();
    this.coreArrows=[];
    this.graph.svg.classList.remove("core-flow-on");
  }

  paint(snapshot,animate) {
    // Resolve overview parking before the short arrival. Replay owns full sweeps.
    super.paint(snapshot,animate && !!this.replayStepData);
  }

  placeWireCaptions() {
    super.placeWireCaptions();
    if(this.coreArrows?.length) placeCoreArrows(this,this.coreArrows);
    animateCoreChips(this);
  }

  qualify(frame,trace) {
    super.qualify(frame,trace);
    // The retired BRU's counter output exists on Instruction retirement only.
    // A correctly predicted jump has no coincident redirect or GPR write.
    if(this.graph.session.mode==="pipeline" && frame.active.has("bru--retire_count")) {
      const bru="top.u_core.u_bru";
      const connected=[...this.active].some(id=>{
        const e=this.graph.linkEls.get(id)?.e;
        return e && (e.from===bru || e.to===bru);
      });
      if(!connected) this.modules=this.modules.filter(id=>id!==bru);
    }
    // The control and retirement diagrams show their own sampled connections.
    // Pipeline residency alone says nothing about activity on those diagrams.
    if(this.graph.session.mode!=="pipeline") this.modules=[];
  }

  presentTransfers(items) {
    const hidden=this.graph.corridor?.ids;
    if (hidden) items=items.filter(item=>!hidden.has(item.bus.id) && !hidden.has(item.view.linkId));
    const selected=this.graph.selected;
    const channels=new Map();
    for (const item of items) {
      item.inspected=item.focused && ["bundle","link","pair"].includes(selected?.kind);
      const {bus,row}=item;
      const side=bus.layer==="memory" && [bus.from,bus.to].find(id=>/(u_[id]bus_router|[id]router)$/.test(id));
      if((bus.layer!=="memory" || side) && Number.isInteger(item.instruction))
        item.captionPrefix="I"+item.instruction+" · ";
      else if ([bus.from,bus.to].includes("redirect_select") && this.program.frames[this.k].phase==="trap" &&
          this.program.trace.bit("top.u_core.u_csr.trap_valid",this.k)) item.captionPrefix="TRAP · ";
      item.labelKey=bus.id;
      item.priority=item.inspected ? -2 : corePriority(bus);
      if(bus.layer!=="memory" || !row.payload.length) continue;
      const axi=axiPhase(row.validPort);
      const channel=axi ? "AXI "+axi.toUpperCase() : (side?.includes("ibus") || side==="irouter") ? "I-Bus" : side ? "D-Bus" : null;
      if (!channel) continue;
      const principal=row.payload.find(p=>/(?:addr|[rw]data|bresp)$/.test(p.name)) ?? row.payload[0];
      const stalled=item.view.state==="stalled";
      row.payload=[principal];
      item.wireCaption=item.inspected ? principal.name : channel;
      item.labelKey=channel+"/"+(stalled ? "wait" : principal.name.split("_").at(-1));
      if (!channels.has(item.labelKey)) channels.set(item.labelKey,[]);
      channels.get(item.labelKey).push(item);
      if (!item.inspected) {
        const priority=stalled ? 0.4 : axi ? -1.5 : channel==="D-Bus" ? 0.5 : 2;
        // Paint the core-facing copy first when both hops represent the same transfer.
        const outerHop=["axi","proto_core_nic400"].includes(bus.to) || bus.from===side;
        item.priority=priority+(outerHop ? 0.01 : 0);
      }
    }
    for (const hops of channels.values()) {
      if (hops.length<2) continue;
      // A fetch can be reported by both the pipeline and the bus sampler.
      // Compare physical legs so duplicate observations don't count as extra hops.
      const legs=[...new Map(hops.map(hop=>[hop.bus.id,hop])).values()];
      if (legs.length<2) continue;
      const peers=hop=>legs.filter(other=>{
        const [a]=hop.row.payload, [b]=other.row.payload;
        return other.bus.id!==hop.bus.id && a.width===b.width && a.value===b.value &&
          (hop.row.to===other.row.from || other.row.to===hop.row.from);
      });
      for (const hop of hops) {
        const matches=peers(hop);
        if (matches.length!==1 || peers(matches[0]).length!==1) hop.labelKey+="/"+hop.bus.id;
        else if (["ifu--irouter","lsu--drouter"].includes(matches[0].bus.id)) hop.channelPeer=matches[0];
      }
    }
    if(this.program.config?.wide) {
      const p=this.program, tracked=this.trackedInstruction();
      for(const item of items) {
        if(item.instruction==null)continue;
        const row=p.trace.instructions[item.instruction];
        const slot=p.frames[this.k].slots.find(s=>s.inst===row.id)?.lane ?? row.lane;
        item.captionPrefix=(slot!=null?"S"+slot+" · ":"")+"I"+row.id+" · ";
        if(item.bus.layer!=="memory")item.labelKey=item.bus.id+"/"+row.id;
        if(row.id===tracked)item.priority=-3;
        for(const payload of item.row.payload) {
          const value=p.projectPayload(row,this.k,payload);
          Object.assign(payload,value);
        }
      }
      // One overview caption per owner before extra fields, while all wires stay lit.
      if(p.config.lanes===4 && tracked==null && !this.replayStepData) {
        const seen=new Set();
        for(const item of items.toSorted((a,b)=>a.priority-b.priority)) {
          if(item.instruction==null)continue;
          // Prefer an asserted unit destination over another operand for the same packet.
          if(seen.has(item.instruction)) {
            const field=item.row.payload[0];
            item.priority+=unitValid.test(field?.name) && field.value==="1" ? 1 : 3;
          }
          seen.add(item.instruction);
        }
      }
      this.labelLimit=p.config.lanes===4 && tracked==null ? 8 : 16;
    }
    const frame=this.program.frames[this.k];
    if(!this.replayStepData && frame.phase!=="reset" && !this.graph.session.timing?.active) {
      this.graph.svg.classList.add("core-flow-on");
      this.coreArrows=drawCoreFlows(this,items,frame);
    }
    const ranked=items.sort((a,b)=>a.priority-b.priority);
    const visible=this.replayStepData ? ranked : ranked.slice(0,30);
    const sink=visible.find(i=>i.bus?.id==="wb0_select--regfile");
    const source=visible.find(i=>i.row.to==="wb0_select" && i.bus?.layer==="writeback");
    const data=i=>i?.row.payload.find(p=>/wb(?:0)?_data$/.test(p.name));
    const a=data(source), b=data(sink);
    const driving=item=>item.view.state==="fired" || (this.replayStepData?.kind==="wb" && item.view.state==="level");
    if(a && b && source.instruction===sink.instruction && /^[0-9a-f]+$/i.test(a.value) && a.value===b.value && a.width===b.width &&
        driving(source) && driving(sink) && !source.inspected && !sink.inspected) {
      source.window=[0,.5]; sink.window=[.5,1];
      source.captionRelay=sink.captionRelay={source,sink};
      source.labelKey=sink.labelKey="wb0_data";
    }
    return visible;
  }

  replayPlan(step) {
    const trace=this.program?.trace;
    if (!trace || !step.evidence) return [];
    if(this.program.config?.wide) {
      const items=[];
      for(const id of step.linkIds) {
        const bus=this.graph.linkEls.get(id)?.e;
        if(!bus)continue;
        const isFetch=["fetch","fetch-return"].includes(step.kind);
        const samples=this.program.frames[this.k].transfers.filter(e=>(e.instruction===step.inst || isFetch && e.instruction==null) && e.link===id);
        const fields=samples.flatMap(e=>e.fields).filter(({path})=>!isFetch || path.endsWith(step.kind==="fetch"?".ibus_addr":".ibus_rdata"));
        const values=fields.map(({path})=>{
          const raw={name:path.split(".").at(-1),path,value:trace.value(path,this.k),width:trace.width(path)};
          return {...raw,...this.program.projectPayload(step.row,this.k,raw)};
        });
        for(const item of super.replayPlan({...step,module:bus.from,linkId:id,values})) {
          if(step.kind==="fetch-return") {
            item.dir=-item.dir;
            [item.row.from,item.row.to]=[item.row.to,item.row.from];
          }
          item.instruction=step.inst;items.push(item);
        }
      }
      return items;
    }
    return (step.links ?? []).flatMap(id=>{
      const edge=this.graph.linkEls.get(id)?.e;
      if (!edge) return [];
      const instruction=this.graph.session.player.replay.inst.inst;
      const fields=this.program.frames[this.k].transfers.filter(event=>event.link===id &&
        event.instruction===instruction).flatMap(event=>event.fields);
      const values=[...new Set(fields.map(f=>f.path))].flatMap(path=>{
        const value=trace.value(path,this.k), width=trace.width(path);
        if (!step.values.some(v=>v.width===width && v.value===value &&
          edge.signals.some(binding=>binding.startsWith(path+" → ") &&
            binding.split(" → ").some(pin=>pin.split(".").at(-1)===v.name)))) return [];
        return [{name:path.split(".").at(-1),path,value,width}];
      });
      if(step.kind==="wb") values.sort((a,b)=>Number(/wb[01]?_data$/.test(b.name))-Number(/wb[01]?_data$/.test(a.name)));
      const items=super.replayPlan({...step,module:edge.from,linkId:id,values});
      for(const item of items) {
        item.instruction=instruction;
        if(step.from===edge.to && step.to===edge.from) {
          item.dir=-item.dir;
          [item.row.from,item.row.to]=[item.row.to,item.row.from];
        }
      }
      return items;
    });
  }

  chipMagnification() {
    return 1.30;
  }

  chipData(item) {
    const data=super.chipData(item);
    if(this.replayStepData) return data;
    data.chipHeight=16;
    data.owner=item.captionPrefix?.replace(/ · $/," ").replaceAll(" · ","·");
    if(item.wireCaption) {
      data.separator=" ";
      return data;
    }
    const unit=unitValid.exec(data.rawName);
    const sample=data.name.match(/ · T.*$/)?.[0] ?? "";
    if(unit && data.value==="1") {
      data.name="";
      data.value="→ "+unit[1].toUpperCase()+sample;
    } else {
      const names=data.rawName.split(" / ");
      if(names.every(name=>Object.hasOwn(shortNames,name))) {
        data.name=names.map(name=>shortNames[name]).join("/");
        data.value=data.value.replaceAll(" / ","/");
        if(data.name) data.name+=sample;
        else if(sample) data.value=compactValue(item.row.payload[0].value,data.width)+sample;
      }
    }
    if(!data.name) data.separator="";
    return data;
  }

  chipTitle(item,data=this.chipData(item),macro) {
    if(this.replayStepData) return super.chipTitle(item,data,macro);
    // A relayed writeback can park on either leg. Keep both sets of RTL names.
    const hops=item.captionRelay ? [item.captionRelay.source,item.captionRelay.sink] : [item];
    const lines=[data.from+" → "+data.to];
    if(macro) lines.push(macro);
    for(const hop of hops) {
      const {payload,validPort,sampleCycle}=hop.row;
      const ids=coreOwners(hop,this.program.frames[this.k]);
      const owner=hop.captionPrefix || (ids.size ? [...ids].map(id=>"I"+id).join("/")+" · " : "");
      const sample=sampleCycle===undefined ? "" : " · T"+this.program.trace.displayCycle(sampleCycle);
      for(const {name,value,width} of payload)
        lines.push(owner+name+" = "+compactValue(value,width)+" ["+width+"]"+sample);
      if(validPort) lines.push("valid port "+validPort);
    }
    return lines.join("\n");
  }

  makeChip(item,mode) {
    const chip=super.makeChip(item,mode);
    chip._flowItem=item;
    const hops=item.captionRelay ? [item.captionRelay.sink,item.captionRelay.source] : [item];
    chip._arrivalRoutes=hops.map(hop=>({item:hop,points:hop.track?.points ?? parsePathPoints(hop.d)}));
    const edge=this.graph.linkEls.get(item.view.linkId)?.e;
    if(edge) chip.classList.add("reference-bundle","layer-"+edge.layer);
    chip.classList.add("mc-live-token");
    return chip;
  }
}
