// Sample cells and the ±24-cycle watch strip shared by the RTL inspectors.
import { formatValue, shortPath } from "./data.js";
import { registerAliases } from "../../../interactive/proto-core-visual-lab/module-state-model.js";

function esc(value) {
  return String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
}

export class SignalWatch {
  constructor() {
    this.pinned = new Set();
  }
  enumFor(name) {
    // alu_op -> ALU_OP, sys_op -> BRU_OP (sys ops are BRU ops), op_q inside a unit -> that unit's group
    const m = /^([a-z]+)_op(_q)?$/.exec(name);
    if (!m) return null;
    const unit = m[1] === "sys" ? "bru" : m[1];
    return this.trace.enums[unit.toUpperCase() + "_OP"] || null;
  }

  valueCell(path, width, name) {
    const t = this.trace,
      k = this.cycle;
    if (!t || !t.has(path)) return `<td class="val missing">–</td>`;
    const v = t.value(path, k);
    const changed = t.changed(path, k);
    let text = esc(formatValue(v, width));
    const en = this.enumFor(name);
    if (en && !v.includes("x")) {
      const n = en[String(parseInt(v, 16))];
      if (n) text += ` <span class="enum">${esc(n)}</span>`;
    }
    const pin = this.pinned.has(path) ? "pinned" : "";
    return `<td class="val ${changed ? "changed" : ""} ${width === 1 && v === "1" ? "hi" : ""}"><span class="pin ${pin}" data-pin="${esc(path)}" title="pin to watch list">●</span>${text}</td>`;
  }

  arrayGrid(owner, signal, { pinnable = false } = {}) {
    const cells = [];
    let observed = false;
    for (let i = 0; i < signal.array; i++) {
      const path = `${owner}.${signal.name}[${i}]`;
      const sampled = this.trace.has(path);
      // Single-Issue captures arrays as contiguous prefixes and omits large memories.
      if (signal.array > 32 && !sampled) break;
      observed ||= sampled;
      const alias = signal.name === "regs" && registerAliases[i];
      const label = alias ? `${alias} · x${i}` : signal.name === "regs" ? `x${i}` : i;
      const value = formatValue(this.trace.value(path, this.cycle), signal.width).replace(/^0x/, "");
      const tag = pinnable && sampled ? "button" : "div";
      const pin = tag === "button" ? ` type="button" data-pin="${esc(path)}" aria-pressed="${this.pinned.has(path)}"` : "";
      const changed = this.trace.changed(path, this.cycle) ? " changed" : "";
      cells.push(`<${tag} class="cell${changed}"${pin} title="${esc(path)}"><span class="idx">${esc(label)}</span>${esc(value)}</${tag}>`);
    }
    return observed ? `<div class="grid">${cells.join("")}</div>` : '<div class="muted">not in trace</div>';
  }

  renderWatch() {
    if (!this.pinned.size) return "";
    const t = this.trace,
      k = this.cycle;
    const rows = [...this.pinned]
      .map((p) => {
        const w = t.width(p) || 1;
        const col = t.column(p);
        const lo = Math.max(0, k - 24),
          hi = Math.min(t.cycles - 1, k + 24);
        let strip = "";
        for (let c = lo; c <= hi; c++) {
          const v = col ? col[c] : "x";
          const cls =
            w === 1 ? (v === "1" ? "one" : "zero") : c > 0 && col && col[c] !== col[c - 1] ? "edge" : "flat";
          strip += `<i class="${cls}${c === k ? " now" : ""}" data-cycle="${c}" title="cycle ${c}: ${formatValue(v, w)}"></i>`;
        }
        return `<tr><td class="name" title="${esc(p)}">${esc(shortPath(p))}</td>${this.valueCell(p, w, p.split(".").pop())}<td class="strip">${strip}</td></tr>`;
      })
      .join("");
    return `<section class="watch"><h3>watch <span class="muted">±24 cycles</span></h3><table>${rows}</table></section>`;
  }

  bindWatch(root, refresh, seek) {
    root.querySelectorAll("[data-pin]").forEach((e) =>
      e.addEventListener("click", (ev) => {
        ev.stopPropagation();
        const p = e.dataset.pin;
        if (this.pinned.has(p)) this.pinned.delete(p);
        else this.pinned.add(p);
        refresh();
      })
    );
    root.querySelectorAll("[data-cycle]").forEach((e) => e.addEventListener("click", () => seek(+e.dataset.cycle)));
  }
}
