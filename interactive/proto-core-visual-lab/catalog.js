import { escape } from "./svg-text.js?v=5e832a8284d1e9ce";
import { families } from "./catalog-model.js?v=reader-b2";
import { pages, catalogHash, implementationId, commonEntry } from "./catalog-pages.js?v=soc-catalog-1";
import { renderSymbol } from "./module-symbols.js?v=reader-b2";

export function initCatalog({allowSingle=true}={}) {
  const root = document.querySelector("#catalog-view");
  const grid = document.querySelector("#catalog-groups");
  const sharedIndex = document.querySelector("#catalog-shared");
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
  let pageId = "common", generation = 0;
  const page = () => pages[pageId];
  const entries = () => page().entries ?? [];
  const isShared = module => Boolean(commonEntry(pageId, module.id));
  const symbol = module => (page().renderSymbol ?? renderSymbol)(module, {
    cachePath: true, labels: state.labels, interior: state.interior, multiCycle: pageId === "multi",
    orientation: pageId === "multi" && module.id === "decode" ? -90 : 0,
  });

  const normalize = value => value.toLowerCase().replace(/\s+/g, "");
  function visible() {
    const query = normalize(state.query);
    const matches = entries().filter(
      (module) =>
        (state.group === "all" || module.group === state.group) &&
        (state.family === "all" || module.family === state.family) &&
        (!query ||
          normalize([
            module.id, module.title, module.alias, module.stage, commonEntry(pageId, module.id)?.title,
            module.type,
            module.summary, module.keywords,
            module.file,
            ...module.paths, ...(module.equations ?? []),
            ...(module.pins ?? []).map(([pin]) => pin),
          ]
            .join(" | "))
            .includes(query)),
    );
    return page().groups.flatMap(group => {
      const members = matches.filter(m => m.group === group.id);
      if (group.order) {
        const rank = new Map(group.order.map((id, i) => [id, i]));
        members.sort((a, b) => (rank.get(a.id) ?? rank.size) - (rank.get(b.id) ?? rank.size));
      }
      return members;
    });
  }

  const familyTag = (module) =>
    `<span class="catalog-family" style="--family-color:${families[module.family].color}"><i></i>${families[module.family].label}</span>`;
  function card(module) {
    return `<article class="catalog-card" data-module-id="${module.id}" data-symbol-id="${module.symbol ?? module.id}" style="--family-color:${families[module.family].color}">
      <button class="catalog-specimen" data-catalog-open="${module.id}" aria-label="放大查看 ${escape(module.title)}">
        <span class="catalog-card-index">${escape(module.type)}</span>
        <span class="catalog-stage-badge" data-stage="${module.group}">${escape(module.stage)}</span>
        ${symbol(module)}<span class="catalog-enlarge">放大查看 ↗</span>
      </button>
      <div class="catalog-card-body"><div class="catalog-card-title"><h3><button data-catalog-open="${module.id}">${escape(module.title)}</button></h3>${familyTag(module)}</div>
        <p>${escape(module.summary)}</p>
        ${module.tag ? `<div class="catalog-card-meta"><span class="catalog-config-tag">${escape(module.tag)}</span></div>` : ""}
      </div></article>`;
  }

  function render(updateDisclosure = true) {
    const matches = visible();
    const modules = matches.filter(m => !isShared(m));
    const shared = matches.filter(isShared);
    sharedIndex.hidden = shared.length === 0;
    if (updateDisclosure) sharedIndex.open = Boolean(shared.length &&
      (state.query.trim() || state.group !== "all" || state.family !== "all"));
    sharedIndex.querySelector("summary").textContent = `通用模块 · ${shared.length}`;
    sharedIndex.querySelector(".catalog-shared-links").innerHTML = shared.map(module =>
      `<button type="button" data-catalog-open="${module.id}">${escape(module.title)}</button>`
    ).join("");
    grid.innerHTML = page().groups
      .map((group) => {
        const members = modules.filter(module => module.group === group.id);
        if (!members.length) return "";
        return `<section class="catalog-section" aria-labelledby="catalog-group-${group.id}">
        <header class="catalog-group-heading"><div><h2 id="catalog-group-${group.id}">${group.label}<span>${members.length}</span></h2></div></header>
        <div class="catalog-grid">${members.map(card).join("")}</div></section>`;
      })
      .join("");
    document.querySelector("#catalog-empty").hidden = matches.length > 0;
    document.querySelector("#catalog-result-count").textContent = state.query.trim()
      ? `找到 ${matches.length} 项`
      : `${modules.length} 个${pageId === "common" ? "通用" : "架构"}条目`;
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

  function reference(module) {
    if (pageId === "common" && module.commonSymbol) {
      return '<h3>查看具体实现</h3><div class="catalog-implementations">' +
        (allowSingle ? ["multi","single-issue"] : ["multi"]).map(key => `<a href="${catalogHash(key, implementationId(key, module.id))}">${pages[key].title} · ${escape(module.title)} →</a>`).join("") + '</div>';
    }
    const anchor = module.line ? "#L" + module.line : "";
    // The shared system files are identical at both revisions. The common
    // page cites one pinned copy. A workbench bookmark cites its own revision.
    const sourceRevision = page().revision ?? pages["single-issue"].revision;
    const url = `https://github.com/openecos-projects/proto-core/blob/${sourceRevision}/rtl/${module.file}${anchor}`;
    return `<h3>RTL 与层次位置</h3><a class="catalog-source" href="${url}" target="_blank" rel="noopener noreferrer">${escape(module.file)}${module.line ? " · L" + module.line : ""} ↗</a><div class="catalog-paths">${module.paths.map(path => `<code>${escape(path)}</code>`).join("")}</div>`;
  }

  function bindingTable(module) {
    if (!module.pins?.length) return "";
    return `<details class="catalog-bindings"><summary>RTL 端口与核内连接 · ${module.pins.length}</summary>
      <table><thead><tr><th>端口</th><th>方向</th><th>core.v 连接</th></tr></thead><tbody>
      ${module.pins.map(([pin, dir, net]) => `<tr><td>${escape(pin)}</td><td>${dir === "in" ? "输入" : "输出"}</td><td>${escape(net || "未连接")}</td></tr>`).join("")}
      </tbody></table></details>`;
  }

  function showDetail(id) {
    const module = entries().find(entry => entry.id === id);
    if (!module) {
      if (dialog.open) dialog.close();
      return;
    }
    if (!dialog.open) returnFocus = document.activeElement;
    state.selected = id;
    state.zoom = 1;
    const matches = visible().filter(m => isShared(m) === isShared(module));
    const index = matches.indexOf(module);
    const details = module.details.filter(item => item !== module.summary);
    dialog.dataset.page = pageId;
    dialog.innerHTML = `<div class="catalog-dialog-header"><div><span class="eyebrow">${escape(page().title)}</span><h2 id="catalog-detail-title">${escape(module.title)}<span>${escape(module.stage)}</span></h2></div><button class="catalog-close" data-catalog-close aria-label="关闭模块详情">×</button></div>
      <div class="catalog-dialog-layout"><div class="catalog-figure-pane">
        <div class="catalog-figure-toolbar"><span>${escape(module.stage)}</span><div><button data-catalog-zoom="out" aria-label="缩小模块">−</button><button id="catalog-zoom-value" data-catalog-zoom="reset" aria-label="还原缩放">100%</button><button data-catalog-zoom="in" aria-label="放大模块">＋</button></div></div>
        <div class="catalog-figure-scroll" tabindex="0" aria-label="模块图形，可滚动查看放大后的内容"><div class="catalog-detail-graphic" data-symbol-id="${module.symbol ?? module.id}">${symbol(module)}</div></div>
        <div class="catalog-figure-caption"><span style="color:${families[module.family].color}">●</span>${escape(module.shape)}</div>
        ${page().specs?.(module) ?? ""}
      </div><div class="catalog-detail-copy">${familyTag(module)}<p class="catalog-detail-summary">${escape(module.summary)}</p>${details.length ? `<h3>功能说明</h3><ul>${details.map(item => `<li>${escape(item)}</li>`).join("")}</ul>` : ""}
        ${module.equations?.length ? `<h3>core.v 分类信号</h3><div class="catalog-equations">${module.equations.map(eq => `<code>${escape(eq)}</code>`).join("")}</div>` : ""}
        ${page().reference ? page().reference(module) : bindingTable(module) + reference(module)}</div></div>
      <footer class="catalog-dialog-footer"><span>${page().revision ? page().title + " @ " + page().revision.slice(0, 7) : page().title}</span><div><button class="button subtle small" data-catalog-step="-1" ${index === 0 ? "disabled" : ""}>← 上一个</button><button class="button subtle small" data-catalog-step="1" ${index === matches.length - 1 ? "disabled" : ""}>下一个 →</button></div></footer>`;
    if (!dialog.open) dialog.showModal();
    else dialog.querySelector(".catalog-close").focus({ preventScroll: true });
    dialog.scrollTop = 0;
    applyZoom();
    history.replaceState(null, "", catalogHash(pageId, id));
  }

  function buildFilters() {
    const cards = entries().filter(m => !isShared(m));
    const groups = page().groups.filter(g => cards.some(m => m.group === g.id));
    const options = [{id: "all", label: "全部"}, ...groups];
    const buttons = counts => options.map(g => {
      const count = g.id === "all" ? cards.length : cards.filter(m => m.group === g.id).length;
      return `<button data-catalog-group="${g.id}">${g.label}${counts ? `<span>${count}</span>` : ""}</button>`;
    }).join("");
    document.querySelector("#catalog-stage-filters").innerHTML = buttons(false);
    document.querySelector("#catalog-side-nav").innerHTML =
      `<div class="side-label">${page().title}</div><nav aria-label="模块分组">${buttons(true)}</nav>`;
    document.querySelector("#catalog-family").innerHTML = '<option value="all">全部类别</option>' +
      Object.entries(families).filter(([id]) => entries().some(m => m.family === id))
        .map(([id, family]) => `<option value="${id}">${family.label}</option>`).join("");
    document.querySelector("#catalog-family").value = state.family;
  }

  async function open(hash) {
    const [, key = "common", id] = hash.slice(1).split("/");
    const next = Object.hasOwn(pages,key) && (key!=="single-issue" || allowSingle) ? key : "common";
    const turn = ++generation;
    if (pageId !== next || id) {
      state.group = state.family = "all";
      state.query = "";
      document.querySelector("#catalog-search").value = "";
    }
    if (dialog.open && (pageId !== next || !id)) dialog.close();
    pageId = next;
    root.dataset.page = pageId;
    root.dataset.ready = "false";
    root.querySelector("[data-soc-workbench]").hidden = pageId !== "proto-soc";
    root.querySelector("#catalog-search").placeholder = pageId === "proto-soc"
      ? "查找模块、基址、寄存器、IRQ 或端口" : "查找模块、职责或 RTL 路径";
    document.querySelector("#catalog-description").textContent = page().description;
    root.querySelectorAll("[data-catalog-page]").forEach(a => {
      if (a.dataset.catalogPage === pageId) a.setAttribute("aria-current", "page");
      else a.removeAttribute("aria-current");
    });
    if (page().load && !page().entries) {
      const {resource, load} = page();
      grid.replaceChildren();
      sharedIndex.hidden = true;
      buildFilters();
      document.querySelector("#catalog-empty").hidden = true;
      const status = document.querySelector("#catalog-result-count");
      status.textContent = `正在读取${resource}…`;
      try { await load(); }
      catch {
        if (generation === turn) status.innerHTML = `读取${resource}失败。 <button class="button subtle small" data-catalog-retry>重试</button>`;
        return;
      }
      if (generation !== turn) return;
    }
    buildFilters();
    render();
    root.dataset.ready = "true";
    if (id) showDetail(id);
  }

  document.addEventListener("click", (event) => {
    const button = event.target.closest(
      "[data-catalog-group],[data-catalog-open],[data-catalog-close],[data-catalog-step],[data-catalog-zoom],[data-catalog-reset],[data-catalog-retry]",
    );
    if (!button) return;
    const data = button.dataset;
    if ("catalogRetry" in data) {
      open(location.hash);
    } else if (data.catalogGroup) {
      state.group = data.catalogGroup;
      render();
      if (button.closest("#catalog-side-nav"))
        window.scrollTo({ top: 0, behavior: "instant" });
    } else if (data.catalogOpen) {
      if (root.contains(button)) showDetail(data.catalogOpen);
      else location.hash = catalogHash(allowSingle ? "single-issue" : "multi", data.catalogOpen);
    } else if ("catalogClose" in data) {
      dialog.close();
    } else if (data.catalogStep) {
      const selectedShared = Boolean(commonEntry(pageId, state.selected));
      const matches = visible().filter(m => isShared(m) === selectedShared);
      const index = matches.findIndex(module => module.id === state.selected);
      const next = matches[index + Number(data.catalogStep)];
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
      render(false);
    });
  document
    .querySelector("#catalog-outline")
    .addEventListener("change", (event) => {
      state.interior = !event.target.checked;
      render(false);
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
    if (dialog.open) return;
    if (location.hash === catalogHash(pageId, state.selected) && state.selected) {
      history.replaceState(null, "", catalogHash(pageId));
    }
    state.selected = null;
    dialog.replaceChildren();
    const focus = returnFocus?.isConnected && returnFocus !== document.body ? returnFocus : root.querySelector('[aria-current="page"]');
    if (!root.classList.contains("hidden")) focus?.focus({ preventScroll: true });
    returnFocus = null;
  });
  return {open, leave() {
    generation++;
    if (dialog.open) dialog.close();
  }};
}
