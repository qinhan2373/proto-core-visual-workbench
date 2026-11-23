import { simplify } from "./routing.js";

// Split coincident orthogonal segments at their actual taps. Crossings of
// independent nets do not become junctions. Owner IDs remain available for
// inspection, filtering, and selecting a receiver on the shared conductor.
export function fanoutSegments(entries) {
  const axes = new Map();
  for (const { e, points } of entries) {
    const path = simplify(points);
    for (let i = 1; i < path.length; i++) {
      const a = path[i-1], b = path[i], vertical = a.x === b.x;
      const net = e.classNet ?? e.fanout.group;
      const fixed = vertical ? a.x : a.y;
      const key = [net, vertical, fixed].join("|");
      if (!axes.has(key)) axes.set(key, { net, fixed, vertical, runs: [] });
      const start = vertical ? a.y : a.x, end = vertical ? b.y : b.x;
      axes.get(key).runs.push({ lo: Math.min(start,end), hi: Math.max(start,end), id: e.id });
    }
  }
  const segments = [], vertices = new Map();
  for (const { net, fixed, vertical, runs } of axes.values()) {
    const stops = [...new Set(runs.flatMap(r => [r.lo, r.hi]))].sort((a,b) => a-b);
    const point = n => vertical ? {x:fixed, y:n} : {x:n, y:fixed};
    for (let i=1; i<stops.length; i++) {
      const lo = stops[i-1], hi = stops[i];
      const owners = [...new Set(runs.filter(r => r.lo <= lo && hi <= r.hi).map(r => r.id))];
      if (!owners.length) continue;
      const ends = [point(lo), point(hi)];
      segments.push({ net, points: ends, owners });
      for (const p of ends) {
        const key = [net,p.x,p.y].join("|");
        if (!vertices.has(key)) vertices.set(key, { ...p, net, count:0, owners:new Set() });
        const vertex = vertices.get(key);
        vertex.count++;
        for (const id of owners) vertex.owners.add(id);
      }
    }
  }
  return { segments, junctions: [...vertices.values()].filter(v => v.count >= 3) };
}
