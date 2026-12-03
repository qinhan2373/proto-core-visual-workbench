// A cable is a presentation of existing RTL routes between two visible bodies.
// Keep their IDs, editable guides and trace events intact for individual inspection.
export class PairWires {
  constructor(graph, descriptions, explicit) {
    this.graph = graph;
    this.descriptions = descriptions;
    this.explicit = explicit && new Map(Object.entries(explicit).flatMap(([id,pair]) =>
      pair.members.map(member => [member,id])));
    this.byWire = new Map();
    this.groups = [];
    this.carriers = new Map();
  }

  body(id) {
    const {model, logicBlocks} = this.graph;
    const owner = model.canvasId(id);
    return logicBlocks?.byMember.get(owner) ?? model.nodeById.get(owner);
  }

  index() {
    this.clearCarriers();
    this.groups = [];
    this.byWire.clear();
    const pairs = new Map();
    for (const entry of this.graph.linkEls.values()) {
      const {e} = entry;
      // The classification bus already paints one branch per receiver.
      if (e.internal || entry.blockInternal || e.bundle || e.classNet) continue;
      const ends = [this.body(e.from), this.body(e.to)];
      if (ends[0] === ends[1]) continue;
      const key = this.explicit ? this.explicit.get(e.id) : ends.map(n => n.id).sort().join("/");
      if (!key) continue;
      if (!pairs.has(key)) pairs.set(key, []);
      pairs.get(key).push(entry);
    }
    for (const entries of pairs.values()) {
      if (entries.length < 2) continue;
      const primary = entries.find(({e}) => this.descriptions[e.id]) ?? entries[0];
      const {e} = primary;
      const [from,to] = [this.body(e.from),this.body(e.to)];
      const bidirectional = entries.some(({e}) => e.bidirectional || this.body(e.from) === to);
      const pair = {id:e.id, label:this.descriptions[e.id] ?? (from.label + " / " + to.label),
        from, to, bidirectional, layer:e.layer, entries:[primary, ...entries.filter(entry => entry !== primary)]};
      this.groups.push(pair);
      const indexMember = edge => {
        this.byWire.set(edge.id, pair);
        for (const id of edge.members ?? []) indexMember(this.graph.linkEls.get(id).e);
      };
      for (const {e} of entries) indexMember(e);
    }
  }

  clearCarriers() {
    for (const entry of this.carriers.values()) {
      if (!entry.g.hasAttribute("data-pair-wire")) continue;
      entry.g.removeAttribute("data-pair-wire");
      entry.g.setAttribute("aria-label", entry.e.label);
      if (!entry.e.bidirectional) entry.line.removeAttribute("marker-start");
    }
    this.carriers.clear();
  }

  apply(feedback) {
    const graph = this.graph, selection = graph.selected;
    this.clearCarriers();
    if (graph.logic || (graph.session.timing?.active && !graph.session.timing.profile.timingDecision)) return;
    for (const pair of this.groups) {
      if (graph.fanoutOpen && pair.entries.some(({e}) => e.fanout)) continue;
      const drill = ["link","bundle"].includes(selection?.kind) && this.byWire.get(selection.id) === pair
        ? graph.linkEls.get(selection.id) : null;
      const open = pair.entries.filter(({e}) => drill ? drill.family.includes(e.id) : graph.expanded.has(e.id));
      const visible = pair.entries.filter(({e,g}) => g.style.display !== "none" && !graph.expanded.has(e.id));
      // An auxiliary return leg can be hidden while the bidirectional cable
      // remains on the canvas. Project its sampled state onto the closed pair.
      const driven = feedback && !open.length ? pair.entries.filter(({e}) =>
        feedback.active.has(e.id) && !graph.wireHidden(e.id)) : [];
      if (!visible.length && !driven.length) continue;
      // "Active only" may remove an idle primary member. Keep the cable on
      // its normal guide while a different eligible member is transmitting.
      const eligible = pair.entries.filter(entry => entry.pairEligible);
      const carrier = eligible[0];
      if (!carrier) continue;
      if (!open.length) {
        const active = driven.length>0 || visible.some(entry => entry.g.classList.contains("cycle-active"));
        const waiting = driven.some(({e})=>feedback.waiting.has(e.id)) || visible.some(entry => entry.g.classList.contains("cycle-wait"));
        const replaying = visible.some(entry => entry.g.classList.contains("replay-focus"));
        carrier.g.classList.toggle("replay-focus",replaying);
        const selected = visible.some(entry => entry.g.classList.contains("selected"));
        const touches = visible.some(entry => entry.g.classList.contains("touches"));
        carrier.g.classList.toggle("cycle-active", active);
        carrier.g.classList.toggle("cycle-wait", waiting);
        carrier.g.style.display = "";
        graph.editRoutes.get(carrier.g.dataset.editRoute).shown = true;
        carrier.g.dataset.pairWire = pair.id;
        carrier.g.setAttribute("aria-label",pair.label);
        const start = this.body(carrier.e.from);
        if (eligible.some(({e}) => e.bidirectional || this.body(e.from) !== start))
          carrier.line.setAttribute("marker-start","url(#tip-"+carrier.e.layer+")");
        carrier.g.classList.toggle("selected", selected);
        carrier.g.classList.toggle("touches", touches);
        carrier.g.classList.toggle("muted", !!selection && !touches);
        for (const {e} of [...visible,...driven]) this.carriers.set(e.id,carrier);
      }
      for (const entry of visible) {
        if (open.length ? open.includes(entry) : entry === carrier) continue;
        entry.g.style.display = "none";
        entry.g.classList.remove("cycle-active","cycle-wait");
        graph.editRoutes.get(entry.g.dataset.editRoute).shown = false;
      }
    }
  }

  conductor(entry) {
    // Outer bundles may already aggregate several raw RTL signals.
    for (const id of entry.family) {
      const carrier = this.carriers.get(id);
      if (carrier) return carrier;
    }
    return entry;
  }
}
