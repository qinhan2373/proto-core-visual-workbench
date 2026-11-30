import { Trace, formatValue } from "./data.js?v=5e832a8284d1e9ce";
import { decodeRiscvWord } from "./riscv-decode.js?v=5e832a8284d1e9ce";
import { multiAluOperations } from "./module-state.js?v=5e832a8284d1e9ce";
import { registerAliases } from "../../../interactive/proto-core-visual-lab/module-state-model.js?v=5e832a8284d1e9ce";
const core = "top.u_core.";
const states = ["Fetch", "Decode", "Execute", "Memory", "Divide", "Writeback", "Trap", "Halt"];
const glyphs = ["F", "D", "E", "M", "÷", "W", "T", "H"];
const kinds = ["fetch", "decode", "exec", "memory", "divide", "wb", "trap", "halt"];
const conditions = [
  ["ibus_valid", "ibus_ready", "ibus_fault", "int_request"],
  ["ibus_rdata", "rs1_data", "rs2_data"],
  ["ex_trap", "is_mem", "is_div", "npc"],
  ["dbus_valid", "dbus_ready", "dbus_fault"],
  ["div_done", "div_result"],
  ["rd_wen", "rd", "rd_data", "npc_q"],
  ["trap_halt", "mtvec", "cause_q", "tval_q"],
  ["halted"]
];

export class MultiProgram {
  constructor(json, revision) {
    if (json.meta?.architecture !== "multi-cycle" || json.meta.rtl_revision !== revision)
      throw Error("架构或 RTL 版本不匹配");
    if (
      !Number.isSafeInteger(json.cycles) ||
      json.cycles < 1 ||
      !Array.isArray(json.signals) ||
      !Array.isArray(json.values) ||
      json.signals.length !== json.values.length
    )
      throw Error("无效的周期采样表");
    for (const [i, s] of json.signals.entries()) {
      if (
        typeof s.path !== "string" ||
        !Number.isSafeInteger(s.width) ||
        s.width < 1 ||
        !Array.isArray(json.values[i]) ||
        json.values[i].reduce(
          (sum, [n, v]) =>
            Number.isSafeInteger(n) && n > 0 && typeof v === "string" && /^[0-9a-fxz]+$/i.test(v) ? sum + n : NaN,
          0
        ) !== json.cycles
      )
        throw Error("无效的采样列 " + s.path);
    }
    this.trace = new Trace({ ...json, events: [], instructions: [] });
    const writes = json.gpr_writes === undefined ? null : new Map();
    if (writes) {
      if (!Array.isArray(json.gpr_writes)) throw Error("无效的寄存器写入事件表");
      for (const e of json.gpr_writes) {
        if (!e || !Number.isInteger(e.cycle) || e.cycle < 0 || e.cycle >= json.cycles || writes.has(e.cycle) ||
            !Number.isInteger(e.addr) || e.addr < 1 || e.addr > 31 || typeof e.data !== "string" ||
            !/^[0-9a-fxz]{1,8}$/i.test(e.data)) throw Error("无效的寄存器写入事件");
        writes.set(e.cycle, e);
      }
    }
    for (const pin of ["state", "pc", "rst", "ir", "ibus_rdata", "rd_wen", "rd_data"])
      if (!this.trace.has(core + pin)) throw Error("缺少采样信号 " + pin);
    this.frames = [];
    this.cycleActions = new Map();
    this.rows = [];
    let current = null;
    for (let k = 0; k < json.cycles; k++) {
      const bit = (name) => this.trace.bit(core + name, k),
        val = (name) => this.trace.value(core + name, k);
      const state = this.trace.int(core + "state", k),
        reset = bit("rst");
      const active = new Set(),
        name = reset ? "Reset" : (states[state] ?? "Unknown");
      const frame = { name, state, active, modules: [], actions: [], instructions: [] };
      this.frames.push(frame);
      if (reset || !states[state]) {
        if (reset) {
          active.add("reset_pc");
          active.add("reset_pc_write");
          active.add("pc_update");
        }
        current = null;
        continue;
      }
      // A held fetch is still one request. A new instruction starts only
      // after reset, writeback or trap, even when the PC repeats in a loop.
      if (state === 0 && bit("int_request")) current = null;
      if (state === 0 && !current && !bit("int_request")) {
        const pc = val("pc").padStart(8, "0"),
          id = this.rows.length;
        current = {
          id,
          pc,
          asm: String(json.disasm?.[pc] ?? ""),
          fetch: k,
          dispatch: k,
          head: k,
          complete: null,
          killed: null,
          stalls: [],
          colour: id % 6,
          unit: "",
          steps: [],
          fault: null,
          wb: null
        };
        this.rows.push(current);
      }
      const unit = bit("ex_trap")
        ? "trap"
        : bit("d_mret")
          ? "mret"
          : bit("is_div")
            ? "div"
            : bit("is_mul")
              ? "mul"
              : bit("is_mem")
                ? "lsu"
                : bit("is_csr")
                  ? "csr"
                  : ["d_jal", "d_jalr", "d_beq", "d_bne", "d_blt", "d_bltu", "d_bge", "d_bgeu"].some(bit)
                    ? "branch"
                    : "alu";
      const focus = [
        "ibus",
        "ir",
        { div: "u_div", mul: "u_mul", csr: "u_csr", lsu: "address", branch: "branch", trap: "trap", mret: "npc" }[
          unit
        ] ?? "u_alu",
        "dbus",
        "u_div",
        "pc",
        "trap",
        "trap"
      ][state];
      const add = (...ids) => ids.forEach((id) => active.add(id));
      if (state === 0 && (bit("ibus_valid") || bit("ibus_fire"))) add("fetch", "top.u_core>top.u_ibus_router");
      if (state === 0 && this.trace.int(core + "int_request", k) !== null) add("csr_fetch");
      const readsMip = state === 2 && bit("is_csr") && this.trace.int(core + "u_csr.csr_addr", k) === 0x344;
      if ((state === 0 || readsMip) && ["irq_software", "irq_timer", "irq_external"].some(bit)) add("irq");
      if (state === 0 && bit("int_request")) {
        add("int", "capture");
      }
      if (state === 0 && bit("ibus_fire") && bit("ibus_fault")) add("ibus_fault", "pc_trap", "capture");
      if (state === 1) {
        add("word", "rs", "read");
        if (current && !current.asm) {
          // S_DECODE reads the returned bus word. IR takes it on the edge into S_EXECUTE.
          const word = val("ibus_rdata");
          current.asm = decodeRiscvWord(/^[0-9a-f]+$/i.test(word) ? parseInt(word, 16) : null).assembly;
        }
      }
      if (state === 2) {
        // These four registers capture on every S_EXECUTE edge, even if a
        // later state ignores the intermediate value. Follow each selected input.
        add("inst", "npc", "latch", "op_address", "class_addr", "csr_new", "ir_csr_new");
        if (!bit("is_store")) add("class_addr_cbo");
        if (bit("is_store") || !bit("is_cbo")) add("decode_addr");
        const funct3 = this.trace.int(core + "funct3", k);
        if (funct3 !== null) {
          if (funct3 & 4) add("csr_cmd");
          else add("csr_a");
        }
        if (bit("d_csrrs") || bit("d_csrrc")) add("csr_cmd", "csr_feedback", "csr_addr");

        const jump = bit("d_jal") || bit("d_jalr");
        const conditional = ["d_beq","d_bne","d_blt","d_bge","d_bltu","d_bgeu"].some(bit);
        // ex_result in core.v selects jump, CSR, multiply, then ALU.
        // Without a known higher-priority select, the sampled output alone cannot identify its producer.
        const noJump = val("d_jal") === "0" && val("d_jalr") === "0";
        const arithmetic = noJump && val("is_csr") === "0";
        if (jump) add("decode_result", "pc_plus4");
        else if (noJump && bit("is_csr")) add("class_result", "csr_addr", "csr_old");
        else if (arithmetic && bit("is_mul")) add("class_result_mul", "ir_mul", "op_u_mul", "mul_result");
        else if (arithmetic && val("is_mul") === "0") {
          add("alu_cmd", "alu_result");
          if (bit("d_auipc")) add("pc_alu");
          else if (!bit("d_lui")) add("op_u_alu");
          if (bit("is_alu_imm")) add("class_alu");
        }
        if (jump || conditional) {
          add("decode_branch", "taken");
          if (!bit("d_jal")) add("branch_inputs");
          if (!bit("d_jalr") && bit("taken")) add("pc_branch");
        }
        if (bit("d_mret")) add("mepc", "decode_npc");
        else if (val("d_mret") === "0" && val("taken") === "0") add("pc_next");
        if (bit("is_div")) add("ir_div", "class_div", "op_u_div");
        if (bit("is_csr")) add("class_trap", "known");
        if (bit("is_load") || bit("is_store")) add("class_addr_load", "ir_align");
        if (bit("ex_trap")) {
          add("capture");
          if (bit("d_undef") || bit("csr_illegal")) add("ex_trap", "ir_trap");
          else if (bit("d_ecall") || bit("d_ebreak")) {
            add("ex_trap");
            if (bit("d_ebreak")) add("pc_trap");
          } else if (bit("target_mis")) add("target_mis");
          else if (bit("mem_mis")) add("mem_mis", "class_trap_store");
        }
        if (current) current.unit = unit;
        if (bit("iflush")) add("flush");
      }
      if (state === 3 && (bit("dbus_valid") || bit("dbus_fire"))) {
        add("inst", "addr", "class_dbus", "top.u_core>top.u_dbus_router");
        if (bit("is_cbo")) add("decode_dbus");
        if (bit("dbus_write")) add("op_dbus", "ir_dbus");
        if (bit("dbus_fire") && bit("dbus_fault")) add("dbus_fault", "class_trap_load", "mem_mis", "capture");
      }
      if (state === 4 && bit("div_done")) add("div_result");
      if (state === 4) frame.modules.push("u_div");
      if (state === 5) {
        // The FSM drives u_csr.retire directly, without a drawn FSM node.
        frame.modules.push("u_csr");
        add("pc_wb", "pc_normal", "pc_update");
        if (bit("rd_wen")) {
          add("inst", "rd", "rd_wen", "write", "decode_rd", "class_wb");
          if (bit("is_load")) add("load", "load_wb", "addr_load", "ir_load");
          else add("result_wb");
          if (current && !writes && this.trace.int(core + "rd", k) > 0)
            current.wb = { addr: this.trace.int(core + "rd", k), data: val("rd_data") };
        }
        // This WRITEBACK drives the inputs until the edge starting frame k+1.
        if (current && writes?.has(k + 1)) current.wb = writes.get(k + 1);
        if (bit("u_csr.csr_wen")) add("inst", "csr_addr", "csr_data", "wen", "class_csr");
        if (bit("d_mret")) add("inst", "mret");
      }
      const classes = state === 2 ? ["load", "store", "cbo", "alu_imm", "mul", "div", "csr"]
        : state === 3 ? ["store", "cbo", ...(bit("dbus_fault") && bit("dbus_fire") ? ["load"] : [])]
        : state === 5 && (bit("rd_wen") || bit("u_csr.csr_wen")) ? ["load", "csr"] : [];
      for (const name of classes) if (bit("is_" + name)) add("match_" + name, "decode_class");
      if (state === 6) {
        add("trap_record", "trap_pc");
        if (!bit("trap_halt")) add("mtvec", "pc_update");
      }
      const waiting =
        (state === 0 && bit("ibus_valid") && val("ibus_ready") === "0") ||
        (state === 3 && bit("dbus_valid") && val("dbus_ready") === "0");
      const previous = this.frames[k - 1];
      frame.busWaitCycles = waiting ? 1 + (previous?.state === state ? previous.busWaitCycles ?? 0 : 0) : 0;
      const detail = conditions[state]
        .slice(0, 3)
        .map((p) => p + "=" + val(p))
        .join(" · ");
      const action = {
        instruction: current?.id,
        kind: waiting ? "stall" : kinds[state],
        short: waiting ? "S" : glyphs[state],
        label: waiting ? name + " wait" : name,
        module: focus,
        detail,
        unit: current?.unit,
        cellDetail: state === 0 ? "I-Bus" : undefined
      };
      frame.actions = [action];
      this.cycleActions.set(k, [action]);
      if (!current) continue;
      frame.instructions.push(current.id);
      if (waiting) current.stalls.push(k);
      current.steps.push({ cycle: k, steps: [action] });
      if ((state === 5 || state === 6) && (!writes || k + 1 < json.cycles)) {
        current.complete = writes ? k + 1 : k;
        if (state === 6) current.fault = "trap";
        current = null;
      }
    }
    this.writeHistory = Array.from({length:32}, () => []);
    for (let k = 0; k + 1 < this.frames.length; k++) {
      const event = writes?.get(k + 1), frame = this.frames[k];
      if (!event && (writes || frame.name !== "Writeback" || !this.trace.bit(core+"rd_wen",k))) continue;
      const addr = event?.addr ?? this.trace.int(core+"rd",k);
      if (!(addr > 0 && addr < 32)) continue;
      // Legacy captures have no edge events. Check the write port against the
      // register bank after the edge, including writes of an unchanged value.
      const data = event?.data ?? this.trace.value(core+"rd_data",k);
      const stored = this.trace.value(core+"u_regfile.regs["+addr+"]",k+1);
      const verified = !!event || (stored != null && data != null && !/[xz]/i.test(stored+data) &&
        parseInt(stored,16) === parseInt(data,16));
      this.writeHistory[addr].push({cycle:k,row:frame.instructions[0],verified});
    }
    this.trace.instructions = this.rows;
  }
  stepSummary(step,k) {
    const {active,name}=this.frames[k];
    const value=pin=>this.trace.int(core+pin,k);
    const hex=pin=>{const n=value(pin);return n==null ? "—" : "0x"+n.toString(16);};
    if(step.kind==="stall") return step.label;
    if(name==="Execute" && value("u_div.start")===1)
      return "Start DIV · "+hex("u_div.dividend")+" ÷ "+hex("u_div.divisor");
    if(name==="Execute" && active.has("alu_result")) {
      const op=multiAluOperations[value("u_alu.alu_op")];
      const sign={ADD:"+",SUB:"−",SLL:"<<",SRL:">>",SRA:">>>",AND:"&",OR:"|",XOR:"^"}[op];
      return sign ? "ALU: "+hex("u_alu.alu_a")+" "+sign+" "+hex("u_alu.alu_b") : (op ?? "ALU")+" → "+hex("alu_result");
    }
    if(name==="Execute" && active.has("mul_result")) return "MUL → "+hex("mul_result");
    if(name==="Writeback" && value("rd_wen")===1 && value("rd")>0) return registerAliases[value("rd")]+" ← "+hex("rd_data");
    if(name==="Writeback") return "PC ← "+hex("npc_q");
    if(name==="Divide") return value("div_done")===1 ? "DIV → "+hex("div_result") : "Divide iteration";
    if(name==="Trap" && value("u_csr.trap_valid")===1) return "Write request · mcause ← "+hex("u_csr.trap_mcause");
    if(name==="Memory" && value("dbus_valid")===1) return "D-Bus · "+hex("dbus_addr");
    if(name==="Fetch" && value("ibus_valid")===1) return "I-Bus · "+hex("ibus_addr");
    if(name==="Decode") return "IR ← "+hex("ibus_rdata");
    return step.label;
  }

  cycleKind(k) {
    const f = this.frames[k];
    if (["Reset","Halt","Unknown"].includes(f.name)) return "other";
    if (f.name === "Trap") return "trap";
    if (f.busWaitCycles) return f.name === "Fetch" ? "ibus" : "dbus";
    if (f.name === "Divide" && this.trace.int(core+"div_done", k) === 0) return "div";
    return "run";
  }
  nextKeyCycle(k) {
    const last = this.frames.length - 1;
    let next = Math.min(k + 1, last);
    if (this.frames[k].name === "Reset") return next;
    const waiting = i => ["ibus","dbus","div"].includes(this.cycleKind(i));
    while (next < last && waiting(next)) next++;
    // Fetch acknowledgement precedes delivery of the instruction in Decode.
    if (this.frames[next-1]?.busWaitCycles && this.frames[next].name === "Fetch" &&
        this.trace.bit(core+"ibus_fire",next) && this.frames[next+1]?.name === "Decode")
      next++;
    return next;
  }
  immediateAt(k) {
    const frame=this.frames[k];
    if (!frame?.instructions.length || !["Decode","Execute","Divide","Memory","Writeback"].includes(frame.name)) return null;
    const decoded=decodeRiscvWord(this.trace.int(core+(frame.name==="Decode" ? "ibus_rdata" : "ir"),k));
    const entry=decoded.fields.find(([name])=>["imm","offset","shamt","imm[31:12]","zimm"].includes(name));
    return entry && {value:entry[0]==="imm[31:12]" ? Number(entry[1])*4096 : Number(entry[1]),
      signal:"imm_"+(entry[0]==="zimm" ? "z" : decoded.format.toLowerCase())};
  }
  operandSources(k) {
    const f = this.frames[k], row = this.rows[f.instructions[0]];
    if (!row || !["Decode","Execute","Divide","Memory","Writeback"].includes(f.name)) return [];
    const decoding = f.name === "Decode";
    const word = this.trace.int(core + (decoding ? "ibus_rdata" : "ir"), k);
    if (word == null) return [];
    return decodeRiscvWord(word).fields.filter(([field]) => field === "rs1" || field === "rs2").map(([field,alias]) => {
      const first = field === "rs1", addr = (word >>> (first ? 15 : 20)) & 31;
      const signal = decoding ? "u_regfile."+field+"_data" : first ? "a_q" : "b_q";
      const value = addr ? this.trace.value(core+signal,k) : "0";
      const producer = this.writeHistory[addr].findLast(w => w.cycle < k && w.row !== row.id);
      return {field,alias,addr,value,producer:producer?.verified ? producer : null};
    });
  }
  describeInstruction(r) {
    return `fetch T${r.fetch} · ${r.unit || "–"} · complete ${r.complete === null ? "–" : "T" + r.complete}`;
  }
  actionsFor(id, k) {
    const f = this.frames[k];
    return f?.instructions.includes(id) ? f.actions : [];
  }
  build(id) {
    return { cycles: this.rows[id]?.steps ?? [] };
  }
  values(names, k) {
    return names
      .filter((name) => this.trace.has(name))
      .map((name) => [name, formatValue(this.trace.value(name, k), this.trace.width(name))]);
  }
  conditionPins(k) {
    return (
      this.frames[k].name === "Reset" ? ["rst", "in_reset_vector"] : (conditions[this.frames[k].state] ?? ["rst"])
    ).map((pin) => core + pin);
  }
  transitionReason(k) {
    const f = this.frames[k],
      bit = (pin) => this.trace.bit(core + pin, k);
    if (f.name === "Reset") return "复位时 PC 取对齐后的复位向量，控制器进入 Fetch。";
    switch (f.state) {
      case 0:
        return bit("int_request")
          ? "中断请求优先于取指，保存中断原因。"
          : !bit("ibus_fire")
            ? "等待指令总线 valid / ready 握手。"
            : bit("ibus_fault")
              ? "取指握手报告访问异常。"
              : "取指握手完成，下一拍译码。";
      case 1:
        return "锁存指令字和两个源寄存器的读值。";
      case 2:
        return bit("ex_trap")
          ? "执行异常优先，锁存异常原因和值。"
          : bit("is_mem")
            ? "访存指令转入 Memory。"
            : bit("is_div")
              ? "除法或取余进入 Divide，等待除法器。"
              : "执行结果和下一 PC 就绪，转入 Writeback。";
      case 3:
        return !bit("dbus_fire")
          ? "等待数据总线 valid / ready 握手。"
          : bit("dbus_fault")
            ? "数据总线握手报告访问异常。"
            : "访存握手完成，转入 Writeback。";
      case 4:
        return bit("div_done") ? "除法器给出结果，锁存并转入 Writeback。" : "除法器尚未完成，保持 Divide。";
      case 5:
        return "PC 装入 npc_q，开始下一次取指。";
      case 6:
        return bit("trap_halt") ? "trap_halt 有效，进入 Halt。" : "异常入口选取 mtvec，重新取指。";
      default:
        return "控制器保持当前状态。";
    }
  }
}
