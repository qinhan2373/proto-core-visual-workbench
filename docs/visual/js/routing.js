// Deterministic orthogonal routing. The candidate corridors are derived from
// actual variable-size bodies; a visibility-grid search handles blocked pairs.
export const directions = { left: [-1, 0], right: [1, 0], top: [0, -1], bottom: [0, 1] };
const point = (x, y) => ({ x, y });
// Layout coordinates come from a mixture of hand-authored reference geometry,
// scaled symbols and browser pointer movement. Treating those values as exact
// integers leaves tiny 0.01px gaps that become visible as extra handles or
// short diagonal-looking stubs after an edit.
export const EPSILON = 0.1;
// A point that is only close to another point is not necessarily redundant:
// the two points can be the ends of a very short orthogonal lead to a port.
// Removing that lead turns the following segment into an SVG diagonal. Keep
// point identity strict and use EPSILON only for axis recognition/validation.
const same = (a, b) => Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.y - b.y) < 1e-6;
const axis = (a, b) => {
  const dx = Math.abs(a.x - b.x), dy = Math.abs(a.y - b.y);
  if (dx < 1e-6 && dy < 1e-6) return "point";
  if (dy < 1e-6) return "horizontal";
  if (dx < 1e-6) return "vertical";
  return null;
};
const aligned = (a, b, c) => {
  const first = axis(a, b), second = axis(b, c);
  if (!first || first !== second) return false;
  // The outer points must share the same coordinate exactly. If they only
  // differ by a fraction of a pixel, keeping the middle point is what retains
  // an orthogonal (usually tiny) lead instead of creating an SVG diagonal.
  return first === "horizontal" ? a.y === c.y : a.x === c.x;
};
const forward = (a, b, c) => {
  const direction = axis(a, b);
  if (direction === "vertical") return (b.y - a.y) * (c.y - b.y) >= 0;
  if (direction === "horizontal") return (b.x - a.x) * (c.x - b.x) >= 0;
  return false;
};
export function simplify(points) {
  const out = [];
  for (const p of points) {
    if (out.length && same(out.at(-1), p)) continue;
    while (out.length > 1) {
      const a = out.at(-2), b = out.at(-1);
      if (aligned(a, b, p) && forward(a, b, p)) out.pop();
      else break;
    }
    out.push(point(p.x, p.y));
  }
  return out;
}
// Fillet only actual right turns. Tee positions and port coordinates are fixed.
export function roundedPath(points, radii, onBend) {
  const route = simplify(points);
  if (route.length < 3) return pathData(route);
  const xy = p => p.x+" "+p.y;
  let d = "M "+xy(route[0]);
  for (let i = 1; i < route.length-1; i++) {
    const a=route[i-1], b=route[i], c=route[i+1];
    const dx=b.x-a.x, dy=b.y-a.y, ex=c.x-b.x, ey=c.y-b.y;
    const cap=radii?.get(xy(b)) ?? 7;
    if (dx*ex+dy*ey !== 0 || cap===0) {
      d += " L "+xy(b);
      continue;
    }
    const r=Math.min(cap,Math.hypot(dx,dy)/2,Math.hypot(ex,ey)/2);
    onBend?.(xy(b),r);
    d += " L "+(b.x-Math.sign(dx)*r)+" "+(b.y-Math.sign(dy)*r)
      +" Q "+xy(b)+" "+(b.x+Math.sign(ex)*r)+" "+(b.y+Math.sign(ey)*r);
  }
  return d+" L "+xy(route.at(-1));
}
export const pathData = points => simplify(points).map((p, i) => `${i ? "L" : "M"} ${p.x} ${p.y}`).join(" ");
// Hard invariant for the wiring canvas: no diagonal segments. Near-orthogonal
// vectors are snapped to the dominant axis; a genuine diagonal gets one bend
// (horizontal first, then vertical) so the result can only contain H/V runs.
export function orthogonalize(points, tolerance = 0.01) {
  const out = [];
  for (const p of points) {
    if (!out.length) { out.push({ x: p.x, y: p.y }); continue; }
    const a = out.at(-1);
    const dx = p.x - a.x, dy = p.y - a.y;
    if (Math.abs(dx) <= tolerance) { out.push({ x: a.x, y: p.y }); continue; }
    if (Math.abs(dy) <= tolerance) { out.push({ x: p.x, y: a.y }); continue; }
    out.push({ x: p.x, y: a.y }, { x: p.x, y: p.y });
  }
  return simplify(out);
}

export function crosses(points, box, margin = 0) {
  const x0 = box.x - margin, x1 = box.x + box.w + margin;
  const y0 = box.y - margin, y1 = box.y + box.h + margin;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    if (a.x === b.x && a.x > x0 + 1e-6 && a.x < x1 - 1e-6 && Math.max(a.y, b.y) > y0 + 1e-6 && Math.min(a.y, b.y) < y1 - 1e-6) return true;
    if (a.y === b.y && a.y > y0 + 1e-6 && a.y < y1 - 1e-6 && Math.max(a.x, b.x) > x0 + 1e-6 && Math.min(a.x, b.x) < x1 - 1e-6) return true;
  }
  return false;
}
const length = pts => pts.slice(1).reduce((n, p, i) => n + Math.abs(p.x - pts[i].x) + Math.abs(p.y - pts[i].y), 0);
const blocked = (a, b, boxes) => boxes.some(box => crosses([a, b], box));

function gridRoute(a, b, boxes, offset) {
  const xs = [...new Set([a.x, b.x, ...boxes.flatMap(r => [r.x - offset, r.x + r.w + offset])])].sort((u, v) => u - v);
  const ys = [...new Set([a.y, b.y, ...boxes.flatMap(r => [r.y - offset, r.y + r.h + offset])])].sort((u, v) => u - v);
  const nx = xs.length, start = ys.indexOf(a.y) * nx + xs.indexOf(a.x), end = ys.indexOf(b.y) * nx + xs.indexOf(b.x);
  const coords = id => point(xs[id % nx], ys[Math.floor(id / nx)]);
  const dist = new Map([[start, 0]]), prev = new Map(), open = new Set([start]);
  while (open.size) {
    let id, best = Infinity;
    for (const key of open) {
      const p = coords(key), cost = dist.get(key) + Math.abs(p.x - b.x) + Math.abs(p.y - b.y);
      if (cost < best) { best = cost; id = key; }
    }
    if (id === end) {
      const path = [coords(end)];
      while (prev.has(id)) { id = prev.get(id); path.push(coords(id)); }
      return path.reverse();
    }
    open.delete(id);
    const ix = id % nx, iy = Math.floor(id / nx), p = coords(id);
    const next = [ix > 0 ? id - 1 : null, ix < nx - 1 ? id + 1 : null, iy > 0 ? id - nx : null, iy < ys.length - 1 ? id + nx : null].filter(n => n !== null);
    for (const n of next) {
      const q = coords(n);
      if (blocked(p, q, boxes)) continue;
      const cost = dist.get(id) + Math.abs(p.x - q.x) + Math.abs(p.y - q.y);
      if (cost < (dist.get(n) ?? Infinity)) { dist.set(n, cost); prev.set(n, id); open.add(n); }
    }
  }
  return null;
}

export function routeOrthogonal(a, b, boxes, { lane = 0, clearance = 24 } = {}) {
  const va = directions[a.side], vb = directions[b.side];
  const stub = (p, v) => {
    const box = boxes.find(box => box.id === p.owner);
    const x = !box || !v[0] ? p.x : v[0] < 0 ? box.x : box.x + box.w;
    const y = !box || !v[1] ? p.y : v[1] < 0 ? box.y : box.y + box.h;
    let distance = clearance;
    for (const obstacle of boxes) {
      if (obstacle.id === p.owner) continue;
      let gap = Infinity;
      if (v[0] && y > obstacle.y && y < obstacle.y + obstacle.h) gap = v[0] > 0 ? obstacle.x - x : x - obstacle.x - obstacle.w;
      if (v[1] && x > obstacle.x && x < obstacle.x + obstacle.w) gap = v[1] > 0 ? obstacle.y - y : y - obstacle.y - obstacle.h;
      if (gap > 0) distance = Math.min(distance, gap * 0.4);
    }
    return point(x + v[0] * distance, y + v[1] * distance);
  };
  // A concave port can lie inside its body's enclosing rectangle (ALU).
  // Clear that rectangle before routing; the lead itself is outside the
  // actual polygon, and is allowed inside its owner's rectangular envelope.
  const sa = stub(a, va), sb = stub(b, vb);
  const offset = 30 + Math.abs(lane) * 12;
  const candidates = [
    [sa, point(sb.x, sa.y), sb], [sa, point(sa.x, sb.y), sb],
    [sa, point((sa.x + sb.x) / 2 + lane * 12, sa.y), point((sa.x + sb.x) / 2 + lane * 12, sb.y), sb],
    [sa, point(sa.x, (sa.y + sb.y) / 2 + lane * 12), point(sb.x, (sa.y + sb.y) / 2 + lane * 12), sb],
  ];
  for (const r of boxes) {
    for (const x of [r.x - offset, r.x + r.w + offset]) candidates.push([sa, point(x, sa.y), point(x, sb.y), sb]);
    for (const y of [r.y - offset, r.y + r.h + offset]) candidates.push([sa, point(sa.x, y), point(sb.x, y), sb]);
  }
  const valid = candidates.filter(pts => !boxes.some(box => crosses(pts, box)));
  let middle = valid.sort((u, v) => length(u) + u.length * 8 - length(v) - v.length * 8)[0];
  if (!middle) middle = gridRoute(sa, sb, boxes, offset);
  // An invalid drag can make a port inaccessible. Keep the connection visible
  // and explicitly mark it blocked rather than silently claiming a clean route.
  const fallback = [sa, point(sb.x, sa.y), sb];
  const points = simplify([a, ...(middle || fallback), b]);
  const leadBlocked = boxes.some(box => (box.id !== a.owner && crosses([a, sa], box)) || (box.id !== b.owner && crosses([sb, b], box)));
  return { points, blocked: !middle || leadBlocked, detour: points.length > 4 };
}

export function parallelGuide(points, offset) {
  if (!offset) return points;
  const segments = points.slice(1).map((b, i) => {
    const a = points[i], dx = Math.sign(b.x - a.x), dy = Math.sign(b.y - a.y);
    return { a: { x: a.x - dy * offset, y: a.y + dx * offset }, b: { x: b.x - dy * offset, y: b.y + dx * offset }, vertical: dx === 0 };
  });
  const out = [segments[0].a];
  for (let i = 1; i < segments.length; i++) {
    const a = segments[i - 1], b = segments[i];
    if (a.vertical !== b.vertical) out.push({ x: a.vertical ? a.b.x : b.a.x, y: a.vertical ? b.a.y : a.b.y });
    else out.push(a.b, b.a);
  }
  return simplify([...out, segments.at(-1).b]);
}

export function routeOnGuide(a, b, points, boxes, { offset = 0, preserve = false, lane = 0, fixed = false } = {}) {
  const base = simplify(parallelGuide(points, offset)), out = base.map(p => ({ ...p }));
  const last = out.length - 1;
  if (out.length === 2) {
    const horizontal = base[0].y === base[1].y;
    const middle = horizontal ? (base[0].x + base[1].x) / 2 : (base[0].y + base[1].y) / 2;
    out.splice(0, 2, a, horizontal ? { x: middle, y: a.y } : { x: a.x, y: middle }, horizontal ? { x: middle, y: b.y } : { x: b.x, y: middle }, b);
  } else {
    out[0] = a; out[last] = b;
    if (base[0].x === base[1].x) out[1].x = a.x; else out[1].y = a.y;
    if (base[last].x === base[last - 1].x) out[last - 1].x = b.x; else out[last - 1].y = b.y;
  }
  // Signals of one bank can share a port. Snapping the bend onto the pin made
  // every one of them travel the last leg on the same line; keep each lane on
  // its own corridor and jog into the pin just before the edge instead.
  const jog = end => {
    const pin = end ? b : a, at = end ? out.length - 2 : 1;
    const vertical = end ? base[last].x === base[last - 1].x : base[0].x === base[1].x;
    if (!vertical || out.length < 3) return;
    const bend = out[at];
    if (Math.abs(bend.x - pin.x) < 1.5) return;
    const dy = end ? Math.sign(pin.y - bend.y) : Math.sign(bend.y - pin.y);
    if (!dy || Math.abs(bend.y - pin.y) < 26) return;
    const step = pin.y - dy * 22;
    if (end) out.splice(out.length - 1, 0, { x: bend.x, y: step }, { x: pin.x, y: step });
    else out.splice(1, 0, { x: pin.x, y: step }, { x: bend.x, y: step });
  };
  jog(false); jog(true);
  const path = orthogonalize(out);
  // A six-pixel stub between the port and the first bend reads as a kink at
  // normal zoom. Lengthen the first/last lead by moving its short corridor,
  // never by compressing the ribbon spacing.
  const length = (p, q) => Math.abs(p.x - q.x) + Math.abs(p.y - q.y);
  const stretch = atStart => {
    const n = path.length;
    if (n < 4) return;
    const i0 = atStart ? 0 : n - 1, i1 = atStart ? 1 : n - 2, i2 = atStart ? 2 : n - 3, i3 = atStart ? 3 : n - 4;
    const lead = length(path[i0], path[i1]);
    if (lead >= 20) return;
    const horizontal = path[i0].y === path[i1].y;
    const perpendicular = horizontal ? path[i1].x === path[i2].x : path[i1].y === path[i2].y;
    if (!perpendicular) return;
    const second = horizontal ? Math.abs(path[i2].y - path[i1].y) : Math.abs(path[i2].x - path[i1].x);
    const third = horizontal ? Math.abs(path[i3].x - path[i2].x) : Math.abs(path[i3].y - path[i2].y);
    const dir = horizontal ? Math.sign(path[i1].x - path[i0].x) || 1 : Math.sign(path[i1].y - path[i0].y) || 1;
    const delta = Math.min(20 - lead, second * .45, third * .45);
    if (delta <= 0) return;
    if (horizontal) { path[i1].x += dir * delta; path[i2].x += dir * delta; }
    else { path[i1].y += dir * delta; path[i2].y += dir * delta; }
  };
  // A fitted lane owns its lead: stretching it to 20px slides the whole lane
  // onto its neighbour, which is how two fault lanes ended up on one line.
  if (!fixed && !preserve) { stretch(true); stretch(false); }
  const blocked = boxes.some(box => box.id !== a.owner && box.id !== b.owner && crosses(path, box));
  const da = directions[a.side], db = directions[b.side];
  // A lead that runs along the module surface is legal: that is how a fan
  // steps sideways off an edge. Only a lead that points back into the module
  // is broken. Treating the tangential case as broken sent every second lane
  // to the automatic router, which put two signals on one line.
  const along1 = (path[1].x - a.x) * da[0] + (path[1].y - a.y) * da[1];
  const along2 = (path.at(-2).x - b.x) * db[0] + (path.at(-2).y - b.y) * db[1];
  const wrongLead = along1 < -0.5 || along2 < -0.5;
  if ((blocked || wrongLead) && !preserve && !fixed) {
    const fallback = routeOrthogonal(a, b, boxes, { lane });
    return { ...fallback, reference: true, repaired: true };
  }
  return { points: path, blocked, detour: false, reference: true, repaired: false, ...(preserve ? { manual: true } : {}) };
}
