// View model derived from structure.json: nodes (units + external), groups
// (containers), display edges (clk/rst filtered), handshake lookup.

const CLOCK_PORTS = new Set(["clk", "rst"]);

export class Model {
  constructor(structure) {
    this.s = structure;
    this.nets = structure.nets;
    this.instances = new Map(structure.instances.map(i => [i.path, i]));
    this.top = structure.top;

    // handshake lookup by valid-net id and by ready-net id
    this.hsByValid = new Map();
    this.hsByReady = new Map();
    for (const h of structure.handshakes) {
      this.hsByValid.set(h.valid, h);
      if (h.ready !== null) this.hsByReady.set(h.ready, h);
    }

    // nodes: units + one external node for the top-level ports
    this.nodes = [];
    for (const inst of structure.instances) {
      if (inst.role === "unit") this.nodes.push(this.makeNode(inst));
    }
    this.external = { id: this.top, label: "top ports", module: "top",
                      external: true, ports: this.moduleOf(this.top).ports,
                      signals: [] };
    this.nodes.push(this.external);
    this.nodeById = new Map(this.nodes.map(n => [n.id, n]));

    // groups: containers with the units below them
    this.groups = [];
    for (const inst of structure.instances) {
      if (inst.role !== "container" || inst.path === this.top) continue;
      const members = this.nodes.filter(n => !n.external && n.id.startsWith(inst.path + "."));
      this.groups.push({ id: inst.path, label: inst.path.split(".").pop(),
                         module: inst.module, members: members.map(m => m.id) });
    }

    // display edges: drop clk/rst-only signals; keep everything else
    this.edges = [];
    for (const e of structure.edges) {
      const sigs = e.signals.filter(sg => !(CLOCK_PORTS.has(sg.dst_port) && CLOCK_PORTS.has(sg.src_port)));
      if (!sigs.length) continue;
      if (!this.nodeById.has(e.from) || !this.nodeById.has(e.to)) continue;
      const handshakes = [];
      const seen = new Set();
      for (const sg of sigs) {
        const h = this.hsByValid.get(sg.src_net);
        if (h && !seen.has(h.name)) { seen.add(h.name); handshakes.push(h); }
      }
      const width = sigs.reduce((a, sg) => a + (this.nets[sg.net].width || 1), 0);
      this.edges.push({ id: `${e.from}->${e.to}`, from: e.from, to: e.to,
                        signals: sigs, handshakes, width,
                        self: e.from === e.to,
                        viaOnly: sigs.every(sg => sg.via.length > 0) });
    }
    this.edgesByNode = new Map();
    for (const e of this.edges) {
      for (const id of [e.from, e.to]) {
        if (!this.edgesByNode.has(id)) this.edgesByNode.set(id, []);
        this.edgesByNode.get(id).push(e);
      }
    }
    // links: one per unordered pair, carrying both directions
    this.links = [];
    const byPair = new Map();
    for (const e of this.edges) {
      const key = e.from < e.to ? `${e.from}|${e.to}` : `${e.to}|${e.from}`;
      let l = byPair.get(key);
      if (!l) { l = { id: key, a: e.from, b: e.to, fwd: null, back: null }; byPair.set(key, l); this.links.push(l); }
      if (e.from === l.a) l.fwd = e; else l.back = e;
    }
    for (const l of this.links) {
      // orient the link along the direction that carries a handshake valid
      // (or more signals), so its arrowhead reads as the data direction
      if (!l.fwd || (l.back && !l.fwd.handshakes.length && l.back.handshakes.length)) {
        [l.a, l.b, l.fwd, l.back] = [l.b, l.a, l.back, l.fwd];
      }
      l.edges = [l.fwd, l.back].filter(Boolean);
      l.signals = l.edges.reduce((n, e) => n + e.signals.length, 0);
      l.width = l.edges.reduce((n, e) => n + e.width, 0);
      l.viaOnly = l.edges.every(e => e.viaOnly);
      l.self = l.a === l.b;
    }
  }

  static rank(state) { return { fired: 3, stalled: 2, changed: 1, idle: 0 }[state] || 0; }

  linkState(trace, link, k) {
    let best = "idle";
    for (const e of link.edges) {
      const st = this.edgeState(trace, e, k);
      if (Model.rank(st) > Model.rank(best)) best = st;
    }
    return best;
  }

  moduleOf(instPath) {
    const inst = this.instances.get(instPath);
    return this.s.modules[inst.module];
  }

  makeNode(inst) {
    const mod = this.s.modules[inst.module];
    return { id: inst.path, label: inst.path.split(".").pop(), module: inst.module,
             file: mod.file, line: inst.inst_line, external: false,
             ports: mod.ports, signals: mod.signals, params: inst.params || {} };
  }

  // signal path for a port/signal of a node
  path(nodeId, name) { return `${nodeId}.${name}`; }

  // The trace path of a net: its first alias present in the trace.
  netPath(trace, netId) {
    const net = this.nets[netId];
    for (const a of net.aliases) if (trace.has(a)) return a;
    return null;
  }

  // Handshake state of an edge in cycle k: "fired" | "stalled" | "changed" | "idle"
  edgeState(trace, edge, k) {
    let fired = false, stalled = false;
    for (const h of edge.handshakes) {
      const vp = this.netPath(trace, h.valid);
      if (!vp) continue;
      const v = trace.bit(vp, k);
      if (!v) continue;
      const rp = h.ready === null ? null : this.netPath(trace, h.ready);
      const r = rp ? trace.bit(rp, k) : true;
      if (r) fired = true; else stalled = true;
    }
    if (fired) return "fired";
    if (stalled) return "stalled";
    for (const sg of edge.signals) {
      const p = this.netPath(trace, sg.net);
      if (p && trace.changed(p, k)) return "changed";
    }
    return "idle";
  }

  // Fields shown inside a box, picked by signal name.  An entry in
  // presentation.json ({"u_bru": ["bru_pc", ...]}) overrides the rules.
  // kind "inst" fields grey out while the unit holds no instruction;
  // "always" fields (busy, state, counts) stay lit.
  fieldsFor(node, trace, presentation) {
    // the top-level ports hold no instruction: only an explicit list, always lit
    if (node.external && !(presentation && presentation[node.label])) return [];
    const all = [...node.ports.map(p => ({ ...p, port: true })), ...node.signals.filter(s => !s.array)]
      .filter(s => trace.has(this.path(node.id, s.name)));
    const key = (name, kind, label) => ({ name, kind, label });
    const RULES = [
      [/(^|_)pc(_q)?$/, "inst", "pc"], [/(^|_)(inst|bits)(_q)?$/, "inst", "inst"], [/(^|_)target(_q)?$/, "inst", "target"],
      [/(^|_)addr(_q)?$/, "inst", null], [/(^|_)(wb_data|result|res|rdata|wdata|data)(_q)?$/, "inst", null],
      [/(^|_)rd(_q)?$/, "inst", "rd"], [/^(busy|state|occupancy|count|cnt|faulted)$/, "always", null],
      [/(^|_)(mcause|mepc|mtval)(_r)?$/, "always", null], [/(^|_)(pending|in_flight)(_q)?$/, "always", null],
    ];
    const BAN = /(valid|ready|clk|rst|(^|_)op(_q)?$|enable|write$|wmask|wen|mask$)/;
    const override = presentation && presentation[node.label];
    let picks;
    if (override) {
      picks = override.map(n => all.find(s => s.name === n)).filter(Boolean)
        .map(s => ({ s, ...key(s.name, node.external || /(busy|state|count|pending|in_flight|mcause|mepc)/.test(s.name) ? "always" : "inst", s.name) }));
    } else {
      picks = [];
      for (const [rx, kind, label] of RULES) {
        const hits = all.filter(s => rx.test(s.name) && !BAN.test(s.name))
          .sort((a, b) => a.name.length - b.name.length || (b.port ? 1 : 0) - (a.port ? 1 : 0));
        for (const s of hits) {
          if (picks.some(p => p.s === s)) continue;
          // one per rule unless it is a data rule (rs1/rs2 data both matter)
          if (picks.some(p => p.rule === rx) && !/data|rdata|wdata|res/.test(rx.source)) continue;
          const auto = s.name.replace(/^(alu|bru|mlu|dvu|lsu|csr|rf|fetch|trap)_/, "").replace(/_q$/, "");
          picks.push({ s, rule: rx, ...key(s.name, kind, label || (s.width === 5 && /wb_addr$/.test(s.name) ? "rd" : auto)) });
          if (picks.length >= 5) break;
        }
        if (picks.length >= 5) break;
      }
      picks = picks.slice(0, 4);
    }
    return picks.map(p => ({ name: p.s.name, path: this.path(node.id, p.s.name), width: p.s.width, kind: p.kind, label: p.label }));
  }

  // COMB / REG / STATE from what the module declares
  timingOf(node) {
    if (node.external) return "";
    const regs = node.signals.filter(s => s.kind === "reg");
    if (!regs.length) return "COMB";
    if (regs.some(r => /^(state|busy|faulted|pend_valid|occupancy)$/.test(r.name) || /_state$/.test(r.name))) return "STATE";
    return "REG";
  }

  // Small set of "state-like" internal signals for a node's status chips.
  statusSignals(node, trace) {
    if (node.external) return [];
    const picks = [];
    const score = s => {
      const n = s.name;
      let sc = 0;
      if (/(^|_)state$/.test(n) || n === "busy") sc += 5;
      if (/_q$/.test(n) || /valid/.test(n) || /in_flight/.test(n) || /pend|skid|hold|faulted|occupancy/.test(n)) sc += 3;
      if (s.kind === "reg") sc += 2;
      if (s.width <= 4) sc += 1;
      if (s.width > 8) sc -= 3;
      if (s.array) sc -= 10;
      return sc;
    };
    const cands = node.signals.filter(s => !s.array && trace.has(this.path(node.id, s.name)))
      .map(s => ({ s, sc: score(s) })).filter(x => x.sc > 2)
      .sort((a, b) => b.sc - a.sc || a.s.line - b.s.line);
    for (const c of cands.slice(0, 4)) picks.push(c.s);
    return picks;
  }
}
