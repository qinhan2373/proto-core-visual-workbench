import {phrase,onLanguage} from "./workbench-i18n.js?v=5e832a8284d1e9ce";
import {addText} from "./workbench-dom.js?v=5e832a8284d1e9ce";
import {decodeRiscvWord} from "./riscv-decode.js?v=5e832a8284d1e9ce";
import {reasonsText,slotFeedback} from "./wide-program.js";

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
      h.set("c",player.returnToProgram?.k ?? player.k);
      if(session.timing?.active)h.set("timing","global");
      else if(player.replay.isOpen()) {
        const row=player.replay.inst.record;
        const entry=player.replay.catalog?.flatMap(group=>group.entries).find(item=>item.id===row.id);
        const op=entry?.mnemonic ?? decodeRiscvWord(parseInt(row.inst,16)).assembly.split(" ")[0];
        h.set("lib","1");h.set("op",op);
      }
      target.hash=h;location.assign(target);
    });
  }
  const guide=addText(app.querySelector(".mc-canvas-nav"),"button","");
  guide.className="pipeline-guide";guide.type="button";
  const refresh=()=>{
    const first=player.program?.frames.findIndex(f=>f.phase==="issue") ?? -1;
    guide.hidden=player.k!==0 || first<0 || session.timing?.active || player.replay.isOpen();
    guide.textContent=phrase("看首次派发","First issue")+" · T"+first+" →";
    guide.onclick=()=>{player.stop();player.seek(first);};
  };
  const previous=session.reader?.onCycle;
  if(session.reader)session.reader.onCycle=()=>{previous?.();refresh();};
  onLanguage(refresh);refresh();
}

export function wideFocus(session) {
  const f=session.player?.program?.frames[session.player.k],parts=f?.byInstruction.get(session.dispatchCheck?.instruction);
  return {nodes:new Set(parts?.residents ?? ["dispatch"]),links:[...(parts?.links ?? [])]};
}

export function mountWideDispatch(host,session) {
  const card=addText(host,"section","");card.className="si-dispatch-control wide-control";
  let last;
  function update(p,k) {
    if(!p?.config)return;
    const f=p.frames[k], lang=phrase("zh","en"),previous=last;
    last={f,lang,selection:session.dispatchCheck};
    if(previous?.f===f && previous.lang===lang && previous.selection===last.selection)return;
    const frag=document.createDocumentFragment(), {lanes,writePorts}=p.config;
    const rowOf=id=>session.player.rowsById.get(id);
    addText(frag,"h2","Dispatch Control");addText(frag,"small","T"+k+" · "+f.issued+"/"+lanes+" "+phrase("发射","issued"));
    const matrix=addText(frag,"div","");matrix.className="slot-matrix";
    for(const s of f.slots) {
      const row=rowOf(s.inst),b=addText(matrix,"button","");
      b.disabled=!row;b.dataset.state=s.unit?"issue":row?"hold":"idle";b.type="button";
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
    const units=addText(frag,"div","");units.className="unit-board";
    const cell=(parent,id)=>{
      const b=addText(parent,"button",""),res=f.execution.filter(e=>e.unit===id),issued=f.slots.find(s=>s.unit===id);
      addText(b,"b",id.toUpperCase());addText(b,"span",[issued?"ISSUE I"+issued.inst:"",...res.map(e=>"EX I"+e.inst)].filter(Boolean).join(" · ")||"IDLE");
      if(id==="dvu" && f.division?.rounds!=null)
        b.lastChild.append(" · "+f.division.rounds+"/32");
      if(res.length===1||issued)b.dataset.siInstruction=issued?.inst ?? res[0].inst;
      b.onclick=()=>session.graph.select("node",id);
    };
    const alus=lanes===4 ? addText(units,"div","") : units;
    if(lanes===4)alus.className="integer-lanes";
    for(let i=0;i<lanes;i++)cell(alus,"alu"+i);
    for(const unit of ["bru","csr","mlu","dvu","lsu"])cell(units,unit);
    addText(frag,"h3","Writeback · "+writePorts+"W");
    const ports=addText(frag,"div","");ports.className="wb-board";
    for(let i=0;i<writePorts;i++) {
      const row=f.actions.find(s=>s.kind==="wb" && s.row.wb.port==="wb"+i)?.row;
      const el=addText(ports,"div","");addText(el,"b","wb"+i+" · "+(i<lanes?"S"+i:i===lanes?"MDU":"LSU"));
      addText(el,"span",row?"I"+row.id+" · x"+row.wb.addr+" ← 0x"+row.wb.data:"IDLE");
    }
    card.replaceChildren(frag);
  }
  return {card,update};
}
