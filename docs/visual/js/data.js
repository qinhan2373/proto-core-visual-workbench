// Data access: structure.json + trace.json, with lazy RLE expansion.

export class Trace {
  constructor(json) {
    this.json = json;
    this.cycles = json.cycles;
    this.signals = json.signals;
    this.index = new Map();
    json.signals.forEach((s, i) => this.index.set(s.path, i));
    this.cache = new Map();
    this.events = json.events;
    this.instructions = json.instructions;
    this.fetches = json.fetches || [];
    this.occupancy = json.occupancy || {};
    this.colourPool = json.colour_pool || 6;
    this.enums = json.enums || {};
    this.disasm = json.disasm || {};
    this.meta = json.meta || {};
    this.summary = json.summary || {};
    this.eventsByCycle = new Map();
    for (const e of json.events) {
      if (!this.eventsByCycle.has(e.cycle)) this.eventsByCycle.set(e.cycle, []);
      this.eventsByCycle.get(e.cycle).push(e);
    }
  }

  displayCycle(k) { return this.meta.absCycles?.[k] ?? k; }

  has(path) { return this.index.has(path); }

  width(path) {
    const i = this.index.get(path);
    return i === undefined ? null : this.signals[i].width;
  }

  // Full column of hex strings for a signal (expanded once, then cached).
  column(path) {
    const i = this.index.get(path);
    if (i === undefined) return null;
    let col = this.cache.get(i);
    if (!col) {
      col = new Array(this.cycles);
      let k = 0;
      for (const [run, v] of this.json.values[i]) {
        for (let n = 0; n < run; n++) col[k++] = v;
      }
      this.cache.set(i, col);
    }
    return col;
  }

  value(path, k) {
    const col = this.column(path);
    return col ? col[k] : null;
  }

  bit(path, k) { return this.value(path, k) === "1"; }

  int(path, k) {
    const v = this.value(path, k);
    if (v == null || /[xz]/i.test(v)) return null;
    return parseInt(v, 16);
  }

  changed(path, k) {
    if (k <= 0) return false;
    const col = this.column(path);
    return col ? col[k] !== col[k - 1] : false;
  }

  eventsAt(k) { return this.eventsByCycle.get(k) || []; }

  // instructions held by a unit in cycle k (oldest first), [] if none
  occupants(path, k) {
    const col = this.occupancy[path];
    return col ? col[k] || [] : [];
  }

  colourOf(inst) {
    const r = this.instructions[inst];
    return r ? r.colour : null;
  }
}

export async function loadJson(url) {
  const r = await fetch(url, { cache: "no-store" });
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return r.json();
}

export function formatValue(hex, width) {
  if (hex === null || hex === undefined) return "–";
  if (width === 1) return hex;
  const digits = Math.ceil(width / 4);
  const padded = hex.padStart(digits, "0");
  return "0x" + (digits >= 8 ? padded.replace(/(.)(?=(.{4})+$)/g, "$1 ") : padded);
}

export function shortPath(path) {
  return path.replace(/^top\.u_core\./, "").replace(/^top\./, "");
}
