import { formatWord, registerAliases } from "../../../interactive/proto-core-visual-lab/module-state-model.js?v=5e832a8284d1e9ce";
import { DISPATCH } from "./dispatch-gating.js";
import { dispatchFocusGroups, gateCardData } from "./single-issue-dispatch.js?v=si-canvas-2";
import { dispatchPhases, dispatchTones } from "./single-cycle-activity.js?v=si-canvas-2";
import { lsuMachine } from "./proto-core-fsm.js?v=5e832a8284d1e9ce";
import { addText } from "./workbench-dom.js?v=5e832a8284d1e9ce";
import { phrase } from "./workbench-i18n.js?v=5e832a8284d1e9ce";

const instance = unit => "top.u_core.u_" + unit;
const units = ["alu","bru","csr","mlu","dvu","lsu"];
const statusNames = {ok:"Pass",bad:"Fail",warn:"Warn",idle:"N/A"};
const hex = n => n == null ? "—" : "0x" + n.toString(16);
const reg = n => registerAliases[n] ? registerAliases[n] + " (x" + n + ")" : "—";
const masks = mask => Array.from({length:32},(_,i)=>i).filter(i=>(mask >>> i) & 1);
const groups = [
  ["issue","Issued","--wire-writeback"],["fetch-wait","I-Cache Wait","--bus"],
  ["memory","D-Cache / LSU Wait","--stall"],["busy","EX Busy","--wire-data"],
  ["hazard","Scoreboard Hazard","--wire-feedback"],["redirect","Redirect / Trap","--bad"],
  ["idle","Idle / Reset","--muted"],["other","Other / Unknown","--line-dark"]
];

function element(parent,tag,cls,text="") {
  const el=addText(parent,tag,text);
  el.className=cls;
  return el;
}
function button(parent,text,action,key) {
  const b=addText(parent,"button",text);
  b.type="button";
  b.dataset.control=key;
  b.onclick=action;
  return b;
}

export function indexTrace(program) {
  const buckets=new Map(groups.map(([id])=>[id,[]]));
  const transitions=[];
  program.frames.forEach((frame,t)=>{
    const prev=program.frames[t-1];
    if (prev && (frame.gate.state!==prev.gate.state || frame.phase!==prev.phase)) transitions.push(t);
    let id=frame.phase;
    if (frame.gate.state==="ISSUED") id="issue";
    else if (id==="trap") id="redirect";
    else if (id==="reset" || id==="halt") id="idle";
    else if (id==="held" && frame.gate.reasons.some(r=>r.label==="LSU not ready")) id="memory";
    (buckets.get(id) ?? buckets.get("other")).push(t);
  });
  return {buckets,transitions,rows:new Map(program.rows.map(r=>[r.id,r]))};
}

function handshake(valid,ready) {
  if (valid===0) return "IDLE";
  if (valid===1 && ready!=null) return ready===1 ? "FIRE" : "WAIT";
  return "—";
}

export function drawWindow(host,frames,k,index,jump,abs) {
  const T=t=>abs?.[t]??t;
  const win=element(host,"figure","fsm-window"), last=frames.length-1;
  addText(win,"figcaption",phrase("近期派发","Dispatch window")+" · T"+T(Math.max(0,k-4))+"–T"+T(Math.min(last,k+4)));
  const track=element(win,"div","fsm-window-track");
  for (let t=k-4;t<=k+4;t++) {
    const f=frames[t], b=button(track,"",()=>jump(t),"slot"+(t-k));
    b.dataset.cycle=f ? String(t) : "";
    b.disabled=!f;
    if(t===k) b.setAttribute("aria-current","step");
    b.toggleAttribute("data-change",!!f && index.transitions.includes(t));
    const phase=dispatchPhases[index.phases?.[t] ?? f?.phase];
    b.dataset.tone=dispatchTones[index.phases?.[t] ?? f?.phase] ?? "run";
    element(b,"span","fsm-window-code",f?.issued ? "×"+f.issued : phase?.[0] ?? "");
    element(b,"span","fsm-window-tick",f ? String(T(t)) : "");
    if(f) b.title="T"+T(t)+" · "+f.gate.state+" · "+phrase(phase[1],phase[2]);
  }
  const nav=element(host,"div","dc-nav");
  const links=[
    [phrase("← 上次变化","← Prev change"),index.transitions.findLast(t=>t<k)],
    [phrase("下次变化 →","Next change →"),index.transitions.find(t=>t>k)],
    [phrase("下次阻塞","Next held"),frames.findIndex((f,t)=>t>k && f.gate.state==="HELD")],
    [phrase("下次派发","Next issue"),frames.findIndex((f,t)=>t>k && f.gate.state==="ISSUED")]
  ];
  links.forEach(([label,t],i)=>{
    const b=button(nav,label,()=>jump(t),"nav"+i);
    b.disabled=!(t>=0);
    if (!b.disabled) b.title=label+" · T"+T(t);
  });
}

function scoreboardConflicts(trace,k) {
  const read=pin=>trace.int(instance("scoreboard")+"."+pin,k);
  return [["raw_rs1","rs1","RAW"],["raw_rs2","rs2","RAW"],["waw_rd","rd","WAW"]]
    .filter(([flag])=>read(flag)===1)
    .map(([,operand,kind])=>({operand,kind,rd:read("score_"+operand)}));
}

function drawGateFlow(host,trace,k,data,selection,focus,conflicts) {
  const read=pin=>trace.int(DISPATCH+"."+pin,k);
  const flow=element(host,"div","dc-gate-flow");
  const input=element(flow,"div","dc-gate-input");
  const decode=element(input,"div","dc-decode-word");
  addText(decode,"small","u_decode · inst bits");
  addText(decode,"strong",formatWord(read("inst_bits")));
  if(read("inst_valid")===0) decode.title=phrase("inst_valid=0，当前显示保持的位值。","inst_valid=0; the displayed bits are held.");
  const lamps=element(input,"div","dc-lamps");
  for(const pin of ["inst_valid","dispatch_fire"]) {
    const bit=read(pin), lamp=element(lamps,"span","dc-lamp",pin);
    addText(lamp,"b",bit ?? "—");
    lamp.dataset.on=String(bit===1);
  }
  const arrow=pin=>{
    const el=element(flow,"div","dc-gate-arrow");
    el.dataset.on=String(read(pin)===1);
    el.setAttribute("aria-hidden","true");
  };
  arrow("inst_valid");
  const gates=element(flow,"div","dc-gates");
  const hazard=conflicts.map(({kind,rd})=>kind+" "+(registerAliases[rd] ?? "—"));
  const commonPins=["ex_in_flight","lsu_block","ex_kill","trap_pending"];
  const sampledCommon=commonPins.filter(pin=>read(pin)===1);
  for(const [group,label,pin,pass] of [
    ["hazard","Hazard","score_hazard",0],["common","Common gate","blocked",0],["ready","Target ready","target_ready",1]
  ]) {
    const bit=read(pin), blocked=bit!=null && bit!==pass;
    const gate=button(gates,"",()=>focus(group,null),"gate-"+group);
    gate.dataset.status=bit==null ? "unknown" : blocked ? "blocked" : "pass";
    const groups=dispatchFocusGroups(group,data.reasons);
    gate.setAttribute("aria-pressed",String(selection?.focus===group || groups.includes(selection?.focus)));
    addText(gate,"span",label);
    addText(gate,"strong",bit==null ? "—" : group==="ready" ? bit : blocked ? "Blocked" : "Pass");
    const causes=data.reasons.filter(r=>groups.includes(r.group)).map(r=>r.label);
    if(blocked) {
      const reasons=group==="hazard" && hazard.length ? hazard : causes.length ? causes :
        group==="common" && sampledCommon.length ? sampledCommon : [pin+"="+bit];
      addText(gate,"small",[...new Set(reasons)].join(" · "));
    }
    gate.title=pin+"="+(bit ?? "—");
  }
  arrow("dispatch_fire");
}

export function drawIfu(host,sample,wide) {
  const ifu=element(host,"div","dc-port dc-ifu");
  addText(ifu,"b","IFU");
  const ifuPins=wide ? ["count","pend_valid"] : ["occupancy","pend_valid","skid_valid"];
  const queue=addText(ifu,"span",ifuPins.map((pin,i)=>
    ["occ","pend","skid"][i]+" "+(sample("ifu",pin) ?? "—")).join(" · "));
  queue.title=ifuPins.map(pin=>pin+"="+(sample("ifu",pin) ?? "—")).join(" · ");
  addText(ifu,"b","I-Bus "+handshake(sample("ifu","ibus_valid"),sample("ifu","ibus_ready")));
}

function drawBoard(host,p,k,index,inspect) {
  const trace=p.trace, sample=(unit,pin)=>trace.int(instance(unit)+"."+pin,k);
  element(host,"h3","dc-board-title","Pipeline Occupancy");
  const grid=element(host,"div","dc-units"), residents=[];
  const dispatches=trace.eventsAt(k).filter(e=>e.kind==="dispatch");
  for (const unit of units) {
    const path=instance(unit), val=pin=>sample(unit,pin);
    const card=button(grid,"",()=>inspect(path),unit);
    const entries=trace.occupants(path,k).filter(e=>e.slot==="exec").map(e=>index.rows.get(e.inst)).filter(Boolean);
    residents.push(...entries.map(row=>({unit,row})));
    const incoming=dispatches.filter(e=>e.unit===unit).map(e=>index.rows.get(e.inst)).filter(Boolean);
    const pins=unit==="mlu" ? ["valid_q","valid2_q"] : unit==="dvu" ? ["busy"] : unit==="lsu" ? ["state"] : ["valid_q"];
    const values=pins.map(val);
    const csrControl=unit==="csr" && (val("trap_valid")===1 ? "TRAP" : val("csr_redirect_valid")===1 ? "REDIRECT" : null);
    const issue=sample("dispatch",unit+"_valid")===1;
    const occupied=Boolean(csrControl) || values.some(v=>v>0) || entries.length>0;
    const live=occupied || issue;
    card.dataset.live=String(live);
    card.dataset.issue=String(issue);
    const head=element(card,"span","dc-unit-head");
    addText(head,"strong",unit.toUpperCase());
    const mark=csrControl || (entries.some(r=>r.wb?.cycle===k) ? "WB" : occupied ? "EX" :
      values.every(v=>v===0) ? "IDLE" : "—");
    if(issue) element(head,"small","dc-issue","ISSUE");
    if(!issue || occupied) addText(head,"small",mark);
    const instructions=[...entries,...incoming.filter(row=>!entries.includes(row))];
    if(instructions.length===1) card.dataset.siInstruction=instructions[0].id;
    if(instructions.length) {
      const line=element(card,"span","dc-unit-inst");
      for(const row of instructions) {
        if(line.firstChild) line.append(" · ");
        const role=entries.length && incoming.length ? (incoming.includes(row) ? "ISSUE " : mark+" ") : "";
        addText(line,"span",role+"I"+row.id+" "+(row.op ?? row.asm)).dataset.siInstruction=row.id;
      }
    }
    card.title=[unit+"_valid="+(sample("dispatch",unit+"_valid") ?? "—"),...entries.map(r=>"EX · I"+r.id+" "+r.asm),...incoming.map(r=>"ISSUE → I"+r.id+" "+r.asm),
      ...pins.map((pin,i)=>pin+"="+(values[i] ?? "—"))].join("\n");
    if(unit==="mlu") element(card,"small","dc-detail","V1 "+(values[0] ?? "—")+" · V2 "+(values[1] ?? "—"));
    if(unit==="lsu") {
      let text=lsuMachine.states[values[0]]?.[0] ?? "—";
      if(val("dbus_valid")===1) text+=" · "+handshake(1,val("dbus_ready"))+" "+hex(val("dbus_addr"));
      if(text!==mark) element(card,"small","dc-detail",text);
    }
    if(unit==="dvu" && p.frames[k].division) {
      const rounds=p.frames[k].division.rounds;
      element(card,"small","dc-detail",(rounds ?? "—")+"/32");
      const meter=addText(card,"progress",""); meter.max=32;
      if(rounds!=null) meter.value=rounds;
      meter.setAttribute("aria-label",phrase("除法迭代进度","Division progress"));
    }
  }
  drawIfu(host,sample,false);
  const ports=element(host,"div","dc-writeback");
  for(const port of ["wb0","wb1"]) {
    const valid=sample("regfile",port+"_valid"), field=element(ports,"div","dc-port");
    addText(field,"b",port);
    addText(field,"span",valid===1 ? reg(sample("regfile",port+"_addr"))+" ← "+hex(sample("regfile",port+"_data")) :
      valid===0 ? "IDLE" : "—");
    field.dataset.live=String(valid===1);
  }
  return residents;
}

export function drawBusyRegisters(host,val) {
  const busy=val("busy");
  const heading=addText(host,"h3","Scoreboard");
  const maskNames=masks(busy);
  addText(heading,"small",busy==null ? "—" : maskNames.length ? maskNames.length+" busy" : "0 busy · all clear");
  const badges=element(host,"div","dc-badges");
  for (const [label,mask] of [["BUSY",busy],["SET",val("set_mask")],["CLR",val("score_clear_mask")]]) {
    if(mask==null && label!=="BUSY") element(badges,"span","dc-reg",label+" —");
    for(const n of masks(mask)) {
      const badge=element(badges,"span","dc-reg",label+" "+reg(n));
      badge.dataset.kind=label;
    }
  }
}

function drawScoreboard(host,trace,k,residents,conflicts) {
  const val=pin=>trace.int(instance("scoreboard")+"."+pin,k);
  drawBusyRegisters(host,val);
  if(val("score_hazard")!==1) return;
  for (const {operand,kind,rd} of conflicts) {
    // Only an older, resident writer with a matching sampled destination can own this dependency.
    const owners=residents.filter(({row})=>rd>0 && row.rd===rd && row.dispatch!=null && row.dispatch<k &&
      (trace.int(instance("scoreboard")+".set_mask",row.dispatch) >>> rd & 1));
    const owner=owners.length===1 ? owners[0] : null;
    const line=element(host,"div","dc-conflict",kind+" "+operand+" · "+reg(rd));
    if(owner) addText(line,"strong"," ← "+owner.unit.toUpperCase()+" · I"+owner.row.id+" "+owner.row.op);
    else line.title=phrase("当前采样未唯一确定生产者","The samples do not identify a unique producer");
  }
}

function drawChecks(host,data,selection,focus,inspect) {
  const head=addText(host,"div","");
  button(head,phrase("Dispatch 模块信号 ↗","Dispatch signals ↗"),()=>inspect(DISPATCH),"signals");
  const grid=element(host,"div","dc-checks");
  const selected=dispatchFocusGroups(selection?.focus,data.reasons);
  for(const group of data.groups) {
    const b=button(grid,"",()=>focus(group.id,null),"check-"+group.id);
    b.dataset.status=group.status;
    b.setAttribute("aria-pressed",String(selected.includes(group.id)));
    addText(b,"small",group.letter);
    addText(b,"b",group.title);
    addText(b,"em",statusNames[group.status]);
    b.title=group.chips.map(c=>c.name+"="+c.raw).join(" · ");
  }
  const chips=(selected.length ? selected : [data.primary]).flatMap(id=>data.groupById.get(id)?.chips ?? []);
  if(chips.length) {
    const signals=element(host,"div","dc-badges");
    for(const c of chips) element(signals,"code","dc-signal",c.name+"="+c.raw);
  }
  if(!data.reasons.length) return;
  const reasons=element(host,"div","dc-reasons");
  for(const r of data.reasons) {
    const b=button(reasons,r.label,()=>focus(r.group,r.id),"reason-"+r.id);
    b.setAttribute("aria-pressed",String(selection?.reason===r.id));
    b.title=r.evidence;
  }
}

export function drawDistribution(host,p,k,index,jump,categories=groups) {
  const head=addText(host,"h3",phrase("周期分布","Cycle distribution"));
  const total=p.frames.length;
  addText(head,"small",phrase(total+" 拍",total+" cycles"));
  const hint=phrase("每拍按主状态计一次；点击跳至下一次出现。","One primary state per cycle. Click to visit the next occurrence.");
  head.title=hint;
  const strip=element(host,"div","dc-distribution"), legend=element(host,"div","dc-legend");
  for(const [id,label,ink] of categories) {
    const cycles=index.buckets.get(id), n=cycles.length;
    if(id==="other" && !n) continue;
    const name=p.trace.meta.memory_config==="split-cache-4k" ? label : label.replace("I-Cache","I-Bus").replace("D-Cache","D-Bus");
    const pct=(100*n/total).toFixed(1)+"%";
    const next=cycles.find(t=>t>k) ?? cycles[0];
    const title=name+" · "+n+" / "+total+" · "+pct+(n ? " → T"+(p.trace.meta.absCycles?.[next]??next) : "");
    if(n) {
      const b=button(strip,"",()=>jump(next),"bar-"+id);
      b.style.flexGrow=n; b.style.background="var("+ink+")";
      b.title=title; b.setAttribute("aria-label",title);
    }
    const item=button(legend,"",()=>jump(next),"bucket-"+id);
    item.disabled=!n; item.title=title;
    item.style.setProperty("--category","var("+ink+")");
    addText(item,"span",name); addText(item,"b",n+" · "+pct);
  }
}

export function drawDispatchHeading(content,session,id,k,state,label) {
  const title=element(content,"div","dc-title");
  addText(title,"h2","Dispatch Control");
  const node=session.topology.nodes[id];
  const source=addText(title,"a","RTL ↗");
  source.href=session.graph.model.nodeById.get(id)?.source?.href ??
    "https://github.com/openecos-projects/proto-core/blob/"+session.topology.revision+"/"+node.file;
  source.target="_blank"; source.rel="noopener noreferrer"; source.title=node.file;
  const verdict=element(content,"div","dc-verdict");
  const badge=addText(verdict,"b","T"+(session.player.program.trace.meta.absCycles?.[k] ?? k)+" · "+label);
  badge.dataset.state=state;
  return verdict;
}

export function mountDispatchControl(host,session) {
  const card=element(host,"section","si-dispatch-control");
  const {graph}=session;
  let program,index,lastCycle,lastSelection,lastLang;
  const jump=t=>{session.player.stop(); session.player.seek(t);};
  const inspect=async id=>{
    if (!graph.model.nodeById.has(id)) {
      const scope=document.getElementById("scopeSelect");
      scope.value=session.architecture.scopes[0].id;
      await session.showView("pipeline",true);
      if (!graph.model.nodeById.has(id)) return;
    }
    graph.select("node",id);
  };
  const focus=(group,reason)=>{
    const old=session.dispatchCheck;
    session.dispatchCheck=old?.focus===group && old.reason===reason ? null : {focus:group,reason};
    graph.update();
    update(program,session.player.k);
  };
  function update(p,k) {
    if(!p?.frames[k]) return;
    const selection=session.dispatchCheck, lang=document.documentElement.lang;
    if(p===program && k===lastCycle && selection===lastSelection && lang===lastLang) return;
    if(p!==program) index=indexTrace(p);
    program=p; lastCycle=k; lastSelection=selection; lastLang=lang;
    const focused=card.contains(document.activeElement) && document.activeElement.dataset.control;
    const frame=p.frames[k], panel=graph.gating;
    const data=panel?.trace===p.trace && panel.data?.cycle===k ? panel.data : gateCardData(p.trace,k,frame.gate);
    const content=document.createDocumentFragment();
    const unit=p.trace.eventsAt(k).find(e=>e.kind==="dispatch")?.unit;
    const label=frame.gate.state+(frame.gate.state==="ISSUED" && unit ? " → "+unit.toUpperCase() : "");
    const verdict=drawDispatchHeading(content,session,DISPATCH,k,frame.gate.state,label);
    const inst=data.instruction;
    const valid=p.trace.int(DISPATCH+".inst_valid",k);
    const head=addText(verdict,"code",valid===0 ? "No valid instruction" : valid===1 && inst ? "I"+inst.id+" "+inst.asm : "—");
    if(valid===1 && Number.isInteger(inst?.id)) head.dataset.siInstruction=inst.id;
    drawWindow(content,p.frames,k,index,jump,p.trace.meta.absCycles);
    const conflicts=scoreboardConflicts(p.trace,k);
    drawGateFlow(content,p.trace,k,data,selection,focus,conflicts);
    const residents=drawBoard(content,p,k,index,inspect);
    drawScoreboard(content,p.trace,k,residents,conflicts);
    const checks=element(content,"details","dc-check-disclosure");
    checks.open=card.querySelector(".dc-check-disclosure")?.open ?? false;
    addText(checks,"summary","Dispatch Checks · A–F");
    drawChecks(checks,data,selection,focus,inspect);
    drawDistribution(content,p,k,index,jump);
    card.replaceChildren(content);
    if(focused) card.querySelector('[data-control="'+focused+'"]')?.focus({preventScroll:true});
  }
  return {card,update};
}
