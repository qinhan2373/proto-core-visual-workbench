import { catalog } from "./catalog-model.js";
import { renderSymbol } from "./module-symbols.js";
import { escape } from "./modules.js";
import {
  courses,
  executionLearningModules,
  futureLearningFeatures,
  learningProgressSummary,
  learningModuleProgress,
  hasSharedIntroduction,
  sharedLessonIds,
  chapterStatus,
  mapChapters,
} from "./guided-learning-model.js";
const icon = (id) =>
  renderSymbol(
    catalog.find((m) => m.id === id),
    { labels: false },
  );
const button = (action, label, attrs = "", cls = "") =>
  `<button type="button" class="guide-button ${cls}" data-guide-action="${action}" ${attrs}>${label}</button>`;
function routeEntry(progress, id, label = null) {
  const c = courses[id],
    complete = progress.completed.includes(id),
    next =
      c.steps.find(
        (s) =>
          !progress.viewed[id].includes(s.id) &&
          !(hasSharedIntroduction(progress) && sharedLessonIds.includes(s.id)),
      )?.id || "ifu";
  return button(
    "start",
    `${complete ? "✓ " : ""}${label || c.name}<span>→</span>`,
    `data-course="${id}" data-lesson="${complete ? "decode" : next}"`,
    complete ? "is-learned" : "",
  );
}
export function renderLearningMap(progress, route) {
  const current = courses[route],
    complete = progress.completed.includes(route),
    summary = learningProgressSummary(progress);
  return `<div class="guide-map-page guide-curriculum-map"><div class="guide-map-heading"><div><span class="guide-kicker">YOUR LEARNING MAP</span><h1 id="learning-heading">认识模块，选择下一条路线。</h1><p>先走公共基础，再按执行行为分叉。每个分支使用独立的指令、初值与 RTL 快照。</p></div><div>${button("progress", "学习进度 ↗", "", "quiet")}${button("home", "← 学习目标", "", "quiet")}</div></div>
  <div class="guide-map-summary"><div><span class="guide-complete-mark">${complete ? "✓" : "↗"}</span><div><strong>${escape(current.title)} · ${complete ? "已浏览" : "可探索"}</strong><p>${summary.learned} / ${summary.total} 个执行单元已学习 · ${summary.completedRoutes} / ${summary.totalRoutes} 条路线已完成</p></div></div><label>当前路线<select id="guide-map-route" aria-label="选择学习地图路线">${Object.values(
    courses,
  )
    .map(
      (c) =>
        `<option value="${c.id}" ${c.id === route ? "selected" : ""}>${c.unit.toUpperCase()} · ${c.name}</option>`,
    )
    .join("")}</select></label></div>
  <div class="guide-map-foundation"><span class="guide-kicker">01 / 共享基础</span><div>${mapChapters
    .slice(0, 3)
    .map(
      (ch) =>
        `<button type="button" class="guide-map-node guide-foundation-node" data-guide-action="map-jump" data-course="${route}" data-lesson="${ch.id}"><span>${icon(ch.module.toLowerCase())}</span><strong>${ch.title}</strong><small>${chapterStatus(progress, ch, route)}</small></button>`,
    )
    .join(
      '<i aria-hidden="true">→</i>',
    )}</div><p>公共取指学过一次即可复用。点击模块可回看片段。</p></div>
  <div class="guide-curriculum-heading"><span class="guide-kicker">02 / 选择执行分支</span><p>Load、Store 与非对齐是 LSU 的不同行为路线；内部状态仍按真实 FSM 显示。</p></div>
  <div class="guide-map-unit-grid">${executionLearningModules
    .map((m) => {
      const status = learningModuleProgress(progress, m),
        active = m.id === current.unit;
      return `<article class="guide-map-unit${status.learned ? " is-learned" : ""}${active ? " is-current" : ""}" data-map-unit="${m.id}"><button type="button" class="guide-map-node guide-unit-heading" data-guide-action="map-jump" data-course="${m.routes[0]}" data-lesson="${courses[m.routes[0]].executeStep}"><span>${icon(m.id)}</span><span><small>${m.title}</small><strong>${m.name}</strong><em>${status.status} · ${status.completed}/${status.total} 分支</em></span></button><p>${m.description}</p><div class="guide-route-buttons">${m.routes.map((id) => routeEntry(progress, id)).join("")}</div>${m.id === "lsu" ? '<small class="guide-map-future">完整异常处理与返回 · 敬请期待</small>' : ""}</article>`;
    })
    .join("")}</div>
  <div class="guide-map-bottom"><div><h2>这一张地图，也是一份学习导航。</h2><p>模块已学习后，其他行为分支仍可继续探索。完整异常处理等待开放内容见进度中心。</p></div>${button("progress", "查看还没学过什么 →", "", "primary")}</div><p class="guide-progress-note">连线表示学习顺序；信号连接在演示场景与整核探索中查看。“已学习”表示完整浏览过至少一条相关路线，不代表已经掌握。</p></div>`;
}
export function renderProgressCenter(progress) {
  const s = learningProgressSummary(progress),
    percent = Math.round((100 * s.learned) / s.total),
    next = [
      ...s.modules
        .filter((m) => !m.learned)
        .map((m) => ({ id: m.routes[0], label: `${m.title} · ${m.name}` })),
      ...s.modules
        .filter((m) => m.learned)
        .flatMap((m) =>
          m.routes
            .filter((id) => !progress.completed.includes(id))
            .map((id) => ({ id, label: `${m.title} · ${courses[id].name}` })),
        ),
    ].slice(0, 3);
  return `<div class="guide-progress-page"><div class="guide-map-heading"><div><span class="guide-kicker">YOUR PROGRESS</span><h1 id="learning-heading">看看已经走了多远。</h1><p>完成一条完整路线，对应执行单元就会标记为已学习；每个行为分支保留自己的进度。</p></div>${button("home", "← 学习目标", "", "quiet")}</div>
  <div class="guide-progress-hero"><div class="guide-progress-ring" style="--progress:${percent}%" role="img" aria-label="${s.learned}/${s.total} 个执行单元已学习"><strong>${s.learned}<small> / ${s.total}</small></strong><span>执行单元已学习</span></div><div><span class="guide-kicker">已开放的学习内容</span><h2>${s.learned ? "继续把熟悉的地方，连成更完整的核。" : "从第一条指令，点亮第一个模块。"}</h2><p>路线完成 ${s.completedRoutes} / ${s.totalRoutes} · 后续主题 ${s.upcoming} 项敬请期待</p>${button("map", "打开学习地图 ↗", "", "primary")}</div></div>
  <div class="guide-curriculum-heading"><h2>执行模块</h2><span>已学习 ${s.learned} · 还差 ${s.total - s.learned}</span></div><div class="guide-progress-modules">${s.modules.map((m) => `<article class="guide-progress-module${m.learned ? " is-learned" : ""}" data-progress-module="${m.id}" data-status="${m.status}"><div class="guide-progress-module-top"><span>${icon(m.id)}</span><div><small>${m.title}</small><h3>${m.name}</h3><b>${m.learned ? "✓ " : ""}${m.status}</b></div></div><p>${m.description}</p><div class="guide-progress-track"><i style="width:${(100 * m.completed) / m.total}%"></i></div><small>${m.completed} / ${m.total} 个行为分支已完成${m.learned && m.completed < m.total ? " · 仍可深入学习其他分支" : ""}</small><div class="guide-route-buttons">${m.routes.map((id) => routeEntry(progress, id)).join("")}</div></article>`).join("")}</div>
  ${next.length ? `<div class="guide-progress-next"><div><span class="guide-kicker">NEXT STEPS</span><h2>接下来还可以学</h2></div><div>${next.map((route) => routeEntry(progress, route.id, route.label)).join("")}</div></div>` : `<div class="guide-progress-next"><h2>六个执行单元的已开放路线，都已走过一遍。</h2><p>回看已学路线，或进入整核探索。</p></div>`}
  <div class="guide-curriculum-heading"><h2>公共基础</h2><span>随指令路线一起学习</span></div><div class="guide-progress-foundation">${mapChapters
    .slice(0, 3)
    .map((ch) => {
      const learned = Object.keys(courses).some(
        (id) => chapterStatus(progress, ch, id) === "已浏览",
      );
      return `<div><strong>${ch.module} · ${ch.title}</strong><span>${learned ? "✓ 已浏览" : "待学习"}</span></div>`;
    })
    .join("")}</div>
  <div class="guide-curriculum-heading"><div><span class="guide-kicker">COMING NEXT</span><h2>还在建设中的内容</h2></div><p>这些主题尚未开放，不计入上方完成比例。</p></div><div class="guide-future-grid">${futureLearningFeatures.map((f) => `<article class="guide-future-card" data-future-feature="${f.id}"><div><h3>${f.title}</h3><span>敬请期待</span></div><p>${f.detail}</p><button type="button" disabled>尚未开放</button></article>`).join("")}</div><p class="guide-progress-note">进度保存在当前浏览器。“已学习”记录已浏览的课程，不表示掌握程度；判断练习单独记录。已完成练习 ${progress.practiced.length} 次。</p></div>`;
}
