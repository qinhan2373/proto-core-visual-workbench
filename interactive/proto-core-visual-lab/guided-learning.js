import { escape, hex } from "./modules.js";
import { catalog, rtlBase } from "./catalog-model.js";
import { renderSymbol } from "./module-symbols.js";
import {
  renderLearningMap,
  renderProgressCenter,
} from "./guided-learning-dashboard.js";
import { moduleInternalState } from "./module-state-model.js";
import { renderInternalView } from "./module-state-views.js";
import {
  renderLearningScene,
  positionLearningPackets,
} from "./guided-learning-scene.js";
import {
  courses,
  learningStorageKey,
  readLearningProgress,
  lessonFrame,
  lessonIndex,
  visitLesson,
  courseViewed,
  hasSharedIntroduction,
  learningProgressSummary,
} from "./guided-learning-model.js";

const moduleById = new Map(catalog.map((m) => [m.id, m]));
moduleById.set("fault", moduleById.get("fault_ctrl"));
const icon = (id) => renderSymbol(moduleById.get(id), { labels: false });
const btn = (action, label, cls = "", attrs = "") =>
  `<button type="button" class="guide-button ${cls}" data-guide-action="${action}" ${attrs}>${label}</button>`;
const badge = (label) => `<span class="guide-badge">${label}</span>`;
export function initGuidedLearning({ explore }) {
  const root = document.querySelector("#learning-view");
  const side = document.querySelector("#learning-side-nav");
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  let progress;
  try {
    progress = readLearningProgress(localStorage.getItem(learningStorageKey));
  } catch {
    progress = readLearningProgress(null);
  }
  const state = {
    screen: "home",
    course: "add",
    step: 0,
    progress: 0,
    playing: false,
    continuous: false,
    speed: 1,
    active: false,
    choice: null,
    module: null,
    selected: 3,
    radix: "hex",
    notice: "",
    motion: !reduced.matches,
  };
  let animation = 0,
    lastTime = null;
  const course = () => courses[state.course];
  const step = () => course().steps[state.step];
  const frame = () => lessonFrame(state.course, state.step, state.progress);
  function save() {
    try {
      localStorage.setItem(learningStorageKey, JSON.stringify(progress));
    } catch {
      /* Session progress remains usable. */
    }
  }
  function viewed() {
    visitLesson(progress, state.course, step().id);
    if (
      courseViewed(progress, state.course) &&
      !progress.completed.includes(state.course)
    )
      progress.completed.push(state.course);
    save();
  }
  function currentHash() {
    return state.screen === "lesson"
      ? `#learn/${state.course}/${step().id}`
      : state.screen === "map"
        ? `#learn/map/${state.course}`
        : state.screen === "progress"
          ? "#learn/progress"
          : "#learn";
  }
  function updateHash() {
    history.replaceState(null, "", currentHash());
  }
  function pause() {
    state.playing = false;
    cancelAnimationFrame(animation);
    animation = 0;
    lastTime = null;
    syncPlayback();
  }
  function home() {
    pause();
    state.screen = "home";
    state.notice = "";
    updateHash();
    render();
    window.scrollTo({ top: 0, behavior: "instant" });
  }
  function start(route = "add", id = null) {
    pause();
    state.course = courses[route] ? route : "add";
    state.step = id ? lessonIndex(state.course, id) : 0;
    state.screen = "lesson";
    state.progress = 0;
    state.choice = null;
    state.module = null;
    state.notice =
      id && state.step >= 3
        ? `已载入 ${course().example.instruction} 的独立案例。x1=${hex(course().frames[0].x1)}，x3 初值为 ${hex(0)}。`
        : "";
    updateHash();
    render();
    window.scrollTo({ top: 0, behavior: "instant" });
    play();
  }
  function go(index, mark = true) {
    const position = { left: window.scrollX, top: window.scrollY };
    if (mark) viewed();
    pause();
    state.step = Math.max(0, Math.min(course().steps.length - 1, index));
    state.progress = 0;
    state.choice = null;
    state.notice = "";
    updateHash();
    render();
    root.querySelector("#guide-caption-title")?.focus({ preventScroll: true });
    play();
    window.scrollTo({ ...position, behavior: "instant" });
  }
  function showMap(mark = false) {
    pause();
    if (mark) {
      viewed();
      if (
        courseViewed(progress, state.course) &&
        !progress.completed.includes(state.course)
      ) {
        progress.completed.push(state.course);
        save();
      }
    }
    state.screen = "map";
    state.module = null;
    updateHash();
    render();
    window.scrollTo({ top: 0, behavior: "instant" });
  }
  function drawScene(enter = false) {
    const svg = root.querySelector("#guide-scene");
    if (!svg) return;
    svg.classList.toggle("guide-scene-enter", enter && state.motion);
    svg.innerHTML = renderLearningScene(
      state.course,
      state.step,
      state.progress,
    );
    svg.dataset.course = state.course;
    svg.dataset.cycle = frame().cycle;
    svg.dataset.step = step().id;
    positionLearningPackets(svg, state.progress, !state.motion);
  }
  function syncPlayback() {
    const playing = root.querySelector('[data-guide-action="play"]');
    if (playing)
      playing.textContent = state.playing
        ? "Ⅱ 暂停"
        : state.progress >= 1
          ? "↺ 重播本幕"
          : "▶ 播放本幕";
    const scrub = root.querySelector("#guide-scrub");
    if (scrub) scrub.value = state.progress;
    const cycle = root.querySelector("#guide-cycle");
    if (cycle)
      cycle.textContent = `C${frame().cycle}${state.playing ? " · 演示中" : " · 已停留"}`;
    const edge = root.querySelector("#guide-edge");
    if (edge)
      edge.textContent = step().sampleRange
        ? `逐周期采样 C${step().cycle}～C${step().endCycle}`
        : step().endCycle != null
          ? state.progress >= 1
            ? `已跨过 C${step().cycle} → C${step().endCycle} 更新沿`
            : `本幕将观察 C${step().cycle} → C${step().endCycle}`
          : `本幕停在 C${step().cycle} 讲解`;
    const theater = root.querySelector(".guide-theater");
    if (theater) theater.classList.toggle("guide-playing", state.playing);
    root
      .querySelector(".guide-question")
      ?.classList.toggle("hidden", state.progress < 1);
  }
  function setProgress(value) {
    const wasFinished = state.progress >= 1;
    const previousCycle = frame().cycle;
    state.progress = Math.min(1, Math.max(0, Number(value) || 0));
    if (wasFinished !== state.progress >= 1 || previousCycle !== frame().cycle)
      drawScene();
    else {
      const svg = root.querySelector("#guide-scene");
      if (svg) positionLearningPackets(svg, state.progress, !state.motion);
    }
    syncPlayback();
  }
  function tick(time) {
    if (!state.playing || !state.active || document.hidden) {
      pause();
      return;
    }
    const delta = lastTime == null ? 0 : Math.min(100, time - lastTime);
    lastTime = time;
    setProgress(state.progress + (delta * state.speed) / step().duration);
    if (state.progress >= 1) {
      viewed();
      pause();
      if (state.continuous && !step().quiz && step().id !== "finish")
        go(state.step + 1, false);
      return;
    }
    animation = requestAnimationFrame(tick);
  }
  function play() {
    if (!state.active || state.screen !== "lesson") return;
    if (state.progress >= 1) {
      state.progress = 0;
      drawScene();
    }
    if (!state.motion) {
      setProgress(1);
      viewed();
      pause();
      return;
    }
    state.playing = true;
    lastTime = null;
    syncPlayback();
    animation = requestAnimationFrame(tick);
  }
  function next() {
    if (step().id === "finish") showMap(true);
    else go(state.step + 1);
  }
  function renderSide() {
    const summary = learningProgressSummary(progress);
    side.innerHTML = `<div class="side-label">学习路径</div><div class="guide-side-path">${btn("home", "◉  选择学习目标", state.screen === "home" ? "selected" : "")}${btn("map", "⌁  我的学习地图", state.screen === "map" ? "selected" : "")}${btn("progress", "◷  学习进度中心", state.screen === "progress" ? "selected" : "")}<p>先认识局部，<br>再把整个核连起来。</p><small>${summary.learned} / ${summary.total} 个执行单元已学习<br>${summary.completedRoutes} / ${summary.totalRoutes} 条路线已完成</small></div>`;
  }
  function renderHome() {
    const learned = hasSharedIntroduction(progress);
    root.innerHTML = `<div class="guide-home">
      <div class="guide-home-hero">
        <div class="guide-home-copy"><div class="guide-kicker"><i></i> PROTO-CORE · LEARNING JOURNEYS</div>
          <h1 id="learning-heading">您想<span>学习什么？</span></h1>
          <p>从一条指令开始，<br>一步一步，走进这个核。</p>
          <div class="guide-hero-foot"><span>看见数据</span><b>→</b><span>理解模块</span><b>→</b><span>探索全貌</span></div>
        </div>
        <div class="guide-hero-art" aria-hidden="true"><svg id="guide-home-art" viewBox="0 170 1200 500">${renderLearningScene("add", 6, 0.45)}</svg><span class="guide-art-caption">两路操作数，一次加法，一次状态更新。</span></div>
      </div>
      <div class="guide-home-section"><div><span class="guide-kicker">CHOOSE YOUR JOURNEY</span><h2>先选一段旅程</h2></div>${progress.completed.length ? btn("map", "打开我的学习地图 ↗", "quiet") : badge("从基础到执行，不需要先读懂整张架构图")}</div>
      <div class="guide-choices">
        <article class="guide-choice guide-choice-add"><div class="guide-choice-top"><span>01 / ARITHMETIC</span><em>${progress.completed.includes("add") ? "已浏览 · 可以重看" : "推荐第一站"}</em></div><div class="guide-choice-content"><div><h3>一条加法指令<br>怎样完成？</h3><p>跟随两路操作数，从取指到 x3 中的 0x0000000C。</p></div><div class="guide-choice-symbol">${icon("alu")}</div></div><code>ADD x3, x1, x2</code><div class="guide-choice-bottom">${btn("start", "开始完整旅程 <span>→</span>", "primary", 'data-course="add"')}<small>9 幕 · 随时暂停与回看</small></div></article>
        <article class="guide-choice guide-choice-lw"><div class="guide-choice-top"><span>02 / MEMORY</span><em>${progress.completed.includes("lw") ? "已浏览 · 可以重看" : "认识 LSU"}</em></div><div class="guide-choice-content"><div><h3>CPU 怎样从内存<br>取回一个数？</h3><p>计算地址、等待接受，让 0x0000002A 回到寄存器。</p></div><div class="guide-choice-symbol">${icon("lsu")}</div></div><code>LW x3, 0(x1)</code><div class="guide-choice-bottom">${btn("start", learned ? "从 Dispatch 继续 <span>→</span>" : "开始访存旅程 <span>→</span>", "primary", `data-course="lw"${learned ? ' data-lesson="decode"' : ""}`)}${learned ? btn("start", "完整重看", "quiet", 'data-course="lw"') : `<small>${courses.lw.steps.length} 幕 · 包含取指基础</small>`}</div></article>
      </div>
      <div class="guide-more-journeys"><div class="guide-home-section"><div><span class="guide-kicker">MORE PATHS</span><h2>认识其他执行单元与访存分支</h2></div>${btn("progress", "查看我的学习进度 ↗", "quiet")}</div><div class="guide-extra-courses">${[
        "beq",
        "mul",
        "div",
        "csrrw",
        "sw",
        "lw-misaligned",
      ]
        .map((id) => {
          const c = courses[id];
          return `<article><span>${icon(c.unit)}</span><small>${c.unit.toUpperCase()} · ${progress.completed.includes(id) ? "✓ 已学习此路线" : c.steps.length + " 幕"}</small><h3>${c.name}</h3><p>${c.title}</p>${btn("start", "开始学习 →", "", `data-course="${id}"${learned ? ' data-lesson="decode"' : ""}`)}</article>`;
        })
        .join("")}</div></div>
      <div class="guide-other-entries"><div><h2>也可以先认识一个模块</h2><p>直接进入它参与的演示片段。</p></div><div class="guide-module-entries">${[
        ["IFU", "add", "ifu"],
        ["Dispatch", "add", "decode"],
        ["Regfile", "add", "dispatch"],
        ["ALU", "add", "alu"],
        ["LSU", "lw", "lsu"],
      ]
        .map(([name, c, id]) =>
          btn("start", name, "", `data-course="${c}" data-lesson="${id}"`),
        )
        .join("")}</div></div>
      <div class="guide-explore-entry"><div><span class="guide-kicker">SYSTEM EXPLORER</span><h2>想先看看全貌，或自己探索？</h2><p>整核架构保留全部模块、接口与 51 条单指令案例，可缩放、展开和逐周期观察。</p></div><button type="button" class="guide-button quiet" data-view="architecture">进入整核探索 ↗</button></div>
    </div>`;
    positionLearningPackets(root.querySelector("#guide-home-art"), 0.45, true);
  }
  function renderQuiz() {
    const q = step().quiz;
    if (!q) return "";
    const answered = state.choice != null,
      correct = state.choice === q.answer;
    return `<div class="guide-question${state.progress < 1 ? " hidden" : ""}"><span>试着判断 · 可跳过</span><strong>${escape(q.question)}</strong><div>${q.options.map((option, i) => btn("answer", escape(option), answered && state.choice === i ? (correct ? "correct" : "retry") : "", `data-answer="${i}" aria-pressed="${state.choice === i}"`)).join("")}</div><p class="guide-answer" role="status">${answered ? (correct ? "判断正确。" : "再观察一下。") + escape(q.explanation) : "先想一想，再观察当前保存值。"}</p></div>`;
  }
  function renderLesson() {
    const c = course(),
      s = step(),
      index = state.step;
    const phase = s.stage.startsWith("IF")
      ? 0
      : s.stage.startsWith("ID")
        ? 1
        : s.stage === "EX"
          ? 2
          : 3;
    root.innerHTML = `<div class="guide-lesson" style="--journey-color:${c.color}">
      <div class="guide-lesson-heading"><div>${btn("home", "← 学习目标", "quiet")}<span>${escape(c.title)}</span></div><div>${btn("map", "⌁ 学习地图", "quiet")}${btn("progress", "学习进度", "quiet")}${btn("explore", "在整核中定位 ↗", "quiet")}</div></div>
      <div class="guide-mission"><div><span class="guide-kicker">${state.course.toUpperCase()} / SINGLE INSTRUCTION</span><strong>${escape(c.example.instruction)}</strong></div><p>${`x1 = <b>${hex(c.example.rs1)}</b>${c.example.operands > 1 ? ` · x2 = <b>${hex(c.example.rs2)}</b>` : ""}`}<span>${c.example.completion === "halt" ? "本例停在故障捕获" : c.example.writesRd ? "目的寄存器：x3" : "不写回通用寄存器"}</span></p><div class="guide-steps-count"><b>${String(index + 1).padStart(2, "0")}</b><span>/ ${String(c.steps.length).padStart(2, "0")} 幕</span></div></div>
      ${state.notice ? `<p class="guide-notice" role="status">${escape(state.notice)}</p>` : ""}
      <nav class="guide-phase-path" aria-label="当前指令的学习环节">${[
        ["IF", "取指", "ifu"],
        ["ID", "识别与派发", "decode"],
        ["EX", c.unit.toUpperCase() + " 执行", c.executeStep],
        c.steps.some((s) => s.id === "writeback")
          ? ["WB", "写回事件", "writeback"]
          : c.example.completion === "redirect"
            ? ["PC", "重定向", "redirect"]
            : c.example.misaligned
              ? ["FAULT", "故障捕获", "alignment-fault"]
              : ["END", "接受写请求", "memory-accept"],
      ]
        .map(([name, label, id], i) =>
          btn(
            "jump",
            `<span>${name}</span>${label}`,
            i === phase ? "active" : i < phase ? "passed" : "",
            `data-lesson="${id}" aria-current="${i === phase ? "step" : "false"}"`,
          ),
        )
        .join('<i aria-hidden="true">→</i>')}</nav>
      <div class="guide-theater${state.motion ? " guide-motion" : ""}" data-scene="${s.scene}">
        <div class="guide-stage"><div class="guide-stage-grid"></div><svg id="guide-scene" viewBox="0 0 1200 720" role="group" aria-label="${escape(s.title)}，点击模块查看职责和当前状态"></svg><span class="guide-stage-tip">点击模块，继续看看里面 <span>↗</span></span></div>
        <aside class="guide-caption" aria-labelledby="guide-caption-title"><div class="guide-caption-top"><span class="guide-kicker">${String(index + 1).padStart(2, "0")} / ${s.short}</span><i></i></div><h2 id="guide-caption-title" tabindex="-1">${escape(s.title)}</h2><p class="guide-narration">${escape(s.text)}</p><p class="guide-observe"><span>看这里</span>${escape(s.focus)}</p>${s.term ? `<details class="guide-term"><summary>${escape(s.term[0])} 是什么？</summary><p>${escape(s.term[1])}</p></details>` : ""}${renderQuiz()}${["accept", "writeback"].includes(s.id) ? btn("inspect", "查看等待标记 · Scoreboard ↗", "quiet", 'data-module="scoreboard"') : ""}<div class="guide-fact">${escape(s.fact)}</div></aside>
      </div>
      <div class="guide-player"><div class="guide-player-controls">${btn("play", "▶ 播放本幕", "quiet")}${btn("replay", "↺", "quiet", 'aria-label="重播本幕"')}<label>速度<select id="guide-speed" aria-label="讲解播放速度">${[0.5, 1, 1.5, 2].map((v) => `<option value="${v}" ${state.speed === v ? "selected" : ""}>${v}×</option>`).join("")}</select></label></div><div class="guide-time"><div><span id="guide-cycle"></span><small id="guide-edge"></small></div><input id="guide-scrub" type="range" min="0" max="1" step=".001" value="${state.progress}" aria-label="本幕演示进度"></div><div class="guide-next-controls">${btn("previous", "← 上一幕", "quiet", index === 0 ? "disabled" : "")}${btn("next", s.id === "finish" ? "完成学习 · 展开地图 ↗" : "下一幕 →", "primary")}</div></div>
      <div class="guide-player-options"><label><input type="checkbox" id="guide-continuous" ${state.continuous ? "checked" : ""}> 连续播放 <small>判断题会停下来</small></label><label><input type="checkbox" id="guide-motion" ${state.motion ? "checked" : ""}> 演示动画</label><small>幕是讲解步骤，C 是 RTL 采样点；数据移动用于解释路径。</small></div>
      <div class="guide-chapter-list" aria-label="各幕导航">${c.steps.map((item, i) => btn("jump", `<small>${String(i + 1).padStart(2, "0")}</small>${escape(item.short)}${progress.viewed[state.course].includes(item.id) ? '<span aria-label="已浏览">✓</span>' : ""}`, i === index ? "active" : "", `data-lesson="${item.id}" aria-current="${i === index ? "step" : "false"}"`)).join("")}</div>
    </div>`;
    drawScene(true);
    syncPlayback();
  }
  function renderMap() {
    root.innerHTML = renderLearningMap(progress, state.course);
  }
  function showProgress() {
    pause();
    state.screen = "progress";
    state.module = null;
    updateHash();
    render();
    window.scrollTo({ top: 0, behavior: "instant" });
  }
  function render() {
    renderSide();
    if (state.screen === "home") renderHome();
    else if (state.screen === "map") renderMap();
    else if (state.screen === "progress")
      root.innerHTML = renderProgressCenter(progress);
    else renderLesson();
  }
  function inspector(id) {
    pause();
    root.querySelector("#guide-detail")?.remove();
    state.module = id;
    const module = moduleById.get(id),
      f = frame();
    const dialog = document.createElement("dialog");
    dialog.id = "guide-detail";
    dialog.className = "guide-detail";
    dialog.setAttribute("aria-labelledby", "guide-detail-title");
    dialog.innerHTML = `<div class="guide-detail-heading"><div><span class="guide-kicker">${escape(course().example.instruction)} · C${f.cycle}</span><h2 id="guide-detail-title">${escape(module.title)} · 看看里面</h2></div>${btn("close-detail", "×", "quiet", 'aria-label="关闭模块状态"')}</div><p>${escape(module.summary)}</p><div id="guide-detail-state"></div><a class="guide-detail-source" href="${rtlBase}${module.file}" target="_blank" rel="noopener">查看模块 RTL ↗</a>`;
    root.append(dialog);
    updateInspector();
    dialog.showModal();
    dialog.addEventListener("click", (e) => {
      if (e.target === dialog) {
        const b = dialog.getBoundingClientRect();
        if (
          e.clientX < b.left ||
          e.clientX > b.right ||
          e.clientY < b.top ||
          e.clientY > b.bottom
        )
          dialog.close();
      }
    });
  }
  function updateInspector() {
    const f = frame();
    root.querySelector("#guide-detail-state").innerHTML = renderInternalView(
      moduleInternalState(state.module, f, course().frames[f.cycle - 1]),
      { radix: state.radix, selected: state.selected },
    );
  }
  function parseRoute(hash) {
    const [name, a, b] = hash.replace(/^#/, "").split("/");
    if (name !== "learn") return;
    state.choice = null;
    state.notice = "";
    if (a === "progress") {
      state.screen = "progress";
    } else if (a === "map") {
      state.screen = "map";
      state.course = courses[b] ? b : "add";
    } else if (courses[a]) {
      state.screen = "lesson";
      state.course = a;
      state.step = lessonIndex(a, b);
      state.progress = 0;
    } else state.screen = "home";
  }
  root.addEventListener("click", (event) => {
    const target = event.target.closest(
      "[data-guide-action],[data-guide-module],[data-guide-register],[data-internal-register],[data-internal-radix],[data-internal-lsu-state]",
    );
    if (!target || target.disabled) return;
    const d = target.dataset;
    if (d.internalRegister != null) {
      state.selected = Number(d.internalRegister);
      updateInspector();
      return;
    }
    if (d.internalRadix) {
      state.radix = d.internalRadix;
      updateInspector();
      return;
    }
    if (d.internalLsuState) {
      const candidates = course()
        .steps.map((s, index) => ({ s, index }))
        .filter(({ s }) => s.module === "lsu");
      const selected =
        candidates.find(
          ({ s }) =>
            course().frames[s.cycle].modules.lsu.stateName ===
            d.internalLsuState,
        ) ||
        candidates.find(
          ({ s }) =>
            course().frames[s.endCycle ?? s.cycle].modules.lsu.stateName ===
            d.internalLsuState,
        );
      const match = selected?.index ?? -1;
      if (match >= 0) {
        root.querySelector("#guide-detail")?.close();
        go(match, false);
        if (frame().modules.lsu.stateName !== d.internalLsuState)
          setProgress(1);
        inspector("lsu");
      }
      return;
    }
    if (d.guideRegister != null) {
      state.selected = Number(d.guideRegister);
      inspector("regfile");
      return;
    }
    if (d.guideModule) {
      inspector(d.guideModule);
      return;
    }
    switch (d.guideAction) {
      case "home":
        home();
        break;
      case "start":
        start(d.course, d.lesson);
        break;
      case "next":
        next();
        break;
      case "previous":
        go(state.step - 1, false);
        break;
      case "jump":
        go(lessonIndex(state.course, d.lesson), false);
        break;
      case "play":
        state.playing ? pause() : play();
        break;
      case "replay":
        pause();
        state.progress = 0;
        drawScene();
        play();
        break;
      case "progress":
        showProgress();
        break;
      case "map":
        showMap();
        break;
      case "map-route":
        state.course = d.course;
        updateHash();
        render();
        break;
      case "map-jump":
        start(d.course, d.lesson);
        break;
      case "answer": {
        pause();
        state.choice = Number(d.answer);
        const key = `${state.course}:${step().id}`;
        if (
          state.choice === step().quiz.answer &&
          !progress.practiced.includes(key)
        ) {
          progress.practiced.push(key);
          save();
        }
        const question = root.querySelector(".guide-question");
        question.outerHTML = renderQuiz();
        break;
      }
      case "close-detail":
        root.querySelector("#guide-detail")?.close();
        break;
      case "inspect":
        inspector(d.module);
        break;
      case "explore":
        pause();
        explore(
          state.course,
          state.screen === "lesson"
            ? frame().cycle
            : course().frames.at(-1).cycle,
        );
        break;
    }
  });
  side.addEventListener("click", (event) => {
    const action = event.target.closest("[data-guide-action]")?.dataset
      .guideAction;
    if (action === "home") home();
    if (action === "progress") showProgress();
    if (action === "map") showMap();
  });
  root.addEventListener("input", (event) => {
    if (event.target.id === "guide-scrub") {
      const value = event.target.value;
      pause();
      setProgress(value);
      if (state.progress >= 1) viewed();
    }
  });
  root.addEventListener("change", (event) => {
    const e = event.target;
    if (e.id === "guide-map-route") {
      state.course = e.value;
      updateHash();
      render();
    }
    if (e.id === "guide-speed") state.speed = Number(e.value);
    if (e.id === "guide-continuous") state.continuous = e.checked;
    if (e.id === "guide-motion") {
      state.motion = e.checked;
      if (!state.motion) {
        pause();
        setProgress(1);
        viewed();
      }
      root
        .querySelector(".guide-theater")
        .classList.toggle("guide-motion", state.motion);
    }
  });
  document.addEventListener("keydown", (event) => {
    if (
      !state.active ||
      state.screen !== "lesson" ||
      root.querySelector("dialog[open]") ||
      event.target.matches("input,select,textarea,button,a")
    )
      return;
    if (event.key === "ArrowRight") {
      event.preventDefault();
      next();
    }
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      go(state.step - 1, false);
    }
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) pause();
  });
  reduced.addEventListener("change", (event) => {
    if (event.matches) {
      state.motion = false;
      pause();
      if (state.screen === "lesson") {
        setProgress(1);
        render();
      }
    }
  });
  parseRoute(location.hash);
  render();
  return {
    activate() {
      state.active = true;
      render();
    },
    deactivate() {
      pause();
      state.active = false;
      root.querySelector("#guide-detail")?.close();
    },
    restore(hash) {
      pause();
      parseRoute(hash);
      render();
    },
    reset() {
      if (state.screen === "lesson") {
        pause();
        state.progress = 0;
        state.choice = null;
        render();
      } else home();
    },
    route: currentHash,
  };
}
