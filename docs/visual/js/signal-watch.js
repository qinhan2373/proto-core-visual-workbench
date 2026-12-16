// Sample cells and the ±24-cycle watch strip shared by the RTL inspectors.
import { formatValue, shortPath } from "./data.js?v=5e832a8284d1e9ce";
import { registerAliases } from "../../../interactive/proto-core-visual-lab/module-state-model.js?v=5e832a8284d1e9ce";

function esc(value) {
  return String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
}

export class SignalWatch {
  constructor(phrase=(_zh,en)=>en) {
    this.phrase=phrase;
    this.pinned = new Set();
  }
  enumFor(name) {
    // alu_op -> ALU_OP, sys_op -> BRU_OP (sys ops are BRU ops), op_q inside a unit -> that unit's group
    const m = /^([a-z]+)_op(_q)?$/.exec(name);
    if (!m) return null;
    const unit = m[1] === "sys" ? "bru" : m[1];
    return this.trace.enums[unit.toUpperCase() + "_OP"] || null;
  }

  reading(value,width) {
    const known=value!=null && /^[0-9a-f]+$/i.test(value);
    return {
      text:formatValue(value,width)+(known && width>1 ? " ("+BigInt("0x"+value)+")" : ""),
      title:value && /[xz]/i.test(value) ? this.phrase("X：未初始化或未知位。Z：高阻态。","X: uninitialized or unknown bit. Z: high impedance.") : ""
    };
  }

  valueCell(path, width, name, compare=false) {
    const t = this.trace,
      k = this.cycle;
    if (!t || !t.has(path)) return `<td class="val missing">–</td>`;
    const v = t.value(path, k);
    const changed = t.changed(path, k);
    const reading=this.reader ? this.reader.value(t,path,k) : compare ? this.reading(v,width) : {text:formatValue(v,width),title:""};
    let text = esc(reading.text);
    const en = !this.reader && this.enumFor(name);
    if (en && !v.includes("x")) {
      const n = en[String(parseInt(v, 16))];
      if (n) text += ` <span class="enum">${esc(n)}</span>`;
    }
    const pin = this.pinned.has(path) ? "pinned" : "";
    return `<td title="${esc(reading.title)}" class="val ${reading.unknown ? "mc-unknown" : ""} ${changed ? "changed" : ""} ${width === 1 && v === "1" ? "hi" : ""}"><button type="button" class="pin ${pin}" data-pin="${esc(path)}" aria-pressed="${!!pin}" title="${this.phrase("钉选到观察列表","pin to watch list")}"><svg aria-hidden="true" viewBox="0 0 16 16" width="12" height="12"><path d="m6 2 7 0-2 3v3l2 2H4l2-2V5L5 2Zm2 8v4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg></button>${text}</td>`;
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
      const raw = this.trace.value(path, this.cycle);
      const zero = i===0 && signal.hardwiredZero;
      const unknown = !zero && this.reader && /[xz]/i.test(raw ?? "") ? this.reader.value(this.trace,path,this.cycle) : null;
      const value = zero ? "0" : unknown?.text ?? formatValue(raw,signal.width).replace(/^0x/,"");
      const tag = !zero && pinnable && sampled ? "button" : "div";
      const pin = tag === "button" ? ` type="button" data-pin="${esc(path)}" aria-pressed="${this.pinned.has(path)}"` : "";
      const changed = !zero && this.trace.changed(path, this.cycle) ? " changed" : "";
      cells.push(`<${tag} class="cell${changed}${unknown ? " mc-unknown" : ""}"${pin} title="${esc(zero ? signal.note : unknown ? path+" · "+unknown.title : path)}"><span class="idx">${esc(label)}</span>${esc(value)}</${tag}>`);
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
          strip += `<i class="${cls}${c === k ? " now" : ""}" data-cycle="${c}" title="${t.meta.absCycles ? "T" : "cycle "}${t.displayCycle(c)}: ${esc(this.reader ? this.reader.value(t,p,c).text : formatValue(v,w))}"></i>`;
        }
        return `<tr><td class="name" title="${esc(p)}">${esc(shortPath(p))}</td>${this.valueCell(p, w, p.split(".").pop())}<td class="strip"><div class="watch-cells">${strip}</div></td></tr>`;
      })
      .join("");
    return `<section class="watch"><h3>${this.phrase("观察窗口","watch")} <span class="muted">${this.phrase("±24 拍","±24 cycles")}</span></h3><table>${rows}</table></section>`;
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
    root.querySelectorAll(".watch-cells [data-cycle]").forEach((e) => e.addEventListener("click", () => seek(+e.dataset.cycle)));
  }
}
