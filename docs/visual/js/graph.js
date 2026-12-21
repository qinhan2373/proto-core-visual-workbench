// SVG datapath graph: unit boxes, collapsible clusters, one link per pair of
// units (both directions merged), orthogonal lane routing, per-cycle
// handshake state, drag / pan / zoom / selection.

import { formatValue } from "./data.js?v=5e832a8284d1e9ce";
import { directionProfile, directionText, directionDetail } from "./direction.js?v=5e832a8284d1e9ce";

// box anatomy: centred title, a band of instruction chips, then KEY value rows
const BOX_W = 196, BOX_MIN_H = 60, PAD = 22, ROW = 16, CHIP_Y = 29, ROWS_Y = 51;
// a handshake is drawn as two rails: valid leaves / enters a box at RAIL_V of
// its height, ready runs back at RAIL_R; they share trunks and split at branches
const RAIL_V = 0.36, RAIL_R = 0.64;
const CHIP_CW = 6.1, PILL_CW = 6;   // monospace advance at the chip / pill font size
const SVG = "http://www.w3.org/2000/svg";
const MARKERS = ["idle", "back", "changed", "stalled", "fired", "selected", "touches", "ready", "ic-0", "ic-1", "ic-2", "ic-3", "ic-4", "ic-5"];

function el(tag, attrs = {}, parent = null) {
  const e = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (parent) parent.appendChild(e);
  return e;
}

export class Graph {
  constructor(svg, model, layout, callbacks) {
    this.svg = svg;
    this.model = model;
    this.layout = layout;             // {nodeId|clusterId: {x, y}}
    this.cb = callbacks;              // onSelect(kind, id), onLayoutChange(), onClusterChange()
    this.trace = null;
    this.cycle = 0;
    this.selected = null;             // {kind: "node"|"link"|"cluster", id}
    this.showVia = true;
    this.quiet = false;               // draw only active links
    this.authoring = false;           // layout/wiring editing is opt-in (`?edit=1`)
    this.clusters = [];               // [{id, label, members, collapsed}]
    this.presentation = null;         // optional per-box field overrides
    this.heights = new Map();         // drawn node id -> box height
    this.view = { x: 0, y: 0, k: 0.8 };
    this.root = el("g", { class: "root" }, svg);
    this.gStages = el("g", { class: "stages" }, this.root);
    this.gGroups = el("g", { class: "groups" }, this.root);
    this.gEdges = el("g", { class: "edges" }, this.root);
    this.gNodes = el("g", { class: "nodes" }, this.root);
    this.gLabels = el("g", { class: "edge-labels" }, this.root);
    this.nodeEls = new Map();
    this.linkEls = new Map();
    this.tooltip = document.getElementById("tooltip");
    this._tipKey = null;
    this._tipW = 0;
    this._tipH = 0;
    this._tipPoint = null;
    this._tipFrame = 0;
    this._tipTimer = 0;
    this.buildDefs();
    this.buildNodes();
    this.bindPanZoom();
    this.applyView();
  }

  buildDefs() {
    const defs = el("defs", {}, this.svg);
    // arrowheads keep one size whatever the stroke width
    for (const s of MARKERS) {
      for (const dir of ["end", "start"]) {
        const m = el("marker", { id: `arrow-${s}-${dir}`, viewBox: "0 0 10 10", refX: 9, refY: 5, markerUnits: "userSpaceOnUse",
                                 markerWidth: 10, markerHeight: 10, orient: dir === "end" ? "auto" : "auto-start-reverse" }, defs);
        el("path", { d: "M 0 1 L 10 5 L 0 9 z", class: `arrow ${s}` }, m);
      }
    }
    // a stalled box is tinted from the bottom up; stop colours come from CSS
    const g = el("linearGradient", { id: "stall-fill", class: "stall-fill", x1: 0, y1: 1, x2: 0, y2: 0 }, defs);
    el("stop", { offset: 0, class: "s1" }, g);
    el("stop", { offset: 0.72, class: "s0" }, g);
  }

  // ---- clusters ---------------------------------------------------------
  setClusters(list) {
    this.clusters = list.map(c => ({ ...c, members: c.members.filter(m => this.model.nodeById.has(m)) }));
    this.memberOf = new Map();
    for (const c of this.clusters) for (const m of c.members) this.memberOf.set(m, c);
    this.rebuild();
  }

  // the drawn endpoint for a model node: itself, or its collapsed cluster
  vis(id) {
    const c = this.memberOf && this.memberOf.get(id);
    return c && c.collapsed ? c.id : id;
  }

  toggleCluster(id) {
    const c = this.clusters.find(x => x.id === id);
    if (!c) return;
    c.collapsed = !c.collapsed;
    if (this.selected && (this.selected.kind === "cluster" || this.selected.kind === "link")) this.selected = null;
    this.rebuild();
    this.dynamic?.refresh({ animate: false, force: true });
    if (!c.collapsed) this.fit();   // the members may lie outside the current view
    this.cb.onClusterChange();
  }

  // ---- building ---------------------------------------------------------
  pos(id) {
    const p = this.layout[id];
    if (p) return p;
    const n = Object.keys(this.layout).length;
    const q = { x: 80 + (n % 6) * (BOX_W + 60), y: 1300 + Math.floor(n / 6) * (BOX_H + 60) };
    this.layout[id] = q;
    return q;
  }

  drawnNodes() {
    const out = [];
    for (const n of this.model.nodes) if (this.vis(n.id) === n.id) out.push({ id: n.id, node: n });
    for (const c of this.clusters) if (c.collapsed) out.push({ id: c.id, cluster: c });
    return out;
  }

  boxHeight(id) { return this.heights.get(id) || BOX_MIN_H; }

  buildNodes() {
    this.gNodes.innerHTML = "";
    this.nodeEls.clear();
    for (const d of this.drawnNodes()) {
      const p = this.pos(d.id);
      const cls = d.cluster ? "node cluster" : "node" + (d.node.external ? " external" : "");
      const g = el("g", { class: cls, transform: `translate(${p.x},${p.y})` }, this.gNodes);
      let shadow = null;
      if (d.cluster) shadow = el("rect", { class: "box shadow", x: 4, y: 4, width: BOX_W, height: BOX_MIN_H, rx: 6 }, g);
      const halo = el("rect", { class: "halo", width: BOX_W, height: BOX_MIN_H, rx: 6 }, g);
      const box = el("rect", { class: "box", width: BOX_W, height: BOX_MIN_H, rx: 6 }, g);
      // instruction colour strip along the top edge while the unit holds one
      const ibar = el("rect", { class: "ibar", x: 8, y: 0, width: BOX_W - 16, height: 3.5, rx: 1.5 }, g);
      const title = el("text", { class: "title", x: BOX_W / 2, y: 21, "text-anchor": "middle" }, g);
      title.textContent = d.cluster ? d.cluster.label : d.node.label;
      if (d.cluster) el("text", { class: "sub", x: BOX_W / 2, y: 40, "text-anchor": "middle" }, g).textContent = `${d.cluster.members.length} units · collapsed`;
      const tags = el("g", { class: "tags", transform: `translate(0,${CHIP_Y})` }, g);
      const fields = el("g", { class: "fields", transform: `translate(0,${ROWS_Y})` }, g);
      const fieldDefs = d.cluster ? [] : (this.trace ? this.model.fieldsFor(d.node, this.trace, this.presentation) : []);
      const fieldEls = fieldDefs.map((f, i) => {
        const row = el("g", { class: "field", transform: `translate(0,${i * ROW})` }, fields);
        el("rect", { class: "field-bg", x: 10, y: 0, width: BOX_W - 20, height: ROW - 2, rx: 3 }, row);
        el("rect", { class: "field-bar", x: 10, y: 0, width: 2.5, height: ROW - 2 }, row);
        el("text", { class: "field-key", x: 17, y: 10.5 }, row).textContent = f.label;
        const v = el("text", { class: "field-val", x: BOX_W - 16, y: 10.5, "text-anchor": "end" }, row);
        return { row, v, f };
      });
      const h = Math.max(BOX_MIN_H, ROWS_Y + fieldDefs.length * ROW + 8);
      this.heights.set(d.id, h);
      box.setAttribute("height", h);
      halo.setAttribute("height", h);
      if (shadow) shadow.setAttribute("height", h);
      // +/- sits in the top-right corner, clear of the value column
      const btnY = 8;
      if (d.cluster) {
        const btn = el("g", { class: "expand", transform: `translate(${BOX_W - 24},${btnY})` }, g);
        el("rect", { width: 16, height: 16, rx: 3 }, btn);
        el("text", { x: 8, y: 12, "text-anchor": "middle" }, btn).textContent = "+";
        btn.addEventListener("click", ev => { ev.stopPropagation(); this.toggleCluster(d.id); });
        el("title", {}, btn).textContent = "expand";
      } else {
        const c = this.memberOf && this.memberOf.get(d.id);
        if (c) {
          const btn = el("g", { class: "expand", transform: `translate(${BOX_W - 24},${btnY})` }, g);
          el("rect", { width: 16, height: 16, rx: 3 }, btn);
          el("text", { x: 8, y: 12, "text-anchor": "middle" }, btn).textContent = "–";
          btn.addEventListener("click", ev => { ev.stopPropagation(); this.toggleCluster(c.id); });
          el("title", {}, btn).textContent = `collapse ${c.label}`;
        }
      }
      g.addEventListener("pointerdown", ev => this.startDrag(ev, d.id));
      g.addEventListener("click", ev => { ev.stopPropagation(); if (!this.dragged) this.select(d.cluster ? "cluster" : "node", d.id); });
      this.nodeEls.set(d.id, { g, box, ibar, title, tags, fields: fieldEls, node: d.node, cluster: d.cluster });
    }
  }

  buildLinks() {
    // aggregate model links onto drawn endpoints (collapsed clusters)
    this.gEdges.innerHTML = "";
    this.gLabels.innerHTML = "";
    this.linkEls.clear();
    const byPair = new Map();
    for (const l of this.displayLinks ? this.displayLinks() : this.model.links) {
      const a = this.vis(l.a), b = this.vis(l.b);
      if (a === b && l.a !== l.b) continue;          // inside a collapsed cluster
      const key = a < b ? `${a}|${b}` : `${b}|${a}`;
      let d = byPair.get(key);
      if (!d) { d = { id: key, a, b, links: [], fwd: false, back: false }; byPair.set(key, d); }
      d.links.push(l);
      if (a === l.a ? l.fwd : l.back) d.fwd = true;
      if (a === l.a ? l.back : l.fwd) d.back = true;
      // a cluster link keeps the orientation of its first member link
      if (d.links.length === 1 && a !== l.a) { d.a = a; d.b = b; d.fwd = !!l.fwd; d.back = !!l.back; }
    }
    this.drawn = [...byPair.values()];
    for (const d of this.drawn) {
      // orient the drawn link the way most of its member handshakes point;
      // on a tie the way more signals, then more bits, flow (the requester
      // drives address and data, so a bus reads from master to slave)
      const size = e => e ? [e.handshakes.length, e.signals.length, e.signals.reduce((n, sg) => n + (this.model.nets[sg.net].width || 1), 0)] : [0, 0, 0];
      const toB = [0, 0, 0], toA = [0, 0, 0];
      for (const l of d.links) {
        const [n, m] = this.vis(l.a) === d.a ? [size(l.fwd), size(l.back)] : [size(l.back), size(l.fwd)];
        for (let i = 0; i < 3; i++) { toB[i] += n[i]; toA[i] += m[i]; }
      }
      const cmp = toA[0] - toB[0] || toA[1] - toB[1] || toA[2] - toB[2];
      if (cmp > 0) { [d.a, d.b] = [d.b, d.a]; [d.fwd, d.back] = [d.back, d.fwd]; }
      d.self = d.a === d.b;
      d.signals = d.links.reduce((n, l) => n + l.signals, 0);
      d.width = d.links.reduce((n, l) => n + l.width, 0);
      d.viaOnly = d.links.every(l => l.viaOnly);
      const hs = d.links.flatMap(l => l.edges.flatMap(e => e.handshakes.map(h => ({ h, from: this.vis(e.from) }))));
      d.hs = hs.map(x => x.h);
      d.hsFwd = hs.length > 0 && hs[0].from === d.a;
      d.rails = !d.self && hs.length > 0 && hs[0].h.ready !== null;
      const g = el("g", { class: "edge idle" }, this.gEdges);
      const hit = el("path", { class: "hit" }, g);
      const path = el("path", { class: "line" }, g);
      const rhit = el("path", { class: "hit rail-hit" }, g);
      const rail = el("path", { class: "rail" }, g);
      g.addEventListener("click", ev => { ev.stopPropagation(); this.select("link", d.id); });
      g.addEventListener("pointerenter", ev => this.scheduleLinkTip(ev, d));
      g.addEventListener("pointermove", ev => this.moveTip(ev));
      g.addEventListener("pointerleave", () => this.hideTip());
      const label = el("g", { class: "edge-label" }, this.gLabels);
      const rlabel = el("g", { class: "edge-label" }, this.gLabels);
      this.linkEls.set(d.id, { g, path, rail, hit, rhit, label, rlabel, d });
    }
  }

  buildGroups() {
    this.gGroups.innerHTML = "";
    for (const grp of this.model.groups) {
      const g = el("g", { class: "group" }, this.gGroups);
      el("rect", { class: "group-box", rx: 10 }, g);
      el("text", { class: "group-title" }, g).textContent = `${grp.label}  ·  ${grp.module}`;
      grp.el = g;
    }
  }

  // Pipeline stages, from layout.json: {"stages": {"columns": [{"x", "label"}],
  // "y0", "y1", "bands": [{"y", "label"}]}}.  A dashed divider runs down the
  // middle of the gap between neighbouring stage columns, from y0 to y1, with
  // each stage's name above its column; a band is a horizontal divider (the
  // memory system under the core) labelled at its left end.
  buildStages() {
    this.gStages.innerHTML = "";
    const st = this.layout.stages;
    if (!st || !Array.isArray(st.columns)) return;
    const cs = [...st.columns].sort((u, v) => u.x - v.x);
    cs.forEach((c, i) => {
      el("text", { class: "stage-label", x: c.x + BOX_W / 2, y: st.y0 - 10, "text-anchor": "middle" }, this.gStages).textContent = c.label || "";
      const next = cs[i + 1];
      if (next) {
        const x = (c.x + BOX_W + next.x) / 2;
        el("line", { class: "stage-line", x1: x, y1: st.y0 - 26, x2: x, y2: st.y1 }, this.gStages);
      }
    });
    const x0 = cs[0].x - 40, x1 = cs[cs.length - 1].x + BOX_W + 40;
    for (const b of st.bands || []) {
      el("line", { class: "stage-line band", x1: x0, y1: b.y, x2: x1, y2: b.y }, this.gStages);
      el("text", { class: "stage-label band", x: x0, y: b.y + 18 }, this.gStages).textContent = b.label || "";
    }
  }

  rebuild() {
    this.buildStages();
    this.buildNodes();
    this.buildLinks();
    this.buildGroups();
    this.relayout();
    this.update();
  }

  // ---- geometry ---------------------------------------------------------
  relayout() {
    for (const [id, els] of this.nodeEls) {
      const p = this.pos(id);
      els.g.setAttribute("transform", `translate(${p.x},${p.y})`);
    }
    for (const grp of this.model.groups) {
      const ids = [...new Set(grp.members.map(m => this.vis(m)))].filter(id => this.nodeEls.has(id));
      const r = grp.el.querySelector("rect"), t = grp.el.querySelector("text");
      if (!ids.length) { r.setAttribute("width", 0); t.textContent = ""; continue; }
      const ps = ids.map(id => ({ ...this.pos(id), h: this.boxHeight(id) }));
      const x0 = Math.min(...ps.map(p => p.x)) - PAD, y0 = Math.min(...ps.map(p => p.y)) - PAD;
      const x1 = Math.max(...ps.map(p => p.x)) + BOX_W + PAD, y1 = Math.max(...ps.map(p => p.y + p.h)) + PAD;
      r.setAttribute("x", x0); r.setAttribute("y", y0); r.setAttribute("width", x1 - x0); r.setAttribute("height", y1 - y0);
      // scope label sits just above the dashed outline, like a drawing frame
      t.setAttribute("x", x0 + 2); t.setAttribute("y", y0 - 6);
    }
    this.routeLinks();
  }

  // Every link leaves its source's right edge and enters its target's left
  // edge (a plain link at mid height, a handshake's two rails at RAIL_V and
  // RAIL_R).  Links that share a column run down one vertical trunk beside
  // it and branch off; links that share a target come in along one line.
  // Coinciding segments draw as one bus, which is what makes the picture
  // readable.
  routeLinks() {
    const R = 0, LANE = 8, M = 6, GAP = 26;   // R = 0: square corners, as on a schematic
    const rounded = pts => {
      let d = `M ${pts[0].x} ${pts[0].y}`;
      for (let i = 1; i < pts.length - 1; i++) {
        const p0 = pts[i - 1], p1 = pts[i], p2 = pts[i + 1];
        const d1 = Math.hypot(p1.x - p0.x, p1.y - p0.y), d2 = Math.hypot(p2.x - p1.x, p2.y - p1.y);
        const r = Math.min(R, d1 / 2, d2 / 2);
        if (r < 1) { d += ` L ${p1.x} ${p1.y}`; continue; }
        const ax = p1.x - Math.sign(p1.x - p0.x) * r, ay = p1.y - Math.sign(p1.y - p0.y) * r;
        const bx = p1.x + Math.sign(p2.x - p1.x) * r, by = p1.y + Math.sign(p2.y - p1.y) * r;
        d += ` L ${ax} ${ay} Q ${p1.x} ${p1.y} ${bx} ${by}`;
      }
      const l = pts[pts.length - 1];
      return d + ` L ${l.x} ${l.y}`;
    };
    const allBoxes = [...this.nodeEls.keys()].map(id => ({ id, ...this.pos(id), h: this.boxHeight(id) }));
    const crossings = (pts, skip) => {
      let n = 0;
      for (const b of allBoxes) {
        if (skip.has(b.id)) continue;
        const x0 = b.x - M, x1 = b.x + BOX_W + M, y0 = b.y - M, y1 = b.y + b.h + M;
        for (let i = 1; i < pts.length; i++) {
          const p = pts[i - 1], q = pts[i];
          const sx0 = Math.min(p.x, q.x), sx1 = Math.max(p.x, q.x), sy0 = Math.min(p.y, q.y), sy1 = Math.max(p.y, q.y);
          if (sx1 >= x0 && sx0 <= x1 && sy1 >= y0 && sy0 <= y1) { n++; break; }
        }
      }
      return n;
    };
    const length = pts => { let l = 0; for (let i = 1; i < pts.length; i++) l += Math.abs(pts[i].x - pts[i - 1].x) + Math.abs(pts[i].y - pts[i - 1].y); return l; };
    const dedupe = pts => pts.filter((p, i) => i === 0 || p.x !== pts[i - 1].x || p.y !== pts[i - 1].y);

    // Columns are pipeline stages (the distinct x of the boxes).  The gap
    // right of a column holds, left to right: its forward trunk (wires
    // leaving the column), its return lane (wires coming back into it from
    // the next stage), then the next column's input lane.
    const cols = [...new Set(allBoxes.map(b => b.x))].sort((u, v) => u - v);
    const col = x => cols.indexOf(x);
    const trunkX = id => this.pos(id).x + BOX_W + GAP;
    const returnX = id => this.pos(id).x + BOX_W + GAP + 20;
    const inX = id => this.pos(id).x - GAP;
    const targetSlot = id => [...this.nodeEls.keys()].indexOf(id) % 4;
    // where a wire meets a box edge, as a fraction of its height: forward
    // wires use the caller's (mid, or the two rails); backward wires leave
    // and arrive low on the box, clear of the forward ones
    const backFrac = lane => lane < 0 ? 0.72 : lane > 0 ? 0.88 : 0.8;

    // -> { pts, detour }; detour: it needs a corridor round other boxes,
    // which only a link that skips a stage (or is blocked) does.
    // lane: -1 valid rail, +1 ready rail, 0 a plain link
    const route = (d, frac, lane) => {
      const pa = { ...this.pos(d.a), h: this.boxHeight(d.a) }, pb = { ...this.pos(d.b), h: this.boxHeight(d.b) };
      const skip = new Set([d.a, d.b]);
      const step = col(pb.x) - col(pa.x);
      const back = step < 0;
      const fa = back ? backFrac(lane) : frac, fb = back ? backFrac(lane) : frac;
      // forward wires leave the right edge and enter the left one; backward
      // wires leave the left edge and enter the right one
      const a = { x: back ? pa.x : pa.x + BOX_W, y: pa.y + pa.h * fa };
      const b = { x: back ? pb.x + BOX_W : pb.x, y: pb.y + pb.h * fb };
      const direct = [], around = [];
      if (d.self) {
        const y = pa.y + pa.h + 16;
        const s0 = { x: pa.x + BOX_W, y: pa.y + pa.h / 2 }, s1 = { x: pa.x, y: pa.y + pa.h / 2 };
        around.push([s0, { x: s0.x + 14, y: s0.y }, { x: s0.x + 14, y }, { x: pa.x - 14, y }, { x: pa.x - 14, y: s1.y }, s1]);
      } else if (step === 0) {
        // same column: straight vertical between the facing edges, with a
        // small lane offset so several such links stay apart
        const off = (targetSlot(d.b) - 1.5) * LANE + lane * 14;
        const x = pa.x + BOX_W / 2 + off;
        const down = pb.y > pa.y;
        direct.push([{ x, y: down ? pa.y + pa.h : pa.y }, { x, y: down ? pb.y : pb.y + pb.h }]);
        // a box between them: out to the column's trunk and back in on the right
        const xa = trunkX(d.a), ya = pa.y + pa.h * frac, yb = pb.y + pb.h * frac;
        direct.push([{ x: pa.x + BOX_W, y: ya }, { x: xa, y: ya }, { x: xa, y: yb }, { x: pb.x + BOX_W, y: yb }]);
      } else if (step > 0) {
        // a later stage: down the source's trunk, or along the target's input
        // lane (across the stages in between when it skips some: direct as
        // long as it slips between their boxes)
        const xa = trunkX(d.a), xb = inX(d.b);
        direct.push([a, { x: xa, y: a.y }, { x: xa, y: b.y }, b]);
        direct.push([a, { x: xb, y: a.y }, { x: xb, y: b.y }, b]);
      } else {
        // an earlier stage: along that stage's return lane, so everything
        // coming back into one column shares one bus
        const xr = returnX(d.b) + lane * 6;
        direct.push([a, { x: xr, y: a.y }, { x: xr, y: b.y }, b]);
      }
      if (!d.self) {
        // corridors above every column the link spans, below them, or in a
        // free row gap; from there the wire drops onto the target's top (or
        // rises into its bottom), or comes in at the side it would normally use
        const jitter = targetSlot(d.b) * LANE;
        const span = allBoxes.filter(bx => bx.x + BOX_W >= Math.min(pa.x, pb.x) && bx.x <= Math.max(pa.x, pb.x));
        const top = Math.min(...span.map(c => c.y)), bottom = Math.max(...span.map(c => c.y + c.h));
        const ys = new Set([top - 24 - jitter, bottom + 24 + jitter]);
        for (const bx of span) { ys.add(bx.y - 24 - jitter); ys.add(bx.y + bx.h + 24 + jitter); }
        const xs = back ? pa.x - 13 : trunkX(d.a);                  // first vertical, beside the source
        const xe = back ? returnX(d.b) + lane * 6 : inX(d.b);      // last vertical, beside the target
        const cx = pb.x + BOX_W / 2 + lane * 7;
        for (const yc of ys) {
          const head = [a, { x: xs, y: a.y }, { x: xs, y: yc }];
          if (yc < pb.y) around.push(dedupe([...head, { x: cx, y: yc }, { x: cx, y: pb.y }]));
          if (yc > pb.y + pb.h) around.push(dedupe([...head, { x: cx, y: yc }, { x: cx, y: pb.y + pb.h }]));
        }
        for (const yc of ys) around.push(dedupe([a, { x: xs, y: a.y }, { x: xs, y: yc }, { x: xe, y: yc }, { x: xe, y: b.y }, b]));
      }
      // a crossing costs more than anything; direct routes before corridors;
      // then candidate order, weighed against length, so links into the same
      // target tend to share a corridor without taking a detour round the sheet
      let best = null, bestKey = Infinity, detour = false;
      [...direct, ...around].forEach((c, i) => {
        const key = crossings(c, skip) * 100000 + i * 200 + length(c) / 2;
        if (key < bestKey) { bestKey = key; best = c; detour = i >= direct.length; }
      });
      return { pts: best, detour, back };
    };
    // the pills sit on the last stretch that can hold them, nearest the
    // target: on a fan-out that is each branch, not the shared trunk or
    // corridor where several links' midpoints would pile up
    // (a backward wire carries them where it leaves its source instead: its
    // last stretch is the shared return lane)
    const pillAt = (pts, fromStart) => {
      const n = pts.length;
      for (let j = 1; j < n; j++) {
        const i = fromStart ? j : n - j;
        const p = pts[i - 1], q = pts[i];
        if (Math.abs(q.x - p.x) + Math.abs(q.y - p.y) >= 60) return { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2, vertical: p.x === q.x };
      }
      return { x: (pts[0].x + pts[pts.length - 1].x) / 2, y: (pts[0].y + pts[pts.length - 1].y) / 2, vertical: false };
    };

    for (const d of this.drawn) {
      const els = this.linkEls.get(d.id);
      const r = route(d, d.rails ? RAIL_V : 0.5, d.rails ? -1 : 0);
      const pts = r.pts;
      // a wire that skips a stage needs a detour: it stays hidden while idle
      d.detour = r.detour || d.self;
      // a backward wire (into an earlier stage, or a loop) is feedback
      d.back_link = d.self || r.back;
      const path = rounded(pts);
      const mid = pillAt(pts, r.back);
      els.path.setAttribute("d", path);
      els.hit.setAttribute("d", path);
      els.label.setAttribute("transform", `translate(${mid.x},${mid.y})`);
      if (d.rails) {
        const rpts = route(d, RAIL_R, 1).pts;
        const rpath = rounded(rpts), rmid = pillAt(rpts, r.back);
        // rails that share their last stretch would stack V on R: slide R along it
        if (Math.abs(rmid.x - mid.x) < 48 && Math.abs(rmid.y - mid.y) < 18) {
          if (rmid.vertical) rmid.y = mid.y + 20; else rmid.x = mid.x + 48;
        }
        els.rail.setAttribute("d", rpath);
        els.rlabel.setAttribute("transform", `translate(${rmid.x},${rmid.y})`);
        els.rhit.setAttribute("d", rpath);
      } else {
        els.rail.removeAttribute("d");
        els.rhit.removeAttribute("d");
      }
    }
  }

  // ---- per-cycle state -----------------------------------------------------
  setTrace(trace) { this.trace = trace; this.rebuild(); }
  setCycle(k) { this.cycle = k; this.update(); }

  linkState(d) {
    let best = "idle";
    for (const l of d.links) {
      const st = this.model.linkState(this.trace, l, this.cycle);
      if (this.model.constructor.rank(st) > this.model.constructor.rank(best)) best = st;
    }
    return best;
  }

  occupants(id, k) {
    if (!this.trace) return [];
    const els = this.nodeEls.get(id);
    if (els && els.cluster) return [];
    return this.trace.occupants(id, k);
  }

  update() {
    if (!this.trace || !this.drawn) return;
    const k = this.cycle;
    const touchesSel = id => this.selected && this.selected.kind !== "link" && id === this.selected.id;
    const active = new Set();
    const dyed = [];
    for (const d of this.drawn) {
      const state = this.linkState(d);
      d._state = state;
      const els = this.linkEls.get(d.id);
      const sel = this.selected && this.selected.kind === "link" && this.selected.id === d.id;
      const touches = touchesSel(d.a) || touchesSel(d.b);
      const busy = state === "fired" || state === "stalled";
      const kind = d.back_link ? "back" : "fwd";
      // at rest only direct wires are drawn; one that needs a detour round
      // other boxes appears when it fires or stalls, or with a selected end -
      // unless layout.json names it under "show" (a bus that is part of the
      // drawing, like the fetch bus to the memory system)
      const pinned = (this.layout.show || []).includes(d.id);
      const hidden = (!this.showVia && d.viaOnly) || (!sel && !touches && !busy && (this.quiet || (d.detour && !pinned)));
      // In critical-path mode the projection itself decides emphasis; a
      // selected module must not fade the very path being analysed.
      const dim = this.selected && !this.criticalMode && !sel && !touches;
      els.g.setAttribute("class", `edge ${state} ${kind}${d.detour ? " detour" : ""}${pinned ? " pinned" : ""}${sel ? " selected" : ""}${touches ? " touches" : ""}${dim ? " dim" : ""}${hidden ? " hidden" : ""}`);
      // dye: a fired link takes the colour of the instruction its source holds
      let dye = null;
      if (state === "fired") {
        // the instruction leaving a unit is its oldest occupant
        const occ = this.occupants(d.a, k).filter(o => o.inst !== null);
        if (occ.length) dye = this.trace.colourOf(occ[0].inst);
      }
      els.path.style.stroke = dye !== null ? `var(--ic-${dye})` : "";
      // one weight for every wire, a heavier one while it carries something
      els.path.style.strokeWidth = (busy ? 2.4 : 1.6) + "px";
      const m = sel ? "selected" : dye !== null ? `ic-${dye}` : busy ? state : touches ? "touches" : kind === "back" ? "back" : state;
      const arrow = (on, mk, end) => on ? `url(#arrow-${mk}-${end})` : "none";
      // bits of the main handshake: the rails' colours and the V / R pills
      let v = null, r = null;
      if (d.hs.length) {
        const h = d.hs[0];
        const vp = this.model.netPath(this.trace, h.valid), rp = h.ready === null ? null : this.model.netPath(this.trace, h.ready);
        v = vp ? this.trace.value(vp, k) : "?";
        r = rp ? this.trace.value(rp, k) : "-";
      }
      if (d.rails) {
        // valid runs with the handshake, ready runs back against it
        els.path.setAttribute("marker-end", arrow(d.hsFwd, m, "end"));
        els.path.setAttribute("marker-start", arrow(!d.hsFwd, m, "start"));
        const rm = sel ? "selected" : r === "1" ? "ready" : state === "stalled" ? "stalled" : "back";
        els.rail.setAttribute("class", `rail r${r}`);
        els.rail.setAttribute("marker-start", arrow(d.hsFwd, rm, "start"));
        els.rail.setAttribute("marker-end", arrow(!d.hsFwd, rm, "end"));
      } else {
        els.path.setAttribute("marker-end", arrow(d.fwd, m, "end"));
        els.path.setAttribute("marker-start", arrow(d.back, m, "start"));
      }
      // pills: V (and +n more handshakes) on the valid rail, R on the ready
      // rail, always while the link is drawn; a plain link only says its
      // size, and only when selected
      const pv = [], pr = [];
      if (d.hs.length) {
        pv.push({ text: `V${v}`, cls: `pill valid v${v}` + (dye !== null && v === "1" ? ` ic-${dye}` : "") });
        if (d.hs.length > 1) pv.push({ text: `+${d.hs.length - 1}`, cls: "pill more" });
        if (r !== "-") (d.rails ? pr : pv).push({ text: `R${r}`, cls: `pill ready r${r}` + (state === "stalled" ? " stalled" : "") });
      } else if (sel || touches) {
        pv.push({ text: `${d.signals}·${d.width}b`, cls: "pill more" });
      }
      for (const [lab, pills] of [[els.label, pv], [els.rlabel, pr]]) {
        const show = !hidden && pills.length > 0;
        lab.setAttribute("class", `edge-label ${state}${show ? "" : " hidden"}${dim ? " dim" : ""}`);
        if (show) this.drawPills(lab, pills);
      }
      if (dye !== null || state === "fired" || state === "stalled") dyed.push(els.g);
      if (state === "fired") active.add(d.a);
      if (state === "stalled") active.add("stall:" + d.b);
    }
    for (const g of dyed) this.gEdges.appendChild(g);   // active links on top
    for (const [id, els] of this.nodeEls) {
      const sel = this.selected && this.selected.kind !== "link" && this.selected.id === id;
      els.g.classList.toggle("selected", !!sel);
      els.g.classList.toggle("firing", active.has(id));
      els.g.classList.toggle("stalling", active.has("stall:" + id));
      if (els.node) this.updateBox(id, els);
    }
  }

  updateBox(id, els) {
    const k = this.cycle, t = this.trace;
    const occ = this.occupants(id, k);
    // chips: one per instruction the unit holds (`I<n> op`, plus the IFU / scoreboard
    // slot), then the dispatcher's stall reason; centred under the title, and
    // shortened to `I<n> slot` when the full labels do not fit the box
    const chips = occ.slice(0, 3).map(o => {
      const r = o.inst !== null ? t.instructions[o.inst] : null;
      const colour = r ? r.colour : null;
      const slot = o.slot && o.slot !== "exec" && o.slot !== "head" ? o.slot : "";
      const name = r ? `I${r.id}` : "?";
      return { full: [name, r ? r.op || "?" : "", slot && "· " + slot].filter(Boolean).join(" "), short: slot ? `${name} ${slot}` : name,
               cls: "tag" + (colour !== null ? ` ic-${colour}` : " ic-none") + (o.stalled ? " stalled" : "") };
    });
    const ev = t.eventsAt(k).find(e => e.kind === "stall");
    if (ev && id.endsWith("u_dispatch")) {
      const why = ev.reasons.join("+").slice(0, 14);
      chips.push({ full: why, short: why, cls: "tag stall-reason" });
    }
    const width = key => chips.reduce((n, c) => n + c[key].length * CHIP_CW + 10, 0) + Math.max(0, chips.length - 1) * 4;
    const key = width("full") <= BOX_W - 16 ? "full" : "short";
    els.tags.innerHTML = "";
    let x = (BOX_W - width(key)) / 2;
    for (const c of chips) {
      const w = c[key].length * CHIP_CW + 10;
      const g = el("g", { class: c.cls, transform: `translate(${x},0)` }, els.tags);
      el("rect", { width: w, height: 15, rx: 4 }, g);
      el("text", { x: w / 2, y: 11, "text-anchor": "middle" }, g).textContent = c[key];
      x += w + 4;
    }
    // an empty chip band would leave a hole under the title: drop the title into it
    els.title.setAttribute("y", chips.length ? 21 : 30);
    els.g.classList.toggle("holds", occ.length > 0);
    const held = occ.some(o => o.inst !== null);
    const first = occ.find(o => o.inst !== null);
    const colour = first ? t.instructions[first.inst].colour : null;
    els.ibar.setAttribute("class", colour !== null && colour !== undefined ? `ibar ic-${colour}` : "ibar");
    for (const f of els.fields) {
      const v = t.value(f.f.path, k);
      const text = f.f.width === 1 ? v : (f.f.width === 5 && /rd|addr/.test(f.f.name) && !/dbus|ibus|csr/.test(f.f.name) ? "x" + parseInt(v, 16) : formatValue(v, f.f.width).replace(/^0x/, ""));
      f.v.textContent = text;
      const inactive = f.f.kind === "inst" && !held;
      f.row.setAttribute("class", `field${inactive ? " inactive" : ""}${t.changed(f.f.path, k) ? " changed" : ""}${!inactive && colour !== null ? ` ic-${colour}` : ""}`);
    }
  }

  // side-by-side pills centred on the wire: [{text, cls}]
  drawPills(g, pills) {
    // Playback calls update() once per cycle, and almost every pill keeps its
    // text: rebuilding the same rect/text pairs was a measurable part of the
    // per-cycle cost. The signature check makes an unchanged row free.
    const key = pills.length ? pills.map(p => `${p.cls}\u0000${p.text}`).join("\u0001") : "";
    if (g._pillKey === key) return;
    g._pillKey = key;
    g.innerHTML = "";
    const ws = pills.map(p => p.text.length * PILL_CW + 8);
    let x = -(ws.reduce((a, b) => a + b, 0) + 3 * (pills.length - 1)) / 2;
    pills.forEach((p, i) => {
      const c = el("g", { class: p.cls, transform: `translate(${x},0)` }, g);
      el("rect", { y: -7.5, width: ws[i], height: 15, rx: 4 }, c);
      el("text", { x: ws[i] / 2, y: 3.5, "text-anchor": "middle" }, c).textContent = p.text;
      x += ws[i] + 3;
    });
  }

  // ---- interaction -----------------------------------------------------------
  select(kind, id) {
    this.selected = kind ? { kind, id } : null;
    this.update();
    this.cb.onSelect(kind, id);
  }

  linkById(id) { return this.drawn.find(d => d.id === id); }

  startDrag(ev, id) {
    if (!this.authoring) return;
    if (ev.button !== 0 || ev.target.closest(".expand")) return;
    ev.stopPropagation();
    const start = { x: ev.clientX, y: ev.clientY };
    const p0 = { ...this.pos(id) };
    this.dragged = false;
    const move = e => {
      const dx = (e.clientX - start.x) / this.view.k, dy = (e.clientY - start.y) / this.view.k;
      if (!this.dragged && Math.abs(dx) + Math.abs(dy) <= 2) return;
      this.dragged = true;
      this.layout[id] = { ...this.layout[id], x: Math.round((p0.x + dx) / 4) * 4, y: Math.round((p0.y + dy) / 4) * 4 };
      this.relayout();
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      if (this.dragged) this.cb.onLayoutChange();
      setTimeout(() => { this.dragged = false; }, 0);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }

  bindPanZoom() {
    let panning = null;
    this.svg.addEventListener("pointerdown", ev => {
      if (ev.button !== 0 || ev.target.closest(".node") || ev.target.closest(".edge")) return;
      panning = { x: ev.clientX, y: ev.clientY, vx: this.view.x, vy: this.view.y, moved: false };
    });
    window.addEventListener("pointermove", ev => {
      if (!panning) return;
      this.hideTip();
      const dx = ev.clientX - panning.x, dy = ev.clientY - panning.y;
      if (!panning.moved && Math.abs(dx) + Math.abs(dy) > 2) {
        panning.moved = true;
        if (this.setPanHover) {
          this.setPanHover(true);
          if (ev.buttons === 1) this.svg.setPointerCapture(ev.pointerId);
        }
      }
      this.view.x = panning.vx + dx; this.view.y = panning.vy + dy;
      this.applyView();
    });
    const finish = () => {
      if (panning) this.setPanHover?.(false);
      panning = null;
    };
    window.addEventListener("pointercancel", finish);
    window.addEventListener("blur", finish);
    window.addEventListener("pointerup", () => {
      if (panning && !panning.moved) this.select(null, null);
      finish();
    });
    this.svg.addEventListener("wheel", ev => {
      ev.preventDefault();
      this.wheelZoom(ev);
    }, { passive: false });
    return finish;
  }

  wheelZoom(ev) {
    this.hideTip();
    const r = this.svgRect();
    const mx = ev.clientX - r.left, my = ev.clientY - r.top;
    const f = ev.deltaY < 0 ? 1.1 : 1 / 1.1;
    const k2 = Math.min(this.maxZoom ?? 3, Math.max(this.minZoom ?? 0.2, this.view.k * f));
    this.view.x = mx - (mx - this.view.x) * (k2 / this.view.k);
    this.view.y = my - (my - this.view.y) * (k2 / this.view.k);
    this.view.k = k2;
    this.applyView();
  }

  /**
   * The SVG box is stable between resizes and scrolls. Every wheel tick used to
   * force a layout by reading it, which showed up as multi-frame long tasks
   * while zooming.
   */
  svgRect() {
    if (!this._svgRect) {
      const r = this.svg.getBoundingClientRect();
      this._svgRect = { left: r.left, top: r.top, width: r.width, height: r.height };
      if (!this._svgRectInvalidated) {
        this._svgRectInvalidated = true;
        const invalidate = () => { this._svgRect = null; };
        window.addEventListener("resize", invalidate);
        window.addEventListener("scroll", invalidate, true);
        // The initial resize notification also runs after first paint.
        // Refresh here while layout is current, before the next cycle seek.
        if (typeof ResizeObserver !== "undefined") new ResizeObserver(() => {
          invalidate();
          this.svgRect();
        }).observe(this.svg);
      }
    }
    return this._svgRect;
  }

  keepViewCenter(changeLayout) {
    const before = this.svg.getBoundingClientRect();
    changeLayout();
    const after = this.svg.getBoundingClientRect();
    this._svgRect = null;
    if (after.width === before.width && after.height === before.height) return;
    if (this.isFitView?.()) { this.fit(); return; }
    // Translate by half the viewport delta to keep the same diagram point at its center.
    const dx=(after.width-before.width)/2, dy=(after.height-before.height)/2;
    if (this.motionPreference) {
      this.setCameraView({k:this.view.k,x:this.view.x+dx,y:this.view.y+dy});
    } else {
      this.view.x+=dx; this.view.y+=dy;
      this.applyView();
    }
  }

  setCameraView(target) {
    this.view = target;
    this.applyView();
  }

  applyView() {
    this.root.setAttribute("transform", `translate(${this.view.x},${this.view.y}) scale(${this.view.k})`);
    // the background grid is part of the drawing: it pans and zooms with it,
    // doubling its pitch when zoomed out far enough to turn into a haze
    let s = 28 * this.view.k;
    while (s < 14) s *= 2;
    this.svg.style.backgroundSize = `${s}px ${s}px`;
    this.svg.style.backgroundPosition = `${this.view.x}px ${this.view.y}px`;
  }

  fit() {
    const ps = [...this.nodeEls.keys()].map(id => ({ ...this.pos(id), h: this.boxHeight(id) }));
    const x0 = Math.min(...ps.map(p => p.x)) - 40, y0 = Math.min(...ps.map(p => p.y)) - 60;
    const x1 = Math.max(...ps.map(p => p.x)) + BOX_W + 40, y1 = Math.max(...ps.map(p => p.y + p.h)) + 80;
    const r = this.svgRect();
    const k = Math.min(r.width / (x1 - x0), r.height / (y1 - y0), 1.5);
    this.view = { k, x: (r.width - (x1 - x0) * k) / 2 - x0 * k, y: (r.height - (y1 - y0) * k) / 2 - y0 * k };
    this.applyView();
  }

  // Building the bundle tooltip is not free (hundreds of records, a forced
  // measurement). Let the pointer settle on the wire first, so crossing a
  // bundle on the way to a module never pays for a tooltip nobody reads.
  scheduleLinkTip(ev, d) {
    if (this._tipTimer) clearTimeout(this._tipTimer);
    const point = { clientX: ev.clientX, clientY: ev.clientY };
    this._tipTimer = setTimeout(() => {
      this._tipTimer = 0;
      if (this.hover && (this.hover.kind !== "link" || this.hover.id !== d.id)) return;
      this.showLinkTip(point, d);
    }, 70);
  }

  showLinkTip(ev, d) {
    const k = this.cycle, t = this.trace;
    const key = `link:${d.id}:${k}`;
    if (this._tipKey === key && !this.tooltip.hidden) { this.moveTip(ev); return; }
    const signals = d.links.flatMap(l => l.edges.flatMap(e => e.signals
      .filter(sg => this.showsSignal ? this.showsSignal(sg, e) : this.showVia || !sg.via.length).map(sg => ({ e, sg }))));
    const rows = [];
    for (const { e, sg } of signals.slice(0, 14)) {
      const net = this.model.nets[sg.net];
      const p = t ? (sg.tracePath && t.has(sg.tracePath) ? sg.tracePath : this.model.netPath(t, sg.net)) : null;
      const v = p ? formatValue(t.value(p, k), net.width || 1) : "";
      const via = sg.via.length ? ` ⇠ ${sg.via.map(x => x.split(".").pop()).join(" ⇠ ")}` : "";
      const dir = e.from === d.a || (this.vis(e.from) === d.a) ? "→" : "←";
      rows.push(`<div class="tip-row"><span class="tip-name">${dir} ${sg.src_port} → ${sg.dst_port}${via}</span><span class="tip-val">${v}</span></div>`);
    }
    const more = signals.length > 14 ? `<div class="tip-more">… ${signals.length - 14} more</div>` : "";
    const width = signals.reduce((sum, { sg }) => sum + (this.model.nets[sg.net]?.width || 1), 0);
    // Direction comes only from the RTL records, never from the drawn geometry.
    const records = d.links.flatMap(l => l.edges.flatMap(e => e.signals.map(sg => ({ ...sg,
      from: e.from, to: e.to, edge: e, width: this.model.nets[sg.net]?.width || 1 }))));
    const direction = directionProfile(records, d, this);
    this.setTip(`<div class="tip-title">${directionText(direction, d)} · ${signals.length} signals · ${width} bits</div><div class="tip-dir">${directionDetail(direction, d)}</div>${rows.join("")}${more}`, key, ev);
  }
  setTip(html, key, ev) {
    this.tooltip.innerHTML = html;
    this.tooltip.hidden = false;
    this._tipKey = key;
    // Measure once per content change; pointermove must never force layout.
    this._tipW = 0;
    this._tipH = 0;
    this.placeTip(ev);
  }
  placeTip(ev) {
    const t = this.tooltip;
    if (!this._tipW) {
      this._tipW = t.offsetWidth;
      this._tipH = t.offsetHeight;
    }
    t.style.left = Math.min(window.innerWidth - this._tipW - 12, ev.clientX + 14) + "px";
    t.style.top = Math.min(window.innerHeight - this._tipH - 12, ev.clientY + 14) + "px";
  }
  moveTip(ev) {
    if (this.tooltip.hidden) return;
    this._tipPoint = { clientX: ev.clientX, clientY: ev.clientY };
    if (this._tipFrame) return;
    this._tipFrame = requestAnimationFrame(() => {
      this._tipFrame = 0;
      if (!this.tooltip.hidden && this._tipPoint) this.placeTip(this._tipPoint);
    });
  }
  hideTip() {
    this.tooltip.hidden = true;
    this._tipKey = null;
    this._tipW = 0;
    this._tipH = 0;
    this._tipPoint = null;
    if (this._tipTimer) {
      clearTimeout(this._tipTimer);
      this._tipTimer = 0;
    }
    if (this._tipFrame) {
      cancelAnimationFrame(this._tipFrame);
      this._tipFrame = 0;
    }
  }
}
