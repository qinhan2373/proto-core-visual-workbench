import { colors, escape, hex, text, box, defs, route } from "./modules.js";

export const wireTypes = {
  data: {
    title: "数据管道",
    en: "DATA",
    color: colors.data,
    subtitle: "一个完整数据字，在透明管道中传输",
    lesson: "传的是什么，送到哪里？",
    description:
      "半透明橙色管道承载一个完整的 32 位数据字。载荷、方向与目标值同时可见；数据块整体移动，表示一次并行传输。",
    features: ["透明管道", "完整数据字", "方向刻度", "目标数值"],
    steps: ["准备", "数据有效", "传输事件", "目标更新"],
  },
  request: {
    title: "请求",
    en: "REQUEST",
    color: colors.request,
    subtitle: "操作票据 · 方向与目的明确",
    lesson: "请求是一项操作。",
    description:
      "请求带着 READ / WRITE 和地址出发。票据在等待时停在源端，接受事件发生后才向目标演示，便于区分“提出操作”和“操作被接收”。",
    features: ["操作票据", "目标地址", "接受事件"],
    steps: ["准备", "请求有效", "请求接受", "操作已接收"],
  },
  response: {
    title: "响应",
    en: "RESPONSE",
    color: colors.response,
    subtitle: "返回槽 · 数据与状态一起回到请求方",
    lesson: "沿返回方向，找数据和状态。",
    description:
      "响应采用反向箭头和开口返回槽，携带数据与 OK 状态。返回方向与请求相反；数据有效、被使用和架构写回可分别表达。",
    features: ["返回方向", "开口槽", "数据 + 状态"],
    steps: ["准备", "响应有效", "响应返回", "返回已使用"],
  },
  handshake: {
    title: "握手",
    en: "HANDSHAKE",
    color: colors.interface,
    subtitle: "valid / ready 配对 · 接受闸口",
    lesson: "两端都满足条件，才接受一次。",
    description:
      "valid 表示有有效内容，ready 表示目标能接受。配对线展示两个条件，闸口在接受事件时打开。可手动组合 valid / ready，检查它们的区别。",
    features: ["配对轨道", "条件可操作", "接受闸口", "等待保持"],
    steps: ["空闲", "valid 等待", "共同接受", "锁存后"],
  },
  control: {
    title: "控制",
    en: "CONTROL",
    color: colors.control,
    subtitle: "细虚线 · 在目的端产生选择",
    lesson: "控制改变了哪个动作？",
    description:
      "细虚线终止于选择点。控制生效时，目标模块中的 MUX 切换到输入 1，输出随之变化；端点动作帮助学生看懂控制的作用。",
    features: ["细虚线", "选择端点", "MUX 输入切换"],
    steps: ["准备", "控制有效", "选择改变", "输出更新"],
  },
  feedback: {
    title: "反馈",
    en: "FEEDBACK",
    color: colors.feedback,
    subtitle: "外侧返回路径 · 清楚标出上游入口",
    lesson: "从下游，追到受影响的上游。",
    description:
      "反馈走外侧正交回路，保留来源与返回入口。这个示例用 redirect 展示下游如何改变上游的下一地址，路径不穿过模块。",
    features: ["外侧回路", "反向入口", "redirect 目标"],
    steps: ["准备", "反馈产生", "返回上游", "入口更新"],
  },
  writeback: {
    title: "写回",
    en: "WRITEBACK",
    color: colors.writeback,
    subtitle: "结果轨道 · 落到具体寄存器槽位",
    lesson: "结果最终改变了哪个状态？",
    description:
      "写回保留数据载荷，并在目标端用双终止线和 x5 槽位强调落点。写入沿更新寄存器，结果有效与寄存器更新各自可见。",
    features: ["写入终点", "目的寄存器", "更新沿", "新值"],
    steps: ["准备", "结果有效", "写入沿", "寄存器更新"],
  },
};
const center = 'text-anchor="middle"',
  mono = 'class="mono"';

export function wireIcon(type) {
  const c = wireTypes[type].color;
  const base = `stroke="${c}" fill="none" stroke-width="2"`;
  let shape;
  if (type === "data")
    shape = `<rect x="2" y="5" width="42" height="12" rx="3" fill="${c}" fill-opacity=".12" stroke="${c}"/><rect x="15" y="8" width="15" height="6" rx="1" fill="${c}"/>`;
  else if (type === "handshake")
    shape = `<path d="M 2 7 H 43 M 43 16 H 2" ${base}/><path d="M 28 2 V 20 M 33 2 V 20" stroke="${c}" stroke-width="2"/><path d="M 39 3 L 44 7 L 39 11 M 7 12 L 2 16 L 7 20" ${base}/>`;
  else if (type === "control")
    shape = `<path d="M 2 11 H 37" ${base} stroke-dasharray="3 3"/><circle cx="40" cy="11" r="4" ${base}/>`;
  else if (type === "feedback")
    shape = `<path d="M 43 18 V 4 H 3 V 17 M 0 13 L 3 18 L 7 13" ${base}/>`;
  else if (type === "writeback")
    shape = `<path d="M 2 11 H 35 M 36 3 V 20 M 41 3 V 20" ${base}/><path d="M 29 6 L 35 11 L 29 16" ${base}/>`;
  else if (type === "request")
    shape = `<path d="M 1 11 H 43" ${base}/><path d="M 12 4 H 29 L 35 11 L 29 18 H 12 Z" fill="white" stroke="${c}"/>`;
  else
    shape = `<path d="M 43 11 H 2 M 8 6 L 2 11 L 8 16 M 16 4 H 34 V 18 H 16" ${base}/>`;
  return `<svg viewBox="0 0 46 22" aria-hidden="true">${shape}</svg>`;
}

function endpoint(x, side, s) {
  const { kind, step, payload } = s,
    reverse = kind === "response" || kind === "feedback",
    destination = reverse ? side === "left" : side === "right";
  const accepted = step >= 2,
    c = wireTypes[kind].color;
  let title = side === "left" ? "发送端" : "接收端",
    sub = side === "left" ? "SOURCE PORT" : "TARGET PORT";
  if (kind === "response") {
    title = side === "left" ? "请求方" : "响应方";
    sub = side === "left" ? "REQUESTER" : "RESPONDER";
  }
  if (kind === "feedback") {
    title = side === "left" ? "上游模块" : "下游模块";
    sub = side === "left" ? "UPSTREAM" : "DOWNSTREAM";
  }
  if (kind === "writeback") {
    title = side === "left" ? "结果端" : "寄存器堆";
    sub = side === "left" ? "RESULT PORT" : "REGISTER FILE";
  }
  if (kind === "control") {
    title = side === "left" ? "控制端" : "选择端";
    sub = side === "left" ? "CONTROLLER" : "SELECTOR";
  }
  let body = box(
    x,
    111,
    224,
    218,
    destination && accepted ? "#f3f9f5" : "#fff",
    "#bdcdd7",
    5,
  );
  body +=
    box(x, 111, 224, 6, c, c, 2) +
    text(x + 22, 146, title, 19, "#355364", 'font-weight="600"') +
    text(x + 22, 172, sub, 9, "#9caab4", mono);
  body +=
    '<path d="M ' + (x + 18) + " 191 H " + (x + 206) + '" stroke="#e7ecef"/>';
  let value = destination ? (accepted ? hex(payload) : "—") : hex(payload),
    caption = destination
      ? accepted
        ? "已接受 / 当前值"
        : "等待更新"
      : "当前载荷 / 32 bit";
  if (kind === "request") {
    value = destination ? (accepted ? "READ 已接收" : "—") : "READ";
    caption = destination
      ? accepted
        ? "操作已接受"
        : "等待请求"
      : "addr 0x8010_0000";
  }
  if (kind === "feedback") {
    value = destination ? (accepted ? "0x8000_0040" : "PC + 4") : "REDIRECT";
    caption = destination ? "下一取指地址" : "target 0x8000_0040";
  }
  if (kind === "control") {
    value = destination ? (accepted ? "IN 1 → OUT" : "IN 0 → OUT") : "SEL = 1";
    caption = destination ? "当前选择的路径" : "选择控制";
  }
  if (kind === "writeback" && destination) {
    body += box(
      x + 17,
      204,
      190,
      52,
      accepted ? "#e3f1e7" : "#f5f8fa",
      accepted ? "#8db69c" : "#dce6eb",
      3,
    );
    body +=
      text(x + 28, 230, "x5", 14, colors.writeback, mono) +
      text(
        x + 194,
        231,
        accepted ? hex(payload) : "0x00000000",
        14,
        accepted ? colors.writeback : "#91a3ae",
        'text-anchor="end" ' + mono,
      );
  } else
    body += text(
      x + 112,
      231,
      value,
      kind === "request" && destination ? 17 : 19,
      destination && accepted ? c : "#597586",
      center + " " + mono,
    );
  body += text(x + 22, 280, caption, 10, "#91a2ad", mono);
  body += text(
    x + 22,
    306,
    destination ? (accepted ? "● UPDATED" : "○ WAITING") : "● SOURCE",
    9,
    destination && accepted ? c : "#9cabb4",
    mono,
  );
  const px = side === "left" ? x + 224 : x;
  body += box(px - 5, 214, 10, 12, "white", c, 1, 'stroke-width="2"');
  return `<g class="clickable" tabindex="0" role="button" data-endpoint="${side}" aria-label="查看${escape(title)}">${body}</g>`;
}

function packet(x, y, label, c, type = "data", active = true) {
  const w = 178,
    h = 43;
  let body = "";
  if (type === "request")
    body += `<path d="M ${x - w / 2} ${y - h / 2} H ${x + w / 2 - 13} L ${x + w / 2} ${y} L ${x + w / 2 - 13} ${y + h / 2} H ${x - w / 2} L ${x - w / 2 + 9} ${y} Z" fill="#edf3fc" stroke="${c}" stroke-width="1.4"/>`;
  else if (type === "response")
    body +=
      box(x - w / 2, y - h / 2, w, h, "#eff8f4", c, 3) +
      `<path d="M ${x - w / 2 - 6} ${y - 16} V ${y + 16} M ${x + w / 2 - 2} ${y - 16} H ${x + w / 2 + 6} V ${y + 16} H ${x + w / 2 - 2}" fill="none" stroke="${c}" stroke-width="2"/>`;
  else
    body += box(
      x - w / 2,
      y - h / 2,
      w,
      h,
      active ? "#fff4e1" : "#fbf4e8",
      c,
      4,
      'stroke-width="1.5"',
    );
  return `<g class="packet">${body}${text(x, y + 1, label, 15, c, center + " " + mono + ' font-weight="600"')}</g>`;
}

export function renderWire(s) {
  const {
      kind,
      step,
      progress,
      detail,
      selected,
      payload,
      playing,
      manual,
      valid,
      ready,
    } = s,
    info = wireTypes[kind];
  const c = info.color,
    reverse = kind === "response" || kind === "feedback",
    accepted = step >= 2;
  const v = manual ? valid : step === 1 || step === 2,
    r = manual ? ready : step >= 2;
  let body =
    defs("wr") +
    text(
      36,
      74,
      reverse ? "DESTINATION / IN" : "SOURCE / OUT",
      10,
      "#8fa1ae",
      mono,
    ) +
    text(
      1084,
      74,
      reverse ? "SOURCE / OUT" : "DESTINATION / IN",
      10,
      "#8fa1ae",
      'text-anchor="end" ' + mono,
    );
  body += text(
    560,
    36,
    detail === "bundle"
      ? "接口线束 · 点击切换选中"
      : "通道详细视图 · 点击连线选中",
    10,
    "#9cadb8",
    center,
  );
  const hit = `class="clickable" tabindex="0" role="button" data-wire-select="true" aria-label="${escape(info.title)}连线"`;
  if (detail === "bundle") {
    const d = reverse ? "M 860 220 H 260" : "M 260 220 H 860";
    if (selected) body += route("wr", d, kind, 18, false, 'opacity=".12"');
    body +=
      route("wr", d, kind, 8, true) +
      text(
        560,
        181,
        `${info.en} · ${kind === "control" ? "1 bit" : "32 bit"}`,
        12,
        c,
        center + " " + mono,
      );
    if (accepted)
      body +=
        box(481, 249, 158, 25, "white", "#d8e4ea", 3) +
        text(560, 262, "● EVENT ACCEPTED", 9, c, center + " " + mono);
    body += `<path d="${d}" stroke="transparent" stroke-width="40" fill="none" ${hit}/>`;
  } else if (kind === "feedback") {
    const d = "M 860 220 H 803 V 107 H 317 V 220 H 260";
    if (selected)
      body += route("wr", d, "feedback", 14, false, 'opacity=".12"');
    body += route("wr", d, "feedback", 3, true, 'stroke-dasharray="12 5 2 5"');
    body += text(
      561,
      79,
      "FB · redirect · 下游 → 上游",
      11,
      c,
      center + " " + mono,
    );
    if (step > 0) {
      const p = step === 1 ? 0 : step === 3 ? 1 : progress;
      let x, y;
      if (p < 0.16) {
        x = 803;
        y = 220 - (p / 0.16) * 113;
      } else if (p < 0.84) {
        x = 803 - ((p - 0.16) / 0.68) * 486;
        y = 107;
      } else {
        x = 317;
        y = 107 + ((p - 0.84) / 0.16) * 113;
      }
      body += `<circle cx="${x}" cy="${y}" r="5" fill="${c}"/>`;
      body += packet(560, 107, "0x8000_0040", c);
    }
    body += `<path d="${d}" stroke="transparent" stroke-width="24" fill="none" ${hit}/>`;
  } else if (kind === "control") {
    if (selected)
      body += route(
        "wr",
        "M 260 220 H 850",
        "control",
        14,
        false,
        'opacity=".12"',
      );
    body +=
      route(
        "wr",
        "M 260 220 H 850",
        "control",
        2,
        false,
        'stroke-dasharray="6 6"',
      ) +
      `<circle cx="850" cy="220" r="8" fill="${accepted ? c : "#fff"}" stroke="${c}" stroke-width="2"/>`;
    body += text(560, 171, "CTRL · SEL = 1", 12, c, center + " " + mono);
    body +=
      box(432, 250, 256, 41, "#fff9ee", "#e4d2ad", 3) +
      text(
        560,
        272,
        accepted ? "目的端切换至 IN 1" : "目的端保持 IN 0",
        13,
        c,
        center,
      );
    if (accepted)
      body += `<circle cx="${290 + progress * 540}" cy="220" r="4" fill="${c}"/>`;
    body += `<path d="M 260 220 H 850" stroke="transparent" stroke-width="36" fill="none" ${hit}/>`;
  } else {
    const tube =
      kind === "data" || kind === "handshake" || kind === "writeback";
    const d = reverse ? "M 860 220 H 260" : "M 260 220 H 860";
    if (selected) body += route("wr", d, kind, 24, false, 'opacity=".1"');
    if (tube) {
      body += box(
        260,
        199,
        600,
        42,
        "#eca54c25",
        "#dda363",
        5,
        'stroke-width="1.2"',
      );
      body +=
        route("wr", "M 274 205 H 846", "data", 1, false, 'opacity=".35"') +
        route("wr", "M 274 235 H 846", "data", 1, false, 'opacity=".3"');
      for (const x of [294, 404, 514, 624, 734, 834])
        body += `<path d="M ${x - 4} 216 L ${x} 220 L ${x - 4} 224" stroke="#cf934a" stroke-width="1.3" fill="none" opacity=".6"/>`;
    } else body += route("wr", d, kind, 3, true);
    if (kind === "writeback")
      body += route(
        "wr",
        "M 842 195 V 246 M 850 195 V 246",
        "writeback",
        3,
        false,
      );
    body += text(
      560,
      145,
      kind === "writeback"
        ? "WB · x5 · 32 bit"
        : kind === "handshake"
          ? "DATA / 32 bit"
          : kind === "request"
            ? "REQ · READ @ 0x8010_0000"
            : kind === "response"
              ? "RSP · RETURN / OK"
              : "DATA / 32 bit",
      11,
      c,
      center + " " + mono,
    );
    if (step > 0) {
      const p = step === 1 ? 0 : step === 3 ? 1 : Math.min(1, progress),
        x = reverse ? 746 - p * 372 : 374 + p * 372;
      if (step < 3)
        body += packet(
          x,
          220,
          kind === "request"
            ? "READ  0x8010_0000"
            : kind === "response"
              ? "OK · " + hex(payload)
              : hex(payload),
          tube ? colors.data : c,
          kind,
        );
      else
        body += text(
          560,
          kind === "handshake" ? 370 : 270,
          kind === "writeback"
            ? "x5 已更新"
            : kind === "request"
              ? "READ 请求已接收"
              : kind === "response"
                ? "返回数据已使用"
                : "传输完成 · " + hex(payload),
          12,
          c,
          center + " " + mono,
        );
    }
    if (kind === "handshake") {
      body +=
        route(
          "wr",
          "M 260 287 H 860",
          v ? "interface" : "muted",
          v ? 2.5 : 1.5,
          true,
        ) +
        route(
          "wr",
          "M 860 330 H 260",
          r ? "interface" : "muted",
          r ? 2.5 : 1.5,
          true,
        );
      body +=
        text(
          560,
          275,
          `VALID = ${+v}`,
          10,
          v ? colors.interface : "#a1b1bb",
          center + " " + mono,
        ) +
        text(
          560,
          350,
          `READY = ${+r}`,
          10,
          r ? colors.interface : "#a1b1bb",
          center + " " + mono,
        );
      body += `<path d="M 767 ${accepted ? 177 : 198} V ${accepted ? 194 : 243} M 777 ${accepted ? 246 : 198} V ${accepted ? 263 : 243}" stroke="${accepted ? "#4c9b7c" : "#c69a50"}" stroke-width="5" stroke-linecap="round"/>`;
      body += text(
        772,
        173,
        accepted ? "ACCEPT" : v && r ? "READY" : "WAIT",
        10,
        accepted ? colors.interface : "#b68c48",
        center + " " + mono,
      );
    }
    if (step === 1 && kind !== "handshake")
      body += text(
        560,
        274,
        kind === "writeback"
          ? "有效结果，等待写入沿"
          : "有效载荷，等待传输事件",
        10,
        "#b18b56",
        center,
      );
    if (playing && step === 2 && tube)
      body += route(
        "wr",
        "M 274 220 H 846",
        "data",
        1.5,
        false,
        'class="tube-flow" opacity=".2"',
      );
    body += `<path d="${d}" stroke="transparent" stroke-width="40" fill="none" ${hit}/>`;
  }
  body += endpoint(36, "left", s) + endpoint(860, "right", s);
  if (kind === "handshake" && detail === "detail") {
    body +=
      text(152, 360, "valid 为 1：有内容", 9, "#94a7af", center) +
      text(972, 360, "ready 为 1：能接收", 9, "#94a7af", center);
  }
  body += text(
    560,
    395,
    "样式演示 / " + info.en + " / STEP " + String(step + 1).padStart(2, "0"),
    9,
    "#a3b1bb",
    center + " " + mono,
  );
  return body;
}

export function signalMarkup(s) {
  const info = wireTypes[s.kind],
    v = s.manual ? s.valid : s.step === 1 || s.step === 2,
    r = s.manual ? s.ready : s.step >= 2,
    accepted = s.step >= 2;
  let fields;
  if (s.kind === "handshake")
    fields = [
      ["valid", String(+v), v],
      ["ready", String(+r), r],
      ["accept event", accepted ? "已发生" : "—", accepted],
      ["payload / 32 bit", v ? hex(s.payload) : "—", false, 2],
      ["accepted count", accepted ? "1" : "0", accepted],
    ];
  else if (s.kind === "request")
    fields = [
      ["operation", "READ", false],
      [
        "req valid",
        s.step === 1 || s.step === 2 ? "1" : "0",
        s.step === 1 || s.step === 2,
      ],
      ["accepted", accepted ? "YES" : "—", accepted],
      ["address", "0x80100000", false, 2],
      ["status", accepted ? "DONE" : "WAIT", accepted],
    ];
  else if (s.kind === "control")
    fields = [
      ["select", s.step ? "1" : "0", !!s.step],
      ["chosen input", accepted ? "IN 1" : "IN 0", accepted],
      ["changed", accepted ? "YES" : "—", accepted],
    ];
  else if (s.kind === "feedback")
    fields = [
      ["redirect", accepted ? "1" : "0", accepted],
      ["direction", "← UP", false],
      ["entry", accepted ? "UPDATED" : "WAIT", accepted],
      ["target PC", "0x80000040", false, 2],
    ];
  else if (s.kind === "writeback")
    fields = [
      [
        "wb valid",
        s.step === 1 || s.step === 2 ? "1" : "0",
        s.step === 1 || s.step === 2,
      ],
      ["destination", "x5", false],
      ["write event", accepted ? "YES" : "—", accepted],
      ["x5 value", accepted ? hex(s.payload) : "0x00000000", accepted, 2],
    ];
  else
    fields = [
      [
        s.kind === "response" ? "rsp valid" : "data valid",
        s.step === 1 || s.step === 2 ? "1" : "0",
        s.step === 1 || s.step === 2,
      ],
      ["width", "32 bit", false],
      ["event", accepted ? "YES" : "—", accepted],
      ["payload", s.step ? hex(s.payload) : "—", false, 2],
      [
        "status",
        s.kind === "response" && s.step ? "OK" : accepted ? "DONE" : "WAIT",
        accepted,
      ],
    ];
  return (
    '<div class="signal-grid">' +
    fields
      .map(
        ([key, value, on, span]) =>
          `<div class="signal-cell${span ? " wide" : ""}"><span>${escape(key)}</span><strong class="${on ? "on" : ""}">${escape(value)}</strong></div>`,
      )
      .join("") +
    "</div>"
  );
}
