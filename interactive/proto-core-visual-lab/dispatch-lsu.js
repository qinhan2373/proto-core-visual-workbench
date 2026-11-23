import { colors, escape, text, box, defs, route, hex } from "./modules.js";

const center = 'text-anchor="middle"',
  mono = 'class="mono"';
export const rtlBase =
  "https://github.com/openecos-projects/proto-core/blob/6347db3f710ded93924461f94d4d3d599018920a/rtl/core/";
export const command = {
  instruction: "lw x5, 16(x1)",
  imm: 16,
  pc: 0x80000020,
  op: "010",
  rd: 5,
  store: 0,
  cbo: "00",
};
// Observations are teaching snapshots derived from the fixed RTL. An event
// snapshot displays post-edge state and separately records pre-edge acceptance.
export const scenes = {
  normal: {
    name: "LSU 空闲 · 正常派发",
    steps: [
      {
        label: "准备",
        cycle: "派发前",
        lsu: "IDLE",
        inst: 0,
        ext: 0,
        latched: false,
        event: false,
        note: "LSU 空闲，ready 为 1；当前还没有有效指令。",
      },
      {
        label: "形成派发",
        cycle: "C0",
        lsu: "IDLE",
        inst: 1,
        ext: 0,
        latched: false,
        event: false,
        note: "指令有效且所有门控通过，lsu_valid = 1，字段等待本周期末锁存。",
      },
      {
        label: "接受沿",
        cycle: "C0 末沿后",
        lsu: "EXEC",
        inst: 0,
        ext: 0,
        latched: true,
        event: true,
        note: "沿前 valid=1、ready=1；本沿锁存六个命令字段，LSU 从 IDLE 进入 EXEC。",
      },
      {
        label: "进入执行",
        cycle: "C1",
        lsu: "EXEC",
        inst: 0,
        ext: 0,
        latched: true,
        event: false,
        note: "LSU 使用已锁存命令执行访存；ready 为 0。寄存器操作数来自 Regfile。",
      },
    ],
  },
  busy: {
    name: "LSU 正忙 · 在 LOAD_WB 接替",
    steps: [
      {
        label: "等待可用",
        cycle: "C0",
        lsu: "EXEC",
        inst: 1,
        ext: 0,
        latched: false,
        event: false,
        note: "旧 load 正在 EXEC，ready=0，因此新指令的 lsu_valid=0。假定旧请求本周期成功接受。",
      },
      {
        label: "可接替",
        cycle: "C1",
        lsu: "LOAD_WB",
        inst: 1,
        ext: 0,
        latched: false,
        event: false,
        note: "旧 load 到达 LOAD_WB，ready=1，且无其他阻塞；新指令可以在本周期末接替。",
      },
      {
        label: "同沿接替",
        cycle: "C1 末沿后",
        lsu: "EXEC",
        inst: 0,
        ext: 0,
        latched: true,
        event: true,
        note: "同一沿完成旧 load 写回与新命令锁存，LOAD_WB → EXEC；返回 ready 降为 0。",
      },
      {
        label: "新命令执行",
        cycle: "C2",
        lsu: "EXEC",
        inst: 0,
        ext: 0,
        latched: true,
        event: false,
        note: "当前执行的是新命令；这条连接传递命令，不承载旧 load 的返回数据。",
      },
    ],
  },
  external: {
    name: "外部等待 · 观察门控反馈",
    steps: [
      {
        label: "外部等待",
        cycle: "C0",
        lsu: "EXEC",
        inst: 1,
        ext: 1,
        latched: false,
        event: false,
        note: "旧访存正在等待：lsu_ext_active=1，经 core 形成 lsu_block=1，新指令保持未派发。",
      },
      {
        label: "仍被门控",
        cycle: "C1",
        lsu: "LOAD_WB",
        inst: 1,
        ext: 1,
        latched: false,
        event: false,
        note: "旧请求已成功接受并进入 LOAD_WB；ext_q 尚未清除。即使 ready=1，lsu_block=1 仍阻止新派发。",
      },
      {
        label: "解除门控",
        cycle: "C2",
        lsu: "IDLE",
        inst: 1,
        ext: 0,
        latched: false,
        event: false,
        note: "旧 load 写回后回到 IDLE，外部等待标志清除。ready=1、block=0，新指令可以派发。",
      },
      {
        label: "接受新命令",
        cycle: "C2 末沿后",
        lsu: "EXEC",
        inst: 0,
        ext: 0,
        latched: true,
        event: true,
        note: "沿前 valid 与 ready 同为 1；本沿锁存新命令并进入 EXEC。",
      },
    ],
  },
};

export function snapshot(state) {
  const step = scenes[state.scene].steps[state.step];
  const ready = step.lsu === "IDLE" || step.lsu === "LOAD_WB";
  const fault = 0,
    block = !!(step.ext || fault),
    valid = !!(step.inst && ready && !block);
  return { ...step, ready: +ready, valid: +valid, block: +block, fault };
}

export const signalGroups = [
  {
    id: "imm",
    group: "data",
    name: "lsu_imm",
    direction: "in",
    width: 32,
    ends: "Dispatch → LSU",
    role: "地址立即数；锁存到 imm_q",
    value: () => hex(command.imm),
  },
  {
    id: "pc",
    group: "data",
    name: "lsu_pc",
    direction: "in",
    width: 32,
    ends: "Dispatch → LSU",
    role: "当前指令 PC；锁存到 pc_q",
    value: () => hex(command.pc),
  },
  {
    id: "op",
    group: "control",
    name: "lsu_op",
    direction: "in",
    width: 3,
    ends: "Dispatch → LSU",
    role: "访存大小与扩展方式；010 表示 LW",
    value: () => command.op,
  },
  {
    id: "rd",
    group: "control",
    name: "lsu_rd",
    direction: "in",
    width: 5,
    ends: "Dispatch → LSU",
    role: "目的寄存器编号；锁存到 rd_q",
    value: () => "5 / x5",
  },
  {
    id: "store",
    group: "control",
    name: "lsu_store",
    direction: "in",
    width: 1,
    ends: "Dispatch → LSU",
    role: "是否为 store；此例为 load",
    value: () => "0",
  },
  {
    id: "cbo",
    group: "control",
    name: "lsu_cbo",
    direction: "in",
    width: 2,
    ends: "Dispatch → LSU",
    role: "缓存块操作编码；此例 CBO_NONE",
    value: () => "00",
  },
  {
    id: "valid",
    group: "handshake",
    name: "lsu_valid",
    direction: "in",
    width: 1,
    ends: "Dispatch → LSU",
    role: "成功派发至 LSU；已经过 target_ready 与 blocked 等条件门控",
    value: (s) => String(s.valid),
  },
  {
    id: "ready",
    group: "handshake",
    name: "lsu_ready",
    direction: "out",
    width: 1,
    ends: "LSU → Dispatch",
    role: "IDLE 或 LOAD_WB 时可接收；参与 Dispatch 的 target_ready",
    value: (s) => String(s.ready),
  },
  {
    id: "ext",
    group: "feedback",
    name: "lsu_ext_active",
    direction: "out",
    width: 1,
    ends: "LSU → core",
    role: "外部等待活动；参与 core 的 lsu_block",
    value: (s) => String(s.ext),
  },
  {
    id: "fault",
    group: "feedback",
    name: "lsu_fault_valid",
    direction: "out",
    width: 1,
    ends: "LSU → core",
    role: "访存错误；参与 core 的 lsu_block，本例无故障",
    value: (s) => String(s.fault),
  },
  {
    id: "block",
    group: "feedback",
    name: "lsu_block",
    direction: "—",
    width: 1,
    ends: "core → Dispatch",
    role: "core 派生：lsu_ext_active || lsu_fault_valid；不是 LSU 端口",
    value: (s) => String(s.block),
  },
];
const groupColors = {
  data: colors.data,
  control: colors.control,
  handshake: colors.interface,
  feedback: colors.feedback,
};
const groupNames = {
  data: "数据载荷",
  control: "命令控制",
  handshake: "握手 / 接受",
  feedback: "门控反馈",
};

function selection(s, id, group, content) {
  const dim = s.focus !== "all" && s.focus !== group;
  return `<g opacity="${dim ? 0.2 : 1}" class="clickable" tabindex="0" role="button" data-real-signal="${id}" aria-label="查看 ${escape(id)}">${content}</g>`;
}
function tube(y, label, value, active, event, progress, selected) {
  let body = box(
    340,
    y - 18,
    720,
    36,
    "#e9a34b20",
    selected ? "#b8823e" : "#d9ae73",
    4,
    'stroke-width="1.3"',
  );
  body += text(700, y - 35, label, 16, colors.data, center + " " + mono);
  for (let x = 374; x < 1050; x += 90)
    body += `<path d="M ${x} ${y - 4} L ${x + 5} ${y} L ${x} ${y + 4}" fill="none" stroke="#d2a56b" stroke-width="1.2"/>`;
  if (active || event) {
    const x = event ? 470 + Math.min(1, progress) * 460 : 470;
    body += `<g class="packet">${box(x - 103, y - 23, 206, 46, event ? "#fff3db" : "#fff8ec", "#d8a157", 4)}${text(x, y + 1, value, 19, colors.data, center + " " + mono + ' font-weight="600"')}</g>`;
  } else body += text(700, y + 1, value, 16, "#b7a182", center + " " + mono);
  return body;
}

function dispatchNode(s, height) {
  const snap = snapshot(s),
    expanded = s.expanded,
    y = expanded ? 116 : 90,
    bottom = y + height;
  let body = `<path d="M 40 ${y} H 304 L 340 ${y + 36} V ${bottom - 36} L 304 ${bottom} H 40 Z" fill="#fffaf1" stroke="#bfa472" stroke-width="1.6"/>`;
  body +=
    text(66, y + 34, "Dispatch", 25, "#947028", 'font-weight="650"') +
    text(66, y + 65, "u_dispatch · 顺序单发射", 13, "#b09e7e");
  body +=
    box(61, y + 96, 252, 57, "white", "#e0d0ae", 4) +
    text(187, y + 125, command.instruction, 17, "#91702f", center + " " + mono);
  if (expanded) {
    body += text(65, y + 192, "派发条件", 13, "#9f8d6c");
    const rows = [
      ["inst_valid", snap.inst],
      ["target_ready", snap.ready],
      ["lsu_block", snap.block],
      ["score_hazard", 0],
      ["other blockers", 0],
    ];
    rows.forEach(([name, value], i) => {
      const yy = y + 227 + i * 43;
      body +=
        text(66, yy, name, 13, "#9e947f", mono) +
        text(
          291,
          yy,
          String(value),
          18,
          name === "lsu_block" && value
            ? colors.feedback
            : value
              ? "#7f9864"
              : "#a4b0b6",
          'text-anchor="end" ' + mono,
        );
    });
    body +=
      text(65, y + 474, "lsu_valid", 14, "#8f7a56", mono) +
      text(
        290,
        y + 474,
        String(snap.valid),
        24,
        snap.valid ? colors.interface : "#a7b1b8",
        'text-anchor="end" ' + mono,
      );
    body += text(
      65,
      y + 523,
      snap.block
        ? "门控反馈阻止派发"
        : snap.valid
          ? "可在本周期末派发"
          : snap.inst
            ? "等待 LSU ready"
            : "当前无有效指令",
      13,
      snap.block ? colors.feedback : "#ac9b7e",
    );
  } else
    body +=
      text(
        65,
        y + 204,
        `inst_valid ${snap.inst}  /  lsu_valid ${snap.valid}`,
        14,
        "#a28d68",
        mono,
      ) +
      text(
        65,
        y + 252,
        snap.valid
          ? "派发条件满足"
          : snap.block
            ? "等待门控解除"
            : snap.inst
              ? "等待 LSU ready"
              : "等待指令",
        15,
        "#9f8d6c",
      );
  return body;
}
function lsuNode(s, height) {
  const snap = snapshot(s),
    expanded = s.expanded,
    y = expanded ? 116 : 90;
  let body = box(
    1060,
    y,
    300,
    height,
    "#f1f6f9",
    "#a8bfce",
    5,
    'stroke-width="1.6"',
  );
  body +=
    text(1086, y + 34, "LSU", 25, "#496b82", 'font-weight="650"') +
    text(1086, y + 65, "u_lsu · Load / Store Unit", 13, "#8fa5b4");
  body +=
    box(
      1083,
      y + 98,
      254,
      55,
      snap.lsu === "EXEC" ? "#faf0dc" : "white",
      snap.lsu === "EXEC" ? "#cdb378" : "#c5d6e0",
      4,
    ) +
    text(
      1210,
      y + 126,
      snap.lsu,
      22,
      snap.lsu === "EXEC" ? "#a17b35" : "#597e95",
      center + " " + mono,
    );
  if (expanded) {
    body += text(1087, y + 191, "锁存的命令字段", 13, "#8fa4b2");
    const rows = [
      ["imm_q", hex(command.imm)],
      ["pc_q", hex(command.pc)],
      ["op_q", "010 / LW"],
      ["rd_q", "x5"],
      ["store_q", "0"],
      ["cbo_q", "00"],
    ];
    rows.forEach(([name, value], i) => {
      const yy = y + 228 + i * 38;
      body +=
        box(
          1082,
          yy - 16,
          256,
          33,
          snap.latched ? "#e9f4ed" : "white",
          snap.latched ? "#c7ddcc" : "#dde6ec",
          2,
        ) +
        text(1092, yy, name, 12, "#8b9fab", mono) +
        text(
          1328,
          yy,
          snap.latched ? value : s.scene === "normal" ? "—" : "旧命令",
          13,
          snap.latched ? "#4d8a69" : "#a6b3bd",
          'text-anchor="end" ' + mono,
        );
    });
    body +=
      text(1087, y + 488, "lsu_ready", 14, "#7f9ba9", mono) +
      text(
        1325,
        y + 488,
        String(snap.ready),
        23,
        snap.ready ? colors.interface : "#9eafb9",
        'text-anchor="end" ' + mono,
      );
    body += text(
      1087,
      y + 530,
      snap.event
        ? "本沿已接受 · 字段已锁存"
        : snap.ready
          ? "IDLE / LOAD_WB 可接收"
          : "EXEC 暂不接收新命令",
      12,
      snap.event ? "#4e8d6a" : "#8da4b4",
    );
  } else
    body +=
      text(
        1086,
        y + 204,
        `ready = ${snap.ready}`,
        18,
        snap.ready ? colors.interface : "#8c9faa",
        mono,
      ) +
      text(
        1086,
        y + 252,
        snap.latched
          ? "新命令已锁存"
          : s.scene === "normal"
            ? "等待新命令"
            : "正在处理旧命令",
        14,
        "#8da4b2",
      );
  return body;
}

export function renderRealConnection(s) {
  const snap = snapshot(s),
    active = !!snap.valid,
    event = snap.event;
  let body = defs("rl");
  if (!s.expanded) {
    body +=
      '<defs><marker id="rl-bundle-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="28" markerHeight="28" markerUnits="userSpaceOnUse" orient="auto"><path d="M 0 0 L 8 4 L 0 8 Z" fill="#4775b7"/></marker></defs>';
    body += text(
      700,
      100,
      "DISPATCH ↔ LSU / COMMAND INTERFACE",
      12,
      "#8c9fac",
      center + " " + mono,
    );
    body +=
      '<path d="M 340 249 H 1054" fill="none" stroke="#4775b7" stroke-width="13" marker-end="url(#rl-bundle-arrow)"/>';
    if (active || event)
      body += `<circle cx="${event ? 390 + s.progress * 610 : 392}" cy="249" r="7" fill="#efb469"/>`;
    body +=
      text(
        700,
        206,
        "LSU 命令线束",
        21,
        colors.request,
        center + ' font-weight="600"',
      ) + text(700, 294, "8 根直连信号 + core 门控反馈", 15, "#849dad", center);
    body += `<g class="clickable" role="button" tabindex="0" data-real-expand="true" aria-label="展开命令线束">${box(580, 326, 240, 42, "white", "#cedde7", 4)}${text(700, 348, "点击粗线，展开连接 ↗", 14, "#5b7e95", center)}</g>`;
    body += `<path d="M 340 249 H 1054" stroke="transparent" stroke-width="65" fill="none" class="clickable" role="button" tabindex="0" data-real-expand="true" aria-label="展开 Dispatch 与 LSU 的命令线束"/>`;
    body += dispatchNode(s, 311) + lsuNode(s, 311);
    body += text(
      700,
      446,
      "命令字段 →   ·   接收能力与门控反馈 ←",
      13,
      "#92a4b0",
      center,
    );
    return body;
  }
  body += text(
    700,
    35,
    "同一条连接，展开为数据、控制、握手和反馈",
    14,
    "#8da2b0",
    center,
  );
  body += selection(
    s,
    "imm",
    "data",
    tube(
      205,
      "lsu_imm [31:0]",
      hex(command.imm),
      active,
      event,
      s.progress,
      s.signal === "imm",
    ),
  );
  body += selection(
    s,
    "pc",
    "data",
    tube(
      290,
      "lsu_pc [31:0]",
      hex(command.pc),
      active,
      event,
      s.progress,
      s.signal === "pc",
    ),
  );
  for (const [i, id, label, value] of [
    [0, "op", "lsu_op [2:0]", "010 / LW"],
    [1, "rd", "lsu_rd [4:0]", "5 / x5"],
    [2, "store", "lsu_store", "0 / load"],
    [3, "cbo", "lsu_cbo [1:0]", "00 / NONE"],
  ]) {
    const y = 365 + i * 48,
      c = s.signal === id ? "#936019" : colors.control;
    let row = route(
      "rl",
      `M 340 ${y} H 1060`,
      "control",
      s.signal === id ? 3 : 1.6,
      true,
      'stroke-dasharray="6 5"',
    );
    row +=
      text(526, y - 16, label, 14, c, center + " " + mono) +
      text(829, y - 16, value, 14, c, center + " " + mono);
    if (event)
      row += `<circle cx="${393 + s.progress * 620}" cy="${y}" r="3.5" fill="${c}"/>`;
    row += `<path d="M 340 ${y} H 1060" fill="none" stroke="transparent" stroke-width="31"/>`;
    body += selection(s, id, "control", row);
  }
  const validY = 579,
    readyY = 631;
  const validLine =
    route(
      "rl",
      `M 340 ${validY} H 1060`,
      snap.valid ? "interface" : "muted",
      s.signal === "valid" ? 4 : snap.valid ? 3 : 1.6,
      true,
    ) +
    text(
      565,
      validY - 17,
      `lsu_valid = ${snap.valid}`,
      15,
      snap.valid ? colors.interface : "#94a8b4",
      center + " " + mono,
    ) +
    `<path d="M 340 ${validY} H 1060" fill="none" stroke="transparent" stroke-width="28"/>`;
  const readyLine =
    route(
      "rl",
      `M 1060 ${readyY} H 340`,
      snap.ready ? "interface" : "muted",
      s.signal === "ready" ? 4 : snap.ready ? 3 : 1.6,
      true,
    ) +
    text(
      565,
      readyY + 24,
      `lsu_ready = ${snap.ready}`,
      15,
      snap.ready ? colors.interface : "#94a8b4",
      center + " " + mono,
    ) +
    `<path d="M 340 ${readyY} H 1060" fill="none" stroke="transparent" stroke-width="28"/>`;
  body +=
    selection(
      s,
      "valid",
      "handshake",
      validLine +
        '<rect x="340" y="546" width="720" height="49" fill="transparent"/>',
    ) +
    selection(
      s,
      "ready",
      "handshake",
      readyLine +
        '<rect x="340" y="610" width="720" height="65" fill="transparent"/>',
    );
  const gate =
    box(
      750,
      567,
      239,
      76,
      event ? "#e4f3e9" : "#f6fbf9",
      event ? "#8db99a" : "#c7ddd4",
      4,
    ) +
    text(
      870,
      589,
      event ? "ACCEPTED AT EDGE" : snap.valid ? "可在沿上接受" : "WAIT",
      13,
      event || snap.valid ? colors.interface : "#8b9e99",
      center + " " + mono,
    ) +
    text(
      870,
      620,
      event
        ? "沿前 valid=1 / ready=1"
        : `valid ${snap.valid}  /  ready ${snap.ready}`,
      11,
      "#819e93",
      center + " " + mono,
    );
  body += selection(s, "valid", "handshake", gate);
  let feedback = route(
    "rl",
    "M 1060 688 H 1006 V 757 H 825",
    "feedback",
    snap.block ? 3.5 : 2,
    true,
    'stroke-dasharray="12 5 2 5"',
  );
  feedback += route(
    "rl",
    "M 588 757 H 394 V 650 H 340",
    "feedback",
    snap.block ? 3.5 : 2,
    true,
    'stroke-dasharray="12 5 2 5"',
  );
  feedback +=
    box(588, 724, 237, 66, snap.block ? "#f0e8f7" : "white", "#cfc0e0", 4) +
    text(
      706,
      746,
      `core · lsu_block = ${snap.block}`,
      14,
      colors.feedback,
      center + " " + mono,
    ) +
    text(
      706,
      774,
      "ext_active || fault_valid",
      11,
      "#a38bb9",
      center + " " + mono,
    );
  feedback +=
    text(
      965,
      711,
      `ext ${snap.ext} / fault ${snap.fault}`,
      12,
      colors.feedback,
      'text-anchor="end" ' + mono,
    ) + text(481, 718, "反馈至 blocked", 13, colors.feedback, center);
  body += selection(s, "block", "feedback", feedback);
  body += dispatchNode(s, 580) + lsuNode(s, 580);
  body +=
    box(336, 646, 8, 8, "white", colors.feedback, 1) +
    box(1056, 684, 8, 8, "white", colors.feedback, 1);
  for (const y of [205, 290, 365, 413, 461, 509, 579, 631]) {
    const color =
      y < 330 ? colors.data : y < 550 ? colors.control : colors.interface;
    body +=
      box(336, y - 4, 8, 8, "white", color, 1) +
      box(1056, y - 4, 8, 8, "white", color, 1);
  }
  body += text(
    700,
    818,
    "固定源码 6347db3 · 方向与字段依据 RTL · 播放为逻辑推导的教学演示",
    11,
    "#96a9b7",
    center,
  );
  return body;
}

export function renderRealSignals(s) {
  const snap = snapshot(s);
  return `<table class="real-signal-table"><thead><tr><th>信号</th><th>方向¹</th><th>位宽</th><th>当前值</th><th>端点 / 作用</th></tr></thead><tbody>${signalGroups.map((field) => `<tr class="${s.signal === field.id ? "selected-row" : ""}${s.focus !== "all" && s.focus !== field.group ? " dim-row" : ""}" data-real-row="${field.id}"><td><button data-real-signal="${field.id}" class="signal-name" style="--signal-color:${groupColors[field.group]}"><i></i>${field.name}</button></td><td>${field.direction}</td><td>${field.width}</td><td class="signal-value">${escape(field.value(snap))}</td><td><strong>${field.ends}</strong><span>${field.role}</span></td></tr>`).join("")}</tbody></table><p class="table-note">¹ 方向相对于 LSU；lsu_block 由 core 派生，方向列以 — 标记。命令字段持续由译码结果驱动，是否接受单独看派发条件和时钟沿。</p>`;
}
export function renderRealTimeline(s) {
  return scenes[s.scene].steps
    .map(
      (step, i) =>
        `<button data-real-step="${i}" class="${s.step === i ? "active" : ""}" aria-current="${s.step === i ? "step" : "false"}"><span class="step-number">${String(i + 1).padStart(2, "0")}</span><span>${step.label}<small>${step.cycle}</small></span></button>`,
    )
    .join("");
}
export function renderRealExplanation(s) {
  const snap = snapshot(s),
    field = signalGroups.find((field) => field.id === s.signal);
  const title = field
    ? field.name + " · " + groupNames[field.group]
    : "同一接口，四类信息";
  const content = field
    ? field.role +
      "。" +
      (field.group === "feedback"
        ? "反馈经 core 汇聚后影响 Dispatch；与 ready 的接收能力分别表达。"
        : field.group === "data"
          ? "橙色管道在此传输的是命令数据。寄存器源值由 Regfile 提供。"
          : field.group === "handshake"
            ? "本核 lsu_valid 已经经过派发门控，ready=0 时不会维持一个独立的 valid=1 请求。"
            : "控制字段与立即数、PC 在同一接受沿锁存。")
    : "橙色管道携带立即数与 PC，细虚线携带命令控制，配对轨道显示派发与接收能力，外侧回路表达 core 的门控反馈。";
  return `<div class="mini-heading"><span class="eyebrow">SELECTED CONNECTION</span><span>${field ? groupNames[field.group] : "Dispatch ↔ LSU"}</span></div><h2>${escape(title)}</h2><p>${escape(content)}</p><div class="event-observation"><span>${escape(snap.cycle)}</span><strong>${escape(snap.note)}</strong></div><div class="real-source-links"><a href="${rtlBase}id_stage/dispatch.v#L201" target="_blank" rel="noreferrer">派发条件 ↗</a><a href="${rtlBase}ex_stage/lsu.v#L81" target="_blank" rel="noreferrer">LSU 锁存 ↗</a><a href="${rtlBase}core.v#L270" target="_blank" rel="noreferrer">core 门控 ↗</a></div>`;
}
