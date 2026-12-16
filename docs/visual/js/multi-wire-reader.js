import { $, addText } from "./workbench-dom.js?v=5e832a8284d1e9ce";
import { phrase } from "./workbench-i18n.js?v=5e832a8284d1e9ce";
import {measurement} from "./multi-cycle-activity.js?v=5e832a8284d1e9ce";
import {wireHeading,wireSamples} from "./multi-wire-panel.js?v=5e832a8284d1e9ce";
import {reading,orderedSamples} from "./multi-reader-signals.js?v=5e832a8284d1e9ce";

// These conductors feed combinational logic before the indicated instance inputs.
// Read the destination pin independently; the source value need not match it.
const receiverInputs = {
  alu_cmd: ["alu_op","alu_a","alu_b"],
  rd_wen: ["rd_wen"],
  wen: ["csr_wen"]
};

export class MultiWireReader {
  heading(...args) {return wireHeading(...args);}
  samples(...args) {return wireSamples(...args);}
  description(edge) {
    if(!edge.detail || !/[\u3400-\u9fff]/.test(edge.detail)) return edge.detail || "";
    const nodes=this.graph.model.nodeById;
    return phrase(edge.detail,edge.label+" · "+nodes.get(edge.from).label+" → "+nodes.get(edge.to).label);
  }
  constructor(session) {
    this.session = session;
    this.graph = session.graph;
    this.groups = new Map();
    this.signalCache = new WeakMap();
  }

  get canSample() {
    return !this.session.timing?.active && !this.graph.wireEditor?.enabled;
  }

  get reading() {
    return this.canSample && document.documentElement.dataset.authoring !== "1";
  }

  pair(edge) {
    return this.graph.linkEls.get(edge.id)?.g.hasAttribute("data-pair-wire") && this.graph.pairWires?.byWire.get(edge.id);
  }

  select(kind,id,event) {
    this.graph.hideTip();
    this.graph.select(kind,id);
    if ($("inspectorPanel").classList.contains("is-collapsed")) $("inspectorRail").click();
    this.openProbe(kind,id,event);
  }

  openProbe(kind,id,event) {
    if (kind==="wireGroup") this.groups.get(id).open(event);
    else if (kind==="pair") this.graph.probes.pair(this.graph.pairWires.byWire.get(id),event);
    else this.graph.probes.wire(this.graph.linkEls.get(id).e,event);
  }

  probeBounds(canvas) {
    const panel=$("inspectorPanel");
    if (!this.reading || panel.hidden) return canvas;
    const rect=panel.getBoundingClientRect();
    if (rect.right<=canvas.left || rect.left>=canvas.right || rect.bottom<=canvas.top || rect.top>=canvas.bottom) return canvas;
    const left=Math.max(0,rect.left-canvas.left-6);
    const above=Math.max(0,rect.top-canvas.top-6);
    return left*canvas.height >= above*canvas.width
      ? new DOMRect(canvas.x,canvas.y,left,canvas.height)
      : new DOMRect(canvas.x,canvas.y,canvas.width,above);
  }

  group(label, edges, open, event) {
    const ids = new Set(edges.map(e => e.id));
    const key = label + ":" + [...ids].sort().join("+");
    this.groups.set(key,{label,edges,ids,open});
    this.select("wireGroup",key,event);
  }

  edges(selection) {
    if (!this.reading || !selection) return null;
    const {kind,id} = selection;
    if (kind === "wireGroup") return this.groups.get(id)?.edges;
    if (kind === "pair") return this.graph.pairWires?.byWire.get(id)?.entries.map(entry=>entry.e);
    if (kind === "link" || kind === "bundle") return [this.graph.linkEls.get(id).e];
    return null;
  }

  edgeSignals(edge) {
    const cached=this.signalCache.get(edge);
    if (cached) return cached;
    const paths=new Set(this.session.pins(edge)), bindings=new Set(edge.signals ?? []), receivers=new Set();
    for (const path of [edge.sample,edge.netPath,...(edge.fieldDrivers ?? []).flat()]) if (path) paths.add(path);
    for (const binding of bindings)
      for (const path of binding.replace("（经组合逻辑）","").split(" → ")) paths.add(path);
    for (const id of [edge.from,edge.to]) {
      for (const [pin,dir,net] of this.session.topology.pins[id] ?? []) {
        const port="top.u_core."+id+"."+pin, wire="top.u_core."+net;
        if (id===edge.to && dir==="in" && receiverInputs[edge.id]?.includes(pin)) {
          receivers.add(port);
          bindings.add(port);
          paths.add(port);
          continue;
        }
        if (!paths.has(wire) && !paths.has(port)) continue;
        bindings.add(dir==="in" ? wire+" → "+port : port+" → "+wire);
        paths.add(port);
        paths.add(wire);
      }
    }
    for (const id of edge.members ?? []) {
      const child=this.edgeSignals(this.graph.linkEls.get(id).e);
      for (const path of child.paths) paths.add(path);
      for (const binding of child.bindings) bindings.add(binding);
      for (const port of child.receivers) receivers.add(port);
    }
    const result={paths:[...paths],bindings:[...bindings],receivers:[...receivers]};
    this.signalCache.set(edge,result);
    return result;
  }

  signals(edges) {
    const fields=edges.map(e=>this.edgeSignals(e));
    return {paths:[...new Set(fields.flatMap(f=>f.paths))],bindings:[...new Set(fields.flatMap(f=>f.bindings))],
      receivers:new Set(fields.flatMap(f=>f.receivers))};
  }

  value(trace,path,k) {
    const model=this.graph.model;
    if(this.enumModel!==model) {
      this.enumModel=model;
      const machines=[this.session.architecture.controller(this.session.topology),...Array.from(model.nodeById.values(),n=>n.stateMachine)].filter(Boolean);
      this.machines=new Map(machines.map(m=>[m.path,m]));
    }
    return reading(trace,path,k,this.machines);
  }

  moduleSummary(node,program,k) {
    const id=node.id, frame=program.frames[k], face=this.graph.nodeEls.get(id)?.g;
    const active=face?.matches(".cycle-active:not(.mc-secondary-activity),.cycle-wait");
    const read=name=>program.trace.int("top.u_core."+name,k);
    if(!active || frame.name==="Reset") return phrase("本拍无有效操作","No active operation this cycle");
    const line=measurement(id,frame,read);
    if(id==="u_mul" && frame.active.has("mul_result")) {
      const [op,a,b,result]=["mul_op","mul_a","mul_b","mul_result"].map(pin=>this.value(program.trace,"top.u_core.u_mul."+pin,k));
      return (op.decoded ?? op.text)+" · "+a.text.split(" ")[0]+" × "+b.text.split(" ")[0]+" → "+result.text;
    }
    if(id==="u_alu" && frame.active.has("alu_result")) {
      const [op,a,b,result]=["alu_op","alu_a","alu_b","alu_result"].map(pin=>this.value(program.trace,"top.u_core.u_alu."+pin,k));
      const sign=({ADD:"+",SUB:"−",SLL:"<<",SRL:">>",SRA:">>>",AND:"&",OR:"|",XOR:"^",SLT:"<",SLTU:"<ᵤ"})[op.decoded];
      const bits=v=>v.text.split(" ")[0];
      return (op.decoded ?? op.text)+" · "+(sign ? bits(a)+" "+sign+" "+bits(b) : op.decoded==="LUI" ? bits(b) : bits(a)+", "+bits(b))+" → "+result.text;
    }
    if(id==="u_regfile" && line) return line.replace(" ←"," (x"+read("rd")+") ←");
    if(id==="u_div" && line && read("div_done")===0) return line.replace("/"," / ")+phrase(" 轮 · 等待 div_done"," iterations · waiting for div_done");
    if(id==="u_csr" && frame.name==="Execute" && read("is_csr")===1 && !line) {
      return "csr_rdata · "+this.value(program.trace,"top.u_core.u_csr.csr_rdata",k).text;
    }
    if(id==="u_div" && frame.name==="Divide" && read("div_done")===1)
      return "div_done · "+this.value(program.trace,"top.u_core.div_result",k).text;
    return line || node.statusLabel?.(program,k) || this.session.architecture.panelText(frame.stageLabel);
  }

  rows(edges,program,k) {return orderedSamples(this,edges,program,k);}

  avoidProbe(point) {
    if (!this.hover || this.graph.tooltip.hidden) return;
    const tip=this.graph.tooltip, rect=tip.getBoundingClientRect();
    const cards=[...this.graph.probes.cards.values()].map(c=>c.box.getBoundingClientRect());
    const overlaps=(x,y,r)=>x<r.right && x+rect.width>r.left && y<r.bottom && y+rect.height>r.top;
    const hit=cards.find(r=>overlaps(rect.x,rect.y,r));
    if(!hit) return;
    const choices=[[hit.left-rect.width-8,rect.y],[hit.right+8,rect.y],[rect.x,hit.top-rect.height-8],[rect.x,hit.bottom+8]]
      .map(([x,y])=>[Math.max(4,Math.min(innerWidth-rect.width-4,x)),Math.max(4,Math.min(innerHeight-rect.height-4,y))])
      .filter(([x,y])=>!cards.some(r=>overlaps(x,y,r)));
    choices.sort(([a,b],[c,d])=>Math.hypot(a-point.clientX,b-point.clientY)-Math.hypot(c-point.clientX,d-point.clientY));
    if(choices.length) {tip.style.left=choices[0][0]+"px";tip.style.top=choices[0][1]+"px";}
  }

  sampleNames(paths) {
    const labels=new Map(), counts=new Map();
    for (const path of paths) {
      const leaf=path.split(".").at(-1);
      labels.set(path,leaf);
      counts.set(leaf,(counts.get(leaf) ?? 0)+1);
    }
    for (const [path,leaf] of labels) {
      if (counts.get(leaf)>1) labels.set(path,path.replace(/^top\.u_core\./,"").replace(/^top\./,""));
    }
    return labels;
  }

  tip(event, edges, label) {
    const graph = this.graph;
    if (this.session.timing?.active || graph.panning || graph.dragged || graph.wireEditor?.enabled) return;
    const pair = edges.length===1 && this.pair(edges[0]);
    if (pair) edges = pair.entries.map(entry=>entry.e);
    this.hover = {edges,label:pair?.label || label || edges[0].label,point:{clientX:event.clientX,clientY:event.clientY}};
    this.paintTip();
  }

  paintTip() {
    if (!this.hover) return;
    if (this.session.timing?.active || this.graph.panning) return this.graph.hideTip();
    const {edges,label,point} = this.hover, graph = this.graph;
    const {program,k} = this.session.player ?? {}, trace = program?.trace;
    const host = graph.tooltip;
    host.replaceChildren();
    const names = side => [...new Set(edges.map(e => graph.model.nodeById.get(e[side].owner).label))].join(", ");
    addText(host,"div",label).className="tip-title";
    const direction=edges.some(e=>e.bidirectional) ? " ↔ " : " → ";
    const layers=[...new Set(edges.map(e=>this.session.architecture.layers[e.layer]))].join(" / ");
    addText(host,"div",names("start")+direction+names("end")+" · "+layers).className="tip-dir";
    const descriptions = [...new Set(edges.map(e=>this.description(e)).filter(Boolean))];
    if (descriptions.length===1) addText(host,"div",descriptions[0]).className="tip-detail";
    const rows=trace ? this.rows(edges,program,k) : [];
    if(rows.length) {
      const samples=addText(host,"section","");
      samples.className="mc-tip-samples";
      addText(samples,"b","T"+trace.displayCycle(k)).className="mc-cycle-stamp";
      const labels=this.sampleNames(rows.map(r=>r.path));
      for(const item of rows.slice(0,4)) {
        const row=addText(samples,"div","");
        row.className="tip-row"; row.dataset.samplePath=item.path;
        if(item.changed) row.dataset.changed="";
        const name=addText(row,"span",(item.receiver ? phrase("接收端 · ","Receiver · ") : "")+labels.get(item.path));
        name.className="tip-name";name.title=item.aliases.join("\n");
        const cell=addText(row,"span",item.value.text);
        cell.className=item.value.unknown ? "tip-val mc-unknown" : "tip-val";cell.title=item.value.title;
      }
      if(rows.length>4) addText(samples,"div","+"+(rows.length-4)+phrase(" 项"," more")).className="tip-more";
    }
    host.hidden=false;
    graph._tipW=graph._tipH=0;
    graph.placeTip(graph._tipPoint ?? point);
  }
}
