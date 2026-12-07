// Dispatch reports the two sampled accept pulses. Blockers explain a held
// instruction and may be simultaneous, as in dispatch.v lines 201–210.
import { registerAliases } from "../../../interactive/proto-core-visual-lab/module-state-model.js?v=5e832a8284d1e9ce";
import { $ } from "./workbench-dom.js?v=5e832a8284d1e9ce";
import { GatingPanel } from "./gating-panel.js?v=si-canvas-2";
import { readGating, MODULE_LABELS } from "./gating.js";
import { DISPATCH } from "./dispatch-gating.js";

const core = "top.u_core.";
const instance = name => core + "u_" + name;
const score = instance("scoreboard") + ".";


export function dispatchStatus(trace, k) {
  const val = path => trace?.value(path,k);
  const local = name => val(DISPATCH + "." + name);
  const asserted = path => val(core + path) === "1";
  const reasons = [];
  const add = (id, label, evidence, links) => reasons.push({id, label, evidence, links});
  const idle = local("inst_valid") === "0";
  const normal = local("decode_undef") === "0" && !idle;
  if (val("top.rst") === "1") return {state:"RESET",label:"Reset",reasons};
  if (local("undef_fire") === "1") return {state:"UNDEF",label:"Illegal instruction accepted",reasons};
  if (local("dispatch_fire") === "1") {
    const unit = trace.eventsAt(k).find(e => e.kind === "dispatch")?.unit;
    return {state:"ISSUED",label:unit?.toUpperCase() ?? "Instruction accepted",reasons};
  }
  if (local("dispatch_fire") !== "0" || local("undef_fire") !== "0" || !["0","1"].includes(local("inst_valid")))
    return {state:"UNKNOWN",label:"Missing decision sample",reasons};

  if (normal && local("score_hazard") === "1") {
    const deps = [["raw_rs1","rs1"],["raw_rs2","rs2"],["waw_rd","rd"]].filter(([flag]) => val(score+flag)==="1");
    const operands = deps.map(([,reg]) => {
      const value=val(score+"score_"+reg);
      return /^[0-9a-f]+$/i.test(value ?? "") ? registerAliases[parseInt(value,16)] : reg;
    });
    add("hazard",operands.length ? "Waiting for "+[...new Set(operands)].join(" / ") : "Scoreboard hazard",
      ["score_hazard",...deps.map(([flag])=>flag)].join(" · "),["scoreboard--dispatch"]);
  }
  if (normal && local("target_ready") === "0") {
    const lsu = local("is_lsu")==="1", csr = local("is_csr")==="1";
    add("ready",lsu ? "LSU not ready" : csr ? "CSR not ready" : "Target not ready",
      lsu ? "target_ready · lsu_ready" : csr ? "target_ready · csr_ready" : "target_ready",
      lsu ? ["lsu--dispatch"] : csr ? ["ex_interlocks--dispatch"] : []);
  }
  if (!idle && local("ex_in_flight") === "1") {
    const units = ["mlu","dvu"].filter(u=>asserted(u+"_in_flight"));
    add("flight",(units.map(u=>u.toUpperCase()).join(" / ") || "EX")+" in flight","ex_in_flight",
      [...units.map(u=>u+"--ex_interlocks"),"ex_interlocks--dispatch"]);
  }
  if (!idle && local("lsu_block") === "1")
    add("memory","LSU hold","lsu_block",["lsu--ex_interlocks","ex_interlocks--dispatch"]);
  if (local("ex_kill") === "1") {
    const sources = [["redirect_valid","bru","BRU redirect"],["csr_redirect_valid","csr","CSR redirect"],
      ["bru_mis_valid","bru","BRU misalignment"],["sys_valid","bru","System operation"],["csr_fault_valid","csr","CSR fault"]]
      .filter(([path])=>asserted(path));
    add("kill",sources.map(s=>s[2]).join(" / ") || "EX kill",["ex_kill",...sources.map(s=>s[0])].join(" · "),
      [...new Set(sources.map(s=>s[1]+"--ex_interlocks")),"ex_interlocks--dispatch"]);
  }
  if (local("trap_pending") === "1") {
    const sources=[["trap_pending","fault_ctrl"],["int_request","csr"],["int_cfg_wr","csr"],["halted_q",null]]
      .filter(([path])=>asserted(path));
    add("trap","Trap / IRQ hold",sources.map(([path])=>path).join(" · ") || "u_dispatch.trap_pending",
      [...new Set(sources.filter(([,unit])=>unit).map(([,u])=>u+"--trap_hold")),"trap_hold--dispatch"]);
  }
  const state = idle ? "IDLE" : "HELD";
  return {state,label:reasons[0]?.label ?? (idle ? "No valid instruction" : "Cause unsampled"),reasons};
}

// Use the same strip, condition lights and movable detail card as the RTL
// experiment. Source selection uses the newer floorplan's actual route IDs.
const reasonGroups = {hazard:"hazard", ready:"ready", flight:"inflight", memory:"inflight", kill:"exception", trap:"exception"};
// The sampled u_dispatch.blocked signal combines the in-flight and flush/exception inputs.
export function dispatchFocusGroups(focus,reasons) {
  if (focus!=="common") return focus ? [focus] : [];
  const common=["inflight","exception"];
  const blocking=common.filter(group=>reasons.some(r=>reasonGroups[r.id]===group));
  return blocking.length ? blocking : common;
}
const contextLinks = {
  valid:["ifu--dispatch"], hazard:["scoreboard--dispatch"], ready:["lsu--dispatch","ex_interlocks--dispatch"],
  inflight:["ex_interlocks--dispatch"], exception:["ex_interlocks--dispatch","trap_hold--dispatch"],
  decision:["dispatch--ifu"]
};
const states = {ISSUED:"fire", HELD:"blocked", IDLE:"idle", RESET:"reset", UNDEF:"undef", UNKNOWN:"unknown"};

export function gateCardData(trace, k, gate) {
  const data = readGating(trace,k);
  data.state = states[gate.state];
  data.decision = gate.state;
  data.reasons = gate.reasons.map(r => ({...r, group:reasonGroups[r.id]}));
  const fullReason = data.reasons.map(r=>r.label).join(" · ");
  if (gate.state==="UNKNOWN") {
    data.meta = {headline:"Unknown",zh:"Decision sample unavailable",tag:"idle"};
  } else if (gate.state==="IDLE") {
    data.meta = {headline:"No valid instruction",zh:gate.label,tag:"idle"};
  } else if (gate.state==="HELD") {
    data.meta = {headline:"Issue blocked",zh:fullReason || gate.label,tag:"bad"};
  }
  const suffix = data.reasons.length>1 ? " +"+(data.reasons.length-1) : "";
  if (data.reasons.length) {
    data.primary = data.reasons[0].group;
    data.subline = gate.label+suffix;
    data.stripEvidence = data.reasons.map(r=>r.evidence).join(" / ");
    data.explanation = data.reasons.map(r=>r.evidence+" · "+r.label).join(" / ");
  } else if (gate.state==="UNKNOWN") {
    data.primary = null;
    data.explanation = data.subline = gate.label;
  }
  if (trace.bit(instance("fault_ctrl")+".trap_valid",k) && trace.bit(instance("csr")+".trap_valid",k) &&
      trace.bit(core+"csr_redirect_valid",k) && trace.bit(core+"ifu_redirect_valid",k)) {
    data.explanation="Fault Ctrl → CSR · trap_valid=1 · CSR → IFU · ifu_redirect_valid=1";
  }
  for (const group of data.groups) {
    if (group.id==="exception") group.title="Flush & Exc";
    const active = data.reasons.filter(r=>r.group===group.id);
    if (active.length) {
      group.why = active.map(r=>r.label+" · "+r.evidence).join(" / ");
      const sources = [...new Set(active.flatMap(r=>r.links.map(id=>id.split("--")[0]))
        .filter(id=>id!=="ex_interlocks" && id!=="trap_hold"))];
      if (sources.length) group.sourceText = sources.map(s=>MODULE_LABELS[s==="fault_ctrl" ? "fault" : s] ?? s).join(" / ");
    } else if (!data.reset && group.chips.some(chip=>chip.raw==="?")) {
      group.status="idle"; group.statusText="?"; group.why="Missing RTL samples";
    }
  }
  data.accessibleLabel = "Dispatch · "+gate.state+" · "+gate.label+suffix;
  return data;
}

export function updateNodeDecorations(session) {
  const {graph,player} = session;
  if (!player?.program) return;
  graph.trace = player.program.trace;
  graph.cycle = player.k;
  if (!graph.gating) {
    graph.gating = new GatingPanel(graph,{
      dockSide:()=>session.mode==="pipeline" ? "above-left" : "above",
      read:(trace,k)=>gateCardData(trace,k,session.player.program.frames[k].gate),
      onInspect:()=>{
        graph.select("node",DISPATCH);
        if ($("inspectorPanel").classList.contains("is-collapsed")) $("inspectorRail").click();
      },
      onVisibility:open=>{
        if (open) graph.select("state",DISPATCH);
        if (!open && graph.selected?.kind==="state") graph.select(null);
      },
      onFocus:()=>graph.update()
    });
    graph.gating.strip.classList.add("dispatch-status");
    const resize = new ResizeObserver(()=>{
      graph.gating.invalidateMetrics();
      graph.gating.place();
    });
    resize.observe(graph.gating.wrap);
  }
  const panel = graph.gating;
  if (graph.selected?.kind!=="state" || panel.open) session.dispatchCheck=null;
  if (panel.open && (graph.selected?.kind!=="state" || session.timing?.active || player.replay.isOpen())) panel.close();
  else panel.update();
}

export function stateFocus(session) {
  const panel=session.graph.gating?.open ? session.graph.gating : session.dispatchCheck;
  const reasons=session.player?.program?.frames[session.player.k].gate.reasons ?? [];
  const groups=dispatchFocusGroups(panel?.focus,reasons);
  const active=reasons.filter(r=>panel?.reason ? r.id===panel.reason : groups.includes(reasonGroups[r.id]));
  const links=active.length ? active.flatMap(r=>r.links) : panel?.reason ? [] : groups.flatMap(group=>contextLinks[group] ?? []);
  const nodes=new Set([DISPATCH]);
  for (const id of links) {
    const e=session.topology.links[id];
    if (e) { nodes.add(e.from); nodes.add(e.to); }
  }
  return {nodes,links};
}
