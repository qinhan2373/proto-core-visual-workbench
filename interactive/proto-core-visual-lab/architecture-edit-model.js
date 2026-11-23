// Editable geometry is kept separate from the RTL identities and interfaces.
// A layout file contains positions and routes only; it cannot add a connection.
import { catalog } from "./catalog-model.js";
import { symbolOutline } from "./module-symbols.js";
import { architectureLeftExtension } from "./architecture-layout.js";
export const layoutFormat = "proto-core-architecture-layout";
export const clone = (value) => structuredClone(value);
const round = (n) => Math.round(n * 100) / 100;
const same = (a, b) =>
  Math.abs(a[0] - b[0]) < 0.06 && Math.abs(a[1] - b[1]) < 0.06;
const key = (p) => p.map(round).join(",");
const onSegment = (p, a, b) =>
  (Math.abs(a[0] - b[0]) < 0.06 &&
    Math.abs(p[0] - a[0]) < 0.06 &&
    p[1] >= Math.min(a[1], b[1]) - 0.06 &&
    p[1] <= Math.max(a[1], b[1]) + 0.06) ||
  (Math.abs(a[1] - b[1]) < 0.06 &&
    Math.abs(p[1] - a[1]) < 0.06 &&
    p[0] >= Math.min(a[0], b[0]) - 0.06 &&
    p[0] <= Math.max(a[0], b[0]) + 0.06);

export function simplifyPath(path) {
  const out = [];
  for (const p of path) {
    const q = p.map(round);
    if (out.length && out.at(-1)[0] === q[0] && out.at(-1)[1] === q[1])
      continue;
    while (out.length > 1) {
      const a = out.at(-2),
        b = out.at(-1);
      // Keep a turnback: it may be a deliberately routed lead into a port.
      if (
        !(
          (a[0] === b[0] && b[0] === q[0]) ||
          (a[1] === b[1] && b[1] === q[1])
        ) ||
        !onSegment(b, a, q)
      )
        break;
      out.pop();
    }
    out.push(q);
  }
  return out.length > 1 ? out : path.map((p) => p.map(round));
}

// Keep the first/last port and the existing route spine. Moving a port on a
// straight route introduces a dogleg instead of making a diagonal connection.
function reattach(path, start, end) {
  const out = clone(path),
    last = out.length - 1;
  if (out.length === 2) {
    if (start[0] === end[0] || start[1] === end[1]) return [start, end];
    return path[0][0] === path[1][0]
      ? [
          start,
          [start[0], round((start[1] + end[1]) / 2)],
          [end[0], round((start[1] + end[1]) / 2)],
          end,
        ]
      : [
          start,
          [round((start[0] + end[0]) / 2), start[1]],
          [round((start[0] + end[0]) / 2), end[1]],
          end,
        ];
  }
  if (!same(start, path[0])) {
    out[0] = start;
    const axis = path[0][0] === path[1][0] ? 0 : 1;
    out[1][axis] = start[axis];
  }
  if (!same(end, path[last])) {
    out[last] = end;
    const axis = path[last][0] === path[last - 1][0] ? 0 : 1;
    out[last - 1][axis] = end[axis];
  }
  return out;
}

export function createLayoutModel({ nodes, relationships, size, revision }) {
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const relationMap = new Map(relationships.map((r) => [r.id, r]));
  const capture = () => ({
    nodes: Object.fromEntries(
      nodes.map((n) => [
        n.id,
        clone({ x: n.x, y: n.y, w: n.w, h: n.h, body: n.body }),
      ]),
    ),
    routes: Object.fromEntries(
      relationships.map((r) => [
        r.id,
        clone({
          paths: r.paths,
          label: r.label,
          ports: r.layoutPorts || {},
          ...(r.defaultVariant?.paths
            ? { defaultPaths: r.defaultVariant.paths }
            : {}),
        }),
      ]),
    ),
  });
  const defaults = capture();
  const routeKeys = [];
  for (const [id, r] of Object.entries(defaults.routes)) {
    for (const slot of ["paths", ...(r.defaultPaths ? ["defaultPaths"] : [])])
      r[slot].forEach((_, index) =>
        routeKeys.push({
          id,
          slot,
          index,
          family:
            (relationMap.get(id).parent || id) +
            (r.defaultPaths ? `:${slot}` : ""),
        }),
      );
  }
  const pathOf = (doc, route) => doc.routes[route.id][route.slot][route.index];
  const setPath = (doc, route, path) => {
    doc.routes[route.id][route.slot][route.index] = path;
  };
  const slotFor = (id, config) =>
    config === "default" && defaults.routes[id].defaultPaths
      ? "defaultPaths"
      : "paths";
  // Paths retain their endpoint identity even after extra bends are inserted.
  const bindings = new Map();
  for (const route of routeKeys) {
    const path = pathOf(defaults, route),
      ends = [];
    for (const p of [path[0], path.at(-1)]) {
      let binding = null;
      for (const n of nodes) {
        const factor = n.moduleId ? n.w / 520 : 1;
        const port = Object.values(n.anchors).some(([x, y]) =>
          same(p, [n.x + x * factor, n.y + y * factor]),
        );
        const b = n.body;
        const helperEdge =
          !n.moduleId &&
          p[0] >= b.x - 0.06 &&
          p[0] <= b.x + b.w + 0.06 &&
          p[1] >= b.y - 0.06 &&
          p[1] <= b.y + b.h + 0.06 &&
          (Math.abs(p[0] - b.x) < 0.06 ||
            Math.abs(p[0] - b.x - b.w) < 0.06 ||
            Math.abs(p[1] - b.y) < 0.06 ||
            Math.abs(p[1] - b.y - b.h) < 0.06);
        if (port || helperEdge) {
          binding = { id: n.id, x: (p[0] - n.x) / n.w, y: (p[1] - n.y) / n.h };
          break;
        }
      }
      ends.push(binding);
    }
    bindings.set(route, ends);
  }
  const portKey = (route, end) => `${route.slot}:${route.index}:${end}`;
  const effectiveBinding = (doc, route, end) => {
    const base = bindings.get(route)[end];
    return (
      base && { ...base, ...doc.routes[route.id].ports?.[portKey(route, end)] }
    );
  };
  const position = (doc, binding) => {
    const n = doc.nodes[binding.id];
    return [round(n.x + n.w * binding.x), round(n.y + n.h * binding.y)];
  };
  function outline(doc, id, config = "default") {
    const node = nodeMap.get(id),
      g = doc.nodes[id];
    if (node.moduleId) {
      const module = catalog.find(
        (entry) =>
          entry.id ===
          (config === "cache16" && node.cacheModuleId
            ? node.cacheModuleId
            : node.moduleId),
      );
      return symbolOutline(module, {
        orientation: node.symbolOrientation || 0,
      }).map(([x, y]) => [g.x + (x * g.w) / 520, g.y + (y * g.w) / 520]);
    }
    const b = g.body,
      inset = node.kind === "mux" ? (45 * g.w) / defaults.nodes[id].w : 0;
    return [
      [b.x, b.y],
      [b.x + b.w, b.y],
      [b.x + b.w - inset, b.y + b.h],
      [b.x + inset, b.y + b.h],
      [b.x, b.y],
    ];
  }
  function project(doc, id, point, config) {
    const polygon = outline(doc, id, config);
    let result = null;
    polygon.slice(1).forEach((b, i) => {
      const a = polygon[i],
        dx = b[0] - a[0],
        dy = b[1] - a[1],
        length = dx * dx + dy * dy;
      const t = Math.max(
        0,
        Math.min(
          1,
          ((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / (length || 1),
        ),
      );
      const q = [round(a[0] + t * dx), round(a[1] + t * dy)],
        distance = Math.hypot(q[0] - point[0], q[1] - point[1]);
      if (!result || distance < result.distance)
        result = { point: q, distance, a, b };
    });
    return result;
  }
  const junctions = [];
  for (const route of routeKeys) {
    const path = pathOf(defaults, route);
    for (const end of [0, 1]) {
      if (bindings.get(route)[end]) continue;
      const point = end ? path.at(-1) : path[0];
      const joined = routeKeys.some(
        (other) =>
          other !== route &&
          other.family === route.family &&
          pathOf(defaults, other).some(
            (b, i, all) => i && onSegment(point, all[i - 1], b),
          ),
      );
      if (joined) junctions.push({ route, end });
    }
  }
  function apply(doc) {
    for (const [id, geometry] of Object.entries(doc.nodes))
      Object.assign(nodeMap.get(id), clone(geometry));
    for (const [id, geometry] of Object.entries(doc.routes)) {
      const r = relationMap.get(id);
      r.paths = clone(geometry.paths);
      r.label = clone(geometry.label);
      r.layoutPorts = clone(geometry.ports || {});
      if (geometry.defaultPaths)
        r.defaultVariant.paths = clone(geometry.defaultPaths);
    }
  }
  function validate(input) {
    if (!input || typeof input !== "object")
      throw new Error("布局文件内容无效");
    const doc = { nodes: {}, routes: {} };
    const finite = (x) => typeof x === "number" && Number.isFinite(x);
    const point = (p) =>
      Array.isArray(p) &&
      p.length === 2 &&
      p.every(finite) &&
      p[0] >= 0 &&
      p[0] <= size.width &&
      p[1] >= 0 &&
      p[1] <= size.height;
    if (
      Object.keys(input.nodes || {}).length !== nodes.length ||
      Object.keys(input.routes || {}).length !== relationships.length
    )
      throw new Error("布局模块或连线数量与当前版本不符");
    for (const n of nodes) {
      const g = input.nodes[n.id],
        b = g?.body;
      if (
        !g ||
        ![g.x, g.y, g.w, g.h, b?.x, b?.y, b?.w, b?.h].every(finite) ||
        b.w < 80 ||
        b.h < 35 ||
        !point([b.x, b.y]) ||
        !point([b.x + b.w, b.y + b.h])
      )
        throw new Error(`模块位置或尺寸无效：${n.id}`);
      const base = defaults.nodes[n.id],
        scale = g.w / base.w;
      if (
        Math.abs(g.h - base.h * scale) > 0.15 ||
        Math.abs(b.w - base.body.w * scale) > 0.15 ||
        Math.abs(b.h - base.body.h * scale) > 0.15 ||
        Math.abs(b.x - g.x - (base.body.x - base.x) * scale) > 0.15 ||
        Math.abs(b.y - g.y - (base.body.y - base.y) * scale) > 0.15
      )
        throw new Error(`模块轮廓比例无效：${n.id}`);
      doc.nodes[n.id] = clone({ x: g.x, y: g.y, w: g.w, h: g.h, body: b });
    }
    for (const r of relationships) {
      const g = input.routes[r.id],
        base = defaults.routes[r.id];
      if (!g || !!g.defaultPaths !== !!base.defaultPaths)
        throw new Error(`连线配置无效：${r.id}`);
      const out = { ports: {} };
      for (const [id, value] of Object.entries(g.ports || {})) {
        const [slot, pathIndex, end] = id.split(":");
        const route = routeKeys.find(
          (route) =>
            route.id === r.id &&
            route.slot === slot &&
            route.index === Number(pathIndex),
        );
        const base = route && bindings.get(route)[Number(end)];
        if (
          !base ||
          !["0", "1"].includes(end) ||
          !finite(value?.x) ||
          !finite(value?.y)
        )
          throw new Error(`端点位置无效：${r.id}`);
        const port = position(doc, { ...base, x: value.x, y: value.y });
        if (
          !point(port) ||
          Math.min(
            project(doc, base.id, port, "default").distance,
            project(doc, base.id, port, "cache16").distance,
          ) > 0.1
        )
          throw new Error(`端点必须位于原模块的边界：${r.id}`);
        out.ports[id] = { x: value.x, y: value.y };
      }
      for (const slot of [
        "paths",
        ...(base.defaultPaths ? ["defaultPaths"] : []),
      ]) {
        if (!Array.isArray(g[slot]) || g[slot].length !== base[slot].length)
          throw new Error(`连线路径数量无效：${r.id}`);
        out[slot] = g[slot].map((path) => {
          if (
            !Array.isArray(path) ||
            path.length < 2 ||
            path.length > 200 ||
            !path.every(point) ||
            path.every((p) => same(p, path[0])) ||
            path.some(
              (p, i) => i && p[0] !== path[i - 1][0] && p[1] !== path[i - 1][1],
            )
          )
            throw new Error(`连线必须位于画布内并保持直角：${r.id}`);
          return clone(path);
        });
      }
      if (
        g.label !== null &&
        (!Array.isArray(g.label) ||
          g.label.length !== 3 ||
          !point(g.label.slice(0, 2)) ||
          g.label[2] !== base.label?.[2])
      )
        throw new Error(`连线标签无效：${r.id}`);
      out.label = clone(g.label);
      doc.routes[r.id] = out;
    }
    for (const route of routeKeys) {
      const path = pathOf(doc, route);
      bindings.get(route).forEach((base, i) => {
        const binding = effectiveBinding(doc, route, i);
        if (binding && !same(i ? path.at(-1) : path[0], position(doc, binding)))
          throw new Error(`连线端点已脱离模块：${route.id}`);
      });
    }
    for (const { route, end } of junctions) {
      const path = pathOf(doc, route),
        point = end ? path.at(-1) : path[0];
      if (
        !routeKeys.some(
          (other) =>
            other !== route &&
            other.family === route.family &&
            pathOf(doc, other).some(
              (b, i, all) => i && onSegment(point, all[i - 1], b),
            ),
        )
      )
        throw new Error(`分支已脱离主干：${route.id}`);
    }
    return doc;
  }
  // Only explicit endpoints / shared corners in the same bundle are linked.
  // An ordinary crossing of two unrelated connections never creates a net.
  function propagate(before, after, movements, except = null) {
    for (const route of routeKeys) {
      if (route === except || except?.has?.(route)) continue;
      const changes = movements.get(route.family);
      if (!changes) continue;
      const original = pathOf(before, route),
        current = pathOf(after, route);
      const bound = bindings.get(route);
      const start = !bound[0] && changes.get(key(original[0]));
      const end = !bound[1] && changes.get(key(original.at(-1)));
      let updated = reattach(
        current,
        start || current[0],
        end || current.at(-1),
      );
      if (updated.length === original.length) {
        for (let i = 1; i < original.length - 1; i++) {
          const target = changes.get(key(original[i]));
          if (!target) continue;
          updated[i] = clone(target);
        }
        // Preserve right angles around a shared corner that moved on both axes.
        const repaired = [updated[0]];
        for (let i = 1; i < updated.length; i++) {
          const a = repaired.at(-1),
            b = updated[i];
          if (a[0] !== b[0] && a[1] !== b[1])
            repaired.push(
              original[i - 1][0] === original[i][0]
                ? [a[0], b[1]]
                : [b[0], a[1]],
            );
          repaired.push(b);
        }
        updated = repaired;
      }
      setPath(after, route, updated);
    }
  }
  function moveNode(before, id, dx, dy, scale = 1) {
    const after = clone(before),
      n = before.nodes[id],
      g = after.nodes[id],
      b = n.body;
    scale = Math.max(
      80 / b.w,
      35 / b.h,
      Math.min(scale, (size.width - b.x) / b.w, (size.height - b.y) / b.h),
    );
    dx = Math.max(-b.x, Math.min(dx, size.width - b.x - b.w * scale));
    dy = Math.max(-b.y, Math.min(dy, size.height - b.y - b.h * scale));
    const bx = b.x + dx,
      by = b.y + dy;
    Object.assign(g, {
      x: bx - (b.x - n.x) * scale,
      y: by - (b.y - n.y) * scale,
      w: n.w * scale,
      h: n.h * scale,
      body: { x: bx, y: by, w: b.w * scale, h: b.h * scale },
    });
    const movements = new Map();
    for (const route of routeKeys) {
      const path = pathOf(before, route),
        bound = [
          effectiveBinding(before, route, 0),
          effectiveBinding(before, route, 1),
        ];
      if (!bound.some((b) => b?.id === id)) continue;
      const out = reattach(
        path,
        bound[0]?.id === id ? position(after, bound[0]) : path[0],
        bound[1]?.id === id ? position(after, bound[1]) : path.at(-1),
      );
      setPath(after, route, out);
      if (path.length === out.length) {
        const changes = movements.get(route.family) || new Map();
        path.forEach((p, i) => {
          if (!same(p, out[i])) changes.set(key(p), out[i]);
        });
        movements.set(route.family, changes);
      }
    }
    propagate(before, after, movements);
    return after;
  }
  function routeFor(id, config, index) {
    return routeKeys.find(
      (r) => r.id === id && r.slot === slotFor(id, config) && r.index === index,
    );
  }
  function endpointInfo(doc, id, config, index, end) {
    const route = routeFor(id, config, index),
      binding = effectiveBinding(doc, route, end);
    return binding
      ? { node: binding.id, point: position(doc, binding), draggable: true }
      : { draggable: false };
  }
  function attachSurface(doc, route, end, projection, nodeId) {
    const reversed = end === 0,
      original = pathOf(doc, route);
    const work = clone(reversed ? [...original].reverse() : original);
    work.pop();
    const b = doc.nodes[nodeId].body;
    const inside = (p) =>
      p[0] > b.x + 0.1 &&
      p[0] < b.x + b.w - 0.1 &&
      p[1] > b.y + 0.1 &&
      p[1] < b.y + b.h - 0.1;
    while (work.length > 1 && inside(work.at(-1))) work.pop();
    const target = projection.point,
      p = work.at(-1),
      dx = projection.b[0] - projection.a[0],
      dy = projection.b[1] - projection.a[1];
    const axis = Math.abs(dy) >= Math.abs(dx) ? 0 : 1,
      sign = axis === 0 ? Math.sign(dy) : -Math.sign(dx);
    const lead = clone(target);
    lead[axis] = Math.max(
      0,
      Math.min(axis === 0 ? size.width : size.height, lead[axis] + sign * 80),
    );
    const corner = axis === 0 ? [lead[0], p[1]] : [p[0], lead[1]];
    const crosses = (a, z) =>
      a[1] === z[1]
        ? a[1] > b.y + 0.1 &&
          a[1] < b.y + b.h - 0.1 &&
          Math.max(a[0], z[0]) > b.x + 0.1 &&
          Math.min(a[0], z[0]) < b.x + b.w - 0.1
        : a[0] > b.x + 0.1 &&
          a[0] < b.x + b.w - 0.1 &&
          Math.max(a[1], z[1]) > b.y + 0.1 &&
          Math.min(a[1], z[1]) < b.y + b.h - 0.1;
    if (crosses(p, corner) || crosses(corner, lead)) {
      if (axis === 0) {
        const y =
          Math.abs(p[1] - b.y) < Math.abs(p[1] - b.y - b.h)
            ? b.y - 80
            : b.y + b.h + 80;
        work.push([p[0], y], [lead[0], y]);
      } else {
        const x =
          Math.abs(p[0] - b.x) < Math.abs(p[0] - b.x - b.w)
            ? b.x - 80
            : b.x + b.w + 80;
        work.push([x, p[1]], [x, lead[1]]);
      }
    } else work.push(corner);
    work.push(lead, target);
    setPath(doc, route, reversed ? work.reverse() : work);
  }
  function moveEndpoint(before, id, config, index, end, target) {
    const route = routeFor(id, config, index),
      binding = effectiveBinding(before, route, end);
    if (!binding) throw new Error("主干汇合点请通过拖动线段调整");
    const after = clone(before),
      projection = project(after, binding.id, target, config),
      n = after.nodes[binding.id];
    after.routes[id].ports[portKey(route, end)] = {
      x: (projection.point[0] - n.x) / n.w,
      y: (projection.point[1] - n.y) / n.h,
    };
    attachSurface(after, route, end, projection, binding.id);
    return after;
  }
  function moveSegment(before, id, config, index, segment, amount) {
    const after = clone(before),
      route = routeFor(id, config, index);
    const path = pathOf(before, route),
      a = path[segment],
      b = path[segment + 1];
    const axis = a[0] === b[0] ? 0 : 1;
    const family = routeKeys.filter((r) => r.family === route.family);
    const spans = [{ route, segment, a, b }];
    // Both halves of a bus are one corridor. Move all connected collinear
    // spans together so that the junction at the source does not split it.
    for (let next = 0; next < spans.length; next++) {
      const span = spans[next];
      for (const other of family)
        pathOf(before, other)
          .slice(1)
          .forEach((d, i) => {
            const c = pathOf(before, other)[i];
            if (
              (c[0] === d[0] ? 0 : 1) !== axis ||
              c[axis] !== a[axis] ||
              spans.some((s) => s.route === other && s.segment === i)
            )
              return;
            if (
              onSegment(c, span.a, span.b) ||
              onSegment(d, span.a, span.b) ||
              onSegment(span.a, c, d) ||
              onSegment(span.b, c, d)
            )
              spans.push({ route: other, segment: i, a: c, b: d });
          });
    }
    const changes = new Map(),
      translated = new Set(spans.map((s) => s.route));
    for (const candidate of translated) {
      const original = pathOf(before, candidate),
        out = clone(original),
        bound = bindings.get(candidate);
      for (const span of spans.filter((s) => s.route === candidate))
        for (const i of [span.segment, span.segment + 1]) {
          out[i][axis] = round(original[i][axis] + amount);
          changes.set(key(original[i]), out[i]);
        }
      if (bound[0] && !same(out[0], original[0]))
        out.unshift(clone(original[0]));
      if (bound[1] && !same(out.at(-1), original.at(-1)))
        out.push(clone(original.at(-1)));
      setPath(after, candidate, out);
    }
    // Branch tips anywhere on the translated trunk follow its new corridor.
    for (const candidate of routeKeys.filter(
      (r) => r.family === route.family,
    )) {
      const points = pathOf(before, candidate),
        ends = bindings.get(candidate);
      points.forEach((p, i) => {
        if ((i === 0 && ends[0]) || (i === points.length - 1 && ends[1]))
          return;
        if (spans.some((s) => onSegment(p, s.a, s.b))) {
          const q = clone(p);
          q[axis] = round(q[axis] + amount);
          changes.set(key(p), q);
        }
      });
    }
    propagate(before, after, new Map([[route.family, changes]]), translated);
    if (after.routes[id].label)
      after.routes[id].label[axis] = round(
        after.routes[id].label[axis] + amount,
      );
    return after;
  }
  function dogleg(before, id, config, index, segment) {
    const after = clone(before),
      route = routeFor(id, config, index),
      path = pathOf(after, route);
    const a = path[segment],
      b = path[segment + 1],
      horizontal = a[1] === b[1];
    const axis = horizontal ? 0 : 1,
      other = 1 - axis;
    const p = clone(a),
      q = clone(a);
    p[axis] = round(a[axis] + (b[axis] - a[axis]) / 3);
    q[axis] = round(a[axis] + ((b[axis] - a[axis]) * 2) / 3);
    const p2 = clone(p),
      q2 = clone(q);
    p2[other] += 100;
    q2[other] += 100;
    path.splice(segment + 1, 0, p, p2, q2, q);
    const changes = new Map();
    for (const candidate of routeKeys.filter(
      (r) => r.family === route.family,
    )) {
      const original = pathOf(before, candidate),
        bound = bindings.get(candidate);
      original.forEach((point, i) => {
        if ((i === 0 && bound[0]) || (i === original.length - 1 && bound[1]))
          return;
        if (onSegment(point, p, q)) {
          const target = clone(point);
          target[other] += 100;
          changes.set(key(point), target);
        }
      });
    }
    propagate(before, after, new Map([[route.family, changes]]), route);
    return after;
  }
  function finish(doc) {
    const out = clone(doc);
    for (const route of routeKeys)
      setPath(out, route, simplifyPath(pathOf(out, route)));
    return validate(out);
  }
  function encode(doc) {
    return {
      format: layoutFormat,
      version: 5,
      revision,
      canvas: clone(size),
      geometry: validate(doc),
    };
  }
  function upgradeControlRoutes(doc, correctClear = true) {
    // Earlier drawings incorrectly routed fault clear through fault_ctrl and
    // joined the three independent idle inputs outside it. Retain all user
    // geometry except these corrected routes, rebuilding them at the saved
    // module positions. v3's separate mask helper is folded into this relation;
    // fault connections are now one expandable bundle per module pair.
    delete doc.nodes["score-mask"];
    delete doc.routes["score-clear-inputs"];
    let routed = clone(defaults);
    for (const [id, geometry] of Object.entries(doc.nodes)) {
      const target = geometry.body,
        current = routed.nodes[id].body;
      routed = moveNode(
        routed,
        id,
        target.x - current.x,
        target.y - current.y,
        target.w / current.w,
      );
    }
    for (const id of [
      ...(correctClear ? ["score-clear"] : []),
      "fault-bru",
      "fault-lsu",
      "fault-csr",
    ])
      doc.routes[id] = clone(routed.routes[id]);
    const idle = doc.routes.drain;
    doc.routes.drain = {
      paths: [clone(idle.paths[0])],
      label: clone(defaults.routes.drain.label),
      ports: Object.fromEntries(
        Object.entries(idle.ports || {}).filter(([id]) =>
          /^paths:0:[01]$/.test(id),
        ),
      ),
    };
    delete doc.routes.events;
    delete doc.routes.trap;
    return doc;
  }
  function decode(file) {
    if (
      file?.format === layoutFormat &&
      file.version === 1 &&
      file.revision === revision &&
      file.canvas?.width === 6800 &&
      file.canvas?.height === size.height
    ) {
      const doc = clone(file.geometry);
      for (const n of Object.values(doc.nodes)) {
        n.x += architectureLeftExtension;
        n.body.x += architectureLeftExtension;
      }
      for (const r of Object.values(doc.routes)) {
        r.ports = {};
        for (const slot of [
          "paths",
          ...(r.defaultPaths ? ["defaultPaths"] : []),
        ])
          r[slot] = r[slot].map((path) =>
            path.map(([x, y]) => [round(x + architectureLeftExtension), y]),
          );
        if (r.label) r.label[0] += architectureLeftExtension;
      }
      const old = doc.nodes.fault,
        base = defaults.nodes.fault,
        factor = old.body.w / 440;
      const left = Math.min(old.body.x, size.width - base.body.w * factor),
        top = Math.min(old.body.y, size.height - base.body.h * factor);
      doc.nodes.fault = {
        x: left - (base.body.x - base.x) * factor,
        y: top - (base.body.y - base.y) * factor,
        w: base.w * factor,
        h: base.h * factor,
        body: {
          x: left,
          y: top,
          w: base.body.w * factor,
          h: base.body.h * factor,
        },
      };
      upgradeControlRoutes(doc);
      for (const route of routeKeys)
        for (const end of [0, 1]) {
          const binding = bindings.get(route)[end];
          if (binding?.id === "fault") {
            const target = position(doc, binding),
              projection = project(doc, "fault", target, "default");
            attachSurface(doc, route, end, projection, "fault");
          }
        }
      const gates = doc.nodes.gates.body;
      const migrated =
        Math.abs(gates.x - 250 - architectureLeftExtension) < 0.1 &&
        gates.y === 1600
          ? moveNode(doc, "gates", 0, 300)
          : doc;
      return finish(migrated);
    }
    if (
      file?.format === layoutFormat &&
      [2, 3, 4].includes(file.version) &&
      file.revision === revision &&
      file.canvas?.width === size.width &&
      file.canvas?.height === size.height
    )
      return finish(
        upgradeControlRoutes(clone(file.geometry), file.version < 4),
      );
    if (
      file?.format !== layoutFormat ||
      file.version !== 5 ||
      file.revision !== revision ||
      file.canvas?.width !== size.width ||
      file.canvas?.height !== size.height
    )
      throw new Error("请选择当前 single-issue 版本导出的布局文件");
    return validate(file.geometry);
  }
  return {
    defaults,
    capture,
    apply,
    validate,
    finish,
    moveNode,
    moveEndpoint,
    endpointInfo,
    moveSegment,
    dogleg,
    encode,
    decode,
    slotFor,
  };
}
