import { escape } from "./modules.js";
import {
  catalog,
  families,
  groups,
  revision,
  rtlBase,
} from "./catalog-model.js";
import { renderSymbol } from "./module-symbols.js";

export function initCatalog() {
  const root = document.querySelector("#catalog-view");
  const grid = document.querySelector("#catalog-groups");
  const dialog = document.querySelector("#catalog-detail");
  const state = {
    group: "all",
    family: "all",
    query: "",
    labels: true,
    interior: true,
    selected: null,
    zoom: 1,
  };
  let returnFocus = null;

  function visible() {
    const query = state.query.trim().toLowerCase();
    return catalog.filter(
      (module) =>
        (state.group === "all" || module.group === state.group) &&
        (state.family === "all" || module.family === state.family) &&
        (!query ||
          [
            module.title,
            module.type,
            module.summary,
            module.file,
            ...module.paths,
          ]
            .join(" ")
            .toLowerCase()
            .includes(query)),
    );
  }

  const familyTag = (module) =>
    `<span class="catalog-family" style="--family-color:${families[module.family].color}"><i></i>${families[module.family].label}</span>`;
  function card(module, index) {
    return `<article class="catalog-card" data-module-id="${module.id}" style="--family-color:${families[module.family].color}">
      <button class="catalog-specimen" data-catalog-open="${module.id}" aria-label="放大查看 ${escape(module.title)}">
        <span class="catalog-card-index">${String(index + 1).padStart(2, "0")} / ${escape(module.type)}</span>
        <span class="catalog-stage-badge" data-stage="${module.group}">${escape(module.stage)}</span>
        ${renderSymbol(module, state)}<span class="catalog-enlarge">放大查看 ↗</span>
      </button>
      <div class="catalog-card-body"><div class="catalog-card-title"><h3><button data-catalog-open="${module.id}">${escape(module.title)}</button></h3>${familyTag(module)}</div>
        <p>${escape(module.summary)}</p>
        <div class="catalog-card-meta"><span>${escape(module.stage)}</span>${module.tag ? `<span class="catalog-config-tag">${escape(module.tag)}</span>` : ""}</div>
      </div></article>`;
  }

  function render() {
    const modules = visible();
    const sections =
      state.group === "all"
        ? [
            {
              id: "core-modules",
              label: "核内模块 · 从取指到执行",
              note: "逐个标记 IF、ID、EX 和跨级归属；选择上方流水级可单独查看。",
              members: ["if", "id", "ex", "shared"],
            },
            ...groups.slice(4),
          ]
        : groups;
    grid.innerHTML = sections
      .map((group, index) => {
        const members = modules.filter((module) =>
          (group.members || [group.id]).includes(module.group),
        );
        if (!members.length) return "";
        return `<section class="catalog-section" aria-labelledby="catalog-group-${group.id}">
        <header class="catalog-group-heading"><span class="catalog-group-index">${String(index + 1).padStart(2, "0")}</span><div><h2 id="catalog-group-${group.id}">${group.label}<span>${members.length}</span></h2><p>${group.note}</p></div></header>
        <div class="catalog-grid">${members.map((module) => card(module, catalog.indexOf(module))).join("")}</div></section>`;
      })
      .join("");
    document.querySelector("#catalog-empty").hidden = modules.length > 0;
    document.querySelector("#catalog-result-count").textContent =
      `显示 ${modules.length} / ${catalog.length} 个图形`;
    document.querySelectorAll("[data-catalog-group]").forEach((button) => {
      const active = button.dataset.catalogGroup === state.group;
      button.classList.toggle("active", active);
      button.setAttribute("aria-pressed", String(active));
    });
  }

  function applyZoom() {
    const graphic = dialog.querySelector(".catalog-detail-graphic");
    graphic.style.width = `${Math.round(state.zoom * 100)}%`;
    dialog.querySelector("#catalog-zoom-value").textContent =
      `${Math.round(state.zoom * 100)}%`;
    dialog.querySelector("[data-catalog-zoom='out']").disabled =
      state.zoom <= 0.75;
    dialog.querySelector("[data-catalog-zoom='in']").disabled = state.zoom >= 2;
  }

  function showDetail(id) {
    const module = catalog.find((entry) => entry.id === id);
    if (!module) return;
    if (!dialog.open) returnFocus = document.activeElement;
    state.selected = id;
    state.zoom = 1;
    const index = catalog.indexOf(module);
    dialog.innerHTML = `<div class="catalog-dialog-header"><div><span class="eyebrow">MODULE SPECIMEN / ${String(index + 1).padStart(2, "0")}</span><h2 id="catalog-detail-title">${escape(module.title)}<span>${escape(module.stage)}</span></h2></div><button class="catalog-close" data-catalog-close aria-label="关闭模块详情">×</button></div>
      <div class="catalog-dialog-layout"><div class="catalog-figure-pane">
        <div class="catalog-figure-toolbar"><span>固定轮廓 · 端口按功能分组</span><div><button data-catalog-zoom="out" aria-label="缩小模块">−</button><button id="catalog-zoom-value" data-catalog-zoom="reset" aria-label="还原缩放">100%</button><button data-catalog-zoom="in" aria-label="放大模块">＋</button></div></div>
        <div class="catalog-figure-scroll" tabindex="0" aria-label="模块图形，可滚动查看放大后的内容"><div class="catalog-detail-graphic">${renderSymbol(module, { labels: state.labels, interior: state.interior })}</div></div>
        <div class="catalog-figure-caption"><span style="color:${families[module.family].color}">●</span>${escape(module.shape)}</div>
      </div><div class="catalog-detail-copy">${familyTag(module)}<p class="catalog-detail-summary">${escape(module.summary)}</p><h3>如何读这个形状</h3><ul>${module.details.map((item) => `<li>${escape(item)}</li>`).join("")}</ul><h3>RTL 与层次位置</h3><a class="catalog-source" href="${rtlBase}${module.file}" target="_blank" rel="noopener noreferrer">${escape(module.file)} ↗</a><div class="catalog-paths">${module.paths.map((path) => `<code>${escape(path)}</code>`).join("")}</div><p class="catalog-static-note">静态功能示意；内部槽位、状态和通道未绑定运行轨迹。</p></div></div>
      <footer class="catalog-dialog-footer"><span>single-issue @ ${revision.slice(0, 7)}</span><div><button class="button subtle small" data-catalog-step="-1" ${index === 0 ? "disabled" : ""}>← 上一个</button><button class="button subtle small" data-catalog-step="1" ${index === catalog.length - 1 ? "disabled" : ""}>下一个 →</button></div></footer>`;
    if (!dialog.open) dialog.showModal();
    else dialog.querySelector(".catalog-close").focus({ preventScroll: true });
    applyZoom();
  }

  document.querySelector("#catalog-stage-filters").innerHTML =
    `<button data-catalog-group="all" aria-pressed="true" class="active">全部</button>` +
    groups
      .map(
        (group) =>
          `<button data-catalog-group="${group.id}" aria-pressed="false">${group.label}</button>`,
      )
      .join("");
  document.querySelector("#catalog-side-nav").innerHTML =
    `<div class="side-label">流水级 / 系统区域</div><nav aria-label="按流水级和系统区域筛选"><button data-catalog-group="all" class="active" aria-pressed="true">全部图形<span>${catalog.length}</span></button>${groups.map((group) => `<button data-catalog-group="${group.id}" aria-pressed="false">${group.label}<span>${catalog.filter((module) => module.group === group.id).length}</span></button>`).join("")}</nav>`;
  document.querySelector("#catalog-family").innerHTML =
    `<option value="all">所有功能家族</option>` +
    Object.entries(families)
      .map(([id, family]) => `<option value="${id}">${family.label}</option>`)
      .join("");

  document.addEventListener("click", (event) => {
    const button = event.target.closest(
      "[data-catalog-group],[data-catalog-open],[data-catalog-close],[data-catalog-step],[data-catalog-zoom],[data-catalog-reset]",
    );
    if (!button) return;
    const data = button.dataset;
    if (data.catalogGroup) {
      state.group = data.catalogGroup;
      render();
      if (button.closest("#catalog-side-nav"))
        window.scrollTo({ top: 0, behavior: "instant" });
    } else if (data.catalogOpen) {
      showDetail(data.catalogOpen);
    } else if ("catalogClose" in data) {
      dialog.close();
    } else if (data.catalogStep) {
      const index = catalog.findIndex((module) => module.id === state.selected);
      const next = catalog[index + Number(data.catalogStep)];
      if (next) showDetail(next.id);
    } else if (data.catalogZoom) {
      state.zoom =
        data.catalogZoom === "reset"
          ? 1
          : Math.max(
              0.75,
              Math.min(
                2,
                state.zoom + (data.catalogZoom === "in" ? 0.25 : -0.25),
              ),
            );
      applyZoom();
    } else if ("catalogReset" in data) {
      state.group = state.family = "all";
      state.query = "";
      document.querySelector("#catalog-search").value = "";
      document.querySelector("#catalog-family").value = "all";
      render();
    }
  });
  document
    .querySelector("#catalog-search")
    .addEventListener("input", (event) => {
      state.query = event.target.value;
      render();
    });
  document
    .querySelector("#catalog-family")
    .addEventListener("change", (event) => {
      state.family = event.target.value;
      render();
    });
  document
    .querySelector("#catalog-ports")
    .addEventListener("change", (event) => {
      state.labels = event.target.checked;
      render();
    });
  document
    .querySelector("#catalog-outline")
    .addEventListener("change", (event) => {
      state.interior = !event.target.checked;
      render();
    });
  dialog.addEventListener("click", (event) => {
    if (event.target !== dialog) return;
    const bounds = dialog.getBoundingClientRect();
    if (
      event.clientX < bounds.left ||
      event.clientX > bounds.right ||
      event.clientY < bounds.top ||
      event.clientY > bounds.bottom
    )
      dialog.close();
  });
  dialog.addEventListener("close", () => {
    state.selected = null;
    returnFocus?.focus({ preventScroll: true });
    returnFocus = null;
  });
  render();
  root.dataset.ready = "true";
}
