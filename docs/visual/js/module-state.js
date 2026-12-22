// Internal state drawn inside a module, in the same visual language as the
// whole-core architecture lab: a Regfile is a 32-cell bank, an ALU is
// operands → operator → result, a DVU is a quotient/remainder bit row.
//
// The graphics come from the reviewed `renderCompactInternals()` in
// ../../../interactive/proto-core-visual-lab/module-state-views.js. This file
// only adapts v2's sampled trace to the model that renderer expects. Nothing
// is inferred: a field is shown when its own trace column exists, and a value
// of `x` simply leaves the box at "—".
//
// Sampling convention matches the rest of the page: cycle k is settled after
// posedge k. A write port active in cycle k is therefore shown as a pending
// (orange) cell in cycle k and as a changed (green) cell in cycle k+1.

import { widePipelineState } from "./wide-pipeline-state.js";
import { renderCompactInternals } from "../../../interactive/proto-core-visual-lab/module-state-views.js?v=wide-internals-1";
import { internalTitles, formatWord, registerAliases } from "../../../interactive/proto-core-visual-lab/module-state-model.js?v=5e832a8284d1e9ce";

import { decodeRiscvWord } from "./riscv-decode.js?v=5e832a8284d1e9ce";
import { draw } from "./workbench-dom.js?v=5e832a8284d1e9ce";

const TYPES = new Set(["ifu", "dispatch", "regfile", "scoreboard", "alu", "bru", "mlu", "dvu", "csr", "lsu", "fault"]);
const LSU_STATES = ["IDLE", "EXEC", "LOAD_WB"];
const CSR_CELLS = [
  ["mstatus", 0x300, "mstatus_val", 32],
  ["mie", 0x304, "mie_r", 1],
  ["mtvec", 0x305, "mtvec_r", 32],
  ["mscratch", 0x340, "mscratch_r", 32],
  ["mepc", 0x341, "mepc_r", 32],
  ["mcause", 0x342, "mcause_r", 32],
  ["mtval", 0x343, "mtval_r", 32],
  ["mip", 0x344, "mip_val", 32],
  ["mcycle", 0xb00, "mcycle_r", "lo"],
  ["mcycleh", 0xb80, "mcycle_r", "hi"],
  ["minstret", 0xb02, "minstret_r", "lo"],
  ["minstreth", 0xb82, "minstret_r", "hi"],
];

/** The old internal-view id for a v2 node, or null when it has no view. */
export function internalType(node) {
  const raw = node?.module === "fault_ctrl" ? "fault" : node?.module;
  if (node?.internalModel) return node.internalType;
  return TYPES.has(raw) || (raw === "decode" && node.architecture === "multi-cycle") ? raw : null;
}

const maskBit = (mask, index) => (mask == null ? null : (mask >>> index) & 1);

export function buildInternalModel(model, trace, moduleId, cycle) {
  if (!trace || cycle === null || cycle === undefined) return null;
  const node = model?.nodeById?.get(moduleId);
  if (node?.showAlternate && node.alternateDiagram) return node.alternateDiagram.build(trace,cycle);
  if (node?.internalModel) return node.internalModel(trace,cycle);
  if (node?.sampleSummary) {
    const summary = node.sampleSummary(trace,cycle);
    return summary ? {title:node.label,cycle,summary,w:node.w,h:node.h} : null;
  }
  const type = internalType(node);
  const wide = node?.lanes > 1;
  const multi = node?.architecture === "multi-cycle";
  if (!type) return null;
  let hasSampleColumn = false;
  const readAt = (name, at) => {
    const path = `${node.tracePath ?? moduleId}.${name}`;
    if (!trace.has(path)) return null;
    if (at === cycle) hasSampleColumn = true;
    const value = trace.value(path, at);
    return value == null || /[xz]/i.test(value) ? null : value;
  };
  const numAt = (name, at) => {
    const raw = readAt(name, at);
    if (raw === null) return null;
    const value = parseInt(raw, 16);
    return Number.isFinite(value) ? value : null;
  };
  const num = name => numAt(name, cycle);
  const bit = name => {
    const raw = readAt(name, cycle);
    return raw === null ? null : raw === "1" ? 1 : 0;
  };
  const previous = cycle > 0 ? cycle - 1 : null;
  const changed = (value, before) => value !== null && before !== null && value !== before;
  const frame = { cycle, modules: {} };
  const before = {};
  const base = {
    id: type, title: multi || wide ? node.label : internalTitles[type] || type, cycle, observed: false,
    architecture: node.architecture,
    data: {}, frame, before, cells: null,
  };
  if (wide) {
    base.lanes = node.lanes;
    if (["dispatch", "ifu", "regfile"].includes(type) || (type === "lsu" && !trace.has(node.tracePath + ".state"))) {
      return widePipelineState(base, node, trace, cycle);
    }
  }
  let sampled = 0;
  const mark = value => { if (value !== null) sampled += 1; return value; };

  if (type === "regfile") {
    const direct = node.regfileInterface === "2r1w";
    base.ports = ["rs1", "rs2"].map(name => ({
      name, index: mark(num(direct ? name + "_addr" : name + "_addr_q")),
      constant: direct ? 0 : mark(bit(name + "_set_q")),
      value: mark(num((direct ? "" : "rf_") + name + "_data")),
      request: direct ? null : mark(bit("rf_" + name + "_read_valid")),
      requestIndex: direct ? null : mark(num("rf_" + name + "_read_addr")),
    }));
    const [rs1, rs2] = base.ports;
    const ports = (direct ? ["rd"] : ["wb0", "wb1"]).map((prefix, port) => ({
      port, valid: mark(bit(prefix + (direct ? "_wen" : "_valid"))),
      address: mark(num(prefix + "_addr")), data: mark(num(prefix + "_data")),
    }));
    const lastWrite = direct && previous !== null && numAt("rd_wen", previous) === 1
      ? numAt("rd_addr", previous) : null;
    base.cells = Array.from({ length: 32 }, (_, index) => {
      // Display the architectural read value separately from the unused storage cell.
      const zero = index === 0 && (direct || node.registerBank?.hardwiredZero);
      const value = zero ? 0 : num(`regs[${index}]`);
      const old = previous === null ? null : zero ? 0 : numAt(`regs[${index}]`, previous);
      const writes = index === 0 ? [] : ports
        .filter(port => port.valid === 1 && port.address === index)
        .map(port => ({ port: port.port, value: port.data }));
      if (!zero && value !== null) sampled += 1;
      return {
        index, alias: registerAliases[index], value, previous: old,
        changed: changed(value, old) || (!zero && index === lastWrite && old === null && value !== null),
        locked: index === 0,
        read1: rs1.constant === 0 && rs1.index === index,
        read2: rs2.constant === 0 && rs2.index === index,
        request1: rs1.request === 1 && rs1.requestIndex === index,
        request2: rs2.request === 1 && rs2.requestIndex === index,
        writes, mark: false, clear: false,
      };
    });
  } else if (type === "scoreboard") {
    const busy = mark(num("busy"));
    const after = mark(num("busy_after_clear"));
    const beforeBusy = previous === null ? null : numAt("busy", previous);
    const setMask = mark(num("set_mask"));
    base.cells = Array.from({ length: 32 }, (_, index) => {
      const value = maskBit(busy, index);
      const old = maskBit(beforeBusy, index);
      return {
        index, alias: registerAliases[index], value, previous: old,
        changed: changed(value, old), locked: false,
        read1: false, read2: false, request1: false, request2: false,
        writes: [], mark: maskBit(setMask, index) === 1,
        clear: value === 1 && maskBit(after, index) === 0,
      };
    });
  } else if (type === "ifu") {
    base.data = {
      pc: mark(num("fetch_pc")), occupancy: mark(num("occupancy")),
      pendingValid: mark(bit("pend_valid")), pendingPc: mark(num("pend_addr")),
      skidValid: mark(bit("skid_valid")), skidPc: mark(num("skid_addr")),
      holdValid: mark(bit("inst_valid")), holdBits: mark(num("inst_bits")),
      returnToHold: null, returnToSkid: null, skidToHold: null,
    };
    base.frame = { ...frame, redirectValid: mark(bit("redirect_valid")),
      redirectPc: mark(num("redirect_pc")) };
    base.before = { pc: previous === null ? null : numAt("fetch_pc", previous) };
  } else if (type === "dispatch") {
    base.data = {
      hazard: mark(bit("score_hazard")), blocked: mark(bit("blocked")),
      targetReady: mark(bit("target_ready")),
    };
    base.frame = { ...frame, instBits: mark(num("inst_bits")), instValid: mark(bit("inst_valid")),
      dispatchFire: mark(bit("dispatch_fire")) };
    base.outlets = ["alu", "bru", "mlu", "dvu", "csr", "lsu"].map(unit => ({
      unit, valid: mark(bit(`${unit}_valid`)),
    }));
  } else if (type === "decode" && multi) {
    const word = mark(num("inst"));
    base.data = { word, ...decodeRiscvWord(word) };
  } else if (type === "alu" && multi) {
    base.frame = { ...frame, rs1Data: mark(num("alu_a")), rs2Data: mark(num("alu_b")) };
    base.data = { operation: multiAluOperations[mark(num("alu_op"))] ?? "—", result: mark(num("alu_result")) };
  } else if (type === "mlu" && multi) {
    // Keep the low 64 bits as hex: a 66-bit product exceeds Number precision.
    const product = readAt("prod", cycle)?.padStart(16, "0");
    base.data = {
      a: mark(num("mul_a")), b: mark(num("mul_b")), op: mark(num("mul_op")),
      low: mark(product ? parseInt(product.slice(-8), 16) : null),
      high: mark(product ? parseInt(product.slice(-16, -8), 16) : null), result: mark(num("mul_result"))
    };
  } else if (type === "alu") {
    base.data = {
      validQ: mark(bit("valid_q")), result: mark(num("result")),
      wbValid: mark(bit("wb_valid")),
    };
    base.frame = { ...frame, rs1Data: mark(num("rs1")), rs2Data: mark(num("rs2")) };
  } else if (type === "bru") {
    base.data = {
      validQ: mark(bit("valid_q")), taken: mark(bit("taken")),
      target: mark(num(wide ? "taken_target" : "target_q")), pc: mark(num("pc_q")), predicted: wide ? mark(bit("fwd_q")) : null,
    };
    base.frame = { ...frame, rs1Data: mark(num("rs1")), rs2Data: mark(num("rs2")),
      redirectValid: mark(bit("redirect_valid")), redirectPc: mark(num("redirect_pc")) };
  } else if (type === "mlu") {
    const output = wide && !trace.has(node.tracePath + ".result_q") ? "result" : "result_q";
    base.data = {
      validQ: mark(bit("valid_q")), valid2Q: mark(bit("valid2_q")),
      result: mark(num("result")), resultQ: mark(num(output)), output,
      inFlight: mark(bit("mlu_in_flight")), wbValid: mark(bit("wb_valid")),
    };
    base.before = { resultQ: previous === null ? null : numAt(output, previous) };
  } else if (type === "dvu") {
    base.data = {
      validQ: mark(bit(multi ? "done" : "valid_q")), busy: mark(bit("busy")),
      count: mark(num("cnt")), divisor: mark(num("div_b")),
      wbValid: mark(bit(multi ? "done" : "wb_valid")), quotient: mark(num("quot")),
      remainder: mark(num("rem")),
    };
    base.before = {
      quotient: previous === null ? null : numAt("quot", previous),
      remainder: previous === null ? null : numAt("rem", previous),
    };
  } else if (type === "csr") {
    const split64 = (name, at) => {
      const raw = readAt(name, at);
      if (raw === null) return [null, null];
      const padded = String(raw).padStart(16, "0");
      return [parseInt(padded.slice(-8), 16), parseInt(padded.slice(0, 8), 16)];
    };
    const validQ = multi
      ? Number(trace.int("top.u_core.state", cycle) === 2 && trace.bit("top.u_core.is_csr", cycle))
      : mark(bit("valid_q"));
    const address = mark(num(multi ? "csr_addr" : "addr_q"));
    const writeFire = mark(bit(multi ? "csr_wen" : "csr_wr"));
    const trap = multi && bit("trap_valid") === 1;
    const mret = multi && bit("mret") === 1;
    base.data = {
      validQ, address, writeFire, writeValue: mark(num(multi ? "csr_wdata" : "wrval")),
      readValue: mark(num(multi ? "csr_rdata" : "rdval")),
    };
    base.cells = CSR_CELLS.map(([name, csrAddress, signal, width]) => {
      let value = null, old = null;
      if (width === "lo" || width === "hi") {
        const [lo, hi] = split64(signal, cycle);
        const [oldLo, oldHi] = previous === null ? [null, null] : split64(signal, previous);
        value = width === "lo" ? lo : hi;
        old = width === "lo" ? oldLo : oldHi;
      } else {
        const source = multi && name === "mie" ? "mie_val" : signal;
        value = num(source);
        old = previous === null ? null : numAt(source, previous);
      }
      if (value !== null) sampled += 1;
      return {
        name, address: csrAddress, value, previous: old,
        changed: changed(value, old),
        read: validQ === 1 && address === csrAddress,
        write: trap ? (["mepc", "mcause", "mtval"].includes(name) || (name === "mstatus" && bit("trap_halt") === 0))
          : mret ? name === "mstatus" : writeFire === 1 && address === csrAddress && !(multi && name === "mip"),
        pending: trap ? num("trap_" + name) : mret ? null : base.data.writeValue,
      };
    });
  } else if (type === "lsu") {
    const state = mark(num("state"));
    const oldState = previous === null ? null : numAt("state", previous);
    base.data = {
      stateName: state === null ? null : LSU_STATES[state] ?? null,
      address: mark(num("addr")), wbValid: mark(bit("wb_valid")),
      loadData: mark(num("load_data")), ext: mark(num("ext_q")),
    };
    base.state = base.data.stateName;
    base.previousState = oldState === null ? null : LSU_STATES[oldState] ?? null;
    base.frame = {
      ...frame, dbusValid: mark(bit("dbus_valid")), dbusReady: mark(bit("dbus_ready")),
      lsuBlock: mark(trace.has("top.u_core.u_dispatch.lsu_block")
        ? trace.value("top.u_core.u_dispatch.lsu_block", cycle) === "1" ? 1 : 0 : null),
    };
  } else if (type === "fault") {
    base.data = {
      anyFault: mark(bit("any_fault")), pending: mark(bit("pending_q")),
      trapValid: mark(bit("trap_valid")), drained: mark(bit("drained")),
      scoreIdle: mark(bit("score_idle")), lsuIdle: mark(bit("lsu_idle")),
      bruIdle: mark(bit("bru_idle")),
      mepc: mark(num("mepc_q")), mcause: mark(num("mcause_q")),
      mtval: mark(num("mtval_q")),
    };
  }

  if ((wide || node.architecture==="single-issue") && (type==="alu" || type==="bru")) {
    const op=num("op_q");
    // Both wide RTL revisions define these encodings in rtl/core/ops.vh.
    const fallback = wide ? (type === "alu" ? multiAluOperations : wideBranchOperations) : [];
    base.data.operation=op==null ? "—" : trace.enums?.[type.toUpperCase()+"_OP"]?.[op] ?? fallback[op] ?? String(op);
  }
  // These diagrams can show their wiring before the first known operand arrives.
  base.observed = sampled > 0 || ((wide || node.architecture==="single-issue") && hasSampleColumn) || (multi && hasSampleColumn && ["decode", "alu", "mlu", "dvu"].includes(type));
  return base.observed ? base : null;
}

// renderCompactInternals draws an 11-unit cycle stamp and one uniformly
// scaled diagram. Geometry already includes the shell and terminal inset.
const MIN_SCREEN_FONT = 9.5;
const STAMP_FONT = 11;

function readableZoom(holder, scale) {
  const face = holder.querySelector(".decode-detail-face") ?? holder.firstElementChild;
  const diagram = face.querySelector(":scope > g:last-child");
  const transforms = diagram.transform.baseVal;
  const diagramScale = transforms.getItem(transforms.numberOfItems - 1).matrix.d;
  let smallest = STAMP_FONT;
  for (const text of diagram.querySelectorAll("text")) {
    // The renderer sets SVG font-size directly, except for CSS-sized read ports.
    const size = Number(text.getAttribute("font-size")) || parseFloat(getComputedStyle(text).fontSize);
    smallest = Math.min(smallest, size * diagramScale);
  }
  return MIN_SCREEN_FONT / (scale * smallest);
}

/**
 * Draws the compact internal view inside each module when it is large enough.
 * The decorative symbol interior is hidden for that module (the shell and the
 * outline stay), exactly like the whole-core lab's live-interior treatment.
 */
export class ModuleState {
  constructor(graph) {
    this.graph = graph;
    this.built = new Map();
    this.hidden = new Set();
    this.cycle = null;
  }

  holder(id) {
    const elements = this.graph.nodeEls?.get(id);
    if (!elements) return null;
    if (!elements.internals) {
      const art = elements.node.sampleSummary ? elements.g : elements.g.querySelector(".module-art") || elements.g;
      elements.internals = document.createElementNS("http://www.w3.org/2000/svg", "g");
      elements.internals.setAttribute("class", "module-internals");
      if (!elements.node.sampleSummary && elements.geometry?.interiorTransform) {
        elements.internals.setAttribute("transform", elements.geometry.interiorTransform);
      }
      elements.internals.style.display = "none";
      art.appendChild(elements.internals);
    }
    return elements.internals;
  }

  ensure(id, model, orientation = 0) {
    const holder = this.holder(id);
    if (!holder) return null;
    const cached = this.built.get(id);
    if (holder.firstChild && cached?.trace === this.graph.trace && cached.cycle === model.cycle && cached.orientation === orientation) return holder;
    this.paint(holder, model, orientation);
    this.built.set(id, { trace: this.graph.trace, cycle: model.cycle, orientation });
    return holder;
  }

  paint(holder, model, orientation = 0) {
    if (model.summary) {
      holder.replaceChildren();
      const {w,h,title,cycle,summary} = model;
      const attrs = {x:w/2,"text-anchor":"middle","dominant-baseline":"central"};
      draw(holder,"text",{...attrs,y:h*.26,class:"summary-title"},title);
      draw(holder,"text",{...attrs,y:h*.51,class:"summary-cycle"},"T"+(this.graph.trace?.displayCycle(cycle) ?? cycle));
      draw(holder,"text",{...attrs,y:h*.75,class:"summary-value"},summary);
      return;
    }
    const diagramText = this.graph.session?.architecture.diagramText;
    holder.innerHTML = renderCompactInternals(diagramText ? {...model,diagramText} : model, { orientation, standalone: holder.hasAttribute("data-reader-diagram") });
    if (model.id === "regfile" && !model.lanes) this.appendReadPorts(holder, model);
  }

  /**
   * The compact Regfile grid shows stored cells only. An operand such as
   * auipc's PC does not come from a cell; it arrives through the read port's
   * constant/set path (`rs1_set_q`/`rs1_value_q`). Two small rows under the
   * grid name that source, so a reader never has to wonder why rs1 is
   * 0x8000_0000 while every cell still reads 0.
   */
  appendReadPorts(holder, model) {
    const glyph = holder.querySelector(".arch-internal-glyph");
    const inner = glyph?.querySelector("g");
    if (!inner || !model.ports?.length) return;
    const group = document.createElementNS("http://www.w3.org/2000/svg", "g");
    group.setAttribute("class", "internal-read-ports");
    model.ports.forEach((port, index) => {
      const y = 258 + index * 15;
      const name = document.createElementNS("http://www.w3.org/2000/svg", "text");
      name.setAttribute("x", "9"); name.setAttribute("y", String(y));
      name.setAttribute("class", "name"); name.textContent = port.name;
      const source = document.createElementNS("http://www.w3.org/2000/svg", "text");
      source.setAttribute("x", "42"); source.setAttribute("y", String(y));
      source.setAttribute("class", `source${port.constant === 1 ? " const" : ""}`);
      source.textContent = port.constant === 1 ? "const"
        : port.index == null ? "—" : `${registerAliases[port.index]} (x${port.index})`;
      const value = document.createElementNS("http://www.w3.org/2000/svg", "text");
      value.setAttribute("x", "411"); value.setAttribute("y", String(y));
      value.setAttribute("text-anchor", "end"); value.setAttribute("class", "value");
      value.textContent = formatWord(port.value);
      group.append(name, source, value);
    });
    inner.appendChild(group);
  }

  sync() {
    const graph = this.graph;
    if (!graph.trace || graph.criticalMode || !graph.nodeEls?.size) {
      this.hideAll();
      return;
    }
    this.cycle = graph.cycle;
    this.place();
  }

  place() {
    const graph = this.graph;
    const k = Math.max(0.05, graph.view?.k || 1);
    const critical = !!graph.criticalMode || !!(graph.session?.timing?.active && graph.session.timing.profile.timingDecision);
    const measure = [];
    const pending = [];
    for (const [id, elements] of graph.nodeEls || []) {
      const { node, geometry } = elements;
      const type = internalType(node);
      if (!type && !node.sampleSummary) continue;
      const gated = type && !node.sampleSummary && (node.architecture === "multi-cycle" || graph.session?.architecture.compactReader);
      const scale = geometry?.interiorScale ?? 1;
      let visible = !critical;
      if (gated) {
        // Even the fixed stamp must be legible before sampling or creating any SVG.
        visible &&= k * scale * STAMP_FONT >= MIN_SCREEN_FONT;
      } else {
        const body = graph.body(id);
        const selected = node.architecture === "multi-cycle" &&
          graph.selected?.kind === "node" && graph.selected.id === id;
        visible &&= selected || (k >= 0.5 && body && body.w*k >= 260 && body.h*k >= 180);
      }
      let cached = this.built.get(id);
      if (visible) {
        const orientation = geometry?.orientation || 0;
        if (!elements.internals?.firstChild || cached?.trace !== graph.trace || cached.cycle !== graph.cycle || cached.orientation !== orientation) {
          const model = buildInternalModel(graph.model, graph.trace, id, graph.cycle);
          visible = !!model;
          if (model) {
            const holder = this.ensure(id, model, orientation);
            cached = this.built.get(id);
            if (gated) measure.push({ holder, scale, cached });
          }
        }
      }
      if (elements.internals) pending.push({ elements, visible, gated, cached });
    }
    // Operand lengths can vary by sample. Batch any CSS reads after all inserts.
    for (const { holder, scale, cached } of measure) cached.readableZoom = readableZoom(holder, scale);
    for (const { elements, visible, gated, cached } of pending) {
      const show = visible && (!gated || k >= cached.readableZoom);
      elements.internals.style.display = show ? "" : "none";
      elements.g.classList.toggle("has-internals", show);
    }
  }

  hideAll() {
    for (const [id, elements] of this.graph.nodeEls || []) {
      if (!elements.internals) continue;
      elements.internals.style.display = "none";
      elements.g.classList.remove("has-internals");
    }
  }
}

const wideBranchOperations = ["JAL","JALR","BEQ","BNE","BLT","BGE","BLTU","BGEU","ECALL","EBREAK","MRET","WFI"];
export const multiAluOperations = ["ADD","SUB","SLT","SLTU","XOR","OR","AND","SLL","SRL","SRA","LUI"];
