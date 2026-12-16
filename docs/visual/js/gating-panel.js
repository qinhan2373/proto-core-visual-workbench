// Screen-space teaching overlay for the Dispatch gating conditions. Keeping
// this out of the SVG means the labels stay readable at the fit zoom, while
// the strip itself still follows the Dispatch module on pan / zoom.

import {phrase} from "./workbench-i18n.js?v=5e832a8284d1e9ce";
import {singleText as t} from "./single-panel-text.js?v=si-gate-copy-1";
import { readGating, GROUP_BY_ID, DISPATCH_ID } from "./gating.js";

const checkLabels = {ok:"Pass", bad:"Fail", warn:"Warn", idle:"N/A"};
const resultTitles = {"Issue blocked":"Issue Blocked", "No valid instruction":"No Valid Inst"};

const esc = value => String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

function groupMarkup(group, focus, primary) {
  const chips = group.chips.map(chip =>
    `<span class="gating-chip ${chip.tone}" title="${esc(chip.name)} = ${esc(chip.raw)}"><span>${esc(chip.name)}</span><b>${esc(chip.raw)}</b></span>`).join("");
  return `<article class="gating-group ${group.status}${group.id === primary ? " primary" : ""}${focus === group.id ? " active" : ""}" data-gating-group="${group.id}"
    role="button" tabindex="0" aria-pressed="${focus === group.id}" title="${esc(t(group.description))} · ${phrase("点击高亮来源","Click to highlight sources")}">
    <div class="gating-group-head"><span class="gating-letter">${group.letter}</span><b>${esc(group.title)}</b>
      <span class="gating-src-inline" title="${phrase("来源","Source")} · ${esc(group.sourceText)}">${esc(group.sourceText)}</span>
      <span class="gating-tag ${group.status}">${checkLabels[group.status]}</span></div>
    <div class="gating-chips">${chips}</div>
  </article>`;
}

export class GatingPanel {
  constructor(graph, options = {}) {
    this.graph = graph;
    this.onInspect = options.onInspect || null;
    this.read = options.read ?? readGating;
    this.onFocus = options.onFocus;
    this.dockSide = options.dockSide;
    this.onVisibility = options.onVisibility || null;
    this.wrap = document.querySelector(".graph-wrap");
    this.open = false;
    this.focus = null;
    this.manual = null;
    this.dragging = null;
    this.data = null;
    this.signature = null;
    this.trace = null;
    this.root = document.createElement("div");
    this.root.className = "gating-overlay";
    this.root.hidden = true;
    this.root.innerHTML = `<div class="gating-strip" role="button" tabindex="0" aria-expanded="false" title="Open Dispatch Gate"></div>
      <section class="gating-panel" role="dialog" aria-label="Dispatch Gate" hidden></section>`;
    this.wrap.appendChild(this.root);
    this.strip = this.root.querySelector(".gating-strip");
    this.panel = this.root.querySelector(".gating-panel");
    this.strip.addEventListener("click", event => { event.stopPropagation(); this.toggle(); });
    this.strip.addEventListener("keydown", event => {
      if (event.key === "Enter" || event.key === " ") { event.preventDefault(); this.toggle(); }
    });
    this.panel.addEventListener("click", event => event.stopPropagation());
    this.panel.addEventListener("pointerdown", event => event.stopPropagation());
    this.panel.addEventListener("pointerdown", event => this.startPanelDrag(event));
    this.panel.addEventListener("click", event => {
      const reset = event.target.closest("[data-gating-reset]");
      if (reset) { this.manual = null; this.place(); return; }
      const close = event.target.closest("[data-gating-close]");
      if (close) { this.close(); return; }
      const inspect = event.target.closest("[data-gating-inspect]");
      if (inspect) { this.close(); this.onInspect?.(); return; }
      const clear = event.target.closest("[data-gating-clear]");
      if (clear) { this.setFocus(null); return; }
      const reason = event.target.closest("[data-reason]");
      if (reason) {
        const item = this.data.reasons.find(r => r.id === reason.dataset.reason);
        if (this.reason === item.id) this.setFocus(null);
        else this.setFocus(item.group, item.id);
        return;
      }
      const group = event.target.closest("[data-gating-group]");
      if (group) this.setFocus(group.dataset.gatingGroup === this.focus ? null : group.dataset.gatingGroup);
    });
    this.panel.addEventListener("keydown", event => {
      if (event.key !== "Enter" && event.key !== " ") return;
      const group = event.target.closest("[data-gating-group]");
      if (!group) return;
      event.preventDefault();
      this.setFocus(group.dataset.gatingGroup === this.focus ? null : group.dataset.gatingGroup);
    });
    window.addEventListener("resize", () => {
      this.invalidateMetrics();
      this.place();
    });
  }

  handles(id) { return id === DISPATCH_ID; }

  toggle() {
    if (!this.graph.trace) return;
    if (this.open) this.close(); else this.show();
  }

  show() {
    if (!this.graph.trace) return;
    this.open = true;
    this.panel.hidden = false;
    this.strip.setAttribute("aria-expanded", "true");
    this.signature = null;
    this.onVisibility?.(true);
    this.update(true);
  }

  close() {
    this.open = false;
    this.focus = null;
    this.reason = null;
    this.dragging = null;
    this.panel.hidden = true;
    this.strip.setAttribute("aria-expanded", "false");
    this.graph.clearGatingFocus?.();
    this.onVisibility?.(false);
    this.update(true);
  }

  setFocus(group, reason = null) {
    this.focus = group;
    this.reason = reason;
    this.onFocus?.();
    if (group) {
      const def = GROUP_BY_ID.get(group);
      this.graph.setGatingFocus?.(group ? { group, sources: def.sources, color: def.color, label: def.title } : null);
    } else {
      this.graph.clearGatingFocus?.();
    }
    this.renderPanel();
    this.place();
  }

  update(force = false) {
    const trace = this.graph.trace;
    const ready = !!trace && this.graph.nodeEls?.has(DISPATCH_ID);
    this.root.hidden = !ready;
    if (!ready) {
      if (this.open) this.close();
      return;
    }
    if (trace !== this.trace || this.data?.cycle !== this.graph.cycle)
      this.data = this.read(trace, this.graph.cycle);
    if (!this.data) { this.root.hidden = true; return; }
    const signature = `${this.graph.cycle}|${this.open}|${this.focus}|${trace === this.trace ? "same" : "new"}`;
    if (force || signature !== this.signature) {
      this.signature = signature;
      this.trace = trace;
      this.renderStrip();
      if (this.open) this.renderPanel();
      // New strip text means a new box to measure. Reading offsetWidth here
      // forced a synchronous layout in the middle of every playback cycle;
      // place() keeps the cached box for this frame and the read happens at
      // the next animation frame, where the page is laid out anyway.
      this.scheduleMeasure();
    }
    this.place();
  }

  scheduleMeasure() {
    if (this._measureFrame) return;
    this._measureFrame = requestAnimationFrame(() => {
      this._measureFrame = 0;
      if (this.root.hidden) return;
      this._metrics = null;
      this.place();
    });
  }

  renderStrip() {
    const data = this.data;
    const lights = data.groups.map(group => {
      const label = esc(group.title)+" · "+checkLabels[group.status];
      return `<span class="gating-light ${group.status}" title="${label}" aria-label="${label}"></span>`;
    }).join("");
    this.strip.innerHTML = `<div class="gating-strip-top">
        <span class="gating-strip-label">GATE</span>
        <span class="gating-strip-lights">${lights}</span>
        <span class="gating-master ${data.meta.tag}">${esc(data.decision ?? data.state.toUpperCase())}</span>
      </div>
      <div class="gating-strip-sub">${esc(data.stripEvidence || t(data.subline))}</div>`;
    this.strip.title = "Dispatch Gate · T"+this.trace.displayCycle(data.cycle)+" · "+(data.stripEvidence || t(data.subline))+" · "+
      (this.open ? phrase("点击收起","Click to collapse") : phrase("点击打开","Click to open"));
    this.strip.setAttribute("aria-label", data.accessibleLabel ?? this.strip.title);
    this.strip.classList.toggle("is-open", this.open);
    this.strip.classList.toggle("is-active", data.state === "fire");
  }

  renderPanel() {
    const data = this.data;
    if (!data) return;
    const body = this.panel;
    const previousScroll = body.querySelector(".gating-panel-body")?.scrollTop || 0;
    const focusGroup = this.focus ? data.groupById.get(this.focus) : null;
    const headline = resultTitles[data.meta.headline] ?? data.meta.headline;
    const fire = data.values.dispatch_fire;
    const resultNote = data.reasons?.length && fire.known ? "dispatch_fire="+fire.raw : t(data.meta.zh);
    const reasons = data.reasons ?? [];
    const reasonButtons = reasons.length ? '<div class="gating-reasons">'+reasons.map(r =>
      `<button data-reason="${esc(r.id)}" aria-pressed="${r.id === this.reason}" title="${esc(r.evidence)}">${esc(r.label)}</button>`).join("")+"</div>" : "";
    const instruction = data.instruction
      ? `<b>I${data.instruction.id}</b> <span>${esc(data.instruction.asm)}</span>`
      : t(data.reset ? "Reset: no instruction in Dispatch" : "No instruction in Dispatch this cycle");
    body.classList.toggle("has-focus", !!focusGroup);
    body.innerHTML = `<div class="gating-panel-head" title="${phrase("拖动标题移动浮窗，点击 Reset 恢复位置","Drag the title to move. Reset restores its position")}">
        <div><h2>Dispatch Gate</h2><p>T${this.trace.displayCycle(data.cycle)} · ${instruction}</p></div>
        <div class="gating-panel-actions">
          <button class="gating-inspect" data-gating-inspect title="${phrase("查看 Dispatch 端口与采样值","View Dispatch ports and samples")}">Signals</button>
          <button class="gating-reset" data-gating-reset title="${phrase("恢复自动定位","Restore auto placement")}">Reset</button>
          <button class="gating-close" data-gating-close title="${phrase("关闭（Esc）","Close (Esc)")}" aria-label="${phrase("关闭 Dispatch Gate","Close Dispatch Gate")}">×</button>
        </div>
      </div>
      <div class="gating-panel-body">
        <div class="gating-layer-label">① Result</div>
        <div class="gating-state ${data.state}">
          <span class="gating-state-dot"></span>
          <div><b>${esc(headline)}</b><span>${esc(resultNote)}</span></div>
          ${reasons.length===1 ? reasonButtons : ""}
          <span class="gating-state-cycle">T${this.trace.displayCycle(data.cycle)}</span>
        </div>
        ${reasons.length>1 ? reasonButtons : ""}
        <div class="gating-layer-label gating-layer-groups">② Checks</div>
        <div class="gating-groups">${data.groups.map(group => groupMarkup(group, this.focus, data.primary)).join("")}</div>
        <div class="gating-layer-label">③ ${focusGroup ? `Check Detail <span>${esc(focusGroup.title)}</span>` : "Cycle Note"}</div>
        <div class="gating-why"><p>${esc(t(focusGroup ? focusGroup.why : data.explanation))}</p></div>
      </div>
      ${focusGroup ? `<div class="gating-focusbar">
        <span>${phrase("高亮","Highlight")} · ${esc(focusGroup.title)} → ${esc(focusGroup.sourceText)}</span>
        <button data-gating-clear>Clear</button>
      </div>` : ""}`;
    const scroller = body.querySelector(".gating-panel-body");
    if (scroller) scroller.scrollTop = previousScroll;
  }

  // The panel is a floating teaching card: let the user move it off the
  // Dispatch→Regfile corridor. Double-clicking the header restores auto place.
  startPanelDrag(event) {
    if (!this.open || this.panel.hidden || event.button !== 0) return;
    if (!event.target.closest(".gating-panel-head") || event.target.closest("button")) return;
    event.preventDefault();
    const wrap = this.wrap.getBoundingClientRect(), box = this.panel.getBoundingClientRect();
    this.dragging = { dx: event.clientX - box.left, dy: event.clientY - box.top };
    this.manual = { x: box.left - wrap.left, y: box.top - wrap.top };
    this.panel.classList.add("dragging");
    const move = e => {
      const area = this.wrap.getBoundingClientRect();
      const pw = this._metrics?.panel?.w || this.panel.offsetWidth;
    const ph = this._metrics?.panel?.h || this.panel.offsetHeight;
      const x = Math.max(8, Math.min(area.width - pw - 8, e.clientX - area.left - this.dragging.dx));
      const y = Math.max(8, Math.min(area.height - ph - 8, e.clientY - area.top - this.dragging.dy));
      this.manual = { x, y };
      this.panel.style.left = `${x}px`;
      this.panel.style.top = `${y}px`;
    };
    const up = () => {
      this.dragging = null;
      this.panel.classList.remove("dragging");
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  }

  /**
   * Cached geometry for place(). The wrapper box is refreshed on resize; the
   * strip box is refreshed by scheduleMeasure() at the next frame after its
   * text changed. Normal zooming, panning and playback do no forced layout.
   */
  measure() {
    if (!this._metrics) this.readMetrics();
    return this._metrics;
  }

  readMetrics() {
    const stripKey = this.strip.textContent;
    const wrapRect = this.wrap.getBoundingClientRect();
    const svgRect = this.graph.svgRect ? this.graph.svgRect() : this.graph.svg.getBoundingClientRect();
    const w = this.strip.offsetWidth;
    const h = this.strip.offsetHeight;
    if (!wrapRect.width || !svgRect.width || !w || !h) { this._metrics = null; return false; }
    this._metrics = {
      stripKey,
      wrapRect: { width: wrapRect.width, height: wrapRect.height, left: wrapRect.left, top: wrapRect.top },
      svgRect: { left: svgRect.left, top: svgRect.top, width: svgRect.width },
      strip: { w, h },
      panel: { w: this.panel.offsetWidth, h: this.panel.offsetHeight },
    };
    return true;
  }

  invalidateMetrics() { this._metrics = null; }

  /**
   * Dispatch -> Regfile corridor, in wrapper coordinates. Derived from the two
   * module bodies and the current view, because reading the rendered bundle
   * rect forced another layout on every view tick.
   */
  protectedLink() {
    const metrics = this._metrics;
    if (!metrics) return null;
    const link = this.graph.model?.links?.find(item =>
      ((item.a ?? item.from).endsWith("u_dispatch") && (item.b ?? item.to).endsWith("u_regfile")) ||
      ((item.a ?? item.from).endsWith("u_regfile") && (item.b ?? item.to).endsWith("u_dispatch")));
    if (!link) return null;
    const a = this.graph.body(link.a ?? link.from), b = this.graph.body(link.b ?? link.to);
    if (!a || !b) return null;
    const k = this.graph.view?.k || 1;
    const vx = this.graph.view?.x || 0, vy = this.graph.view?.y || 0;
    const originX = metrics.svgRect.left - metrics.wrapRect.left + vx;
    const originY = metrics.svgRect.top - metrics.wrapRect.top + vy;
    const pad = 10, corridor = 20;
    const x0 = Math.min(a.x, b.x) * k + originX;
    const x1 = Math.max(a.x + a.w, b.x + b.w) * k + originX;
    const y0 = Math.min(a.y, b.y) * k + originY;
    const y1 = Math.max(a.y + a.h, b.y + b.h) * k + originY;
    return { x: x0 - pad, y: y0 - corridor, w: (x1 - x0) + pad * 2, h: Math.max(1, y1 - y0) + corridor * 2 };
  }

  /**
   * Position the gate card next to Dispatch.
   * Screen positions are derived from the graph's model geometry and current
   * view transform instead of reading getBoundingClientRect() for every
   * module: a view change happens on every wheel/pan tick, and twenty DOM
   * rects per tick forced a full layout each time.
   */
  place() {
    if (this.root.hidden) return;
    const node = this.graph.nodeEls.get(DISPATCH_ID);
    if (!node) return;
    // Reading rects/offset sizes here forces a synchronous layout on every
    // wheel or drag tick. The wrapper is stable, and the strip only changes
    // when its text changes (see measure()), so both are cached.
    const metrics = this.measure();
    if (!metrics) return;
    const { wrapRect, svgRect, strip: { w, h } } = metrics;
    const k = this.graph.view?.k || 1;
    const vx = this.graph.view?.x || 0;
    const vy = this.graph.view?.y || 0;
    const wrap = { width: wrapRect.width, height: wrapRect.height, left: wrapRect.left, top: wrapRect.top };
    const originX = svgRect.left - wrap.left + vx;
    const originY = svgRect.top - wrap.top + vy;
    const project = (body) => ({
      x: originX + body.x * k,
      y: originY + body.y * k,
      w: body.w * k,
      h: body.h * k,
    });
    const dispatchBody = this.graph.body(DISPATCH_ID);
    if (!dispatchBody) return;
    const rect = project(dispatchBody);
    if (this.dockSide) {
      const offscreen = rect.x + rect.w < 0 || rect.y + rect.h < 0 || rect.x > wrap.width || rect.y > wrap.height;
      this.strip.style.visibility = offscreen ? "hidden" : "";
    }
    const pad = 8, gap = 10;
    const x = rect.x, y = rect.y;
    const right = rect.x + rect.w, bottom = rect.y + rect.h;
    const others = [...this.graph.nodeEls.keys()]
      .filter((id) => id !== DISPATCH_ID && !this.graph.nodeEls.get(id).node?.representedBy)
      .map((id) => this.graph.body(id))
      .filter(Boolean)
      .map(project);
    const linkBox = this.protectedLink();
    const overlap = (a, b) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) *
      Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
    let left = right + 6, top = y + rect.h * .2, side = "right";
    if (this.dockSide) {
      const options = [
        {side:"right", x:right+6, y:y+(rect.h-h)/2},
        {side:"right", x:right+6, y:y-h*.7},
        {side:"right", x:right+6, y:bottom-h*.3},
        {side:"above", x:x+(rect.w-w)/2, y:y-h-7},
        {side:"below", x:x+(rect.w-w)/2, y:bottom+7},
        {side:"left", x:x-w-7, y:y+(rect.h-h)/2}
      ];
      const preferred = this.dockSide();
      if (preferred === "above-left") {
        options.unshift({side:preferred, x:x-w+8, y:y-h-gap},
          {side:"below-left", x:x-w+8, y:bottom+gap});
      }
      const obstacles = [...others,rect];
      for (const link of this.graph.model.links) {
        if (link.from !== DISPATCH_ID && link.to !== DISPATCH_ID) continue;
        const entry = this.graph.linkEls.get(link.id);
        if (!entry || entry.g.style.display === "none") continue;
        const points = entry.points ?? [];
        for (let i=1; i<points.length; i++) {
          const a=points[i-1], b=points[i];
          obstacles.push(project({x:Math.min(a.x,b.x)-3, y:Math.min(a.y,b.y)-3,
            w:Math.abs(a.x-b.x)+6, h:Math.abs(a.y-b.y)+6}));
        }
      }
      let best = Infinity;
      for (const option of options) {
        const cx = Math.max(pad, Math.min(wrap.width-w-pad, option.x));
        const cy = Math.max(pad, Math.min(wrap.height-h-pad, option.y));
        const box = {x:cx,y:cy,w,h};
        const score = obstacles.reduce((area,node)=>area+overlap(box,node),0)
          + Math.abs(cx-option.x)+Math.abs(cy-option.y)+(option.side===preferred ? 0 : 1);
        if (score<best) { best=score; left=cx; top=cy; side=option.side; }
      }
    } else {
      left = Math.max(pad, Math.min(wrap.width - w - pad, left));
      top = Math.max(pad, Math.min(wrap.height - h - pad, top, linkBox ? linkBox.y + 12 - h : Infinity));
    }
    this.strip.dataset.place = side;
    this.strip.style.left = `${left}px`;
    this.strip.style.top = `${top}px`;

    if (!this.open || this.panel.hidden) return;
    // A hard cap keeps the teaching card a card even when all values are open.
    this.panel.style.maxHeight = `min(var(--gate-max-height, 380px), ${wrap.height - pad * 2}px)`;
    const pw = this._metrics.panel.w || this.panel.offsetWidth;
    const ph = this._metrics.panel.h || this.panel.offsetHeight;
    if (this.manual) {
      const mx = Math.max(pad, Math.min(Math.max(pad, wrap.width - pw - pad), this.manual.x));
      const my = Math.max(pad, Math.min(Math.max(pad, wrap.height - ph - pad), this.manual.y));
      this.manual = { x: mx, y: my };
      this.panel.style.left = `${mx}px`;
      this.panel.style.top = `${my}px`;
      return;
    }
    const dispatchBox = { x, y, w: rect.w, h: rect.h };
    const stripBox = { x: left, y: top, w, h };
    const panelCandidates = [
      { name: "below-strip", x: left, y: top + h + gap },
      { name: "below-right", x: right + pad, y: bottom + gap },
      { name: "below", x: x + (rect.w - pw) / 2, y: bottom + gap },
      { name: "left", x: x - pw - gap, y: y + (rect.h - ph) / 2 },
      { name: "right", x: right + gap, y: y + (rect.h - ph) / 2 },
      { name: "above", x: x, y: y - ph - gap },
      { name: "left-below", x: x - pw - gap, y: bottom + gap },
    ];
    let panelBest = null;
    for (const [index, item] of panelCandidates.entries()) {
      const raw = { x: item.x, y: item.y, w: pw, h: ph };
      const outside = Math.max(0, pad - raw.x) + Math.max(0, raw.x + pw - (wrap.width - pad)) +
        Math.max(0, pad - raw.y) + Math.max(0, raw.y + ph - (wrap.height - pad));
      // Score the on-screen position, not the raw one: clamping a partially
      // off-screen candidate can otherwise move it over Dispatch after scoring.
      const bx = Math.max(pad, Math.min(Math.max(pad, wrap.width - pw - pad), raw.x));
      const by = Math.max(pad, Math.min(Math.max(pad, wrap.height - ph - pad), raw.y));
      const box = { x: bx, y: by, w: pw, h: ph };
      const nodes = others.reduce((sum, other) => sum + overlap(box, other), 0);
      const dispatch = overlap(box, dispatchBox);
      const strip = overlap(box, stripBox);
      const link = linkBox ? overlap(box, linkBox) : 0;
      // The Dispatch→Regfile corridor is the one line the user explicitly
      // wants kept visible; weight it above ordinary module overlap.
      // Prefer the free side of Dispatch over covering the execution units /
      // Scoreboard on the left; let off-screen or overlap penalties win when
      // the right side genuinely has no room.
      const leftOfDispatch = item.x + pw / 2 < x + rect.w / 2;
      const rightOfDispatch = item.x > x + rect.w / 2;
      const sideBias = leftOfDispatch ? 26000 : rightOfDispatch && outside === 0 ? -22000 : 0;
      const score = outside * 80 + nodes * 5 + dispatch * 14 + strip * 12 + link * 30 + sideBias + index;
      if (!panelBest || score < panelBest.score) panelBest = { ...item, x: bx, y: by, score };
    }
    const px = panelBest.x;
    const py = panelBest.y;
    this.panel.dataset.place = panelBest.name;
    this.panel.style.left = `${px}px`;
    this.panel.style.top = `${py}px`;
  }
}
