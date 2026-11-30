import { simplify } from "./routing.js?v=5e832a8284d1e9ce";

// Split coincident orthogonal segments at their actual taps. Crossings of
// independent nets do not become junctions. Owner IDs remain available for
// inspection, filtering, and selecting a receiver on the shared conductor.
export function fanoutSegments(entries, groupOf = e => e.classNet ?? e.fanout.group, joinBends = false) {
  const axes = new Map();
  for (const { e, points } of entries) {
    const path = simplify(points);
    for (let i = 1; i < path.length; i++) {
      const a = path[i-1], b = path[i], vertical = a.x === b.x;
      const net = groupOf(e);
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
  // Keep electrical taps separate. A degree-two vertex with the same owners
  // on both sides is one physical conductor, including its rounded elbow.
  if (joinBends) {
    const ends = new Map();
    const key = (part,p) => [part.net,p.x,p.y].join("|");
    for (const part of segments) for (const p of part.points) {
      const k=key(part,p);
      if (!ends.has(k)) ends.set(k,[]);
      ends.get(k).push(part);
    }
    const consumed=new Set(), chains=[];
    for (const part of segments) {
      if (consumed.has(part)) continue;
      consumed.add(part);
      const points=[...part.points];
      const extend=() => {
        let tail=points.at(-1);
        while (ends.get(key(part,tail))?.length===2) {
          const next=ends.get(key(part,tail)).find(s=>!consumed.has(s));
          if (!next || part.owners.length!==next.owners.length || !next.owners.every(id=>part.owners.includes(id))) break;
          consumed.add(next);
          tail=next.points.find(p=>p.x!==tail.x || p.y!==tail.y);
          points.push(tail);
        }
      };
      extend(); points.reverse(); extend(); points.reverse();
      chains.push({...part,points});
    }
    segments.splice(0,segments.length,...chains);
  }
  return { segments, junctions: [...vertices.values()].filter(v => v.count >= 3) };
}
