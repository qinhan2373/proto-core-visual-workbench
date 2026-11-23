import { $, addText } from "./workbench-dom.js";
import { mountWorkbench } from "./workbench-shell.js";
import { WorkbenchGraph } from "./workbench-graph.js";
import { buildDiagramModel, scopedModel } from "./workbench-model.js";
import { WorkbenchLayout } from "./workbench-layout.js";
import { WorkbenchInspector } from "./workbench-inspector.js";
import { Workbench, bindWorkbenchMenus } from "./workbench.js";
import { WireProbes } from "./wire-probes.js";
import { SignalWatch } from "./signal-watch.js";
import { AtlasExplorer } from "./atlas.js";
import { WorkbenchDataflow } from "./workbench-dataflow.js";
import { WorkbenchTiming } from "./workbench-timing.js";
import { ProgramControls } from "./workbench-program.js";

async function readJson(url) {
  const response = await fetch(url);
  if (!response.ok) throw Error(url + " HTTP " + response.status);
  return response.json();
}

class DiagramCamera extends Workbench {
  setCamera(kind = "all") {
    super.setCamera(kind);
    if (kind === "all") {
      this.graph.overviewZoom = this.graph.view.k;
      this.graph.labelWires();
    }
  }
  cameraIds(kind) {
    const ids = [...this.graph.nodeEls.keys()];
    const { architecture, mode } = this.graph.cb.session;
    return architecture.cameraIds?.(kind, ids, mode) ?? (kind === "all" ? ids : []);
  }
  cameraLabel(kind) {
    return kind === "all" ? $("scopeSelect").selectedOptions[0].textContent.toLowerCase() : super.cameraLabel(kind);
  }
  setStats() {
    const summary =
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
    this.watch = new SignalWatch();
    this.hiddenWiresByView = new Map(architecture.views.map(view => [view.id, new Set()]));
    this.pins = (edge, logic) => architecture.wirePins?.(edge, logic, this) ?? edge.pins ?? (edge.sample ? [edge.sample] : []);
  }

  showView(name, force = false) {
    const { architecture, topology, designs, layout, inspector, app } = this;
    const editor = layout.editor;
    if (name === this.mode && !force) return;
    editor?.cancelDrag?.();
    if (editor) editor.selection = null;
    this.mode = name;
    const fullModel = buildDiagramModel(topology, designs[name], architecture.model);
    const scope = architecture.scopes.find(entry => entry.id === $("scopeSelect").value);
    const model = scopedModel(fullModel, scope);
    model.logicGroups = architecture.logicGroups?.(name, model, topology) ?? new Map();
    const logicView = $("logicView");
    logicView.replaceChildren(new Option("Datapath overview", ""));
    for (const group of model.logicGroups.values()) logicView.add(new Option(group.name, group.id));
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
    graph.logic = null;
    graph.beforeLogic = null;
    graph.hiddenWires = this.hiddenWiresByView.get(name);
    graph.hideTip();
    graph.buildStages();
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
      sections: architecture.explorerSections ?? (g => new Map([["Modules", [...g.nodeEls].map(([id,e]) => ({id, e, copy:[e.node.label, id]}))]])),
      focus: (id) => graph.focusModule(id, 1.4),
      refit: () => graph.fit(),
      isCore: architecture.isCore ?? (() => true)
    });
    graph.cameraRegions = model.regions;
    graph.drawn = model.links;
    const workbench = this.workbench ??= new DiagramCamera(graph, app);
    workbench.sync();
    this.explorer.sync();
    $("moduleList").length = 1;
    for (const n of model.nodes) $("moduleList").add(new Option(n.label, n.id));
    for (const button of document.querySelectorAll("[data-view]")) {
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
    const { timing } = this;
    if (timing?.active && timing.path) { timing.refresh(); timing.fit(); }
    else graph.fit();
    $("status").value = `${model.nodes.length} 个节点 · ${model.links.length} 条连接`;
  }

  syncLocation() {
    const { graph, player, timing } = this;
    if (!graph) return;
    const hash = new URLSearchParams();
    if (timing?.active) {
      hash.set("timing",timing.path?.id ?? timing.scenario.id);
      if (timing.moduleId) hash.set("tm",timing.moduleId);
      if (timing.fromReplay && player?.source !== "file") hash.set("tr","1");
    }
    if (player?.program && player.source !== "file") {
      hash.set("t", player.source);
      hash.set("c", String(player.k));
      if (player.replay.inst) {
        hash.set("r", String(player.replay.inst.inst));
        hash.set("rc", String(player.replay.cycleIndex));
        hash.set("rs", String(player.replay.stepIndex));
      }
    }
    const selection = timing?.active ? timing.previous.selection : graph.selected;
    if (selection) {
      if (graph.logic && !timing?.active) hash.set("logic", graph.logic.id);
      const key = { node: "n", link: "e", bundle: "b", net: "net", state: "g", logic:"logic" }[selection.kind];
      if (key) hash.set(key, selection.id);
      if (selection.kind === "bundle" && graph.expanded.has(selection.id)) hash.set("open", "1");
    }
    const action = $("content").querySelector(".action-snapshot");
    if (action && player?.program && player.source !== "file" && Number(action.dataset.actionCycle) === player.k)
      hash.set("a", action.dataset.inst + ":" + player.k);
    const url = new URL(location.href);
    url.hash = hash.toString();
    if (url.href !== location.href) history.replaceState(null, "", url);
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
    const display = () => {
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
      graph.select(null);
      graph.update();
    };
    bindWorkbenchMenus();
    $("inspectorClose").onclick = () => {
      if (this.timing?.active) { this.timing.close(); return; }
      watch.pinned.clear();
      graph.select(null);
    };
    const collapse = () => {
      const on = $("inspectorPanel").classList.toggle("is-collapsed");
      $("inspectorRail").hidden = !on;
      $("inspectorCollapse").setAttribute("aria-expanded", String(!on));
      $("inspectorCollapse").textContent = on ? "‹" : "›";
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
    $("gatingModeBtn").onclick = () =>
      graph.selected?.kind === "state" ? graph.select(null) : graph.select("state", this.architecture.stateId);
  }

  bindProgram() {
    const { graph, workbench } = this;
    let programSelection, programEdits;
    const player = this.player = new ProgramControls(
      this.architecture, this.topology.revision,
      (frame, k) => {
        this.timing?.updateReplay();
        const picked = $("content").querySelector(".action-snapshot");
        if (picked && Number(picked.dataset.actionCycle) !== k) picked.remove();
        const replay = player.replay.inst;
        const phase = replay?.cycles[player.replay.cycleIndex].phase.text ?? frame.name;
        const records = replay ? [replay.record] : frame.instructions.map(id => player.rowsById.get(id));
        const strip = $("eventStrip");
        strip.replaceChildren();
        addText(strip, "span", "T" + k + " · " + phase).className =
          "chip " + (frame.name === "Trap" ? "bad" : frame.actions[0]?.kind === "stall" ? "warn" : "good");
        for (const r of records) addText(strip, "span", "#" + r.id + " " + r.asm).className = "chip";
        if (replay) $("canvasLoad").textContent = "#" + replay.record.id + " · " + phase;
        if (graph.dataflow) graph.dataflow.duration = replay ? player.replay.stepMs() : 360 / Number($("speedSelect").value);
        graph.update();
        graph.sampledInternals();
        this.inspector.renderSamples();
        this.syncLocation();
      },
      (action, row, k) => {
        const id = action.module;
        if (graph.model.nodeById.has(id)) {
          graph.select("node", id);
          graph.reveal(id);
        } else if (this.architecture.stateId) graph.select("state", this.architecture.stateId);
        const panel = addText($("content"), "section", "");
        panel.className = "action-snapshot";
        panel.dataset.actionCycle = k;
        panel.dataset.inst = row.id;
        $("content").prepend(panel);
        addText(panel, "h3", "T" + k + " · " + action.label);
        addText(panel, "code", "#" + row.id + " · 0x" + row.pc + " · " + row.asm);
        if (player.program.transitionReason) addText(panel, "p", player.program.transitionReason(k));
        this.syncLocation();
      },
      message => { $("status").value = message; },
      {links:this.topology.links, flow:graph.dataflow, setMode(single) {
        workbench.setMode(single ? "single" : "program");
        if (single) {
          programSelection = graph.selected;
          programEdits = [$("edit").checked, $("editWiringToggle").checked];
          for (const id of ["edit","editWiringToggle"]) {
            $(id).disabled = true;
            $(id).checked = false;
          }
          $("edit").onchange();
          $("content").querySelector(".action-snapshot")?.remove();
          if (!graph.logic && $("wireVisibility").value !== "selection") graph.select(null);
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
  }

  async bindTiming() {
    const { architecture, topology, graph, player, workbench, app, designs } = this;
    let timingData;
    try {
      const response = await fetch(architecture.timing.url);
      if (response.ok) timingData = await response.json();
    } catch (error) { console.warn("Timing report unavailable", error); }
    const timing = this.timing = new WorkbenchTiming(architecture.timing, timingData, topology.revision, {
      views: architecture.views, scopes: architecture.scopes,
      graph, player, workbench, app, designs, nodes: topology.nodes, links: topology.links,
      sync: () => this.syncLocation(), variant: () => this.mode,
      changeView: (name, scope) => { $("scopeSelect").value = scope; this.showView(name,true); }
    });
    const timingButton = $("criticalPathBtn");
    timingButton.disabled = !timing.available;
    timingButton.title = timing.available ? "Explore register-to-register setup and hold across stages and corners" : "No timing report for this RTL revision";
    timingButton.onclick = () => timing.active ? timing.close() : timing.open();
    if (!player) return;
    for (const id of ["execModeBtn","replayBtn"]) {
      const normalClick = $(id).onclick;
      $(id).onclick = () => {
        if (!timing.active) { normalClick(); return; }
        timing.close();
        if (id === "replayBtn" && !player.replay.isOpen()) player.openReplay();
        if (id === "execModeBtn" && player.replay.isOpen()) player.replay.close();
      };
    }
    for (const id of ["traceSelect","traceFile"]) $(id).addEventListener("change", () => {
      if (timing.active) timing.close();
    }, true);
  }

  bindShortcuts() {
    const { app, graph, timing, player } = this;
    const themeKey = "proto-core-rtl-symbol-theme-v1";
    let theme = localStorage.getItem(themeKey) ?? "light";
    function applyTheme() {
      if (theme === "system") delete document.documentElement.dataset.theme;
      else document.documentElement.dataset.theme = theme;
      $("themeGlyph").textContent = theme === "light" ? "☼" : theme === "dark" ? "☾" : "◐";
      player?.redraw();
    }
    $("themeBtn").onclick = () => {
      theme = theme === "light" ? "dark" : theme === "dark" ? "system" : "light";
      localStorage.setItem(themeKey, theme);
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
        if (["z", "y"].includes(key)) {
          ev.preventDefault();
          this.layout.stepHistory(ev.shiftKey || key === "y");
        }
        return;
      }
      if (key === "escape") {
        graph.select(null);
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

  async restoreBookmark(bookmark) {
    const { graph, architecture, player, timing } = this;
    const source = bookmark.get("t");
    if (player) {
      const view = architecture.views.find(view => view.id === this.mode);
      await player.load(architecture.traces.some(trace => trace.id === source) ? source : view.trace ?? architecture.traces[0].id);
      const cycle = Number(bookmark.get("c"));
      if (Number.isSafeInteger(cycle) && cycle > 0) player.seek(cycle);
    }
    architecture.migrateBookmark?.(bookmark, this.mode, graph);
    const node = bookmark.get("n"),
      link = graph.linkEls.get(bookmark.get("e"))?.e,
      bundle = graph.linkEls.get(bookmark.get("b"))?.e;
    if (graph.model.logicGroups.has(bookmark.get("logic"))) graph.select("logic", bookmark.get("logic"));
    if (graph.nodeEls.has(node)) graph.select("node", node);
    else if (graph.model.links.some(e => e.classNet && e.classNet === bookmark.get("net"))) graph.select("net", bookmark.get("net"));
    else if (link) {
      if (link.bundle) graph.setBundleOpen(link.bundle, true);
      graph.select("link", link.id);
    } else if (bundle?.members) {
      if (bookmark.get("open") === "1") graph.setBundleOpen(bundle.id, true);
      graph.select("bundle", bundle.id);
    } else if (architecture.stateId && bookmark.get("g") === architecture.stateId) graph.select("state", architecture.stateId);
    if (!player) {
      if (bookmark.has("timing")) timing?.open(bookmark.get("timing"), false, bookmark.get("tm"));
      return;
    }
    const action = /^(\d+):(\d+)$/.exec(bookmark.get("a") ?? "");
    if (action && player.program?.actionsFor(+action[1], +action[2]).length) player.pickAction(+action[1], +action[2]);
    if (/^\d+$/.test(bookmark.get("r")) && player.openReplay(Number(bookmark.get("r")))) {
      const index = key => /^\d+$/.test(bookmark.get(key)) ? Number(bookmark.get(key)) : 0;
      player.replay.select(index("rc"), index("rs"));
    }
    player.stop();
    if (bookmark.has("timing")) timing?.open(bookmark.get("timing"), bookmark.get("tr")==="1", bookmark.get("tm"));
  }

  async start() {
    const { architecture, topology } = this;
    $("wireLegend").replaceChildren();
    for (const [layer, label] of Object.entries(architecture.layers))
      addText($("wireLegend"), "span", label).className = "reference-bundle layer-" + layer;
    $("sourceLabel").textContent = architecture.sourceLabel + " · " + topology.revision.slice(0, 7);
    const initial = new URLSearchParams(location.search);
    const bookmark = new URLSearchParams(location.hash.slice(1));
    const scope = architecture.scopes.find(scope => scope.id === initial.get("scope"));
    if (scope) $("scopeSelect").value = scope.id;
    $("edit").checked = initial.get("edit") === "1" || initial.get("authoring") === "1";
    const view = architecture.views.find(view => view.id === initial.get("view")) ?? architecture.views[0];
    this.showView(view.id);
    this.layout.bindEditing();
    this.bindBrowsing();
    $("gatingModeBtn").disabled = !architecture.stateId;
    if (!this.graph.dataflow) {
      $("flowToggle").disabled = true;
      $("flowToggle").checked = false;
      $("flowToggle").parentElement.title = "No transfer animation for this architecture";
    }
    if (architecture.traces?.length) this.bindProgram();
    else {
      for (const id of ["execModeBtn","replayBtn","prevBtn","nextBtn","playBtn","speedSelect","cycleSlider","traceSelect","traceFile","instToggle","cycleViewBtn","timelineToggle","flowToggle"]) {
        $(id).disabled = true;
        $(id).title = "No trace adapter for this architecture";
      }
      $("canvasMode").textContent = "STRUCTURE";
      $("canvasCycle").textContent = "No trace";
      this.app.querySelector(".live-state span").textContent = "STRUCTURE READY";
    }
    if (architecture.timing) await this.bindTiming();
    this.bindShortcuts();
    await this.restoreBookmark(bookmark);
  }
}

export async function startArchitectureWorkbench(architecture) {
  const [app, topology, ...views] = await Promise.all([
    mountWorkbench(architecture), readJson(architecture.topology), ...architecture.views.map(view => readJson(view.url))
  ]);
  const designs = Object.fromEntries(architecture.views.map((view, i) => [view.id, views[i]]));
  const session = new ArchitectureWorkbench(architecture, app, topology, designs);
  await session.start();
  return session;
}
