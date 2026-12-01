// Dispatch gating model. This is a teaching view of core.v combination logic:
// the six groups below are conditions, not buses, and every value comes from
// the same sampled trace that drives the rest of the page.

export const DISPATCH_ID = "top.u_core.u_dispatch";

const P = name => `${DISPATCH_ID}.${name}`;

const SIGNALS = {
  inst_valid:     { path: P("inst_valid"), good: "1", label: "inst_valid" },
  decode_undef:   { path: P("decode_undef"), good: "0", label: "decode_undef" },
  score_hazard:   { path: P("score_hazard"), good: "0", label: "score_hazard" },
  target_ready:   { path: P("target_ready"), good: "1", label: "target_ready" },
  lsu_ready:      { path: P("lsu_ready"), good: "1", label: "lsu_ready" },
  csr_ready:      { path: P("csr_ready"), good: "1", label: "csr_ready" },
  ex_in_flight:   { path: P("ex_in_flight"), good: "0", label: "ex_in_flight" },
  lsu_block:      { path: P("lsu_block"), good: "0", label: "lsu_block" },
  ex_kill:        { path: P("ex_kill"), good: "0", label: "ex_kill" },
  trap_pending:   { path: P("trap_pending"), good: "0", label: "trap_pending" },
  dispatch_fire:  { path: P("dispatch_fire"), good: "1", label: "dispatch_fire" },
  undef_fire:     { path: P("undef_fire"), good: "0", label: "undef_fire" },
  inst_ready:     { path: P("inst_ready"), good: "1", label: "inst_ready" },
  is_lsu:         { path: P("is_lsu"), good: "1", label: "is_lsu" },
  is_csr:         { path: P("is_csr"), good: "1", label: "is_csr" },
};

export const GROUP_DEFS = [
  { id: "valid", letter: "A", title: "Inst Valid", short: "VALID", color: "#25867e",
    description: "inst_valid / decode_undef", signals: ["inst_valid", "decode_undef"],
    sources: ["ifu", "dispatch"] },
  { id: "hazard", letter: "B", title: "Hazard", short: "HAZ", color: "#c43d3d",
    description: "Scoreboard operand dependency", signals: ["score_hazard"],
    sources: ["scoreboard"] },
  { id: "ready", letter: "C", title: "Target Ready", short: "READY", color: "#bd6a20",
    description: "Target unit can accept a new instruction", signals: ["target_ready", "lsu_ready", "csr_ready"],
    sources: ["lsu", "csr"] },
  { id: "inflight", letter: "D", title: "In-flight / Mem", short: "INFLIGHT", color: "#6b5bb5",
    description: "MLU / DVU still active, or LSU memory wait", signals: ["ex_in_flight", "lsu_block"],
    sources: ["lsu", "mlu", "dvu"] },
  { id: "exception", letter: "E", title: "Flush / Exception", short: "EXC", color: "#b64c64",
    description: "Redirect, trap or interrupt suppresses issue", signals: ["ex_kill", "trap_pending"],
    sources: ["bru", "csr", "fault"] },
  { id: "decision", letter: "F", title: "Result", short: "RESULT", color: "#246fb2",
    description: "Sampled dispatch_fire / undef_fire", signals: ["dispatch_fire", "undef_fire", "inst_ready"],
    sources: ["dispatch"] },
];

export const GROUP_BY_ID = new Map(GROUP_DEFS.map(group => [group.id, group]));

export const MODULE_LABELS = {
  ifu: "IFU", scoreboard: "Scoreboard", lsu: "LSU", csr: "CSR",
  mlu: "MLU", dvu: "DVU", bru: "BRU", fault: "Fault Ctrl", dispatch: "Dispatch",
};

const STATE_TEXT = {
  fire: { headline: "Dispatch Fire", zh: "dispatch_fire=1", tag: "ok" },
  blocked: { headline: "Blocked", zh: "dispatch_fire=0", tag: "bad" },
  undef: { headline: "Undef Fire", zh: "undef_fire=1", tag: "warn" },
  trap: { headline: "Trap Pending", zh: "trap_pending=1", tag: "warn" },
  idle: { headline: "No Valid Inst", zh: "inst_valid=0", tag: "idle" },
  reset: { headline: "Reset", zh: "rst=1", tag: "idle" },
};

const GROUP_STATUS_TEXT = {
  ok: "Pass", bad: "Fail", warn: "Warn", idle: "N/A",
};

const REASON_GROUP = {
  score_hazard: "hazard", ex_in_flight: "inflight", lsu_busy: "ready",
  lsu_block: "inflight", ex_kill: "exception", trap_pending: "exception",
};

function read(trace, name, cycle) {
  const signal = SIGNALS[name];
  if (!trace || !signal || !trace.has(signal.path)) return { raw: null, known: false, bit: false };
  const raw = trace.value(signal.path, cycle);
  const known = raw !== null && raw !== undefined && !/[xz]/i.test(raw);
  return { raw, known, bit: known && raw === "1" };
}

// Apply the RTL precedence: valid/hazard/ready/in-flight/exception all feed
// dispatch_fire, while an illegal instruction can still fire undef_fire unless
// one of the blocking conditions is active.
function stateOf(flags, reset) {
  if (reset) return "reset";
  if (flags.dispatch_fire) return "fire";
  if (flags.undef_fire) return "undef";
  if (flags.trap_pending) return "trap";
  if (flags.ex_kill) return "blocked";
  if (!flags.inst_valid) return "idle";
  return "blocked";
}

function groupStatus(id, flags, reset) {
  if (reset) return "idle";
  if (id === "valid") {
    if (flags.decode_undef) return "bad";
    return flags.inst_valid ? "ok" : "idle";
  }
  if (id === "decision") {
    if (flags.dispatch_fire) return "ok";
    if (flags.undef_fire) return "warn";
    if (!flags.inst_valid || flags.decode_undef) return "idle";
    return "bad";
  }
  // A real blocker is worth showing even when IFU has no valid instruction:
  // a redirect or trap explains why the next instruction never arrived.
  if (id === "hazard") return flags.score_hazard ? "bad" : (flags.inst_valid && !flags.decode_undef ? "ok" : "idle");
  if (id === "ready") return !flags.target_ready ? "bad" : (flags.inst_valid && !flags.decode_undef ? "ok" : "idle");
  if (id === "inflight") return (flags.ex_in_flight || flags.lsu_block) ? "bad" : (flags.inst_valid && !flags.decode_undef ? "ok" : "idle");
  if (id === "exception") return flags.trap_pending ? "warn" : flags.ex_kill ? "bad" : (flags.inst_valid && !flags.decode_undef ? "ok" : "idle");
  return "idle";
}


function groupWhy(id, flags, values, reset) {
  if (reset) return "rst=1 · gate idle";
  const v = name => values[name]?.known ? values[name].raw : "?";
  if (id === "valid") {
    if (flags.decode_undef) return `decode_undef=${v("decode_undef")} · illegal instruction`;
    if (!flags.inst_valid) return "inst_valid=0 · no instruction";
    return "inst_valid=1 · decode_undef=0";
  }
  if (id === "hazard") return flags.score_hazard
    ? "score_hazard=1 · operand hazard"
    : "score_hazard=0 · no hazard";
  if (id === "ready") {
    if (!flags.target_ready) {
      if (flags.is_lsu) return `target_ready=0 · lsu_ready=${v("lsu_ready")}`;
      if (flags.is_csr) return `target_ready=0 · csr_ready=${v("csr_ready")}`;
      return "target_ready=0 · target not ready";
    }
    return `target_ready=1 · lsu_ready=${v("lsu_ready")} · csr_ready=${v("csr_ready")}`;
  }
  if (id === "inflight") {
    if (flags.lsu_block && flags.ex_in_flight) return "lsu_block=1 · ex_in_flight=1";
    if (flags.lsu_block) return "lsu_block=1 · LSU memory wait";
    if (flags.ex_in_flight) return "ex_in_flight=1 · MLU / DVU active";
    return "ex_in_flight=0 · lsu_block=0";
  }
  if (id === "exception") {
    if (flags.trap_pending && flags.ex_kill) return "trap_pending=1 · ex_kill=1";
    if (flags.trap_pending) return "trap_pending=1 · Fault Ctrl active";
    if (flags.ex_kill) return "ex_kill=1 · redirect / flush";
    return "ex_kill=0 · trap_pending=0";
  }
  if (id === "decision") {
    if (flags.dispatch_fire) return "dispatch_fire=1";
    if (flags.undef_fire) return "undef_fire=1 · illegal instruction accepted";
    if (!flags.inst_valid) return "inst_valid=0 · dispatch_fire=0";
    return "dispatch_fire=0 · one or more checks failed";
  }
  return "";
}

function sourcesFor(group, flags) {
  if (group === "valid") return flags.decode_undef ? ["dispatch"] : ["ifu"];
  if (group === "hazard") return ["scoreboard"];
  if (group === "ready") {
    if (flags.is_lsu) return ["lsu"];
    if (flags.is_csr) return ["csr"];
    return ["lsu", "csr"];
  }
  if (group === "inflight") {
    if (flags.lsu_block) return ["lsu"];
    const sources = [];
    if (flags.mlu_in_flight) sources.push("mlu");
    if (flags.dvu_in_flight) sources.push("dvu");
    return sources.length ? sources : ["mlu", "dvu"];
  }
  if (group === "exception") {
    if (flags.trap_pending) return ["fault"];
    return ["bru", "csr"];
  }
  if (group === "decision") return ["dispatch"];
  return [];
}

function groupSources(group) {
  return GROUP_BY_ID.get(group)?.sources || [];
}

function moduleText(sources) {
  return sources.map(id => MODULE_LABELS[id] || id).join(" / ");
}

function instructionOf(trace, cycle) {
  if (!trace) return null;
  const occupant = (trace.occupants(DISPATCH_ID, cycle) || []).find(item => item.inst !== null && item.inst !== undefined);
  if (!occupant) return null;
  const inst = trace.instructions[occupant.inst];
  if (!inst) return null;
  return { id: inst.id, asm: inst.asm || inst.op || "", unit: inst.unit || "" };
}

function instructionText(instruction) {
  return instruction ? `I${instruction.id} ${instruction.asm}`.trim() : "";
}

function dispatchUnit(trace, cycle) {
  if (!trace) return null;
  const event = trace.eventsAt(cycle).find(item => item.kind === "dispatch");
  return event?.unit || null;
}

function primaryGroupOf(trace, flags, state, cycle) {
  if (state === "reset") return null;
  if (state === "undef") return "valid";
  if (state === "trap") return "exception";
  if (state === "fire") return "decision";
  if (state === "idle") return flags.decode_undef ? "valid" : null;
  // Stall events are written by the same trace model as the event strip, so
  // use their order first: it keeps the panel consistent with the timeline.
  const reasons = (trace?.eventsAt(cycle) || []).filter(item => item.kind === "stall").flatMap(item => item.reasons || []);
  for (const reason of reasons) {
    const group = REASON_GROUP[reason];
    if (!group) continue;
    if (groupStatus(group, flags, false) !== "ok") return group;
  }
  for (const group of ["exception", "hazard", "ready", "inflight", "valid"]) {
    if (groupStatus(group, flags, false) !== "ok" && groupStatus(group, flags, false) !== "idle") return group;
  }
  return "decision";
}

function explain({ state, flags, primary, instruction, trace, cycle }) {
  if (state === "reset") return "rst=1 · Dispatch idle";
  if (state === "fire") {
    const unit = dispatchUnit(trace, cycle);
    return `dispatch_fire=1${unit ? ` → ${unit.toUpperCase()}` : ""}${instruction ? ` · ${instructionText(instruction)}` : ""}`;
  }
  if (state === "undef") return "undef_fire=1 · illegal instruction not issued";
  if (state === "trap") return "trap_pending=1 · issue held";
  if (state === "idle") {
    if (flags.decode_undef) return "inst_valid=0 · decode_undef=1";
    return "inst_valid=0 · no valid instruction";
  }
  if (primary === "exception") {
    if (flags.trap_pending) return "trap_pending=1 · issue held";
    return "ex_kill=1 · redirect / flush";
  }
  if (primary === "inflight") {
    if (flags.lsu_block) return "lsu_block=1 · LSU memory wait";
    return "ex_in_flight=1 · MLU / DVU active";
  }
  if (primary === "hazard") return "score_hazard=1 · Scoreboard hazard";
  if (primary === "ready") {
    if (flags.is_lsu) return "target_ready=0 · lsu_ready=0";
    if (flags.is_csr) return "target_ready=0 · csr_ready=0";
    return "target_ready=0 · target not ready";
  }
  if (primary === "valid" && flags.decode_undef) return "decode_undef=1 · illegal instruction";
  return "dispatch_fire=0 · one or more checks failed";
}

function sublineOf({ state, flags, primary, instruction, trace, cycle }) {
  const inst = instructionText(instruction);
  if (state === "reset") return "rst=1 · idle";
  if (state === "fire") {
    const unit = dispatchUnit(trace, cycle);
    return `${inst || "dispatch_fire=1"}${unit ? ` → ${unit.toUpperCase()}` : ""}`;
  }
  if (state === "undef") return "undef_fire=1 · illegal";
  if (state === "trap") return "trap_pending=1";
  if (state === "idle") return flags.decode_undef ? "decode_undef=1 · wait" : "inst_valid=0 · wait";
  if (primary === "exception") return flags.trap_pending ? "trap_pending=1" : "ex_kill=1 · flush";
  if (primary === "inflight") return flags.lsu_block ? "lsu_block=1" : "ex_in_flight=1";
  if (primary === "hazard") return "score_hazard=1";
  if (primary === "ready") {
    if (flags.is_lsu) return "lsu_ready=0";
    if (flags.is_csr) return "csr_ready=0";
    return "target_ready=0";
  }
  return "dispatch_fire=0";
}

export function readGating(trace, cycle) {
  if (!trace) return null;
  const values = Object.fromEntries(Object.keys(SIGNALS).map(name => [name, read(trace, name, cycle)]));
  const flags = Object.fromEntries(Object.entries(values).map(([name, value]) => [name, value.bit]));
  // These two are core-level, not dispatch ports; they only refine the
  // "which unit is still executing" explanation.
  flags.mlu_in_flight = trace.has("top.u_core.mlu_in_flight") && trace.bit("top.u_core.mlu_in_flight", cycle);
  flags.dvu_in_flight = trace.has("top.u_core.dvu_in_flight") && trace.bit("top.u_core.dvu_in_flight", cycle);
  const reset = trace.has("top.rst") && trace.bit("top.rst", cycle);

  const state = stateOf(flags, reset);
  const meta = STATE_TEXT[state];
  const instruction = instructionOf(trace, cycle);
  const primary = primaryGroupOf(trace, flags, state, cycle);
  const primarySources = primary ? sourcesFor(primary, flags) : [];
  const groups = GROUP_DEFS.map(def => {
    const status = groupStatus(def.id, flags, reset);
    return {
      ...def,
      status,
      statusText: def.id === "decision"
        ? { ok: "Fire", bad: "Hold", warn: "Undef", idle: reset ? "Reset" : "N/A" }[status]
        : GROUP_STATUS_TEXT[status],
      why: groupWhy(def.id, flags, values, reset),
      sources: def.sources,
      sourceText: moduleText(def.sources),
      chips: def.signals.map(name => {
        const signal = SIGNALS[name], value = values[name];
        const known = value.known;
        const neutral = reset || status === "idle" || !known;
        const good = known && value.raw === signal.good;
        const tone = neutral ? "na" : good ? "good" : name === "trap_pending" || name === "undef_fire" ? "warn" : "bad";
        return { name, raw: known ? value.raw : "?", tone, good };
      }),
    };
  });
  const groupById = new Map(groups.map(group => [group.id, group]));
  return {
    cycle,
    reset,
    state,
    meta,
    flags,
    values,
    groups,
    groupById,
    instruction,
    primary,
    primaryGroup: primary ? groupById.get(primary) : null,
    primarySources,
    primarySourceText: moduleText(primarySources),
    // The full group source list is what the graph highlights on click; the
    // primary source list is the narrower "who is blocking this cycle".
    focusSources: primary ? groupSources(primary) : [],
    subline: sublineOf({ state, flags, primary, instruction, trace, cycle }),
    explanation: explain({ state, flags, primary, instruction, trace, cycle }),
  };
}
