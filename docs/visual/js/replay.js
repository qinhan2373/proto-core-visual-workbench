// Single-instruction replay model.
//
// The program view answers "which instruction is where in cycle k". This module
// answers a second question: "what happened to *this* instruction, cycle by
// cycle". It is a projection of data that already exists:
//
//   * the instruction lifecycle (fetch / data / head / dispatch / complete /
//     wb / kill / redirect) from trace.instructions;
//   * the per-cycle action list from Execution (occupancy slots + events);
//   * sampled RTL values of the ports the instruction's modules use;
//   * the handshakes of the edges those modules are connected by.
//
// Two kinds of evidence are kept apart:
//
//   handshake  valid=1 && ready=1 on a real interface, payload verified against
//              this instruction's own address (pc / rs1 / rs2 / rd / wb);
//   data       a sampled value on a real edge that equals the instruction's own
//              word or writeback data (the return bus and the write port have
//              no valid/ready pair in this RTL, so they are not handshakes).
//
// A value that does not match belongs to a neighbouring instruction and is
// dropped, not guessed. A stalled handshake stays a wait with no arrival.
// Several steps in one cycle are concurrent hardware activity; their order in
// the strip is a reading order, not extra clock edges.

import { formatValue } from "./data.js?v=5e832a8284d1e9ce";
import { handshakeState } from "./dataflow.js?v=5e832a8284d1e9ce";

const CORE = "top.u_core";
const IFU = `${CORE}.u_ifu`;
const DISPATCH = `${CORE}.u_dispatch`;
const REGFILE = `${CORE}.u_regfile`;
const SCOREBOARD = `${CORE}.u_scoreboard`;
const UNITS = {
  alu: `${CORE}.u_alu`, bru: `${CORE}.u_bru`, mlu: `${CORE}.u_mlu`,
  dvu: `${CORE}.u_dvu`, lsu: `${CORE}.u_lsu`, csr: `${CORE}.u_csr`,
};
const ROUTER = "top.u_ibus_router";
const UNIT_LABEL = { alu: "ALU", bru: "BRU", mlu: "MLU", dvu: "DVU", lsu: "LSU", csr: "CSR" };

const STEP_ORDER = {
  fetch: 10, "fetch-return": 20, "ifu-hold": 25, "ifu-skid": 26,
  "dispatch-wait": 30, stall: 32, dispatch: 40, "score-mark": 45,
  exec: 50, evidence: 58, wb: 60, "score-clear": 62, complete: 70,
  redirect: 80, trap: 82, kill: 84, undef: 85, "fetch-drop": 86, halt: 90,
};

const nonEmpty = value => value !== null && value !== undefined;
const shortModule = id => String(id || "").split(".").pop().replace(/^u_/, "");
const linkKey = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);

/** Exact RV32 field decode. Used for operands and register names only. */
export function decodeFields(hex) {
  const word = parseInt(String(hex || ""), 16);
  if (!/^[\da-f]{1,8}$/i.test(String(hex).replace(/^0x/i,""))) return null;
  const opcode = word & 0x7f;
  const rd = (word >>> 7) & 0x1f;
  const funct3 = (word >>> 12) & 0x07;
  const rs1 = (word >>> 15) & 0x1f;
  const rs2 = (word >>> 20) & 0x1f;
  const sign = (value, bits) => (value & (1 << (bits - 1)) ? value - (1 << bits) : value);
  const immI = sign(word >>> 20, 12);
  const immS = sign(((word >>> 25) << 5) | ((word >>> 7) & 0x1f), 12);
  const immB = sign((((word >>> 31) & 1) << 12) | (((word >>> 7) & 1) << 11) |
    (((word >>> 25) & 0x3f) << 5) | (((word >>> 8) & 0xf) << 1), 13);
  const immU = (word & 0xfffff000) >>> 0;
  const immJ = sign((((word >>> 31) & 1) << 20) | (((word >>> 12) & 0xff) << 12) |
    (((word >>> 20) & 1) << 11) | (((word >>> 21) & 0x3ff) << 1), 21);
  let format = "?", imm = null;
  switch (opcode) {
    case 0x33: case 0x3b: format = "R"; break;
    case 0x13: case 0x1b: format = "I"; imm = funct3 === 1 || funct3 === 5 ? rs2 : immI; break;
    case 0x03: case 0x67: format = "I"; imm = immI; break;
    case 0x23: format = "S"; imm = immS; break;
    case 0x63: format = "B"; imm = immB; break;
    case 0x37: case 0x17: format = "U"; imm = immU; break;
    case 0x6f: format = "J"; imm = immJ; break;
    case 0x73: format = "I"; break;
    default: break;
  }
  const csr = opcode === 0x73, csrRegister = csr && [1,2,3].includes(funct3);
  const usesRs2 = ["R","S","B"].includes(format);
  const usesRs1 = usesRs2 || (format === "I" && (!csr || csrRegister)) || (opcode === 0x0f && funct3 === 2);
  const writesRd = ["I","R","U","J"].includes(format) && (!csr || csrRegister || [5,6,7].includes(funct3));
  return { opcode, rd, rs1, rs2, funct3, format, imm, usesRs1, usesRs2, writesRd };
}

export class Replay {
  constructor(model, trace, execution) {
    this.model = model;
    this.trace = trace;
    this.execution = execution;
    this.cache = new Map();
    this.edges = new Map();
    for (const edge of model.edges || []) this.edges.set(`${edge.from}->${edge.to}`, edge);
  }

  record(id) { return this.trace?.instructions?.[id] || null; }

  edge(from, to) { return this.edges.get(`${from}->${to}`) || null; }

  instructions() {
    return (this.trace?.instructions || []).map(record => ({
      id: record.id, asm: record.asm || "(no code)", unit: record.unit, pc: record.pc,
      killed: nonEmpty(record.killed) && !record.retired, retired: !!record.retired,
    }));
  }

  /** Real cycles from the fetch request to the last cycle the instruction exists. */
  range(record) {
    const start = [record.fetch, record.data, record.head].filter(nonEmpty).sort((a, b) => a - b)[0];
    // `complete` is the unit's last cycle; a trap lands one cycle later, so the
    // range must also cover any cycle that still holds an action for this
    // instruction. That is read from occupancy / events, not guessed.
    const end = Math.max(
      ...[record.killed, record.wb?.cycle, record.complete, record.redirect?.cycle, record.head]
        .filter(nonEmpty),
      this.lastHeld(record.id),
    );
    if (!nonEmpty(start) || !Number.isFinite(end) || end < start) return null;
    return { start, end, total: end - start + 1 };
  }

  /** Highest cycle in which occupancy or an event still names this instruction. */
  lastHeld(id) {
    let last = -1;
    for (const columns of Object.values(this.trace.occupancy || {})) {
      for (let cycle = columns.length - 1; cycle > last; cycle -= 1) {
        if ((columns[cycle] || []).some(entry => entry.inst === id)) { last = cycle; break; }
      }
    }
    for (const event of this.trace.events || []) {
      if (event.inst === id && event.cycle > last) last = event.cycle;
    }
    // A trap is a cycle-level event attributed by mepc; the action list already
    // resolved the owner, so the last action cycle is authoritative here.
    const actionCycle = this.execution?.lastCycleOf?.(id) ?? -1;
    if (actionCycle > last) last = actionCycle;
    return last;
  }

  build(id) {
    const record = this.record(id);
    if (!record) return null;
    if (this.cache.has(id)) return this.cache.get(id);
    const span = this.range(record);
    if (!span) return null;
    const fields = decodeFields(record.inst);
    const cycles = [];
    for (let cycle = span.start; cycle <= span.end; cycle += 1) {
      cycles.push(this.cycleOf(record, fields, cycle, cycles.length + 1));
    }
    const model = {
      inst: record.id, record, fields, ...span, cycles,
      unit: record.unit || null,
      unitModule: record.unit ? UNITS[record.unit] : null,
      transfers: cycles.reduce((sum, item) => sum + item.steps.filter(step => step.kind === "evidence" && step.evidence === "handshake").length, 0),
      datas: cycles.reduce((sum, item) => sum + item.steps.filter(step => step.kind === "evidence" && step.evidence === "data").length, 0),
      waits: cycles.reduce((sum, item) => sum + item.steps.filter(step => step.kind === "evidence" && step.evidence === "wait").length, 0),
      levels: cycles.reduce((sum, item) => sum + item.steps.filter(step => step.kind === "level").length, 0),
      steps: cycles.reduce((sum, item) => sum + item.steps.length, 0),
    };
    this.cache.set(id, model);
    return model;
  }

  cycleOf(record, fields, cycle, index) {
    const actions = this.execution?.actionsFor(record.id, cycle) || [];
    const steps = [];
    const ordered = [...actions].sort((a, b) => (STEP_ORDER[a.kind] || 50) - (STEP_ORDER[b.kind] || 50));
    for (const action of ordered) steps.push(...this.stepsForAction(action, record, fields, cycle));
    // The write row already means "the value left the unit and reached the
    // file"; the scoreboard clear and the retirement happen on that same edge,
    // so they are stated there instead of as extra rows.
    let rows = [...steps];
    // The issue row already carries the busy mark; a second "标记 x.." row
    // would be the same dispatch edge.
    if (rows.some(step => step.label === "Issue")) {
      rows = rows.filter(step => step.kind !== "score-mark");
    }
    const writeRow = rows.find(step => step.kind === "wb");
    if (writeRow) {
      const clear = rows.find(step => step.kind === "score-clear");
      const complete = rows.find(step => step.kind === "complete");
      writeRow.detail = [
        writeRow.detail,
        clear ? "scoreboard clear busy" : "",
        complete ? (/retired/.test(complete.label) ? "instruction retired" : "instruction complete") : "",
      ].filter(Boolean).join(" · ");
      rows = rows.filter(step => step !== clear && step !== complete);
    }
    // "waiting at dispatch" supersedes "sitting in the IFU" and the stall
    // reason supersedes the plain head state; one row per real situation.
    if (rows.some(step => step.kind === "stall")) rows = rows.filter(step => step.kind !== "dispatch-wait");
    if (rows.some(step => step.kind === "dispatch-wait" || step.kind === "stall")) {
      rows = rows.filter(step => step.kind !== "ifu-hold" && step.kind !== "ifu-skid");
    }
    steps.length = 0;
    steps.push(...rows);
    steps.sort((a, b) => (STEP_ORDER[a.kind] || 55) - (STEP_ORDER[b.kind] || 55));
    for (const [n, step] of steps.entries()) {
      step.index = n;
      step.id = `${record.id}:${cycle}:${n}`;
      step.cycle = cycle;
      step.count = steps.length;
    }
    const kinds = new Set(actions.map(item => item.kind));
    return {
      index, cycle, steps,
      phase: phaseOf(kinds, actions),
      actionCount: actions.length,
      state: this.stateAt(record, cycle, kinds),
    };
  }

  // --- evidence -------------------------------------------------------------

  /**
   * One step per recorded action, with its own evidence folded in. Merging is
   * describing concurrent facts in one row, not serialising them: the fetch
   * request and its bus handshake are the same event, so they are one step.
   */
  stepsForAction(action, record, fields, cycle) {
    const base = {
      kind: action.kind, short: action.short, label: action.label, detail: action.detail || "",
      module: action.module || null, target: action.targetModule || null,
      values: action.values || [], reasons: action.reasons || [],
    };
    switch (action.kind) {
      case "fetch": {
        const hit = this.requestEvidence(record, cycle);
        if (!hit) return [{ ...base, label: "Fetch Request", detail: `IFU request ${record.pc}` }];
        return [{
          kind: "fetch", short: "F", label: "Fetch Request",
          detail: "IFU → I-Bus Router · ibus_fire; address matches this PC",
          from: hit.from, to: hit.to, module: hit.from, target: hit.to,
          linkId: hit.linkId, handshake: hit.handshake,
          evidence: "handshake", animatable: true, values: hit.values, reasons: [],
        }];
      }
      case "stall": {
        const wait = this.waitEvidence(cycle);
        if (!wait) return [base];
        return [{
          ...base, label: "Stall",
          detail: `${base.detail} · Dispatch did not accept this cycle (inst_ready=0)`,
          from: wait.from, to: wait.to, module: wait.from, target: wait.to,
          linkId: wait.linkId, evidence: "wait", stalled: true, animatable: false, values: wait.values,
        }];
      }
      case "score-mark": {
        const mark = this.markEvidence(record, fields, cycle);
        if (!mark) return [base];
        return [{
          ...base,
          label: `Mark x${parseInt(mark.values[0].value, 16)} busy`,
          detail: "score_mark_addr matches this rd",
          from: mark.from, to: mark.to, module: mark.from, target: mark.to,
          linkId: mark.linkId, evidence: "handshake", values: mark.values,
        }];
      }
      case "fetch-return": {
        const hit = this.responseEvidence(record, cycle);
        if (!hit) return [base];
        return [{
          kind: "fetch-return", short: "FR", label: "Fetch Return",
          detail: "I-Bus Router → IFU · returned word matches this instruction; no valid/ready pair on this path",
          from: hit.from, to: hit.to, module: hit.from, target: hit.to,
          linkId: hit.linkId, evidence: "data", animatable: true, dir: -1, values: hit.values, reasons: [],
        }];
      }
      case "dispatch": {
        const handoff = this.handoffEvidence(record, cycle);
        const command = this.commandEvidence(record, fields, cycle);
        const reads = this.readEvidence(fields, cycle);
        const mark = this.markEvidence(record, fields, cycle);
        const out = [];
        if (handoff) {
          out.push({
            kind: "dispatch", short: "D", label: "Output Dispatch",
            detail: "IFU → Dispatch · inst_addr matches this PC",
            from: handoff.from, to: handoff.to, module: handoff.from, target: handoff.to,
            linkId: handoff.linkId, evidence: "handshake", animatable: true, values: handoff.values,
          });
        } else {
          out.push({ ...base, label: "Output Dispatch" });
        }
        // One "issue" row carries the command, both operand reads and the busy
        // mark: in hardware they are the same dispatch edge in one cycle.
        const values = [...(command?.values || [])];
        const links = [command?.linkId];
        for (const read of reads) {
          for (const item of read.values) if (!values.some(value => value.name === item.name)) values.push(item);
          links.push(read.linkId);
        }
        if (mark) {
          for (const item of mark.values) if (!values.some(value => value.name === item.name)) values.push(item);
          links.push(mark.linkId);
        }
        const clean = links.filter(Boolean);
        if (values.length) {
          out.push({
            kind: "evidence", short: "⇢", label: "Issue",
            detail: [command ? "command" : "", reads.length ? "read addr" : "", mark ? "busy mark" : ""]
              .filter(Boolean).join(" / ") + " all match this instruction",
            from: command?.from || DISPATCH, to: command?.to || base.target,
            module: command?.from || DISPATCH, target: command?.to || base.target,
            linkId: clean[0] || null, links: [...new Set(clean)],
            evidence: "handshake", animatable: clean.length > 0, values,
          });
        }
        return out;
      }
      case "wb": {
        const write = this.writeEvidence(record, cycle);
        const addr = record.wb?.addr;
        const port = /^wb[01]$/.test(record.wb?.port || "") ? record.wb.port : "wb0";
        return [{
          ...base,
          label: addr !== undefined && addr !== null ? `WB x${addr}` : base.label,
          detail: write ? `Regfile write-port sample: ${port}_valid / addr / data match this writeback` : base.detail,
          from: write?.from || base.module, to: write?.to || `${CORE}.u_regfile`,
          module: write?.from || base.module, target: write?.to || `${CORE}.u_regfile`,
          linkId: write?.linkId || null, evidence: write ? "data" : null,
          animatable: !!write, values: write?.values || base.values,
          ...(write?.fields?.length ? { fields: write.fields } : {}),
        }];
      }
      case "exec": {
        // Unit levels (DVU count/quot/rem, LSU state) belong to this step. A
        // separate "level" row would just repeat the same cycle.
        const level = this.levelAt(record, cycle);
        const values = [...base.values];
        for (const item of level?.values || []) {
          if (!values.some(value => value.name === item.name)) values.push(item);
        }
        const operand = this.operandEvidence(record, fields, cycle);
        return [{
          ...base, values,
          label: operand ? `Regfile → ${UNIT_LABEL[record.unit] || record.unit.toUpperCase()}` : base.label,
          ...(operand ? {
            from: operand.from, to: operand.to, module: operand.from, target: operand.to,
            linkId: operand.linkId, evidence: "data", animatable: true, ports: operand.values,
            values: [...operand.values, ...values.filter(value => !operand.values.some(item => item.name === value.name))],
          } : {}),
          detail: [
            level?.values?.length ? "unit level sample included" : "",
            operand ? "Regfile → unit operand path matches this cycle input" : "",
          ].filter(Boolean).join(" · ") || base.detail,
        }];
      }
      case "complete":
        // The completion cycle repeats the unit snapshot already shown by the
        // exec step; the row states the retirement, not the values again.
        return [{ ...base, values: [] }];
      default:
        return [base];
    }
  }

  /** IFU bus request: the address on the firing handshake is this PC. */
  requestEvidence(record, cycle) {
    const edge = this.edge(IFU, ROUTER);
    if (!edge) return null;
    const handshake = edge.handshakes.find(item => item.name === "top.ibus");
    if (!handshake) return null;
    const state = handshakeState(this.model, this.trace, handshake, cycle);
    if (state.state !== "fired") return null;
    const port = this.portValue(edge, "ibus_addr", cycle);
    if (!port || parseInt(port.value, 16) !== parseInt(record.pc, 16)) return null;
    return this.handshakeStep({
      linkId: linkKey(IFU, ROUTER), from: IFU, to: ROUTER, name: "top.ibus",
      ports: [port, this.portValue(edge, "ibus_valid", cycle)].filter(Boolean),
      label: "Fetch Request", note: "ibus_fire; address matches this PC",
    });
  }

  /** Instruction word returning from the bus; the value is the instruction. */
  responseEvidence(record, cycle) {
    const edge = this.edge(ROUTER, IFU);
    if (!edge) return null;
    const data = this.portValue(edge, "ibus_rdata", cycle);
    if (!data) return null;
    const word = parseInt(String(record.inst || ""), 16);
    if (!Number.isFinite(word) || (parseInt(data.value, 16) >>> 0) !== (word >>> 0)) return null;
    return this.dataStep({
      linkId: linkKey(IFU, ROUTER), from: ROUTER, to: IFU,
      ports: [data], label: "Fetch Return", note: "returned word matches this instruction; no valid/ready pair",
    });
  }

  /** IFU → dispatch: inst_addr on the firing handshake is this PC. */
  handoffEvidence(record, cycle) {
    const edge = this.edge(IFU, DISPATCH);
    if (!edge) return null;
    const handshake = edge.handshakes.find(item => item.name === "top.u_core.inst");
    if (!handshake) return null;
    const state = handshakeState(this.model, this.trace, handshake, cycle);
    if (state.state !== "fired") return null;
    const addr = this.portValue(edge, "inst_addr", cycle);
    if (!addr || parseInt(addr.value, 16) !== parseInt(record.pc, 16)) return null;
    return this.handshakeStep({
      linkId: linkKey(IFU, DISPATCH), from: IFU, to: DISPATCH, name: "top.u_core.inst",
      ports: [addr, this.portValue(edge, "inst_bits", cycle)].filter(Boolean),
      label: "Deliver Inst", note: "inst_addr matches this PC",
    });
  }

  /** Dispatch → unit command; rd on the edge must be this instruction's rd. */
  commandEvidence(record, fields, cycle) {
    const module = record.unit ? UNITS[record.unit] : null;
    if (!module || !fields) return null;
    const edge = this.edge(DISPATCH, module);
    if (!edge) return null;
    const handshake = edge.handshakes[0];
    if (!handshake) return null;
    const state = handshakeState(this.model, this.trace, handshake, cycle);
    if (state.state !== "fired") return null;
    const prefix = record.unit === "lsu" ? "lsu" : record.unit === "csr" ? "csr" : record.unit;
    const names = fields.writesRd && fields.rd !== 0 ? [`${prefix}_rd`, `${prefix}_op`] : [`${prefix}_op`, `${prefix}_valid`];
    const ports = names.map(name => this.portValue(edge, name, cycle)).filter(Boolean);
    const rd = ports.find(port => /_rd$/.test(port.name));
    if (rd && parseInt(rd.value, 16) !== fields.rd) return null;
    return this.handshakeStep({
      linkId: linkKey(DISPATCH, module), from: DISPATCH, to: module, name: handshake.name,
      ports, label: `${record.unit.toUpperCase()} Dispatch`, note: "sampled dispatch command",
    });
  }

  /** Dispatch → regfile operand read addresses; rs1 / rs2 must match. */
  readEvidence(fields, cycle) {
    if (!fields) return [];
    const edge = this.edge(DISPATCH, REGFILE);
    if (!edge) return [];
    const out = [];
    for (const [name, handshakeName, want] of [["rf_rs1_read_addr", "top.u_core.rf_rs1_read", fields.rs1],
      ["rf_rs2_read_addr", "top.u_core.rf_rs2_read", fields.rs2]]) {
      if (!(name === "rf_rs1_read_addr" ? fields.usesRs1 : fields.usesRs2)) continue;
      const handshake = edge.handshakes.find(item => item.name === handshakeName);
      if (!handshake) continue;
      if (handshakeState(this.model, this.trace, handshake, cycle).state !== "fired") continue;
      const port = this.portValue(edge, name, cycle);
      if (!port || parseInt(port.value, 16) !== want) continue;
      out.push(this.handshakeStep({
        linkId: linkKey(DISPATCH, REGFILE), from: DISPATCH, to: REGFILE, name: handshakeName,
        ports: [port], label: `${name.includes("rs1") ? "Read rs1" : "Read rs2"} x${want}`,
        note: "read address matches this operand",
      }));
    }
    return out;
  }

  /** Dispatch → scoreboard busy mark for this instruction's rd. */
  markEvidence(record, fields, cycle) {
    const edge = this.edge(DISPATCH, SCOREBOARD);
    if (!edge || !fields?.writesRd || !fields.rd) return null;
    const handshake = edge.handshakes.find(item => item.name === "top.u_core.score_mark");
    if (!handshake) return null;
    if (handshakeState(this.model, this.trace, handshake, cycle).state !== "fired") return null;
    const port = this.portValue(edge, "score_mark_addr", cycle);
    if (!port || parseInt(port.value, 16) !== fields.rd) return null;
    return this.handshakeStep({
      linkId: linkKey(DISPATCH, SCOREBOARD), from: DISPATCH, to: SCOREBOARD, name: "top.u_core.score_mark",
      ports: [port], label: `Mark x${fields.rd} busy`, note: "score_mark_addr matches this rd",
    });
  }

  /** Write port sample: address and data must equal the recorded writeback. */
  writeEvidence(record, cycle) {
    if (!record.wb || cycle !== record.wb.cycle) return null;
    // A unit may write through wb0 or wb1 (LSU uses the second port). The record
    // names the port, so both are read from their own sampled signals.
    const port = /^wb[01]$/.test(record.wb.port || "") ? record.wb.port : "wb0";
    const snapshot = ["valid", "addr", "data"]
      .map(field => this.signal(REGFILE, `${port}_${field}`, cycle))
      .filter(Boolean)
      .map(item => ({ ...item, label: `${item.name} [${item.width}] = ${item.label}` }));
    const valid = snapshot.find(item => item.name === `${port}_valid`);
    const addr = snapshot.find(item => item.name === `${port}_addr`);
    const data = snapshot.find(item => item.name === `${port}_data`);
    if (!addr || !data) return null;
    if (parseInt(addr.value, 16) !== record.wb.addr) return null;
    if ((parseInt(data.raw, 16) >>> 0) !== (parseInt(record.wb.data, 16) >>> 0)) return null;
    const module = record.unit ? UNITS[record.unit] : null;
    const edge = module ? this.edge(module, REGFILE) : null;
    return this.dataStep({
      linkId: module ? linkKey(module, REGFILE) : linkKey(REGFILE, REGFILE),
      from: module, to: REGFILE,
      ports: [valid, addr, data].filter(Boolean),
      fields: this.writeFields(record, cycle, port, valid, addr, data),
      label: `WB x${record.wb.addr}`,
      note: `Regfile write-port sample; ${port}_valid/addr/data match this writeback`,
      edge,
    });
  }

  /**
   * Field-level detail for the write wire. The macro chip shows the payload
   * value and stops there; an expanded wire has room for the destination
   * register and for the cell the write actually lands in.
   *
   * Sampling convention: cycle k is settled after posedge k. The write port
   * carries the value during cycle k, so regs[rd] changes at cycle k+1. That
   * next-cycle cell is only attached when its sampled value equals the write
   * data — otherwise the register row is left out instead of guessed.
   */
  writeFields(record, cycle, port, valid, addr, data) {
    const reg = record.wb.addr;
    const fields = [];
    if (valid) {
      fields.push({ name: valid.name, width: valid.width, value: valid.raw, label: valid.raw,
        role: "write enable", kind: "valid" });
    }
    fields.push({ name: addr.name, width: addr.width, value: addr.raw,
      label: `0x${String(addr.raw).padStart(2, "0")} (x${reg})`, role: "destination register", kind: "addr" });
    fields.push({ name: data.name, width: data.width, value: data.raw,
      label: formatValue(data.raw, data.width), role: "write data", kind: "data" });
    const current = this.signal(REGFILE, `regs[${reg}]`, cycle);
    const after = this.signal(REGFILE, `regs[${reg}]`, cycle + 1);
    if (after && (parseInt(after.raw, 16) >>> 0) === (parseInt(data.raw, 16) >>> 0)) {
      fields.push({
        name: `regs[${reg}]`, width: after.width, value: after.raw,
        before: current?.raw ?? null,
        label: `${formatValue(current?.raw ?? null, after.width)} → ${formatValue(after.raw, after.width)}`,
        role: "register", kind: "cell", cycle: cycle + 1, note: "sampled next cycle",
      });
    }
    return fields;
  }

  /** IFU → dispatch hold: valid=1, ready=0, so nothing is delivered. */
  waitEvidence(cycle) {
    const edge = this.edge(DISPATCH, IFU);
    if (!edge) return null;
    const ready = this.portValue(edge, "inst_ready", cycle);
    const handshake = this.edge(IFU, DISPATCH)?.handshakes.find(item => item.name === "top.u_core.inst");
    if (!ready) return null;
    if (parseInt(ready.value, 16) !== 0) return null;
    return this.waitStep({
      linkId: linkKey(IFU, DISPATCH), from: IFU, to: DISPATCH, name: handshake?.name || "top.u_core.inst",
      ports: [ready], label: "Dispatch not ready", note: "inst_ready=0; instruction stays in IFU",
    });
  }

  // --- steps ----------------------------------------------------------------

  handshakeStep({ linkId, from, to, name, ports, label, note }) {
    return {
      kind: "evidence", short: "⇢", evidence: "handshake", label: `${shortModule(from)} → ${shortModule(to)}`,
      detail: `${label} · ${note}`, from, to, module: from, target: to, linkId, handshake: name,
      ports, values: ports.map(port => ({ name: port.name, width: port.width, value: port.value, label: port.label })),
    };
  }

  dataStep({ linkId, from, to, ports, label, note, edge, fields = null }) {
    const values = ports.map(port => ({ name: port.name, width: port.width, value: port.value, label: port.label }));
    void edge;
    return {
      kind: "evidence", short: "⇢", evidence: "data", label: `${shortModule(from)} → ${shortModule(to)}`,
      detail: `${label} · ${note}`, from, to, module: from, target: to, linkId,
      ports, values, ...(fields?.length ? { fields } : {}),
    };
  }

  waitStep({ linkId, from, to, name, ports, label, note }) {
    return {
      kind: "evidence", short: "⏸", evidence: "wait", label: `${shortModule(from)} ⇸ ${shortModule(to)}`,
      detail: `${label} · ${note}`, from, to, module: from, target: to, linkId, handshake: name,
      stalled: true, ports,
      values: ports.map(port => ({ name: port.name, width: port.width, value: port.value, label: port.label })),
    };
  }

  /** One aggregated level step for the unit that holds this instruction. */
  levelAt(record, cycle) {
    const unit = record.unit;
    if (!unit) return null;
    const module = UNITS[unit];
    if (!this.holds(module, record.id, cycle)) return null;
    const names = unit === "dvu" ? ["busy", "cnt", "quot", "rem"] : unit === "lsu" ? ["state", "addr", "load_data"] : ["rs1", "rs2", "result"];
    const values = names.map(name => this.signal(module, name, cycle)).filter(Boolean)
      .map(item => ({ name: item.name, width: item.width, value: item.value, label: `${item.name} = ${item.label}` }));
    if (!values.length) return null;
    return {
      kind: "level", short: "lv", label: `${shortModule(module)} cycle state`,
      detail: "Unit level / register sample, not a handshake; this unit is held by this instruction",
      module, values,
    };
  }

  holds(module, id, cycle) {
    const rows = this.trace.occupancy?.[module]?.[cycle] || [];
    if (!rows.length) return false;
    if (!rows.some(row => row.inst === id)) return false;
    return rows.every(row => row.inst === id);
  }

  /**
   * Operand delivery from the register file to the unit that holds this
   * instruction. There is no valid/ready pair on this path, so it is a sampled
   * level: animate it only when the unit's inputs equal the file's outputs and
   * occupancy proves the instruction is the one being computed.
   */
  operandEvidence(record, fields, cycle) {
    const unit = record.unit;
    if (!unit) return null;
    const module = UNITS[unit];
    if (!this.holds(module, record.id, cycle)) return null;
    // Only the first execution cycle: repeating it for every DVU iteration
    // would animate the same stable operand for 30+ cycles.
    if (record.dispatch !== null && record.dispatch !== undefined && cycle > record.dispatch + 1) return null;
    const edge = this.edge(REGFILE, module);
    if (!edge) return null;
    const ports = [];
    for (const [pin,used] of [["rs1",fields?.usesRs1],["rs2",fields?.usesRs2]]) {
      if (!used) continue;
      const port = this.portValue(edge, "rf_"+pin+"_data", cycle);
      const input = this.signal(module, pin, cycle);
      if (port && input && /^[\da-f]+$/i.test(port.value) && port.value === input.value) ports.push(port);
    }
    if (!ports.length) return null;
    return {
      from: REGFILE, to: module, linkId: linkKey(REGFILE, module),
      values: ports.map(port => ({ name: port.name, width: port.width, value: port.value, label: port.label })),
    };
  }

  /** Sampled value of one port of one edge, formatted for display. */
  portValue(edge, portName, cycle) {
    const signal = (edge?.signals || []).find(item => item.src_port === portName);
    if (!signal) return null;
    const net = this.model.nets?.[signal.net];
    const path = this.model.netPath(this.trace, signal.net);
    if (!path) return null;
    const raw = this.trace.value(path, cycle);
    if (raw === null || String(raw).includes("x")) return null;
    const width = net?.width || this.trace.width(path) || 1;
    return { name: portName, port: signal.dst_port || portName, width, raw, value: raw,
      label: `${portName} [${width}] = ${formatValue(raw, width)}` };
  }

  signal(module, name, cycle) {
    const path = `${module}.${name}`;
    if (!this.trace.has(path)) return null;
    const raw = this.trace.value(path, cycle);
    if (raw === null || String(raw).includes("x")) return null;
    const width = this.trace.width(path) || 1;
    return { name, width, raw, value: raw, label: formatValue(raw, width) };
  }

  /** Sampled state, with shared blocks marked so they are not over-read. */
  stateAt(record, cycle, kinds) {
    const out = [];
    const unit = record.unit;
    if (unit && this.holds(UNITS[unit], record.id, cycle)) {
      for (const name of unit === "dvu" ? ["valid_q", "rd_q", "busy", "cnt", "quot", "rem"]
        : unit === "lsu" ? ["state", "op_q", "rd_q", "addr", "store_q", "load_data"]
          : ["valid_q", "op_q", "rd_q", "rs1", "rs2", "result", "taken", "target_q"]) {
        const item = this.signal(UNITS[unit], name, cycle);
        if (!item) continue;
        out.push({ ...item, module: UNITS[unit], owned: true });
        if (out.length >= 5) break;
      }
    }
    if (kinds.has("wb") && record.wb) {
      const port = /^wb[01]$/.test(record.wb.port || "") ? record.wb.port : "wb0";
      for (const name of [`${port}_valid`, `${port}_addr`, `${port}_data`]) {
        const item = this.signal(REGFILE, name, cycle);
        if (item) out.push({ ...item, module: REGFILE, owned: true });
      }
    }
    if (kinds.has("dispatch") && !out.length) {
      for (const name of ["dispatch_fire", "decode_rd", "decode_uses_rs1", "decode_uses_rs2"]) {
        const item = this.signal(DISPATCH, name, cycle);
        if (item) out.push({ ...item, module: DISPATCH, owned: true });
      }
    }
    if ((kinds.has("stall") || kinds.has("dispatch-wait")) && !out.length) {
      // The wait conditions are shared wires, so they are marked as such: they
      // explain why this instruction did not move, not what it computed.
      for (const [module, name] of [[DISPATCH, "blocked"], [REGFILE, "wb0_valid"], [SCOREBOARD, "raw_rs1"]]) {
        const item = this.signal(module, name, cycle);
        if (item) out.push({ ...item, module, owned: false });
      }
      for (const name of ["inst_ready"]) {
        const path = `${DISPATCH}.${name}`;
        if (!this.trace.has(path)) continue;
        const raw = this.trace.value(path, cycle);
        if (raw === null || String(raw).includes("x")) continue;
        out.push({ name, width: 1, value: raw, label: formatValue(raw, 1), module: DISPATCH, owned: false });
      }
    }
    if ((kinds.has("fetch") || kinds.has("fetch-return")) && !out.length) {
      for (const name of ["fetch_pc", "pend_valid", "skid_valid"]) {
        const item = this.signal(IFU, name, cycle);
        if (item) out.push({ ...item, module: IFU, owned: false });
      }
    }
    return out;
  }
}

function phaseOf(kinds, actions) {
  if (kinds.has("exec") && kinds.has("wb")) return { text: "EX·WB", kind: "ex" };
  if (kinds.has("exec")) return { text: "EX", kind: "ex" };
  if (kinds.has("trap") || kinds.has("redirect")) return { text: "CTRL", kind: "bad" };
  if (kinds.has("wb")) return { text: "WB", kind: "wb" };
  if (kinds.has("dispatch")) return { text: "ID", kind: "id" };
  if (kinds.has("stall") || kinds.has("dispatch-wait")) return { text: "ID·WAIT", kind: "stall" };
  if (kinds.has("kill") || kinds.has("undef")) return { text: "KILL", kind: "bad" };
  if (kinds.has("complete")) return { text: "DONE", kind: "done" };
  if (kinds.has("fetch") || kinds.has("fetch-return") || kinds.has("ifu-hold") || kinds.has("ifu-skid")) return { text: "IF", kind: "if" };
  const first = actions[0];
  return first ? { text: first.text, kind: "idle" } : { text: "—", kind: "idle" };
}

export { STEP_ORDER, shortModule, linkKey, UNITS, IFU, DISPATCH, REGFILE, SCOREBOARD, ROUTER };
