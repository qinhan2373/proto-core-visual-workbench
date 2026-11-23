// Cut only the visible ink on a vertical through-run. Endpoints, T junctions,
// hit targets, editor guides and trace animations retain their original paths.
export function crossingGaps(wires) {
  const horizontals = [], verticals = [], gaps = new Map();
  const margin = 6;
  for (const wire of wires) {
    const points = wire.points;
    for (let i = 1; i < points.length; i++) {
      const a = points[i-1], b = points[i];
      if (a.y === b.y && Math.abs(a.x-b.x) > 2*margin)
        horizontals.push({wire, y:a.y, left:Math.min(a.x,b.x), right:Math.max(a.x,b.x)});
      else if (a.x === b.x && Math.abs(a.y-b.y) > 2*margin)
        verticals.push({wire, x:a.x, top:Math.min(a.y,b.y), bottom:Math.max(a.y,b.y)});
    }
  }
  for (const {wire,x,top,bottom} of verticals) {
    for (const h of horizontals) {
      if (wire.net === h.wire.net || x <= h.left+margin || x >= h.right-margin ||
          h.y <= top+margin || h.y >= bottom-margin) continue;
      if (!gaps.has(wire)) gaps.set(wire,[]);
      gaps.get(wire).push({x, y:h.y});
    }
  }
  return gaps;
}

// Vector clip of the original stroke, including its arrowheads. Adjacent gaps
// can overlap on dense buses; union their intervals within each vertical strip.
export function crossingClip(points, gaps) {
  const xs = points.map(p => p.x), ys = points.map(p => p.y);
  const top = Math.min(...ys)-12, bottom = Math.max(...ys)+12;
  const edges = [...new Set([Math.min(...xs)-12, Math.max(...xs)+12,
    ...gaps.flatMap(p => [p.x-3.5, p.x+3.5])])].sort((a,b) => a-b);
  const bands = [];
  for (let i=1; i<edges.length; i++) {
    const left = edges[i-1], right = edges[i];
    const cuts = gaps.filter(p => p.x-3.5 < right && p.x+3.5 > left).sort((a,b) => a.y-b.y);
    let y = top;
    for (const cut of cuts) {
      if (cut.y-3.5 > y) bands.push(`M${left} ${y}H${right}V${cut.y-3.5}H${left}Z`);
      y = Math.max(y,cut.y+3.5);
    }
    if (y < bottom) bands.push(`M${left} ${y}H${right}V${bottom}H${left}Z`);
  }
  return bands.join(" ");
}
