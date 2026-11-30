// Geometry edits only: none of these operations can create an RTL connection.
import { directions, simplify, crosses, routeOrthogonal, orthogonalize, EPSILON } from "./routing.js?v=5e832a8284d1e9ce";

import { boundaryPoint } from "./symbols.js?v=5e832a8284d1e9ce";

const sides = Object.keys(directions);
// Sub-pixel offsets from averaged ports or reconnected leads must not turn one
// visual line into several draggable handles. Keep the points, widen matching.
const RUN_TOLERANCE = 2;
const TINY_LEAD = 8;
// Route endpoints are electrical attachment points. Even a small coordinate
// change must rebuild the lead; treating it as equal leaves a visible handle
// detached from the first/last path point after a port drag.
const same = (a, b) => Math.hypot(a.x - b.x, a.y - b.y) < 1e-6;
export const pinKey = (owner, pin) => `pin:${owner}|${pin}`;
export const bundleKey = (link, guide) => `bundle:${link}:${guide || "automatic"}`;

// Return one editable handle per visually straight, monotonic span. The
// stored path may still contain legacy collinear vertices; exposing every
// vertex as a handle makes a straight wire look like several independent
// segments and lets a drag create avoidable kinks.
export function segmentRuns(points) {
  const clean = simplify(points);
  const runs = [];
  let start = 0;
  const orientation = (a, b) => {
    if (Math.abs(a.x - b.x) < RUN_TOLERANCE) return "vertical";
    if (Math.abs(a.y - b.y) < RUN_TOLERANCE) return "horizontal";
    return null;
  };
  for (let i = 1; i < clean.length - 1; i++) {
    const previous = clean[i - 1], current = clean[i], next = clean[i + 1];
    const axis = orientation(previous, current);
    const nextAxis = orientation(current, next);
    if (!axis || !nextAxis) {
      runs.push({ start, end: i });
      start = i;
      continue;
    }
    const along = axis === "vertical" ? "y" : "x";
    const normal = axis === "vertical" ? "x" : "y";
    const sameLine = axis === nextAxis && Math.abs(previous[normal] - current[normal]) < RUN_TOLERANCE &&
      Math.abs(current[normal] - next[normal]) < RUN_TOLERANCE;
    const sameDirection = (current[along] - previous[along]) * (next[along] - current[along]) >= -RUN_TOLERANCE;
    const previousLength = Math.abs(current.x - previous.x) + Math.abs(current.y - previous.y);
    const nextLength = Math.abs(next.x - current.x) + Math.abs(next.y - current.y);
    // Endpoint leads shorter than a tenth of a layout unit are numerical
    // residue from reconnecting a port. Keep the points for electrical
    // orthogonality, but expose the whole visual span as one draggable handle.
    const tinyTurn = Math.min(previousLength, nextLength) < TINY_LEAD;
    if ((!sameLine || !sameDirection) && !tinyTurn) {
      runs.push({ start, end: i });
      start = i;
    }
  }
  runs.push({ start, end: clean.length - 1 });
  return { points: clean, runs };
}

export function projectPort(geometry, target) {
  if (geometry.radius) {
    const {width,height,radius}=geometry;
    const cx=Math.max(radius,Math.min(width-radius,target.x));
    const cy=Math.max(radius,Math.min(height-radius,target.y));
    const dx=target.x-cx, dy=target.y-cy, length=Math.hypot(dx,dy);
    if (length) {
      const side=Math.abs(dx)>=Math.abs(dy) ? (dx<0 ? "left" : "right") : (dy<0 ? "top" : "bottom");
      return {x:(cx+radius*dx/length)/width,y:(cy+radius*dy/length)/height,side};
    }
  }
  let best;
  const area = geometry.outline.slice(1).reduce((sum, p, i) => sum + geometry.outline[i][0] * p[1] - p[0] * geometry.outline[i][1], 0);
  for (let i = 1; i < geometry.outline.length; i++) {
    const [ax, ay] = geometry.outline[i - 1], [bx, by] = geometry.outline[i];
    const dx = bx - ax, dy = by - ay;
    if (!dx && !dy) continue;
    const t = Math.max(0, Math.min(1, ((target.x - ax) * dx + (target.y - ay) * dy) / (dx * dx + dy * dy)));
    const x = ax + t * dx, y = ay + t * dy, distance = Math.hypot(target.x - x, target.y - y);
    const normal = area >= 0 ? [dy, -dx] : [-dy, dx];
    const side = Math.abs(normal[0]) >= Math.abs(normal[1]) ? (normal[0] > 0 ? "right" : "left") : (normal[1] > 0 ? "bottom" : "top");
    if (!best || distance < best.distance) best = { x: Math.max(0, Math.min(1, x / geometry.width)), y: Math.max(0, Math.min(1, y / geometry.height)), side, distance };
  }
  const { distance, ...port } = best;
  return port;
}

export function savedPort(layout, key, geometry, position) {
  const p = layout.wiring?.ports?.[key];
  if (!p) return null;
  const point=geometry.radius ? boundaryPoint(geometry,p.side,["left","right"].includes(p.side) ? p.y : p.x)
    : {x:p.x*geometry.width,y:p.y*geometry.height};
  return {x:position.x+point.x,y:position.y+point.y,side:p.side,owner:p.owner};
}

// Snap every near-straight run to one coordinate. Real steps larger than
// the tolerance are left alone, so a drawn dogleg is never flattened by
// accident. Ports are reattached from their pins after the route is stored.
export function straightenRoute(points, tolerance = 4) {
  const base = simplify(points), { runs } = segmentRuns(points);
  const out = base.map(p => ({ ...p }));
  for (const run of runs) {
    if (run.end <= run.start) continue;
    let normal = "x", best = -1;
    for (let i = run.start; i < run.end; i++) {
      const a = base[i], b = base[i + 1], length = Math.abs(b.x - a.x) + Math.abs(b.y - a.y);
      if (length > best) { best = length; normal = Math.abs(a.y - b.y) <= RUN_TOLERANCE ? "y" : "x"; }
    }
    const values = [];
    for (let i = run.start; i <= run.end; i++) values.push(base[i][normal]);
    const range = Math.max(...values) - Math.min(...values);
    if (range <= 0.01 || range > tolerance) continue;
    const target = base[run.start][normal];
    for (let i = run.start; i <= run.end; i++) out[i][normal] = target;
  }
  return pruneSpurs(orthogonalize(out));
}

// The longest sub-segment of a visual run decides the drag direction. A run
// can start with a short port lead, and using that lead's orientation would
// make a vertical drag compute a zero horizontal amount.
export function runOrientation(points, segment) {
  const base = simplify(points), { runs } = segmentRuns(points);
  const run = runs.find(r => r.start === segment) || runs.find(r => segment >= r.start && segment < r.end) || runs.at(-1);
  if (!run || run.start >= base.length - 1) return "horizontal";
  let best = -1, horizontal = true;
  for (let i = run.start; i < Math.min(run.end, base.length - 1); i++) {
    const a = base[i], b = base[i + 1], length = Math.abs(b.x - a.x) + Math.abs(b.y - a.y);
    if (length > best) { best = length; horizontal = Math.abs(a.y - b.y) <= RUN_TOLERANCE; }
  }
  return horizontal ? "horizontal" : "vertical";
}

export function moveSegment(points, segment, amount) {
  const base = simplify(points), { runs } = segmentRuns(points);
  // A handle represents one visual run, which may contain a short port lead
  // or a tiny step. Take the axis from the longest segment in the run instead
  // of from the clicked sub-segment; otherwise dragging the long horizontal
  // can move only its short vertical lead.
  const run = runs.find(r => r.start === segment) || runs.find(r => segment >= r.start && segment < r.end) || runs.at(-1);
  if (!run || run.start >= base.length - 1) return base;
  const horizontalRun = runOrientation(points, segment) === "horizontal";
  const axis = horizontalRun ? "y" : "x", coordinate = base[run.start][axis];
  // Include short return steps at either end of the run; leaving their far
  // point behind turns the next segment into a diagonal.
  let first = run.start, last = run.end;
  const same = (i, j) => Math.abs(base[i][axis] - coordinate) < RUN_TOLERANCE && Math.abs(base[j][axis] - coordinate) < RUN_TOLERANCE;
  while (first > 0 && same(first - 1, first)) first--;
  while (last < base.length - 1 && same(last, last + 1)) last++;
  const out = base.map(p => ({ ...p }));
  for (let i = first; i <= last; i++) out[i][axis] += amount;
  if (first === 0) out.unshift({ ...base[0] });
  if (last === base.length - 1) out.push({ ...base.at(-1) });
  return orthogonalize(out);
}

export function dogleg(points, segment, distance = 80) {
  const a = points[segment], b = points[segment + 1], horizontal = a.y === b.y;
  const p = { x: a.x + (b.x - a.x) / 3, y: a.y + (b.y - a.y) / 3 };
  const q = { x: a.x + 2 * (b.x - a.x) / 3, y: a.y + 2 * (b.y - a.y) / 3 };
  const shift = horizontal ? { x: 0, y: distance } : { x: distance, y: 0 };
  return simplify([...points.slice(0, segment + 1), p, { x: p.x + shift.x, y: p.y + shift.y },
    { x: q.x + shift.x, y: q.y + shift.y }, q, ...points.slice(segment + 1)]);
}

// A moved endpoint can leave the old corner behind: the path reaches it and
// then doubles back to the new port. A 180-degree spur is never useful in an
// orthogonal drawing, so drop the tip and keep the corridor.
export function pruneSpurs(points, tolerance = 2) {
  const out = points.map(p => ({ ...p }));
  let changed = true;
  while (changed && out.length > 2) {
    changed = false;
    for (let i = 1; i < out.length - 1; i++) {
      const a = out[i - 1], b = out[i], c = out[i + 1];
      const horizontal = Math.abs(a.y - b.y) <= tolerance && Math.abs(b.y - c.y) <= tolerance;
      const vertical = Math.abs(a.x - b.x) <= tolerance && Math.abs(b.x - c.x) <= tolerance;
      if (!horizontal && !vertical) continue;
      const axis = horizontal ? "x" : "y", normal = horizontal ? "y" : "x";
      if ((b[axis] - a[axis]) * (c[axis] - b[axis]) >= 0) continue;
      // A tiny zigzag is still a spur. Only remove it when the two outer
      // points agree on the normal axis (or the next segment is perpendicular),
      // otherwise deleting the tip would leave a diagonal.
      const d = out[i + 2];
      if (Math.abs(a[normal] - c[normal]) > 1e-6) {
        if (d && ((horizontal && Math.abs(d.x - c.x) > 1e-6) || (!horizontal && Math.abs(d.y - c.y) > 1e-6))) continue;
        c[normal] = a[normal];
      }
      out.splice(i, 1);
      i--;
      changed = true;
    }
  }
  return out;
}

// A retracted port sometimes leaves a hairpin: go out, take a sub-10-unit
// step, and come straight back. It is a spur with a parallel offset and is
// invisible at overview zoom, so rebuild the connection instead of keeping it.
export function hasHairpin(points, tolerance = 8) {
  const p = simplify(points);
  for (let i = 0; i + 3 < p.length; i++) {
    const a = p[i], b = p[i + 1], c = p[i + 2], d = p[i + 3];
    if (Math.abs(a.y - b.y) <= 2 && Math.abs(c.y - d.y) <= 2 &&
        (b.x - a.x) * (d.x - c.x) < 0 && Math.abs(b.y - c.y) <= tolerance && Math.abs(a.y - c.y) <= tolerance) return true;
    if (Math.abs(a.x - b.x) <= 2 && Math.abs(c.x - d.x) <= 2 &&
        (b.y - a.y) * (d.y - c.y) < 0 && Math.abs(b.x - c.x) <= tolerance && Math.abs(a.x - c.x) <= tolerance) return true;
  }
  return false;
}

export function routeEntry(points, a, b) {
  return { points: pruneSpurs(orthogonalize(points)), startSide: a.side, endSide: b.side,
    ...(a.owner ? { startOwner: a.owner } : {}), ...(b.owner ? { endOwner: b.owner } : {}) };
}

function orientRoute(entry, a, b) {
  // A display group may change direction when read and writeback paths are
  // separated. Old v3 files have no owners; compare their endpoint distances.
  const distance = (p, q) => Math.abs(p.x - q.x) + Math.abs(p.y - q.y);
  const reverse = entry.startOwner && entry.endOwner ?
    a.owner !== b.owner && entry.startOwner === b.owner && entry.endOwner === a.owner :
    distance(entry.points[0], b) + distance(entry.points.at(-1), a) < distance(entry.points[0], a) + distance(entry.points.at(-1), b);
  return reverse ? { ...entry, points: [...entry.points].reverse(), startSide: entry.endSide, endSide: entry.startSide } : entry;
}

// Keep the saved spine; only the end leads change when a module/port moves.
// Manual corridors are never silently replaced by the automatic router.
// Replace one endpoint and keep the adjacent lead orthogonal. This is used
// while dragging a port, before the route is stored; manualRoute is only the
// fallback for data that was saved by an older version.
export function retargetRoute(points, end, target, side) {
  const pts = points.map(p => ({ ...p }));
  if (pts.length < 2) return pts;
  if (end === 1) {
    pts[pts.length - 1] = { x: target.x, y: target.y };
    const previous = pts[pts.length - 2];
    if (side === "left" || side === "right") previous.y = target.y;
    else previous.x = target.x;
  } else {
    pts[0] = { x: target.x, y: target.y };
    const next = pts[1];
    if (side === "left" || side === "right") next.y = target.y;
    else next.x = target.x;
  }
  return pruneSpurs(orthogonalize(pts));
}

export function manualRoute(entry, a, b, boxes) {
  entry = orientRoute(entry, a, b);
  let points = simplify(entry.points);
  // A straightened route is stored as two points. If the real ports still
  // differ by a few units, keep the long run straight and put the small step
  // next to the port instead of in the middle of the wire.
  if (points.length === 2 && (Math.abs(a.y - b.y) <= 6 || Math.abs(a.x - b.x) <= 6)) {
    const horizontal = ["left", "right"].includes(a.side) && Math.abs(a.y - b.y) <= 6;
    const vertical = ["top", "bottom"].includes(a.side) && Math.abs(a.x - b.x) <= 6;
    if (horizontal || vertical) {
      const dir = horizontal ? Math.sign(b.x - a.x) || 1 : Math.sign(b.y - a.y) || 1;
      const lead = Math.min(18, (horizontal ? Math.abs(b.x - a.x) : Math.abs(b.y - a.y)) / 2);
      const path = horizontal
        ? [a, { x: b.x - dir * lead, y: a.y }, { x: b.x - dir * lead, y: b.y }, b]
        : [a, { x: a.x, y: b.y - dir * lead }, { x: b.x, y: b.y - dir * lead }, b];
      return { points: pruneSpurs(orthogonalize(path)), blocked: false, manual: true, detour: true };
    }
  }
  if (!same(a, points[0]) || !same(b, points.at(-1)) || entry.startSide !== a.side || entry.endSide !== b.side) {
    const stub = p => {
      const v = directions[p.side], box = boxes.find(box => box.id === p.owner);
      const x = !box || !v[0] ? p.x : v[0] < 0 ? box.x : box.x + box.w;
      const y = !box || !v[1] ? p.y : v[1] < 0 ? box.y : box.y + box.h;
      return { x: x + v[0] * 24, y: y + v[1] * 24 };
    };
    const sa = stub(a), sb = stub(b);
    const spine = points.slice(1, -1);
    if (!spine.length) {
      const horizontal = points[0].y === points[1].y;
      const mid = horizontal ? (sa.x + sb.x) / 2 : (sa.y + sb.y) / 2;
      spine.push(horizontal ? { x: mid, y: sa.y } : { x: sa.x, y: mid }, horizontal ? { x: mid, y: sb.y } : { x: sb.x, y: mid });
    }
    const first = spine[0], last = spine.at(-1);
    const firstBend = directions[a.side][0] ? { x: first.x, y: sa.y } : { x: sa.x, y: first.y };
    const lastBend = directions[b.side][0] ? { x: last.x, y: sb.y } : { x: sb.x, y: last.y };
    points = simplify([a, sa, firstBend, ...spine, lastBend, sb, b]);
  }
  const blocked = boxes.some(box => crosses(points.slice(box.id === a.owner ? 1 : 0, box.id === b.owner ? -1 : undefined), box));
  // Render the saved manual corridor as-is. Automatic rebuilding was too
  // aggressive: it silently replaced hand-adjusted routes on load. Repairs
  // now happen only through an explicit action.
  return { points: pruneSpurs(orthogonalize(points)), blocked, manual: true, detour: points.length > 4 };
}

export function validateWiring(wiring) {
  if (!wiring || typeof wiring !== "object" || Array.isArray(wiring)) throw new Error("布线数据无效。");
  const result = { routes: {}, ports: {} };
  if (wiring.trunks !== undefined) {
    if (!Array.isArray(wiring.trunks) || !wiring.trunks.every(id => ["cmd-trunk", "operand-trunk"].includes(id))) throw new Error("手工主干标记无效。");
    result.trunks = [...new Set(wiring.trunks)];
  }
  for (const [key, value] of Object.entries(wiring.routes || {})) {
    if (!/^(?:visible-)?(?:bundle|signal):/.test(key) || !Array.isArray(value?.points) || value.points.length < 2 || value.points.length > 512 ||
        !value.points.every(p => p && Number.isFinite(p.x) && Number.isFinite(p.y)) ||
        !value.points.slice(1).every((p, i) => Math.abs(p.x - value.points[i].x) < EPSILON || Math.abs(p.y - value.points[i].y) < EPSILON) ||
        !sides.includes(value.startSide) || !sides.includes(value.endSide) ||
        [value.startOwner, value.endOwner].some(owner => owner !== undefined && typeof owner !== "string")) throw new Error("手工连线必须是有效的正交路径。");
    const points = simplify(value.points);
    if (points.length < 2) throw new Error("手工连线不能退化为一个点。");
    result.routes[key] = routeEntry(points, { side: value.startSide, owner: value.startOwner }, { side: value.endSide, owner: value.endOwner });
  }
  for (const [key, value] of Object.entries(wiring.ports || {})) {
    if (!/^(?:pin:|(?:visible-)?anchor:)/.test(key) || !value || typeof value.owner !== "string" ||
        ![value.x, value.y].every(n => Number.isFinite(n) && n >= 0 && n <= 1) || !sides.includes(value.side)) throw new Error("端口位置无效。");
    result.ports[key] = { owner: value.owner, x: value.x, y: value.y, side: value.side };
  }
  return result;
}
