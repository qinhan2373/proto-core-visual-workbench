import { escape } from "./svg-text.js?v=5e832a8284d1e9ce";
import { formatWord, bitSet } from "./module-state-model.js?v=5e832a8284d1e9ce";

const wasChanged = (value, before) =>
  value != null && before != null && value !== before;
const s = (v) => escape(v == null ? "—" : v);
const text = (x, y, value, size = 14, extra = "") =>
  `<text x="${x}" y="${y}" font-size="${size}" ${extra}>${s(value)}</text>`;
const centered = (x, y, value, size = 14, extra = "") =>
  text(x, y, value, size, `text-anchor="middle" ${extra}`);
const box = (
  x,
  y,
  w,
  h,
  label,
  value,
  { active = false, changed = false } = {},
) => {
  const valueSize = Math.min(16, (w - 16) / (String(value).length * 0.62));
  return `<g class="state-block${active ? " is-active" : ""}${changed ? " is-changed" : ""}"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="5"/>${text(x + 10, y + 19, label, 12, 'class="state-label"')}${centered(x + w / 2, y + h - 13, value, valueSize)}</g>`;
};
const arrow = (points, active = false) => {
  const [a, b] = points.slice(-2),
    vertical = a[0] === b[0],
    dir = vertical ? Math.sign(b[1] - a[1]) : Math.sign(b[0] - a[0]);
  const head = vertical
    ? `M ${b[0] - 4} ${b[1] - 6 * dir} L ${b[0]} ${b[1]} L ${b[0] + 4} ${b[1] - 6 * dir}`
    : `M ${b[0] - 6 * dir} ${b[1] - 4} L ${b[0]} ${b[1]} L ${b[0] - 6 * dir} ${b[1] + 4}`;
  return `<g class="state-link${active ? " is-active" : ""}"><path d="${points.map(([x, y], i) => `${i ? "L" : "M"} ${x} ${y}`).join(" ")}"/><path d="${head}"/></g>`;
};
const flag = (x, y, label, value) =>
  `<g class="state-flag${value === 1 ? " is-on" : ""}"><circle cx="${x}" cy="${y - 4}" r="4"/>${text(x + 10, y, `${label} ${value == null ? "—" : value}`, 12)}</g>`;
const svg = (title, body) =>
  `<svg class="module-state-canvas" viewBox="0 0 420 250" role="img" aria-label="${s(title)} internal state">${body}</svg>`;
const bitRow = (label, value, previous, y) => {
  let out =
    text(16, y, label, 12) +
    text(400, y, formatWord(value), 13, 'text-anchor="end"');
  for (let i = 0; i < 32; i++)
    out += `<rect class="state-bit${bitSet(value, 31 - i) === 1 ? " is-one" : ""}${value != null && previous != null && bitSet(value, 31 - i) !== bitSet(previous, 31 - i) ? " is-changed" : ""}" x="${16 + i * 12.15}" y="${y + 7}" width="10" height="15" rx="1"><title>bit ${31 - i}: ${bitSet(value, 31 - i) ?? "—"}</title></rect>`;
  return (
    out +
    text(16, y + 34, "31", 10, 'class="state-label"') +
    text(400, y + 34, "0", 10, 'text-anchor="end" class="state-label"')
  );
};

function dispatchLanes(model) {
  const {slots, blocked, issued} = model.data;
  const lanes = slots.length;
  let body = box(8, 2, 196, 46, "Dispatch", (issued ?? "—") + "/" + lanes + " ISSUED", {active:issued > 0})
    + box(216, 2, 196, 46, "Common gate", blocked === 1 ? "Blocked" : blocked === 0 ? "Pass" : "—", {active:blocked === 0});
  const columns = [27, 112, 209, 267, 326, 385];
  body += ["Slot","inst_bits","Valid","Hazard","Ready","Fire"].map((name,i) =>
    centered(columns[i], 69, name, 13, 'class="state-label"')).join("");
  const pitch = Math.min(39, 108 / lanes);
  slots.forEach((slot,i) => {
    const y = 74 + i*pitch;
    const fields = ["S"+i,formatWord(slot.word),slot.valid,slot.hazard,slot.ready,slot.fire];
    body += `<g class="state-block${slot.fire === 1 ? " is-active" : ""}"><rect x="8" y="${y}" width="404" height="${pitch-3}" rx="4"/>`
      + fields.map((val,j) => centered(columns[j], y+pitch/2+4, val, 14)).join("") + "</g>";
  });
  // Keep the integer lanes and the five shared execution ports on separate rows.
  for (const [i,group] of [model.outlets.slice(0,lanes),model.outlets.slice(lanes)].entries()) {
    const pitchX = 404 / group.length;
    group.forEach((port,j) => {
      body += flag(18+j*pitchX, 204+i*29, port.unit, port.valid);
    });
  }
  return body;
}

function fetchQueue(model) {
  const d = model.data;
  const mask = d.valid === null ? "—" : "0b"+d.valid.toString(2).padStart(model.lanes,"0");
  let body = box(8, 4, 194, 55, "fetch_pc", formatWord(d.pc))
    + box(214, 4, 198, 55, "redirect_pc", d.redirectValid === 0 ? "inactive" : formatWord(d.redirectPc), {active:d.redirectValid===1})
    + flag(226, 79, "redirect_valid", d.redirectValid)
    + box(8, 91, 194, 58, "pend_addr", d.pendingValid === 0 ? "empty" : formatWord(d.pendingPc), {active:d.pendingValid===1})
    + flag(20, 79, "pend_valid", d.pendingValid)
    + box(214, 91, 198, 58, "FIFO · count / DEPTH", (d.count ?? "—")+" / "+(d.depth ?? "—"), {active:d.count>0})
    + box(8, 165, 194, 55, "head / tail", (d.head ?? "—")+" / "+(d.tail ?? "—"))
    + box(214, 165, 198, 55, "inst_valid", mask, {active:d.valid>0});
  if (d.depth > 0 && d.depth <= 32 && d.count != null && d.head != null) {
    const width = 404 / d.depth;
    for (let i=0; i<d.depth; i++) {
      const occupied = (i-d.head+d.depth) % d.depth < d.count;
      body += `<rect class="state-bit${occupied ? " is-one" : ""}" x="${8+i*width}" y="154" width="${width-2}" height="7" rx="1"><title>FIFO[${i}] · ${occupied ? "occupied" : "empty"}</title></rect>`;
    }
  }
  if ("altValid" in d) body += flag(26,244,"alt_valid",d.altValid) + flag(232,244,"alt_hit",d.altHit);
  return body;
}

function pipelinedLsu(d) {
  return box(8, 4, 404, 52, "LSU pipeline", d.stateName, {active:d.execute===1 || d.writeback===1})
    + flag(19, 83, "e_valid", d.execute) + flag(155, 83, "ext_q", d.external) + flag(289, 83, "w_valid", d.writeback)
    + box(8, 101, 194, 81, "addr", formatWord(d.address), {active:d.execute===1})
    + box(214, 101, 198, 81, "load_data", formatWord(d.loadData), {active:d.writeback===1})
    + flag(19, 217, "dbus_valid", d.dbusValid) + flag(155, 217, "dbus_ready", d.dbusReady)
    + flag(289, 217, "wb_valid", d.wbValid);
}

export function internalGraphic(model) {
  const label = model.diagramText ?? (value => value);
  const { id, data: d0, frame: f0, before: b0 } = model,
    d = d0 || {},
    f = f0 || {},
    b = b0 || {};
  if (model.lanes && id === "dispatch") return dispatchLanes(model);
  if (model.lanes && id === "ifu") return fetchQueue(model);
  if (model.lanes && id === "lsu" && "execute" in d) return pipelinedLsu(d);
  if (id === "regfile" || id === "scoreboard") {
    const wideBank = id === "regfile" && model.reads;
    const grid = model.cells
      .map((cell, i) => {
        const x = 8 + (i % 4) * 103,
          y = 5 + Math.floor(i / 4) * (wideBank ? 25 : 30);
        const read = cell.read1 || cell.read2 || cell.request1 || cell.request2;
        const cl = `state-mini-cell${read ? " is-read" : ""}${cell.writes.length || cell.mark ? " is-pending" : ""}${cell.clear ? " is-clear" : ""}${cell.changed ? " is-changed" : ""}${cell.locked ? " is-locked" : ""}${id === "scoreboard" && cell.value === 1 ? " is-busy" : ""}`;
        const value =
          id === "scoreboard"
            ? cell.value == null
              ? "—"
              : cell.value
                ? "busy"
                : "free"
            : formatWord(cell.value).replace(" ", "");
        const number = `x${cell.index ?? i}`;
        const alias = id === "regfile" ? cell.alias : null;
        const label = alias ? alias.split("/")[0] : number;
        const name = alias ? `${alias} (${number})` : number;
        const description = wideBank && cell.writes.length ? name+" · "+cell.writes.map(p => "wb"+p.port+" → "+formatWord(p.value)).join(", ") : name;
        // A cell can be read, receive a pending write and reflect the last edge at once.
        const markers = wideBank ? [[read,"--bus"],[cell.writes.length,"--wire-data"],[cell.changed,"--wire-writeback"]]
          .filter(([on]) => on).map(([,color],j) =>
            `<path d="M ${x+3+j*15} ${y+2} h12" stroke="var(${color})" stroke-width="2.5"/>`).join("") : "";
        return `<g class="${cl}" aria-label="${s(description)} · ${s(value)}"><title>${s(description)} · ${s(value)}</title><rect x="${x}" y="${y}" width="98" height="${wideBank ? 22 : 26}" rx="3"/>${markers}${text(x + 5, y + 17, label, 10)}${text(x + 93, y + 17, value, id === "regfile" ? 9.5 : 12, 'text-anchor="end"')}</g>`;
      })
      .join("");
    if (!wideBank) return grid;
    const portText = p => p.valid === 1 && p.addr != null ? "x"+p.addr : p.valid === 0 ? "off" : "?";
    const footer = [0,1].map(source => text(9, 218+source*23, "rs"+(source+1), 13, 'class="state-label"') +
      wideBank.map((pair,i) => centered(97+i*78,218+source*23,"S"+i+" "+portText(pair[source]),13)).join("")).join("");
    return grid + footer;
  }
  if (id === "ifu")
    return (
      box(10, 10, 180, 58, "fetch_pc", formatWord(d.pc), {
        changed: wasChanged(d.pc, b.pc),
      }) +
      flag(215, 30, "occupancy", d.occupancy) +
      flag(215, 55, "redirect", f.redirectValid) +
      box(
        10,
        102,
        120,
        77,
        "pend",
        d.pendingValid === 1
          ? formatWord(d.pendingPc)
          : d.pendingValid === 0
            ? "empty"
            : "—",
        { active: d.pendingValid === 1 },
      ) +
      box(
        158,
        154,
        112,
        77,
        "skid",
        d.skidValid === 1
          ? formatWord(d.skidPc)
          : d.skidValid === 0
            ? "empty"
            : "—",
        { active: d.skidValid === 1 },
      ) +
      box(
        290,
        102,
        120,
        77,
        "inst hold",
        d.holdValid === 1
          ? formatWord(d.holdBits)
          : d.holdValid === 0
            ? "empty"
            : "—",
        { active: d.holdValid === 1 },
      ) +
      arrow(
        [
          [130, 122],
          [286, 122],
        ],
        d.returnToHold === 1,
      ) +
      arrow(
        [
          [130, 155],
          [145, 155],
          [145, 190],
          [156, 190],
        ],
        d.returnToSkid === 1,
      ) +
      arrow(
        [
          [270, 190],
          [350, 190],
          [350, 182],
        ],
        d.skidToHold === 1,
      ) +
      centered(210, 94, label("返回可直达 hold；skid 在 hold 忙时保存"), 12)
    );
  if (id === "dispatch") {
    let body =
      box(12, 5, 175, 57, "u_decode · inst bits", formatWord(f.instBits), {
        active: f.instValid === 1,
      }) +
      flag(210, 24, "inst_valid", f.instValid) +
      flag(210, 49, "dispatch_fire", f.dispatchFire) +
      box(
        12,
        81,
        120,
        56,
        "Hazard",
        d.hazard == null ? "—" : d.hazard ? "Blocked" : "Pass",
        { active: d.hazard === 0 },
      ) +
      box(
        150,
        81,
        120,
        56,
        "Common gate",
        d.blocked == null ? "—" : d.blocked ? "Blocked" : "Pass",
        { active: d.blocked === 0 },
      ) +
      box(288, 81, 120, 56, "Target ready", d.targetReady, {
        active: d.targetReady === 1,
      }) +
      arrow(
        [
          [210, 62],
          [210, 77],
        ],
        f.instValid === 1,
      ) +
      arrow(
        [
          [210, 137],
          [210, 165],
        ],
        f.dispatchFire === 1,
      );
    model.outlets.forEach((outlet, i) => {
      body += box(
        10 + i * 68,
        180,
        62,
        55,
        outlet.unit.toUpperCase(),
        outlet.valid,
        { active: outlet.valid === 1 },
      );
    });
    return body;
  }
  const multi = model.architecture === "multi-cycle";
  if (id === "decode") {
    const size = Math.min(34, 380 / (.62 * d.assembly.length));
    const width = 395 / Math.max(1, d.fields.length);
    return centered(210, 55, d.assembly, size, 'class="instruction-asm" font-weight="700"')
      + centered(210, 101, formatWord(d.word) + "  ·  " + d.format, 20)
      + d.fields.map(([label, value], i) => box(12 + i * width, 138, width - 7, 75, label, value)).join("");
  }
  if (id === "alu")
    return (
      box(12, 20, 127, 60, multi ? "alu_a" : "rs1", formatWord(f.rs1Data), {
        active: d.validQ === 1,
      }) +
      box(12, 105, 127, 60, multi ? "alu_b" : "rs2", formatWord(f.rs2Data), {
        active: d.validQ === 1,
      }) +
      `<g class="state-operator${d.validQ ? " is-active" : ""}"><path d="M 177 35 H 230 L 267 92 L 230 150 H 177 L 197 92 Z"/>${centered(223, 101, multi || model.lanes ? d.operation : d.validQ ? d.operation ?? "+" : "ALU", multi || d.operation ? 18 : 32)}</g>` +
      arrow(
        [
          [139, 50],
          [165, 50],
          [165, 70],
          [187, 70],
        ],
        d.validQ === 1,
      ) +
      arrow(
        [
          [139, 135],
          [165, 135],
          [165, 115],
          [187, 115],
        ],
        d.validQ === 1,
      ) +
      arrow(
        [
          [267, 92],
          [282, 92],
        ],
        d.wbValid === 1,
      ) +
      box(284, 56, 125, 68, "Result", formatWord(d.result), {
        active: d.wbValid === 1,
      }) +
      (multi ? centered(210, 213, "alu_op  ·  " + d.operation, 18) : flag(25, 210, "valid_q", d.validQ) + flag(180, 210, "wb_valid", d.wbValid))
    );
  if (id === "bru")
    return (
      box(10, 15, 120, 57, "rs1", formatWord(f.rs1Data)) +
      box(10, 100, 120, 57, "rs2", formatWord(f.rs2Data)) +
      `<g class="state-operator${d.validQ ? " is-active" : ""}"><path d="M 145 85 L 210 32 L 275 85 L 210 138 Z"/>${centered(210, 81, d.operation ?? "EQ", 16)}${centered(210, 105, d.validQ ? d.taken : "—", 19)}</g>` +
      arrow(
        [
          [130, 44],
          [148, 44],
          [148, 60],
          [176, 60],
        ],
        d.validQ === 1,
      ) +
      arrow(
        [
          [130, 128],
          [160, 128],
          [160, 110],
          [177, 110],
        ],
        d.validQ === 1,
      ) +
      box(295, 15, 117, 58, "Target", d.validQ ? formatWord(d.target) : "—", {
        active: d.validQ === 1 && d.taken === 1,
      }) +
      box(
        295,
        100,
        117,
        58,
        "PC+4",
        d.pc == null ? "—" : formatWord((d.pc + 4) >>> 0),
        { active: d.validQ === 1 && d.taken === 0 },
      ) +
      arrow(
        [
          [263, 74],
          [285, 74],
          [285, 45],
          [293, 45],
        ],
        d.validQ === 1 && d.taken === 1,
      ) +
      arrow(
        [
          [263, 96],
          [282, 96],
          [282, 129],
          [293, 129],
        ],
        d.validQ === 1 && d.taken === 0,
      ) +
      flag(15, 190, "predicted", d.predicted) +
      flag(170, 190, "redirect", f.redirectValid) +
      box(
        80,
        205,
        260,
        44,
        "Redirect PC",
        f.redirectValid ? formatWord(f.redirectPc) : "—",
        { active: f.redirectValid === 1 },
      )
    );
  if (id === "mlu" && multi) {
    const op = ["MUL", "MULH", "MULHSU", "MULHU"][d.op] ?? "—";
    return box(10, 4, 188, 58, "mul_a", formatWord(d.a))
      + box(222, 4, 188, 58, "mul_b", formatWord(d.b))
      + centered(210, 92, op + "  ·  33 × 33", 18)
      + box(10, 112, 188, 58, "prod[63:32]", formatWord(d.high), { active: d.op > 0 })
      + box(222, 112, 188, 58, "prod[31:0]", formatWord(d.low), { active: d.op === 0 })
      + box(96, 188, 228, 58, "mul_result", formatWord(d.result));
  }
  if (id === "mlu" && model.lanes && d.output === "result") {
    return box(12,18,176,64,"M1 · valid_q",d.validQ,{active:d.validQ===1})
      + arrow([[190,51],[225,51]],d.validQ===1)
      + box(232,18,175,64,"M2 · valid2_q",d.valid2Q,{active:d.valid2Q===1})
      + box(80,107,260,75,"result",formatWord(d.resultQ),{active:d.wbValid===1,changed:wasChanged(d.resultQ,b.resultQ)})
      + flag(32,221,"in_flight",d.inFlight) + flag(225,221,"wb_valid",d.wbValid);
  }
  if (id === "mlu")
    return (
      box(12, 18, 175, 70, "M1 · valid_q", d.validQ, {
        active: d.validQ === 1,
      }) +
      box(232, 18, 175, 70, "M2 · valid2_q", d.valid2Q, {
        active: d.valid2Q === 1,
      }) +
      arrow(
        [
          [189, 53],
          [230, 53],
        ],
        d.validQ === 1,
      ) +
      box(
        12,
        115,
        175,
        76,
        model.lanes ? "result" : "Product [31:0]",
        d.validQ ? formatWord(d.result) : "—",
        { active: d.validQ === 1 },
      ) +
      box(232, 115, 175, 76, "result_q", formatWord(d.resultQ), {
        active: d.valid2Q === 1,
        changed: wasChanged(d.resultQ, b.resultQ),
      }) +
      arrow(
        [
          [99, 89],
          [99, 110],
        ],
        d.validQ === 1,
      ) +
      arrow(
        [
          [187, 152],
          [230, 152],
        ],
        d.validQ === 1,
      ) +
      flag(32, 230, "in_flight", d.inFlight) +
      flag(225, 230, "wb_valid", d.wbValid)
    );
  if (id === "dvu") {
    const unknownStatus = multi && (d.busy == null || (d.busy === 1 ? d.count == null : d.validQ == null));
    const status = unknownStatus ? "—" : d.busy === 1 ? `${32 - d.count}/32` : d.validQ ? "Ready" : "Idle";
    const progress =
      d.busy === 1 && d.count != null
        ? (32 - d.count) / 32
        : d.count === 0
          ? 1
          : 0;
    return (
      `<g class="state-iteration"><circle class="state-ring-track" cx="82" cy="77" r="54"/><circle class="state-ring-fill" cx="82" cy="77" r="54" pathLength="100" stroke-dasharray="${progress * 100} 100" transform="rotate(-90 82 77)"/>${centered(82, 73, status, 21)}${centered(82, 97, `cnt ${d.count ?? "—"}`, 13)}</g>` +
      box(159, 12, 245, 55, "div_b", formatWord(d.divisor)) +
      flag(170, 93, "busy", d.busy) +
      flag(285, 93, multi ? "done" : "wb_valid", d.wbValid) +
      bitRow("quot", d.quotient, b.quotient, 157) +
      bitRow("rem", d.remainder, b.remainder, 214)
    );
  }
  if (id === "csr")
    return model.cells
      .map((cell, i) =>
        box(
          8 + (i % 3) * 138,
          5 + Math.floor(i / 3) * 60,
          131,
          55,
          cell.name,
          formatWord(cell.value),
          { active: cell.read || cell.write, changed: cell.changed },
        ),
      )
      .join("");
  if (id === "lsu") {
    const states = ["IDLE", "EXEC", "LOAD_WB"],
      activeEdge = (a, b) => model.previousState === a && model.state === b;
    let body =
      arrow(
        [
          [117, 42],
          [152, 42],
        ],
        activeEdge("IDLE", "EXEC"),
      ) +
      arrow(
        [
          [270, 42],
          [303, 42],
        ],
        activeEdge("EXEC", "LOAD_WB"),
      ) +
      arrow(
        [
          [362, 76],
          [362, 99],
          [58, 99],
          [58, 76],
        ],
        activeEdge("LOAD_WB", "IDLE"),
      ) +
      arrow(
        [
          [211, 76],
          [211, 88],
          [58, 88],
          [58, 76],
        ],
        activeEdge("EXEC", "IDLE"),
      ) +
      arrow(
        [
          [360, 10],
          [360, 3],
          [211, 3],
          [211, 10],
        ],
        activeEdge("LOAD_WB", "EXEC"),
      ) +
      arrow(
        [
          [211, 8],
          [211, 0],
          [278, 0],
          [278, 59],
          [270, 59],
        ],
        activeEdge("EXEC", "EXEC"),
      );
    states.forEach((state, i) => {
      body += box(
        6 + i * 148,
        10,
        116,
        66,
        state,
        d.stateName === state ? label("Current") : "",
        { active: d.stateName === state },
      );
    });
    body +=
      box(
        8,
        116,
        190,
        62,
        "base + imm_q",
        d.stateName && d.stateName !== "IDLE" ? formatWord(d.address) : "—",
        { active: d.stateName === "EXEC" },
      ) +
      box(
        224,
        116,
        188,
        62,
        "load/ext → wb1",
        d.wbValid ? formatWord(d.loadData) : "—",
        { active: d.wbValid === 1 },
      ) +
      flag(12, 210, "valid", f.dbusValid) +
      flag(115, 210, "ready", f.dbusReady) +
      flag(225, 210, "ext_q", d.ext) +
      flag(312, 210, "block", f.lsuBlock);
    return body;
  }
  if (id === "fault")
    return (
      box(6, 15, 120, 62, "Fault in", d.anyFault, {
        active: d.anyFault === 1,
      }) +
      box(152, 15, 120, 62, "pending_q", d.pending, {
        active: d.pending === 1,
      }) +
      box(298, 15, 116, 62, "trap_valid", d.trapValid, {
        active: d.trapValid === 1,
      }) +
      arrow(
        [
          [127, 45],
          [150, 45],
        ],
        d.anyFault === 1,
      ) +
      arrow(
        [
          [273, 45],
          [296, 45],
        ],
        d.trapValid === 1,
      ) +
      flag(12, 108, "score_idle", d.scoreIdle) +
      flag(157, 108, "lsu_idle", d.lsuIdle) +
      flag(290, 108, "bru_idle", d.bruIdle) +
      box(10, 132, 125, 67, "mepc_q", formatWord(d.mepc)) +
      box(148, 132, 125, 67, "mcause_q", formatWord(d.mcause)) +
      box(286, 132, 125, 67, "mtval_q", formatWord(d.mtval)) +
      centered(
        210,
        236,
        `drained=${d.drained ?? "—"} · pending && drained → trap`,
        13,
      )
    );
  if (id === "wb0" || id === "wb1") {
    let body = "";
    const candidatePaths = [];
    model.candidates.forEach((item, i) => {
      const x = 10 + i * (model.port === 0 ? 81 : 140),
        width = model.port === 0 ? 76 : 140;
      body += box(
        x,
        12,
        width,
        65,
        item.unit.toUpperCase(),
        item.wbValid == null ? "—" : `valid ${item.wbValid}`,
        { active: item.wbValid === 1 },
      );
      candidatePaths.push({
        active: item.wbValid === 1,
        points: [
          [x + width / 2, 77],
          [x + width / 2, 104],
          [210, 104],
          [210, 120],
        ],
      });
    });
    body += box(
      55,
      125,
      310,
      72,
      model.port === 0 ? "wb0 select" : "LSU wb1",
      f[`wb${model.port}Valid`]
        ? `x${f[`wb${model.port}Address`]} ← ${formatWord(f[`wb${model.port}Data`])}`
        : model.diagramText && f["wb"+model.port+"Valid"] == null ? "—" : label("No writeback"),
      { active: f[`wb${model.port}Valid`] === 1 },
    );
    return (
      body +
      candidatePaths
        .sort((a, b) => Number(a.active) - Number(b.active))
        .map(({ points, active }) => arrow(points, active))
        .join("") +
      centered(210, 233, label("组合连接，不保存额外状态"), 13)
    );
  }
  if (id === "gates") {
    const conditions = [
      {
        active: f.exInFlight === 1,
        points: [
          [10, 38],
          [3, 38],
          [3, 169],
          [210, 169],
          [210, 184],
        ],
      },
      {
        active: f.lsuBlock === 1,
        points: [
          [410, 38],
          [417, 38],
          [417, 169],
          [210, 169],
          [210, 184],
        ],
      },
      {
        active: f.exKill === 1,
        points: [
          [102, 144],
          [102, 169],
          [210, 169],
          [210, 184],
        ],
      },
      {
        active: d.trapPending === 1,
        points: [
          [318, 144],
          [318, 169],
          [210, 169],
          [210, 184],
        ],
      },
    ];
    return (
      box(10, 10, 185, 57, "MLU / DVU in flight", f.exInFlight, {
        active: f.exInFlight === 1,
      }) +
      box(225, 10, 185, 57, "LSU block", f.lsuBlock, {
        active: f.lsuBlock === 1,
      }) +
      box(10, 87, 185, 57, "redirect / kill", f.exKill, {
        active: f.exKill === 1,
      }) +
      box(225, 87, 185, 57, "trap / IRQ / halt", d.trapPending, {
        active: d.trapPending === 1,
      }) +
      conditions
        .sort((a, b) => Number(a.active) - Number(b.active))
        .map(({ points, active }) => arrow(points, active))
        .join("") +
      box(
        70,
        188,
        280,
        57,
        "Dispatch blocked",
        f.modules?.dispatch.blocked ?? null,
        { active: f.modules?.dispatch.blocked === 1 },
      )
    );
  }
  return "";
}

const legend = (id) =>
  id === "scoreboard"
    ? '<span class="busy">busy</span><span class="pending">待置位</span><span class="clear">待清位</span><span class="changed">本沿已变化</span>'
    : '<span class="read1">rs1 选择</span><span class="read2">rs2 选择</span><span class="pending">待写入</span><span class="changed">本沿已更新</span>';
const numberControls = (radix) =>
  `<div class="state-radix" role="group" aria-label="寄存器数值格式">${[
    ["hex", "十六进制"],
    ["unsigned", "无符号十进制"],
    ["signed", "有符号十进制"],
  ]
    .map(
      ([value, label]) =>
        `<button type="button" data-internal-radix="${value}" aria-pressed="${radix === value}">${label}</button>`,
    )
    .join("")}</div>`;
function registerBank(model, { selected = 3, radix = "hex" } = {}) {
  const scoreboard = model.id === "scoreboard",
    cell = model.cells[selected] || model.cells[3];
  const cells = model.cells
    .map(
      (c) =>
        `<button type="button" data-internal-register="${c.index}" data-internal-bank="${model.id}" data-value="${c.value ?? ""}" aria-pressed="${c.index === cell.index}" class="state-register${c.read1 ? " is-read1" : ""}${c.read2 ? " is-read2" : ""}${c.request1 || c.request2 ? " is-requested" : ""}${c.writes.length || c.mark ? " is-pending" : ""}${c.clear ? " is-clear" : ""}${c.changed ? " is-changed" : ""}${c.locked ? " is-locked" : ""}${scoreboard && c.value === 1 ? " is-busy" : ""}" title="x${c.index} (${c.alias})${c.locked ? " · 固定零" : ""}"><span>x${c.index}<small>${c.locked ? "固定零" : c.alias}</small></span><code>${scoreboard ? (c.value == null ? "—" : c.value ? "busy" : "free") : s(formatWord(c.value, radix))}</code><i>${c.writes.length ? c.writes.map((w) => `W${w.port}`).join("+") : c.clear ? "CLR" : c.mark ? "SET" : c.read1 && c.read2 ? "R1 R2" : c.read1 ? "R1" : c.read2 ? "R2" : c.request1 || c.request2 ? "读请求" : c.changed ? "已更新" : ""}</i></button>`,
    )
    .join("");
  const pending = scoreboard
    ? cell.mark
      ? "下一沿置 busy"
      : cell.clear
        ? "下一沿清 busy"
        : "无置位 / 清位请求"
    : cell.writes.length
      ? cell.writes
          .map((w) => `下一沿由 wb${w.port} 写入 ${formatWord(w.value, radix)}`)
          .join("；")
      : "无写回请求";
  let detail = `<div class="state-register-detail" data-internal-selected="${cell.index}"><strong>x${cell.index} <small>${cell.alias}</small></strong><div><span>当前 ${scoreboard ? (cell.value ?? "—") : s(formatWord(cell.value, radix))}</span><span>上一采样 ${scoreboard ? (cell.previous ?? "—") : s(formatWord(cell.previous, radix))}</span></div><p>${cell.locked ? "x0 的读值固定为 0，写回不会修改它。" : s(pending)}</p></div>`;
  const ports = !scoreboard
    ? `<div class="state-read-ports">${model.ports.map((port) => `<div class="state-read-port"><b>${port.name}</b><span>${port.constant == null ? "—" : port.constant ? "常量选择" : `选择 x${port.index}`}</span><code>${formatWord(port.value, radix)}</code></div>`).join("")}</div>`
    : "";
  return `<div class="state-bank-heading"><strong>${scoreboard ? "32 位占用位图" : "32 × 32 bit 寄存器阵列"}</strong>${scoreboard ? "" : numberControls(radix)}</div><div class="state-cell-legend">${legend(model.id)}</div><div class="state-register-grid" role="group" aria-label="${scoreboard ? "32 个寄存器占用位" : "32 个通用寄存器"}">${cells}</div>${detail}${ports}<div class="state-note">${scoreboard ? "置位和清位在下一时钟沿更新位图；相关性检查使用 busy_after_clear。" : "R1 / R2 表示当前输出端的选择；读索引会保持，执行单元 valid 决定是否使用输出。数值来自采样，点击格子可查看详情。"}</div>`;
}
function csrBank(model, { radix = "hex", csrSelected = "mscratch" } = {}) {
  const d = model.data || {},
    selected =
      model.cells.find((c) => c.name === csrSelected) || model.cells[3];
  return `<div class="state-bank-heading"><strong>CSR 寄存器银行</strong>${numberControls(radix)}</div><div class="state-csr-grid">${model.cells.map((c) => `<button type="button" data-internal-csr="${c.name}" class="state-csr-cell${c.read ? " is-read1" : ""}${c.write ? " is-pending" : ""}${c.changed ? " is-changed" : ""}" aria-pressed="${c.name === selected.name}"><span>${c.name}<small>0x${c.address.toString(16)}</small></span><code>${formatWord(c.value, radix)}</code></button>`).join("")}</div><div class="state-register-detail"><strong>${selected.name}</strong><p>当前 ${formatWord(selected.value, radix)}${selected.write ? `；下一沿准备写入 ${formatWord(selected.pending, radix)}` : ""}</p></div><div class="state-cell-legend"><span class="read1">当前访问</span><span class="pending">待写入</span><span class="changed">本沿已更新</span></div><div class="state-note">mcycle / mcycleh 和 minstret / minstreth 分别表示 64 位计数器的低 / 高 32 位；mip 来自中断输入。只读 ID 和读零占位 CSR 未在此银行展开。</div>${svg(
    "CSR 读改写",
    box(8, 20, 185, 70, "读出旧值", d.validQ ? formatWord(d.readValue) : "—", {
      active: d.validQ === 1,
    }) +
      box(
        227,
        20,
        185,
        70,
        "准备写入值",
        d.writeFire ? formatWord(d.writeValue) : "—",
        { active: d.writeFire === 1 },
      ) +
      arrow(
        [
          [194, 55],
          [224, 55],
        ],
        d.writeFire === 1,
      ) +
      flag(20, 140, "valid_q", d.validQ) +
      flag(165, 140, "csr_wr", d.writeFire) +
      centered(210, 200, "寄存器在时钟沿更新，wb0 返回读到的旧值", 13),
  )}`;
}
export function renderInternalView(model, options = {}) {
  if (!model) return "";
  const body = ["regfile", "scoreboard"].includes(model.id)
    ? registerBank(model, options)
    : model.id === "csr"
      ? csrBank(model, options)
      : svg(model.title, internalGraphic(model));
  const decode =
    model.id === "dispatch"
      ? `<div class="state-instruction-fields">${[
          ["opcode", 6, 0],
          ["rd", 11, 7],
          ["funct3", 14, 12],
          ["rs1", 19, 15],
          ["rs2", 24, 20],
          ["funct7", 31, 25],
        ]
          .map(
            ([label, hi, lo]) =>
              `<div><span>${label} [${hi}:${lo}]</span><code>${model.frame?.instBits == null ? "—" : ((model.frame.instBits >>> lo) & (2 ** (hi - lo + 1) - 1)).toString(2).padStart(hi - lo + 1, "0")}</code></div>`,
          )
          .join(
            "",
          )}</div><p class="state-note">Dispatch 内含组合译码器 u_decode。inst_valid=0 时，这些位段是保持值。</p>`
      : "";
  const lsu =
    model.id === "lsu"
      ? `<div class="state-fsm-seek" role="group" aria-label="跳转到 LSU 状态">${["IDLE", "EXEC", "LOAD_WB"].map((name) => `<button type="button" data-internal-lsu-state="${name}"${model.observed ? "" : " disabled"}>跳至 ${name}</button>`).join("")}</div><p class="state-note">高亮表示当前状态，强调的边表示上一采样到当前采样的转移。跳转按钮定位实际轨迹中的状态，不改写状态机。</p>`
      : "";
  return `<div class="module-internal-view" data-internal-view="${model.id}" data-observed="${model.observed}" data-internal-cycle="${model.cycle ?? ""}">${model.observed ? "" : `<p class="state-unobserved">开始指令演示后，这里会显示逐周期的 RTL 状态。</p>`}${body}${decode}${lsu}${model.id === "dvu" ? '<p class="state-note">位图从左到右为 bit 31 → bit 0；实色格为 1，空格为 0，金色边框表示本沿变化。</p>' : ""}</div>`;
}

// Same state in the established symbol's local coordinates. Module outlines,
// ports, edited placement and signal endpoints stay in their original positions.
export function renderCompactInternals(model, { orientation = 0, standalone = false } = {}) {
  if (standalone) {
    return `<g class="arch-internal-glyph" data-internal-glyph="${model.id}" data-internal-cycle="${model.cycle}"><g>${internalGraphic(model)}</g></g>`;
  }
  const rects = {
    alu: model.architecture === "multi-cycle" ? [174, 100, 178, 131] : [181, 112, 158, 112],
    decode: [118, 111, 295, 154],
    ifu: [115, 103, 272, 150],
    dispatch: [112, 103, 239, 150],
    regfile: [113, 105, 295, 155],
    scoreboard: [113, 105, 295, 145],
    fault: orientation === 90 ? [160, 75, 199, 190] : [111, 105, 299, 150],
  };
  const [x, y, w, h] = rects[model.id] || [110, 104, 300, 149];
  const scale = Math.min(w / 420, h / 250),
    cx = x + (w - 420 * scale) / 2,
    cy = y + (h - 250 * scale) / 2;
  const titleY = model.id === "fault" && orientation === 90 ? 32
    : model.id === "alu" && model.architecture === "multi-cycle" ? 85 : 72;
  const stamp=model.diagramText ? "T"+model.cycle+" · "+model.diagramText("state")
    : (model.architecture === "multi-cycle" ? "T" : "C")+model.cycle+" · state";
  if (model.id === "decode") {
    const assembly = model.data.assembly;
    const large = Math.min(34, 330 / (.62 * assembly.length));
    return `<g class="arch-internal-glyph" data-internal-glyph="decode" data-internal-cycle="${model.cycle}">
      <g class="decode-overview-face">${centered(260, 122, model.title, 36, 'class="arch-module-title" font-weight="650"')}${centered(260, 192, assembly, large, 'class="instruction-asm" font-weight="700"')}</g>
      <g class="decode-detail-face">${centered(260, titleY, model.title, 27, 'class="arch-module-title" font-weight="650"')}${centered(260, titleY+21, stamp, 11, 'class="internal-cycle-stamp"')}<g transform="translate(${cx} ${cy}) scale(${scale})">${internalGraphic(model)}</g></g></g>`;
  }
  return `<g class="arch-internal-glyph" data-internal-glyph="${model.id}" data-internal-cycle="${model.cycle}">${centered(260, titleY, model.title, model.id === "dispatch" ? 24 : 27, 'font-weight="650" class="arch-module-title"')}${centered(260, titleY + 21, stamp, 11, 'class="internal-cycle-stamp"')}<g transform="translate(${cx} ${cy}) scale(${scale})">${internalGraphic(model)}</g></g>`;
}
