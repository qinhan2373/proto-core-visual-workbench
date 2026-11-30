import { boundaryPoint, catalogGeometry, roundedBoxGeometry } from "./symbols.js?v=5e832a8284d1e9ce";
import { directions, parallelGuide } from "./routing.js?v=5e832a8284d1e9ce";

function reverseField(bus, i, source) {
  if (bus.reverseFields) return bus.reverseFields.includes(i);
  return !bus.pins && !!bus.signals?.[i]?.includes(" → ") &&
    source.slice(0, source.lastIndexOf(".")) !== (bus.bindingOwner ?? bus.from);
}

// A view references topology IDs. Routing, port movement and selection keep those IDs.
export function buildDiagramModel(topology, design, bindings = {}) {
  const nodes = Object.entries(design.nodes).map(([id, rect]) => {
    const node = { id, ...topology.nodes[id], ...rect };
    node.displayName = node.label;
    bindings.node?.(node, design, topology);
    if (node.symbol && !node.geometry) node.geometry = catalogGeometry(node.symbol, node, node.symbolOptions);
    node.geometry ??= roundedBoxGeometry(node.w,node.h,node.inlineRegister || node.kind==="local" ? 2 : 6);
    return node;
  });
  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  const canvasId = id => nodeById.get(id)?.representedBy ?? id;
  for (const node of nodes) {
    if (!node.representedBy) continue;
    const owner = nodeById.get(node.representedBy);
    (owner.rtlMembers ??= [owner.id]).push(node.id);
  }
  function port(id, p, internal = false) {
    if (!internal) id = canvasId(id);
    const n = nodeById.get(id);
    const side = p.x === n.x ? "left" : p.x === n.x + n.w ? "right" : p.y === n.y ? "top" : "bottom";
    const dx = p.x - n.x,
      dy = p.y - n.y;
    // Keep the authored corridor up to the bounding box and continue along the
    // same axis to the catalog shell (ALU notch, sloped arbiters, bridges).
    const horizontal = side === "left" || side === "right";
    const surface = n.geometry && boundaryPoint(n.geometry, side, horizontal ? dy / n.h : dx / n.w);
    return {
      owner: id,
      side,
      dx,
      dy,
      insetX: horizontal && surface ? surface.x - dx : 0,
      insetY: !horizontal && surface ? surface.y - dy : 0
    };
  }
  const controlBusRoutes = new Map(Object.entries(design.controlBus?.routes ?? {}).map(([receiver, coords]) => {
    const guide = coords.map(([x,y]) => ({x,y}));
    return [receiver, {guide, start:port(design.controlBus.source, guide[0]), end:port(receiver, guide.at(-1))}];
  }));
  const controlSources = new Map();
  const links = Object.entries(design.routes).map(([id, coords]) => {
    const e = topology.links[id],
      guide = coords.map(([x, y]) => ({ x, y }));
    const internal = e.from !== e.to && canvasId(e.from) === canvasId(e.to);
    const bus = { id, ...e, ...bindings.link?.(id, e, topology), guide, secondary: design.showSecondary ? false : e.secondary, alignDirectPorts: design.alignDirectPorts?.includes(id),
      internal, start: port(e.from, guide[0], internal), end: port(e.to, guide.at(-1), internal) };
    if (e.from === design.controlBus?.source) {
      bus.controlBus = controlBusRoutes.get(canvasId(e.to));
      // All class fields to this visible receiver use one editable branch.
      if (bus.controlBus) {
        const route = bus.controlBus, pin = route.guide[0];
        const source = pin.x + "," + pin.y;
        route.routeId ??= id;
        if (!controlSources.has(source)) controlSources.set(source,id);
        route.sourceId = controlSources.get(source);
      }
    }
    // Sampling may happen at a receiver or after a mux. Use the actual
    // producer for junctions, and leave unsourced schematic fields unknown.
    const fields = bus.pins ?? bus.signals ?? [];
    const drivers = bus.fieldDrivers ?? fields.map(binding => {
      const src = binding.split(" → ")[0];
      return (!bus.pins && binding.includes(" → ")) || bus.branchSignals?.includes(src) ? [src] : [];
    });
    bus.branchSignals ??= [...new Set(drivers.flatMap((names,i) =>
      fields[i] && reverseField(bus,i,fields[i].split(" → ")[0]) ? [] : names))];
    bus.fieldDrivers = drivers;
    return bus;
  });
  const linkById = new Map(links.map((e) => [e.id, e]));
  for (const [label, members] of Object.entries(topology.auditBuses ?? {})) {
    for (const id of members) {
      const edge = linkById.get(id);
      if (edge) edge.auditBus = label;
    }
  }
  const bundles = Object.entries(topology.bundles ?? {}).filter(([, definition]) =>
    definition.members.every(member => linkById.has(member))
  ).map(([id, definition]) => {
    const lanes = definition.members.map((member) => linkById.get(member));
    const first = lanes[0],
      [dx, dy] = directions[first.start.side];
    const offsets = lanes.map((e) => dx * (e.start.dy - first.start.dy) - dy * (e.start.dx - first.start.dx));
    const center = offsets.reduce((sum, value) => sum + value, 0) / lanes.length;
    const guide = parallelGuide(first.guide, center);
    lanes.forEach((e, i) => {
      e.bundle = id;
      e.offset = offsets[i] - center;
    });
    const { from, to } = first;
    return { id, ...definition, from, to, guide, internal:first.internal, branchSignals:[...new Set(lanes.flatMap(e => e.branchSignals))],
      start: port(from, guide[0], first.internal), end: port(to, guide.at(-1), first.internal) };
  });
  // One RTL port binding per lane. Response lanes run in the opposite
  // direction to the request, even when the bundle is drawn bidirectionally.
  const lanes = [];
  for (const bus of links) {
    const local = bus.pins;
    const fields = local ?? bus.signals;
    if (!fields || fields.length < 2) continue;
    bus.members = [];
    const count = fields.length;
    const room = (p) => {
      const n = nodeById.get(p.owner),
        vertical = ["top", "bottom"].includes(p.side);
      const t = vertical ? p.dx : p.dy;
      return Math.min(t, (vertical ? n.w : n.h) - t);
    };
    // A drilled-down opcode family uses the full input corridor. Its siblings
    // return when the user goes back to the seven instruction families.
    const corridor = bus.classFlag ? (bundles.find(b => b.id === bus.bundle) ?? bus) : bus;
    const span = 2 * Math.max(0, Math.min(room(corridor.start), room(corridor.end)) - 3);
    const pitch = Math.min(9, span / (count - 1));
    bus.pinPitch = pitch;
    const firstLane = lanes.length;
    for (const [i, binding] of fields.entries()) {
      const [src] = binding.split(" → ");
      const reverse = reverseField(bus, i, src);
      const offset = (i - (count - 1) / 2) * pitch - (bus.classFlag ? (bus.offset ?? 0) : 0);
      const guide = [...parallelGuide(bus.guide, offset)];
      const from = reverse ? bus.to : bus.from,
        to = reverse ? bus.from : bus.to;
      if (reverse) guide.reverse();
      const id = bus.id + "#" + i;
      lanes.push({
        id,
        from,
        to,
        bundle: bus.id,
        offset: reverse ? -offset : offset,
        reverse,
        hitWidth: bus.classFlag ? pitch : undefined,
        guide,
        label: src.split(".").at(-1),
        layer: bus.layer,
        secondary: bus.secondary,
        secondaryContrast: bus.secondaryContrast,
        system: bus.system,
        detail: local ? bus.detail : binding,
        signals: local ? undefined : [binding],
        sample: src,
        branchSignals: bus.fieldDrivers[i] ?? [],
        internal:bus.internal,
        start: port(from, guide[0], bus.internal),
        end: port(to, guide.at(-1), bus.internal)
      });
      bus.members.push(id);
    }
    bus.fieldGroups = bindings.fieldGroups?.(bus, lanes.slice(firstLane)) ?? [{title: "Signals", fields: bus.members}];
  }
  bindings.fanout?.(links, lanes, port);
  const regions = (design.regions ?? []).map(region => bindings.region?.(region) ?? region);
  return { nodes, nodeById, canvasId, links, bundles, lanes, regions, groups: [], wirePairs:design.wirePairs, controlBus:design.controlBus, logicBlocks:design.logicBlocks ?? [],
    fanoutBundles: bindings.fanoutBundles ?? [], railLabels: bindings.railLabels ?? {} };
}

export function scopedModel(model, scope) {
  const included = scope.node ? model.nodes.filter(scope.node) : model.nodes;
  const owners = new Set(included.map(n=>n.representedBy).filter(Boolean));
  const nodes = owners.size ? model.nodes.filter(n=>owners.has(n.id) || included.includes(n)) : included;
  const nodeById = new Map(nodes.map(node => [node.id, node]));
  const visible = edge => nodeById.has(edge.from) && nodeById.has(edge.to);
  return { ...model, nodes, nodeById, logicBlocks:model.logicBlocks.filter(b=>b.members.every(id=>nodeById.has(id))), links: model.links.filter(visible),
    bundles: model.bundles.filter(visible), lanes: model.lanes.filter(visible),
    regions: scope.region ? model.regions.filter(scope.region) : model.regions };
}
