import { Dataflow, parsePathPoints } from "./dataflow.js?v=si-owners-1";
import { formatValue } from "./data.js?v=5e832a8284d1e9ce";
import { wirePriority } from "./wire-crossings.js?v=5e832a8284d1e9ce";
import { placeSignalLabels } from "./signal-labels.js?v=5e832a8284d1e9ce";

export const inspectionOnly = 5;
const kindOf = layer => ({ operand: "data", memory: "valid" })[layer] ?? layer;

// Test the leader against the face itself. The clearance around a face is
// for the pill; a leader may legitimately start on the receiver's boundary.
function crossesFace(seg, dx, dy, face) {
  if (seg.x + seg.w + Math.max(0,dx) <= face.x || seg.x + Math.min(0,dx) >= face.x + face.w ||
      seg.y + seg.h + Math.max(0,dy) <= face.y || seg.y + Math.min(0,dy) >= face.y + face.h) return false;
  let enter = 0, exit = 1;
  for (const [start, delta, low, high] of [
    [seg.x, dx, face.x - seg.w, face.x + face.w],
    [seg.y, dy, face.y - seg.h, face.y + face.h]
  ]) {
    if (!delta) {
      if (start <= low || start >= high) return false;
      continue;
    }
    const a = (low - start) / delta, b = (high - start) / delta;
    enter = Math.max(enter, Math.min(a,b));
    exit = Math.min(exit, Math.max(a,b));
  }
  return enter < exit;
}

function captionLane(segments,w,h,chipTop,mag,obstacles,viewport,bodies,maxLeader=24) {
  const area = (a,b) => Math.max(0, Math.min(a.x+a.w,b.x+b.w)-Math.max(a.x,b.x)) *
    Math.max(0, Math.min(a.y+a.h,b.y+b.h)-Math.max(a.y,b.y));
  const above = h/2+6, beside = w/2+6;
  const minX = Math.min(...segments.map(s=>s.x)), maxX = Math.max(...segments.map(s=>s.x+s.w));
  const minY = Math.min(...segments.map(s=>s.y)), maxY = Math.max(...segments.map(s=>s.y+s.h));
  const shifts = new Set([0,-above,above]);
  for (const box of obstacles) {
    if (box.x>maxX+w+6 || box.x+box.w<minX-w-6) continue;
    for (const dy of [box.y-maxY-h/2-4, box.y+box.h-minY+h/2+4]) {
      if (Math.abs(dy)<=Math.max(w,5*h)) shifts.add(dy);
    }
  }
  const across = new Set([0,-beside,beside]);
  if (bodies && segments.length===1 && !segments[0].w && !segments[0].h) {
    for (const b of obstacles) {
      if (b.y+b.h < minY-h-maxLeader || b.y > maxY+h+maxLeader) continue;
      for (const dx of [b.x-minX-w/2-3,b.x+b.w-minX+w/2+3]) {
        if (Math.abs(dx)<=w/2+maxLeader) across.add(dx);
      }
    }
  }
  const lanes = [...across].flatMap(dx => [...shifts].map(dy=>[dx,dy]))
    .filter(([dx,dy])=>Math.abs(dx)>=beside || Math.abs(dy)>=above)
    .sort(([x,y],[u,v])=>Math.hypot(x,y)-Math.hypot(u,v));
  const near = (center,half) => Math.sign(center)*Math.max(0,Math.abs(center)-half);
  let best, lowest = Infinity;
  for (const [dx,dy] of lanes) {
    const lx = near(dx,w/2), ly = near(dy,h/2);
    if (bodies && Math.hypot(lx,ly)>maxLeader) continue;
    const blocked = bodies?.some(face=>segments.some(seg=>crossesFace(seg,lx,ly,face)));
    const boxes = segments.map(s => ({x:s.x+dx-w/2-2,y:s.y+dy-h/2-2,w:w+s.w+4,h:h+s.h+4}));
    let cost = 0;
    for (const box of boxes) {
      cost += box.w*box.h - area(box,viewport);
      for (const obstacle of obstacles) cost += area(box,obstacle) * (obstacle.chip ? 3 : 1);
    }
    // While animating through a tight bend, omit an obstructed leader.
    // A parked label instead tries the next station on its own conductor.
    if (blocked) cost += w*h;
    if (cost < lowest) {
      best = {dx,dy,boxes,leader:blocked ? "" : `M0 0 L ${lx/mag} ${ly/mag}`};
      lowest = cost;
    }
    if (cost < .01) break;
  }
  const {dx,dy,boxes,leader} = best;
  const offsetY = dy-chipTop*mag-h/2;
  return {boxes, cost:lowest, distance:Math.hypot(near(dx,w/2),near(dy,h/2)),
    offset:[dx,offsetY], body:`translate(${dx/mag} ${offsetY/mag})`,leader};
}

// Walk from the receiving port back along the rendered route. Sample only
// straight runs; a chord across a rounded elbow is not a real wire station.
function* parkingStations(route,dir,project) {
  if (!route.length) return;
  yield project(dir<0 ? route.at(-1) : route[0]);
  for (let i=dir<0 ? route.length-1 : 0; route[i+dir]; i+=dir) {
    const a=project(route[i]), b=project(route[i+dir]);
    if (a.x!==b.x && a.y!==b.y) continue;
    const count = Math.ceil(Math.hypot(a.x-b.x,a.y-b.y)/10);
    for (let n=1;n<=count;n++) {
      yield {x:a.x+(b.x-a.x)*n/count, y:a.y+(b.y-a.y)*n/count};
    }
  }
}

function findParking(chip,project,mag,viewport,bodies,keepouts,tight) {
  const routes = chip._arrivalRoutes ?? [{item:chip._flowItem,points:[chip._station]}];
  const w = chip._chipWidth*mag, h = chip._chipHeight*mag;
  for (const radius of [24,chip._flowItem?.inspected ? 56 : 48]) {
    for (const route of routes) {
      for (const obstacles of [keepouts,tight]) {
        let best;
        for (const anchor of parkingStations(route.points,-route.item.dir,project)) {
          if (anchor.x<viewport.x || anchor.x>viewport.x+viewport.w ||
              anchor.y<viewport.y || anchor.y>viewport.y+viewport.h) continue;
          const lane = captionLane([{...anchor,w:0,h:0}],w,h,chip._chipTop,mag,obstacles,viewport,bodies,radius);
          if (lane.cost >= .01) continue;
          if (!best || lane.distance < best.lane.distance) best = {lane,anchor,item:route.item};
          if (lane.distance<=8) break;
        }
        if (best) return best;
      }
    }
  }
}

export class WorkbenchDataflow extends Dataflow {
  constructor(graph, getPins) {
    super(graph);
    this.getPins = getPins;
    this.compactChips = true;
    this.labelLimit = 2;
    this.active = new Set();
    this.waiting = new Set();
  }

  chipMagnification() {
    return 1.65;
  }

  get flowLayers() {
    return [this.layer, this.graph.controlFlowLayer].filter(Boolean);
  }

  transferLayer(id) {
    const edge = this.graph.linkEls.get(id)?.e;
    return edge && !wirePriority(edge.layer) ? this.graph.controlFlowLayer : this.layer;
  }

  chipData(item) {
    const data = super.chipData(item);
    const values = item.row.payload;
    if (this.graph.model.nodeById.get(item.row.from)?.fanoutSource && values.length === 2) {
      data.name = data.rawName = values.map(v => v.name).join(" / ");
      data.value = values.map(v => formatValue(v.value, v.width).replace(/ /g, "").replace(/^0x0+(?=[\da-f])/i,"0x")).join(" / ");
    }
    if (item.row.sampleCycle !== undefined) data.name += " · T" + this.program.trace.displayCycle(item.row.sampleCycle);
    return data;
  }

  drawWireCaption(item) {
    const chip = this.makeChip(item, "static");
    chip.classList.add("wire-callout");
    chip.classList.toggle("waiting", item.view.state === "stalled");
    chip._wirePoints = parsePathPoints(item.d);
  }

  // Reserve the path of each moving value before placing other cards and WAIT.
  movingChipBoxes(obstacles,bodies) {
    const {svg,view} = this.screen, mag = this.chipMagnification();
    const reserved = [];
    const viewport = {x:svg.left,y:svg.top,w:svg.width,h:svg.height};
    for (const sweep of this.sweeps) {
      const chip = sweep.relay?.chip ?? sweep.chip;
      if (!chip?._follow) continue;
      const points = sweep.track.points, segments = points.slice(1).map((b,i) => {
        const a = points[i];
        return {x:svg.left+view.x+Math.min(a.x,b.x)*view.k,
          y:svg.top+view.y+Math.min(a.y,b.y)*view.k,
          w:Math.abs(a.x-b.x)*view.k, h:Math.abs(a.y-b.y)*view.k};
      });
      const w = chip._chipWidth*mag, h = chip._chipHeight*mag;
      const avoid = [...obstacles,...reserved.filter(b=>b.chip!==chip)];
      const choose = parts => captionLane(parts,w,h,chip._chipTop,mag,avoid,viewport,bodies);
      const shared = choose(segments);
      // Prefer one offset throughout. At a bend in a crowded route each
      // straight run can use its own free side.
      sweep.captionLanes = shared.cost < .01 ? [shared] : segments.map(seg=>choose([seg]));
      if (this.parkCrowdedCaptions && !this.replayStepData && sweep.captionLanes.some(lane=>lane.cost >= .01)) {
        // The packet still travels both hops. Park only its label if there is
        // no collision-free lane for its entire journey at this zoom.
        chip._parkedDuringSweep = true;
        chip._follow = false;
        chip.style.opacity = "1";
        for (let i=reserved.length-1;i>=0;i--) if (reserved[i].chip === chip) reserved.splice(i,1);
        continue;
      }
      for (const lane of sweep.captionLanes) reserved.push(...lane.boxes.map(box=>({...box,chip})));
      if (sweep.progress != null) this.applySweep(sweep,sweep.progress,sweep.hidden);
    }
    return reserved;
  }

  placeWireCaptions() {
    if (!this.screen || !this.chipLayer) return;
    if (!this.followValues || !this.chipLayer.childElementCount) return;
    // Reconsider the original priority order after a camera or panel resize.
    for (const chip of this.chipLayer.querySelectorAll(".mc-spare-token")) chip.remove();
    const chips = this.chipLayer.querySelectorAll(".wire-callout");
    const {graph, screen} = this;
    const {k,x,y} = graph.view, ox = screen.svg.left + x, oy = screen.svg.top + y;
    const project = p => ({x:ox + p.x*k, y:oy + p.y*k});
    const box = b => ({...project(b), w:b.w*k, h:b.h*k});
    const rect = r => ({x:r.left, y:r.top, w:r.right-r.left, h:r.bottom-r.top});
    const margin = this.tokenClearance ?? 0;
    const nodes = graph.logicBlocks?.obstacles ?? graph.visibleNodeBoxes;
    const bodies = nodes.map(box);
    const keepouts = bodies.map((b,i)=>{
      const extra=this.writebackClearance?.(nodes[i].id) ?? 0;
      return {x:b.x-margin,y:b.y-margin,w:b.w+margin*2,h:b.h+margin*2+extra};
    });
    const parked = chip => margin && chip.classList.contains("mc-live-token") && chip._station && !chip._wirePoints && !chip._follow;
    const surroundings = [
      ...(graph.headingBoxes ?? []).map(b=>{
        const r=box(b), pad=margin ? 8 : 0;
        return {x:r.x-pad,y:r.y-pad,w:r.w+2*pad,h:r.h+2*pad};
      }),
      ...Array.from(graph.captionPositions?.values() ?? [], p => box(p.box)),
      ...screen.overlays.map(rect),
      ...Array.from(graph.probes?.cards.values() ?? []).filter(card=>!card.box.inert)
        .map(card=>box({x:card.x,y:card.y,w:card.width,h:card.height})),
      ...this._chipRects.filter(r => !r.chip._wirePoints && !r.chip._follow && !parked(r.chip)).map(rect)
    ];
    const conductors = this.wireObstacles?.(project) ?? [];
    const obstacles = [...keepouts,...surroundings,...conductors];
    const moving = this.movingChipBoxes(obstacles,margin ? bodies : null);
    obstacles.push(...moving);
    const tight = [...bodies,...surroundings,...conductors,...moving];
    const mag = this.chipMagnification();
    const viewport = {x:screen.svg.left,y:screen.svg.top,w:screen.svg.width,h:screen.svg.height};
    const park = chip => {
      const placement = findParking(chip,project,mag,viewport,bodies,obstacles,tight);
      chip.style.display = placement ? "" : "none";
      if (!placement) return false;
      const {lane,anchor,item} = placement;
      // A parked instruction tag has cleared the module bodies. Restore its
      // hit target if the last moving frame passed across the receiver.
      if (item.captionPrefix) chip.style.pointerEvents = "auto";
      if (chip.dataset.flowLink !== item.view.linkId) {
        Object.assign(chip.dataset,{flowLink:item.view.linkId,flowFrom:item.row.from,flowTo:item.row.to,
          flowDir:item.dir>0 ? "fwd" : "back"});
        chip.querySelector("title").textContent = this.chipTitle(item);
      }
      chip._chipLane = lane.offset;
      chip.setAttribute("transform",`translate(${(anchor.x-ox)/k} ${(anchor.y-oy)/k}) scale(${mag/k})`);
      chip._chipBody.setAttribute("transform",lane.body);
      chip._chipLeader.setAttribute("d",lane.leader);
      obstacles.push(...lane.boxes);
      tight.push(...lane.boxes);
      return true;
    };
    for (const chip of this.chipLayer.children) {
      if (parked(chip)) park(chip);
    }
    const wires = Array.from(chips, (chip, i) => ({key:String(i), points:chip._wirePoints.map(project),
      width:chip._chipWidth*mag, height:chip._chipHeight*mag}));
    const s = screen.svg;
    const positions = placeSignalLabels(wires, obstacles, {shortCallouts:true,
      bounds:{left:s.left+5, top:s.top+5, right:s.right-5, bottom:s.bottom-5}});
    for (const p of positions.values()) { obstacles.push(p.box); tight.push(p.box); }
    for (const [i, chip] of chips.entries()) {
      const p = positions.get(String(i));
      if (!p && margin) {
        // A held bus request still needs a label when its short leader cannot
        // escape a crowded router. Keep it attached to a real wire segment.
        const pts = wires[i].points;
        let nearest, distance = Infinity;
        for (let n=1;n<pts.length;n++) {
          const a=pts[n-1], b=pts[n], x=(a.x+b.x)/2, y=(a.y+b.y)/2;
          const lane = captionLane([{x,y,w:0,h:0}],chip._chipWidth*mag,chip._chipHeight*mag,chip._chipTop,mag,obstacles,viewport,bodies);
          const d = Math.hypot(lane.offset[0],lane.offset[1]+mag*(chip._chipTop+chip._chipHeight/2));
          if (lane.cost<.01 && d<distance) { nearest={x,y,lane}; distance=d; }
        }
        if (nearest) {
          const {x,y,lane} = nearest;
          chip.style.display = "";
          chip.setAttribute("transform",`translate(${(x-ox)/k} ${(y-oy)/k}) scale(${mag/k})`);
          chip._chipBody.setAttribute("transform",lane.body);
          chip._chipLeader.setAttribute("d",lane.leader);
          obstacles.push(...lane.boxes);
          tight.push(...lane.boxes);
          continue;
        }
      }
      chip.style.display = p ? "" : "none";
      if (!p) continue;
      const scale = mag * (p.scale ?? 1), {anchor} = p;
      chip.setAttribute("transform", `translate(${(anchor.x-ox)/k} ${(anchor.y-oy)/k}) scale(${scale/k})`);
      chip._chipBody.setAttribute("transform", `translate(${(p.x-anchor.x)/scale} ${(p.box.y-anchor.y)/scale-chip._chipTop})`);
      chip._chipLeader.setAttribute("d", p.leader.map((pt,i) =>
        `${i ? "L" : "M"} ${(pt.x-anchor.x)/scale} ${(pt.y-anchor.y)/scale}`).join(" "));
    }
    if (margin && !this.replayStepData) this.fillCaptionSlots(park);
  }

  fillCaptionSlots(park) {
    const primary = Array.from(this.chipLayer.children).filter(chip=>chip._flowItem);
    const visible = primary.filter(chip=>chip.style.display !== "none");
    let remaining = Math.min(primary.length,this.labelLimit) - visible.length;
    if (remaining<=0) return;
    const source = item => item.labelKey ?? this.graph.vis(item.row.from);
    const used = new Set(visible.map(chip=>source(chip._flowItem)));
    const tried = new Set(primary.map(chip=>chip._flowItem.captionRelay ?? chip._flowItem));
    for (const item of this.lastPainted) {
      const candidate = item.captionRelay ?? item;
      if (tried.has(candidate) || used.has(source(item)) || item.view.state === "changed") continue;
      tried.add(candidate);
      const stalled = item.view.state === "stalled";
      const chip = this.makeChip(item,stalled ? "stalled" : "static");
      if (stalled) {
        // A held request can be labelled on its own wire without a transfer.
        chip._arrivalRoutes = [{item,points:parsePathPoints(item.d)}];
        chip.classList.add("waiting");
      }
      if (!park(chip)) { chip.remove(); continue; }
      chip.classList.add("mc-spare-token");
      used.add(source(item));
      if (--remaining===0) break;
    }
  }

  viewChanged() {
    if (!this.flowLayers.some(layer => layer.childElementCount) || !this.enabled) return;
    if (!this.raf && this.sweeps.length && !this.replayStepData) {
      // Park a finished overview transfer once. A paused replay keeps its scrub position.
      this.sync(true);
      return;
    }
    const zoom = this.graph.view.k, resized = zoom !== this.screen?.view.k;
    const scale = 1 / Math.max(.08, zoom);
    this.screen = this.measureScreen(true);
    this._chipRects = [];
    for (const chip of this.chipLayer.children) {
      if (!chip._station) continue;
      const point = chip._point;
      chip._chipLane = null;
      this.placeChip(chip, chip._station, scale, {follow:chip._follow});
      if (chip._follow && point) this.moveChip(chip, point, scale);
    }
    this.placeWireCaptions();
    if (!resized) return;
    for (const mark of this.flowElements(".flow-packet.static,.flow-arrive-group,.flow-gate")) {
      const size = mark.classList.contains("flow-gate") ? scale * this.chipMagnification() : scale;
      mark.transform.baseVal.getItem(1).setScale(size, size);
    }
    for (const item of this.sweeps) {
      item.dash = Math.max(8, Math.min(item.length * .55, (item.faint ? 16 : 34) * scale));
      item.dashScale = this.followValues ? zoom : 1;
      const pattern = `${item.dash*item.dashScale} ${(item.length+item.dash)*item.dashScale}`;
      item.sweep.style.strokeDasharray = item.casing.style.strokeDasharray = pattern;
      this.applySweep(item, item.progress ?? 0, item.hidden);
    }
  }

  setSamples(program, k, instruction) {
    const graph = this.graph;
    if (this.model !== graph.model) {
      this.model = graph.model;
      this.bindSignals?.(graph);
      this.program = null;
      this.invalidate();
    }
    if (this.program === program && this.k === k && this.instruction === instruction &&
        this.sampledStep === this.replayStepData) return;
    const changedTrace = this.program !== program;
    this.program = program;
    this.k = k;
    this.instruction = instruction;
    this.sampledStep = this.replayStepData;
    graph.cycle = k;
    this.active.clear();
    this.waiting.clear();
    this.events = [];
    this.modules = [];
    if (changedTrace) {
      this.lastCycle = null;
      this.invalidate();
    }
    if (!program) return;
    const { trace } = program,
      frame = program.frames[k];
    // At a shared clock edge only the selected instance owns its actions.
    // A terminal sample can also coincide with the next instruction's fetch.
    if (instruction != null && (frame.instructions.length !== 1 || frame.instructions[0] !== instruction)) {
      const actions = program.actionsFor(instruction, k);
      this.modules = actions.flatMap(a => [a.module, a.targetModule]).filter(Boolean);
      for (const action of actions) {
        for (const id of action.links ?? []) this.active.add(id);
        for (const id of action.waitingLinks ?? []) this.waiting.add(id);
      }
      const step = this.replayStepData;
      if (step?.evidence && step.linkId) {
        this.active.add(step.linkId);
        if (step.stalled) this.waiting.add(step.linkId);
      }
      this.addTransfers((frame.transfers ?? []).filter(t => t.instruction === instruction), trace);
      return;
    }
    this.modules = frame.modules;
    for (const id of frame.active ?? []) {
      const entry = graph.linkEls.get(id);
      if (!entry) continue;
      this.active.add(id);
      if (entry.e.bundle) this.active.add(entry.e.bundle);
    }
    for (const id of frame.waiting ?? []) this.waiting.add(id);
    this.qualify(frame, trace, k);
  }

  // A trace adapter supplies qualifying transfers, with producer paths and optional field IDs.
  qualify(frame, trace) {
    this.addTransfers(frame.transfers ?? [], trace);
  }

  addTransfers(transfers, trace) {
    for (const transfer of transfers) {
      const bus = this.graph.linkEls.get(transfer.link)?.e;
      if (!bus) continue;
      const fields = [];
      for (const {path, lane: id, cycle} of transfer.fields) {
        const lane = id ? this.graph.linkEls.get(id)?.e : bus;
        if (!lane || !trace.has(path)) continue;
        fields.push({lane, src: path, cycle});
        this.active.add(lane.id);
        if (transfer.state === "stalled") this.waiting.add(lane.id);
      }
      if (!fields.length) continue;
      this.active.add(bus.id);
      if (transfer.state === "stalled") this.waiting.add(bus.id);
      this.events.push({bus, fields, state: transfer.state, validPort: transfer.validPort,
        instruction: transfer.instruction, priority: transfer.priority ?? 2});
    }
  }

  replayProgress() {
    return this.scrub ?? Math.min(1, Math.max(0, (performance.now()-this.startedAt)/this.runDuration));
  }

  playCurrentStep(duration) {
    if (!this.sweeps.length) return duration;
    const position = this.replayProgress();
    const start = position >= 1 ? 0 : position;
    this.runDuration = this.duration = duration;
    this.scrub = null;
    this.startedAt = performance.now() - start*duration;
    this.startTicker();
    return (1-start)*duration;
  }

  render() {
    if (!this.program || !this.enabled || this.graph.wireEditor?.enabled) {
      this.lastCycle = null;
      this.clear();
      return;
    }
    const replaying = !!this.replayStepData;
    const resume = this.lastCycle === this.k && this.sweeps.length && (replaying || this.raf)
      ? {progress:this.replayProgress(), running:!!this.raf} : null;
    const animate = (replaying || resume || this.lastCycle !== this.k) && !this.reduced && !this.graph.dragged;
    this.paint(null, animate);
    this.placeWireCaptions();
    for (const path of this.flowElements("path[data-flow-link]")) {
      const clip = this.graph.linkEls.get(path.dataset.flowLink)?.line.getAttribute("clip-path");
      if (clip) path.setAttribute("clip-path",clip);
    }
    this.startedAt = performance.now();
    if (resume && this.sweeps.length) {
      if (resume.running) this.startedAt -= resume.progress * this.runDuration;
      else this.setProgress(resume.progress);
    }
    this.lastCycle = this.k;
  }

  sampleShown(edge, path) {
    const graph = this.graph;
    if (!graph.hiddenWires.size) return true;
    if (graph.wireHidden(edge.id)) return false;
    const member = edge.members?.map(id => graph.linkEls.get(id).e)
      .find(lane => this.getPins(lane).includes(path));
    return !member || this.sampleShown(member, path);
  }

  replayPlan(step) {
    const graph = this.graph, bus = graph.linkEls.get(step.linkId)?.e;
    if (!bus || !step.evidence) return [];
    const entries = graph.expanded.has(bus.id) && bus.members
      ? bus.members.map(id => graph.linkEls.get(id)) : [graph.linkEls.get(bus.id)];
    const payload = (step.values ?? []).filter(v => !/_(ready|valid)$/.test(v.name));
    return entries.flatMap(entry => {
      const {e} = entry;
      const path = graph.pairWires?.conductor(entry) ?? entry;
      if (!path.g.classList.contains("cycle-active") || e.from !== step.module || graph.wireHidden(e.id)) return [];
      let fields = payload.filter(v => (e === bus || this.getPins(e).includes(v.path)) && this.sampleShown(e, v.path));
      if (graph.model.nodeById.get(bus.from)?.fanoutSource) {
        // The replay panel also names receiver pins (dividend, mul_b, ...).
        // Draw their qualified source register on its actual rail.
        const event = this.events.find(item => item.bus.id === bus.id);
        fields = (event?.fields ?? []).filter(({lane,src}) =>
          (e === bus || e === lane) && this.sampleShown(lane,src) &&
          payload.some(v => this.getPins(lane).includes(v.path))
        ).map(({src}) => ({name:src.split(".").at(-1), width:this.program.trace.width(src),
          value:this.program.trace.value(src,this.k)}));
      }
      if (!fields.length) return [];
      const kind = kindOf(bus.layer), state = step.stalled || this.waiting.has(e.id) ? "stalled" : step.evidence === "data" ? "level" : "fired";
      return [{bus, focused:true, view:{state, linkId:path.e.id, name:step.label, edge:e},
        labelKey:graph.model.nodeById.get(bus.from)?.fanoutSource ? fields.map(v => v.name).join("/") : undefined,
        row:{from:e.from, to:e.to, payload:fields, validPort:step.values?.find(v => v.name.endsWith("_valid"))?.name},
        d:path.line.getAttribute("d"), dir:this.flowDirection(e,path.e), kind}];
    });
  }

  flowDirection(lane, drawn) {
    const pairs = this.graph.pairWires;
    if (pairs) return pairs.body(lane.from) === pairs.body(drawn.from) ? 1 : -1;
    return lane.from === drawn.from ? 1 : -1;
  }

  plan() {
    if (this.replayStepData) return this.presentTransfers(this.replayPlan(this.replayStepData));
    const items = this.sampledTransfers(this.events, this.graph.canvasSelection);
    return this.presentTransfers(items);
  }

  get restrictToSelection() { return true; }

  sampledTransfers(events, selected) {
    const items = [], trace = this.program.trace, graph = this.graph;
    for (const { bus, fields, state, validPort, priority, instruction } of events) {
      const expanded = graph.expanded.has(bus.id);
      const groups = new Map();
      for (const field of fields) {
        if (!this.sampleShown(field.lane, field.src)) continue;
        let link = expanded ? field.lane : bus;
        if (link.members && graph.expanded.has(link.id) && link === field.lane) {
          const signal = link.members.map(id => graph.linkEls.get(id).e).find(e => e.sample === field.src);
          if (signal) link = signal;
        }
        if (!groups.has(link)) groups.set(link, []);
        groups.get(link).push(field);
      }
      for (const [link, group] of groups) {
        const {lane} = group[0], original = graph.linkEls.get(link.id);
        const entry = graph.pairWires?.conductor(original) ?? original;
        if (!entry?.g.classList.contains("cycle-active")) continue;
        const { from, to } = lane;
        const focused =
          !selected ||
          selected.kind === "state" ||
          (selected.kind === "logic" && graph.logic?.routes.some(id => [link.id, lane.id, bus.id, link.bundle].includes(id))) ||
          (selected.kind === "net" && link.classNet === selected.id) ||
          (selected.kind === "pair" && graph.pairWires?.byWire.get(link.id)?.id === selected.id) ||
          (selected.kind === "node" ? [lane.start.owner,lane.end.owner].includes(graph.model.canvasId(selected.id))
            : [link.id, lane.id, bus.id].includes(selected.id));
        if (!focused && this.restrictToSelection && state !== "stalled") continue;
        if (priority === inspectionOnly && (!focused || !selected || selected.kind === "state")) continue;
        const pins = graph.logic?.pins?.[bus.id];
        const payload = group.filter(({src}) => !pins || pins.includes(src.split(".").at(-1)))
          .map(({ src, cycle }) => ({
            name: src.split(".").at(-1),
            width: trace.width(src),
            value: trace.value(src, cycle ?? this.k),
            kind: kindOf(link.layer)
          }))
          .sort((a, b) => b.width - a.width);
        if (!payload.length) continue;
        const dir = this.flowDirection(lane,entry.e);
        items.push({
          bus, focused, instruction,
          priority: focused && ["link","bundle","pair"].includes(selected?.kind) ? -2 : state === "stalled" ? -1 : priority,
          labelKey:graph.model.nodeById.get(from)?.fanoutSource ? payload.map(v => v.name).join("/") : undefined,
          view: { state, linkId: entry.e.id, name: graph.logic?.labels?.[link.id] ?? link.label, edge: { from, to } },
          row: { from, to, payload, validPort, sampleCycle:group[0].cycle },
          d: entry.line.getAttribute("d"),
          dir,
          kind: kindOf(link.layer)
        });
      }
    }
    return items.sort((a, b) => a.priority - b.priority);
  }

  presentTransfers(items) { return this.replayStepData ? items : items.slice(0, 10); }
}
