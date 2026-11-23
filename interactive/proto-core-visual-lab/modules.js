export const colors = {
  compute: "#745a9c",
  storage: "#486f8c",
  control: "#a67429",
  interface: "#25867e",
  handshake: "#25867e",
  data: "#d08331",
  request: "#4775b7",
  response: "#25867e",
  feedback: "#8a6baa",
  writeback: "#388361",
  muted: "#a5b3bd",
  ink: "#294352",
};
export const escape = (value) =>
  String(value).replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
export const hex = (value) =>
  "0x" + (Number(value) >>> 0).toString(16).toUpperCase().padStart(8, "0");
export const text = (x, y, value, size = 14, color = colors.ink, attrs = "") =>
  `<text x="${x}" y="${y}" font-size="${size}" fill="${color}" dominant-baseline="middle" ${attrs}>${escape(value)}</text>`;
export const box = (
  x,
  y,
  w,
  h,
  fill = "white",
  stroke = "#d9e3e9",
  radius = 4,
  attrs = "",
) =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${radius}" fill="${fill}" stroke="${stroke}" ${attrs}/>`;
export const defs = (id) =>
  `<defs>${Object.entries(colors)
    .map(
      ([name, color]) =>
        `<marker id="${id}-${name}" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 0 L 8 4 L 0 8 Z" fill="${color}"/></marker>`,
    )
    .join("")}</defs>`;
export const route = (
  id,
  d,
  type = "muted",
  width = 2,
  arrow = true,
  attrs = "",
) =>
  `<path d="${d}" fill="none" stroke="${colors[type] || type}" stroke-width="${width}" stroke-linejoin="round" ${arrow ? `marker-end="url(#${id}-${type})"` : ""} ${attrs}/>`;
const mono = 'class="mono"';
const center = 'text-anchor="middle"';
const opGlyph = { add: "+", sub: "−", and: "∧", xor: "⊕", shl: "≪" };
const opName = { add: "ADD", sub: "SUB", and: "AND", xor: "XOR", shl: "SLL" };

export function aluResult(a, b, operation) {
  return (
    {
      add: () => a + b,
      sub: () => a - b,
      and: () => a & b,
      xor: () => a ^ b,
      shl: () => a << (b & 31),
    }[operation]() >>> 0
  );
}

export function renderCompute(s) {
  const { kind, a, b, operation, step, flash } = s;
  let body = defs("cp");
  if (kind === "alu") {
    body +=
      route("cp", "M 96 84 H 184", "compute", 2.5) +
      route("cp", "M 96 192 H 184", "compute", 2.5);
    body +=
      box(14, 64, 82, 40, "white", "#e2d9eb") +
      text(
        55,
        84,
        String(a),
        String(a).length > 6 ? 12 : 19,
        colors.compute,
        center + " " + mono,
      );
    body +=
      box(14, 172, 82, 40, "white", "#e2d9eb") +
      text(
        55,
        192,
        String(b),
        String(b).length > 6 ? 12 : 19,
        colors.compute,
        center + " " + mono,
      );
    body +=
      text(18, 46, "OPERAND A", 8, "#98a2ae", mono) +
      text(18, 231, "OPERAND B", 8, "#98a2ae", mono);
    body += `<g class="${flash ? "event-flash" : ""}"><path d="M 184 35 L 313 63 L 371 108 L 371 168 L 313 212 L 184 240 L 184 168 L 212 138 L 184 108 Z" fill="#f1ebf8" stroke="${colors.compute}" stroke-width="2"/>`;
    body +=
      text(
        273,
        99,
        opName[operation],
        18,
        colors.compute,
        center + ' font-weight="600"',
      ) +
      text(275, 151, opGlyph[operation], 48, colors.compute, center) +
      text(274, 197, "ALU", 9, "#998aaf", center + " " + mono) +
      "</g>";
    body +=
      route("cp", "M 371 138 H 434", "compute", 3) +
      box(434, 111, 134, 54, "white", "#cdbddf");
    const result = aluResult(a, b, operation);
    body +=
      text(
        501,
        136,
        result,
        String(result).length > 8 ? 16 : 24,
        colors.compute,
        center + " " + mono,
      ) + text(500, 185, "RESULT / 32 bit", 9, "#9c8aac", center + " " + mono);
    body += text(
      273,
      262,
      "2 operands · combinational result",
      9,
      "#9c91aa",
      center + " " + mono,
    );
  } else if (kind === "mlu") {
    const stage = step % 3,
      result = Number((BigInt(a) * BigInt(b)) & 0xffffffffn);
    body +=
      box(110, 36, 360, 207, "#f4f0f9", "#cdbfdf", 6) +
      text(134, 62, "MLU", 19, colors.compute, 'font-weight="600"') +
      text(442, 62, "×", 33, colors.compute, center);
    body +=
      route("cp", "M 24 143 H 110", "compute") +
      text(35, 116, "A × B", 13, colors.compute, mono);
    for (let i = 0; i < 2; i++) {
      const x = 137 + i * 170,
        active = stage === i + 1;
      body += `<g class="${active && flash ? "event-flash" : ""}">${box(x, 103, 137, 94, active ? "#e6daf4" : "white", active ? colors.compute : "#dfd5e9")}`;
      body +=
        text(
          x + 68,
          126,
          `M${i + 1}`,
          12,
          colors.compute,
          center + " " + mono,
        ) +
        text(
          x + 68,
          158,
          i === 0 ? "运算 / 锁存" : "结果有效",
          14,
          active ? colors.compute : "#a69bb4",
          center,
        ) +
        "</g>";
      body += text(
        x + 68,
        219,
        `${i ? "valid2_q" : "valid_q"} = ${active ? 1 : 0}`,
        10,
        "#9988aa",
        center + " " + mono,
      );
    }
    body +=
      route("cp", "M 274 148 H 307", "compute", 2.5) +
      route("cp", "M 470 143 H 556", stage === 2 ? "compute" : "muted", 2.5);
    body +=
      text(
        514,
        111,
        stage === 2 ? String(result) : "—",
        16,
        colors.compute,
        center + " " + mono,
      ) +
      text(
        290,
        263,
        "点“推进阶段”，观察 valid 在结果通路中移动",
        11,
        "#95899e",
        center,
      );
  } else {
    const count = Math.max(0, 32 - step),
      ready = step >= 32;
    body +=
      box(112, 35, 356, 207, "#f4f0f9", "#cdbfdf", 6) +
      text(138, 63, "DVU", 19, colors.compute, 'font-weight="600"') +
      text(442, 63, "÷", 33, colors.compute, center);
    body += route("cp", "M 152 100 H 428 V 198 H 152 V 121", "compute", 2.5);
    body +=
      text(
        290,
        122,
        ready ? "结果有效" : "迭代执行",
        15,
        colors.compute,
        center,
      ) +
      text(290, 160, `cnt = ${count}`, 25, colors.compute, center + " " + mono);
    body +=
      route("cp", "M 24 142 H 112", "compute") +
      text(26, 110, "A ÷ B", 13, colors.compute, mono);
    body += route("cp", "M 468 142 H 558", ready ? "compute" : "muted", 2.5);
    body += text(
      516,
      109,
      ready ? String(b ? Math.floor(a / b) : 0xffffffff) : "—",
      15,
      colors.compute,
      center + " " + mono,
    );
    body += text(
      290,
      262,
      "32 次迭代示意 · 可按单次或 8 次推进观察",
      11,
      "#95899e",
      center,
    );
  }
  return body;
}

export function renderStorage(s) {
  let body = defs("st");
  if (s.kind === "scoreboard") {
    body +=
      box(61, 18, 458, 237, "#f0f5f8", "#bdcfdc", 5) +
      text(
        83,
        42,
        "SCOREBOARD",
        12,
        colors.storage,
        mono + ' font-weight="600"',
      ) +
      text(493, 42, "busy[31:0]", 10, "#8c9eaa", 'text-anchor="end" ' + mono);
    for (let i = 0; i < 32; i++) {
      const x = 83 + (i % 8) * 52,
        y = 68 + Math.floor(i / 8) * 41,
        busy = s.busy.has(i);
      body += `<g class="clickable" tabindex="0" role="button" data-busy="${i}" aria-label="x${i} ${busy ? "busy" : "空闲"}">${box(x, y, 44, 33, busy ? "#e3bd77" : "#fff", busy ? "#b98431" : "#d3e0e8", 3)}${text(x + 22, y + 17, String(i), 12, busy ? "#835a1b" : "#8098a7", center + " " + mono)}</g>`;
    }
    body +=
      text(85, 239, "■ busy", 10, "#a97728", mono) +
      text(220, 239, "□ available", 10, "#8d9fa9", mono) +
      text(
        500,
        239,
        `${s.busy.size} / 31 occupied`,
        10,
        colors.storage,
        'text-anchor="end" ' + mono,
      );
  } else {
    const memory = s.kind === "tcm",
      rows = memory ? [0, 4, 8, 12, 16] : [0, 1, 2, 5, 6],
      valueAt = (i) => (memory ? s.memory[i] : s.regs[i]);
    body +=
      box(115, 19, 351, 236, "#f1f6f9", "#bdcfdc", 5) +
      text(
        134,
        44,
        memory ? "DTCM / ADDRESS ROWS" : "REGFILE / 32 × 32 bit",
        11,
        colors.storage,
        mono + ' font-weight="600"',
      );
    rows.forEach((index, row) => {
      const y = 65 + row * 34,
        selected = index === s.selected,
        changed = s.changed.has(index);
      body += `<g class="clickable ${changed ? "event-flash" : ""}" tabindex="0" role="button" data-cell="${index}" aria-label="选择${memory ? "地址 " + hex(0x80100000 + index) : "寄存器 x" + index}">`;
      body += box(
        127,
        y,
        327,
        31,
        changed ? "#e7f4e9" : selected ? "#e4edf4" : "white",
        selected ? "#9db9cd" : "#dde6ec",
        2,
      );
      body +=
        text(
          140,
          y + 16,
          memory ? hex(0x80100000 + index) : `x${index}`,
          memory ? 11 : 13,
          colors.storage,
          mono,
        ) +
        text(
          440,
          y + 16,
          hex(valueAt(index) || 0),
          12,
          changed ? "#3e8860" : "#6e8798",
          'text-anchor="end" ' + mono,
        );
      if (!memory && index === 0)
        body += text(207, y + 16, "恒零", 9, "#a9b6bf");
      body += "</g>";
    });
    if (memory) {
      body +=
        route("st", "M 20 113 H 115", "storage", 2) +
        text(23, 92, "ADDR", 9, colors.storage, mono) +
        route("st", "M 466 146 H 560", "storage", 2) +
        text(495, 123, "RDATA", 9, colors.storage, mono);
    } else {
      body +=
        route("st", "M 19 112 H 115", "writeback", 2) +
        route("st", "M 19 184 H 115", "writeback", 2);
      body +=
        text(22, 91, "WB0", 10, colors.writeback, mono) +
        text(22, 163, "WB1", 10, colors.writeback, mono);
      body +=
        route("st", "M 466 112 H 560", "storage", 2) +
        route("st", "M 466 184 H 560", "storage", 2);
      body +=
        text(498, 91, "RS1", 10, colors.storage, mono) +
        text(498, 163, "RS2", 10, colors.storage, mono);
      body +=
        '<path d="M 280 255 L 287 246 L 294 255" fill="none" stroke="#8aa0b0" stroke-width="1.5"/>' +
        text(304, 255, "CLK", 8, "#97a8b4", mono);
    }
  }
  return body;
}

export const targets = ["ALU", "BRU", "MLU", "DVU", "LSU", "CSR"];
export function renderControl(s) {
  let body = defs("ct");
  if (s.kind === "dispatch") {
    body +=
      route("ct", "M 25 138 H 155", s.stall ? "muted" : "control", 2.5) +
      text(24, 111, "INSTRUCTION", 9, "#9d967f", mono);
    body += `<path d="M 155 39 H 302 L 335 72 V 205 L 302 238 H 155 Z" fill="#fcf5e9" stroke="${colors.control}" stroke-width="1.8"/>`;
    body +=
      text(
        242,
        101,
        "DISPATCH",
        16,
        colors.control,
        center + ' font-weight="600"',
      ) +
      text(
        241,
        140,
        s.stall ? "HOLD" : "1 → 6",
        27,
        s.stall ? "#b7884c" : colors.control,
        center + " " + mono,
      ) +
      text(
        241,
        182,
        s.stall ? "等待条件解除" : "顺序单发射",
        11,
        "#ae9e80",
        center,
      );
    targets.forEach((target, i) => {
      const y = 31 + i * 42,
        active = s.target === target && !s.stall;
      body +=
        `<g class="clickable ${active && s.flash ? "event-flash" : ""}" tabindex="0" role="button" data-target="${target}" aria-label="选择 ${target}"><rect x="335" y="${y - 17}" width="215" height="34" fill="transparent"/>` +
        route(
          "ct",
          `M 335 ${y} H 450`,
          active ? "control" : "muted",
          active ? 3 : 1.5,
        ) +
        box(
          450,
          y - 13,
          100,
          27,
          active ? "#f4e6c9" : "#fff",
          active ? "#c4a05c" : "#dde4e8",
          3,
        ) +
        text(
          500,
          y + 1,
          target,
          11,
          active ? colors.control : "#a0adb5",
          center + " " + mono,
        ) +
        "</g>";
    });
    // The fan-out joins the actual selector boundary before turning vertically.
    body +=
      route("ct", "M 335 31 V 72", "muted", 1.5, false) +
      route("ct", "M 335 205 V 241", "muted", 1.5, false);
  } else if (s.kind === "mux") {
    const chosen = Number(s.target),
      values = [12, 7, 19];
    body +=
      `<path d="M 246 35 L 340 80 V 196 L 246 241 Z" fill="#fcf5e9" stroke="${colors.control}" stroke-width="1.8"/>` +
      text(287, 138, "MUX", 19, colors.control, center + ' font-weight="600"');
    values.forEach((value, i) => {
      const y = 68 + i * 70,
        active = chosen === i;
      body +=
        `<g class="clickable" tabindex="0" role="button" data-target="${i}" aria-label="选择输入 ${i}"><rect x="28" y="${y - 24}" width="218" height="48" fill="transparent"/>` +
        box(
          28,
          y - 19,
          93,
          38,
          active ? "#fff0d5" : "white",
          active ? "#c6a669" : "#dfe6ea",
        ) +
        text(
          74,
          y,
          value,
          18,
          active ? colors.control : "#96a5b0",
          center + " " + mono,
        ) +
        route(
          "ct",
          `M 121 ${y} H 246`,
          active ? "control" : "muted",
          active ? 3 : 1.5,
        ) +
        text(223, y - 16, `IN ${i}`, 9, "#a79c85", mono) +
        "</g>";
    });
    body +=
      route("ct", "M 340 138 H 438", "control", 3) +
      box(438, 114, 112, 49, "white", "#cfb57c") +
      text(494, 139, values[chosen], 24, colors.control, center + " " + mono);
    body +=
      route(
        "ct",
        "M 289 269 V 218",
        "control",
        1.5,
        true,
        'stroke-dasharray="4 4"',
      ) + text(320, 258, `SEL = ${chosen}`, 10, colors.control, mono);
  } else {
    const taken = s.target === "taken";
    body +=
      `<path d="M 275 52 L 360 138 L 275 223 L 190 138 Z" fill="#fcf5e9" stroke="${colors.control}" stroke-width="1.8"/>` +
      text(275, 122, "BRU", 18, colors.control, center + ' font-weight="600"') +
      text(275, 154, "A == B ?", 13, "#9d885e", center + " " + mono);
    body +=
      route("ct", "M 30 138 H 190", "control", 2) +
      text(33, 112, "分支条件", 11, colors.control);
    body +=
      route(
        "ct",
        "M 360 138 H 400 V 76 H 552",
        taken ? "control" : "muted",
        taken ? 3 : 1.5,
      ) +
      route(
        "ct",
        "M 360 138 H 400 V 209 H 552",
        taken ? "muted" : "control",
        taken ? 1.5 : 3,
      );
    body +=
      text(
        425,
        53,
        "TAKEN / TARGET",
        10,
        taken ? colors.control : "#a6b1b6",
        mono,
      ) +
      text(
        425,
        186,
        "FALLTHROUGH",
        10,
        taken ? "#a6b1b6" : colors.control,
        mono,
      ) +
      text(
        275,
        258,
        taken ? "redirect → 0x8000_0040" : "next PC → PC + 4",
        12,
        colors.control,
        center + " " + mono,
      );
  }
  return body;
}

export function renderInterface(s) {
  let body = defs("io");
  const condition = s.valid && s.ready;
  if (s.kind === "axi") {
    body +=
      box(60, 17, 460, 241, "#eff7f5", "#b8d8d0", 5) +
      text(
        81,
        42,
        "AXI / INDEPENDENT CHANNELS",
        11,
        colors.interface,
        mono + ' font-weight="600"',
      );
    ["AW", "W", "B", "AR", "R"].forEach((name, i) => {
      const y = 65 + i * 36,
        selected = s.channel === name,
        reverse = name === "B" || name === "R";
      body +=
        `<g class="clickable" tabindex="0" role="button" data-channel="${name}" aria-label="选择 ${name} 通道">` +
        box(
          73,
          y,
          433,
          30,
          selected ? "#dcefe9" : "white",
          selected ? "#84b4a5" : "#d9e9e3",
          3,
        ) +
        text(
          91,
          y + 15,
          name,
          12,
          colors.interface,
          mono + ' font-weight="600"',
        );
      body += route(
        "io",
        reverse ? `M 350 ${y + 15} H 153` : `M 153 ${y + 15} H 350`,
        selected ? "interface" : "muted",
        selected ? 2.5 : 1.5,
      );
      body +=
        text(
          387,
          y + 15,
          selected ? `V${+s.valid} / R${+s.ready}` : "独立握手",
          10,
          selected ? colors.interface : "#9aada6",
          mono,
        ) + "</g>";
    });
  } else {
    body += `<path d="M 142 32 H 437 V 76 H 454 V 211 H 437 V 244 H 142 V 211 H 125 V 76 H 142 Z" fill="#eff7f5" stroke="${colors.interface}" stroke-width="1.8"/>`;
    body += text(
      290,
      61,
      "DBUS PORT",
      17,
      colors.interface,
      center + ' font-weight="600"',
    );
    body +=
      route("io", "M 22 115 H 188", s.valid ? "interface" : "muted", 2.5) +
      text(23, 95, "REQ", 9, colors.interface, mono);
    body +=
      route("io", "M 392 115 H 558", condition ? "interface" : "muted", 2.5) +
      text(501, 95, "ACCEPT", 9, colors.interface, mono);
    body += box(
      188,
      95,
      204,
      44,
      condition ? "#ddf1e3" : "#fff6e8",
      condition ? "#85b495" : "#d9bf89",
      4,
    );
    body += text(
      290,
      117,
      condition ? "valid && ready" : "WAIT · " + (!s.valid ? "valid" : "ready"),
      13,
      condition ? "#398458" : "#ad843c",
      center + " " + mono,
    );
    body +=
      route("io", "M 558 181 H 392", "response", 2) +
      route("io", "M 188 181 H 22", "response", 2);
    body += text(
      290,
      181,
      "RDATA / 32 bit",
      12,
      colors.interface,
      center + " " + mono,
    );
    body += text(
      290,
      219,
      "请求接受与读数据使用分别观察",
      9,
      "#85a69e",
      center,
    );
    if (s.flash)
      body += `<g class="event-flash">${box(204, 149, 174, 21, "#e6f5eb", "#bad8c4", 2)}${text(291, 160, "ACCEPTED AT EDGE", 9, "#398458", center + " " + mono)}</g>`;
  }
  return body;
}

const lsuStates = ["IDLE", "EXEC", "LOAD_WB", "IDLE"];
export const lsuEvents = [
  "本周期末接受 load；源索引与操作信息锁存。",
  "本周期末请求被接受，下一周期使用 DTCM 读数据。",
  "本周期末 WB1 写入 x5，相关 busy 位清除。",
  "x5 已更新；当前 load 完成，LSU 回到 IDLE。",
];
export function renderLSU(s) {
  const i = s.cycle,
    state = lsuStates[i];
  let body =
    defs("ls") +
    box(32, 16, 1096, 252, "#f0f5f9", "#adc2d1", 5) +
    text(55, 44, "LSU", 19, "#4e687f", 'font-weight="650"');
  body += text(
    115,
    44,
    "ADDRESS · CONTROL · DATA FORMAT · I/O",
    9,
    "#8a9fad",
    mono,
  );
  lsuStates.slice(0, 3).forEach((label, k) => {
    const x = 590 + k * 167,
      active = label === state;
    body +=
      `<g class="clickable" tabindex="0" role="button" data-lsu-cycle="${k}" aria-label="查看 ${label} 周期">` +
      box(
        x,
        31,
        145,
        28,
        active ? "#f9e9ca" : "white",
        active ? "#c69d52" : "#cedce5",
        3,
      ) +
      text(
        x + 72,
        46,
        label,
        11,
        active ? "#9f742c" : "#91a3af",
        center + " " + mono,
      ) +
      "</g>";
  });
  if (!s.expanded) {
    body +=
      text(580, 132, `C${i} · ${state}`, 34, "#4e687f", center + " " + mono) +
      text(
        580,
        191,
        "地址计算  +  状态控制  +  访存端口",
        15,
        "#8ca2b1",
        center,
      );
    return body;
  }
  body +=
    `<path d="M 122 96 L 210 113 L 245 137 V 175 L 210 200 L 122 215 V 173 L 138 156 L 122 138 Z" fill="${i === 1 ? "#f9ebd6" : "#ede8f6"}" stroke="${colors.compute}" stroke-width="1.5"/>` +
    text(181, 137, "ADDR", 12, colors.compute, center + " " + mono) +
    text(180, 176, "+", 30, colors.compute, center);
  body +=
    text(75, 112, "rs1", 10, "#819aa9", center + " " + mono) +
    text(75, 199, "imm", 10, "#819aa9", center + " " + mono);
  body +=
    route("ls", "M 60 133 H 122", i === 1 ? "data" : "muted", 2) +
    route("ls", "M 60 180 H 122", i === 1 ? "data" : "muted", 2);
  body +=
    route("ls", "M 245 156 H 301", i === 1 ? "data" : "muted", 2.5) +
    box(301, 108, 191, 96, "#fcf5e9", "#d9c29a", 4) +
    text(396, 139, "对齐 / 掩码", 14, colors.control, center) +
    text(396, 176, "LW · aligned", 11, "#a7977a", center + " " + mono);
  body +=
    route("ls", "M 492 156 H 548", i === 1 ? "data" : "muted", 2.5) +
    box(548, 108, 171, 96, "#edf7f3", "#afcfc4", 4) +
    text(634, 139, "DBUS I/O", 14, colors.interface, center) +
    text(
      634,
      176,
      i === 1 ? "请求接受" : "REQ / RDATA",
      11,
      "#739a90",
      center + " " + mono,
    );
  body +=
    route(
      "ls",
      "M 719 156 H 773",
      i === 2 ? "response" : "muted",
      i === 2 ? 3 : 2,
    ) +
    box(773, 108, 212, 96, i === 2 ? "#f9ebd6" : "#f3eef9", "#cbbbdc", 4) +
    text(879, 138, "Load 格式化", 14, colors.compute, center) +
    text(
      879,
      177,
      i === 2 ? "0x1234_5678" : "截取 / 扩展",
      11,
      i === 2 ? colors.data : "#a091b0",
      center + " " + mono,
    );
  body +=
    route(
      "ls",
      "M 985 156 H 1095",
      i === 2 ? "writeback" : "muted",
      i === 2 ? 3.5 : 2,
    ) +
    text(1041, 128, "WB1", 11, colors.writeback, center + " " + mono) +
    text(
      1041,
      188,
      i === 2 ? "x5 ← 新值" : i === 3 ? "x5 已更新" : "valid = 0",
      10,
      i >= 2 ? colors.writeback : "#9caab2",
      center + " " + mono,
    );
  body += text(
    582,
    243,
    "功能区表示职责展开；位置不表示新增流水级。",
    10,
    "#97a8b5",
    center,
  );
  return body;
}
