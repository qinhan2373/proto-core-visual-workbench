import { ReplayPanel } from "./replay-panel.js?v=5e832a8284d1e9ce";
import { InstList } from "./instlist.js?v=5e832a8284d1e9ce";
import { Timeline } from "./timeline.js?v=5e832a8284d1e9ce";
import { ProgramDetail } from "./program-detail.js?v=pd-visible-row-1";
import { palette } from "./phase.js?v=5e832a8284d1e9ce";

const $ = (id) => document.getElementById(id);
export class ProgramControls {
  constructor(architecture, revision, onCycle, onFocus, notice, replayView) {
    this.architecture = architecture;
    this.revision = revision;
    this.onCycle = onCycle;
    this.notice = notice;
    this.k = 0;
    this.ticket = 0;
    this.replayRequest = 0;
    this.app = document.querySelector(".app");
    this.replay = new ReplayPanel($("replayPanel"), {
      panelText: architecture.panelText, phrase: architecture.phrase,
      numberedActions: architecture.compactReader,
      onOpen: data => {
        this.stop();
        if (!this.previousPanels) {
          this.previousPanels = ["inst", "timeline"].map(name => this.app.classList.contains(name+"-collapsed"));
          this.fold("inst", true);
          this.fold("timeline", false);
          this.app.classList.add("single-mode");
          replayView.setMode(true);
          if (this.returnToProgram) replayView.showView(architecture.replayLibraryView);
        }
        if (!this.returnToProgram) this.list.setReplayInst(data.inst);
        this.setReplayButtons(true);
      },
      onStep: (step, cycle) => {
        this.replayStep = step;
        if (replayView.flow) {
          replayView.flow.lastCycle = null;
          replayView.flow.invalidate();
        }
        this.seek(cycle.cycle, true);
      },
      onClose: () => {
        this.replayStep = null;
        const previousView = this.restoreProgramSource();
        this.list.setReplayInst(null);
        this.app.classList.remove("single-mode");
        this.collapseReplay(false);
        const [inst, timeline] = this.previousPanels;
        this.previousPanels = null;
        this.fold("inst", inst);
        this.fold("timeline", timeline);
        this.setReplayButtons(false);
        if (previousView) replayView.showView(previousView);
        replayView.setMode(false);
        replayView.flow?.invalidate();
        this.seek(this.k);
      },
      onCollapse: () => this.collapseReplay(!this.app.classList.contains("replay-collapsed")),
      onScrub: progress => {
        this.replay.pause();
        replayView.flow?.setProgress(progress);
      },
      onPlay: duration => {
        this.setPlaybackCadence(this.replay.speed);
        return replayView.flow?.playCurrentStep?.(duration);
      },
      onPause: () => {
        this.setPlaybackCadence(0);
        const flow = replayView.flow;
        if (flow?.sweeps.length && flow.replayProgress) flow.setProgress(flow.replayProgress());
      },
      stepDelay: () => this.replay.stepMs()
    });
    this.replay.root.querySelector(".rp-foot").textContent = "T is the RTL cycle. Actions in the same cycle share one clock edge. The last sample shows the observed writeback or trap state when available.";
    if (replayView.flow) replayView.flow.onProgress = p => { if (this.replayStep?.animatable) this.replay.showProgress(p); };
    this.getReplayView = replayView.getView;
    this.loadReplayDesign = replayView.loadDesign;
    this.replayLinks = replayView.links;
    $("replayBtn").onclick = () => this.replay.isOpen() ? this.replay.close() : this.openTopReplay();
    $("execModeBtn").onclick = () => { this.replayRequest++; if (this.replay.isOpen()) this.replay.close(); };
    const centeredTimeline = architecture.id === "multi-cycle" || architecture.compactReader;
    const followSelectedInstruction = architecture.compactReader && architecture.id !== "multi-cycle";
    const selectRow = id => {
      if (followSelectedInstruction) this.detail.clearPicked();
      this.list.setSelected(id);
      this.matrix.setSelected(id);
      this.detail.setSelected(id);
    };
    const jump = (k, id, options) => {
      this.stop();
      // The other architectures select a row after revealing their original cycle.
      if (!centeredTimeline) this.seek(k);
      selectRow(id);
      if (centeredTimeline) this.seek(k, false, options);
    };
    const pick = (id, k, step = 0, options) => {
      if (this.replay.isOpen()) this.replay.close();
      jump(k, id, options);
      const detailAction = options?.followTimeline===false && this.detail.stepAt(id,k,step)?.focusAction;
      const a = detailAction || this.program.actionsFor(id, k)[step];
      if (a) onFocus(a, this.rowsById.get(id), k);
      this.matrix.setSelectedAction(id, k);
      this.detail.setPicked(id, k, step);
    };
    this.pickAction = pick;
    const cb = {
      panelText: architecture.panelText, phrase: architecture.phrase,
      instructionAt: centeredTimeline ? (k, selected) => {
        const active = this.program?.frames[k]?.instructions ?? [];
        return active.includes(selected) ? selected : active[0] ?? selected ?? this.program?.rows[0]?.id;
      } : undefined,
      onCycle: (k) => {
        this.stop();
        if (followSelectedInstruction) selectRow(null);
        this.seek(k);
      },
      onInstruction: id => {
        const row = this.rowsById.get(id);
        const cycle = centeredTimeline && this.program.actionsFor(id, this.k).length
          ? this.k : row.fetch ?? row.steps?.[0]?.cycle;
        if (cycle != null) jump(cycle, id);
      },
      onReplay: centeredTimeline ? id => this.openReplay(id) : null,
      onAction: pick
    };
    this.matrix = new Timeline($("timeline"), cb);
    this.detail = new ProgramDetail($("programDetail"), {
      ...cb, followSelectedInstruction, isVisible: () => this.detailVisible(), onZoom: f => this.zoom(f),
      onAction: (id, k, step) => pick(id, k, step, {followTimeline: false})
    });
    $("timeline").addEventListener("wheel", () => this.syncZoom(), { passive: true });
    this.syncZoom();
    this.list = new InstList($("instList"), {
      onJump: (k, id) => {
        this.showTimeline();
        pick(id, k);
      },
      onReplay: id => this.openReplay(id),
      startCycle: row => row.fetch,
      replayOnDoubleClick: architecture.compactReader,
      startLabel: "fetch",
      waitCounts: architecture.id==="multi-cycle" ? row=>{
        const counts={ibus:0,dbus:0};
        for(const k of row.stalls) counts[this.program.cycleKind(k)]++;
        return counts;
      } : null,
      stallLabel: architecture.waitLabel ?? "Wait cycles"
    });
    for (const [id, delta] of [
      ["prevBtn", -1],
      ["nextBtn", 1]
    ])
      $(id).onclick = () => {
        this.stop();
        this.seek(this.k + delta);
      };
    let sliderRaf = 0, pendingCycle = null;
    const flushSlider = () => {
      sliderRaf = 0;
      const target = pendingCycle;
      pendingCycle = null;
      if (target == null) return;
      this.scrubbing = true;
      try { this.seek(target); }
      finally { this.scrubbing = false; }
    };
    $("cycleSlider").addEventListener("pointerdown", () => this.stop());
    $("cycleSlider").oninput = (e) => {
      if (this.timer) this.stop();
      pendingCycle = +e.target.value;
      if (typeof requestAnimationFrame === "function") {
        if (!sliderRaf) sliderRaf = requestAnimationFrame(flushSlider);
      } else flushSlider();
    };
    $("cycleSlider").onchange = (e) => {
      if (sliderRaf && typeof cancelAnimationFrame === "function") { cancelAnimationFrame(sliderRaf); sliderRaf = 0; }
      const target = pendingCycle ?? +e.target.value;
      pendingCycle = null;
      this.seek(target);
    };
    $("playBtn").onclick = () => this.toggle();
    $("speedSelect").onchange = () => {
      if (this.timer) {
        this.stop();
        this.toggle();
      }
    };
    $("traceSelect").replaceChildren(...architecture.traces.map(trace => new Option(trace.label, trace.id)));
    $("traceSelect").onchange = (e) => this.load(e.target.value);
    $("traceFile").onchange = (e) => {
      if (e.target.files[0]) this.load("file", e.target.files[0]);
      e.target.value = "";
    };
    $("tlZoomIn").onclick = () => this.zoom(1.25);
    $("tlZoomOut").onclick = () => this.zoom(0.8);
    $("programViewToggle").onclick = () => {
      const on = document.querySelector(".timeline-wrap").classList.toggle("program-detail-on");
      $("timeline").parentElement.classList.toggle("detail-on", on);
      $("detailLegend").hidden = !on;
      const label = on ? "Compact" : "Detail";
      $("programViewToggle").textContent = architecture.panelText?.(label) ?? label;
      $("programViewToggle").setAttribute("aria-pressed", on);
      this.matrix.resize();
      if (on && this.detailVisible()) {
        this.detail.ensureRendered();
        if (this.detail.follow) this.detail.revealCycle(this.k);
      }
      if (!on) this.matrix.setCycle(this.k);
    };
    if (centeredTimeline) $("programViewToggle").click();
    const fold = this.fold = (name, force) => {
      const cls = name + "-collapsed";
      const closed = force === undefined ? this.app.classList.toggle(cls) : this.app.classList.toggle(cls, force);
      if (name === "inst") {
        $("instToggle").textContent = closed ? "Instructions ›" : "‹ Instructions";
        $("instToggle").title = closed ? "Show instructions" : "Hide instructions";
        $("instToggle").setAttribute("aria-expanded", String(!closed));
        if (!closed) this.list.setCycle(this.k);
      }
      else {
        $("timelineToggle").textContent = closed ? "⌃" : "⌄";
        $("cycleViewBtn").setAttribute("aria-pressed", String(!closed));
        if (!closed && this.detailVisible()) {
          this.detail.ensureRendered();
          if (this.detail.follow) this.detail.revealCycle(this.k);
        }
        if (!closed && !this.detailVisible()) this.matrix.setCycle(this.k);
      }
      this.matrix.resize();
    };
    this.showTimeline = () => {
      if (this.replay.isOpen()) this.replay.close();
      fold("timeline", false);
    };
    fold("inst", true);
    fold("timeline", true);
    for (const [id, prop] of [
      ["splitter", "--split"],
      ["hsplitter", "--vsplit"]
    ]) {
      const handle = $(id);
      handle.onpointerdown = (e) => {
        handle.setPointerCapture(e.pointerId);
        handle.onpointermove = (ev) => {
          const r = this.app.querySelector(".right").getBoundingClientRect();
          if (prop === "--vsplit" && this.replay.isOpen()) {
            this.collapseReplay(false);
            const height = Math.max(180, r.bottom-ev.clientY);
            this.app.style.setProperty("--replay-height", centeredTimeline ? `min(${height}px, 50%)` : height+"px");
            return;
          }
          const pct = prop === "--split" ? ev.clientX / window.innerWidth : (ev.clientY - r.top) / r.height;
          this.app.style.setProperty(prop, Math.min(prop === "--split" ? 50 : 86, Math.max(12, pct * 100)) + "%");
        };
      };
      handle.onlostpointercapture = () => {
        handle.onpointermove = null;
      };
    }
    architecture.bindPanelLanguage?.(this);
  }
  setReplayButtons(on) {
    for (const [id, pressed] of [["replayBtn", on], ["execModeBtn", !on]]) {
      $(id).classList.toggle("on", pressed);
      $(id).setAttribute("aria-pressed", String(pressed));
    }
  }
  collapseReplay(collapsed) {
    this.app.classList.toggle("replay-collapsed", collapsed);
    $("rpCollapse").setAttribute("aria-expanded", String(!collapsed));
    $("rpCollapse").textContent = collapsed ? "⌃" : "⌄";
    const label = collapsed ? "Expand replay panel" : "Collapse replay panel";
    $("rpCollapse").title = this.architecture.panelText?.(label) ?? label;
  }
  bindReplaySource(program, engine, catalog) {
    this.program = program;
    this.rowsById = new Map(program.rows.map(row => [row.id,row]));
    this.replay.setTrace(program.trace, program, engine, catalog);
    $("cycleSlider").max = program.frames.length - 1;
  }

  restoreProgramSource() {
    if (!this.returnToProgram) return;
    const {program,engine,k,view} = this.returnToProgram;
    this.returnToProgram = null;
    this.bindReplaySource(program,engine);
    this.k = k;
    return view;
  }

  async openTopReplay(id) {
    const url = this.architecture.replayLibrary;
    if (!url || this.source === "file" || this.program?.trace.meta.socScene) return this.openReplay(id);
    if (!this.program) return;
    const request = ++this.replayRequest;
    this.stop();
    try {
      if (!this.library) {
        const [{createReplayLibrary}, response] = await Promise.all([import("./isa-replay-library.js"), fetch(url)]);
        if (!response.ok) throw Error("HTTP " + response.status);
        const raw = await response.json();
        if (request !== this.replayRequest) return;
        this.library = createReplayLibrary(raw,this.architecture,this.revision,this.replayLinks);
      }
      await this.loadReplayDesign?.(this.architecture.replayLibraryView);
      if (request !== this.replayRequest) return;
      const {program,engine,catalog} = this.library;
      const entries = catalog.flatMap(group => group.entries);
      const target = entries.find(item => item.id === id || item.mnemonic === id) ?? entries[0];
      this.returnToProgram = {program:this.program,engine:this.replay.engine,k:this.k,view:this.getReplayView()};
      this.bindReplaySource(program,engine,catalog);
      const opened = this.replay.open(target.id);
      if (!opened) throw Error("Missing replay: "+target.mnemonic);
      return opened;
    } catch (error) {
      if (this.returnToProgram) {
        if (this.replay.isOpen()) this.replay.close();
        else this.restoreProgramSource();
      }
      this.notice(this.architecture.phrase("指令库加载失败","Instruction library unavailable")+" · "+error.message);
    }
  }

  openReplay(id) {
    this.replayRequest++;
    if (!this.program?.rows.length) return;
    const picked = this.rowsById.get(this.list.selected);
    const selected = picked && this.k >= picked.fetch && this.k <= (picked.complete ?? picked.killed ?? picked.steps?.at(-1)?.cycle ?? this.program.frames.length - 1);
    const candidates = this.program.frames[this.k].instructions;
    const target = id ?? (selected ? picked.id : candidates[0]) ??
      this.program.rows.findLast(row => row.fetch <= this.k)?.id ?? this.program.rows[0].id;
    const opened = this.replay.open(target);
    if (opened && id == null && !selected && candidates.length > 1)
      this.replay.pick.focus({preventScroll: true});
    return opened;
  }
  updateTraceNote() {
    const {trace}=this.program;
    const phrase=this.architecture.phrase ?? ((zh)=>zh);
    const labels={
      "tohost-pass":["tohost 报告通过","tohost reported a pass"],
      "tohost-fail":["tohost 报告失败","tohost reported a failure"],
      "halted":["CPU 已停机","CPU halted"],
      "cycle-limit":["已达到采集上限，显示截至此拍的运行结果","Capture limit reached"]
    };
    const result=labels[trace.meta.stop_reason];
    const traceDescription=this.architecture.describeTrace?.(trace,this.source);
    if (traceDescription) {
      $("sessionMenu").querySelector(".popover-note").textContent=traceDescription;
      return;
    }
    $("sessionMenu").querySelector(".popover-note").textContent=result
      ? trace.cycles+phrase(" 拍 · "," cycles · ")+phrase(...result) : this.architecture.traceNote;
  }
  traceOption() {
    return this.source==="soc" ? this.program.trace.meta.socScene : this.source;
  }
  async load(name, file, prefetched) {
    this.replayRequest++;
    const request = ++this.ticket;
    this.stop();
    this.replay.pause();
    try {
      let json;
      if (file) json = JSON.parse(await file.text());
      else if (prefetched) json = await prefetched;
      else {
        const trace = this.architecture.traces.find(trace => trace.id === name);
        if (trace.data) json = trace.data;
        else {
          const response = await fetch(trace.url);
          if (!response.ok) throw Error("HTTP " + response.status);
          json = await response.json();
        }
      }
      const program = this.architecture.createProgram(json, this.revision, this.replayLinks);
      if (request !== this.ticket) return;
      const replay = this.architecture.createReplay(program, this.replayLinks);
      if (this.replay.isOpen()) this.replay.close();
      this.bindReplaySource(program,replay);
      this.list.setSelected(null);
      $("replayBtn").disabled = !program.rows.length;
      this.source = name;
      this.importedFile = file;
      const select = $("traceSelect");
      select.querySelector('[value="file"]')?.remove();
      if (file) select.add(new Option(file.name, "file"));
      select.value = this.traceOption();
      $("sessionSummary").textContent = file?.name ?? name;
      this.updateTraceNote();
      $("instCount").textContent = program.rows.length;
      this.list.setTrace(program.trace);
      this.list.setExecution(program);
      this.matrix.setTrace(program.trace);
      this.matrix.setExecution(program);
      this.detail.setTrace(program.trace, program);
      this.seek(this.architecture.initialCycles?.[name] ?? 0);
    } catch (e) {
      if (request === this.ticket) {
        if(!file)$("traceSelect").value = this.traceOption() ?? "";
        this.notice("轨迹加载失败 · " + e.message);
        if (prefetched) throw e;
      }
    }
  }
  readingAction(k, trackedId) {
    const frame = this.program.frames[k];
    const tracked = this.detail.stepAt(trackedId, k, 0);
    if (tracked) return {action:tracked.focusAction ?? tracked, row:this.rowsById.get(trackedId)};
    // Use the recorded action priority for concurrent instructions. Before a
    // fetch is accepted the only card can be its trace-derived bus wait.
    const primary = frame.actions.reduce((best, a) =>
      !best || a.priority > best.priority ? a : best, null);
    const id = primary?.inst ?? primary?.instruction ?? this.detail.chains(k)[0]?.inst;
    const step = this.detail.stepAt(id, k, 0);
    return {action:step?.focusAction ?? step ?? primary ?? {label:frame.gate?.label ?? frame.name},
      row:this.rowsById.get(id)};
  }

  syncZoom() {
    this.detail.setZoom(this.matrix.zoom);
    $("tlZoom").textContent = this.matrix.zoom.toFixed(2) + "×";
  }
  zoom(f) {
    this.matrix.setZoom(this.matrix.zoom * f);
    this.syncZoom();
  }
  detailVisible() {
    return !this.replay.isOpen() && !this.app.classList.contains("timeline-collapsed") &&
      $("programViewToggle").getAttribute("aria-pressed") === "true";
  }
  seek(k, fromReplay = false, {followTimeline = true} = {}) {
    if (!this.program) return;
    if (this.replay.isOpen() && !fromReplay) {
      this.replay.pause();
      this.replay.select(k - this.replay.inst.start, 0);
      return;
    }
    this.k = Math.max(0, Math.min(this.program.frames.length - 1, k));
    const frame = this.program.frames[this.k];
    $("cycleSlider").value = this.k;
    $("cycleLabel").textContent = "cycle " + this.k + " / " + (this.program.frames.length - 1);
    $("canvasCycle").textContent = "cycle " + this.k;
    $("canvasLoad").textContent = this.architecture.id + " · " + (frame.stageLabel ? this.architecture.panelText?.(frame.stageLabel) ?? frame.stageLabel : frame.name);
    if (!fromReplay) {
      if (this.architecture.id === "multi-cycle" || this.architecture.compactReader) {
        this.detail.follow = followTimeline;
        this.matrix.follow = followTimeline;
      }
      this.list.setCycle(this.k, !this.app.classList.contains("inst-collapsed"));
      const detail = this.detailVisible();
      this.matrix.setCycle(this.k, !detail && !this.app.classList.contains("timeline-collapsed"));
      this.detail.setCycle(this.k, detail);
    }
    this.onCycle(frame, this.k);
  }
  setPlaybackCadence(speed) {
    if (this.architecture.id==="multi-cycle") this.app.classList.toggle("mc-fast-playback",speed>=4);
  }
  stop() {
    this.setPlaybackCadence(0);
    clearTimeout(this.timer);
    this.timer = null;
    $("playBtn").textContent = "▶";
    $("playBtn").classList.remove("on");
    document.querySelector(".live-state").classList.remove("is-playing");
    document.querySelector(".live-state span").textContent = this.program ? "TRACE READY" : "LOADING";
  }
  toggle() {
    if (this.timer) {
      this.stop();
      return;
    }
    if (!this.program) return;
    if (this.program.frames.length===1 && this.program.trace.meta.socScene) return;
    if (this.k === this.program.frames.length - 1) this.seek(0);
    $("playBtn").classList.add("on");
    $("playBtn").textContent = "⏸";
    document.querySelector(".live-state").classList.add("is-playing");
    document.querySelector(".live-state span").textContent = "PLAYING";
    const speed=Number($("speedSelect").value);
    this.setPlaybackCadence(speed);
    const delay = 450 / speed;
    // Give each rendered cycle its full dwell. A fixed interval counts the
    // synchronous graph update against the next cycle's time on screen.
    const advance = () => {
      this.seek(this.k + 1);
      if (this.k >= this.program.frames.length - 1) this.stop();
      else if (this.timer) this.timer = setTimeout(advance, delay);
    };
    this.timer = setTimeout(advance, delay);
  }
  redraw() {
    palette(true);
    this.matrix.draw();
  }
}
