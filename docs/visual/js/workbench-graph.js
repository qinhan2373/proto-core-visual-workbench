import { PairWires } from "./workbench-pair-wires.js?v=si-canvas-2";
import { LogicBlocks } from "./workbench-logic-blocks.js?v=5e832a8284d1e9ce";
import { Graph } from "./graph.js?v=5e832a8284d1e9ce";
import { $, addText, draw, drawInstance, drawWireTap } from "./workbench-dom.js?v=5e832a8284d1e9ce";
import { mountModuleSymbol, boundaryPoint } from "./symbols.js?v=5e832a8284d1e9ce";
import { addModuleFace } from "./module-faces.js?v=5e832a8284d1e9ce";
import { ModuleState } from "./module-state.js?v=5e832a8284d1e9ce";
import { lanesCrowdChannel } from "./wire-fields.js?v=5e832a8284d1e9ce";
import { fanoutSegments } from "./wire-fanout.js?v=5e832a8284d1e9ce";
import { crossingGaps, crossingClip, routeBranches, wirePriority } from "./wire-crossings.js?v=5e832a8284d1e9ce";
import { placeSignalLabels } from "./signal-labels.js?v=5e832a8284d1e9ce";
import { directions, crosses, simplify, pathData, roundedPath, routeOnGuide, routeOrthogonal } from "./routing.js?v=5e832a8284d1e9ce";
import { manualRoute, savedPort } from "./wiring-model.js?v=5e832a8284d1e9ce";

const secondaryContrastLayers = new Set(["instruction", "control", "feedback"]);

function keyboardActivate(event, action) {
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    action();
  }
}

function drawConductor(group, d) {
  const halo = draw(group, "path", {class:"wire-halo",d});
  draw(group, "path", {class:"hit",d});
  return {halo,path:draw(group,"path",{class:"conductor",d})};
}

export class WorkbenchGraph extends Graph {
  get session() { return this.cb.session; }
  get minZoom() { return .09; }
  get maxZoom() { return this.session?.architecture.maxZoom ?? 6; }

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
    this.roundedWires = !!this.session.architecture.roundedWires;
    this.session.architecture.decorateDefs?.(defs);
    const layers = Object.keys(this.session.architecture.layers);
    for (const layer of [...layers, "idle"]) this.buildTip(defs, layer);
    for (const layer of layers) this.buildTip(defs, layer, "overview-tip");
  }

  buildTip(defs, layer, prefix = "tip") {
    const marker = draw(defs, "marker", {
      id: prefix + "-" + layer,
      class: prefix + " reference-bundle layer-" + layer,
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

  buildStages() {
    this.gStages.replaceChildren();
    for (const r of this.model.regions) {
      if (r.heading) draw(this.gStages, "text", {
        class: "region-name section-name", x: r.heading.x, y: r.heading.y
      }, r.heading.label);
    }
    for (const r of this.model.regions) {
      draw(this.gStages, "rect", {
        "data-region": r.group,
        x: r.x,
        y: r.y,
        width: r.w,
        height: r.h,
        rx: this.session.architecture.regionRadius ?? 7,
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
    const labels = [];
    this.auxiliaryNodes = new Set(this.model.nodes.filter(n=>n.auxiliaryOnly).map(n=>n.id));
    for (const n of this.model.nodes) {
      const { id, w, h } = n;
      const g = draw(this.gNodes, "g", {
        class: "node " + n.kind,
        "data-node": id,
        tabindex: 0,
        role: "button",
        "aria-label": n.label
      });
      if (n.representedBy) g.style.display = "none";
      if (n.rtlMembers && n.kind === "interface") g.classList.add("interface-unit");
      if (n.geometry?.specimen) {
        drawInstance(g, n.geometry);
      } else if (n.inlineRegister) {
        g.classList.add("inline-register");
        draw(g, "rect", { class: "halo", width: w, height: h, rx: n.geometry.radius });
        draw(g, "rect", { class: "box", width: w, height: h, rx: n.geometry.radius });
        draw(g, "path", { class: "clock-mark", d: `M${w / 2 - 5} 0 l5 7 5 -7` });
        draw(g, "text", { class: "title", x: w / 2, y: -7, "text-anchor": "middle" }, n.label);
      } else {
        if (n.operation) {
          g.classList.add("combinational", "logic-" + n.operation);
          mountModuleSymbol(g, n.geometry, { nativeArt: false });
        } else {
          const rect = { width: w, height: h, rx: n.geometry.radius };
          draw(g, "rect", { ...rect, class: "halo" });
          draw(g, "rect", { ...rect, class: "box" });
          if (n.kind === "local") draw(g, "path", { class: "clock-mark", d: `M0 ${h - 18} l7 5 -7 5` });
        }
        const compact = h < 40;
        const operator = n.operation && !n.labelOnly;
        const x = operator ? 43 : w / 2;
        const anchor = operator ? "start" : "middle";
        const room = operator ? w - x - 12 : w - 18;
        draw(g, "text", { class: n.labelOnly ? "title unit-name" : "title", x, y: compact || n.labelOnly ? h / 2 + 5 : h / 2 - 2, "text-anchor": anchor }, n.label);
        if (!compact && !n.labelOnly)
          draw(
            g,
            "text",
            { class: "sub", x, y: h / 2 + 14, "text-anchor": anchor },
            n.subtitle ?? n.sub
          );
        for (const text of g.querySelectorAll("text")) labels.push({ text, room });
        if (operator) {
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
      const activate = () => this.select("node", id);
      g.addEventListener("click", () => { if (!this.dragged) activate(); });
      g.addEventListener("keydown", ev => keyboardActivate(ev, activate));
      const entry = { g, node: n, geometry: n.geometry };
      if (n.geometry?.specimen)
        addModuleFace(entry, {
          title: n.label,
          caption: n.faceCaption,
          readPorts: n.readPorts,
          writePorts: n.writePorts
        });
      this.nodeEls.set(id, entry);
      this.session.architecture.decorateNode?.(entry, this);
    }
    // Keep all text measurements in one layout pass, before resizing any label.
    const sizes = [];
    for (const { text, room } of labels) {
      const length = text.getComputedTextLength();
      if (length > room) sizes.push([text, parseFloat(getComputedStyle(text).fontSize) * room / length]);
    }
    for (const [text, size] of sizes) text.style.fontSize = size + "px";
    this.logicBlocks = this.model.logicBlocks?.length ? new LogicBlocks(this,this.model.logicBlocks) : null;
  }

  buildLinks() {
    this.corridor?.close();
    this.readerWires?.groups.clear();
    const explicit = this.model.wirePairs;
    const names = explicit ? Object.fromEntries(Object.entries(explicit).map(([id,pair])=>[id,pair.label])) : this.session.architecture.pairWires;
    this.pairWires = names ? new PairWires(this,names,explicit) : null;
    this.editRoutes = new Map();
    this.geometries = new Map(this.model.nodes.map(n=>[n.id,n.geometry]));
    this.gEdges.replaceChildren();
    this.paintOrder = null;
    this.gapDefs = draw(this.gEdges, "defs", {});
    if (this.roundedWires) this.crossingPaper=draw(this.gEdges,"path",{class:"mc-crossing-paper"});
    this.clippedConductors = [];
    this.wirePlanes = ["control","datapath"].map(name => {
      const plane = draw(this.gEdges, "g", {"data-wire-plane":name});
      return {plane, branches:draw(plane,"g",{class:"wire-branches","pointer-events":"none"})};
    });
    const control = this.wirePlanes[wirePriority("control")].plane;
    const operands = this.wirePlanes[wirePriority("operand")].plane;
    this.controlFlowLayer = draw(control,"g",{class:"flow-layer","aria-hidden":"true"});
    this.routeMarks = [];
    this.linkEls.clear();
    this.hover = null;
    this.hoverWires = new Set();
    this.hoverActive = false;
    this.expanded = new Set();
    this.fieldPanels = new Set();
    this.focusedField = null;
    this.routedField = null;
    this.fanoutOpen = false;
    this.splitControlBus = false;
    this.fanoutKey = null;
    this.fanoutLayer = draw(operands, "g", {class:"operand-tree reference-bundle layer-operand"});
    this.classLayer = draw(control, "g", {class:"class-tree reference-bundle layer-control"});
    this.auditLayers = this.wirePlanes.map(({plane})=>draw(plane,"g",{class:"audit-tree"}));
    this.classLabels = new Map();
    this.fanoutParts = [];
    this.operandTrunks = new Map();
    this.operandBranches = new Map();
    for (const e of [...this.model.bundles, ...this.model.links, ...this.model.lanes]) {
      const g = draw(this.wirePlanes[wirePriority(e.layer)].plane, "g", { class: "edge reference-bundle layer-" + e.layer, "data-link": e.id });
      if (e.classNet) g.classList.add("class-logical");
      if (this.model.fanoutBundles.includes(e.id)) g.classList.add("operand-bundle");
      const key = (e.bundle ? "signal:" : "bundle:") + e.id;
      g.dataset.editRoute = key;
      const halo = draw(g, "path", { class: "wire-halo" });
      const hit = draw(g, "path", { class: "hit" });
      if (e.hitWidth) hit.style.strokeWidth = e.hitWidth;
      const line = draw(g, "path", { class: "line", "marker-end": `url(#tip-${e.layer})` });
      line.style.setProperty("--overview-tip", `url(#overview-tip-${e.layer})`);
      if (e.bidirectional) line.setAttribute("marker-start", `url(#tip-${e.layer})`);
      g.addEventListener("pointerenter", ev => this.hoverWireAt(e,ev));
      g.addEventListener("pointermove", ev => { this.hoverWireAt(e,ev); this.moveTip(ev); });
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
      const auxiliaryOnly = this.auxiliaryNodes.has(e.from) || this.auxiliaryNodes.has(e.to);
      if (e.bundle || e.internal || ((e.secondary || auxiliaryOnly) && !$("viaToggle").checked) ||
          (e.system && !$("systemWiresToggle").checked)) g.style.display = "none";
      if (this.roundedWires && (e.secondary || auxiliaryOnly || e.system)) g.classList.add("mc-service-wire");
      this.linkEls.set(e.id, { e, g, line, hit, halo, auxiliaryOnly });
    }
    for (const entry of this.linkEls.values()) {
      entry.family = [];
      for (let e = entry.e; e; e = this.linkEls.get(e.bundle)?.e) entry.family.push(e.id);
      if (entry.e.classNet) entry.family.push("net:" + entry.e.classNet);
    }
  }

  hoverWireAt(edge,event) {
    if (this.dragged || this.wireEditor?.cancelDrag) return;
    // Folded point-to-point paths can share ink up to a tap. SVG hit testing
    // returns just the top path there, even with several receivers downstream.
    const runs = this.sharedHoverRuns?.get(edge.id);
    let owners;
    if (runs) {
      const bounds = this.svgRect(), camera = this.view;
      const x = (event.clientX-bounds.left-camera.x)/camera.k, y = (event.clientY-bounds.top-camera.y)/camera.k;
      owners = runs.find(({points:[a,b]}) => a.y === b.y
        ? Math.abs(y-a.y)<=6 && x>=Math.min(a.x,b.x) && x<=Math.max(a.x,b.x)
        : Math.abs(x-a.x)<=6 && y>=Math.min(a.y,b.y) && y<=Math.max(a.y,b.y))?.owners;
    }
    const kind = owners ? "paths" : "link", id = owners ?? edge.id;
    if (this.hover?.kind === kind && this.hover.id === id) return;
    this.hoverConnections(kind,id);
    if (this.readerWires?.canSample) this.readerWires.tip(event, owners ? owners.map(key=>this.linkEls.get(key).e) : [edge], owners && (edge.sinkChannel || edge.fanout?.net));
    else if (owners) this.hideTip();
    else this.scheduleLinkTip(event,edge);
  }

  hoverConnections(kind, id) {
    if (kind && (this.panning || this.dragged || this.wireEditor?.cancelDrag)) return;
    this.hover = kind ? {kind,id} : null;
    this.refreshHover();
  }

  refreshHover() {
    const {kind,id} = this.hover ?? {};
    const body = key => {
      const owner = this.model.canvasId(key);
      return this.logicBlocks?.byMember.get(owner)?.id ?? owner;
    };
    const nodes = new Set(), wires = new Set(), requested = new Set(), ancestors = new Set();
    const hoveredNode = kind === "node" ? body(id) : null;
    if (hoveredNode) nodes.add(hoveredNode);
    if (kind === "link" || kind === "bundle" || kind === "paths") {
      for (const key of kind === "paths" ? id : [id]) {
        const entry = this.linkEls.get(key);
        if (!entry || this.wireHidden(key)) continue;
        requested.add(key);
        for (const parent of entry.family) ancestors.add(parent);
        const carrier = this.pairWires?.conductor(entry);
        if (carrier) ancestors.add(carrier.e.id);
      }
    }
    if (kind) for (const {e,g,family} of this.linkEls.values()) {
      if (g.style.display === "none" || this.expanded.has(e.id)) continue;
      const from = body(e.start.owner), to = body(e.end.owner);
      const related = kind === "node" ? from === hoveredNode || to === hoveredNode
        : kind === "pair" ? this.pairWires?.byWire.get(e.id)?.id === id
        : kind === "net" ? e.classNet === id
        : ancestors.has(e.id) || family.some(key=>requested.has(key));
      if (related) {
        wires.add(e.id);
        nodes.add(from);
        nodes.add(to);
      }
    }
    const active = nodes.size > 0;
    const mark = (el,focused) => {
      el.classList.toggle("hover-focus",focused);
      el.classList.toggle("hover-dim",active && !focused);
    };
    for (const [key,{g}] of this.linkEls) mark(g,wires.has(key));
    for (const [key,{g}] of this.nodeEls) mark(g,nodes.has(key));
    for (const block of this.logicBlocks?.blocks ?? []) mark(block.g,block.closed && nodes.has(block.id));
    this.hoverWires = wires;
    this.hoverVisible = this.gapKey;
    this.hoverBoxes = this.visibleNodeBoxes;
    this.hoverActive = active;
    this.styleHoverCaptions();
    this.styleFanouts();
    this.dataflow?.syncSharedInk?.();
    this.workbench?.setHoverFocus(active ? nodes : null);
  }

  styleHoverCaptions() {
    for (const [key,group] of this.captions ?? []) {
      const focused = this.captionOwners?.get(key)?.some(id=>this.hoverWires.has(id)) ?? false;
      group.classList.toggle("hover-focus",focused);
      group.classList.toggle("hover-dim",this.hoverActive && !focused);
    }
  }

  placeTip(point) {
    super.placeTip(point);
    this.readerWires?.avoidProbe(point);
  }

  hideTip() {
    if (this.readerWires) this.readerWires.hover = null;
    super.hideTip();
    this.tooltip?.removeAttribute("data-token");
  }

  showLinkTip(ev, e) {
    if (this.readerWires?.canSample) return this.readerWires.tip(ev,[e]);
    if (this.wireEditor?.enabled) return;
    const host = this.tooltip,
      model = this.model;
    host.replaceChildren();
    addText(
      host,
      "div",
      model.nodeById.get(e.start.owner).label + (e.bidirectional ? " ↔ " : " → ") + model.nodeById.get(e.end.owner).label
    ).className = "tip-title";
    addText(host, "div", (this.logic?.labels?.[e.id] ?? e.label) + " · " + this.session.architecture.layers[e.layer]).className = "tip-dir";
    if (e.detail) addText(host, "div", this.logic?.labels?.[e.id] ? this.logic.reads : e.detail).className = "tip-detail";
    const pair = this.linkEls.get(e.id).g.hasAttribute("data-pair-wire") && this.pairWires.byWire.get(e.id);
    if (pair) {
      host.querySelector(".tip-title").textContent = pair.from.label + (pair.bidirectional ? " ↔ " : " → ") + pair.to.label;
      host.querySelector(".tip-dir").textContent = pair.label;
      host.querySelector(".tip-detail")?.remove();
    }
    const pins = pair ? [...new Set(pair.entries.flatMap(({e})=>this.session.pins(e,this.logic)))] : this.session.pins(e,this.logic);
    const rows = this.session.player?.program?.values(pins, this.session.player.k) ?? [];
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
    if (this.readerWires?.reading) {
      const label = this.model.railLabels[net]?.name ?? net;
      return this.readerWires.group(label,fields,ev=>this.probes.shared("rail:"+net,label,fields,kind,target,ev),event);
    }
    this.select(kind, target, probe);
    if (probe) this.probes.shared("rail:" + net, this.model.railLabels[net]?.name ?? net, fields, kind, target, event);
  }

  activateWire(edge, event, deferred=false) {
    this.hideTip();
    if (!deferred && this.corridor?.pick(edge,event,()=>this.activateWire(edge,event,true))) return;
    if (this.wireEditor?.enabled) return this.wireEditor.select(this.linkEls.get(edge.id).g.dataset.editRoute);
    const probe = !this.session.timing?.active && !this.wireEditor?.enabled;
    if (probe && event?.detail > 0 && (edge.sinkChannel || this.readerWires?.reading) && this.hover?.kind === "paths" && this.hover.id.includes(edge.id)) {
      const owners = this.hover.id.map(id=>this.linkEls.get(id));
      const ids = new Set(owners.flatMap(entry=>entry.g.hasAttribute("data-pair-wire")
        ? this.pairWires.byWire.get(entry.e.id).entries.map(member=>member.e.id) : [entry.e.id]));
      const edges = [...ids].filter(id=>!this.wireHidden(id)).map(id=>this.linkEls.get(id).e);
      const sink = this.model.canvasId(edge.to);
      if (this.readerWires?.reading) {
        const label=edge.sinkChannel || edge.fanout?.net || edges.map(e=>e.label).join(" / ");
        return this.readerWires.group(label,edges,ev=>edge.sinkChannel
          ? this.probes.auditBus({label,sink},edges,ev)
          : this.probes.shared("shared:"+edges.map(e=>e.id).join("+"),label,edges,"link",edge.id,ev),event);
      }
      this.select("node",sink,true);
      this.probes.auditBus({label:edge.sinkChannel,sink},edges,event);
      return;
    }
    const pair = this.pairWires?.byWire.get(edge.id);
    if (probe && pair && this.linkEls.get(edge.id).g.hasAttribute("data-pair-wire")) {
      if (this.readerWires?.reading) return this.readerWires.select("pair",pair.id,event);
      this.select("pair",pair.id,true);
      this.probes.pair(pair,event);
      return;
    }
    if (this.readerWires?.reading) return this.readerWires.select(edge.members ? "bundle" : "link",edge.id,event);
    if (edge.members) this.toggleBundle(edge.id, probe);
    else this.select("link", edge.id, probe);
    if (probe) this.probes.wire(edge, event);
  }

  get canvasSelection() {
    // Reading a step supplies inspector context without narrowing concurrent dataflow.
    return this.stepReading ? null : this.selected;
  }

  select(kind, id, probe = false, reading = null) {
    this.corridor?.beforeSelect(kind,id);
    const previousRoom = !this.corridor?.open && this.isFitView() && !this.session.timing?.active ? this.fitRoom() : null;
    if (Boolean(reading) !== Boolean(this.stepReading)) this.dataflow?.invalidate();
    this.stepReading = reading;
    const edge = (kind === "link" || kind === "bundle") && this.linkEls.get(id)?.e;
    this.usingProbe = probe && !edge?.internal && !this.readerWires?.reading;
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
    if (kind === "bundle" && !edge.internal) this.prepareFieldPanel(edge);
    if (parent && !edge.internal) this.setBundleOpen(parent, true, edge);
    const previousNode = this.selected?.kind === "node" ? this.selected.id : null;
    super.select(kind, id);
    if (previousRoom) {
      const room = this.fitRoom();
      if (previousRoom.width !== room.width || previousRoom.height !== room.height) this.fit();
    }
    if (this.session.architecture.id === "multi-cycle" && previousNode !== (kind === "node" ? id : null))
      this.sampledInternals();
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

  showControlBus() {
    return !!this.model.controlBus && !this.splitControlBus &&
      !this.logic && !(this.session.timing?.active && !this.session.timing.profile.timingDecision);
  }

  routeLinks() {
    this.gapKey = null;
    this.routedField = this.focusedField;
    this.fanoutOpen = this.model.fanoutBundles.some(id => this.expanded.has(id));
    this.compactControl = this.showControlBus();
    this.fanoutKey = null;
    this.showAuxiliaryNodes = $("viaToggle").checked;
    const boxes = this.model.nodes.filter(n=>!n.representedBy && (!n.auxiliaryOnly || this.showAuxiliaryNodes)).map(n=>({ ...n, ...this.layout[n.id] }));
    this.visibleNodeBoxes = boxes;
    this.logicBlocks?.sync(boxes);
    for (const id of this.auxiliaryNodes) {
      this.nodeEls.get(id).g.style.display = this.showAuxiliaryNodes && !this.logicBlocks?.byMember.has(id) ? "" : "none";
    }
    const anchor = (p) => ({ ...p, x: this.layout[p.owner].x + p.dx, y: this.layout[p.owner].y + p.dy });
    for (const entry of this.linkEls.values()) {
      const { e } = entry,
        key = entry.g.dataset.editRoute;
      if (e.internal) {
        entry.points = [];
        entry.g.style.display = "none";
        continue;
      }
      const fanout = this.fanoutOpen && e.fanout;
      const control = this.compactControl && e.controlBus;
      const geometry = control || fanout || e;
      let storeKey = control ? "visible-bundle:" + control.routeId : key;
      const parentEntry = e === this.focusedField ? this.linkEls.get(e.bundle) : null;
      const projection = parentEntry && this.editRoutes.get(parentEntry.g.dataset.editRoute);
      const projectedEnds = projection && (e.reverse ? [...projection.ends].reverse() : projection.ends);
      const ends = [geometry.start, geometry.end].map((p, i) => {
        const editKey = control ? "visible-anchor:" + (i ? control.routeId : control.sourceId) + ":" + i
          : "anchor:" + (i === 0 ? (e.sharedAnchor ?? e.id) : e.id) + ":" + i,
          base = anchor(p);
        const saved = savedPort(this.layout, editKey, this.geometries.get(p.owner), this.layout[p.owner]);
        const moved = saved && this.model.canvasId(saved.owner) === p.owner ? {...saved,owner:p.owner} : null;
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
      const saved = this.layout.wiring?.routes[storeKey];
      if (saved)
        route = manualRoute(saved, ...ends.map((p) => ({ ...p, x: p.x + p.insetX, y: p.y + p.insetY })), boxes);
      entry.spine = route.points;
      entry.points = [
        { x: a.x + a.insetX, y: a.y + a.insetY },
        ...route.points,
        { x: b.x + b.insetX, y: b.y + b.insetY }
      ];
      if (saved || (projection && atReference)) entry.points = route.points;
      this.logicBlocks?.project(entry, ends);
      let points = simplify(entry.points);
      if (e.alignDirectPorts && !route.blocked) {
        points = this.alignDirectPorts(points, ends, boxes);
        entry.spine = entry.points = points;
      }
      let visibleEnds = ends.map((p,i) => ({...p, ...(i ? points.at(-1) : points[0])}));
      const blocks = this.logicBlocks;
      if (!entry.blockInternal && (blocks?.byMember.has(e.from) || blocks?.byMember.has(e.to))) {
        // Keep detail-mode edits on their member pins. A visible-shell edit is
        // applied after projection and follows the outline if the assembly moves.
        storeKey = "visible-" + key;
        const base = visibleEnds.map((p,i) => blocks.visibleEnd(i ? e.to : e.from, p));
        visibleEnds = base.map((p,i) => {
          const editKey = "visible-anchor:" + e.id + ":" + i;
          const moved = savedPort(this.layout, editKey, p.geometry ?? this.geometries.get(p.owner),
            p.position ?? this.layout[p.owner]);
          return {...p, ...(moved?.owner === p.owner ? moved : {}), editKey};
        });
        const manual = this.layout.wiring?.routes[storeKey];
        const matches = manual && manual.startOwner === base[0].owner && manual.endOwner === base[1].owner;
        if (matches || visibleEnds.some((p,i) => p.x !== base[i].x || p.y !== base[i].y)) {
          const guide = {points,startSide:base[0].side,endSide:base[1].side};
          route = manualRoute(matches ? manual : guide, ...visibleEnds, blocks.obstacles);
          points = entry.spine = entry.points = route.points;
        }
      }
      this.editRoutes.set(key, {
        key, storeKey,
        label: e.label,
        points,
        link: e.members ? e.id : (e.bundle ?? e.id),
        ends: visibleEnds,
        shown: true
      });
      const d = (this.roundedWires ? roundedPath : pathData)(entry.points);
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
    this.pairWires?.index();
    this.routes = [...this.editRoutes.values()].map((r) => ({
      ...r,
      manual: !!this.layout.wiring?.routes[r.storeKey],
      blocked: this.linkEls.get(r.key.slice(r.key.indexOf(":") + 1))?.g.classList.contains("blocked")
    }));
    this.wireEditor?.render();
    // When installing a view, update() first resolves folded and hidden conductors.
    if (!this.installingView) this.drawFanouts();
    if (this.session.timing?.active && this.session.timing.path) this.session.timing.project();
    this.captionKey = null;
    this.labelWires();
    this.session.explorer?.schedule();
  }

  conductorPath(part) {
    if (!this.roundedWires) return pathData(part.points);
    return roundedPath(part.points,null,(corner,radius)=>{
      for (const id of part.owners) {
        if (!this.busRadii.has(id)) this.busRadii.set(id,new Map());
        this.busRadii.get(id).set(corner,radius);
      }
    });
  }

  drawReceiverBus(bus, entries, parent) {
    const first = entries[0].e;
    const audit = !!first.auditBus;
    const key = first.auditBus ?? bus.source;
    const {segments,junctions} = fanoutSegments(entries, () => "bus:"+key,this.roundedWires);
    for (const part of segments) {
      const fields = part.owners.map(id=>this.linkEls.get(id).e);
      const receivers = [...new Set(fields.map(e=>e.end.owner))];
      const receiver = receivers.length===1 ? receivers[0] : "";
      const target = receiver || bus.source;
      const title = bus.label+" → "+receivers.map(id=>this.model.nodeById.get(id).label).join(", ");
      const el = draw(parent,"g",{class:"edge "+(audit ? "audit-run" : "control-bus-run"), "data-receiver":receiver,
        "data-edit-route":this.linkEls.get(fields[0].id).g.dataset.editRoute,role:"button","aria-label":title});
      const {path,halo} = drawConductor(el,this.conductorPath(part));
      const end = this.linkEls.get(fields[0].id).points.at(-1);
      const terminal = !!receiver && part.points.some(p=>p.x===end.x && p.y===end.y);
      const [a,b] = part.points;
      const length = Math.hypot(a.x-b.x,a.y-b.y);
      const previous = this.busCaptions.get(key);
      if ((!audit || fields.length>1) && (!previous || fields.length>previous.fields.length ||
          (fields.length===previous.fields.length && length>previous.length)))
        this.busCaptions.set(key,{bus,part,fields,length,target:bus.source,label:bus.label});
      if (terminal) {
        el.dataset.terminal = "true";
        const label = bus.branchLabels?.[receiver] ?? (audit ? fields[0].label : null);
        if (label) this.busCaptions.set(audit ? key+":"+receiver : receiver,{bus,part,fields,length,target,label});
      }
      const signals = [...new Set(fields.map(e=>e.classNet ?? e.label))];
      draw(el,"title",{},title+" · "+signals.join(", "));
      el.addEventListener("pointerenter",ev=>{
        this.hoverConnections("paths",part.owners);
        if (this.readerWires?.canSample) this.readerWires.tip(ev,fields,title);
      });
      el.addEventListener("pointermove",ev=>this.moveTip(ev));
      el.addEventListener("pointerleave",()=>{this.hoverConnections(null);this.hideTip();});
      const open = ev => this.wireEditor?.enabled ? this.wireEditor.select(el.dataset.editRoute) : this.openReceiverBus(bus,fields,ev);
      el.addEventListener("click",ev=>{ev.stopPropagation(); open(ev);});
      el.addEventListener("keydown",ev=>keyboardActivate(ev,()=>open(ev)));
      if (terminal || fields.length===entries.length) el.setAttribute("tabindex","0");
      this.fanoutParts.push({...part,el,path,halo,layer:first.layer});
    }
    for (const {x,y,owners} of junctions) {
      const signals = new Set([...owners].map(id=>{
        const edge = this.linkEls.get(id).e;
        return edge.classNet ?? edge.branchSignals.join("|");
      }));
      const kind = signals.size===1 && !signals.has("") ? "junction" : "breakout";
      const el = drawWireTap(parent,kind,x,y);
      el.setAttribute("class",audit ? "audit-tap" : "class-tap");
      el.dataset.branch = kind;
      this.fanoutParts.push({el,x,y,owners:[...owners]});
    }
  }

  openReceiverBus(bus, fields, event) {
    if (this.readerWires?.reading && (!fields[0].auditBus || fields.length>1)) {
      const label=bus.branchLabels?.[fields[0].end.owner] && fields.every(e=>e.end.owner===fields[0].end.owner)
        ? bus.branchLabels[fields[0].end.owner] : bus.label;
      const probe=ev=>fields[0].auditBus ? this.probes.auditBus(bus,fields,ev) : this.probes.controlBus(bus,fields,ev);
      const select=()=>this.readerWires.group(label,fields,probe,event);
      if (this.corridor?.available && fields.length>1 && fields.every(e=>e.end.owner===fields[0].end.owner)) {
        const ids=new Set(fields.map(e=>e.id)), key=label+":"+[...ids].sort().join("+");
        this.readerWires.groups.set(key,{label,edges:fields,ids,open:probe});
        if (this.corridor.pickSpec(this.corridor.describe("wireGroup",key),event,select)) return;
      }
      return select();
    }
    if (!fields[0].auditBus) return this.probes.controlBus(bus,fields,event);
    if (fields.length===1) return this.activateWire(fields[0],event);
    this.select("node",bus.source,true);
    this.probes.auditBus(bus,fields,event);
  }

  drawFanouts() {
    const audit = $("viaToggle").checked && !this.logic && !(this.session.timing?.active && !this.session.timing.profile.timingDecision);
    const entries = [...this.linkEls.values()].filter(({ e, g }) =>
      (e.classNet || (this.fanoutOpen && e.fanout) || (audit && e.auditBus && !this.expanded.has(e.id))) && g.style.display !== "none");
    const key = entries.map(entry => entry.e.id).join("|");
    if (key !== this.fanoutKey) {
      this.fanoutKey = key;
      this.fanoutParts = [];
      this.gapKey = null;
      this.fanoutLayer.replaceChildren();
      this.classLayer.replaceChildren();
      for (const layer of this.auditLayers) layer.replaceChildren();
      this.classLabels.clear();
      for (const { e, g } of this.linkEls.values()) {
        g.classList.toggle("operand-logical", !!(this.fanoutOpen && e.fanout));
        if (e.auditBus) g.classList.toggle("audit-logical",audit && !this.expanded.has(e.id));
      }
      this.busCaptions = new Map();
      if (this.roundedWires) this.busRadii = new Map();
      const compact = this.compactControl ? entries.filter(({e})=>e.controlBus) : [];
      if (compact.length) this.drawReceiverBus(this.model.controlBus,compact,this.classLayer);
      const groups = new Map();
      for (const entry of entries) if (entry.e.auditBus) {
        if (!groups.has(entry.e.auditBus)) groups.set(entry.e.auditBus,[]);
        groups.get(entry.e.auditBus).push(entry);
      }
      for (const [label,group] of groups) {
        const {from,layer} = group[0].e;
        const parent = draw(this.auditLayers[wirePriority(layer)],"g",{class:"reference-bundle layer-"+layer,"data-audit-bus":label});
        this.drawReceiverBus({source:from,label},group,parent);
      }
      const { segments, junctions } = fanoutSegments(entries.filter(({e})=>!e.auditBus && !(this.compactControl && e.controlBus)),undefined,this.roundedWires);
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
        const {halo,path} = drawConductor(group,this.conductorPath(part));
        group.dataset.editRoute = this.linkEls.get(fields[0].id).g.dataset.editRoute;
        const kind = shared ? (classNet ? "net" : "node") : "link";
        const target = shared ? (classNet || fields[0].from) : fields[0].id;
        const names = [...new Set(fields.map(e => this.model.nodeById.get(e.to).label))].join(", ");
        const label = shared ? (this.model.railLabels[part.net]?.name ?? part.net) : (fields[0].fanout?.net ?? part.net);
        draw(group, "title", {}, label + " → " + names);
        group.addEventListener("pointerenter", ev => {
          this.hoverConnections(shared ? "paths" : "link",shared ? part.owners : target);
          if (this.readerWires?.canSample) this.readerWires.tip(ev,fields,label);
          else if (!shared) this.scheduleLinkTip(ev, fields[0]);
        });
        group.addEventListener("pointerleave", () => { this.hoverConnections(null); this.hideTip(); });
        group.addEventListener("click", ev => {
          ev.stopPropagation();
          if (!shared) this.activateWire(fields[0], ev);
          else this.probeTrunk(part.net, fields, kind, target, ev);
        });
        this.fanoutParts.push({ el:group, owners:part.owners, path, halo, points:part.points, net:part.net, layer:fields[0].layer });
      }
      for (const { x, y, owners, net } of junctions) {
        const classNet = this.classLabels.has(net);
        const breakout = !classNet && new Set([...owners].map(id => this.linkEls.get(id).e.fanout.net)).size > 1;
        const layer = classNet ? this.classLayer : this.fanoutLayer;
        const kind = breakout ? "breakout" : "junction";
        const el = drawWireTap(layer,kind,x,y);
        el.setAttribute("class",classNet ? "class-tap" : "operand-tap");
        el.dataset.branch = kind;
        if (classNet) el.dataset.classNet = net;
        this.fanoutParts.push({ el, x,y,owners:[...owners] });
      }
    }
    this.markCrossings();
    this.styleFanouts();
  }

  visibleBranchSignals(edge) {
    if (!edge.members) return edge.branchSignals;
    const allowed = this.logic?.pins?.[edge.id];
    const drivers = edge.members.flatMap(id => {
      const field = this.linkEls.get(id).e;
      if (field.reverse || this.wireHidden(id) || (allowed && !allowed.includes(field.label))) return [];
      return this.visibleBranchSignals(field);
    });
    return [...new Set(drivers)];
  }

  markCrossings() {
    const visible = [...this.linkEls.values()].filter(({e,g,points}) => points && g.style.display !== "none" && !this.expanded.has(e.id));
    const key = [this.logic?.id, ...this.hiddenWires, ...visible.map(({e}) => e.id)].join("|");
    if (this.gapKey === key) return;
    this.gapKey = key;
    this.dataflow?.invalidate();
    for (const path of this.clippedConductors) path.removeAttribute("clip-path");
    this.clippedConductors = [];
    this.gapDefs.replaceChildren();
    const wires = visible.filter(({e,g}) => !e.classNet && !g.matches(".operand-logical,.audit-logical"))
      .map(({e,line,halo,points}) => {
        if (e.members && (this.hiddenWires.size || this.logic?.pins))
          e = {...e, branchSignals:this.visibleBranchSignals(e)};
        return {e, path:line, halo, points:simplify(points), net:e.id, layer:e.layer};
      });
    wires.push(...this.fanoutParts.filter(part => part.path));
    // A result channel collects independent drivers at one sink. Inspect it
    // from the sink for shared geometry only. RTL directions stay on the edges.
    const branchGeometry = wires.map(w => w.e?.sinkChannel ? {...w, points:[...w.points].reverse(),
      e:{...w.e,from:this.model.canvasId(w.e.to),branchSignals:[],routeChannel:w.e.sinkChannel}} : w);
    const branches = routeBranches(branchGeometry);
    if (this.roundedWires) {
      const fixed = new Map([...this.busRadii].map(([id,radii])=>[id,new Map(radii)]));
      for (const tap of [...branches, ...this.fanoutParts.filter(part=>!part.path)]) {
        for (const id of tap.owners) {
          if (!fixed.has(id)) fixed.set(id,new Map());
          fixed.get(id).set(tap.x+" "+tap.y,0);
        }
      }
      for (const entry of visible) {
        const d=roundedPath(entry.points,fixed.get(entry.e.id));
        for (const p of [entry.line,entry.hit,entry.halo])
          if (p.getAttribute("d")!==d) p.setAttribute("d",d);
      }
    }
    this.sharedHoverRuns = new Map();
    const branching = new Set(branches.flatMap(mark=>[...mark.owners]));
    const grouped = branchGeometry.filter(wire=>wire.e && branching.has(wire.e.id));
    const starts = new Map(grouped.map(({e,points:[p]})=>[e.id,[e.from,p.x,p.y].join("|")]));
    for (const part of fanoutSegments(grouped,e=>starts.get(e.id)).segments) {
      if (part.owners.length < 2) continue;
      for (const id of part.owners) {
        if (!this.sharedHoverRuns.has(id)) this.sharedHoverRuns.set(id,[]);
        this.sharedHoverRuns.get(id).push(part);
      }
    }
    for (const {branches} of this.wirePlanes) branches.replaceChildren();
    this.routeMarks = branches.map(({x,y,kind,owners,layer,signals}) => {
      const el = draw(this.wirePlanes[wirePriority(layer)].branches,"g",{class:"edge reference-bundle layer-"+layer,"data-branch":kind});
      drawWireTap(el,kind,x,y);
      draw(el,"title",{},kind === "junction" ? [...signals].join(" · ") : "Separate signals in a shared routing channel");
      return {el,owners:[...owners]};
    });
    const gaps = crossingGaps(wires, branches);
    if (this.crossingPaper) {
      const strokes=new Set();
      for (const cuts of gaps.values()) for (const cut of cuts) {
        const {x,y,axis}=cut;
        strokes.add(axis==="y" ? `M${x-5} ${y}h10` : `M${x} ${y-5}v10`);
      }
      this.crossingPaper.setAttribute("d",[...strokes].join(" "));
    }
    const ownerCuts = new Map();
    for (const [part,cuts] of gaps) {
      for (const id of part.owners ?? []) {
        if (!ownerCuts.has(id)) ownerCuts.set(id,[]);
        ownerCuts.get(id).push(...cuts);
      }
    }
    // The animation follows the full logical receiver route, including the
    // cuts applied to its separately drawn physical trunk and branch.
    for (const [id,cuts] of ownerCuts) {
      const {line,halo,points} = this.linkEls.get(id);
      gaps.set({path:line,halo,points},cuts);
    }
    for (const [wire, cuts] of gaps) {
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
    for (const {el, owners} of [...(this.fanoutParts ?? []), ...(this.routeMarks ?? [])]) {
      const classes = owners.map(id => this.linkEls.get(id).g.classList);
      const hovered = owners.some(id=>this.hoverWires.has(id));
      el.classList.toggle("hover-focus",hovered);
      el.classList.toggle("hover-dim",this.hoverActive && !hovered);
      el.classList.toggle("cycle-active", classes.some(c => c.contains("cycle-active")));
      el.classList.toggle("cycle-wait", classes.some(c => c.contains("cycle-wait")));
      el.classList.toggle("muted", classes.every(c => c.contains("muted") || c.contains("hover-dim")));
      el.classList.toggle("focus", classes.some(c => c.contains("selected") || c.contains("hover-focus")));
      if (el.hasAttribute("data-class-net") || el.hasAttribute("data-branch") || el.hasAttribute("data-receiver")) {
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
    if (this.installingView) return;
    clearTimeout(this.captionTimer);
    const zoom = this.captionZoom = this.view.k;
    const level = this.captionDetail = this.captionLevel(zoom);
    const showSignals = level === 2, showBuses = level >= 1;
    const font = Math.min(34, 10.5 / zoom);
    const sel = this.canvasSelection;
    const trace = this.session.player?.program?.trace;
    const wires = [];
    for (const { e, g, points } of this.linkEls.values()) {
      if (e.classNet || g.classList.contains("audit-logical") || !points || g.style.display === "none" || this.expanded.has(e.id)) continue;
      const focused = !!sel && (sel.kind === "node"
        ? e.start.owner === this.model.canvasId(sel.id) || e.end.owner === this.model.canvasId(sel.id)
        : g.classList.contains("selected"));
      const picked = focused && (sel.kind === "link" || sel.kind === "bundle");
      if (!showSignals && !picked && !(showBuses && (focused || e.bidirectional || g.hasAttribute("data-pair-wire") || this.model.bundles.includes(e)))) continue;
      const net = this.fanoutOpen && e.fanout;
      // Name the shared source once. Sink names belong to the individual tap,
      // and become visible on closer inspection or when a receiver is picked.
      const railName = net?.group;
      const onTrunk = net && this.operandTrunks?.has(railName);
      if (onTrunk && !showSignals && !(focused && sel.id !== e.from)) continue;
      const branch = net && this.operandBranches?.get(e.id);
      if (net && !branch) continue;
      const route = branch?.points ?? simplify(points);
      const pair = g.hasAttribute("data-pair-wire") && this.pairWires.byWire.get(e.id);
      const name = (pair && pair.label) || this.logic?.labels?.[e.id] || (net ? (!onTrunk && net.pin !== net.net ? net.net + " → " + net.pin : net.pin) : e.label);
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
    for (const [id,busCaption] of this.busCaptions ?? []) {
      const {bus,label,part,fields,target} = busCaption;
      const selected = !!sel && (sel.id===target || fields.some(e=>e.id===sel.id || e.classNet===sel.id));
      if (!showSignals && !(showBuses && target===bus.source) && !selected) continue;
      wires.push({key:"bus:"+id,e:fields[0],busCaption,label,points:part.points,selected,
        width:label.length*font*.61+7,height:font+2});
    }
    const stages = $("stageToggle").checked;
    const obstacle = this.dataflow?.captionObstacle?.();
    const obstacleKey = obstacle && [obstacle.x,obstacle.y,obstacle.w,obstacle.h].join(",");
    const key = [font, sel?.kind, sel?.id, stages, obstacleKey, ...wires.map(w => w.key)].join("|");
    if (this.captionKey === key && this.captionTrace === trace) return;
    this.captionKey = key;
    this.captionTrace = trace;
    const boxes = (this.logicBlocks?.obstacles ?? this.visibleNodeBoxes).slice();
    if (stages) boxes.push(...(this.headingBoxes ?? []));
    const extent = [...boxes, ...this.model.regions];
    const bounds = {
      left: Math.min(...extent.map(b => b.x)) - 6,
      right: Math.max(...extent.map(b => b.x + b.w)) + 6,
      top: Math.min(...extent.map(b => b.y)) - 24,
      bottom: Math.max(...extent.map(b => b.y + b.h)) + 24
    };
    if (obstacle) boxes.push(obstacle);
    const options = {bounds, shortCallouts:true};
    const positions = this.dataflow?.placeBranchLabels?.(wires, boxes, options, font) ?? placeSignalLabels(wires, boxes, options);
    this.captionPositions = positions;
    this.gLabels.replaceChildren();
    this.captions = new Map();
    this.captionOwners = new Map();
    for (const { key, e, label, selected, trunk, classNet, busCaption } of wires) {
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
        if (busCaption) return this.openReceiverBus(busCaption.bus,busCaption.fields,ev);
        const net = classNet || (trunk && key.slice(5));
        const part = classNet ? this.classLabels.get(net) : trunk && this.operandTrunks.get(net);
        if (part) this.probeTrunk(net, part.owners.map(id => this.linkEls.get(id).e),
          classNet ? "net" : "node", classNet || e.from, ev);
        else this.activateWire(e, ev);
      });
      const part = busCaption?.part ?? (classNet ? this.classLabels.get(classNet) : trunk && this.operandTrunks.get(key.slice(5)));
      const owners = part ? part.owners : [e.id];
      this.captionOwners.set(key,owners);
      if (this.corridor?.open && owners.every(id=>this.corridor.ids.has(id))) group.classList.add("corridor-source");
      group.addEventListener("pointerenter", ev => {
        if (part) {
          this.hoverConnections("paths",owners);
          if (this.readerWires?.canSample) this.readerWires.tip(ev,owners.map(id=>this.linkEls.get(id).e),label);
          return;
        }
        if (this.readerWires?.canSample) {
          this.hoverConnections("link",e.id);
          return this.readerWires.tip(ev,[e]);
        }
        this.hoverConnections("link",e.id);
        if (!trunk && !classNet) this.scheduleLinkTip(ev, e);
      });
      group.addEventListener("pointermove", ev => this.moveTip(ev));
      group.addEventListener("pointerleave", () => {
        this.hoverConnections(null);
        this.hideTip();
      });
      this.captions.set(key, group);
    }
    this.dataflow?.syncWireCaptions?.();
    if (this.hover) this.styleHoverCaptions();
  }

  updateReplayFootprint(step) {
    const footprint=step && this.session.player?.replay.inst?.replayFootprint;
    if(!footprint && !this.footprintElements) return;
    const node=id=>this.logicBlocks?.byMember.get(this.model.canvasId(id))?.g ?? this.nodeEls.get(this.model.canvasId(id))?.g;
    const elements=(nodes,links)=>{
      const result=new Set();
      for(const id of nodes) if(id && node(id)) result.add(node(id));
      const owners = new Set();
      for (const id of links) {
        if (!this.linkEls.has(id)) continue;
        for (const path of this.visibleConductors(id)) result.add(path.parentNode);
        if (!this.wireHidden(id)) for (const owner of this.linkEls.get(id)?.family ?? []) owners.add(owner);
      }
      for (const part of this.fanoutParts) {
        if (!part.path && part.owners.some(id => owners.has(id))) result.add(part.el);
      }
      return result;
    };
    const mark=(previous,current,cls)=>{
      for(const el of previous ?? []) if(!current.has(el)) el.classList.remove(cls);
      for(const el of current) if(!previous?.has(el)) el.classList.add(cls);
    };
    const all=footprint ? elements(footprint.nodes,footprint.links) : new Set();
    const current=footprint && step.hasSampledActivity ? elements(step.cursorNodes ?? [...(step.routeNodes ?? []),step.module,step.target,step.router],step.linkIds ?? [step.linkId]) : new Set();
    mark(this.footprintElements,all,"mc-visited");
    mark(this.cursorElements,current,"mc-cursor");
    this.footprintElements=footprint ? all : null;
    this.cursorElements=footprint ? current : null;
    this.svg.classList.toggle("mc-replay-footprint",!!footprint);
  }

  visibleConductors(id) {
    const entry=this.linkEls.get(id);
    if(!entry || this.wireHidden(id)) return [];
    for(const key of entry.family){
      const lane=this.linkEls.get(key);
      if(!lane) continue;
      const physical=this.pairWires?.conductor(lane) ?? lane;
      if(physical.g.style.display==="none") continue;
      const runs=this.fanoutParts.filter(p=>p.path && p.owners.includes(physical.e.id));
      return runs.length ? runs.map(p=>p.path) : [physical.line];
    }
    return (entry.e.members ?? []).flatMap(member=>{
      const child=this.linkEls.get(member);
      return child && child.g.style.display!=="none" ? [child.line] : [];
    });
  }

  wireHidden(id) {
    if (!this.hiddenWires.size) return false;
    const {e, family} = this.linkEls.get(id);
    const pair = this.pairWires?.byWire.get(id);
    return (pair && this.hiddenWires.has("pair:"+pair.id)) || family.some(key => this.hiddenWires.has(key)) ||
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
    if (this.focusedField !== this.routedField || this.fanoutOpen !== this.model.fanoutBundles.some(id => this.expanded.has(id)) ||
        this.compactControl !== this.showControlBus() ||
        (this.auxiliaryNodes.size && this.showAuxiliaryNodes !== $("viaToggle").checked) ||
        (this.logicBlocks && this.logicBlocks.state() !== this.logicBlocks.presentation)) this.routeLinks();
    const step = this.session.timing?.active ? null : this.session.player?.replayStep;
    if (this.dataflow) this.dataflow.replayStepData = step;
    this.svg.classList.toggle("replay-focus-on", !!step);
    const player = this.session.player;
    this.dataflow?.setSamples(player?.program, player?.k ?? 0, player?.replay.inst?.inst);
    const sel = this.canvasSelection;
    this.svg.toggleAttribute("data-node-selection",sel?.kind === "node");
    this.probes?.selectionChanged(sel);
    const wireSelection = sel?.kind === "link" || sel?.kind === "bundle";
    const inspectedNet = sel?.kind === "link" && this.linkEls.get(sel.id)?.e.classNet;
    const visibility = $("wireVisibility").value;
    const logic = !this.session.timing?.active && this.logic;
    const showAux = $("viaToggle").checked, showSystem = $("systemWiresToggle").checked;
    // Cache maintenance can be a real STA hop even with auxiliary wires folded.
    const timing = this.session.timing;
    const pathWires = timing?.active && timing.profile.showPathWires && timing.path
      ? new Set(timing.path.steps.flatMap(step => timing.edges(step))) : null;
    if (this.roundedWires) this.svg.toggleAttribute("data-service-wires",showAux || showSystem);
    const activeOnly = $("quietToggle").checked;
    const frame = !this.session.timing?.active && this.session.player?.program?.frames[this.session.player.k];
    this.svg.classList.toggle("has-cycle-activity", !!frame);
    const activeSignals = this.dataflow?.active ?? frame?.active;
    const waitingSignals = this.dataflow?.waiting ?? frame?.waiting;
    const participating = new Set(), waiting = new Set();
    let pathCount = 0, waitCount = 0;
    const openFamily = this.model.links.find(e => e.classFlag && this.expanded.has(e.id));
    const stateFocus = sel?.kind === "state" ? this.session.architecture.stateFocus?.(this.session) : null;
    const focus = new Set(stateFocus?.nodes);
    const canvasId = this.model.canvasId;
    const selectedNode = sel?.kind === "node" ? canvasId(sel.id) : null;
    if (selectedNode) focus.add(selectedNode);
    const editedRoute = this.editRoutes.get(this.wireEditor?.selection);
    const wasShown = editedRoute?.shown;
    const raise = [], live = [];
    for (const entry of this.linkEls.values()) {
      const {e,g,family,blockInternal,auxiliaryOnly} = entry;
      const fields = logic?.pins?.[e.bundle];
      const localRoute = logic && family.some(key => logic.routes.includes(key)) && (!fields || fields.includes(e.label));
      const selected = (sel?.kind === "wireGroup" && family.some(id=>this.readerWires.groups.get(sel.id)?.ids.has(id))) || (sel?.kind === "pair" && this.pairWires?.byWire.get(e.id)?.id === sel.id) || (wireSelection && family.includes(sel.id)) || (sel?.kind === "net" && e.classNet === sel.id) ||
        (sel?.kind === "logic" && localRoute) || !!stateFocus?.links.some(id => family.includes(id));
      const touchesSelection = selected || (selectedNode && (selectedNode === e.start.owner || selectedNode === e.end.owner));
      const system = e.system;
      const firing = !!frame && this.wireActive(e, activeSignals);
      const held = firing && this.wireActive(e, waitingSignals);
      const filtered = e.internal || blockInternal || (auxiliaryOnly && !showAux) ||
        visibility === "none" ||
        (logic && !localRoute) ||
        (this.focusedField && e.bundle === this.focusedField.bundle && e !== this.focusedField) ||
        (openFamily && e.classFlag && e.id !== openFamily.id) ||
        (visibility === "selection" && !touchesSelection) ||
        this.wireHidden(e.id) ||
        (system && !showSystem) ||
        (e.bundle && !this.expanded.has(e.bundle) && !logic?.routes?.includes(e.id)) ||
        (e.secondary && !showAux && !pathWires?.has(e.id) && !localRoute && (!selected || sel?.kind === "pair") &&
          !(inspectedNet && e.classNet === inspectedNet) && !(visibility === "selection" && touchesSelection));
      const hidden = filtered || (activeOnly && !!frame && !firing);
      entry.pairEligible = !filtered && !this.expanded.has(e.id);
      const visible = !hidden && !this.expanded.has(e.id);
      const replayRoute = visible && firing && !!step?.linkId &&
        (family.includes(step.linkId) || step.linkIds?.some(id => family.includes(id)));
      g.classList.toggle("replay-focus", replayRoute);
      const inspected = replayRoute || touchesSelection;
      g.classList.toggle("touches", inspected && !hidden);
      g.classList.toggle("secondary", e.secondaryContrast ?? (e.secondary || system || secondaryContrastLayers.has(e.layer)));

      const editRoute = this.editRoutes.get(g.dataset.editRoute);
      if (editRoute) editRoute.shown = visible;
      g.style.display = hidden ? "none" : "";
      const drawn = firing && visible;
      g.classList.toggle("cycle-active", drawn);
      g.classList.toggle("cycle-wait", drawn && held);
      if (drawn) { pathCount++; if (held) waitCount++; }
      if (frame && activeSignals?.has(e.id) && (!logic || localRoute) && (visibility !== "selection" || touchesSelection)) {
        participating.add(canvasId(e.from)); participating.add(canvasId(e.to));
        if (waitingSignals?.has(e.id)) { waiting.add(canvasId(e.from)); waiting.add(canvasId(e.to)); }
      }
      if (e.members) {
        const expanded = String(this.expanded.has(e.id));
        if (g.getAttribute("aria-expanded") !== expanded) g.setAttribute("aria-expanded", expanded);
        g.classList.toggle("field-projection", this.focusedField?.bundle === e.id);
      }
      g.classList.toggle("selected", selected);
      g.classList.toggle("muted", Boolean(sel && !inspected));
      if (drawn) live.push(g);
      if (selected && e.internal) focus.add(canvasId(e.from));
      if (inspected && !hidden) {
        if (!drawn) raise.push(g);
        focus.add(e.start.owner);
        focus.add(e.end.owner);
      }
    }
    this.pairWires?.apply(frame && this.dataflow?.foldedFeedback ? {active:activeSignals,waiting:waitingSignals} : null);
    if (this.pairWires && frame) {
      const visible = live.filter(g => g.style.display !== "none");
      // A folded route may become active solely on behalf of a sibling.
      for (const entry of new Set(this.pairWires.carriers.values()))
        if (entry.g.classList.contains("cycle-active") && !visible.includes(entry.g)) visible.push(entry.g);
      live.splice(0,live.length,...visible);
      pathCount = live.length;
      waitCount = live.filter(g=>g.classList.contains("cycle-wait")).length;
    }
    this.session.app?.classList.toggle("atlas-spotlight", (wireSelection || sel?.kind === "pair" || sel?.kind === "node" || sel?.kind === "net") && $("spotlightToggle").checked);
    // Folded operand routes coincide up to their taps. Paint the live
    // branches last so a later idle receiver cannot cover the shared stem.
    const order = [...raise, this.fanoutLayer, this.classLayer, ...this.auditLayers, ...live, this.controlFlowLayer, ...this.wirePlanes.map(p=>p.branches)];
    if (!this.paintOrder || order.length !== this.paintOrder.length || order.some((el,i) => el !== this.paintOrder[i])) {
      for (const {plane} of this.wirePlanes) plane.append(...order.filter(el=>el.parentNode === plane));
      this.paintOrder = order;
    }
    this.drawFanouts();
    if (this.hover && (this.hoverVisible !== this.gapKey || this.hoverBoxes !== this.visibleNodeBoxes))
      this.refreshHover();
    for (const id of frame ? (this.dataflow?.modules ?? frame.modules ?? []) : []) {
      if (!logic && this.nodeEls.has(id) && (visibility !== "selection" || selectedNode === canvasId(id))) participating.add(canvasId(id));
    }
    const replayNodes = step && new Set((step.routeNodes ?? [step.module,step.target]).map(id => canvasId(id)));
    const inspectedNode = this.selected?.kind === "node" ? canvasId(this.selected.id) : null;
    for (const [id, { g }] of this.nodeEls) {
      g.classList.toggle("selected", inspectedNode ? id === inspectedNode : focus.has(id));
      g.classList.toggle("muted", Boolean(sel && !focus.has(id)));
      const replayNode = !!replayNodes?.has(id);
      g.classList.toggle("replay-focus", replayNode);
      g.classList.toggle("cycle-active", participating.has(id));
      g.classList.toggle("cycle-wait", waiting.has(id));
      g.classList.toggle("pipeline-active", participating.has(id) || replayNode);
    }
    this.logicBlocks?.highlight(participating, waiting, focus, step);
    this.updateReplayFootprint(step);
    this.session.architecture.updateNodeDecorations?.(this.session, {frame, pathCount, participating, focus});
    const summary = $("cycleActivity");
    summary.hidden = !frame;
    if (frame) summary.textContent = `Active · ${pathCount} path${pathCount === 1 ? "" : "s"} · ` +
      `${participating.size} module${participating.size === 1 ? "" : "s"}` + (waitCount ? ` · ${waitCount} waiting` : "");
    this.labelWires();
    if (this.wireEditor?.enabled && wasShown !== editedRoute?.shown) this.wireEditor.render();
    this.corridor?.sync();
    this.dataflow?.sync();
    if (step) this.session.player.replay.setScrubEnabled(!!step.animatable && this.dataflow?.sweeps.length > 0,
      this.dataflow?.replayMotionNote?.(step));
  }

  body(id) {
    id = this.model.canvasId(id);
    const { w, h } = this.model.nodeById.get(id);
    return { ...this.layout[id], w, h };
  }

  relayout() {
    super.relayout();
    this.gating?.place();
  }

  enableCameraMotion() {
    this.motionPreference = matchMedia("(prefers-reduced-motion: reduce)");
    const interrupt = event => {
      if (this.cameraTarget && (this.svg.contains(event.target) || event.target.closest(".wire-probe"))) this.settleCamera(this.view);
    };
    const surface = this.svg.parentElement;
    surface.addEventListener("pointerdown",interrupt,true);
    surface.addEventListener("wheel",interrupt,{capture:true,passive:true});
    this.motionPreference.addEventListener("change",event=>{
      if (event.matches && this.cameraTarget) this.settleCamera(this.cameraTarget);
    });
  }

  cancelCameraFrame() {
    if (this.cameraFrame != null) cancelAnimationFrame(this.cameraFrame);
    this.svg.removeAttribute("data-camera-moving");
    this.cameraFrame = null;
    this.cameraTarget = null;
  }

  settleCamera(view) {
    this.cancelCameraFrame();
    super.setCameraView({...view});
  }

  setCameraView(target) {
    if (!this.motionPreference) return super.setCameraView(target);
    const from = {...this.view};
    if (this.motionPreference.matches ||
        (Math.abs(from.k-target.k)<.0001 && Math.hypot(from.x-target.x,from.y-target.y)<.25)) {
      this.settleCamera(target);
      return;
    }
    this.cancelCameraFrame();
    this.cameraTarget = {...target};
    this.svg.setAttribute("data-camera-moving","");
    const start=performance.now();
    const tick=now=>{
      const t=Math.max(0,Math.min(1,(now-start)/260));
      if (t===1) { this.settleCamera(target); return; }
      const mix=1-(1-t)**3;
      this.view={k:from.k+(target.k-from.k)*mix, x:from.x+(target.x-from.x)*mix, y:from.y+(target.y-from.y)*mix};
      // Ink and packet layers share this transform. Resolve label collisions
      // and detail levels once at rest instead of rebuilding them every frame.
      super.applyView();
      this.probes?.viewChanged();
      this.gating?.place();
      this.session.explorer?.schedule();
      $("zoomReadout").textContent=Math.round(this.view.k*100)+"%";
      this.cameraFrame=requestAnimationFrame(tick);
    };
    this.cameraFrame=requestAnimationFrame(tick);
  }

  applyView() {
    if (this.cameraTarget) this.cancelCameraFrame();
    super.applyView();
    this.gating?.place();
    this.probes?.viewChanged();
    this.session.explorer?.schedule();
    this.workbench?.viewChanged();
    const zoom = this.view.k;
    if (this.lastViewZoom !== zoom) {
      this.lastViewZoom = zoom;
      if (this.session.architecture.mountCycleActivity) {
        this.svg.style.setProperty("--overview-name-size", Math.min(36, Math.max(19,11/zoom))+"px");
        this.session.architecture.scaleOverview?.(this);
      }
      this.svg.classList.toggle("compact-symbols", Math.round(zoom * 100) < 80);
      if (this.editRoutes) {
        // Captions travel with the SVG. During a continuous zoom, keep their
        // anchors and solve once at rest, or immediately at a detail boundary.
        clearTimeout(this.captionTimer);
        const ratio = zoom / this.captionZoom;
        if (this.captionLevel(zoom) !== this.captionDetail || ratio < 1/1.7 || ratio > 1.7) this.labelWires();
        else if (zoom !== this.captionZoom) this.captionTimer = setTimeout(() => {
          this.labelWires();
          this.dataflow?.placeWireCaptions?.();
        }, 100);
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

  isFitView() {
    return this.lastFitView && ["k","x","y"].every(key=>Math.abs(this.lastFitView[key]-(this.cameraTarget ?? this.view)[key])<.0001);
  }

  fit() {
    // Captions are sized for the current zoom. Fitting their previous size
    // would give a different camera on reload or the second press of Fit.
    const layers = [this.gNodes, this.gEdges];
    const timing=this.session.timing;
    const sta=timing?.active && timing.profile.timingDecision;
    if(sta) layers.push(timing.badges);
    if ($("stageToggle").checked) layers.push(this.gStages);
    const rects = layers.map(g => g.getBBox()).filter(b => b.width || b.height);
    if (!rects.length) return;
    const x = Math.min(...rects.map(b => b.x)) - 6;
    const y = Math.min(...rects.map(b => b.y)) - 24;
    const width = Math.max(...rects.map(b => b.x + b.width)) + 6 - x;
    const height = Math.max(...rects.map(b => b.y + b.height)) + 24 - y;
    const r = this.svg.getBoundingClientRect();
    // Keep the fitted labels clear of the camera controls and bottom status chip.
    const architecture = this.session.architecture;
    const [top, bottom] = r.height > 380 ? architecture.overviewInsets ?? [94,76] : architecture.compactOverviewInsets ?? [40,44];
    const room = this.fitRoom(r);
    const availableHeight = Math.max(60, room.height - top - bottom);
    const k = Math.min((room.width - 20) / width, (availableHeight - 18) / height, 1.5);
    this.overviewZoom = k;
    const target = { k, x: (room.width - width * k) / 2 - x * k, y: (availableHeight - height * k) / 2 - y * k + top };
    if(this.session.architecture.mountCycleActivity) this.lastFitView={...target};
    this.setCameraView(target);
  }

  fitRoom(r = this.svg.getBoundingClientRect()) {
    const besidePanel = this.session.timing?.active || this.session.architecture.compactReader ||
      this.stepReading || (this.readerWires?.reading && this.selected?.kind === "node");
    return besidePanel ? {width:this.visibleWidth(r), height:this.visibleHeight(r)} : {width:r.width, height:r.height};
  }

  visibleWidth(r = this.svg.getBoundingClientRect()) {
    const panel = $("inspectorPanel");
    return panel.hidden || window.innerWidth <= 760 ? r.width :
      Math.max(0, Math.min(r.width, panel.getBoundingClientRect().left - r.left));
  }

  visibleHeight(r = this.svg.getBoundingClientRect()) {
    const panel = $("inspectorPanel");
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
    this.setCameraView({k, x:width/2-k*(left+right)/2, y:height/2-k*(top+bottom)/2});
  }

  reveal(id) {
    id = this.model.canvasId(id);
    const target = this.logicBlocks?.byMember.get(id)?.g ?? this.nodeEls.get(id)?.g;
    const box = target?.getBoundingClientRect();
    // A selection can open the inspector during a Fit animation. Fit owns that
    // transition; revealing a member must not replace it with a local camera.
    if (!box?.width || !box.height || this.isFitView()) return;
    const r = this.svg.getBoundingClientRect();
    if (box.left < r.left || box.right > r.left + this.visibleWidth(r) ||
        box.top < r.top || box.bottom > r.top + this.visibleHeight(r))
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
    id = this.model.canvasId(id);
    const block = this.logicBlocks?.byMember.get(id);
    const n = block ?? this.model.nodeById.get(id), p = block ?? this.layout[id];
    const r = this.svg.getBoundingClientRect();
    const k = exact ? Math.max(.2, zoom) : Math.max(this.cameraTarget?.k ?? this.view.k, zoom);
    this.setCameraView({
      k,
      x: this.visibleWidth(r) / 2 - (p.x + n.w / 2) * k,
      y: this.visibleHeight(r) / 2 - (p.y + n.h / 2) * k
    });
  }
}
