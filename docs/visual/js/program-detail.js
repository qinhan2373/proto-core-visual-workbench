// The detail grid shares Replay's cycle coordinates. An architecture may
// summarize simultaneous steps for the grid while preserving Replay's steps.

const esc = value => String(value ?? "")
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const KIND_CLASS = {
  fetch: "fetch", "fetch-return": "fetch", "ifu-hold": "ifu", "ifu-skid": "ifu",
  "dispatch-wait": "stall", stall: "stall", dispatch: "dispatch", "score-mark": "issue",
  "score-clear": "wb", exec: "exec", decode: "dispatch", memory: "memory", divide: "exec", wb: "wb", complete: "done", evidence: "issue",
  redirect: "bad", trap: "bad", kill: "bad", undef: "bad", "fetch-drop": "bad", halt: "bad",
};

const STAGE = {
  fetch: "IF", "fetch-return": "IF", "ifu-hold": "IF", "ifu-skid": "IF",
  "dispatch-wait": "ID", stall: "ST", dispatch: "ID", evidence: "ID",
  "score-mark": "SB", "score-clear": "SB", exec: "EX", wb: "WB",
  complete: "C", redirect: "PC", trap: "T", kill: "K", undef: "U",
  "fetch-drop": "IF", halt: "HALT",
};

const shortModule = id => String(id || "").split(".").pop().replace(/^u_/, "");

/**
 * Build one row per instruction, with the per-cycle step count and a uniform
 * number of step subcells. Each instruction owns C0..Cn in chronological order;
 * the ordinal is not the global cycle number.
 */
export function buildProgramRows(trace, replay) {
  const rows = [];
  let maxSteps = 1;
  let totalSteps = 0;
  for (const record of trace?.instructions || []) {
    const data = replay?.build(record.id);
    if (!data?.cycles?.length) continue;
    const steps = new Map();
    let ordinal = 0;
    for (const item of replay.timelineCycles?.(record,data.cycles) ?? data.cycles) {
      if (!item.steps?.length) continue;
      // Clone so the per-instruction ordinal does not leak into the Replay
      // panel, which uses step.index for its own within-cycle numbering.
      const group = item.steps.map(step => ({ ...step, ordinal: ordinal++ }));
      steps.set(item.cycle, group);
      totalSteps += group.length;
      maxSteps = Math.max(maxSteps, group.length);
    }
    if (!steps.size) continue;
    rows.push({ id: record.id, record, data, steps, total: ordinal });
  }
  const counts = Array.from({ length: trace?.cycles || 0 }, () => 1);
  for (const row of rows) {
    for (const [cycle, steps] of row.steps) counts[cycle] = Math.max(counts[cycle], steps.length);
  }
  return { rows, counts, maxSteps, totalSteps };
}

export class ProgramDetail {
  constructor(root, callbacks = {}) {
    this.root = root;
    this.t=callbacks.panelText ?? (value=>value);
    this.phrase=callbacks.phrase ?? ((_zh,en)=>en);
    this.cb = callbacks; // onCycle(k), onInstruction(id), onAction(inst, k, stepIndex)
    this.trace = null;
    this.replay = null;
    this.model = null;
    this.cycle = 0;
    this.zoom = 1.25;
    this.follow = true;
    this.active = null;
    this.scroll = null;
    this.headerEls = [];
    this.cycleEls = new Map();
    this.root.addEventListener("click", event => this.onClick(event));
    if (callbacks.onReplay) this.root.addEventListener("dblclick", event=>{
      const label=event.target.closest(".pd-label,.pd-step");
      if (label) callbacks.onReplay(Number(label.dataset.inst));
    });
    this.root.addEventListener("wheel", event => {
      this.follow = false;
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      this.cb.onZoom?.(event.deltaY < 0 ? 1.15 : 1 / 1.15);
    }, { passive: false });
  }

  setTrace(trace, replay) {
    this.trace = trace;
    this.replay = replay;
    this.model = buildProgramRows(trace, replay);
    if (this.cb.instructionAt) this.selected = null;
    this.follow = true;
    this.active = null;
    this.picked = null;
    this.pickedStep = null;
    this.root.style.setProperty("--pd-cycle-slots", String(this.model.maxSteps || 1));
    this.render();
  }

  setZoom(zoom) {
    this.zoom = Number(zoom) || 1.25;
    // A cycle is a fixed number of step subcells wide. One step spans the whole
    // cycle; two or three steps split it evenly, so equal-width cycles remain
    // comparable as the reader scrolls. The same zoom gesture still applies.
    const label = window.innerWidth <= 620 ? 154 : window.innerWidth <= 900 ? 178 : 224;
    const slots = this.model?.maxSteps || 3;
    const target = window.innerWidth <= 620 ? 1.05 : window.innerWidth <= 900 ? 1.8 : 2.8;
    const fit = Math.max(0, Math.floor((window.innerWidth - label - 18) / (slots * target)));
    const base = window.innerWidth <= 620 ? 58 : window.innerWidth <= 900 ? 64 : 72;
    const slot = this.replay?.stepSummary ? Math.round(122 * this.zoom)
      : Math.max(46, Math.min(180, Math.round(base * this.zoom), fit || 180));
    this.root.style.setProperty("--pd-slot", `${slot}px`);
  }

  setCycle(k, reveal = true) {
    const next = Math.max(0, Math.min((this.trace?.cycles || 1) - 1, k));
    if (next !== this.cycle) {
      if (this.pickedStep && this.pickedStep.cycle !== next) this.clearPicked();
      this.markCycle(this.cycle, false);
    }
    this.cycle = next;
    this.markCycle(next, true);
    if (reveal && this.follow) this.revealCycle(this.cycle);
  }

  markCycle(k, current) {
    this.headerEls[k]?.classList.toggle("is-current", current);
    const pressedSteps = this.trace?.meta?.architecture === "multi-cycle" || !!this.cb.instructionAt;
    const picked = this.picked && Number(this.picked.dataset.cycle) === k;
    for (const cell of this.cycleEls.get(k) || []) {
      cell.classList.toggle("is-current", current);
      if (pressedSteps) {
        for (const step of cell.firstElementChild.children) {
          const followsRow = !this.cb.followSelectedInstruction || Number(step.dataset.inst) === this.selected;
          step.setAttribute("aria-pressed", String(current && (picked ? step === this.picked : followsRow)));
        }
      }
    }
  }

  setSelected(id) {
    this.selected = id ?? null;
    this.root.querySelectorAll(".pd-row.is-selected").forEach(row => row.classList.remove("is-selected"));
    if (this.selected !== null) this.root.querySelector(`.pd-row[data-inst="${this.selected}"]`)?.classList.add("is-selected");
  }

  /**
   * Mark the step the user clicked. This is intentionally separate from
   * .is-active: the animation may still be on C2 while the user is reading C3,
   * and selecting C3 must not restart the C2 -> C3 animation.
   */
  setPicked(inst, cycle, step) {
    this.clearPicked();
    this.pickedStep = {inst,cycle,step};
    this.picked = this.root.querySelector(`.pd-step[data-inst="${inst}"][data-cycle="${cycle}"][data-step="${step}"]`);
    this.picked?.classList.add("is-picked");
    if (this.trace?.meta?.architecture === "multi-cycle" || this.cb.instructionAt) this.markCycle(this.cycle, true);
  }

  clearPicked() {
    this.picked?.classList.remove("is-picked");
    this.picked = null;
    this.pickedStep = null;
  }

  setActive(inst, cycle, step) {
    this.root.querySelectorAll(`.pd-step[data-inst="${inst}"].is-active`).forEach(node => node.classList.remove("is-active"));
    const node = this.root.querySelector(`.pd-step[data-inst="${inst}"][data-cycle="${cycle}"][data-step="${step}"]`);
    if (node) node.classList.add("is-active");
  }

  clearActive() {
    this.root.querySelectorAll(".pd-step.is-active").forEach(node => node.classList.remove("is-active"));
    this.active = null;
  }

  /** Steps for this cycle, grouped by instruction, for the playback scheduler. */
  chains(cycle) {
    return (this.model?.rows || [])
      .map(row => ({ inst: row.id, steps: row.steps.get(cycle) || [] }))
      .filter(row => row.steps.length);
  }

  /** One step by instruction / cycle / local index, for route spotlighting. */
  stepAt(inst, cycle, index) {
    return this.model?.rows.find(row => row.id === inst)?.steps.get(cycle)?.[index] || null;
  }

  revealCycle(k, instId = this.selected) {
    const cell = this.headerEls[k];
    if (!cell || !this.scroll) return;
    const box = cell.getBoundingClientRect(), view = this.scroll.getBoundingClientRect();
    if (this.cb.instructionAt) {
      const scroller = this.scroll;
      if (!scroller.clientWidth || !scroller.clientHeight) return;
      const head = cell.parentElement;
      const gutter = head.firstElementChild.getBoundingClientRect().width;
      const header = head.getBoundingClientRect().height;
      let rowId = instId;
      if (!this.stepAt(instId, k, 0)) {
        // The detail grid also contains fetch waits before a recorded fetch.
        const activeRows = this.model.rows.filter(row => row.steps.get(k)?.length);
        const nextRow = instId == null ? activeRows[0] : activeRows.find(row => row.id >= instId) ?? activeRows[0];
        rowId = nextRow?.id ?? this.cb.instructionAt(k, instId);
      }
      const row = this.root.querySelector(`.pd-row[data-inst="${rowId}"]`)?.getBoundingClientRect();
      const centerX = view.left + scroller.clientLeft + (gutter + scroller.clientWidth) / 2;
      const centerY = view.top + scroller.clientTop + (header + scroller.clientHeight) / 2;
      // Native scrolling clamps both offsets at the first and last row/column.
      scroller.scrollTo({
        left: scroller.scrollLeft + box.left + box.width / 2 - centerX,
        top: scroller.scrollTop + (row ? row.top + row.height / 2 - centerY : 0),
        behavior: "instant"
      });
      return;
    }
    const label = Number.parseFloat(getComputedStyle(this.root).getPropertyValue("--pd-label")) || 224;
    if (box.left < view.left + label || box.right > view.right - 10) {
      this.scroll.scrollLeft += box.left - view.left - label;
    }
    // Keep the instructions that actually act in this cycle visible; the
    // first rows are often already retired and would otherwise leave a blank
    // first screenful.
    const first = this.model?.rows.find(row => (row.steps.get(k) || []).length);
    const row = first ? this.root.querySelector(`.pd-row[data-inst="${first.id}"]`) : null;
    if (row) {
      const rbox = row.getBoundingClientRect();
      if (rbox.top < view.top + 42 || rbox.bottom > view.bottom - 18) {
        this.scroll.scrollTop += rbox.top - view.top - 52;
      }
    }
  }

  onClick(event) {
    const step = event.target.closest(".pd-step");
    if (step) {
      this.follow = false;
      const inst = Number(step.dataset.inst), cycle = Number(step.dataset.cycle), index = Number(step.dataset.step);
      // Paint the picked step before the inspector rebuilds; the active step
      // may still be earlier in the same cycle.
      this.setPicked(inst, cycle, index);
      this.cb.onAction?.(inst, cycle, index);
      return;
    }
    const row = event.target.closest(".pd-label");
    if (row) {
      this.cb.onInstruction?.(Number(row.dataset.inst));
      return;
    }
    const cycle = event.target.closest(".pd-head-cycle");
    if (cycle) {
      this.follow = true;
      this.cb.onCycle?.(Number(cycle.dataset.cycle));
    }
  }

  ensureRendered() {
    if (this.pendingRender) this.render();
  }

  render() {
    const model = this.model;
    this.pendingRender = !!model && this.cb.isVisible?.() === false;
    if (this.pendingRender) {
      this.root.replaceChildren();
      this.scroll = this.picked = null;
      this.headerEls = [];
      this.cycleEls.clear();
      return;
    }
    if (!model) { this.root.innerHTML = ""; return; }
    const counts = model.counts;
    const header = `<div class="pd-head">
      <div class="pd-corner"><b>${this.t("Instruction")}</b><small>${model.rows.length}${this.phrase(" 条指令"," inst")} · ${counts.length}${this.phrase(" 拍"," cycles")}</small></div>
      ${counts.map((count, cycle) => `<div class="pd-head-cycle${count > 1 ? " multi" : ""}" data-cycle="${cycle}" title="T${(this.trace.meta.absCycles?.[cycle] ?? cycle)} · ${this.phrase("单条指令最多 "+count+" 步","up to "+count+" step"+(count === 1 ? "" : "s")+" for one instruction")}"><b>T${(this.trace.meta.absCycles?.[cycle] ?? cycle)}</b></div>`).join("")}
    </div>`;
    const rows = model.rows.map(row => {
      const record = row.record;
      const label = `<button type="button" class="pd-label" data-inst="${row.id}" title="${this.trace.meta?.architecture === "multi-cycle" ? this.t("Fetch") : "dispatch"} T${record.dispatch==null ? "–" : (this.trace.meta.absCycles?.[record.dispatch] ?? record.dispatch)} · ${esc(record.asm || "")}">
        <span class="pd-id">#${row.id}</span><span class="pd-pc">${esc(String(record.pc || "").slice(-4))}</span>
        <span class="pd-asm">${esc(record.asm || "(no code)")}</span><span class="pd-unit">${esc(record.unit || "")}</span>
      </button>`;
      const cells = counts.map((count, cycle) => {
        const steps = row.steps.get(cycle) || [];
        const cards = steps.map((step, index) => this.card(row.id, cycle, step, index, row.total)).join("");
        return `<div class="pd-cycle${steps.length ? "" : " is-empty"}" data-cycle="${cycle}"><div class="pd-cards">${cards}</div></div>`;
      }).join("");
      return `<div class="pd-row" data-inst="${row.id}">${label}${cells}</div>`;
    }).join("");
    this.root.innerHTML = `<div class="pd-scroll" role="region" aria-label="${this.t("Detailed program schedule")}">
      <div class="pd-track">${header}<div class="pd-rows">${rows}</div></div>
    </div>`;
    this.scroll = this.root.querySelector(".pd-scroll");
    this.headerEls = [...this.root.querySelectorAll(".pd-head-cycle")];
    this.cycleEls.clear();
    for (const cell of this.root.querySelectorAll(".pd-cycle")) {
      const k = Number(cell.dataset.cycle);
      if (!this.cycleEls.has(k)) this.cycleEls.set(k, []);
      this.cycleEls.get(k).push(cell);
    }
    this.setSelected(this.selected);
    this.setZoom(this.zoom);
    if (this.pickedStep) {
      const { inst, cycle, step } = this.pickedStep;
      this.setPicked(inst, cycle, step);
    }
    this.setCycle(this.cycle);
  }

  card(inst, cycle, step, index, total) {
    const cls = KIND_CLASS[step.kind] || "idle";
    if(this.replay?.stepSummary) {
      const [heading,subtitle]=this.replay.detailText?.(step,cycle) ?? [step.label,this.replay.stepSummary(step,cycle)];
      const label=this.t(heading), summary=this.t(subtitle);
      const ordinal=this.phrase("步 ","S")+(step.ordinal+1);
      const description=this.replay.describeStep?.(step,cycle,step.record) ?? this.replay.transitionReason?.(cycle) ?? step.detail;
      const title=["T"+(this.trace.meta.absCycles?.[cycle] ?? cycle)+" · "+ordinal+" · "+label,summary,description].filter(Boolean).join("\n");
      return `<button type="button" class="pd-step kind-${esc(cls)}" aria-pressed="false" data-inst="${inst}" data-cycle="${cycle}" data-step="${index}" data-c="${step.ordinal}" title="${esc(title)}">
        <span class="pd-step-top"><b class="pd-step-c">${ordinal}</b><i>${esc(step.short)}</i></span>
        <span class="pd-step-action">${esc(label)}</span>${summary!==label ? '<span class="pd-step-detail">'+esc(summary)+'</span>' : ""}</button>`;
    }
    const value = step.values?.[0];
    const where = [step.module, step.target].filter(Boolean).map(shortModule).join(" → ");
    const detail = step.detail || (value?.label ? String(value.label) : "") || where;
    const title = [
      `T${(this.trace.meta.absCycles?.[cycle] ?? cycle)} · C${step.ordinal} (step ${step.ordinal + 1} of ${total})`,
      step.label || step.kind,
      step.detail || "",
      value?.label || (value ? `${value.name} = ${value.value}` : ""),
    ].filter(Boolean).join("\n");
    return `<button type="button" class="pd-step kind-${esc(cls)}" data-inst="${inst}" data-cycle="${cycle}" data-step="${index}" data-c="${step.ordinal}" title="${esc(title)}">
      <span class="pd-step-top"><b class="pd-step-c">C${step.ordinal}</b><i>${esc(STAGE[step.kind] || step.short || "·")}</i></span>
      <span class="pd-step-action">${esc(step.label || step.kind)}</span>
      <span class="pd-step-detail">${esc(detail)}</span>
      <span class="pd-step-meta"><span>${esc(where)}</span></span>
    </button>`;
  }
}
