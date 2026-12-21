// Both workbenches use the same CSS font stacks. Capture them once, before
// playback starts, so a new label never has to query a live SVG node.
const style = typeof getComputedStyle === "function" && getComputedStyle(document.documentElement);
const families = {
  mono: style && style.getPropertyValue("--mono").trim() || "monospace",
  sans: style && style.getPropertyValue("--sans").trim() || "sans-serif",
};
const widths = new Map();
let context, revision = 0;
export function fontRevision() { return revision; }
function invalidate() {
  widths.clear();
  revision++;
}
globalThis.document?.fonts?.addEventListener("loadingdone", invalidate);
globalThis.document?.fonts?.addEventListener("loadingerror", invalidate);

export function textWidth(text, size, weight, family = "mono") {
  const font = `${weight} ${size}px ${families[family]}`;
  const key = font + "\n" + text;
  if (widths.has(key)) return widths.get(key);
  if (context === undefined) {
    context = globalThis.document?.createElement("canvas").getContext?.("2d") ?? null;
  }
  let width = 0;
  if (context) {
    context.font = font;
    width = context.measureText(text).width;
  } else {
    for (const ch of text) width += size * (ch.codePointAt(0) < 256 ? .62 : 1);
  }
  if (widths.size >= 1024) widths.clear();
  widths.set(key, width);
  return width;
}
