// What instruction r is doing in cycle k, shared by the timeline (cells) and
// the instruction list (status column).  Colours come from the stylesheet.

const UNIT_VARS = { alu: "--tl-alu", bru: "--tl-bru", mlu: "--tl-mdu", dvu: "--tl-mdu", lsu: "--tl-lsu", csr: "--tl-csr", trap: "--tl-bad" };
let PAL = null;

export function palette(force = false) {
  if (PAL && !force) return PAL;
  if (typeof getComputedStyle === "undefined") {
    // node (tools/check_frontend.mjs): glyphs matter, colours do not
    const unit = Object.fromEntries(Object.keys(UNIT_VARS).map(k => [k, k]));
    return (PAL = { surface: "", surface3: "", text: "", muted: "", line: "", bus: "", busSoft: "", accent: "bad", ok: "ok", warn: "warn",
                    ifu: "ifu", ifuWait: "ifu", head: "head", glyph: "", unit });
  }
  const cs = getComputedStyle(document.documentElement);
  const v = n => cs.getPropertyValue(n).trim();
  PAL = { surface: v("--surface"), surface3: v("--surface-3"), text: v("--text"), muted: v("--muted"), line: v("--line"),
          bus: v("--bus"), busSoft: v("--bus-soft"),
          accent: v("--tl-bad"), ok: v("--tl-dispatch"), warn: v("--tl-stall"), ifu: v("--tl-fetch"), ifuWait: v("--tl-ifu"),
          head: v("--tl-head"), glyph: v("--tl-glyph"),
          unit: Object.fromEntries(Object.entries(UNIT_VARS).map(([k, n]) => [k, v(n)])) };
  return PAL;
}

export function phase(r, k) {
  const P = palette();
  const uc = P.unit[r.unit] || P.muted;
  if (r.killed !== null && k === r.killed) return { g: "K", c: P.accent, label: "killed (wrong path)" };
  if (r.killed !== null && k > r.killed) return null;
  if (r.fetch !== null && k === r.fetch) return { g: "F", c: P.ifu, label: "fetch request" };
  if (r.fetch !== null && k > r.fetch && k < r.head) return { g: "·", c: P.ifuWait, label: k === r.data ? "response in IFU" : "waiting in IFU buffer" };
  if (k >= r.head && (r.dispatch === null || k < r.dispatch)) {
    if (r.stalls.includes(k)) return { g: "S", c: P.warn, label: "stalled at dispatch" };
    return { g: "H", c: P.head, label: "at dispatch" };
  }
  if (r.dispatch !== null && k === r.dispatch) {
    if (r.undef) return { g: "U", c: P.accent, label: "illegal instruction" };
    return { g: "D", c: P.ok, label: `dispatch → ${r.unit}` };
  }
  if (r.dispatch !== null && k > r.dispatch && (r.complete === null || k < r.complete))
    return { g: "E", c: uc, label: `executing in ${r.unit}` };
  if (r.complete !== null && k === r.complete) {
    if (r.fault) return { g: "T", c: P.accent, label: `fault: ${r.fault}` };
    if (r.sys === "ECALL" || r.sys === "EBREAK") return { g: "T", c: P.accent, label: r.sys };
    return { g: r.wb ? "W" : "C", c: uc, label: r.wb ? `writeback x${r.wb.addr}` : "complete" };
  }
  return null;
}

// Where the instruction stands relative to cycle k, for the list.
export function status(r, k) {
  if (r.killed !== null && k >= r.killed) return { text: "killed", cls: "bad", done: true };
  const future = (r.fetch !== null && k < r.fetch) || (r.fetch === null && k < r.head);
  if (future) return { text: r.killed !== null ? "wrong path" : "", cls: "future", done: false };
  if (r.complete !== null && k > r.complete) {
    if (r.fault) return { text: r.fault, cls: "bad", done: true };
    if (r.sys === "ECALL" || r.sys === "EBREAK") return { text: r.sys.toLowerCase(), cls: "bad", done: true };
    return { text: r.wb ? `x${r.wb.addr}=${r.wb.data.replace(/^0+(?=.)/, "")}` : "done", cls: "done", done: true };
  }
  const p = phase(r, k);
  if (!p) return { text: "", cls: "future", done: false };
  const short = { F: "fetch", "·": "in IFU", H: "at dispatch", S: "stall", D: "dispatch→" + (r.unit || ""),
                  U: "illegal", E: "exec " + (r.unit || ""), T: r.fault || (r.sys || "").toLowerCase(),
                  C: "done", W: r.wb ? `wb x${r.wb.addr}` : "done", K: "killed" }[p.g] || p.label;
  return { text: short, cls: "live", done: false, colour: p.c, glyph: p.g };
}
