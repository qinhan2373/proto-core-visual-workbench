// Instruction-by-cycle execution matrix.
//
// Rows are instructions, columns are RTL cycles. Every cell paints the real
// actions recorded for that instruction in that cycle — fetch, dispatch,
// stall, unit execution, scoreboard mark/clear, writeback, complete, trap,
// redirect, kill — not a single IF/ID/EX stage label. The detail panel and the
// canvas consume the same `Execution` action list.

import { palette } from "./phase.js?v=5e832a8284d1e9ce";

const GUTTER = 96;
const HEAD = 28;
const BASE_COL = 12;
const BASE_ROW = 21;
const MIN_ZOOM = 0.8;
const MAX_ZOOM = 3.2;

const KIND_TINT = {
  fetch: "ifu", "fetch-return": "ifu", "fetch-drop": "accent",
  "ifu-hold": "muted", "ifu-skid": "muted", "dispatch-wait": "head",
  stall: "warn", dispatch: "ok", exec: "unit", decode: "head", memory: "bus", divide: "unit", "score-mark": "bus",
  "score-clear": "bus", wb: "ok", complete: "ok", trap: "accent",
  redirect: "bus", kill: "accent", undef: "accent", halt: "accent",
};

export class Timeline {
  constructor(canvas, callbacks) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.cb = callbacks;
    this.trace = null;
    this.execution = null;
    this.cycle = 0;
    this.zoom = 1.25;
    this.x0 = 0;
    this.y0 = 0;
    this.follow = true;
    this.hover = null;
    this.selectedId = null;
    this.selectedAction = null;
    this.highlightModules = new Set();
    this.tooltip = document.getElementById("tooltip");
    canvas.addEventListener("wheel", event => this.onWheel(event), { passive: false });
    canvas.addEventListener("click", event => this.onClick(event));
    if (callbacks.onReplay) canvas.addEventListener("dblclick", event => {
      if (!this.trace) return;
      const cell = this.cellAt(event);
      if (cell.row != null && (cell.x < GUTTER || this.actionsAt(cell.row,cell.col).length))
        callbacks.onReplay(this.rows[cell.row].id);
    });
    canvas.addEventListener("pointermove", event => this.onMove(event));
    canvas.addEventListener("pointerleave", () => { this.hover = null; this.tooltip.hidden = true; this.draw(); });
    new ResizeObserver(([entry]) => {
      if (entry.contentRect.width && entry.contentRect.height && this.isVisible()) this.resize();
    }).observe(canvas.parentElement);
  }

  get COL() { return Math.round(BASE_COL * this.zoom); }
  get ROW() { return Math.round(BASE_ROW * Math.min(1.5, this.zoom)); }

  setTrace(trace) {
    this.trace = trace;
    this.rows = trace.instructions;
    if (this.cb.instructionAt) {
      this.selectedId = null;
      this.selectedAction = null;
    }
    this.execution = null;
    this.x0 = 0;
    this.y0 = 0;
    this.draw();
  }

  setExecution(execution) {
    this.execution = execution;
    this.draw();
  }

  setCycle(k, visible = true) {
    this.cycle = k;
    if (!visible) return;
    if (this.follow) this.ensureVisible(k);
    this.draw();
  }

  setSelected(id) {
    this.selectedId = id;
    if (!this.cb.instructionAt && id != null && this.rows?.[id]) this.revealRow(id);
    this.draw();
  }

  setSelectedAction(inst, cycle) {
    this.selectedAction = inst === null ? null : { inst, cycle };
    if (this.selectedAction) {
      this.selectedId = inst;
      this.cycle = cycle;
      if (!this.cb.instructionAt) {
        this.follow = true;
        this.ensureVisible(cycle);
        this.revealRow(inst);
      }
    }
    this.draw();
  }

  setHighlightModules(ids) {
    this.highlightModules = new Set((ids || []).filter(Boolean));
    this.draw();
  }

  revealRow(index) {
    const rows = this.visibleRows();
    if (index < this.y0 || index >= this.y0 + rows)
      this.y0 = Math.max(0, Math.min(index - Math.floor(rows * 0.4), Math.max(0, this.rows.length - rows)));
  }

  ensureVisible(k, instId = this.selectedId) {
    const cols = this.visibleCols();
    const rows = this.visibleRows();
    if (this.cb.instructionAt) {
      if (!this.trace) return;
      const id = this.cb.instructionAt(k, instId);
      const index = this.rows.findIndex(row => row.id === id);
      this.x0 = Math.max(0, Math.min(Math.round(k - cols / 2), this.trace.cycles - cols));
      if (index >= 0)
        this.y0 = Math.max(0, Math.min(Math.round(index - rows / 2), this.rows.length - rows));
      return;
    }
    if (k < this.x0 + 2 || k > this.x0 + cols - 3) this.x0 = Math.max(0, k - Math.floor(cols * 0.6));
    const selected = this.selectedId;
    if (selected !== null && selected !== undefined && (selected < this.y0 || selected >= this.y0 + rows))
      this.y0 = Math.max(0, selected - Math.floor(rows * 0.4));
  }

  visibleCols() { return Math.max(1, Math.floor((this.canvas.width / devicePixelRatio - GUTTER) / this.COL)); }
  visibleRows() { return Math.max(1, Math.floor((this.canvas.height / devicePixelRatio - HEAD) / this.ROW)); }

  isVisible() {
    return !this.canvas.closest(".timeline-collapsed, .detail-on, .replay-on");
  }

  resize() {
    const host = this.canvas.parentElement;
    if (!host || !this.isVisible() || host.offsetParent === null) return;
    const rect = host.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    this.canvas.width = Math.max(1, rect.width * devicePixelRatio);
    this.canvas.height = Math.max(1, rect.height * devicePixelRatio);
    this.canvas.style.width = rect.width + "px";
    this.canvas.style.height = rect.height + "px";
    if (this.follow && this.trace) this.ensureVisible(this.cycle);
    this.draw();
  }

  setZoom(next, anchor = null) {
    const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, next));
    if (Math.abs(zoom - this.zoom) < 1e-3) return;
    // Without a mouse anchor, keep the *current cycle* in view: a zoom button
    // that jumps to cycle 50 while the user is inspecting cycle 12 is useless.
    const centre = anchor ?? this.cycle ?? this.x0 + this.visibleCols() / 2;
    this.zoom = zoom;
    const nextCols = this.visibleCols();
    this.x0 = Math.max(0, Math.round(centre - nextCols * 0.45));
    if (this.selectedId !== null && this.selectedId !== undefined) this.revealRow(this.selectedId);
    this.follow = false;
    this.draw();
  }

  onWheel(event) {
    event.preventDefault();
    if (event.ctrlKey || event.metaKey) {
      const rect = this.canvas.getBoundingClientRect();
      const inGrid = event.clientX - rect.left > GUTTER;
      const anchor = inGrid ? this.x0 + Math.floor((event.clientX - rect.left - GUTTER) / this.COL) : null;
      this.setZoom(this.zoom * (event.deltaY < 0 ? 1.15 : 1 / 1.15), anchor);
      return;
    }
    if (event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)) {
      const delta = event.shiftKey ? event.deltaY : event.deltaX;
      this.x0 = Math.max(0, Math.min(Math.max(0, this.trace.cycles - 1), this.x0 + Math.sign(delta) * 4));
    } else {
      this.y0 = Math.max(0, Math.min(Math.max(0, this.rows.length - 2), this.y0 + Math.sign(event.deltaY) * 3));
    }
    this.follow = false;
    this.draw();
  }

  cellAt(event) {
    const rect = this.canvas.getBoundingClientRect();
    const x = event.clientX - rect.left, y = event.clientY - rect.top;
    const row = y < HEAD ? null : this.y0 + Math.floor((y - HEAD) / this.ROW);
    const col = x < GUTTER ? null : this.x0 + Math.floor((x - GUTTER) / this.COL);
    return {
      row: row !== null && row >= 0 && row < this.rows.length ? row : null,
      col: col !== null && col >= 0 && col < this.trace.cycles ? col : null,
      x, y,
    };
  }

  /** Canvas point (CSS pixels, relative to the canvas) of one cell. */
  pointFor(inst, cycle) {
    return {
      x: GUTTER + (cycle - this.x0) * this.COL + this.COL / 2,
      y: HEAD + (inst - this.y0) * this.ROW + this.ROW / 2,
    };
  }

  actionsAt(row, col) {
    if (!this.execution || row === null || col === null) return [];
    const record = this.rows[row];
    if (!record) return [];
    return this.execution.actionsFor(record.id, col);
  }

  onClick(event) {
    if (!this.trace) return;
    const cell = this.cellAt(event);
    if (cell.col === null && cell.row === null) return;
    if (cell.y < HEAD) {
      if (cell.col !== null) { this.follow = true; this.selectedAction = null; this.cb.onCycle(cell.col); }
      return;
    }
    if (cell.x < GUTTER) {
      if (cell.row === null) return;
      const record = this.rows[cell.row];
      this.follow = true;
      this.cb.onInstruction(record.id);
      return;
    }
    if (cell.row === null || cell.col === null) return;
    const record = this.rows[cell.row];
    const actions = this.actionsAt(cell.row, cell.col);
    if (actions.length) this.cb.onAction(record.id, cell.col);
    else { this.follow = true; this.selectedAction = null; this.cb.onCycle(cell.col); }
  }

  onMove(event) {
    if (!this.trace) return;
    const cell = this.cellAt(event);
    this.hover = cell;
    if (cell.row !== null) {
      const record = this.rows[cell.row];
      const actions = this.actionsAt(cell.row, cell.col);
      const t=this.cb.panelText ?? (value=>value);
      const phrase=this.cb.phrase ?? ((_zh,en)=>en);
      const lines = [`#${record.id}  ${record.pc}  ${record.asm || "(no code)"}`,
        this.cb.panelText ? phrase("取指","Fetch")+" T"+(record.fetch==null&&this.trace.meta.socScene?"—":(this.trace.meta.absCycles?.[record.fetch] ?? record.fetch))+" · "+phrase("完成","Complete")+" "+(record.complete==null?"—":"T"+(this.trace.meta.absCycles?.[record.complete] ?? record.complete)) : this.execution?.describeInstruction?.(record) ?? `fetch ${record.fetch ?? "–"} · data ${record.data ?? "–"} · head ${record.head} · dispatch ${record.dispatch ?? "–"} → ${record.unit || "–"}`];
      if (cell.col !== null) {
        lines.push(phrase("第 "+(this.trace.meta.absCycles?.[cell.col] ?? cell.col)+" 拍","cycle "+(this.trace.meta.absCycles?.[cell.col] ?? cell.col))+(actions.length ? "" : phrase(" · 无采样动作"," · no recorded action")));
        for (const item of actions) {
          lines.push(`${item.short}  ${t(item.label)}${item.detail ? ` · ${item.detail}` : ""}`);
          if (item.values?.length) lines.push(`     ${item.values.map(value => value.label || `${value.name}=${value.value}`).join(" · ")}`);
        }
        if (actions.length) lines.push(t("Click cell: locate this action"));
      }
      this.tooltip.innerHTML = lines.map(line => `<div class="tip-row">${escapeHTML(line)}</div>`).join("");
      this.tooltip.hidden = false;
      this.tooltip.style.left = Math.min(window.innerWidth - this.tooltip.offsetWidth - 12, event.clientX + 14) + "px";
      this.tooltip.style.top = Math.max(8, event.clientY - this.tooltip.offsetHeight - 14) + "px";
    } else {
      this.tooltip.hidden = true;
    }
    this.draw();
  }

  colour(action, record, P) {
    if (!action) return P.muted;
    if (action.kind === "exec" || action.kind === "dispatch" || action.kind === "complete" || action.kind === "wb")
      return P.unit[action.unit] || P.ok;
    const tone = KIND_TINT[action.kind];
    if (tone === "unit") return P.unit[action.unit] || (record?.unit ? P.unit[record.unit] : P.muted);
    if (tone === "ifu") return P.ifu;
    if (tone === "warn") return P.warn;
    if (tone === "ok") return P.ok;
    if (tone === "accent") return P.accent;
    if (tone === "bus") return P.bus;
    if (tone === "head") return P.head;
    return P.muted;
  }

  cellDetail(action, record) {
    if (!action) return "";
    if (action.cellDetail) return action.cellDetail;
    switch (action.kind) {
      case "dispatch": case "exec": return action.unit ? action.unit.toUpperCase() : "";
      case "wb": return record?.wb ? `x${record.wb.addr}` : "";
      case "complete": return record?.rd ? `x${record.rd}` : "";
      case "score-mark": return record?.rd ? `x${record.rd}` : "";
      case "stall": return action.reasons?.length ? String(action.reasons[0]).slice(0, 4) : "";
      case "fetch": case "fetch-return": return "IFU";
      case "trap": return action.short === "T" ? "trap" : "";
      case "redirect": return "PC";
      default: return "";
    }
  }

  cellText(action, record, width) {
    if (!action) return "";
    const unit = action.unit ? action.unit.toUpperCase() : "";
    switch (action.kind) {
      case "dispatch": return width >= 30 ? `D ${unit}` : width >= 18 ? `D ${unit.slice(0, 1)}` : "D";
      case "exec": return width >= 30 ? `EX ${unit}` : width >= 22 ? `EX ${unit.slice(0, 1)}` : width >= 14 ? "EX" : "E";
      case "wb": return width >= 34 ? (record?.wb ? `WB x${record.wb.addr}` : "WB") : width >= 14 ? "WB" : "W";
      case "stall": return width >= 30 ? "STALL" : "S";
      case "complete": return width >= 30 ? "DONE" : "C";
      case "fetch": return width >= 30 ? "FETCH" : "F";
      case "fetch-return": return width >= 28 ? "IFU←" : "f";
      case "dispatch-wait": return width >= 26 ? "HEAD" : "H";
      case "ifu-hold": return width >= 26 ? "IFU" : "·";
      case "ifu-skid": return width >= 30 ? "SKID" : "·";
      case "score-mark": return width >= 32 ? "SB mark" : width >= 14 ? "SB" : "B";
      case "score-clear": return width >= 32 ? "SB clr" : width >= 14 ? "SB" : "b";
      case "trap": return width >= 30 ? "TRAP" : "T";
      case "redirect": return width >= 30 ? "REDIR" : "R";
      case "kill": return width >= 30 ? "KILL" : "K";
      case "undef": return width >= 30 ? "UNDEF" : "U";
      case "fetch-drop": return width >= 30 ? "DROP" : "X";
      case "halt": return width >= 30 ? "HALT" : "■";
      default: return action.short || "";
    }
  }

  draw() {
    if (!this.isVisible()) return;
    const ctx = this.ctx, trace = this.trace;
    const W = this.canvas.width / devicePixelRatio, H = this.canvas.height / devicePixelRatio;
    ctx.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const MONO = "ui-monospace, SFMono-Regular, Menlo, Consolas, 'DejaVu Sans Mono', monospace";
    if (!trace) return;
    const P = palette(true);
    const COL = this.COL, ROW = this.ROW;
    const cols = this.visibleCols(), rows = this.visibleRows();

    // Header: cycle ruler plus cycle-level control events as thin ticks.
    ctx.font = `10px ${MONO}`;
    ctx.fillStyle = P.muted;
    for (let c = 0; c < cols; c += 1) {
      const k = this.x0 + c;
      if (k >= trace.cycles) break;
      const x = GUTTER + c * COL;
      if (k % 5 === 0) ctx.fillText(String((trace.meta.absCycles?.[k] ?? k)), x + 1, 13);
      const global = this.execution?.cycleActions.get(k) || [];
      if (global.length) {
        const colour = global.some(item => item.kind === "trap" || item.kind === "halt") ? P.accent : P.bus;
        ctx.fillStyle = colour;
        ctx.fillRect(x + 2, 18, Math.max(2, COL - 4), 3);
      }
    }
    // Current cycle column.
    const cx = GUTTER + (this.cycle - this.x0) * COL;
    if (cx >= GUTTER && cx < W + COL) {
      ctx.fillStyle = P.surface3;
      ctx.fillRect(cx, 0, COL, H);
      ctx.fillStyle = P.bus;
      ctx.fillRect(cx, 0, COL, 2);
    }
    if (this.hover?.col !== null && this.hover?.col !== undefined) {
      const hx = GUTTER + (this.hover.col - this.x0) * COL;
      ctx.globalAlpha = .5;
      ctx.fillStyle = P.surface3;
      ctx.fillRect(hx, 0, COL, H);
      ctx.globalAlpha = 1;
    }

    // Grid rows.
    ctx.save();
    ctx.beginPath();
    ctx.rect(GUTTER, HEAD, W - GUTTER, H - HEAD);
    ctx.clip();
    for (let rIdx = 0; rIdx < rows; rIdx += 1) {
      const i = this.y0 + rIdx;
      if (i >= this.rows.length) break;
      const record = this.rows[i];
      const y = HEAD + rIdx * ROW;
      if (this.selectedId === record.id) {
        ctx.globalAlpha = .55;
        ctx.fillStyle = P.busSoft;
        ctx.fillRect(GUTTER, y, W - GUTTER, ROW);
        ctx.globalAlpha = 1;
      }
      for (let c = 0; c < cols; c += 1) {
        const k = this.x0 + c;
        if (k >= trace.cycles) break;
        const actions = this.execution?.actionsFor(record.id, k) || [];
        if (!actions.length) continue;
        const x = GUTTER + c * COL;
        const primary = actions[0];
        const colour = this.colour(primary, record, P);
        const selectedCell = this.selectedAction && this.selectedAction.inst === record.id && this.selectedAction.cycle === k;
        const marked = this.highlightModules.size && actions.some(item =>
          this.highlightModules.has(item.module) || this.highlightModules.has(item.targetModule));
        const quiet = primary.kind === "ifu-hold" || primary.kind === "ifu-skid";
        ctx.globalAlpha = quiet ? .3 : primary.kind === "exec" ? .78 : .92;
        ctx.fillStyle = colour;
        ctx.beginPath();
        ctx.roundRect(x + 1, y + 3, COL - 2, ROW - 6, Math.min(3, COL / 4));
        if (quiet) {
          ctx.globalAlpha = 1;
          ctx.strokeStyle = colour;
          ctx.lineWidth = 1;
          ctx.stroke();
        } else {
          ctx.fill();
        }
        ctx.globalAlpha = 1;
        let tickX = x + 2;
        for (const extra of actions.slice(1, 4)) {
          if (extra.kind === "ifu-hold" || extra.kind === "dispatch-wait") continue;
          ctx.fillStyle = this.colour(extra, record, P);
          ctx.fillRect(tickX, y + ROW - 5, Math.max(2, Math.min(4, (COL - 4) / 3)), 2);
          tickX += Math.max(3, Math.min(5, (COL - 4) / 3));
        }
        ctx.fillStyle = P.glyph;
        const text = this.cellText(primary, record, COL);
        if (text) {
          ctx.font = `700 ${COL >= 22 ? 8 : 7.5}px ${MONO}`;
          const width = ctx.measureText(text).width;
          ctx.save();
          ctx.beginPath();
          ctx.rect(x + 1, y + 3, COL - 2, ROW - 6);
          ctx.clip();
          const baseline = ROW >= 23 && this.cellDetail(primary, record) ? y + Math.round(ROW / 2) - 1 : y + Math.round(ROW / 2) + 2;
          ctx.fillText(text, x + Math.max(2, (COL - width) / 2), baseline);
          if (ROW >= 23 && COL >= 15 && COL < 30) {
            const detail = this.cellDetail(primary, record);
            if (detail) {
              ctx.globalAlpha = quiet ? .7 : .82;
              ctx.font = `600 7px ${MONO}`;
              const detailWidth = ctx.measureText(detail).width;
              ctx.fillText(detail, x + Math.max(1, (COL - detailWidth) / 2), y + ROW - 6);
              ctx.globalAlpha = 1;
            }
          }
          ctx.restore();
        }
        if (marked) {
          ctx.fillStyle = P.bus;
          ctx.fillRect(x + 1, y + 1, COL - 2, 3);
          ctx.strokeStyle = P.bus;
          ctx.lineWidth = 1;
          ctx.strokeRect(x + 1.5, y + 3.5, COL - 3, ROW - 7);
        }
        if (selectedCell) {
          ctx.strokeStyle = P.bus;
          ctx.lineWidth = 2;
          ctx.strokeRect(x + 1, y + 2, COL - 2, ROW - 4);
        }
      }
    }
    ctx.restore();

    // Gutter is outside the grid clip: draw row identity and separators last
    // so they are never cut off by the action-cell clip.
    for (let rIdx = 0; rIdx < rows; rIdx += 1) {
      const i = this.y0 + rIdx;
      if (i >= this.rows.length) break;
      const record = this.rows[i];
      const y = HEAD + rIdx * ROW;
      if (this.selectedId === record.id) {
        ctx.fillStyle = P.busSoft;
        ctx.fillRect(0, y, GUTTER - 1, ROW);
      }
      if (record.colour !== undefined && record.colour !== null) {
        ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue(`--ic-${record.colour}`).trim() || P.muted;
        ctx.fillRect(0, y + 3, 3, ROW - 6);
      }
      ctx.font = `${ROW >= 26 ? 10.5 : 10}px ${MONO}`;
      ctx.fillStyle = record.killed !== null && record.killed !== undefined ? P.line : P.text;
      ctx.fillText(`#${record.id}`, 9, y + 13);
      ctx.fillStyle = P.muted;
      ctx.fillText(record.pc.slice(-4), 40, y + 13);
      if (record.unit) {
        ctx.fillStyle = P.unit[record.unit] || P.muted;
        ctx.fillText(record.unit.slice(0, 3), 74, y + 13);
      }
      ctx.fillStyle = P.line;
      ctx.fillRect(0, y + ROW - 1, W, 1);
    }

    ctx.fillStyle = P.line;
    ctx.fillRect(GUTTER - 1, 0, 1, H);
    ctx.fillRect(0, HEAD - 1, W, 1);
    if (this.cycle >= this.x0 && this.cycle < this.x0 + cols) {
      const x = GUTTER + (this.cycle - this.x0) * COL;
      ctx.fillStyle = P.bus;
      ctx.font = `700 10px ${MONO}`;
      ctx.fillText(String(this.cycle), x + 1, 26);
    }
  }
}

function escapeHTML(value) {
  return String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
}
