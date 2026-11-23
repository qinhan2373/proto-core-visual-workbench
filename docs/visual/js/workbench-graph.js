import { Graph } from "./graph.js";
import { $, addText, draw, drawInstance } from "./workbench-dom.js";
import { mountModuleSymbol, boundaryPoint } from "./symbols.js";
import { addModuleFace } from "./module-faces.js";
import { ModuleState } from "./module-state.js";
import { lanesCrowdChannel } from "./wire-fields.js";
import { fanoutSegments } from "./wire-fanout.js";
import { crossingGaps, crossingClip } from "./wire-crossings.js";
import { placeSignalLabels } from "./signal-labels.js";
import { directions, crosses, simplify, pathData, routeOnGuide, routeOrthogonal } from "./routing.js";
import { manualRoute, savedPort } from "./wiring-model.js";

function keyboardActivate(event, action) {
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    action();
  }
}

export class WorkbenchGraph extends Graph {
  get session() { return this.cb.session; }
  get minZoom() { return .09; }
  get maxZoom() { return 6; }

  bindPanZoom() {
    const cancelPan = super.bindPanZoom();
    const surface = this.svg.parentElement;
    let pinch = null;
    const onDrawing = touch => touch.target.closest("#graph,.wire-probe");
    const measure = (a,b) => {
      const r = this.svgRect();
      return {x:(a.clientX+b.clientX)/2-r.left, y:(a.clientY+b.clientY)/2-r.top,
        distance:Math.hypot(a.clientX-b.clientX, a.clientY-b.clientY)};
    };
    surface.addEventListener("touchstart", ev => {
      const touches = [...ev.touches];
      if (touches.length !== 2 || !touches.every(onDrawing)) return;
      ev.preventDefault();
      cancelPan();
      this.hideTip();
      const {x,y,distance} = measure(...touches);
      pinch = {x:(x-this.view.x)/this.view.k, y:(y-this.view.y)/this.view.k,
        distance:Math.max(1,distance), scale:this.view.k};
    }, {passive:false});
    surface.addEventListener("touchmove", ev => {
      if (!pinch) return;
      ev.preventDefault();
      if (ev.touches.length !== 2) return;
      const {x,y,distance} = measure(...ev.touches);
      const k = Math.max(this.minZoom, Math.min(this.maxZoom, pinch.scale * distance / pinch.distance));
      this.view = {k, x:x-pinch.x*k, y:y-pinch.y*k};
      this.applyView();
    }, {passive:false});
    const finish = ev => {
      if (!pinch) return;
      if (ev.cancelable) ev.preventDefault();
      if (!ev.touches.length) pinch = null;
    };
    surface.addEventListener("touchend", finish, {passive:false});
    surface.addEventListener("touchcancel", finish, {passive:false});
    // A second finger converts a drag on the drawing or a card into a camera gesture.
    surface.addEventListener("pointerdown", ev => {
      if (ev.pointerType === "touch" && !ev.isPrimary && onDrawing(ev)) ev.stopPropagation();
    }, true);
    surface.addEventListener("pointermove", ev => {
      if (pinch && ev.pointerType === "touch") ev.stopPropagation();
    }, true);
    surface.addEventListener("wheel", ev => {
      if (!ev.target.closest(".wire-probe")) return;
      const fields = ev.target.closest(".probe-fields");
      if (!ev.ctrlKey && fields && fields.scrollHeight > fields.clientHeight) return;
      ev.preventDefault();
      this.wheelZoom(ev);
    }, {passive:false});
  }

  buildDefs() {
    const defs = draw(this.svg, "defs", {});
    for (const layer of [...Object.keys(this.session.architecture.layers), "idle"]) {
      const marker = draw(defs, "marker", {
        id: "tip-" + layer,
        class: "reference-bundle layer-" + layer,
        viewBox: "0 0 9 10",
        refX: 8,
        refY: 5,
        markerWidth: 9,
        markerHeight: 10,
        markerUnits: "userSpaceOnUse",
        orient: "auto-start-reverse"
      });
      draw(marker, "path", { d: "M1 1 L8 5 L1 9", fill: "none",
        stroke: layer === "idle" ? "context-stroke" : "var(--bundle-color)", "stroke-width": 1.8 });
    }
  }

  buildStages() {
    this.gStages.replaceChildren();
    for (const r of this.model.regions) {
      if (r.heading) draw(this.gStages, "text", {
        class: "region-name section-name", x: r.heading.x, y: r.heading.y
      }, r.heading.label);
    }
    for (const r of this.model.regions) {
      draw(this.gStages, "rect", {
        x: r.x,
        y: r.y,
        width: r.w,
        height: r.h,
        rx: 7,
        fill: r.fill ?? "#edf1f3",
        stroke: "#d5ddda",
        "stroke-width": 1
      });
      draw(
        this.gStages,
        "text",
        {
          class: r.section ? "region-name section-name" : "region-name",
          x: r.titleX ?? r.x + 14,
          y: r.y + (r.titleOffsetY ?? 24)
        },
        r.label
      );
    }
    this.headingBoxes = [...this.gStages.querySelectorAll("text")].map(text => {
      const {x,y,width:w,height:h} = text.getBBox();
      return {x,y,w,h};
    });
    this.captionKey = null;
  }

  buildNodes() {
    this.gNodes.replaceChildren();
    this.nodeEls.clear();
    for (const n of this.model.nodes) {
      const { id, w, h } = n;
      const g = draw(this.gNodes, "g", {
        class: "node " + n.kind,
        "data-node": id,
        tabindex: 0,
        role: "button",
        "aria-label": n.label
      });
      if (n.geometry?.specimen) {
        drawInstance(g, n.geometry);
      } else {
        if (n.operation) {
          g.classList.add("combinational", "logic-" + n.operation);
          mountModuleSymbol(g, n.geometry, { nativeArt: false });
        } else {
          const rect = { width: w, height: h, rx: n.kind === "local" ? 2 : 6 };
          draw(g, "rect", { ...rect, class: "halo" });
          draw(g, "rect", { ...rect, class: "box" });
          if (n.kind === "local") draw(g, "path", { class: "clock-mark", d: `M0 ${h - 18} l7 5 -7 5` });
        }
        const compact = h < 40;
        const x = n.operation ? 43 : w / 2;
        const anchor = n.operation ? "start" : "middle";
        const room = n.operation ? w - x - 12 : w - 18;
        draw(g, "text", { class: "title", x, y: compact ? h / 2 + 5 : h / 2 - 2, "text-anchor": anchor }, n.label);
        if (!compact)
          draw(
            g,
            "text",
            { class: "sub", x, y: h / 2 + 14, "text-anchor": anchor },
            n.subtitle ?? n.sub
          );
        const labels = [...g.querySelectorAll("text")];
        for (const text of labels) {
          const length = text.getComputedTextLength();
          if (length > room)
            text.style.fontSize = (parseFloat(getComputedStyle(text).fontSize) * room) / length + "px";
        }
        if (n.operation) {
          draw(g, "path", { class: "operator-rule", d: `M35 ${h / 2 - 12} v24` });
          draw(
            g,
            "text",
            { class: "operator-mark", x: 21, y: h / 2 + 4, "text-anchor": "middle" },
            n.badge ?? n.operation
          );
        }
      }
      draw(g, "title", {}, [n.label, n.description ?? n.sub].join(" · "));
      g.addEventListener("pointerenter", () => this.hoverConnections("node", id));
      g.addEventListener("pointerleave", () => this.hoverConnections(null));
      g.addEventListener("pointerdown", (ev) => {
        if ($("edit").checked) this.startDrag(ev, id);
      });
      g.addEventListener("click", () => {
        if (!this.dragged) this.select("node", id);
      });
      g.addEventListener("keydown", (ev) => keyboardActivate(ev, () => this.select("node", id)));
      const entry = { g, node: n, geometry: n.geometry };
      if (n.geometry?.specimen)
        addModuleFace(entry, {
          title: n.label,
          writePorts: n.writePorts
        });
      this.nodeEls.set(id, entry);
    }
  }

  buildLinks() {
    this.editRoutes = new Map();
    this.geometries = new Map(
      this.model.nodes.map((n) => [
        n.id,
        n.geometry ?? {
          width: n.w,
          height: n.h,
          outline: [
            [0, 0],
            [n.w, 0],
            [n.w, n.h],
            [0, n.h],
            [0, 0]
          ]
        }
      ])
    );
    this.gEdges.replaceChildren();
    this.paintOrder = null;
    this.gapDefs = draw(this.gEdges, "defs", {});
    this.clippedConductors = [];
    this.linkEls.clear();
    this.expanded = new Set();
    this.fieldPanels = new Set();
    this.focusedField = null;
    this.routedField = null;
    this.fanoutOpen = false;
    this.fanoutKey = null;
    this.fanoutLayer = draw(this.gEdges, "g", {class:"operand-tree reference-bundle layer-operand"});
    this.classLayer = draw(this.gEdges, "g", {class:"class-tree reference-bundle layer-control"});
    this.classLabels = new Map();
    this.fanoutParts = [];
    this.operandTrunks = new Map();
    this.operandBranches = new Map();
    for (const e of [...this.model.bundles, ...this.model.links, ...this.model.lanes]) {
      const g = draw(this.gEdges, "g", { class: "edge reference-bundle layer-" + e.layer, "data-link": e.id });
      if (e.classNet) g.classList.add("class-logical");
      if (this.model.fanoutBundles.includes(e.id)) g.classList.add("operand-bundle");
      const key = (e.bundle ? "signal:" : "bundle:") + e.id;
      g.dataset.editRoute = key;
      const halo = draw(g, "path", { class: "wire-halo" });
      const hit = draw(g, "path", { class: "hit" });
      if (e.hitWidth) hit.style.strokeWidth = e.hitWidth;
      const line = draw(g, "path", { class: "line", "marker-end": `url(#tip-${e.layer})` });
      if (e.bidirectional) line.setAttribute("marker-start", `url(#tip-${e.layer})`);
      g.addEventListener("pointerenter", (ev) => {
        this.hoverConnections("link", e.id);
        this.scheduleLinkTip(ev, e);
      });
      g.addEventListener("pointermove", (ev) => this.moveTip(ev));
      g.addEventListener("pointerleave", () => {
        this.hoverConnections(null);
        this.hideTip();
      });
      if (e.members || e.bundle) {
        g.classList.add(e.members ? "bundle-spine" : "bundle-lane");
      }
      g.setAttribute("tabindex", 0);
      g.setAttribute("role", "button");
      g.setAttribute("aria-label", e.label);
      g.addEventListener("focus", ev => {
        if (!g.matches(":focus-visible")) return;
        const rect = g.getBoundingClientRect();
        this.showLinkTip({clientX:rect.left+rect.width/2, clientY:rect.top+rect.height/2}, e);
      });
      g.addEventListener("blur", () => this.hideTip());
      const activate = event => this.activateWire(e, event);
      g.addEventListener("click", activate);
      g.addEventListener("keydown", (ev) => keyboardActivate(ev, () => activate(ev)));
      this.linkEls.set(e.id, { e, g, line, hit, halo });
    }
    for (const entry of this.linkEls.values()) {
      entry.family = [];
      for (let e = entry.e; e; e = this.linkEls.get(e.bundle)?.e) entry.family.push(e.id);
      if (entry.e.classNet) entry.family.push("net:" + entry.e.classNet);
    }
  }

  hoverConnections(kind, id) {
    if (kind && (this.dragged || this.wireEditor?.enabled)) return;
    this.hover = kind ? { kind, id } : null;
    const nodes = new Set(),
      link = this.linkEls.get(id)?.e;
    if (kind === "node") nodes.add(id);
    for (const { e, g } of this.linkEls.values()) {
      const focus =
        kind === "node"
          ? e.from === id || e.to === id
          : kind === "net" ? e.classNet === id : !!kind && (e.id === id || e.bundle === id || e.id === link?.bundle);
      if (focus) {
        nodes.add(e.from);
        nodes.add(e.to);
      }
      g.classList.toggle("hover-dim", !!kind && !focus);
      g.classList.toggle("hover-focus", focus);
      const caption=this.captions?.get(e.id);
      caption?.classList.toggle("hover-dim",!!kind && !focus);
      caption?.classList.toggle("hover-focus",focus);
    }
    for (const [key, { g }] of this.nodeEls) {
      g.classList.toggle("hover-dim", !!kind && !nodes.has(key));
      g.classList.toggle("hover-focus", nodes.has(key));
    }
    for (const net of this.classLabels.keys()) {
      const caption = this.captions?.get("net:" + net);
      const focus = this.model.links.some(e => e.classNet === net && this.linkEls.get(e.id).g.classList.contains("hover-focus"));
      caption?.classList.toggle("hover-dim", !!kind && !focus);
      caption?.classList.toggle("hover-focus", focus);
    }
    this.styleFanouts();
    this.workbench?.setHoverFocus(kind ? nodes : null);
  }

  showLinkTip(ev, e) {
    if (this.wireEditor?.enabled) return;
    const host = this.tooltip,
      model = this.model;
    host.replaceChildren();
    addText(
      host,
      "div",
      model.nodeById.get(e.from).label + (e.bidirectional ? " ↔ " : " → ") + model.nodeById.get(e.to).label
    ).className = "tip-title";
    addText(host, "div", (this.logic?.labels?.[e.id] ?? e.label) + " · " + this.session.architecture.layers[e.layer]).className = "tip-dir";
    if (e.detail) addText(host, "div", this.logic?.labels?.[e.id] ? this.logic.reads : e.detail).className = "tip-detail";
    const rows = this.session.player?.program?.values(this.session.pins(e, this.logic), this.session.player.k) ?? [];
    for (const [path, value] of rows.slice(0, 8)) {
      const row = addText(host, "div", "");
      row.className = "tip-row";
      addText(row, "span", path.split(".").at(-1)).className = "tip-name";
      addText(row, "span", value).className = "tip-val";
    }
    if (rows.length > 8) addText(host, "div", "… " + (rows.length - 8) + " more").className = "tip-more";
    host.hidden = false;
    this._tipW = 0;
    this._tipH = 0;
    this.placeTip(ev);
  }

  crowdedFields(bus) {
    const pins = this.logic?.pins?.[bus.id];
    const fields = bus.members.map(id => this.linkEls.get(id))
      .filter(({e}) => !this.wireHidden(e.id) && (!pins || pins.includes(e.label)));
    if (fields.length < 2) return false;
    const neighbors = [...this.linkEls.values()].filter(({e, g, family}) =>
      g.style.display !== "none" && !this.expanded.has(e.id) && !family.includes(bus.id) &&
      !(bus.classFlag && family.includes(bus.bundle)));
    return lanesCrowdChannel(this.linkEls.get(bus.id).points, fields, neighbors);
  }

  prepareFieldPanel(bus) {
    if (!bus?.fieldGroups || this.model.fanoutBundles.includes(bus.id) || this.expanded.has(bus.id)) return;
    // During drill-down one pin is projected onto the spine. Keep the decision
    // based on the original full fanout until the user leaves this reader.
    const previous = this.linkEls.get(this.selected?.id)?.e;
    if (this.fieldPanels.has(bus.id) && (previous === bus || previous?.bundle === bus.id)) return;
    if ((bus.preferPanel || bus.members.length > 6 || bus.pinPitch < 6) || this.crowdedFields(bus)) this.fieldPanels.add(bus.id);
    else this.fieldPanels.delete(bus.id);
  }

  recheckOpenFields() {
    // Recheck on explicit layout/layer edits. Clock ticks and zoom never fold
    // a user's open bundle or move a module.
    const folded = new Set();
    for (const id of this.expanded) {
      const bus = this.linkEls.get(id)?.e;
      if (!bus?.fieldGroups || this.model.fanoutBundles.includes(id) || this.fieldPanels.has(id)) continue;
      if (!bus.members.some(key => this.linkEls.get(key).g.style.display !== "none")) continue;
      if (!this.crowdedFields(bus)) continue;
      this.fieldPanels.add(id);
      folded.add(id);
      const picked = this.linkEls.get(this.selected?.id)?.e;
      if (picked?.bundle === id) this.focusedField = picked;
      else this.expanded.delete(id);
    }
    if (!folded.size) return;
    this.update();
    if (folded.has(this.selected?.id) || folded.has(this.focusedField?.bundle))
      this.cb.onSelect(this.selected.kind, this.selected.id);
  }

  setBundleOpen(id, open, field = null) {
    const ids = this.model.fanoutBundles.includes(id) ? this.model.fanoutBundles.filter(key => this.linkEls.has(key)) : [id];
    for (const key of ids) {
      const edge = this.linkEls.get(key)?.e;
      if (open) {
        if (edge?.bundle) this.setBundleOpen(edge.bundle, true);
        if (edge?.classFlag && edge.bundle) {
          for (const sibling of this.linkEls.get(edge.bundle).e.members)
            if (sibling !== key) this.expanded.delete(sibling);
        }
        this.prepareFieldPanel(edge);
        if (!this.fieldPanels.has(key) || field) this.expanded.add(key);
        if (this.fieldPanels.has(key) && field) this.focusedField = field;
      } else {
        this.expanded.delete(key);
        for (const member of edge?.members ?? [])
          if (this.expanded.has(member)) this.setBundleOpen(member, false);
      }
    }
  }

  probeTrunk(net, edges, kind, target, event) {
    const probe = !this.session.timing?.active && !this.wireEditor?.enabled;
    // Several painted segments may represent the same net. A probe on its
    // trunk lists all visible receivers regardless of which segment was hit.
    const owners = probe ? this.fanoutParts.filter(part =>
      (part.el.dataset.classNet ?? part.el.dataset.operandNet) === net
    ).flatMap(part => part.owners) : [];
    const fields = owners.length ? [...new Set(owners)].map(id => this.linkEls.get(id).e) : edges;
    this.select(kind, target, probe);
    if (probe) this.probes.shared("rail:" + net, this.model.railLabels[net]?.name ?? net, fields, kind, target, event);
  }

  activateWire(edge, event) {
    this.hideTip();
    const probe = !this.session.timing?.active && !this.wireEditor?.enabled;
    if (edge.members) this.toggleBundle(edge.id, probe);
    else this.select("link", edge.id, probe);
    if (probe) this.probes.wire(edge, event);
  }

  select(kind, id, probe = false) {
    this.usingProbe = probe;
    const edge = (kind === "link" || kind === "bundle") && this.linkEls.get(id)?.e;
    if (this.focusedField && this.focusedField.id !== id) {
      this.expanded.delete(this.focusedField.bundle);
      this.focusedField = null;
    }
    const previous = this.logic;
    if (kind === "logic") this.logic = this.model.logicGroups.get(id);
    else if (!edge || !this.linkEls.get(id).family.some(key => this.logic?.routes.includes(key))) this.logic = null;
    $("logicView").value = this.logic?.id ?? "";
    const parent = edge?.bundle;
    if (edge?.classFlag && parent && !this.expanded.has(id))
      for (const sibling of this.linkEls.get(parent).e.members) this.expanded.delete(sibling);
    if (kind === "bundle") this.prepareFieldPanel(edge);
    if (parent) this.setBundleOpen(parent, true, edge);
    super.select(kind, id);
    if (kind === "logic" && this.logic) {
      if (!previous) this.beforeLogic = {...this.view};
      this.fitLogic();
    } else if (previous && !this.logic && this.beforeLogic) {
      this.view = this.beforeLogic;
      this.beforeLogic = null;
      this.applyView();
    }
  }

  toggleBundle(id, probe = false) {
    this.setBundleOpen(id, !this.expanded.has(id));
    this.select("bundle", id, probe);
    this.recheckOpenFields();
  }

  linkById(id) {
    const e = this.linkEls.get(id)?.e;
    return e && { id, a: e.from, b: e.to };
  }
  rebuild() {
    this.relayout();
    this.update();
  }

  // Take up small placement differences at a free pin on the shell. Keep a
  // deliberately routed detour or two explicitly placed pins as authored.
  alignDirectPorts(points, ends, boxes) {
    const [a, b] = ends, [dx, dy] = directions[a.side];
    const [ex, ey] = directions[b.side];
    if (dx !== -ex || dy !== -ey || points.length < 3 || points.length > 4) return points;
    const axis = dx ? "y" : "x", along = dx ? "x" : "y";
    const start = points[0], end = points.at(-1);
    const delta = end[axis] - start[axis], forward = dx || dy;
    if (!delta || Math.abs(delta) > 6) return points;
    // A small monotone step is a pin mismatch. A return leg is an edited bend.
    if (points.some((p, i) => i && ((p[axis] - points[i-1][axis]) * delta < 0 ||
        (p[along] - points[i-1][along]) * forward < 0))) return points;

    const pins = this.layout.wiring?.ports;
    const move = pins?.[b.editKey] ? 0 : 1;
    const pin = ends[move];
    if (pins?.[pin.editKey]) return points;
    const fixed = move ? start : end, origin = this.layout[pin.owner];
    const shell = this.geometries.get(pin.owner);
    const fraction = (fixed[axis] - origin[axis]) / (dx ? shell.height : shell.width);
    if (fraction <= 0 || fraction >= 1) return points;
    const surface = boundaryPoint(shell, pin.side, fraction);
    const snapped = { ...fixed, [along]: origin[along] + surface[along] };
    const direct = move ? [start, snapped] : [snapped, end];
    if ((direct[1][along] - direct[0][along]) * forward <= 0 ||
        boxes.some(box => box.id !== a.owner && box.id !== b.owner && crosses(direct, box))) return points;
    return direct;
  }

  routeLinks() {
    this.gapKey = null;
    this.routedField = this.focusedField;
    this.fanoutOpen = this.model.fanoutBundles.some(id => this.expanded.has(id));
    this.fanoutKey = null;
    const boxes = this.model.nodes.map((n) => ({ ...n, ...this.layout[n.id] }));
    const anchor = (p) => ({ ...p, x: this.layout[p.owner].x + p.dx, y: this.layout[p.owner].y + p.dy });
    for (const entry of this.linkEls.values()) {
      const { e } = entry,
        key = entry.g.dataset.editRoute;
      const fanout = this.fanoutOpen && e.fanout;
      const geometry = fanout || e;
      const parentEntry = e === this.focusedField ? this.linkEls.get(e.bundle) : null;
      const projection = parentEntry && this.editRoutes.get(parentEntry.g.dataset.editRoute);
      const projectedEnds = projection && (e.reverse ? [...projection.ends].reverse() : projection.ends);
      const ends = [geometry.start, geometry.end].map((p, i) => {
        const editKey = "anchor:" + (i === 0 ? (e.sharedAnchor ?? e.id) : e.id) + ":" + i,
          base = anchor(p);
        const moved = savedPort(this.layout, editKey, this.geometries.get(p.owner), this.layout[p.owner]);
        const inherited = projectedEnds?.[i];
        return { ...base, ...inherited, ...moved, ...(inherited || moved ? {insetX: 0, insetY: 0} : {}), editKey, pins: [] };
      });
      const [a, b] = ends;
      const guide = projection ? (e.reverse ? [...projection.points].reverse() : projection.points) : geometry.guide,
        first = guide[0],
        last = guide.at(-1);
      const bundle = !projection && !fanout && e.bundle && this.linkEls.get(e.bundle);
      let route = { points: guide, blocked: !!projection && parentEntry.g.classList.contains("blocked") };
      const atReference = a.x === first.x && a.y === first.y && b.x === last.x && b.y === last.y;
      if (!atReference || (bundle && bundle.spine !== bundle.e.guide) || (!projection && boxes.some((box) => crosses(guide, box)))) {
        const spine = bundle && bundle.spine.length > 1 ? bundle.spine : null;
        route =
          a.x === b.x && a.y === b.y
            ? routeOrthogonal(a, b, boxes)
            : routeOnGuide(a, b, spine && e.reverse ? [...spine].reverse() : (spine ?? guide), boxes, {
                offset: spine ? e.offset : 0
              });
        if (!route.repaired && boxes.some((box) => crosses(route.points, box))) route = routeOrthogonal(a, b, boxes);
      }
      const saved = this.layout.wiring?.routes[key];
      if (saved)
        route = manualRoute(saved, ...ends.map((p) => ({ ...p, x: p.x + p.insetX, y: p.y + p.insetY })), boxes);
      entry.spine = route.points;
      entry.points = [
        { x: a.x + a.insetX, y: a.y + a.insetY },
        ...route.points,
        { x: b.x + b.insetX, y: b.y + b.insetY }
      ];
      if (saved || (projection && atReference)) entry.points = route.points;
      let points = simplify(entry.points);
      if (e.alignDirectPorts && !route.blocked) {
        points = this.alignDirectPorts(points, ends, boxes);
        entry.spine = entry.points = points;
      }
      this.editRoutes.set(key, {
        key,
        label: e.label,
        points,
        link: e.members ? e.id : (e.bundle ?? e.id),
        ends: ends.map((p, i) => ({ ...p, ...(i ? points.at(-1) : points[0]) })),
        shown: true
      });
      const d = pathData(entry.points);
      entry.line.setAttribute("d", d);
      entry.hit.setAttribute("d", d);
      entry.halo.setAttribute("d", d);
      entry.g.classList.toggle("blocked", route.blocked);
    }
    if (this.dataflow?.model === this.model) {
      this.dataflow.invalidate();
      // A drag only changes geometry. Expansion and filtering repaint after
      // update() establishes which lanes and bundles are actually on screen.
      if (this.dragged) this.dataflow.sync();
    }
    this.routes = [...this.editRoutes.values()].map((r) => ({
      ...r,
      manual: !!this.layout.wiring?.routes[r.key],
      blocked: this.linkEls.get(r.key.slice(r.key.indexOf(":") + 1))?.g.classList.contains("blocked")
    }));
    this.wireEditor?.render();
    if (this.session.timing?.active && this.session.timing.path) this.session.timing.project();
    this.drawFanouts();
    this.captionKey = null;
    this.labelWires();
    this.session.explorer?.schedule();
  }

  drawFanouts() {
    const entries = [...this.linkEls.values()].filter(({ e, g }) =>
      (e.classNet || (this.fanoutOpen && e.fanout)) && g.style.display !== "none");
    const key = entries.map(entry => entry.e.id).join("|");
    if (key !== this.fanoutKey) {
      this.fanoutKey = key;
      this.fanoutParts = [];
      this.fanoutLayer.replaceChildren();
      this.classLayer.replaceChildren();
      this.classLabels.clear();
      for (const { e, g } of this.linkEls.values()) g.classList.toggle("operand-logical", !!(this.fanoutOpen && e.fanout));
      const { segments, junctions } = fanoutSegments(entries);
      this.operandTrunks = new Map();
      this.operandBranches = new Map();
      this.captionKey = null;
      for (const part of segments) {
        const fields = part.owners.map(id => this.linkEls.get(id).e);
        const classNet = fields[0].classNet;
        const layer = classNet ? this.classLayer : this.fanoutLayer;
        const group = draw(layer, "g", classNet
          ? {class:"edge class-run", "data-class-net":classNet}
          : {class:"edge operand-run", "data-operand-net":part.net});
        const shared = fields.length > 1;
        if (classNet && shared) group.classList.add("shared-run");
        const [a, b] = part.points;
        const length = Math.hypot(b.x-a.x, b.y-a.y);
        if (classNet) {
          // Label the shared conductor once, even when only one receiver is visible.
          const previous = this.classLabels.get(classNet);
          if (!previous || (shared && !previous.shared) || (shared === previous.shared && length > previous.length))
            this.classLabels.set(classNet, { ...part, length, shared });
        } else {
          const tracks = shared ? this.operandTrunks : this.operandBranches;
          const trackKey = shared ? part.net : part.owners[0];
          if (!tracks.has(trackKey) || length > tracks.get(trackKey).length)
            tracks.set(trackKey, { ...part, length });
        }
        const d = pathData(part.points);
        const halo = draw(group, "path", {class:"wire-halo", d});
        draw(group, "path", {class:"hit", d});
        const path = draw(group, "path", {class:"conductor", d});
        const kind = shared ? (classNet ? "net" : "node") : "link";
        const target = shared ? (classNet || fields[0].from) : fields[0].id;
        const names = [...new Set(fields.map(e => this.model.nodeById.get(e.to).label))].join(", ");
        const label = shared ? (this.model.railLabels[part.net]?.name ?? part.net) : (fields[0].fanout?.net ?? part.net);
        draw(group, "title", {}, label + " → " + names);
        group.addEventListener("pointerenter", ev => {
          this.hoverConnections(kind, target);
          if (!shared) this.scheduleLinkTip(ev, fields[0]);
        });
        group.addEventListener("pointerleave", () => { this.hoverConnections(null); this.hideTip(); });
        group.addEventListener("click", ev => {
          ev.stopPropagation();
          if (!shared) this.activateWire(fields[0], ev);
          else this.probeTrunk(part.net, fields, kind, target, ev);
        });
        this.fanoutParts.push({ el:group, owners:part.owners, path, halo, points:part.points, net:part.net });
      }
      for (const { x, y, owners, net } of junctions) {
        const classNet = this.classLabels.has(net);
        const el = draw(classNet ? this.classLayer : this.fanoutLayer, "circle", classNet
          ? {class:"class-tap", "data-class-net":net, cx:x, cy:y, r:3}
          : {class:"operand-tap", cx:x, cy:y, r:3});
        this.fanoutParts.push({ el, owners:[...owners] });
      }
    }
    this.styleFanouts();
    this.markCrossings();
  }

  markCrossings() {
    const visible = [...this.linkEls.values()].filter(({e,g,points}) => points && g.style.display !== "none" && !this.expanded.has(e.id));
    const key = visible.map(({e}) => e.id).join("|");
    if (this.gapKey === key) return;
    this.gapKey = key;
    for (const path of this.clippedConductors) path.removeAttribute("clip-path");
    this.clippedConductors = [];
    this.gapDefs.replaceChildren();
    const wires = visible.filter(({e,g}) => !e.classNet && !g.classList.contains("operand-logical"))
      .map(({e,line,halo,points}) => ({path:line, halo, points:simplify(points), net:e.id}));
    wires.push(...this.fanoutParts.filter(part => part.path));
    for (const [wire, cuts] of crossingGaps(wires)) {
      const id = "mc-crossing-" + this.clippedConductors.length;
      const clip = draw(this.gapDefs, "clipPath", {id, clipPathUnits:"userSpaceOnUse"});
      draw(clip, "path", {d:crossingClip(wire.points, cuts)});
      for (const path of [wire.path,wire.halo]) {
        path.setAttribute("clip-path","url(#" + id + ")");
        this.clippedConductors.push(path);
      }
    }
  }

  styleFanouts() {
    for (const {el, owners} of this.fanoutParts ?? []) {
      const classes = owners.map(id => this.linkEls.get(id).g.classList);
      el.classList.toggle("cycle-active", classes.some(c => c.contains("cycle-active")));
      el.classList.toggle("cycle-wait", classes.some(c => c.contains("cycle-wait")));
      el.classList.toggle("muted", classes.every(c => c.contains("muted") || c.contains("hover-dim")));
      el.classList.toggle("focus", classes.some(c => c.contains("selected") || c.contains("hover-focus")));
      if (el.hasAttribute("data-class-net")) {
        el.classList.toggle("secondary", classes.every(c => c.contains("secondary")));
        el.classList.toggle("touches", classes.some(c => c.contains("touches") || c.contains("hover-focus")));
      }
    }
  }

  captionLevel(zoom) {
    // Use the toolbar's rounded percentage so a displayed 80% always shows signal names.
    if (Math.round(zoom * 100) >= 80) return 2;
    return zoom >= Math.max(.7, (this.overviewZoom ?? zoom) * 1.22) ? 1 : 0;
  }

  labelWires() {
    clearTimeout(this.captionTimer);
    const zoom = this.captionZoom = this.view.k;
    const level = this.captionDetail = this.captionLevel(zoom);
    const showSignals = level === 2, showBuses = level >= 1;
    const font = Math.min(34, 10.5 / zoom);
    const sel = this.selected;
    const trace = this.session.player?.program?.trace;
    const wires = [];
    for (const { e, g, points } of this.linkEls.values()) {
      if (e.classNet || !points || g.style.display === "none" || this.expanded.has(e.id)) continue;
      const focused = !!sel && (sel.kind === "node"
        ? e.from === sel.id || e.to === sel.id
        : g.classList.contains("selected"));
      const picked = focused && (sel.kind === "link" || sel.kind === "bundle");
      if (!showSignals && !picked && !(showBuses && (focused || e.bidirectional || this.model.bundles.includes(e)))) continue;
      const net = this.fanoutOpen && e.fanout;
      // Name the shared source once. Sink names belong to the individual tap,
      // and become visible on closer inspection or when a receiver is picked.
      const railName = net?.group;
      const onTrunk = net && this.operandTrunks?.has(railName);
      if (onTrunk && !showSignals && !(focused && sel.id !== e.from)) continue;
      const branch = net && this.operandBranches?.get(e.id);
      if (net && !branch) continue;
      const route = branch?.points ?? simplify(points);
      const name = this.logic?.labels?.[e.id] ?? (net ? (!onTrunk && net.pin !== net.net ? net.net + " → " + net.pin : net.pin) : e.label);
      const bits = e.bundle && !e.members && trace?.width(this.session.pins(e)[0]);
      const label = bits ? `${name} [${bits}]` : name;
      wires.push({ key: e.id, e, label, points: route, width: label.length * font * .61 + 7, height: font + 2, selected: focused });
    }
    for (const [net, part] of this.operandTrunks ?? []) {
      const label = this.model.railLabels[net]?.caption ?? net;
      const selected = sel && (sel.id === this.linkEls.get(part.owners[0]).e.from || part.owners.some(id => {
        const e = this.linkEls.get(id).e;
        return [id, e.bundle, e.to].includes(sel.id);
      }));
      if (!showBuses && !(selected && (sel.kind === "link" || sel.kind === "bundle"))) continue;
      wires.push({ key: "rail:" + net, trunk: true, label, points: part.points, width: label.length * font * .61 + 7,
        height: font + 2, selected, e: this.linkEls.get(part.owners[0]).e });
    }
    for (const [net, part] of this.classLabels ?? []) {
      const e = this.linkEls.get(part.owners[0]).e;
      const picked = sel?.id === net || this.linkEls.get(sel?.id)?.e.classNet === net;
      if (!showSignals && !picked) continue;
      const selected = picked || sel?.id === e.from || this.model.links.some(
        edge => edge.classNet === net && edge.to === sel?.id);
      wires.push({ key:"net:" + net, e, classNet:net, label:net, points:part.points,
        width:net.length * font * .61 + 7, height:font + 2, selected });
    }
    const stages = $("stageToggle").checked;
    const key = [font, sel?.kind, sel?.id, stages, ...wires.map(w => w.key)].join("|");
    if (this.captionKey === key && this.captionTrace === trace) return;
    this.captionKey = key;
    this.captionTrace = trace;
    const boxes = this.model.nodes.map(n => this.body(n.id));
    if (stages) boxes.push(...(this.headingBoxes ?? []));
    const extent = [...boxes, ...this.model.regions];
    const bounds = {
      left: Math.min(...extent.map(b => b.x)) - 6,
      right: Math.max(...extent.map(b => b.x + b.w)) + 6,
      top: Math.min(...extent.map(b => b.y)) - 24,
      bottom: Math.max(...extent.map(b => b.y + b.h)) + 24
    };
    const positions = placeSignalLabels(wires, boxes, { bounds, shortCallouts: true });
    this.gLabels.replaceChildren();
    this.captions = new Map();
    for (const { key, e, label, selected, trunk, classNet } of wires) {
      const p = positions.get(key);
      if (!p) continue;
      const group = draw(this.gLabels, "g", {
        class: "signal-caption mc-caption reference-bundle layer-" + e.layer, "data-signal-label": key
      });
      group.classList.toggle("selected", selected);
      group.classList.toggle("muted", !!sel && !selected);
      draw(group, "path", { class: "signal-leader", d: pathData(p.leader) });
      draw(group, "rect", { x: p.box.x, y: p.box.y, width: p.box.w, height: p.box.h, rx: 2 });
      const size = font * (p.scale ?? 1);
      draw(group, "text", { class: "wire-name", x: p.x, y: p.y + size * .34, "text-anchor": "middle",
        style: "font-size:" + size + "px" }, label);
      draw(group, "circle", { class: "signal-anchor", cx: p.anchor.x, cy: p.anchor.y, r: 1.25 });
      group.addEventListener("click", ev => {
        if (this.wireEditor?.enabled) return;
        const net = classNet || (trunk && key.slice(5));
        const part = classNet ? this.classLabels.get(net) : trunk && this.operandTrunks.get(net);
        if (part) this.probeTrunk(net, part.owners.map(id => this.linkEls.get(id).e),
          classNet ? "net" : "node", classNet || e.from, ev);
        else this.activateWire(e, ev);
      });
      group.addEventListener("pointerenter", ev => {
        this.hoverConnections(classNet ? "net" : trunk ? "node" : "link", classNet || (trunk ? e.from : key));
        if (!trunk && !classNet) this.scheduleLinkTip(ev, e);
      });
      group.addEventListener("pointermove", ev => this.moveTip(ev));
      group.addEventListener("pointerleave", () => {
        this.hoverConnections(null);
        this.hideTip();
      });
      this.captions.set(key, group);
    }
  }

  wireHidden(id) {
    if (!this.hiddenWires.size) return false;
    const {e, family} = this.linkEls.get(id);
    return family.some(key => this.hiddenWires.has(key)) ||
      !!e.members?.every(member => this.wireHidden(member));
  }

  wireActive(e, signals) {
    if (!signals?.has(e.id)) return false;
    if (!this.hiddenWires.size) return true;
    if (this.wireHidden(e.id)) return false;
    // A folded bundle represents its remaining fields. A manually hidden
    // active field must not light the spine on behalf of idle siblings.
    const members = e.members?.filter(id => signals.has(id));
    return !members?.length || members.some(id => this.wireActive(this.linkEls.get(id).e, signals));
  }

  update() {
    if (this.focusedField !== this.routedField || this.fanoutOpen !== this.model.fanoutBundles.some(id => this.expanded.has(id))) this.routeLinks();
    const step = this.session.timing?.active ? null : this.session.player?.replayStep;
    if (this.dataflow) this.dataflow.replayStepData = step;
    this.svg.classList.toggle("replay-focus-on", !!step);
    const player = this.session.player;
    this.dataflow?.setSamples(player?.program, player?.k ?? 0, player?.replay.inst?.inst);
    const sel = this.selected;
    this.probes?.selectionChanged(sel);
    const wireSelection = sel?.kind === "link" || sel?.kind === "bundle";
    const inspectedNet = sel?.kind === "link" && this.linkEls.get(sel.id)?.e.classNet;
    const visibility = $("wireVisibility").value;
    const logic = !this.session.timing?.active && this.logic;
    const showAux = $("viaToggle").checked, showSystem = $("systemWiresToggle").checked;
    const activeOnly = $("quietToggle").checked;
    const frame = !this.session.timing?.active && this.session.player?.program?.frames[this.session.player.k];
    this.svg.classList.toggle("has-cycle-activity", !!frame);
    const activeSignals = this.dataflow?.active ?? frame?.active;
    const waitingSignals = this.dataflow?.waiting ?? frame?.waiting;
    const participating = new Set(), waiting = new Set();
    let pathCount = 0, waitCount = 0;
    const openFamily = this.model.links.find(e => e.classFlag && this.expanded.has(e.id));
    const focus = new Set();
    if (sel?.kind === "node") focus.add(sel.id);
    const editedRoute = this.editRoutes.get(this.wireEditor?.selection);
    const wasShown = editedRoute?.shown;
    const raise = [], live = [];
    for (const { e, g, family } of this.linkEls.values()) {
      const fields = logic?.pins?.[e.bundle];
      const localRoute = logic && family.some(key => logic.routes.includes(key)) && (!fields || fields.includes(e.label));
      const selected = (wireSelection && family.includes(sel.id)) || (sel?.kind === "net" && e.classNet === sel.id) ||
        (sel?.kind === "logic" && localRoute);
      const touchesSelection = selected || (sel?.kind === "node" && (sel.id === e.from || sel.id === e.to));
      const system = e.system;
      const firing = !!frame && this.wireActive(e, activeSignals);
      const held = firing && this.wireActive(e, waitingSignals);
      const hidden =
        visibility === "none" ||
        (logic && !localRoute) ||
        (this.focusedField && e.bundle === this.focusedField.bundle && e !== this.focusedField) ||
        (openFamily && e.classFlag && e.id !== openFamily.id) ||
        (visibility === "selection" && !touchesSelection) ||
        this.wireHidden(e.id) ||
        (system && !showSystem) ||
        (e.bundle && !this.expanded.has(e.bundle) && !logic?.routes?.includes(e.id)) ||
        (e.secondary && !showAux && !localRoute && !selected &&
          !(inspectedNet && e.classNet === inspectedNet) && !(visibility === "selection" && touchesSelection)) ||
        (activeOnly && !!frame && !firing);
      const visible = !hidden && !this.expanded.has(e.id);
      const replayRoute = visible && firing && !!step?.linkId && (step.linkId === e.id || step.linkId === e.bundle);
      g.classList.toggle("replay-focus", replayRoute);
      const inspected = replayRoute || touchesSelection;
      g.classList.toggle("touches", inspected && !hidden);
      g.classList.toggle("secondary", !!e.secondary || system || e.layer === "feedback");

      const editRoute = this.editRoutes.get(g.dataset.editRoute);
      if (editRoute) editRoute.shown = visible;
      g.style.display = hidden ? "none" : "";
      const drawn = firing && visible;
      g.classList.toggle("cycle-active", drawn);
      g.classList.toggle("cycle-wait", drawn && held);
      if (drawn) { pathCount++; if (held) waitCount++; }
      if (frame && activeSignals?.has(e.id) && (!logic || localRoute) && (visibility !== "selection" || touchesSelection)) {
        participating.add(e.from); participating.add(e.to);
        if (waitingSignals?.has(e.id)) { waiting.add(e.from); waiting.add(e.to); }
      }
      if (e.members) {
        const expanded = String(this.expanded.has(e.id));
        if (g.getAttribute("aria-expanded") !== expanded) g.setAttribute("aria-expanded", expanded);
        g.classList.toggle("field-projection", this.focusedField?.bundle === e.id);
      }
      g.classList.toggle("selected", selected);
      g.classList.toggle("muted", Boolean(sel && !inspected));
      if (drawn) live.push(g);
      if (inspected && !hidden) {
        if (!drawn) raise.push(g);
        focus.add(e.from);
        focus.add(e.to);
      }
    }
    this.session.app?.classList.toggle("atlas-spotlight", (wireSelection || sel?.kind === "node" || sel?.kind === "net") && $("spotlightToggle").checked);
    // Folded operand routes coincide up to their taps. Paint the live
    // branches last so a later idle receiver cannot cover the shared stem.
    const order = [...raise, this.fanoutLayer, this.classLayer, ...live];
    if (!this.paintOrder || order.length !== this.paintOrder.length || order.some((el,i) => el !== this.paintOrder[i])) {
      this.gEdges.append(...order);
      this.paintOrder = order;
    }
    this.drawFanouts();
    for (const id of frame ? (this.dataflow?.modules ?? frame.modules ?? []) : []) {
      if (!logic && this.nodeEls.has(id) && (visibility !== "selection" || sel?.id === id)) participating.add(id);
    }
    for (const [id, { g }] of this.nodeEls) {
      g.classList.toggle("selected", sel?.kind === "node" ? id === sel.id : focus.has(id));
      g.classList.toggle("muted", Boolean(sel && !focus.has(id)));
      const replayNode = !!step && (step.module === id || step.target === id);
      g.classList.toggle("replay-focus", replayNode);
      g.classList.toggle("cycle-active", participating.has(id));
      g.classList.toggle("cycle-wait", waiting.has(id));
      g.classList.toggle("pipeline-active", participating.has(id) || replayNode);
    }
    const summary = $("cycleActivity");
    summary.hidden = !frame;
    if (frame) summary.textContent = `Active · ${pathCount} path${pathCount === 1 ? "" : "s"} · ` +
      `${participating.size} module${participating.size === 1 ? "" : "s"}` + (waitCount ? ` · ${waitCount} waiting` : "");
    this.labelWires();
    if (this.wireEditor?.enabled && wasShown !== editedRoute?.shown) this.wireEditor.render();
    this.dataflow?.sync();
    if (step) this.session.player.replay.setScrubEnabled(!!step.animatable && this.dataflow?.sweeps.length > 0);
  }

  body(id) {
    const { w, h } = this.model.nodeById.get(id);
    return { ...this.layout[id], w, h };
  }

  applyView() {
    super.applyView();
    this.probes?.viewChanged();
    this.session.explorer?.schedule();
    this.workbench?.viewChanged();
    const zoom = this.view.k;
    if (this.lastViewZoom !== zoom) {
      this.lastViewZoom = zoom;
      if (this.editRoutes) {
        // Captions travel with the SVG. During a continuous zoom, keep their
        // anchors and solve once at rest, or immediately at a detail boundary.
        clearTimeout(this.captionTimer);
        const ratio = zoom / this.captionZoom;
        if (this.captionLevel(zoom) !== this.captionDetail || ratio < 1/1.7 || ratio > 1.7) this.labelWires();
        else if (zoom !== this.captionZoom) this.captionTimer = setTimeout(() => this.labelWires(), 100);
      }
      this.sampledInternals();
      $("zoomReadout").textContent = Math.round(zoom * 100) + "%";
    }
    if (this.dataflow?.program) this.dataflow.viewChanged();
    this.wireEditor?.render();
  }

  sampledInternals() {
    const program = this.session.player?.program;
    if (!program) return;
    const trace = program.trace,
      k = this.session.player.k;
    this.trace = trace;
    this.cycle = k;
    this.moduleState ??= new ModuleState(this);
    this.moduleState.sync();
  }

  fit() {
    // Captions are sized for the current zoom. Fitting their previous size
    // would give a different camera on reload or the second press of Fit.
    const layers = [this.gNodes, this.gEdges];
    if ($("stageToggle").checked) layers.push(this.gStages);
    const rects = layers.map(g => g.getBBox()).filter(b => b.width || b.height);
    if (!rects.length) return;
    const x = Math.min(...rects.map(b => b.x)) - 6;
    const y = Math.min(...rects.map(b => b.y)) - 24;
    const width = Math.max(...rects.map(b => b.x + b.width)) + 6 - x;
    const height = Math.max(...rects.map(b => b.y + b.height)) + 24 - y;
    const r = this.svg.getBoundingClientRect();
    // Keep the fitted labels clear of the camera controls and bottom status chip.
    const top = r.height > 380 ? 94 : 40,
      bottom = r.height > 380 ? 76 : 44;
    const availableHeight = Math.max(60, r.height - top - bottom);
    const k = Math.min((r.width - 20) / width, (availableHeight - 18) / height, 1.5);
    this.overviewZoom = k;
    this.view = { k, x: (r.width - width * k) / 2 - x * k, y: (availableHeight - height * k) / 2 - y * k + top };
    this.applyView();
  }

  visibleHeight() {
    const r = this.svg.getBoundingClientRect(),
      panel = $("inspectorPanel");
    if (!panel.hidden && window.innerWidth <= 760 && panel.getBoundingClientRect().top > r.top + 50)
      return Math.min(r.height, panel.getBoundingClientRect().top - r.top);
    return r.height;
  }

  fitLogic() {
    const xs = [], ys = [];
    for (const id of this.logic.routes) {
      const {e,points} = this.linkEls.get(id);
      for (const p of points) { xs.push(p.x); ys.push(p.y); }
      for (const node of [e.from,e.to]) {
        const b = this.body(node);
        xs.push(b.x,b.x+b.w); ys.push(b.y,b.y+b.h);
      }
    }
    const rect = this.svg.getBoundingClientRect(), panel = $("inspectorPanel");
    const width = !panel.hidden && window.innerWidth > 760
      ? Math.min(rect.width, panel.getBoundingClientRect().left - rect.left) : rect.width;
    const height = this.visibleHeight(), left = Math.min(...xs), right = Math.max(...xs);
    const top = Math.min(...ys), bottom = Math.max(...ys);
    const k = Math.max(.1, Math.min(1.4, (width-40)/(right-left), (height-64)/(bottom-top)));
    this.view = {k, x:width/2-k*(left+right)/2, y:height/2-k*(top+bottom)/2};
    this.applyView();
  }

  reveal(id) {
    const box = this.nodeEls.get(id).g.getBoundingClientRect(),
      r = this.svg.getBoundingClientRect();
    if (box.left < r.left || box.right > r.right || box.top < r.top || box.bottom > r.top + this.visibleHeight())
      this.centerOn(id, this.view.k);
  }

  focusModule(id, zoom) {
    if (this.model.nodeById.get(id)?.kind === "unit") {
      const { w, h } = this.body(id);
      const panel = $("inspectorPanel");
      const right = panel.hidden || window.innerWidth <= 760 ? 0 : panel.clientWidth;
      const room = this.svg.clientWidth - right;
      zoom = Math.min(this.maxZoom, Math.min(this.model.nodeById.get(id).focusWidth ?? 570, room - 20) / w, (this.visibleHeight() - 36) / h);
    }
    this.centerOn(id, zoom, this.model.nodeById.get(id)?.kind === "unit");
  }

  centerOn(id, zoom, exact = false) {
    const n = this.model.nodeById.get(id),
      p = this.layout[id],
      r = this.svg.getBoundingClientRect();
    const k = exact ? Math.max(.2, zoom) : Math.max(this.view.k, zoom);
    const panel = $("inspectorPanel"),
      right = panel.hidden || window.innerWidth <= 760 ? 0 : panel.getBoundingClientRect().width;
    this.view = {
      k,
      x: Math.max(120, r.width - right) / 2 - (p.x + n.w / 2) * k,
      y: this.visibleHeight() / 2 - (p.y + n.h / 2) * k
    };
    this.applyView();
  }
}
