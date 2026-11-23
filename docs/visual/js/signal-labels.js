// Place names beside their own wires, never on top of a module or another
// caption. Horizontal runs get an above/below label; vertical runs get a side
// label with a short leader. A dense parallel bus makes it impossible to keep
// every caption clear of every neighbouring lane, so covering one is allowed
// but penalised; the opaque caption and the anchor dot still name the exact
// wire. Overview labels stay available through hover and the inspector.
const overlaps = (a, b, pad = 5) => a.x < b.x + b.w + pad && a.x + a.w + pad > b.x && a.y < b.y + b.h + pad && a.y + a.h + pad > b.y;

const crossings = (box, points, margin = 0) => {
  const x0 = box.x - margin, x1 = box.x + box.w + margin;
  const y0 = box.y - margin, y1 = box.y + box.h + margin;
  let count = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    if (a.x === b.x && a.x > x0 && a.x < x1 && Math.max(a.y, b.y) > y0 && Math.min(a.y, b.y) < y1) count++;
    else if (a.y === b.y && a.y > y0 && a.y < y1 && Math.max(a.x, b.x) > x0 && Math.min(a.x, b.x) < x1) count++;
  }
  return count;
};

// When a run is shorter than its name, attach the caption with a short
// orthogonal leader. Neither the caption nor the leader may cover a module.
function shortCallout(wire, runs, boxes, occupied, segments, fits) {
  const { width: w, height: h } = wire;
  const obstacles = [...boxes, ...occupied];
  let best;
  for (const { a, b, length } of runs) {
    if (length < 2) continue;
    const horizontal = a.y === b.y;
    const axis = horizontal ? "x" : "y";
    const size = horizontal ? "w" : "h";
    const half = (horizontal ? w : h) / 2;
    const fractions = new Set([.5, .25, .75, .125, .875]);
    // Fit the label inside the narrow strip between two adjacent bodies.
    // Its centre can be a few pixels away from the midpoint of the wire.
    for (const o of obstacles) {
      for (const edge of [o[axis] - half - 1, o[axis] + o[size] + half + 1]) {
        const fraction = (edge - a[axis]) / (b[axis] - a[axis]);
        if (fraction > .02 && fraction < .98) fractions.add(fraction);
      }
    }
    for (const fraction of fractions) {
      const anchor = { x: a.x + (b.x - a.x) * fraction, y: a.y + (b.y - a.y) * fraction };
      for (const distance of [3, 15, 32, 56, 88]) {
        for (const side of [-1, 1]) {
          const across = side * (distance + (horizontal ? h : w) / 2);
          for (const shift of [0, -.55, .55, -1, 1]) {
            const along = shift * (horizontal ? w : h + 8);
            const cost = distance + Math.abs(along) + 8 * Math.abs(fraction - .5);
            if (best && cost >= best.score) continue;
            const x = anchor.x + (horizontal ? along : across);
            const y = anchor.y + (horizontal ? across : along);
            const box = { x: x - w / 2, y: y - h / 2, w, h };
            if (!fits(box) || boxes.some(o => overlaps(box, o, .5)) || occupied.some(o => overlaps(box, o, 2))) continue;
            const tip = horizontal ? { x, y: y - side * h / 2 } : { x: x - side * w / 2, y };
            const turn = horizontal ? { x: anchor.x, y: tip.y } : { x: tip.x, y: anchor.y };
            const leader = [anchor, turn, tip];
            if (obstacles.some(o => crossings(o, leader))) continue;
            let score = cost;
            for (const other of segments) if (other.key !== wire.key) score += crossings(box, other.points) * 12;
            if (!best || score < best.score) best = { x, y, box, anchor, leader, score };
          }
        }
      }
    }
  }
  return best;
}

export function placeSignalLabels(wires, boxes, { shortCallouts = false, bounds } = {}) {
  const placed = new Map(), occupied = [];
  // Every wire participates in avoidance, including ones that do not get a
  // caption at this zoom level.
  const segments = wires.map(wire => ({ key: wire.key, points: wire.points }));
  const fits = box => !bounds || (box.x >= bounds.left && box.x + box.w <= bounds.right &&
    box.y >= bounds.top && box.y + box.h <= bounds.bottom);
  const ordered = wires.map(wire => {
    const cuts = wire.points.slice(1).map((b, i) => {
      const a = wire.points[i];
      return { a, b, length: Math.hypot(b.x - a.x, b.y - a.y) };
    }).sort((a, b) => b.length - a.length);
    // A short pin-to-pin connection has fewer legal positions than a bus
    // crossing the whole canvas. Reserve its space before labelling long runs.
    const room = shortCallouts ? Math.max(0, ...cuts.map(({ a, b, length }) =>
      length / (a.y === b.y ? wire.width + 36 : wire.height + 24))) : 0;
    return { wire, cuts, room };
  }).sort((a, b) => Number(b.wire.selected) - Number(a.wire.selected) || a.room - b.room || a.wire.key.localeCompare(b.wire.key));
  for (const { wire, cuts } of ordered) {
    const { width: w, height: h } = wire;
    let best;
    for (const segment of cuts) {
      const { a, b } = segment, horizontal = a.y === b.y;
      if (segment.length < (horizontal ? w + 36 : h + 24)) continue;
      const count = Math.max(3, Math.min(15, Math.floor(segment.length / (horizontal ? w + 20 : h + 10))));
      const fractions = [.5, ...Array.from({ length: count }, (_, i) => (i + .5) / count)];
      for (const fraction of fractions) {
        const anchor = { x: a.x + (b.x - a.x) * fraction, y: a.y + (b.y - a.y) * fraction };
        if (horizontal && (Math.abs(anchor.x - a.x) < w / 2 + 12 || Math.abs(anchor.x - b.x) < w / 2 + 12)) continue;
        const offsets = horizontal
          ? [{ dx: 0, dy: -(h / 2 + 2), side: "above", cost: 0 }, { dx: 0, dy: h / 2 + 2, side: "below", cost: 8 }]
          : [{ dx: -(w / 2 + 3), dy: 0, side: "left", cost: 24 }, { dx: w / 2 + 3, dy: 0, side: "right", cost: 26 }];
        for (const offset of offsets) {
          let score = (horizontal ? 0 : 20) + offset.cost + Math.abs(fraction - .5) * 10 - Math.min(segment.length, 2000) / 2000;
          if (best && score >= best.score) continue;
          const x = anchor.x + offset.dx, y = anchor.y + offset.dy;
          const box = { x: x - w / 2, y: y - h / 2, w, h };
          if (!fits(box) || boxes.some(b => overlaps(box, b)) || occupied.some(b => overlaps(box, b))) continue;
          // Dense buses make it impossible to keep every caption off every
          // neighbouring wire. Crossing a parallel wire is acceptable when the
          // opaque caption still names its own wire with a short leader; it is
          // penalised, not forbidden. Label/label and label/module overlaps
          // remain hard constraints.
          for (const other of segments) {
            if (other.key !== wire.key) score += crossings(box, other.points) * (shortCallouts ? 12 : 2.5);
            if (best && score >= best.score) break;
          }
          if (best && score >= best.score) continue;
          const tip = horizontal
            ? { x: anchor.x, y: offset.dy < 0 ? box.y + h : box.y }
            : { x: offset.dx < 0 ? box.x + w : box.x, y: anchor.y };
          best = { x, y, box, anchor, side: offset.side, leader: [anchor, tip], score };
        }
      }
    }
    if (!best && shortCallouts) {
      best = shortCallout(wire, cuts, boxes, occupied, segments, fits);
      // Prefer a slightly smaller adjacent label to a long leader across a row.
      if (!best || best.score > h * 2) {
        const scale = .85;
        const compact = { ...wire, width: w * scale, height: h * scale };
        const near = shortCallout(compact, cuts, boxes, occupied, segments, fits);
        if (near && (!best || near.score + h < best.score)) best = { ...near, scale };
      }
    }
    if (best) { placed.set(wire.key, best); occupied.push(best.box); }
  }
  return placed;
}

// Collapsed writeback bundles are one line carrying three named fields. Put a
// compact field caption beside that line, but only where it clears modules,
// signal captions and other bundle captions. The vertical run is long enough
// to find a free station even when an expanded fault bus crosses it.
export function placeBundleLabels(bundles, boxes, occupied = [], bounds = null) {
  const placed = new Map(), taken = [];
  for (const bundle of bundles) {
    const { width: w, height: h, points } = bundle;
    const cuts = points.slice(1)
      .map((b, i) => ({ a: points[i], b, length: Math.abs(b.y - points[i].y) }))
      .filter(cut => cut.a.x === cut.b.x && cut.length > h + 24)
      .sort((a, b) => b.length - a.length);
    const candidates = [];
    for (const cut of cuts) {
      const fractions = [.12, .28, .5, .72, .9];
      for (const fraction of fractions) {
        const anchor = { x: cut.a.x, y: cut.a.y + (cut.b.y - cut.a.y) * fraction };
        for (const side of [1, -1]) {
          const x = anchor.x + side * (w / 2 + 10);
          const box = { x: x - w / 2, y: anchor.y - h / 2, w, h };
          if (bounds && (box.x < bounds.x0 || box.x + box.w > bounds.x1 || box.y < bounds.y0 || box.y + box.h > bounds.y1)) continue;
          if (boxes.some(b => overlaps(box, b)) || occupied.some(b => overlaps(box, b)) || taken.some(b => overlaps(box, b))) continue;
          const tip = { x: side > 0 ? box.x : box.x + w, y: anchor.y };
          candidates.push({ x, y: anchor.y, box, anchor, side: side > 0 ? "right" : "left",
            leader: [{ x: anchor.x, y: anchor.y }, tip],
            score: (side < 0 ? 6 : 0) + Math.abs(fraction - .22) * 8 });
        }
      }
    }
    const best = candidates.sort((a, b) => a.score - b.score)[0];
    if (best) { placed.set(bundle.key, best); taken.push(best.box); }
  }
  return placed;
}
