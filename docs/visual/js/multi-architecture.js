import { catalogGeometry } from "./symbols.js";
import { resultLogicGeometry } from "./writeback.js";
import { validateWiring } from "./wiring-model.js";
import { MultiProgram } from "./multi-program.js";
import { MultiReplay } from "./multi-replay.js";
import { multiTiming } from "./multi-timing.js";
import { MultiDataflow } from "./multi-dataflow.js";
import { bundleFieldGroups, hasFieldRoles } from "./multi-bundle-fields.js";
import { bindOperandFanout, operandBundles } from "./operand-fanout.js";
import { logicGroupsFor } from "./multi-logic.js";

// Branches share the editor anchor of one stable receiver of each RTL signal.
const sharedClassAnchor = { is_store: "class_dbus", is_load: "class_wb", is_csr: "class_csr" };
function anchorKey(edge, side) {
  const id = Number(side) === 0 ? (sharedClassAnchor[edge.classNet] ?? edge.id) : edge.id;
  return "anchor:" + id + ":" + side;
}
const regionColors = {
  fetch: "#edf3f6",
  decode: "#f5f1e9",
  execute: "#edf3ee",
  csr: "#f3efe8",
  control: "#f4eef1",
  memory: "#f0f2ed"
};
const kinds = { unit: "核内 RTL 实例", memory: "存储系统 RTL 实例", local: "核内逻辑", interface: "接口" };
const layers = {
  instruction: "Instruction",
  operand: "Operands",
  memory: "Memory interface",
  response: "Command / response",
  writeback: "Writeback",
  control: "Control",
  feedback: "Feedback"
};

const selectors = new Set(["npc", "pc_write", "ex_result", "wb"]);
const operations = {
  instruction_class: "classify",
  branch: "compare",
  csr_new: "mask",
  address: "add",
  load: "align",
  trap: "collect"
};
const primitive = {
  classify: "OR",
  select: "MUX",
  compare: "CMP",
  mask: "RMW",
  add: "ADD",
  align: "EXT",
  collect: "PRI"
};
const logicSignals = {
  instruction_class: "core.v · combinational",
  branch: "taken · target",
  npc: "npc",
  pc_write: "pc",
  csr_new: "csr_new",
  address: "→ addr_q",
  load: "load_data",
  trap: "cause · tval",
  wb: "rd_data",
  ex_result: "ex_result  ←  PC+4 / CSR / MUL / ALU"
};

function logicGeometry(n, design) {
  const { w, h } = n;
  if (n.operation !== "select") return resultLogicGeometry(w, h, false);
  // The narrow edge faces the actual output. Keep outlines in the same
  // coordinate system as the route endpoints and hit targets.
  const output =
    design.routes[
      { npc: "npc", pc_write: "pc_update", ex_result: "latch", wb: "write" }[n.id]
    ]?.[0];
  if (!output) return resultLogicGeometry(w, h, true);
  const inset = Math.min(h * 0.2, 12);
  if (output[1] === n.y + h) return resultLogicGeometry(w, h, true, inset);
  const right = [
    [0, 0],
    [w, inset],
    [w, h - inset],
    [0, h],
    [0, 0]
  ];
  const outline =
    output[0] === n.x + w
      ? right
      : output[0] === n.x
        ? right.map(([x, y]) => [w - x, y])
        : [
            [inset, 0],
            [w - inset, 0],
            [w, h],
            [0, h],
            [inset, 0]
          ];
  return { width: w, height: h, outline };
}

// Core-local schematic paths can group several real pins from the same pair
// of blocks. Top-level buses already carry fully qualified RTL bindings.
const coreWirePins = {
  taken: "taken target",
  pc_update: "pc",
  rs: "u_regfile.rs1_addr u_regfile.rs2_addr",
  inst: "u_decode.inst",
  read: "u_regfile.rs1_data u_regfile.rs2_data",
  branch_inputs: "a_q b_q",
  op_u_alu: "u_alu.alu_a u_alu.alu_b",
  op_u_mul: "u_mul.mul_a u_mul.mul_b",
  op_u_div: "u_div.dividend u_div.divisor",
  op_address: "a_q",
  op_dbus: "dbus_wdata",
  div_result: "u_div.result u_div.done",
  csr_old: "csr_rdata",
  csr_feedback: "csr_rdata",
  csr_a: "a_q",
  csr_data: "u_csr.csr_wdata",
  csr_addr: "u_csr.csr_addr",
  capture: "cause_q tval_q",
  int: "int_request int_cause",
  known: "csr_known",
  irq: "irq_software irq_external irq_timer",
  trap_record: "u_csr.trap_mcause u_csr.trap_mtval",
  target_mis: "target_mis target",
  mem_mis: "mem_mis mem_addr addr_q",
  trap_pc: "u_csr.trap_mepc",
  pc_branch: "pc",
  pc_alu: "alu_a",
  ir_mul: "u_mul.mul_op",
  ir_div: "u_div.is_signed u_div.want_rem",
  ir_csr_new: "funct3",
  ir_trap: "ir",
  pc_trap: "pc",
  csr_fetch: "int_request",
  reset_pc: "in_reset_vector",
  reset_pc_write: "in_reset_vector",
  ir_dbus: "funct3",
  ir_load: "funct3",
  ir_align: "funct3"
};

function localPins(topology, id) {
  const edge = topology.links[id];
  const nets = edge?.classFlag ? topology.nodes.instruction_class.classes[edge.classFlag] : edge?.nets;
  return (nets ?? coreWirePins[id]?.split(" "))?.map(pin => "top.u_core." + pin);
}

// Older With Traps layouts gave these two pieces of core logic separate bodies.
const mergedCsrNodes = new Map([["csr_src","csr_new"],["csr_enable","u_csr"]]);
const mergedCsrLinks = new Map([["csr_src_a","csr_a"],["csr_src_imm","csr_cmd#2"],
  ["ir_csr_src","ir_csr_new"],["csr_src",null],["enable","wen"],["wen2","wen"]]);

// Old expanded lanes were numbered by the destination expression. Preserve a
// hand-placed port only if it still belongs to the same module and signal.
function classBranchId(id) {
  const [base, lane] = id.split("#");
  const receivers = {
    class_addr: ["class_addr", "class_addr_cbo"],
    class_addr_traps: ["class_addr", "class_addr_cbo", "class_addr_load"],
    class_result: ["class_result", "class_result_mul"],
    class_trap: ["class_trap", "class_trap_store", "class_trap_load"]
  };
  return receivers[base]?.[lane ?? 0] ?? id;
}

function migrateDecodeWiring(saved, model, version) {
  if (!saved?.wiring) return saved;
  const wiring = validateWiring(saved.wiring);
  const edges = new Map([...model.links, ...model.lanes].map(e => [e.id, e]));
  const oldLanes = {
    alu_cmd: [null, null, null],
    decode_branch: ["decode_branch#0", "decode_branch#1", null, "decode_branch#8", "decode_branch#9", "decode_branch#10"],
    decode_addr: ["decode_addr#0", "decode_addr#1", "class_addr_cbo"],
    decode_dbus: ["class_dbus", null],
    decode_result: ["decode_result#0", "decode_result#1", "class_result", "class_result_mul"]
  };
  function replacement(id) {
    if (version >= 2) return classBranchId(id);
    const [bus, index] = id.split("#");
    if (bus === "decode_wb") return "class_wb";
    if (bus === "decode_div") return index === "1" ? null : "class_div";
    return index !== undefined && bus in oldLanes ? oldLanes[bus][index] : classBranchId(id);
  }
  for (const [key, route] of Object.entries(wiring.routes)) {
    const id = key.slice(key.indexOf(":") + 1), next = replacement(id);
    if (next === id) continue;
    delete wiring.routes[key];
    const edge = edges.get(next);
    if (edge && edge.from === route.startOwner && edge.to === route.endOwner)
      wiring.routes[(edge.bundle ? "signal:" : "bundle:") + next] ??= route;
  }
  for (const [key, port] of Object.entries(wiring.ports)) {
    const parts = /^anchor:(.+):([01])$/.exec(key);
    if (!parts) continue;
    const [, id, side] = parts, next = replacement(id);
    const edge = edges.get(next);
    if (next === id && (!edge || anchorKey(edge, side) === key)) continue;
    delete wiring.ports[key];
    if (edge && port.owner === (side === "0" ? edge.from : edge.to))
      wiring.ports[anchorKey(edge, side)] ??= port;
  }
  return { ...saved, wiring };
}

function migrateCsrLayout(saved, model, mode) {
  if (mode !== "traps" || !saved) return saved;
  const next = {...saved};
  for (const id of mergedCsrNodes.keys()) delete next[id];
  if (!saved.wiring) return next;
  const wiring = validateWiring(saved.wiring);
  for (const key of Object.keys(wiring.routes)) {
    const id = key.slice(key.indexOf(":")+1).split("#")[0];
    if (mergedCsrLinks.has(id)) delete wiring.routes[key];
  }
  for (const id of ["int", "known"]) {
    const old = "bundle:" + id;
    if (wiring.routes[old]) {
      wiring.routes["signal:" + id] ??= wiring.routes[old];
      delete wiring.routes[old];
    }
  }
  for (const [key,port] of Object.entries(wiring.ports)) {
    const parts = /^anchor:([^:#]+)(?:#\d+)?:([01])$/.exec(key);
    if (!parts || !mergedCsrLinks.has(parts[1])) continue;
    delete wiring.ports[key];
    const id = mergedCsrLinks.get(parts[1]), side = parts[2];
    const edge = model.links.find(e=>e.id===id) ?? model.lanes.find(e=>e.id===id);
    if (edge && port.owner===edge[side==="0"?"from":"to"]) wiring.ports["anchor:"+id+":"+side] ??= port;
  }
  if (Object.keys(wiring.routes).length || Object.keys(wiring.ports).length || wiring.trunks?.length)
    next.wiring = wiring;
  else delete next.wiring;
  return next;
}

function explorerSections(graph) {
  const groups = new Map(["Core Instances", "Memory System", "Core Logic & Interfaces"].map((title) => [title, []]));
  for (const [id, e] of graph.nodeEls) {
    const n = e.node;
    const section =
      n.kind === "unit"
        ? "Core Instances"
        : n.kind === "memory" || id === "top"
          ? "Memory System"
          : "Core Logic & Interfaces";
    groups.get(section).push({ id, e, copy: [n.label, n.sub, n.alias].filter(Boolean) });
  }
  return groups;
}

const corePins = {
  branch: "taken target",
  npc: "npc taken target",
  npc_q: "npc_q",
  pc: "pc",
  pc_write: "pc npc_q mtvec in_reset_vector",
  ibus: "ibus_valid ibus_ready ibus_addr ibus_rdata ibus_fault",
  ir: "ir",
  operands: "a_q b_q",
  csr_new: "csr_new csr_src csr_rdata funct3 imm_z a_q d_csrrs d_csrrc",
  csr_wdata_q: "csr_wdata_q",
  ex_result: "ex_result",
  result_q: "result_q",
  address: "mem_addr addr_q",
  dbus: "dbus_addr dbus_valid dbus_ready dbus_rdata dbus_wdata dbus_wmask dbus_fault",
  wb: "rd_wen rd rd_data",
  load: "load_data addr_q dbus_rdata",
  iflush: "iflush",
  reset_vector: "in_reset_vector",
  cause: "cause_q tval_q",
  trap: "ex_trap ex_cause ex_tval int_request int_cause",
  irq: "irq_external irq_software irq_timer"
};
function wirePins(e, logic, session) {
  if (logic?.pins?.[e.id]) return logic.pins[e.id].map(name => "top.u_core." + name);
  if (e.fanout) {
    const source = "top.u_core." + e.fanout.net;
    return [...new Set([source, ...(e.sample ? [e.sample] : e.pins ?? [])])];
  }
  const local = e.pins;
  if (local) return local;
  if (e.signals?.length) return [...new Set(e.signals.flatMap((s) => s.replace("（经组合逻辑）", "").split(" → ")))];
  if (e.sample) return [e.sample];
  if (e.members) return e.members.flatMap((id) => wirePins(session.graph.linkEls.get(id).e, undefined, session));
  const words = e.label.match(/[a-z][a-z0-9_]*/g) ?? [];
  return [...new Set(words.map((w) => "top.u_core." + w))];
}
function samplePins(sel, {graph, player, pins}) {
  const p = player.program, k = player.k;
  let keys = [];
  if (sel.kind === "state") keys = p.conditionPins(k);
  else if (sel.kind === "logic") keys = graph.model.logicGroups.get(sel.id).samples.map(name => "top.u_core." + name);
  else if (sel.kind === "net") keys = ["top.u_core." + sel.id];
  else if (sel.kind === "node") {
    const prefix = sel.id.startsWith("top") ? sel.id : "top.u_core." + sel.id;
    const classes = graph.model.nodeById.get(sel.id).classes;
    const local = classes ? Object.keys(classes) : corePins[sel.id]?.split(" ");
    keys =
      local?.map(pin => "top.u_core." + pin) ??
      p.trace.signals
        .filter((s) => s.path.startsWith(prefix + ".") && !s.path.slice(prefix.length + 1).includes("."))
        .filter((s) => !graph.model.nodeById.get(sel.id).registerBank || !/\.regs\[\d+\]$/.test(s.path))
        .map((s) => s.path);
  } else if (graph.linkEls.has(sel.id)) keys = pins(graph.linkEls.get(sel.id).e, graph.logic);
  if (["wen", "class_csr", "u_csr"].includes(sel.id))
    keys = [...new Set(["u_csr.csr_wen","state","is_csr","csr_write"].map(pin=>"top.u_core."+pin).concat(keys))];
  return keys;
}

function migrateBookmark(bookmark, mode, graph) {
  if (mode==="traps") {
    for (const key of ["n","tm"])
      if (mergedCsrNodes.has(bookmark.get(key))) bookmark.set(key,mergedCsrNodes.get(bookmark.get(key)));
    for (const key of ["e","b"]) {
      const old = bookmark.get(key)?.split("#")[0];
      if (!mergedCsrLinks.has(old)) continue;
      bookmark.delete(key);
      const link = mergedCsrLinks.get(old);
      if (link) bookmark.set("e",link);
      else bookmark.set("n","csr_new");
    }
  }
  for (const key of ["e", "b"]) {
    const old = bookmark.get(key);
    if (!old) continue;
    const base = old.split("#")[0];
    const id = base === "decode_wb" ? "class_wb" : base === "decode_div" ? "class_div" : classBranchId(old);
    if (id !== old || (key === "b" && graph.linkEls.get(id)?.e.classNet)) {
      bookmark.delete(key);
      bookmark.set("e", id);
    }
  }
}

const isCore = id => !id.startsWith("top");
const pilot = new Set(["pc", "ibus", "ir", "u_decode", "instruction_class", "u_regfile",
  "operands", "u_alu", "ex_result", "result_q", "wb"]);
const rtlFile = (revision, path) =>
  "https://github.com/openecos-projects/proto-core/blob/" + revision + "/rtl/" + path;

function bindNode(n, design, topology) {
  const {id} = n;
  if (n.kind === "unit" || n.kind === "memory") {
    const type = id.split(".").at(-1).replace(/^u_/, "");
    const symbol = { mul: "mlu", div: "dvu" }[type] ?? type;
    n.geometry = catalogGeometry(symbol, { w: n.w, orientation: n.orientation }, { multiCycle: true });
    if (n.kind === "unit") {
      n.module = symbol;
      n.architecture = "multi-cycle";
      n.tracePath = "top.u_core." + id;
      if (symbol === "regfile") n.regfileInterface = "2r1w";
    }
  } else if (n.kind === "local") {
    n.operation = selectors.has(id) ? "select" : operations[id];
    if (n.operation) n.geometry = logicGeometry(n, design);
  }
  n.symbolOptions = { multiCycle: true };
  n.writePorts = 1;
  n.kindLabel = kinds[n.kind];
  n.rtlPath = n.kind === "unit" ? "top.u_core." + id : id.startsWith("top") ? id : "top.u_core";
  const file = n.kind === "unit" ? "core/" + id.slice(2)
    : n.kind === "memory" ? (["itcm", "dtcm"].includes(n.geometry?.specimen.id) ? "mem/tcm" : "bus/" + id.split(".").at(-1).slice(2))
    : id === "top" ? "top" : "core/core";
  n.source = {href: rtlFile(topology.revision, file + ".v") + (n.classes ? "#L213-L221" : "")};
  if (n.classes) n.equationsTitle = "Class equations · core.v";
  if (n.operation) { n.subtitle = logicSignals[id]; n.badge = primitive[n.operation]; }
  if (id === "u_decode") Object.assign(n, {showPortConsumers: true, bindingPrefix: "top.u_core.", bindingLabel: "core."});
  if (id === "operands") n.fanoutSource = true;
  if (id === "u_regfile") {
    n.focusWidth = 460;
    n.registerBank = {path: n.rtlPath, name: "regs", array: 32, width: 32,
      title: "regs[32] · ABI 名称与采样值", note: "regs[0] 显示底层存储的采样值。读取 x0 时，两个端口都返回 0。"};
  }
}

export const multiCycle = {
  id: "multi-cycle", label: "Multi-cycle · RISC-V", sourceLabel: "multi",
  topology: "data/multi-cycle/topology.json", layoutFormat: "proto-core-multi-cycle-layout",
  views: [
    {id: "normal", label: "Base Datapath", url: "data/multi-cycle/normal.json", trace: "datapath"},
    {id: "traps", label: "With Traps", url: "data/multi-cycle/traps.json", trace: "trap"}
  ],
  scopes: [
    {id: "all", label: "Whole system"},
    {id: "core", label: "Core", node: n => isCore(n.id), region: r => r.group !== "memory"},
    {id: "pilot", label: "ALU datapath", node: n => pilot.has(n.id), region: r => ["fetch","decode","execute"].includes(r.group)}
  ],
  stages: [
    ["F", "Fetch", "--tl-fetch"], ["D", "Decode", "--tl-head"], ["EX", "Execute", "--tl-alu"],
    ["M", "Memory", "--bus"], ["÷", "Divide", "--tl-alu"], ["WB", "Writeback", "--active"],
    ["S", "Bus wait", "--tl-stall"], ["T", "Trap", "--tl-bad"]
  ],
  waitLabel: "Bus wait cycles", stateHint: "Current FSM state, transition condition and sampled inputs",
  layers, isCore, explorerSections, stateId: "fsm", peer: {href: "../../interactive/proto-core-visual-lab/#catalog", label: "Module catalog ↗"},
  traceNote: "周期、模块状态和时间轴来自多周期 RTL 的时钟采样。",
  traces: [
    {id: "datapath", label: "Datapath", url: "data/multi-cycle/datapath-trace.json"},
    {id: "trap", label: "Trap handler", url: "data/multi-cycle/trap-trace.json"}
  ],
  timing: multiTiming,
  createProgram: (json, revision) => new MultiProgram(json, revision),
  createReplay: (program, links) => new MultiReplay(program, links),
  createDataflow: (graph, pins) => new MultiDataflow(graph, pins),
  wirePins, samplePins, migrateBookmark,
  migrateLayout(saved, model, view, version) {
    const migrated = migrateCsrLayout(saved, model, view);
    return version < 3 ? migrateDecodeWiring(migrated, model, version) : migrated;
  },
  cameraIds(kind, ids, view) {
    if (kind === "core") return ids.filter(isCore);
    if (kind === "memory") return ids.filter(id => !isCore(id));
    if (kind === "fault") return view === "traps"
      ? ids.filter(id => ["trap","cause","irq","u_csr","pc_write","npc","branch"].includes(id)) : [];
    return ids;
  },
  logicGroups(view, model, topology) {
    const groups = logicGroupsFor(view, model);
    for (const group of groups.values()) group.source = {label: "core.v · " + group.lines.replace("-L","–") + " ↗",
      href: rtlFile(topology.revision, "core/core.v#L" + group.lines)};
    return groups;
  },
  model: {
    node: bindNode, fieldGroups: bundleFieldGroups, fanout: bindOperandFanout, fanoutBundles: operandBundles,
    railLabels: {compare: {name: "a_q / b_q", caption: "Branch · a_q / b_q"},
      a_q: {caption: "a_q [32]"}, b_q: {caption: "b_q [32]"}},
    region(r) {
      return {...r, fill: regionColors[r.group], section: r.group === "memory",
        heading: r.group === "fetch" ? {x: r.x + 14, y: 117, label: "Core Datapath"} : undefined};
    },
    link(id, e, topology) {
      const classNet = e.from === "instruction_class" ? e.nets[0] : null;
      const equation = name => name + " = " + topology.nodes.instruction_class.classes[name].join(" || ");
      return {classNet, sharedAnchor: sharedClassAnchor[classNet], pins: localPins(topology, id),
        detail: e.classFlag ? equation(e.classFlag) : e.detail,
        equation: classNet && equation(classNet), netPath: classNet && "top.u_core." + classNet,
        system: ["irq","reset_pc","reset_pc_write"].includes(id),
        bindingOwner: ["ibus","dbus","iflush"].includes(e.from) ? "top.u_core" : e.from,
        preferPanel: hasFieldRoles(id)};
    }
  }
};
