// Direction of a drawn bundle, derived from RTL port direction only.
//
// A bundle is a pair of real instances. Every signal record already carries the
// driving instance (`from`) and the receiving instance (`to`) plus the edge it
// came from. A handshake adds the reverse ready leg. Nothing here looks at the
// canvas position, so a wire that is drawn right-to-left or takes a detour can
// never flip its declared direction.
//
// Resulting kinds:
//   oneway   only one side carries real (non-via) signals
//   both     both sides carry real signals (request + response / valid + ready)
//   unknown  no real signal direction (only expression dependencies / collapsed)
//   self     both endpoints are the same visible module (a loop)
const RANK = { data: 6, valid: 5, writeback: 4, response: 3, control: 2, feedback: 1, ready: 0 };

export const ENDPOINT_MAX = 12;
export const endLabel = id => {
  const leaf = String(id || "").split(".").at(-1).replace(/^[ug]_/, "").replace(/_/g, " ").toUpperCase();
  return leaf.length > ENDPOINT_MAX ? `${leaf.slice(0, ENDPOINT_MAX - 1)}…` : leaf;
};

const bitWidth = record => Number(record.width) || 0;
const dominant = records => {
  let best = null, bestScore = -1;
  for (const record of records) {
    const score = (RANK[record.kind] ?? -1) * 1e6 + bitWidth(record);
    if (score > bestScore) { best = record; bestScore = score; }
  }
  return best?.kind || null;
};

/**
 * Build one direction profile from the records that are actually drawn on a
 * bundle part. `graph.vis()` maps a real instance path to the visible card.
 */
export function directionProfile(records, d, graph) {
  const forward = [], backward = [], unknown = [];
  let via = 0;
  for (const record of records || []) {
    if (record.via?.length) { via += 1; continue; }
    const from = graph.vis(record.from), to = graph.vis(record.to);
    if (d.a === d.b) { (from === d.a && to === d.b ? forward : backward).push(record); continue; }
    if (from === d.a && to === d.b) forward.push(record);
    else if (from === d.b && to === d.a) backward.push(record);
    else unknown.push(record);
  }
  // A handshake is one interface: valid drives one way, ready drives back.
  // The ready leg lives on the *opposite* edge, whose handshake list is empty,
  // so collect the interface from both edges first, then locate its valid and
  // ready records by net.
  const pool = [];
  for (const link of d.links || []) for (const edge of link.edges || []) {
    for (const handshake of edge.handshakes || []) pool.push(handshake);
  }
  for (const record of [...forward, ...backward]) {
    for (const handshake of record.edge?.handshakes || []) pool.push(handshake);
  }
  const handshakes = new Map();
  const seen = new Set();
  for (const h of pool) {
    if (seen.has(h.name)) continue;
    seen.add(h.name);
    const validRecord = [...forward, ...backward].find(record => record.src_net === h.valid);
    const readyRecord = h.ready === null || h.ready === undefined ? null
      : [...forward, ...backward].find(record => record.src_net === h.ready);
    handshakes.set(h.name, {
      name: h.name,
      valid: validRecord ? (forward.includes(validRecord) ? "fwd" : "back") : null,
      ready: readyRecord ? (forward.includes(readyRecord) ? "fwd" : "back") : null,
      readyNet: h.ready !== null && h.ready !== undefined,
    });
  }
  const hs = [...handshakes.values()];
  const both = forward.length > 0 && backward.length > 0;
  const kind = d.a === d.b ? "self" : both ? (hs.some(h => h.valid && h.ready) ? "handshake" : "both")
    : forward.length ? "oneway" : backward.length ? "oneway" : "unknown";
  const dir = both ? null : forward.length ? "fwd" : backward.length ? "back" : null;
  const forwardBits = forward.reduce((sum, record) => sum + bitWidth(record), 0);
  const backwardBits = backward.reduce((sum, record) => sum + bitWidth(record), 0);
  return {
    kind, dir, forward, backward, unknown, via, handshakes: hs,
    forwardBits, backwardBits,
    forwardKind: dominant(forward), backwardKind: dominant(backward),
    primary: dir,
  };
}

/** Human-readable one-line direction for captions and tooltips. */
export function directionText(profile, d) {
  const a = endLabel(d.a), b = endLabel(d.b);
  if (profile.kind === "unknown") return "Direction unknown";
  if (profile.kind === "self") return `${a} ↻`;
  if (profile.kind === "oneway") {
    return profile.dir === "fwd" ? `${a} → ${b}` : `${b} → ${a}`;
  }
  return `${a} ⇄ ${b}`;
}

/** Longer explanation for the hover tooltip / inspector. */
export function directionDetail(profile, d) {
  const a = endLabel(d.a), b = endLabel(d.b);
  if (profile.kind === "unknown") {
    return profile.via
      ? "Direction unknown: only via expression dependencies, no directional RTL port."
      : "Direction unknown: no port record to determine direction.";
  }
  if (profile.kind === "self") return "Self loop; direction follows port connections.";
  const parts = [];
  if (profile.forward.length) parts.push(`${a} → ${b}: ${profile.forward.length} signals / ${profile.forwardBits} bits`);
  if (profile.backward.length) parts.push(`${b} → ${a}: ${profile.backward.length} signals / ${profile.backwardBits} bits`);
  for (const h of profile.handshakes) {
    if (!h.valid) continue;
    const validDir = h.valid === "fwd" ? `${a} → ${b}` : `${b} → ${a}`;
    const ready = h.ready ? (h.ready === "fwd" ? `${a} → ${b}` : `${b} → ${a}`) : "no ready (one-way)";
    parts.push(`handshake ${h.name}: valid ${validDir} · ready ${ready}`);
  }
  return parts.join("; ");
}

/**
 * Midpoint and angle of the longest segment, used for the flow glyph.
 * The angle is the drawing tangent; the caller flips it for a backward-only
 * bundle. It never decides which way the data flows.
 */
export function directionAnchor(points) {
  const segments = [];
  for (let index = 1; index < (points || []).length; index += 1) {
    const a = points[index - 1], b = points[index];
    const length = Math.abs(b.x - a.x) + Math.abs(b.y - a.y);
    if (length > 0) segments.push({ a, b, length });
  }
  const horizontal = segments.filter(segment => segment.a.y === segment.b.y).sort((a, b) => b.length - a.length);
  const segment = horizontal[0] || segments.sort((a, b) => b.length - a.length)[0];
  if (!segment) {
    const point = (points || [])[0] || { x: 0, y: 0 };
    return { x: point.x, y: point.y, angle: 0 };
  }
  const x = (segment.a.x + segment.b.x) / 2, y = (segment.a.y + segment.b.y) / 2;
  const angle = Math.atan2(segment.b.y - segment.a.y, segment.b.x - segment.a.x) * 180 / Math.PI;
  return { x, y, angle };
}
