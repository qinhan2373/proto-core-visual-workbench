import trace from "./fixtures/execution-traces.js";
import { internalSummary, formatWord as hex } from "./module-state-model.js";
export { formatWord as hex } from "./module-state-model.js";
import { executionDemoCases } from "./execution-demo-cases.js";
import {
  fanoutRoute,
  operandFocusGeometry,
  operandFanoutGeometry,
} from "./architecture-fanout.js";
import { signalTransferPath } from "./architecture-signals.js";

if (trace.schemaVersion !== 2)
  throw new Error(
    "Unsupported execution trace schema; update the playback adapter.",
  );
export const demoSource = trace.source;
const valid = (flag, value) => (flag && value != null ? value : "—");
const sourcePorts = (example) =>
  example.operandSources ??
  Array.from({ length: example.operands || 0 }, (_, i) => `rs${i + 1}`);
// LUI/AUIPC put an immediate on a displayed operand lane, and JAL/FENCE/
// ECALL do not read Regfile at all.  Do not animate a Regfile read for them.
const regfileSources = (example) =>
  ["LUI", "AUIPC", "JAL", "FENCE", "ECALL", "EBREAK"].includes(example.mnemonic)
    ? []
    : sourcePorts(example);
const writesRd = (example) => example.writesRd !== false;
const tx = (relation, field, label, kind, start, end, extra = {}) => ({
  relation,
  field,
  label,
  kind,
  start,
  end,
  ...extra,
});
const countLabel = (demo, f) =>
  `${demo.iterations - f.unit.count}/${demo.iterations}`;
const terminalText = (example, f) =>
  example.completion === "halt"
    ? `${example.mnemonic} 已被 Fault Ctrl 捕获，仿真在异常状态停止。`
    : example.target && !writesRd(example)
      ? `取指 PC 已更新为 ${hex(f.ibusAddress)}，x3 保持 ${hex(f.x3)}；${example.mnemonic} 不写通用寄存器。`
      : example.target
        ? `取指 PC 已更新为 ${hex(f.ibusAddress)}，链接地址写入 x3=${hex(f.x3)}。`
        : `x3=${hex(f.x3)}，busy[x3]=0。${example.unit === "csr" ? `mscratch 已更新为 ${hex(f.unit.mscratch)}，x3 取得的是旧值。` : example.unit === "lsu" ? "LSU 回到 IDLE，外部等待标志已清除。" : "本条指令执行完成。"}`;

function cycleInfo(demo, f, index) {
  const example = demo.example,
    u = f.unit,
    next = demo.frames[index + 1];
  const firstOperands =
    !!u.validQ ||
    (example.unit === "lsu" &&
      f.dbusValid &&
      !demo.frames[index - 1]?.dbusValid);
  const info = {
    index,
    frame: f,
    firstOperands,
    title: "等待",
    region: "EX",
    duration: 1600,
    active: [example.unit],
    detail: "保持当前采样状态，等待下一时钟沿。",
  };
  if (!next)
    Object.assign(info, {
      title: "完成",
      region: "完成",
      duration: 0,
      active:
        example.target && !writesRd(example)
          ? ["ifu", "bru"]
          : [
              "regfile",
              ...(writesRd(example) ? ["scoreboard"] : []),
              example.unit,
            ],
      detail: terminalText(example, f),
      edge: `C0～C${f.cycle} 是 RTL 采样点；周期内动画不增加流水级或硬件时钟。`,
    });
  else if (f.ibusValid && f.ibusReady)
    Object.assign(info, {
      title: "发起取指",
      region: "IF",
      duration: 2400,
      active: ["ifu"],
      detail: `IFU 请求 ${hex(f.ibusAddress)}，valid=1、ready=1；下一沿接受这条取指。`,
      edge: "接受取指请求，记录待返回的 PC。",
    });
  else if (f.fetchPending)
    Object.assign(info, {
      title: "指令返回",
      region: "IF",
      duration: 2400,
      active: ["ifu"],
      detail: `返回 ${hex(f.ibusData)}（${example.mnemonic}），指令尚未派发。`,
      edge: "返回的指令进入 IFU 保持槽。",
    });
  else if (f.dispatchFire)
    Object.assign(info, {
      title: "译码与派发",
      region: "ID",
      duration: 4200,
      active: [
        "ifu",
        "dispatch",
        "regfile",
        example.unit,
        ...(writesRd(example) ? ["scoreboard"] : []),
      ],
      detail: `Dispatch 识别 ${example.mnemonic}，向 ${example.unit.toUpperCase()} 发出命令与读索引。${writesRd(example) ? "请求将 x3 标记为 busy。" : `${example.mnemonic} 不标记目的寄存器。`}`,
      edge: `锁存 ${example.unit.toUpperCase()} 命令与 Regfile 读索引${writesRd(example) ? "；Scoreboard 将 x3 置忙。" : "。"}`,
    });
  else if (f.redirectValid)
    Object.assign(info, {
      title: writesRd(example) ? "跳转与链接写回" : "比较与重定向",
      duration: 6400,
      active: [
        "regfile",
        "bru",
        "ifu",
        "gates",
        ...(writesRd(example) ? ["wb0", "scoreboard"] : []),
      ],
      detail: writesRd(example)
        ? `BRU 发出 ${hex(f.redirectPc)} 的重定向，同时提供链接地址 ${hex(f.wbData)} 经 wb0 写回 x3。`
        : `${hex(f.rs1Data)} = ${hex(f.rs2Data)}，taken=${u.taken}，预测取跳=${u.predicted}。BRU 发出 ${hex(f.redirectPc)} 的重定向，不产生写回。`,
      edge: writesRd(example)
        ? `IFU 在下一沿接收重定向，x3 取得 PC+4=${hex(f.wbData)}。`
        : `IFU 在下一沿接收重定向，将取指 PC 更新为 ${hex(f.redirectPc)}。`,
    });
  else if (f.wbValid && writesRd(example)) {
    const descriptions = {
      alu: `Regfile 输出 ${hex(f.rs1Data)} 和 ${hex(f.rs2Data)}，ALU 组合得到 ${hex(f.wbData)}，同周期经 wb0 提供写回信号。`,
      bru: `BRU 为 ${example.mnemonic} 提供链接地址 ${hex(f.wbData)}；目标 PC 已由取指路径保持在 ${hex(f.ibusAddress)}，结果经 wb0 提供写回信号。`,
      mlu: `乘积已锁存到 result_q=${hex(u.resultQ)}，valid2_q=1；结果经 wb0 提供给写口 0。`,
      dvu: `cnt=${u.count}，商=${hex(u.quotient)}，余数=${hex(u.remainder)}。${example.mnemonic} 选择${example.resultPart === "remainder" ? "余数" : "商"} ${hex(f.wbData)}，经 wb0 提供写回信号。`,
      csr: `读取 mscratch 旧值 ${hex(u.readValue)} 送入 x3 的写口；csr_wr=${u.writeFire}，准备将 mscratch 改为 ${hex(u.writeValue)}。`,
      lsu: `同步返回数据 ${hex(f.dbusData)}，LSU 处于 ${u.stateName}，经独立 wb1 提供写回信号。ready=${u.ready}，lsu_block=${f.lsuBlock}。`,
    };
    Object.assign(info, {
      title: firstOperands
        ? "执行与写回"
        : example.unit === "lsu"
          ? "返回与写回"
          : "结果写回",
      duration: firstOperands || example.unit === "lsu" ? 6400 : 4200,
      active: [
        example.unit,
        `wb${f.wbPort}`,
        "regfile",
        ...(writesRd(example) ? ["scoreboard"] : []),
        ...(f.lsuBlock || f.exInFlight ? ["gates"] : []),
      ],
      detail: `${descriptions[example.unit]}此时 x3 仍为 ${hex(f.x3)}。`,
      edge: writesRd(example)
        ? `写入 x3=${hex(f.wbData)}，清除 busy[x3]${example.unit === "csr" ? `；mscratch 同沿更新为 ${hex(u.writeValue)}` : ""}。`
        : `${example.mnemonic} 的 wb0 仅经过 x0，不产生通用寄存器写回。`,
    });
  } else if (f.wbValid) {
    Object.assign(info, {
      title: `${example.mnemonic} 完成`,
      duration: 2600,
      active: [example.unit, "gates"],
      detail: `${example.mnemonic} 的执行结果落在 x0，架构状态不产生通用寄存器写回。`,
      edge: `下一沿保持 x0=${hex(0)}，指令结束。`,
    });
  } else if (f.dbusValid) {
    const waiting = !f.dbusReady;
    Object.assign(info, {
      title: waiting ? "访存等待" : "请求接受",
      duration: firstOperands ? 4200 : waiting ? 1600 : 3000,
      active: ["lsu", "gates", ...(firstOperands ? ["regfile"] : [])],
      detail: `LSU 处于 ${u.stateName}，地址 ${hex(f.dbusAddress)}，valid=1、ready=${f.dbusReady}。${example.memory?.store ? `写数据 ${hex(f.dbusWdata)}。` : ""}${waiting ? "保持同一请求，尚未接受；不是重复访问。" : example.memory?.store ? "下一沿接受 store 请求。" : "下一沿接受 load 请求，随后一拍返回数据。"}`,
      edge: waiting
        ? `保持请求与地址；ext_q 在下一采样点为 ${next.unit.ext}。`
        : example.memory?.store
          ? `接受写请求，LSU 进入 ${next.unit.stateName}，不产生寄存器写回。`
          : `接受请求，LSU 进入 ${next.unit.stateName}，返回数据 ${hex(next.dbusData)}。`,
    });
  } else if (example.unit === "mlu" && u.validQ)
    Object.assign(info, {
      title: "乘法运算",
      duration: 3600,
      active: ["regfile", "mlu", "gates"],
      detail: `valid_q=1，${hex(f.rs1Data)} × ${hex(f.rs2Data)} = ${hex(u.result)}。mlu_in_flight=${u.inFlight} 参与派发门控；本例没有后续指令。`,
      edge: `将乘积 ${hex(next.unit.resultQ)} 锁存到 result_q，valid2_q 更新为 ${next.unit.valid2Q}。`,
    });
  else if (example.unit === "dvu" && u.validQ)
    Object.assign(info, {
      title: "准备除法",
      duration: 3600,
      active: ["regfile", "dvu", "gates"],
      detail: `${example.mnemonic} 命令已锁存，Regfile 提供 ${hex(f.rs1Data)} 与 ${hex(f.rs2Data)}；下一沿初始化迭代寄存器。`,
      edge: `busy=${next.unit.busy}，cnt=${next.unit.count}，quot=${hex(next.unit.quotient)}，rem=${hex(next.unit.remainder)}。`,
    });
  else if (example.unit === "dvu" && u.busy)
    Object.assign(info, {
      title:
        u.count === demo.iterations
          ? "初始化迭代"
          : `迭代 ${countLabel(demo, f)}`,
      duration: 550,
      active: ["dvu", "gates"],
      detail: `已完成 ${countLabel(demo, f)} 轮。cnt=${u.count}，quot=${hex(u.quotient)}，rem=${hex(u.remainder)}；dvu_in_flight=${u.inFlight} 参与门控。`,
      edge: `下一沿执行一轮：cnt ${u.count} → ${next.unit.count}；quot=${hex(next.unit.quotient)}，rem=${hex(next.unit.remainder)}。`,
    });
  if (next && info.edge)
    info.edge = `C${f.cycle} → C${next.cycle}：${info.edge}`;
  return info;
}

export const executionDemos = executionDemoCases.map((example) => {
  const frames = trace.cases[example.id];
  if (!frames?.length || frames.some((f, i) => f.cycle !== i || !f.unit))
    throw new Error(`${example.id}: invalid execution trace`);
  const demo = {
    id: example.id,
    example,
    frames,
    iterations: Math.max(0, ...frames.map((f) => f.unit.count || 0)),
  };
  demo.cycles = frames.map((frame, index) => cycleInfo(demo, frame, index));
  return demo;
});
export const executionDemoById = (id) =>
  executionDemos.find((demo) => demo.id === id);

export function demoTransfers(id, index) {
  const demo = executionDemoById(id),
    example = demo.example,
    cycle = demo.cycles[index],
    f = cycle.frame,
    next = demo.frames[index + 1];
  const transfers = [],
    unit = example.unit;
  if (index === demo.cycles.length - 1) return transfers;
  // The IFU presents the returned instruction to Dispatch at the end of the
  // acceptance cycle.  The sampled dispatchFire appears on the next frame, so
  // look ahead for this one edge event instead of showing C2 during C3.
  if (next?.dispatchFire && !f.dispatchFire) {
    transfers.push(
      tx("inst", "inst_bits", example.instruction, "data", 0.5, 1),
      tx("inst", "inst_valid", "valid=1", "handshake", 0.5, 1, {
        detailOnly: true,
      }),
      tx("inst", "inst_ready", "ready=1", "handshake", 0.5, 1, {
        detailOnly: true,
        reverse: true,
      }),
    );
  }
  if (f.ibusValid && f.ibusReady)
    transfers.push(
      tx("ibus", "ibus_addr", `PC ${hex(f.ibusAddress)}`, "request", 0, 0.9),
    );
  if (f.fetchPending)
    transfers.push(
      tx(
        "ibus",
        "ibus_rdata",
        `${hex(f.ibusData)} · ${example.mnemonic}`,
        "response",
        0,
        0.46,
        { reverse: true },
      ),
    );
  if (f.dispatchFire) {
    transfers.push(
      tx("inst", "inst_valid", "valid=1", "handshake", 0.04, 0.28, {
        detailOnly: true,
      }),
      tx("inst", "inst_ready", "ready=1", "handshake", 0.04, 0.28, {
        detailOnly: true,
        reverse: true,
      }),
      ...(regfileSources(example).length
        ? [
            tx(
              "rf-select",
              "rf_rs1_read_addr / rf_rs2_read_addr",
              regfileSources(example)
                .map((port) => `${port}=x${port === "rs1" ? 1 : 2}`)
                .join(" · "),
              "control",
              0.28,
              0.65,
            ),
          ]
        : []),
      tx(`cmd-${unit}`, `${unit}_op`, example.mnemonic, "control", 0.28, 0.8),
      tx(`cmd-${unit}`, `${unit}_valid`, "valid=1", "handshake", 0.28, 0.8, {
        detailOnly: true,
      }),
    );
    if (writesRd(example))
      transfers.push(
        tx(
          `cmd-${unit}`,
          `${unit}_rd`,
          `rd=x${f.commandDestination}`,
          "control",
          0.32,
          0.84,
          { detailOnly: true },
        ),
      );
    if (unit === "lsu")
      transfers.push(
        tx("cmd-lsu", "lsu_ready", "ready=1", "handshake", 0.28, 0.8, {
          detailOnly: true,
          reverse: true,
        }),
      );
    if (unit === "csr")
      transfers.push(
        tx("cmd-csr", "csr_addr", "mscratch · 0x340", "control", 0.32, 0.84, {
          detailOnly: true,
        }),
      );
    if (f.markValid)
      transfers.push(
        tx(
          "score",
          "score_mark_valid / score_mark_addr",
          "标记 x3",
          "control",
          0.38,
          0.88,
        ),
      );
  }
  const physicalSources = regfileSources(example);
  if (cycle.firstOperands && physicalSources.length) {
    for (const [index, port] of physicalSources.entries()) {
      const value = port === "rs1" ? f.rs1Data : f.rs2Data;
      transfers.push(
        tx(
          `operand-${unit}`,
          port === "rs1" ? "rf_rs1_data" : "rf_rs2_data",
          `${port} · ${hex(value)}`,
          "data",
          index ? 0.09 : 0.01,
          0.34,
        ),
      );
    }
  }
  if (f.redirectValid)
    transfers.push(
      tx(
        "redirect",
        "redirect_valid / redirect_pc",
        `PC ← ${hex(f.redirectPc)}`,
        "feedback",
        f.wbValid ? 0.42 : 0.7,
        f.wbValid ? 0.7 : 0.98,
      ),
    );
  if (f.dbusValid) {
    transfers.push(
      tx(
        "dbus",
        "dbus_addr / dbus_wdata",
        f.dbusReady
          ? `接受 ${hex(f.dbusAddress)}`
          : `等待 ready · ${hex(f.dbusAddress)}`,
        "request",
        cycle.firstOperands ? 0.42 : 0,
        0.9,
        f.dbusReady
          ? { from: 0.86 }
          : cycle.firstOperands
            ? { pending: true }
            : { stationary: 0.86, pending: true },
      ),
    );
    if (f.dbusReady)
      transfers.push(
        tx(
          "dbus",
          "dbus_ready / dbus_fault",
          "ready=1 · fault=0",
          "handshake",
          0.08,
          0.6,
          { detailOnly: true, reverse: true },
        ),
      );
  }
  if (f.wbValid && writesRd(example)) {
    // On the completion cycle the writeback is the point of the step, so
    // surface it early enough to be visible while C4 is selected.  Operand
    // packets may still share the beginning of the cycle.
    const hasPhysicalOperands = cycle.firstOperands && physicalSources.length > 0;
    const redirectWrite = f.redirectValid && writesRd(example);
    const resultStart = redirectWrite
      ? 0.58
      : hasPhysicalOperands
        ? 0.36
        : unit === "lsu"
          ? 0.22
          : 0.08;
    const resultEnd = redirectWrite
      ? 0.7
      : hasPhysicalOperands
        ? 0.58
        : unit === "lsu"
          ? 0.52
          : 0.55;
    if (unit === "lsu")
      transfers.push(
        tx(
          "dbus",
          "dbus_rdata",
          `返回 · ${hex(f.dbusData)}`,
          "response",
          0,
          0.25,
          {
            reverse: true,
          },
        ),
      );
    transfers.push(
      tx(
        unit === "lsu" ? "lsu-wb1" : `wb-${unit}`,
        `${unit}_wb_data`,
        `结果 · ${hex(f.wbData)}`,
        "writeback",
        resultStart,
        resultEnd,
      ),
      tx(
        `wb${f.wbPort}-rf`,
        `wb${f.wbPort}_data`,
        `x3 ← ${hex(f.wbData)}`,
        "writeback",
        resultEnd,
        1,
      ),
      tx(
        "score-clear",
        "score_clear_mask",
        "清 busy[x3]",
        "feedback",
        resultEnd,
        1,
        { routeSource: `wb${f.wbPort}` },
      ),
    );
  }
  return transfers;
}

// Resolve animation geometry from the current editable layout, never a second
// hard-coded set of coordinates. Multi-source clear feedback follows its writer.
export function demoTransferRoutes(id, index, relations, expanded) {
  const map = new Map(relations.map((relation) => [relation.id, relation]));
  return demoTransfers(id, index).flatMap((transfer) => {
    let relation = map.get(transfer.relation);
    if (!relation || (transfer.detailOnly && !expanded.has(relation.id)))
      return [];
    const fieldIndex = relation.fields.findIndex(
      (field) => field.name === transfer.field,
    );
    if (fieldIndex < 0)
      throw new Error(`${id}: missing interface field ${transfer.field}`);
    if (transfer.routeSource && relation.id === "score-clear") {
      const source = relation.paths[transfer.routeSource === "wb1" ? 1 : 0];
      const path = fanoutRoute(
        {
          ...relation,
          paths: [source, ...relation.paths.filter((p) => p !== source)],
        },
        relation.paths[0].at(-1),
      );
      relation = { ...relation, paths: [path] };
    }
    let path;
    if (relation.parent === "operand-trunk" && expanded.has(relation.parent)) {
      const trunk = map.get(relation.parent),
        branches = relations.filter((r) => r.parent === trunk.id);
      const shared = operandFocusGeometry(
        trunk,
        branches,
        (r, field) => r.id === relation.id && field.name === transfer.field,
      )[0].path;
      const branch = operandFanoutGeometry(trunk, branches).consumers.get(
        relation.id,
      )[fieldIndex].path;
      path = [...shared, ...branch.slice(1)];
    } else if (relation.parent && expanded.has(relation.parent))
      path = signalTransferPath(relation, fieldIndex, { fanout: true });
    else {
      path = expanded.has(relation.id)
        ? signalTransferPath(relation, fieldIndex)
        : relation.paths[0];
      if (relation.parent)
        path = [
          ...fanoutRoute(map.get(relation.parent), relation.paths[0][0]),
          ...path.slice(1),
        ];
    }
    path = path.filter(
      (p, i) => !i || p[0] !== path[i - 1][0] || p[1] !== path[i - 1][1],
    );
    return [
      { ...transfer, path: transfer.reverse ? [...path].reverse() : path },
    ];
  });
}

export function demoDiagramBounds(id, relations, nodes, expanded) {
  const demo = executionDemoById(id),
    example = demo.example;
  const ids = new Set([
    "ifu",
    "dispatch",
    "regfile",
    example.unit,
    "scoreboard",
    "ibus_router",
    ...(writesRd(example) ? [example.memory ? "wb1" : "wb0"] : []),
    ...(example.memory ? ["dbus_router"] : []),
  ]);
  const points = [
    ...demo.cycles.flatMap((cycle) =>
      demoTransferRoutes(id, cycle.index, relations, expanded).flatMap(
        (transfer) => transfer.path,
      ),
    ),
    ...nodes
      .filter((node) => ids.has(node.id))
      .flatMap((node) => {
        const box = node.body || node;
        return [
          [box.x, box.y],
          [box.x + box.w, box.y + box.h],
        ];
      }),
  ];
  const xs = points.map(([x]) => x),
    ys = points.map(([, y]) => y);
  const x = Math.min(...xs) - 140,
    y = Math.min(...ys) - 140;
  return [x, y, Math.max(...xs) - x + 140, Math.max(...ys) - y + 140];
}

export function demoMetrics(id, index) {
  const demo = executionDemoById(id),
    example = demo.example,
    f = demo.frames[index];
  const result = {
    label: example.target && !writesRd(example) ? "取指 PC" : "x3",
    value: hex(example.target && !writesRd(example) ? f.ibusAddress : f.x3),
  };
  const inputs = sourcePorts(example).map((port) => ({
    label: port,
    value: hex(port === "rs1" ? (f.rs1Data ?? f.x1) : (f.rs2Data ?? f.x2)),
  }));
  if (example.unit === "csr")
    inputs.push({ label: "mscratch", value: hex(f.unit.mscratch) });
  if (example.memory)
    inputs.push({
      label: example.memory.store ? "写数据" : "内存字",
      value: hex(example.memory.value),
    });
  return {
    inputs,
    result,
    busy: writesRd(example) ? (f.busyMask >>> 3) & 1 : null,
    written: index === demo.frames.length - 1,
    symbol:
      {
        add: "＋",
        sub: "−",
        and: "∧",
        beq: "＝",
        bne: "≠",
        mul: "×",
        mulh: "×h",
        div: "÷",
        rem: "%",
      }[id] || "·",
  };
}

export function demoModuleState(id, node, index) {
  const demo = executionDemoById(id),
    example = demo.example,
    f = demo.frames[index],
    u = f.unit;
  const busy = (f.busyMask >>> 3) & 1,
    operandReady = index > demo.frames.findIndex((frame) => frame.dispatchFire);
  const states = {
    ifu: {
      badge: f.redirectValid
        ? "待重定向"
        : index === demo.frames.length - 1 &&
            example.target &&
            !writesRd(example)
          ? "PC 已更新"
          : f.fetchPending
            ? "指令返回"
            : f.instValid
              ? "inst=1"
              : index === 0
                ? "取指请求"
                : "inst=0",
      rows: [
        ["ibus_valid / ready", `${f.ibusValid} / ${f.ibusReady}`],
        ["ibus_addr（当前请求）", hex(f.ibusAddress)],
        ["pend_valid", f.fetchPending],
        ["inst_valid / ready", `${f.instValid} / ${f.instReady}`],
        [
          "重定向 valid / PC",
          `${f.redirectValid} / ${valid(f.redirectValid, hex(f.redirectPc))}`,
        ],
      ],
    },
    dispatch: {
      badge: f.dispatchFire ? `${example.mnemonic} · fire=1` : "等待指令",
      rows: [
        ["dispatch_fire", f.dispatchFire],
        [`${example.unit}_valid`, f.commandValid],
        ["操作", valid(f.commandValid, example.mnemonic)],
        [
          "目的寄存器",
          !writesRd(example)
            ? "不使用"
            : valid(f.commandValid, `x${f.commandDestination}`),
        ],
        [
          "读 rs1 / rs2",
          `${valid(f.rs1ReadValid, `x${f.rs1Address}`)} / ${valid(f.rs2ReadValid, `x${f.rs2Address}`)}`,
        ],
        ["ex_in_flight / lsu_block", `${f.exInFlight} / ${f.lsuBlock}`],
      ],
    },
    regfile: {
      badge: `x3 = ${hex(f.x3)}`,
      rows: [
        ["x1", hex(f.x1)],
        ...(sourcePorts(example).includes("rs2") ? [["x2", hex(f.x2)]] : []),
        ["x3", hex(f.x3)],
        [
          "rs1 / rs2 输出",
          valid(
            operandReady,
            `${sourcePorts(example).includes("rs1") ? hex(f.rs1Data) : "未使用"} / ${sourcePorts(example).includes("rs2") ? hex(f.rs2Data) : "未使用"}`,
          ),
        ],
        [
          "写口 0 valid / data",
          `${f.wb0Valid} / ${valid(f.wb0Valid, hex(f.wb0Data))}`,
        ],
        [
          "写口 1 valid / data",
          `${f.wb1Valid} / ${valid(f.wb1Valid, hex(f.wb1Data))}`,
        ],
      ],
    },
    scoreboard: {
      badge: writesRd(example) ? `x3 busy=${busy}` : "不占用 rd",
      rows: [
        ["busy[x3]", busy],
        ["busy mask", hex(f.busyMask)],
        ["score_clear_mask", hex(f.clearMask)],
        [
          "派发标记 valid / rd",
          `${f.markValid} / ${valid(f.markValid, `x${f.markAddress}`)}`,
        ],
      ],
    },
    gates: {
      badge: f.exInFlight
        ? "MDU 在途"
        : f.lsuBlock
          ? "LSU 阻塞"
          : f.exKill
            ? "重定向门控"
            : "门控解除",
      rows: [
        ["ex_in_flight", f.exInFlight],
        ["lsu_block", f.lsuBlock],
        ["ex_kill", f.exKill],
        ["当前 dispatch_fire", f.dispatchFire],
      ],
    },
  };
  for (const port of [0, 1])
    states[`wb${port}`] = {
      badge: f[`wb${port}Valid`]
        ? `wb${port}: x3 ← ${hex(f[`wb${port}Data`])}`
        : `wb${port} valid=0`,
      rows: [
        [`wb${port}_valid`, f[`wb${port}Valid`]],
        [
          `wb${port}_addr`,
          valid(f[`wb${port}Valid`], `x${f[`wb${port}Address`]}`),
        ],
        [`wb${port}_data`, valid(f[`wb${port}Valid`], hex(f[`wb${port}Data`]))],
        [
          "本例结果来源",
          valid(f[`wb${port}Valid`], example.unit.toUpperCase()),
        ],
      ],
    };
  const unitState = {
    alu: () => ({
      badge: u.validQ
        ? `结果=${hex(f.wbData)}`
        : f.commandValid
          ? "待锁存"
          : "valid_q=0",
      rows: [
        ["输入 valid", f.commandValid],
        ["valid_q", u.validQ],
        [
          "操作数 A / B",
          valid(u.validQ, `${hex(f.rs1Data)} / ${hex(f.rs2Data)}`),
        ],
        [
          "结果 / wb_valid",
          `${valid(f.wbValid, hex(f.wbData))} / ${f.wbValid}`,
        ],
      ],
    }),
    bru: () => ({
      badge: f.redirectValid
        ? "taken=1 · redirect"
        : u.validQ
          ? `taken=${u.taken}`
          : "valid_q=0",
      rows: [
        ["valid_q", u.validQ],
        [
          "比较 rs1 / rs2",
          valid(u.validQ, `${hex(f.rs1Data)} / ${hex(f.rs2Data)}`),
        ],
        ["taken / 预测", valid(u.validQ, `${u.taken} / ${u.predicted}`)],
        ["redirect_valid", f.redirectValid],
        ["redirect_pc", valid(f.redirectValid, hex(f.redirectPc))],
        ["wb_valid", f.wbValid],
      ],
    }),
    mlu: () => ({
      badge: u.valid2Q
        ? `result_q=${hex(u.resultQ)}`
        : u.validQ
          ? `乘积=${hex(u.result)}`
          : "E1=0 · E2=0",
      rows: [
        ["valid_q / valid2_q", `${u.validQ} / ${u.valid2Q}`],
        ["组合乘积", valid(u.validQ, hex(u.result))],
        ["result_q", valid(u.valid2Q, hex(u.resultQ))],
        ["mlu_in_flight", u.inFlight],
        ["wb_valid", f.wbValid],
      ],
    }),
    dvu: () => ({
      badge: u.busy
        ? `cnt=${u.count} · ${countLabel(demo, f)}`
        : u.validQ
          ? "准备迭代"
          : index === demo.frames.length - 1
            ? example.resultPart === "remainder"
              ? `余数=${hex(u.remainder)}`
              : `商=${hex(u.quotient)}`
            : "busy=0",
      rows: [
        ["valid_q / busy", `${u.validQ} / ${u.busy}`],
        ["cnt", valid(u.busy, u.count)],
        [
          "quot",
          valid(u.busy || index === demo.frames.length - 1, hex(u.quotient)),
        ],
        [
          "rem / divisor",
          valid(
            u.busy || index === demo.frames.length - 1,
            `${hex(u.remainder)} / ${hex(u.divisor)}`,
          ),
        ],
        ["dvu_in_flight", u.inFlight],
        ["wb_valid", f.wbValid],
      ],
      progress: u.busy
        ? (demo.iterations - u.count) / demo.iterations
        : index === demo.frames.length - 1
          ? 1
          : 0,
    }),
    csr: () => ({
      badge: `mscratch=${hex(u.mscratch)}`,
      rows: [
        ["valid_q", u.validQ],
        ["CSR 地址", valid(u.validQ, "0x340 · mscratch")],
        ["读出旧值", valid(u.validQ, hex(u.readValue))],
        ["准备写入值", valid(u.writeFire, hex(u.writeValue))],
        [
          "csr_wr / wen_q",
          `${u.writeFire} / ${valid(u.validQ, u.writeEnable)}`,
        ],
        ["mscratch 当前值", hex(u.mscratch)],
        [
          "wb_valid / data",
          `${f.wbValid} / ${valid(f.wbValid, hex(f.wbData))}`,
        ],
      ],
    }),
    lsu: () => ({
      badge: `${u.stateName} · ready=${u.ready}`,
      rows: [
        ["state", u.stateName],
        ["lsu_ready / lsu_block", `${u.ready} / ${f.lsuBlock}`],
        ["ext_q / ext_active", `${u.ext} / ${u.extActive}`],
        ["dbus valid / ready", `${f.dbusValid} / ${f.dbusReady}`],
        ["dbus_addr", valid(f.dbusValid, hex(f.dbusAddress))],
        ...(example.memory?.store
          ? [
              ["写数据", valid(f.dbusValid, hex(f.dbusWdata))],
              ["字节掩码", valid(f.dbusValid, hex(f.dbusWmask))],
            ]
          : [["返回数据", valid(f.wbValid, hex(f.dbusData))]]),
        ["wb1_valid", f.wb1Valid],
      ],
    }),
  };
  states[example.unit] = unitState[example.unit]();
  // Label only the selected lane as this instruction's result; both ports are sampled.
  if (node === (example.memory ? "wb0" : "wb1")) return null;
  const snapshot = states[node];
  return snapshot
    ? { ...snapshot, active: demo.cycles[index].active.includes(node) }
    : internalSummary(node, f);
}
