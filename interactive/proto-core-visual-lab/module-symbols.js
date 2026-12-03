import { escape, text } from "./svg-text.js?v=5e832a8284d1e9ce";
import { families } from "./catalog-model.js?v=5e832a8284d1e9ce";

// Every specimen uses these same local coordinates. Opening a detail view,
// changing labels, or scaling the SVG never changes the module's geometry.
export const symbolViewBox = "0 0 520 310";
const center = 'text-anchor="middle"';
const mono = 'class="mono"';
const t = (x, y, value, size = 16, attrs = "") =>
  text(x, y, value, size, "currentColor", attrs);
const name = (x, y, value, size = 27) =>
  t(x, y, value, size, center + ' font-weight="650"');
const line = (d, attrs = "") =>
  `<path d="${d}" fill="none" stroke="currentColor" ${attrs.includes("stroke-width=") ? "" : 'stroke-width="1.7"'} stroke-linejoin="round" ${attrs}/>`;
const rect = (x, y, w, h, attrs = "") =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="3" fill="white" stroke="currentColor" stroke-width="1.3" ${attrs}/>`;
const shell = (d, attrs = "") =>
  `<path class="symbol-shell" d="${d}" ${attrs.includes("fill=") ? "" : 'fill="var(--symbol-tint)"'} stroke="currentColor" stroke-width="2.2" stroke-linejoin="round" ${attrs}/>`;
const detail = (body) => `<g class="symbol-interior">${body}</g>`;
const row = (x, y, w, label) =>
  rect(x, y, w, 27) + t(x + 12, y + 14, label, 14, mono);
const arrow = (d, x, y, right = true) =>
  line(d) +
  `<path d="M ${x + (right ? -6 : 6)} ${y - 4} L ${x} ${y} L ${x + (right ? -6 : 6)} ${y + 4}" fill="none" stroke="currentColor" stroke-width="1.7"/>`;
const port = (side, y, label, x = side === "left" ? 100 : 420) => {
  const left = side === "left",
    end = x + (left ? -20 : 20);
  const room = (left ? end : 520 - end) - 12;
  const fontSize = Math.min(14, room / (0.64 * Math.max(1, label.length)));
  return `<g class="symbol-ports" data-symbol-port="${escape(label)}" data-side="${side}" data-x="${x}" data-y="${y}">${line(`M ${x} ${y} H ${end}`)}<rect x="${x - 3.5}" y="${y - 3.5}" width="7" height="7" fill="white" stroke="currentColor" stroke-width="1.5"/>${t(left ? end - 7 : end + 7, y, label, fontSize, `${mono} text-anchor="${left ? "end" : "start"}"`)}</g>`;
};
const ports = (ins, outs, left = 100, right = 420) => {
  const distribute = (items, side, x) =>
    items
      .map((label, i) =>
        port(
          side,
          110 + i * (items.length <= 1 ? 0 : 112 / (items.length - 1)),
          label,
          x,
        ),
      )
      .join("");
  return distribute(ins, "left", left) + distribute(outs, "right", right);
};
const header = (title, sub, x = 260, y = 72) =>
  `<g class="symbol-heading">${name(x, y, title)}${t(x, y + 27, sub, 13, center + " " + mono)}</g>`;

function compute(id, multiCycle, common) {
  if (id === "alu")
    return (
      shell(
        "M 142 42 L 332 68 L 390 124 V 186 L 332 242 L 142 268 V 191 L 172 155 L 142 119 Z",
      ) +
      detail(
        name(270, 102, "ALU") +
          t(270, 159, "+  ∧  ≪", 37, center) +
          t(270, 211, "INTEGER / 32 bit", 13, center + " " + mono),
      ) +
      port("left", 97, multiCycle ? "alu_a" : common ? "A" : "rs1", 142) +
      port("left", 155, multiCycle ? "alu_op" : common ? "op" : "cmd", 172) +
      port("left", 213, multiCycle ? "alu_b" : common ? "B" : "rs2", 142) +
      port("right", 155, multiCycle ? "alu_result" : common ? "result" : "wb", 390)
    );
  if (id === "mlu")
    return (
      shell("M 100 47 H 393 L 420 74 V 237 L 393 264 H 100 Z") +
      detail(
        header(common ? "Multiply" : multiCycle ? "MUL" : "MLU", "MULTIPLY") +
          t(260, 140, "×", 38, center) +
          rect(124, 171, 126, 58) +
          rect(270, 171, 126, 58) +
          arrow("M 250 200 H 267", 267, 200) +
          t(187, 190, common ? "A × B" : multiCycle ? "33 × 33" : "M1", 17, center) +
          t(187, 212, multiCycle || common ? "product" : "valid_q", 12, center + " " + mono) +
          t(333, 190, multiCycle || common ? "HI / LO" : "M2", 17, center) +
          t(333, 212, multiCycle || common ? "result" : "valid2_q", 12, center + " " + mono),
      ) +
      (common ? ports(["mode", "A / B"], ["result"]) : multiCycle ? ports(["mul_op", "mul_a/b"], ["mul_result"]) : ports(["cmd", "rs1/rs2"], ["wb", "inflight"]))
    );
  return (
    shell("M 123 47 H 397 L 420 70 V 241 L 397 264 H 123 L 100 241 V 70 Z") +
    detail(
      header(common ? "Divide" : multiCycle ? "DIV" : "DVU", "DIVIDE / REMAINDER") +
        line(
          "M 212 139 C 164 139 163 221 212 221 H 311 C 357 221 357 139 313 139",
          'stroke-width="2.4"',
        ) +
        line("M 321 132 L 311 139 L 321 147") +
        t(260, 172, "÷", 35, center) +
        t(260, 206, common ? "quotient / remainder" : "cnt · 32 → 0", 14, center + " " + mono) +
        t(260, 244, "rem   |   quot", 13, center + " " + mono),
    ) +
    (common ? ports(["mode", "A / B"], ["result"]) : multiCycle ? ports(["start/mode", "operands"], ["done", "result"]) : ports(["cmd", "rs1/rs2"], ["wb", "inflight"]))
  );
}

function ifu(issueWidth) {
  let body =
    shell("M 127 40 H 400 V 267 H 100 V 67 Z") +
    detail(
      header("IFU", "FETCH & REDIRECT") +
        rect(124, 117, 111, 113) +
        name(180, 147, "PC", 22) +
        t(180, 183, issueWidth ? "next / target" : "+4 / target", 13, center + " " + mono) +
        arrow("M 160 211 H 205 V 196", 205, 196, true) +
        row(251, 117, 126, "pend") +
        row(251, 160, 126, issueWidth ? "queue" : "skid") +
        row(251, 203, 126, issueWidth ? "lane valid" : "inst hold") +
        line("M 235 172 H 248"),
    );
  return body + ports(["redirect", "ibus rsp"], ["ibus req", "inst"], 100, 400);
}

function dispatch(issueWidth) {
  const labels = ["ALU", "BRU", "MLU", "DVU", "CSR", "LSU"];
  let body =
    shell("M 126 34 H 350 L 374 58 V 252 L 350 276 H 126 L 100 250 V 60 Z") +
    detail(
      header("Dispatch", issueWidth ? issueWidth+"-WIDE IN ORDER" : "SINGLE ISSUE", 235, 66) +
        rect(125, 111, 185, 39, 'stroke-dasharray="5 3"') +
        t(217, 131, issueWidth ? issueWidth+" × Decode" : "u_decode", 16, center + " " + mono) +
        rect(125, 175, 185, 62) +
        t(217, 195, "hazard / ready", 15, center + " " + mono) +
        t(217, 218, issueWidth ? "prefix issue" : "dispatch_fire", 14, center + " " + mono) +
        line(
          "M 310 207 H 333 V 60 H 374 M 333 99 H 374 M 333 138 H 374 M 333 177 H 374 M 333 216 H 374 M 333 60 V 255 H 374",
        ),
    );
  labels.forEach((label, i) => {
    body += port("right", 60 + i * 39, label, 374);
  });
  return (
    body + port("left", 128, "inst", 100) + port("left", 214, "gating", 100)
  );
}

function decode(orientation) {
  if (orientation === 90 || orientation === -90) {
    const right = orientation === 90;
    const x = value => right ? 520 - value : value;
    // The two instruction formats share bit columns, with bit 31 on the left
    // in either orientation. Only the output shoulder follows the data flow.
    const wordX = 131, bitWidth = 9, wordEnd = wordX + 32 * bitWidth;
    const fieldRow = (y, format, fields) => {
      let start = wordX;
      let body = rect(wordX, y, wordEnd - wordX, 36) + t(107, y + 18, format, 16, center + " " + mono);
      for (const [label, bits] of fields) {
        if (start !== wordX) body += line(`M ${start} ${y} v36`);
        const width = bits * bitWidth;
        body += t(start + width / 2, y + 18, label, 15, center + " " + mono);
        start += width;
      }
      return body;
    };
    const lowFields = [["rs1", 5], ["f3", 3], ["rd", 5], ["opcode", 7]];
    return shell(`M ${x(74)} 79 L ${x(150)} 35 H ${x(446)} V 275 H ${x(150)} L ${x(74)} 231 Z`) + detail(
      header("Decode", "32-bit INSTRUCTION", 260, 77)
      + t(wordX, 135, "31", 13, mono) + t(wordEnd, 135, "0", 13, mono + ' text-anchor="end"')
      + fieldRow(149, "R", [["f7", 7], ["rs2", 5], ...lowFields])
      + fieldRow(197, "I", [["imm[11:0]", 12], ...lowFields])
    ) + port(right ? "left" : "right", 155, "inst", x(446))
      + port(right ? "right" : "left", 155, "fields", x(74));
  }
  const fields = ["opcode", "rd", "rs1", "rs2", "funct"];
  let body =
    shell("M 100 55 H 420 L 383 254 H 137 Z") +
    detail(header("Decode", "32-bit INSTRUCTION", 260, 83));
  let inside = "";
  fields.forEach((label, i) => {
    const x = 126 + i * 54;
    inside +=
      rect(x, 127, 51, 39) + t(x + 25.5, 148, label, 12, center + " " + mono);
    inside += line(`M ${x + 25} 166 V ${185 + (i % 2) * 11}`);
  });
  body += detail(
    inside +
      t(260, 213, "registers · immediates", 15, center + " " + mono) +
      t(260, 237, "instruction classes", 13, center + " " + mono),
  );
  return (
    body + port("left", 104, "inst", 100) + port("right", 104, "fields", 411)
  );
}

function scoreboard() {
  let inside = header("Scoreboard", "REGISTER BUSY MAP", 260, 64);
  for (let i = 0; i < 32; i++) {
    const x = 120 + (i % 8) * 35,
      y = 120 + Math.floor(i / 8) * 29;
    inside +=
      rect(x, y, 30, 24, i === 0 ? 'fill-opacity="0.4"' : "") +
      t(x + 15, y + 12, i === 0 ? "0" : "·", 14, center + " " + mono);
  }
  inside += t(260, 254, "x0 = 0   /   RAW · WAW", 13, center + " " + mono);
  return (
    shell("M 100 35 H 420 V 276 H 100 Z") +
    detail(inside) +
    ports(["check", "mark/clr"], ["hazard", "idle"])
  );
}

function bru() {
  return (
    shell("M 100 48 H 393 L 420 75 V 237 L 393 264 H 100 Z") +
    detail(
      header("BRU", "BRANCH & SYSTEM") +
        line("M 151 182 H 189 M 260 139 V 116 H 365 M 260 225 V 244 H 365") +
        shell("M 189 182 L 260 139 L 329 182 L 260 225 Z", 'fill="white"') +
        t(260, 183, "=  <", 27, center) +
        t(345, 140, "target", 13, center + " " + mono) +
        t(345, 223, "PC+4", 13, center + " " + mono),
    ) +
    ports(["cmd", "rs1/rs2"], ["redirect", "wb/sys"])
  );
}

function csr(multiCycle, common) {
  return (
    shell("M 100 43 H 420 V 268 H 100 Z") +
    detail(
      header("CSR", "SYSTEM REGISTERS") +
        row(122, 118, 157, "mstatus / mie") +
        row(122, 157, 157, "mtvec / mepc") +
        row(122, 196, 157, "mcause / ...") +
        shell(
          "M 300 123 L 394 123 V 193 L 347 234 L 300 193 Z",
          'fill="white"',
        ) +
        t(347, 153, "IRQ", 20, center) +
        t(347, 188, "TRAP", 17, center) +
        t(260, 250, "cycle / instret counters", 13, center + " " + mono),
    ) +
    (multiCycle ? ports(["csr_addr", "csr_wdata", "trap / irq"], ["csr_rdata", "mtvec/mepc", "int_request"]) : common ? ports(["CSR write", "trap / irq"], ["CSR read", "trap state"]) : ports(["cmd/rs1", "trap/irq"], ["wb", "redirect"]))
  );
}

function lsu() {
  return (
    shell("M 100 43 H 390 L 420 73 V 237 L 390 267 H 100 Z") +
    detail(
      header("LSU", "LOAD / STORE / CBO") +
        shell(
          "M 122 124 H 219 L 236 147 V 177 L 219 200 H 122 V 177 L 135 162 L 122 147 Z",
          'fill="white"',
        ) +
        t(176, 153, "+", 32, center) +
        t(176, 183, "addr", 14, center + " " + mono) +
        line("M 236 162 H 273") +
        rect(274, 124, 122, 76) +
        t(335, 148, "DBUS", 20, center) +
        t(335, 178, "align / ext", 13, center + " " + mono) +
        rect(123, 223, 66, 27) +
        rect(201, 223, 66, 27) +
        rect(279, 223, 116, 27) +
        t(156, 237, "IDLE", 12, center + " " + mono) +
        t(234, 237, "EXEC", 12, center + " " + mono) +
        t(337, 237, "LOAD_WB", 12, center + " " + mono) +
        line("M 189 237 H 201 M 267 237 H 279"),
    ) +
    ports(["cmd", "rs1/rs2"], ["dbus", "wb/fault"])
  );
}

function regfile(multiCycle, common, issueWidth) {
  let inside = header("Regfile", "32 × 32 bit / x0 = 0", 260, 65);
  const rows = (multiCycle || common || issueWidth) ? ["zero   x0", "ra     x1", "sp     x2", "···", "t6     x31"] : [
    "x0   00000000",
    "x1   ········",
    "x2   ········",
    "···",
    "x31  ········",
  ];
  rows.forEach((value, i) => {
    inside += row(159, 119 + i * 27, 202, value);
  });
  inside += line("M 131 120 V 250 M 390 120 V 250");
  if (issueWidth || multiCycle) inside += t(260, 266, issueWidth ? (2*issueWidth)+" READ / "+(issueWidth+2)+" WRITE" : "2 READ / 1 WRITE", 12, center + " " + mono);
  return (
    shell("M 100 36 H 420 V 279 H 100 Z") +
    detail(inside) +
    (common ? ports(["read addr", "write"], ["read data"]) : multiCycle ? ports(["rs1/rs2 addr", "rd write"], ["rs1/rs2 data"]) : ports(["read/set", "wb0/wb1"], ["rs1/rs2", "rs1_next"]))
  );
}

function fault(orientation = 0) {
  if (orientation === 90)
    return (
      shell("M 148.5 -3.5 H 371.5 V 316.5 H 148.5 Z") +
      detail(
        header("Fault Ctrl", "CAPTURE / DRAIN", 260, 29) +
          t(260, 69, "drained = score_idle", 10, center + " " + mono) +
          t(260, 82, "∧ lsu_idle ∧ bru_idle", 10, center + " " + mono) +
          line(
            "M 190 95 V 115 M 225 95 V 115 M 260 95 V 115 M 295 95 V 115 M 330 95 V 115",
          ) +
          shell("M 179 115 H 341 L 292 160 H 228 Z", 'fill="white"') +
          line("M 260 160 V 176") +
          rect(173, 176, 174, 85) +
          t(260, 192, "pending_q", 16, center + " " + mono) +
          t(260, 217, "mepc / mcause", 13, center + " " + mono) +
          t(260, 242, "mtval", 13, center + " " + mono) +
          line("M 260 261 V 276") +
          t(260, 287, "TRAP", 20, center + " " + mono) +
          t(260, 305, "pending && drained", 12, center + " " + mono),
      )
    );
  return (
    shell("M 100 45 H 420 V 268 H 100 Z") +
    detail(
      header("Fault Ctrl", "CAPTURE · DRAIN · TRAP") +
        line(
          "M 123 127 H 155 M 123 157 H 155 M 123 187 H 155 M 123 217 H 155",
        ) +
        shell("M 155 116 L 220 150 V 195 L 155 229 Z", 'fill="white"') +
        rect(243, 127, 151, 101) +
        line("M 220 172 H 243") +
        t(318, 148, "pending_q", 16, center + " " + mono) +
        t(318, 176, "mepc / mcause", 13, center + " " + mono) +
        t(318, 201, "mtval", 13, center + " " + mono) +
        t(260, 249, "trap_valid = pending && drained", 13, center + " " + mono),
    ) +
    ports(["events", "drained"], ["trap", "pending"])
  );
}

function router(id, cachePath) {
  const isI = id === "ibus_router",
    labels = cachePath ? [isI ? "I-Cache" : "D-Cache"] : isI ? ["ITCM", "EXT"] : ["DTCM", "ITCM", "EXT"];
  const ys = cachePath ? [174] : isI ? [121, 218] : [113, 168, 223];
  let body =
    shell("M 143 46 H 372 L 398 72 V 244 L 372 270 H 143 L 118 244 V 72 Z") +
    detail(
      header(isI ? "I-Router" : "D-Router", "ADDRESS DECODE") +
        shell("M 153 174 L 205 133 L 259 174 L 205 216 Z", 'fill="white"') +
        t(205, 174, "addr", 18, center + " " + mono),
    );
  let inside = "";
  labels.forEach((label, i) => {
    inside +=
      line(`M 259 174 H 283 V ${ys[i]} H 398`) +
      t(336, ys[i] - 12, label, 14, center + " " + mono);
    body += port("right", ys[i], "", 398);
  });
  return body + detail(inside) + port("left", 174, isI ? "ibus" : "dbus", 118);
}

function arbiter(id) {
  if (id === "itcm_arbiter")
    return (
      shell("M 128 45 L 380 84 V 229 L 128 268 Z") +
      detail(
        header("ITCM Arbiter", "COMMAND SELECT", 252, 103) +
          line("M 157 161 H 209 L 261 190 H 351 M 157 220 H 209 L 261 190") +
          t(252, 234, "D > I", 17, center + " " + mono),
      ) +
      port("left", 161, "I req", 128) +
      port("left", 220, "D req", 128) +
      port("right", 190, "command", 380)
    );
  return (
    shell("M 100 43 H 393 L 420 70 V 241 L 393 268 H 100 Z") +
    detail(
      header("AXI Arbiter", "READ SELECT / WRITE PASS") +
        t(136, 132, "I", 15, mono) +
        t(136, 158, "D", 15, mono) +
        line("M 156 132 H 190 L 225 151 H 381 M 156 158 H 190 L 225 151") +
        t(300, 132, "AR · locked", 13, center + " " + mono) +
        line("M 381 190 H 225 L 191 176 H 156 M 225 190 L 191 204 H 156") +
        t(302, 177, "R · ID route", 13, center + " " + mono) +
        line("M 134 244 H 386", 'stroke-width="3"') +
        t(260, 229, "D: AW / W / B", 13, center + " " + mono),
    ) +
    ports(["I AXI", "D AXI"], ["AR/R", "AW/W/B"])
  );
}

function bridge(id) {
  const isI = id === "ibus_to_axi";
  return (
    shell(
      "M 109 59 H 221 L 242 80 H 395 L 420 105 V 220 L 395 245 H 242 L 221 266 H 109 L 100 255 V 70 Z",
    ) +
    detail(
      header(isI ? "I → AXI" : "D → AXI", "UNCACHED BRIDGE", 260, 103) +
        line("M 218 142 V 238", 'stroke-dasharray="4 4"') +
        t(159, 185, isI ? "IBUS" : "DBUS", 17, center + " " + mono) +
        rect(244, 148, 149, 32) +
        t(318, 164, "AR / R", 16, center + " " + mono) +
        (isI
          ? t(318, 214, "read only", 14, center + " " + mono)
          : rect(244, 199, 149, 32) +
            t(318, 215, "AW / W / B", 14, center + " " + mono)),
    ) +
    ports(["bus req", "bus rsp"], ["AXI req", "AXI rsp"])
  );
}

function tcm(id) {
  const itcm = id === "itcm";
  let inside =
    header(itcm ? "ITCM" : "DTCM", "16 KiB / DEFAULT", 275, 78) +
    t(275, 127, itcm ? "0x8000_0000" : "0x8010_0000", 17, center + " " + mono);
  for (let i = 0; i < 4; i++) {
    inside += rect(174, 153 + i * 22, 202, 19);
    for (let j = 1; j < 4; j++)
      inside += line(`M ${174 + j * 50.5} ${153 + i * 22} V ${172 + i * 22}`);
  }
  return (
    shell("M 152 34 H 410 V 265 H 152 Z") +
    line("M 141 45 H 130 V 277 H 398 V 268 M 130 57 H 119 V 289 H 387 V 280") +
    detail(inside) +
    port("left", 141, "addr/ctl", 152) +
    port("left", 218, "data", 152)
  );
}

function cache(id, multiCycle) {
  const d = id === "dcache";
  if (multiCycle) {
    const rows = d ? [["HIT","Read / update line"],["MISS","Refill from AXI"],["EVICT","Write back if dirty"]]
      : [["HIT","Return instruction"],["MISS","Refill from AXI"]];
    let inside = header(d ? "D-Cache" : "I-Cache",d ? "LOAD / STORE" : "INSTRUCTION FETCH",260,72);
    rows.forEach(([label,action],i)=>{
      const y = 140 + i*44;
      inside += line(`M 125 ${y-21} H 395`) + t(131,y,label,14,mono) + t(204,y,action,16);
    });
    return shell(`M 100 35 H 420 V ${d ? 290 : 271} H 100 Z`) + detail(inside) +
      ports([d ? "dbus" : "ibus", "hint/ctl"], ["AXI", "status"]);
  }
  let inside =
    header(
      d ? "D-Cache" : "I-Cache",
      d ? "WRITEBACK / REFILL" : "FETCH / REFILL",
      260,
      68,
    ) +
    t(139, 121, "V", 12, center + " " + mono) +
    (d ? t(164, 121, "D", 12, center + " " + mono) : "") +
    t(224, 121, "TAG", 14, center + " " + mono) +
    t(336, 121, "DATA", 14, center + " " + mono);
  for (let i = 0; i < 3; i++) {
    const y = 138 + i * 28;
    inside +=
      rect(129, y, 20, 22) +
      (d ? rect(154, y, 20, 22) : "") +
      rect(183, y, 81, 22) +
      rect(277, y, 110, 22);
  }
  inside +=
    arrow("M 131 247 H 389", 389, 247) +
    t(260, 232, "refill", 12, center + " " + mono);
  if (d)
    inside +=
      arrow("M 389 274 H 131", 131, 274, false) +
      t(260, 260, "dirty writeback", 12, center + " " + mono);
  return (
    shell(`M 100 35 H 420 V ${d ? 290 : 271} H 100 Z`) +
    detail(inside) +
    ports([d ? "dbus" : "ibus", "hint/ctl"], ["AXI", "status"])
  );
}

function sram() {
  let inside = header("SRAM SP", "WORDS × LANES × BITS", 275, 75);
  for (let i = 0; i < 5; i++)
    for (let j = 0; j < 8; j++) {
      inside += rect(180 + j * 24, 125 + i * 22, 20, 18);
    }
  inside += t(276, 255, "SYNC / SINGLE PORT", 13, center + " " + mono);
  let pins = "";
  [75, 93, 111, 129, 147, 165, 183, 201, 219, 237, 255].forEach((y) => {
    pins += line(`M 139 ${y} H 150`);
  });
  return (
    shell("M 150 38 H 410 V 277 H 150 Z") +
    pins +
    detail(inside) +
    port("left", 113, "addr/ctl", 139) +
    port("left", 225, "data", 139)
  );
}

function boundary(id, cachePath) {
  const top = id === "top";
  let body =
    shell("M 94 63 V 37 H 426 V 63 M 426 244 V 274 H 94 V 244", 'fill="none"') +
    line("M 94 73 V 235 M 426 73 V 235", 'stroke-dasharray="6 5"') +
    detail(
      header(
        top ? "Top" : "Core",
        top ? "SYSTEM INTEGRATION" : "11 DIRECT INSTANCES",
        260,
        70,
      ),
    );
  const labels = top ? ["CORE", cachePath ? "I/D CACHE" : "TCM", "AXI PATH"] : ["IF", "ID", "EX"];
  let inside = "";
  labels.forEach((label, i) => {
    const x = 117 + i * 97;
    inside +=
      rect(x, 130, 91, 77, 'fill-opacity="0.7"') +
      t(x + 45.5, 168, label, label.length > 4 ? 12 : 19, center + " " + mono);
  });
  inside += t(
    260,
    242,
    top ? "Cache ↔ bridge · configuration" : "wb0 / wb1 · shared control",
    13,
    center + " " + mono,
  );
  if (top)
    for (let i = 0; i < 7; i++)
      inside += line(`M ${138 + i * 40} 27 V 37 M ${138 + i * 40} 274 V 284`);
  body += detail(inside);
  return body;
}

function verification(id) {
  let inside = header(
    id === "core_inv" ? "Core Invariants" : "RVFI Trace",
    "VERIFICATION ONLY",
    260,
    70,
  );
  if (id === "core_inv") {
    [
      "busy ↔ in-flight writers",
      "trap → drained",
      "pipeline contracts",
    ].forEach((label, i) => {
      const y = 128 + i * 40;
      inside +=
        rect(125, y - 12, 25, 25) +
        t(137, y + 1, "✓", 20, center) +
        t(164, y + 1, label, 14, mono);
    });
  } else {
    ["0  single-cycle / trap", "1  LSU", "2  MLU / DVU"].forEach((label, i) => {
      const y = 133 + i * 43;
      inside += line(`M 125 ${y + 13} H 397`) + t(132, y - 3, label, 14, mono);
      for (let j = 0; j < 6; j++)
        inside += line(`M ${200 + j * 33} ${y + 9} V ${y + 17}`);
    });
  }
  return (
    shell("M 100 37 H 420 V 271 H 100 Z", 'stroke-dasharray="7 5"') +
    detail(inside)
  );
}

export function symbolOutline(module, options = {}) {
  const path = renderSymbol(module, options).match(
    /class="symbol-shell" d="([^"]+)"/,
  )[1];
  const tokens = path.match(/[MLHVZ]|-?\d*\.?\d+/g),
    points = [];
  let i = 0,
    command = "M",
    x = 0,
    y = 0;
  while (i < tokens.length) {
    if (/^[MLHVZ]$/.test(tokens[i])) command = tokens[i++];
    if (command === "Z") break;
    if (command === "M" || command === "L") {
      x = Number(tokens[i++]);
      y = Number(tokens[i++]);
    } else if (command === "H") x = Number(tokens[i++]);
    else if (command === "V") y = Number(tokens[i++]);
    points.push([x, y]);
  }
  return [...points, points[0]];
}

// Geometry is derived from the *same* specimen as the catalog and architecture.
// Ports are functional groups, not a hand-maintained list of RTL signal pins.
export function symbolGeometry(module, options = {}) {
  const outline = symbolOutline(module, options);
  const xs = outline.map(([x]) => x), ys = outline.map(([, y]) => y);
  const x = Math.min(...xs), y = Math.min(...ys);
  const svg = renderSymbol(module, options);
  const ports = [...svg.matchAll(/class="symbol-ports" data-symbol-port="([^"]*)" data-side="([^"]*)" data-x="([^"]*)" data-y="([^"]*)"/g)]
    .map(([, name, side, px, py], index) => ({
      id: name || `port-${index}`, name, side, x: Number(px), y: Number(py),
      direction: side === "left" ? [-1, 0] : [1, 0],
    }));
  return { outline, bounds: { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y }, ports };
}

function localSpecimen(module) {
  const {glyph, title, shape} = module;
  const outline = glyph === "MUX" ? "M 65 86 L 455 104 V 206 L 65 224 Z" : "M 65 86 H 455 V 224 H 65 Z";
  return shell(outline) + detail(
    t(111, 154, glyph, 21, center + " " + mono) + line("M 154 123 V 188") +
    t(178, 143, title, 23) + t(178, 173, shape, 14, mono) +
    (glyph === "REG" ? line("M 65 190 l10 7 -10 7") : "")
  );
}

export function renderSymbol(
  module,
  { labels = true, interior = true, orientation = 0, multiCycle = false, cachePath = false, issueWidth } = {},
) {
  const family = families[module.family],
    id = module.symbol ?? module.id;
  const common = Boolean(module.commonSymbol);
  const body = module.glyph ? localSpecimen(module) : ["alu", "mlu", "dvu"].includes(id)
    ? compute(id, multiCycle, common)
    : id === "ifu"
      ? ifu(issueWidth)
      : id === "dispatch"
        ? dispatch(issueWidth)
        : id === "decode"
          ? decode(orientation)
          : id === "scoreboard"
            ? scoreboard()
            : id === "bru"
              ? bru()
              : id === "csr"
                ? csr(multiCycle, common)
                : id === "lsu"
                  ? lsu()
                  : id === "regfile"
                    ? regfile(multiCycle, common, issueWidth)
                    : id === "fault_ctrl"
                      ? fault(orientation)
                      : id.endsWith("_router")
                        ? router(id, cachePath)
                        : id.endsWith("_arbiter")
                          ? arbiter(id)
                          : id.endsWith("_to_axi")
                            ? bridge(id)
                            : id === "itcm" || id === "dtcm"
                              ? tcm(id)
                              : id === "icache" || id === "dcache"
                                ? cache(id, multiCycle)
                                : id === "sram_sp"
                                  ? sram()
                                  : id === "core" || id === "top"
                                    ? boundary(id, cachePath)
                                    : verification(id);
  const variantTitles = { mlu: "MUL · 组合乘法", dvu: "DIV · 迭代除法", regfile: "Regfile · 两读一写",
    ...(cachePath ? {ibus_router:"I-Bus Router · I-Cache 取指通路", dbus_router:"D-Bus Router · D-Cache 访存通路"} : {}),
    icache:"I-Cache · 取指与整行回填",dcache:"D-Cache · 加载、存储与脏行写回" };
  const description = escape((multiCycle && variantTitles[id]) || `${module.title} · ${module.shape}`);
  return `<svg xmlns="http://www.w3.org/2000/svg" class="symbol-svg${labels ? "" : " no-port-labels"}${interior ? "" : " outline-only"}" viewBox="${symbolViewBox}" role="img" aria-label="${description}" style="color:${family.color};--symbol-tint:${family.tint}"><title>${description}</title>${body}</svg>`;
}
