const BODY_MARKUP = `    <div class="architecture-demo-body">
      <section class="architecture-demo-now">
        <div class="architecture-demo-now-head"><span class="architecture-demo-stage-badge" id="architecture-demo-now-stage">IF</span><strong id="architecture-demo-now-title"></strong><span class="architecture-demo-now-index" id="architecture-demo-now-index"></span></div>
        <p id="architecture-demo-now-detail"></p>
        <div id="architecture-demo-wait" hidden></div>
        <div class="architecture-demo-outcome" aria-label="本周期结果"></div>
      </section>
      <section class="architecture-demo-modules">
        <div class="architecture-demo-section-head"><span>本周期参与模块</span><small id="architecture-demo-module-count"></small></div>
        <div id="architecture-demo-module-list"></div>
      </section>
      <section class="architecture-demo-changes">
        <div class="architecture-demo-section-head"><span>状态变化</span><small>RTL 采样</small></div>
        <div id="architecture-demo-change-list"></div>
      </section>
    </div>
`;

import { colors, escape } from "./modules.js";
import {
  internalModuleIds,
  internalTitles,
  moduleInternalState,
} from "./module-state-model.js";
import {
  renderInternalView,
  renderCompactInternals,
} from "./module-state-views.js";
import {
  executionDemos,
  executionDemoById,
  demoSource,
  demoMetrics,
  demoModuleState,
  demoTransferRoutes,
  hex,
} from "./architecture-demo-model.js";
import {
  demoCycleAnalysis,
  demoCycleView,
  CYCLE_STAGES,
} from "./architecture-cycle-console.js";

const pathData = (path) =>
  path.map(([x, y], i) => `${i ? "L" : "M"} ${x} ${y}`).join(" ");
const labelWidth = (value) =>
  [...value].reduce(
    (sum, ch) => sum + (/[^\x00-\xff]/.test(ch) ? 11 : 6.3),
    0,
  ) + 24;
const clamp = (n) => Math.max(0, Math.min(1, n));
const namespace = "http://www.w3.org/2000/svg";

function movingPoint(path, progress) {
  const lengths = path
    .slice(1)
    .map((b, i) => Math.hypot(b[0] - path[i][0], b[1] - path[i][1]));
  let distance = lengths.reduce((sum, n) => sum + n, 0) * progress;
  for (const [index, length] of lengths.entries()) {
    if (distance <= length || index === lengths.length - 1) {
      const ratio = length ? Math.min(1, distance / length) : 0;
      return path[index].map(
        (n, axis) => n + (path[index + 1][axis] - n) * ratio,
      );
    }
    distance -= length;
  }
  return path[0];
}

export function createArchitecturePlayback({
  root,
  svg,
  getContext,
  prepare,
  onFrame,
  onExit,
}) {
  const panel = root.querySelector("#architecture-demo");
  const controlDeck = root.querySelector("#architecture-demo-control");
  const startButton = root.querySelector('[data-demo-action="start"]');
  const exampleSelect = root.querySelector("#architecture-demo-example");
  const state = {
    id: "add",
    active: false,
    playing: false,
    cycle: 0,
    progress: 0,
    previewEnd: null,
    speed: 1,
    reason: "",
    showInternals: true,
    radix: "hex",
    selectedRegisters: { regfile: 3, scoreboard: 3 },
    csrSelected: "mscratch",
    inspector: "regfile",
    signalsOpen: {},
  };
  let animation = null,
    previousTime = null,
    tracks = [],
    shownCycle = null;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const demo = () => executionDemoById(state.id);
  const lastCycle = () => demoCycleAnalysis(state.id).total - 1;

  exampleSelect.innerHTML = executionDemos
    .map(
      ({ example: e }) =>
        `<option value="${e.id}">${e.unit.toUpperCase()} · ${e.mnemonic}${e.variant ? ` · ${e.variant}` : e.unit === "csr" ? " (Zicsr)" : ""}</option>`,
    )
    .join("");
  panel.innerHTML = `
    <div class="architecture-demo-heading">
      <span class="architecture-demo-kicker">单条指令 · 真实时钟周期</span>
      <span class="architecture-demo-instr-id">I0</span><strong id="architecture-demo-instruction"></strong>
      <span class="architecture-demo-counter" id="architecture-demo-counter"></span>
      <span class="architecture-demo-stage-badge" id="architecture-demo-stage-badge">IF</span>
      <span class="architecture-demo-breakdown" id="architecture-demo-breakdown"></span>
    </div>
    <div class="architecture-demo-transport" role="group" aria-label="指令周期播放控制">
      <button type="button" data-demo-action="play" class="architecture-demo-play">▶ 播放</button>
      <button type="button" data-demo-action="previous" class="architecture-demo-step" aria-label="上一个周期" title="上一个周期">←</button>
      <button type="button" data-demo-action="next" class="architecture-demo-step" aria-label="下一个周期" title="下一个周期">→</button>
      <button type="button" data-demo-action="reset" class="architecture-demo-step" aria-label="重置到第 1 拍" title="重置到第 1 拍">↺</button>
      <label class="architecture-demo-speed" title="播放速度"><select id="architecture-demo-speed" aria-label="动画播放速度"><option value="0.5">0.5×</option><option value="1" selected>1×</option><option value="2">2×</option></select></label>
    </div>
    <div class="architecture-demo-timeline" role="group" aria-label="选择指令周期"></div>
    <div class="architecture-demo-actions">
      <button type="button" data-arch-fit="demo" title="适配整条演示路径" aria-label="适配整条演示路径">路径</button>
      <button type="button" data-demo-action="internals" aria-pressed="true">图内 开</button>
      <button type="button" data-demo-action="details" aria-expanded="false" aria-controls="architecture-demo-details">详情</button>
      <button type="button" data-demo-action="exit" class="architecture-demo-exit" aria-label="退出演示">退出 ×</button>
    </div>
    <div class="architecture-demo-details" id="architecture-demo-details" hidden>
      <div class="architecture-demo-details-head">
        <span class="architecture-demo-details-kicker">本周期说明</span>
        <span id="architecture-demo-play-status" role="status"></span>
      </div>
      <div class="architecture-demo-registers" aria-label="本周期操作数"></div>
      <p id="architecture-demo-description" aria-live="polite"></p>
      <div class="architecture-demo-edge" id="architecture-demo-edge"></div>
      <label class="architecture-demo-scrubber">本周期步骤 <input id="architecture-demo-progress" type="range" min="0" max="1000" value="0" aria-label="本周期步骤进度" /></label>
      <details class="architecture-demo-assumptions"><summary>初始条件与周期说明</summary><p></p></details>
    </div>`;
  const internalDialog = document.createElement("dialog");
  internalDialog.id = "architecture-internal-detail";
  internalDialog.className = "internal-detail-dialog";
  internalDialog.setAttribute("aria-labelledby", "internal-detail-title");
  internalDialog.innerHTML = `<header><div><strong id="internal-detail-title">模块内部状态</strong><small id="internal-detail-cycle"></small></div><button type="button" data-internal-close aria-label="关闭内部状态视图">×</button></header><div class="internal-detail-controls"><label>模块 <select id="internal-detail-module" aria-label="选择内部状态模块">${internalModuleIds.map((id) => `<option value="${id}">${internalTitles[id]}</option>`).join("")}</select></label><button type="button" data-demo-action="start">开始指令演示</button><button type="button" data-demo-action="previous">← 上一周期</button><button type="button" data-demo-action="play">▶ 播放</button><button type="button" data-demo-action="next">下一周期 →</button></div><div class="internal-detail-body"></div>`;
  root.append(internalDialog);
  // Transport belongs to the analysis mode: it must stay reachable while the
  // console mode body is hidden. Mount it beside the analysis actions.
  const transportDeck = panel.querySelector(".architecture-demo-transport");
  const actionBar = panel.querySelector(".architecture-demo-actions");
  if (actionBar) actionBar.prepend(transportDeck);
  else controlDeck.append(transportDeck);
  // Cycle detail lives in the left info rail so the top band keeps only the
  // instruction identity and the cycle timeline.
  const railCycle = document.querySelector("#architecture-info-cycle");
  if (railCycle) {
    railCycle.innerHTML =
      '<div class="architecture-info-cycle-head"><span>本周期</span><b id="architecture-info-cycle-index"></b></div>' +
      BODY_MARKUP;
  }
  function internalModel(id) {
    return moduleInternalState(
      id,
      state.active ? demo().frames[state.cycle] : null,
      state.active && state.cycle > 0 ? demo().frames[state.cycle - 1] : null,
    );
  }
  function internalOptions(id) {
    return {
      radix: state.radix,
      selected: state.selectedRegisters[id] ?? 3,
      csrSelected: state.csrSelected,
    };
  }
  function syncInspectorControls() {
    if (!internalDialog.open) return;
    internalDialog.dataset.cycle = state.active ? state.cycle : "";
    internalDialog.dataset.module = state.inspector;
    internalDialog.querySelector("#internal-detail-title").textContent =
      `${internalTitles[state.inspector]} · 内部状态`;
    internalDialog.querySelector("#internal-detail-cycle").textContent =
      state.active
        ? `${demo().example.instruction} · 周期 ${state.cycle + 1} / ${lastCycle() + 1}`
        : "结构预览 · 等待指令回放";
    internalDialog.querySelector("#internal-detail-module").value =
      state.inspector;
    const editing = getContext().editing;
    internalDialog.querySelectorAll("[data-demo-action]").forEach((button) => {
      button.disabled =
        editing || (!state.active && button.dataset.demoAction !== "start");
    });
    internalDialog
      .querySelector('[data-demo-action="start"]')
      .classList.toggle("hidden", state.active);
    internalDialog.querySelector('[data-demo-action="play"]').textContent =
      state.playing
        ? "Ⅱ 暂停"
        : state.cycle === lastCycle()
          ? "↺ 重播"
          : "▶ 播放";
    internalDialog.querySelector('[data-demo-action="previous"]').disabled =
      editing || !state.active || state.cycle === 0;
    internalDialog.querySelector('[data-demo-action="next"]').disabled =
      editing || !state.active || state.cycle === lastCycle();
  }
  function renderInspector() {
    if (!internalDialog.open) return;
    const body = internalDialog.querySelector(".internal-detail-body"),
      scroll = body.scrollTop;
    body.innerHTML = renderInternalView(
      internalModel(state.inspector),
      internalOptions(state.inspector),
    );
    body.scrollTop = scroll;
    syncInspectorControls();
  }
  internalDialog
    .querySelector("#internal-detail-module")
    .addEventListener("change", (event) => {
      state.inspector = event.target.value;
      internalDialog.querySelector(".internal-detail-body").scrollTop = 0;
      renderInspector();
    });
  root.addEventListener(
    "toggle",
    (event) => {
      if (event.target.matches?.("details[data-internal-signals]"))
        state.signalsOpen[event.target.dataset.internalSignals] =
          event.target.open;
    },
    true,
  );

  function renderExample() {
    const { example: e } = demo();
    const analysis = demoCycleAnalysis(e.id);
    panel.querySelector("#architecture-demo-instruction").textContent =
      e.instruction;
    const widthOf = (cycle) => cycle.steps.length * 70 + (cycle.steps.length - 1) * 3;
    panel.querySelector(".architecture-demo-timeline").innerHTML = `<div class="architecture-demo-cycle-heads">${analysis.cycles
      .map(
        (c) => `<button type="button" class="architecture-demo-cycle-head stage-${c.stage}${c.isCompletion ? " is-completion" : ""}" style="flex:0 0 ${widthOf(c)}px" data-demo-cycle="${c.index}" data-cycle-stage="${c.stage}" title="第${c.index + 1} 拍 · ${escape(c.stage)} · ${escape(c.title)}"><b>第${c.index + 1}拍</b><i>${c.stage}</i></button>`,
      )
      .join("")}</div><div class="architecture-demo-step-band">${analysis.cycles
      .map(
        (c) => `<div class="architecture-demo-step-group" style="flex:0 0 ${widthOf(c)}px" data-demo-cycle-group="${c.index}">${c.steps
          .map(
            (step) => `<button type="button" class="architecture-demo-step-card" data-demo-step="${step.index}" title="${step.id} · ${escape(step.label)}"><b>${step.id}</b><span>${escape(step.short)}</span></button>`,
          )
          .join("")}</div>`,
      )
      .join("")}</div>`;
    const sourcePorts =
      e.operandSources ??
      Array.from({ length: e.operands || 0 }, (_, i) => `rs${i + 1}`);
    const initial = `${
      sourcePorts.length
        ? sourcePorts
            .map((port) => {
              const value =
                e.operandValues?.[port] ?? (port === "rs1" ? e.rs1 : e.rs2);
              const label = e.operandLabels?.[port] ?? port;
              return `${label}=${hex(value)}`;
            })
            .join("、")
        : "无源寄存器"
    }、x3=${hex(0)}${e.unit === "csr" ? `、mscratch=${hex(e.csrInitial)}` : ""}`;
    const environment = e.allowFault
      ? "允许本例进入 Fault Ctrl 后停止"
      : "无后续指令、异常或中断";
    panel.querySelector(".architecture-demo-assumptions p").textContent =
      `PC=${hex(0x80000000)}，指令编码 ${hex(e.encoding)}。${initial} 为演示预置值。${e.memory ? `本例${e.memory.store ? "待写入的数据" : "内存字"}为 ${hex(e.memory.value)}，请求等待 ${e.memory.waitCycles} 拍后接受${e.memory.store ? "。" : "，随后一拍返回数据。"}` : ""}只接受一条取指，一拍返回指令；${environment}。${e.lesson} 数据与地址默认以 0x 加八位十六进制显示，每四位分组。回放来自 single-issue @ ${demoSource.revision.slice(0, 7)} 的 Core RTL 仿真；核外存储后端未仿真。第 1～${analysis.total} 拍是逐拍 RTL 采样点，不是预设教学步骤；第 ${analysis.completionIndex + 1} 拍是执行完成拍，写回沿在该拍结束时提交${analysis.observationIndex >= 0 ? `，其后的寄存器值只是提交后可见值，不另计一拍` : ""}。周期内动画不增加硬件时钟。点击模块或本周期模块卡可查看当前周期内部状态。`;
    shownCycle = null;
  }
  function pause(reason = "") {
    state.playing = false;
    state.previewEnd = null;
    state.reason = reason;
    if (animation !== null) cancelAnimationFrame(animation);
    animation = null;
    previousTime = null;
    renderControls();
  }
  function renderControls() {
    const editing = getContext().editing;
    panel.classList.toggle("hidden", !state.active);
    if (railCycle) {
      railCycle.hidden = !state.active;
      const title = document.querySelector("#architecture-info-title");
      if (title)
        title.textContent = state.active ? "周期信息" : "上下文信息";
      const index = railCycle.querySelector("#architecture-info-cycle-index");
      if (index && state.active) {
        const analysis = demoCycleAnalysis(state.id);
        index.textContent = `第 ${state.cycle + 1} / ${analysis.total} 拍`;
      }
    }
    controlDeck.classList.toggle("is-active", state.active);
    startButton.classList.toggle("hidden", state.active);
    startButton.disabled = editing;
    exampleSelect.disabled = editing;
    startButton.title = editing
      ? "完成布局编辑后可播放指令"
      : "在整核图中回放所选指令";
    root.classList.toggle("has-execution-demo", state.active);
    panel.dataset.cycle = String(state.cycle);
    panel.dataset.playing = String(state.playing);
    panel.dataset.example = state.id;
    syncInspectorControls();
    if (!state.active) return;
    panel.querySelector('[data-demo-action="internals"]').textContent =
      `图内 ${state.showInternals ? "开" : "关"}`;
    panel
      .querySelector('[data-demo-action="details"]')
      .classList.toggle("on", !panel.querySelector("#architecture-demo-details").hidden);
    panel
      .querySelector('[data-demo-action="internals"]')
      .setAttribute("aria-pressed", String(state.showInternals));
    const view = demoCycleView(state.id, state.cycle),
      cycle = view.cycle,
      analysis = view.analysis,
      metrics = demoMetrics(state.id, state.cycle);
    if (view.committed) {
      metrics.result.value = hex(
        metrics.result.label === "取指 PC"
          ? view.committed.frame.ibusAddress
          : view.committed.x3,
      );
      if (metrics.result.label !== "取指 PC") metrics.result.label = "x3（沿后）";
      metrics.written = true;
    }
    const terminal = state.cycle === lastCycle();
    const stageLabel = view.stageInfo.label;
    const stageBadge = panel.querySelector("#architecture-demo-stage-badge");
    stageBadge.textContent = view.stage;
    stageBadge.className = `architecture-demo-stage-badge is-${view.stage}`;
    const nowStage = root.querySelector("#architecture-demo-now-stage");
    nowStage.textContent = view.stage;
    nowStage.className = `architecture-demo-stage-badge is-${view.stage}`;
    const wbPort = view.analysis.demo.example.memory ? "wb1" : "wb0";
    panel.querySelector("#architecture-demo-breakdown").textContent =
      `IF ${analysis.counts.IF} / ID ${analysis.counts.ID} / EX ${analysis.counts.EX}` +
      (view.analysis.demo.example.writesRd ? ` · 写回 ${wbPort} x3` : " · 无 rd 写回");
    panel.querySelector("#architecture-demo-counter").textContent =
      `第1–${analysis.total}拍 · 共 ${analysis.total} 拍`;
    root.querySelector("#architecture-demo-now-title").textContent = view.title;
    const steps = view.steps || [];
    const activeStep = steps.reduce(
      (best, step, i) => (state.progress + 1e-6 >= step.start ? i : best),
      0,
    );
    panel.querySelectorAll(".architecture-demo-step-card").forEach((card) => {
      const step = analysis.steps[Number(card.dataset.demoStep)];
      card.classList.toggle(
        "active",
        step.cycleIndex === state.cycle && step.index === steps[activeStep]?.index,
      );
      card.classList.toggle(
        "complete",
        step.cycleIndex < state.cycle ||
          (step.cycleIndex === state.cycle && state.progress + 1e-6 >= step.end),
      );
    });
    root.querySelector("#architecture-demo-now-detail").textContent = cycle.detail;
    root.querySelector("#architecture-demo-now-index").textContent =
      `第 ${state.cycle + 1} / ${analysis.total} 拍 · 步骤 ${steps[activeStep]?.id || ""} / ${steps.at(-1)?.id || ""}`;
    const wait = root.querySelector("#architecture-demo-wait");
    if (view.wait) {
      wait.hidden = false;
      wait.innerHTML = `<strong>${escape(view.wait.label)}</strong>${escape(view.wait.text)}`;
    } else {
      wait.hidden = true;
      wait.innerHTML = "";
    }
    root.querySelector("#architecture-demo-module-count").textContent =
      `${view.modules.length} 个`;
    root.querySelector("#architecture-demo-module-list").innerHTML = view.modules.length
      ? view.modules
          .map(
            (module) =>
              `<button type="button" class="architecture-demo-module" data-internal-open="${escape(module.id)}" title="${escape(`${module.title} · ${module.badge} · ${module.rows.map(([key, value]) => `${key}=${value}`).join(" · ")}`)}"><b>${escape(module.title)}</b><small>${escape(module.badge)}</small><span>${escape(module.rows.slice(0, 2).map(([key, value]) => `${key}=${value}`).join(" · ") || "—")}</span></button>`,
          )
          .join("")
      : `<span class="architecture-demo-empty">本周期没有模块持有这条指令。</span>`;
    root.querySelector("#architecture-demo-change-list").innerHTML = view.changes.length
      ? view.changes
          .map(
            (item) =>
              `<div class="architecture-demo-change"><span>${escape(item.label)}</span><b><em>${escape(item.before)}</em> → ${escape(item.after)}</b></div>`,
          )
          .join("")
      : `<span class="architecture-demo-empty">本周期没有控制/状态信号变化，数据保持。</span>`;
    panel.querySelectorAll("button[data-demo-stage]").forEach((button) => {
      button.classList.toggle("active", button.dataset.demoStage === view.stage);
    });
    svg.dataset.demoStage = view.stage.toLowerCase();
    svg.querySelectorAll(".arch-stage").forEach((element) => {
      element.classList.toggle("is-demo-stage", element.dataset.stage === view.stage.toLowerCase());
    });
    root.querySelectorAll(".arch-stage-tag").forEach((element) => {
      element.classList.toggle("is-demo-stage", element.dataset.stage === view.stage.toLowerCase());
    });
    root.querySelector('[data-demo-action="play"]').textContent = state.playing
      ? "Ⅱ 暂停"
      : terminal
        ? state.progress < 0.999
          ? "▶ 播放本拍"
          : "↺ 重播"
        : "▶ 播放";
    root
      .querySelector('[data-demo-action="play"]')
      .setAttribute("aria-pressed", String(state.playing));
    panel.querySelectorAll("button, select, input").forEach((control) => {
      control.disabled = editing && control.dataset.demoAction !== "exit";
    });
    panel.querySelectorAll(".architecture-demo-transport button, .architecture-demo-transport select").forEach((control) => {
      control.disabled = editing;
    });
    panel.querySelector('[data-demo-action="previous"]').disabled =
      editing || state.cycle === 0;
    panel.querySelector('[data-demo-action="next"]').disabled =
      editing || terminal;
    panel.querySelector("#architecture-demo-progress").disabled = editing;
    const destination = `<span class="architecture-demo-destination${metrics.written ? " is-written" : ""}">${escape(metrics.result.label)} <output id="architecture-demo-result">${escape(metrics.result.value)}</output></span><span class="architecture-demo-busy${metrics.busy ? " is-busy" : ""}" id="architecture-demo-busy">${metrics.busy === null ? "不占用 rd" : `busy[x3] = ${metrics.busy}`}</span>`;
    root.querySelector(".architecture-demo-registers").innerHTML =
      metrics.inputs
        .map(
          (input, i) =>
            `${i ? `<i>${metrics.symbol}</i>` : ""}<span>${escape(input.label)} <b>${escape(input.value)}</b></span>`,
        )
        .join("");
    root.querySelector(".architecture-demo-outcome").innerHTML = destination;
    panel.querySelector("#architecture-demo-description").textContent =
      `第 ${state.cycle + 1} 拍 · ${stageLabel} · ${view.title}。${cycle.detail}`;
    panel.querySelector("#architecture-demo-edge").textContent = (cycle.edge || "").replace(
      /^C(\d+) → C(\d+)：/,
      (match, from, to) =>
        Number(from) === lastCycle()
          ? "本拍结束沿："
          : `第 ${Number(from) + 1} → 第 ${Number(to) + 1} 拍：`,
    );
    panel.querySelector("#architecture-demo-play-status").textContent = editing
      ? "编辑布局期间暂停"
      : state.reason ||
        (state.playing
          ? `播放中 · ${stageLabel}`
          : terminal
            ? `执行完成 · ${metrics.result.label} = ${metrics.result.value}`
            : view.wait
              ? `${view.wait.label} · 可单步或点击周期`
              : `${stageLabel} · 已暂停`);
    panel.querySelectorAll("button[data-demo-cycle]").forEach((button) => {
      const index = Number(button.dataset.demoCycle);
      button.classList.toggle("active", index === state.cycle);
      button.classList.toggle("complete", index < state.cycle);
      if (index === state.cycle) button.setAttribute("aria-current", "step");
      else button.removeAttribute("aria-current");
    });
    if (shownCycle !== state.cycle) {
      const timeline = panel.querySelector(".architecture-demo-timeline");
      const current =
        timeline.querySelector(".architecture-demo-step-card.active") ||
        timeline.querySelector(".architecture-demo-cycle-head.active");
      // Scroll only the timeline; scrollIntoView would also jump the page.
      if (current) {
        timeline.scrollLeft +=
          current.getBoundingClientRect().left -
          timeline.getBoundingClientRect().left -
          (timeline.clientWidth - current.offsetWidth) / 2;
        shownCycle = state.cycle;
      }
    }
    renderProgress();
  }
  function renderProgress() {
    panel.querySelector("#architecture-demo-progress").value = Math.round(
      state.progress * 1000,
    );
    panel
      .querySelector("#architecture-demo-progress")
      .setAttribute(
        "aria-valuetext",
        `第 ${state.cycle + 1} 拍内步骤 ${Math.round(state.progress * 100)}%`,
      );
    panel
      .querySelector(".architecture-demo-timeline")
      .style.setProperty("--demo-progress", `${state.progress * 100}%`);
    svg.dataset.demoProgress = state.progress.toFixed(4);
  }
  function clearScene() {
    tracks = [];
    svg
      .querySelectorAll(".arch-internal-glyph")
      .forEach((node) => node.remove());
    svg
      .querySelectorAll(".has-live-interior")
      .forEach((node) => node.classList.remove("has-live-interior"));
    svg.querySelector("#architecture-demo-paths")?.replaceChildren();
    svg.querySelector("#architecture-demo-states")?.replaceChildren();
    svg
      .querySelectorAll("[data-demo-active]")
      .forEach((node) => delete node.dataset.demoActive);
    svg
      .querySelectorAll(".arch-stage.is-demo-stage")
      .forEach((node) => node.classList.remove("is-demo-stage"));
  }
  function renderBadges() {
    const target = svg.querySelector("#architecture-demo-states");
    if (!target) return;
    target.replaceChildren();
    const { nodes, scale, editing } = getContext();
    if (!state.active || editing || scale < 0.07) return;
    const active = new Set(
      demoCycleView(state.id, state.cycle).modules.map((module) => module.id),
    );
    const fragment = document.createDocumentFragment();
    for (const node of nodes) {
      if (!active.has(node.id)) continue;
      const snapshot = demoModuleState(state.id, node.id, state.cycle);
      if (!snapshot) continue;
      const box = node.body || node,
        w = labelWidth(snapshot.badge);
      const badgeScale = Math.min(1 / scale, (box.w - 12) / w);
      const badge = document.createElementNS(namespace, "g");
      badge.setAttribute(
        "class",
        `arch-demo-badge${snapshot.active || active.has(node.id) ? " active" : ""}`,
      );
      badge.dataset.demoModule = node.id;
      badge.setAttribute(
        "transform",
        `translate(${box.x + box.w / 2} ${box.y + box.h - 14 * badgeScale}) scale(${badgeScale})`,
      );
      badge.innerHTML = `<rect x="${-w / 2}" y="-10" width="${w}" height="20" rx="3"/><text text-anchor="middle" dominant-baseline="central">${escape(snapshot.badge)}</text>${snapshot.progress == null ? "" : `<path class="arch-demo-unit-progress" d="M ${-w / 2} 11 h ${w * snapshot.progress}"/>`}`;
      fragment.append(badge);
    }
    target.append(fragment);
  }
  function renderInternals() {
    if (!state.active || !state.showInternals || getContext().editing) return;
    for (const node of getContext().nodes) {
      const model = internalModel(node.id);
      const group = svg.querySelector(
        `#architecture-nodes [data-arch-node="${node.id}"]`,
      );
      const symbol = group?.querySelector(".arch-symbol");
      if (!model?.observed || !symbol) continue;
      group.classList.add("has-live-interior");
      const holder = document.createElementNS(namespace, "g");
      holder.innerHTML = renderCompactInternals(model, {
        orientation: node.symbolOrientation || 0,
      });
      symbol.append(holder.firstElementChild);
    }
  }
  function renderScene() {
    clearScene();
    const { editing, relations, expanded, layers } = getContext();
    svg.classList.toggle("has-execution-demo", state.active && !editing);
    if (!state.active) {
      delete svg.dataset.demoCycle;
      delete svg.dataset.demoProgress;
      delete svg.dataset.demoExample;
      delete svg.dataset.demoStage;
      return;
    }
    const view = demoCycleView(state.id, state.cycle);
    svg.dataset.demoCycle = String(state.cycle);
    svg.dataset.demoExample = state.id;
    svg.dataset.demoStage = view.stage.toLowerCase();
    svg.querySelectorAll(".arch-stage").forEach((element) => {
      element.classList.toggle("is-demo-stage", element.dataset.stage === view.stage.toLowerCase());
    });
    if (editing) return;
    const active = new Set(view.modules.map((module) => module.id));
    svg
      .querySelectorAll("#architecture-nodes [data-arch-node]")
      .forEach((node) => {
        node.dataset.demoActive = String(active.has(node.dataset.archNode));
      });
    const routes = demoTransferRoutes(
      state.id,
      state.cycle,
      relations,
      expanded,
    ).filter(
      (transfer) =>
        layers[relations.find((r) => r.id === transfer.relation).layer] !==
        "hidden",
    );
    const completed = state.cycle === lastCycle() && !!view.committed;
    const target = svg.querySelector("#architecture-demo-paths");
    for (const transfer of routes) {
      const group = document.createElementNS(namespace, "g");
      group.setAttribute(
        "class",
        `arch-demo-transfer arch-demo-${transfer.kind}${transfer.pending ? " pending" : ""}`,
      );
      group.dataset.demoRelation = transfer.relation;
      group.dataset.demoField = transfer.field;
      group.style.setProperty("--demo-color", colors[transfer.kind]);
      const commit = completed && /^wb[01]-rf$/.test(transfer.relation);
      if (commit) group.classList.add("is-commit");
      const w = labelWidth(transfer.label);
      group.innerHTML = `<path class="arch-demo-route-halo" d="${pathData(transfer.path)}"/><path class="arch-demo-route" d="${pathData(transfer.path)}"/><g class="arch-demo-packet"><rect x="${-w / 2}" y="-11" width="${w}" height="22" rx="4"/><circle cx="${-w / 2 + 9}" cy="0" r="3"/><text x="5" text-anchor="middle" dominant-baseline="central">${escape(transfer.label)}</text></g>`;
      target.append(group);
      tracks.push({
        ...transfer,
        group,
        packet: group.querySelector(".arch-demo-packet"),
        commit,
      });
    }
    renderInternals();
    renderBadges();
    renderMotion();
  }
  function renderMotion() {
    const scale = getContext().scale;
    for (const track of tracks) {
      const progress = state.progress;
      const p = clamp(
        (progress - track.start) / (track.end - track.start),
      );
      const routeProgress =
        track.stationary ??
        (track.from || 0) +
          p * ((track.pending ? 0.70 : 1) - (track.from || 0));
      const point = movingPoint(track.path, routeProgress);
      track.packet.setAttribute(
        "transform",
        `translate(${point[0]} ${point[1]}) scale(${1 / scale})`,
      );
      const inFlight =
        progress >= track.start &&
        (track.pending || progress <= track.end);
      track.packet.style.visibility =
        progress >= track.start &&
        (track.pending || progress <= track.end + 0.035)
          ? "visible"
          : "hidden";
      track.group.classList.toggle("in-flight", inFlight);
      track.group.classList.toggle(
        "arrived",
        !track.pending && progress > track.end,
      );
    }
  }
  function renderCycle() {
    renderControls();
    renderScene();
    onFrame();
    renderInspector();
  }
  function setCycle(cycle) {
    pause();
    state.cycle = Math.max(0, Math.min(lastCycle(), cycle));
    state.progress = state.cycle === lastCycle() ? 1 : 0;
    renderCycle();
  }
  function tick(time) {
    animation = null;
    if (!state.playing) return;
    if (
      document.hidden ||
      root.classList.contains("hidden") ||
      getContext().editing
    ) {
      pause("页面切换后已暂停");
      return;
    }
    const elapsed =
      previousTime == null ? 0 : Math.min(100, time - previousTime);
    previousTime = time;
    const duration =
      state.previewEnd != null ? 1100 : demo().cycles[state.cycle].duration;
    state.progress = Math.min(
      1,
      state.progress + (elapsed * state.speed) / duration,
    );
    if (state.previewEnd != null && state.progress >= state.previewEnd) {
      state.progress = state.previewEnd;
      state.previewEnd = null;
      state.playing = false;
      previousTime = null;
      renderCycle();
      return;
    }
    if (state.progress >= 1) {
      if (state.cycle === lastCycle()) {
        state.progress = 1;
        state.playing = false;
        previousTime = null;
        renderCycle();
      } else {
        state.cycle++;
        state.progress = 0;
        // Do not jump straight to progress=1 on the completion cycle: its
        // substeps (unit -> wb0 -> Regfile) still need to animate.
        renderCycle();
      }
    } else {
      renderProgress();
      renderMotion();
    }
    if (state.playing) animation = requestAnimationFrame(tick);
  }
  function play() {
    if (
      !state.active ||
      getContext().editing ||
      document.hidden ||
      root.classList.contains("hidden")
    )
      return;
    state.previewEnd = null;
    if (state.cycle === lastCycle() && state.progress >= 0.999) {
      state.cycle = 0;
      state.progress = 0;
    }
    state.playing = true;
    state.reason = "";
    previousTime = null;
    renderCycle();
    animation = requestAnimationFrame(tick);
  }
  function start(id, autoplay = false) {
    if (getContext().editing || !executionDemoById(id)) return;
    pause();
    state.active = false;
    state.id = id;
    exampleSelect.value = id;
    state.cycle = 0;
    state.progress = 0;
    renderExample();
    prepare(demo().example);
    state.active = true;
    renderControls();
    renderCycle();
    if (autoplay && !reduced.matches) play();
  }
  function exit() {
    pause();
    state.active = false;
    state.cycle = 0;
    state.progress = 0;
    renderControls();
    renderScene();
    onFrame();
    renderInspector();
    onExit?.();
  }
  root.addEventListener("click", (event) => {
    const internal = event.target.closest(
      "button[data-internal-register],button[data-internal-radix],button[data-internal-csr],button[data-internal-open],button[data-internal-close],button[data-internal-lsu-state]",
    );
    if (internal) {
      if (internal.disabled) return;
      const data = internal.dataset,
        wasDialog = internalDialog.contains(internal);
      let focusSelector = null;
      if ("internalClose" in data) {
        internalDialog.close();
        return;
      }
      if (data.internalOpen) {
        state.inspector = data.internalOpen;
        if (!internalDialog.open) internalDialog.showModal();
        renderInspector();
        return;
      }
      if (data.internalLsuState) {
        if (!state.active) return;
        const matches = demo().frames.filter(
          (frame) => frame.modules.lsu.stateName === data.internalLsuState,
        );
        const target =
          matches.find((frame) => frame.cycle > state.cycle) || matches[0];
        if (target) setCycle(target.cycle);
        return;
      }
      if (data.internalRegister != null) {
        state.selectedRegisters[data.internalBank] = Number(
          data.internalRegister,
        );
        focusSelector = `[data-internal-register="${data.internalRegister}"][data-internal-bank="${data.internalBank}"]`;
      }
      if (data.internalRadix) {
        state.radix = data.internalRadix;
        focusSelector = `[data-internal-radix="${data.internalRadix}"]`;
      }
      if (data.internalCsr) {
        state.csrSelected = data.internalCsr;
        focusSelector = `[data-internal-csr="${data.internalCsr}"]`;
      }
      onFrame();
      renderInspector();
      (wasDialog ? internalDialog : svg.querySelector("#architecture-card"))
        ?.querySelector(focusSelector)
        ?.focus({ preventScroll: true });
      return;
    }
    // SVG and live cards also carry cycle metadata; only timeline buttons navigate.
    const button = event.target.closest(
      "button[data-demo-action],button[data-demo-cycle],button[data-demo-stage],button[data-demo-step]",
    );
    if (!button || button.disabled) return;
    if (button.dataset.demoStep != null) {
      const analysis = demoCycleAnalysis(state.id);
      const step = analysis.steps[Number(button.dataset.demoStep)];
      if (!step) return;
      pause();
      state.cycle = step.cycleIndex;
      state.progress = step.start;
      state.previewEnd = step.end >= 1 ? 1 : Math.max(step.start + 0.001, step.end - 0.002);
      state.playing = true;
      state.reason = "";
      previousTime = null;
      renderCycle();
      animation = requestAnimationFrame(tick);
      return;
    }
    if (button.dataset.demoStage != null) {
      const span = demoCycleAnalysis(state.id).spans.find(
        (item) => item.id === button.dataset.demoStage,
      );
      if (span) setCycle(span.from);
    } else if (button.dataset.demoCycle != null)
      setCycle(Number(button.dataset.demoCycle));
    else
      switch (button.dataset.demoAction) {
        case "start":
          start(exampleSelect.value, true);
          break;
        case "play":
          state.playing ? pause() : play();
          break;
        case "previous":
          setCycle(state.cycle - 1);
          break;
        case "next":
          setCycle(state.cycle + 1);
          break;
        case "internals":
          state.showInternals = !state.showInternals;
          renderCycle();
          break;
        case "details": {
          const details = panel.querySelector("#architecture-demo-details");
          const open = details.hidden;
          details.hidden = !open;
          button.setAttribute("aria-expanded", String(open));
          button.classList.toggle("on", open);
          if (open) renderControls();
          break;
        }
        case "reset":
          setCycle(0);
          break;
        case "exit":
          exit();
          break;
      }
  });
  exampleSelect.addEventListener("change", () => {
    if (state.active) start(exampleSelect.value);
    else state.id = exampleSelect.value;
  });
  panel
    .querySelector("#architecture-demo-progress")
    .addEventListener("input", (event) => {
      const progress = Number(event.target.value) / 1000;
      pause();
      state.progress = progress;
      renderProgress();
      renderMotion();
    });
  root
    .querySelector("#architecture-demo-speed")
    .addEventListener("change", (event) => {
      state.speed = Number(event.target.value);
      previousTime = null;
    });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && state.playing) pause("页面不可见，播放已暂停");
  });
  renderExample();
  renderControls();
  return {
    openLesson(id, cycle = 0) {
      start(id, false);
      if (state.id === id && state.active) setCycle(cycle);
    },
    get active() {
      return state.active;
    },
    get id() {
      return state.id;
    },
    moduleDetails(id) {
      const internal = internalModel(id);
      if (!internal)
        return state.active
          ? '<div class="state-unobserved">当前回放只采样 Core；此模块在核外，尚无逐周期内部状态。</div>'
          : "";
      const snapshot = state.active
        ? demoModuleState(state.id, id, state.cycle)
        : null;
      return `<section class="arch-card-live" data-demo-module-state="${id}" data-demo-cycle="${state.active ? state.cycle : ""}"><strong>${state.active ? `C${state.cycle} · ${demo().cycles[state.cycle].title}` : "内部结构"}</strong><button type="button" class="state-enlarge" data-internal-open="${id}">放大内部状态 ↗</button>${renderInternalView(internal, internalOptions(id))}${snapshot ? `<details class="state-signals" data-internal-signals="${id}"${state.signalsOpen[id] ? " open" : ""}><summary>信号快照</summary><dl>${snapshot.rows.map(([key, value]) => `<div><dt>${escape(key)}</dt><dd>${escape(value)}</dd></div>`).join("")}</dl></details>` : ""}<small>${state.active ? "当前保存值与待写入值分别显示；状态在时钟沿更新。" : "开始指令演示后可逐周期查看。"}</small></section>`;
    },
    closeInspector() {
      if (internalDialog.open) internalDialog.close();
    },
    refresh() {
      if (state.playing && getContext().editing) pause("编辑布局期间暂停");
      renderControls();
      renderScene();
    },
    zoom() {
      if (state.active) {
        renderBadges();
        renderMotion();
      }
    },
    pause,
    exit,
    reset() {
      if (!state.active) return;
      state.speed = 1;
      root.querySelector("#architecture-demo-speed").value = "1";
      setCycle(0);
    },
  };
}
