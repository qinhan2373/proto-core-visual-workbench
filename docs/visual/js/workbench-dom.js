import { mountModuleSymbol } from "./symbols.js?v=5e832a8284d1e9ce";
import { moduleRole } from "./module-faces.js?v=5e832a8284d1e9ce";

export const $ = id => document.getElementById(id);
const svgNS = "http://www.w3.org/2000/svg";

export function draw(parent, tag, attrs, content) {
  const el = document.createElementNS(svgNS, tag);
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, value);
  if (content !== undefined) el.textContent = content;
  parent.append(el);
  return el;
}

export function drawInstance(group, geometry) {
  group.classList.add("symbol-node");
  group.dataset.symbol = geometry.specimen.id;
  group.dataset.moduleRole = moduleRole(geometry.specimen.id);
  mountModuleSymbol(group, geometry);
}

// The canvas, distributed rails and legend use the same schematic marks.
export function drawWireTap(parent, kind, x, y, scale = 1) {
  if (kind === "junction") return draw(parent,"circle",{cx:x,cy:y,r:5.6*scale,fill:"currentColor"});
  const half = 4.5*scale;
  return draw(parent,"rect",{x:x-half,y:y-half,width:2*half,height:2*half,
    fill:"var(--surface)",stroke:"currentColor","stroke-width":2.2*scale});
}

export function addText(parent, tag, value) {
  const el = document.createElement(tag);
  el.textContent = value;
  parent.append(el);
  return el;
}
