import {programBase} from "./soc-single-programs.js?v=wide-programs-1";
import {dividerSample} from "./pipeline-config.js";
import {cacheBusStory} from "./cache-bus-story.js";
import {phrase} from "./workbench-i18n.js?v=5e832a8284d1e9ce";
import { Trace, formatValue } from "./data.js?v=5e832a8284d1e9ce";
import { Execution } from "./execution.js";
import { Replay } from "./replay.js?v=si-canvas-2";
import { dispatchStatus } from "./single-issue-dispatch.js?v=si-canvas-2";

import {pipelineStory,instructionStory} from "./single-cycle-story.js?v=cycle-story-1";
import {timelineCycles,detailText} from "./single-detail.js?v=split-cache-1";
import {cacheProjector,waitingForBus} from "./single-cache.js?v=split-cache-1";
import {projectCycleOwners} from "./single-cycle-ownership.js?v=si-canvas-2";
import {attributeBusTransfers} from "./single-bus-ownership.js?v=si-bus-owners-1";

// A redirect address is projected only when both valid pins are asserted and
// the two sampled data endpoints agree. A stalled or unselected mux input
// can legitimately carry a different address.
function addRedirect(frame,trace,k,links,from,owner,signal,instruction) {
  const edge=links[from];
  if (!edge || !trace.bit(owner+"."+signal+"_valid",k) || !trace.bit("top.u_core.ifu_redirect_valid",k)) return;
  const path=owner+"."+signal+"_pc", value=trace.value(path,k);
  const index=edge.signals.findIndex(binding=>binding.startsWith(path+" → "));
  if (index<0 || !/^[0-9a-f]+$/i.test(value ?? "")) return;
  const dest=edge.signals[index].split(" → ")[1];
  if (trace.value(dest,k)!==value || trace.width(dest)!==trace.width(path)) return;
  frame.active.add(from);
  for(const id of [edge.from,edge.to]) if (!frame.modules.includes(id)) frame.modules.push(id);
  frame.transfers.push({instruction,kind:"redirect",link:from,state:"fired",fields:[{path,lane:from+"#"+index}]});
}

function phaseOf(trace, gate, k) {
  const high=name=>trace.bit("top.u_core."+name,k);
  if(gate.state==="RESET") return "reset";
  if(high("trap_valid") || high("trap_pending") || gate.state==="UNDEF") return "trap";
  if(high("ifu_redirect_valid") && (high("redirect_valid") || high("csr_redirect_valid"))) return "redirect";
  if(high("sys_valid") && trace.eventsAt(k).some(e=>e.kind==="complete" && ["ECALL","EBREAK"].includes(e.sys))) return "trap";
  if(high("halted_q")) return "halt";
  if(gate.state==="ISSUED") return "issue";
  if(waitingForBus(trace,k,"d")) return "memory";
  // Dispatch can still be idle when the local instruction port accepts a fetch.
  if(gate.state==="IDLE" && programBase(trace.meta?.socScene)==="dma-tcm" &&
      trace.bit("top.itcm_enable",k) && trace.bit("top.itcm_ready",k)) return "itcm-fetch";
  if(gate.state==="IDLE" && waitingForBus(trace,k,"i")) return "fetch-wait";
  if(gate.state==="HELD") {
    const ids = gate.reasons.map(r=>r.id);
    return ids.includes("hazard") ? "hazard" : ids.includes("memory") ? "memory" :
      ids.includes("flight") ? "busy" : ids.includes("trap") ? "trap" : "held";
  }
  return gate.state==="IDLE" ? "idle" : "unknown";
}

const regfile = "top.u_core.u_regfile";
// core.v retirement qualifiers at the sampled cycle. A successful store or
// cache-block handshake uses both LSU and D-Bus Router inputs.
const retirementInputs = [
  ["alu","alu_wb_valid"], ["bru","bru_retire"], ["csr","csr_retire"],
  ["mlu","mlu_wb_valid"], ["dvu","dvu_wb_valid"], ["lsu","lsu_wb_valid"],
  ["lsu","lsu_store_retire"], ["dbus_router","lsu_store_retire"]
];

// Rebind the existing single-issue instruction evidence to this floorplan.
// The old endpoint-pair ID collapses the wb0 mux into its Regfile receiver.
class PipelineReplay extends Replay {
  constructor(model, trace, execution, links) {
    super(model,trace,execution);
    this.routes = new Map(Object.entries(links).map(([id,e])=>[e.from+"→"+e.to,id]));
  }
  range(record) {
    const span=super.range(record);
    if(span || !this.trace.meta.socScene || record.sampleStart==null) return span;
    const end=this.lastHeld(record.id);
    return end<record.sampleStart ? null : {start:record.sampleStart,end,total:end-record.sampleStart+1};
  }

  cycleOf(record, fields, k, index) {
    const cycle=super.cycleOf(record,fields,k,index);
    // Unit snapshots include idle port levels. Only present register operands
    // belonging to this instruction in its replay.
    const usedPin=({name})=>{
      if(name==="rs1") return fields?.usesRs1;
      if(name==="rs2") return fields?.usesRs2;
      if(name==="rd_q" || name==="decode_rd") return fields?.writesRd && fields.rd!==0;
      return true;
    };
    cycle.state=cycle.state.filter(usedPin);
    for (const step of cycle.steps) {
      step.values=step.values.filter(usedPin);
      if (!step.linkId) continue;
      const route=(a,b)=>this.routes.get(a+"→"+b);
      const keyed=step.links ?? [step.linkId];
      const from=step.from ?? step.module, to=step.to ?? step.target;
      const wb0=step.kind==="wb" && record.wb?.port==="wb0";
      const first=wb0 ? route(from,"wb0_select") : route(from,to) ?? route(to,from);
      step.links=[...new Set([first,...(wb0 ? [route("wb0_select",regfile)] : []),
        ...keyed.slice(1).map(key=>{
          const peer=key.split("|").find(id=>id!==from);
          return route(from,peer) ?? route(peer,from);
        })].filter(Boolean))];
      step.linkId=first;
      step.animatable=step.animatable && !!first;
    }
    return cycle;
  }
}

export function createPipelineProgram(raw, model, links) {
  if (!Number.isInteger(raw.cycles) || raw.cycles<=0 || !Array.isArray(raw.values) ||
      !Array.isArray(raw.instructions) || !raw.signals?.some(s=>s.path==="top.u_core.u_dispatch.inst_valid"))
    throw Error("需要 Single-Issue RTL 周期轨迹（signals / values / instructions）");
  const trace=new Trace(raw), rows=trace.instructions, execution=new Execution(model,trace);
  const replay=new PipelineReplay(model,trace,execution,links);
  const frames=Array.from({length:trace.cycles},(_,k)=>({
    name:"IF / ID / EX",gate:dispatchStatus(trace,k),instructions:[],actions:[],modules:[],
    active:new Set(),waiting:new Set(),transfers:[]
  }));
  const projectCache=cacheProjector(links);
  for (const [k,frame] of frames.entries()) {
    projectCache(frame,trace,k);
    frame.division=dividerSample(trace,k);
    frame.phase=phaseOf(trace,frame.gate,k);
    if (trace.bit("top.u_core.ifu_redirect_valid",k)) {
      const pc=trace.int("top.u_core.ifu_redirect_pc",k);
      const event=trace.eventsAt(k).find(e=>e.kind==="redirect" && parseInt(e.pc,16)===pc);
      const owners=event ? rows.filter(r=>r.redirect?.cycle===k && parseInt(r.redirect.pc,16)===pc) : [];
      const instruction=event?.inst ?? (owners.length===1 ? owners[0].id : null);
      // core.v:224 gives CSR priority over BRU. An unknown select cannot prove an input leg.
      const select=trace.int("top.u_core.csr_redirect_valid",k);
      if (select===0) addRedirect(frame,trace,k,links,"bru--redirect_select","top.u_core.u_bru","redirect",instruction);
      if (select===1) addRedirect(frame,trace,k,links,"csr--redirect_select","top.u_core.u_csr","csr_redirect",instruction);
      addRedirect(frame,trace,k,links,"redirect_select--ifu","top.u_core","ifu_redirect",instruction);
    }
    for (const [unit,qualifier] of retirementInputs) {
      if (trace.bit("top.u_core."+qualifier,k)) frame.active.add(unit+"--retire_count");
    }
    if (trace.int("top.u_core.retire_cnt",k)>0) frame.active.add("retire_count--csr");
  }
  for (const row of rows) {
    const record=replay.build(row.id);
    if(!record) continue;
    const nodes=new Set(), wires=new Set();
    record.replayFootprint={nodes,links:wires};
    record.timing=`T${(trace.meta.absCycles?.[record.start] ?? record.start)}–T${(trace.meta.absCycles?.[record.end] ?? record.end)} · ${record.end-record.start} elapsed clocks · ${record.total} samples`;
    for (const {cycle,steps} of record.cycles) {
      const frame=frames[cycle], actions=execution.actionsFor(row.id,cycle);
      if (!frame || !actions.length) continue;
      frame.instructions.push(row.id);
      frame.actions.push(...actions);
      for (const step of steps) {
        if (step.kind==="redirect") {
          const hops=frame.transfers.filter(e=>e.kind==="redirect" && e.instruction===row.id);
          if (hops.length) {
            step.links=hops.map(h=>h.link);
            step.linkId=step.links[0];
            step.module=links[step.linkId].from;
            step.target=links[step.links.at(-1)].to;
            step.evidence="data";
            step.animatable=true;
            step.values=hops.flatMap(h=>h.fields.map(({path})=>({path,name:path.split(".").at(-1),
              width:trace.width(path),value:trace.value(path,cycle)})));
          }
        }
        // This step belongs to a recorded instruction action. Issue can drive
        // several independent receivers on the same edge.
        step.linkIds=step.evidence ? step.links ?? [] : [];
        step.cursorNodes=[...new Set([step.module,step.target,...step.linkIds.flatMap(id=>[links[id].from,links[id].to])].filter(Boolean))];
        step.hasSampledActivity=step.cursorNodes.length>0;
        if(step.kind==="wb" && step.linkIds.length===2)
          step.routeNodes=[step.module,links[step.linkIds[0]].to,step.target];
        for(const id of step.cursorNodes) nodes.add(id);
        if (!step.evidence) continue;
        for (const id of step.links ?? []) {
          wires.add(id);
          frame.active.add(id);
          if (step.stalled) frame.waiting.add(id);
          const edge=links[id];
          if (step.kind==="redirect") continue;
          const values=step.ports ?? step.values ?? [];
          const fields=edge.signals.flatMap((binding,i)=>{
            const [src,dst]=binding.split(" → ");
            const source=src.split(".").at(-1), target=dst.split(".").at(-1);
            if (!values.some(v=>(v.name===source || v.name===target) && trace.width(src)===v.width &&
                trace.value(src,cycle)===v.value)) return [];
            return [{path:src,lane:edge.signals.length>1 ? id+"#"+i : undefined}];
          });
          frame.transfers.push({instruction:row.id,link:id,state:step.stalled ? "stalled" : "fired",fields});
        }
      }
    }
  }
  attributeBusTransfers(frames,trace);
  for (const [k,frame] of frames.entries()) {
    for (const transfer of frame.transfers) {
      if (transfer.link!=="lsu--dbus_router" || transfer.instruction==null ||
          !transfer.fields.some(f=>f.path.endsWith("_addr"))) continue;
      // The cache projection and ownership check have already proved this
      // request. Reuse it in the instruction's replay without emitting it twice.
      const record=replay.build(transfer.instruction), cycle=record.cycles[k-record.start];
      const exec=cycle?.steps.find(s=>s.kind==="exec");
      if (!exec) continue;
      const {from,to}=links[transfer.link], stalled=transfer.state==="stalled";
      const request={...exec,label:stalled ? "D-Bus wait" : "D-Bus request",module:from,target:to,from,to,
        linkId:transfer.link,links:[transfer.link],linkIds:[transfer.link],cursorNodes:[from,to],
        evidence:stalled ? "wait" : "handshake",animatable:!stalled,stalled,hasSampledActivity:true,
        values:transfer.fields.map(({path})=>({path,name:path.split(".").at(-1),width:trace.width(path),value:trace.value(path,k)}))};
      if (exec.linkId) {
        cycle.steps.splice(exec.index+1,0,request);
        record.steps++;
        cycle.steps.forEach((s,i)=>{s.index=i; s.id=record.inst+":"+k+":"+i; s.count=cycle.steps.length;});
      } else Object.assign(exec,request);
      record.replayFootprint.links.add(transfer.link);
      record.replayFootprint.nodes.add(from);
      record.replayFootprint.nodes.add(to);
    }
  }
  frames.forEach((frame,k)=>projectCycleOwners(frame,trace,k,links));
  // The SRAM run stops after clocking the last sampled edge. Its final
  // pre-edge minstret does not yet include the retirement on that edge.
  const datapath=trace.meta.socScene==="core-datapath";
  const counts=trace.column("top.u_core.retire_cnt");
  const count=datapath ? counts : counts?.slice(0,-1);
  const statistics={held:frames.filter(f=>f.gate.state==="HELD").length,
    retired:count?.every(v=>/^[\da-f]+$/i.test(v)) ?
      count.reduce((n,v)=>n+parseInt(v,16),0) : null};
  if(datapath){
    statistics.staticInstructions=Object.keys(trace.disasm).length;
    statistics.dispatched=rows.filter(row=>row.dispatch!=null).length;
  }
  return {trace, rows, frames, execution, replay, statistics,
    detailText(step,k) {
      const card = detailText(step);
      if (trace.meta?.socScene && step.kind==="stall" && !step.fetchWait &&
          frames[k]?.gate.reasons.some(reason=>reason.id==="memory")) {
        return [card[0],phrase("等待前序 LSU","Waiting for LSU")];
      }
      if (step.fetchWait || step.busWait || (!trace.meta?.socScene && step.kind==="stall")) {
        const bus = cacheBusStory(trace,k,phrase);
        if (bus.brief) return [card[0],bus.brief];
      }
      return card;
    },
    listStatus(row,k,actions) {
      const action=actions[0];
      if (action) {
        const brief={dispatch:"Issue",fetch:"Fetch","fetch-return":"IF resp","dispatch-wait":"ID wait",
          "ifu-skid":"IF skid","ifu-hold":"IF hold",kill:"Killed",complete:"Done",exec:row.unit?.toUpperCase()};
        return {text:brief[action.kind] ?? (action.kind==="wb" && row.wb ? "WB x"+row.wb.addr : action.short)};
      }
      if (k<row.fetch && frames[k].transfers.some(t=>t.link==="ifu--ibus_router" &&
          t.instruction===row.id && t.state==="stalled")) return {text:"IF wait",cls:"warn"};
    },
    timelineCycles:(record,cycles)=>timelineCycles(record,cycles,trace,execution), cycleActions:execution.cycleActions,
    transitionReason(k,short=false) { return pipelineStory(this,k,short); },
    describeStep(step,k,row) { return instructionStory(this,step,k,row); },
    stepSummary(step) {
      const data=step.values?.find(v=>/^wb[01]_data$/.test(v.name)) ?? step.values?.find(v=>v.width>1);
      return data?.label || step.reasons?.join(" · ") || step.label;
    },
    actionsFor:(id,k)=>execution.actionsFor(id,k), build:id=>replay.build(id),
    values:(keys,k)=>keys.filter(path=>trace.has(path)).map(path=>[path,formatValue(trace.value(path,k),trace.width(path))])};
}
