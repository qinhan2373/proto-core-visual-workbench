// Workbench chrome: semantic overview labels, stage headings and camera
// presets. All geometry is derived from the same layout; this layer never
// writes a module position or a wire route.
const SVG = "http://www.w3.org/2000/svg";
const $ = id => document.getElementById(id);
const el = (tag, attrs = {}, parent = null) => {
  const node = document.createElementNS(SVG, tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  parent?.appendChild(node);
  return node;
};

const FAMILY = {
  ifu: "control", dispatch: "control", decode: "control", scoreboard: "control", regfile: "control",
  fault_ctrl: "control", csr: "control", core: "control",
  alu: "execute", bru: "execute", mlu: "execute", dvu: "execute", lsu: "execute",
  itcm: "memory", dtcm: "memory", ibus_router: "memory", dbus_router: "memory",
  itcm_arbiter: "memory", axi_arbiter: "memory", ibus_to_axi: "memory", dbus_to_axi: "memory",
  icache: "memory", dcache: "memory", sram_sp: "memory", top: "external",
};

function familyOf(module, external) {
  if (external) return "external";
  return FAMILY[module] || "aux";
}

export class Workbench {
  constructor(graph, app) {
    this.graph = graph;
    this.app = app;
    this.layer = el("g", { class: "workbench-overlay" });
    graph.root.insertBefore(this.layer, graph.gTiming || null);
    this.stageLayer = el("g", { class: "overview-stages" }, this.layer);
    this.labelLayer = el("g", { class: "overview-labels" }, this.layer);
    this.labels = [];
    this.stages = [];
    graph.workbench = this;
    this.sync();
    this.bind();
  }

  bind() {
    const rememberWidth = width => {
      this._viewportWidth = width;
      if (this.graph.view.k < 0.34) this.update();
    };
    if (typeof ResizeObserver !== "undefined")
      new ResizeObserver(([entry]) => rememberWidth(entry.contentRect.width)).observe(this.graph.svg);
    else {
      const refresh = () => rememberWidth(this.graph.svg.clientWidth);
      requestAnimationFrame(refresh);
      window.addEventListener("resize", refresh);
    }
    document.querySelectorAll("[data-camera]").forEach(button => {
      button.addEventListener("click", () => this.setCamera(button.dataset.camera));
    });
    const panel = $("inspectorPanel");
    if (panel) {
      const refresh = () => this.update();
      new MutationObserver(refresh).observe(panel, { attributes: true, attributeFilter: ["hidden"] });
    }
  }

  sync() {
    this.stageLayer.innerHTML = "";
    this.labelLayer.innerHTML = "";
    this.stages = [];
    this.labels = [];
    if (!this.graph.nodeEls) return;

    (this.graph.layout.regions || []).forEach((region) => {
      if (!region.label) return;
      const [code, ...rest] = String(region.label).split("·").map(part => part.trim());
      const sub = rest.join(" · ");
      const stage = region.stage || (region.kind === "memory" ? "memory" : "");
      const area = region.area || (region.kind === "function" ? "control" : "");
      // Only the three real pipeline stages get a number. Memory is a
      // functional region; wb0 / wb1 are not regions at all.
      const name = stage && stage !== "memory" ? `${region.order} ${code}` : code;
      const group = el("g", {
        class: `overview-stage${stage ? ` stage-${stage}` : ""}${area ? ` area-${area}` : ""}`,
      }, this.stageLayer);
      el("text", { class: "overview-stage-name" }, group).textContent = name;
      if (sub) el("text", { class: "overview-stage-sub", x: name.length * 8 + 9 }, group).textContent = sub;
      this.stages.push({ group, x: region.x, y: region.y });
    });

    for (const [id, elements] of this.graph.nodeEls) {
      const node = elements.node;
      if (node?.representedBy) continue;
      const specimen = elements.geometry?.specimen;
      const name = node?.external ? "Top Ports" : node?.displayName || specimen?.title || node?.label || elements.cluster?.label || id.split(".").at(-1);
      const family = familyOf(node?.module, node?.external);
      const group = el("g", { class: `overview-label family-${family}` }, this.labelLayer);
      const width = Math.min(174, Math.max(42, name.length * 7.2 + 4));
      el("text", { class: "overview-name", x: 0, y: 4, "text-anchor": "middle" }, group).textContent = name;
      this.labels.push({ group, id, width, family, priority: family === "control" ? 0 : family === "execute" ? 1 : family === "memory" ? 2 : 3 });
    }
    for (const [id, elements] of this.graph.logicEls || []) {
      const helper = elements.helper;
      if (!helper) continue;
      const name = id === "wb0" ? "wb0 · Result select" : "wb1 · LSU";
      const group = el("g", { class: "overview-label family-writeback" }, this.labelLayer);
      const width = Math.min(174, Math.max(70, name.length * 7.2 + 4));
      el("text", { class: "overview-name", x: 0, y: 4, "text-anchor": "middle" }, group).textContent = name;
      this.labels.push({ group, id: `logic:${id}`, width, family: "writeback", priority: 1, helper });
    }
    this.update();
    this.atlas?.sync();
  }

  update() {
    if (!this.labels.length) return;
    const k = this.graph.view?.k || 1;
    const far = k < 0.34;
    this.app.classList.toggle("zoom-far", far);
    this.app.classList.toggle("zoom-mid", k >= 0.34 && k < 0.58);
    const scale = 1 / Math.max(0.02, k);
    // Stage headings stay screen-sized at every zoom; only the full module
    // nameplates are an overview treatment.
    this.labelLayer.style.display = far ? "" : "none";
    for (const stage of this.stages) {
      stage.group.setAttribute("transform", `translate(${stage.x},${stage.y}) scale(${scale}) translate(9,16)`);
    }
    const zoom = $("zoomReadout");
    if (zoom) {
      const text = `${Math.round(k * 100)}%`;
      if (zoom.textContent !== text) zoom.textContent = text;
    }
    this.setStats();
    this.atlas?.schedule();
    if (!far) return;
    // Reading the SVG box here forced a layout on every view tick; keep the
    // width from the last resize instead.
    const vw = this._viewportWidth;
    if (!vw) return; // The initial resize notification positions labels before paint.
    const accepted = [];
    const ordered = [...this.labels].sort((a, b) => a.priority - b.priority);
    for (const item of ordered) {
      if (item.group.classList.contains("camera-dim")) { item.group.style.display = "none"; continue; }
      const body = item.helper || this.graph.body(item.id);
      if (!body) { item.group.style.display = "none"; continue; }
      const cx = this.graph.view.x + (body.x + body.w / 2) * k;
      const cy = this.graph.view.y + (body.y + body.h / 2) * k;
      const labelScale = Math.max(0.72, Math.min(1, (body.w * k - 5) / item.width));
      const width = item.width * labelScale;
      let dx = 0;
      if (cx + width / 2 > vw - 8) dx = vw - 8 - (cx + width / 2);
      if (cx - width / 2 + dx < 8) dx += 8 - (cx - width / 2 + dx);
      const rect = { left: cx - width / 2 + dx, right: cx + width / 2 + dx, top: cy - 8, bottom: cy + 8 };
      const clash = accepted.some(other => rect.left < other.right - 3 && rect.right > other.left + 3 && rect.top < other.bottom - 2 && rect.bottom > other.top + 2);
      item.group.style.display = clash ? "none" : "";
      if (!clash) accepted.push(rect);
      item.group.setAttribute("transform", `translate(${body.x + body.w / 2 + dx / k},${body.y + body.h / 2}) scale(${scale * labelScale})`);
    }
  }

  viewChanged() { this.update(); }

  setStats() {
    const status = $("canvasStatus");
    if (!status) return;
    const nodes = this.graph.nodeEls?.size || 0;
    const links = this.graph.drawn?.length || 0;
    const text = `${nodes} modules · ${links} bundles · RTL ${this.graph.model?.s?.generator?.rtl_revision?.slice(0, 7) || ""}`;
    if (this._statsText === text) return;
    this._statsText = text;
    status.textContent = text;
  }

  clearCamera() {
    document.querySelectorAll("[data-camera]").forEach(button => button.classList.remove("on"));
    this.camera = null;
    for (const [, elements] of this.graph.nodeEls || []) elements.g.classList.remove("camera-dim");
    for (const [, elements] of this.graph.linkEls || []) elements.g.classList.remove("camera-dim");
    for (const { group } of this.labels) group.classList.remove("camera-dim");
    this.update();
  }

  cameraIds(kind = "all") {
    const all = [...(this.graph.nodeEls?.keys() || [])];
    if (kind === "core") return all.filter(id => id.startsWith("top.u_core.") && !id.endsWith(".u_fault_ctrl"));
    if (kind === "memory") return all.filter(id => !id.startsWith("top.u_core.") && id !== "top");
    if (kind === "fault") {
      const fault = new Set(["u_fault_ctrl", "u_ifu", "u_dispatch", "u_scoreboard", "u_bru", "u_csr", "u_lsu"]);
      return all.filter(id => id.startsWith("top.u_core.") && fault.has(id.slice("top.u_core.".length)));
    }
    return all;
  }

  cameraLabel(kind = "all") {
    return kind === "core" ? "core view" : kind === "memory" ? "memory view" : kind === "fault" ? "fault view" : "whole system";
  }

  restoreCamera(kind = "all") {
    const ids = this.cameraIds(kind);
    const focused = new Set(ids);
    if (kind === "core") { focused.add("wb0"); focused.add("wb1"); }
    this.camera = kind === "all" ? null : kind;
    for (const [id, elements] of this.graph.nodeEls || []) {
      elements.g.classList.toggle("camera-dim", kind !== "all" && !focused.has(id));
    }
    for (const { group, id } of this.labels) {
      const base = id.startsWith("logic:") ? null : id;
      group.classList.toggle("camera-dim", kind !== "all" && !!base && !focused.has(base));
    }
    for (const [id, elements] of this.graph.linkEls || []) {
      const d = this.graph.linkById(id);
      elements.g.classList.toggle("camera-dim", kind !== "all" && !!d && !(focused.has(d.a) && focused.has(d.b)));
    }
    document.querySelectorAll("[data-camera]").forEach(button => button.classList.toggle("on", button.dataset.camera === kind));
    const scope = $("canvasScope");
    if (scope) scope.textContent = this.cameraLabel(kind);
    this.update();
  }

  setHoverFocus(ids) {
    for (const { group, id } of this.labels) {
      const focus = !!ids?.has(id);
      group.classList.toggle("hover-focus", focus);
      group.classList.toggle("hover-dim",!!ids && !focus && !group.classList.contains("camera-dim") && group.style.display !== "none");
    }
  }

  /** "critical" | "single" | "program" (booleans kept for older callers). */
  setMode(mode) {
    const kind = mode === true || mode === "critical" ? "critical" : mode === "single" ? "single" : "program";
    const critical = kind === "critical";
    const label = $("canvasMode");
    if (label) label.textContent = critical ? "CRITICAL PATH" : kind === "single" ? "SINGLE INSTRUCTION" : "EXECUTION";
    const scope = $("canvasScope");
    if (scope) scope.textContent = critical ? "critical path scope" : this.cameraLabel(this.camera || "all");
    const title = document.querySelector(".canvas-title h2");
    if (title) title.textContent = critical ? "Critical path analysis" : kind === "single" ? "Single-instruction replay" : "Core microarchitecture";
    const context = document.querySelector(".canvas-context");
    if (context) context.classList.toggle("single", kind === "single");
  }

  setCycle(cycle) {
    const readout = $("canvasCycle");
    if (readout) readout.textContent = `cycle ${cycle}`;
  }

  setTrace(name) {
    const summary = $("sessionSummary");
    if (summary) summary.textContent = name || "demo";
  }

  setCamera(kind = "all") {
    const ids = this.cameraIds(kind);
    if (!ids.length) return;
    this.camera = kind;
    const panel = $("inspectorPanel");
    const panelWidth = panel?.hidden ? 0 : panel?.getBoundingClientRect().width || 0;
    const rect = this.graph.svg.getBoundingClientRect();
    const boxes = ids.map(id => this.graph.body(id)).filter(Boolean);
    // The writeback nodes are logic helpers below the core; leaving them out
    // clips the second hop of every writeback route.
    if (kind === "core" || kind === "all") {
      for (const entry of this.graph.logicEls?.values() || []) {
        if (!/^wb[01]$/.test(entry.helper.id)) continue;
        const h = entry.helper;
        boxes.push({ x: h.x, y: h.y, w: h.w, h: h.h });
      }
    }
    if (this.app.classList.contains("stages-on") && (kind === "core" || kind === "all")) {
      boxes.push(...(this.graph.cameraRegions ?? this.graph.layout.regions ?? []).filter(r => kind === "all" || r.kind === "stage"));
    }
    if (kind === "all") {
      // Long control returns can turn outside the outermost module.
      for (const route of this.graph.routes || []) {
        for (const { x, y } of route.points) boxes.push({ x, y, w: 0, h: 0 });
      }
    }
    const x0 = Math.min(...boxes.map(b => b.x)) - 80;
    const stageCamera = kind === "core" && this.app.classList.contains("stages-on");
    const y0 = Math.min(...boxes.map(b => b.y)) - (stageCamera ? 0 : 90);
    const x1 = Math.max(...boxes.map(b => b.x + b.w)) + 80;
    const y1 = Math.max(...boxes.map(b => b.y + b.h)) + (stageCamera ? 0 : 80);
    const width = Math.max(160, rect.width - panelWidth - 34);
    // Leave the first heading below Instructions and the last row above the legend.
    const topInset = stageCamera ? 84 : 10, bottomInset = stageCamera ? 26 : 10;
    const height = Math.max(1, rect.height - topInset - bottomInset);
    const k = Math.min(width / Math.max(1, x1 - x0), height / Math.max(1, y1 - y0), 1.4);
    const target = { k: Math.max(0.04, k), x: (width - (x1 - x0) * k) / 2 - x0 * k + 12, y: topInset + (height - (y1 - y0) * k) / 2 - y0 * k };
    const focused = new Set(ids);
    // The writeback nodes are logic helpers, not nodeEls; keep their routes in
    // the Core camera instead of dimming the final hop to Regfile.
    if (kind === "core") { focused.add("wb0"); focused.add("wb1"); }
    for (const [id, elements] of this.graph.nodeEls || []) {
      elements.g.classList.toggle("camera-dim", kind !== "all" && !focused.has(id));
    }
    for (const { group, id } of this.labels) {
      const base = id.startsWith("logic:") ? null : id;
      group.classList.toggle("camera-dim", kind !== "all" && !!base && !focused.has(base));
    }
    for (const [id, elements] of this.graph.linkEls || []) {
      const d = this.graph.linkById(id);
      elements.g.classList.toggle("camera-dim", kind !== "all" && !!d && !(focused.has(d.a) && focused.has(d.b)));
    }
    this.graph.setCameraView(target);
    const scope = $("canvasScope");
    if (scope) scope.textContent = this.cameraLabel(kind);
    document.querySelectorAll("[data-camera]").forEach(button => button.classList.toggle("on", button.dataset.camera === kind));
  }
}

export function bindWorkbenchMenus() {
  // Popovers are native <details>, but only one may be open at a time.
  document.querySelectorAll("details.app-menu, details.session-menu").forEach(menu => {
    menu.addEventListener("toggle", () => {
      if (!menu.open) return;
      document.querySelectorAll("details.app-menu[open], details.session-menu[open]").forEach(other => {
        if (other !== menu) other.open = false;
      });
    });
  });
  document.addEventListener("pointerdown", event => {
    if (event.target.closest("details.app-menu, details.session-menu")) return;
    document.querySelectorAll("details.app-menu[open], details.session-menu[open]").forEach(menu => { menu.open = false; });
  });
  document.querySelectorAll("[data-proxy]").forEach(button => button.addEventListener("click", () => {
    document.getElementById(button.dataset.proxy)?.click();
    button.closest("details")?.removeAttribute("open");
  }));
  $("shortcutsBtn").addEventListener("click", () => { $("shortcutSheet").hidden = false; });
  $("shortcutClose").addEventListener("click", () => { $("shortcutSheet").hidden = true; });
  $("shortcutSheet").addEventListener("click", event => { if (event.target === $("shortcutSheet")) $("shortcutSheet").hidden = true; });
  const notice = $("layoutNotice");
  const noticeText = notice.querySelector("output") || notice;
  const fullscreen = $("fullscreenBtn");
  const root = document.documentElement;
  const syncFullscreen = () => {
    const active = document.fullscreenElement === root;
    fullscreen.setAttribute("aria-pressed", String(active));
    fullscreen.disabled = !document.fullscreenEnabled && !active;
    fullscreen.title = fullscreen.disabled ? "Fullscreen unavailable in this browser context"
      : active ? "Exit fullscreen (Esc)" : "Enter fullscreen";
  };
  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement === root) await document.exitFullscreen();
      else await root.requestFullscreen();
    } catch (error) {
      noticeText.textContent = "Fullscreen unavailable · " + error.message;
    }
  };
  syncFullscreen();
  document.addEventListener("fullscreenchange", syncFullscreen);
  fullscreen.addEventListener("click", toggleFullscreen);
  window.addEventListener("keydown", event => {
    if (event.key !== "Escape" || document.fullscreenElement !== root) return;
    // Some browsers deliver Escape to the page. Exit before the inspector or replay consumes it.
    event.stopPropagation();
    event.preventDefault();
    toggleFullscreen();
  }, true);
  let noticeTimer = 0, noticeFade = 0;
  const armNoticeFade = () => {
    clearTimeout(noticeTimer); clearTimeout(noticeFade);
    notice.classList.remove("fade");
    if (!notice.textContent.trim()) return;
    noticeTimer = setTimeout(() => {
      notice.classList.add("fade");
      noticeFade = setTimeout(() => { noticeText.textContent = ""; notice.classList.remove("fade"); }, 380);
    }, 3000);
  };
  new MutationObserver(armNoticeFade).observe(notice, { childList: true, subtree: true, characterData: true });
  armNoticeFade();
}
