import { phrase, onLanguage } from "./workbench-i18n.js?v=5e832a8284d1e9ce";
import { arrangeWorkbench } from "./multi-workbench-ui.js?v=5e832a8284d1e9ce";
import { waitingForBus } from "./single-cache.js?v=split-cache-1";
import { SingleWireReader } from "./single-wire-reader.js?v=si-gate-copy-1";
import { addText } from "./workbench-dom.js?v=5e832a8284d1e9ce";

const viewLabels = {pipeline:["流水线","Pipeline"], control:["异常控制","Exception Control"],
  retirement:["指令提交","Instruction retirement"]};
const phases = {
  "fetch-wait":["IF","等待取指","Fetch wait"],
  reset:["RST","复位","Reset"], issue:["ID","派发","Issue"], idle:["—","等待指令","Idle"],
  hazard:["SB","Scoreboard 停顿","Scoreboard stall"], busy:["EX","执行单元占用","EX interlock"],
  memory:["M","访存等待","Memory stall"], held:["S","派发停顿","Dispatch held"],
  redirect:["BR","重定向","Redirect"], trap:["T","异常","Trap"],
  halt:["H","停机","Halted"], unknown:["?","未采样","Unknown"]
};
const tones = {"fetch-wait":"wait",hazard:"wait",busy:"wait",memory:"wait",held:"wait",trap:"trap",unknown:"idle",reset:"idle",idle:"idle",halt:"idle"};
export { phases as dispatchPhases, tones as dispatchTones };
const core="top.u_core.";


export function arrangeSingleShell(app) {
  arrangeWorkbench(app);
  const el=id=>app.querySelector("#"+id);
  app.querySelector(".brand h1").textContent="Proto-Core · Single-Issue";
  const menu=app.querySelector(".mc-views");
  // Retirement is also reachable from the CSR inspector. Make its view a peer in the menu.
  const retire=addText(menu.querySelector(".popover"),"button","");
  retire.type="button"; retire.className="mode-button"; retire.dataset.view="retirement";
  const update=()=>{
    for(const b of menu.querySelectorAll("[data-view]")) {
      b.textContent=phrase(...viewLabels[b.dataset.view]);
      b.hidden=false;
    }
    const selected=menu.querySelector('[data-view][aria-pressed="true"]');
    menu.querySelector("summary").textContent=(selected ?? menu.querySelector("[data-view]")).textContent+" ▾";
    el("atlasEmpty").textContent=phrase("没有匹配的模块。","No matching modules.");
    el("gatingModeBtn").textContent="Dispatch";
    el("gatingModeBtn").title=phrase("打开流水线派发与控制总览","Open Dispatch Control");
    const back=el("detailViewBack");
    if(back) back.textContent=phrase("← 返回 CSR","← Back to CSR");
  };
  new MutationObserver(update).observe(menu.querySelector(".popover"),{subtree:true,attributes:true,attributeFilter:["aria-pressed"]});
  el("viaToggle").checked=false;
  el("systemWiresToggle").checked=false;
  el("systemWiresToggle").dispatchEvent(new Event("change"));
  onLanguage(update); update();
}

const phaseName=key=>phrase(phases[key][1],phases[key][2]);
function evidence(program,k) {
  const f=program.frames[k], g=f.gate;
  const dispatched=program.trace.eventsAt(k).find(e=>e.kind==="dispatch");
  if (f.phase==="issue" && dispatched) return "#"+dispatched.inst+" "+(program.rows.find(r=>r.id===dispatched.inst)?.asm ?? "")+" · "+dispatched.unit.toUpperCase();
  if (f.phase==="redirect") {
    const pc=program.trace.value(core+"ifu_redirect_pc",k);
    return "ifu_redirect_valid=1"+(pc && !/[xz]/i.test(pc) ? " · PC → 0x"+pc : "");
  }
  if (f.phase==="fetch-wait") return "ibus_valid=1 · ibus_ready=0";
  if (f.phase==="memory" && waitingForBus(program.trace,k,"d")) return "dbus_valid=1 · dbus_ready=0";
  if (f.division && f.phase==="busy" && g.reasons.length===1 && g.reasons[0].evidence==="ex_in_flight") return phrase("等待除法完成","Waiting for divider");
  if (g.reasons.length) return g.reasons.map(r=>r.evidence).join(" / ");
  return ({idle:"inst_valid=0",issue:"dispatch_fire=1",reset:"rst=1",halt:"halted_q=1"})[f.phase] ??
    (f.phase==="trap" ? ["trap_valid","trap_pending","u_dispatch.undef_fire"].filter(p=>program.trace.bit(core+p,k)).map(p=>p.split(".").at(-1)+"=1").join(" · ") : "—");
}

export function mountCycleActivity(strip,jump) {
  const app=strip.closest(".app");
  const band=document.createElement("section"); band.className="si-cycle-band";
  const sta=document.createElement("section"); sta.className="si-sta-band";
  app.querySelector(".topbar").after(band,sta);
  const label=addText(band,"strong",""), explanation=addText(band,"span","");
  explanation.className="si-evidence";
  const division=addText(band,"span",""); division.className="si-division"; division.hidden=true;
  const meter=addText(division,"progress",""); meter.className="mc-division-meter"; meter.max=32;
  const rounds=addText(division,"span","");
  const quotient=addText(division,"span",""); quotient.className="mc-quotient"; quotient.setAttribute("role","img");
  addText(quotient,"small","quot");
  const bits=Array.from({length:32},()=>addText(quotient,"i",""));
  const history=addText(band,"div",""); history.className="si-history";
  const cells=Array.from({length:8},()=>{
    const b=addText(history,"button",""); b.type="button";
    b.onclick=()=>jump(Number(b.dataset.cycle)); return b;
  });
  const stats=addText(band,"details",""); stats.className="si-statistics app-menu";
  const summary=addText(stats,"summary",""), card=addText(stats,"div",""); card.className="popover";
  const dispatch=app.querySelector("#gatingModeBtn"); band.append(dispatch);
  let last, current=0;
  function render(p,k) {
    if(!p) return;
    const frame=p.frames[k]; band.dataset.tone=tones[frame.phase] ?? "run";
    label.textContent="T"+k+" · "+phaseName(frame.phase); explanation.textContent=evidence(p,k); explanation.title=explanation.textContent;
    const sample=frame.division;
    division.hidden=!sample;
    if (sample) {
      const n=sample.rounds;
      if (n===null) meter.removeAttribute("value"); else meter.value=n;
      rounds.textContent=(n ?? "—")+"/32";
      meter.title=n===null ? phrase("除法计数未知","Divider count unknown") :
        phrase("已完成 "+n+"/32 轮","Completed "+n+"/32 iterations");
      meter.setAttribute("aria-label",meter.title);
      division.classList.toggle("wb-ready",sample.writeback===1);
      quotient.hidden=sample.quotient===null;
      if (!quotient.hidden) {
        const hex="0x"+sample.quotient.toString(16).padStart(8,"0");
        quotient.title="quot = "+hex+" · "+phrase("高位在左","MSB on the left");
        quotient.setAttribute("aria-label",quotient.title);
        bits.forEach((bit,i)=>bit.toggleAttribute("data-one",Boolean((sample.quotient >>> (31-i)) & 1)));
      }
    }
    cells.forEach((b,i)=>{
      const t=k-7+i, key=p.frames[t]?.phase;
      b.disabled=!key; b.dataset.cycle=key ? t : ""; b.textContent=key ? phases[key][0] : "";
      b.toggleAttribute("data-reset",key==="reset"); b.dataset.tone=tones[key] ?? "run"; b.setAttribute("aria-current",t===k?"step":"false");
      b.title=key ? "T"+t+" · "+phaseName(key) : phrase("无更早采样","Outside the trace");
    });
    summary.textContent=phrase("周期统计","Cycle stats");
    if(last!==p || stats.open) {
      card.replaceChildren();
      const {retired,held}=p.statistics;
      for(const [name,value] of [[phrase("采样周期","Sampled cycles"),p.frames.length],
        [phrase("动态指令记录","Dynamic instruction records"),p.rows.length],
        [phrase("已提交指令","Instructions retired"),retired ?? "—"],
        [phrase("派发停顿","Dispatch stalls"),held+" / "+p.frames.length+" · "+(held*100/p.frames.length).toFixed(1)+"%"]]) {
        const row=addText(card,"div","");addText(row,"span",name);addText(row,"strong",String(value));
      }
      addText(card,"small",phrase("停顿按有效指令未获派发的采样拍统计。","Stalls count sampled cycles with a valid instruction held at dispatch."));
    }
    if(last!==p) {
      const colors={run:"var(--mc-rail-run)",wait:"var(--mc-rail-wait)",trap:"var(--mc-rail-trap)",idle:"var(--mc-rail-idle)"};
      const count=p.frames.length, boundary=i=>i===0 ? 0 : i===count ? 100 : 100*(i-.5)/(count-1);
      const runs=[];
      p.frames.forEach(({phase},i)=>{const tone=tones[phase] ?? "run";if(runs.at(-1)?.tone!==tone) runs.push({tone,start:i});});
      app.querySelector("#cycleRail").style.background="linear-gradient(to right,"+runs.map(({tone,start},i)=>
        colors[tone]+" "+boundary(start)+"% "+boundary(runs[i+1]?.start ?? count)+"%").join(",")+")";
    }
    current=k; last=p;
  }
  stats.addEventListener("toggle",()=>{if(stats.open){app.querySelectorAll(".topbar details[open]").forEach(d=>d.open=false);render(last,current);}});
  onLanguage(()=>render(last,current));
  return render;
}

const examples=[
  ["I-Cache 回填","I-Cache refill","pipeline",(p,f,k)=>p.trace.bit("top.g_icache.u_icache.r_fire",k)],
  ["D-Cache 回填","D-Cache refill","pipeline",(p,f,k)=>p.trace.int("top.g_dcache.u_dcache.state",k)===5 && p.trace.bit("top.g_dcache.u_dcache.r_fire",k)],
  ["异常入口","Trap entry","control",(p,f,k)=>p.trace.bit(core+"trap_valid",k)],
  ["流水线派发","Pipeline issue","pipeline",(p,f,k)=>f.phase==="issue" && f.instructions.length>=3],
  ["Scoreboard 冒险","Scoreboard hazard","pipeline",(p,f)=>f.phase==="hazard"],
  ["分支重定向","Branch redirect","control",(p,f)=>f.phase==="redirect"],
  ["乘法流水","Multiply pipeline","pipeline",(p,f,k)=>p.trace.bit(core+"mlu_in_flight",k)],
  ["除法迭代","Divider busy","pipeline",(p,f,k)=>p.trace.bit(core+"u_dvu.busy",k)],
  ["LSU 访存","LSU memory access","pipeline",(p,f,k)=>p.trace.bit(core+"u_lsu.dbus_valid",k)],
  ["CSR 提交计数","CSR retirement","retirement",(p,f,k)=>p.trace.int(core+"retire_cnt",k)>0]
];
export function mountReader(session) {
  const {app,player,graph}=session, menu=addText(app.querySelector(".topbar"),"details","");
  menu.id="scenarioMenu";menu.className="app-menu";
  app.querySelector("#sessionMenu").before(menu);
  graph.readerWires = new SingleWireReader(session);
  graph.enableCameraMotion();
  if(graph.selected) session.inspector.refreshLanguage();
  const label=addText(menu,"summary",""), list=addText(menu,"div","");list.className="popover";
  let previous;
  function rebuild() {
    const p=player.program;
    if(!p) return;
    previous=p;
    label.textContent=phrase("示例 ▾","Examples ▾");
    list.replaceChildren();
    for(const [zh,en,view,test] of examples) {
      const k=p.frames.findIndex((f,i)=>test(p,f,i));
      if(k<0) continue;
      const button=addText(list,"button",phrase(zh,en)+" · T"+k);button.className="menu-action";
      button.onclick=()=>{menu.open=false;session.cancelTimingOpen?.();session.timing?.close();player.stop();if(player.replay.isOpen()) player.replay.close();
        session.showView(view);player.seek(k);};
    }
  }
  app.querySelector("#skipWaitBtn").onclick=()=>{
    player.stop();
    let k=player.k+1;
    while(k+1<player.program.frames.length && tones[player.program.frames[k].phase]==="wait") k++;
    player.seek(k);
  };
  const onCycle=()=>{graph.readerWires?.paintTip();if(previous!==player.program) rebuild();if(player.replay.isOpen()) app.querySelector(".si-statistics").open=false;};
  onLanguage(()=>{graph.moduleState.built.clear();session.workbench.setStats(); graph.gating?.update(true); rebuild();if(!session.timing?.active && player.program) player.seek(player.k,player.replay.isOpen());});
  app.querySelector("#atlasToggle").addEventListener("click",()=>{if(graph.isFitView()) requestAnimationFrame(()=>graph.fit());});
  rebuild();
  return {onCycle};
}
