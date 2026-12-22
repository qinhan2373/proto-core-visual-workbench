import { $, addText, draw, drawWireTap } from "./workbench-dom.js?v=5e832a8284d1e9ce";
import { mountWorkbench } from "./workbench-shell.js?v=pd-focus-1";
import { WorkbenchGraph } from "./workbench-graph.js?v=si-canvas-2";
import { buildDiagramModel, scopedModel } from "./workbench-model.js?v=5e832a8284d1e9ce";
import { WorkbenchLayout } from "./workbench-layout.js?v=5e832a8284d1e9ce";
import { WorkbenchInspector } from "./workbench-inspector.js?v=uxm1";
import { sampledState } from "./workbench-state.js?v=5e832a8284d1e9ce";
import { Workbench, bindWorkbenchMenus } from "./workbench.js?v=5e832a8284d1e9ce";
import { WireProbes } from "./wire-probes.js?v=5e832a8284d1e9ce";
import { SignalWatch } from "./signal-watch.js?v=5e832a8284d1e9ce";
import { AtlasExplorer } from "./atlas.js?v=5e832a8284d1e9ce";
import { WorkbenchDataflow } from "./workbench-dataflow.js?v=5e832a8284d1e9ce";
import { WorkbenchTiming } from "./workbench-timing.js?v=sta-visual-1";
import { ProgramControls } from "./workbench-program.js?v=pd-visible-row-1";

async function readJson(url) {
  const response = await fetch(url);
  if (!response.ok) throw Error(url + " HTTP " + response.status);
  return response.json();
}

function traceFor(architecture, view, source) {
  return architecture.traces?.find(trace => trace.id === source)
    ?? architecture.traces?.find(trace => trace.id === view.trace) ?? architecture.traces?.[0];
}

class DiagramCamera extends Workbench {
  setCamera(kind = "all") {
    if (kind === "all") {
      this.restoreCamera("all");
      this.graph.fit();
      this.graph.labelWires();
    } else {
      super.setCamera(kind);
      this.graph.dataflow?.syncCameraInk?.();
    }
  }
  restoreCamera(kind) {
    super.restoreCamera(kind);
    this.graph.dataflow?.syncCameraInk?.();
  }
  clearCamera() {
    super.clearCamera();
    this.graph.dataflow?.syncCameraInk?.();
  }
  cameraIds(kind) {
    if (kind === "cycle") return [...this.graph.nodeEls].filter(([,entry]) =>
      entry.g.classList.contains("cycle-active") && entry.g.style.display !== "none").map(([id]) => id);
    const ids = [...this.graph.nodeEls.keys()];
    const { architecture, mode } = this.graph.cb.session;
    return architecture.cameraIds?.(kind, ids, mode) ?? (kind === "all" ? ids : []);
  }
  cameraLabel(kind) {
    return kind === "all" ? $("scopeSelect").selectedOptions[0].textContent.toLowerCase() : super.cameraLabel(kind);
  }
  setStats() {
    const label=this.graph.cb.session.architecture.topologyLabel;
    const summary = label ? label(this.graph.model.nodes.length,this.graph.model.links.length,this.graph.model.nodes) :
      this.graph.model.nodes.length +
      " nodes · " +
      this.graph.model.links.length +
      " paths · RTL " +
      this.graph.cb.session.topology.revision.slice(0, 7);
    if ($("canvasStatus").textContent !== summary) $("canvasStatus").textContent = summary;
  }
}

class ArchitectureWorkbench {
  constructor(architecture, app, topology, designs) {
    Object.assign(this, {architecture, app, topology, designs});
    this.layout = new WorkbenchLayout(this);
    this.inspector = new WorkbenchInspector(this);
    this.watch = new SignalWatch(architecture.phrase);
    this.hiddenWiresByView = new Map(architecture.views.map(view => [view.id, new Set()]));
    this.pins = (edge, logic) => architecture.wirePins?.(edge, logic, this) ?? edge.pins ?? (edge.sample ? [edge.sample] : []);
  }

  showView(name, force = false, {deferFit = false} = {}) {
    this.requestedView = name;
    if (!this.designs[name]) {
      return this.loadDesign(name).then(() => {
        if (this.requestedView === name) this.showView(name, force, {deferFit});
      }, error => {
        if (this.requestedView === name) $("status").value = error.message;
      });
    }
    const { architecture, topology, designs, layout, inspector, app } = this;
    const editor = layout.editor;
    if (name === this.mode && !force) return;
    editor?.cancelDrag?.();
    if (editor) editor.selection = null;
    const detail = architecture.views.find(view => view.id === name)?.detail;
    const scopeSelect = $("scopeSelect");
    if (detail && this.mode !== name) {
      this.detailOrigin = this.graph && {mode:this.mode, scope:scopeSelect.value,
        camera:{...this.graph.view}, cameraKind:this.workbench.camera};
      scopeSelect.value = architecture.scopes[0].id;
    } else if (!detail && this.detailOrigin) {
      scopeSelect.value = this.detailOrigin.scope;
      this.detailOrigin = null;
    }
    scopeSelect.disabled = !!detail;
    const back = $("detailViewBack");
    if (back) {
      back.hidden = !detail;
      if (detail) {
        back.textContent = "← " + detail.back;
        back.onclick = async () => {
          const origin = this.detailOrigin;
          const target = origin?.mode ?? architecture.views[0].id;
          await this.showView(target);
          if (this.mode !== target) return;
          this.graph.select("node",detail.owner);
          if (origin) {
            this.workbench.restoreCamera(origin.cameraKind ?? "all");
            this.graph.view = origin.camera;
            this.graph.applyView();
          }
        };
      }
    }
    this.mode = name;
    const fullModel = buildDiagramModel(topology, designs[name], architecture.model);
    const scope = architecture.scopes.find(entry => entry.id === $("scopeSelect").value);
    const model = scopedModel(fullModel, scope);
    $("gatingModeBtn").disabled = !architecture.stateId || (!!detail && !architecture.mountStatePanel && !model.nodeById.has(architecture.stateId));
    model.logicGroups = architecture.logicGroups?.(name, model, topology) ?? new Map();
    const logicView = $("logicView");
    logicView.replaceChildren(new Option("Datapath overview", ""));
    for (const group of model.logicGroups.values()) logicView.add(new Option(group.name, group.id));
    if (architecture.caption) for (const option of logicView.options) architecture.caption(option,option.textContent);
    const positions = layout.open(name, fullModel, model);
    if (this.graph) {
      this.graph.model = model;
      this.graph.layout = positions;
      this.graph.buildNodes();
    } else {
      this.graph = new WorkbenchGraph($("graph"), model, positions, {
        session: this, onSelect: (kind, id) => inspector.inspect(kind, id), onLayoutChange: () => layout.saveDrag()
      });
    }
    const graph = this.graph;
    graph.probes ??= new WireProbes(graph, this.pins, (kind, id, details) => {
      graph.select(kind, id, !details);
      if (details && $("inspectorPanel").classList.contains("is-collapsed")) $("inspectorRail").click();
    });
    graph.probes.clear();
    graph.usingProbe = false;
    graph.selected = null;
    graph.stepReading = null;
    graph.logic = null;
    graph.beforeLogic = null;
    graph.hiddenWires = this.hiddenWiresByView.get(name);
    graph.hideTip();
    graph.buildStages();
    graph.installingView = true;
    graph.buildLinks();
    if (architecture.traces?.length) graph.dataflow ??= architecture.createDataflow?.(graph, this.pins)
      ?? new WorkbenchDataflow(graph, this.pins);
    graph.relayout();
    graph.update();
    graph.authoring = $("edit").checked || $("editWiringToggle").checked;
    document.body.dataset.edit = String(graph.authoring);
    inspector.inspect(null);
    inspector.syncHiddenWireControls();
    layout.updateHistoryControls();
    this.explorer ??= new AtlasExplorer(graph, app, {
      caption: architecture.caption,
      sections: architecture.explorerSections ?? (g => new Map([["Modules", [...g.nodeEls].map(([id,e]) => ({id, e, copy:[e.node.label, id]}))]])),
      focus: (id) => graph.focusModule(id, 1.4),
      isCore: architecture.isCore ?? (() => true)
    });
    graph.cameraRegions = model.regions;
    graph.drawn = model.links;
    if (this.workbench) this.workbench.sync();
    else this.workbench = new DiagramCamera(graph, app);
    const { workbench } = this;
    this.explorer.sync();
    $("moduleList").length = 1;
    for (const n of model.nodes.filter(n=>!n.representedBy)) {
      const option = new Option(n.label,n.id);
      option.hidden = !!n.auxiliaryOnly && !graph.showAuxiliaryNodes;
      $("moduleList").add(option);
    }
    for (const button of document.querySelectorAll("[data-view]")) {
      button.hidden = !!detail;
      button.setAttribute("aria-pressed", String(button.dataset.view === name));
      button.classList.toggle("on", button.dataset.view === name);
    }
    for (const button of document.querySelectorAll("[data-camera]"))
      button.disabled = !workbench.cameraIds(button.dataset.camera).length;
    workbench.clearCamera();
    workbench.restoreCamera("all");
    editor?.render();
    const url = new URL(location.href);
    if (name !== architecture.views[0].id) url.searchParams.set("view", name);
    else url.searchParams.delete("view");
    if (scope.id === architecture.scopes[0].id) url.searchParams.delete("scope");
    else url.searchParams.set("scope", scope.id);
    history.replaceState(null, "", url);
    if (!deferFit) this.finishView();
    this.showTopologyStatus();
  }

  finishView() {
    const { graph, timing } = this;
    // Suppress intermediate captions from applyView until the camera is fitted.
    try {
      if (timing?.active && timing.path) { timing.refresh(); timing.fit(); }
      else graph.fit();
    } finally {
      graph.installingView = false;
    }
    graph.labelWires();
  }

  showTopologyStatus() {
    const {logicBlocks,nodes,links} = this.graph.model;
    if (this.architecture.topologyLabel) {
      $("canvasStatus").textContent=this.architecture.topologyLabel(nodes.length,links.length,nodes);
      return;
    }
    const zh = (logicBlocks.length ? "RTL 拓扑 · " : "") + `${nodes.length} 个节点 · ${links.length} 条连接`;
    const en = (logicBlocks.length ? "RTL topology · " : "") + `${nodes.length} nodes · ${links.length} links`;
    this.topologyStatus = this.architecture.phrase?.(zh,en) ?? zh;
    $("status").value = this.topologyStatus;
  }

  syncLocation() {
    const { graph, player, timing } = this;
    if (!graph) return;
    const single=this.architecture.id==="single-issue";
    // The file prompt still needs the original bookmark (including its signature).
    if(single && !player?.program && new URLSearchParams(location.hash.slice(1)).get("t")==="file")return;
    const hash = new URLSearchParams();
    if (timing?.active) {
      hash.set("timing",timing.path?.id ?? timing.scenario.id);
      if (timing.moduleId) hash.set("tm",timing.moduleId);
      if (timing.fromReplay && player?.source !== "file") hash.set("tr","1");
    }
    if (single && player?.source==="file") {
      hash.set("t","file");
      hash.set("c",String(player.k));
    } else if (player?.program && player.source !== "file") {
      hash.set("t", player.source);
      hash.set("c", String(player.returnToProgram?.k ?? player.k));
      if (player.returnToProgram) {
        hash.set("lib","1");
        hash.set("pv",player.returnToProgram.view);
      }
      if (player.replay.inst) {
        hash.set("r", String(player.replay.inst.inst));
        hash.set("rc", String(player.replay.cycleIndex));
        hash.set("rs", String(player.replay.stepIndex));
      }
    }
    const selection = timing?.active ? timing.previous.selection : graph.selected;
    if (selection) {
      if (graph.logic && !timing?.active) hash.set("logic", graph.logic.id);
      const key = { node: "n", link: "e", bundle: "b", pair:"pair", net: "net", state: "g", logic:"logic" }[selection.kind];
      if (key) hash.set(key, selection.id);
      if (selection.kind === "bundle" && graph.expanded.has(selection.id)) hash.set("open", "1");
    }
    const action = $("content").querySelector(".action-snapshot");
    if (action && player?.program && player.source !== "file" && Number(action.dataset.actionCycle) === player.k)
      hash.set("a", action.dataset.inst + ":" + player.k);
    const url = new URL(location.href);
    if(player?.source==="soc") {
      // Keep the absolute query and local replay hash on the same history entry.
      const {socScene,absCycles}=player.program.trace.meta;
      url.searchParams.set("socScene",socScene);
      url.searchParams.set("t",absCycles[player.k]);
    } else if(single && player?.source) {
      for(const key of ["socScene","socTrace","t"])url.searchParams.delete(key);
    }
    url.hash = hash.toString();
    // A same-document hash change can force layout of the just-painted SVG.
    // Coalesce slider input until after paint. Release and explicit jumps
    // still commit the absolute cycle and local hash together immediately.
    clearTimeout(this.locationTimer);
    if (player?.scrubbing && player.source==="soc") {
      this.locationTimer = setTimeout(() => this.syncLocation(), 80);
    } else if (url.href !== location.href) history.replaceState(null, "", url);
  }

  dismissInspector() {
    this.inspector.defaultDismissed = true;
    this.graph.select(null);
  }

  bindBrowsing() {
    const { app, graph, workbench, watch } = this;
    $("logicView").onchange = event => {
      const id = event.target.value;
      if (this.timing?.active) this.timing.close();
      if (this.player?.replay.isOpen()) this.player.replay.close();
      graph.select(id ? "logic" : null, id);
    };
    for (const button of document.querySelectorAll("[data-view]"))
      button.onclick = () => this.showView(button.dataset.view);
    $("scopeSelect").onchange = () => this.showView(this.mode, true);
    $("moduleList").onchange = (e) => {
      if (e.target.value) {
        graph.select("node", e.target.value);
        graph.focusModule(e.target.value, 1);
      }
    };
    const display = event => {
      for (const [id, cls] of [
        ["moduleStyleToggle", "atlas-cards"],
        ["stageToggle", "stages-on"],
        ["directionToggle", "directions-on"]
      ])
        app.classList.toggle(cls, $(id).checked);
      if (graph.dataflow) {
        graph.dataflow.enabled = !this.timing?.active && $("flowToggle").checked;
        graph.dataflow.invalidate();
      }
      graph.update();
      graph.recheckOpenFields();
      if (event?.target.id === "viaToggle" && graph.auxiliaryNodes.size) {
        for (const option of $("moduleList").options)
          if (graph.auxiliaryNodes.has(option.value)) option.hidden = !graph.showAuxiliaryNodes;
        this.explorer.filter($("atlasSearch").value);
        this.explorer.schedule();
      }
    };
    for (const id of [
      "moduleStyleToggle",
      "stageToggle",
      "directionToggle",
      "wireVisibility",
      "systemWiresToggle",
      "viaToggle",
      "quietToggle",
      "flowToggle",
      "spotlightToggle"
    ])
      $(id).onchange = display;
    $("restoreHiddenWires").onclick = () => {
      graph.hiddenWires.clear();
      this.inspector.syncHiddenWireControls();
      display();
      $("wireVisibility").focus();
    };
    display();
    $("collapseSignalsBtn").onclick = () => {
      graph.probes.clear();
      graph.expanded.clear();
      graph.splitControlBus = false;
      graph.select(null);
      graph.update();
    };
    bindWorkbenchMenus();
    $("inspectorClose").onclick = () => {
      if (this.timing?.active) { this.timing.close(); return; }
      watch.pinned.clear();
      this.dismissInspector();
    };
    const collapse = () => {
      const fit = graph.isFitView();
      const on = $("inspectorPanel").classList.toggle("is-collapsed");
      $("inspectorRail").hidden = !on;
      $("inspectorCollapse").setAttribute("aria-expanded", String(!on));
      $("inspectorCollapse").textContent = on ? "‹" : "›";
      if (fit && !this.timing?.active) graph.fit();
    };
    $("inspectorCollapse").onclick = $("inspectorRail").onclick = collapse;
    $("fitBtn").onclick = () => {
      workbench.restoreCamera("all");
      graph.fit();
    };
    for (const [id, f] of [
      ["zoomInBtn", 1.25],
      ["zoomOutBtn", 0.8]
    ])
      $(id).onclick = () => {
        const r = graph.svg.getBoundingClientRect(),
          v = graph.view,
          k = Math.max(graph.minZoom, Math.min(graph.maxZoom, v.k * f));
        graph.view = {
          k,
          x: r.width / 2 + ((v.x - r.width / 2) * k) / v.k,
          y: r.height / 2 + ((v.y - r.height / 2) * k) / v.k
        };
        graph.applyView();
      };
    $("gatingModeBtn").onclick = () => {
      if (this.timing?.active) this.timing.close();
      if (this.architecture.mountStatePanel && graph.gating?.open) graph.gating.close();
      const reopen = (this.architecture.controller || this.architecture.mountStatePanel) && $("inspectorPanel").classList.contains("is-collapsed");
      if (reopen) collapse();
      if (graph.selected?.kind === "state" && !reopen) graph.select(null);
      else graph.select("state",this.architecture.stateId);
    };
  }

  renderActionSnapshot(action,row,k) {
    const host = $("content"), program = this.player.program;
    host.querySelector(".action-snapshot")?.remove();
    const panel = addText(host,"section","");
    panel.className = "action-snapshot";
    panel.dataset.actionCycle = k;
    if (row) panel.dataset.inst = row.id;
    panel.action = action;
    host.prepend(panel);
    addText(panel,"h3","T"+(program.trace.meta.absCycles?.[k] ?? k)+" · "+(this.architecture.panelText?.(action.label) ?? action.label));
    if (row) addText(panel,"code","#"+row.id+" · 0x"+row.pc+" · "+row.asm);
    const description = program.describeStep?.(action,k,row) ?? program.transitionReason?.(k);
    if (description) addText(panel,"p",description);
  }

  readTimelineStep(action, row, k, trackedId = row?.id) {
    const {graph, player} = this;
    const isModule = graph.model.nodeById.has(action.module);
    const kind = isModule ? "node" : "state";
    const id = isModule ? action.module : this.architecture.stateId;
    const reading = {program:player.program, cycle:k, trackedId};
    if (graph.stepReading && graph.selected?.kind === kind && graph.selected.id === id) {
      graph.stepReading = reading;
    } else {
      graph.select(kind, id, false, reading);
    }
    this.renderActionSnapshot(action, row, k);
  }

  bindProgram() {
    const { graph, workbench } = this;
    const controller = this.architecture.controller?.(this.topology);
    const showActivity = this.architecture.mountCycleActivity?.($("eventStrip"), cycle => {
      if (this.timing?.active) this.timing.close();
      player.stop();
      const inst = player.replay.inst;
      if (inst && (cycle < inst.start || cycle >= inst.start + inst.cycles.length)) player.replay.close();
      player.seek(cycle);
    });
    const focus = $("focusCycleBtn");
    if (focus) focus.onclick = () => {
      workbench.setCamera("cycle");
      workbench.clearCamera();
    };
    let programSelection, programEdits;
    const player = this.player = new ProgramControls(
      this.architecture, this.topology.revision,
      (frame, k) => {
        if (controller) $("corePhase").textContent = sampledState(controller,player.program.trace,k) ?? "—";
        this.timing?.updateReplay();
        const reading = graph.stepReading;
        if (reading && reading.program !== player.program) graph.select(null);
        else if (reading && reading.cycle !== k && !player.replay.isOpen() && !this.timing?.active) {
          const {action, row} = player.readingAction(k, reading.trackedId);
          this.readTimelineStep(action, row, k, reading.trackedId);
        }
        const replay = player.replay.inst;
        const phase = replay?.cycles[player.replay.cycleIndex].phase.text ?? frame.name;
        const records = replay ? [replay.record] : frame.instructions.map(id => player.rowsById.get(id));
        const strip = $("eventStrip");
        strip.replaceChildren();
        addText(strip, "span", "T" + (player.program.trace.meta.absCycles?.[k] ?? k) + " · " + phase).className =
          "chip " + (frame.name === "Trap" ? "bad" : frame.actions[0]?.kind === "stall" ? "warn" : "good");
        for (const r of records) addText(strip, "span", "#" + r.id + " " + r.asm).className = "chip";
        showActivity?.(player.program, k);
        this.reader?.onCycle();
        if (replay) $("canvasLoad").textContent = "#" + replay.record.id + " · " + phase;
        if (graph.dataflow) graph.dataflow.duration = replay ? player.replay.stepMs() : 360 / Number($("speedSelect").value);
        graph.update();
        if (focus) focus.disabled = !workbench.cameraIds("cycle").length;
        graph.sampledInternals();
        this.inspector.renderSamples();
        this.syncLocation();
      },
      (action, row, k) => {
        if ($("inspectorPanel").classList.contains("is-collapsed")) $("inspectorRail").click();
        this.readTimelineStep(action, row, k);
        this.syncLocation();
      },
      message => { $("status").value = message; },
      {links:this.topology.links, flow:graph.dataflow, getView:()=>this.mode, loadDesign:this.loadDesign, showView:name=>this.showView(name), setMode(single) {
        workbench.setMode(single ? "single" : "program");
        if (!showActivity && graph.isFitView()) graph.fit();
        if (single) {
          programSelection = graph.stepReading ? null : graph.selected;
          if (graph.stepReading) graph.select(null);
          programEdits = [$("edit").checked, $("editWiringToggle").checked];
          for (const id of ["edit","editWiringToggle"]) {
            $(id).disabled = true;
            $(id).checked = false;
          }
          $("edit").onchange();
          $("content").querySelector(".action-snapshot")?.remove();
          const statePanel = graph.session.architecture.mountStatePanel && graph.selected?.kind === "state";
          if (statePanel || (!graph.logic && $("wireVisibility").value !== "selection")) graph.select(null);
        } else {
          [$("edit").checked, $("editWiringToggle").checked] = programEdits;
          for (const id of ["edit","editWiringToggle"]) $(id).disabled = false;
          $("edit").onchange();
          $("canvasMode").textContent = "PROGRAM";
          const s = programSelection;
          if (s && (s.kind === "state" || (s.kind === "logic" && graph.model.logicGroups.has(s.id)) || (s.kind === "net" && graph.model.links.some(e => e.classNet === s.id)) || graph.nodeEls.has(s.id) || graph.linkEls.has(s.id))) graph.select(s.kind, s.id);
          else graph.select(null);
        }
      }}
    );
    if (showActivity) {
      new ResizeObserver(() => {
        if (!this.timing?.active && graph.isFitView()) graph.fit();
      }).observe(graph.svg.closest(".graph-wrap"));
    }
    const togglePanel = name => {
      if (name === "timeline" && graph.isFitView()) {
        player.fold(name); graph.fit();
      } else graph.keepViewCenter(() => player.fold(name));
    };
    $("instToggle").onclick = () => togglePanel("inst");
    if (this.architecture.id === "multi-cycle") this.app.addEventListener("click", event => {
      const drawer = event.target.closest("#instToggle,#atlasToggle");
      if (drawer && this.timing?.active) this.timing.fit();
    });
    $("timelineToggle").onclick = $("cycleViewBtn").onclick = () => togglePanel("timeline");
  }

  async bindTiming() {
    const { architecture, topology, graph, player, workbench, app, designs } = this;
    const timing = this.timing = new WorkbenchTiming(architecture.timing, null, topology.revision, {
      translate: architecture.translate,
      views: architecture.views, scopes: architecture.scopes,
      graph, player, workbench, app, designs, nodes: topology.nodes, links: topology.links,
      sync: () => this.syncLocation(), variant: () => this.mode,
      changeView: (name, scope) => { $("scopeSelect").value = scope; this.showView(name,true); }
    });
    const timingButton = $("criticalPathBtn");
    let loading, intent = 0;
    this.cancelTimingOpen = () => { intent++; };
    const loadEvidence = () => architecture.timing.load?.(readJson, topology) ?? readJson(architecture.timing.url);
    // Path-to-view matching and terminal navigation need the complete layout index.
    const ensureEvidence = () => loading ??= Promise.all([
      loadEvidence(), ...architecture.views.map(view => this.loadDesign(view.id))
    ]).then(([data]) => {
      timing.setEvidence(data, topology.revision);
      timing.updateReplay();
      timingButton.disabled = !timing.available;
      if (!timing.available) timingButton.title = "缺少匹配此 RTL 版本的时序报告 / No matching timing report";
      return timing.available;
    }).catch(error => {
      loading = null;
      timingButton.title = "时序报告加载失败，点击重试 / Failed to load timing report. Click to retry";
      console.warn("Timing report unavailable", error);
      return false;
    });
    this.openTiming = async (...args) => {
      if (player) player.replayRequest++;
      const current = ++intent;
      if (await ensureEvidence() && intent === current) timing.open(...args);
    };
    timingButton.disabled = false;
    timingButton.title = "查看寄存器间 Setup / Hold 路径 / Explore register-to-register setup and hold";
    timingButton.onclick = () => timing.active ? timing.close() : this.openTiming();
    if (architecture.id === "multi-cycle" || architecture.timing.lazy) timingButton.addEventListener("mouseenter",ensureEvidence);
    else await ensureEvidence();
    if (!player) return;
    for (const id of ["execModeBtn","replayBtn"]) {
      const normalClick = $(id).onclick;
      $(id).onclick = () => {
        intent++;
        if (!timing.active) { normalClick(); return; }
        timing.close();
        if (id === "replayBtn" && !player.replay.isOpen()) player.openTopReplay();
        if (id === "execModeBtn" && player.replay.isOpen()) player.replay.close();
      };
    }
    for (const id of ["traceSelect","traceFile"]) $(id).addEventListener("change", () => {
      intent++;
      if (timing.active) timing.close();
    }, true);
  }

  bindShortcuts() {
    const { app, graph, timing, player } = this;
    const themeKey = "proto-core-rtl-symbol-theme-v1";
    const dualTheme = this.architecture.id === "multi-cycle" || this.architecture.compactReader;
    const queryTheme = dualTheme && new URLSearchParams(location.search).get("theme");
    let theme = ["light","dark"].includes(queryTheme) ? queryTheme : localStorage.getItem(themeKey) ?? "light";
    if (dualTheme && theme === "system") theme = "light";
    function applyTheme() {
      if (theme === "system") delete document.documentElement.dataset.theme;
      else document.documentElement.dataset.theme = theme;
      $("themeGlyph").textContent = theme === "light" ? "☼" : theme === "dark" ? "☾" : "◐";
      player?.redraw();
    }
    $("themeBtn").onclick = () => {
      theme = theme === "light" ? "dark" : !dualTheme && theme === "dark" ? "system" : "light";
      localStorage.setItem(themeKey, theme);
      if (dualTheme) {
        const url = new URL(location.href);
        if (url.searchParams.has("theme")) { url.searchParams.set("theme",theme); history.replaceState(null,"",url); }
      }
      applyTheme();
    };
    applyTheme();
    window.addEventListener("keydown", (ev) => {
      if (timing?.active) {
        if (ev.key === "Escape") { ev.preventDefault(); timing.close(); }
        else if (timing.path && !ev.target.closest("select,input,button,summary") && ["ArrowLeft","ArrowRight"].includes(ev.key)) {
          ev.preventDefault();
          timing.focus(Math.max(0, Math.min(timing.path.steps.length-1, timing.index+(ev.key==="ArrowLeft"?-1:1))));
        } else if (ev.key.toLowerCase() === "f" && !ev.target.closest("select,input")) timing.fit();
        return;
      }
      if (player?.replay.isOpen() && ev.key === "Escape") {
        ev.preventDefault();
        player.replay.close();
        return;
      }
      if (ev.target.closest('textarea,select,input:not([type="checkbox"]):not([type="range"]),[contenteditable=true]'))
        return;
      const key = ev.key.toLowerCase();
      if (ev.ctrlKey || ev.metaKey) {
        if (document.documentElement.dataset.authoring === "1" && ["z", "y"].includes(key)) {
          ev.preventDefault();
          this.layout.stepHistory(ev.shiftKey || key === "y");
        }
        return;
      }
      if (key === "escape") {
        this.dismissInspector();
        $("shortcutSheet").hidden = true;
        app.querySelectorAll("details[open]").forEach((el) => { if (!el.closest(".wire-probe")) el.open = false; });
        return;
      }
      if (player?.replay.isOpen()) {
        const replay = player.replay;
        const dir = key === "arrowleft" ? -1 : key === "arrowright" ? 1 : 0;
        if (dir || [" ", "home", "end"].includes(key)) {
          ev.preventDefault();
          if (dir) ev.shiftKey ? replay.goStep(dir) : replay.goCycle(dir);
          else if (key === " ") replay.toggle();
          else { replay.pause(); replay.select(key === "home" ? 0 : replay.inst.total-1, 0); }
          return;
        }
      }
      if (ev.target.closest("button,summary") && key === " ") return;
      const actions = {
        f: () => $("fitBtn").click(),
        d: () => $("flowToggle").click(),
        "?": () => { $("shortcutSheet").hidden = !$("shortcutSheet").hidden; },
        " ": () => player?.toggle(),
        arrowleft: () => $("prevBtn").click(),
        arrowright: () => $("nextBtn").click()
      };
      if (actions[key]) {
        ev.preventDefault();
        actions[key]();
      }
    });
  }

  async traceSignature(file) {
    // Local fingerprint also works on intranet HTTP without SubtleCrypto.
    let hash=2166136261;
    for(const byte of new Uint8Array(await file.arrayBuffer())) hash=Math.imul(hash^byte,16777619);
    return file.size+"-"+(hash>>>0).toString(16);
  }

  async restoreBookmark(bookmark, imported=false, prefetched) {
    const { graph, architecture, player, timing } = this;
    const source = bookmark.get("t");
    this.cancelImportBookmark?.();
    const token=this.restoreToken=(this.restoreToken ?? 0)+1;
    if (player && source==="file" && !imported && architecture.mountReader) {
      const prompt=addText(this.app,"aside",""); prompt.id="importBookmark";
      if(architecture.id==="single-issue")$("playBtn").disabled=true;
      const name=bookmark.get("file") || "trace.json";
      const message=addText(prompt,"span",architecture.phrase("选择原轨迹以恢复视角：","Select the original trace to restore this view: ")+name+" ");
      const choose=addText(prompt,"button",architecture.phrase("选择 JSON","Choose JSON"));
      choose.onclick=()=>$("traceFile").click();
      const normal=$("traceFile").onchange;
      this.cancelImportBookmark=()=>{
        if(architecture.id==="single-issue")$("playBtn").disabled=false;
        $("traceFile").onchange=normal; prompt.remove(); this.cancelImportBookmark=null;
        $("traceSelect").removeEventListener("change",cancel);
      };
      const cancel=this.cancelImportBookmark;
      // Single switches built-ins by navigation. Keep the chooser on Back.
      if(architecture.id!=="single-issue")$("traceSelect").addEventListener("change",cancel);
      $("traceFile").onchange=async event=>{
        const file=event.target.files[0];event.target.value="";
        if(!file) return;
        if(bookmark.has("sig") && await this.traceSignature(file)!==bookmark.get("sig")) {
          message.textContent=architecture.phrase("文件与分享的轨迹不匹配，请重新选择。","This file differs from the shared trace. Choose the original file. "); return;
        }
        await player.load("file",file);
        if(player.importedFile!==file) return;
        if(this.cancelImportBookmark===cancel) await this.restoreBookmark(bookmark,true);
      };
      return;
    }
    if (player) {
      const view = architecture.views.find(view => view.id === this.mode);
      const sample = traceFor(architecture, view, source).id;
      if (!imported) await player.load(sample, null, prefetched);
      if(token!==this.restoreToken) return;
      const cycle = bookmark.has("c") ? Number(bookmark.get("c")) : (architecture.initialCycles?.[sample] ?? 0);
      if (Number.isSafeInteger(cycle) && cycle >= 0 && cycle !== player.k) player.seek(cycle);
    }
    await architecture.migrateBookmark?.(bookmark, this.mode, graph);
    if (token !== this.restoreToken) return;
    const node = bookmark.get("n"),
      link = graph.linkEls.get(bookmark.get("e"))?.e,
      bundle = graph.linkEls.get(bookmark.get("b"))?.e;
    if (graph.model.logicGroups.has(bookmark.get("logic"))) graph.select("logic", bookmark.get("logic"));
    if (graph.nodeEls.has(node)) graph.select("node", node);
    else if (graph.model.links.some(e => e.classNet && e.classNet === bookmark.get("net"))) graph.select("net", bookmark.get("net"));
    else if (graph.pairWires?.byWire.has(bookmark.get("pair"))) graph.select("pair",bookmark.get("pair"));
    else if (link) {
      if (link.bundle) graph.setBundleOpen(link.bundle, true);
      graph.select("link", link.id);
    } else if (bundle?.members) {
      if (bookmark.get("open") === "1") graph.setBundleOpen(bundle.id, true);
      graph.select("bundle", bundle.id);
    } else if (!$("gatingModeBtn").disabled && bookmark.get("g") === architecture.stateId) graph.select("state", architecture.stateId);
    if (!player) {
      if (bookmark.has("timing")) await this.openTiming?.(bookmark.get("timing"), false, bookmark.get("tm"));
      return;
    }
    const action = /^(\d+):(\d+)$/.exec(bookmark.get("a") ?? "");
    if (action && player.program?.actionsFor(+action[1], +action[2]).length) player.pickAction(+action[1], +action[2]);
    if (bookmark.has("op") || /^\d+$/.test(bookmark.get("r"))) {
      const id = Number(bookmark.get("r"));
      if (bookmark.get("lib") === "1") await player.openTopReplay(bookmark.get("op") ?? id);
      else player.openReplay(id);
      if (token !== this.restoreToken) return;
    }
    if (player.replay.isOpen()) {
      const index = key => /^\d+$/.test(bookmark.get(key)) ? Number(bookmark.get(key)) : 0;
      player.replay.select(index("rc"), index("rs"));
    }
    player.stop();
    if (bookmark.has("timing")) {
      await this.openTiming?.(bookmark.get("timing"), bookmark.get("tr")==="1", bookmark.get("tm"));
      if(token!==this.restoreToken) return;
      if(timing?.active && /^\d+$/.test(bookmark.get("step"))) timing.focus(Number(bookmark.get("step")),false);
      const pin=Number(bookmark.get("pin"));
      if(timing?.active && bookmark.has("pin") && Number.isSafeInteger(pin) && timing.path?.report.source_path[pin]) timing.pickPin(pin);
    }
    const camera=(bookmark.get("cam") ?? "").split(",").map(Number);
    if(camera.length===3 && camera.every(Number.isFinite) && camera[0]>=.08 && camera[0]<=16){
      const [k,x,y]=camera;graph.view={k,x,y};graph.applyView();
    }
  }

  async start(view, bookmark, prefetched) {
    const { architecture, topology } = this;
    $("wireLegend").replaceChildren();
    for (const [layer, label] of Object.entries(architecture.layers))
      addText($("wireLegend"), "span", label).className = "reference-bundle layer-" + layer;
    const symbols = [
      ["crossing","Wire crossing","M1 8H21 M11 1V4 M11 12V15","Independent wires cross. Main datapaths pass over control and feedback."],
      ["junction","Signal branch","M1 8H21 M11 8V1","The same RTL signal feeds multiple receivers."],
      ["breakout","Bundle breakout","M1 8H21 M11 8V1","Different fields leave a shared routing channel."]
    ];
    for (const [kind,label,path,hint] of symbols) {
      const item = addText($("wireLegend"),"span",label);
      item.className = "wire-symbol-key";
      item.title = hint;
      const icon = draw(item,"svg",{viewBox:"0 0 22 16",width:22,height:16,"aria-hidden":"true"});
      item.prepend(icon);
      draw(icon,"path",{d:path,fill:"none",stroke:"currentColor","stroke-width":1.6});
      if (kind !== "crossing") drawWireTap(icon,kind,11,8,2/3);
    }
    $("sourceLabel").textContent = architecture.sourceLabel + " · " + topology.revision.slice(0, 7);
    const initial = new URLSearchParams(location.search);
    const scope = architecture.scopes.find(scope => scope.id === initial.get("scope"));
    if (scope) $("scopeSelect").value = scope.id;
    $("edit").checked = initial.get("edit") === "1";
    // The activity strip and program panels determine the initial viewport.
    const deferFit = Boolean(architecture.mountCycleActivity);
    this.showView(view.id, false, {deferFit});
    this.layout.bindEditing();
    this.bindBrowsing();
    if (!this.graph.dataflow) {
      $("flowToggle").disabled = true;
      $("flowToggle").checked = false;
      $("flowToggle").parentElement.title = "No transfer animation for this architecture";
    }
    if (architecture.traces?.length) this.bindProgram();
    else {
      for (const id of ["execModeBtn","replayBtn","prevBtn","nextBtn","playBtn","speedSelect","cycleSlider","traceSelect","traceFile","instToggle","cycleViewBtn","timelineToggle","flowToggle","quietToggle"]) {
        $(id).disabled = true;
        $(id).title = "No trace adapter for this architecture";
      }
      this.app.classList.add("structure-only");
      $("sessionSummary").textContent = architecture.sourceLabel;
      $("execModeBtn").classList.remove("on");
      $("execModeBtn").setAttribute("aria-pressed","false");
      $("canvasMode").textContent = "STRUCTURE";
      $("canvasCycle").textContent = "No trace";
      this.app.querySelector(".live-state span").textContent = "STRUCTURE READY";
    }
    if (deferFit) {
      this.finishView();
      let resizeTimer;
      window.addEventListener("resize",()=>{
        clearTimeout(resizeTimer);
        resizeTimer=setTimeout(()=>{
          const {graph,timing}=this;
          if (!timing?.active && graph.isFitView()) graph.fit();
        },100);
      });
      this.app.dispatchEvent(new Event("workbench-controls-ready"));
    }
    if (architecture.timing) await this.bindTiming();
    this.bindShortcuts();
    if (architecture.mountCycleActivity) window.addEventListener("workbench-language", () => {
      if ($("status").value === this.topologyStatus) this.showTopologyStatus();
      if (this.timing?.active) this.timing.refresh();
      else {
        const snapshot = $("content").querySelector(".action-snapshot");
        this.inspector.refreshLanguage();
        if (snapshot) this.renderActionSnapshot(snapshot.action,this.player.rowsById.get(Number(snapshot.dataset.inst)),this.player.k);
      }
    });
    await this.restoreBookmark(bookmark, false, prefetched);
    this.reader = architecture.mountReader?.(this,bookmark);

  }
}

export async function startArchitectureWorkbench(architecture, traceReady) {
  const query = new URLSearchParams(location.search);
  const designs = Object.fromEntries(architecture.views.map(v => [v.id, null]));
  const requests = new Map();
  const loadDesign = id => {
    if (!requests.has(id)) {
      const url = architecture.views.find(v => v.id === id).url;
      requests.set(id, readJson(url).then(design => designs[id] = design)
        .catch(error => { requests.delete(id); throw error; }));
    }
    return requests.get(id);
  };
  const initialState = () => {
    const bookmark = new URLSearchParams(location.hash.slice(1));
    if (!bookmark.has("t") && query.has("trace")) bookmark.set("t",query.get("trace"));
    const savedView = bookmark.get("lib") === "1" ? bookmark.get("pv") : null;
    const view = architecture.views.find(v => v.id === (savedView ?? query.get("view"))) ?? architecture.views[0];
    const source = bookmark.get("t");
    const trace = source === "file" && architecture.mountReader ? null : traceFor(architecture,view,source);
    const prefetched = trace && (trace.data ? Promise.resolve(trace.data) : readJson(trace.url));
    // load() owns the visible error; observe early rejection while the shell is mounting.
    prefetched?.catch(() => {});
    return {bookmark, view, prefetched};
  };
  // Start the primary layout even if a stale replay bookmark names a different
  // view. Only select the trace after the pending controller fixes the bookmark.
  const state = traceReady ? traceReady.then(initialState) : initialState();
  const layouts = architecture.lazyViews ? [traceReady ? architecture.views[0] : state.view] : architecture.views;
  const [{bookmark, view, prefetched}, app, topology] = await Promise.all([
    state, mountWorkbench(architecture), readJson(architecture.topology), architecture.prepareProgram?.(),
    ...layouts.map(v => loadDesign(v.id))
  ]);
  if (!designs[view.id]) await loadDesign(view.id);
  architecture.bindTopology?.(topology);
  const session = new ArchitectureWorkbench(architecture, app, topology, designs);
  session.loadDesign = loadDesign;
  await session.start(view, bookmark, prefetched);
  return session;
}
