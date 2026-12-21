import { parsePathPoints } from "./dataflow.js?v=si-owners-1";
import { draw } from "./workbench-dom.js?v=5e832a8284d1e9ce";
import { pathData, roundedPath } from "./routing.js?v=5e832a8284d1e9ce";

// Cache by conductor, invalidating only when its actual SVG route changes.
const geometry = new WeakMap();
function routeFor(entry, d, rounded) {
  const cached = geometry.get(entry);
  if (cached?.d === d) return cached;
  const points = parsePathPoints(d), runs = [];
  let length = 0;
  for (let i=1; i<points.length; i++) {
    const a = points[i-1], b = points[i], dx = b.x-a.x, dy = b.y-a.y;
    const span = Math.hypot(dx,dy);
    length += span;
    if (!b.curve && span) runs.push({a,dx,dy,span});
  }
  runs.sort((a,b)=>b.span-a.span);
  const reverse = (rounded ? roundedPath : pathData)(entry.points.toReversed());
  const route = {d,reverse,length,runs};
  geometry.set(entry,route);
  return route;
}

// The wide fetch sampler emits one physical transfer for a whole packet.
// Only the matching request or return actions own that direction.
function addOwners(owners,item,frame) {
  if (Number.isInteger(item.instruction)) owners.add(item.instruction);
  else if (item.bus.id==="ifu--irouter") {
    const kind = item.row.payload[0].name==="ibus_rdata" ? "fetch-return" : "fetch";
    for (const action of frame.actions)
      if (action.kind===kind && action.linkIds.includes(item.bus.id)) owners.add(action.inst);
  }
}

export function drawCoreFlows(flow,items,frame) {
  const {graph} = flow, held = new Set(), routes = new Map();
  for (const item of items) {
    const {view,dir,d,bus} = item, entry = graph.linkEls.get(view.linkId);
    if (!d || !entry?.points?.length || entry.g.style.display==="none") continue;
    const route = routeFor(entry,d,graph.roundedWires);
    // A collapsed cable can report a stalled request and a different return.
    // Preserve the amber cable until the channels are individually visible.
    if (view.state==="stalled" || entry.g.classList.contains("cycle-wait")) {
      held.add(d);
      held.add(route.reverse);
      continue;
    }
    if (view.state!=="fired" || !route.length || /scoreboard|score_clear/.test(bus.id)) continue;
    const path = dir>0 ? d : route.reverse;
    if (!routes.has(path)) routes.set(path,{item,route,entry,owners:new Set()});
    const {owners} = routes.get(path);
    addOwners(owners,item,frame);
    if (item.channelPeer) addOwners(owners,item.channelPeer,frame);
  }

  const arrows = [];
  const dense = routes.size>8;
  for (const [path,{item,route,entry,owners}] of routes) {
    if (held.has(path)) continue;
    const {dir,view,bus} = item, layer = entry.e.layer;
    const secondary = bus.id==="dispatch--regfile" || bus.layer==="control" && !bus.id.includes("redirect");
    const group = draw(flow.transferLayer(view.linkId),"g",{
      class:"core-flow reference-bundle layer-"+layer+(secondary ? " secondary" : ""),
      "data-flow-link":view.linkId, "data-flow-dir":dir>0 ? "fwd" : "back",
      "data-flow-state":"fired", ...flow.routeAttrs(item)
    });
    if (owners.size) group.dataset.siInstruction = [...owners].join(" ");
    const clip = entry.line.getAttribute("clip-path");
    if (clip) group.setAttribute("clip-path",clip);
    const arrow = draw(group,"path",{class:"core-flow-arrow",d:"M-4 -4.5 L2 0 -4 4.5"});
    arrows.push({arrow,dir,runs:route.runs,secondary});
    if (flow.reduced) continue;
    const count = Math.min(6,Math.max(1,Math.round(route.length/(secondary ? 350 : dense ? 275 : 210))));
    const duration = Math.round(Math.max(920,route.length*(secondary ? 5 : 3.8)));
    for (let i=0; i<count; i++) {
      const bead = draw(group,"g",{class:"core-flow-bead"});
      const dot = draw(bead,"g",{class:"core-flow-dot"});
      draw(dot,"circle",{r:secondary ? 2.6 : 3.3});
      draw(dot,"circle",{r:secondary ? 1.1 : 1.5,class:"core-flow-center"});
      draw(bead,"animateMotion",{path,dur:duration+"ms",repeatCount:"indefinite",
        begin:-(i+.27)*duration/count+"ms"});
    }
  }
  return arrows;
}

// The chip placer already wrote both local transforms. Read those numeric
// values only, never screen bounds or a browser-computed SVG path length.
export function placeCoreArrows(flow,arrows) {
  const {graph,chipLayer} = flow, scale = 1/graph.view.k;
  graph.svg.style.setProperty("--core-dot-scale",scale);
  const boxes = [...graph.captionPositions?.values() ?? []].map(p=>p.box);
  for (const chip of chipLayer.children) {
    if (!chip._chipBody || chip.style.display==="none") continue;
    const t = chip.transform.baseVal, body = chip._chipBody.transform.baseVal;
    if (t.numberOfItems<2 || !body.numberOfItems) continue;
    const {e:x,f:y} = t.getItem(0).matrix, k = t.getItem(1).matrix.a;
    const {e:dx,f:dy} = body.getItem(0).matrix;
    boxes.push({x:x+(dx-chip._chipWidth/2)*k,y:y+(dy+chip._chipTop)*k,
      w:chip._chipWidth*k,h:chip._chipHeight*k});
  }
  for (const {arrow,dir,runs,secondary} of arrows) {
    arrow.style.display = "none";
    // Prefer the midpoint, then nearby clear positions on the longest run.
    search: for (const {a,dx,dy,span} of runs) {
      for (const factor of secondary ? [.8] : [1,.8]) {
        const size = scale*factor, pad = 7*size;
        for (const f of [.5,.35,.65,.2,.8]) {
          if (Math.min(f,1-f)*span < pad*1.3) break;
          const x = a.x+dx*f, y = a.y+dy*f;
          if (boxes.some(b=>x+pad>b.x && x-pad<b.x+b.w && y+pad>b.y && y-pad<b.y+b.h)) continue;
          const angle = Math.atan2(dy*dir,dx*dir)*180/Math.PI;
          arrow.setAttribute("transform",`translate(${x} ${y}) rotate(${angle}) scale(${size})`);
          arrow.style.display = "";
          boxes.push({x:x-pad,y:y-pad,w:2*pad,h:2*pad});
          break search;
        }
      }
    }
  }
}
