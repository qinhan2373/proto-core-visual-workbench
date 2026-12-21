export async function loadWorkbenchShell() {
  const response = await fetch(new URL("../workbench-shell.html?v=timeline-perf-1", import.meta.url));
  if (!response.ok) throw Error("RTL workbench HTTP " + response.status);
  const source = new DOMParser().parseFromString(await response.text(), "text/html");
  // Keep the cascade and cache versions identical and wait for text metrics
  // before the canvas positions its labels and hit targets.
  const extraStyles = document.getElementById("architectureStyles");
  const pageStyles = Array.from(document.querySelectorAll("link[data-workbench-style]"), sheet =>
    new Promise((resolve, reject) => {
      sheet.onload = resolve;
      sheet.onerror = () => reject(Error("Stylesheet · " + sheet.getAttribute("href")));
      sheet.rel = "stylesheet";
    }));
  await Promise.all([...pageStyles, ...Array.from(source.querySelectorAll('head link[rel="stylesheet"]'), original =>
    new Promise((resolve,reject)=>{
      const sheet=document.importNode(original,true);
      sheet.onload=resolve;
      sheet.onerror=()=>reject(Error("工作台样式加载失败 · "+sheet.getAttribute("href")));
      document.head.insertBefore(sheet, extraStyles);
    })
  )]);
  const template = source.querySelector("#workbench").content;
  return {
    app: document.importNode(template.querySelector(".app"), true),
    tip: document.importNode(template.querySelector("#tooltip"), true)
  };
}

let prefetchedShell;
export function prefetchWorkbenchShell() {
  prefetchedShell ??= loadWorkbenchShell();
  // The entry point reports the original failure when it mounts the shell.
  prefetchedShell.catch(() => {});
}

export async function mountWorkbench(architecture) {
  document.body.classList.add("rtl-workbench");
  const shell = prefetchedShell ?? loadWorkbenchShell();
  prefetchedShell = undefined;
  const { app, tip } = await shell;
  const get = (id) => app.querySelector("#" + id);
  for (const id of [
    "criticalListBtn",
    "criticalInspectorBtn",
    "pathList",
    "timingBar"
  ])
    get(id)?.remove();
  get("criticalPathBtn").textContent = "Timing";
  get("criticalPathBtn").disabled = true;
  const modes = app.querySelector(".mode-switch");
  for (const {id: name, label} of architecture.views.filter(view => !view.detail)) {
    const button = document.createElement("button");
    button.className = "mode-button";
    button.dataset.view = name;
    button.textContent = label;
    modes.append(button);
  }
  if (architecture.views.some(view => view.detail)) {
    const back = document.createElement("button");
    back.id = "detailViewBack";
    back.className = "mode-button";
    back.hidden = true;
    modes.append(back);
  }
  get("gatingModeBtn").textContent = architecture.stateLabel ?? "State conditions";
  get("gatingModeBtn").title = architecture.stateHint ?? "Current control state and sampled conditions";
  if (architecture.controller) {
    const button = get("gatingModeBtn");
    button.setAttribute("aria-controls","inspectorPanel");
    const state = document.createElement("span");
    state.id = "corePhase";
    button.append(" ",state);
    const group = button.parentElement;
    group.classList.add("core-state-entry");
    app.querySelector(".playback-controls").after(group);
  }
  const activity = document.createElement("span");
  activity.id = "cycleActivity";
  activity.hidden = true;
  activity.title = "连线颜色表示信号类型。带光晕的线和模块参与了这一拍。琥珀色光晕表示正在等待 ready。连线数按当前可见范围统计。";
  get("canvasLoad").after(activity);
  get("flowToggle").parentElement.title = "沿连线显示传输的数据。关闭动画后仍可查看当拍活动的连线和模块。";
  get("scopeSelect").replaceChildren(
    ...architecture.scopes.map(scope => new Option(scope.label, scope.id))
  );
  get("sourceLabel").textContent = architecture.sourceLabel;
  get("canvasLoad").textContent = architecture.id;
  get("canvasMode").textContent = "PROGRAM";
  app.querySelector(".atlas-rail-head h2 span").textContent = architecture.label;
  const peer = get("sessionMenu").querySelector("a");
  peer.href = architecture.peer.href;
  peer.textContent = architecture.peer.label;
  app.querySelector(".popover-note").textContent = architecture.traceNote;
  get("stageToggle").nextElementSibling.textContent = "Datapath regions";
  get("stageToggle").parentElement.title = "Show the core datapath and system regions";
  app.querySelector('[data-camera="core"]').textContent = "Core";
  app.querySelector('[data-camera="core"]').title = "Core datapath and writeback";
  const inspector = document.createElement("div");
  inspector.id = "content";
  get("inspector").append(inspector);
  const status = document.createElement("output");
  status.id = "status";
  get("layoutNotice").append(status);
  const select = document.createElement("select");
  select.id = "moduleList";
  select.ariaLabel = "Locate module";
  select.add(new Option("Find module…", ""));
  modes.after(select);
  get("spotlightToggle").parentElement.title = "Select a module or wire to dim unrelated modules and connections";
  const wires = document.createElement("label");
  wires.className = "field-line";
  wires.textContent = "Wires";
  const visibility = document.createElement("select");
  visibility.id = "wireVisibility";
  visibility.title = "Selection only shows the wires of the module or connection you select";
  visibility.append(new Option("By layer", "all"), new Option("Selection only", "selection"), new Option("Hide all", "none"));
  wires.append(visibility);
  const restore = document.createElement("button");
  restore.id = "restoreHiddenWires";
  restore.className = "menu-action";
  restore.hidden = true;
  const contrastLabel = document.createElement("label");
  contrastLabel.className = "field-line";
  contrastLabel.textContent = "Wire contrast";
  const contrast = document.createElement("select");
  contrast.id = "wireContrast";
  contrast.append(new Option("Full color", "full"), new Option("Dim inactive", "inactive"), new Option("Dim secondary", "secondary"));
  contrastLabel.append(contrast);
  get("dimWiresToggle").closest("label").replaceWith(wires, contrastLabel, restore);
  const contrastKey = `vis-flow:${architecture.id}:wire-contrast`;
  contrast.value = localStorage.getItem(contrastKey) ?? "full";
  if (contrast.selectedIndex < 0) contrast.selectedIndex = 0;
  app.dataset.wireContrast = contrast.value;
  contrast.onchange = () => {
    app.dataset.wireContrast = contrast.value;
    localStorage.setItem(contrastKey, contrast.value);
  };
  get("systemWiresToggle").checked = true;
  const secondary = get("viaToggle");
  secondary.nextElementSibling.textContent = "All auxiliary wires (audit)";
  secondary.parentElement.title = "Show every auxiliary dependency together in the overview";
  app.querySelector('[data-proxy="viaToggle"]').textContent = "All auxiliary wires";
  const logicLabel = document.createElement("label");
  logicLabel.className = "field-line";
  logicLabel.textContent = "Local logic";
  const logic = document.createElement("select");
  logic.id = "logicView";
  logic.ariaLabel = "Inspect local RTL logic";
  logicLabel.append(logic);
  contrastLabel.after(logicLabel);
  const editing = get("editWiringToggle").closest("label").cloneNode(true);
  editing.querySelector("input").id = "edit";
  editing.querySelector("span").textContent = "Move modules";
  editing.title = "Drag modules and their connected wires";
  const layoutMenu = app.querySelector(".layout-menu .popover");
  layoutMenu
    .querySelector(".popover-eyebrow")
    .after(editing, get("editWiringToggle").closest("label"), get("arrangeSignalsBtn"));
  get("arrangeSignalsBtn").textContent = "Arrange expanded wires";
  get("arrangeSignalsBtn").className = "menu-action";
  const query = new URLSearchParams(location.search);
  if (["edit","authoring"].some(key => query.get(key) === "1")) document.documentElement.dataset.authoring = "1";
  else delete document.documentElement.dataset.authoring;
  get("resetLayoutBtn").textContent = "Reset to reference layout";
  for (const [id, label] of [
    ["undo", "Undo layout edit"],
    ["redo", "Redo layout edit"]
  ]) {
    const b = document.createElement("button");
    b.className = "menu-action";
    b.id = id;
    b.textContent = label;
    get("resetLayoutBtn").before(b);
  }
  const cols = app.querySelectorAll(".inst-head span");
  cols[4].textContent = "fetch";
  cols[4].title = "First fetch cycle";
  cols[5].textContent = "+cy";
  cols[5].title = "Cycles until completion";
  cols[6].textContent = "wait";
  cols[6].title = architecture.waitLabel ?? "Wait cycles";
  app.querySelector(".inst-foot").textContent = "Click a row to jump to fetch · ▶ replay instruction";
  const stages = architecture.stages;
  for (const id of ["compactLegend", "detailLegend"]) {
    const legend = get(id),
      hint = legend.querySelector(".hint");
    legend.replaceChildren(
      ...stages.map(([glyph, label, color]) => {
        const key = document.createElement("span"),
          dot = document.createElement("i");
        dot.style.background = "var(" + color + ")";
        if (id === "detailLegend") key.className = "pd-key";
        key.append(dot, id === "detailLegend" ? label : glyph + " " + label);
        return key;
      }),
      hint
    );
  }
  get("shortcutSheet").querySelector(".shortcut-grid").children[1].textContent = "Previous / next cycle";
  get("shortcutSheet").querySelector(".shortcut-grid").children[9].textContent = "Exit Replay / close details";
  get("shortcutDragHelp").textContent = "Pan · drag a module in Move modules";
  if (architecture.id === "multi-cycle") {
    const { arrangeWorkbench } = await import("./multi-workbench-ui.js?v=5e832a8284d1e9ce");
    arrangeWorkbench(app);
  }
  architecture.arrangeShell?.(app);
  const boot = document.getElementById("boot");
  if (boot && document.body.classList.contains("single-issue")) app.inert = true;
  document.body.replaceChildren(...(boot ? [boot] : []), app, tip);
  return app;
}
