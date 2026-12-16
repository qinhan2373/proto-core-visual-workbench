import {MultiWireReader} from "./multi-wire-reader.js?v=5e832a8284d1e9ce";
import {aliasGroups,unknownReading} from "./multi-reader-signals.js?v=5e832a8284d1e9ce";
import {sampledState,changedSample} from "./workbench-state.js?v=5e832a8284d1e9ce";
import {phrase} from "./workbench-i18n.js?v=5e832a8284d1e9ce";
import {singleText} from "./single-panel-text.js?v=si-gate-copy-1";

// The signal endpoints in this architecture are already fully qualified RTL paths.
export class SingleWireReader extends MultiWireReader {
  edgeSignals(edge) {
    const bindings=edge.signals ?? [];
    return {paths:this.session.pins(edge), bindings, receivers:[]};
  }

  value(trace,path,k) {
    const raw=k>=0 && k<trace.cycles ? trace.value(path,k) : null;
    if(raw==null) return {text:"—",title:path};
    const unknown=unknownReading(raw);
    if(unknown) return unknown;
    const number=BigInt("0x"+raw);
    const owner=path.slice(0,path.lastIndexOf("."));
    const machine=this.graph.model.nodeById.get(owner)?.stateMachine;
    const leaf=path.slice(owner.length+1);
    const enumName=leaf==="op_q" ? owner.split(".").at(-1).replace(/^u_/,"").toUpperCase()+"_OP" : leaf.toUpperCase();
    const decoded=machine?.path===path ? sampledState(machine,trace,k) : trace.enums?.[enumName]?.[Number(number)];
    return {text:decoded ? decoded+" ("+number+")" : trace.width(path)===1 ? String(number) : "0x"+number.toString(16)+" ("+number+")",title:path,zero:number===0n,decoded};
  }

  rows(edges,program,k) {
    const trace=program.trace, key=edges.map(e=>e.id).join("|");
    if(this.aliasTrace!==trace) {this.aliasTrace=trace;this.aliases=new Map();}
    if(!this.aliases.has(key)) this.aliases.set(key,aliasGroups(trace,this.signals(edges)));
    return this.aliases.get(key).map(aliases=>{
      const path=aliases[0], leaf=path.split(".").at(-1), value=this.value(trace,path,k);
      const changed=changedSample(trace,path,k);
      return {path,leaf,aliases,value,changed,keep:changed || !value.zero};
    }).sort((a,b)=>Number(b.changed)-Number(a.changed) || Number(b.keep)-Number(a.keep) || a.path.localeCompare(b.path));
  }

  moduleSummary(node,program,k) {
    if(node.id==="proto_core_nic400") {
      const summary=this.session.architecture.socAxiSummary?.(program,k);
      if(summary!=null) return summary;
    }
    if(node.statusLabel) return singleText(node.statusLabel(program,k));
    const action=program.frames[k].actions.find(a=>a.module===node.id && a.kind==="exec") ??
      program.frames[k].actions.find(a=>a.module===node.id || a.targetModule===node.id);
    if(action) return "#"+action.inst+" · "+singleText(action.label);
    const machine=node.stateMachine;
    if(machine) return sampledState(machine,program.trace,k) ?? phrase("未采样状态","State not sampled");
    return phrase("本拍无指令活动记录","No instruction activity recorded this cycle");
  }
}
