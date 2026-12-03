import { registerAliases } from "../../../interactive/proto-core-visual-lab/module-state-model.js?v=5e832a8284d1e9ce";
import { DISPATCH } from "./dispatch-gating.js";
import { gateCardData } from "./single-issue-dispatch.js?v=si-canvas-2";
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

function drawWindow(host,frames,k,index,jump) {
  const win=element(host,"figure","fsm-window"), last=frames.length-1;
  addText(win,"figcaption",phrase("近期派发","Dispatch window")+" · T"+Math.max(0,k-4)+"–T"+Math.min(last,k+4));
  const track=element(win,"div","fsm-window-track");
  for (let t=k-4;t<=k+4;t++) {
    const f=frames[t], b=button(track,"",()=>jump(t),"slot"+(t-k));
    b.dataset.cycle=f ? String(t) : "";
    b.disabled=!f;
    if(t===k) b.setAttribute("aria-current","step");
    b.toggleAttribute("data-change",!!f && frames[t-1]?.phase!==f.phase);
    const phase=dispatchPhases[f?.phase];
    b.dataset.tone=dispatchTones[f?.phase] ?? "run";
    element(b,"span","fsm-window-code",phase?.[0] ?? "");
    element(b,"span","fsm-window-tick",f ? String(t) : "");
    if(f) b.title="T"+t+" · "+f.gate.state+" · "+phrase(phase[1],phase[2]);
  }
  const nav=element(host,"div","dc-nav");
  const links=[
    [phrase("← 上次变化","← Prev change"),index.transitions.findLast(t=>t<k)],
    [phrase("下次变化 →","Next change →"),index.transitions.find(t=>t>k)],
    [phrase("下次阻塞","Next held"),frames.findIndex((f,t)=>t>k && f.gate.state==="HELD")],
    [phrase("下次派发","Next issue"),index.buckets.get("issue").find(t=>t>k)]
  ];
  links.forEach(([label,t],i)=>{
    const b=button(nav,label,()=>jump(t),"nav"+i);
    b.disabled=!(t>=0);
    if (!b.disabled) b.title=label+" · T"+t;
  });
}

function drawBoard(host,p,k,index,inspect) {
  const trace=p.trace, sample=(unit,pin)=>trace.int(instance(unit)+"."+pin,k);
  addText(host,"h3","Pipeline Occupancy");
  const ifu=element(host,"div","dc-port");
  addText(ifu,"b","IFU");
  const ifuPins=["occupancy","pend_valid","skid_valid"];
  const queue=addText(ifu,"span",ifuPins.map((pin,i)=>
    ["occ","pend","skid"][i]+" "+(sample("ifu",pin) ?? "—")).join(" · "));
  queue.title=ifuPins.map(pin=>pin+"="+(sample("ifu",pin) ?? "—")).join(" · ");
  addText(ifu,"b","I-Bus "+handshake(sample("ifu","ibus_valid"),sample("ifu","ibus_ready")));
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
    const live=Boolean(csrControl) || values.some(v=>v>0) || entries.length>0 || incoming.length>0;
    card.dataset.live=String(live);
    const head=element(card,"span","dc-unit-head");
    addText(head,"strong",unit.toUpperCase());
    const mark=csrControl || (incoming.length ? "ISSUE" : entries.some(r=>r.wb?.cycle===k) ? "WB" : live ? "EX" :
      values.every(v=>v===0) ? "IDLE" : "—");
    addText(head,"small",mark);
    const instructions=[...entries,...incoming.filter(row=>!entries.includes(row))];
    if(instructions.length===1) card.dataset.siInstruction=instructions[0].id;
    if(instructions.length) {
      const line=element(card,"span","dc-unit-inst");
      for(const row of instructions) {
        if(line.firstChild) line.append(" · ");
        addText(line,"span","I"+row.id+" "+(row.op ?? row.asm)).dataset.siInstruction=row.id;
      }
    }
    card.title=[...entries.map(r=>"EX · I"+r.id+" "+r.asm),...incoming.map(r=>"ISSUE → I"+r.id+" "+r.asm),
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

function drawScoreboard(host,trace,k,residents) {
  const val=pin=>trace.int(instance("scoreboard")+"."+pin,k);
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
  if(val("score_hazard")!==1) return;
  for (const [flag,operand,kind] of [["raw_rs1","rs1","RAW"],["raw_rs2","rs2","RAW"],["waw_rd","rd","WAW"]]) {
    if(val(flag)!==1) continue;
    const rd=val("score_"+operand);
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
  const head=addText(host,"h3","Dispatch Checks");
  button(head,phrase("Dispatch 模块信号 ↗","Dispatch signals ↗"),()=>inspect(DISPATCH),"signals");
  const grid=element(host,"div","dc-checks");
  for(const group of data.groups) {
    const b=button(grid,"",()=>focus(group.id,null),"check-"+group.id);
    b.dataset.status=group.status;
    b.setAttribute("aria-pressed",String(selection?.focus===group.id));
    addText(b,"small",group.letter);
    addText(b,"b",group.title);
    addText(b,"em",statusNames[group.status]);
    b.title=group.chips.map(c=>c.name+"="+c.raw).join(" · ");
  }
  const active=data.groupById.get(selection?.focus ?? data.primary);
  if(active) {
    const signals=element(host,"div","dc-badges");
    for(const c of active.chips) element(signals,"code","dc-signal",c.name+"="+c.raw);
  }
  if(!data.reasons.length) return;
  const reasons=element(host,"div","dc-reasons");
  for(const r of data.reasons) {
    const b=button(reasons,r.label,()=>focus(r.group,r.id),"reason-"+r.id);
    b.setAttribute("aria-pressed",String(selection?.reason===r.id));
    b.title=r.evidence;
  }
}

function drawDistribution(host,p,k,index,jump) {
  const head=addText(host,"h3",phrase("周期分布","Cycle distribution"));
  const total=p.frames.length;
  addText(head,"small",phrase(total+" 拍",total+" cycles"));
  const hint=phrase("每拍按主状态计一次；点击跳至下一次出现。","One primary state per cycle. Click to visit the next occurrence.");
  head.title=hint;
  const strip=element(host,"div","dc-distribution"), legend=element(host,"div","dc-legend");
  for(const [id,label,ink] of groups) {
    const cycles=index.buckets.get(id), n=cycles.length;
    if(id==="other" && !n) continue;
    const name=p.trace.meta.memory_config==="split-cache-4k" ? label : label.replace("I-Cache","I-Bus").replace("D-Cache","D-Bus");
    const pct=(100*n/total).toFixed(1)+"%";
    const next=cycles.find(t=>t>k) ?? cycles[0];
    const title=name+" · "+n+" / "+total+" · "+pct+(n ? " → T"+next : "");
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

export function mountDispatchControl(host,session) {
  const card=element(host,"section","si-dispatch-control");
  const {graph}=session;
  let program,index,lastCycle,lastSelection,lastLang;
  const jump=t=>{session.player.stop(); session.player.seek(t);};
  const inspect=id=>{
    if (!graph.model.nodeById.has(id)) {
      const scope=document.getElementById("scopeSelect");
      scope.value=session.architecture.scopes[0].id;
      session.showView("pipeline",true);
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
    const title=element(content,"div","dc-title");
    addText(title,"h2","Dispatch Control");
    const node=session.topology.nodes[DISPATCH];
    const source=addText(title,"a","RTL ↗");
    source.href=graph.model.nodeById.get(DISPATCH)?.source?.href ??
      "https://github.com/openecos-projects/proto-core/blob/"+session.topology.revision+"/"+node.file;
    source.target="_blank"; source.rel="noopener noreferrer"; source.title=node.file;
    const verdict=element(content,"div","dc-verdict");
    const unit=p.trace.eventsAt(k).find(e=>e.kind==="dispatch")?.unit;
    const badge=addText(verdict,"b","T"+k+" · "+frame.gate.state+(frame.gate.state==="ISSUED" && unit ? " → "+unit.toUpperCase() : ""));
    badge.dataset.state=frame.gate.state;
    const inst=data.instruction;
    const valid=p.trace.int(DISPATCH+".inst_valid",k);
    const head=addText(verdict,"code",valid===0 ? "No valid instruction" : valid===1 && inst ? "I"+inst.id+" "+inst.asm : "—");
    if(valid===1 && Number.isInteger(inst?.id)) head.dataset.siInstruction=inst.id;
    drawWindow(content,p.frames,k,index,jump);
    const residents=drawBoard(content,p,k,index,inspect);
    drawScoreboard(content,p.trace,k,residents);
    drawChecks(content,data,selection,focus,inspect);
    drawDistribution(content,p,k,index,jump);
    card.replaceChildren(content);
    if(focused) card.querySelector('[data-control="'+focused+'"]')?.focus({preventScroll:true});
  }
  return {card,update};
}
