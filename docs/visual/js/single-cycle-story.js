import {cacheBusStory} from "./cache-bus-story.js";
import {phrase} from "./workbench-i18n.js?v=5e832a8284d1e9ce";
import {decodeFields} from "./replay.js?v=si-canvas-2";
import {registerAliases} from "../../../interactive/proto-core-visual-lab/module-state-model.js?v=5e832a8284d1e9ce";

const core = "top.u_core.";
const hex = raw => /^[0-9a-f]+$/i.test(raw ?? "") ? "0x"+Number.parseInt(raw,16).toString(16) : "—";
const reg = n => n == null ? "—" : registerAliases[n]+" (x"+n+")";

function holdReason(frame) {
  const clauses = frame.gate.reasons.map(reason => {
    switch (reason.id) {
      case "hazard": {
        const names = reason.label.startsWith("Waiting for ") ? reason.label.slice(12) : "";
        if (!names) return phrase("Scoreboard 检测到寄存器相关","Scoreboard detects a register dependency");
        return phrase("等待寄存器 "+names+" 解除 Scoreboard 占用","Scoreboard still holds "+names);
      }
      case "flight": {
        const unit = reason.label.replace(" in flight","");
        return phrase(unit+" 尚未完成",unit+" is still executing");
      }
      case "memory": return phrase("LSU 正在处理访存","LSU is servicing memory");
      case "ready": return phrase("目标单元尚未就绪","the target unit is not ready");
      case "kill": return phrase("执行级撤销了当前派发","the execute stage cancels issue");
      case "trap": return phrase("异常控制阻止派发","trap control holds issue");
    }
  }).filter(Boolean);
  return clauses.join(phrase("，","; ")) || phrase("本拍未接受队头指令","the head instruction was not accepted");
}

export function pipelineStory(program,k,short=false) {
  const core = corePipelineStory(program,k), bus = cacheBusStory(program.trace,k,phrase);
  if (short && bus.brief && program.frames[k].phase === "fetch-wait")
    return phrase("I-Bus 等待","I-Bus wait")+" · "+bus.brief;
  const extra = short ? bus.brief : bus.text;
  return extra ? core+" · "+extra : core;
}

function corePipelineStory(program,k) {
  const f = program.frames[k], trace = program.trace;
  const addr = name => hex(trace.value(core+name,k));
  const issue = trace.eventsAt(k).find(e=>e.kind==="dispatch");
  switch (f.phase) {
    case "issue": return issue ? phrase("I"+issue.inst+" 派发至 ","Issue I"+issue.inst+" to ")+issue.unit.toUpperCase() :
      phrase("Dispatch 已接受队头指令","Dispatch accepts the head instruction");
    case "redirect": return phrase("取指改从 ","Redirect fetch to ")+addr("ifu_redirect_pc");
    case "fetch-wait": return phrase("IFU 等待 I-Bus 接受地址 ","IFU waits for I-Bus to accept ")+addr("u_ifu.ibus_addr");
    case "memory": return trace.bit(core+"u_lsu.dbus_valid",k) && trace.int(core+"u_lsu.dbus_ready",k)===0 ?
      phrase("LSU 等待 D-Bus 接受地址 ","LSU waits for D-Bus to accept ")+addr("u_lsu.dbus_addr") : holdReason(f);
    case "busy": case "hazard": case "held": return holdReason(f);
    case "trap": {
      const entry=trace.eventsAt(k).find(e=>e.kind==="trap");
      if (entry) return phrase("异常入口 · ","Trap entry · ")+"mcause "+hex(entry.mcause)+
        (trace.bit(core+"ifu_redirect_valid",k) ? " · PC → "+addr("ifu_redirect_pc") : "");
      return trace.bit(core+"u_dispatch.undef_fire",k) ? phrase("接收非法指令，启动异常处理","Illegal instruction accepted for trap handling") :
        phrase("异常控制接管流水线","Trap control takes over the pipeline");
    }
    case "idle": return phrase("派发口没有有效指令","No valid instruction at Dispatch");
    case "reset": return phrase("流水线复位，等待开始取指","Pipeline in reset, awaiting fetch");
    case "halt": return phrase("核心停机，停止派发","Core halted; issue stopped");
    default: return phrase("本拍派发状态未采到","Dispatch state unavailable in this sample");
  }
}

export function instructionStory(program,step,k,row) {
  const core = coreInstructionStory(program,step,k,row), {trace,frames} = program;
  let bus;
  if (!trace.meta?.socScene) {
    bus = cacheBusStory(trace,k,phrase);
  } else {
    // A bus-related step still needs an instruction-tagged channel handshake.
    const ownsBus = step.fetchWait || step.busWait || step.linkId?.includes("axi");
    const cache = step.linkId === "icache--axi" ? "I-Cache" : step.linkId === "dcache--axi" ? "D-Cache" : null;
    if (ownsBus && cache && step.axiPhase && Number.isInteger(row?.id) && frames[k]?.transfers.some(t =>
      t.instruction === row.id && t.link === step.linkId && t.state === "fired" && t.validPort === "axi_"+step.axiPhase+"valid")) {
      bus = cacheBusStory(trace,k,phrase,step.axiPhase,[cache,"AXI Arbiter"]);
    }
  }
  return bus?.text ? core+phrase(" 同一拍，"," This cycle, ")+bus.text : core;
}

function coreInstructionStory(program, step, k, row) {
  if (!row) return corePipelineStory(program,k);
  const trace=program.trace, frame=program.frames[k], unit=(row.unit || "EX").toUpperCase();
  const v = pin => hex(trace.value(core+pin,k));
  const id="I"+row.id, pc=hex(row.pc);
  const fields=decodeFields(row.inst);
  const sources=[fields?.usesRs1 && reg(fields.rs1), fields?.usesRs2 && reg(fields.rs2)].filter(Boolean).join(phrase("、",", "));
  if (step.fetchWait) return phrase("IFU 保持 "+pc+" 的取指请求，等待 I-Bus 握手。","IFU holds its fetch request at "+pc+" until I-Bus accepts it.");
  if ((step.kind==="evidence" && step.label==="Issue") || step.kind==="dispatch") {
    if (step.label==="Output Dispatch") return phrase("IFU 将 "+pc+" 的 "+id+" 交给 Dispatch。","IFU hands "+id+" at "+pc+" to Dispatch.");
    return phrase("Dispatch 将 "+id+" 派发至 "+unit+"。","Dispatch issues "+id+" to "+unit+". ")+
      (sources ? phrase("这条指令读取 "+sources+"。","It reads "+sources+".") : "");
  }
  switch(step.kind) {
    case "fetch": return phrase("IFU 发出 "+pc+" 的取指请求。","IFU requests the instruction at "+pc+".");
    case "fetch-return": return phrase("IFU 收到 "+pc+" 的指令字 "+hex(row.inst)+"。","IFU receives instruction word "+hex(row.inst)+" for "+pc+".");
    case "ifu-skid": return phrase("取指缓冲暂存 "+id+"，等待后续处理。","The IFU skid buffer holds "+id+" pending further processing.");
    case "ifu-hold": case "dispatch-wait": return phrase(id+" 已在队列中，等待派发。",id+" is queued and waiting to issue.");
    case "stall": return phrase(id+" 停在派发口：",id+" held at Dispatch: ")+holdReason(frame)+phrase("。",".");
    case "wb": {
      if (!row.wb || row.wb.cycle!==k) break;
      const {port,addr,data}=row.wb;
      return phrase(unit+" 通过 "+port+" 将 "+hex(data)+" 写回 "+reg(addr)+"。",
        unit+" writes "+hex(data)+" to "+reg(addr)+" through "+port+".")+
        (row.retired && row.complete===k ? phrase("本拍提交。"," The instruction retires this cycle.") : "");
    }
    case "score-mark": case "score-clear": {
      const mark=step.kind==="score-mark";
      return phrase("Scoreboard "+(mark?"占用":"释放")+"目的寄存器 "+reg(row.rd)+"。",
        "Scoreboard "+(mark?"reserves ":"releases ")+reg(row.rd)+".");
    }
    case "exec":
      if(unit==="DVU" && frame.division) return phrase("DVU 正在迭代，已完成 ","DVU is iterating, completed ")+(frame.division.rounds ?? "—")+"/32"+phrase(" 轮。"," rounds.");
      if(unit==="LSU" && trace.bit(core+"u_lsu.dbus_valid",k)) {
        const addr=v("u_lsu.dbus_addr");
        const op=trace.int(core+"u_lsu.dbus_cbo",k)>0 ? phrase("缓存块维护","cache-block operation")
          : trace.bit(core+"u_lsu.dbus_write",k) ? phrase("写入","store") : phrase("读取","load");
        return phrase("LSU 向 D-Bus 发出"+op+"请求，地址 ","LSU presents a "+op+" on D-Bus at ")+addr+
          (trace.bit(core+"u_lsu.dbus_fire",k) ? phrase("，本拍握手。","; accepted this cycle.") : phrase("，等待握手。","; awaiting acceptance."));
      }
      if(unit==="BRU") return row.redirect?.cycle===k ? phrase("BRU 选择新的取指地址 ","BRU selects fetch target ")+hex(row.redirect.pc) :
        phrase("BRU 执行 "+row.asm+"，检查控制流目标。","BRU executes "+row.asm+" and checks the control-flow target.");
      if(unit==="MLU") {
        const stages=["valid_q","valid2_q"].filter(pin=>trace.bit(core+"u_mlu."+pin,k));
        return phrase("MLU 执行 "+row.asm+"。","MLU executes "+row.asm+".")+
          (stages.length ? phrase("本拍有效流水级："," Valid multiplier stages: ")+stages.join(", ")+phrase("。",".") : "");
      }
      if(unit==="ALU") return phrase("ALU 执行 "+row.asm+"，组合结果为 ","ALU executes "+row.asm+" and produces ")+v("u_alu.result")+phrase("。",".");
      if(unit==="CSR") {
        if (fields?.opcode===0x73 && fields.funct3!==0) {
          const read=phrase("CSR 访问地址 ","CSR accesses ")+v("u_csr.addr_q")+phrase("，读出旧值 "," and reads the old value ")+v("u_csr.rdval");
          return trace.bit(core+"u_csr.csr_wr",k) ?
            read+phrase("，本拍写端口提供 ",". The write port presents ")+v("u_csr.wrval")+phrase("。",".") : read;
        }
        return phrase("CSR 执行 ","CSR executes ")+row.asm+phrase("。",".");
      }
      return phrase(id+" 正在 "+unit+" 中执行 "+row.asm+"。",unit+" is executing "+id+" ("+row.asm+").");
    case "redirect": return phrase("重定向取指，新的 PC 为 ","Redirect fetch to PC ")+hex(row.redirect?.pc);
    case "kill": case "fetch-drop": return phrase("重定向使这条路径失效，丢弃 "+id+"。","A redirect invalidates this path. Discard "+id+".");
    case "undef": return phrase("译码器识别到非法指令，转入异常处理。","Decode detects an illegal instruction and requests a trap.");
    case "trap": {
      const cause=row.sys ?? row.fault;
      return phrase("异常控制接管 "+id+"。","Trap control takes over for "+id+".")+
        (cause ? phrase("触发原因："+cause+"。"," Cause: "+cause+".") : "");
    }
    case "halt": return phrase("核心停止执行。","The core halts.");
    case "complete": return row.retired ? phrase(id+" 已完成并提交。",id+" completes and retires.") : phrase(id+" 结束执行。",id+" finishes execution.");
  }
  return corePipelineStory(program,k);
}
