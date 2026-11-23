// Detailed fanout follows the editable compact routes. These coordinates are
// derived views; they never change module placement or the saved layout.
const round = (n) => Math.round(n * 100) / 100;
const same = (a, b) =>
  Math.abs(a[0] - b[0]) < 0.02 && Math.abs(a[1] - b[1]) < 0.02;
const key = (p) => p.map(round).join(",");
const distance = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]);
const clean = (path) =>
  path
    .map((p) => p.map(round))
    .filter((p, i, all) => !i || !same(p, all[i - 1]));
const onSegment = (p, a, b) =>
  Math.abs(distance(a, p) + distance(p, b) - distance(a, b)) < 0.02;
const direction = (a, b) => [Math.sign(b[0] - a[0]), Math.sign(b[1] - a[1])];

export const isFanoutTrunk = (relation) =>
  ["cmd-trunk", "operand-trunk"].includes(relation?.id);

// Split only this trunk's segments at its junctions and taps. In particular,
// an unrelated wire crossing the trunk cannot become an electrical junction.
export function fanoutRoute(trunk, tap) {
  const source = trunk.paths[0][0];
  const segments = trunk.paths.flatMap((path) =>
    path.slice(1).map((b, i) => [path[i], b]),
  );
  const vertices = new Map(
    [source, tap, ...trunk.paths.flat()].map((p) => [key(p), p]),
  );
  for (const [a, b] of segments)
    for (const [c, e] of segments) {
      if ((a[0] === b[0]) === (c[0] === e[0])) continue;
      const p = a[0] === b[0] ? [a[0], c[1]] : [c[0], a[1]];
      if (onSegment(p, a, b) && onSegment(p, c, e)) vertices.set(key(p), p);
    }
  const graph = new Map([...vertices.keys()].map((id) => [id, new Map()]));
  for (const [a, b] of segments) {
    const points = [...vertices.values()]
      .filter((p) => onSegment(p, a, b))
      .sort((p, q) => distance(a, p) - distance(a, q));
    for (let i = 1; i < points.length; i++) {
      const first = key(points[i - 1]),
        last = key(points[i]);
      const length = distance(points[i - 1], points[i]);
      graph.get(first).set(last, length);
      graph.get(last).set(first, length);
    }
  }
  const costs = new Map([[key(source), 0]]),
    previous = new Map(),
    pending = new Set(graph.keys());
  while (pending.size) {
    const current = [...pending].sort(
      (a, b) => (costs.get(a) ?? Infinity) - (costs.get(b) ?? Infinity),
    )[0];
    if (!costs.has(current)) break;
    if (current === key(tap)) {
      const route = [vertices.get(current)];
      for (let id = current; previous.has(id); ) {
        id = previous.get(id);
        route.unshift(vertices.get(id));
      }
      return clean(route);
    }
    pending.delete(current);
    for (const [next, length] of graph.get(current)) {
      const cost = costs.get(current) + length;
      if (cost < (costs.get(next) ?? Infinity)) {
        costs.set(next, cost);
        previous.set(next, current);
      }
    }
  }
  throw new Error(`${trunk.id}: branch tap is detached from the trunk`);
}

function shiftedRoute(route, offsets) {
  const segments = route.slice(1).map((b, i) => {
    const a = route[i],
      [dx, dy] = direction(a, b),
      offset = offsets[i];
    return {
      a: [a[0] - dy * offset, a[1] + dx * offset],
      b: [b[0] - dy * offset, b[1] + dx * offset],
      vertical: dx === 0,
    };
  });
  const path = [segments[0].a];
  for (let i = 1; i < segments.length; i++) {
    const a = segments[i - 1],
      b = segments[i];
    if (a.vertical !== b.vertical)
      path.push([a.vertical ? a.b[0] : b.a[0], a.vertical ? b.a[1] : a.b[1]]);
    else path.push(a.b, b.a);
  }
  path.push(segments.at(-1).b);
  return clean(path);
}

function branchAnnotation(path, index, offset, labelFloor = -Infinity) {
  let best = 0;
  for (let i = 1; i < path.length - 1; i++)
    if (distance(path[i], path[i + 1]) > distance(path[best], path[best + 1]))
      best = i;
  const a = path[best],
    b = path[best + 1];
  const vertical = a[0] === b[0],
    [dx, dy] = direction(a, b);
  const from = vertical && dy > 0 ? Math.max(a[1] + 30, labelFloor) : a[1];
  const y = vertical
    ? dy > 0
      ? Math.min(b[1] - 30, from + index * 34)
      : a[1] - Math.min(distance(a, b) - 30, 34 + index * 34)
    : a[1] - 11;
  const x = vertical ? a[0] + (offset >= 0 ? 15 : -15) : (a[0] + b[0]) / 2;
  return {
    label: {
      x,
      y,
      anchor: vertical ? (offset >= 0 ? "start" : "end") : "middle",
    },
    mark: {
      x: (a[0] + b[0]) / 2,
      y: (a[1] + b[1]) / 2,
      a,
      b,
      vertical,
      direction: vertical ? dy : dx,
    },
    tick: vertical
      ? [
          [a[0] - 7, y],
          [a[0] + 7, y],
        ]
      : [
          [x, a[1] - 7],
          [x, a[1] + 7],
        ],
  };
}

function sharedRoute(route, offset, { source = false, target = false } = {}) {
  return clean(
    route.map((p, i) => {
      const shifted = [p[0] + offset, p[1] + offset];
      // Module ports spread along their surface, including ports manually moved
      // to a side edge. The first/last lead must stay orthogonal to that surface.
      if (source && i === 0)
        shifted[p[0] === route[1][0] ? 1 : 0] = p[p[0] === route[1][0] ? 1 : 0];
      if (target && i === route.length - 1) {
        const axis = p[0] === route[i - 1][0] ? 1 : 0;
        shifted[axis] = p[axis];
      }
      return shifted;
    }),
  );
}

export function commandFanoutGeometry(
  trunk,
  branches,
  { labelFloor = -Infinity, mainPitch = 16, sourcePitch = 10, localPitch = 26, groupGap = 0, sourceBounds } = {},
) {
  const routes = branches.map((relation) => {
    const prefix = fanoutRoute(trunk, relation.paths[0][0]);
    const initial = direction(prefix[0], prefix[1] || trunk.paths[0][1]);
    const turn = prefix
      .slice(2)
      .map((p, i) => direction(prefix[i + 1], p))
      .find(([dx, dy]) => initial[0] * dy !== initial[1] * dx);
    const side = turn
      ? Math.sign(initial[0] * turn[1] - initial[1] * turn[0])
      : 1;
    return {
      relation,
      prefix,
      side,
      length: prefix
        .slice(1)
        .reduce((n, p, i) => n + distance(prefix[i], p), 0),
    };
  });
  const extent = side => {
    const list = routes.filter(route => route.side === side);
    return list.reduce((count, route) => count + route.relation.fields.length, 0) + Math.max(0, list.length - 1) * groupGap;
  };
  const positive = extent(1), negative = extent(-1), largestGroup = Math.max(positive, negative);
  // Use the open corridor below the source for wider tracks. Keep the first
  // turn outside the module even when the compact trunk has a short lead.
  const sourceDirection = direction(trunk.paths[0][0], trunk.paths[0][1]);
  let sourceShift = 0;
  if (sourceBounds) {
    const [dx, dy] = sourceDirection, normal = [-dy, dx], source = trunk.paths[0][0];
    const offsets = [[sourceBounds.x, sourceBounds.y], [sourceBounds.x + sourceBounds.w, sourceBounds.y + sourceBounds.h]]
      .map(p => (p[0] - source[0]) * normal[0] + (p[1] - source[1]) * normal[1]);
    const lo = Math.min(...offsets), hi = Math.max(...offsets);
    sourcePitch = Math.min(sourcePitch, (hi - lo) / Math.max(1, positive + negative));
    sourceShift = (lo + hi - (positive - negative) * sourcePitch) / 2;
  }
  const spread = Math.max(
    0,
    largestGroup * mainPitch +
      32 -
      distance(trunk.paths[0][0], trunk.paths[0][1]),
  );
  const result = new Map();
  // Near targets peel off the lower tracks first. Far targets keep their own
  // tracks; an ALU/CSR field never travels beyond its own tap to the LSU.
  for (const side of [-1, 1]) {
    let used = 0;
    for (const { relation, prefix } of routes
      .filter((r) => r.side === side)
      .sort((a, b) => a.length - b.length)) {
      const count = relation.fields.length;
      const branch = clean(relation.paths[0]);
      const full = [...prefix, ...branch.slice(1)];
      result.set(
        relation.id,
        relation.fields.map((field, index) => {
          const mainOffset =
            side * (used + (side > 0 ? count - index : index + 1)) * mainPitch;
          const localOffset = (index - (count - 1) / 2) * localPitch;
          const offsets = [
            ...prefix.slice(1).map((p, i) => {
              const [dx, dy] = direction(prefix[i], p);
              // Keep source ports on the existing outline; the long tracks
              // spread further apart in the open inter-module corridor.
              const offset =
                i === 0 ? (mainOffset / mainPitch) * sourcePitch + sourceShift : mainOffset;
              return (
                offset +
                (dx * sourceDirection[1] - dy * sourceDirection[0]) * spread
              );
            }),
            ...Array(branch.length - 1).fill(-localOffset),
          ];
          const path = shiftedRoute(full, offsets);
          const branchPath = shiftedRoute(
            branch,
            Array(branch.length - 1).fill(-localOffset),
          );
          const labelRow =
            localOffset >= 0 ? index - Math.floor(count / 2) : index;
          return {
            field,
            index,
            path,
            fan: [],
            ...branchAnnotation(branchPath, labelRow, localOffset, labelFloor),
          };
        }),
      );
      used += count + groupGap;
    }
  }
  return result;
}

// The register file has two shared nets. A net is drawn once on the trunk,
// then tapped by every consumer that actually uses that field (CSR: rs1 only).
export function operandFanoutGeometry(trunk, branches) {
  const pitch = 26;
  const routeLength = (path) =>
    path.slice(1).reduce((sum, p, i) => sum + distance(path[i], p), 0);
  const routes = trunk.paths.map((path, i) => {
    if (i === 0) return path;
    const start = routeLength(fanoutRoute(trunk, path[0]));
    const end = routeLength(fanoutRoute(trunk, path.at(-1)));
    return start <= end ? path : [...path].reverse();
  });
  const shared = trunk.fields.map((field, index) => {
    const offset = (index - (trunk.fields.length - 1) / 2) * pitch;
    const paths = routes.map((route, routeIndex) =>
      sharedRoute(route, offset, { source: routeIndex === 0 }),
    );
    const main = paths[0],
      a = main.at(-2),
      b = main.at(-1);
    return {
      field,
      index,
      offset,
      path: main,
      paths,
      fan: [],
      arrows: false,
      label: {
        x: trunk.label?.[0] ?? (a[0] + b[0]) / 2,
        y: (trunk.label?.[1] ?? a[1] - 27) + offset + 16,
        anchor: "middle",
      },
      mark: {
        x: (a[0] + b[0]) / 2,
        y: (a[1] + b[1]) / 2,
        a,
        b,
        vertical: a[0] === b[0],
      },
      junctions: branches
        .filter((r) => r.fields.some((f) => f.name === field.name))
        .map((r) => r.paths[0][0].map((n) => round(n + offset))),
    };
  });
  const consumers = new Map(
    branches.map((relation) => [
      relation.id,
      relation.fields.map((field, index) => {
        const sharedIndex = trunk.fields.findIndex(
          (f) => f.name === field.name,
        );
        const offset = (sharedIndex - (trunk.fields.length - 1) / 2) * pitch;
        const path = sharedRoute(relation.paths[0], offset, { target: true });
        const annotation = branchAnnotation(path, index, offset);
        if (annotation.mark.vertical) {
          const end = annotation.mark.b,
            sign = annotation.mark.direction;
          annotation.label = {
            x: end[0] + 18,
            y: end[1] - sign * (31 + (relation.fields.length - 1 - index) * 34),
            anchor: "start",
          };
        }
        return { field, index, path, fan: [], ...annotation };
      }),
    ]),
  );
  return { shared, consumers };
}

// Trace the used part of each shared net, preserving the offsets and source
// ports of the full drawing. Unused trunk arms are not part of this view.
export function operandFocusGeometry(trunk, branches, accepts) {
  const { shared } = operandFanoutGeometry(trunk, branches);
  return shared.flatMap((geometry) => {
    const targets = branches.filter((branch) =>
      branch.fields.some(
        (field) => field.name === geometry.field.name && accepts(branch, field),
      ),
    );
    if (!targets.length) return [];
    const paths = targets.map((branch) =>
      sharedRoute(fanoutRoute(trunk, branch.paths[0][0]), geometry.offset, {
        source: true,
      }),
    );
    return [
      {
        ...geometry,
        path: paths[0],
        paths,
        junctions: targets.map((branch) =>
          branch.paths[0][0].map((n) => round(n + geometry.offset)),
        ),
      },
    ];
  });
}

export function fanoutBounds(geometry) {
  const coords = geometry.flatMap((g) => [
    ...(g.paths || [g.path]).flat(),
    [g.label.x, g.label.y],
  ]);
  const xs = coords.map(([x]) => x),
    ys = coords.map(([, y]) => y);
  const x = Math.min(...xs) - 240,
    y = Math.min(...ys) - 65;
  return { x, y, w: Math.max(...xs) - x + 240, h: Math.max(...ys) - y + 65 };
}
