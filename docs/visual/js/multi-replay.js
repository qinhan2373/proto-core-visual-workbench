import {cacheBusStory} from "./cache-bus-story.js";
// Project one dynamic instruction onto the shared replay panel. S_WRITEBACK and
// S_TRAP drive writes; the following sampled edge is where their effects appear.
import { axiPhase, channelState, payloadSignature, physicalChannels } from "./multi-bus.js?v=5e832a8284d1e9ce";
import { formatValue } from "./data.js?v=5e832a8284d1e9ce";
import { registerAliases } from "../../../interactive/proto-core-visual-lab/module-state-model.js?v=5e832a8284d1e9ce";

const core = "top.u_core.";
const phaseKinds = { Fetch: "if", Decode: "id", Execute: "ex", Memory: "ex", Divide: "ex", Writeback: "wb", Trap: "bad" };

export class MultiReplay {
  constructor(program, links) {
    this.program = program;
    this.links = links;
    this.axiChannels = Object.entries(links).filter(([id, edge]) =>
      id.includes("u_axi_arbiter") && edge.signals?.length).flatMap(([id, edge]) =>
      physicalChannels({id, ...edge}).channels.map(channel => ({id, edge, channel})));
  }

  describeStep(step, cycle) {
    const t=this.program.phrase, k=cycle.cycle;
    const v=name=>{
      const sample=step.values.find(pin=>pin.name===name);
      return /^[0-9a-f]+$/i.test(sample?.value ?? "") ? "0x"+parseInt(sample.value,16).toString(16) : "—";
    };
    if (step.axiPhase) {
      const names = {"top":"External AXI","top.u_axi_arbiter":"AXI Arbiter",
                     "top.g_icache.u_icache":"I-Cache","top.g_dcache.u_dcache":"D-Cache"};
      const route = step.routeNodes.map(n=>names[n]);
      return cacheBusStory(this.program.trace,k,t,step.axiPhase,route).text ||
        route.join(" → ")+" · AXI "+step.axiPhase.toUpperCase();
    }
    if (cycle.postEdge) {
      const names={pc:"PC",mstatus_val:"mstatus",mcause_r:"mcause",mtval_r:"mtval"};
      const readings=step.values.filter(s=>s.name!=="csr_addr" || !step.values.some(v=>v.name==="csr_rdata")).map(s=>{
        if (s.name==="csr_rdata") return "CSR["+v("csr_addr")+"] = "+v(s.name);
        if (s.name===step.gpr) return s.name+" ← "+formatValue(s.value,s.width).replaceAll(" ","");
        return (names[s.name] ?? s.name)+" = "+(s.width===1 ? s.value : v(s.name));
      });
      return t("上升沿后，"+readings.join("，")+"。","After the rising edge: "+readings.join(", ")+".");
    }
    if (step.label.startsWith("GPR write input") || step.label==="CSR write input" || step.label==="Restore interrupt state") {
      let input;
      if (step.label==="Restore interrupt state") input=t("mret 恢复中断状态","mret restores interrupt state");
      else if (step.label==="CSR write input") input="CSR ← "+v("csr_wdata");
      else input=step.label.split(" · ")[1]+" ← "+v("rd_data");
      if (step.values.some(s=>s.name==="npc_q"))
        return t(input+"，下一 PC 为 "+v("npc_q")+"，两者在拍末上升沿更新。",
          input+" and PC ← "+v("npc_q")+" at the same rising edge.");
      return t(input+"，在拍末上升沿生效。",input+" at the rising edge.");
    }
    switch (step.label) {
      case "Returned instruction": return t("I-Bus 将指令字 "+v("ibus_rdata")+" 送到 IR 输入，拍末上升沿锁存。",
        "I-Bus presents "+v("ibus_rdata")+" at the IR input. IR captures it on the rising edge.");
      case "Select register read ports": return t("返回指令字的 rs1/rs2 位直接选通 Regfile 两个读口。",
        "The rs1/rs2 bit fields of the returned word select both Regfile read ports.");
      case "Register read ports": return t("拍末上升沿将两个读口的值锁存为 a_q = "+v("rs1_data")+"、b_q = "+v("rs2_data")+"，供后续执行使用。",
        "At the rising edge a_q captures "+v("rs1_data")+" and b_q captures "+v("rs2_data")+" from the read ports for execution.");
      case "Decode latched IR": case "Decode held IR": return t("IR 中的 "+v("inst")+" 进入 u_decode；组合逻辑提取立即数并匹配操作码。",
        "u_decode decodes "+v("inst")+" from IR. Its combinational logic extracts immediates and matches the opcode.");
      case "Classify instruction": return t("Instruction Class 汇总译码匹配，本拍 "+step.values[0].name+" 有效。",
        "Instruction Class combines decoder matches. "+step.values[0].name+" is asserted this cycle.");
      case "ALU register operands": return t("操作数锁存器向 ALU 提供下方采样的寄存器操作数。","The operand latches supply the sampled register inputs below to the ALU.");
      case "ALU immediate": {
        const ir=this.program.trace.int(core+"ir",k);
        if (ir!=null && (ir & 127)===0x13 && [1,5].includes(ir>>>12 & 7)) {
          const count=ir>>>20 & 31;
          return t("移位器使用立即数的低五位，本拍移动 "+count+" 位。",
            "The shifter uses the low five immediate bits, shifting by "+count+" positions.");
        }
        return t("ALU 的第二操作数选用译码器提取的立即数 ","The ALU selects the decoded immediate as its second operand: ")+v(step.values[0]?.name);
      }
      case "ALU result": case "Multiply result": return t("执行单元输出 ","The execution unit produces ")+v(step.values[0]?.name)+t("，拍末锁存供写回。"," for capture at the edge and later writeback.");
      case "Next PC": return t("写回沿将 npc_q = "+v("npc_q")+" 装入 PC；本拍采到的 PC 仍是 "+v("pc")+"。",
        "The writeback edge loads npc_q ("+v("npc_q")+") into PC. The current sample still reads "+v("pc")+".");
      case "Divider operands": case "Multiply operands": case "Branch operands": case "Address base":
        return t("操作数锁存器驱动 "+step.target+" 的输入，数值见下方采样。","The operand latches drive "+step.target+" with the sampled inputs below.");
      case "CSR register source": case "CSR immediate source": return t("CSR 修改逻辑取本拍选中的源操作数，生成待写入值。",
        "CSR update logic takes the selected source operand to form the pending write value.");
      case "Divider class": return t("译码分类选择除法器，是否启动由 start 采样确认。","The instruction class selects the divider. The start input qualifies the launch.");
      case "CSR read": return t("CSR 读口给出旧值 ","The CSR read port supplies the old value ")+v("csr_rdata");
      case "CSR write value": return t("CSR 修改逻辑生成 ","CSR update logic produces ")+v("csr_new")+t("，先锁存，写回拍再驱动 CSR。",". The edge latches it for the CSR write port in Writeback.");
      case "Branch target": return t("分支选择逻辑将目标 ","Branch logic sends target ")+v("target")+t(" 送往下一 PC 选择器。"," to the next-PC selector.");
      case "Sequential PC": return t("选择顺序地址 PC + 4，下一地址为 ","The sequential path selects PC + 4, giving ")+v("pc_plus4");
      case "Fault address": case "Faulting target": case "Faulting instruction": case "Faulting PC":
        return t("异常记录逻辑接收 ","Trap recording logic receives ")+step.values.map(s=>s.name+" = "+v(s.name)).join(", ");
      case "Trap cause and value": return t("异常写端口提供 mcause 和 mtval。写入在本拍结束的上升沿生效。",
        "The trap port drives mcause and mtval. The CSR registers capture them on the rising edge.");
      case "Trap vector": return t("PC 选择器取 mtvec，时钟沿后从 ","The PC mux selects mtvec. After the edge fetch resumes at ")+v("mtvec")+t(" 取指。",".");
      case "Store register operand": case "Store operand · wait": return t("b_q 提供本次写请求的数据 ","b_q supplies the store operand ")+v("b_q");
      case "PC operand": return t("AUIPC 将 PC 作为 ALU 的第一个操作数。","AUIPC selects PC as the first ALU operand.");
      case "Interrupted": return t("采样中这条指令的活动到此结束。","This is the last observed activity for this instruction.");
      case "End of capture": return t("采样在确认完成沿之前结束。","The capture ends before the completion edge is observed.");
      case "Load return": return t("D-Bus 提供读回数据，经对齐和扩展后送往写回口。","D-Bus supplies the load data for alignment and extension before writeback.");
    }
    return this.program.transitionReason(k);
  }

  instructions() { return this.program.rows; }

  samples(k, pins) {
    return this.samplePaths(k, pins.split(" ").filter(Boolean).map(name => core + name));
  }

  samplePaths(k, paths) {
    const t = this.program.trace;
    return paths.flatMap(path => {
      if (!t.has(path)) return [];
      const width = t.width(path), value = t.value(path, k);
      return [{ name: path.split(".").at(-1), path, width, value, label: formatValue(value, width) }];
    });
  }

  settledStep(record,k,label,trapped) {
    const step={kind:trapped ? "trap" : "complete",label,module:trapped ? "u_csr" : "pc",cursorNodes:["pc"],values:[]};
    const {trace}=this.program;
    if (record.wb) {
      const {addr,data,cycle}=record.wb;
      const [stored]=this.samples(k,`u_regfile.regs[${addr}]`);
      // Older captures have only the write port. Confirm it against the register after the edge.
      const confirmed=stored && /^[0-9a-f]+$/i.test(data) && trace.int(stored.path,k)===parseInt(data,16);
      if (cycle===k || confirmed) {
        step.gpr=registerAliases[addr]+" (x"+addr+")";
        const sample=stored ?? {width:32,value:data,label:formatValue(data,32)};
        step.values.push({...sample,name:step.gpr});
        step.cursorNodes.push("u_regfile");
      }
    }
    let pins="";
    if (trapped) pins="u_csr.mepc u_csr.mcause_r u_csr.mtval_r u_csr.mstatus_val halted";
    else if (trace.bit(core+"u_csr.csr_wen",k-1)) pins="u_csr.csr_addr u_csr.csr_rdata";
    else if (trace.bit(core+"u_csr.mret",k-1)) pins="u_csr.mstatus_val";
    if (pins) {
      step.cursorNodes.push("u_csr");
      step.values.push(...this.samples(k,pins));
    }
    step.values.push(...this.samples(k,"pc"));
    return step;
  }

  // Either side of the arbiter can handshake independently. Join two sampled
  // hops only when their channel, payload and intermediate endpoint agree.
  axiSteps(k) {
    const trace = this.program.trace, steps = [];
    for (const {id, edge, channel} of this.axiChannels) {
      if (channelState(channel, trace, k) !== "fired") continue;
      const phase = axiPhase(channel.control.src);
      if (!phase) continue;
      const returnChannel = phase === "r" || phase === "b";
      const from = returnChannel ? edge.to : edge.from, to = returnChannel ? edge.from : edge.to;
      const paths = channel.payload.map(f => f.src).filter(p => /(?:addr|data|resp|strb)$/.test(p));
      const values = this.samplePaths(k, paths);
      if (!values.length) continue;
      const signature = payloadSignature(values);
      const neighbor = steps.find(s => s.axiPhase === phase && s.signature === signature &&
        (s.routeNodes.at(-1) === from || s.routeNodes[0] === to));
      if (neighbor) {
        if (neighbor.routeNodes.at(-1) === from) neighbor.routeNodes.push(to);
        else neighbor.routeNodes.unshift(from);
        neighbor.linkIds.push(id);
        neighbor.module = neighbor.routeNodes[0];
        neighbor.target = neighbor.routeNodes.at(-1);
      } else {
        steps.push({kind:"evidence", label:"AXI "+phase.toUpperCase()+" handshake", evidence:"handshake",
          axiPhase:phase, signature, module:from, target:to, routeNodes:[from,to], linkId:id, linkIds:[id],
          values:[...values, ...this.samplePaths(k,[channel.control.src,channel.ready])], animatable:true});
      }
    }
    return steps;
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
      const steps=[this.settledStep(record,k,label,trapped)];
      cycles.push({cycle:k, index:cycles.length + 1, postEdge:before.name, phase:{text:label, kind:trapped ? "bad" : "done"}, steps, state:[]});
    } else {
      const endOfTrace = k === this.program.frames.length;
      last.steps.push({kind:"level", label:endOfTrace ? "End of capture" : "Interrupted",
        detail:endOfTrace ? "The capture ends here, before a completion edge was observed." : "This instruction's sampled activity ends here.", values:[]});
    }
    const start = cycles[0].cycle, end = cycles.at(-1).cycle;
    const timing = `T${start}–T${end} · ${end-start} elapsed clocks · ${cycles.length} samples`;
    const nodes=new Set(), links=new Set();
    for(const cycle of cycles) for(const step of cycle.steps){
      step.hasSampledActivity = step.values.some(v => v.value != null && !/^[xz]+$/i.test(v.value));
      if (!step.animatable) {
        if (!step.hasSampledActivity) step.sampleNote = "No known sample for this action";
        else if (cycle.postEdge) step.sampleNote = "Post-edge register sample · no cross-module wire";
        else if (step.stalled) step.sampleNote = "Waiting for handshake · no transfer";
        else if (step.kind === "wb" && step.module === "npc_q") step.sampleNote = "In-block register update · no cross-module wire";
        else step.sampleNote = "Signal sample · no cross-module transfer";
      }
      if (!step.hasSampledActivity) continue;
      for(const node of step.cursorNodes ?? [...(step.routeNodes ?? []),step.module,step.target,step.router]) if(node) nodes.add(node);
      for(const link of step.linkIds ?? [step.linkId]) if(link) links.add(link);
    }
    for (const {cycle} of record.steps) {
      const active = this.program.frames[cycle].active;
      if (!active.has("decode_class")) continue;
      nodes.add("instruction_class");
      links.add("decode_class");
      for (const id of active) if (id.startsWith("match_")) links.add(id);
    }
    return {inst:id, record, unit:record.unit, start, end, total:cycles.length, timing, cycles,replayFootprint:{nodes,links}};
  }

  cycle(record, k, index) {
    const frame = this.program.frames[k], trace = this.program.trace, steps = [];
    const bit = pin => trace.bit(core + pin, k);
    const add = (kind, label, module, pins, linkId, evidence) => {
      const edge = this.links[linkId];
      const values = this.samples(k, pins);
      steps.push({kind:evidence ? "evidence" : kind, label, module:edge?.from ?? module,
        target:edge?.to, linkId, evidence, values, stalled:evidence === "wait",
        animatable:!!edge && !!evidence && evidence !== "wait" && values.length > 0});
    };
    const data = (label, link, pins) => add("evidence", label, null, pins, link, "data");
    const bus = name => {
      const mem = name === "dbus", valid = bit(name + "_valid");
      const ready = trace.value(core + name + "_ready", k);
      const evidence = valid && ready === "1" ? "handshake"
        : valid && ready === "0" ? "wait" : null;
      const label = mem ? (bit("dbus_write") ? "Store request" : trace.int(core+"dbus_cbo", k) > 0 ? "Cache request" : "Data request") : "Fetch request";
      const pins = [name+"_addr", name+"_valid", name+"_ready", ...(mem && bit("dbus_write") ? ["dbus_wdata","dbus_wmask"] : [])];
      const link = evidence ? "top.u_core>top.u_" + name + "_router" : null;
      add("level", evidence === "wait" ? label+" · wait" : label, name, pins.join(" "), link, evidence);
      if (evidence) steps.at(-1).router = "top.u_"+name+"_router";
      if (evidence === "handshake" && bit(name+"_fault"))
        add("trap", "Access fault", "trap", name+"_fault "+name+"_addr");
    };
    switch (frame.name) {
      case "Fetch":
        bus("ibus");
        break;
      case "Decode":
        data("Returned instruction", "word", "ibus_rdata");
        steps.at(-1).router = "top.u_ibus_router";
        data("Select register read ports", "rs", "u_regfile.rs1_addr u_regfile.rs2_addr");
        data("Register read ports", "read", "u_regfile.rs1_data u_regfile.rs2_data");
        break;
      case "Execute":
        if (this.program.frames[k-1]?.name === "Decode") data("Decode latched IR", "inst", "u_decode.inst");
        else add("level", "Decode held IR", "u_decode", "u_decode.inst");
        for (const id of frame.active) {
          const flag = this.links[id]?.classFlag;
          if (flag && id.startsWith("match_") && bit(flag))
            add("level", "Classify instruction", "instruction_class", flag, id);
        }
        switch (record.unit) {
          case "div":
            data("Divider operands", "op_u_div", "u_div.dividend u_div.divisor");
            add("level", "Divider class", "u_div", "is_div", "class_div");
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
              if (frame.active.has("pc_next")) data("Sequential PC", "pc_next", "pc_plus4");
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
        if (frame.active.has("op_dbus")) {
          const ready = trace.int(core+"dbus_ready", k);
          const evidence = bit("dbus_valid") && bit("dbus_write") ? ["wait","data"][ready] : null;
          add("level", evidence === "wait" ? "Store operand · wait" : "Store register operand",
            "dbus", "b_q", "op_dbus", evidence);
        }
        break;
      case "Divide":
        if (bit("div_done")) data("Divider result", "div_result", "u_div.result u_div.done");
        else add("level", "Divide iteration", "u_div", "u_div.cnt u_div.quot u_div.rem u_div.busy");
        break;
      case "Writeback": {
        const addr = trace.int(core+"rd", k);
        if (bit("is_load")) {
          data("Load return", "load", "dbus_rdata");
          steps.at(-1).router = "top.u_dbus_router";
        }
        const beforeWrites=steps.length;
        if (bit("rd_wen") && addr > 0) data("GPR write input · x"+addr, "write", "rd_data");
        if (bit("u_csr.csr_wen")) data("CSR write input", "csr_data", "u_csr.csr_wdata");
        if (bit("u_csr.mret")) add("exec", "Restore interrupt state", "u_csr", "u_csr.mret mepc");
        if (steps.length===beforeWrites) add("wb", "Next PC", "npc_q", "npc_q pc");
        else {
          const write=steps.at(-1);
          write.values.push(...this.samples(k,"npc_q"));
          write.cursorNodes=[write.module,write.target,"npc_q","pc"].filter(Boolean);
        }
        break;
      }
      case "Trap":
        data("Trap cause and value", "trap_record", "u_csr.trap_mcause u_csr.trap_mtval");
        data("Faulting PC", "trap_pc", "u_csr.trap_mepc");
        if (frame.active.has("mtvec")) data("Trap vector", "mtvec", "mtvec");
        add("trap", "Trap CSR inputs", "u_csr", "u_csr.trap_mcause u_csr.trap_mepc u_csr.trap_mtval trap_halt mtvec");
        break;
    }
    steps.unshift(...this.axiSteps(k));
    const wait = steps.some(step => step.stalled);
    const waitGroup=frame.busWaitCycles ? frame.name+" wait" :
      frame.name==="Divide" && trace.int(core+"u_div.busy",k)===1 && trace.int(core+"div_done",k)===0 ? "Divide wait" : null;
    return {cycle:k, index, waitGroup, phase:{text:wait ? frame.name+" wait" : frame.stageLabel,
      kind:wait ? "stall" : phaseKinds[frame.name]}, steps, state:[]};
  }
}
