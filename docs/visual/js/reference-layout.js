// Reuse the reviewed architecture drawing as geometry, never as connectivity.
// Every route below is requested by a signal record extracted from RTL.
import { architectureNodes, relationships, architectureSize, revision, architectureStages, architectureFunctionalAreas, architectureRegions } from "../../../interactive/proto-core-visual-lab/architecture-model.js";
import { createLayoutModel } from "../../../interactive/proto-core-visual-lab/architecture-edit-model.js";
import { fanoutRoute, commandFanoutGeometry } from "../../../interactive/proto-core-visual-lab/architecture-fanout.js";
import { specimenFor, boundaryPoint, geometryFor } from "./symbols.js";
import { simplify, crosses, routeOrthogonal, parallelGuide } from "./routing.js";
export { parallelGuide, routeOnGuide } from "./routing.js";
import { writebacks, isWritebackRecord, writebackGeometry } from "./writeback.js";
import { compareSignalFields } from "./signal-layout.js";
import { bundleKey } from "./wiring-model.js";

const editor = createLayoutModel({ nodes: structuredClone(architectureNodes), relationships: structuredClone(relationships), size: architectureSize, revision });
const relations = new Map(relationships.map(r => [r.id, r]));
const units = ["alu", "bru", "mlu", "dvu", "csr", "lsu"];
const aliases = { fault_ctrl: "fault", ibus_to_axi: "ipath", dbus_to_axi: "dpath", icache: "ipath", dcache: "dpath" };
const xy = p => ({ x: p[0], y: p[1] });

export function architectureId(node, model) {
  if (writebacks[node?.id]) return node.id;
  if (!node) return null;
  const id = specimenFor(node, model)?.id;
  return aliases[id] || id || (node.external ? "axi_port" : null);
}

export function architectureDocument(file) {
  const geometry = file ? editor.decode(file) : structuredClone(editor.defaults);
  return editor.encode(geometry);
}

function trunkDocument(layout, id, body) {
  let before = editor.decode(layout.reference);
  if (body) {
    const owner = id === "cmd-trunk" ? "dispatch" : "regfile", old = before.nodes[owner].body;
    before = editor.moveNode(before, owner, body.x - old.x, body.y - old.y, body.w / old.w);
    const current = before.nodes[owner].body;
    if (Math.abs(current.x - body.x) > .1 || Math.abs(current.y - body.y) > .1 || Math.abs(current.w - body.w) > .1) throw new Error("共享主干的模块须位于参考布局画布内。可调整普通线束继续布线。");
  }
  return before;
}

function saveTrunkDocument(layout, id, document) {
  const encoded = editor.encode(document);
  try { editor.decode(encoded); } catch { throw new Error("共享主干须保持在参考布局画布内，请缩小移动距离。"); }
  layout.reference = encoded;
  const wiring = layout.wiring ||= { routes: {}, ports: {} };
  wiring.trunks = [...new Set([...(wiring.trunks || []), id])];
}

// The original editor propagates shared-trunk movement to connected branch taps.
export function editReferenceSegment(layout, id, segment, amount, body) {
  const before = trunkDocument(layout, id, body);
  saveTrunkDocument(layout, id, editor.moveSegment(before, id, "default", 0, segment, amount));
}

export function editReferencePort(layout, id, body, target) {
  const before = trunkDocument(layout, id, body);
  saveTrunkDocument(layout, id, editor.moveEndpoint(before, id, "default", 0, 0, [target.x, target.y]));
}

// Same-origin browser storage contains the user's latest manual edits. Reading
// this does not write, migrate or remove anything in the architecture editor.
export function savedArchitectureLayout(storage) {
  const keys = [5, 4, 3, 2].map(v => `proto-core-layout-v${v}-${revision}-${architectureSize.width}x${architectureSize.height}`);
  keys.push(`proto-core-layout-v1-${revision}-6800x3450`);
  for (const key of keys) {
    try {
      const value = storage.getItem(key);
      if (value) return architectureDocument(JSON.parse(value));
    } catch { /* A bad legacy entry must not hide the next valid one. */ }
  }
  return null;
}

export function referenceRegions(scope) {
  // Only real pipeline stages are numbered. CONTROL is a cross-stage
  // functional plane, and wb0 / wb1 are EX completion logic, so neither is a
  // region in the RTL-structure camera.
  return [
    ...architectureStages
      .filter(s => s.kind === "stage")
      .map(s => ({
        x: s.x,
        y: s.y,
        w: s.w,
        h: s.h,
        label: `${s.title} · ${s.label}`,
        stage: s.id,
        order: s.order,
        color: s.color,
        meta: s.meta,
        kind: "stage",
      })),
    ...architectureFunctionalAreas.map(area => ({
      x: area.x,
      y: area.y,
      w: area.w,
      h: area.h,
      label: `${area.title} · ${area.label}`,
      area: area.id,
      meta: area.meta,
      color: area.color,
      kind: "function",
    })),
    ...(scope === "all"
      ? architectureRegions
          .filter(r => r.id === "memory")
          .map(r => ({ x: r.x, y: r.y, w: r.w, h: r.h, label: "MEMORY · TCM / AXI", kind: "memory" }))
      : []),
  ];
}

function relation(layout, id) {
  const geometry = layout.reference?.geometry.routes[id], semantic = relations.get(id);
  if (!geometry || !semantic) return null;
  return { ...semantic, paths: geometry.defaultPaths || geometry.paths, label: geometry.label || semantic.label };
}

function joinThroughBox(first, box, last) {
  const a = first.at(-1), b = last[0];
  // The helper is explicitly core.v combination logic, not an RTL instance.
  const center = box.body.y + box.body.h / 2;
  return [...first, [a[0], center], [b[0], center], ...last];
}

// Return a route in the record's true source -> destination direction.
export function referenceGuide(record, model, layout) {
  if (!layout.reference) return null;
  if (record.logicalWriteback) {
    const id = record.logicalWriteback;
    const unit = record.from.split(".").at(-1).replace(/^u_/, "");
    const key = record.writebackLeg === "output" ? `${id}-rf` : id === "wb1" ? "lsu-wb1" : `wb-${unit}`;
    const route = relation(layout, key);
    return route && { key, layer: "writeback", points: route.paths[0].map(xy) };
  }
  const from = architectureId(model.nodeById.get(record.from), model), to = architectureId(model.nodeById.get(record.to), model);
  const pair = (...ids) => ids.includes(from) && ids.includes(to) && from !== to;
  const guide = (id, source, index = 0, extra = {}) => {
    const r = relation(layout, id);
    if (!r?.paths[index]) return null;
    const points = structuredClone(r.paths[index]);
    return { key: id, layer: r.layer, points: (source === from ? points : points.reverse()).map(xy), ...extra };
  };
  const commandUnit = from === "dispatch" && units.includes(to) ? to : to === "dispatch" && units.includes(from) && record.src_port === "lsu_ready" ? from : null;
  if (commandUnit && (!record.via.length || record.from.includes("u_dispatch"))) {
    const branch = relation(layout, `cmd-${commandUnit}`), trunk = relation(layout, "cmd-trunk");
    const prefix = fanoutRoute(trunk, branch.paths[0][0]);
    const points = [...prefix, ...branch.paths[0].slice(1)];
    return { key: branch.id, layer: "instruction", trunk: trunk.id, branch: branch.paths[0].map(xy), prefix: prefix.map(xy),
      points: (from === "dispatch" ? points : points.reverse()).map(xy) };
  }
  if (from === "regfile" && units.includes(to) && /^rf_rs[12]_data$/.test(record.src_port)) {
    const branch = relation(layout, `operand-${to}`), trunk = relation(layout, "operand-trunk");
    const prefix = fanoutRoute(trunk, branch.paths[0][0]);
    return { key: branch.id, layer: "operand", trunk: trunk.id, branch: branch.paths[0].map(xy), prefix: prefix.map(xy), points: [...prefix, ...branch.paths[0].slice(1)].map(xy) };
  }
  if (isWritebackRecord("wb0", record) || isWritebackRecord("wb1", record)) {
    const which = record.dst_port.startsWith("wb1") ? "wb1" : "wb0";
    const first = relation(layout, which === "wb1" ? "lsu-wb1" : `wb-${from}`), last = relation(layout, `${which}-rf`);
    return { key: `${which}-${from}-rf`, layer: "writeback", points: joinThroughBox(first.paths[0], layout.reference.geometry.nodes[which], last.paths[0]).map(xy) };
  }
  if (to === "dispatch" && record.via.length && ["bru", "mlu", "dvu", "csr", "lsu", "fault"].includes(from)) {
    const gate = relation(layout, "gating"), index = { bru: 1, mlu: 2, dvu: 3, csr: 4, lsu: 5, fault: 7 }[from];
    const branch = gate.paths[index];
    const entry = from === "fault" ? branch : [...branch, ...fanoutRoute({ id: "gating", paths: [[...gate.paths[6]].reverse(), ...gate.paths.slice(1, 6)] }, branch.at(-1)).reverse().slice(1)];
    return { key: `gating-${from}`, layer: "feedback", points: joinThroughBox(entry, layout.reference.geometry.nodes.gates, gate.paths[0]).map(xy) };
  }
  for (const [a, b, id] of [
    ["ifu", "dispatch", "inst"], ["dispatch", "scoreboard", "score"], ["dispatch", "regfile", "rf-select"],
    ["ifu", "fault", "ifu-fault"], ["dispatch", "fault", "decode-fault"], ["scoreboard", "fault", "drain"],
    ["bru", "fault", "fault-bru"], ["csr", "fault", "fault-csr"], ["lsu", "fault", "fault-lsu"],
    ["ifu", "ibus_router", "ibus"], ["lsu", "dbus_router", "dbus"],
    ["ibus_router", "itcm_arbiter", "i-itcm"], ["dbus_router", "itcm_arbiter", "d-itcm"],
    ["itcm_arbiter", "itcm", "itcm-cmd"], ["dbus_router", "dtcm", "dtcm"],
    ["ibus_router", "ipath", "i-external"], ["dbus_router", "dpath", "d-external"],
    ["ipath", "axi_arbiter", "i-axi"], ["dpath", "axi_arbiter", "d-axi"], ["axi_arbiter", "axi_port", "axi"],
    ["dispatch", "ipath", "fence-i"],
  ]) if (pair(a, b)) return guide(id, a);
  if (from === "itcm" && ["ibus_router", "dbus_router"].includes(to)) return guide("itcm-rsp", "itcm", to === "ibus_router" ? 0 : 1, { key: `itcm-rsp-${to}` });
  if (["bru", "csr"].includes(from) && to === "ifu") return guide("redirect", from, from === "bru" ? 0 : 1, { key: `redirect-${from}` });
  // Additional parent-expression dependencies remain in a separate layer.
  // They never silently borrow a direct bus just because its modules match.
  return null;
}

export function visibleRecord(record, model, layout, showVia) {
  if (record.logicalWriteback) return true;
  if (!record.via.length || showVia) return true;
  if (!layout.reference) return false;
  const from = architectureId(model.nodeById.get(record.from), model), to = architectureId(model.nodeById.get(record.to), model);
  // Keep the architecture's result and redirect paths visible. Conditions
  // controlling a mux remain optional dependencies, not extra data wires.
  if (units.includes(from) && to === "regfile") return /^(wb_(valid|addr|data))$/.test(record.src_port) && record.dst_port === record.src_port.replace("wb_", "wb0_");
  if (["bru", "csr"].includes(from) && to === "ifu") return /redirect_(pc|valid)$/.test(record.src_port) && record.dst_port === record.src_port.replace(/^csr_/, "");
  return false;
}

export function guideAnchor(point, neighbor, id, model, layout, geometry, sideHint) {
  const ref = layout.reference.geometry.nodes[writebacks[id] ? id : architectureId(model.nodeById.get(id), model)]?.body;
  if (!ref) return null;
  const dx = neighbor.x - point.x, dy = neighbor.y - point.y;
  const side = sideHint || (Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? "right" : "left") : (dy > 0 ? "bottom" : "top"));
  const fraction = (side === "left" || side === "right") ? (point.y - ref.y) / ref.h : (point.x - ref.x) / ref.w;
  return { ...boundaryPoint(geometry, side, fraction), fraction,
    name: `${side}:${Math.round(fraction * 1000)}`, side };
}

// The hand-drawn polyline of one bundle, in source -> target order. The plan
// is measured on the compact document: the dynamic copy is stretched zone by
// zone, so a fraction read from it moves a port whenever another bank opens.
export function savedRoute(record, guide, layout) {
  const saved = !guide?.trunk && guide?.key && record.linkId && layout?.wiring?.routes?.[bundleKey(record.linkId, guide.key)];
  if (!saved?.points || saved.points.length < 2) return null;
  const points = saved.points.map(p => ({ x: p.x, y: p.y }));
  const centre = id => { const box = layout?.[id]; return box && Number.isFinite(box.x) ? { x: box.x + (box.w || 0) / 2, y: box.y + (box.h || 0) / 2 } : null; };
  const from = centre(record.from), to = centre(record.to);
  if (from && to) {
    const reach = point => Math.hypot(point.x - from.x, point.y - from.y) - Math.hypot(point.x - to.x, point.y - to.y);
    if (reach(points[0]) > 0) points.reverse();
  }
  return points;
}

// The free channel a ribbon crosses, measured from one run out to the nearest
// module on either side. A fan wider than that channel puts its outer lanes
// through the neighbouring boxes, so the pitch is capped by it. Empty canvas
// counts as open space: without that a corridor hugging the drawing edge had
// no measured channel at all and every ribbon sharing it was laid on one line.
const OPEN = 240;
function runCorridor(points, boxes, owners, index) {
  const a = points[index - 1], b = points[index], horizontal = a.y === b.y;
  const lo = Math.min(horizontal ? a.x : a.y, horizontal ? b.x : b.y);
  const hi = Math.max(horizontal ? a.x : a.y, horizontal ? b.x : b.y);
  let before = Infinity, after = Infinity;
  for (const box of boxes) {
    // The modules on the ribbon's own ends bound its channel too: a fan that
    // grows past the module it enters is drawn on top of it. A box the run
    // starts inside contributes nothing either way, so no owner test is needed.
    if (horizontal) {
      if (box.x + box.w <= lo + 1 || box.x >= hi - 1) continue;
      if (box.y + box.h <= a.y + 1) before = Math.min(before, a.y - box.y - box.h);
      if (box.y >= a.y - 1) after = Math.min(after, box.y - a.y);
    } else {
      if (box.y + box.h <= lo + 1 || box.y >= hi - 1) continue;
      if (box.x + box.w <= a.x + 1) before = Math.min(before, a.x - box.x - box.w);
      if (box.x >= a.x - 1) after = Math.min(after, box.x - a.x);
    }
  }
  before = Math.min(before, OPEN);
  after = Math.min(after, OPEN);
  const position = horizontal ? a.y : a.x;
  return { index, horizontal, position, low: position - before, high: position + after,
    extent: [lo, hi], free: before + after };
}

function ribbonCorridor(points, boxes, owners) {
  let index = 0, longest = -1;
  for (let i = 1; i < points.length; i++) {
    const length = Math.abs(points[i].x - points[i - 1].x) + Math.abs(points[i].y - points[i - 1].y);
    if (length > longest) { longest = length; index = i; }
  }
  return longest > 0 ? runCorridor(points, boxes, owners, index) : null;
}

// A ribbon can be squeezed in more than one place: the fault fans share both
// the long horizontal run below their modules and the vertical approach into
// Fault Ctrl. Measuring only the longest run left the second crossing packed.
function ribbonCorridors(points, boxes, owners) {
  const runs = [];
  for (let i = 1; i < points.length; i++) {
    const length = Math.abs(points[i].x - points[i - 1].x) + Math.abs(points[i].y - points[i - 1].y);
    if (length < 120) continue;
    runs.push({ ...runCorridor(points, boxes, owners, i), length });
  }
  return runs.sort((a, b) => b.length - a.length).slice(0, 3);
}

// Move a whole ribbon without bending it: horizontal runs slide by dy and
// vertical runs by dx, so every authored corner keeps its shape and the fan
// follows. Shifting one run instead (a Z) tilted every lane across the one
// next to it.
export function offsetRuns(points, dx, dy) {
  if (!dx && !dy) return points;
  const segments = points.slice(1).map((b, i) => {
    const a = points[i], horizontal = a.y === b.y;
    const t = horizontal ? { x: 0, y: dy } : { x: dx, y: 0 };
    return { a: { x: a.x + t.x, y: a.y + t.y }, b: { x: b.x + t.x, y: b.y + t.y }, vertical: !horizontal };
  });
  const out = [segments[0].a];
  for (let i = 1; i < segments.length; i++) {
    const a = segments[i - 1], b = segments[i];
    if (a.vertical !== b.vertical) out.push({ x: a.vertical ? a.b.x : b.a.x, y: a.vertical ? b.a.y : a.b.y });
    else out.push(a.b, b.a);
  }
  return simplify([...out, segments.at(-1).b]);
}

// One corridor usually carries several expanded bundles. Each fan keeps the
// line it was drawn on and is pushed aside only where it would collide with
// another fan, so two ribbons can never be laid on the same line. When even
// that does not fit, the pitches are scaled down together, never below the
// readable floor.
function stackCorridors(groups) {
  const entries = [];
  for (const group of groups) for (const corridor of group.corridors) {
    entries.push({ group, corridor, half: (group.n - 1) * group.pitch / 2 });
  }
  if (!entries.length) return;
  const overlaps = (a, b) => Math.min(a[1], b[1]) > Math.max(a[0], b[0]);
  const clusters = [];
  for (const entry of entries) {
    const c = entry.corridor;
    const cluster = clusters.find(item => item.horizontal === c.horizontal && overlaps(item.extent, c.extent) &&
      Math.abs(item.low - c.low) < 80 && Math.abs(item.high - c.high) < 80);
    if (cluster) {
      if (cluster.items.some(other => other.group === entry.group)) continue;
      cluster.items.push(entry);
      cluster.extent = [Math.min(cluster.extent[0], c.extent[0]), Math.max(cluster.extent[1], c.extent[1])];
      cluster.low = Math.max(cluster.low, c.low);
      cluster.high = Math.min(cluster.high, c.high);
    } else clusters.push({ horizontal: c.horizontal, extent: [...c.extent], low: c.low, high: c.high, items: [entry] });
  }
  const GAP = 10, EDGE = 10;
  for (const cluster of clusters) {
    if (!cluster.items.length || cluster.high - cluster.low < 40) continue;
    const items = cluster.items.sort((a, b) => a.corridor.position - b.corridor.position);
    const room = cluster.high - cluster.low - EDGE * 2;
    const needed = items.reduce((sum, item) => sum + item.half * 2, 0) + GAP * (items.length - 1);
    if (needed > room && room > 0) {
      const scale = Math.max(12 / 32, room / needed);
      for (const item of items) {
        // The readable floor wins; the band must then match the pitch that is
        // really emitted, or the clamp below sizes the fan for a pitch nobody
        // draws and the outer lanes still land on the neighbour.
        item.group.pitch = Math.max(12, item.group.pitch * scale);
        item.half = (item.group.n - 1) * item.group.pitch / 2;
      }
    }
    let cursor = -Infinity;
    const bands = items.map(item => {
      const lo = Math.max(item.corridor.position - item.half, cursor + GAP);
      cursor = lo + item.half * 2;
      return { item, lo };
    });
    // Keep the bands inside the channel. A single fan that was drawn close to
    // one side of its channel (the CSR → Fault Ctrl lead leaves only 47px before
    // LSU) is moved to the middle instead of growing into the neighbouring box.
    const low = cluster.low + EDGE, high = cluster.high - EDGE;
    const top = bands.at(-1).lo + bands.at(-1).item.half * 2;
    let shift = 0;
    if (top > high) shift = Math.max(high - top, low - bands[0].lo);
    else if (bands[0].lo < low) shift = Math.min(low - bands[0].lo, high - top);
    if (shift) for (const band of bands) band.lo += shift;
    for (const band of bands) {
      const group = band.item.group, c = band.item.corridor;
      const wanted = band.lo + band.item.half - c.position;
      group.band ||= { dx: 0, dy: 0 };
      // A scan across the channel is an x move for a vertical run and a y move
      // for a horizontal one. Translating the ribbon keeps its corners.
      if (c.horizontal) group.band.dy += wanted;
      else group.band.dx += wanted;
    }
  }
}

// Precompute the existing fanout algorithms using the *actual* RTL fields.
// Detailed command wires peel off at their target; operands are two shared nets.
export function referenceDetails(model, layout, records, geometries, expanded = null, base = null) {
  const result = new Map();
  if (!layout.reference) return result;
  const geometry = geometries || new Map([
    ...model.nodes.map(node => [node.id, geometryFor(node, model, layout[node.id])]),
    ...Object.keys(writebacks).map(id => [id, writebackGeometry(id, layout)]),
  ]);
  // Everything below is measured on the compact document; the lane geometry
  // itself comes from the line the canvas really draws (see symbol-graph).
  const plan = base || layout;
  const position = id => writebacks[id] ? plan.reference.geometry.nodes[id].body : plan[id];
  const body = id => ({ id, ...position(id), w: geometry.get(id).width, h: geometry.get(id).height });
  const boxes = [...geometry.keys()].filter(id => geometry.get(id) && position(id)).map(body), automatic = new Map();
  const automaticGuide = record => {
    const key = [record.from, record.to].sort().join("|");
    if (!automatic.has(key)) {
      const endpoint = (id, other) => {
        const a = body(id), b = body(other), dx = b.x + b.w / 2 - a.x - a.w / 2, dy = b.y + b.h / 2 - a.y - a.h / 2;
        const side = Math.abs(dx) / a.w >= Math.abs(dy) / a.h ? dx >= 0 ? "right" : "left" : dy >= 0 ? "bottom" : "top";
        const local = boundaryPoint(geometry.get(id), side, .5);
        return { ...local, x: a.x + local.x, y: a.y + local.y, owner: id };
      };
      const a = endpoint(record.from, record.to), b = endpoint(record.to, record.from);
      automatic.set(key, { from: record.from, points: routeOrthogonal(a, b, boxes).points, sourceSide: a.side, targetSide: b.side });
    }
    const guide = automatic.get(key), reverse = guide.from !== record.from;
    return { key: "automatic", automatic: true, points: reverse ? [...guide.points].reverse() : guide.points,
      sourceSide: reverse ? guide.targetSide : guide.sourceSide, targetSide: reverse ? guide.sourceSide : guide.targetSide };
  };
  const groups = new Map();
  // One guide per record for the whole pass. It is also the value the canvas
  // re-uses for its own grouping and pin fallback, so a transition resolves a
  // record's route once instead of once per consumer (which was three times:
  // the fan plan, the command/operand split, and the drawing pass).
  const guides = new Map();
  for (const record of records) {
    // The plan is measured on the reference document. The dynamic copy is
    // stretched zone by zone, so planning on it moved a pin whenever an
    // unrelated bank opened: the two Fault Ctrl ports slid onto each other.
    // The band below is applied to the line the canvas really draws.
    const reference = referenceGuide(record, model, plan) || automaticGuide(record);
    // Only an authored guide is a drawn route. An "automatic" entry is a
    // router fallback used to plan the fan; handing it to the canvas as a
    // guide would replace the orthogonal detour that a guide-less bundle has
    // always been drawn with.
    guides.set(record.key, reference.automatic ? null : reference);
    // A hand-adjusted bundle route is the line the canvas draws: plan the fan
    // on it, not on the guide it replaced.
    const sketch = savedRoute(record, reference, plan);
    const guide = sketch ? { ...reference, points: sketch } : reference;
    const pair = [record.from, record.to].sort().join("|");
    // One physical ribbon per module pair and guide. Forward traffic and the
    // reverse ready/response fields share that ribbon: sorting the whole set
    // once and mirroring reverse fields keeps both endpoint banks in the same
    // order. Putting directions into separate offset groups is what made the
    // U-turns cross themselves (AXI, Fault Ctrl, CSR IRQ).
    // Primary fields and optional parent-expression dependencies of one module
    // pair share one physical ribbon. Giving the dependencies their own group
    // drew a second copy of the same polyline: the LSU fault fan was a 5-lane
    // ribbon on top of a 2-lane ribbon, which is exactly the "still bundled"
    // look. Visibility stays a per-record property (it only hides a lane).
    const key = `${pair}:${guide.key}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ record, guide });
  }
  // A shared physical lane has one orientation, even when ready/response flows
  // backwards. Both endpoint banks use this same order and the same offsets.
  const pending = [];
  for (const [key, list] of groups) {
    list.sort((a, b) => compareSignalFields(a.record, b.record));
    const first = list.find(item => item.record.kind === "valid") || list[0];
    const n = list.length;
    // A two-point guide is drawn exactly as authored: the modules on its ends
    // own the anchors, so measuring it needs no synthetic elbow. Replacing it
    // with the automatic router's detour moved the authored line (the writeback
    // legs left their units' bottom edge) and broke it into a Z.
    let base = simplify(first.guide.points);
    const sideAt = (id, point, neighbor) => guideAnchor(point, neighbor, id, model, layout, geometry.get(id))?.side;
    const sourceSide = first.guide.sourceSide || sideAt(first.record.from, base[0], base[1]);
    const targetSide = first.guide.targetSide || sideAt(first.record.to, base.at(-1), base.at(-2));
    const span = (id, side) => ["left", "right"].includes(side) ? geometry.get(id).height : geometry.get(id).width;
    const fitSpan = Math.min(span(first.record.from, sourceSide), span(first.record.to, targetSide)) * .8 / Math.max(1, n - 1);
    const owners = [first.record.from, first.record.to];
    const lead = Math.min(Math.hypot(base[1].x - base[0].x, base[1].y - base[0].y),
      Math.hypot(base.at(-1).x - base.at(-2).x, base.at(-1).y - base.at(-2).y));
    // The authored leads were tuned for the wide canvas. On the compact one a
    // short lead pinched whole ribbons into a 6-8px comb, and a run hugging the
    // module it just left pushed the outer lanes onto the next box. Take the
    // pitch from the free channel the run crosses, never below a readable size.
    const corridor = n > 1 ? ribbonCorridor(base, boxes, owners) : null;
    const fitCorridor = corridor ? (corridor.free - 30) / Math.max(1, n - 1) : Infinity;
    const fitLead = lead * 1.5 / Math.max(1, n - 1);
    const pitch = Math.max(Math.min(11, fitSpan), Math.min(32, fitSpan, fitLead, fitCorridor));
    const ribbon = (n - 1) * pitch / 2 + 12;
    // Repair a whole ribbon together. Per-wire fallback would give one field
    // a different corridor and cut it through its neighbours.
    if (!first.guide.trunk && boxes.some(box => !owners.includes(box.id) && crosses(base, box, ribbon))) {
      const inflated = boxes.map(box => owners.includes(box.id) ? box :
        { ...box, x: box.x - ribbon, y: box.y - ribbon, w: box.w + ribbon * 2, h: box.h + ribbon * 2 });
      const repaired = routeOrthogonal({ ...base[0], side: sourceSide, owner: first.record.from },
        { ...base.at(-1), side: targetSide, owner: first.record.to }, inflated, { clearance: ribbon + 32 });
      if (!repaired.blocked) base = repaired.points;
    }
    // Only an expanded ribbon reserves a band. A collapsed bundle is one line,
    // so letting it claim corridor space squeezed the ribbons the user did
    // expand down to the floor.
    const open = !expanded || expanded.has(first.record.linkId);
    pending.push({ key, list, first, base, sourceSide, targetSide, n, pitch, corridors: n > 1 && open ? ribbonCorridors(base, boxes, owners) : [] });
  }
  stackCorridors(pending);
  for (const { key, list, first, base, sourceSide, targetSide, n, pitch, band } of pending) {
    const banded = offsetRuns(base, band?.dx || 0, band?.dy || 0);
    list.forEach(({ record, guide }, index) => {
      const offset = (index - (n - 1) / 2) * pitch, reverse = record.from !== first.record.from;
      const points = parallelGuide(banded, offset);
      result.set(record.key, { points: reverse ? [...points].reverse() : points, key: guide.key, route: banded,
        band: band || { dx: 0, dy: 0 },
        laneGroup: key, laneIndex: index - (n - 1) / 2, laneOffset: reverse ? -offset : offset,
        pitch, groupSize: n, fitted: true, guide: guides.get(record.key),
        sourceSide: reverse ? targetSide : sourceSide, targetSide: reverse ? sourceSide : targetSide,
        ...(guide.automatic ? { automatic: true } : {}) });
    });
  }
  // The command/operand split only needs the guide key, which the loop above
  // already resolved. Re-resolving it per unit and per record was the single
  // largest cost of a spacing change (~1800 extra route lookups per render).
  const commands = [], operands = [];
  for (const unit of units) {
    const command = records.filter(r => guides.get(r.key)?.key === `cmd-${unit}` && !r.via.length);
    if (command.length) commands.push({ ...relation(layout, `cmd-${unit}`), fields: command.sort(compareSignalFields).map(r => ({ name: r.key, record: r })) });
    const operand = records.filter(r => guides.get(r.key)?.key === `operand-${unit}`);
    if (operand.length) operands.push({ ...relation(layout, `operand-${unit}`), fields: operand.map(r => ({ name: r.src_port, record: r })) });
  }
  const source = layout.reference.geometry.nodes.dispatch.body;
  if (commands.length) for (const [id, wires] of commandFanoutGeometry(relation(layout, "cmd-trunk"), commands, {
    labelFloor: 1725, mainPitch: 28, sourcePitch: 22, localPitch: 32, groupGap: 1,
    sourceBounds: { x: source.x + 28, y: source.y + 28, w: source.w - 56, h: source.h - 56 },
  })) {
    for (const wire of wires) {
      const record = wire.field.record;
      const forward = architectureId(model.nodeById.get(record.from), model) === "dispatch";
      result.set(record.key, { ...result.get(record.key), points: (forward ? wire.path : [...wire.path].reverse()).map(xy),
        laneOffset: (wire.index - (wires.length - 1) / 2) * 32 * (forward ? -1 : 1), pitch: 32, key: id });
    }
  }
  for (const branch of operands) {
    for (const field of branch.fields) {
      const record = field.record, guide = referenceGuide(record, model, layout);
      // Operands are two shared nets. The fanout geometry is one trunk, so
      // offsetting each branch independently made rs1/rs2 swap horizontal
      // lanes at some units and produced little bridges at the Regfile.
      // Give every unit the same two source lanes and keep each net on its
      // own lane until the unit branch.
      const base = simplify(guide.points);
      const offset = record.src_port === "rf_rs1_data" ? -16 : 16;
      const start = { x: base[0].x + offset, y: base[0].y };
      const laneY = base[1].y + offset;
      const end = { x: base.at(-1).x + offset, y: base.at(-1).y };
      const points = simplify([start, { x: start.x, y: laneY }, { x: end.x, y: laneY }, end]);
      result.set(record.key, { ...result.get(record.key), points, laneOffset: offset, pitch: 32, key: branch.id });
    }
  }
  return result;
}

export function guideEndpoint(point, neighbor, id, model, layout, geometry) {
  const local = guideAnchor(point, neighbor, id, model, layout, geometry);
  const p = writebacks[id] ? layout.reference?.geometry.nodes[id]?.body : layout[id];
  return local && { ...local, x: p.x + local.x, y: p.y + local.y, owner: id };
}

export function helperNodes(layout) {
  if (!layout.reference) return [];
  return Object.keys(writebacks).map(id => ({ id, ...layout.reference.geometry.nodes[id].body }));
}
