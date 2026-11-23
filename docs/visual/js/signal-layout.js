// Stable physical ordering. Protocol partners stay together inside each peer
// group; the order is independent of trace values and which bundles are open.
function fieldOrder(record) {
  const name = record.src_port || record.pin;
  const axi = [name, record.dst_port].filter(Boolean).map(port => /^(.*_axi_|axi_)(ar|r|aw|w|b)(.+)$/.exec(port)).find(Boolean);
  const suffix = axi?.[3] || name.split("_").at(-1);
  const channel = axi ? `${axi[1]}${["ar", "r", "aw", "w", "b"].indexOf(axi[2])}` : name.replace(/_(valid|ready|addr|data|rdata|wdata|value|op|rd|imm|pc|inst|wen|store|cbo|fault|fwd|target)$/, "");
  const rank = suffix === "valid" ? 0 : suffix === "ready" ? 1 : suffix === "addr" ? 2 : 3;
  return { channel, rank, name };
}

export function compareSignalFields(a, b) {
  const x = fieldOrder(a), y = fieldOrder(b);
  return x.channel.localeCompare(y.channel) || x.rank - y.rank || x.name.localeCompare(y.name) || (a.key || "").localeCompare(b.key || "");
}

// Ports follow the lane each signal already occupies, so a bank expands around
// the coarse bundle endpoint instead of being repacked from the module margin.
// Entries of one lane group keep a uniform pitch. If the module side is too
// crowded for the desired banks, fall back to side-wide uniform packing: that
// keeps every pin distinct instead of clamping several banks onto one corner.
export function sideSlots(entries, length) {
  if (!entries.length) return new Map();
  const result = new Map();
  const margin = Math.min(24, length * .045), limit = length - margin, span = length - margin * 2;
  const groups = new Map();
  for (const entry of entries) {
    if (!groups.has(entry.name)) groups.set(entry.name, []);
    groups.get(entry.name).push(entry);
  }
  const banks = [...groups.entries()].map(([name, list]) => {
    list.sort((a, b) => a.fraction - b.fraction || compareSignalFields(a, b));
    const desired = list.map(entry => Math.min(limit, Math.max(margin, entry.fraction * length)));
    const gaps = desired.slice(1).map((x, i) => x - desired[i]).filter(x => x > .01);
    const pitch = gaps.length ? Math.min(32, Math.max(6, gaps.reduce((a, b) => a + b, 0) / gaps.length)) : list.length > 1 ? 8 : 0;
    return { name, list, pitch, center: desired.reduce((a, b) => a + b, 0) / desired.length };
  }).sort((a, b) => a.center - b.center || a.name.localeCompare(b.name));
  const gap = banks.length > 1 ? Math.min(14, span * .08 / (banks.length - 1)) : 0;
  const natural = banks.reduce((n, b) => n + (b.list.length - 1) * b.pitch, 0) + gap * Math.max(0, banks.length - 1);
  if (natural > span) {
    const extra = Math.min(16, span * .15 / Math.max(1, banks.length - 1));
    const pitch = Math.min(32, (span - extra * (banks.length - 1)) / Math.max(1, entries.length - 1));
    const step = pitch + extra, widths = banks.map(bank => (bank.list.length - 1) * pitch);
    let cursor = margin;
    banks.forEach((bank, index) => {
      const remaining = widths.slice(index + 1).reduce((sum, w) => sum + w + step, 0);
      const begin = Math.max(cursor, Math.min(limit - remaining - widths[index], bank.center - widths[index] / 2));
      bank.list.forEach((entry, i) => result.set(entry.pin, (begin + i * pitch) / length));
      cursor = begin + widths[index] + step;
    });
    return result;
  }
  let cursor = margin;
  for (const bank of banks) {
    const width = (bank.list.length - 1) * bank.pitch;
    bank.begin = Math.min(limit - width, Math.max(cursor, bank.center - width / 2));
    cursor = bank.begin + width + gap;
  }
  const last = banks.at(-1), end = last.begin + (last.list.length - 1) * last.pitch;
  if (end > limit) {
    const shift = end - limit;
    for (const bank of banks) bank.begin = Math.max(margin, bank.begin - shift);
    cursor = margin;
    for (const bank of banks) {
      const width = (bank.list.length - 1) * bank.pitch;
      bank.begin = Math.max(bank.begin, cursor);
      cursor = bank.begin + width + gap;
    }
  }
  for (const bank of banks) bank.list.forEach((entry, i) => result.set(entry.pin, (bank.begin + i * bank.pitch) / length));
  return result;
}
