import { fieldLabel, visibleFieldGroups } from "./wire-fields.js";

// Lay out fields at normal HTML sizes. A 240px card occupies 120 schematic
// units, about the width of the ALU, at every camera zoom.
const SCHEMATIC_UNITS_PER_CSS_PIXEL = 0.5;

function element(host, tag, className, text = "") {
  const el = document.createElement(tag);
  el.className = className;
  el.textContent = text;
  host.append(el);
  return el;
}

const clamp = (value, max) => Math.max(0, Math.min(value, max));

export class WireProbes {
  constructor(graph, pins, pick) {
    this.graph = graph;
    this.pins = pins;
    this.pick = pick;
    this.cards = new Map();
    this.order = 0;
    this.layer = element(graph.svg.parentElement, "div", "wire-probes");
    this.resize = new ResizeObserver(([entry]) => {
      this.viewport = entry.contentRect;
      this.viewChanged();
    });
    this.resize.observe(this.layer);
  }

  wire(edge, event) {
    const bus = edge.members ? edge : this.graph.linkEls.get(edge.bundle)?.e ?? edge;
    const nodes = this.graph.model.nodeById;
    this.open(bus.id, bus.label, bus.layer,
      nodes.get(bus.from).label + (bus.bidirectional ? " ↔ " : " → ") + nodes.get(bus.to).label,
      bus.members ? "bundle" : "link", bus.id, event, () => this.groups(bus));
  }

  groups(bus) {
    if (bus.fieldGroups) return visibleFieldGroups(this.graph, bus);
    if (bus.members) return bus.members.map(id => {
      const child = this.graph.linkEls.get(id).e;
      return {title: child.label, fields: child.fieldGroups
        ? [...new Set(visibleFieldGroups(this.graph, child).flatMap(group => group.fields))] : [child]};
    });
    const pins = this.pins(bus, this.graph.logic);
    return [{title: "", fields: pins.map(sample => ({
      id: bus.id, label: sample.split(".").at(-1), sample
    }))}];
  }

  shared(key, label, edges, kind, target, event) {
    const nodes = this.graph.model.nodeById;
    const destinations = [...new Set(edges.map(e => nodes.get(e.to).label))];
    this.open(key, label, edges[0].layer, nodes.get(edges[0].from).label + " → " + destinations.join(", "),
      kind, target, event, () => [{title: "", fields: edges.map(edge => ({
        id: edge.id, label: nodes.get(edge.to).label + " · " + (edge.fanout?.net ?? label),
        sample: this.pins(edge, this.graph.logic)[0]
      }))}]);
  }

  open(key, label, layer, endpoints, kind, target, event, groups) {
    let card = this.cards.get(key);
    if (!card) {
      const box = element(this.layer, "section", "wire-probe reference-bundle layer-" + layer);
      box.dataset.probe = key;
      box.setAttribute("aria-label", label + " · RTL probe");
      const head = element(box, "div", "probe-head");
      const grip = element(head, "button", "probe-grip", label);
      grip.title = "拖动卡片，或使用方向键移动";
      grip.setAttribute("aria-label", label + " · 移动卡片");
      const close = element(head, "button", "probe-close", "×");
      close.setAttribute("aria-label", "关闭 " + label);
      const ends = element(box, "div", "probe-ends", endpoints);
      ends.title = endpoints;
      const body = element(box, "div", "probe-fields");
      const foot = element(box, "footer", "probe-foot");
      const cycle = element(foot, "span", "probe-cycle");
      const changes = element(foot, "button", "probe-changes");
      changes.title = "在卡内定位下一个变化的信号";
      const details = element(foot, "button", "probe-details", "RTL 详情 ↗");
      card = {box, grip, ends, endpoints, body, cycle, changes, groups, kind, target, samples: [], x: 0, y: 0};
      this.cards.set(key, card);
      close.onclick = () => this.close(key);
      changes.onclick = () => this.nextChange(card);
      details.onclick = () => {
        const id = this.cardTarget(card);
        this.pickFrom(card, id === target ? kind : "link", id, true);
      };
      box.addEventListener("pointerdown", () => this.raise(card));
      box.addEventListener("focusin", () => this.raise(card));
      grip.addEventListener("pointerenter", () => this.graph.hoverConnections(kind, target));
      grip.addEventListener("pointerleave", () => this.graph.hoverConnections(null));
      this.drag(card);
      box.addEventListener("keydown", ev => {
        if (ev.key === "Escape") { ev.preventDefault(); this.close(key); }
        ev.stopPropagation();
      });
      this.fill(card);
      box.classList.toggle("probe-compact", card.samples.length === 1);
      card.width = box.offsetWidth * SCHEMATIC_UNITS_PER_CSS_PIXEL;
      card.height = box.offsetHeight * SCHEMATIC_UNITS_PER_CSS_PIXEL;
      this.place(card, event);
    } else {
      card.groups = groups;
      if (card.endpoints !== endpoints) {
        card.endpoints = endpoints;
        this.fill(card);
      } else this.refreshGroups(card);
      // An explicit click on the wire can retrieve a card left off screen.
      const {x,y,w} = this.screenBounds(card);
      const visibleWidth = Math.min(w, this.viewport.width) / 2;
      if (x+w < visibleWidth || x > this.viewport.width-visibleWidth ||
          y < 0 || y + card.grip.offsetHeight * this.scale > this.viewport.height)
        this.place(card, event);
    }
    this.setCurrent(card);
    if (event?.type === "keydown") card.grip.focus({preventScroll: true});
    this.sync(this.program, this.k);
  }

  setCurrent(card) {
    if (this.current !== card) this.current?.box.removeAttribute("aria-current");
    this.current = card;
    if (card) {
      card.box.setAttribute("aria-current", "true");
      this.raise(card);
    }
  }

  selectionChanged(selection) {
    if (selection === this.lastSelection) return;
    this.lastSelection = selection;
    let owner;
    if (selection?.kind === "link" || selection?.kind === "bundle") {
      const ids = this.graph.linkEls.get(selection.id)?.family ?? [selection.id];
      owner = ids.map(id => this.cards.get(id)).find(Boolean) ??
        [...this.cards.values()].find(card => card.samples.some(row => row.id === selection.id));
    } else if (selection?.kind === "net") {
      owner = this.cards.get("rail:" + selection.id);
    }
    this.setCurrent(owner);
  }

  pickFrom(card, kind, id, details) {
    this.pick(kind, id, details);
    this.setCurrent(card);
  }

  cardTarget(card) {
    // Details follow a selected leaf of this exact bundle when available.
    const field = this.graph.selected;
    return field?.kind === "link" && card.samples.some(r => r.id === field.id) ? field.id : card.target;
  }

  refreshGroups(card) {
    if (card.logic !== this.graph.logic) this.fill(card);
  }

  fill(card) {
    const oldScroll = card.body.scrollTop;
    const closed = new Set([...card.body.querySelectorAll("details:not([open])")].map(d => d.dataset.group));
    card.body.replaceChildren();
    card.samples = [];
    card.groupCounts = [];
    card.logic = this.graph.logic;
    for (const {title, fields} of card.groups()) {
      let host = card.body;
      let group;
      if (title) {
        host = element(host, "details", "probe-group");
        host.dataset.group = title;
        host.open = !closed.has(title);
        const heading = element(host, "summary", "", title);
        group = {count: element(heading, "span", "", fields.length), total: fields.length, changed: 0};
        card.groupCounts.push(group);
      }
      for (const field of fields) {
        const sample = field.sample ?? this.pins(field)[0];
        const button = element(host, "button", "probe-field");
        button.dataset.probeField = field.id;
        button.title = field.signals?.[0] ?? sample ?? field.label;
        element(button, "span", "probe-name", fieldLabel(field));
        const value = element(button, "span", "probe-value", "—");
        if (sample) value.dataset.sample = sample;
        card.samples.push({id: field.id, sample, button, value, group});
        button.onclick = () => {
          const back = field.id !== card.target && this.graph.selected?.id === field.id;
          this.pickFrom(card, back ? card.kind : "link", back ? card.target : field.id, false);
        };
      }
    }
    card.body.scrollTop = oldScroll;
  }

  sync(program, k) {
    const newCycle = this.program !== program || this.k !== k;
    this.program = program;
    this.k = k;
    for (const card of this.cards.values()) {
      this.refreshGroups(card);
      const field = this.graph.linkEls.get(this.cardTarget(card))?.e;
      const nodes = this.graph.model.nodeById;
      const ends = field && field.id !== card.target
        ? nodes.get(field.from).label + " → " + nodes.get(field.to).label : card.endpoints;
      if (card.ends.textContent !== ends) card.ends.textContent = card.ends.title = ends;
      const stamp = program ? "T" + k : "无采样";
      if (card.cycle.textContent !== stamp) card.cycle.textContent = stamp;
      for (const group of card.groupCounts) group.changed = 0;
      const changedRows = new Map();
      for (const {id, sample, button, value, group} of card.samples) {
        const selected = this.graph.selected?.id === id;
        if (button.getAttribute("aria-pressed") !== String(selected)) button.setAttribute("aria-pressed", String(selected));
        const text = (sample && program?.values([sample], k)[0]?.[1]) ?? "—";
        if (text !== value.textContent) value.textContent = text;
        const previous = sample && program?.trace.changed(sample, k) ? program.values([sample], k - 1)[0][1] : null;
        const changed = previous !== null && previous.toLowerCase() !== text.toLowerCase();
        button.classList.toggle("is-changed", changed);
        if (changed && group) group.changed++;
        if (changed && !changedRows.has(sample)) changedRows.set(sample, button);
        const hint = changed ? `${sample} · T${k - 1} → T${k} · ${previous} → ${text}` : sample ?? "";
        if (value.title !== hint) value.title = hint;
      }
      card.changedRows = [...changedRows.values()];
      if (newCycle) card.lastChange = null;
      card.changes.hidden = card.samples.length < 2;
      card.changes.disabled = !changedRows.size;
      const changeCount = "变化 " + changedRows.size;
      if (card.changes.textContent !== changeCount) card.changes.textContent = changeCount;
      for (const {count, total, changed} of card.groupCounts) {
        const label = changed ? `Δ${changed} / ${total}` : String(total);
        if (count.textContent !== label) {
          count.textContent = label;
          count.title = `本拍有 ${changed} 项变化，共 ${total} 项`;
        }
      }
    }
  }

  nextChange(card) {
    const rows = card.changedRows;
    if (!rows.length) return;
    const row = rows[(rows.indexOf(card.lastChange) + 1) % rows.length];
    card.lastChange = row;
    const group = row.closest("details");
    if (group) group.open = true;
    // Only scroll this list. Seeking or zooming the graph would lose context.
    const header = group?.querySelector("summary").offsetHeight ?? 0;
    const distance = row.getBoundingClientRect().top - card.body.getBoundingClientRect().top;
    card.body.scrollTop += distance / this.scale - header - card.body.clientTop;
  }

  raise(card) { card.box.style.zIndex = ++this.order; }

  get scale() { return this.graph.view.k * SCHEMATIC_UNITS_PER_CSS_PIXEL; }

  screenBounds(card) {
    const {x, y, k} = this.graph.view;
    return {x: x + card.x * k, y: y + card.y * k, w: card.width * k, h: card.height * k};
  }

  project(card) {
    const {x, y, w, h} = this.screenBounds(card);
    card.box.style.transform = `translate(${x}px,${y}px) scale(${this.scale})`;
    const {width, height} = this.viewport;
    card.box.inert = x >= width || y >= height || x + w <= 0 || y + h <= 0;
  }

  viewChanged() {
    for (const card of this.cards.values()) this.project(card);
  }

  move(card, left, top) {
    const {x, y, k} = this.graph.view;
    card.x = (left - x) / k;
    card.y = (top - y) / k;
    this.project(card);
  }

  place(card, event) {
    const bounds = this.layer.getBoundingClientRect();
    this.viewport = bounds;
    const line = this.graph.linkEls.get(card.target)?.line;
    const middle = line?.getPointAtLength(line.getTotalLength() / 2);
    const point = middle?.matrixTransform(line.getScreenCTM());
    const pointer = event?.type === "click" && event.detail > 0;
    const x = (pointer ? event.clientX : point?.x ?? bounds.left + bounds.width / 2) - bounds.left;
    const y = (pointer ? event.clientY : point?.y ?? bounds.top + bounds.height / 2) - bounds.top;
    const {w,h} = this.screenBounds(card);
    const gap = 12;
    const neighbors = [...this.cards.values()].filter(c => c !== card && !c.box.inert)
      .map(c => this.screenBounds(c));
    const xs = [x + gap, x - w - gap, ...neighbors.flatMap(c => [c.x + c.w + gap, c.x - w - gap])];
    const ys = [y + gap, y - h - gap, ...neighbors.flatMap(c => [c.y + c.h + gap, c.y - h - gap])];
    const topMargin = Math.min(54, bounds.height * .12, Math.max(0, bounds.height - h));
    let best = Infinity, bestX = 0, bestY = 0;
    for (const left of xs) for (const top of ys) {
      const a = clamp(left, bounds.width - w), b = Math.max(topMargin, clamp(top, bounds.height - h));
      const overlap = neighbors.reduce((area, c) => area +
        Math.max(0, Math.min(a+w, c.x+c.w) - Math.max(a, c.x)) *
        Math.max(0, Math.min(b+h, c.y+c.h) - Math.max(b, c.y)), 0);
      const coversWire = a-4 < x && x < a+w+4 && b-4 < y && y < b+h+4;
      const score = overlap + (coversWire ? w*h : 0) + Math.hypot(a - x, b - y) * .1;
      if (score < best) { best = score; bestX = a; bestY = b; }
    }
    this.move(card, bestX, bestY);
  }

  drag(card) {
    let drag;
    card.grip.addEventListener("pointerdown", ev => {
      if (ev.button !== 0 || !ev.isPrimary) return;
      card.grip.setPointerCapture(ev.pointerId);
      const {x, y} = this.screenBounds(card);
      drag = {dx: ev.clientX - x, dy: ev.clientY - y};
    });
    card.grip.addEventListener("pointermove", ev => {
      if (drag && card.grip.hasPointerCapture(ev.pointerId)) this.move(card, ev.clientX - drag.dx, ev.clientY - drag.dy);
    });
    card.grip.addEventListener("lostpointercapture", () => { drag = null; });
    card.grip.addEventListener("keydown", ev => {
      const delta = {ArrowLeft: [-1,0], ArrowRight: [1,0], ArrowUp: [0,-1], ArrowDown: [0,1]}[ev.key];
      if (delta) {
        ev.preventDefault();
        const {x, y} = this.screenBounds(card);
        this.move(card, x + 12 * delta[0], y + 12 * delta[1]);
      }
    });
  }

  close(key) {
    const card = this.cards.get(key);
    if (!card) return;
    const selectedHere = this.graph.usingProbe && this.current === card;
    if (this.current === card) this.setCurrent(null);
    this.cards.delete(key);
    card.box.remove();
    this.graph.hoverConnections(null);
    const last = [...this.cards.values()].filter(c => !c.box.inert).sort((a,b) => b.box.style.zIndex - a.box.style.zIndex)[0];
    if (selectedHere) {
      if (last) this.pickFrom(last, last.kind, last.target, false);
      else this.graph.select(null);
    }
    (last?.grip ?? this.graph.linkEls.get(card.target)?.g)?.focus({preventScroll: true});
  }

  clear() {
    this.setCurrent(null);
    for (const card of this.cards.values()) card.box.remove();
    this.cards.clear();
  }
}
