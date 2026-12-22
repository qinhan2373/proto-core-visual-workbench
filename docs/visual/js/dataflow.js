// Per-cycle data-transfer layer.
//
// Every state below is read from the sampled VCD trace plus the handshakes
// extracted from the RTL (structure.json). Nothing is inferred from a line's
// existence: a connection whose nets have no trace column is reported as
// unsampled instead of being animated.
//
// Two signals are deliberately kept apart:
//   * handshake state  — valid/ready of a real interface (transfer or wait);
//   * level change     — a net changed without a handshake (control activity).
//
// A fired handshake produces one moving sweep along the route that is already
// drawn on the canvas. A read interface can also carry its answer back on the
// opposite edge; when that sampled response payload changes in the same cycle
// it gets a reverse sweep of its own. A stalled handshake produces a hold
// marker at the requester (no arrival), and a level change a faint pulse. The
// sweeps are transient: they never alter routes, ports or the saved wiring.

import { textWidth as chipTextMeasure } from "./svg-metrics.js?v=svg-perf-1";
import { formatValue } from "./data.js?v=5e832a8284d1e9ce";

const SVG = "http://www.w3.org/2000/svg";
const MAX_SWEEPS = 10;

const el = (tag, attrs = {}, parent = null) => {
  const item = document.createElementNS(SVG, tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value !== null && value !== undefined) item.setAttribute(key, value);
  }
  parent?.appendChild(item);
  return item;
};

const same = (a, b) => a !== null && a !== undefined && String(a) === String(b);

const distanceToBox = (px, py, box) => {
  const dx = Math.max(box.x - px, 0, px - (box.x + box.w));
  const dy = Math.max(box.y - py, 0, py - (box.y + box.h));
  return Math.hypot(dx, dy);
};
const boxAnchor = (box, px, py) => {
  const cx = Math.min(Math.max(px, box.x), box.x + box.w);
  const cy = Math.min(Math.max(py, box.y), box.y + box.h);
  const candidates = [
    { x: cx, y: box.y }, { x: cx, y: box.y + box.h },
    { x: box.x, y: cy }, { x: box.x + box.w, y: cy },
  ];
  return candidates.sort((a, b) => Math.hypot(a.x - px, a.y - py) - Math.hypot(b.x - px, b.y - py))[0];
};
function quadraticPoint(curve,t) {
  const s=1-t, {a,b,c}=curve;
  return {x:s*s*a.x+2*s*t*b.x+t*t*c.x,y:s*s*a.y+2*s*t*b.y+t*t*c.y};
}
/** Sample straight runs and quadratic elbows for the packet's distance table. */
export const parsePathPoints = d => {
  const points = [];
  let x = 0, y = 0;
  for (const token of String(d || "").match(/[MLHVQmlhvq][^MLHVQmlhvq]*/g) || []) {
    const command = token[0].toUpperCase();
    const relative = token[0] !== command;
    const numbers = (token.slice(1).match(/-?\d+(?:\.\d+)?/g) || []).map(Number);
    if (command === "M" || command === "L") {
      for (let i = 0; i + 1 < numbers.length; i += 2) {
        x = relative ? x + numbers[i] : numbers[i];
        y = relative ? y + numbers[i + 1] : numbers[i + 1];
        points.push({ x, y });
      }
    } else if (command === "Q") {
      for (let i=0; i+3<numbers.length; i+=4) {
        const ox=relative?x:0, oy=relative?y:0;
        const b={x:ox+numbers[i],y:oy+numbers[i+1]}, c={x:ox+numbers[i+2],y:oy+numbers[i+3]};
        const curve={a:{x,y},b,c};
        for (let step=1;step<=8;step++) {
          const t=step/8;
          points.push({...quadraticPoint(curve,t),curve,t});
        }
        x=c.x; y=c.y;
      }
    } else if (command === "H") {
      for (const value of numbers) { x = relative ? x + value : value; points.push({ x, y }); }
    } else if (command === "V") {
      for (const value of numbers) { y = relative ? y + value : value; points.push({ x, y }); }
    }
  }
  return points;
};
// Trails are recreated on each paint. Key by path data so redraws reuse
// exact browser arc lengths and rerouting automatically selects a new entry.
// Keep the scratch path detached from the live, possibly dirty diagram.
const routes = new Map();
let scratchPath;
function routeGeometry(line, fraction) {
  const d = line.getAttribute("d");
  let route = routes.get(d);
  if (route && (fraction == null || route[fraction])) return route;
  scratchPath ??= document.createElementNS(SVG, "path");
  scratchPath.setAttribute("d", d);
  if (!route) {
    route = { length: scratchPath.getTotalLength() };
    if (routes.size >= 512) routes.clear();
    routes.set(d, route);
  }
  if (fraction != null) route[fraction] = scratchPath.getPointAtLength(route.length * fraction);
  return route;
}
const pointsToPath = points => points
  .map((point, index) => `${index ? "L" : "M"} ${+point.x.toFixed(2)} ${+point.y.toFixed(2)}`).join(" ");
const polylineLength = points => points.slice(1)
  .reduce((sum, point, index) => sum + Math.hypot(point.x - points[index].x, point.y - points[index].y), 0);
// The route distance table can be built once per sweep and
// sampled in JS. getPointAtLength() makes the SVG engine rebuild the path
// geometry on every frame; with several packets travelling that was the most
// expensive call of a playback frame.
const polylineTrack = points => {
  if (!Array.isArray(points) || points.length < 2) return null;
  const lengths = new Float64Array(points.length);
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    total += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
    lengths[i] = total;
  }
  return total > 0 ? { points, lengths, total } : null;
};
const trackPoint = (track, distance) => {
  const { points, lengths } = track;
  let lo = 1, hi = lengths.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (lengths[mid] < distance) lo = mid + 1; else hi = mid;
  }
  const a = points[lo - 1], b = points[lo], span = lengths[lo] - lengths[lo - 1];
  const t = span > 0 ? Math.min(1, Math.max(0, (distance - lengths[lo - 1]) / span)) : 0;
  if (b.curve) {
    const start=a.curve===b.curve ? a.t : 0;
    return {...quadraticPoint(b.curve,start+(b.t-start)*t),segment:lo-1};
  }
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, segment:lo-1 };
};

/** Orthogonal connector: straight when aligned, otherwise vertical then horizontal. */
const connector = (x1, y1, x2, y2) => (Math.abs(x1 - x2) < 1 || Math.abs(y1 - y2) < 1
  ? `L ${x2} ${y2}`
  : `V ${y2} H ${x2}`);

/** Trace column of a structure net, or null when this run did not sample it. */
function columnOf(model, trace, netId) {
  if (!netId || !model.nets?.[netId]) return null;
  return model.netPath(trace, netId);
}

/**
 * Resolve one handshake at one cycle.
 * state: fired | stalled | idle | unknown | unverified | unsampled
 *   unknown    — the sampled value contains x
 *   unverified — valid is asserted but the ready net has no trace column, so
 *                completion cannot be claimed
 */
export function handshakeState(model, trace, handshake, cycle) {
  const validPath = columnOf(model, trace, handshake.valid);
  if (!validPath) return { state: "unsampled", valid: null, ready: null, validPath: null, readyPath: null };
  const valid = trace.value(validPath, cycle);
  if (valid === null || String(valid).includes("x"))
    return { state: "unknown", valid, ready: null, validPath, readyPath: null };
  if (valid !== "1")
    return { state: "idle", valid: 0, ready: null, validPath, readyPath: null };
  if (handshake.ready === null || handshake.ready === undefined)
    return { state: "fired", valid: 1, ready: null, validPath, readyPath: null };
  const readyPath = columnOf(model, trace, handshake.ready);
  if (!readyPath)
    return { state: "unverified", valid: 1, ready: null, validPath, readyPath: null };
  const ready = trace.value(readyPath, cycle);
  if (ready === null || String(ready).includes("x"))
    return { state: "unknown", valid: 1, ready, validPath, readyPath };
  return ready === "1"
    ? { state: "fired", valid: 1, ready: 1, validPath, readyPath }
    : { state: "stalled", valid: 1, ready: 0, validPath, readyPath };
}

function viewOfHandshake(handshakes, handshake) {
  for (const view of handshakes.values()) if (view.handshake === handshake) return view;
  return null;
}

/** Port prefix that qualifies the payload of a handshake (`mis_valid` → `mis`). */
function qualifierOf(handshake, edge) {
  const signal = (edge.signals || []).find(sg => same(sg.src_net, handshake.valid));
  const port = signal?.src_port || "";
  return port.replace(/_(?:valid|ready)$/, "");
}

/**
 * Which handshake a record belongs to. Edges can carry several interfaces
 * (BRU→CSR has both `sys` and `bru_mis`); treating "any handshake on the edge"
 * as the record's handshake would light `sys_op` when only `mis` fired.
 */
function qualifierScore(port, qualifier) {
  if (!qualifier) return 0;
  // A real prefix is strong evidence: `rf_rs1_set_value` belongs to
  // `rf_rs1_set`, not to `rf_rs1_read`, even though both share `rf_rs1`.
  if (port === qualifier || port.startsWith(`${qualifier}_`)) return 2;
  // Two shared underscore tokens are a weaker family hint. It keeps
  // `rf_rs1_next` with the read interface without letting `bru_in_flight`
  // inherit `bru_mis`.
  const left = port.split("_"), right = qualifier.split("_");
  let shared = 0;
  while (shared < left.length && shared < right.length && left[shared] === right[shared]) shared += 1;
  return shared >= 2 ? 1 : 0;
}

export function handshakeForRecord(record, edge, handshakes) {
  if (!edge?.handshakes?.length) return null;
  const direct = edge.handshakes.find(h => same(h.valid, record.src_net) || same(h.ready, record.src_net));
  if (direct) return direct;
  const port = String(record.src_port || "");
  const candidates = edge.handshakes
    .map(handshake => {
      const qualifier = qualifierOf(handshake, edge);
      return { handshake, qualifier, score: qualifierScore(port, qualifier) };
    })
    .filter(item => item.score > 0)
    .sort((a, b) => b.score - a.score || b.qualifier.length - a.qualifier.length);
  if (candidates.length) return candidates[0].handshake;
  // A single-interface edge can still deliver named payload without a shared
  // prefix (`score_mark` carries score_rd/rs1/rs2). Never inherit a ready,
  // valid or status flag this way: `lsu_ready` is not the fault payload.
  if (edge.handshakes.length !== 1) return null;
  if (record.kind === "ready" || record.kind === "valid") return null;
  if (/(?:^|_)(?:in_flight|active|pending|busy|occupancy)(?:_|$)/.test(String(record.src_port || ""))) return null;
  return edge.handshakes[0];
}

/**
 * One record at one cycle. `via` records are parent-expression dependencies,
 * not RTL nets, so they stay out of the transfer layer.
 */
function recordState(model, trace, record, handshakes, cycle) {
  if (record.via?.length) return { state: "dependency" };
  const handshake = handshakeForRecord(record, record.edge, handshakes);
  if (handshake) {
    const view = viewOfHandshake(handshakes, handshake);
    if (view) {
      const response = same(handshake.ready, record.src_net) && !same(handshake.valid, record.src_net);
      if (view.state === "fired") return { state: response ? "response" : "fired", handshake: view };
      if (view.state === "stalled") return { state: "stalled", handshake: view };
      if (view.state === "idle") return { state: "idle", handshake: view };
      return { state: "unverified", handshake: view };
    }
  }
  const path = columnOf(model, trace, record.net);
  if (!path) return { state: "unsampled" };
  if (trace.changed(path, cycle))
    return { state: "changed", value: trace.value(path, cycle), path };
  return { state: "idle", path };
}

/**
 * Snapshot of the current cycle. Pure data: the renderer and the checks both
 * consume exactly this object, so what is drawn cannot diverge from what is
 * reported.
 */
export function flowSnapshot(model, trace, drawn, cycle) {
  // A valid net can fan out to several consumers. The level is one signal, but
  // every edge is a separate destination: keep one state per handshake and one
  // view per drawn edge that carries it, so a broadcast animates every real
  // route instead of only the first one.
  const handshakes = new Map();
  const entries = new Map();
  for (const link of drawn) {
    const entry = { link, handshakes: [], records: new Map() };
    entries.set(link.id, entry);
    for (const member of link.links || []) {
      for (const edge of member.edges) {
        for (const handshake of edge.handshakes) {
          let base = handshakes.get(handshake.name);
          if (!base) {
            base = { name: handshake.name, handshake,
              ...handshakeState(model, trace, handshake, cycle) };
            handshakes.set(handshake.name, base);
          }
          const key = `${handshake.name}|${edge.from}|${edge.to}`;
          if (entry.handshakes.some(view => view.key === key)) continue;
          entry.handshakes.push({ ...base, key, edge, linkId: link.id });
        }
      }
    }
    for (const record of link.records) {
      const state = recordState(model, trace, record, handshakes, cycle);
      const path = state.path || columnOf(model, trace, record.net);
      entry.records.set(record.key, {
        record, ...state,
        path,
        value: path ? trace.value(path, cycle) : null,
      });
    }
    // A flattened edge can name a handshake whose only records are via-glue
    // (`u_alu → u_regfile` carrying wb0_valid). That is not a drawable direct
    // wire: the actual route is u_alu → wb0 → u_regfile. Keep the handshake in
    // the snapshot for counts, but mark the link unrouted so the animation
    // does not borrow an unrelated operand/data bundle.
    for (const view of entry.handshakes) {
      const direct = [...entry.records.values()].some(item =>
        item.handshake?.name === view.name && !item.record.via?.length);
      view.routed = entry.records.size === 0 || direct;
    }
  }

  const transfers = [], waits = [], unverified = [];
  for (const entry of entries.values()) {
    for (const view of entry.handshakes) {
      if (!["fired", "stalled", "unverified"].includes(view.state)) continue;
      const payload = [...entry.records.values()]
        .filter(item => !item.record.via?.length &&
          item.handshake?.name === view.name &&
          item.record.kind !== "valid" && item.record.kind !== "ready" &&
          item.value !== null)
        .sort((a, b) => b.record.width - a.record.width)
        .slice(0, 3)
        .map(item => ({ name: item.record.src_port, width: item.record.width,
          kind: item.record.kind, value: item.value }));
      const validSignal = (view.edge.signals || []).find(sg => same(sg.src_net, view.handshake.valid));
      const row = {
        key: view.key, linkId: entry.link.id, name: view.name, state: view.state,
        from: view.edge.from, to: view.edge.to, valid: view.valid, ready: view.ready,
        validPort: validSignal?.src_port || view.name.split(".").at(-1),
        payload, routed: view.routed !== false,
      };
      (view.state === "stalled" ? waits : view.state === "unverified" ? unverified : transfers).push(row);
    }
  }

  // A read interface carries its answer back on the opposite edge (the edge
  // with the ready net, not the valid net). There is no separate response-valid
  // column in the trace, so only a real response payload change is animated;
  // an unchanged value is not promoted to a transfer.
  const responses = [];
  const seenResponses = new Set();
  for (const base of handshakes.values()) {
    if (base.state !== "fired" || base.handshake.ready === null || base.handshake.ready === undefined) continue;
    const validNet = base.handshake.valid, readyNet = base.handshake.ready;
    for (const entry of entries.values()) {
      for (const member of entry.link.links || []) {
        for (const edge of member.edges || []) {
          if (edge.self) continue;
          const hasValid = (edge.signals || []).some(sg => same(sg.src_net, validNet));
          const hasReady = (edge.signals || []).some(sg => same(sg.src_net, readyNet));
          if (hasValid || !hasReady) continue;
          const key = `${base.name}|${edge.from}|${edge.to}|response`;
          if (seenResponses.has(key)) continue;
          const payload = [...entry.records.values()]
            .filter(item => item.record.edge === edge &&
              !item.record.via?.length &&
              item.record.kind !== "valid" && item.record.kind !== "ready" &&
              item.path && item.value !== null && trace.changed(item.path, cycle))
            .sort((a, b) => b.record.width - a.record.width)
            .slice(0, 3)
            .map(item => ({ name: item.record.src_port, width: item.record.width,
              kind: item.record.kind, value: item.value }));
          if (!payload.length) continue;
          seenResponses.add(key);
          responses.push({
            key, linkId: entry.link.id, name: base.name, state: "fired",
            from: edge.from, to: edge.to, valid: base.valid, ready: base.ready,
            validPort: null, payload,
            response: true, edge, handshake: base.handshake,
          });
        }
      }
    }
  }

  const changes = [];
  let sampled = 0, unsampled = 0;
  for (const entry of entries.values()) {
    // Coverage is reported for every drawn link, not only for the ones that
    // have no active handshake.
    for (const item of entry.records.values()) {
      if (item.state === "dependency") continue;
      if (item.path) sampled += 1; else unsampled += 1;
    }
    if (entry.handshakes.some(view => view.state === "fired" || view.state === "stalled")) continue;
    const changed = [...entry.records.values()].filter(item => item.state === "changed");
    if (!changed.length) continue;
    changes.push({
      linkId: entry.link.id,
      count: changed.length,
      records: changed.map(item => item.record),
      items: changed.slice(0, 3).map(item => ({
        name: item.record.src_port, width: item.record.width, kind: item.record.kind, value: item.value,
      })),
    });
  }

  return {
    cycle,
    entries,
    handshakes: [...handshakes.values()],
    views: [...entries.values()].flatMap(entry => entry.handshakes),
    transfers,
    waits,
    unverified,
    responses,
    changes,
    counts: {
      fired: transfers.length,
      stalled: waits.length,
      unverified: unverified.length,
      responses: responses.length,
      changed: changes.length,
      sampled,
      unsampled,
    },
  };
}

const STATE_RANK = { fired: 3, stalled: 2, changed: 1 };
const KIND_RANK = { data: 5, valid: 4, writeback: 4, response: 3, control: 2, feedback: 1, ready: 1 };

/**
 * Draws the transient flow layer. It is inserted between the functional edges
 * and the modules, so a sweep is occluded by a module body instead of being
 * painted over it.
 */
export class Dataflow {
  constructor(graph) {
    this.graph = graph;
    this.enabled = true;
    this.duration = 260;
    this.labelLimit = 5;
    this.layer = null;
    this.chipLayer = null;
    this.snapshot = null;
    this.sweeps = [];
    this.raf = 0;
    this.routesVersion = 0;
    this.lastKey = "";
    this.lastCycle = null;
    this.lastPainted = [];
    this.pin = null;
    this.levelRoute = null;
    this.stepDetail = null;
    this.suppressPlan = false;
    this.stepEndpoints = null;
    this.stepWindows = null;
    this.sequenceTotal = 0;
    this.levelRoutes = null;
    this.programSpotlight = null;
    this.trunkCache = null;
    this.maxDuration = null;
    this.replaySpeed = 1;
    this.onChange = null;
    this.onProgress = null;
    this.scrub = null;
    this.lastProgress = -1;
    this.reduced = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  }

  invalidate() {
    this.routesVersion += 1;
    this.lastKey = "";
    this.trunkCache = null;
  }

  setEnabled(enabled) {
    this.enabled = !!enabled;
    this.lastKey = "";
    // Re-enabling is a deliberate replay of the current cycle, not a silent
    // state flip.
    this.lastCycle = null;
    this.sync(true);
  }

  clear() {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.sweeps = [];
    for (const layer of this.flowLayers) layer.replaceChildren();
    this.chipLayer?.replaceChildren();
    this.lastPainted = [];
  }

  ensureLayer() {
    if (!this.layer) {
      this.layer = el("g", { class: "flow-layer", "aria-hidden": "true" });
      this.graph.root.insertBefore(this.layer, this.graph.gNodes);
      // Data chips must stay readable over module cards, so they live in a
      // separate layer above the nodes and labels.
      this.chipLayer = el("g", { class: "flow-chip-layer", "aria-hidden": "true" }, this.graph.root);
    }
    return this.layer;
  }

  get flowLayers() { return this.layer ? [this.layer] : []; }

  flowElements(selector) {
    return this.flowLayers.flatMap(layer => [...layer.querySelectorAll(selector)]);
  }

  transferLayer(linkId) { return this.layer; }

  /**
   * Narrow the transfer layer to a set of routes / modules without touching
   * the canvas selection. Used by single-instruction replay, where the step —
   * not a click — decides which transfer is being explained.
   */
  setFocus(focus = null) {
    this.sequenceTotal = 0;
    this.levelRoutes = null;
    // A focused replay step sets its custom routes before this call; only a
    // cleared focus means those routes are no longer owned by a step.
    if (!focus) {
      this.stepEndpoints = null;
      this.stepWindows = null;
    }
    const toSet = value => (value instanceof Set ? new Set(value) : new Set((value || []).filter(Boolean)));
    const links = toSet(focus?.links ?? (focus?.linkId ? [focus.linkId] : []));
    const modules = toSet(focus?.modules ?? (focus?.module ? [focus.module] : []));
    const isolate = !!focus?.isolate;
    // `isolate` means "only these routes"; without it the focus narrows the
    // drawing but waiting handshakes elsewhere stay visible as context.
    const next = links.size || modules.size || isolate ? { links, modules, isolate } : null;
    const same = (!next && !this.focus) || (!!next && !!this.focus &&
      next.isolate === this.focus.isolate &&
      next.links.size === this.focus.links.size && next.modules.size === this.focus.modules.size &&
      [...next.links].every(id => this.focus.links.has(id)) &&
      [...next.modules].every(id => this.focus.modules.has(id)));
    if (same) return;
    this.focus = next;
    this.lastKey = "";
    this.lastCycle = null;
    this.sync(true);
  }

  /**
   * A single sampled value pinned on a route that has no valid/ready pair
   * (the instruction return bus, for example). It is drawn as a static,
   * dashed chip: evidence of a level, never of a completed handshake.
   */
  setPin(pin) {
    const next = pin && pin.linkId ? { ...pin } : null;
    if (!next && !this.pin) return;
    const same = next && this.pin && next.linkId === this.pin.linkId &&
      next.title === this.pin.title && next.value === this.pin.value;
    if (same) return;
    this.pin = next;
    this.lastKey = "";
    this.sync(true);
  }

  /**
   * The replay step owns the routes: each link is drawn from the sender module
   * body to the receiver body, following the wire that is already on screen.
   * A bundle that only exists as a trunk tap gets the missing lead-in/lead-out,
   * so a transfer really leaves Dispatch and really reaches ALU/Regfile.
   */
  setStepRoutes(endpoints) {
    this.trunkCache = null;
    this.sequenceTotal = 0;
    this.levelRoutes = null;
    this.programSpotlight = null;
    this.stepEndpoints = endpoints && endpoints.size ? endpoints : null;
    this.stepWindows = this.windowsFor(endpoints);
    this.lastKey = "";
    this.lastCycle = null;
    this.sync(true);
  }

  /**
   * Program-detail playback: several instruction chains share one cycle. Each
   * chain has its own normalized windows; the first step of every instruction
   * starts at 0, while the next step of one instruction starts after that
   * instruction's previous step ends. Different chains may therefore overlap
   * and finish at different times.
   */
  setProgramSequence({ endpoints, windows, total, levels = [], modules = [] } = {}) {
    if (!endpoints?.size) return false;
    this.trunkCache = null;
    this.programSpotlight = null;
    this.stepEndpoints = endpoints;
    this.stepWindows = windows || new Map();
    this.sequenceTotal = Math.max(1, Math.round(total || 1));
    this.levelRoutes = (levels || []).filter(item => item?.route?.linkId);
    this.focus = { links: new Set(endpoints.keys()), modules: new Set(modules), isolate: true };
    this.pin = null;
    this.levelRoute = null;
    this.suppressPlan = false;
    this.lastKey = "";
    this.lastCycle = null;
    this.scrub = null;
    this.lastProgress = -1;
    this.sync(true);
    this.startedAt = performance.now();
    return true;
  }

  clearProgramSequence({ sync = false } = {}) {
    this.sequenceTotal = 0;
    this.levelRoutes = null;
    this.programSpotlight = null;
    this.stepEndpoints = null;
    this.stepWindows = null;
    this.focus = null;
    this.lastKey = "";
    this.lastCycle = null;
    if (sync) this.sync(true);
  }

  /**
   * Highlight the route of the step card the user picked. Program playback
   * animates every instruction in the cycle; the clicked step must be the one
   * the eye follows. This only changes classes on the existing SVG, so it does
   * not restart or rewind the running sweep.
   */
  setProgramSpotlight(routes = null) {
    this.programSpotlight = routes?.length
      ? routes.filter(route => route?.linkId).map(route => ({
        linkId: route.linkId,
        from: route.from || "",
        to: route.to || "",
      }))
      : null;
    this.applyProgramSpotlight();
  }

  applyProgramSpotlight() {
    if (!this.layer) return;
    const elements = [
      ...this.flowElements(".flow-trail, .flow-sweep, .flow-sweep-casing, .flow-packet"),
      ...(this.chipLayer?.querySelectorAll(".flow-chip") || []),
    ];
    for (const element of elements) element.classList.remove("is-program-spot", "is-program-dim");
    const routes = this.programSpotlight;
    if (!routes?.length) return;
    const matches = element => routes.some(route =>
      element.dataset.flowLink === route.linkId &&
      (!route.from || element.dataset.flowFrom === route.from) &&
      (!route.to || element.dataset.flowTo === route.to));
    for (const element of elements) {
      if (matches(element)) element.classList.add("is-program-spot");
    }
  }

  /** Route length in canvas units, used to give each chain its own duration. */
  routeLengthFor(linkId) {
    const elements = this.graph.linkEls?.get(linkId);
    let length = 0;
    for (const part of elements?.bundleParts || []) {
      if (!part.line?.getAttribute("d")) continue;
      try { length = Math.max(length, routeGeometry(part.line).length); } catch { /* removed */ }
    }
    return length;
  }

  /**
   * A chain (unit → wb0 → regfile) is split by route length, so every hop
   * moves at the same on-screen speed and the next hop only starts when the
   * previous one has arrived.
   */
  windowsFor(endpoints) {
    const windows = new Map();
    if (!endpoints || !endpoints.size) return windows;
    const entries = [...endpoints.entries()];
    const ordered = [];
    const remaining = new Map(entries);
    let cursor = entries[0][1].from;
    while (remaining.size) {
      const found = [...remaining.entries()].find(([, ends]) => ends.from === cursor);
      if (!found) break;
      ordered.push({ id: found[0], ...found[1] });
      cursor = found[1].to;
      remaining.delete(found[0]);
    }
    const chained = ordered.length === entries.length && ordered.length > 1;
    if (!chained) {
      for (const [id] of entries) windows.set(id, [0, 1]);
      return windows;
    }
    const lengths = ordered.map(hop => this.replayRoute(hop.id)?.length || 1);
    const total = lengths.reduce((sum, value) => sum + value, 0) || 1;
    let acc = 0;
    ordered.forEach((hop, index) => {
      const start = acc / total;
      acc += lengths[index];
      windows.set(hop.id, [start, acc / total]);
    });
    return windows;
  }

  boxOf(id) {
    const helper = this.graph.logicEls?.get(id)?.helper;
    if (helper) return { x: helper.x, y: helper.y, w: helper.w, h: helper.h };
    const node = this.graph.nodeEls?.get(this.graph.vis(id));
    if (!node) return null;
    try { return this.graph.body(id); } catch { return null; }
  }

  /**
   * Shared trunks are drawn once for all taps (Dispatch command bus, Regfile
   * operand bus). Their sub-paths start at the module and end exactly on the
   * tap junction, so replay joins the real trunk instead of drawing a line
   * through empty canvas.
   */
  trunkSubpaths() {
    if (this.trunkCache) return this.trunkCache;
    const out = [];
    for (const trunk of this.graph.trunkEls || []) {
      const line = trunk.group.querySelector("path.reference-line") || trunk.group.querySelector("path.reference-pipe");
      const d = line?.getAttribute("d");
      if (!d) continue;
      for (const sub of d.split(/(?=M)/).filter(Boolean)) {
        const points = parsePathPoints(sub);
        if (points.length >= 2) out.push(points);
      }
    }
    this.trunkCache = out;
    return out;
  }

  trunkLead(point, fromBox) {
    for (const points of this.trunkSubpaths()) {
      const first = points[0], last = points[points.length - 1];
      const nearLast = Math.hypot(last.x - point.x, last.y - point.y) < 2.5;
      const nearFirst = Math.hypot(first.x - point.x, first.y - point.y) < 2.5;
      if (nearLast && distanceToBox(first.x, first.y, fromBox) <= distanceToBox(last.x, last.y, fromBox)) return points;
      if (nearFirst && distanceToBox(last.x, last.y, fromBox) <= distanceToBox(first.x, first.y, fromBox)) return [...points].reverse();
    }
    return null;
  }

  replayRoute(linkId, ends = this.stepEndpoints?.get(linkId)) {
    if (!ends) return null;
    const elements = this.graph.linkEls.get(linkId);
    if (!elements) return null;
    const fromBox = this.boxOf(ends.from), toBox = this.boxOf(ends.to);
    if (!fromBox || !toBox) return null;
    const parts = (elements.bundleParts || []).filter(part => part.line.getAttribute("d"));
    let best = null;
    for (const part of parts) {
      const points = parsePathPoints(part.line.getAttribute("d"));
      if (points.length < 2) continue;
      const a = points[0], b = points[points.length - 1];
      const forward = distanceToBox(a.x, a.y, fromBox) + distanceToBox(b.x, b.y, toBox);
      const backward = distanceToBox(b.x, b.y, fromBox) + distanceToBox(a.x, a.y, toBox);
      const reversed = backward < forward - 1;
      const cost = Math.min(forward, backward);
      if (!best || cost < best.cost) best = { points, reversed, cost };
    }
    if (!best) return null;
    let points = best.reversed ? [...best.points].reverse() : [...best.points];
    let start = points[0];
    const fromGap = distanceToBox(start.x, start.y, fromBox);
    if (fromGap > 6) {
      const lead = this.trunkLead(start, fromBox);
      if (lead) {
        points = [...lead, ...points.slice(1)];
        start = points[0];
      }
    }
    let end = points[points.length - 1];
    let toGap = distanceToBox(end.x, end.y, toBox);
    // A bundle can join a shared trunk before reaching its receiver (ALU/wb0
    // taps, for example). Extend the drawn route through that trunk too;
    // otherwise a valid fan-out keeps a vertical stub and appears to stop on
    // an unrelated bus between Dispatch and the units.
    if (toGap > 6) {
      const lead = this.trunkLead(end, toBox);
      if (lead && lead.length > 1) {
        const tail = [...lead].reverse();
        if (Math.hypot(tail[0].x - end.x, tail[0].y - end.y) < 2.5) {
          points.push(...tail.slice(1));
          end = points[points.length - 1];
          toGap = distanceToBox(end.x, end.y, toBox);
        }
      }
    }
    let stubbed = false;
    if (distanceToBox(start.x, start.y, fromBox) > 6 && distanceToBox(start.x, start.y, fromBox) < 24) {
      start = boxAnchor(fromBox, start.x, start.y);
      points.unshift(start);
      stubbed = true;
    }
    if (toGap > 6 && toGap < 24) {
      const anchor = boxAnchor(toBox, end.x, end.y);
      points.push(anchor);
      stubbed = true;
    }
    const d = pointsToPath(points);
    return {
      d, dir: 1, length: polylineLength(points),
      start: points[0], end: points[points.length - 1],
      tapOnly: !stubbed && distanceToBox(points[0].x, points[0].y, fromBox) > 6,
    };
  }

  /**
   * A verified level path (Regfile → unit operands) has no valid/ready pair.
   * It is still a transfer of real values, so it sweeps like a handshake but is
   * labelled as a sampled level.
   */
  setLevelRoute(route) {
    this.sequenceTotal = 0;
    this.levelRoutes = null;
    const next = route?.linkId ? { ...route } : null;
    const same = (!next && !this.levelRoute) || (!!next && !!this.levelRoute &&
      next.linkId === this.levelRoute.linkId && next.label === this.levelRoute.label);
    if (same) return;
    this.levelRoute = next;
    // The level path shares its bundle with handshakes that belong to other
    // instructions (the fetch request on the return bus), so only the level
    // route may be drawn while it is active.
    this.suppressPlan = !!next;
    this.lastKey = "";
    this.lastCycle = null;
    this.sync(true);
  }

  /**
   * Field-level detail for the step's wires. It is only drawn when the bundle
   * is expanded: the macro chip keeps the one-line payload, while opening the
   * fine wires means the reader wants the address / register name / cell.
   */
  setStepDetail(detail) {
    const links = [...new Set((detail?.links || []).filter(Boolean))];
    const fields = (detail?.fields || []).filter(field => field && field.name);
    const next = links.length && fields.length
      ? { links: new Set(links), title: detail.title || "", fields, note: detail.note || "",
        macro: detail.macro || "" }
      : null;
    const same = (!next && !this.stepDetail) || (!!next && !!this.stepDetail &&
      next.title === this.stepDetail.title && next.macro === this.stepDetail.macro &&
      next.links.size === this.stepDetail.links.size &&
      [...next.links].every(id => this.stepDetail.links.has(id)) &&
      next.fields.length === this.stepDetail.fields.length &&
      next.fields.every((field, index) => {
        const old = this.stepDetail.fields[index];
        return field.name === old.name && String(field.value) === String(old.value) &&
          String(field.before) === String(old.before) && field.note === old.note;
      }));
    if (same) return;
    this.stepDetail = next;
    this.lastKey = "";
    this.sync(true);
  }

  /**
   * Drawn routes that carry one replay step. A writeback leaves the unit
   * through the wb0/wb1 logic hop, so the chain, not the direct unit→regfile
   * edge, is what the canvas actually draws. Both hops are found from the
   * snapshot; nothing is hard-coded.
   */
  linksForStep(step, cycle) {
    const snapshot = this.snapshot;
    const from = step?.from || step?.module;
    const to = step?.to || step?.target;
    if (!snapshot || snapshot.cycle !== cycle || !from) return [];
    const drawable = view => view.state === "fired" && view.routed !== false && !!this.pickPath(view);
    const out = new Set();
    for (const view of snapshot.views) {
      if (!drawable(view) || view.edge.from !== from) continue;
      if (step.handshake ? view.name === step.handshake : view.edge.to === to) out.add(view.linkId);
    }
    if (!out.size) {
      for (const first of snapshot.views) {
        if (!drawable(first) || first.edge.from !== from) continue;
        out.add(first.linkId);
        for (const second of snapshot.views) {
          if (!drawable(second) || second.edge.from !== first.edge.to) continue;
          if (to && second.edge.to !== to) continue;
          out.add(second.linkId);
        }
      }
    }
    return [...out];
  }

  /** Called from update(); re-renders only when cycle/routes/selection change. */
  sync(force = false) {
    const graph = this.graph;
    const key = [
      graph.cycle, !!graph.criticalMode, this.enabled, this.routesVersion,
      graph.selected?.kind || "", graph.selected?.id || "",
      graph.expanded?.size || 0, [...(graph.expanded || [])].sort().join(","), graph.quiet ? 1 : 0,
      this.stepDetail?.title || "", this.stepDetail?.fields.length || 0,
      [...(this.focus?.links || [])].sort().join(","), [...(this.focus?.modules || [])].sort().join(","),
      this.focus?.isolate ? "isolate" : "",
      this.pin?.linkId || "", this.pin?.title || "", this.pin?.value || "",
      this.levelRoute?.linkId || "", this.suppressPlan ? 1 : 0,
    ].join("|");
    if (!force && key === this.lastKey) return;
    this.lastKey = key;
    this.render();
  }

  render() {
    const graph = this.graph, trace = graph.trace;
    if (!trace || graph.criticalMode) {
      this.clear();
      this.snapshot = null;
      this.lastCycle = graph.cycle;
      this.onChange?.(null);
      return;
    }
    const snapshot = flowSnapshot(graph.model, trace, graph.drawn, graph.cycle);
    this.snapshot = snapshot;
    // Distinguish "this handshake has no drawn RTL route" from "the cap or a
    // focus filter left it out of the current sweep plan": the panel must not
    // promise an animation that can never appear.
    this.routableKeys = new Set();
    for (const view of snapshot.views) {
      if (view.state !== "fired" && view.state !== "stalled") continue;
      if (view.routed !== false && this.pickPath(view)) this.routableKeys.add(view.key);
    }
    // A step or a new cycle is one transfer event, so it gets one sweep. A
    // selection change keeps the current cycle static instead of replaying it.
    const fresh = this.lastCycle !== null && this.lastCycle !== snapshot.cycle;
    const first = this.lastCycle === null;
    const animate = this.enabled && (fresh || first) && !this.reduced && !graph.dragged;
    this.paint(snapshot, animate);
    this.lastCycle = snapshot.cycle;
    this.onChange?.(snapshot);
  }

  /** Sweep plan for one cycle; also the single source for the check script. */
  plan(snapshot) {
    if (this.suppressPlan) return [];
    const graph = this.graph;
    // A replay step owns the layer while it is active: the canvas selection is
    // only the module whose state is being read, so it must not widen the set
    // of animated routes.
    const replayLinks = this.focus?.links?.size ? this.focus.links : null;
    const replayNodes = this.focus?.modules?.size ? this.focus.modules : null;
    const isolate = !!this.focus?.isolate;
    const focusLinks = replayLinks;
    const focusNodes = replayNodes;
    // An isolating focus (replay) owns the layer outright: the canvas
    // selection is only the module being read and must not add routes.
    const focusLink = replayLinks || replayNodes || isolate ? null
      : graph.selected?.kind === "link" ? graph.selected.id : null;
    const focusNode = replayLinks || replayNodes || isolate ? null
      : graph.selected?.kind === "node" ? graph.selected.id : null;
    const focused = view => {
      if (focusLink) return view.linkId === focusLink;
      if (focusNode) return [view.edge.from, view.edge.to].some(id => graph.vis(id) === focusNode);
      if (focusLinks) return focusLinks.has(view.linkId);
      if (focusNodes) return [view.edge.from, view.edge.to].some(id => focusNodes.has(graph.vis(id)));
      if (isolate) return false;
      return true;
    };
    const rows = new Map([...snapshot.transfers, ...snapshot.waits, ...snapshot.unverified, ...(snapshot.responses || [])].map(row => [row.key, row]));
    const items = [], seen = new Set();
    for (const view of snapshot.views) {
      if (view.state !== "fired" && view.state !== "stalled") continue;
      if (view.routed === false) continue;
      // With an isolating focus, only the named routes are drawn. A waiting
      // handshake of another instruction is not this step's evidence.
      if (isolate && !focused(view)) continue;
      // A waiting handshake is blocking context for the whole cycle, so it
      // stays visible even when the canvas is focused on another module.
      if (!focused(view) && view.state !== "stalled") continue;
      const custom = this.stepEndpoints?.has(view.linkId) ? this.replayRoute(view.linkId) : null;
      const path = custom || this.pickPath(view);
      if (!path) continue;
      const key = `${path.d}|${path.dir}|${view.state}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const row = rows.get(view.key) || null;
      items.push({
        view, row, ...path,
        kind: custom ? (row?.payload?.[0]?.kind || "valid") : path.kind,
        window: this.stepWindows?.get(view.linkId) || [0, 1],
      });
    }
    // Response payload travels on the opposite edge of a read interface. Keep
    // it out of an isolating replay step: that step names its own transfer.
    if (!isolate) for (const row of snapshot.responses || []) {
      if (!focused(row)) continue;
      const path = this.pickResponsePath(row);
      if (!path) continue;
      const key = `${path.d}|${path.dir}|response`;
      if (seen.has(key)) continue;
      seen.add(key);
      items.push({ view: { ...row, state: "fired" }, row, ...path, kind: "response", window: [0, 1] });
    }
    const rowWidth = item => item.row?.payload?.[0]?.width || 1;
    items.sort((a, b) =>
      (STATE_RANK[b.view.state] - STATE_RANK[a.view.state]) ||
      (KIND_RANK[b.kind] || 0) - (KIND_RANK[a.kind] || 0) ||
      rowWidth(b) - rowWidth(a) ||
      String(a.view.name).localeCompare(String(b.view.name)));
    const picked = items.slice(0, MAX_SWEEPS);
    // Level changes only fill the remaining budget: a cycle with real
    // handshakes should not be diluted by control pulses.
    if (picked.length < MAX_SWEEPS && !isolate) {
      for (const change of snapshot.changes) {
        if (picked.length >= MAX_SWEEPS) break;
        if (focusLink && change.linkId !== focusLink) continue;
        const entry = snapshot.entries.get(change.linkId);
        if (!entry) continue;
        if (focusNode && !entry.link.links.some(l => [l.a, l.b].some(id => graph.vis(id) === focusNode))) continue;
        const path = this.pickBundlePath(change.linkId, change.records);
        if (!path) continue;
        const key = `${path.d}|${path.dir}|changed`;
        if (seen.has(key)) continue;
        seen.add(key);
        picked.push({ view: { state: "changed", linkId: change.linkId, name: change.items[0]?.name || change.linkId },
          row: { key: `${change.linkId}:changed`, linkId: change.linkId, name: change.items[0]?.name, payload: change.items }, ...path });
      }
    }
    return picked;
  }

  pickPath(view) {
    const graph = this.graph;
    const elements = graph.linkEls.get(view.linkId);
    if (!elements) return null;
    if (graph.expanded.has(view.linkId)) {
      const wires = (elements.wires || []).filter(wire =>
        wire.record.edge?.handshakes?.includes(view.handshake) &&
        wire.path.getAttribute("d") && !wire.group.classList.contains("hidden"));
      const wire = wires.sort((a, b) => b.record.width - a.record.width)[0];
      if (!wire) return null;
      return { d: wire.path.getAttribute("d"), dir: 1, kind: wire.record.kind, width: wire.record.width };
    }
    const parts = (elements.bundleParts || []).filter(part => part.line.getAttribute("d"));
    // Only a part that actually carries this handshake may be animated. Falling
    // back to parts[0] would draw a transfer on an unrelated branch of the
    // same bundle.
    const part = parts.find(part => part.records.some(record => record.edge?.handshakes?.includes(view.handshake)));
    if (!part) return null;
    const reference = part.records.find(record => !record.via.length) || part.records[0];
    const dir = reference ? (graph.vis(reference.from) === graph.vis(view.edge.from) ? 1 : -1) : 1;
    return { d: part.line.getAttribute("d"), dir, kind: kindOf(part.records), width: 1 };
  }

  pickResponsePath(row) {
    const graph = this.graph;
    const elements = graph.linkEls.get(row.linkId);
    if (!elements) return null;
    const onEdge = record => record.edge === row.edge ||
      (record.from === row.from && record.to === row.to &&
        (row.edge.signals || []).some(sg => same(sg.src_net, record.src_net)));
    if (graph.expanded.has(row.linkId)) {
      const wires = (elements.wires || []).filter(wire => onEdge(wire.record) &&
        wire.path.getAttribute("d") && !wire.group.classList.contains("hidden"));
      const wire = wires.sort((a, b) => b.record.width - a.record.width)[0];
      if (!wire) return null;
      return { d: wire.path.getAttribute("d"), dir: 1, kind: "response", width: wire.record.width };
    }
    const parts = (elements.bundleParts || []).filter(part => part.line.getAttribute("d"));
    const part = parts.find(part => part.records.some(onEdge));
    if (!part) return null;
    const candidates = part.records.filter(onEdge);
    const wanted = new Set((row.payload || []).map(field => field.name));
    const reference = candidates.find(record => wanted.has(record.src_port) && !record.via.length) ||
      candidates.find(record => !record.via.length) || candidates[0];
    if (!reference) return null;
    const display = graph.linkById(row.linkId);
    const dir = display && graph.vis(reference.from) !== graph.vis(display.a) ? -1 : 1;
    return { d: part.line.getAttribute("d"), dir, kind: "response", width: 1 };
  }

  pickBundlePath(linkId, records = []) {
    const graph = this.graph;
    const elements = graph.linkEls.get(linkId);
    if (!elements) return null;
    const parts = (elements.bundleParts || []).filter(part => part.line.getAttribute("d"));
    if (!parts.length) return null;
    const keys = new Set(records.map(record => record.key));
    const part = parts.find(part => part.records.some(record => keys.has(record.key))) || parts[0];
    const reference = part.records[0];
    const target = records.find(record => part.records.includes(record)) || reference;
    const dir = reference && target ? (graph.vis(target.from) === graph.vis(reference.from) ? 1 : -1) : 1;
    return { d: part.line.getAttribute("d"), dir, kind: kindOf(part.records) };
  }

  focused(view) {
    const selected = this.graph.selected;
    if (this.focus?.links?.size) return this.focus.links.has(view.linkId);
    if (this.focus?.modules?.size)
      return [view.edge.from, view.edge.to].some(id => this.focus.modules.has(this.graph.vis(id)));
    if (this.focus?.isolate) return false;
    if (selected?.kind === "link") return selected.id === view.linkId;
    if (selected?.kind === "node")
      return [view.edge.from, view.edge.to].some(id => this.graph.vis(id) === selected.id);
    return false;
  }

  /**
   * Screen-space geometry used to choose chip lanes. The overlay boxes only
   * change when the shell does (a panel opens, the window resizes, the view or
   * a module moves), so a signature made of cheap flag reads decides when to
   * re-measure. Reading computed styles for six selectors on every playback
   * cycle forced a style recalc each time, which showed up as a per-cycle
   * frame drop.
   */
  measureScreen(cameraOnly = false) {
    const graph = this.graph;
    const rect = graph.svgRect ? graph.svgRect() : graph.svg?.getBoundingClientRect();
    if (!rect?.width) return null;
    const svg = { left: rect.left, top: rect.top, width: rect.width, height: rect.height,
      right: rect.left + rect.width, bottom: rect.top + rect.height };
    const view = graph.view || { k: 1, x: 0, y: 0 };
    let positions = 0;
    for (const id of graph.nodeEls?.keys() || []) {
      const body = graph.body(id);
      if (body) positions += body.x * .37 + body.y * 1.13 + body.w * 2.7 + body.h * 5.1;
    }
    const shell = `${svg.left}|${svg.top}|${svg.width}|${svg.height}|${this.shellSignature()}`;
    const signature = `${shell}|${view.k}|${view.x}|${view.y}|${positions}`;
    if (this._screen?.signature === signature) return this._screen;
    // Panning the schematic cannot move the HTML toolbar or inspector.
    const overlays = cameraOnly && this._screen?.shell === shell ? this._screen.overlays : this.measureOverlays();
    const bodies = [];
    const rectOf = body => ({
      left: svg.left + view.x + body.x * view.k,
      top: svg.top + view.y + body.y * view.k,
      right: svg.left + view.x + (body.x + body.w) * view.k,
      bottom: svg.top + view.y + (body.y + body.h) * view.k,
    });
    for (const id of graph.nodeEls?.keys() || []) {
      const body = graph.body(id);
      if (body) bodies.push(rectOf(body));
    }
    for (const elements of graph.logicEls?.values() || []) {
      if (elements.helper) bodies.push(rectOf(elements.helper));
    }
    this._screen = { signature, shell, svg, overlays, bodies, view: { ...view } };
    return this._screen;
  }

  measureOverlays() {
    const overlays = [];
    // A splitter drag or a wrapped toolbar can resize an overlay without
    // changing any of the shell flags used by the camera's geometry cache.
    this.overlayResize ??= new ResizeObserver(() => {
      // Layout is current in a resize callback. Refresh the boxes here so
      // the next sampled cycle does not synchronously lay out the whole SVG.
      if (this._screen) this._screen.overlays = this.measureOverlays();
    });
    for (const selector of [".gating-strip", "#eventStrip", ".canvas-tools",
      ".wire-legend", "#inspectorPanel", "#replayPanel"]) {
      const element = document.querySelector(selector);
      if (!element) continue;
      if (!this.observedOverlays?.has(element)) {
        this.observedOverlays ??= new WeakSet();
        this.observedOverlays.add(element);
        this.overlayResize.observe(element);
      }
      const style = getComputedStyle(element);
      if (style.display === "none" || style.visibility === "hidden" || element.hidden) continue;
      const box = element.getBoundingClientRect();
      if (box.width > 0 && box.height > 0) overlays.push(box);
    }
    return overlays;
  }

  /** Cheap "has the shell changed?" probe: class and hidden flags only. */
  shellSignature() {
    const parts = [];
    for (const selector of [".app", ".gating-strip", "#eventStrip", ".canvas-tools",
      ".wire-legend", "#inspectorPanel", "#replayPanel"]) {
      const element = document.querySelector(selector);
      // The gate's activity lamp only changes colour, never its bounds.
      const classes = selector === ".gating-strip" ? element?.className.replace(/\bis-active\b/g, "").trim() : element?.className;
      parts.push(element ? `${element.hidden ? "h" : ""}${classes || ""}` : "-");
    }
    return parts.join("~");
  }

  paint(snapshot, animate) {
    this.ensureLayer();
    this.clear();
    this.scrub = null;
    this.startedAt = performance.now();
    this.runDuration = this.sequenceTotal || this.duration;
    if (!this.enabled) return;
    this.screen = this.measureScreen();
    this._chipRects = [];
    const items = this.plan(snapshot);
    this.lastPainted = items;
    let labels = 0;
    // One chip per sending module keeps the canvas readable when dispatch,
    // IFU and a writeback unit all move data in the same cycle. The panel
    // still lists every handshake.
    const labeledSources = new Set();
    for (const item of items) {
      const { view, d, dir, kind } = item;
      const layer = this.transferLayer(view.linkId);
      const trail = el("path", {
        class: `flow-trail kind-${kind} state-${view.state}`,
        d, "data-flow-link": view.linkId, "data-flow-state": view.state, "data-flow-dir": dir > 0 ? "fwd" : "back",
        ...this.routeAttrs(item),
      }, layer);
      if (view.state === "changed") {
        // Level changes are not transfers: a faint pulse, never a data chip.
        if (animate) this.drawSweep(layer, item, { faint: true });
        continue;
      }
      const source = item.labelKey ?? this.graph.vis(item.row?.from || view.edge?.from || "");
      const focus = this.focused(view);
      let label = ((focus && !item.labelKey) || (labels < this.labelLimit && !labeledSources.has(source))) &&
        (!this.compactChips || labels < this.labelLimit);
      if (label) labeledSources.add(source);
      if (item.wireCaption && view.state === "stalled") {
        if (label) { this.drawWireCaption(item); labels += 1; }
        continue;
      }
      if (view.state === "stalled") {
        this.drawGate(layer, trail, dir, kind, view, item.row);
        if (label) { this.drawStatic(layer, item, { label: true, stalled: true }); labels += 1; }
        continue;
      }
      if (animate) {
        this.drawSweep(layer, item, { faint: false, label });
      } else {
        // Paused or selected: keep the destination chip visible so the value
        // can still be read after the sweep has finished.
        this.drawStatic(layer, item, { label });
      }
      if (label) labels += 1;
    }
    this.drawLevelRoutes(animate);
    this.drawPin();
    this.applyProgramSpotlight();
  }

  drawLevelRoutes(animate) {
    if (this.levelRoutes?.length) {
      for (const item of this.levelRoutes) {
        this.drawLevelRoute(animate, item.route, item.window);
      }
      return;
    }
    this.drawLevelRoute(animate);
  }

  /** Sweep a verified level path; the chip says it is a sample, not a handshake. */
  drawLevelRoute(animate, route = this.levelRoute, window = null) {
    if (!route?.linkId || !this.enabled) return;
    const layer = this.transferLayer(route.linkId);
    // A level route carries its own endpoint order. Using the cycle's global
    // stepEndpoints would orient it by another instruction's request on the
    // same bundle (T2: IFU → router request and router → IFU return).
    const ends = route.from && route.to ? { from: route.from, to: route.to } : null;
    const picked = this.replayRoute(route.linkId, ends) || this.pickBundlePath(route.linkId, []);
    if (!picked) return;
    const item = {
      kind: "level",
      view: {
        state: "level", name: route.label || "level", linkId: route.linkId,
        edge: { from: route.from, to: route.to },
      },
      dir: picked.dir,
      window: window || [0, 1],
      row: {
        from: route.from, to: route.to, validPort: null,
        payload: (route.values || []).map(value => ({
          name: value.name, width: value.width, value: value.value, kind: "level",
        })),
      },
      ...picked,
    };
    // The full route is always highlighted; the sweep only moves along it.
    el("path", {
      class: "flow-trail kind-level state-level", d: picked.d,
      "data-flow-link": route.linkId, "data-flow-state": "level",
      "data-flow-from": route.from || "", "data-flow-to": route.to || "",
    }, layer);
    if (animate && !this.reduced) {
      this.drawSweep(layer, item, { faint: false, label: true });
      return;
    }
    this.drawStatic(layer, item, { label: true });
  }

  /** Static, dashed chip for a sampled value with no handshake. */
  drawPin() {
    const pin = this.pin;
    if (!pin?.linkId || !this.enabled) return;
    const elements = this.graph.linkEls.get(pin.linkId);
    if (!elements) return;
    const parts = (elements.bundleParts || []).filter(part => part.line.getAttribute("d"));
    const line = parts[0]?.line;
    if (!line) return;
    let route;
    try { route = routeGeometry(line, 0.5); } catch { return; }
    if (!route.length) return;
    const station = route[0.5];
    const scale = 1 / Math.max(0.08, this.graph.view?.k || 1);
    const group = el("g", {
      class: "flow-chip pin static", "data-flow-pin": pin.linkId,
    }, this.chipLayer);
    const leader = el("path", { class: "flow-chip-leader" }, group);
    group._chipLeader = leader;
    const body = el("g", { class: "flow-chip-body" }, group);
    const line1 = `${pin.title}${pin.value ? ` = ${pin.value}` : ""}`;
    const box = el("rect", { x: -5, y: -24, width: 10, height: 17, rx: 3 }, body);
    el("text", { x: 0, y: -11.8, "text-anchor": "middle", class: "flow-chip-name" }, body).textContent = line1;
    const width = Math.min(240, Math.max(58, Math.ceil(chipTextMeasure(line1, 7, 600)) + 14));
    box.setAttribute("x", (-width / 2).toFixed(1));
    box.setAttribute("width", width.toFixed(1));
    group._chipWidth = width;
    group._chipHeight = 17;
    group._chipTop = -24;
    group._chipBody = body;
    el("title", {}, group).textContent = `${line1}
${pin.subtitle || ""}
Sampled data, not a completed handshake transfer.`;
    this.placeChip(group, station, scale);
  }

  routeAttrs(item) {
    return {
      "data-flow-from": item?.row?.from || item?.view?.edge?.from || "",
      "data-flow-to": item?.row?.to || item?.view?.edge?.to || "",
    };
  }

  drawSweep(layer, item, { faint, label = false }) {
    const { d, dir, kind, view } = item;
    const attrs = { "data-flow-link": view.linkId, ...this.routeAttrs(item) };
    const casing = el("path", { class: "flow-sweep-casing", d, ...attrs }, layer);
    const sweep = el("path", {
      class: `flow-sweep kind-${kind} state-${faint ? "changed" : view.state}`,
      d, "data-flow-link": view.linkId,
      "data-flow-state": faint ? "changed" : view.state,
      "data-flow-dir": dir > 0 ? "fwd" : "back",
      ...attrs,
    }, layer);
    // The arc-length table is built once per sweep; every frame then samples
    // it in JS instead of asking SVG to rebuild the path geometry.
    const track = item.track || polylineTrack(parsePathPoints(d));
    const length = track ? track.total : 0;
    if (!length) { casing.remove(); sweep.remove(); return; }
    const zoom = Math.max(0.08, this.graph.view?.k || 1);
    const dash = Math.max(8, Math.min(length * 0.55, (faint ? 16 : 34) / zoom));
    const dashScale = this.followValues ? zoom : 1;
    const pattern = `${dash*dashScale} ${(length+dash)*dashScale}`;
    sweep.style.strokeDasharray = pattern;
    casing.style.strokeDasharray = pattern;
    const head = el("circle", { class: `flow-packet kind-${kind}`, r: faint ? 2.8 : 4.6, cx: 0, cy: 0, ...attrs }, layer);
    if (this.reduced) {
      head.style.opacity = "0";
      sweep.style.strokeDasharray = "none";
      casing.style.strokeDasharray = "none";
      if (label) this.drawStatic(layer, item, { label: true });
      return;
    }
    const chip = !faint && label ? this.makeChip(item) : null;
    if (chip) {
      // Solve the lane once at a stable station. The compact tag then follows
      // the packet; re-running collision avoidance every frame was what made
      // labels jump between lanes when they grazed a module.
      const station = track && trackPoint(track, track.total * (dir > 0 ? 0.46 : 0.54));
      if (station) this.placeChip(chip, station, 1 / zoom, { follow: !chip.classList.contains("detail") });
      chip.style.opacity = "0";
    }
    const relay = item.captionRelay;
    if (chip && relay) relay.chip = chip;
    const handoff = relay && item.window[1] < 1;
    this.sweeps.push({
      sweep, casing, head, chip, track, length, dash, dashScale, dir,
      start: performance.now(),
      duration: Math.max(500, faint ? this.duration * 0.7 : this.duration),
      window: item.window || [0, 1],
      faint, handoff, relay, hopTitle:relay ? this.chipTitle(item) : null,
    });
    if (!handoff) this.drawArrival(layer, track, dir, kind);
    this.startTicker();
  }

  startTicker() {
    if (this.raf || this.reduced) return;
    this.tickBound ||= now => this.tick(now);
    this.raf = requestAnimationFrame(this.tickBound);
  }

  tick(now) {
    this.raf = 0;
    let alive = false;
    const global = Math.min(1, Math.max(0, (now - this.startedAt) / Math.max(1, this.runDuration || this.duration)));
    for (const item of this.sweeps) {
      const [from, to] = item.window || [0, 1];
      const progress = Math.min(1, Math.max(0, (global - from) / Math.max(0.001, to - from)));
      this.applySweep(item, progress, global < from);
      if (global < 1) alive = true;
    }
    this.reportProgress(global);
    if (alive) this.raf = requestAnimationFrame(this.tickBound);
  }

  reportProgress(value) {
    // Snap the last frame so the scrubber really ends at 100%.
    const shown = value > 0.99 ? 1 : value;
    if (Math.abs(shown - this.lastProgress) < 0.01) return;
    this.lastProgress = shown;
    this.onProgress?.(shown);
  }

  /** Place one sweep and its chip at a fraction 0..1 of the route. */
  applySweep(item, progress, hidden = false) {
    item.progress = progress;
    item.hidden = hidden;
    // A slightly longer dwell at both ends and a smoothstep between them:
    // the packet eases out of the source and into the receiver instead of
    // crossing the route at a constant, abrupt speed.
    const raw = Math.min(1, Math.max(0, (progress - 0.08) / 0.76));
    const move = raw * raw * (3 - 2 * raw);
    // Non-scaling SVG strokes measure their dash in screen pixels. Keep its
    // leading edge on the value packet even at Fit or on a very short hop.
    const shift = move * (this.followValues ? item.length : item.length+item.dash);
    const offset = item.dir > 0 ? item.dash-shift : shift-item.length;
    const value = `${(offset*item.dashScale).toFixed(2)}px`;
    item.sweep.style.strokeDashoffset = value;
    item.casing.style.strokeDashoffset = value;
    const off = hidden || (item.handoff && progress >= 1);
    if (this.followValues) item.sweep.style.visibility = item.casing.style.visibility = off ? "hidden" : "";
    const travel = Math.min(item.length, shift);
    const distance = item.dir > 0 ? travel : item.length - travel;
    const scale = 1 / Math.max(0.08, this.graph.view?.k || 1);
    // Sample the precomputed polyline. A sweep whose route was rebuilt under
    // it has no track and is simply not followed, as before.
    const point = item.track ? trackPoint(item.track, distance) : null;
    if (point) {
      item.head.setAttribute("transform", `translate(${point.x.toFixed(2)} ${point.y.toFixed(2)}) scale(${scale})`);
      const chip = item.relay?.chip ?? item.chip;
      // Only the current hop writes the shared value card. This also holds
      // when scrubbing backwards or when priority reverses the paint order.
      if (chip && !chip._parkedDuringSweep && (!item.relay || !off)) {
        if (item.relay && chip.dataset.flowLink !== item.sweep.dataset.flowLink) {
          Object.assign(chip.dataset, item.sweep.dataset);
          chip.querySelector("title").textContent = item.hopTitle;
        }
        const lane = item.captionLanes?.[point.segment] ?? item.captionLanes?.[0];
        if (lane && chip._chipLane !== lane.offset) {
          chip._chipLane = lane.offset;
          chip._chipBody.setAttribute("transform",lane.body);
          chip._chipLeader.setAttribute("d",lane.leader);
        }
        this.moveChip(chip, point, scale);
        chip.style.opacity = hidden || (!this.followValues && progress < .02) ? "0" : "1";
        chip.classList.toggle("arrived", !item.handoff && progress >= 0.965);
      }
    }
    item.head.style.opacity = hidden || (item.handoff && progress >= 1) ? "0"
      : progress >= 1 ? (item.faint ? ".22" : ".5") : item.faint ? ".55" : ".95";
  }

  /**
   * Replay the current step's routes from the source. Selecting the same step
   * again must replay it: a static chip at the receiver is not a transfer.
   */
  replayStep() {
    if (!this.enabled) return;
    // Constant on-screen speed: longer routes get more time, with a floor and
    // a ceiling so short hops are still readable and long ones do not crawl.
    let length = 0;
    for (const id of this.stepEndpoints?.keys() || []) {
      length = Math.max(length, this.replayRoute(id)?.length || 0);
    }
    const screen = length * (this.graph.view?.k || 1);
    // Calmer default: a little longer approach, a gentler travel speed and a
    // longer reading dwell at both ends. The speed selector still scales it.
    const base = Math.min(3600, Math.max(780, 320 + screen / 0.32));
    this.duration = Math.min(Math.max(300, base / (this.replaySpeed || 1)), this.maxDuration || Infinity);
    this.scrub = null;
    this.lastProgress = -1;
    this.onProgress?.(0);
    this.lastCycle = null;
    this.sync(true);
    this.startedAt = performance.now();
  }

  setReplaySpeed(speed) {
    this.replaySpeed = Math.max(0.1, Number(speed) || 1);
  }

  /** Scrub the current step: 0 = at the sender, 1 = at the receiver. */
  setProgress(progress) {
    if (!this.sweeps.length) return;
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.scrub = Math.min(1, Math.max(0, progress));
    for (const item of this.sweeps) {
      const [from, to] = item.window || [0, 1];
      const local = Math.min(1, Math.max(0, (this.scrub - from) / Math.max(0.001, to - from)));
      this.applySweep(item, local, this.scrub < from);
    }
    this.reportProgress(this.scrub);
  }

  /** Paused/step view: destination dot and a stable wire tag. */
  drawStatic(layer, item, { label, stalled = false }) {
    const track = item.track || polylineTrack(parsePathPoints(item.d));
    if (!track) return;
    const atEnd = stalled ? item.dir < 0 : item.dir > 0;
    const point = trackPoint(track, atEnd ? track.total : 0);
    const scale = 1 / Math.max(0.08, this.graph.view?.k || 1);
    const dot = el("circle", {
      class: `flow-packet kind-${item.kind} static`,
      r: stalled ? 3 : 4.2, cx: 0, cy: 0,
      transform: `translate(${point.x} ${point.y}) scale(${scale})`,
      "data-flow-link": item.view.linkId, ...this.routeAttrs(item),
    }, layer);
    dot.style.opacity = stalled ? ".35" : ".55";
    if (!label) return;
    const chip = this.makeChip(item, stalled ? "stalled" : "static");
    if (!chip) return;
    if (this.followValues && !stalled) {
      const sink = item.captionRelay?.sink ?? item;
      const guide = sink === item ? track : polylineTrack(parsePathPoints(sink.d));
      this.placeChip(chip, trackPoint(guide, sink.dir > 0 ? guide.total : 0), scale);
      Object.assign(chip.dataset, {flowLink:sink.view.linkId, flowFrom:sink.row.from, flowTo:sink.row.to,
        flowDir:sink.dir > 0 ? "fwd" : "back"});
      if (sink !== item) chip.querySelector("title").textContent = this.chipTitle(sink);
    } else this.placeChip(chip, trackPoint(track, track.total * (item.dir > 0 ? .46 : .54)), scale);
    chip.classList.add("static");
    if (stalled) chip.classList.add("waiting");
  }

  chipData(item) {
    const row = item.row || {};
    const payload = row.payload?.[0] || null;
    const name = payload?.name || row.validPort || String(item.view.name || "").split(".").pop() || "signal";
    const width = payload?.width || (row.validPort ? 1 : 1);
    let value = payload?.value;
    if (value === undefined || value === null) value = item.view.state === "stalled" ? "1" : width === 1 ? "1" : null;
    return {
      name: name.length > 18 ? `${name.slice(0, 17)}…` : name,
      width,
      value: value === null || value === undefined ? "—" : formatValue(value, width),
      from: shortName(row.from || item.view.edge?.from),
      to: shortName(row.to || item.view.edge?.to),
      rawName: name,
    };
  }

  chipTitle(item, data = this.chipData(item), macro) {
    return `${data.from} → ${data.to}
${macro ? `${macro} · ` : ""}${data.rawName} [${data.width}] = ${data.value}${item.row?.validPort ? `
valid port ${item.row.validPort}` : ""}`;
  }

  makeChip(item, mode = "moving") {
    // A stalled handshake is a wait, not an arrived value: keep its compact
    // label so the card cannot look like a completed field transfer.
    const stalled = mode === "stalled" || item.view.state === "stalled";
    const detail = stalled ? null : this.detailFor(item);
    if (detail) return this.makeDetailChip(item, mode, detail);
    const data = this.chipData(item);
    const group = this.chipGroup(item, mode);
    const leader = el("path", { class: "flow-chip-leader" }, group);
    group._chipLeader = leader;
    const body = el("g", { class: "flow-chip-body" }, group);
    const macro = item.wireCaption && stalled ? item.wireCaption + " · WAIT"
      : this.stepDetail?.macro && this.stepDetail.links.has(item.view.linkId)
      ? this.stepDetail.macro : null;
    // One line, no source→sink caption: the route, its arrow and its endpoint
    // modules already say where it goes. The second line used to double the
    // card height without adding evidence the canvas did not already show.
    const waitLine = stalled && !item.wireCaption;
    const height = this.compactChips ? (waitLine ? 23 : data.chipHeight ?? 14) : (waitLine ? 27 : 17);
    const top = -height - (this.compactChips ? 4 : 7);
    const name = item.wireCaption || (this.compactChips ? data.name : `${data.name} [${data.width}]`);
    const separator = data.separator ?? " = ";
    const owner = data.owner ?? item.captionPrefix;
    const value = this.compactChips && /^0x[\da-f ]+$/i.test(data.value)
      ? data.value.replace(/ /g, "").replace(/^0x0+(?=[\da-f])/i, "0x") : data.value;
    const box = el("rect", { x: -5, y: top, width: 10, height, rx: 3 }, body);
    const title = el("text", {
      x: 0, y: top + (this.compactChips ? (waitLine ? 9.7 : height / 2 + 2.7) : stalled ? 11 : 12.2), "text-anchor": "middle",
    }, body);
    if (owner) el("tspan", {class:"flow-chip-owner"}, title).textContent = owner;
    if (macro) {
      el("tspan", { class: "flow-chip-value" }, title).textContent = macro;
    } else {
      el("tspan", { class: "flow-chip-name" }, title).textContent = name;
      el("tspan", { class: "flow-chip-eq" }, title).textContent = separator;
      el("tspan", { class: "flow-chip-value" }, title).textContent = value;
    }
    if (waitLine) {
      el("text", { x: 0, y: top + (this.compactChips ? 19 : 22), "text-anchor": "middle", class: "flow-chip-status" }, body)
        .textContent = "valid=1 · ready=0 · wait";
    }
    // Size the pill from the text advances instead of the rendered box. Keep
    // the width tight: that is what makes a screen-space tag read as a wire
    // label instead of a floating panel.
    const measuredWidth = macro
      ? chipTextMeasure(macro, 7.2, 700)
      : chipTextMeasure(name, 7, 600) +
        chipTextMeasure(separator, 7, 500) + chipTextMeasure(value, 7.2, 700);
    const waitWidth = this.compactChips && waitLine ? chipTextMeasure("valid=1 · ready=0 · wait", 6.4, 700) : 0;
    const width = Math.min(240, Math.max(this.compactChips ? 42 : 58,
      Math.ceil(Math.max(measuredWidth + (owner ? chipTextMeasure(owner, 7, 600) : 0), waitWidth)) + (this.compactChips ? 8 : 14)));
    box.setAttribute("x", (-width / 2).toFixed(1));
    box.setAttribute("width", width.toFixed(1));
    group._chipWidth = width;
    group._chipHeight = height;
    group._chipTop = top;
    group._chipBody = body;
    el("title", {}, group).textContent = this.chipTitle(item,data,macro);
    return group;
  }

  chipGroup(item, mode) {
    const group = el("g", {
      class: `flow-chip kind-${item.kind} state-${item.view.state} ${mode}`,
      "data-flow-link": item.view.linkId,
      "data-flow-state": item.view.state,
      "data-flow-dir": item.dir > 0 ? "fwd" : "back",
      ...this.routeAttrs(item),
    }, this.chipLayer);
    group.style.pointerEvents = "auto";
    group.addEventListener("pointerdown", event => event.stopPropagation());
    group.addEventListener("click", event => {
      event.stopPropagation();
      this.graph.select("link", group.dataset.flowLink);
    });
    return group;
  }

  /**
   * The macro chip answers "which value"; an expanded bundle answers "which
   * field". The card lists the fields of exactly this step (a writeback adds
   * the destination register and the cell it lands in), never another
   * instruction's traffic.
   */
  detailFor(item) {
    const linkId = item.view.linkId;
    if (!this.graph.expanded?.has(linkId)) return null;
    const step = this.stepDetail;
    if (step?.links.has(linkId) && step.fields.length) {
      return { title: step.title, rows: step.fields, note: step.note };
    }
    // Outside replay the expanded bundle still has real payload fields; listing
    // them is better than showing only the widest one.
    const payload = item.row?.payload || [];
    if (payload.length < 2) return null;
    return {
      title: `${shortName(item.row.to || item.view.edge?.to)} · bundle fields`,
      rows: payload.map(field => ({
        name: field.name, width: field.width, value: field.value,
        label: formatValue(field.value, field.width), kind: field.kind,
      })),
      note: "",
    };
  }

  makeDetailChip(item, mode, detail) {
    const rows = detail.rows.slice(0, 6);
    const group = this.chipGroup(item, mode);
    group.classList.add("detail");
    const leader = el("path", { class: "flow-chip-leader" }, group);
    group._chipLeader = leader;
    const body = el("g", { class: "flow-chip-body detail-body" }, group);
    const head = (item.captionPrefix || "") + (detail.title || "Field");
    const rowText = rows.reduce((max, row) => Math.max(max, `${row.name}  ${row.label ?? ""}`.length), 0);
    const width = Math.min(320, Math.max(196, Math.max(rowText * 6.4 + 24, head.length * 9.2 + 26)));
    const rowH = 15, headH = 22, pad = 8;
    const footer = detail.note ? 14 : 0;
    const height = headH + rows.length * rowH + footer + pad;
    const top = -(height + 12);
    el("rect", { x: -width / 2, y: top, width, height, rx: 6 }, body);
    el("text", { x: -width / 2 + 9, y: top + 14, class: "chip-head" }, body).textContent = head;
    rows.forEach((row, index) => {
      const y = top + headH + index * rowH + 10;
      el("text", { x: -width / 2 + 9, y, class: "chip-name" }, body).textContent = row.name;
      const value = el("text", { x: width / 2 - 9, y, "text-anchor": "end",
        class: `chip-value${row.kind ? ` kind-${row.kind}` : ""}${row.before !== undefined && row.before !== null && String(row.before) !== String(row.value) ? " changed" : ""}` }, body);
      value.textContent = row.label ?? formatValue(row.value, row.width);
    });
    if (footer) {
      el("text", { x: -width / 2 + 9, y: top + headH + rows.length * rowH + 11, class: "chip-note" }, body)
        .textContent = detail.note;
    }
    group._chipWidth = width;
    group._chipHeight = height;
    group._chipTop = top;
    group._chipBody = body;
    el("title", {}, group).textContent = [
      head,
      ...rows.map(row => `${row.name} [${row.width}] = ${row.label ?? formatValue(row.value, row.width)}${row.note ? ` · ${row.note}` : ""}`),
      detail.note || "",
      "Expanded bundle field detail; values are sampled directly from this cycle.",
    ].filter(Boolean).join("\n");
    return group;
  }

  chipMagnification() { return 1; }

  /**
   * Choose a tag's lane once, then let it follow the packet with that fixed
   * screen offset. Collision candidates are never re-evaluated per frame:
   * labels move because the packet moves, but they cannot flip lanes when
   * they graze a module or another tag.
   */
  placeChip(chip, point, scale, { follow = false } = {}) {
    if (!chip?._chipBody || !point) return;
    if (chip._chipLane) { this.moveChip(chip, point, scale); return; }
    chip._follow = !!follow;
    chip._station = { x: point.x, y: point.y };
    const magnification = this.chipMagnification();
    const height = (chip._chipHeight || 17) * magnification;
    const width = (chip._chipWidth || 90) * magnification;
    const top = (chip._chipTop ?? -24) * magnification;
    const screen = this.screen;
    const view = this.graph.view || { k: 1, x: 0, y: 0 };
    const px = screen ? screen.svg.left + view.x + point.x * view.k : null;
    const py = screen ? screen.svg.top + view.y + point.y * view.k : null;
    const back = chip.getAttribute("data-flow-dir") === "back";
    const detail = chip.classList.contains("detail");
    const writeback = chip.classList.contains("kind-writeback");
    const lower = [0, height + 14];
    const upper = [0, 0];
    // Compact tags only step above/below their own wire. A horizontal lane
    // would detach the tag from the line it explains, especially when the
    // packet is near the canvas edge. The expanded field card is the one
    // exception: it is a table with a leader back to the route.
    const candidates = detail
      ? (back
        ? [[0, 18], [0, 30], [0, 36], [0, 42], [0, -height - 10], [96, 18], [-96, 18],
          [96, 0], [-96, 0], [0, height + 30], [-192, 18], [192, 18]]
        : [[0, 0], [0, height + 14], [96, 0], [-96, 0], [0, -8],
          [0, height + 32], [96, height + 14], [-96, height + 14], [-192, 0], [192, 0]])
      : (back || writeback
        ? [lower, upper, [0, height + 32], [0, -height - 10]]
        : [upper, lower, [0, -height - 10], [0, height + 32]]);
    let chosen = (back || writeback) ? lower : upper;
    let overlayFree = null;
    let found = false;
    for (const [dx, dy] of candidates) {
      if (px === null) { chosen = [dx, dy]; found = true; break; }
      const left = px + dx - width / 2;
      const topScreen = py + dy + top;
      const outside = topScreen < screen.svg.top + 46 ||
        topScreen + height > screen.svg.top + screen.svg.height - 8;
      const covers = rect => left + width > rect.left && left < rect.right &&
        topScreen + height > rect.top && topScreen < rect.bottom;
      const overlayHit = screen.overlays.some(covers);
      const bodyHit = (screen.bodies || []).some(covers);
      const chipHit = (this._chipRects || []).some(rect =>
        left + width > rect.left - 8 && left < rect.right + 8 &&
        topScreen + height > rect.top - 8 && topScreen < rect.bottom + 8);
      // Best is a free spot; otherwise prefer covering a module body over
      // disappearing under the inspector, which is an opaque overlay.
      if (!outside && !overlayHit && !bodyHit && !chipHit) { chosen = [dx, dy]; found = true; break; }
      if (!outside && !overlayHit && !chipHit && !overlayFree) overlayFree = [dx, dy];
    }
    if (!found && overlayFree) chosen = overlayFree;
    // Compact tags are never yanked sideways to keep them inside the viewport;
    // that is what produced labels floating far away from every wire. They may
    // clip at an edge until the packet moves in. Only the detail card is
    // clamped, because it has a leader and cannot be read when cut by the edge.
    if (px !== null && detail) {
      const left = px + chosen[0] - width / 2;
      if (left < screen.svg.left + 8) chosen[0] += screen.svg.left + 8 - left;
      if (left + width > screen.svg.right - 8) chosen[0] -= left + width - (screen.svg.right - 8);
    }
    chip._chipLane = [chosen[0], chosen[1]];
    const [localX, localY] = chosen.map(offset => offset / magnification);
    chip._chipBody.setAttribute("transform", `translate(${localX.toFixed(1)} ${localY.toFixed(1)})`);
    // Compact tags are centered on their packet with a vertical-only offset,
    // so a short tick back to the route is enough to show the attachment. The
    // expanded field card may also be shifted sideways and keeps a full leader.
    if (chip._chipLeader) {
      const edgeY = (chosen[1] >= 0 ? chosen[1] + top : chosen[1] + top + height) / magnification;
      chip._chipLeader.setAttribute("d", detail
        ? `M 0 0 L ${localX.toFixed(1)} ${edgeY.toFixed(1)}`
        : `M 0 0 L 0 ${edgeY.toFixed(1)}`);
    }
    this.moveChip(chip, point, scale);
    if (px !== null) {
      // Derived from the placement above, not read back from the DOM: the
      // read forced a layout pass for every chip a cycle draws.
      const boxLeft = px + chosen[0] - width / 2, boxTop = py + chosen[1] + top;
      this._chipRects ||= [];
      this._chipRects.push({ chip, left: boxLeft, top: boxTop, right: boxLeft + width, bottom: boxTop + height });
    }
  }

  /**
   * Follow the packet while preserving the lane chosen by placeChip(). Static
   * tags (pin / paused / expanded field card) stay at their station.
   */
  moveChip(chip, point, scale) {
    if (!chip?._chipLane) return;
    const at = chip._follow && point ? point : chip._station;
    if (!at) return;
    chip._point = at;
    const magnification = this.chipMagnification();
    chip.setAttribute("transform", `translate(${at.x.toFixed(2)} ${at.y.toFixed(2)}) scale(${scale * magnification})`);
    // A tag is an annotation, not a click blocker. While it passes over a
    // module body, let pointer events fall through to the module; in open
    // canvas the tag remains clickable for its link evidence.
    const screen = this.screen;
    if (!screen) return;
    const view = this.graph.view || { k: 1, x: 0, y: 0 };
    const px = screen.svg.left + view.x + at.x * view.k;
    const py = screen.svg.top + view.y + at.y * view.k;
    const width = (chip._chipWidth || 90) * magnification;
    const height = (chip._chipHeight || 17) * magnification;
    const top = (chip._chipTop ?? -24) * magnification;
    const left = px + chip._chipLane[0] - width / 2;
    const topScreen = py + chip._chipLane[1] + top;
    const overBody = (screen.bodies || []).some(rect =>
      left + width > rect.left && left < rect.right &&
      topScreen + height > rect.top && topScreen < rect.bottom);
    chip.style.pointerEvents = overBody ? "none" : "auto";
  }

  drawGate(layer, trail, dir, kind, view, row) {
    const scale = this.chipMagnification() / Math.max(0.08, this.graph.view?.k || 1);
    // Park the gate under the receiving module instead of on a possibly very
    // short route: at fit zoom a 100px card cannot fit inside a 30px wire.
    let point = null;
    const receiverId = this.graph.vis(view.edge.to);
    const receiver = receiverId && this.graph.body(receiverId);
    if (receiver && receiver.h) {
      point = { x: receiver.x + receiver.w / 2, y: receiver.y + receiver.h };
    } else {
      try {
        const end = dir > 0 ? 1 : 0;
        point = routeGeometry(trail, end)[end];
      } catch { return; }
    }
    const group = el("g", {
      class: `flow-gate kind-${kind}`,
      transform: `translate(${point.x},${point.y}) scale(${scale})` + (receiver?.h ? " translate(0,20)" : ""),
      "data-flow-link": view.linkId,
      "data-flow-state": "stalled",
    }, layer);
    el("rect", { x: -49, y: -12, width: 98, height: 24, rx: 4 }, group);
    el("path", { class: "flow-gate-icon", d: "M -38 -4 V 4 M -33 -4 V 4" }, group);
    const text = el("text", { x: 5, y: 3, "text-anchor": "middle" }, group);
    text.textContent = "ready=0 · WAIT";
    el("title", {}, group).textContent = `${view.name} · valid=1 ready=0\n${shortName(row?.from || view.edge.from)} → ${shortName(row?.to || view.edge.to)}\nData not transferred; receiver has not accepted.`;
  }

  drawArrival(layer, track, dir, kind) {
    const point = track ? trackPoint(track, dir > 0 ? track.total : 0) : null;
    if (!point) return;
    const scale = 1 / Math.max(0.08, this.graph.view?.k || 1);
    const group = el("g", { class: "flow-arrive-group", transform: `translate(${point.x} ${point.y}) scale(${scale})` }, layer);
    const ring = el("circle", { class: `flow-arrive kind-${kind}`, r: 3 }, group);
    ring.style.animationDelay = `${Math.max(0, this.duration * 0.82)}ms`;
  }

  focusLink(linkId, on = true) {
    for (const item of this.flowElements("[data-flow-link]")) {
      item.classList.toggle("is-focus", !!linkId && on && item.dataset.flowLink === linkId);
    }
  }
}

const shortName = id => String(id || "").split(".").at(-1).replace(/^u_/, "");

function kindOf(records) {
  const kinds = new Set(records.filter(record => !record.via.length).map(record => record.kind));
  for (const kind of ["data", "valid", "writeback", "response", "control", "feedback", "ready"]) {
    if (kinds.has(kind)) return kind;
  }
  return "control";
}


