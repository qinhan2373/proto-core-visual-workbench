import { draw } from "./workbench-dom.js?v=5e832a8284d1e9ce";
import { fanoutSegments } from "./wire-fanout.js?v=5e832a8284d1e9ce";

// Several receiver routes can occupy one physical conductor. Keep every full
// path for picking, dataflow and STA; only the strongest owner's ink is visible.
function inkPriority(g) {
  const c = g.classList;
  // Within equally focused routes prefer the active one, including when
  // selecting Dispatch makes every command receiver touch the selection.
  const focus = c.contains("hover-focus") ? 3 : c.contains("selected") || c.contains("mc-cursor") ? 2 : c.contains("touches") ? 1 : 0;
  const activity = c.contains("cycle-active") ? 2 : c.contains("mc-visited") ? 1 : 0;
  return Number(c.contains("si-instruction-member"))*64 + focus*8 + activity*2 + Number(!c.contains("muted"));
}

function sharedInk(graph) {
  const visible = [...graph.linkEls.values()].filter(({g,e,points}) =>
    points && g.style.display !== "none" && !graph.expanded.has(e.id) &&
    !g.matches(".operand-logical,.class-logical,.audit-logical"));
  const shared = fanoutSegments(visible, e => e.layer).segments.filter(run => run.owners.length > 1);
  const masks = new Map();
  for (const id of new Set(shared.flatMap(run => run.owners))) {
    const {g,line,halo,points} = graph.linkEls.get(id);
    const xs = points.map(p => p.x), ys = points.map(p => p.y);
    const x = Math.min(...xs)-16, y = Math.min(...ys)-16;
    const bounds = {x,y,width:Math.max(...xs)-x+16,height:Math.max(...ys)-y+16};
    const maskId = "si-wire-ink-" + masks.size;
    const mask = draw(graph.gapDefs,"mask",{id:maskId,maskUnits:"userSpaceOnUse",...bounds});
    draw(mask,"rect",{...bounds,fill:"white"});
    const cuts = draw(mask,"path",{fill:"none",stroke:"black","stroke-width":16,"stroke-linecap":"butt"});
    masks.set(id,{g,line,halo,cuts,url:"url(#"+maskId+")"});
  }
  return {shared,masks,geometry:graph.sharedHoverRuns};
}

export function updateSharedInk(graph) {
  if (graph.siInk?.geometry !== graph.sharedHoverRuns) {
    for (const {line,halo} of graph.siInk?.masks.values() ?? []) {
      line.removeAttribute("mask"); halo.removeAttribute("mask");
    }
    graph.siInk = sharedInk(graph);
  }
  if (!graph.siInk) return;
  const {shared,masks} = graph.siInk;
  const ranks = new Map([...masks].map(([id,{g}]) => [id,inkPriority(g)]));
  const signature = [...ranks.values()].join(",");
  if (graph.siInk.signature === signature) return;
  graph.siInk.signature = signature;
  const hidden = new Map([...masks.keys()].map(id => [id,[]]));
  for (const {owners,points:[a,b]} of shared) {
    const owner = owners.reduce((best,id) => ranks.get(id) > ranks.get(best) ? id : best);
    for (const id of owners) if (id !== owner) hidden.get(id).push(`M${a.x} ${a.y}L${b.x} ${b.y}`);
  }
  for (const [id,{line,halo,cuts,url}] of masks) {
    const d = hidden.get(id).join(" ");
    if (cuts.getAttribute("d") === d) continue;
    cuts.setAttribute("d",d);
    for (const path of [line,halo]) {
      if (d) path.setAttribute("mask",url);
      else path.removeAttribute("mask");
    }
  }
}
