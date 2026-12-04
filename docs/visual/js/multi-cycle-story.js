import {cacheBusStory} from "./cache-bus-story.js";
import { multiAluOperations } from "./module-state.js?v=5e832a8284d1e9ce";
import { registerAliases } from "../../../interactive/proto-core-visual-lab/module-state-model.js?v=5e832a8284d1e9ce";

// Each view describes the same sampled interval. Register inputs in Tk become
// stored values on the rising edge into Tk+1; a replay action adds no clocks.
export function cycleStory(program, k) {
  const core = coreStory(program,k), bus = cacheBusStory(program.trace,k,program.phrase);
  return {brief:bus.brief && program.frames[k].busWaitCycles ? bus.brief : core.brief,
          text:bus.text ? core.text+program.phrase(""," ")+bus.text : core.text};
}

function coreStory(program, k) {
  const frame = program.frames[k], t = program.phrase;
  const sample = pin => program.trace.int("top.u_core." + pin, k);
  const hex = pin => { const n = sample(pin); return n == null ? "—" : "0x" + n.toString(16); };
  const story = (brief, zh, en) => ({brief, text:t(zh,en)});
  const unit = frame.actions[0]?.unit;
  const next = program.frames[k + 1]?.name;
  const result = (brief, zh, en) => {
    const decode = frame.active.has("decode_class")
      ? t("u_decode 译码 IR 中的指令，Instruction Class 根据译码结果选择执行通路。","u_decode decodes IR. Instruction Class selects the execution path from the decoded flags. ")
      : t("u_decode 对 IR 中的指令做组合译码。","u_decode decodes the instruction held in IR. ");
    return {brief, text:decode + t(zh,en) + (next ? t("下一拍进入 "+next+"。"," The next sample is "+next+".") : "")};
  };
  switch (frame.name) {
    case "Reset":
      return story(t("复位 · 装入复位向量","Reset · load reset vector"),"复位有效，PC 从对齐的复位向量起步；复位释放后开始取指。","Reset selects the aligned reset vector for PC. Fetch starts after reset is released.");
    case "Fetch":
    case "Memory": {
      const fetch = frame.name === "Fetch", bus = fetch ? "I-Bus" : "D-Bus", p = fetch ? "ibus" : "dbus";
      const addr = hex(p+"_addr"), request = fetch ? t("取指","fetch") : sample("dbus_write") === 1 ? t("写入","store") :
        sample("is_cbo") === 1 ? t("缓存操作","cache operation") : t("读取","load");
      if (fetch && sample("int_request") === 1) return story(t("中断优先，暂停取指","Interrupt takes priority"),"中断请求阻止本次取指，核心保存原因并进入 Trap。","An interrupt suppresses this fetch. The core captures the cause for Trap.");
      if (sample(p+"_fire") === 1) {
        const fault = sample(p+"_fault");
        const outcome = fault === 1 ? t("总线报告访问异常，准备进入 Trap。","The bus reports an access fault for Trap handling.") :
          fault !== 0 ? t("故障位未知。","The fault bit is unknown.") : fetch ?
          t("下一拍接收指令字并预读 Regfile。","The next cycle latches the instruction word and pre-reads the register file.") :
          t("请求完成，进入 Writeback。","The accepted request advances to Writeback.");
        return {brief:bus+t(" 握手 · "," accepted · ")+addr,text:t(bus+" 接受地址 "+addr+" 的"+request+"请求。",bus+" accepts the "+request+" at "+addr+". ")+outcome};
      }
      if (frame.busWaitCycles) return story(bus+t(" 等待 · "," wait · ")+addr,
        bus+" 已送出地址 "+addr+"，接收方尚未就绪，保持"+request+"请求（第 "+frame.busWaitCycles+" 拍）。",
        bus+" holds the "+request+" at "+addr+" until the receiver is ready (wait cycle "+frame.busWaitCycles+").");
      return story(bus+t(" · 未见握手"," · no handshake"),"当前采样没有显示 "+bus+" 成功握手。","No accepted "+bus+" request is visible in this sample.");
    }
    case "Decode": {
      const word = hex("ibus_rdata");
      return story(t("I-Bus 返回指令 · 预读 Regfile","I-Bus return · Regfile pre-read"),
        "RTL 状态 S_DECODE：I-Bus 返回指令字 "+word+"。其中的 rs1/rs2 位直接选通 Regfile 两个读口；拍末上升沿把指令锁存到 IR，把读值锁存到 a_q / b_q。下一拍才由 u_decode 组合译码。",
        "In RTL state S_DECODE, I-Bus returns "+word+". Its rs1/rs2 fields select the two Regfile read ports. At the rising edge IR captures the word and a_q / b_q capture the read values. u_decode decodes IR in Execute.");
    }
    case "Execute": {
      if (unit === "trap") return result(t("捕获异常 · ","Capture exception · ")+hex("ex_cause"),
        "执行检查发现异常，时钟沿锁存原因 "+hex("ex_cause")+" 和故障值 "+hex("ex_tval")+"。",
        "Execution detects an exception. The edge captures cause "+hex("ex_cause")+" and trap value "+hex("ex_tval")+".");
      if (unit === "mret") return result("mepc → next PC", "MRET 选择 mepc "+hex("mepc")+" 作为返回地址，留待写回沿更新 PC。",
        "MRET selects mepc "+hex("mepc")+" as the return address for the writeback edge.");
      if (unit === "div") {
        const args = hex("u_div.dividend")+" ÷ "+hex("u_div.divisor");
        return result((sample("u_div.start")===1 ? t("启动 DIV · ","Start DIV · ") : "DIV · ")+args,
          "a_q / b_q 提供被除数和除数 "+args+"。"+(sample("u_div.start")===1?"启动信号有效，除法器接收操作数。":""),
          "a_q / b_q supply the dividend and divisor "+args+"."+(sample("u_div.start")===1?" The asserted start input launches the divider.":""));
      }
      if (unit === "mul") return result("MUL → "+hex("mul_result"),"乘法器接收 a_q / b_q，结果 "+hex("mul_result")+" 在拍末锁存供写回。",
        "The multiplier takes a_q and b_q. Its result "+hex("mul_result")+" is latched for writeback.");
      if (unit === "lsu") {
        const offset = sample("is_cbo")===1 ? "0" : sample("is_store")===1 ? "imm_s" : "imm_i";
        const expr = "a_q + "+offset+" → "+hex("mem_addr");
        return result(expr,"地址通路计算 "+expr+"，拍末锁存地址供 D-Bus 使用。",
          "Address generation computes "+expr+". The edge latches the address for D-Bus.");
      }
      if (unit === "csr") return result("CSR → "+hex("csr_rdata"),
        "选中的 CSR 提供旧值 "+hex("csr_rdata")+" 供写回。"+(sample("csr_write")===1?"操作数生成待写入值 "+hex("csr_new")+"。":""),
        "The selected CSR supplies its old value "+hex("csr_rdata")+" for writeback."+(sample("csr_write")===1?" Its operand produces the pending write value "+hex("csr_new")+".":""));
      if (unit === "branch") return result("next PC → "+hex("npc"),
        "分支/跳转逻辑选择下一 PC "+hex("npc")+"，拍末锁存目标，写回沿再更新 PC。",
        "Branch/jump logic selects next PC "+hex("npc")+". The execution edge latches the target for the writeback edge.");
      if (["d_fence","d_fencei","d_wfi"].some(pin=>sample(pin)===1)) return result("next PC → "+hex("npc"),
        "系统指令准备下一 PC "+hex("npc")+"。","The system instruction prepares next PC "+hex("npc")+".");
      const op = multiAluOperations[sample("u_alu.alu_op")] ?? "ALU";
      const sign = {ADD:"+",SUB:"−",SLL:"<<",SRL:t("逻辑右移","shift right logical"),SRA:t("算术右移","shift right arithmetic"),XOR:"^",AND:"&",OR:"|",SLT:"<s",SLTU:"<u"}[op];
      const b = sample("u_alu.alu_b");
      const operand = ["SLL","SRL","SRA"].includes(op) && b != null ? String(b & 31) : hex("u_alu.alu_b");
      const expr = sign ? hex("u_alu.alu_a")+" "+sign+" "+operand : op+" "+hex("u_alu.alu_b");
      const inputs = sample("is_alu_imm")===1 ? "a_q / imm_i" : sample("d_lui")===1 ? "imm_u" : sample("d_auipc")===1 ? "PC / imm_u" : "a_q / b_q";
      return result("ALU: "+expr, "ALU 的输入来自 "+inputs+"，计算 "+expr+" = "+hex("alu_result")+"。拍末锁存结果和下一 PC。",
        "The ALU takes "+inputs+" and computes "+expr+" = "+hex("alu_result")+". The edge latches the result and next PC.");
    }
    case "Divide": {
      const cnt = sample("u_div.cnt");
      if (sample("div_done")===1) return story("DIV → "+hex("div_result"),"除法器给出结果 "+hex("div_result")+"，拍末锁存供写回。","The divider presents "+hex("div_result")+". The edge captures it for writeback.");
      const progress = sample("u_div.busy")===1 && cnt!=null && cnt<=32 ? (32-cnt)+"/32" : "—";
      return story("DIV · "+progress,"除法器迭代进度 "+progress+"，核心等待 div_done。","Divider progress is "+progress+". The core waits for div_done.");
    }
    case "Writeback": {
      const rd = sample("rd"), pc = hex("npc_q");
      const write = sample("rd_wen")===1 && rd>0 ? registerAliases[rd]+" ← "+hex("rd_data") : "";
      const csr = sample("u_csr.csr_wen")===1 ? "CSR ← "+hex("u_csr.csr_wdata") : sample("d_mret")===1 ? t("恢复中断状态","restore interrupt state") : "";
      const inputs = [write,csr,"PC ← "+pc].filter(Boolean).join(" · ");
      return story(write || "PC ← "+pc,"写回输入已就绪："+inputs+"。拍末上升沿更新，下一次取指使用新 PC。",
        "Writeback drives "+inputs+". The rising edge updates the registers for the next fetch.");
    }
    case "Trap": {
      const cause = hex("u_csr.trap_mcause");
      return story("mcause ← "+cause,"本拍驱动 CSR 写端口，拍末上升沿锁存 mepc 和 mcause "+cause+"。"+(next==="Halt"?"沿后停机。":next==="Fetch"?"沿后 PC 转向 mtvec "+hex("mtvec")+"。":""),
        "The trap inputs request a write to mepc and mcause "+cause+"."+(next==="Halt"?" The core halts after the edge.":next==="Fetch"?" After the edge PC takes mtvec "+hex("mtvec")+".":""));
    }
    case "Halt": return story(t("核心已停机","Core halted"),"控制器停在 Halt，暂停指令执行。","The controller remains in Halt and instruction execution is stopped.");
    default: return story("—","采样不足，无法识别本拍状态。","The sample does not identify the controller state.");
  }
}
