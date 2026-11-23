// Workbench shell: one docked top workspace with two modes, plus a context rail.
//
// The workspace is a fixed-height band above the canvas stage. Both modes are
// laid out to the same height and the band is never sized by its content, so
// switching modes, collapsing or hiding it cannot change the viewport box and
// never triggers a camera refit.
const STORE_KEY = "proto-core-visual-lab/workbench/v2";

function loadState() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE_KEY) || "null");
    return saved && typeof saved === "object" ? saved : null;
  } catch {
    return null;
  }
}

export function createArchitectureWorkbench({ root }) {
  const frame = root.querySelector("#architecture-frame");
  const viewport = root.querySelector("#architecture-viewport");
  const deck = root.querySelector("#architecture-top-deck");
  const bodies = {
    console: root.querySelector('[data-deck-body="top"][data-deck-mode="console"]'),
    analysis: root.querySelector('[data-deck-body="analysis"]'),
  };
  const rail = root.querySelector("#architecture-info-rail");
  const railBody = root.querySelector("#architecture-info-body");
  const railToggle = root.querySelector("#architecture-info-toggle");
  const railTitle = root.querySelector("#architecture-info-title");
  const railContent = root.querySelector("#architecture-info-selection");
  const railCycle = root.querySelector("#architecture-info-cycle");
  if (!frame || !viewport || !deck || !bodies.console || !bodies.analysis) return null;

  const saved = loadState() || {};
  const state = {
    mode: "console",
    hidden: !!saved.hidden,
    collapsed: !!saved.collapsed,
    railOpen: !!saved.railOpen,
    railX: Number.isFinite(saved.railX) ? saved.railX : null,
    railY: Number.isFinite(saved.railY) ? saved.railY : null,
    railCollapsed: !!saved.railCollapsed,
  };

  // The app sidebar folds to a narrow strip; the browser remembers the choice.
  const sidebar = root.querySelector("#app-sidebar");
  const sidebarButton = root.querySelector("#sidebar-collapse");
  function applySidebar() {
    root.classList.toggle("is-rail-collapsed", state.railCollapsed);
    sidebar?.classList.toggle("is-collapsed", state.railCollapsed);
    sidebarButton?.setAttribute(
      "aria-expanded",
      String(!state.railCollapsed),
    );
    if (sidebarButton) {
      sidebarButton.title = state.railCollapsed ? "展开侧栏" : "收起侧栏";
      sidebarButton.setAttribute(
        "aria-label",
        state.railCollapsed ? "展开侧栏" : "收起侧栏",
      );
    }
    if (sidebar) sidebar.setAttribute("aria-hidden", "false");
  }

  const listeners = new Set();
  const notify = () => {
    for (const listener of listeners) listener(api.snapshot());
  };
  const persist = () => {
    try {
      localStorage.setItem(
        STORE_KEY,
        JSON.stringify({
          mode: state.mode,
          hidden: state.hidden,
          collapsed: state.collapsed,
          railOpen: state.railOpen,
          railX: state.railX,
          railY: state.railY,
          railCollapsed: state.railCollapsed,
        }),
      );
    } catch {
      /* storage can be unavailable; the workbench still works per session */
    }
  };

  function applyDeck() {
    deck.classList.toggle("is-hidden", state.hidden);
    deck.classList.toggle("is-collapsed", state.collapsed);
    deck.dataset.deckMode = state.mode;
    for (const [mode, body] of Object.entries(bodies)) {
      body.hidden = mode !== state.mode;
    }
    root
      .querySelectorAll('[data-deck-action="toggle"][data-deck="top"]')
      .forEach((button) => button.setAttribute("aria-pressed", String(!state.hidden)));
    root.querySelectorAll('[data-deck-label="top"]').forEach((label) => {
      label.textContent = state.mode === "analysis" ? "分析台" : "控制台";
    });
    root
      .querySelectorAll('[data-deck-action="collapse"][data-deck="top"]')
      .forEach((button) => {
        button.setAttribute("aria-expanded", String(!state.collapsed));
        button.textContent = state.collapsed ? "＋" : "─";
        button.title = state.collapsed ? "展开" : "收起";
      });
    const title = deck.querySelector("[data-deck-title]");
    if (title) title.textContent = state.mode === "analysis" ? "周期分析台" : "控制台";
    const hint = deck.querySelector("[data-deck-hint]");
    if (hint)
      hint.textContent =
        state.mode === "analysis"
          ? "当前指令 · 周期时间线 · 播放控制"
          : "架构导航 · 指令选择 · 播放控制";
  }

  function applyRail() {
    if (!rail) return;
    rail.classList.toggle("is-open", state.railOpen);
    railToggle?.setAttribute("aria-expanded", String(state.railOpen));
    if (railBody) railBody.hidden = !state.railOpen;
    rail.style.removeProperty("--rail-shift-x");
    rail.style.removeProperty("--rail-shift-y");
    if (state.railX != null)
      rail.style.setProperty("--rail-shift-x", state.railX + "px");
    if (state.railY != null)
      rail.style.setProperty("--rail-shift-y", state.railY + "px");
  }

  // Publish the band the deck occupies so canvas chrome (HUD, zoom, minimap)
  // steps around it without ever joining its layout.
  function publishInsets() {
    const box = frame.getBoundingClientRect();
    if (!box.height) return;
    const shown = !state.hidden && !state.collapsed;
    const band = shown ? Math.ceil(deck.getBoundingClientRect().height) : 0;
    frame.style.setProperty("--deck-top-band", band + "px");
  }

  function apply() {
    applyDeck();
    applyRail();
    applySidebar();
    publishInsets();
  }

  // -- rail drag ----------------------------------------------------------
  // The rail floats over the stage: moving it never touches the canvas, the
  // camera or the viewport box.
  const railDrag = { active: false, dx: 0, dy: 0 };
  const clampRange = (value, min, max) => Math.max(min, Math.min(max, value));

  function beginRailDrag(event) {
    if (event.button !== 0) return;
    if (!rail?.classList.contains("is-open")) return;
    if (event.target.closest("button,input,select,label,a")) return;
    if (!event.target.closest(".architecture-info-head")) return;
    const box = rail.getBoundingClientRect();
    railDrag.active = true;
    railDrag.dx = event.clientX - box.left;
    railDrag.dy = event.clientY - box.top;
    rail.classList.add("is-dragging");
    rail.setPointerCapture?.(event.pointerId);
    event.preventDefault();
  }

  function moveRailDrag(event) {
    if (!railDrag.active) return;
    const base = viewport.getBoundingClientRect();
    const box = rail.getBoundingClientRect();
    const left = clampRange(
      event.clientX - railDrag.dx - base.left,
      8,
      Math.max(8, base.width - box.width - 8),
    );
    const top = clampRange(
      event.clientY - railDrag.dy - base.top,
      8,
      Math.max(8, base.height - box.height - 8),
    );
    state.railX = Math.round(left - 10);
    state.railY = Math.round(top - 10);
    applyRail();
  }

  function endRailDrag() {
    if (!railDrag.active) return;
    railDrag.active = false;
    rail.classList.remove("is-dragging");
    persist();
    notify();
  }

  // -- wiring -------------------------------------------------------------
  root.addEventListener("pointerdown", beginRailDrag);
  window.addEventListener("pointermove", moveRailDrag);
  window.addEventListener("pointerup", endRailDrag);
  window.addEventListener("pointercancel", endRailDrag);

  // The rail sits outside the architecture view, so its toggle is document-wide.
  document.addEventListener("click", (event) => {
    const side = event.target.closest("[data-sidebar-action]");
    if (!side || side.dataset.sidebarAction !== "collapse") return;
    state.railCollapsed = !state.railCollapsed;
    applySidebar();
    persist();
    notify();
  });

  root.addEventListener("click", (event) => {
    const deckButton = event.target.closest("[data-deck-action]");
    if (deckButton && (!deckButton.dataset.deck || deckButton.dataset.deck === "top")) {
      switch (deckButton.dataset.deckAction) {
        case "toggle":
          state.hidden = !state.hidden;
          if (!state.hidden) state.collapsed = false;
          break;
        case "hide":
          state.hidden = true;
          break;
        case "collapse":
          state.collapsed = !state.collapsed;
          break;
        case "reset":
          state.hidden = false;
          state.collapsed = false;
          break;
        default:
          return;
      }
      apply();
      persist();
      notify();
      return;
    }
    const info = event.target.closest("[data-info-action]");
    if (info) {
      if (info.dataset.infoAction === "toggle") state.railOpen = !state.railOpen;
      else state.railOpen = false;
      applyRail();
      persist();
      return;
    }
    if (event.target.closest("[data-info-open]")) {
      state.railOpen = true;
      applyRail();
      persist();
    }
  });

  new ResizeObserver(() => publishInsets()).observe(frame);

  const api = {
    get mode() {
      return state.mode;
    },
    get viewport() {
      return viewport;
    },
    get railCycle() {
      return railCycle;
    },
    snapshot() {
      return {
        mode: state.mode,
        hidden: state.hidden,
        collapsed: state.collapsed,
        railOpen: state.railOpen,
        railCollapsed: state.railCollapsed,
      };
    },
    setMode(mode) {
      if (!bodies[mode] || state.mode === mode) return;
      state.mode = mode;
      // A mode switch always reveals the workspace: the user asked for it.
      state.hidden = false;
      state.collapsed = false;
      apply();
      persist();
      notify();
    },
    setRail(open) {
      state.railOpen = !!open;
      applyRail();
      persist();
    },
    get railCollapsed() {
      return state.railCollapsed;
    },
    toggleSidebar() {
      state.railCollapsed = !state.railCollapsed;
      applySidebar();
      persist();
      notify();
    },
    setRailContent({ title, html }) {
      if (railTitle && title) railTitle.textContent = title;
      if (railContent && html != null) railContent.innerHTML = html;
    },
    setRailHint(text) {
      if (railToggle) railToggle.title = text || "展开模块信息";
    },
    toggle(which = "top") {
      if (which !== "top") return;
      state.hidden = !state.hidden;
      if (!state.hidden) state.collapsed = false;
      apply();
      persist();
      notify();
    },
    hide() {
      state.hidden = true;
      apply();
      persist();
      notify();
    },
    show() {
      state.hidden = false;
      state.collapsed = false;
      apply();
      persist();
      notify();
    },
    reset() {
      state.hidden = false;
      state.collapsed = false;
      state.railOpen = false;
      apply();
      persist();
      notify();
    },
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };

  apply();
  return api;
}
