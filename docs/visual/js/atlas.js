import { addModuleFace } from "./module-faces.js?v=5e832a8284d1e9ce";
// Navigation belongs to the viewport; the diagram remains the RTL graph.
// No alternate topology, inferred timing or persistent layout is created here.
const NS = 'http://www.w3.org/2000/svg';
const $ = id => document.getElementById(id);
const node = (tag, attrs, parent) => {
  const el = document.createElementNS(NS, tag);
  Object.entries(attrs).forEach(([key, value]) => el.setAttribute(key, value));
  parent.append(el); return el;
};
const GROUPS = [
  ['Front end', ['ifu', 'dispatch', 'scoreboard', 'regfile']],
  ['Execution', ['alu', 'bru', 'mlu', 'dvu', 'csr', 'lsu']],
  ['Exception control', ['fault_ctrl']],
];
const COPY = {
  ifu: ['IFU', 'Fetch & redirect'], dispatch: ['Dispatch', 'Decode & issue'],
  scoreboard: ['Scoreboard', 'Register dependencies'], regfile: ['Regfile', 'Architectural registers'],
  alu: ['ALU', 'Integer arithmetic'], bru: ['BRU', 'Branch & system'],
  mlu: ['MLU', 'Multiply'], dvu: ['DVU', 'Divide & remainder'],
  csr: ['CSR', 'System registers'], lsu: ['LSU', 'Load & store'],
  fault_ctrl: ['Fault Ctrl', 'Capture & drain'],
};

// Search, selection and the design map operate on a graph's visible bodies.
// Each architecture supplies its sections, labels and camera policy.
export class AtlasExplorer {
  constructor(graph, app, { sections, focus, isCore, beforeNavigate, caption }) {
    this.graph = graph; this.app = app;
    this.sections = sections; this.focus = focus; this.caption = caption;
    this.isCore = isCore; this.beforeNavigate = beforeNavigate;
    this.rail = $('atlasRail'); this.map = $('atlasMap'); this.entries = [];
    $('atlasSearch').addEventListener('input', event => this.filter(event.target.value));
    $('atlasToggle').addEventListener('click', () => graph.keepViewCenter(() => {
      const closed = this.app.classList.toggle('atlas-collapsed');
      $('atlasToggle').setAttribute('aria-expanded', String(!closed));
    }));
    this.map.addEventListener('pointerdown', event => {
      if (event.button !== 0 || !this.bounds) return;
      const r = this.map.getBoundingClientRect(), b = this.bounds;
      this.recenter(b.x + (event.clientX - r.left) / r.width * b.w,
        b.y + (event.clientY - r.top) / r.height * b.h);
    });
    this.map.addEventListener('keydown', event => {
      const directions = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
      const step = directions[event.key];
      if (!step) return;
      event.preventDefault(); event.stopPropagation();
      const g = this.graph, r = g.svg.getBoundingClientRect();
      this.recenter((r.width / 2 - g.view.x) / g.view.k + step[0] * r.width / g.view.k * .2,
        (r.height / 2 - g.view.y) / g.view.k + step[1] * r.height / g.view.k * .2);
    });
    // Watch selection, not animation frames or individual packet mutations.
    new MutationObserver(() => this.schedule()).observe(this.graph.gNodes, {
      subtree: true, attributes: true, attributeFilter: ['class'],
    });
    new ResizeObserver(entries => {
      this.size = { width: entries[0].contentRect.width, height: entries[0].contentRect.height };
      this.schedule();
    }).observe(this.graph.svg);
  }

  sync() {
    this.entries = []; this.rail.querySelector('.atlas-modules').replaceChildren();
    for (const [label, items] of this.sections(this.graph)) {
      if (!items.length) continue;
      const section = document.createElement('section');
      const heading = document.createElement('h3'); heading.textContent = label;
      this.caption?.(heading,label);
      section.append(heading);
      for (const item of items) {
        if (item.e.node?.representedBy) continue;
        const { copy } = item;
        const button = document.createElement('button'); button.type = 'button';
        button.className = 'atlas-module'; button.dataset.module = item.id;
        button.dataset.moduleRole = item.e.g.dataset.moduleRole || 'neutral';
        const icon = document.createElement('i');
        const shortLabel = this.graph.session?.architecture.id === "multi-cycle" && /^([ID])-(Bus|Cache)\b/i.exec(copy[0]);
        icon.textContent = item.badge ?? (shortLabel ? (shortLabel[1] + shortLabel[2][0]).toUpperCase() : copy[0].slice(0, 2).toUpperCase());
        const text = document.createElement('span'), name = document.createElement('strong'), detail = document.createElement('small');
        name.textContent = copy[0]; detail.textContent = copy[1]; text.append(name, detail);
        button.append(icon, text); button.title = `${copy[0]} · ${copy[1]} · ${item.id}`;
        button.addEventListener('click', () => {
          this.beforeNavigate?.(); this.graph.select('node', item.id);
          requestAnimationFrame(() => this.focus(item.id));
        });
        section.append(button); this.entries.push({ button, item, search: `${copy.join(' ')} ${item.id}`.toLowerCase() });
      }
      this.rail.querySelector('.atlas-modules').append(section);
    }
    if ($('atlasSearch').value || this.graph.auxiliaryNodes?.size) this.filter($('atlasSearch').value);
    this.mapSignature = null; this.selectionSignature = undefined; this.schedule();
  }

  filter(query) {
    const text = query.trim().toLowerCase(); let count = 0;
    for (const entry of this.entries) {
      entry.button.hidden = !entry.search.includes(text) || (entry.item.e.node?.auxiliaryOnly && !this.graph.showAuxiliaryNodes);
      if (!entry.button.hidden) count++;
    }
    this.rail.querySelectorAll('.atlas-modules section').forEach(section => {
      section.hidden = ![...section.querySelectorAll('button')].some(button => !button.hidden);
    });
    $('atlasEmpty').hidden = count > 0;
  }

  schedule() {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => { this.frame = 0; this.update(); });
  }

  recenter(x, y) {
    this.beforeNavigate?.();
    const g = this.graph, r = g.svg.getBoundingClientRect();
    g.view.x = r.width / 2 - x * g.view.k; g.view.y = r.height / 2 - y * g.view.k;
    g.applyView();
  }

  update() {
    const selected = this.graph.selected;
    const selectedNode = selected?.kind === 'node' ? (this.graph.model.canvasId?.(selected.id) ?? selected.id) : null;
    const signature = selected && selected.kind + ":" + selected.id;
    if (signature !== this.selectionSignature) {
      this.selectionSignature = signature;
      for (const entry of this.entries) {
        const active = entry.item.id === selectedNode;
        entry.button.classList.toggle('selected', active);
        entry.button.setAttribute('aria-pressed', String(active));
      }
      const selection = $('atlasSelection');
      if (selection) {
        const active = this.entries.find(entry => entry.item.id === selectedNode);
        const logic = selected?.kind === 'logic' && this.graph.model.logicGroups?.get(selected.id);
        selection.textContent = active ? active.item.copy[0] : logic ? logic.name : selected?.kind === 'net' ? selected.id
          : selected?.kind === 'link' ? 'Connection selected' : 'Explore the core';
      }
    }
    this.drawMap();
  }

  drawMap() {
    if (this.app.classList.contains('atlas-collapsed')) return;
    const g = this.graph;
    const boxes = g.logicBlocks?.obstacles ?? g.visibleNodeBoxes ?? [...g.nodeEls].map(([id]) => ({ id, ...g.body(id) }));
    if (!boxes.length) return;
    const signature = boxes.map(b => `${b.id}:${b.x}:${b.y}:${b.w}:${b.h}`).join('|');
    if (signature !== this.mapSignature) {
      this.mapSignature = signature; this.map.replaceChildren();
      const x = Math.min(...boxes.map(b => b.x)) - 120, y = Math.min(...boxes.map(b => b.y)) - 120;
      const w = Math.max(...boxes.map(b => b.x + b.w)) - x + 120, h = Math.max(...boxes.map(b => b.y + b.h)) - y + 120;
      // The viewBox matches the displayed 164:96 aspect exactly, so pointer
      // coordinates also map correctly when the graph is extremely wide.
      const width = Math.max(w, h * 164 / 96), height = width * 96 / 164;
      this.bounds = { x: x - (width - w) / 2, y: y - (height - h) / 2, w: width, h: height };
      const b = this.bounds;
      this.map.setAttribute('viewBox', `${b.x} ${b.y} ${b.w} ${b.h}`);
      boxes.forEach(box => node('rect', { x: box.x, y: box.y, width: box.w, height: box.h, rx: 28, class: this.isCore(box.id) ? 'map-core' : 'map-memory' }, this.map));
      this.viewport = node('rect', { class: 'map-viewport', 'vector-effect': 'non-scaling-stroke' }, this.map);
    }
    const r = this.size || g.svg.getBoundingClientRect(), k = g.view.k;
    if (this.app.closest("body.mc")) {
      const {x,y} = g.view;
      const layers = [g.gNodes,g.gEdges];
      if ($("stageToggle").checked) layers.push(g.gStages);
      const fits = layers.every(layer => {
        const b = layer.getBBox();
        return x+b.x*k >= -1 && y+b.y*k >= -1 &&
          x+(b.x+b.width)*k <= r.width+1 && y+(b.y+b.height)*k <= r.height+1;
      });
      this.map.closest(".atlas-map-wrap").hidden = fits;
    }
    Object.entries({ x: -g.view.x / k, y: -g.view.y / k, width: r.width / k, height: r.height / k }).forEach(([key, value]) => this.viewport.setAttribute(key, value));
  }
}

function singleIssueSections(graph) {
  const modules = [...graph.nodeEls].map(([id, e]) => ({ id, type: e.node?.module, e }));
  const known = new Set(GROUPS.flatMap(([, types]) => types));
  const groups = [...GROUPS, ['Memory & interfaces', modules.filter(m => !known.has(m.type)).map(m => m.id)]];
  return groups.map(([label, types]) => [label, modules.filter(m => types.includes(m.type) || types.includes(m.id))
    .map(item => ({ ...item, copy: COPY[item.type] || [item.e.geometry?.specimen?.title || item.e.node?.label || item.id, item.type || 'External interface'] }))]);
}

export class Atlas extends AtlasExplorer {
  constructor(workbench) {
    super(workbench.graph, workbench.app, {
      sections: singleIssueSections, isCore: id => id.startsWith('top.u_core.'),
      focus: id => this.focusModule(id), beforeNavigate: () => workbench.clearCamera(),
    });
    workbench.atlas = this;
    this.app.classList.add('atlas-cards');
    $('moduleStyleToggle').addEventListener('change', event => this.app.classList.toggle('atlas-cards', event.target.checked));
    $('spotlightToggle').addEventListener('change', event => {
      this.spotlight = event.target.checked; this.update();
    });
    new MutationObserver(() => {
      const playing = $('playBtn').classList.contains('on');
      const badge = document.querySelector('.live-state span');
      badge.textContent = playing ? 'PLAYING' : 'TRACE READY';
      document.querySelector('.live-state').classList.toggle('is-playing', playing);
    }).observe($('playBtn'), { attributes: true, attributeFilter: ['class'] });
    this.sync();
    this.update();
  }

  sync() {
    for (const entry of this.graph.nodeEls.values()) addModuleFace(entry);
    this.spotlightSignature = undefined;
    super.sync();
  }

  focusModule(id) {
    const body = this.graph.body(id); if (!body) return;
    const r = this.graph.svg.getBoundingClientRect(), panel = $('inspectorPanel');
    const right = panel.hidden ? 24 : panel.getBoundingClientRect().width + 36;
    const width = Math.max(180, r.width - right);
    const k = Math.min(width / (body.w + 300), (r.height - 180) / (body.h + 180), .85);
    this.graph.view = { k, x: width / 2 - (body.x + body.w / 2) * k, y: r.height / 2 - (body.y + body.h / 2) * k };
    this.graph.applyView();
  }

  update() {
    const g = this.graph, selected = g.selected;
    const signature = `${selected?.kind}:${selected?.id}:${!!this.spotlight}:${!!g.criticalMode}`;
    if (signature !== this.spotlightSignature) {
      this.spotlightSignature = signature;
      const selectedNode = selected?.kind === 'node' ? selected.id : null;
      const selectedLink = selected?.kind === 'link' ? g.linkById(selected.id) : null;
      const selectedWire = selected?.kind === 'signal' ? g.signals.get(selected.id) : null;
      const selectedSignal = selectedWire?.record;
      const ids = new Set(selectedNode ? [selectedNode] : selectedLink ? [selectedLink.a, selectedLink.b] : selectedSignal ? [selectedSignal.from, selectedSignal.to] : []);
      const edges = new Set();
      for (const [id, el] of g.linkEls) {
        const d = g.linkById(id);
        const touch = selectedNode ? d && [d.a, d.b].includes(selectedNode) : selectedLink ? id === selectedLink.id : selectedSignal ? id === selectedWire.link : false;
        if (touch && d) { edges.add(id); ids.add(d.a); ids.add(d.b); }
      }
      const on = !!this.spotlight && ids.size > 0 && !g.criticalMode;
      this.app.classList.toggle('atlas-spotlight', on);
      for (const [id, el] of g.nodeEls) el.g.classList.toggle('atlas-muted', on && !ids.has(id));
      for (const [id, el] of g.linkEls) el.g.classList.toggle('atlas-muted', on && !edges.has(id));
    }
    super.update();
  }
}
