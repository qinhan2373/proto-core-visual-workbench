import { MultiWireReader } from "./multi-wire-reader.js?v=5e832a8284d1e9ce";
import { unknownReading } from "./multi-reader-signals.js?v=5e832a8284d1e9ce";
import { mountLedger } from "./multi-analysis.js?v=5e832a8284d1e9ce";
import { $, addText } from "./workbench-dom.js?v=5e832a8284d1e9ce";
import { phrase, onLanguage } from "./workbench-i18n.js?v=5e832a8284d1e9ce";

const scenes = [
  ["alu",26,"ALU 运算","ALU calculation","li t0,21 操作数已就绪，ALU 算出 0x15 等待写回。","ALU computes 0x15 for li t0,21, ready for writeback."],
  ["writeback",27,"寄存器写回","Register writeback","Regfile 写入 t0 = 0x15，时钟沿更新 PC。","Regfile writes 0x15 to t0 and PC advances at the clock edge."],
  ["divide",58,"多周期除法","Iterative division","除法执行到 16/32 拍，等待 div_done，本拍无总线访问。","Division is 16/32 iterations complete. The core waits for div_done with no bus transfer."],
  ["trap",42,"异常入口 (Trap)","Trap entry","ecall 进入 Trap，CSR 准备写入 mcause ← 0xb，沿后 PC 转向 mtvec。","On ecall trap entry, CSR requests mcause ← 0xb. PC takes mtvec after the clock edge."],
  ["timing",26,"关键路径 → RTL","Critical timing → RTL","已标出最差路径，点击右侧节点可定位对应 RTL 代码。","Select a landmark on the worst OpenSTA path to inspect its RTL source lines."]
];
const closedKey = "vis-flow:multi:guide-closed";

function button(parent,text,id) {
  const el = addText(parent,"button",text);
  el.id=id; el.type="button";
  return el;
}

export function mountReader(session,bookmark) {
  const {app,player,graph} = session;
  graph.readerWires = new MultiWireReader(session);
  graph.enableCameraMotion();
  graph.setPanHover = active => {
    graph.panning = active;
    graph.svg.toggleAttribute("data-panning",active);
    if (active) { graph.hoverConnections(null); graph.hideTip(); }
  };
  const menu = document.createElement("details");
  menu.id="scenarioMenu"; menu.className="app-menu";
  $("sessionMenu").before(menu);
  const label=addText(menu,"summary",""), list=addText(menu,"div","");
  list.className="popover";
  const items=scenes.map(([id],i)=>{
    const b=button(list,"","scene-"+id);
    b.onclick=()=>{menu.open=false; choose(i);};
    return b;
  });
  const nav=app.querySelector(".mc-canvas-nav"), guide=addText(nav,"section","");
  guide.id="scenarioGuide"; guide.hidden=true;
  const trapNotice=document.createElement("div");
  trapNotice.className="mc-trap-notice";
  const trapMessage=addText(trapNotice,"span","");
  const showTrap=button(trapNotice,"","showTrapPath");
  showTrap.onclick=()=>{
    $("scopeSelect").value="all";
    app.querySelector('[data-view="traps"]').click();
  };
  app.querySelector(".mc-activity-label").after(trapNotice);
  const count=addText(guide,"small",""), line=addText(guide,"span","");
  const start=button(guide,"","sceneStart"); start.onclick=()=>choose(0);
  const prev=button(guide,"‹","scenePrev"), next=button(guide,"›","sceneNext"), close=button(guide,"×","sceneClose");
  let active=null, request=0, pending=false;
  const cancel=()=>{
    ++request;
    if (pending) { ++player.ticket; session.cancelTimingOpen?.(); }
    pending=false; active=null; guide.hidden=true;
  };
  const dismiss=()=>{
    if(active===null && !pending) return;
    cancel(); sessionStorage.setItem(closedKey,"1");
  };
  menu.addEventListener("toggle",()=>{
    if(menu.open) for(const peer of app.querySelectorAll(".app-menu[open]")) if(peer!==menu) peer.open=false;
  });
  window.addEventListener("hashchange",async()=>{
    const target=new URLSearchParams(location.hash.slice(1));
    cancel(); session.cancelTimingOpen?.(); player.stop(); session.timing?.close();
    if(player.replay.isOpen()) player.replay.close();
    graph.select(null);
    await session.restoreBookmark(target);
  });
  close.onclick=dismiss;
  prev.onclick=()=>choose((active+4)%5);
  next.onclick=()=>choose((active+1)%5);
  function paint() {
    trapMessage.textContent=phrase("异常路径在基础视图中隐藏","Trap path is hidden in Base Datapath");
    showTrap.textContent=phrase("展开异常路径","Show With Traps");
    label.textContent=phrase("示例 ▾","Scenarios ▾");
    scenes.forEach((s,i)=>{items[i].textContent=(i+1)+". "+phrase(s[2],s[3])+" · "+(i===4?"Global":"T"+s[1]);});
    prev.ariaLabel=phrase("上一个示例","Previous scenario"); next.ariaLabel=phrase("下一个示例","Next scenario");
    close.ariaLabel=phrase("关闭提示","Dismiss guide");
    const welcome=active===-1;
    start.hidden=!welcome; count.hidden=prev.hidden=next.hidden=welcome;
    if(welcome){line.textContent=phrase("当前为复位拍，可单步推进","Step forward from reset.");start.textContent=phrase("看示例：ALU (T26) →","Start tour: ALU calculation (T26) →");}
    else if(active!==null){count.textContent=(active+1)+"/5";line.textContent=phrase(...scenes[active].slice(4));line.title=line.textContent;}
  }
  async function choose(i) {
    cancel(); session.cancelImportBookmark?.();
    const ticket=request, timing=i===4, variant=i===3?"traps":"normal", trace=i===3?"trap":"datapath";
    pending=true;
    try {
      player.stop(); session.cancelTimingOpen?.(); session.timing?.close();
      if (player.replay.isOpen()) player.replay.close();
      if ($("scopeSelect").value!=="all" || session.mode!==variant) {
        $("scopeSelect").value="all"; session.showView(variant,true);
      }
      if(graph.logic) $("logicView").value="";
      if(graph.logic) $("logicView").dispatchEvent(new Event("change"));
      graph.select(null);
      if(player.source!==trace) await player.load(trace);
      if(ticket!==request || player.source!==trace) return;
      player.seek(scenes[i][1]);
      if(timing) {
        await session.openTiming("global");
        if(ticket!==request || !session.timing.active) return;
        session.timing.focus(0,false);
      } else { session.workbench.restoreCamera("all"); graph.fit(); }
      active=i; guide.hidden=false; paint();
    } finally { if(ticket===request) pending=false; }
  }
  for(const id of ["cycleSlider","traceSelect","traceFile","scopeSelect","logicView"])
    $(id).addEventListener(id==="cycleSlider"?"input":"change",dismiss,true);
  for(const id of ["playBtn","prevBtn","nextBtn","execModeBtn","criticalPathBtn","replayBtn"])
    $(id).addEventListener("click",dismiss,true);
  app.addEventListener("click",e=>{
    if(e.target.closest("[data-view],.mc-clock-history button,.inst-wrap .inst-row")) dismiss();
  },true);
  const clean=!bookmark.size && session.mode==="normal" && !$("edit").checked && !document.documentElement.dataset.authoring;
  if(clean && !sessionStorage.getItem(closedKey) && player.source==="datapath" && player.k===0){active=-1;guide.hidden=false;}
  paint(); onLanguage(paint);
  mountShare(session);
  const refreshLedger=mountLedger(session);
  const skip=$("skipWaitBtn"), rail=$("cycleRail");
  let drawn=null;
  skip.onclick=()=>{
    player.stop();
    player.seek(player.program.nextKeyCycle(player.k));
  };
  function refreshRail() {
    const program=player.program;
    if (!program) return;
    skip.disabled=player.k >= (player.replay.isOpen() ? player.replay.inst.end : program.frames.length-1);
    if (program === drawn) return;
    drawn=program;
    const colors={run:"var(--mc-rail-run)",ibus:"var(--mc-rail-wait)",dbus:"var(--mc-rail-wait)",div:"var(--mc-rail-wait)",trap:"var(--mc-rail-trap)",other:"var(--mc-rail-idle)"};
    const stops=[], count=program.frames.length;
    let start=0;
    for (let end=1;end<=count;end++) {
      const color=colors[program.cycleKind(start)];
      if (end<count && color===colors[program.cycleKind(end)]) continue;
      // The native thumb travels between the centers of the first and last samples.
      const boundary=i=>i===0?0:i===count?100:100*(i-.5)/(count-1);
      stops.push(color+" "+boundary(start)+"% "+boundary(end)+"%");
      start=end;
    }
    rail.style.background=stops.length===1 ? colors[program.cycleKind(0)] : "linear-gradient(to right,"+stops.join(",")+")";
  }
  refreshRail();
  return {onCycle(){graph.readerWires.paintTip();refreshLedger();refreshRail();if(!pending && active!==null && player.k!==(scenes[active]?.[1] ?? 0)) dismiss();}};
}

const consumers = new Set(["u_decode","u_regfile","operands","a_q","b_q","u_alu","u_mul","u_div","dbus","branch","u_csr"]);
export function renderOperandProvenance(host,session,sel) {
  host.querySelector(".mc-provenance")?.remove();
  const {player,graph}=session, p=player.program, k=player.k;
  const origin=session.producerReturn;
  const back=origin?.program===p && origin.target===k;
  if (!back) session.producerReturn=null;
  const sources=sel?.kind==="node" && consumers.has(sel.id) ? p.operandSources(k) : [];
  const imm=sel?.kind==="node" && consumers.has(sel.id) ? p.immediateAt(k) : null;
  if (!back && !sources.length && !imm) return;
  const card=document.createElement("section");
  card.className="mc-provenance";
  const anchor=host.querySelector(".mc-internal-preview") ?? host.querySelector(".cycle-state-card") ?? host.querySelector("h2");
  if (anchor) anchor.after(card); else host.prepend(card);
  if (back) {
    const b=addText(card,"button",phrase("← 返回 T","← Back to T")+origin.cycle);
    b.dataset.producerBack="";
    b.onclick=()=>{
      session.producerReturn=null; player.stop(); player.seek(origin.cycle);
      graph.select(origin.kind,origin.id);
    };
  }
  if (!sources.length && !imm) return;
  addText(card,"h3",phrase("操作数来源","Operand provenance"));
  if (imm) addText(card,"code","imm = 0x"+(imm.value>>>0).toString(16)+" ("+imm.value+")");
  for (const {field,alias,addr,value,producer} of sources) {
    const line=addText(card,"div","");
    const unknown=unknownReading(value);
    const v=unknown?.text ?? (value==null ? "—" : "0x"+value.replace(/^0+(?=[0-9a-f])/i,""));
    const source=addText(line,"code",field+" · "+alias+" (x"+addr+") = "+v);
    if (unknown) {source.className="mc-unknown";source.title=unknown.title;}
    if (producer) {
      const row=p.rows[producer.row], label=row?"#"+row.id+" "+row.asm:phrase("寄存器写入","GPR write");
      addText(line,"span","← "+label+" @ T"+producer.cycle);
      const jump=addText(line,"button",phrase("跳转","Jump"));
      jump.dataset.producerCycle=producer.cycle;
      jump.onclick=()=>{
        player.stop();
        if (player.replay.isOpen()) player.replay.close();
        session.producerReturn={program:p,cycle:k,id:sel.id,kind:sel.kind,target:producer.cycle};
        player.seek(producer.cycle); graph.select("node","wb");
      };
    } else addText(line,"span",addr?phrase("当前 Trace 无前置写入","No prior write in trace"):phrase("零寄存器","Hardwired zero"));
  }
}

function mountShare(session) {
  const share=document.createElement("button");
  share.id="copyViewLink"; share.className="icon ghost"; share.type="button";
  share.innerHTML='<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="m10 13 4-4m-6 2-2 2a3.5 3.5 0 0 0 5 5l3-3m-4-6 3-3a3.5 3.5 0 1 1 5 5l-2 2"/></svg>';
  $("languageBtn").before(share);
  const toast=addText(session.app,"aside",""); toast.id="shareNotice";toast.hidden=true;toast.setAttribute("role","status");
  const title=()=>{share.title=share.ariaLabel=phrase("复制链接","Copy link");};
  title();onLanguage(title);
  let timer;
  share.onclick=async()=>{
    clearTimeout(timer); toast.replaceChildren(); toast.hidden=true;
    session.syncLocation();
    const url=new URL(location.href), {timing,graph,player}=session;
    url.searchParams.set("view",session.mode); url.searchParams.set("lang",phrase("zh","en"));
    url.searchParams.set("theme",document.documentElement.dataset.theme || "light");
    const hash=new URLSearchParams(url.hash.slice(1));
    if(timing?.active && timing.index>=0) {
      hash.set("step",timing.index);
      if(timing.rawIndex!=null) hash.set("pin",timing.rawIndex);
    }
    if(player.source==="file") {
      hash.set("t","file"); hash.set("c",player.k); hash.set("file",$("sessionSummary").textContent);
      hash.set("sig",await session.traceSignature(player.importedFile));
      if(player.replay.inst){hash.set("r",player.replay.inst.inst);hash.set("rc",player.replay.cycleIndex);hash.set("rs",player.replay.stepIndex);}
    }
    hash.set("cam",[graph.view.k,graph.view.x,graph.view.y].map(v=>Number(v.toFixed(4))).join(","));
    url.hash=hash;
    toast.hidden=false;
    let copied=false;
    try {await navigator.clipboard.writeText(url.href);copied=true;} catch {
      const field=addText(toast,"input","");field.readOnly=true;field.value=url.href;field.ariaLabel=titleText();
      field.select();
      try {copied=document.execCommand("copy");} catch {}
      if(!copied){toast.prepend(phrase("请复制此链接 ","Copy this link "));button(toast,"×","shareDismiss").onclick=()=>toast.hidden=true;return;}
    }
    toast.textContent=phrase("链接已复制","View link copied");share.focus();
    timer=setTimeout(()=>toast.hidden=true,2000);
  };
  function titleText(){return phrase("当前视角链接","Current view link");}
}
