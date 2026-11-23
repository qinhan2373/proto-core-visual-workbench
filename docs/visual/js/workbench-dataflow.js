import { Dataflow } from "./dataflow.js";
import { formatValue } from "./data.js";

export const inspectionOnly = 5;
const kindOf = layer => ({ operand: "data", memory: "valid" })[layer] ?? layer;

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

  chipData(item) {
    const data = super.chipData(item);
    const values = item.row.payload;
    if (this.graph.model.nodeById.get(item.row.from)?.fanoutSource && values.length === 2) {
      data.name = data.rawName = values.map(v => v.name).join(" / ");
      data.value = values.map(v => formatValue(v.value, v.width).replace(/ /g, "").replace(/^0x0+(?=[\da-f])/i,"0x")).join(" / ");
    }
    if (item.row.sampleCycle !== undefined) data.name += " · T" + item.row.sampleCycle;
    return data;
  }

  viewChanged() {
    if (!this.layer?.childElementCount || !this.enabled) return;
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
    if (!resized) return;
    for (const mark of this.layer.querySelectorAll(".flow-packet.static,.flow-arrive-group,.flow-gate")) {
      const size = mark.classList.contains("flow-gate") ? scale * this.chipMagnification() : scale;
      mark.transform.baseVal.getItem(1).setScale(size, size);
    }
    for (const item of this.sweeps) {
      item.dash = Math.max(8, Math.min(item.length * .55, (item.faint ? 16 : 34) * scale));
      const pattern = `${item.dash} ${item.length + item.dash}`;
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
        priority: transfer.priority ?? 2});
    }
  }

  render() {
    if (!this.program || !this.enabled || this.graph.wireEditor?.enabled) {
      this.clear();
      return;
    }
    const replaying = !!this.replayStepData;
    const resume = replaying && this.lastCycle === this.k && this.sweeps.length
      ? {progress:this.scrub ?? Math.min(1, (performance.now()-this.startedAt)/this.runDuration), running:!!this.raf} : null;
    const animate = (replaying || this.lastCycle !== this.k) && !this.reduced && !this.graph.dragged;
    this.paint(null, animate);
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
    return entries.flatMap(({e, g, line}) => {
      if (!g.classList.contains("cycle-active") || e.from !== step.module) return [];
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
      return [{view:{state, linkId:e.id, name:step.label, edge:e},
        labelKey:graph.model.nodeById.get(bus.from)?.fanoutSource ? fields.map(v => v.name).join("/") : undefined,
        row:{from:e.from, to:e.to, payload:fields, validPort:step.values?.find(v => v.name.endsWith("_valid"))?.name},
        d:line.getAttribute("d"), dir:1, kind}];
    });
  }

  plan() {
    if (this.replayStepData) return this.replayPlan(this.replayStepData);
    const items = [],
      trace = this.program.trace,
      graph = this.graph,
      selected = graph.selected;
    for (const { bus, fields, state, validPort, priority } of this.events) {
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
        const { lane } = group[0], entry = graph.linkEls.get(link.id);
        if (!entry?.g.classList.contains("cycle-active")) continue;
        const { from, to } = lane;
        const focused =
          !selected ||
          selected.kind === "state" ||
          (selected.kind === "logic" && graph.logic?.routes.some(id => [link.id, lane.id, bus.id, link.bundle].includes(id))) ||
          (selected.kind === "net" && link.classNet === selected.id) ||
          (selected.kind === "node" ? [from, to].includes(selected.id) : [link.id, lane.id, bus.id].includes(selected.id));
        if (!focused && state !== "stalled") continue;
        if (priority === inspectionOnly && (!selected || selected.kind === "state")) continue;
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
        const dir = from === link.from ? 1 : -1;
        items.push({
          priority:state === "stalled" ? -1 : priority,
          labelKey:graph.model.nodeById.get(from)?.fanoutSource ? payload.map(v => v.name).join("/") : undefined,
          view: { state, linkId: link.id, name: graph.logic?.labels?.[link.id] ?? link.label, edge: { from, to } },
          row: { from, to, payload, validPort, sampleCycle:group[0].cycle },
          d: entry.line.getAttribute("d"),
          dir,
          kind: kindOf(link.layer)
        });
      }
    }
    return items.sort((a, b) => a.priority - b.priority).slice(0, 10);
  }
}
