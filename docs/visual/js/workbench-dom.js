import { mountModuleSymbol } from "./symbols.js";
import { moduleRole } from "./module-faces.js";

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

export function addText(parent, tag, value) {
  const el = document.createElement(tag);
  el.textContent = value;
  parent.append(el);
  return el;
}
