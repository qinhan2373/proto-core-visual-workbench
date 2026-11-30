import { bindLanguage, caption, onLanguage, phrase } from "./workbench-i18n.js?v=5e832a8284d1e9ce";

export function reflectCycleFocus(svg,toggle) {
  const enabled = !toggle.disabled && toggle.dataset.enabled === "true";
  toggle.setAttribute("aria-pressed",String(enabled));
  svg.classList.toggle("mc-cycle-focus",enabled);
}

export function arrangeWorkbench(app) {
  const find = selector => app.querySelector(selector);
  const byId = id => find("#" + id);
  const element = (tag, cls) => Object.assign(document.createElement(tag), {className:cls});
  const header = find(".topbar"), dock = find(".toolband");
  app.classList.add("atlas-collapsed");
  byId("atlasToggle").setAttribute("aria-expanded", "false");

  const views = element("details", "mc-views app-menu");
  const current = element("summary", ""), choices = element("div", "popover");
  views.append(current, choices);
  for (const button of app.querySelectorAll("[data-view]")) choices.append(button);
  const refreshView = () => {
    const active = choices.querySelector('[aria-pressed="true"]') ?? choices.firstElementChild;
    for (const button of choices.children) {
      if (button.dataset.view === "normal") button.textContent = phrase("Base Datapath","Base Datapath");
      if (button.dataset.view === "traps") button.textContent = phrase("With Traps","With Traps");
    }
    current.textContent = active.textContent + " ▾";
  };
  new MutationObserver(refreshView).observe(choices, {subtree:true,attributes:true,attributeFilter:["aria-pressed"]});
  choices.addEventListener("click", () => { views.open = false; });
  find(".brand h1").textContent = "Proto-Core · Multi-Cycle";
  find(".brand").after(views);
  const modes = find(".mode-switch");
  views.after(modes);
  const lang = element("button","ghost");
  lang.id = "languageBtn";
  byId("fullscreenBtn").before(lang, byId("themeBtn"));
  byId("themeBtn").className = "icon ghost";
  byId("themeBtn").replaceChildren(byId("themeGlyph"));
  const traceLabel = element("span","");
  byId("sessionSummary").before(traceLabel);
  byId("sessionSummary").hidden = true;
  byId("atlasRail").querySelector(".atlas-search").after(byId("moduleList"));
  const display = find(".atlas-layers .popover");
  display.prepend(find(".scope-label"));
  for (const option of byId("scopeSelect").options) caption(option,option.textContent);
  const advanced=element("details","mc-advanced"),advancedLabel=element("summary","");
  const wireToggles = [byId("viaToggle"), byId("systemWiresToggle")];
  wireToggles[1].parentElement.after(wireToggles[0].parentElement);
  display.append(advanced);
  advanced.append(advancedLabel,byId("logicView").parentElement);
  display.append(byId("spotlightToggle").parentElement, byId("flowToggle").parentElement, byId("collapseSignalsBtn"));

  const displaySections = [
    ["视图范围", "View scope", [byId("scopeSelect").parentElement, advanced]],
    ["画面元素", "Canvas elements", ["moduleStyleToggle","stageToggle","spotlightToggle"].map(id=>byId(id).parentElement)],
    ["连线与动效", "Wires and motion", [
      ...["wireVisibility","wireContrast","directionToggle","systemWiresToggle","viaToggle","quietToggle","flowToggle"].map(id=>byId(id).parentElement),
      byId("restoreHiddenWires"),byId("collapseSignalsBtn")
    ]]
  ].map(([zh,en,controls])=>{
    const group=element("section","mc-display-section"), heading=element("h3","");
    display.append(group); group.append(heading,...controls);
    return [heading,zh,en];
  });

  const light = element("button","ghost");
  light.id = "cycleFocusToggle";
  light.type = "button";
  light.dataset.enabled = "true";
  light.setAttribute("aria-pressed","true");
  const allWires = element("button","ghost");
  allWires.id = "allWiresBtn";
  allWires.type = "button";
  const syncWires = () => allWires.setAttribute("aria-pressed", String(wireToggles.every(input => input.checked)));
  allWires.onclick = () => {
    const checked = !wireToggles.every(input => input.checked);
    for (const input of wireToggles) input.checked = checked;
    for (const input of wireToggles) input.dispatchEvent(new Event("change", {bubbles:true}));
  };
  for (const input of wireToggles) input.addEventListener("change", syncWires);
  syncWires();
  find(".atlas-layers").before(light, allWires);
  light.addEventListener("click", () => {
    light.dataset.enabled = String(light.dataset.enabled !== "true");
    syncLight();
  });
  byId("wireContrast").addEventListener("change", () => {
    light.dataset.enabled = "false";
    syncLight();
  });
  function syncLight() {
    reflectCycleFocus(byId("graph"),light);
  }
  const legend = element("details", "mc-legend app-menu"), legendLabel = element("summary", "");
  legend.append(legendLabel, byId("wireLegend"));
  find(".view-controls").append(legend);
  const toggles = element("div", "mc-canvas-nav");
  const camera = find(".canvas-tools");
  const focus = element("button","ghost");
  focus.id = "focusCycleBtn";
  camera.prepend(focus);
  camera.before(toggles);
  const drawers = element("div","mc-drawer-tools");
  drawers.append(byId("instToggle"),byId("atlasToggle"));
  toggles.append(drawers,camera);
  byId("atlasToggle").addEventListener("click", () => {
    if (!app.classList.contains("inst-collapsed")) byId("instToggle").click();
  }, true);
  byId("instToggle").addEventListener("click", () => {
    if (app.classList.contains("inst-collapsed") && !app.classList.contains("atlas-collapsed")) byId("atlasToggle").click();
  }, true);
  const skip = element("button","icon");
  skip.id="skipWaitBtn"; skip.type="button"; skip.textContent="⇥";
  byId("nextBtn").after(skip);
  const track=element("span","mc-cycle-track"), rail=element("span","mc-cycle-rail"), slider=byId("cycleSlider");
  rail.id="cycleRail"; rail.setAttribute("aria-hidden","true");
  slider.before(track); track.append(rail,slider);
  const collapse=element("button","ghost");
  collapse.id="timelineCollapseBtn"; collapse.type="button"; collapse.textContent="▾";
  find(".timeline-tools").append(collapse);
  collapse.onclick=()=>byId("cycleViewBtn").click();
  const panel = byId("inspectorPanel");
  new ResizeObserver(() => {
    if (!panel.hidden && !panel.classList.contains("is-collapsed")) app.style.setProperty("--mc-panel-width",panel.offsetWidth+"px");
  }).observe(panel);
  const labels = [
    ...displaySections,
    [advancedLabel,"高级 / 局部逻辑","Advanced / local logic"],[focus,"聚焦当拍","Frame cycle"],[light,"当拍高亮","Cycle focus"],[allWires,"完整连线","All wires"],[find('[data-camera="fault"]'),"Trap","Trap"],
    [byId("wireVisibility").parentElement.firstChild,"连线","Wires"],
    [byId("wireContrast").parentElement.firstChild,"非活动线","Wire contrast"],
    [byId("logicView").parentElement.firstChild,"局部逻辑","Local logic"],
    ...[["按图层","By layer"],["仅所选项","Selection only"],["全部隐藏","Hide all"]].map((pair,i)=>[byId("wireVisibility").options[i],...pair]),
    ...[["正常显示","Full color"],["淡化空闲线","Dim inactive"],["淡化次要线","Dim secondary"]].map((pair,i)=>[byId("wireContrast").options[i],...pair]),
    [find(".shortcut-head strong"),"快捷键","Keys & Controls"],
    ...[["上一拍 / 下一拍","Previous / next cycle"],["播放 / 暂停","Play / pause"],["适配画布","Fit to canvas"],
      ["开关数据流动画","Dataflow on / off"],["退出回放或关闭详情","Exit Replay / close details"],["缩放","Zoom"],
      ["平移画布","Pan"]].map((pair,i)=>[find(".shortcut-grid").children[i*2+1],...pair]),
    [byId("stageToggle").nextElementSibling,"数据通路分区","Datapath regions"],
    [byId("moduleStyleToggle").nextElementSibling,"模块图符","Module symbols"],
    [byId("systemWiresToggle").nextElementSibling,"系统信号","System sideband wires"],
    [byId("directionToggle").nextElementSibling,"信号方向","Signal directions"],
    [byId("viaToggle").nextElementSibling,"全部辅助线","All auxiliary wires"],
    [find(".atlas-layers .popover-eyebrow"),"显示选项","Display and signals"],
    [find(".inst-foot"),"点击指令跳至取指拍，▶ 回放该指令","Click an instruction to jump to fetch · ▶ replay"],
    [traceLabel,"Trace ▾","Traces ▾"],[legendLabel,"图例","Legend"],
    [find(".atlas-layers summary"),"显示 ▾","Display ▾"],[byId("execModeBtn"),"程序","Program"],
    [byId("replayBtn"),"回放","Replay"],[byId("criticalPathBtn"),"时序","Timing"],
    [byId("cycleViewBtn"),"时间轴","Timeline"],[byId("atlasToggle"),"模块","Modules"],
    [find(".inst-wrap h2"),"指令流","Instructions"],[find(".atlas-rail-head h2"),"模块","Modules"],
    [find(".session-popover a"),"模块列表 ↗","Module catalog ↗"],
    [find(".session-popover .field-line span"),"内置 Trace","Sample trace"],
    [find(".scope-label span"),"范围","Scope"],[byId("quietToggle").nextElementSibling,"仅看活动信号","Active signals only"],
    [byId("flowToggle").nextElementSibling,"数据流动画","Transfer animation"],
    [byId("spotlightToggle").nextElementSibling,"聚焦所选模块","Spotlight selection"],
    [find(".session-popover .file-btn").firstChild,"导入 JSON","Import JSON"]
  ];
  const replayLabels = [
    ["rpPrev","‹ 上一拍","‹ Prev"],["rpNext","下一拍 ›","Next ›"],["rpStepPrev","‹ 上一步","‹ Step"],
    ["rpStepNext","下一步 ›","Step ›"],["rpReset","↺ 重播","↺ Restart"],["rpProgram","返回程序","Program"]
  ];
  function playLabel() {
    const b = byId("rpPlay");
    if (!b) return;
    const value = b.classList.contains("on") ? phrase("❚❚ 暂停","❚❚ Pause") : phrase("▶ 播放","▶ Play");
    if (b.textContent !== value) b.textContent = value;
  }
  const update = () => {
    for (const [id,zh,en] of replayLabels) {
      const button = byId(id);
      if (button) button.textContent = phrase(zh,en);
    }
    playLabel();
    skip.title=skip.ariaLabel=phrase("跳过连续等待","Skip wait");
    collapse.title=collapse.ariaLabel=phrase("收起时间轴","Collapse timeline");
    for (const [node,zh,en] of labels) node.textContent = phrase(zh,en);
    const inst = byId("instToggle");
    inst.textContent = phrase("指令流","Instructions");
    inst.title = phrase("展开或收起指令流","Show or hide instructions");
    lang.textContent = "中 / EN";
    lang.title = phrase("切换为英文","Switch to Chinese");
    lang.setAttribute("aria-label",lang.title);
    byId("themeBtn").title = phrase("切换浅色或深色","Switch light or dark theme");
    byId("atlasSearch").placeholder = phrase("查找模块…","Find a module…");
    byId("atlasSearch").setAttribute("aria-label",byId("atlasSearch").placeholder);
    for (const [id,zh,en] of [
      ["prevBtn","上一拍 (←)","Previous cycle (←)"],["nextBtn","下一拍 (→)","Next cycle (→)"],
      ["playBtn","播放或暂停（空格）","Play or pause (Space)"],["cycleViewBtn","展开或收起时间轴","Show or hide Timeline"],
      ["fitBtn","适配画布 (F)","Fit whole graph (F)"],["focusCycleBtn","聚焦本拍参与的模块","Frame active modules in this cycle"],
      ["gatingModeBtn","查看 FSM 状态与采样条件","Inspect FSM state and sampled conditions"],
      ["execModeBtn","查看整个程序的真实周期","Explore the whole program by cycle"],
      ["replayBtn","逐步回放一条动态指令","Replay a single dynamic instruction"],
      ["shortcutsBtn","快捷键 (?)","Keyboard shortcuts (?)"],["traceSelect","选择内置 Trace","Select sample trace"]
    ]) if (!byId(id).disabled) byId(id).title = phrase(zh,en);
    allWires.title = phrase("显示或隐藏全部辅助线与系统信号","Show or hide all auxiliary and system wires");
    light.title = phrase("突出本拍活动，复位、时序及编辑时暂停","Highlight cycle activity, suspended in reset, timing and edit modes");
    refreshView();
  };
  new MutationObserver(() => {
    const inst = byId("instToggle");
    inst.textContent = phrase("指令流","Instructions");
    inst.title = phrase("展开或收起指令流","Show or hide instructions");
  }).observe(byId("instToggle"), {attributes:true,attributeFilter:["aria-expanded"]});
  app.addEventListener("workbench-controls-ready", () => {
    update();
    new MutationObserver(playLabel).observe(byId("rpPlay"),{childList:true,attributes:true,attributeFilter:["class"]});
  },{once:true});
  installDisabledHints(app);
  onLanguage(update);
  bindLanguage(lang);
  update();
}
// Match the reason to the disabled control. Watch only controls, outside SVG animation layers.
function installDisabledHints(app) {
  const reasons = {
    restoreLayoutBtn:"没有可恢复的布线版本 / No previous wiring snapshot",
    resetNode:"此模块沿用参考布局 / Module already uses its reference layout",
    undo:"没有可撤销的布局操作 / No layout edit to undo",
    redo:"没有可重做的布局操作 / No layout edit to redo",
    undoWiringBtn:"没有可撤销的布线操作 / No wiring edit to undo",
    redoWiringBtn:"没有可重做的布线操作 / No wiring edit to redo",
    expandEditRouteBtn:"请先在布线模式选择可展开的线束 / Select a bundle in Wiring",
    addWireBendBtn:"请先选择可编辑的线段 / Select an editable wire segment",
    straightenWireBtn:"请先选择可编辑的线段 / Select an editable wire segment",
    straightenAllWireBtn:"请先开启布线编辑 / Enable Wiring first",
    edit:"回放时锁定布局 / Layout is locked during replay",
    editWiringToggle:"回放时锁定布线 / Wiring is locked during replay",
    replayBtn:"轨迹没有可回放的指令 / No instruction is available to replay",
    focusCycleBtn:"本拍没有可聚焦的可见模块 / No visible active module at this cycle",
    cycleFocusToggle:"当拍高亮需要阅读模式下的活动采样 / Cycle focus requires an active sample in reader mode",
    criticalPathBtn:"没有与当前 RTL 匹配的报告 / No matching RTL timing report",
  };
  const replayHints = {
    rpPrev:["上一拍（←）","Previous cycle (←)","已到指令首拍","First cycle of this instruction"],
    rpNext:["下一拍（→）","Next cycle (→)","已到指令末拍","Last cycle of this instruction"],
    rpStepPrev:["上一步（Shift+←）","Previous step in this cycle (Shift+←)","已到第一步","First replay step"],
    rpStepNext:["下一步（Shift+→）","Next step in this cycle (Shift+→)","已到最后一步","Last replay step"]
  };
  onLanguage(()=>app.querySelectorAll("#replayPanel button").forEach(update));
  const plainTitles = new WeakMap();
  function update(button) {
    const hint=replayHints[button.id];
    if (hint) {
      button.title=button.disabled ? phrase(hint[2],hint[3]) : phrase(hint[0],hint[1]);
      return;
    }
    if (!button.disabled) {
      if (plainTitles.has(button)) { button.title = plainTitles.get(button); plainTitles.delete(button); }
      return;
    }
    if (!plainTitles.has(button)) plainTitles.set(button,button.title);
    const reason = reasons[button.id] ?? (button.dataset.camera === "fault" ?
      "当前视图未显示异常模块，请切换 With Traps / Select With Traps to show exception modules" :
      button.dataset.camera ? "当前范围未显示此组模块 / No modules from this camera in the current scope" :
      button.closest(".state-seek") ? "尚无可跳转的状态变化，或正在回放 / No state change in this direction, or replay is active" :
      button.closest(".mc-clock-history") ? "无更早采样 / No earlier sample" :
      "当前采样或所选项无可用操作 / Action unavailable for the current sample or selection");
    if (button.title !== reason) button.title = reason;
  }
  const observer = new MutationObserver(records => {
    for (const record of records) {
      if (record.type === "attributes") update(record.target);
      else for (const node of record.addedNodes) {
        if (!(node instanceof HTMLElement)) continue;
        if (node.matches("button:disabled")) update(node);
        node.querySelectorAll("button:disabled").forEach(update);
      }
    }
  });
  for (const host of app.querySelectorAll(".topbar,.toolband,.mc-canvas-nav,#wiringToolbar,#inspectorPanel,#replayPanel"))
    observer.observe(host,{subtree:true,childList:true,attributes:true,attributeFilter:["disabled"]});
  app.querySelectorAll("button:disabled").forEach(update);
}
