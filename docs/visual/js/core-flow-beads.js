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

function playbackSpeed() {
  return Number(document.getElementById("speedSelect")?.value) || 1;
}

function activeTransfer(state,includeLevel) {
  return state==="fired" || (includeLevel && state==="level");
}

// SMIL begin times are relative to the SVG clock, even for newly added beads.
// Move the origin with the period so a paused speed change keeps the same phase.
export function retimeCoreFlows(flow) {
  const speed = playbackSpeed(), now = flow.graph.svg.getCurrentTime()*1000;
  for (const motion of flow.flowElements(".core-flow-bead animateMotion")) {
    const duration = Math.round(motion._baseDur/speed);
    const phase = (now-parseFloat(motion.getAttribute("begin")))/parseFloat(motion.getAttribute("dur"));
    motion.setAttribute("begin",(now-(phase%1)*duration)+"ms");
    motion.setAttribute("dur",duration+"ms");
  }
}

export function drawCoreFlows(flow,items,frame,{includeLevel=false}={}) {
  const beadSpeed = includeLevel ? playbackSpeed() : Math.min(2,Math.max(.25,playbackSpeed()));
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
    if (!activeTransfer(view.state,includeLevel) || !route.length || /scoreboard|score_clear/.test(bus.id)) continue;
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
      "data-flow-state":view.state, ...flow.routeAttrs(item)
    });
    if (owners.size) group.dataset.siInstruction = [...owners].join(" ");
    const clip = entry.line.getAttribute("clip-path");
    if (clip) group.setAttribute("clip-path",clip);
    const arrow = draw(group,"path",{class:"core-flow-arrow",d:"M-4 -4.5 L2 0 -4 4.5"});
    arrows.push({arrow,dir,runs:route.runs,secondary});
    if (flow.reduced) continue;
    const count = Math.min(6,Math.max(1,Math.round(route.length/(secondary ? 350 : dense ? 275 : 210))));
    const baseDur = Math.max(920,route.length*(secondary ? 5 : 3.8));
    const duration = Math.round(baseDur/beadSpeed);
    for (let i=0; i<count; i++) {
      const bead = draw(group,"g",{class:"core-flow-bead"});
      const dot = draw(bead,"g",{class:"core-flow-dot"});
      draw(dot,"circle",{r:secondary ? 3.0 : 3.9});
      draw(dot,"circle",{r:secondary ? 1.3 : 1.8,class:"core-flow-center"});
      const motion = draw(bead,"animateMotion",{path,dur:duration+"ms",repeatCount:"indefinite",
        begin:-(i+.27)*duration/count+"ms"});
      if (includeLevel) motion._baseDur = baseDur;
    }
  }
  return arrows;
}

// The chip placer already wrote both local transforms. Read those numeric
// values only, never screen bounds or a browser-computed SVG path length.
function chipBoxes(chipLayer,travel) {
  const boxes = [];
  for (const chip of chipLayer.children) {
    if (!chip._chipBody || chip.style.display==="none") continue;
    const t = chip.transform.baseVal, body = chip._chipBody.transform.baseVal;
    if (t.numberOfItems<2 || !body.numberOfItems) continue;
    const {e:x,f:y} = t.getItem(0).matrix, k = t.getItem(1).matrix.a;
    const {e:dx,f:dy} = body.getItem(0).matrix;
    const left = (dx-chip._chipWidth/2)*k, top = (dy+chip._chipTop)*k;
    const w = chip._chipWidth*k, h = chip._chipHeight*k;
    boxes.push({x:x+left,y:y+top,w,h});
    // Reserve the pill's swept area on each leg, including its leader offset.
    const stops = travel?.get(chip);
    if (!stops) continue;
    for (let i=1; i<stops.length; i++) {
      const a = stops[i-1], b = stops[i];
      boxes.push({x:Math.min(a.x,b.x)+left,y:Math.min(a.y,b.y)+top,
        w:w+Math.abs(a.x-b.x),h:h+Math.abs(a.y-b.y)});
    }
  }
  return boxes;
}

// Clamp the projection to each finite segment so a parallel run beyond a
// bend cannot win just because its extended line passes through the anchor.
function arrivalPath(points,dir,park,source) {
  const pts = dir>0 ? points : points.toReversed();
  let end = 0, nearest = Infinity;
  for (let i=1; i<pts.length; i++) {
    const a = pts[i-1], dx = pts[i].x-a.x, dy = pts[i].y-a.y;
    const span2 = dx*dx+dy*dy;
    if (!span2) continue;
    const x = park.x-a.x, y = park.y-a.y;
    const t = Math.max(0,Math.min(1,(x*dx+y*dy)/span2));
    const distance2 = (x-t*dx)**2+(y-t*dy)**2;
    if (distance2<nearest) {
      nearest = distance2;
      end = i;
    }
  }
  const stops = [];
  let length = 0;
  // Project only on the parking leg. A router can have distinct input and
  // output ports, or a shared junction (the zero-span check merges it).
  const route = pts.slice(0,end);
  route.push(park);
  if (source) route.unshift(...(source.dir>0 ? source.points : source.points.toReversed()));
  for (const {x,y} of route) {
    const prev = stops.at(-1);
    if (prev) {
      const span = Math.hypot(x-prev.x,y-prev.y);
      if (!span) continue;
      length += span;
    }
    stops.push({x,y,length});
  }
  return stops;
}

function glideFrames(stops,park,zoom) {
  const total = stops.at(-1).length;
  const fade = Math.min(.14*total,24/zoom);
  const frames = [];
  // Individual translate precedes the parked SVG transform. Only the camera
  // scales this offset, never the chip's own magnification.
  function add(x,y,length) {
    frames.push({offset:length/total,opacity:length ? 1 : .15,
      translate:`${(x-park.x).toFixed(2)}px ${(y-park.y).toFixed(2)}px`});
  }
  for (const [i,p] of stops.entries()) {
    const a = stops[i-1];
    if (a && a.length<fade && fade<p.length) {
      const t = (fade-a.length)/(p.length-a.length);
      add(a.x+t*(p.x-a.x),a.y+t*(p.y-a.y),fade);
    }
    add(p.x,p.y,p.length);
  }
  frames.at(-1).translate = "0px 0px";
  return frames;
}

export function cancelCoreChips(flow) {
  // A repaint replaces the layer's children, while a camera move reuses them.
  const gliding = flow.glidingChips ??= [];
  for (const chip of gliding) {
    chip._glideAnim.onfinish = null;
    chip._glideAnim.cancel();
  }
  gliding.length = 0;
}

export function animateCoreChips(flow,{includeLevel=false}={}) {
  const {graph,chipLayer} = flow;
  cancelCoreChips(flow);
  const speed = playbackSpeed();
  if (!flow.screen || !chipLayer || flow.lastCycle==null || flow.lastCycle===flow.k || flow.replayStepData ||
      flow.reduced || graph.dragged || graph.session.player?.scrubbing || speed>=4 ||
      !graph.svg.classList.contains("core-flow-on")) return;

  const travel = includeLevel ? new Map() : null;
  const duration = Math.round(Math.min(1600,Math.max(160,flow.duration || 360/speed)));
  for (const chip of chipLayer.children) {
    if (chip.style.display==="none" || !activeTransfer(chip.dataset.flowState,includeLevel) || chip.matches(".waiting,.pin")) continue;
    const link = chip.dataset.flowLink, entry = graph.linkEls.get(link);
    const item = chip._arrivalRoutes?.find(r=>r.item.view.linkId===link)?.item;
    const transform = chip.transform.baseVal;
    if (!entry?.points?.length || !item?.dir || !transform.numberOfItems) continue;
    const {e:x,f:y} = transform.getItem(0).matrix;
    const relay = includeLevel && item.captionRelay;
    const first = relay && relay.sink===item && relay.source;
    const points = first && graph.linkEls.get(first.view.linkId)?.points;
    const park = {x,y}, stops = arrivalPath(entry.points,item.dir,park,
      points?.length ? {points,dir:first.dir} : null);
    if (stops.at(-1).length<6) {
      chip.classList.add("core-chip-flash");
      continue;
    }
    chip._glideAnim = chip.animate(glideFrames(stops,park,graph.view.k),{
      duration, easing:"cubic-bezier(0.22, 0.61, 0.36, 1)", fill:"none"
    });
    flow.glidingChips.push(chip);
    travel?.set(chip,stops);
  }
  return travel;
}

export function placeCoreArrows(flow,arrows,travel) {
  const {graph,chipLayer} = flow, scale = 1/graph.view.k;
  graph.svg.style.setProperty("--core-dot-scale",scale);
  const boxes = [...graph.captionPositions?.values() ?? []].map(p=>p.box);
  boxes.push(...chipBoxes(chipLayer,travel));
  const stations = travel ? [.5,.35,.65,.2,.8,.1,.9] : [.5,.35,.65,.2,.8];
  for (const {arrow,dir,runs,secondary} of arrows) {
    arrow.style.display = "none";
    // Prefer the midpoint, then nearby clear positions on the longest run.
    search: for (const {a,dx,dy,span} of runs) {
      for (const factor of secondary ? [.8] : [1,.8]) {
        const size = scale*factor, pad = 7*size;
        for (const f of stations) {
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
