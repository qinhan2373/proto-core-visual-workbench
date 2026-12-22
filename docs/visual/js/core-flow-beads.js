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
export function coreOwners(item,frame,owners=new Set()) {
  if (Number.isInteger(item.instruction)) owners.add(item.instruction);
  else if (item.bus?.id==="ifu--irouter") {
    const kind = item.row.payload[0].name==="ibus_rdata" ? "fetch-return" : "fetch";
    for (const action of frame.actions)
      if (action.kind===kind && action.linkIds.includes(item.bus.id)) owners.add(action.inst);
  }
  if (item.channelPeer) coreOwners(item.channelPeer,frame,owners);
  return owners;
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
    coreOwners(item,frame,owners);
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
      draw(dot,"circle",{r:secondary ? 3.0 : 3.9});
      draw(dot,"circle",{r:secondary ? 1.3 : 1.8,class:"core-flow-center"});
      draw(bead,"animateMotion",{path,dur:duration+"ms",repeatCount:"indefinite",
        begin:-(i+.27)*duration/count+"ms"});
    }
  }
  return arrows;
}

// The chip placer already wrote both local transforms. Read those numeric
// values only, never screen bounds or a browser-computed SVG path length.
function parkedChips(chipLayer) {
  const chips = [];
  for (const chip of chipLayer.children) {
    if (!chip._chipBody || chip.style.display==="none") continue;
    const t = chip.transform.baseVal, body = chip._chipBody.transform.baseVal;
    if (t.numberOfItems<2 || !body.numberOfItems) continue;
    const {e:x,f:y} = t.getItem(0).matrix, k = t.getItem(1).matrix.a;
    const {e:dx,f:dy} = body.getItem(0).matrix;
    const box = {x:x+(dx-chip._chipWidth/2)*k,y:y+(dy+chip._chipTop)*k,
      w:chip._chipWidth*k,h:chip._chipHeight*k};
    chips.push({chip,x,y,box});
  }
  return chips;
}

// At a bend only the incoming run has positive travel behind the anchor.
function approach(runs,dir,x,y) {
  for (const {a,dx,dy,span} of runs) {
    const ux=dx/span, uy=dy/span, rx=x-a.x, ry=y-a.y;
    if (Math.abs(rx*uy-ry*ux)>1e-3) continue;
    const along=rx*ux+ry*uy, available=dir>0 ? along : span-along;
    if (available>1e-3 && available<=span+1e-3)
      return {ux:ux*dir,uy:uy*dir,available};
  }
}

// Reserve each swept box so neighboring chips cannot cross during arrival.
function clearance(box,obstacles,ux,uy,distance,pad) {
  for (const b of obstacles) {
    if (b===box) continue;
    if (ux && b.y+b.h>box.y-pad && b.y<box.y+box.h+pad) {
      const gap=ux>0 ? box.x-b.x-b.w : b.x-box.x-box.w;
      if (gap>=0) distance=Math.min(distance,(gap-pad)/Math.abs(ux));
    }
    if (uy && b.x+b.w>box.x-pad && b.x<box.x+box.w+pad) {
      const gap=uy>0 ? box.y-b.y-b.h : b.y-box.y-box.h;
      if (gap>=0) distance=Math.min(distance,(gap-pad)/Math.abs(uy));
    }
  }
  return distance;
}

export function animateCoreChips(flow) {
  const {graph,chipLayer} = flow;
  if (!flow.screen || flow.lastCycle==null || flow.lastCycle===flow.k || flow.replayStepData || flow.reduced ||
      graph.dragged || graph.session.player?.scrubbing || !graph.svg.classList.contains("core-flow-on")) return;
  const chips=parkedChips(chipLayer), scale=1/graph.view.k;
  // Reuse the placer's cached toolbar and Dispatch strip bounds in graph units.
  const {svg,overlays}=flow.screen;
  const obstacles=[...(graph.logicBlocks?.obstacles ?? graph.visibleNodeBoxes),
    ...(graph.headingBoxes ?? []),
    ...overlays.map(b=>({x:(b.left-svg.left-graph.view.x)*scale,y:(b.top-svg.top-graph.view.y)*scale,
      w:b.width*scale,h:b.height*scale})),
    ...Array.from(graph.captionPositions?.values() ?? [],p=>p.box),...chips.map(c=>c.box)];
  for (const {chip,x,y,box} of chips) {
    if (chip.dataset.flowState!=="fired" || chip.matches(".waiting,.pin")) continue;
    const link=chip.dataset.flowLink, entry=graph.linkEls.get(link);
    const item=chip._arrivalRoutes?.find(r=>r.item.view.linkId===link)?.item;
    if (!entry?.points?.length || !item) continue;
    const run=approach(routeFor(entry,item.d,graph.roundedWires).runs,item.dir,x,y);
    if (!run) continue;
    const {ux,uy,available}=run;
    const travel=clearance(box,obstacles,ux,uy,Math.min(28*scale,available),2*scale);
    if (travel<=0) continue;
    // Individual CSS translate precedes the parked SVG transform. Only the
    // camera scales this offset, never the chip's own magnification.
    const dx=-ux*travel, dy=-uy*travel;
    chip.style.setProperty("--glide-x",dx+"px");
    chip.style.setProperty("--glide-y",dy+"px");
    chip.classList.add("core-chip-glide");
    box.x+=Math.min(dx,0); box.w+=Math.abs(dx);
    box.y+=Math.min(dy,0); box.h+=Math.abs(dy);
  }
}

export function placeCoreArrows(flow,arrows) {
  const {graph,chipLayer} = flow, scale = 1/graph.view.k;
  graph.svg.style.setProperty("--core-dot-scale",scale);
  const boxes = [...graph.captionPositions?.values() ?? []].map(p=>p.box);
  for (const {box} of parkedChips(chipLayer)) boxes.push(box);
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
