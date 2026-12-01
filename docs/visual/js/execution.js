// Per-cycle execution actions.
//
// The timeline used to draw one stage glyph per instruction and cycle. That
// answers "where is the instruction", not "what happened this cycle". This
// module derives an explicit action list for every (instruction, cycle) cell
// from data the trace already contains:
//
//   * occupancy.json – which module holds which instruction, with a slot
//     (pend/hold/head/stalled/mark/clear/exec/wb/trap);
//   * events – dispatch, stall reasons, complete, kill, redirect, trap, wb;
//   * instructions – lifecycle fields, writeback address/value, redirect PC.
//
// No action is invented from a module name. When the trace has no unit
// snapshot for a cycle, the action keeps its structural fields and the detail
// panel says that operand values were not sampled.

import { formatValue } from "./data.js?v=5e832a8284d1e9ce";

const CORE = "top.u_core";
const UNIT_MODULES = {
  alu: `${CORE}.u_alu`, bru: `${CORE}.u_bru`, mlu: `${CORE}.u_mlu`,
  dvu: `${CORE}.u_dvu`, lsu: `${CORE}.u_lsu`, csr: `${CORE}.u_csr`,
};
const MODULE_SHORT = {
  [`${CORE}.u_ifu`]: "IFU",
  [`${CORE}.u_dispatch`]: "Dispatch",
  [`${CORE}.u_regfile`]: "Regfile",
  [`${CORE}.u_scoreboard`]: "Scoreboard",
  [`${CORE}.u_fault_ctrl`]: "Fault",
  [`${CORE}.u_csr`]: "CSR",
  [`${CORE}.u_alu`]: "ALU",
  [`${CORE}.u_bru`]: "BRU",
  [`${CORE}.u_mlu`]: "MLU",
  [`${CORE}.u_dvu`]: "DVU",
  [`${CORE}.u_lsu`]: "LSU",
};
const UNIT_LABEL = { alu: "ALU", bru: "BRU", mlu: "MLU", dvu: "DVU", lsu: "LSU", csr: "CSR" };

// A cell shows the most informative action first, but every action remains in
// the cell's list and in the tooltip / detail panel.
const PRIORITY = {
  trap: 120, halt: 118, kill: 116, undef: 114,
  dispatch: 100, stall: 96, redirect: 94, wb: 92, complete: 88,
  "fetch-drop": 80, exec: 70, "score-mark": 62, "score-clear": 60,
  "fetch-return": 54, fetch: 50, "dispatch-wait": 30, "ifu-hold": 12, "ifu-skid": 10,
};

const KIND_SHORT = {
  fetch: "F", "fetch-return": "FR", "ifu-hold": "IFU", "ifu-skid": "IFU",
  "dispatch-wait": "H", stall: "S", dispatch: "D", exec: "EX",
  "score-mark": "SB", "score-clear": "SB", wb: "WB", complete: "C",
  trap: "T", redirect: "R", kill: "K", undef: "U", "fetch-drop": "X", halt: "HALT",
};

const KIND_TEXT = {
  fetch: "Fetch", "fetch-return": "Fetch Return", "ifu-hold": "IFU Hold", "ifu-skid": "IFU Skid",
  "dispatch-wait": "Dispatch Wait", stall: "Stall", dispatch: "Dispatch", exec: "Exec",
  "score-mark": "Mark Busy", "score-clear": "Clear Busy", wb: "WB", complete: "Complete",
  trap: "Trap", redirect: "Redirect", kill: "Kill", undef: "Undef",
  "fetch-drop": "Fetch Drop", halt: "Halt",
};

const SNAPSHOT = {
  alu: [["rs1", 32], ["rs2", 32], ["result", 32]],
  mlu: [["result", 32]],
  dvu: [["quot", 32], ["rem", 32]],
  bru: [["rs1", 32], ["rs2", 32], ["taken", 1], ["target", 32]],
  lsu: [["addr", 32], ["load_data", 32], ["store_q", 1]],
  csr: [["addr_q", 12], ["rdval", 32], ["wrval", 32]],
};

const keyOf = (inst, cycle) => inst * 1e6 + cycle;
const shortModule = id => MODULE_SHORT[id] || String(id || "").split(".").pop();

function widthOf(model, moduleId, name) {
  const module = model?.s?.modules?.[model?.nodeById?.get(moduleId)?.module];
  const signal = module?.signals?.find(item => item.name === name);
  return signal?.width || 32;
}

/** One action row in a cell. `id` is the action kind, unique inside a cell. */
function action(inst, cycle, kind, fields = {}) {
  return {
    inst, cycle, kind,
    short: KIND_SHORT[kind] || kind,
    text: KIND_TEXT[kind] || kind,
    priority: PRIORITY[kind] || 0,
    ...fields,
  };
}

export class Execution {
  constructor(model, trace) {
    this.model = model;
    this.trace = trace;
    this.cycles = trace.cycles;
    this.cells = new Map();      // inst|cycle -> actions[]
    this.cycleActions = new Map(); // cycle -> actions without an instruction
    this.byModuleCycle = new Map(); // module|cycle -> actions[]
    this.instructions = trace.instructions;
    this.build();
  }

  /** Add or merge one action. Same kind in one cell is one real event. */
  add(inst, cycle, next) {
    if (!Number.isFinite(cycle)) return null;
    const list = this.cells.get(keyOf(inst, cycle)) || [];
    const title = next.kind;
    let existing = list.find(item => item.kind === title);
    if (!existing) {
      this.cells.set(keyOf(inst, cycle), list);
      list.push(next);
      existing = next;
    } else {
      existing.merge = { ...(existing.merge || {}), ...(next.merge || {}) };
      if (!existing.detail && next.detail) existing.detail = next.detail;
      if (!existing.values?.length && next.values?.length) existing.values = next.values;
      if (!existing.module && next.module) existing.module = next.module;
      if (!existing.targetModule && next.targetModule) existing.targetModule = next.targetModule;
    }
    return existing;
  }

  addCycle(cycle, next) {
    if (!this.cycleActions.has(cycle)) this.cycleActions.set(cycle, []);
    this.cycleActions.get(cycle).push(next);
  }

  build() {
    const { trace, model } = this;
    const instructions = trace.instructions;
    const byFetch = new Map();
    for (const fetch of trace.fetches || []) if (fetch.inst !== undefined) byFetch.set(fetch.id, fetch.inst);
    const eventsBy = new Map();
    for (const event of trace.events || []) {
      if (event.inst === undefined || event.inst === null) continue;
      const key = keyOf(event.inst, event.cycle);
      if (!eventsBy.has(key)) eventsBy.set(key, []);
      eventsBy.get(key).push(event);
    }

    // 1. Occupancy: the module that physically holds the instruction.
    for (const [path, columns] of Object.entries(trace.occupancy || {})) {
      const unit = String(path).split(".").pop().replace(/^u_/, "");
      columns.forEach((entries, cycle) => {
        for (const entry of entries || []) {
          if (entry.inst === undefined || entry.inst === null) continue;
          const record = instructions[entry.inst];
          if (!record) continue;
          const slot = entry.slot;
          if (path === `${CORE}.u_ifu`) {
            if (slot === "pend") this.add(record.id, cycle, action(record.id, cycle, "fetch-return", {
              module: path, label: "Fetch return",
              detail: `Fetch response → IFU${entry.fetch !== undefined ? ` · fetch #${entry.fetch}` : ""}`,
            }));
            else if (slot === "skid") this.add(record.id, cycle, action(record.id, cycle, "ifu-skid", {
              module: path, label: "IFU skid", detail: "Held in IFU skid/drop buffer",
            }));
            else if (cycle !== record.dispatch) this.add(record.id, cycle, action(record.id, cycle, "ifu-hold", {
              module: path, label: "IFU hold", detail: "In IFU, waiting for dispatch",
            }));
          } else if (path === `${CORE}.u_dispatch`) {
            // At the firing cycle the dispatch event below is the action; the
            // head slot is the pre-fire state.
            if (cycle === record.dispatch) continue;
            if (entry.stalled) {
              const reasons = (eventsBy.get(keyOf(record.id, cycle)) || [])
                .filter(event => event.kind === "stall").flatMap(event => event.reasons || []);
              this.add(record.id, cycle, action(record.id, cycle, "stall", {
                module: path, label: "Stall", reasons,
                detail: reasons.length ? `wait: ${reasons.join(" + ")}` : "Dispatch blocked this cycle",
              }));
            } else {
              this.add(record.id, cycle, action(record.id, cycle, "dispatch-wait", {
                module: path, label: "Dispatch wait", detail: "At Dispatch head, not fired",
              }));
            }
          } else if (path === `${CORE}.u_scoreboard`) {
            const kind = slot === "clear" ? "score-clear" : "score-mark";
            this.add(record.id, cycle, action(record.id, cycle, kind, {
              module: path, label: kind === "score-clear" ? "Clear busy" : "Mark busy",
              detail: `${kind === "score-clear" ? "clear" : "set"} busy[x${record.rd ?? "?"}]`,
            }));
          } else if (path === `${CORE}.u_regfile`) {
            const wb = record.wb;
            this.add(record.id, cycle, action(record.id, cycle, "wb", {
              module: path, label: wb ? `WB x${wb.addr}` : "WB",
              detail: wb ? `${wb.port} · x${wb.addr} = ${formatValue(wb.data, 32)}` : "Regfile write port",
              values: wb ? [{ name: `x${wb.addr}`, width: 32, value: wb.data }] : [],
              targetModule: path,
            }));
          } else if (path === `${CORE}.u_fault_ctrl`) {
            if (!record.sys && !record.fault) this.add(record.id, cycle, action(record.id, cycle, "trap", {
              module: path, label: "Trap", detail: "Fault Ctrl takes trap",
            }));
          } else if (UNIT_MODULES[unit]) {
            if (slot === "exec") {
              this.add(record.id, cycle, action(record.id, cycle, "exec", {
                module: UNIT_MODULES[unit], label: `${unit.toUpperCase()} exec`,
                detail: `Occupies ${unit.toUpperCase()}${entry.cnt !== undefined ? ` · ${entry.cnt}` : ""}`,
              }));
            } else if (slot === "trap") {
              if (!record.sys && !record.fault) this.add(record.id, cycle, action(record.id, cycle, "trap", {
                module: path, label: "Trap", detail: "CSR takes trap",
              }));
            }
          }
        }
      });
    }

    // 2. Events: dispatch, stall reasons, complete, kill, fetch response.
    for (const event of trace.events || []) {
      if (event.inst === undefined || event.inst === null) continue;
      const record = instructions[event.inst];
      if (!record) continue;
      const k = event.cycle;
      switch (event.kind) {
        case "head":
          if (k !== record.dispatch) this.add(record.id, k, action(record.id, k, "dispatch-wait", {
            module: `${CORE}.u_dispatch`, label: "Dispatch wait", detail: "Dispatch head",
          }));
          break;
        case "stall": {
          const reasons = event.reasons || [];
          this.add(record.id, k, action(record.id, k, "stall", {
            module: `${CORE}.u_dispatch`, label: "Stall", reasons,
            detail: reasons.length ? `wait: ${reasons.join(" + ")}` : "Dispatch blocked",
          }));
          break;
        }
        case "dispatch":
          this.add(record.id, k, action(record.id, k, "dispatch", {
            module: `${CORE}.u_dispatch`, targetModule: UNIT_MODULES[event.unit] || null,
            unit: event.unit, label: `Dispatch → ${event.unit ? UNIT_LABEL[event.unit] || event.unit.toUpperCase() : "unit"}`,
            detail: `${event.unit ? UNIT_LABEL[event.unit] || event.unit : "unit"}${event.rd !== undefined && event.rd !== null ? ` · rd x${event.rd}` : ""}`,
          }));
          break;
        case "complete":
          this.add(record.id, k, action(record.id, k, "complete", {
            module: UNIT_MODULES[event.unit] || null, unit: event.unit,
            label: event.retired ? "Complete · retired" : "Complete",
            detail: `${event.unit ? UNIT_LABEL[event.unit] || event.unit : "unit"}${event.retired ? " · retired" : ""}`,
          }));
          break;
        case "kill":
          this.add(record.id, k, action(record.id, k, "kill", {
            module: `${CORE}.u_dispatch`, label: "Kill · wrong path",
            detail: "Discarded after redirect; never issued",
          }));
          break;
        case "fetch_drop": {
          const inst = byFetch.get(event.fetch);
          if (inst !== undefined) {
            const rec = instructions[inst];
            if (rec) this.add(rec.id, k, action(rec.id, k, "fetch-drop", {
              module: `${CORE}.u_ifu`, label: "Fetch drop",
              detail: `Fetch return dropped · ${event.reason || "discard"}`,
            }));
          } else {
            this.addCycle(k, action(null, k, "fetch-drop", { module: `${CORE}.u_ifu`, label: "Fetch drop", detail: event.reason || "" }));
          }
          break;
        }
        default:
          break;
      }
    }

    // 3. Instruction lifecycle fields: fetch/data/head/dispatch/wb/redirect.
    for (const record of instructions) {
      if (record.fetch !== null && record.fetch !== undefined) {
        this.add(record.id, record.fetch, action(record.id, record.fetch, "fetch", {
          module: `${CORE}.u_ifu`, label: `Fetch ${record.pc}`,
          detail: `IFU request ${record.pc}`,
        }));
      }
      if (record.data !== null && record.data !== undefined) {
        this.add(record.id, record.data, action(record.id, record.data, "fetch-return", {
          module: `${CORE}.u_ifu`, label: "Fetch return",
          detail: `Fetch response → IFU · ${record.inst || ""}`,
        }));
      }
      if (record.head !== null && record.head !== undefined && record.head !== record.dispatch) {
        this.add(record.id, record.head, action(record.id, record.head, "dispatch-wait", {
          module: `${CORE}.u_dispatch`, label: "Reach Dispatch", detail: "Enter Dispatch head",
        }));
      }
      if (record.dispatch !== null && record.dispatch !== undefined) {
        this.add(record.id, record.dispatch, action(record.id, record.dispatch, "dispatch", {
          module: `${CORE}.u_dispatch`, targetModule: record.unit ? UNIT_MODULES[record.unit] : null,
          unit: record.unit, label: `Dispatch → ${record.unit ? UNIT_LABEL[record.unit] || record.unit.toUpperCase() : "unit"}`,
          detail: `${record.unit ? UNIT_LABEL[record.unit] || record.unit : "unit"}${record.rd ? ` · rd x${record.rd}` : ""}`,
        }));
      }
      if (record.complete !== null && record.complete !== undefined) {
        this.add(record.id, record.complete, action(record.id, record.complete, "complete", {
          module: record.unit ? UNIT_MODULES[record.unit] : null, unit: record.unit,
          label: record.retired ? "Complete · retired" : "Complete",
          detail: `${record.unit ? UNIT_LABEL[record.unit] || record.unit : "unit"}${record.retired ? " · retired" : ""}`,
        }));
      }
      if (record.wb) {
        this.add(record.id, record.wb.cycle, action(record.id, record.wb.cycle, "wb", {
          module: `${CORE}.u_regfile`, label: `WB x${record.wb.addr}`,
          detail: `${record.wb.port} · x${record.wb.addr} = ${formatValue(record.wb.data, 32)}`,
          values: [{ name: `x${record.wb.addr}`, width: 32, value: record.wb.data }],
          targetModule: `${CORE}.u_regfile`,
        }));
      }
      if (record.redirect) {
        this.add(record.id, record.redirect.cycle, action(record.id, record.redirect.cycle, "redirect", {
          module: UNIT_MODULES[record.unit] || `${CORE}.u_dispatch`,
          targetModule: `${CORE}.u_dispatch`,
          label: `Redirect → ${record.redirect.pc}`,
          detail: `Next PC = ${record.redirect.pc}`,
        }));
      }
      if (record.undef) {
        this.add(record.id, record.dispatch ?? record.head, action(record.id, record.dispatch ?? record.head, "undef", {
          module: `${CORE}.u_dispatch`, label: "Undef", detail: "decode_undef",
        }));
      }
      if (record.fault) {
        this.add(record.id, record.complete ?? record.head, action(record.id, record.complete ?? record.head, "trap", {
          module: `${CORE}.u_fault_ctrl`, label: `Trap · ${record.fault}`,
          detail: record.fault,
        }));
      }
      if (record.sys === "ECALL" || record.sys === "EBREAK") {
        this.add(record.id, record.complete ?? record.head, action(record.id, record.complete ?? record.head, "trap", {
          module: `${CORE}.u_fault_ctrl`, label: `${record.sys}`,
          detail: record.sys === "ECALL" ? "ECALL → trap" : "EBREAK → trap",
        }));
      }
    }

    // 4. Cycle-level control events and unit snapshots on the finishing cycle.
    for (const event of trace.events || []) {
      if (event.kind === "redirect" && event.inst === undefined) {
        this.addCycle(event.cycle, action(null, event.cycle, "redirect", {
          module: `${CORE}.u_dispatch`, label: `Redirect → ${event.pc}`,
          detail: `source=${event.source || "?"}${event.reason ? ` · ${event.reason}` : ""}`,
        }));
      }
      if (event.kind === "halt" && event.inst === undefined) {
        this.addCycle(event.cycle, action(null, event.cycle, "halt", { module: `${CORE}.u_csr`, label: "Halt", detail: "halt_valid" }));
      }
      if (event.kind === "trap" && event.inst === undefined) {
        // trap is a global event; attribute it to the instruction whose PC is
        // recorded in mepc, which is the architectural definition.
        const mepc = String(event.mepc || "").replace(/^0x/, "");
        const owners = instructions.filter(record => record.pc.replace(/^0x/, "") === mepc &&
          (record.complete ?? record.head ?? 0) <= event.cycle);
        const owner = owners.at(-1);
        if (owner) {
          this.add(owner.id, event.cycle, action(owner.id, event.cycle, "trap", {
            module: `${CORE}.u_fault_ctrl`, targetModule: `${CORE}.u_csr`,
            label: `Trap mcause=${event.mcause}`,
            detail: `mepc=${event.mepc} mtval=${event.mtval}`,
            values: [
              { name: "mcause", width: 32, value: event.mcause },
              { name: "mepc", width: 32, value: event.mepc },
              { name: "mtval", width: 32, value: event.mtval },
            ],
          }));
        } else {
          this.addCycle(event.cycle, action(null, event.cycle, "trap", {
            module: `${CORE}.u_fault_ctrl`, label: `Trap mcause=${event.mcause}`,
            detail: `mepc=${event.mepc} mtval=${event.mtval}`,
          }));
        }
      }
    }

    // Attach the RTL unit snapshot to the exec/complete actions of the cycle
    // in which the unit finished. Values are sampled at that cycle, so they
    // belong to this instruction; earlier exec cycles keep only the structure.
    for (const record of instructions) {
      if (record.complete === null || record.complete === undefined || !record.unit) continue;
      const snapshot = this.snapshotFor(record);
      if (!snapshot.length) continue;
      for (const item of this.cell(record.id, record.complete)) {
        if (item.kind !== "exec" && item.kind !== "complete") continue;
        item.values = snapshot;
        item.snapshotCycle = record.complete;
      }
    }

    // Stable order and module index.
    for (const [key, list] of this.cells) {
      list.sort((a, b) => b.priority - a.priority || a.kind.localeCompare(b.kind));
      const inst = Math.floor(key / 1e6), cycle = key % 1e6;
      for (const item of list) {
        for (const module of [item.module, item.targetModule]) {
          if (!module) continue;
          const moduleKey = `${module}|${cycle}`;
          if (!this.byModuleCycle.has(moduleKey)) this.byModuleCycle.set(moduleKey, []);
          this.byModuleCycle.get(moduleKey).push(item);
        }
      }
      void inst;
    }
    for (const list of this.cycleActions.values()) list.sort((a, b) => b.priority - a.priority);
  }

  cell(inst, cycle) { return this.cells.get(keyOf(inst, cycle)) || []; }

  actionsFor(inst, cycle) { return this.cell(inst, cycle); }

  /** Highest cycle that still has an action for this instruction. */
  lastCycleOf(inst) {
    let last = -1;
    for (const key of this.cells.keys()) {
      if (Math.floor(key / 1e6) !== inst) continue;
      const cycle = key % 1e6;
      if (cycle > last) last = cycle;
    }
    return last;
  }

  actionsAt(cycle) {
    const actions = [];
    for (const record of this.instructions) {
      const list = this.cell(record.id, cycle);
      if (list.length) actions.push(...list);
    }
    return actions;
  }

  actionsForModule(moduleId, cycle) {
    return this.byModuleCycle.get(`${moduleId}|${cycle}`) || [];
  }

  modulesFor(inst, cycle) {
    const modules = new Set();
    for (const item of this.cell(inst, cycle)) {
      if (item.module) modules.add(item.module);
      if (item.targetModule) modules.add(item.targetModule);
    }
    return [...modules];
  }

  /** RTL values that belong to this instruction at its completion cycle. */
  snapshotFor(record) {
    if (record.complete === null || record.complete === undefined) return [];
    const unit = record.unit;
    const module = UNIT_MODULES[unit];
    if (!module) return [];
    const values = [];
    for (const [name, fallbackWidth] of SNAPSHOT[unit] || []) {
      const path = `${module}.${name}`;
      if (!this.trace.has(path)) continue;
      const value = this.trace.value(path, record.complete);
      if (value === null || String(value).includes("x")) continue;
      values.push({ name, width: widthOf(this.model, module, name) || fallbackWidth, value,
        label: `${name} = ${formatValue(value, widthOf(this.model, module, name) || fallbackWidth)}` });
    }
    return values;
  }

  /** Short stage label for the current cell, based on its primary action. */
  stageOf(inst, cycle) {
    const first = this.cell(inst, cycle)[0];
    return first ? first.text : "";
  }

  /** Primary action for the cell, used by the canvas action focus. */
  primary(inst, cycle) { return this.cell(inst, cycle)[0] || null; }

  /** Actions for a module in a cycle, as a compact description for inspectors. */
  describe(inst, cycle) {
    return this.cell(inst, cycle).map(item => ({
      ...item,
      moduleLabel: shortModule(item.module),
      targetLabel: shortModule(item.targetModule),
    }));
  }
}

export { shortModule, KIND_TEXT, KIND_SHORT, UNIT_MODULES, PRIORITY };
