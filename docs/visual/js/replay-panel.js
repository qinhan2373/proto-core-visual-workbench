// Single-instruction replay panel.
//
// One instruction, real clock cycles, and the actions that were recorded inside
// each cycle. The panel never invents a cycle count: it renders the range that
// Replay derived from the trace, and every step is one recorded action or one
// verified transfer.
//
// The program-level matrix stays where it was; this panel takes over the
// timeline strip only while replay is open, so the canvas keeps its size.

import { formatValue } from "./data.js?v=5e832a8284d1e9ce";

const esc = value => String(value ?? "")
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const KIND_CLASS = {
  fetch: "fetch", "fetch-return": "fetch", "ifu-hold": "ifu", "ifu-skid": "ifu",
  "dispatch-wait": "head", stall: "stall", dispatch: "dispatch", "score-mark": "score",
  "score-clear": "score", exec: "exec", wb: "wb", complete: "done",
  redirect: "bad", trap: "bad", kill: "bad", undef: "bad", "fetch-drop": "bad", halt: "bad",
};

const SHORT_TEXT = {
  fetch: "Fetch", "fetch-return": "Fetch Return", "ifu-hold": "IFU Hold", "ifu-skid": "IFU Skid",
  "dispatch-wait": "Dispatch Wait", stall: "Stall", dispatch: "Dispatch", "score-mark": "Mark Busy",
  "score-clear": "Clear Busy", exec: "Exec", wb: "WB", complete: "Complete",
  redirect: "Redirect", trap: "Trap", kill: "Kill", undef: "Undef", "fetch-drop": "Fetch Drop", halt: "Halt",
};

export class ReplayPanel {
  constructor(root, { onCycle, onStep, onClose, onOpen, onScrub, onSpeed, onCollapse, onPlay, onPause, stepDelay, panelText, phrase, numberedActions } = {}) {
    this.root = root;
    this.numberedActions=numberedActions;
    this.t=panelText ?? (value=>value);
    this.phrase=phrase ?? ((_zh,en)=>en);
    this.cb = { onCycle, onStep, onClose, onOpen, onScrub, onSpeed, onCollapse, onPlay, onPause, stepDelay };
    this.trace = null;
    this.execution = null;
    this.engine = null;
    this.catalog = null;
    this.inst = null;
    this.cycleIndex = 0;
    this.stepIndex = 0;
    this.playing = null;
    this.speed = 1;
    this.baseMs = 1600;
    this.root.innerHTML = `
      <header class="rp-head">
        <span class="rp-kicker" title="Trace one instruction through real cycles">Single Replay</span>
        <span class="rp-asm" id="rpAsm">No instruction</span>
        <span class="rp-phase" id="rpPhase"></span>
        <span class="rp-meta" id="rpMeta"></span>
        <span class="rp-spacer"></span>
        <label class="rp-pick"><span>Inst</span><select id="rpPick" aria-label="Select instruction"></select></label>
        <label class="rp-speed"><span>Speed</span><select id="rpSpeed" aria-label="Replay speed"><option value="0.25">0.25×</option><option value="0.5">0.5×</option><option value="1" selected>1×</option><option value="2">2×</option><option value="4">4×</option></select></label>
        <div class="rp-controls" role="group" aria-label="Replay controls">
          <button id="rpPrev" class="rp-btn" title="Previous cycle (←)">‹ Prev</button>
          <button id="rpPlay" class="rp-btn play" title="Play / pause (Space)">▶ Play</button>
          <button id="rpNext" class="rp-btn" title="Next cycle (→)">Next ›</button>
          <span class="rp-sep"></span>
          <button id="rpStepPrev" class="rp-btn ghost" title="Previous step in this cycle (Shift+←)">‹ Step</button>
          <button id="rpStepNext" class="rp-btn ghost" title="Next step in this cycle (Shift+→)">Step ›</button>
          <button id="rpReset" class="rp-btn ghost" title="Restart">↺ Restart</button>
          <span id="rpCounter" class="rp-counter">—</span>
          <button id="rpProgram" class="rp-btn ghost" title="Exit Replay and return to Program">Program</button>
          <button id="rpCollapse" class="rp-btn ghost" title="Collapse replay panel" aria-controls="replayPanel" aria-expanded="true">⌄</button>
          <button id="rpClose" class="rp-close" title="Exit Replay (Esc)">×</button>
        </div>
      </header>
      <div class="rp-rails">
        <div class="rp-rail">
          <div class="rp-rail-label">CYCLES<small>real clock</small></div>
          <div class="rp-cycles" id="rpCycles" role="tablist" aria-label="Instruction cycles"></div>
        </div>
        <div class="rp-rail steps">
          <div class="rp-rail-label">ACTIONS<small>parallel steps</small></div>
          <div class="rp-steps" id="rpSteps" role="tablist" aria-label="Cycle actions"></div>
        </div>
      </div>
      <label class="rp-scrub" id="rpScrub">
        <span>Cycle Flow</span>
        <input id="rpProgress" type="range" min="0" max="1000" step="1" value="0" aria-label="Cycle dataflow progress">
        <em id="rpProgressText">0%</em>
        <span class="rp-scrub-note">0% source · 100% sink</span>
      </label>
      <div class="rp-detail" id="rpDetail"></div>
      <p class="rp-foot">Every cycle is a sampled clock cycle. A transfer is drawn only when the handshake succeeds or the value matches this instruction; a failed handshake stays a wait and produces no arrival.
        <span class="sep">·</span>C0, C1… are reading order for concurrent hardware, not extra clock edges.
        <span class="sep">·</span>Replay and Program are exclusive; only this instruction is shown.</p>`;
    this.asm = root.querySelector("#rpAsm");
    this.meta = root.querySelector("#rpMeta");
    this.phase = root.querySelector("#rpPhase");
    this.pick = root.querySelector("#rpPick");
    this.cycles = root.querySelector("#rpCycles");
    this.steps = root.querySelector("#rpSteps");
    this.detail = root.querySelector("#rpDetail");
    this.counter = root.querySelector("#rpCounter");
    this.scrub = root.querySelector("#rpScrub");
    this.progress = root.querySelector("#rpProgress");
    this.progressText = root.querySelector("#rpProgressText");
    this.playBtn = root.querySelector("#rpPlay");
    this.speedSelect = root.querySelector("#rpSpeed");
    this.bind();
  }

  bind() {
    this.pick.addEventListener("change", () => this.open(this.pick.value));
    this.root.querySelector("#rpPrev").addEventListener("click", () => this.goCycle(-1));
    this.root.querySelector("#rpNext").addEventListener("click", () => this.goCycle(1));
    this.root.querySelector("#rpStepPrev").addEventListener("click", () => this.goStep(-1));
    this.root.querySelector("#rpStepNext").addEventListener("click", () => this.goStep(1));
    this.root.querySelector("#rpReset").addEventListener("click", () => { this.pause(); this.select(0, 0); });
    this.playBtn.addEventListener("click", () => this.toggle());
    this.root.querySelector("#rpClose").addEventListener("click", () => this.close());
    this.root.querySelector("#rpProgram").addEventListener("click", () => this.close());
    this.root.querySelector("#rpCollapse").addEventListener("click", () => this.cb.onCollapse?.());
    this.progress.addEventListener("input", () => {
      const value = Number(this.progress.value) / 1000;
      this.progressText.textContent = `${Math.round(value * 100)}%`;
      this.cb.onScrub?.(value);
    });
    this.speedSelect.addEventListener("change", () => {
      this.setSpeed(Number(this.speedSelect.value) || 1);
      this.cb.onSpeed?.(this.speed);
      // Re-run the current step at the new speed instead of keeping the old
      // duration until the next click.
      if (this.inst && !this.playing) this.select(this.cycleIndex, this.stepIndex);
    });
    this.cycles.addEventListener("click", event => {
      const group=event.target.closest("[data-wait-start]");
      if(group){
        const start=Number(group.dataset.waitStart);
        if(this.expandedWaits.has(start)) this.expandedWaits.delete(start); else this.expandedWaits.add(start);
        this.renderCycleRail();this.cycles.querySelector('[data-wait-start="'+start+'"]').focus({preventScroll:true});
        return;
      }
      const button = event.target.closest("[data-cycle-index]");
      if (button) { this.pause(); this.select(+button.dataset.cycleIndex, 0); }
    });
    this.steps.addEventListener("click", event => {
      const button = event.target.closest("[data-step-index]");
      if (button) { this.pause(); this.select(this.cycleIndex, +button.dataset.stepIndex); }
    });
  }

  setTrace(trace, execution, engine, catalog) {
    this.trace = trace;
    this.execution = execution;
    this.engine = engine;
    this.catalog = catalog;
    if (catalog) {
      const groups = catalog.map(({zh,en,entries}) => {
        const group = document.createElement("optgroup");
        group.label = this.phrase(zh,en);
        group.append(...entries.map(item => new Option(item.mnemonic+" · "+item.asm,item.id)));
        return group;
      });
      this.pick.replaceChildren(...groups);
      this.setSpeed(this.speed);
      return;
    }
    const includeUnit = trace?.meta?.architecture !== "multi-cycle";
    this.pick.innerHTML = (engine?.instructions() || []).map(item =>
      `<option value="${item.id}">#${item.id} ${esc(item.asm)}${includeUnit && item.unit ? ` · ${item.unit.toUpperCase()}` : ""}</option>`).join("");
    this.setSpeed(this.speed);
  }

  isOpen() { return !this.root.hidden; }

  open(id) {
    if (!this.engine) return null;
    const data = this.engine.build(Number(id));
    if (!data) return null;
    this.pause();
    this.inst = data;
    this.expandedWaits=new Set();
    this.cycleIndex = 0;
    this.stepIndex = 0;
    this.root.hidden = false;
    this.root.closest(".timeline-wrap")?.classList.add("replay-on");
    this.pick.value = String(data.inst);
    this.cb.onOpen?.(data);
    this.render(true);
    this.cb.onCycle?.(data.cycles[0].cycle);
    this.cb.onStep?.(data.cycles[0].steps[0] || null, data.cycles[0]);
    return data;
  }

  close() {
    this.pause();
    this.root.hidden = true;
    this.root.closest(".timeline-wrap")?.classList.remove("replay-on");
    this.inst = null;
    this.cb.onClose?.();
  }

  /** Scrubber is only meaningful for a step that draws a moving transfer. */
  setScrubEnabled(on, note = "") {
    const reason = this.detail.querySelector(".rp-motion-note");
    const multi = !!this.inst?.replayFootprint;
    if (multi) {
      const step = this.inst.cycles[this.cycleIndex].steps[this.stepIndex];
      this.scrub.querySelector(".rp-scrub-note").textContent = this.t(step?.sampleNote || note || "0% source · 100% sink");
    } else if (reason) reason.textContent = note ? " · "+this.t(note) : "";
    this.progress.disabled = !on;
    this.scrub.classList.toggle("off", !on);
    if (!on) {
      this.progress.value = "0";
      this.progressText.textContent = "—";
    }
  }

  showProgress(value) {
    if (document.activeElement === this.progress) return;
    this.progress.value = String(Math.round(Math.min(1, Math.max(0, value)) * 1000));
    this.progressText.textContent = `${Math.round(Math.min(1, Math.max(0, value)) * 100)}%`;
  }

  setSpeed(speed) {
    this.speed = speed || 1;
    if (this.speedSelect) this.speedSelect.value = String(this.speed);
    if (this.playing) { this.pause(); this.play(); }
  }

  stepMs() { return Math.max(420, Math.round(this.baseMs / this.speed)); }

  toggle() { this.playing ? this.pause() : this.play(); }

  play() {
    if (!this.inst || this.playing) return;
    if (this.atEnd()) this.select(0, 0);
    this.playing = true;
    this.playBtn.textContent = "❚❚ Pause";
    this.playBtn.classList.add("on");
    this.root.classList.add("is-playing");
    this.schedule(this.cb.onPlay?.(this.stepMs()));
  }

  /** Advance only after the current transfer has finished, so the motion keeps
   *  the same speed from step to step instead of racing the timer. */
  schedule(delay = this.cb.stepDelay?.() ?? this.stepMs()) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      if (!this.playing) return;
      if (this.atEnd()) { this.pause(); return; }
      this.advance();
      if (this.playing) this.schedule();
    }, Math.max(200, delay));
  }

  pause() {
    if (!this.playing) return;
    clearTimeout(this.timer);
    this.playing = null;
    this.cb.onPause?.();
    this.playBtn.textContent = "▶ Play";
    this.playBtn.classList.remove("on");
    this.root.classList.remove("is-playing");
  }

  atEnd() {
    if (!this.inst) return true;
    const last = this.inst.cycles.length - 1;
    return this.cycleIndex >= last && this.stepIndex >= this.inst.cycles[last].steps.length - 1;
  }

  advance() {
    if (this.atEnd()) { this.pause(); return; }
    const cycle = this.inst.cycles[this.cycleIndex];
    if (this.stepIndex + 1 < cycle.steps.length) this.select(this.cycleIndex, this.stepIndex + 1);
    else if (this.cycleIndex + 1 < this.inst.cycles.length) this.select(this.cycleIndex + 1, 0);
    else this.pause();
  }

  goCycle(delta) {
    this.pause();
    const next = Math.min(Math.max(this.cycleIndex + delta, 0), this.inst.cycles.length - 1);
    this.select(next, 0);
  }

  goStep(delta) {
    this.pause();
    const cycle = this.inst.cycles[this.cycleIndex];
    let step = this.stepIndex + delta;
    if (step < 0) {
      if (this.cycleIndex === 0) return;
      const prev = this.inst.cycles[this.cycleIndex - 1];
      this.select(this.cycleIndex - 1, Math.max(0, prev.steps.length - 1));
      return;
    }
    if (step >= cycle.steps.length) {
      if (this.cycleIndex + 1 >= this.inst.cycles.length) return;
      this.select(this.cycleIndex + 1, 0);
      return;
    }
    this.select(this.cycleIndex, step);
  }

  /** Select one (cycle, step) pair and publish it to the canvas. */
  select(cycleIndex, stepIndex) {
    if (!this.inst) return;
    this.cycleIndex = Math.min(Math.max(cycleIndex, 0), this.inst.cycles.length - 1);
    const cycle = this.inst.cycles[this.cycleIndex];
    this.stepIndex = Math.min(Math.max(stepIndex, 0), Math.max(0, cycle.steps.length - 1));
    this.render();
    this.cb.onCycle?.(cycle.cycle);
    this.cb.onStep?.(cycle.steps[this.stepIndex] || null, cycle);
  }

  /** Reflect an externally chosen cycle (slider, arrow keys, matrix click). */
  syncCycle(cycle) {
    if (!this.inst) return null;
    const index = this.inst.cycles.findIndex(item => item.cycle === cycle);
    if (index < 0) return null;
    if (index !== this.cycleIndex) {
      this.cycleIndex = index;
      this.stepIndex = Math.min(this.stepIndex, Math.max(0, this.inst.cycles[index].steps.length - 1));
      this.render();
    }
    return this.inst.cycles[index];
  }

  cycleLabel(n) {
    return this.numberedActions || this.trace?.meta?.architecture === "multi-cycle" ? this.phrase(`第 ${n} 拍`,`Cycle ${n}`) : "C"+n;
  }

  actionLabel(i,total) {
    if(!this.numberedActions && this.trace?.meta?.architecture !== "multi-cycle") return "C"+i;
    return this.phrase("动作 ","Action ")+Math.min(i+1,total)+"/"+total;
  }

  renderCycleRail() {
    const cycles=this.inst.cycles;
    const tab=(cycle,index)=> `
      <button class="rp-cycle kind-${esc(cycle.phase.kind)}${index === this.cycleIndex ? " on" : ""}"
        data-cycle-index="${index}" role="tab" aria-selected="${index === this.cycleIndex}"
        title="${this.trace?.meta?.architecture === "multi-cycle" ? "T" : this.phrase("T","cycle ")}${this.trace.displayCycle(cycle.cycle)} · ${esc(this.t(cycle.phase.text))} · ${cycle.steps.length}${this.phrase(" 个动作"," actions")}">
        <span class="rp-cycle-no">${this.cycleLabel(cycle.index)}</span>
        <span class="rp-cycle-phase">${esc(this.t(cycle.phase.text))}</span>
        ${cycle.steps.length > 1 ? `<i class="rp-cycle-count">${cycle.steps.length}</i>` : ""}
      </button>`;
    const parts=[];
    for(let start=0;start<cycles.length;){
      const first=cycles[start];let end=start+1;
      while(first.waitGroup && cycles[end]?.waitGroup===first.waitGroup && cycles[end].cycle===cycles[end-1].cycle+1) end++;
      if(end-start>2){
        const expanded=this.expandedWaits.has(start);
        parts.push(`<button class="rp-cycle rp-wait-group" data-wait-start="${start}" data-end="${end-1}" aria-expanded="${expanded}">${esc(this.t(first.waitGroup))} ×${end-start} (T${this.trace.displayCycle(first.cycle)}–T${this.trace.displayCycle(cycles[end-1].cycle)})</button>`);
        if(expanded) for(let i=start;i<end;i++) parts.push(tab(cycles[i],i));
      } else for(let i=start;i<end;i++) parts.push(tab(cycles[i],i));
      start=end;
    }
    this.cycles.innerHTML=parts.join("");
    this.markCycleTab();
  }

  markCycleTab() {
    const index=this.cycleIndex;
    const tab=this.cycles.querySelector('[data-cycle-index="'+index+'"]') ??
      [...this.cycles.querySelectorAll("[data-wait-start]")].find(b=>+b.dataset.waitStart<=index && +b.dataset.end>=index);
    for(const old of this.cycles.querySelectorAll(".on")){
      if(old!==tab){old.classList.remove("on");old.setAttribute("aria-selected","false");}
    }
    if(tab){tab.classList.add("on");tab.setAttribute("aria-selected","true");}
    return tab;
  }

  stepDescription(step,cycle) {
    return this.engine.describeStep?.(step,cycle,this.inst.record)
      ?? this.execution.describeStep?.(step,cycle.cycle,this.inst.record)
      ?? this.t(step.detail || step.label);
  }

  renderStepRail() {
    const cycle = this.inst.cycles[this.cycleIndex];
    this.steps.innerHTML = cycle.steps.length ? cycle.steps.map((step, index) => {
      const value = step.values?.[0];
      return `<button class="rp-step kind-${esc(step.kind === "evidence" ? step.evidence : KIND_CLASS[step.kind] || "idle")}${index === this.stepIndex ? " on" : ""}${step.stalled ? " stalled" : ""}"
        data-step-index="${index}" role="tab" aria-selected="${index === this.stepIndex}"
        title="${esc(this.stepDescription(step,cycle))}">
        <span class="rp-step-no">${this.actionLabel(index,cycle.steps.length)}</span>
        <span class="rp-step-label">${esc(this.t(step.label || SHORT_TEXT[step.kind] || step.kind))}</span>
        <span class="rp-step-value">${esc(value ? value.label || `${value.name} = ${formatValue(value.value, value.width)}` : (step.module ? String(step.module).split(".").pop().replace(/^u_/, "") : ""))}</span>
      </button>`;
    }).join("") : `<span class="rp-empty">${this.t("No action this cycle")}</span>`;
  }

  renderDetail() {
    const cycle = this.inst.cycles[this.cycleIndex];
    const step = cycle.steps[this.stepIndex] || null;
    const values = step?.values?.length ? step.values
      : cycle.state.filter(item => item.owned).map(item => ({ name: item.name, width: item.width, value: item.value, label: item.label }));
    const rows = values.map(value => `<span class="rp-value"><b>${esc(value.name)}</b><em>${esc(formatValue(value.value, value.width))}</em><i>${value.width}${this.phrase(" 位"," bit")}</i></span>`).join("");
    let head;
    if (step) {
      const modules = (step.routeNodes ?? [step.module, step.target]).filter(Boolean).map(id => esc(String(id).split(".").pop().replace(/^u_/, "")));
      const evidence = step.evidence
        ? (step.evidence === "handshake" ? "Handshake" : step.evidence === "wait" ? "Wait" : "Data sample")
        : step.kind === "level" ? "Level sample" : "Recorded action";
      head = `<span class="rp-detail-kicker">${this.actionLabel(this.stepIndex,cycle.steps.length)} · ${this.t(evidence)}<span class="rp-motion-note"></span></span>
        <strong>${esc(this.stepDescription(step,cycle))}</strong>
        ${modules.length ? `<span class="rp-detail-modules">${modules.join(" → ")}</span>` : ""}`;
    } else {
      head = `<span class="rp-detail-kicker">${this.actionLabel(0,0)}</span><strong>${this.t("No action this cycle")}</strong>`;
    }
    this.detail.innerHTML = `
      <div class="rp-detail-main">${head}</div>
      <div class="rp-detail-values">${rows || `<span class="rp-value empty">${this.t("No sampled value for this instruction in this cycle")}</span>`}</div>`;
  }

  render(scroll = false) {
    if (!this.inst) return;
    const data = this.inst;
    const cycle = data.cycles[this.cycleIndex];
    const lastCycle = data.cycles[data.cycles.length - 1];
    const span = data.start === data.end ? `C${data.cycles[0].index}` : `C${data.cycles[0].index}–${lastCycle.index}`;
    if (scroll && this.catalog) {
      this.catalog.forEach(({zh,en},i) => { this.pick.children[i].label = this.phrase(zh,en); });
    }
    this.asm.textContent = `#${data.inst} ${data.record.asm || "(no code)"}`;
    let timing=data.timing;
    if(data.replayFootprint) {
      const range=`T${this.trace.displayCycle(data.start)}–T${this.trace.displayCycle(data.end)}`;
      timing=this.phrase(`${range} · 相隔 ${data.end-data.start} 拍 · ${data.total} 个采样点`,
        this.trace.meta.absCycles ? `${range} · ${data.end-data.start} elapsed clocks · ${data.total} samples` : data.timing);
    }
    this.meta.innerHTML = `${this.catalog ? this.phrase("指令库","ISA library")+" · " : ""}${esc(timing ?? (span+" · "+data.total+" cycles"))}${data.unit ? ` · <b>${esc(data.unit.toUpperCase())}</b>` : ""}`;
    this.meta.title = `PC ${data.record.pc} · ${timing ?? span}`;
    this.phase.textContent = `${this.cycleLabel(cycle.index)} · ${this.t(cycle.phase.text)}`;
    this.phase.className = `rp-phase kind-${cycle.phase.kind}`;
    this.counter.textContent = data.replayFootprint
      ? this.cycleLabel(cycle.index)+" · "+this.actionLabel(this.stepIndex,cycle.steps.length)+" · T"+this.trace.displayCycle(cycle.cycle)
      : this.phrase(`第 ${cycle.index}/${data.total} 拍 · 步骤 ${Math.min(this.stepIndex+1,cycle.steps.length)}/${cycle.steps.length} · T${this.trace.displayCycle(cycle.cycle)}`,`Cycle ${cycle.index} / ${data.total} · C${this.stepIndex} / ${cycle.steps.length} · cycle ${this.trace.displayCycle(cycle.cycle)}`);
    this.playBtn.textContent = this.playing ? "❚❚ Pause" : "▶ Play";
    this.playBtn.classList.toggle("on", !!this.playing);
    if (scroll) this.renderCycleRail();
    const tab = this.markCycleTab();
    if (tab) {
      const left = tab.getBoundingClientRect().left - this.cycles.getBoundingClientRect().left;
      if (left < 0 || left + tab.offsetWidth > this.cycles.clientWidth)
        this.cycles.scrollLeft += left - (this.cycles.clientWidth - tab.offsetWidth) / 2;
    }
    this.renderStepRail();
    this.renderDetail();
    this.setScrubEnabled(!!(cycle.steps[this.stepIndex]?.animatable));
    if (!this.playing && !this.progress.disabled) this.showProgress(0);
    this.root.querySelector("#rpStepPrev").disabled = this.cycleIndex === 0 && this.stepIndex === 0;
    this.root.querySelector("#rpStepNext").disabled = this.atEnd();
    this.root.querySelector("#rpPrev").disabled = this.cycleIndex === 0;
    this.root.querySelector("#rpNext").disabled = this.cycleIndex >= data.cycles.length - 1;
    if (scroll && this.root.closest(".mc")) {
      // Keep horizontal playback navigation inside its rail. Scrolling an ancestor
      // can place the selected cycle under the sticky replay header.
      const step = this.steps.querySelector(".on");
      if (step) {
        const left=step.getBoundingClientRect().left-this.steps.getBoundingClientRect().left;
        if (left<0 || left+step.offsetWidth>this.steps.clientWidth)
          this.steps.scrollLeft += left-(this.steps.clientWidth-step.offsetWidth)/2;
      }
    } else if (scroll) {
      this.cycles.querySelector(".on")?.scrollIntoView({ block: "nearest", inline: "center" });
      this.steps.querySelector(".on")?.scrollIntoView({ block: "nearest", inline: "center" });
    }
  }

  /** Human-readable summary used by the tests and by the console. */
  summary() {
    if (!this.inst) return null;
    const cycle = this.inst.cycles[this.cycleIndex];
    const step = cycle.steps[this.stepIndex] || null;
    return {
      inst: this.inst.inst, cycle: cycle.cycle, cycleIndex: this.cycleIndex,
      total: this.inst.total, stepIndex: this.stepIndex, steps: cycle.steps.length,
      phase: cycle.phase.text, label: step?.label || null, kind: step?.kind || null,
      values: step?.values?.map(item => item.label) || [],
      linkId: step?.linkId || null,
    };
  }
}

export { KIND_CLASS, SHORT_TEXT };
