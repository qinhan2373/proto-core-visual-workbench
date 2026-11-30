// Hardware role, independent of color, orientation, focus and playback.
const datapathLayers = new Set(["instruction", "operand", "writeback", "memory", "response"]);
export const wirePriority = layer => datapathLayers.has(layer) ? 1 : 0;

// Two slices of one driver can share just part of the bus. Name the common bits.
const bitRange = /^(.*?)\[(\d+)(?::(\d+))?\]$/;

function sharedDriver(a, b) {
  if (a === b) return a;
  const m = bitRange.exec(a), n = bitRange.exec(b);
  if (!m) return n?.[1] === a ? b : null;
  if (!n) return m[1] === b ? a : null;
  if (m[1] !== n[1]) return null;
  const range = ([,,first,last = first]) => [Math.min(first,last),Math.max(first,last)];
  const [aMin,aMax] = range(m), [bMin,bMax] = range(n);
  const lo = Math.max(aMin,bMin), hi = Math.min(aMax,bMax);
  return hi < lo ? null : m[1] + "[" + (lo === hi ? lo : hi+":"+lo) + "]";
}

function sharedSignals(a, b) {
  return [...new Set(a.flatMap(src => b.map(other => sharedDriver(src, other))).filter(Boolean))];
}

// A junction needs both a common routed stem and a shared RTL driver. Distinct
// fields deliberately carried in one drawing channel use a separate breakout.
function stemEnd(a, b) {
  if (a[0].x !== b[0].x || a[0].y !== b[0].y) return null;
  let p = a[0], i = 1, j = 1;
  while (i < a.length && j < b.length) {
    const u = a[i], v = b[j];
    if (Math.sign(u.x-p.x) !== Math.sign(v.x-p.x) || Math.sign(u.y-p.y) !== Math.sign(v.y-p.y))
      return p === a[0] ? null : p;
    const du = Math.abs(u.x-p.x) + Math.abs(u.y-p.y);
    const dv = Math.abs(v.x-p.x) + Math.abs(v.y-p.y);
    p = du <= dv ? u : v;
    if (du <= dv) i++;
    if (dv <= du) j++;
  }
  return null; // a receiver pin, rather than an interior tap
}

export function routeBranches(wires) {
  const sources = new Map(), marks = new Map();
  for (const wire of wires) {
    if (!wire.e?.branchSignals?.length && !wire.e?.routeChannel) continue;
    const {from, branchSignals = [], routeChannel} = wire.e;
    if (!sources.has(from)) sources.set(from, []);
    const siblings = sources.get(from);
    for (const other of siblings) {
      const channel = routeChannel && routeChannel === other.e.routeChannel;
      const p = stemEnd(wire.points, other.points);
      if (!p) continue;
      const common = sharedSignals(branchSignals, other.e.branchSignals ?? []);
      if (!common.length && !channel) continue;
      const key = [from,wire.points[0].x,wire.points[0].y,p.x,p.y].join("|");
      if (!marks.has(key)) marks.set(key, {...p,layer:wire.e.layer,owners:new Set(),signals:common});
      const mark = marks.get(key);
      // A mixed bundle has a solid junction only if all participants share bits.
      mark.signals = sharedSignals(mark.signals, common);
      mark.kind = mark.signals.length ? "junction" : "breakout";
      for (const layer of [wire.e.layer,other.e.layer])
        if (wirePriority(layer) > wirePriority(mark.layer)) mark.layer = layer;
      mark.owners.add(wire.e.id).add(other.e.id);
    }
    siblings.push(wire);
  }
  return [...marks.values()];
}

// A main datapath always passes over control and feedback. Among peers,
// cut the vertical at a full crossing, or the through-run at an elbow.
export function crossingGaps(wires, branches = []) {
  const horizontals = [], verticals = [], gaps = new Map();
  const taps = new Map();
  for (const mark of branches) {
    const key = mark.x + "|" + mark.y;
    if (!taps.has(key)) taps.set(key, []);
    taps.get(key).push(mark.owners);
  }
  for (const wire of wires) {
    for (let i = 1; i < wire.points.length; i++) {
      const a = wire.points[i-1], b = wire.points[i];
      if (a.y === b.y && a.x !== b.x)
        horizontals.push({wire, y:a.y, left:Math.min(a.x,b.x), right:Math.max(a.x,b.x)});
      else if (a.x === b.x && a.y !== b.y)
        verticals.push({wire, x:a.x, top:Math.min(a.y,b.y), bottom:Math.max(a.y,b.y)});
    }
  }
  for (const v of verticals) {
    for (const h of horizontals) {
      const x = v.x, y = h.y;
      if (v.wire.net === h.wire.net || x < h.left || x > h.right || y < v.top || y > v.bottom) continue;
      const owners = taps.get(x+"|"+y);
      if (owners?.some(ids => ids.has(v.wire.net) && ids.has(h.wire.net))) continue;
      const vRoom = Math.min(y-v.top,v.bottom-y), hRoom = Math.min(x-h.left,h.right-x);
      if (!vRoom && !hRoom) continue; // two endpoints/corners just touch
      const delta = wirePriority(v.wire.layer) - wirePriority(h.wire.layer);
      const vertical = delta ? delta < 0 : vRoom >= 5 || vRoom >= hRoom;
      const room = vertical ? vRoom : hRoom;
      const radius = delta && room < 4 ? 5 : Math.min(8, room-1);
      if (radius < 2.5) continue;
      const wire = vertical ? v.wire : h.wire;
      if (!gaps.has(wire)) gaps.set(wire, new Map());
      const tracks = gaps.get(wire), axis = vertical ? "y" : "x";
      const track = axis + "|" + (vertical ? x : y);
      if (!tracks.has(track)) tracks.set(track, new Map());
      tracks.get(track).set(vertical ? y : x, {x,y,axis,radius});
    }
  }
  // Preserve a short visible stroke between close crossings. Coincident
  // bundles produce one cut at a location regardless of receiver count.
  for (const [wire,tracks] of gaps) {
    const cuts = [];
    for (const track of tracks.values()) {
      const coords = [...track.keys()].sort((a,b)=>a-b);
      coords.forEach((pos,i) => {
        const {x,y,axis,radius} = track.get(pos);
        const spacing = Math.min(pos-(coords[i-1] ?? -Infinity),(coords[i+1] ?? Infinity)-pos);
        const along = Math.min(radius,Math.max(2.5,(spacing-2)/2));
        cuts.push({x,y,axis,rx:axis==="x" ? along : 5,ry:axis==="y" ? along : 5});
      });
    }
    gaps.set(wire,cuts);
  }
  return gaps;
}

// Union the rectangular cuts, preserving arrowheads, unbroken hit targets
// and the original route used by the editor and probes.
export function crossingClip(points, gaps) {
  const xs = points.map(p => p.x), ys = points.map(p => p.y);
  const top = Math.min(...ys)-12, bottom = Math.max(...ys)+12;
  const edges = [...new Set([Math.min(...xs)-12, Math.max(...xs)+12,
    ...gaps.flatMap(p => [p.x-p.rx, p.x+p.rx])])].sort((a,b) => a-b);
  const bands = [];
  for (let i=1; i<edges.length; i++) {
    const left = edges[i-1], right = edges[i];
    const cuts = gaps.filter(p => p.x-p.rx < right && p.x+p.rx > left).sort((a,b) => (a.y-a.ry)-(b.y-b.ry));
    let y = top;
    for (const cut of cuts) {
      if (cut.y-cut.ry > y) bands.push(`M${left} ${y}H${right}V${cut.y-cut.ry}H${left}Z`);
      y = Math.max(y,cut.y+cut.ry);
    }
    if (y < bottom) bands.push(`M${left} ${y}H${right}V${bottom}H${left}Z`);
  }
  return bands.join(" ");
}
