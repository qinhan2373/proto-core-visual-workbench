// Cycle-level view of one instruction demo.  The adapter reads the sampled
// RTL frames from architecture-demo-model.js; it does not simulate a pipeline
// and it does not invent cycles.  The only derived labels are the pipeline
// stage (from dispatch timing) and the presentation grouping of the existing
// per-cycle frames.

import {
  executionDemoById,
  demoModuleState,
} from "./architecture-demo-model.js";
import { internalTitles, formatWord } from "./module-state-model.js";

export const CYCLE_STAGES = [
  { id: "IF", label: "IF · 取指", short: "IF", detail: "取指请求、总线返回、IFU 缓冲" },
  { id: "ID", label: "ID · 译码与派发", short: "ID", detail: "Dispatch 队首、译码、读操作数、派发" },
  { id: "EX", label: "EX · 执行与访存", short: "EX", detail: "执行单元运算、LSU 访存、写回选择" },
];
const STAGE_BY_ID = Object.fromEntries(CYCLE_STAGES.map((stage) => [stage.id, stage]));
const cache = new Map();

function stageFor(dispatchIndex, index, frame) {
  if (dispatchIndex >= 0 && index > dispatchIndex) return "EX";
  if (index === dispatchIndex) return "ID";
  // The one-instruction demo has no later instruction to hide the head.
  // Once IFU presents inst_valid, the instruction is in ID, even if Dispatch
  // is still waiting for a resource.
  if (frame.instValid) return "ID";
  return "IF";
}

function cardLabelFor(demo, cycle, frame) {
  if (cycle.isCompletion) {
    if (demo.example.writesRd) return "写回";
    if (frame.redirectValid) return "重定向";
    return "完成";
  }
  if (cycle.stage === "IF") return frame.fetchPending ? "返回" : "取指";
  if (cycle.stage === "ID") return "派发";
  if (cycle.stage === "EX") {
    if (demo.example.unit === "dvu") return "迭代";
    if (demo.example.unit === "lsu" && frame.dbusValid && !frame.dbusReady) return "等待";
    if (demo.example.unit === "lsu" && frame.dbusValid) return "接受";
    if (demo.example.unit === "mlu") return "乘法";
    if (frame.wbValid) return "写回";
    return "执行";
  }
  return cycle.stage;
}

function shortStep(step, demo) {
  const unit = demo.example.unit.toUpperCase();
  const label = step.label;
  if (label.includes("发出取指")) return "发出取指";
  if (label.includes("接受指令返回")) return "接受返回";
  if (label.includes("预测跳转")) return "输出/预测跳转";
  if (label.includes("向 Dispatch 输出")) return "输出派发";
  if (label.includes("译码并发射")) return "译码发射";
  if (label.includes("输出操作数到")) {
    const target = label.split("输出操作数到 ")[1] || "";
    return `Regfile→${target}`;
  }
  if (label.includes("结果经") && label.includes("写入 Regfile")) {
    const port = label.match(/wb[01]/)?.[0] || "wb0";
    return `${unit}→${port}→RF`;
  }
  if (label.includes("结果送往")) {
    const port = label.match(/wb[01]/)?.[0] || "wb";
    return `${unit}→${port}`;
  }
  if (label.includes("完成并送往")) {
    const port = label.match(/wb[01]/)?.[0] || "wb";
    return `${unit}→${port}`;
  }
  if (label.includes("链接地址")) return "链接→wb0→RF";
  if (label.includes("写入 Regfile")) {
    const port = label.match(/wb[01]/)?.[0] || "wb0";
    return `${port}写回`;
  }
  if (label.includes("比较完成")) return "比较完成";
  if (label.includes("重定向 PC")) return "重定向";
  if (label.includes("等待 DBus") || label.includes("等待 ready")) return "等待 ready";
  if (label.includes("接受 DBus") || label.includes("接受写请求")) return "接受请求";
  if (label.includes("发出读请求")) return "读请求等待";
  if (label.includes("发出写请求")) return "写请求等待";
  if (label.includes("计算地址")) return "发出请求";
  if (label.includes("初始化")) return "初始化";
  if (label.includes("LOAD_WB")) return "LOAD_WB→wb1";
  if (label.includes("Fault Ctrl")) return "捕获异常";
  if (label.includes("FENCE")) return "FENCE 完成";
  if (label.includes("系统指令")) return "系统指令";
  if (label.includes("检查地址")) return "检查地址";
  if (label.includes("valid_q 锁存")) return "MLU 锁存";
  if (label.startsWith("DVU 第")) return label.replace("DVU ", "");
  if (label.includes("完成")) return label.slice(0, 10);
  return label.length > 12 ? `${label.slice(0, 11)}…` : label;
}

function analyze(id) {
  if (cache.has(id)) return cache.get(id);
  const demo = executionDemoById(id);
  if (!demo) return null;
  const frames = demo.frames;
  const dispatchIndex = frames.findIndex((frame) => frame.dispatchFire);
  const last = frames.at(-1);
  const previous = frames.at(-2);
  const quietTerminal =
    frames.length > 1 &&
    previous &&
    !last.instValid &&
    !last.dispatchFire &&
    !last.wbValid &&
    !last.dbusValid &&
    !last.redirectValid &&
    !last.trapValid &&
    !last.faults &&
    (last.busyMask ?? 0) === 0 &&
    (last.halted ?? 0) === 0;
  const observationIndex = quietTerminal ? frames.length - 1 : -1;
  const completionIndex = observationIndex >= 0 ? observationIndex - 1 : frames.length - 1;
  // The last frame captured by the testbench is often the post-commit sample
  // (x3 already updated).  It is useful evidence, but it is not another
  // instruction cycle and must not become a fifth stage/chip.
  const total = completionIndex + 1;
  const observationFrame = observationIndex >= 0 ? frames[observationIndex] : null;
  const cycles = demo.cycles.slice(0, total).map((cycle, index) => {
    const frame = frames[index];
    const stage = stageFor(dispatchIndex, index, frame);
    return {
      ...cycle,
      stage,
      stageInfo: STAGE_BY_ID[stage],
      isCompletion: index === completionIndex,
      isObservation: false,
      cardLabel: cardLabelFor(demo, { isCompletion: index === completionIndex, stage }, frame),
    };
  });
  let stepNumber = 0;
  const allSteps = [];
  for (const cycle of cycles) {
    cycle.steps = stepsFor({ demo, cycles, frames, completionIndex }, cycle.index).map((step) => {
      const item = { ...step, id: `C${stepNumber}`, index: stepNumber, cycleIndex: cycle.index, short: shortStep(step, demo) };
      stepNumber++;
      allSteps.push(item);
      return item;
    });
  }
  const spans = [];
  for (const cycle of cycles) {
    const lastSpan = spans.at(-1);
    if (lastSpan && lastSpan.id === cycle.stage) {
      lastSpan.to = cycle.index;
      lastSpan.count++;
    } else {
      spans.push({ id: cycle.stage, ...STAGE_BY_ID[cycle.stage], from: cycle.index, to: cycle.index, count: 1 });
    }
  }
  const counts = Object.fromEntries(CYCLE_STAGES.map((stage) => [stage.id, cycles.filter((cycle) => cycle.stage === stage.id).length]));
  // The observed commit value belongs to the clock edge at the end of the
  // completion cycle, not to a cycle of its own.
  if (observationFrame && cycles.length) {
    const completion = cycles.at(-1);
    const frame = frames[completion.index];
    const commit = [];
    if (observationFrame.x3 !== frame.x3) commit.push(`本拍结束沿 Regfile 捕获 x3=${formatWord(observationFrame.x3)}`);
    if (observationFrame.busyMask !== frame.busyMask) {
      commit.push(`Scoreboard busy 更新为 ${formatMask(observationFrame.busyMask)}`);
    }
    if (commit.length) completion.detail = `${completion.detail} ${commit.join("；")}。`;
    completion.committed = {
      x3: observationFrame.x3,
      busyMask: observationFrame.busyMask,
      frame: observationFrame,
    };
  }
  const result = {
    id,
    demo,
    frames,
    cycles,
    steps: allSteps,
    spans,
    counts,
    dispatchIndex,
    completionIndex,
    observationIndex,
    observationFrame,
    executionCycles: total,
    total,
  };
  cache.set(id, result);
  return result;
}

export function demoCycleAnalysis(id) {
  return analyze(id);
}

function formatMask(value) {
  if (value == null) return "—";
  const bits = [];
  for (let index = 0; index < 32; index++) if (value & (1 << index)) bits.push(`x${index}`);
  return bits.length ? bits.join(",") : "0";
}

function changed(label, before, after, format = String) {
  if (before === undefined || after === undefined || Object.is(before, after)) return null;
  return { label, before: format(before), after: format(after) };
}

function waitFor(analysis, index) {
  const demo = analysis.demo;
  const frame = analysis.frames[index];
  const unit = frame.unit || {};
  const stage = analysis.cycles[index].stage;
  if (frame.dbusValid && !frame.dbusReady) {
    return {
      kind: "memory",
      label: "访存等待",
      text: `LSU ${unit.stateName || "?"}：dbus_valid=1、dbus_ready=0，地址 ${formatWord(frame.dbusAddress)}；保持同一请求，等待存储系统接受。`,
    };
  }
  if (stage === "EX" && demo.example.unit === "dvu" && unit.busy && index < analysis.completionIndex) {
    const count = unit.count == null ? "—" : unit.count;
    const done = unit.count == null ? "—" : 32 - unit.count;
    return {
      kind: "execute",
      label: "多周期执行",
      text: `DVU 32 步恢复余数除法：已完成 ${done}/32 轮，cnt=${count}，quot=${formatWord(unit.quotient)}，rem=${formatWord(unit.remainder)}；迭代完成前不产生 wb_valid。`,
    };
  }
  if (stage === "EX" && demo.example.unit === "mlu" && unit.validQ && !unit.valid2Q) {
    return {
      kind: "execute",
      label: "乘法结果流水",
      text: `MLU valid_q=1：操作数已锁存，乘积 ${formatWord(unit.result)} 将在下一拍进入 valid2_q 并经 wb0 输出。`,
    };
  }
  if (stage === "ID" && frame.instValid && !frame.dispatchFire) {
    const dispatch = frame.modules?.dispatch || {};
    const reasons = [];
    if (dispatch.blocked) reasons.push("blocked=1");
    if (dispatch.hazard) reasons.push("score_hazard=1");
    if (frame.exInFlight) reasons.push("ex_in_flight=1");
    if (frame.lsuBlock) reasons.push("lsu_block=1");
    return {
      kind: "dispatch",
      label: "派发等待",
      text: `Dispatch 队首保持，dispatch_fire=0${reasons.length ? `（${reasons.join("、")}）` : ""}；指令尚未离开 ID。`,
    };
  }
  if (stage === "IF" && frame.fetchPending) {
    return {
      kind: "fetch",
      label: "取指返回",
      text: `IFU 已发出取指请求，等待总线返回；指令尚未进入 Dispatch。`,
    };
  }
  return null;
}

function changesFor(analysis, index) {
  const frame = analysis.frames[index];
  const previous = analysis.frames[index - 1];
  if (!previous) return [];
  const out = [];
  const push = (item) => item && out.push(item);
  push(changed("Scoreboard busy", previous.busyMask, frame.busyMask, formatMask));
  push(changed("Regfile x3", previous.x3, frame.x3, formatWord));
  push(changed("wb0 valid", previous.wb0Valid, frame.wb0Valid));
  push(changed("wb0 addr", previous.wb0Address, frame.wb0Address, (value) => (value == null ? "—" : `x${value}`)));
  push(changed("wb0 data", previous.wb0Data, frame.wb0Data, formatWord));
  push(changed("wb1 valid", previous.wb1Valid, frame.wb1Valid));
  push(changed("wb1 data", previous.wb1Data, frame.wb1Data, formatWord));
  push(changed("redirect", previous.redirectValid, frame.redirectValid));
  push(changed("lsu_block", previous.lsuBlock, frame.lsuBlock));
  push(changed("ex_in_flight", previous.exInFlight, frame.exInFlight));
  const unit = frame.unit || {}, before = previous.unit || {};
  const unitFields = [
    ["valid_q", "validQ"], ["valid2_q", "valid2Q"], ["busy", "busy"],
    ["cnt", "count"], ["state", "stateName"], ["result", "result"],
    ["result_q", "resultQ"], ["quot", "quotient"], ["rem", "remainder"],
    ["taken", "taken"], ["predicted", "predicted"], ["write_fire", "writeFire"],
    ["mscratch", "mscratch"],
  ];
  for (const [label, key] of unitFields) {
    let format = String;
    if (["result", "resultQ", "quotient", "remainder", "mscratch"].includes(key)) format = formatWord;
    push(changed(`${analysis.demo.example.unit.toUpperCase()} ${label}`, before[key], unit[key], format));
  }
  const active = new Set(analysis.cycles[index].active);
  const owner = (label) => {
    const head = label.split(" ")[0];
    return {
      Scoreboard: "scoreboard", Regfile: "regfile", wb0: "wb0", wb1: "wb1",
      LSU: "lsu", DVU: "dvu", ALU: "alu", BRU: "bru", MLU: "mlu", CSR: "csr",
      ex_in_flight: "gates", lsu_block: "gates", redirect: "bru",
    }[head];
  };
  if (analysis.cycles[index].committed && analysis.cycles[index].committed.x3 !== frame.x3) {
    out.push({
      label: "Regfile x3（沿后）",
      before: formatWord(frame.x3),
      after: formatWord(analysis.cycles[index].committed.x3),
    });
  }
  if (analysis.cycles[index].committed?.frame?.unit &&
      analysis.cycles[index].committed.frame.unit.mscratch !== frame.unit?.mscratch) {
    out.push({
      label: "CSR mscratch（沿后）",
      before: formatWord(frame.unit.mscratch),
      after: formatWord(analysis.cycles[index].committed.frame.unit.mscratch),
    });
  }
  const priority = (label) => {
    if (/沿后/.test(label)) return 0;
    if (/^Scoreboard/.test(label)) return 1;
    if (/^Regfile/.test(label)) return 2;
    if (/^(ALU|BRU|MLU|DVU|LSU|CSR)/.test(label)) return 3;
    if (/^wb[01]/.test(label)) return 4;
    return 5;
  };
  return out
    .filter((item) => {
      const module = owner(item.label);
      return !module || active.has(module);
    })
    .sort((a, b) => priority(a.label) - priority(b.label))
    .slice(0, 4);
}

function stepsFor(analysis, index) {
  const cycle = analysis.cycles[index];
  const frame = analysis.frames[index];
  const demo = analysis.demo;
  const one = (id, label) => [{ id, label, start: 0, end: 1 }];
  const pair = (a, b, split = 0.5) => [
    { id: a.id, label: a.label, start: 0, end: split },
    { id: b.id, label: b.label, start: split, end: 1 },
  ];

  // IFU timeline is the same for every instruction.  C1 is the acceptance
  // of the bus return; C2 is the IFU's presentation to Dispatch.  They are
  // two steps of the same clock (not two extra cycles).
  if (index === 0) return one("request", "IFU 发出取指请求");
  if (index === 1)
    return pair(
      { id: "return", label: "IFU 接受指令返回" },
      {
        id: "output",
        label:
          demo.example.mnemonic === "JAL"
            ? "IFU 向 Dispatch 输出 JAL（预测跳转）"
            : "IFU 向 Dispatch 输出",
      },
    );
  // Dispatch is one cycle/step C3.
  if (index === 2)
    return one("dispatch", `Dispatch 译码并发射到 ${demo.example.unit.toUpperCase()}`);

  const unit = demo.example.unit.toUpperCase();
  // LUI/AUIPC place their immediate on a displayed operand lane, and JAL
  // has no source register at all; none of them read Regfile.
  const noRegfileReads = ["LUI", "AUIPC", "JAL", "FENCE", "ECALL", "EBREAK"].includes(demo.example.mnemonic);
  const sourceCount = noRegfileReads ? 0 : demo.example.operandSources?.length ?? demo.example.operands ?? 0;
  const hasOperands = !!analysis.demo.cycles[index].firstOperands && sourceCount > 0;

  if (demo.example.allowFault) {
    if (cycle.isCompletion) return one("trap", "Fault Ctrl 捕获异常并停止");
    if (demo.example.misaligned) {
      if (frame.trapValid)
        return one("trap", "Fault Ctrl 接受 trap（drained）");
      return one(
        "trap",
        frame.unit?.stateName === "EXEC"
          ? "LSU 检查地址，检测到未对齐"
          : "等待 Fault Ctrl 捕获",
      );
    }
    if (frame.unit?.validQ)
      return one("trap", `${unit} 产生系统/异常请求`);
    if (frame.trapValid || frame.faultValid)
      return one("trap", "Fault Ctrl 接受 trap（drained）");
    return one("trap", "等待 Fault Ctrl 捕获");
  }
  if (demo.example.id === "fence")
    return one("fence", "FENCE 排空；wb0 产生脉冲但 rd=x0，不写 Regfile");

  if (cycle.isCompletion) {
    if (demo.example.memory?.store)
      return one("accept", "DBus 接受写请求并完成");
    if (demo.example.writesRd && frame.redirectValid) {
      const port = "wb0";
      return [
        ...(hasOperands
          ? [{ id: "operands", label: `Regfile 输出操作数到 ${unit}`, start: 0, end: 0.34 }]
          : []),
        { id: "redirect", label: `${unit} 计算目标并重定向 PC`, start: hasOperands ? 0.34 : 0, end: 0.7 },
        { id: "write", label: `链接地址经 ${port} 写入 Regfile`, start: 0.7, end: 1 },
      ];
    }
    if (demo.example.writesRd) {
      const port = demo.example.memory ? "wb1" : "wb0";
      const phase = demo.example.memory ? "LOAD_WB " : "";
      if (hasOperands) {
        return [
          { id: "operands", label: `Regfile 输出操作数到 ${unit}`, start: 0, end: 0.34 },
          {
            id: "complete",
            label: `${phase}${unit} 结果经 ${port} 写入 Regfile`,
            start: 0.34,
            end: 1,
          },
        ];
      }
      return [
        {
          id: "complete",
          label: `${phase}${unit} 结果经 ${port} 写入 Regfile`,
          start: 0,
          end: 1,
        },
      ];
    }
    if (frame.redirectValid)
      return [
        ...(hasOperands
          ? [{ id: "operands", label: `Regfile 输出操作数到 ${unit}`, start: 0, end: 0.34 }]
          : []),
        { id: "compare", label: `${unit} 比较完成`, start: hasOperands ? 0.34 : 0, end: 0.7 },
        { id: "redirect", label: "重定向 PC", start: 0.7, end: 1 },
      ];
    return one("complete", `${unit} 完成`);
  }

  if (cycle.stage === "EX") {
    if (demo.example.unit === "dvu") {
      const count = frame.unit?.count;
      if (count == null) return one("iterate", "DVU 锁存操作数并初始化迭代");
      // cnt=32 is the first of the 32 restoring steps; cnt=1 is the last.
      return one("iterate", `DVU 第 ${33 - count}/32 轮`);
    }
    if (demo.example.unit === "lsu") {
      const out = [];
      if (hasOperands && frame.dbusValid) {
        out.push({ id: "operands", label: "Regfile 输出操作数到 LSU", start: 0, end: 0.34 });
      }
      if (frame.dbusValid && !frame.dbusReady) {
        out.push({
          id: "wait",
          label: `${demo.example.memory?.store ? "写" : "读"}请求等待 DBus ready`,
          start: hasOperands ? 0.34 : 0,
          end: 1,
        });
      } else if (frame.dbusValid) {
        out.push({
          id: "accept",
          label: "LSU 接受 DBus 请求",
          start: hasOperands ? 0.34 : 0,
          end: 1,
        });
      } else {
        out.push({
          id: "request",
          label: "LSU 计算地址并发出 DBus 请求",
          start: hasOperands ? 0.34 : 0,
          end: 1,
        });
      }
      return out;
    }
    if (demo.example.unit === "mlu") {
      const out = [];
      if (hasOperands)
        out.push({ id: "operands", label: "Regfile 输出操作数到 MLU", start: 0, end: 0.34 });
      out.push({
        id: "pipeline",
        label: "MLU valid_q 锁存乘积",
        start: hasOperands ? 0.34 : 0,
        end: 1,
      });
      return out;
    }
    return one("execute", `${unit} 执行`);
  }
  return one("cycle", cycle.cardLabel);
}

function modulesFor(analysis, index) {
  const cycle = analysis.cycles[index];
  const ids = cycle.active;
  const seen = new Set();
  return ids.filter((id) => {
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  }).map((id) => {
    const snapshot = demoModuleState(analysis.id, id, index);
    const rows = (snapshot?.rows || []).slice();
    if (id === "regfile" && cycle.committed && cycle.committed.x3 !== analysis.frames[index].x3) {
      rows.push(["沿后 x3", formatWord(cycle.committed.x3)]);
    }
    if (id === "csr" && cycle.committed?.frame?.unit &&
        cycle.committed.frame.unit.mscratch !== analysis.frames[index].unit?.mscratch) {
      rows.push(["沿后 mscratch", formatWord(cycle.committed.frame.unit.mscratch)]);
    }
    return {
      id,
      title: internalTitles[id] || id,
      badge: snapshot?.badge || "—",
      rows,
      active: !!snapshot?.active,
    };
  });
}

export function demoCycleView(id, index) {
  const analysis = analyze(id);
  if (!analysis) return null;
  const safeIndex = Math.max(0, Math.min(analysis.total - 1, index));
  const cycle = analysis.cycles[safeIndex];
  return {
    analysis,
    index: safeIndex,
    cycle,
    title: cycle.title,
    stage: cycle.stage,
    stageInfo: cycle.stageInfo,
    modules: modulesFor(analysis, safeIndex),
    steps: cycle.steps,
    wait: waitFor(analysis, safeIndex),
    changes: changesFor(analysis, safeIndex),
    isCompletion: cycle.isCompletion,
    isObservation: false,
    committed: cycle.committed || null,
  };
}
