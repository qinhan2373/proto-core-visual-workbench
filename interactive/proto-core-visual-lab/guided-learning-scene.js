import { catalog, families } from "./catalog-model.js";
import { renderSymbol } from "./module-symbols.js";
import { colors, escape, text, hex, defs } from "./modules.js";
import { wireTypes } from "./wires.js";
import { courses, lessonFrame } from "./guided-learning-model.js";

const modules = new Map(catalog.map((m) => [m.id, m]));
modules.set("fault", modules.get("fault_ctrl"));
const center = 'text-anchor="middle"';
const t = (x, y, value, size = 22, color = colors.ink, attrs = "") =>
  text(x, y, value, size, color, attrs);
const path = (points) =>
  points.map(([x, y], i) => `${i ? "L" : "M"} ${x} ${y}`).join(" ");
const rect = (x, y, w, h, fill, stroke, r = 4) =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}" stroke="${stroke}"/>`;
function tag(x, y, label, color = colors.data, width = 150) {
  return (
    rect(x - width / 2, y - 19, width, 38, "#fff", color, 5) +
    t(x, y, label, 17, color, center + ' class="mono"')
  );
}

// Teaching scenes keep the approved shells but place the active logical ports
// on facing edges. Their positions are presentation choices, not RTL pin sites.
const shellBounds = {
  ifu: [100, 40, 400, 267],
  dispatch: [100, 34, 374, 276],
  regfile: [100, 36, 420, 279],
  alu: [142, 42, 390, 268],
  lsu: [100, 43, 420, 267],
  bru: [100, 48, 420, 264],
  mlu: [100, 47, 420, 264],
  dvu: [100, 47, 420, 264],
  csr: [100, 43, 420, 268],
  fault: [100, 45, 420, 268],
};
const portDirections = {
  left: [-1, 0],
  right: [1, 0],
  top: [0, -1],
  bottom: [0, 1],
};
const portLength = 16;
function scenePort({ id, label = id, x, y, side }) {
  const [dx, dy] = portDirections[side];
  return `<g class="symbol-ports" data-guide-port="${escape(id)}"><title>${escape(label)}</title><path d="${path(
    [
      [x, y],
      [x + dx * portLength, y + dy * portLength],
    ],
  )}" fill="none" stroke="currentColor" stroke-width="1.7"/><rect x="${x - 3.5}" y="${y - 3.5}" width="7" height="7" fill="white" stroke="currentColor" stroke-width="1.5"/></g>`;
}
function sceneNode(id, frame, { left, centerY, scale = 1.2, ports = [] }) {
  const [x0, y0, x1, y1] = shellBounds[id],
    x = left - x0 * scale,
    y = centerY - ((y0 + y1) / 2) * scale,
    anchors = {};
  const localPorts = ports.map(({ id: name, side, at, label }) => {
    let px = (at - x) / scale,
      py = (at - y) / scale;
    if (side === "left" || side === "right") {
      px = side === "left" ? x0 : x1;
      // The ALU has a notched left edge. Keep a port on that actual edge.
      if (id === "alu" && side === "left" && py > 119 && py < 191)
        px = 172 - (Math.abs(py - 155) * 30) / 36;
    } else py = side === "top" ? y0 : y1;
    const [dx, dy] = portDirections[side];
    anchors[name] = [
      x + (px + dx * portLength) * scale,
      y + (py + dy * portLength) * scale,
    ];
    return { id: name, label, side, x: px, y: py };
  });
  return {
    markup: learningSymbol(id, frame, { x, y, scale, ports: localPorts }),
    ports: anchors,
  };
}

// Preserve the approved shell and functional family colors. Scene ports may
// face a partner; live interiors replace placeholder values, not the shape.
export function learningSymbol(
  id,
  frame,
  { x = 0, y = 0, scale = 1, interactive = true, ports = null } = {},
) {
  const module = modules.get(id),
    family = families[module.family];
  let markup = renderSymbol(module, { labels: false });
  let body = markup.slice(
    markup.indexOf(">") + 1,
    markup.lastIndexOf("</svg>"),
  );
  let live = "";
  if (id === "regfile") {
    live =
      t(260, 65, "Regfile", 27, family.color, center + ' font-weight="650"') +
      t(
        260,
        92,
        "32 × 32 bit · x0 = 0",
        13,
        family.color,
        center + ' class="mono"',
      );
    [0, 1, 2, 3, 31].forEach((index, i) => {
      const yy = 119 + i * 27,
        value = frame.modules.regfile.registers[index];
      const pending = index === 3 && frame.busyMask & 8,
        changed = index === 3 && frame.x3 !== 0;
      live +=
        `<g data-guide-register="${index}" class="guide-register${index === 1 || index === 2 ? " guide-source-register" : ""}${changed ? " guide-register-written" : ""}" role="button" tabindex="0" aria-label="x${index}，当前保存值 ${hex(value)}">` +
        rect(
          145,
          yy,
          230,
          27,
          changed ? "#e3f2e8" : pending ? "#fff5e4" : "white",
          changed ? colors.writeback : "#b7cbd7",
        ) +
        t(157, yy + 14, `x${index}`, 13, family.color, 'class="mono"') +
        t(
          364,
          yy + 14,
          hex(value),
          12.5,
          changed ? colors.writeback : family.color,
          'text-anchor="end" class="mono"',
        ) +
        "</g>";
    });
    live += `<path d="M 131 120 V 250 M 390 120 V 250" fill="none" stroke="currentColor" stroke-width="1.7"/>`;
  } else if (id === "alu") {
    const valid = frame.wb0Valid && frame.modules.alu.validQ;
    live =
      t(270, 102, "ALU", 27, family.color, center + ' font-weight="650"') +
      t(
        270,
        valid ? 143 : 159,
        valid ? hex(frame.rs1Data) : "+  ∧  ≪",
        valid ? 18 : 37,
        family.color,
        center + ' class="mono"',
      ) +
      (valid
        ? t(
            270,
            169,
            `+ ${hex(frame.rs2Data)}`,
            18,
            family.color,
            center + ' class="mono"',
          )
        : "") +
      t(
        270,
        211,
        valid ? `= ${hex(frame.wb0Data)}` : "INTEGER / 32 bit",
        valid ? 20 : 13,
        valid ? colors.writeback : family.color,
        center + ' class="mono"',
      );
  } else if (["bru", "mlu", "dvu", "csr", "fault"].includes(id)) {
    const d = frame.modules[id],
      word = (v) => (v == null ? "—" : hex(v));
    live = t(
      260,
      66,
      id === "fault" ? "Fault Ctrl" : id.toUpperCase(),
      27,
      family.color,
      center + ' font-weight="650"',
    );
    if (id === "mlu") {
      live += t(260, 94, "MULTIPLY / 低 32 位", 13, family.color, center);
      [
        [124, "M1", d.validQ],
        [270, "M2", d.valid2Q],
      ].forEach(([xx, label, valid]) => {
        live +=
          rect(xx, 123, 126, 78, valid ? "#eee6f8" : "white", family.color) +
          t(xx + 63, 143, label, 19, family.color, center) +
          t(xx + 63, 179, `valid = ${valid}`, 14, family.color, center);
      });
      live += t(
        260,
        228,
        `result_q ${word(d.resultQ)}`,
        17,
        family.color,
        center + ' class="mono"',
      );
    } else if (id === "dvu") {
      live +=
        t(
          260,
          96,
          `busy = ${d.busy} · cnt = ${d.count ?? "—"}`,
          16,
          family.color,
          center + ' class="mono"',
        ) +
        rect(128, 121, 264, 14, "white", family.color) +
        rect(
          128,
          121,
          264 * Math.max(0, (32 - (d.count ?? 32)) / 32),
          14,
          "#b8a4d3",
          "none",
        ) +
        t(
          260,
          166,
          `quot ${word(d.quotient)}`,
          18,
          family.color,
          center + ' class="mono"',
        ) +
        t(
          260,
          200,
          `rem  ${word(d.remainder)}`,
          18,
          family.color,
          center + ' class="mono"',
        ) +
        t(
          260,
          238,
          `wb_valid = ${d.wbValid}`,
          15,
          family.color,
          center + ' class="mono"',
        );
    } else if (id === "bru") {
      live +=
        t(260, 98, "BRANCH & REDIRECT", 13, family.color, center) +
        t(
          260,
          138,
          `${word(frame.rs1Data)}`,
          19,
          family.color,
          center + ' class="mono"',
        ) +
        t(
          260,
          168,
          `= ${word(frame.rs2Data)}`,
          19,
          family.color,
          center + ' class="mono"',
        ) +
        t(260, 204, `taken = ${d.taken ?? "—"}`, 17, family.color, center) +
        t(
          260,
          239,
          `target ${word(d.target)}`,
          16,
          family.color,
          center + ' class="mono"',
        );
    } else {
      const rows =
        id === "csr"
          ? [
              ["mscratch", d.mscratch],
              ["旧值 rdval", d.readValue],
              ["新值 wrval", d.writeValue],
            ]
          : [
              ["mtval", d.mtval],
              ["mcause", d.mcause],
              ["mepc", d.mepc],
            ];
      rows.forEach(([label, value], i) => {
        live +=
          rect(121, 113 + i * 37, 278, 32, "white", family.color) +
          t(132, 129 + i * 37, label, 12, family.color) +
          t(
            389,
            129 + i * 37,
            word(value),
            15,
            family.color,
            'text-anchor="end" class="mono"',
          );
      });
      live += t(
        260,
        247,
        id === "csr" ? `csr_wr = ${d.writeFire}` : `pending = ${d.pending}`,
        14,
        family.color,
        center + ' class="mono"',
      );
    }
  } else if (id === "ifu") {
    const d = frame.modules.ifu;
    live =
      t(260, 72, "IFU", 27, family.color, center + ' font-weight="650"') +
      t(
        260,
        99,
        "FETCH & REDIRECT",
        13,
        family.color,
        center + ' class="mono"',
      ) +
      rect(122, 119, 256, 55, "white", "#d9c69b") +
      t(138, 137, "PC", 12, family.color) +
      t(250, 155, hex(d.pc), 21, family.color, center + ' class="mono"');
    [
      ["pend", d.pendingValid],
      ["skid", d.skidValid],
      ["inst", d.holdValid],
    ].forEach(([name, value], i) => {
      live +=
        rect(
          122 + i * 88,
          191,
          80,
          42,
          value ? "#edf7ef" : "white",
          value ? colors.writeback : "#d9c69b",
        ) +
        t(162 + i * 88, 204, name, 12, family.color, center) +
        t(
          162 + i * 88,
          222,
          value,
          14,
          value ? colors.writeback : colors.muted,
          center,
        );
    });
  }
  if (live)
    body = body.replace(
      /<g class="symbol-interior">[\s\S]*?<\/g>/,
      `<g class="symbol-interior">${live}</g>`,
    );
  if (id === "lsu") {
    const state = frame.modules.lsu.stateName;
    const [sx, sw] =
      state === "IDLE" ? [123, 66] : state === "EXEC" ? [201, 66] : [279, 116];
    body +=
      rect(sx, 223, sw, 27, "#e4f3ec", colors.writeback) +
      t(
        sx + sw / 2,
        237,
        state,
        12,
        colors.writeback,
        center + ' class="mono"',
      );
  }
  if (ports)
    body =
      body.replace(/<g class="symbol-ports">[\s\S]*?<\/g>/g, "") +
      ports.map(scenePort).join("");
  return `<g class="guide-node guide-node-${id}" transform="translate(${x} ${y}) scale(${scale})" style="color:${family.color};--symbol-tint:${family.tint}" ${interactive ? `data-guide-module="${id}" role="button" tabindex="0" aria-label="认识 ${module.title}，查看当前状态"` : 'aria-hidden="true"'}>${body}</g>`;
}

let wireNumber = 0;
function link(
  kind,
  points,
  label,
  payload = null,
  { ready = true, labelAt = null, quiet = false, signal = kind } = {},
) {
  const color = wireTypes[kind].color,
    d = path(points),
    id = `guide-wire-${++wireNumber}`,
    end = points.at(-1);
  let extras = "";
  if (kind === "data")
    extras += `<path class="guide-tube" d="${d}" stroke="${color}"/><path class="guide-tube-stripe" d="${d}" stroke="${color}"/>`;
  if (kind === "writeback")
    extras += `<path d="M ${end[0] - 8} ${end[1] - 14} V ${end[1] + 14} M ${end[0]} ${end[1] - 14} V ${end[1] + 14}" fill="none" stroke="${color}" stroke-width="3"/>`;
  if (kind === "response")
    extras += `<path d="M ${end[0] + 8} ${end[1] - 14} V ${end[1] + 14} M ${end[0] + 13} ${end[1] - 14} V ${end[1] + 14}" fill="none" stroke="${color}" stroke-width="2"/>`;
  const labelPoint = labelAt || [
    (points[0][0] + end[0]) / 2,
    points[0][1] - 31,
  ];
  let body = `<g class="guide-link guide-link-${kind}${quiet ? " guide-link-quiet" : ""}" data-guide-signal="${escape(signal)}" style="color:${color}"><title>${escape(wireTypes[kind].title)} · ${escape(label)}</title>${extras}<path class="guide-wire-path" id="${id}" d="${d}" fill="none" stroke="${color}" stroke-width="${kind === "data" ? 2 : 3}" ${kind === "control" ? 'stroke-dasharray="7 6"' : kind === "feedback" ? 'stroke-dasharray="12 5 2 5"' : ""} marker-end="url(#guide-${kind})"/>${t(labelPoint[0], labelPoint[1], label, 18, color, center + ' class="guide-wire-label"')}`;
  if (payload != null) {
    const width = Math.max(82, String(payload).length * 10 + 28);
    let shape = rect(
      -width / 2,
      -20,
      width,
      40,
      kind === "data" ? "#fff3de" : "#fff",
      color,
      5,
    );
    if (kind === "request")
      shape = `<path d="M ${-width / 2} -20 H ${width / 2 - 12} L ${width / 2} 0 L ${width / 2 - 12} 20 H ${-width / 2} Z" fill="#eef4fd" stroke="${color}" stroke-width="1.5"/>`;
    body += `<g class="guide-packet" data-guide-packet="${id}" data-ready="${ready}" data-kind="${kind}" data-order="${wireNumber}" aria-hidden="true">${shape}${t(0, 1, payload, 18, color, center + ' class="mono"')}</g>`;
  }
  return body + "</g>";
}
function gate(x, y, ready, accepted = false) {
  const status = accepted
    ? "已接受"
    : ready
      ? "接受条件满足，等待时钟沿"
      : "等待 ready";
  return `<g class="guide-gate${accepted ? " is-accepted" : ""}" style="color:${colors.handshake}">${rect(x - 15, y - 40, 30, 80, accepted ? "#e1f4eb" : "#fff", colors.handshake, 3)}<path d="M ${x - 7} ${y - 31} V ${y + 31} M ${x + 7} ${y - 31} V ${y + 31}" stroke="${colors.handshake}" stroke-width="3"/>${t(650, 550, status, 18, colors.handshake, center + ' class="guide-handshake-status"')}</g>`;
}
const busRows = { request: 270, valid: 330, ready: 385, response: 450 };
function memory(bus, address, value, store = false) {
  const x = 850,
    y = 210,
    height = 300,
    ports = Object.fromEntries(
      Object.entries(busRows).map(([name, yy]) => [name, [x - portLength, yy]]),
    );
  return {
    ports,
    markup: `<g class="guide-memory" data-guide-memory="${bus}" style="color:${colors.interface}">${rect(x, y, 310, height, "#f0f7f6", "#82b1aa", 6)}<path d="M ${x + 18} ${y + 17} V ${y + height - 17} M ${x + 292} ${y + 17} V ${y + height - 17}" stroke="#7da9a2" fill="none"/>${t(x + 155, y + 47, "Memory System", 26, colors.interface, center + ' font-weight="600"')}${t(x + 155, y + 78, "存储系统 · 折叠", 17, colors.interface, center)}${rect(x + 42, y + 109, 226, 100, "white", "#b1d2cb")}${t(x + 155, y + 134, `@ ${hex(address)}`, 18, colors.interface, center + ' class="mono"')}${t(x + 155, y + 164, bus === "ibus" ? "32 bit 指令" : store ? "写请求数据" : "本例预置数据", 16, colors.interface, center)}${t(x + 155, y + 190, hex(value), 18, colors.interface, center + ' class="mono"')}${t(x + 155, y + 258, `${bus.toUpperCase()} 端口响应环境`, 15, "#698b85", center)}${Object.entries(
      busRows,
    )
      .map(([id, yy]) => scenePort({ id, x, y: yy, side: "left" }))
      .join("")}</g>`,
  };
}
function stageLabel(value) {
  return t(55, 57, value, 16, "#81939f", 'class="mono"');
}

export function renderLearningScene(courseId, stepIndex, progress = 0) {
  wireNumber = 0;
  const c = courses[courseId],
    s = c.steps[stepIndex],
    f = lessonFrame(courseId, stepIndex, progress);
  const initial = c.frames[s.cycle],
    load = c.unit === "lsu",
    unit = c.unit,
    store = !!c.example.memory?.store,
    finished = progress >= 1;
  let body =
    defs("guide") +
    stageLabel(
      s.stage === "写回事件"
        ? "WRITEBACK / 寄存器更新事件"
        : `${s.stage} / ${s.short}`,
    );
  let nodes = "",
    wires = "",
    notes = "";
  if (s.scene === "ifu") {
    nodes = learningSymbol("ifu", f, { x: 45, y: 85, scale: 1.8 });
    notes =
      t(940, 270, "01", 104, "#e2e9e9", center + ' class="mono"') +
      t(940, 350, "取指", 39, colors.control, center + ' font-weight="600"') +
      t(940, 400, "从一个地址开始", 22, "#81939f", center);
  } else if (["fetch", "return", "memory", "load-return"].includes(s.scene)) {
    const instructionBus = s.scene === "fetch" || s.scene === "return",
      bus = instructionBus ? "ibus" : "dbus",
      returning = s.scene === "return" || s.scene === "load-return",
      address = instructionBus ? c.frames[0].ibusAddress : initial.dbusAddress,
      value = instructionBus
        ? c.frames[1].ibusData
        : store
          ? c.example.memory.value
          : c.frames.find((frame) => frame.wb1Valid).dbusData,
      source = sceneNode(instructionBus ? "ifu" : "lsu", f, {
        left: 80,
        centerY: 360,
        ports: Object.entries(busRows).map(([id, at]) => ({
          id,
          side: "right",
          at,
        })),
      }),
      target = memory(bus, address, value, store),
      // A return belongs to the accepted request from the preceding snapshot.
      // Do not label it with a new outstanding request's valid/ready values.
      handshakeFrame = returning ? c.frames[s.cycle - 1] : initial,
      valid = handshakeFrame[instructionBus ? "ibusValid" : "dbusValid"],
      ready = handshakeFrame[instructionBus ? "ibusReady" : "dbusReady"],
      accepted = returning || (finished && s.endCycle != null);
    nodes = source.markup + target.markup;
    wires += link(
      "request",
      [source.ports.request, target.ports.request],
      `${bus.toUpperCase()} · ${store ? "写请求" : "读请求"}`,
      returning ? null : hex(address),
      { ready: !!ready, labelAt: [645, 235], quiet: returning },
    );
    wires += link(
      "handshake",
      [source.ports.valid, target.ports.valid],
      `${returning ? "上一请求 " : s.endCycle != null ? "沿前 " : ""}valid = ${valid}`,
      null,
      { labelAt: [630, 303], quiet: returning, signal: "valid" },
    );
    wires += link(
      "handshake",
      [target.ports.ready, source.ports.ready],
      `${returning ? "上一请求 " : s.endCycle != null ? "沿前 " : ""}ready = ${ready}`,
      null,
      { labelAt: [630, 412], quiet: returning, signal: "ready" },
    );
    wires += link(
      store ? "data" : "response",
      store
        ? [source.ports.response, target.ports.response]
        : [target.ports.response, source.ports.response],
      store
        ? `写数据 · mask=${hex(initial.dbusWmask)}`
        : instructionBus
          ? "指令返回"
          : "数据返回",
      store
        ? hex(initial.dbusWdata)
        : returning
          ? hex(initial[instructionBus ? "ibusData" : "dbusData"])
          : null,
      {
        ready: !!ready,
        labelAt: [645, 484],
        quiet: !store && !returning,
        signal: store ? "store-data" : "response",
      },
    );
    notes += gate(780, (busRows.valid + busRows.ready) / 2, !!ready, accepted);
    if (instructionBus && returning)
      notes += tag(600, 615, c.example.instruction, colors.response, 350);
    if (!instructionBus)
      notes += tag(
        270,
        615,
        `LSU · ${f.modules.lsu.stateName}`,
        colors.interface,
        270,
      );
  } else if (s.scene === "decode") {
    const ifu = sceneNode("ifu", f, {
        left: 80,
        centerY: 360,
        ports: [{ id: "inst", side: "right", at: 360 }],
      }),
      dispatch = sceneNode("dispatch", f, {
        left: 790,
        centerY: 360,
        ports: [{ id: "inst", side: "left", at: 360 }],
      });
    nodes = ifu.markup + dispatch.markup;
    wires = link(
      "data",
      [ifu.ports.inst, dispatch.ports.inst],
      "32 bit 指令",
      hex(initial.instBits),
      { labelAt: [625, 320] },
    );
    notes +=
      tag(350, 555, "rs1 = x1", colors.storage, 200) +
      tag(
        600,
        555,
        load
          ? `imm = ${hex(c.frames[3].modules.lsu.immediate)}`
          : c.example.operands > 1
            ? "rs2 = x2"
            : "CSR = mscratch",
        load ? colors.control : colors.storage,
        load ? 260 : 200,
      ) +
      tag(
        850,
        555,
        c.example.writesRd ? "rd = x3" : "无 rd 写回",
        colors.writeback,
        200,
      );
    notes += t(
      600,
      625,
      c.example.instruction,
      30,
      colors.ink,
      center + ' class="mono"',
    );
  } else if (s.scene === "dispatch") {
    const dispatch = sceneNode("dispatch", f, {
        left: 100,
        centerY: 210,
        scale: 1.05,
        ports: [
          { id: "cmd", side: "right", at: 240 },
          { id: "indices", side: "bottom", at: 270 },
        ],
      }),
      regfile = sceneNode("regfile", f, {
        left: 100,
        centerY: 555,
        scale: 1.05,
        ports: [{ id: "indices", side: "top", at: 270 }],
      }),
      execution = sceneNode(unit, f, {
        left: 760,
        centerY: 350,
        ports: [{ id: "cmd", side: "left", at: 240 }],
      });
    nodes = dispatch.markup + regfile.markup + execution.markup;
    wires += link(
      "control",
      [dispatch.ports.cmd, execution.ports.cmd],
      load
        ? `${c.example.mnemonic} · ${store ? "" : "rd=x3 · "}imm=${hex(c.frames[3].modules.lsu.immediate)}`
        : `${c.example.mnemonic}${c.example.writesRd ? " · rd=x3" : " · 无 rd 写回"}`,
      s.id === "accept" ? "命令" : null,
      { labelAt: [575, 200], signal: "command" },
    );
    wires += link(
      "control",
      [dispatch.ports.indices, regfile.ports.indices],
      c.example.operands === 1 ? "读索引 x1" : "读索引 x1 / x2",
      s.id === "accept" ? "索引" : null,
      { labelAt: [430, 385], signal: "read-indices" },
    );
    if (s.id === "accept")
      notes += tag(
        670,
        620,
        `busy[x3] = ${(f.busyMask >>> 3) & 1}`,
        finished ? colors.writeback : colors.muted,
        230,
      );
    notes += t(
      950,
      150,
      `目的单元：${unit.toUpperCase()}`,
      23,
      colors.control,
      center,
    );
  } else if (s.scene === "unit") {
    nodes = sceneNode(unit, f, { left: 345, centerY: 365, scale: 1.6 }).markup;
    notes += tag(600, 630, `RTL · C${f.cycle}`, colors.compute, 250);
  } else if (
    s.scene === "redirect" ||
    (s.scene === "finish" && unit === "bru")
  ) {
    const bru = sceneNode("bru", f, {
        left: 80,
        centerY: 360,
        ports: [{ id: "redirect", side: "right", at: 360 }],
      }),
      ifu = sceneNode("ifu", f, {
        left: 800,
        centerY: 360,
        ports: [{ id: "redirect", side: "left", at: 360 }],
      }),
      historical = s.scene === "finish";
    nodes = bru.markup + ifu.markup;
    wires = link(
      "feedback",
      [bru.ports.redirect, ifu.ports.redirect],
      "redirect · 更新取指方向",
      historical ? null : hex(initial.redirectPc),
      { labelAt: [640, 315], quiet: historical },
    );
    notes += tag(
      630,
      560,
      `IFU PC = ${hex(f.modules.ifu.pc)}`,
      colors.control,
      340,
    );
    notes += t(630, 620, "BEQ 不写回通用寄存器", 23, colors.muted, center);
  } else if (
    s.scene === "fault" ||
    (s.scene === "finish" && c.example.misaligned)
  ) {
    const lsu = sceneNode("lsu", f, {
        left: 80,
        centerY: 360,
        ports: [{ id: "fault", side: "right", at: 360 }],
      }),
      fault = sceneNode("fault", f, {
        left: 810,
        centerY: 360,
        scale: 1.05,
        ports: [{ id: "fault", side: "left", at: 360 }],
      }),
      captured = s.id !== "alignment-fault";
    nodes = lsu.markup + fault.markup;
    wires = link(
      "control",
      [lsu.ports.fault, fault.ports.fault],
      "LSU 非对齐故障 → Fault Ctrl",
      captured ? null : hex(initial.modules.lsu.address),
      { labelAt: [645, 315], quiet: captured },
    );
    notes += tag(630, 555, "dbus_valid = 0 · 无写回", colors.interface, 340);
    notes += t(
      630,
      615,
      f.halted
        ? "SIM_HALT · 本例停在捕获之后"
        : `故障地址 ${hex(c.example.rs1)}`,
      23,
      colors.control,
      center,
    );
  } else if (s.scene === "finish" && store) {
    const lsu = sceneNode("lsu", f, {
        left: 80,
        centerY: 360,
        ports: [{ id: "store", side: "right", at: 360 }],
      }),
      target = memory(
        "dbus",
        c.example.memory.address,
        c.example.memory.value,
        true,
      );
    nodes = lsu.markup + target.markup;
    wires = link(
      "data",
      [lsu.ports.store, [834, 360]],
      "本次写请求已接受",
      null,
      { quiet: true },
    );
    // The summary uses the same facing port at the storage environment.
    nodes += `<g style="color:${colors.interface}">${scenePort({ id: "store", side: "left", x: 850, y: 360 })}</g>`;
    notes += tag(630, 565, "LSU → IDLE · 无 wb1 写回", colors.interface, 380);
  } else if (s.scene === "execute" || s.scene === "finish") {
    const terminal = s.scene === "finish";
    if (load && !terminal) {
      const dispatch = sceneNode("dispatch", f, {
          left: 80,
          centerY: 200,
          scale: 1.05,
          ports: [{ id: "cmd", side: "right", at: 270 }],
        }),
        regfile = sceneNode("regfile", f, {
          left: 80,
          centerY: 535,
          scale: 1.05,
          ports: [
            { id: "rs1", side: "right", at: 430 },
            ...(store ? [{ id: "rs2", side: "right", at: 480 }] : []),
          ],
        }),
        lsu = sceneNode("lsu", f, {
          left: 760,
          centerY: 360,
          ports: [
            { id: "cmd", side: "left", at: 270 },
            { id: "rs1", side: "left", at: 430 },
            ...(store ? [{ id: "rs2", side: "left", at: 480 }] : []),
          ],
        });
      nodes = dispatch.markup + regfile.markup + lsu.markup;
      wires += link(
        "control",
        [dispatch.ports.cmd, lsu.ports.cmd],
        "Dispatch → LSU · 已锁存命令",
        null,
        { labelAt: [580, 225], signal: "latched-immediate" },
      );
      // The C2→C3 command transfer already happened. A static value on its
      // source path explains imm_q without inventing another command at C3.
      notes += tag(
        580,
        270,
        `imm = ${hex(initial.modules.lsu.immediate)}`,
        colors.control,
        265,
      );
      notes += t(
        580,
        313,
        "上一派发沿 C2 → C3 已接受",
        17,
        colors.muted,
        center,
      );
      wires += link(
        "data",
        [regfile.ports.rs1, lsu.ports.rs1],
        "基址 rs1 · 来自 Regfile",
        hex(initial.rs1Data),
        { labelAt: [580, store ? 395 : 470], signal: "rs1" },
      );
      if (store)
        wires += link(
          "data",
          [regfile.ports.rs2, lsu.ports.rs2],
          "写数据 rs2",
          hex(initial.rs2Data),
          { labelAt: [580, 520], signal: "rs2" },
        );
      notes += t(
        800,
        580,
        `${hex(initial.rs1Data)} + ${hex(initial.modules.lsu.immediate)}`,
        23,
        colors.interface,
        center + ' class="mono"',
      );
      notes += tag(
        800,
        630,
        `地址 = ${hex(initial.modules.lsu.address)}`,
        colors.interface,
        330,
      );
    } else {
      const regfile = sceneNode("regfile", f, {
          left: 80,
          centerY: 380,
          ports: [
            {
              id: "rs1",
              side: "right",
              at: c.example.operands === 1 ? 380 : 310,
            },
            ...(c.example.operands > 1
              ? [{ id: "rs2", side: "right", at: 450 }]
              : []),
          ],
        }),
        execution = sceneNode(unit, f, {
          left: 805,
          centerY: 380,
          ports: [
            {
              id: "rs1",
              side: "left",
              at: c.example.operands === 1 ? 380 : 310,
            },
            ...(c.example.operands > 1
              ? [{ id: "rs2", side: "left", at: 450 }]
              : []),
          ],
        });
      nodes = regfile.markup + execution.markup;
      wires += link(
        "data",
        [regfile.ports.rs1, execution.ports.rs1],
        load ? "基址 rs1" : "操作数 rs1",
        terminal ? null : hex(initial.rs1Data),
        {
          labelAt: [630, c.example.operands === 1 ? 340 : 275],
          quiet: terminal,
          signal: "rs1",
        },
      );
      if (c.example.operands > 1)
        wires += link(
          "data",
          [regfile.ports.rs2, execution.ports.rs2],
          "操作数 rs2",
          terminal ? null : hex(initial.rs2Data),
          { labelAt: [630, 490], quiet: terminal, signal: "rs2" },
        );
      notes += tag(
        275,
        180,
        `x3 = ${hex(f.x3)} · ${f.x3 ? "已写入" : "保存值"}`,
        f.x3 ? colors.writeback : colors.storage,
        355,
      );
      notes += t(
        600,
        615,
        terminal
          ? `x3 已保存 ${hex(f.x3)}${load ? " · LSU → IDLE" : ""}`
          : unit === "alu"
            ? `${hex(initial.rs1Data)} + ${hex(initial.rs2Data)} = ${hex(initial.wb0Data)}`
            : unit === "csr"
              ? "CSR 旧值 → x3 · rs1 新值 → CSR"
              : unit === "bru"
                ? `相等 → taken = ${f.modules.bru.taken}`
                : unit === "mlu"
                  ? "乘积先锁存，再经 wb0 写回"
                  : "DVU 锁存输入，进入迭代",
        24,
        load ? colors.interface : colors.compute,
        center + ' class="mono"',
      );
      if (terminal)
        notes += t(
          740,
          160,
          "本次路径，已经连起来了。",
          30,
          colors.ink,
          center + ' font-weight="600"',
        );
    }
  } else if (s.scene === "writeback") {
    const execution = sceneNode(unit, f, {
        left: 80,
        centerY: 375,
        ports: [{ id: "wb", side: "right", at: 375 }],
      }),
      regfile = sceneNode("regfile", f, {
        left: 790,
        centerY: 375,
        ports: [{ id: "wb", side: "left", at: 375 }],
      });
    nodes = execution.markup + regfile.markup;
    // wb0 is a combinational selection point; wb1 is an existing write port.
    wires += link(
      "writeback",
      [execution.ports.wb, regfile.ports.wb],
      load ? "wb1 · x3" : "wb0 · x3",
      hex(initial[load ? "wb1Data" : "wb0Data"]),
      { labelAt: [625, 330] },
    );
    notes += tag(
      625,
      485,
      load ? "写口 1" : "wb0 组合选择",
      colors.writeback,
      220,
    );
    notes += tag(
      980,
      600,
      `x3 = ${hex(f.x3)}`,
      f.x3 ? colors.writeback : colors.storage,
      300,
    );
    notes += t(
      620,
      170,
      finished ? "写入沿已发生" : "结果有效，等待写入沿",
      30,
      finished ? colors.writeback : colors.ink,
      center + ' font-weight="600"',
    );
    notes += tag(
      620,
      650,
      `busy[x3] = ${(f.busyMask >>> 3) & 1}`,
      colors.writeback,
      230,
    );
  }
  return `${body}<g class="guide-scene-wires">${wires}</g><g class="guide-scene-nodes">${nodes}</g><g class="guide-scene-annotations">${notes}</g>`;
}

export function positionLearningPackets(svg, progress, reduced = false) {
  svg.querySelectorAll("[data-guide-packet]").forEach((packet) => {
    const wire = svg.querySelector(`#${packet.dataset.guidePacket}`);
    if (!wire) return;
    const p =
      packet.dataset.ready === "false"
        ? 0
        : reduced
          ? 0.6
          : Math.max(0, Math.min(1, (progress - 0.08) / 0.8));
    const length = wire.getTotalLength();
    const start = wire.getPointAtLength(0),
      end = wire.getPointAtLength(length),
      box = packet.getBBox(),
      halfSize =
        Math.abs(end.x - start.x) > Math.abs(end.y - start.y)
          ? box.width / 2
          : box.height / 2,
      margin = Math.min(length / 2, halfSize + 12);
    // Keep the entire 32-bit word between the facing ports, including while
    // ready=0 holds a long address ticket at the source.
    const point = wire.getPointAtLength(margin + p * (length - 2 * margin));
    packet.setAttribute("transform", `translate(${point.x} ${point.y})`);
    packet.style.opacity =
      progress >= 1 && packet.dataset.ready !== "false" ? "0" : "1";
  });
}
