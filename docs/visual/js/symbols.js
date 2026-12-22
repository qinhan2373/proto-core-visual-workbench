import { catalog } from "../../../interactive/proto-core-visual-lab/catalog-model.js?v=5e832a8284d1e9ce";
import { renderSymbol, symbolGeometry } from "../../../interactive/proto-core-visual-lab/module-symbols.js?v=5e832a8284d1e9ce";

const specimens = new Map(catalog.map(s => [s.id, s]));
const byType = new Map(catalog.map(s => [s.type, s]));
const WIDTHS = { dispatch: 360, regfile: 340, alu: 260, lsu: 340, fault_ctrl: 300, ifu: 320 };
const escape = value => String(value).replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");

export function specimenFor(node, model) {
  if (node.external) return null;
  const type = model.s.modules[node.module]?.original_name || node.module.replace(/__.*/, "");
  if (type === "tcm") return specimens.get(/dtcm/.test(node.id) ? "dtcm" : "itcm");
  return specimens.get(type) || byType.get(type) || null;
}

// x/y describe the visible body, not the whitespace in the specimen viewBox.
// Width is chosen once, independently of trace fields or expanded wires.
export function geometryFor(node, model, position = {}) {
  return sizedGeometry(specimenFor(node, model), node.label, position);
}

// Both graph views use the catalog shell, artwork and outline in the same
// local coordinate system. Instance identity stays with the calling model.
export function catalogGeometry(symbol, position, options) {
  const specimen = specimens.get(symbol);
  if (!specimen) throw new Error("Unknown module symbol: " + symbol);
  return sizedGeometry(specimen, specimen.title, position, options);
}

function sizedGeometry(specimen, label, position, options = {}) {
  const orientation = position.orientation ?? (specimen?.id === "fault_ctrl" ? 90 : 0);
  const source = specimen ? symbolGeometry(specimen, { ...options, orientation }) : {
    outline: [[0, 0], [260, 0], [260, 150], [0, 150], [0, 0]],
    bounds: { x: 0, y: 0, w: 260, h: 150 }, ports: [],
  };
  const width = position.w || WIDTHS[specimen?.id] || 300;
  const scaleX = width / source.bounds.w;
  const height = position.h ?? source.bounds.h * scaleX;
  const scaleY = height / source.bounds.h;
  const local = ([x, y]) => [(x - source.bounds.x) * scaleX, (y - source.bounds.y) * scaleY];
  const outline = source.outline.map(local);
  const ports = source.ports.map(p => ({ ...p, x: local([p.x, p.y])[0], y: local([p.x, p.y])[1] }));
  let markup, interiorTransform, interiorScale = scaleY;
  if (specimen) {
    const svg = renderSymbol(specimen, { ...options, labels: false, orientation });
    // Functional port decorations are replaced by ports bound to actual RTL
    // signals. All interior artwork stays identical to the approved specimen.
    let body = svg.replace(/^<svg[^>]*>/, "").replace(/<\/svg>$/, "")
      .replace(/<g class="symbol-ports"[^>]*>.*?<\/g>/g, "");
    if (position.h !== undefined) {
      // Size the shell and pins to the authored box. Fit the catalog lettering
      // and sampled state uniformly in the space beside any terminal column.
      const inset = position.faceRightInset ?? 0;
      const fit = Math.min((width - inset) / source.bounds.w, scaleY), sx = fit / scaleX, sy = fit / scaleY;
      interiorScale = fit;
      const cx = source.bounds.x + source.bounds.w / 2, cy = source.bounds.y + source.bounds.h / 2;
      interiorTransform = `matrix(${sx} 0 0 ${sy} ${cx * (1 - sx) - inset / (2 * scaleX)} ${cy * (1 - sy)})`;
      body = body.replaceAll('<g class="symbol-interior">', `<g class="symbol-interior" transform="${interiorTransform}">`);
    }
    markup = `<g class="module-art" style="color:${svg.match(/style="color:([^;]+)/)[1]};--symbol-tint:${svg.match(/--symbol-tint:([^"]+)/)[1]}" transform="scale(${scaleX},${scaleY}) translate(${-source.bounds.x},${-source.bounds.y})">${body}</g>`;
  } else {
    markup = `<g class="module-art generic"><rect class="symbol-shell" width="${width}" height="${height}" rx="4"/><text x="${width / 2}" y="${height / 2}" text-anchor="middle">${escape(label)}</text></g>`;
  }
  return { specimen, orientation, width, height, outline, ports, markup, interiorTransform, interiorScale };
}

export function outlinePath(geometry) {
  return geometry.outline.map(([x, y], i) => `${i ? "L" : "M"} ${x} ${y}`).join(" ") + " Z";
}

export function mountModuleSymbol(group, geometry, { nativeArt = true } = {}) {
  const path = outlinePath(geometry);
  function layer(tag, cls) {
    const el = document.createElementNS(group.namespaceURI, tag);
    el.setAttribute("class", cls);
    if (tag === "path") el.setAttribute("d", path);
    group.append(el);
    return el;
  }
  const halo = layer("path", "halo");
  layer("path", "symbol-hit").setAttribute("fill", "transparent");
  let box = null;
  if (nativeArt) {
    const art = layer("g", "symbol-artwork");
    art.innerHTML = geometry.markup;
    box = art.querySelector(".symbol-shell");
  }
  layer("path", "module-outline");
  return { halo, box };
}

export function roundedBoxGeometry(width,height,radius) {
  return {width,height,radius:Math.min(radius,width/2,height/2),
    outline:[[0,0],[width,0],[width,height],[0,height],[0,0]]};
}

// Connect a horizontal/vertical ray to the *real* polygon. This handles ALU's
// notch, Dispatch's bevels and portrait Fault Ctrl without rectangular pins.
export function boundaryPoint(geometry, side, fraction = 0.5) {
  const horizontal = side === "left" || side === "right";
  const f = geometry.radius ? Math.min(1,Math.max(0,fraction)) : Math.min(1 - 1e-5, Math.max(1e-5, fraction));
  const coordinate = f * (horizontal ? geometry.height : geometry.width);
  if (geometry.radius) {
    const {width,height,radius}=geometry;
    const along=horizontal ? height : width, across=horizontal ? width : height;
    const offset=Math.max(0,radius-Math.min(coordinate,along-coordinate));
    const inset=radius-Math.sqrt(radius*radius-offset*offset);
    const depth=side==="left" || side==="top" ? inset : across-inset;
    return horizontal ? {x:depth,y:coordinate,side} : {x:coordinate,y:depth,side};
  }
  const hits = [];
  for (let i = 1; i < geometry.outline.length; i++) {
    const a = geometry.outline[i - 1], b = geometry.outline[i];
    const axis = horizontal ? 1 : 0, cross = horizontal ? 0 : 1;
    if (Math.abs(b[axis] - a[axis]) < 1e-8) continue;
    const t = (coordinate - a[axis]) / (b[axis] - a[axis]);
    if (t >= 0 && t <= 1) hits.push(a[cross] + t * (b[cross] - a[cross]));
  }
  const end = side === "left" || side === "top" ? Math.min(...hits) : Math.max(...hits);
  return horizontal ? { x: end, y: coordinate, side } : { x: coordinate, y: end, side };
}

export function portGroup(node, other, pin, geometry, model) {
  const type = geometry.specimen?.id;
  const peer = specimenFor(other, model)?.id;
  let name;
  if (type === "dispatch") {
    if (["alu", "bru", "mlu", "dvu", "csr", "lsu"].includes(peer)) name = peer.toUpperCase();
    else name = peer === "ifu" ? "inst" : "gating";
  } else if (type === "regfile") {
    name = peer === "dispatch" ? "read/set" : /^rf_rs[12]_data$/.test(pin) ? "rs1/rs2" : /next/.test(pin) ? "rs1_next" : "wb0/wb1";
  } else if (["alu", "bru", "mlu", "dvu", "lsu", "csr"].includes(type)) {
    name = peer === "dispatch" ? (type === "csr" ? "cmd/rs1" : "cmd") : peer === "regfile" && /rs[12]_data/.test(pin) ? (type === "alu" ? (/rs2/.test(pin) ? "rs2" : "rs1") : "rs1/rs2") : /dbus|ibus/.test(pin) ? "dbus" : /redirect/.test(pin) ? "redirect" : /trap|irq/.test(pin) ? "trap/irq" : type === "lsu" ? "wb/fault" : "wb";
  }
  let port = geometry.ports.find(p => p.name === name);
  if (!port && name) port = geometry.ports.find(p => p.name.split("/").includes(name));
  return port ? { name: port.name, side: port.side, fraction: port.y / geometry.height } : null;
}

export const PILOT = ["u_dispatch", "u_regfile", "u_alu", "u_lsu", "u_fault_ctrl"].map(n => `top.u_core.${n}`);

export function restrictModel(model, scope) {
  if (scope === "all") return model;
  const ids = new Set(scope === "core" ? model.nodes.filter(n => n.id.startsWith("top.u_core.")).map(n => n.id) : PILOT);
  model.nodes = model.nodes.filter(n => ids.has(n.id));
  model.nodeById = new Map(model.nodes.map(n => [n.id, n]));
  model.edges = model.edges.filter(e => ids.has(e.from) && ids.has(e.to));
  model.links = model.links.filter(e => ids.has(e.a) && ids.has(e.b));
  model.groups = model.groups.map(g => ({ ...g, members: g.members.filter(m => ids.has(m)) })).filter(g => g.members.length);
  return model;
}
