import { moveSegment, dogleg, projectPort, pinKey, routeEntry, retargetRoute, runOrientation, segmentRuns, straightenRoute } from "./wiring-model.js?v=5e832a8284d1e9ce";
import { pathData } from "./routing.js?v=5e832a8284d1e9ce";

const SVG = "http://www.w3.org/2000/svg";
const element = (tag, attributes, parent) => {
  const node = document.createElementNS(SVG, tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  parent.appendChild(node);
  return node;
};

export class WiringEditor {
  constructor(graph, controls) {
    this.graph = graph;
    this.controls = controls;
    this.enabled = false;
    this.history = [JSON.stringify(graph.layout)];
    this.index = 0;
    this.overlay = element("g", { class: "wiring-overlay" }, graph.root);
    graph.wireEditor = this;
    graph.svg.addEventListener("pointerdown", event => this.pointerDown(event), true);
    graph.svg.addEventListener("click", event => {
      if (!this.enabled) return;
      if (event.target.closest("[data-edit-route], .wiring-overlay")) { event.preventDefault(); event.stopImmediatePropagation(); }
    }, true);
    window.addEventListener("keydown", event => {
      const textEntry = event.target.closest("select, textarea, [contenteditable=true]") ||
        event.target.tagName === "INPUT" && !["checkbox", "radio", "range", "button"].includes(event.target.type);
      if (!this.enabled || textEntry) return;
      if ((event.ctrlKey || event.metaKey) && ["z", "y"].includes(event.key.toLowerCase())) {
        event.preventDefault(); event.stopImmediatePropagation();
        this.undo(event.shiftKey || event.key.toLowerCase() === "y");
      } else if (event.key === "Escape") {
        event.preventDefault(); event.stopImmediatePropagation();
        if (this.cancelDrag) this.cancelDrag(); else this.clearSelection();
      }
    }, true);
    controls.undo.addEventListener("click", () => this.undo());
    controls.redo.addEventListener("click", () => this.undo(true));
    controls.expand.addEventListener("click", () => this.expand());
    controls.bend.addEventListener("click", () => this.addBend());
    controls.straighten.addEventListener("click", () => this.straighten());
    controls.straightenAll.addEventListener("click", () => this.straightenAll());
    this.render();
  }

  setEnabled(enabled) {
    if (enabled && !this.graph.authoring) return;
    this.cancelDrag?.();
    this.enabled = enabled;
    this.graph.svg.classList.toggle("editing-wiring", enabled);
    this.controls.bar.hidden = !enabled;
    this.controls.help.textContent = enabled ? "选中线段并拖动 · 圆点调整端口 · 空白处平移 · Ctrl+Z 撤销" : "点击粗线展开 · 点击细线查看单信号 · 放大查看名称";
    if (!enabled) this.clearSelection();
    this.graph.routeLinks();
    this.render();
  }

  remember() {
    const snapshot = JSON.stringify(this.graph.layout);
    if (snapshot !== this.history[this.index]) {
      this.history.splice(this.index + 1);
      this.history.push(snapshot);
      if (this.history.length > 60) this.history.shift();
      this.index = this.history.length - 1;
    }
    this.render();
  }

  replace(snapshot) {
    const layout = this.graph.layout;
    for (const key of Object.keys(layout)) delete layout[key];
    Object.assign(layout, JSON.parse(snapshot));
    this.graph.rebuild();
  }

  undo(redo = false) {
    if (this.cancelDrag) return;
    const next = this.index + (redo ? 1 : -1);
    if (next < 0 || next >= this.history.length) return;
    this.index = next;
    this.replace(this.history[this.index]);
    this.graph.cb.onLayoutChange();
    this.controls.notice.textContent = `${redo ? "已重做" : "已撤销"}，布局已自动保存。`;
    this.render();
  }

  select(key, selectLink = true) {
    const route = this.graph.editRoutes.get(key);
    if (!route) return;
    this.selection = key;
    this.segment = null;
    if (selectLink) this.graph.selected = route.link ? { kind: "link", id: route.link } : null;
    this.graph.hideTip();
    this.graph.update();
    this.controls.notice.textContent = `${route.label} · 拖动线段调整走向；圆点沿模块轮廓移动接线点。`;
    this.render();
  }

  clearSelection() { this.selection = null; this.render(); }

  expand() {
    const route = this.graph.editRoutes.get(this.selection);
    if (!route) return;
    const ids = route.links || [route.link], expanded = ids.every(id => this.graph.expanded.has(id));
    for (const id of ids) {
      if (expanded) this.graph.expanded.delete(id); else this.graph.expanded.add(id);
    }
    this.clearSelection();
    this.graph.routeLinks(); this.graph.update();
  }

  straighten() {
    const route = this.graph.editRoutes.get(this.selection);
    if (!route || route.reference) return;
    const next = straightenRoute(route.points);
    if (JSON.stringify(next) === JSON.stringify(route.points)) {
      this.controls.notice.textContent = "选中布线中没有需要拉直的近直线段。";
      return;
    }
    const coarse = !route.key.startsWith("signal:");
    this.storeRoute(route, next, { invalidateSignals: coarse });
    this.graph.routeLinks(); this.graph.update();
    this.graph.cb.onLayoutChange();
    this.controls.notice.textContent = "已拉直选中的近直线段，可撤销。";
  }

  straightenAll() {
    let count = 0;
    const saved = Object.keys(this.graph.layout.wiring?.routes || {});
    for (const key of saved) {
      if (!this.graph.layout.wiring?.routes[key]) continue;
      const route = this.graph.editRoutes.get(key) ?? [...this.graph.editRoutes.values()].find(r => r.storeKey === key && r.shown);
      if (route?.storeKey && route.storeKey !== key) continue;
      if (!route || route.reference || key.startsWith("trunk:")) continue;
      const next = straightenRoute(route.points);
      if (JSON.stringify(next) === JSON.stringify(route.points)) continue;
      this.storeRoute(route, next, { invalidateSignals: !route.key.startsWith("signal:") });
      this.graph.routeLinks(); this.graph.update();
      count++;
    }
    if (!count) { this.controls.notice.textContent = "当前布线中没有需要拉直的近直线段。"; return; }
    this.graph.cb.onLayoutChange();
    this.controls.notice.textContent = `已拉直 ${count} 条布线的近直线段，可撤销。`;
  }

  addBend() {
    const route = this.graph.editRoutes.get(this.selection);
    if (!route || route.reference) return;
    const segment = this.segment ?? this.longestSegment(route.points);
    const coarse = !route.key.startsWith("signal:");
    this.storeRoute(route, dogleg(route.points, segment), { invalidateSignals: coarse });
    this.graph.routeLinks(); this.graph.update();
    this.graph.cb.onLayoutChange();
    this.controls.notice.textContent = "已增加绕行折点，可继续拖动中间线段调整。";
  }

  longestSegment(points) {
    let best = 0, length = -1;
    points.slice(1).forEach((p, i) => {
      const current = Math.hypot(p.x - points[i].x, p.y - points[i].y);
      if (current > length) { best = i; length = current; }
    });
    return best;
  }

  invalidateSignalRoutes(route) {
    const wiring = this.graph.layout.wiring;
    if (!wiring?.routes || !route) return;
    const links = new Set(route.links || (route.link ? [route.link] : []));
    if (!links.size) return;
    // A fine route is derived from its bundle corridor. Once the bundle is
    // edited, retaining an old signal-specific spine makes the next expansion
    // follow stale bends and cross the newly moved bundle. Explicit port
    // overrides remain intact, so a deliberate landing point still follows
    // the module surface.
    const prefix = route.storeKey?.startsWith("visible-") ? "visible-signal:" : "signal:";
    for (const key of Object.keys(wiring.routes)) {
      if (!key.startsWith(prefix)) continue;
      const id = key.slice(prefix.length), detail = this.graph.editRoutes.get("signal:"+id);
      const signal = this.graph.signals?.get(id);
      if (links.has(detail?.link) || links.has(signal?.link)) delete wiring.routes[key];
    }
  }

  storeRoute(route, points, { invalidateSignals = false } = {}) {
    const wiring = this.graph.layout.wiring ||= { routes: {}, ports: {} };
    if (invalidateSignals) this.invalidateSignalRoutes(route);
    wiring.routes[route.storeKey ?? route.key] = routeEntry(points, ...route.ends);
  }

  location(event) {
    const p = new DOMPoint(event.clientX, event.clientY);
    return p.matrixTransform(this.graph.root.getScreenCTM().inverse());
  }

  pointerDown(event) {
    if (!this.enabled || !this.graph.authoring || event.button !== 0 || this.cancelDrag) return;
    const hit = event.target.closest("[data-edit-route]");
    if (!hit) return;
    const route = this.graph.editRoutes.get(hit.dataset.editRoute);
    if (!route) return;
    event.preventDefault(); event.stopImmediatePropagation();
    this.select(route.key);
    const start = this.location(event), before = JSON.stringify(this.graph.layout);
    const end = hit.hasAttribute("data-edit-end") ? Number(hit.dataset.editEnd) : null;
    let segment = hit.hasAttribute("data-edit-segment") ? Number(hit.dataset.editSegment) : null;
    if (segment === null) {
      let best = Infinity;
      route.points.slice(1).forEach((b, i) => {
        const a = route.points[i];
        const x = Math.max(Math.min(a.x, b.x), Math.min(Math.max(a.x, b.x), start.x));
        const y = Math.max(Math.min(a.y, b.y), Math.min(Math.max(a.y, b.y), start.y));
        const distance = Math.hypot(x - start.x, y - start.y);
        if (distance < best) { best = distance; segment = i; }
      });
    }
    this.segment = segment;
    const horizontal = runOrientation(route.points, segment) === "horizontal";
    const port = end === null ? null : route.ends[end];
    const peers = !port && !route.reference ? this.sharedSegmentRoutes?.(route,segment,start) ?? [] : [];
    // Keep the pointer origin stable while the graph is rebuilt on every
    // animation frame. `route.ends` is updated with the new endpoint below;
    // using that mutable object as the next frame's origin would accumulate
    // the drag delta and make the port outrun the pointer.
    const portOrigin = port && { x: port.x, y: port.y };
    const normalSign = side => ["left", "bottom"].includes(side) ? -1 : 1;
    const pinOrder = port && port.pins.map(pin => ({ pin, point: this.graph.endpoint(port.owner, pin, route.ends[1 - end]?.owner) }))
      .sort((a, b) => (a.point[["left", "right"].includes(port.side) ? "y" : "x"] - b.point[["left", "right"].includes(port.side) ? "y" : "x"]) * normalSign(port.side));
    let moved = false, pending, frame, invalid;
    const apply = point => {
      const dx = point.x - start.x, dy = point.y - start.y;
      if (!moved && Math.hypot(dx, dy) * this.graph.view.k < 3) return;
      moved = true;
      const saved = JSON.parse(before), layout = this.graph.layout;
      layout.reference = structuredClone(saved.reference);
      layout.wiring = structuredClone(saved.wiring || { routes: {}, ports: {} });
      invalid = null;
      try {
        if (port) {
          const g = port.geometry ?? this.graph.geometries.get(port.owner), p = port.position ?? this.graph.pos(port.owner);
          const projection = projectPort(g, { x: portOrigin.x + dx - p.x, y: portOrigin.y + dy - p.y });
          const target = { x: p.x + projection.x * g.width, y: p.y + projection.y * g.height };
          layout.wiring.ports[port.editKey] = { owner: port.owner, ...projection };
          const tangent = ["left", "right"].includes(projection.side) ? "y" : "x";
          const span = tangent === "x" ? g.width : g.height;
          const margin = Math.min(24, span * .045), spacing = Math.min(32, (span - margin * 2) / Math.max(pinOrder.length - 1, 1));
          const half = (pinOrder.length - 1) * spacing / 2;
          const center = Math.max(margin + half, Math.min(span - margin - half, target[tangent] - p[tangent]));
          pinOrder.forEach(({ pin }, i) => {
            const local = { x: target.x - p.x, y: target.y - p.y };
            local[tangent] = center + (i - (pinOrder.length - 1) / 2) * spacing * normalSign(projection.side);
            layout.wiring.ports[pinKey(port.owner, pin)] = { owner: port.owner, ...projectPort(g, local) };
          });
          // The endpoint metadata is part of the saved route. Updating it
          // here keeps the new port and the route's first/last point on the
          // same connector during the next rebuild; stale endpoint metadata
          // was the source of detached-looking handles and tiny stubs.
          route.ends[end] = { ...route.ends[end], x: target.x, y: target.y, side: projection.side };
          if (route.reference) {
            this.invalidateSignalRoutes(route);
            this.graph.editReferencePort(layout, route.reference, this.graph.body(port.owner), target);
          } else {
            // Never drop a hand-adjusted route just because the port moved.
            // Reattach the endpoint and keep the user's corridor; a crossing
            // is shown in red so it can be dragged back explicitly.
            this.storeRoute(route, retargetRoute(route.points, end, target, projection.side));
          }
        } else {
          const amount = Math.round((horizontal ? dy : dx) / 4) * 4;
          if (route.reference) {
            this.invalidateSignalRoutes(route);
            this.graph.editReferenceSegment(layout, route.reference, segment, amount, this.graph.body(route.ends[0].owner));
          } else {
            const coarse = !route.key.startsWith("signal:");
            this.storeRoute(route, moveSegment(route.points, segment, amount), { invalidateSignals: coarse });
            for (const peer of peers)
              this.storeRoute(peer.route,moveSegment(peer.route.points,peer.segment,amount),
                {invalidateSignals:!peer.route.key.startsWith("signal:")});
          }
        }
      } catch (error) {
        layout.reference = saved.reference;
        layout.wiring = saved.wiring;
        if (!layout.wiring) delete layout.wiring;
        invalid = error.message;
        this.controls.notice.textContent = invalid;
      }
      this.graph.routeLinks(); this.graph.update();
    };
    const move = e => {
      if (e.pointerId !== event.pointerId) return;
      pending = this.location(e);
      if (!frame) frame = requestAnimationFrame(() => { frame = null; apply(pending); pending = null; });
    };
    const finish = (cancel = false) => {
      if (frame) cancelAnimationFrame(frame);
      if (!cancel && pending) apply(pending);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancelDrag);
      window.removeEventListener("blur", cancelDrag);
      if (this.graph.svg.hasPointerCapture?.(event.pointerId)) this.graph.svg.releasePointerCapture(event.pointerId);
      this.cancelDrag = null;
      if (cancel) this.replace(before);
      else if (moved && !invalid) {
        this.graph.cb.onLayoutChange();
        const target = this.graph.editRoutes.get(route.key);
        const blocked = target && this.graph.routes.some(r => r.link === target.link && r.manual && r.blocked);
        this.controls.notice.textContent = blocked ? "已保存手工布线；红色连线穿过模块，请继续调整。" : "布线已自动保存；可撤销，或通过“布局”导出 JSON。";
      }
      this.render();
    };
    const up = e => { if (e.pointerId === event.pointerId) finish(); };
    const cancelDrag = () => finish(true);
    this.cancelDrag = cancelDrag;
    this.graph.svg.setPointerCapture?.(event.pointerId);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancelDrag);
    window.addEventListener("blur", cancelDrag);
  }

  render() {
    this.controls.undo.disabled = this.index === 0;
    this.controls.redo.disabled = this.index === this.history.length - 1;
    this.overlay.replaceChildren();
    const route = this.enabled && this.graph.editRoutes?.get(this.selection);
    this.controls.expand.disabled = !route;
    this.controls.bend.disabled = !route || !!route.reference;
    this.controls.straighten.disabled = !route || !!route.reference;
    this.controls.straightenAll.disabled = !this.enabled;
    if (!route || !route.shown) return;
    const k = this.graph.view.k;
    const normalized = segmentRuns(route.points), points = normalized.points;
    // Keep the in-memory route canonical while dragging a legacy layout. This
    // is presentation-only; the next store operation writes the same compact
    // route through routeEntry().
    route.points = points;
    element("path", { class: "wiring-selection", d: pathData(points) }, this.overlay);
    for (const run of normalized.runs) {
      const a = points[run.start], b = points[run.end], horizontal = Math.abs(a.y - b.y) < 0.1;
      const group = element("g", { "data-edit-route": route.key, "data-edit-segment": run.start,
        class: "wiring-segment", style: `cursor:${horizontal ? "ns-resize" : "ew-resize"}` }, this.overlay);
      // A run may retain a very short orthogonal lead at a moved port. Use
      // the real subpath for the hit target so its single handle does not
      // render a misleading diagonal shortcut.
      element("path", { class: "wiring-segment-hit", d: pathData(points.slice(run.start, run.end + 1)), "stroke-width": 12 / k }, group);
      element("rect", { class: "wiring-segment-handle", x: (a.x + b.x) / 2 - 4 / k, y: (a.y + b.y) / 2 - 4 / k, width: 8 / k, height: 8 / k }, group);
      element("title", {}, group).textContent = `拖动${horizontal ? "上下" : "左右"}移动线段`;
    }
    route.ends.forEach((end, i) => {
      if (!end.owner) return;
      const handle = element("circle", { class: "wiring-port-handle", "data-edit-route": route.key, "data-edit-end": i,
        cx: end.x, cy: end.y, r: 6 / k }, this.overlay);
      element("title", {}, handle).textContent = `${end.owner.split('.').at(-1)} · 沿轮廓拖动接线点`;
    });
  }
}
