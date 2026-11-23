import {
  escape,
  renderCompute,
  renderStorage,
  renderControl,
  renderInterface,
  renderLSU,
  lsuEvents,
  targets,
} from "./modules.js";
import { wireTypes, wireIcon, renderWire, signalMarkup } from "./wires.js";
import { initCatalog } from "./catalog.js";
import { initArchitecture } from "./architecture.js";
import { initGuidedLearning } from "./guided-learning.js";
import { initHome } from "./home.js";
import {
  scenes,
  snapshot,
  signalGroups,
  renderRealConnection,
  renderRealSignals,
  renderRealTimeline,
  renderRealExplanation,
} from "./dispatch-lsu.js";

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];
const initial = () => ({
  compute: {
    kind: "alu",
    a: 12,
    b: 7,
    operation: "add",
    step: 0,
    flash: false,
  },
  storage: {
    kind: "regfile",
    selected: 5,
    regs: { 0: 0, 1: 0x80100000, 2: 7, 5: 0, 6: 0, 7: 0 },
    memory: { 0: 0x12345678, 4: 0, 8: 19, 12: 0, 16: 0 },
    busy: new Set([5, 9, 18]),
    changed: new Set(),
  },
  control: { kind: "dispatch", target: "LSU", stall: false, flash: false },
  interface: {
    kind: "dbus",
    channel: "AR",
    valid: true,
    ready: false,
    count: 0,
    flash: false,
    channels: {},
  },
  lsu: { cycle: 0, expanded: true },
  wire: {
    kind: "data",
    step: 0,
    progress: 0,
    elapsed: 0,
    playing: false,
    detail: "detail",
    selected: false,
    payload: 0x12345678,
    speed: 1,
    manual: false,
    valid: true,
    ready: false,
  },
  real: {
    scene: "normal",
    step: 0,
    progress: 0,
    elapsed: 0,
    playing: false,
    expanded: false,
    speed: 1,
    focus: "all",
    signal: null,
  },
});
let state = initial(),
  view = "home",
  family = "all",
  frameId = 0,
  lastTime = 0,
  realFrameId = 0,
  realLastTime = 0,
  connectionDemo = "real",
  architectureController,
  learningController,
  toastTimer;
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");

function toast(message) {
  $("#toast").textContent = message;
  $("#toast").classList.add("visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $("#toast").classList.remove("visible"), 2600);
}
function activate(selector, value, attribute) {
  $$(selector).forEach((button) => {
    const active = button.getAttribute(attribute) === value;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  });
}
function showView(next, catalogHash = "#catalog") {
  if (view === "catalog" && next !== "catalog") catalogController.leave();
  if (view === "learning" && next !== "learning")
    learningController?.deactivate();
  if (view === "architecture" && next !== "architecture")
    architectureController?.deactivate();
  if (view !== next && next !== "connections") {
    pauseWire();
    pauseReal();
  }
  view = next;
  $("#home-view").classList.toggle("hidden", next !== "home");
  $("#learning-view").classList.toggle("hidden", next !== "learning");
  $("#learning-side-nav").classList.toggle("hidden", next !== "learning");
  $("#architecture-view").classList.toggle("hidden", next !== "architecture");
  $("#catalog-view").classList.toggle("hidden", next !== "catalog");
  $("#modules-view").classList.toggle("hidden", next !== "modules");
  $("#connections-view").classList.toggle("hidden", next !== "connections");
  $("#catalog-side-nav").classList.toggle("hidden", next !== "catalog");
  $("#architecture-side-nav").classList.toggle(
    "hidden",
    next !== "architecture",
  );
  $("#demo-family-label").classList.toggle("hidden", next !== "modules");
  $("#demo-family-nav").classList.toggle("hidden", next !== "modules");
  activate(".main-nav [data-view]", next, "data-view");
  $("#reset-all").classList.toggle("hidden", ["home", "catalog"].includes(next));
  $("#breadcrumb-current").textContent = {
    home: "首页",
    learning: "基础入门",
    architecture: "整核探索",
    catalog: "模块图鉴",
    modules: "局部演示",
    connections: "连线实验",
  }[next];
  history.replaceState(
    null,
    "",
    next === "home"
      ? "#home"
      : next === "learning"
        ? learningController?.route() || "#learn"
        : next === "architecture"
          ? "#architecture"
          : next === "catalog"
            ? catalogHash
            : next === "connections"
              ? "#connections"
              : family === "all"
                ? "#modules"
                : "#" + family,
  );
  window.scrollTo({ top: 0, behavior: "instant" });
  if (next === "connections") {
    drawWire();
    drawReal();
  }
  if (next === "architecture") architectureController?.activate();
  if (next === "learning") learningController?.activate();
  if (next === "catalog") catalogController.open(catalogHash);
}
function filterFamily(next) {
  family = next;
  $(".module-grid").classList.toggle("filtered", next !== "all");
  $$(".family-nav button").forEach((button) => {
    const selected = button.dataset.family === next;
    button.classList.toggle("selected", selected);
    button.setAttribute("aria-pressed", String(selected));
  });
  $$("[data-card-family]").forEach((card) =>
    card.classList.toggle(
      "hidden",
      next !== "all" && card.dataset.cardFamily !== next,
    ),
  );
  showView("modules");
}
function setSVG(selector, markup) {
  const svg = $(selector),
    active = document.activeElement;
  const identity = svg.contains(active)
    ? [...active.attributes].find((attr) => attr.name.startsWith("data-"))
    : null;
  svg.innerHTML = markup;
  if (identity)
    svg
      .querySelector(`[${identity.name}="${CSS.escape(identity.value)}"]`)
      ?.focus({ preventScroll: true });
}

function drawCompute() {
  const s = state.compute;
  setSVG("#compute-svg", renderCompute(s));
  activate("[data-compute]", s.kind, "data-compute");
  $("#operation-control").classList.toggle("hidden", s.kind !== "alu");
  $("#compute-status").textContent =
    s.kind === "alu"
      ? "结果有效"
      : s.kind === "mlu"
        ? ["等待输入", "M1 · 运算锁存", "M2 · 结果有效"][s.step % 3]
        : s.step >= 32
          ? "结果有效"
          : `cnt ${32 - s.step} · 迭代`;
  $("#compute-action").textContent =
    s.kind === "alu"
      ? "执行一次 →"
      : s.kind === "mlu"
        ? "推进阶段 →"
        : s.step >= 32
          ? "重新开始 ↺"
          : "推进 8 次 →";
  $("#compute-note").textContent =
    s.kind === "alu"
      ? "凹口接收操作数，尖端输出结果；切换运算观察结果变化。"
      : s.kind === "mlu"
        ? "两格对应 valid_q 与 valid2_q；阶段推进用于比较视觉表现。"
        : "迭代计数从 32 递减到 0；此处演示计数与结束，非完整除法器仿真。";
}
function drawStorage() {
  const s = state.storage,
    score = s.kind === "scoreboard",
    memory = s.kind === "tcm";
  setSVG("#storage-svg", renderStorage(s));
  activate("[data-storage]", s.kind, "data-storage");
  $("#storage-status").textContent = score
    ? `${s.busy.size} 个 busy 位`
    : memory
      ? `offset +${s.selected}`
      : `选中 x${s.selected}`;
  $("#storage-value").closest("label").classList.toggle("hidden", score);
  $("#storage-action").classList.toggle("hidden", score);
  $("#storage-action").disabled = !memory && s.selected === 0;
  $("#storage-action").textContent = memory
    ? "写入选中地址 ↵"
    : s.selected === 0
      ? "x0 恒零"
      : `写入 x${s.selected} ↵`;
  $("#storage-clear").textContent = score ? "清空 busy 位" : "清除变化标记";
  $("#storage-note").textContent = score
    ? "点击一个 busy 位切换占用；x0 不置忙。位图保存占用信息，不保存结果数据。"
    : memory
      ? "点击地址行，再写入数值；这里展示存储槽位的外观与更新位置。"
      : "点击一行选择寄存器，再写入一个值；x0 始终为零。";
}
function drawControl(updateOptions = false) {
  const s = state.control;
  activate("[data-control]", s.kind, "data-control");
  if (updateOptions) {
    const options =
      s.kind === "dispatch"
        ? targets
        : s.kind === "mux"
          ? ["0", "1", "2"]
          : ["not-taken", "taken"];
    $("#control-target").innerHTML = options
      .map(
        (option) =>
          `<option value="${option}">${option === "taken" ? "TAKEN" : option === "not-taken" ? "NOT TAKEN" : escape(option)}</option>`,
      )
      .join("");
    $("#control-target").value = s.target;
  }
  setSVG("#control-svg", renderControl(s));
  $("#control-stall")
    .closest("label")
    .classList.toggle("hidden", s.kind !== "dispatch");
  $("#control-status").textContent =
    s.kind === "dispatch"
      ? s.stall
        ? "HOLD · 暂停派发"
        : `目标 ${s.target}`
      : s.kind === "mux"
        ? `选择 IN ${s.target}`
        : s.target === "taken"
          ? "redirect 有效"
          : "顺序下一地址";
  $("#control-action").textContent =
    s.kind === "dispatch"
      ? "派发一次 →"
      : s.kind === "mux"
        ? "切换输入 →"
        : "切换分支结果 →";
  $("#control-note").textContent =
    s.kind === "dispatch"
      ? "点击出口切换执行单元；打开 stall，看见派发被阻止。"
      : s.kind === "mux"
        ? "点击输入或切换选择值，观察输出变化。组合选择器不附加虚构的 FSM。"
        : "切换分支结果，观察目标地址与 PC + 4 两条路径。";
}
function drawInterface() {
  const s = state.interface;
  setSVG("#interface-svg", renderInterface(s));
  activate("[data-interface]", s.kind, "data-interface");
  $("#port-valid").checked = s.valid;
  $("#port-ready").checked = s.ready;
  $("#interface-status").textContent =
    (s.kind === "axi" ? s.channel + " · " : "") +
    (s.valid && s.ready
      ? "可在沿上接受"
      : !s.valid
        ? "等待 valid"
        : "等待 ready");
  $("#port-count").textContent = `接受 ${s.count} 次`;
  $("#interface-note").textContent =
    s.kind === "dbus"
      ? "切换 valid / ready，观察握手条件；接受沿到来后记录一次传输。"
      : "点击一个 AXI 通道，再操作它的 valid / ready；各通道独立保存条件与计数。";
}
function saveAXI() {
  const s = state.interface;
  if (s.kind === "axi")
    s.channels[s.channel] = { valid: s.valid, ready: s.ready, count: s.count };
}
function drawLSU() {
  const s = state.lsu;
  setSVG("#lsu-svg", renderLSU(s));
  $("#lsu-status").textContent =
    `C${s.cycle} · ${["IDLE", "EXEC", "LOAD_WB", "IDLE"][s.cycle]}`;
  $("#lsu-event").textContent = lsuEvents[s.cycle];
  $("#lsu-next").textContent = s.cycle === 3 ? "重新走一遍 ↺" : "下一周期 →";
  $("#lsu-expand").textContent = s.expanded ? "收起内部 ↗" : "展开内部 ↙";
  $("#lsu-expand").setAttribute("aria-expanded", String(s.expanded));
}
function drawAllModules() {
  $("#operand-a").value = state.compute.a;
  $("#operand-b").value = state.compute.b;
  $("#alu-operation").value = state.compute.operation;
  $("#storage-value").value = "12345678";
  $("#control-stall").checked = state.control.stall;
  drawCompute();
  drawStorage();
  drawControl(true);
  drawInterface();
  drawLSU();
}

function buildWireTabs() {
  $("#wire-tabs").innerHTML = Object.entries(wireTypes)
    .map(
      ([kind, info]) =>
        `<button class="wire-tab" role="tab" aria-selected="${kind === state.wire.kind}" data-wire="${kind}" style="--wire-color:${info.color}">${wireIcon(kind)}<strong>${info.title}</strong><small>${info.en}</small></button>`,
    )
    .join("");
}
function drawWireFigure() {
  setSVG("#connection-svg", renderWire(state.wire));
}
function drawWire() {
  const s = state.wire,
    info = wireTypes[s.kind];
  $$(".wire-tab").forEach((button) => {
    const selected = button.dataset.wire === s.kind;
    button.classList.toggle("active", selected);
    button.setAttribute("aria-selected", String(selected));
    button.tabIndex = selected ? 0 : -1;
  });
  $("#wire-title").textContent = info.title;
  $("#wire-type-dot").style.background = info.color;
  $("#wire-subtitle").textContent =
    info.en + " · " + (s.kind === "control" ? "selection" : "32 bit");
  $("#wire-lesson-title").textContent = info.lesson;
  $("#wire-lesson").textContent = info.description;
  $("#wire-features").innerHTML = info.features
    .map((f) => "<span>" + escape(f) + "</span>")
    .join("");
  $("#wire-short-id").textContent = info.en;
  $("#wire-phase").textContent = info.steps[s.step];
  $("#wire-signals").innerHTML = signalMarkup(s);
  $("#wire-manual").classList.toggle("hidden", s.kind !== "handshake");
  $("#wire-valid").checked = s.manual ? s.valid : s.step === 1 || s.step === 2;
  $("#wire-ready").checked = s.manual ? s.ready : s.step >= 2;
  $("#wire-play").textContent = s.playing
    ? "Ⅱ 暂停"
    : "▶ " + (s.step === 3 ? "再播放一次" : "播放演示");
  $("#wire-status").textContent =
    (s.playing ? "演示中" : "已暂停") +
    " · " +
    info.steps[s.step] +
    (s.manual ? " · 手动条件" : "");
  $("#wire-timeline").innerHTML = info.steps
    .map(
      (label, i) =>
        `<button data-wire-step="${i}" class="${i === s.step ? "active" : ""}" aria-current="${i === s.step ? "step" : "false"}"><span class="step-number">${String(i + 1).padStart(2, "0")}</span><span>${label}</span></button>`,
    )
    .join("");
  activate("[data-detail]", s.detail, "data-detail");
  drawWireFigure();
}
function pauseWire() {
  state.wire.playing = false;
  cancelAnimationFrame(frameId);
  frameId = 0;
  lastTime = 0;
  drawWire();
}
function resetWire() {
  pauseWire();
  Object.assign(state.wire, {
    step: 0,
    elapsed: 0,
    progress: 0,
    playing: false,
    manual: false,
    valid: true,
    ready: false,
  });
  drawWire();
}
function selectWire(kind) {
  pauseWire();
  state.wire.kind = kind;
  state.wire.selected = false;
  resetWire();
}
function jumpWire(step) {
  pauseWire();
  Object.assign(state.wire, {
    step,
    elapsed: 0,
    progress: step === 2 ? 1 : 0,
    manual: false,
  });
  drawWire();
}
const duration = (step) => (step === 2 ? 1800 : 1050);
function animate(now) {
  const s = state.wire;
  if (!s.playing) return;
  const dt = lastTime ? Math.min(now - lastTime, 100) : 0;
  lastTime = now;
  s.elapsed += dt * s.speed;
  s.progress = reducedMotion.matches
    ? 1
    : Math.min(1, s.elapsed / duration(s.step));
  if (s.elapsed >= duration(s.step)) {
    s.elapsed = 0;
    s.progress = 0;
    if (s.step === 3) {
      pauseWire();
      return;
    }
    s.step += 1;
    drawWire();
  } else if (s.step === 2) drawWireFigure();
  frameId = requestAnimationFrame(animate);
}
function playWire() {
  const s = state.wire;
  if (s.playing) {
    pauseWire();
    return;
  }
  if (s.step === 3 && s.progress >= 1) {
    s.step = 0;
    s.elapsed = 0;
    s.progress = 0;
  }
  if (s.manual && s.step === 1 && (!s.valid || !s.ready)) {
    toast("valid 与 ready 同为 1 后，才能接受。");
    return;
  }
  s.manual = false;
  s.playing = true;
  lastTime = 0;
  drawWire();
  frameId = requestAnimationFrame(animate);
}

function drawRealFigure() {
  const s = state.real;
  $("#real-connection-svg").setAttribute(
    "viewBox",
    s.expanded ? "0 0 1400 850" : "0 0 1400 470",
  );
  $("#real-connection-svg").parentElement.classList.toggle(
    "expanded",
    s.expanded,
  );
  setSVG("#real-connection-svg", renderRealConnection(s));
}
function drawReal() {
  const s = state.real,
    snap = snapshot(s);
  drawRealFigure();
  $("#real-cycle-label").textContent = snap.cycle + " · " + snap.lsu;
  $("#real-play").textContent = s.playing
    ? "Ⅱ 暂停"
    : !s.expanded
      ? "▶ 展开并播放"
      : s.step === 3
        ? "▶ 重新播放"
        : "▶ 播放派发";
  $("#real-playback-status").textContent =
    (s.playing ? "演示中" : "已暂停") + " · " + snap.label;
  $("#real-focus-bar").classList.toggle("hidden", !s.expanded);
  $("#real-timeline").innerHTML = renderRealTimeline(s);
  $("#real-signal-table").innerHTML = renderRealSignals(s);
  $("#real-explanation").innerHTML = renderRealExplanation(s);
  activate(
    "[data-real-detail]",
    s.expanded ? "detail" : "bundle",
    "data-real-detail",
  );
  activate("[data-real-focus]", s.focus, "data-real-focus");
}
function pauseReal() {
  state.real.playing = false;
  cancelAnimationFrame(realFrameId);
  realFrameId = 0;
  realLastTime = 0;
  drawReal();
}
function resetReal() {
  pauseReal();
  Object.assign(state.real, { step: 0, progress: 0, elapsed: 0, signal: null });
  drawReal();
}
function animateReal(now) {
  const s = state.real;
  if (!s.playing) return;
  const delta = realLastTime ? Math.min(now - realLastTime, 100) : 0;
  realLastTime = now;
  s.elapsed += delta * s.speed;
  const length = snapshot(s).event ? 2100 : 1600;
  s.progress = reducedMotion.matches ? 1 : Math.min(1, s.elapsed / length);
  if (s.elapsed >= length) {
    if (s.step === 3) {
      s.progress = 1;
      pauseReal();
      return;
    }
    s.step++;
    s.elapsed = 0;
    s.progress = 0;
    drawReal();
  } else if (snapshot(s).event) drawRealFigure();
  realFrameId = requestAnimationFrame(animateReal);
}
function playReal() {
  const s = state.real;
  if (s.playing) {
    pauseReal();
    return;
  }
  if (s.step === 3 && s.progress >= 1) {
    s.step = 0;
    s.elapsed = 0;
    s.progress = 0;
  }
  s.expanded = true;
  s.playing = true;
  realLastTime = 0;
  drawReal();
  realFrameId = requestAnimationFrame(animateReal);
}
function showConnectionDemo(next) {
  pauseWire();
  pauseReal();
  connectionDemo = next;
  $("#real-connection-demo").classList.toggle("hidden", next !== "real");
  $("#style-connection-demo").classList.toggle("hidden", next !== "styles");
  activate("[data-connection-demo]", next, "data-connection-demo");
  $("#connection-heading").textContent =
    next === "real" ? "一根线束，展开真实连接。" : "两端之间，发生了什么？";
  $("#connection-description").textContent =
    next === "real"
      ? "从 Dispatch 到 LSU，追踪命令数据、派发条件和门控反馈。"
      : "切换连线类型，播放一次传输；展开后查看条件与载荷。";
}

document.addEventListener("click", (event) => {
  const button = event.target.closest(
    "button,[data-cell],[data-busy],[data-target],[data-channel],[data-lsu-cycle],[data-wire-select],[data-endpoint],[data-real-expand],[data-real-signal]",
  );
  if (!button) return;
  const d = button.dataset;
  if (d.view) {
    showView(d.view);
    return;
  }
  if (d.family) {
    filterFamily(d.family);
    return;
  }
  if (d.connectionDemo) {
    showConnectionDemo(d.connectionDemo);
    return;
  }
  if (d.realExpand) {
    state.real.expanded = true;
    drawReal();
    return;
  }
  if (d.realDetail) {
    state.real.expanded = d.realDetail === "detail";
    drawReal();
    return;
  }
  if (d.realFocus) {
    state.real.focus = d.realFocus;
    drawReal();
    return;
  }
  if (d.realSignal) {
    state.real.signal = d.realSignal;
    const field = signalGroups.find((f) => f.id === d.realSignal);
    if (state.real.focus !== "all" && field) state.real.focus = field.group;
    drawReal();
    return;
  }
  if (d.realStep !== undefined) {
    pauseReal();
    Object.assign(state.real, {
      step: Number(d.realStep),
      elapsed: 0,
      progress: 1,
    });
    drawReal();
    return;
  }
  if (d.compute) {
    state.compute.kind = d.compute;
    state.compute.step = 0;
    state.compute.flash = false;
    drawCompute();
    return;
  }
  if (d.storage) {
    state.storage.kind = d.storage;
    state.storage.selected = d.storage === "regfile" ? 5 : 0;
    state.storage.changed.clear();
    drawStorage();
    return;
  }
  if (d.cell !== undefined) {
    state.storage.selected = Number(d.cell);
    drawStorage();
    return;
  }
  if (d.busy !== undefined) {
    const i = Number(d.busy);
    if (i === 0) {
      toast("x0 始终可用，不置 busy。");
      return;
    }
    state.storage.busy.has(i)
      ? state.storage.busy.delete(i)
      : state.storage.busy.add(i);
    drawStorage();
    return;
  }
  if (d.control) {
    Object.assign(state.control, {
      kind: d.control,
      target:
        d.control === "dispatch" ? "LSU" : d.control === "mux" ? "1" : "taken",
      stall: false,
      flash: false,
    });
    $("#control-stall").checked = false;
    drawControl(true);
    return;
  }
  if (d.target !== undefined) {
    state.control.target = d.target;
    $("#control-target").value = d.target;
    drawControl();
    return;
  }
  if (d.interface) {
    saveAXI();
    Object.assign(state.interface, {
      kind: d.interface,
      valid: true,
      ready: false,
      count: 0,
      flash: false,
    });
    if (d.interface === "axi")
      Object.assign(
        state.interface,
        state.interface.channels[state.interface.channel] || {},
      );
    drawInterface();
    return;
  }
  if (d.channel) {
    saveAXI();
    Object.assign(
      state.interface,
      { channel: d.channel, flash: false },
      state.interface.channels[d.channel] || {
        valid: true,
        ready: false,
        count: 0,
      },
    );
    drawInterface();
    return;
  }
  if (d.lsuCycle !== undefined) {
    state.lsu.cycle = Number(d.lsuCycle);
    drawLSU();
    return;
  }
  if (d.wire) {
    selectWire(d.wire);
    return;
  }
  if (d.detail) {
    state.wire.detail = d.detail;
    drawWire();
    return;
  }
  if (d.wireStep !== undefined) {
    jumpWire(Number(d.wireStep));
    return;
  }
  if (d.wireSelect) {
    state.wire.selected = !state.wire.selected;
    drawWireFigure();
    return;
  }
  if (d.endpoint) {
    toast(
      d.endpoint === "left"
        ? "左端：" +
            (state.wire.kind === "response" || state.wire.kind === "feedback"
              ? "返回目标"
              : "发送源端")
        : "右端：" +
            (state.wire.kind === "response" || state.wire.kind === "feedback"
              ? "返回源端"
              : "接收目标"),
    );
    return;
  }
  switch (button.id) {
    case "real-play":
      playReal();
      break;
    case "real-next":
      pauseReal();
      state.real.step = (state.real.step + 1) % 4;
      state.real.progress = 1;
      state.real.elapsed = 0;
      state.real.expanded = true;
      drawReal();
      break;
    case "real-reset":
      resetReal();
      break;
    case "compute-action":
      if (state.compute.kind === "mlu")
        state.compute.step = (state.compute.step + 1) % 3;
      if (state.compute.kind === "dvu")
        state.compute.step =
          state.compute.step >= 32 ? 0 : Math.min(32, state.compute.step + 8);
      state.compute.flash = true;
      drawCompute();
      break;
    case "storage-action": {
      const s = state.storage,
        value = $("#storage-value").value.trim().replace(/^0x/i, "");
      if (!/^[0-9a-f]{1,8}$/i.test(value)) {
        toast("请输入 1～8 位十六进制数。");
        return;
      }
      if (s.kind === "regfile" && s.selected === 0) return;
      (s.kind === "tcm" ? s.memory : s.regs)[s.selected] =
        parseInt(value, 16) >>> 0;
      s.changed.add(s.selected);
      drawStorage();
      break;
    }
    case "storage-clear":
      state.storage.kind === "scoreboard"
        ? state.storage.busy.clear()
        : state.storage.changed.clear();
      drawStorage();
      break;
    case "control-action": {
      const s = state.control;
      if (s.kind === "dispatch") {
        if (s.stall) {
          toast("stall 有效：本次未派发。");
          return;
        }
        s.flash = true;
        toast("本次派发至 " + s.target + "。");
      } else if (s.kind === "mux")
        s.target = String((Number(s.target) + 1) % 3);
      else s.target = s.target === "taken" ? "not-taken" : "taken";
      $("#control-target").value = s.target;
      drawControl();
      break;
    }
    case "interface-action": {
      const s = state.interface;
      if (!s.valid || !s.ready) {
        s.flash = false;
        toast("未接受：等待 " + (!s.valid ? "valid" : "ready") + "。");
        drawInterface();
        return;
      }
      s.count++;
      s.flash = true;
      saveAXI();
      drawInterface();
      toast(
        (s.kind === "axi" ? s.channel + " 通道" : "DBUS") + "在本沿接受 1 次。",
      );
      break;
    }
    case "lsu-expand":
      state.lsu.expanded = !state.lsu.expanded;
      drawLSU();
      break;
    case "lsu-next":
      state.lsu.cycle = (state.lsu.cycle + 1) % 4;
      drawLSU();
      break;
    case "lsu-reset":
      state.lsu.cycle = 0;
      drawLSU();
      break;
    case "wire-play":
      playWire();
      break;
    case "wire-step":
      jumpWire((state.wire.step + 1) % 4);
      break;
    case "wire-reset":
      resetWire();
      break;
    case "wire-check": {
      const s = state.wire;
      pauseWire();
      s.manual = true;
      s.valid = $("#wire-valid").checked;
      s.ready = $("#wire-ready").checked;
      if (!s.valid || !s.ready) {
        s.step = 1;
        s.progress = 0;
        drawWire();
        toast("未接受：" + (!s.valid ? "valid = 0" : "ready = 0") + "。");
        return;
      }
      s.step = 2;
      s.elapsed = 0;
      s.progress = 0;
      s.playing = true;
      lastTime = 0;
      drawWire();
      frameId = requestAnimationFrame(animate);
      break;
    }
    case "reset-all":
      pauseWire();
      pauseReal();
      architectureController?.resetDemo();
      if (view === "learning") learningController?.reset();
      state = initial();
      drawAllModules();
      buildWireTabs();
      drawWire();
      drawReal();
      $("#wire-speed").value = "1";
      $("#real-speed").value = "1";
      $("#real-scene").value = "normal";
      toast("已重置所有模块与连线演示。");
      break;
  }
});

document.addEventListener("change", (event) => {
  const { id, value, checked } = event.target;
  if (id === "operand-a" || id === "operand-b") {
    const number = Math.max(
      0,
      Math.min(0xffffffff, Math.trunc(Number(value) || 0)),
    );
    event.target.value = number;
    state.compute[id === "operand-a" ? "a" : "b"] = number;
    state.compute.step = 0;
    state.compute.flash = false;
    drawCompute();
  } else if (id === "alu-operation") {
    state.compute.operation = value;
    drawCompute();
  } else if (id === "control-target") {
    state.control.target = value;
    drawControl();
  } else if (id === "control-stall") {
    state.control.stall = checked;
    state.control.flash = false;
    drawControl();
  } else if (id === "port-valid" || id === "port-ready") {
    state.interface[id === "port-valid" ? "valid" : "ready"] = checked;
    state.interface.flash = false;
    saveAXI();
    drawInterface();
  } else if (id === "wire-speed") {
    state.wire.speed = Number(value);
  } else if (id === "real-speed") {
    state.real.speed = Number(value);
  } else if (id === "real-scene") {
    pauseReal();
    state.real.scene = value;
    Object.assign(state.real, {
      step: 0,
      progress: 0,
      elapsed: 0,
      signal: null,
    });
    drawReal();
  } else if (id === "wire-valid" || id === "wire-ready") {
    // Capture both before pausing: drawing a paused sample updates the checkboxes.
    const valid = $("#wire-valid").checked,
      ready = $("#wire-ready").checked;
    pauseWire();
    Object.assign(state.wire, {
      manual: true,
      valid,
      ready,
      step: 1,
      elapsed: 0,
      progress: 0,
    });
    drawWire();
  }
});
document.addEventListener("keydown", (event) => {
  const target = event.target;
  if (
    (event.key === "Enter" || event.key === " ") &&
    target.matches('svg [role="button"]')
  ) {
    event.preventDefault();
    target.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  }
  if (event.key === "Escape") {
    state.wire.selected = false;
    state.real.signal = null;
    drawWireFigure();
    drawReal();
  }
  if (
    target.matches(".wire-tab") &&
    ["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)
  ) {
    event.preventDefault();
    const keys = Object.keys(wireTypes),
      index = keys.indexOf(state.wire.kind);
    const next =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? keys.length - 1
          : (index + (event.key === "ArrowRight" ? 1 : -1) + keys.length) %
            keys.length;
    selectWire(keys[next]);
    $(`[data-wire="${keys[next]}"]`).focus();
  }
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    if (state.wire.playing) pauseWire();
    if (state.real.playing) pauseReal();
  }
});
initHome();
const catalogController = initCatalog();
architectureController = initArchitecture({ navigate: showView });
learningController = initGuidedLearning({
  explore(caseId, cycle) {
    showView("architecture");
    architectureController.exploreLesson(caseId, cycle);
  },
});
drawAllModules();
buildWireTabs();
drawWire();
drawReal();
function restoreView() {
  const hash = location.hash.slice(1);
  if (hash === "learn" || hash.startsWith("learn/")) {
    learningController.restore(location.hash);
    showView("learning");
  } else if (hash === "catalog" || hash.startsWith("catalog/")) {
    showView("catalog", location.hash);
  } else if (
    ["home", "architecture", "connections", "modules"].includes(hash)
  ) {
    showView(hash);
  } else if (
    ["compute", "storage", "control", "interface", "composite"].includes(hash)
  ) {
    filterFamily(hash);
  } else showView("home");
}
restoreView();
window.addEventListener("hashchange", restoreView);
