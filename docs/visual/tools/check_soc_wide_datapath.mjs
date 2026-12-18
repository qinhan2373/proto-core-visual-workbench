import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {decodeFrames} from "../js/soc-transactions.js?v=uxm1";

const data = path => new URL("../data/" + path + ".json", import.meta.url);
const load = async path => JSON.parse(await readFile(data(path)));
const axi = ("arvalid arready araddr arlen arsize arburst arid rvalid rready rdata rresp rid rlast " +
  "awvalid awready awaddr awlen awsize awburst awid wvalid wready wdata wstrb wlast " +
  "bvalid bready bresp bid").split(" ");
const protection = ["arprot", "awprot"];
const ar = ["dual", "quad"];
const dw = {dual:64, quad:128};
const coreRev = {dual:"fb56a68751a16e2af8a2f24165120b0257da7829",
  quad:"efecd37c746a698bfa522220cff95633c44b7fda"};
const mailbox = 0x0f002000;
const fire = (s, side, ch) => Boolean(s["ds." + side + "_" + ch + "valid"] &&
  s["ds." + side + "_" + ch + "ready"]);

function bits(value, width) {
  assert.ok(Number.isInteger(width) && width > 0);
  if (typeof value === "string") assert.match(value, /^[0-9a-f]+$/);
  else assert.ok(Number.isSafeInteger(value) && value >= 0);
  const result = typeof value === "string" ? BigInt("0x" + value) : BigInt(value);
  assert.ok(result < (1n << BigInt(width)), "Sample exceeds native signal width");
  return result;
}

function unpack(width, runs, count) {
  const col = [];
  for (const [n, hex, ...rest] of runs) {
    assert.ok(Number.isInteger(n) && n > 0 && col.length + n <= count && !rest.length);
    assert.equal(typeof hex, "string");
    col.push(...Array(n).fill(bits(hex, width)));
  }
  assert.equal(col.length, count);
  return col;
}

async function readWide(arch) {
  const id = "core-datapath-" + arch;
  const [trace, single] = await Promise.all([load("proto-soc/traces/" + id),
    load("proto-soc/traces/core-datapath")]);
  assert.equal(trace.schema, single.schema);
  for (const k of ["soc","sample","boot","source_sha256","stimulus_sha256","image_sha256","result"])
    assert.equal(trace[k], single[k], id + " " + k);
  assert.deepEqual(trace.elf, single.elf);
  assert.equal(trace.id, id);
  assert.equal(trace.core, coreRev[arch]);
  assert.deepEqual(trace.parameters, {...single.parameters, CORE_AXI_DW:dw[arch]});
  assert.equal(trace.meta.coreArch, arch);
  assert.equal(trace.meta.coreAxiDw, dw[arch]);
  assert.equal(trace.meta.downsizerActive, true);
  assert.equal(trace.meta.totalCycles, trace.cycles);
  assert.deepEqual([trace.start_cycle, trace.end_cycle, trace.windows, trace.frames.length],
    [0, trace.cycles - 1, [[0, trace.cycles - 1]], trace.cycles]);
  const rows = decodeFrames(trace);
  const keys = Object.keys(trace.frames[0].delta);
  for (const name of Object.keys(single.frames[0].delta))
    assert.ok(keys.includes(name), id + " missing " + name);
  for (const [t, {s, t: time}] of rows.entries()) {
    assert.equal(time, t);
    assert.equal(Object.keys(s).length, keys.length);
    for (const [k, width] of Object.entries(trace.meta.boundaryWidths)) {
      if (k === "t" || (k === "bridge.prdata" && !s["bridge.psel"])) continue;
      assert.equal(typeof s[k], width > 32 ? "string" : "number", id + " " + k);
      bits(s[k], width);
    }
  }
  return {trace, rows, id};
}

function checkDownsizer({trace, rows, id}) {
  const lanes = trace.meta.coreAxiDw / 32;
  const get = (s, n) => s["ds." + n];
  let read, write;
  const reads = [], writes = [];
  const counts = Object.fromEntries(["ar","r","aw","w","b"].map(ch => [ch,[0,0]]));
  for (const {s, t} of rows) {
    const where = id + " T" + t;
    for (const pin of axi) assert.equal(get(s,"m_" + pin), s["m0." + pin], where + " M0 " + pin);
    for (const [side, i] of [["s",0],["m",1]])
      for (const ch of Object.keys(counts)) if (fire(s, side, ch)) counts[ch][i]++;
    assert.equal(s["dsProgress.readRemaining"], get(s,"rd_busy") ? read?.remaining : 0, where);
    assert.equal(s["dsProgress.writeRemaining"], get(s,"w_gate")
      ? get(s,"w_nlen") + 1 - get(s,"w_idx") : 0, where);
    for (const ch of ["ar", "aw"]) {
      assert.equal(fire(s,"s",ch), fire(s,"m",ch), where + " " + ch);
      if (!fire(s,"s",ch)) continue;
      const size = get(s,"s_" + ch + "size");
      const addr = get(s,"s_" + ch + "addr");
      const len = get(s,"s_" + ch + "len");
      const ratio = 1 << Math.max(size - 2, 0);
      const expected = size > 2
        ? (((1 << size) - addr % (1 << size)) / 4) + ratio * len
        : len + 1;
      assert.equal(get(s,"m_" + ch + "len") + 1, expected, where);
      assert.equal(get(s,"m_" + ch + "size"), Math.min(size,2), where);
      for (const k of ["addr","id","prot"])
        assert.equal(get(s,"m_" + ch + k), get(s,"s_" + ch + k), where + " " + ch + k);
      const req = {addr, size, len, t, remaining:expected, narrow:[], wide:[], assembled:0n};
      if (ch === "ar") {
        assert.equal(read, undefined, where);
        read = req;
      } else {
        assert.equal(write, undefined, where);
        write = req;
      }
    }
    if (fire(s,"m","r")) {
      assert.ok(read && get(s,"rd_busy"), where);
      const i = read.narrow.length;
      const step = 1 << Math.min(read.size,2);
      const addr = i === 0 || get(s,"rd_fixed") ? read.addr : read.addr - read.addr % step + i * step;
      const lane = (addr >>> 2) % lanes;
      const close = read.size <= 2 || (addr + 4) % (1 << read.size) === 0;
      assert.equal(get(s,"rd_idx"), i, where);
      assert.equal(get(s,"rd_lane"), lane, where);
      assert.equal(Boolean(get(s,"rd_last_w")), close, where);
      assert.equal(fire(s,"s","r"), close, where);
      read.assembled |= BigInt(get(s,"m_rdata")) << BigInt(lane * 32);
      read.narrow.push(t);
      assert.equal(Boolean(get(s,"m_rlast")), --read.remaining === 0, where);
      if (close) {
        assert.equal(bits(get(s,"s_rdata"), lanes * 32), read.assembled, where + " packed RDATA");
        assert.equal(get(s,"s_rlast"), get(s,"m_rlast"), where);
        read.wide.push(t);
        read.assembled = 0n;
      }
      if (!read.remaining) {
        assert.equal(read.wide.length, read.len + 1, where);
        reads.push(read);
        read = undefined;
      }
    } else assert.equal(fire(s,"s","r"), false, where);

    if (fire(s,"m","w")) {
      assert.ok(write && write.remaining > 0, where);
      const lane = get(s,"w_lane");
      assert.equal(get(s,"w_idx"), write.narrow.length, where);
      assert.equal(BigInt(get(s,"m_wdata")),
        (bits(get(s,"s_wdata"), lanes * 32) >> BigInt(lane * 32)) & 0xffffffffn, where);
      assert.equal(get(s,"m_wstrb"), (get(s,"s_wstrb") >> (lane * 4)) & 15, where);
      write.narrow.push({t, lane, strobe:get(s,"m_wstrb"), data:get(s,"m_wdata")});
      assert.equal(Boolean(get(s,"m_wlast")), --write.remaining === 0, where);
      assert.equal(fire(s,"s","w"), Boolean(get(s,"w_last_w")), where);
      if (fire(s,"s","w")) {
        assert.equal(Boolean(get(s,"s_wlast")), write.remaining === 0, where);
        write.wide.push(t);
      }
    } else assert.equal(fire(s,"s","w"), false, where);
    assert.equal(fire(s,"s","b"), fire(s,"m","b"), where);
    if (fire(s,"m","b")) {
      assert.ok(write && !write.remaining, where);
      assert.equal(write.wide.length, write.len + 1, where);
      assert.equal(get(s,"m_bresp"), 0, where);
      write.b = t;
      writes.push(write);
      write = undefined;
    }
  }
  const first = reads[0];
  assert.equal(first.addr, 0x0f000000, id);
  assert.equal(first.size, Math.log2(lanes * 4), id);
  assert.equal(first.narrow.length, 8, id);
  assert.equal(first.wide.length, 8 / lanes, id);
  assert.deepEqual(writes.map(w => w.addr), [mailbox+4, mailbox+8, mailbox]);
  for (const [index, [value, strb, size]] of [[21,15,2], [0xffffff04,3,1], [1,15,2]].entries()) {
    const w = writes[index], [beat] = w.narrow;
    assert.deepEqual([w.len,w.size,w.narrow.length,w.wide.length,w.wide[0]], [0,size,1,1,beat.t], id);
    assert.deepEqual([beat.data,beat.strobe], [value,strb], id);
    assert.equal(beat.lane, (w.addr >>> 2) % lanes, id);
    assert.equal(rows[beat.t].s["sram.w_fire"], 1, id);
    assert.equal(rows[beat.t].s["xbar.wr_t"], 2, id);
    const key = "sram.mem_" + (w.addr & 0x3fff).toString(16);
    assert.equal(rows[beat.t].s[key], 0, id);
    assert.equal(rows[beat.t + 1].s[key], index === 1 ? 0xff04 : value, id);
  }
  assert.deepEqual(rows.slice(-4).map(({s}) => s["sram.mem_2000"]), [0,1,1,1], id);
  return {first:{ar:first.t, narrowR:first.narrow, wideR:first.wide},
    writes:writes.map(w => [w.addr,w.t,w.narrow[0].t,w.b]), counts};
}

export async function checkWideSocTraces() {
  for (const arch of ar) {
    const wide = await readWide(arch);
    console.log(JSON.stringify({scene:wide.id, ...checkDownsizer(wide)}));
  }
}

export async function checkWideCoreSync() {
  for (const arch of ar) {
    const {trace, rows, id} = await readWide(arch);
    const path = "proto-soc/core-traces/" + id;
    const [bytes, ref] = await Promise.all([readFile(data(path)), load(arch + "-issue/datapath-trace")]);
    const core = JSON.parse(bytes);
    assert.ok(bytes.length < 1_000_000 && !core.meta.peer, id);
    assert.deepEqual(Object.keys(core).sort(), Object.keys(ref).sort(), id);
    assert.deepEqual(core.signals.map(s => s.path), ref.signals.map(s => s.path), id);
    for (const k of ["coreArch","coreAxiDw","downsizerActive","totalCycles","dynamicDispatches"])
      assert.equal(core.meta[k], trace.meta[k], id + " " + k);
    assert.equal(core.meta.socScene, id);
    assert.equal(core.meta.rtl_revision, trace.core);
    assert.equal(core.meta.socRevision, trace.soc);
    assert.equal(core.meta.elf_sha256, trace.elf["core-datapath.elf"]);
    assert.equal(core.cycles, rows.length);
    assert.deepEqual(core.meta.absCycles, rows.map(row => row.t));
    assert.equal(core.signals.length, core.values.length);
    const coreColumns = new Map(core.signals.map(({path,width}, i) =>
      [path, {width, values:unpack(width, core.values[i], core.cycles)}]));
    for (const [k, {width,runs}] of Object.entries(core.meta.boundary)) {
      assert.ok(!coreColumns.has(k));
      coreColumns.set(k, {width, values:unpack(width, runs, core.cycles)});
    }
    const maps = {
      wide:[...axi,...protection].map(pin => ["ds.s_" + pin, "top.axi_" + pin]),
      narrow:axi.map(pin => ["ds.m_" + pin, "xbar.s0_" + pin]),
      narrowProtection:protection.map(pin => ["ds.m_" + pin, "interconnect.c_" + pin]),
      resetAndIrq:[["reset.rst_core","top.rst"],["ds.rst","top.rst"],["reset.rst","xbar.rst"],
        ["straps.rst_n","resetSync.rst_n_async"],["reset.reset_vector","top.reset_vector"],
        ...["timer","software","external"].map(k => ["core.irq_" + k,"top.irq_" + k])],
    };
    const widths = trace.meta.boundaryWidths;
    const mappings = Object.values(maps).flat();
    assert.equal(new Set(mappings.map(([k]) => k)).size, mappings.length);
    for (const [from, to] of mappings) {
      const {width, values} = coreColumns.get(to);
      assert.equal(width, widths[from], id + " " + from);
      for (const [t, {s}] of rows.entries())
        assert.equal(bits(s[from], width), values[t], id + " T" + t + " " + from + " ↔ " + to);
    }
    for (const signal of ["rdata","wdata"]) assert.equal(widths["ds.s_" + signal], dw[arch]);
    assert.ok(rows.some(({s}) => bits(s["ds.s_rdata"], dw[arch]) > 0xffffffffn), id);
    assert.equal(core.occupancy.length, rows.length);
    let dispatched = 0, retired = 0;
    for (const {t,s,instructions} of rows) {
      const active = core.occupancy[t];
      const issue = instructions.filter(i => i.stage === "issue");
      assert.equal(issue.reduce((mask, i) => mask | (1 << i.lane), 0), s["core.dispatch_fire"], id + " T" + t);
      assert.equal(issue.length, active.slots.length, id + " T" + t);
      for (const {inst,lane,unit} of active.slots) {
        const row = core.instructions[inst];
        const owner = issue.find(i => i.lane === lane);
        assert.ok(row.asm && owner, id + " T" + t);
        assert.deepEqual([row.dispatch,row.lane,row.unit,Number.parseInt(row.pc,16),
          Number.parseInt(row.inst,16),row.asm], [t,lane,unit,owner.pc,owner.word,owner.asm]);
      }
      assert.equal(active.completions.length, s["core.retire_cnt"], id + " T" + t);
      dispatched += issue.length;
      retired += active.completions.length;
    }
    assert.equal(dispatched, core.meta.dynamicDispatches);
    assert.equal(retired, core.summary.retired_by_model);
    assert.equal(core.summary.tohost, 1);
    assert.equal(core.summary.retire_mismatch_cycles, 0);
    console.log(JSON.stringify({scene:id, frames:rows.length, pins:core.signals.length,
      boundaryFields:mappings.length, byGroup:Object.fromEntries(Object.entries(maps).map(([k,v]) => [k,v.length])),
      checkedValues:rows.length * mappings.length, mismatches:0, dispatched, retired,
      companionBytes:bytes.length}));
  }
}
