import {linkToSoc} from "./single-panel-text.js";
import {drawDispatchHeading,drawWindow,drawIfu,drawBusyRegisters,drawDistribution} from "./single-dispatch-control.js";
import {waitingForBus} from "./single-cache.js?v=split-cache-1";
import {registerAliases} from "../../../interactive/proto-core-visual-lab/module-state-model.js?v=5e832a8284d1e9ce";
import {phrase,onLanguage} from "./workbench-i18n.js?v=5e832a8284d1e9ce";
import {addText} from "./workbench-dom.js?v=5e832a8284d1e9ce";
import {decodeRiscvWord} from "./riscv-decode.js?v=5e832a8284d1e9ce";
import {reasonsText,slotFeedback,writePortSample} from "./wide-program.js";

export function mountArchitectureSwitch(session,config) {
  const {app,player}=session,brand=app.querySelector(".brand"),bar=document.createElement("nav");
  brand.querySelector("h1").textContent="Proto-Core";
  bar.className="issue-switch";bar.setAttribute("aria-label","Pipeline architecture");brand.after(bar);
  for(const [key,title] of [["single","Single-Issue"],["dual","Dual-Issue"],["quad","Quad-Issue"]]) {
    const a=addText(bar,"a",title),url=new URL("pipeline.html",location.href);
    url.searchParams.set("arch",key);a.href=url.href;
    if(key===config.key)a.setAttribute("aria-current","page");
    a.addEventListener("click",event=>{
      if(event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)return;
      event.preventDefault();if(key===config.key)return;
      const target=new URL(a.href), h=new URLSearchParams();
      target.searchParams.set("lang",phrase("zh","en"));
      target.searchParams.set("theme",document.documentElement.dataset.theme ?? "light");
      target.searchParams.set("view",session.mode);
      h.set("t",player.source==="trap"?"trap":"datapath");
      if(!player.program.trace.meta.socScene)h.set("c",player.returnToProgram?.k ?? player.k);
      if(session.timing?.active)h.set("timing","global");
      else if(player.replay.isOpen() && !player.program.trace.meta.socScene) {
        const row=player.replay.inst.record;
        const entry=player.replay.catalog?.flatMap(group=>group.entries).find(item=>item.id===row.id);
        const op=entry?.mnemonic ?? decodeRiscvWord(parseInt(row.inst,16)).assembly.split(" ")[0];
        h.set("lib","1");h.set("op",op);
      }
      target.hash=h;location.assign(target);
    });
  }
  const soc=addText(bar,"a","Proto-SoC");
  linkToSoc(soc);
  const guide=addText(app.querySelector(".mc-canvas-nav"),"button","");
  guide.className="pipeline-guide";guide.type="button";
  const refresh=()=>{
    const first=player.program?.frames.findIndex(f=>f.phase==="issue") ?? -1;
    guide.hidden=Boolean(player.program?.trace.meta.socScene) || player.k!==0 || first<0 || session.timing?.active || player.replay.isOpen();
    guide.textContent=phrase("看首次派发","First issue")+" · T"+first+" →";
    guide.onclick=()=>{player.stop();player.seek(first);};
  };
  const previous=session.reader?.onCycle;
  if(session.reader)session.reader.onCycle=()=>{previous?.();refresh();};
  onLanguage(refresh);refresh();
  return soc;
}

export function wideFocus(session) {
  const f=session.player?.program?.frames[session.player.k],parts=f?.byInstruction.get(session.dispatchCheck?.instruction);
  return {nodes:new Set(parts?.residents ?? ["dispatch"]),links:[...(parts?.links ?? [])]};
}

const distribution = [
  ["full","Full issue","--wire-writeback"], ["partial","Partial issue","--active"],
  ["hazard","Scoreboard Stall","--wire-feedback"], ["group","Group dependency","--wire-control"],
  ["fetch-wait","I-Cache Wait","--bus"], ["memory","D-Cache Wait","--stall"],
  ["busy","EX / LSU interlock","--wire-data"], ["held","Dispatch Stall","--muted"],
  ["redirect","Redirect / Trap","--bad"], ["idle","Idle / Reset","--line-dark"]
];

export function indexWideDecisions(p) {
  const buckets=new Map(distribution.map(([id])=>[id,[]])), transitions=[], phases=[];
  let previous;
  p.frames.forEach((f,k)=>{
    const reasons=f.slots.flatMap(s=>s.reasons ?? []);
    let bucket=f.phase;
    if(f.issued) bucket=f.issued===p.config.lanes ? "full" : "partial";
    else if(f.phase==="reset") bucket="idle";
    else if(f.phase==="trap") bucket="redirect";
    else if(f.phase!=="redirect") {
      if(reasons.some(r=>r.startsWith("score_"))) bucket="hazard";
      else if(reasons.some(r=>r.startsWith("group_"))) bucket="group";
      else if(waitingForBus(p.trace,k,"d")) bucket="memory";
      else if(reasons.some(r=>["mdu_in_flight","lsu_block"].includes(r))) bucket="busy";
      else if(!reasons.length && waitingForBus(p.trace,k,"i")) bucket="fetch-wait";
    }
    buckets.get(bucket).push(k);
    phases[k]=bucket==="group" ? "held" : ["partial","full","idle","redirect"].includes(bucket) ? f.phase : bucket;
    const state=bucket+"/"+f.phase+"/"+f.issued;
    if(k && previous!==state) transitions.push(k);
    previous=state;
  });
  return {buckets,transitions,phases};
}

export function mountWideDispatch(host,session) {
  const card=addText(host,"section","");card.className="si-dispatch-control wide-control";
  let last,program,index;
  const jump=t=>{session.player.stop();session.player.seek(t);};
  function update(p,k) {
    if(!p?.config)return;
    if(program!==p) {program=p;index=indexWideDecisions(p);}
    const f=p.frames[k], lang=phrase("zh","en"),previous=last;
    last={f,lang,selection:session.dispatchCheck};
    if(previous?.f===f && previous.lang===lang && previous.selection===last.selection)return;
    const frag=document.createDocumentFragment(), {lanes,writePorts}=p.config;
    const rowOf=id=>session.player.rowsById.get(id);
    const focused=card.contains(document.activeElement) && document.activeElement.dataset.control;
    const state=f.gate.state;
    drawDispatchHeading(frag,session,"dispatch",k,state,f.issued ? f.issued+"/"+lanes+" ISSUED" : state);
    drawWindow(frag,p.frames,k,index,jump);
    const matrix=addText(frag,"div","");matrix.className="slot-matrix";
    for(const s of f.slots) {
      const row=rowOf(s.inst),b=addText(matrix,"button","");
      b.dataset.control="lane"+s.lane;b.disabled=!row;b.dataset.state=s.unit?"issue":row?"hold":"idle";b.type="button";
      addText(b,"b","S"+s.lane);addText(b,"span",row?"I"+row.id+" · "+row.asm:"—");
      addText(b,"strong",s.unit?"ISSUE → "+s.unit.toUpperCase():row?"HOLD":"IDLE");
      if(s.reasons)addText(b,"small",reasonsText(s.reasons));
      const feedback=slotFeedback(f,s.lane);
      if(feedback.length)addText(b,"small","EX · "+feedback.join(" · "));
      if(row) {
        b.dataset.siInstruction=row.id;b.setAttribute("aria-pressed",String(session.dispatchCheck?.instruction===row.id));
        b.onclick=()=>{session.dispatchCheck=session.dispatchCheck?.instruction===row.id?null:{focus:"slot",instruction:row.id};
          session.graph.update();session.graph.dataflow.sync(true);update(p,k);};
      }
    }
    if(f.signals.length) {
      const ev=addText(frag,"p","");ev.className="lane-signals";
      ev.textContent=f.signals.map(e=>e.kind==="late-forward"?"Forward · R"+e.readPort+" ← 0x"+e.data:
        e.signal.split(".").at(-1)+" = 0x"+e.mask.toString(16)).join(" · ");
    }
    addText(frag,"h3","Pipeline Occupancy");
    const units=addText(frag,"div","");units.className="dc-units unit-board";
    function cell(parent,id) {
      const b=addText(parent,"button",""), res=f.execution.filter(e=>e.unit===id);
      const incoming=f.slots.find(s=>s.unit===id);
      b.type="button";b.dataset.control=id;b.dataset.live=String(!!(res.length || incoming));
      b.dataset.issue=String(!!incoming);
      const head=addText(b,"span","");head.className="dc-unit-head";
      addText(head,"strong",id.toUpperCase());
      if(incoming) addText(head,"small","ISSUE").className="dc-issue";
      if(res.length || !incoming) addText(head,"small",res.length ? "EX" : "IDLE");
      if(incoming || res.length) {
        const line=addText(b,"span","");line.className="dc-unit-inst";
        const ids=[...new Set([incoming?.inst,...res.map(e=>e.inst)].filter(Number.isInteger))];
        for(const id of ids) {
          if(line.childNodes.length) line.append(" · ");
          const row=rowOf(id), op=row?.op ?? row?.asm?.split(/\s+/)[0];
          const role=incoming && res.length ? (id===incoming.inst ? "ISSUE " : "EX ") : "";
          addText(line,"span",role+"I"+id+(op ? " "+op : "")).dataset.siInstruction=id;
        }
        if(ids.length===1)b.dataset.siInstruction=ids[0];
      }
      if(id==="dvu" && f.division?.rounds!=null) {
        addText(b,"small",f.division.rounds+"/32").className="dc-detail";
        const meter=addText(b,"progress","");meter.max=32;meter.value=f.division.rounds;
        meter.setAttribute("aria-label",phrase("除法迭代进度","Division progress"));
      }
      b.onclick=()=>session.graph.select("node",id);
    }
    const alus=lanes===4 ? addText(units,"div","") : units;
    if(lanes===4)alus.className="integer-lanes";
    for(let i=0;i<lanes;i++)cell(alus,"alu"+i);
    for(const unit of ["bru","csr","mlu","dvu","lsu"])cell(units,unit);
    const sample=(unit,pin)=>p.trace.int("top.u_core.u_"+unit+"."+pin,k);
    drawIfu(frag,sample,true);
    addText(frag,"h3","Writeback · "+writePorts+"W");
    const ports=addText(frag,"div","");ports.className="dc-writeback wb-board";
    for(let i=0;i<writePorts;i++) {
      const row=f.actions.find(s=>s.kind==="wb" && s.row.wb.port==="wb"+i)?.row;
      const wb=writePortSample(p.trace,k,i);
      const el=addText(ports,"div","");el.className="dc-port";el.dataset.live=String(wb.valid===true);
      addText(el,"b","wb"+i+" · "+(i<lanes?"S"+i:i===lanes?"MDU":"LSU"));
      const origin=row ? "I"+row.id+" · " : "";
      const result=wb.rd===0 ? phrase("x0 · 忽略写入","x0 · write ignored") :
        (registerAliases[wb.rd] ?? "—")+" ← "+(wb.data==null ? "—" : "0x"+wb.data);
      addText(el,"span",wb.valid ? origin+result : wb.valid===false ? "IDLE" : "—");
    }
    drawBusyRegisters(frag,pin=>sample("scoreboard",pin));
    drawDistribution(frag,p,k,index,jump,distribution);
    card.replaceChildren(frag);
    if(focused)card.querySelector('[data-control="'+focused+'"]')?.focus({preventScroll:true});
  }
  return {card,update};
}
