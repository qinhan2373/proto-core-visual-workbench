// Left-hand instruction list: every instruction that reached dispatch, with
// its state at the current cycle.  Independent of the timeline's rows.

import { status } from "./phase.js?v=5e832a8284d1e9ce";

function esc(s) { return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;"); }

export class InstList {
  constructor(root, callbacks) {
    this.root = root;
    this.cb = callbacks;       // onJump(cycle, id), onReplay(id)
    this.trace = null;
    this.execution = null;
    this.cycle = 0;
    this.selected = null;
    this.follow = true;
    this.rows = [];
    root.addEventListener("wheel", () => { this.follow = false; }, { passive: true });
    new ResizeObserver(() => this.alignHeader()).observe(root);
    if (callbacks.replayOnDoubleClick || root.closest(".mc")) root.addEventListener("dblclick", ev => {
      const row = ev.target.closest(".irow");
      if (row && !ev.target.closest("[data-replay]")) this.cb.onReplay?.(+row.dataset.id);
    });
    root.addEventListener("click", ev => {
      const replay = ev.target.closest("[data-replay]");
      if (replay) {
        ev.stopPropagation();
        this.cb.onReplay?.(+replay.dataset.replay);
        return;
      }
      const row = ev.target.closest(".irow");
      if (!row) return;
      const r = this.records.get(+row.dataset.id);
      this.follow = true;
      this.cb.onJump(this.startCycle(r) ?? r.sampleStart ?? r.head, r.id);
    });
  }

  startCycle(record) { return this.cb.startCycle ? this.cb.startCycle(record) : record.dispatch; }

  setExecution(execution) { this.execution = execution; this.setCycle(this.cycle); }

  setReplayInst(id) { this.replayInst = id ?? null; if (this.trace) this.setCycle(this.cycle); }

  setTrace(trace) {
    this.trace = trace;
    this.records = new Map(trace.instructions.map(record => [record.id, record]));
    this.follow = true;
    const waits=this.cb.waitCounts;
    const maxLatency=waits ? trace.instructions.reduce((max,r)=>Math.max(max,(r.complete ?? r.fetch)-r.fetch),1) : 1;
    this.root.innerHTML = trace.instructions.map(r => {
      const start = this.startCycle(r);
      const lat = r.complete != null && start != null ? r.complete - start : null;
      const busWaits=waits?.(r);
      const waitTitle=busWaits ? "I-Bus: "+busWaits.ibus+" · D-Bus: "+busWaits.dbus : this.cb.stallLabel || "cycles stalled at dispatch";
      const durationStyle=busWaits && lat!==null ? ' style="--span:'+100*lat/maxLatency+'%"' : "";
      const dispTitle = start == null ? (trace.meta.socScene ? "—" : "never dispatched (wrong path, killed by a redirect)") : `${this.cb.startLabel || "dispatched"} in cycle ${(this.trace.meta.absCycles?.[start] ?? start)}`;
      return `<div class="irow ic-${r.colour ?? "none"}" data-id="${r.id}">
        <span class="iid">${r.id}</span>
        <span class="ipc">${r.pc.slice(-4)}</span>
        <span class="iasm" title="${esc(r.pc)}  ${esc(r.asm || "")}">${esc(r.asm || "(no code)")}</span>
        <span class="iunit u-${r.unit || "none"}">${r.unit || ""}</span>
        <span class="inum idisp" title="${dispTitle}">${trace.meta.absCycles?.[start] ?? start ?? "–"}</span>
        <span class="inum iex"${durationStyle} title="cycles from ${this.cb.startLabel || "dispatch"} to completion">${lat !== null ? "+" + lat : ""}</span>
        <span class="inum ist" title="${waitTitle}">${busWaits ? r.stalls.length : r.stalls.length ? "s" + r.stalls.length : ""}</span>
        <span class="istat"></span>${this.cb.onReplay ? `<button class="iplay" data-replay="${r.id}" title="Replay this instruction only">▶</button>` : ""}</div>`;
    }).join("");
    this.rows = [...this.root.querySelectorAll(".irow")];
    this.statusCells = this.rows.map(row => row.querySelector(".istat"));
    this.headerDirty = true;
    this.setCycle(this.cycle);
  }

  // The body scrolls (scrollbar hidden by CSS) and the header does not: if a
  // scrollbar ever does take space, pad the header by its width so both use
  // the same column grid.
  alignHeader() {
    if (this.root.closest(".app.inst-collapsed") || this.root.offsetParent === null) {
      this.headerDirty = true;
      return;
    }
    const head = this.root.previousElementSibling;
    if (!head) return;
    const sb = this.root.offsetWidth - this.root.clientWidth;
    head.style.paddingRight = (8 + sb) + "px";
    this.headerDirty = false;
  }

  setCycle(k, reveal = true) {
    this.cycle = k;
    if (!this.trace) return;
    let firstLive = null, lastLive = null;
    this.trace.instructions.forEach((r, i) => {
      const row = this.rows[i];
      const st = status(r, k);
      const actions = this.execution?.actionsFor(r.id, k) || [];
      if (actions.length) {
        // The action label is richer than the phase label ("执行 DVU",
        // "写回 x15", "停顿 score_hazard") and comes from the same data the
        // timeline cell paints.
        st.text = actions[0].label + (actions.length > 1 ? ` +${actions.length - 1}` : "");
        st.cls = actions[0].kind === "stall" ? "warn" : "live";
      }
      if (this.execution?.listStatus) {
        const display=this.execution.listStatus(r,k,actions);
        if (display) Object.assign(st,display);
      }
      const classes = `irow ic-${r.colour ?? "none"} ${st.cls}` +
        (this.selected === r.id ? " selected" : "") +
        (this.replayInst === r.id ? " replaying" : "");
      if (row.className !== classes) row.className = classes;
      const s = this.statusCells[i];
      if (this.execution?.listStatus) s.title=actions.map(a=>a.label).join(" · ") || st.text;
      if (s.textContent !== st.text) s.textContent = st.text;
      if (s._statusColour !== st.colour) {
        s.style.color = st.colour || "";
        s._statusColour = st.colour;
      }
      if (st.cls === "live") { if (firstLive === null) firstLive = i; lastLive = i; }
    });
    if (!reveal || this.root.closest(".app.inst-collapsed")) return;
    if (this.headerDirty) this.alignHeader();
    if (!this.headerDirty && this.follow && firstLive !== null) {
      const top = this.rows[firstLive].offsetTop, bottom = this.rows[lastLive].offsetTop + this.rows[lastLive].offsetHeight;
      const view = this.root;
      if (top < view.scrollTop + 24 || bottom > view.scrollTop + view.clientHeight - 24)
        view.scrollTop = Math.max(0, top - view.clientHeight * 0.35);
    }
  }

  setSelected(id) {
    this.selected = id;
    this.rows.forEach(row => row.classList.toggle("selected", Number(row.dataset.id) === id));
    if (id !== null && this.rows[id]) this.rows[id].scrollIntoView({ block: "nearest" });
  }
}
