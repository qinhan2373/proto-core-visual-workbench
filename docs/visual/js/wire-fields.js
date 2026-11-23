// The 2.8–4.8 unit strokes become indistinguishable on a long parallel run.
// A perpendicular crossing or a short shared landing at a port is harmless.
function runs(points) {
  const spans = [];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    const horizontal = a.y === b.y;
    if (!horizontal && a.x !== b.x) continue;
    const lo = Math.min(horizontal ? a.x : a.y, horizontal ? b.x : b.y);
    const hi = Math.max(horizontal ? a.x : a.y, horizontal ? b.x : b.y);
    if (hi - lo > 40) spans.push({horizontal, at: horizontal ? a.y : a.x, lo, hi});
  }
  return spans;
}

function overlaps(a, b) {
  return a.some(x => b.some(y => x.horizontal === y.horizontal && Math.abs(x.at - y.at) < 4 &&
    Math.min(x.hi, y.hi) - Math.max(x.lo, y.lo) > 40));
}

export function lanesCrowdChannel(points, fields, neighbors) {
  const lanes = fields.map(entry => runs(entry.points));
  if (lanes.some((a, i) => lanes.slice(i + 1).some(b => overlaps(a, b)))) return true;
  const spine = runs(points);
  return neighbors.some(entry => {
    const other = runs(entry.points);
    return !overlaps(spine, other) && lanes.some(a => overlaps(a, other));
  });
}

export function visibleFieldGroups(graph, bundle) {
  const allowed = graph.logic?.pins?.[bundle.id];
  return bundle.fieldGroups.map(group => ({
    title: group.title, fields: group.fields.map(id => graph.linkEls.get(id).e)
      .filter(field => !allowed || allowed.includes(field.label))
  })).filter(group => group.fields.length);
}

export function fieldLabel(field) {
  const receiver = field.signals?.[0]?.split(" → ")[1]?.replace("（经组合逻辑）", "").split(".").at(-1);
  return receiver && receiver !== field.label ? field.label + " → " + receiver : field.label;
}
