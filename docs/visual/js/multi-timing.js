import { timingDecision } from "./multi-analysis.js?v=5e832a8284d1e9ce";

import { phrase } from "./workbench-i18n.js?v=5e832a8284d1e9ce";

const queryNames = {global:"Global", alu:"ALU result", multiply:"Multiply", divide:"Divide iteration",
  trap:"Trap value capture", branch:"Branch → next PC", "read-a":"Regfile RS1 → A", "read-b":"Regfile RS2 → B"};
const cornerNames = {ss:"SS · 1.08 V · 125 °C", tt:"TT · 1.20 V · 25 °C", ff:"FF · 1.32 V · −40 °C"};
const preferredQuery = {branch:"branch", npc:"branch", npc_q:"branch", u_regfile:"read-a",
  u_div:"divide", u_mul:"multiply", u_csr:"trap", u_alu:"alu"};

// Report metadata and RTL sampling rules for this core. The report reader is shared.
export const multiTiming = {
  url: "data/multi-cycle/timing.json?v=5e832a8284d1e9ce", filename: "multi-cycle-timing.json", schema: "multi-cycle-timing/v2",
  timingDecision,
  defaultScenario: "synth-ss-setup", scope: "core", queries: queryNames, corners: cornerNames, preferredQuery,
  bookmark(key) { return /^(global|multiply|divide|trap)-/.exec(key)?.[1] ?? key; },
  conditions(ep, scene) {
    const zh="core · RTL "+ep.revision.slice(0,12)+" · "+ep.clock+" 周期 "+ep.period_ns+" ns。寄存器间 "+scene.mode+" 检查，采用理想时钟。"+
      (scene.stage==="routed" ? "布线后 SPEF 使用各工艺角共用的标称 LEF RC。所报路径以外有 "+ep.physical.unannotated_drivers+" 个驱动端未标注寄生参数。" : "综合后，未计入布线寄生参数。");
    return phrase(zh,`core · RTL ${ep.revision.slice(0,12)} · ${ep.clock} at ${ep.period_ns} ns. Register-to-register ${scene.mode} checks with an ideal clock. ${scene.stage==="routed"?"Detailed signal routing · SPEF from nominal technology LEF RC shared across cell corners. "+ep.physical.unannotated_drivers+" unannotated drivers outside the reported paths.":"Post-synthesis · no routed parasitics."}`);
  },
  pathNotes(p) {
    const notes = [], r = p.report;
    if ([p.launch,p.capture].some(e=>e.signal==="u_regfile/regs[0]"))
      notes.push(phrase("映射后的寄存器堆保留 regs[0] 存储单元。RTL 将 x0 的读值固定为 0，并禁止写入 x0。","The mapped regfile retains storage for regs[0]. RTL masks its read data to zero and suppresses writes to x0."));
    if (p.query === "divide" && r.source_path?.length) {
      const count = new Set(r.source_path.slice(1,-1).map(point=>point.instance)).size;
      notes.push(phrase(`一次 DIV 迭代经过 ${count} 个组合逻辑单元。RTL 对部分余数移位、减去除数，再选择下一轮余数。`,`One DIV iteration · ${count} combinational cells between the launch and capture registers. RTL shifts the partial remainder, subtracts the divisor and selects the next remainder.`));
    }
    return notes;
  },

  // Replay samples can establish a selector value or a shared unit. The
  // capture does not record gate transitions along a static timing path.
  replayMatch(path, player) {
    const inst = player.replay.inst, cycle = inst?.cycles[player.replay.cycleIndex];
    if (!cycle) return null;
    const k = cycle.cycle, sample = pin => player.program.trace.int("top.u_core."+pin,k);
    const show = pin => pin+"="+(sample(pin) ?? "?");
    const phase = cycle.phase.text;
    const has = edge => cycle.steps.some(s => s.linkId === edge);
    let detail, match = "Unit match", score = 1;
    if (phase === "Decode" && ["read-a","read-b"].includes(path.query)) {
      const port = path.query === "read-a" ? "rs1_addr" : "rs2_addr";
      const addr = sample("u_regfile."+port), reg = path.launch.signal.match(/regs\[(\d+)\]/)?.[1];
      detail = port+"="+(addr ?? "?")+" · reported source x"+reg;
      if (addr != null && addr === Number(reg)) { match = "Read address matches"; score = 3; }
      else match = "Read port only";
    } else if (phase === "Execute" && has("mul_result") && path.query === "multiply") {
      detail = show("is_mul");
      if (sample("is_mul") === 1) { match = "Multiplier selected"; score = 2; }
    } else if (phase === "Divide" && path.query === "divide" && sample("u_div.busy") === 1 && sample("div_done") === 0) {
      match = "Divider iteration"; score = 2;
      detail = ["u_div.busy","u_div.cnt","u_div.sub_ok"].map(show).join(" · ");
    } else if (phase === "Execute" && inst.unit === "branch" && path.query === "branch") {
      const jump = ["d_jal","d_jalr"].find(pin=>sample(pin)===1);
      const cmp = ["d_beq","d_bne","d_blt","d_bltu","d_bge","d_bgeu"].find(pin=>sample(pin)===1);
      match = jump ? "Next-PC select only" : cmp ? "Branch comparison selected" : "Branch unit";
      detail = [jump || cmp,"taken"].filter(Boolean).map(show).join(" · ");
    } else if (phase === "Trap" && path.query === "trap") {
      detail = show("u_csr.trap_valid");
      if (sample("u_csr.trap_valid") === 1) { match = "Trap capture enabled"; score = 2; }
    } else if (phase === "Execute" && has("alu_result") && path.query === "alu") {
      const selector = path.report.source_path?.map(pt=>pt.net).find(n=>/^u_decode\/decode_\w+$/.test(n));
      if (selector) {
        const pin = selector.replace("/",".");
        detail = show(pin);
        if (sample(pin)===1) { match="Decode selector asserted"; score=2; }
      } else detail = show("u_alu.alu_op");
    } else return null;
    return {path, match, score, detail, cycle:k, instruction:inst.record.asm || "PC 0x"+inst.record.pc};
  }
};
