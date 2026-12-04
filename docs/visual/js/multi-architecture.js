import { inspectorText } from "./workbench-i18n.js?v=5e832a8284d1e9ce";
import { mountReader, renderOperandProvenance } from "./multi-reader.js?v=5e832a8284d1e9ce";
import { draw } from "./workbench-dom.js?v=5e832a8284d1e9ce";
import { sampledState } from "./workbench-state.js?v=5e832a8284d1e9ce";
import { bindMachine, busMachines, coreMachine, multiDivider, systemStatusPins } from "./proto-core-fsm.js?v=5e832a8284d1e9ce";
import { cacheMachines, cacheActivity, cacheConfiguration } from "./multi-cache.js?v=5e832a8284d1e9ce";
import { catalogGeometry } from "./symbols.js?v=5e832a8284d1e9ce";
import { resultLogicGeometry } from "./writeback.js?v=5e832a8284d1e9ce";
import { validateWiring } from "./wiring-model.js?v=5e832a8284d1e9ce";
import { MultiProgram } from "./multi-program.js?v=5e832a8284d1e9ce";
import { decorateOverview, scaleOverview, updateOverview, mountCycleActivity } from "./multi-cycle-activity.js?v=5e832a8284d1e9ce";
import { MultiReplay } from "./multi-replay.js?v=5e832a8284d1e9ce";
import { multiTiming } from "./multi-timing.js?v=5e832a8284d1e9ce";
import { MultiDataflow } from "./multi-dataflow.js?v=5e832a8284d1e9ce";
import { bundleFieldGroups, hasFieldRoles } from "./multi-bundle-fields.js?v=5e832a8284d1e9ce";
import { bindOperandFanout, operandBundles } from "./operand-fanout.js?v=5e832a8284d1e9ce";
import { panelText, bindPanelLanguage } from "./multi-panel-text.js?v=5e832a8284d1e9ce";
import { caption, translate, phrase } from "./workbench-i18n.js?v=5e832a8284d1e9ce";
import { logicGroupsFor, operationFor, operationBadges } from "./multi-logic.js?v=5e832a8284d1e9ce";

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
  writeback: "#eaf2ef",
  memory: "#f0f2ed"
};
const kinds = { unit: "Core RTL instance", memory: "Memory system RTL instance", local: "Core logic", interface: "Interface" };
const layers = {
  instruction: "Instruction",
  operand: "Operands",
  memory: "Memory interface",
  response: "Command / response",
  writeback: "Writeback",
  control: "Control",
  feedback: "Feedback"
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
  const inset = n.muxInset ?? Math.min(h * 0.2, 12);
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

// Ordered like the probe fields. These are source bits at the drawn port,
// including cases where the waveform samples the downstream expression.
const sourceFields = {
  word:"ibus_rdata", rs:"ibus_rdata[19:15] ibus_rdata[24:20]",
  inst:"ir", ir_mul:"ir[13:12]", ir_div:"ir[12] ir[13]", ir_csr_new:"ir[14]",
  ir_dbus:"ir[13:12]", ir_align:"ir[13:12]", ir_load:"ir[14:12]", ir_trap:"ir", csr_addr:"ir[31:20]",
  branch_inputs:"a_q b_q", op_u_alu:"a_q b_q", op_u_mul:"a_q b_q", op_u_div:"a_q b_q",
  op_address:"a_q", op_dbus:"b_q", csr_a:"a_q", read:"u_regfile.rs1_data u_regfile.rs2_data",
  pc_alu:"pc", pc_branch:"pc", pc_next:"pc", pc_trap:"pc", trap_pc:"pc", fetch:"pc", pc_plus4:"pc",
  csr_feedback:"csr_rdata", csr_old:"csr_rdata", csr_fetch:"int_request", int:"int_request int_cause", known:"csr_known",
  taken:"taken target", target_mis:"target_mis target", reset_pc:"in_reset_vector[31:2]", reset_pc_write:"in_reset_vector[31:2]"
};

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
  dbus: "mem_addr addr_q dbus_addr dbus_valid dbus_ready dbus_fire dbus_write dbus_wmask dbus_wdata dbus_rdata dbus_fault",
  wb: "result_q load_data rd_wen rd rd_data",
  load: "load_data addr_q dbus_rdata",
  iflush: "iflush",
  reset_vector: "in_reset_vector",
  cause: "cause_q tval_q",
  trap: "ex_trap ex_cause ex_tval int_request int_cause cause_q tval_q",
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

const moduleRoles = {
  csr_new:"Selects the register operand or immediate and computes the CSR replacement, set or clear value.",
  csr_wdata_q:"Holds the CSR write value captured at the end of Execute.",
  instruction_class:"Combines decoder matches into instruction classes that steer the core FSM.",
  branch:"Compares source operands and computes the branch or jump target.",
  npc:"Selects the taken target or the sequential PC + 4.",
  npc_q:"Holds the next instruction address captured at the end of Execute.",
  pc:"Supplies the current instruction fetch address.",
  ibus:"Issues instruction addresses and receives instruction words and bus responses.",
  u_regfile:"Supplies two source operands and accepts the writeback result. Reads of x0 return zero.",
  u_decode:"Decodes the 32-bit instruction into register indices, immediates and instruction matches.",
  ir:"Latches the I-Bus instruction word on the rising edge at the end of S_DECODE.",
  operands:"Latch the two Regfile read ports at the end of S_DECODE for the next cycle.",
  u_alu:"Performs the integer operation or comparison selected by alu_op and feeds the result selector.",
  u_mul:"Selects the high or low product according to mul_op and feeds the result selector.",
  u_csr:"Writes enabled CSR values during Writeback and records trap state through a separate port.",
  u_div:"Iterates after start. The done signal marks a valid quotient or remainder.",
  address:"Adds the offset to a_q, checks alignment and latches the effective address at the end of Execute.",
  dbus:"Issues the captured address in Memory. A valid/ready handshake completes the request.",
  ex_result:"Selects the link address, previous CSR value, product or ALU result.",
  result_q:"Holds the sampled execution result, including the divider output when division completes.",
  wb:"Selects aligned load data or result_q for register writeback.",
  load:"Aligns returned bytes and applies the sign or zero extension selected by the instruction.",
  "top.u_ibus_router":"Checks execute permission, routes external fetches to I-Cache and returns responses to the core.",
  "top.u_dbus_router":"Routes external load, store and cache-block requests to D-Cache.",
  "top.u_axi_arbiter":"Arbitrates cache reads and routes return data by transaction ID. D-Cache owns the write channels.",
  top:"Carries instruction and data refills, writebacks and uncached accesses on the external AXI interface.",
  pc_write:"Selects the next PC for normal writeback, trap entry or reset.",
  cause:"Hold the sampled cause and additional trap value for an exception or interrupt.",
  trap:"Selects the cause and trap value for faults and interrupts arising during fetch, execution or memory access.",
  irq:"Carries the software, timer and external interrupt requests.",
  iflush:"Invalidates I-Cache and starts the D-Cache dirty-line scan. Fetch waits while flush_busy is asserted.",
  reset_vector:"Supplies the instruction address used on reset.",
  "top.g_icache.u_icache":"Serves instruction hits and refills missing lines over AXI. FENCE.I invalidates cached instructions.",
  "top.g_dcache.u_dcache":"Serves data accesses, writes back dirty victims before refill and forwards uncached requests to AXI."
};

function bindNode(n, design, topology) {
  n.roleEnglish = moduleRoles[n.id];
  const {id} = n;
  if (n.kind === "unit" || n.kind === "memory") {
    const type = id.split(".").at(-1).replace(/^u_/, "");
    const symbol = { mul: "mlu", div: "dvu" }[type] ?? type;
    n.geometry = catalogGeometry(symbol, n, { multiCycle: true, cachePath: true });
    n.architecture = "multi-cycle";
    if (n.kind === "unit") {
      n.module = symbol;
      n.tracePath = "top.u_core." + id;
      if (symbol === "regfile") n.regfileInterface = "2r1w";
    }
  } else if (n.kind === "local") {
    n.operation = operationFor(id);
    if (n.operation) n.geometry = logicGeometry(n, design);
  }
  n.symbolOptions = { multiCycle: true, cachePath: true };
  n.writePorts = 1;
  n.kindLabel = n.inlineRegister ? "Clock register" : kinds[n.kind];
  n.rtlPath = n.kind === "unit" ? "top.u_core." + id : id.startsWith("top") ? id : "top.u_core";
  const file = n.kind === "unit" ? "core/" + id.slice(2)
    : n.kind === "memory" ? ((["icache", "dcache"].includes(n.geometry.specimen.id) ? "cache/" : "bus/") + n.geometry.specimen.id)
    : id === "top" ? "top" : "core/core";
  const lines = n.inlineRegister ? "#L485-L490" : n.classes ? "#L213-L221" :
    ({address:"#L492-L496", dbus:"#L383-L394"})[id] ?? "";
  n.source = {href: rtlFile(topology.revision, file + ".v") + lines};
  const type = id.split(".").at(-1).replace(/^u_/,"");
  const router = type === "ibus_router" || type === "dbus_router";
  // The routers' response-select registers include alternate address windows.
  // In the cache view expose the actual external request/response handshake.
  const machine = id === "u_div" ? multiDivider : cacheMachines[type] ?? (!router && busMachines[type]);
  n.stateMachine = bindMachine(machine,n.rtlPath,topology.revision);
  if (n.kind === "memory" && n.stateMachine) {
    n.sampleSummary = (trace,k) => {
      const state = sampledState(n.stateMachine,trace,k);
      return state && (n.stateMachine.register ?? "state")+" · "+state;
    };
  }
  if (cacheMachines[type]) {
    n.configuration = cacheConfiguration;
    n.activity = (trace,k,state)=>cacheActivity(type,n.rtlPath,trace,k,state);
  }
  if (router) {
    const bus = type === "ibus_router" ? "ibus" : "dbus", ext = bus === "ibus" ? "iext" : "dext";
    n.statusTitle = bus === "ibus" ? "I-Bus → I-Cache" : "D-Bus → D-Cache";
    n.sampleSummary = (trace,k)=>{
      const valid = trace.int(n.rtlPath+"."+ext+"_valid",k);
      const ready = trace.int(n.rtlPath+"."+ext+"_ready",k);
      return valid == null && ready == null ? null : `VALID ${valid ?? "—"} · READY ${ready ?? "—"}`;
    };
    n.statusLabel = (program,k)=>{
      const value = pin=>program.trace.int(n.rtlPath+"."+pin,k);
      if (value(ext+"_valid") === 1) {
        const ready = value(ext+"_ready");
        return ready === 1 ? "Cache 通路握手" : ready === 0 ? "请求已送达，等待 Cache 应答" : "Cache 请求有效";
      }
      if (value(bus+"_valid") === 0) return "等待总线请求";
      return value(ext+"_valid") === 0 ? "本拍无外部 Cache 请求" : "缺少 Cache 请求采样";
    };
  }
  const status = corePins[id] ?? systemStatusPins[type] ?? {
    u_alu:"alu_op alu_a alu_b alu_result", u_decode:"inst decode_rd decode_rs1 decode_rs2 decode_undef",
    u_mul:"mul_op mul_a mul_b mul_result", u_csr:"csr_addr csr_wen csr_wdata csr_rdata mepc mtvec",
    "top.u_ibus_router":"ibus_addr ibus_valid exec_ok iext_valid iext_ready ibus_fault",
    "top.u_dbus_router":"dbus_addr dbus_valid dbus_write dext_valid dext_ready dbus_fault",
    u_regfile:"rs1_data rs2_data rd_wen rd_addr rd_data"
  }[id];
  const pins = n.classes ? Object.keys(n.classes) : status?.split(" ");
  if (pins) n.statusPins = pins.map(name=>n.rtlPath+"."+name);
  if (["pc","ir","npc_q","operands","result_q","cause","csr_wdata_q"].includes(id)) n.statusTitle = "Register state";
  else if (id === "address") n.statusTitle = "Effective address & captured value";
  else if (id === "dbus") n.statusTitle = "Address register & D-Bus handshake";
  else if (id === "trap") n.statusTitle = "Exception decision & trap registers";
  else if (id === "wb") n.statusTitle = "Result register & writeback";
  else if (n.operation || ["u_alu","u_mul","u_decode"].includes(id)) n.statusTitle = "Combinational signals";
  if (n.classes) n.equationsTitle = "Class equations · core.v";
  if (n.operation) { n.subtitle = logicSignals[id]; n.badge = operationBadges[n.operation]; }
  if (id === "u_decode") Object.assign(n, {showPortConsumers: true, bindingPrefix: "top.u_core.", bindingLabel: "core."});
  if (id === "operands") n.fanoutSource = true;
  if (id === "u_regfile") {
    n.focusWidth = 460;
    n.registerBank = {path: n.rtlPath, name: "regs", array: 32, width: 32,
      title: "regs[32] · ABI 名称与采样值", note: "regs[0] 显示底层存储的采样值。读取 x0 时，两个端口都返回 0。"};
  }
}

let titleMeasure;
export const multiCycle = {
  controller:topology=>bindMachine(coreMachine,"top.u_core",topology.revision),
  id: "multi-cycle", label: "Multi-cycle · RISC-V", sourceLabel: "multi",
  overviewInsets: [44, 6], compactOverviewInsets: [44, 6],
  initialCycles: {trap:42},
  topology: "data/multi-cycle/topology.json?v=5e832a8284d1e9ce", layoutFormat: "proto-core-multi-cycle-horizontal-layout", layoutReference: "horizontal-column",
  views: [
    {id: "normal", label: "Base Datapath", url: "data/multi-cycle/normal.json?v=5e832a8284d1e9ce", trace: "datapath"},
    {id: "traps", label: "With Traps", url: "data/multi-cycle/traps.json?v=5e832a8284d1e9ce", trace: "trap"}
  ],
  scopes: [
    {id: "all", label: "Whole system"},
    {id: "core", label: "Core", node: n => isCore(n.id), region: r => r.group !== "memory"},
    {id: "pilot", label: "ALU datapath", node: n => pilot.has(n.id), region: r => ["fetch","decode","execute","writeback"].includes(r.group)}
  ],
  stages: [
    ["F", "Fetch", "--tl-fetch"], ["L", "Latch / RegRead", "--tl-head"], ["EX", "Execute", "--tl-alu"],
    ["M", "Memory", "--bus"], ["÷", "Divide", "--tl-alu"], ["WB", "Writeback", "--active"],
    ["S", "Bus wait", "--tl-stall"], ["T", "Trap", "--tl-bad"]
  ],
  waitLabel: "Bus wait cycles", stateLabel:"Core FSM", stateHint: "查看整核控制状态、本拍转移和 RTL 条件",
  layers, isCore, explorerSections, caption, translate, phrase, panelText, bindPanelLanguage, stateId: "fsm", peer: {href: "../../interactive/proto-core-visual-lab/#catalog/multi", label: "Module catalog ↗"},
  get traceNote() { return phrase("内置程序在 I-Cache、D-Cache 各 4 KiB 的多周期 RTL 上逐拍采样。","Built-in traces sample the multi-cycle RTL with 4 KiB I-Cache and D-Cache."); },
  replayLibraryView: "traps",
  replayLibrary: "data/multi-cycle/isa-replay-trace.json",
  traces: [
    {id: "datapath", label: "Datapath", url: "data/multi-cycle/datapath-trace.json?v=5e832a8284d1e9ce"},
    {id: "trap", label: "Trap handler", url: "data/multi-cycle/trap-trace.json?v=5e832a8284d1e9ce"}
  ],
  timing: multiTiming,
  inspectorText, mountReader, renderOperandProvenance,
  mountCycleActivity,
  scaleOverview,
  updateNodeDecorations: updateOverview,
  roundedWires: true,
  regionRadius: 12,
  decorateDefs(defs) {
    for (const [id,blur,opacity] of [["day",1.6,.16],["night",2.3,.48]]) {
      const filter=draw(defs,"filter",{id:"mc-silicon-"+id,x:"-20%",y:"-30%",width:"140%",height:"170%",
        "color-interpolation-filters":"sRGB"});
      draw(filter,"feDropShadow",{dx:0,dy:2,stdDeviation:blur,"flood-color":"#102435","flood-opacity":opacity});
    }
  },
  decorateNode(entry) {
    const {g, node} = entry;
    decorateOverview(entry);
    if (!node.geometry?.specimen) return;
    const name = draw(g, "text", {class:"overview-module-name", x:node.w / 2, y:node.h / 2,
      "text-anchor":"middle", "dominant-baseline":"central"}, node.label);
    // Measure natural glyph advances even when the overview face is hidden.
    const ctx=titleMeasure ??= document.createElement("canvas").getContext("2d");
    ctx.font="650 100px "+getComputedStyle(document.body).getPropertyValue("--sans");
    const advance=ctx.measureText(node.label).width;
    if(advance>0) name.style.setProperty("--name-limit",(node.w-20)*100/advance+"px");
  },
  createProgram: (json, revision) => new MultiProgram(json, revision, phrase),
  createReplay: (program, links) => new MultiReplay(program, links),
  createDataflow: (graph, pins) => new MultiDataflow(graph, pins),
  wirePins, samplePins, migrateBookmark,
  migrateLayout(saved, model, view, version) {
    if (saved?.address && model.canvasId("address") === "dbus") {
      const { address, ...rest } = saved;
      saved = { ...rest, dbus: rest.dbus ?? address };
    }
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
  pairWires: {
    op_address:"Load / store operands", load:"Load return", csr_cmd:"CSR decode",
    csr_addr:"CSR instruction fields", decode_addr:"Load / store decode", ir_dbus:"Access width",
    csr_trap_status:"CSR trap interface", dbus_fault:"Memory faults",
    npc:"PC steering", mtvec:"Trap PC interface", decode_branch:"Control-flow decode"
  },
  model: {
    node: bindNode, fieldGroups: bundleFieldGroups, fanout: bindOperandFanout, fanoutBundles: operandBundles,
    railLabels: {compare: {name: "a_q / b_q", caption: "Branch · a_q / b_q"},
      a_q: {caption: "a_q [32]"}, b_q: {caption: "b_q [32]"}},
    region(r) {
      return {...r, fill: regionColors[r.group], section: r.group === "memory"};
    },
    link(id, e, topology) {
      const classNet = e.from === "instruction_class" ? e.nets[0] : null;
      const equation = name => name + " = " + topology.nodes.instruction_class.classes[name].join(" || ");
      const pins = localPins(topology, id);
      const sources = sourceFields[id]?.split(" ").map(name => "top.u_core."+name) ??
        (e.classFlag || e.nets ? pins : undefined);
      return {classNet, sharedAnchor: sharedClassAnchor[classNet], pins, fieldDrivers:sources?.map(name => [name]),
        routeChannel:["ir","u_decode","operands"].includes(e.from) ? e.from : undefined,
        detail: e.classFlag ? equation(e.classFlag) : e.detail,
        equation: classNet && equation(classNet), netPath: classNet && "top.u_core." + classNet,
        system: ["irq","reset_pc","reset_pc_write"].includes(id),
        bindingOwner: ["ibus","dbus","iflush"].includes(e.from) ? "top.u_core" : e.from,
        preferPanel: hasFieldRoles(id)};
    }
  }
};
