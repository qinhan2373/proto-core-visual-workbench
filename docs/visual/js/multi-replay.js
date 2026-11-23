// Project one dynamic instruction onto the shared replay panel. S_WRITEBACK and
// S_TRAP drive writes; the following sampled edge is where their effects appear.
import { formatValue } from "./data.js";
import { registerAliases } from "../../../interactive/proto-core-visual-lab/module-state-model.js";

const core = "top.u_core.";
const phaseKinds = { Fetch: "if", Decode: "id", Execute: "ex", Memory: "ex", Divide: "ex", Writeback: "wb", Trap: "bad" };

export class MultiReplay {
  constructor(program, links) {
    this.program = program;
    this.links = links;
  }

  instructions() { return this.program.rows; }

  samples(k, pins) {
    const t = this.program.trace;
    return pins.split(" ").filter(Boolean).flatMap(name => {
      const path = core + name;
      if (!t.has(path)) return [];
      const width = t.width(path), value = t.value(path, k);
      return [{ name: name.split(".").at(-1), path, width, value, label: formatValue(value, width) }];
    });
  }

  build(id) {
    const record = this.program.rows[id];
    if (!record?.steps.length) return null;
    const cycles = record.steps.map(({cycle}, i) => this.cycle(record, cycle, i + 1));
    const last = cycles.at(-1), k = last.cycle + 1;
    const before = this.program.frames[k - 1], after = this.program.frames[k];
    const settled = (before.name === "Writeback" && after?.name === "Fetch") ||
      (before.name === "Trap" && ["Fetch", "Halt"].includes(after?.name));
    if (settled) {
      const trapped = before.name === "Trap";
      const label = trapped ? (after.name === "Halt" ? "Halted" : "Trap entry") : "Committed";
      const steps = [];
      if (record.wb) {
        const {addr, data} = record.wb;
        const values = this.samples(k, "u_regfile.regs[" + addr + "]");
        const captured = record.wb.cycle === k;
        if (captured || (values[0] && values[0].value === data && !/[xz]/i.test(data))) {
          steps.push({kind:"wb", label:"GPR write", module:"u_regfile", values,
            detail:`${registerAliases[addr]} (x${addr}) ← ${formatValue(data, 32)} · ${captured ? "sampled write edge" : "write port and post-edge register"}`});
        }
      }
      const trace = this.program.trace;
      if (!trapped && trace.bit(core+"u_csr.csr_wen", last.cycle)) {
        // IR still addresses this CSR immediately after the write edge.
        steps.push({kind:"level", label:"CSR after write", module:"u_csr",
          values:this.samples(k, "u_csr.csr_addr u_csr.csr_rdata")});
      } else if (record.unit === "mret") {
        steps.push({kind:"level", label:"Restored mstatus", module:"u_csr", values:this.samples(k, "u_csr.mstatus_val")});
      }
      steps.push({kind:trapped ? "trap" : "complete", label, module:trapped ? "u_csr" : "pc",
        detail:trapped ? "Post-edge trap CSRs and PC" : "Post-edge PC after Writeback",
        values:this.samples(k, trapped ? "pc u_csr.mepc u_csr.mcause_r u_csr.mtval_r halted" : "pc")});
      cycles.push({cycle:k, index:cycles.length + 1, phase:{text:label, kind:trapped ? "bad" : "done"}, steps, state:[]});
    } else {
      const endOfTrace = k === this.program.frames.length;
      last.steps.push({kind:"level", label:endOfTrace ? "End of capture" : "Interrupted",
        detail:endOfTrace ? "The capture ends here, before a completion edge was observed." : "This instruction's sampled activity ends here.", values:[]});
    }
    const start = cycles[0].cycle, end = cycles.at(-1).cycle;
    const timing = `T${start}–T${end} · ${end-start} elapsed clocks · ${cycles.length} samples`;
    return {inst:id, record, unit:record.unit, start, end, total:cycles.length, timing, cycles};
  }

  cycle(record, k, index) {
    const frame = this.program.frames[k], trace = this.program.trace, steps = [];
    const bit = pin => trace.bit(core + pin, k);
    const add = (kind, label, module, pins, linkId, evidence) => {
      const edge = this.links[linkId];
      const values = this.samples(k, pins);
      steps.push({kind:evidence ? "evidence" : kind, label, module:edge?.from ?? module,
        target:edge?.to, linkId, evidence, values, stalled:evidence === "wait",
        animatable:!!edge && evidence !== "wait" && values.length > 0});
    };
    const data = (label, link, pins) => add("evidence", label, null, pins, link, "data");
    const bus = name => {
      const mem = name === "dbus", valid = bit(name + "_valid");
      const ready = trace.value(core + name + "_ready", k);
      const next = this.program.frames[k+1];
      const evidence = valid && ready === "1" && next && next.name !== "Reset" ? "handshake"
        : valid && ready === "0" ? "wait" : null;
      const label = mem ? (bit("dbus_write") ? "Store request" : bit("dbus_cbo") ? "Cache request" : "Data request") : "Fetch request";
      const pins = [name+"_addr", name+"_valid", name+"_ready", ...(mem && bit("dbus_write") ? ["dbus_wdata","dbus_wmask"] : [])];
      const link = evidence ? "top.u_core>top.u_" + name + "_router" : null;
      add("level", evidence === "wait" ? label+" · wait" : label, name, pins.join(" "), link, evidence);
      if (evidence === "handshake" && bit(name+"_fault"))
        add("trap", "Access fault", "trap", name+"_fault "+name+"_addr");
    };
    switch (frame.name) {
      case "Fetch":
        bus("ibus");
        break;
      case "Decode":
        data("Returned instruction", "word", "ibus_rdata");
        data("Register read ports", "read", "u_regfile.rs1_data u_regfile.rs2_data");
        break;
      case "Execute":
        data("Decode held IR", "inst", "u_decode.inst");
        switch (record.unit) {
          case "div":
            data("Divider operands", "op_u_div", "u_div.dividend u_div.divisor");
            data("Divider class", "class_div", "is_div");
            add("exec", "Start divider", "u_div", "state is_div u_div.start");
            break;
          case "mul":
            data("Multiply operands", "op_u_mul", "u_mul.mul_a u_mul.mul_b");
            data("Multiply result", "mul_result", "mul_result");
            break;
          case "lsu":
            data("Address base", "op_address", "a_q");
            add("exec", "Address generation", "address", "mem_addr is_load is_store is_cbo");
            break;
          case "csr":
            data("CSR read", "csr_old", "csr_rdata");
            if (bit("csr_write")) {
              if (frame.active.has("csr_a")) data("CSR register source", "csr_a", "a_q");
              else data("CSR immediate source", "csr_cmd", "imm_z");
              data("CSR write value", "csr_new", "csr_new");
            }
            break;
          case "branch":
            if (frame.active.has("branch_inputs"))
              data("Branch operands", "branch_inputs", bit("d_jalr") ? "a_q" : "a_q b_q");
            if (bit("taken")) data("Branch target", "taken", "target taken");
            else {
              add("level", "Branch decision", "branch", "taken a_q b_q");
              data("Sequential PC", "pc_next", "pc_plus4");
            }
            break;
          case "mret": data("Return target", "mepc", "mepc"); break;
          case "trap":
            add("trap", "Exception detected", "trap", "ex_cause ex_tval ir");
            if (frame.active.has("mem_mis")) data("Fault address", "mem_mis", "mem_addr");
            if (frame.active.has("target_mis")) data("Faulting target", "target_mis", "target");
            if (frame.active.has("ir_trap")) data("Faulting instruction", "ir_trap", "ir");
            break;
          default:
            if (bit("d_fencei")) add("exec", "Instruction fetch flush", "iflush", "iflush");
            else if (bit("d_fence") || bit("d_wfi")) add("exec", "System instruction", "u_decode", "ir npc");
            else {
              if (frame.active.has("op_u_alu"))
                data("ALU register operands", "op_u_alu", bit("is_alu_imm") ? "a_q" : "a_q b_q");
              if (bit("d_auipc")) data("PC operand", "pc_alu", "alu_a");
              if (bit("d_lui") || bit("d_auipc") || bit("is_alu_imm"))
                data("ALU immediate", "alu_cmd", bit("is_alu_imm") ? "imm_i" : "imm_u");
              data("ALU result", "alu_result", "alu_result");
            }
        }
        break;
      case "Memory":
        bus("dbus");
        if (frame.active.has("op_dbus")) data("Store register operand", "op_dbus", "b_q");
        break;
      case "Divide":
        if (bit("div_done")) data("Divider result", "div_result", "u_div.result u_div.done");
        else add("level", "Divide iteration", "u_div", "u_div.cnt u_div.quot u_div.rem u_div.busy");
        break;
      case "Writeback": {
        const addr = trace.int(core+"rd", k);
        if (bit("is_load")) data("Load return", "load", "dbus_rdata");
        if (bit("rd_wen") && addr > 0) data("GPR write input · x"+addr, "write", "rd_data");
        if (bit("u_csr.csr_wen")) data("CSR write input", "csr_data", "u_csr.csr_wdata");
        if (bit("u_csr.mret")) add("exec", "Restore interrupt state", "u_csr", "u_csr.mret mepc");
        add("wb", "Next PC", "npc_q", "npc_q pc");
        break;
      }
      case "Trap":
        data("Trap cause and value", "trap_record", "u_csr.trap_mcause u_csr.trap_mtval");
        data("Faulting PC", "trap_pc", "u_csr.trap_mepc");
        if (frame.active.has("mtvec")) data("Trap vector", "mtvec", "mtvec");
        add("trap", "Trap CSR inputs", "u_csr", "u_csr.trap_mcause u_csr.trap_mepc u_csr.trap_mtval trap_halt mtvec");
        break;
    }
    const wait = steps.some(step => step.stalled);
    return {cycle:k, index, phase:{text:wait ? frame.name+" wait" : frame.name,
      kind:wait ? "stall" : phaseKinds[frame.name]}, steps, state:[]};
  }
}
