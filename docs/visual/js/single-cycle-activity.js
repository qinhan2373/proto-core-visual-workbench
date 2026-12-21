import { cacheBusStory } from "./cache-bus-story.js";
import { phrase, onLanguage } from "./workbench-i18n.js?v=5e832a8284d1e9ce";
import { arrangeWorkbench } from "./multi-workbench-ui.js?v=5e832a8284d1e9ce";
import { SingleWireReader } from "./single-wire-reader.js?v=si-gate-copy-1";
import { addText } from "./workbench-dom.js?v=5e832a8284d1e9ce";
import {linkToSoc} from "./single-panel-text.js";
import {decodeRiscvWord} from "./riscv-decode.js?v=5e832a8284d1e9ce";

const viewLabels = {pipeline:["流水线","Pipeline"], control:["异常控制","Exception Control"],
  retirement:["指令提交","Instruction retirement"]};
const phases = {
  "itcm-fetch":["IF","本地取指","Local fetch"],
  "fetch-wait":["IF","等待取指","Fetch wait"],
  reset:["R","复位","Reset"], issue:["ID","派发","Issue"], idle:["—","等待指令","Idle"],
  hazard:["SB","Scoreboard Stall","Scoreboard Stall"], busy:["EX","执行单元占用","EX interlock"],
  memory:["M","访存等待","Memory stall"], held:["S","Dispatch Stall","Dispatch Stall"],
  redirect:["BR","重定向","Redirect"], trap:["T","异常","Trap"],
  halt:["H","停机","Halted"], unknown:["?","未采样","Unknown"]
};
const tones = {"fetch-wait":"wait",hazard:"wait",busy:"wait",memory:"wait",held:"wait",trap:"trap",unknown:"idle",reset:"idle",idle:"idle",halt:"idle"};
export { phases as dispatchPhases, tones as dispatchTones };
const core="top.u_core.";


export function arrangeSingleShell(app) {
  arrangeWorkbench(app);
  const el=id=>app.querySelector("#"+id);
  // The shell is still detached. Start with the theme resolved by the page.
  const single=document.documentElement.dataset.arch==="single";
  if(single)el("themeGlyph").textContent=document.documentElement.dataset.theme==="dark"?"☾":"☼";
  app.querySelector(".brand h1").textContent="Proto-Core · Single-Issue";
  const menu=app.querySelector(".mc-views");
  // Retirement is also reachable from the CSR inspector. Make its view a peer in the menu.
  const retire=addText(menu.querySelector(".popover"),"button","");
  retire.type="button"; retire.className="mode-button"; retire.dataset.view="retirement";
  const update=()=>{
    if(single){
      for(const [id,label] of [
        ["themeBtn",el("themeBtn").title],
        ["inspectorClose",phrase("关闭详情 (Esc)","Close details (Esc)")],
        ["inspectorCollapse",phrase("折叠或展开详情","Toggle details")],
        ["inspectorRail",phrase("展开详情","Expand details")]
      ]){
        el(id).title=label;
        el(id).setAttribute("aria-label",label);
      }
      el("inspectorRail").textContent=phrase("详情","DETAILS");
    }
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

export function mountArchitectureSwitch(session,config) {
  const {app,player}=session,brand=app.querySelector(".brand"),bar=document.createElement("nav");
  if(!config.wide)app.id="app";
  brand.querySelector("h1").textContent="Proto-Core";
  bar.className="issue-switch";bar.setAttribute("aria-label","Pipeline architecture");brand.after(bar);
  for(const [key,title] of [["single","Single-Issue"],["dual","Dual-Issue"],["quad","Quad-Issue"]]) {
    const a=addText(bar,"a",title);
    if(key===config.key)a.setAttribute("aria-current","page");
    const update=()=>{
      if(key===config.key){a.href=location.href;return;}
      const target=new URL("pipeline.html",location.href), h=new URLSearchParams();
      target.searchParams.set("arch",key);
      target.searchParams.set("lang",phrase("zh","en"));
      target.searchParams.set("theme",document.documentElement.dataset.theme ?? "light");
      target.searchParams.set("view",session.mode);
      // A normal switch into Single starts its own boot trace. Local trap,
      // library and timing links keep their original independent context.
      const linked=player.source==="soc";
      if(key!=="single" || player.source==="trap" || session.timing?.active || player.replay.isOpen()){
        h.set("t",player.source==="trap"?"trap":"datapath");
        if(player.program && !linked && player.source!=="file")h.set("c",player.returnToProgram?.k ?? player.k);
      }
      if(session.timing?.active)h.set("timing","global");
      else if(player.replay.isOpen() && !linked) {
        const row=player.replay.inst.record;
        const entry=player.replay.catalog?.flatMap(group=>group.entries).find(item=>item.id===row.id);
        const op=entry?.mnemonic ?? decodeRiscvWord(parseInt(row.inst,16)).assembly.split(" ")[0];
        h.set("lib","1");h.set("op",op);
      }
      target.hash=h;
      a.href=target.href;
    };
    update();
    onLanguage(update);
    app.querySelector("#themeBtn").addEventListener("click",update);
    a.addEventListener("contextmenu",update);
    a.addEventListener("pointerdown",update);
    a.addEventListener("click",event=>{
      update();
      if(key===config.key&&!event.ctrlKey&&!event.metaKey&&!event.shiftKey&&!event.altKey)event.preventDefault();
    });
  }
  const soc=addText(bar,"a","Proto-SoC");
  const refreshSoc=linkToSoc(soc);
  soc.addEventListener("click",()=>{
    if(player.source==="soc"){player.stop();player.replay.pause();}
  });
  onLanguage(refreshSoc);
  app.querySelector("#themeBtn").addEventListener("click",refreshSoc);
  const guide=addText(app.querySelector(".mc-canvas-nav"),"button","");
  guide.className="pipeline-guide";guide.type="button";
  const refresh=()=>{
    const program=player.program;
    guide.hidden=!program || player.k!==0 || session.timing?.active || player.replay.isOpen();
    if(guide.hidden)return;
    const linked=player.source==="soc";
    const first=linked ? program.frames.findIndex((_,k)=>program.trace.eventsAt(k).some(e=>e.kind==="dispatch")) :
      program.frames.findIndex(f=>f.phase==="issue");
    guide.hidden=first<0 || (linked && program.trace.meta.socScene!=="core-datapath");
    if(guide.hidden)return;
    guide.textContent=phrase("看首次派发","First issue")+" · T"+program.trace.displayCycle(first)+" →";
    guide.onclick=()=>{player.stop();player.seek(first);};
  };
  const previous=session.reader?.onCycle;
  if(session.reader)session.reader.onCycle=()=>{previous?.();refresh();};
  onLanguage(refresh);refresh();
  return soc;
}

const phaseName=key=>phrase(phases[key][1],phases[key][2]);
const irqInputs={timer:"MTIP",external:"MEIP",software:"MSIP"};
function socCompletion(program,k,phase) {
  const {trace} = program;
  if (!trace.meta.socScene || !trace.meta.absCycles || phase==="trap") return null;
  if (trace.int(core+"dbus_cbo",k)===2 && trace.bit(core+"dbus_ready",k) &&
      trace.bit(core+"lsu_store_retire",k)) {
    const bus = cacheBusStory(trace,k,phrase);
    const pins = "dbus_cbo=2 · dbus_ready=1 · lsu_store_retire=1";
    return {label:phrase("LSU 清理完成","LSU clean complete"),
      brief:[pins,bus.brief].filter(Boolean).join(" · "), detail:[pins,bus.text].filter(Boolean).join(" · ")};
  }
  const sample = trace.meta.peer?.[k];
  const response = sample?.peripherals?.find(({name,accepted,detail}) =>
    name==="plic" && accepted===true && detail?.bus==="axi" && detail.master==="M0" &&
    detail.channel==="R" && detail.rvalid===1 && detail.rready===1);
  if (!response) return null;
  const value = response.detail.rdata;
  const data = "AXI R · PLIC → M0 ✓"+(Number.isInteger(value) ? " · RDATA=0x"+value.toString(16) : "");
  return {label:phrase("PLIC 读返回","PLIC read response"),
    brief:data+" · "+program.transitionReason(k,true), detail:data+" · "+program.transitionReason(k)};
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
    const frame=p.frames[k], completion=socCompletion(p,k,frame.phase);
    band.dataset.tone=completion ? "run" : tones[frame.phase] ?? "run";
    label.textContent="T"+p.trace.displayCycle(k)+" · "+(completion?.label ?? phaseName(frame.phase));
    // An asserted IRQ input is independent of the bus and of trap delivery.
    const irqs=p.trace.meta.socScene && p.trace.meta.peer?.[k]?.interrupts;
    const levels=irqs ? irqs.filter(i=>i.delivered===true && Object.hasOwn(irqInputs,i.source))
      .map(i=>irqInputs[i.source]+"=1") : [];
    explanation.textContent=[completion?.brief ?? p.transitionReason(k,true),...levels].join(" · ");
    explanation.title=[completion?.detail ?? p.transitionReason(k),...levels].join(" · ");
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
      b.disabled=!key; b.dataset.cycle=key ? t : ""; b.textContent=key ? (p.config?.wide && p.frames[t].issued ? "×"+p.frames[t].issued : phases[key][0]) : "";
      b.toggleAttribute("data-reset",key==="reset"); b.dataset.tone=tones[key] ?? "run"; b.setAttribute("aria-current",t===k?"step":"false");
      b.dataset.sample=key ? p.trace.displayCycle(t) : "";
      b.title=key ? "T"+p.trace.displayCycle(t)+" · "+phaseName(key) : phrase("无更早采样","Outside the trace");
    });
    summary.textContent=phrase("周期统计","Cycle stats");
    if(last!==p || stats.open) {
      card.replaceChildren();
      const {retired,held,staticInstructions,dispatched}=p.statistics;
      for(const [name,value] of [[phrase("采样周期","Sampled cycles"),p.frames.length],
        ...(staticInstructions==null ? [[phrase("动态指令记录","Dynamic instruction records"),p.rows.length]] :
          [[phrase("静态指令","Static instructions"),staticInstructions],
           [phrase("队首记录（含冲刷）","Queue heads incl. squashed"),p.rows.length],
           [phrase("实际派发次数","Instructions dispatched"),dispatched]]),
        [phrase("已提交指令","Instructions retired"),retired ?? "—"],
        ["Dispatch Stall",held+" / "+p.frames.length+" · "+(held*100/p.frames.length).toFixed(1)+"%"]]) {
        const row=addText(card,"div","");addText(row,"span",name);addText(row,"strong",String(value));
      }
      if(dispatched!=null)addText(card,"small",phrase(
        "提交数包含末拍上升沿的回跳。该拍再次派发的 sw 仍在执行。",
        "Retirements include the jump on the final edge. The store dispatched on that edge is still in flight."));
      if(p.config?.wide) {
        const row=addText(card,"div","");addText(row,"span",phrase("有效 IPC（至 tohost）","Effective IPC through tohost"));
        addText(row,"strong",p.statistics.ipc.toFixed(3));
        for(const [width,count] of p.statistics.histogram.entries()) {
          const r=addText(card,"div","");addText(r,"span",width+phrase(" 发射"," issued"));
          addText(r,"strong",count+" · "+(count*100/p.frames.length).toFixed(1)+"%");
        }
      }
      addText(card,"small",phrase("Stall 按有效指令未获派发的采样拍统计。","Stalls count sampled cycles with a valid instruction held at dispatch."));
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
      const button=addText(list,"button",phrase(zh,en)+" · T"+p.trace.displayCycle(k));button.className="menu-action";
      button.onclick=async()=>{menu.open=false;session.cancelTimingOpen?.();session.timing?.close();player.stop();if(player.replay.isOpen()) player.replay.close();
        await session.showView(view);
        if(session.mode===view && player.program===p) player.seek(k);};
    }
  }
  app.querySelector("#skipWaitBtn").onclick=()=>{
    if(!player.program)return;
    player.stop();
    let k=player.k+1;
    while(k+1<player.program.frames.length && tones[player.program.frames[k].phase]==="wait") k++;
    player.seek(k);
  };
  const onCycle=()=>{graph.readerWires?.paintTip();if(previous!==player.program) rebuild();if(player.replay.isOpen()) app.querySelector(".si-statistics").open=false;};
  onLanguage(()=>{graph.moduleState?.built.clear();session.workbench.setStats(); graph.gating?.update(true); rebuild();if(!session.timing?.active && player.program) player.seek(player.k,player.replay.isOpen());});
  app.querySelector("#atlasToggle").addEventListener("click",()=>{if(graph.isFitView()) requestAnimationFrame(()=>graph.fit());});
  rebuild();
  return {onCycle};
}
