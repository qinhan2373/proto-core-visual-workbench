import { WorkbenchDataflow } from "./workbench-dataflow.js?v=si-owners-1";
import { axiPhase } from "./multi-bus.js?v=5e832a8284d1e9ce";
import { parsePathPoints } from "./dataflow.js?v=si-owners-1";
import { updateSharedInk } from "./single-wire-ink.js?v=si-owners-1";

function corePriority(bus) {
  if (bus.from === "redirect_select" || bus.to === "redirect_select") return 0;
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

  constructor(graph,pins) {
    super(graph,pins);
    const target=el=>el?.closest?.(".flow-chip[data-si-instruction], .si-dispatch-control [data-si-instruction]");
    const hover=el=>{
      if(this.hoverSource===el) return;
      this.hoverSource=el;
      this.syncInstructionFocus();
    };
    graph.session.app.addEventListener("pointerover",ev=>hover(target(ev.target)));
    graph.session.app.addEventListener("pointerout",ev=>hover(target(ev.relatedTarget)));
  }

  gateFocus() {
    const {gating,selected,session}=this.graph;
    return selected?.kind==="state" && (gating?.open ? gating.focus : session.dispatchCheck?.focus);
  }

  syncInstructionFocus() {
    const {svg,session,model,linkEls,nodeEls,captionOwners,captions,pairWires}=this.graph;
    const el=this.hoverSource, player=session.player;
    const id=el?.isConnected ? Number(el.dataset.siInstruction) : null;
    const frame=player?.program?.frames[player.k];
    const parts=!session.app.matches(".mc-timing,.single-mode") && !this.gateFocus() && frame?.byInstruction.get(id);
    if(!parts && !svg.classList.contains("si-instruction-focus")) return;
    const marked=new Set();
    if(parts) {
      for(const node of parts.nodes) marked.add(nodeEls.get(model.canvasId(node))?.g);
      const wires=new Set(parts.links);
      for(const link of parts.links) {
        const entry=linkEls.get(link);
        if(!entry) continue;
        const carrier=pairWires?.conductor(entry) ?? entry;
        wires.add(carrier.e.id);
        marked.add(carrier.g);
      }
      for(const [key,caption] of captions ?? [])
        if(captionOwners.get(key).some(link=>wires.has(link))) marked.add(caption);
      for(const item of svg.querySelectorAll("[data-flow-link]"))
        if(item.dataset.siInstruction===String(id)) marked.add(item);
    }
    for(const item of svg.querySelectorAll(".si-instruction-member"))
      if(!marked.has(item)) item.classList.remove("si-instruction-member");
    for(const item of marked) item?.classList.add("si-instruction-member");
    svg.classList.toggle("si-instruction-focus",Boolean(parts));
    this.syncSharedInk();
  }

  routeAttrs(item) {
    const attrs=super.routeAttrs(item);
    if(item?.captionPrefix) attrs["data-si-instruction"]=item.instruction;
    return attrs;
  }

  sync(force) {
    super.sync(force);
    this.syncInstructionFocus();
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

  qualify(frame,trace) {
    super.qualify(frame,trace);
    // The control and retirement diagrams show their own sampled connections.
    // Pipeline residency alone says nothing about activity on those diagrams.
    if(this.graph.session.mode!=="pipeline") this.modules=[];
  }

  presentTransfers(items) {
    const selected=this.graph.selected;
    const channels=new Map();
    for (const item of items) {
      item.inspected=item.focused && ["bundle","link","pair"].includes(selected?.kind);
      const {bus,row}=item;
      const side=bus.layer==="memory" && [bus.from,bus.to].find(id=>/u_[id]bus_router$/.test(id));
      if((bus.layer!=="memory" || side) && Number.isInteger(item.instruction))
        item.captionPrefix="I"+item.instruction+" · ";
      item.labelKey=bus.id;
      item.priority=item.inspected ? -2 : corePriority(bus);
      if(bus.layer!=="memory" || !row.payload.length) continue;
      const axi=axiPhase(row.validPort);
      const channel=axi ? "AXI "+axi.toUpperCase() : side?.includes("ibus") ? "I-Bus" : side ? "D-Bus" : null;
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
        const outerHop=bus.to==="proto_core_nic400" || bus.from===side;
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
      }
    }
    const ranked=items.sort((a,b)=>a.priority-b.priority);
    const visible=this.replayStepData ? ranked : ranked.slice(0,30);
    const sink=visible.find(i=>i.bus?.id==="wb0_select--regfile");
    const source=visible.find(i=>i.row.to==="wb0_select" && i.bus?.layer==="writeback");
    const data=i=>i?.row.payload.find(p=>/wb(?:0)?_data$/.test(p.name));
    const a=data(source), b=data(sink);
    if(a && b && source.instruction===sink.instruction && /^[0-9a-f]+$/i.test(a.value) && a.value===b.value && a.width===b.width &&
        source.view.state==="fired" && sink.view.state==="fired" && !source.inspected && !sink.inspected) {
      source.window=[0,.5]; sink.window=[.5,1];
      source.captionRelay=sink.captionRelay={source,sink};
      source.labelKey=sink.labelKey="wb0_data";
    }
    return visible;
  }

  replayPlan(step) {
    const trace=this.program?.trace;
    if (!trace || !step.evidence) return [];
    return (step.links ?? []).flatMap(id=>{
      const edge=this.graph.linkEls.get(id)?.e;
      if (!edge) return [];
      const fields=this.program.frames[this.k].transfers.filter(event=>event.link===id &&
        event.instruction===this.graph.session.player.replay.inst?.inst).flatMap(event=>event.fields);
      const values=[...new Set(fields.map(f=>f.path))].flatMap(path=>{
        const value=trace.value(path,this.k), width=trace.width(path);
        if (!step.values.some(v=>v.width===width && v.value===value &&
          edge.signals.some(binding=>binding.startsWith(path+" → ") &&
            binding.split(" → ").some(pin=>pin.split(".").at(-1)===v.name)))) return [];
        return [{name:path.split(".").at(-1),path,value,width}];
      });
      return super.replayPlan({...step,module:edge.from,linkId:id,values});
    });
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

  tick(now) {
    super.tick(now);
    if(this.raf || this.replayStepData) return;
    for(const hop of this.sweeps) {
      const chip=hop.relay?.chip ?? hop.chip;
      if(!chip?._follow || hop.handoff) continue;
      chip._follow=false;
      chip._station=hop.dir>0 ? hop.track.points.at(-1) : hop.track.points[0];
    }
    this.placeWireCaptions();
  }
}
