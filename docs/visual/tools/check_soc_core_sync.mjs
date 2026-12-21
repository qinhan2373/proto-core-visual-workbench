import {widePrograms} from "./check_soc_wide_programs.mjs";
import {checkWideCoreSync} from "./check_soc_wide_datapath.mjs";
// Node-only audit of the pinned SoC and Single-Issue companion traces.
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {readFile, stat} from "node:fs/promises";
import {join} from "node:path";
import {Model} from "../js/model.js";
import {Trace} from "../js/data.js";
import {apb, decodeFrames, describe, hex, transfers} from "../js/soc-transactions.js?v=uxm1";
import {coreApbPeers, decodeCompanion} from "../js/soc-core-apb.js?v=uxm1";
import {buildInternalModel, internalType} from "../js/module-state.js";
import {portDiagram} from "../js/single-internals.js";
import {cacheActivity, cacheMachines} from "../js/multi-cache.js?v=5e832a8284d1e9ce";
import {bindMachine} from "../js/proto-core-fsm.js?v=5e832a8284d1e9ce";
import {observedTransition} from "../js/workbench-state.js";
import {renderCompactInternals} from "../../../interactive/proto-core-visual-lab/module-state-views.js";

const mode = process.argv.length === 2 ? "--public" : process.argv[2];
const captureDirectory = mode === "--raw-only" || mode === "--capture" ? process.argv[3] : null;
const companionDirectory = mode === "--capture" ? process.argv[4] : null;
assert.ok((mode === "--public" && process.argv.length === 2) ||
  (mode === "--legacy-only" && process.argv.length === 3) ||
  (mode === "--raw-only" && process.argv.length === 4) ||
  (mode === "--capture" && [4,5].includes(process.argv.length)),
  "Usage: node check_soc_core_sync.mjs [--legacy-only | --raw-only CAPTURE_RUN | --capture CAPTURE_RUN [COMPANION_DIR]]");
const data = path => new URL("../data/" + path + ".json", import.meta.url);
const load = async path => JSON.parse(await readFile(data(path)));
const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");

const soc = "1b76001fa6293f4de9ac0cd3bb10e0ae4dc4e678";
const core = "6347db3f710ded93924461f94d4d3d599018920a";
const sample = "pre-rising-edge";
const datapath = "core-datapath";
const boot = 0x0f000000, report = boot + 0x2000;
const datapathPins = [
  "sram.w_fire", "sram.w_addr", "sram.w_hi", "sram.a_en", "sram.a_we", "sram.a_idx", "sram.a_ws",
  "sram.a_wd", "sram.a_wd_hi", "sram.b_pend", "sram.mem_2000", "sram.mem_2004", "sram.mem_2008",
  "icache.ibus_fire", "icache.ibus_addr", "icache.hit", "dcache.cacheable", "dcache.u_start"
];
const peripheralPrograms = {
  "spi-i2c": [387, 1, 16, "bbdeea335b5928e012ec54a2306abb4c6f90a4955c441a8a86effffb1771e34c",
    "8df60f37fd909ba16a349938e96a17152d98e2d2d9839671704ce5da9a0f284d"],
  "dma-tcm": [414, 1, 15, "bfcd57b7abccc03ca142742f7bf5c6b586b3948336915caca13b9afdf6c45665",
    "b757a8b5401660534df55a4fbd2df8066eff0c41328c4b4729839c3e4cf67384"]
};
const peripheralPins = [
  "spi.ie","spi.tx_neg","spi.rx_neg","spi.lsb","spi.sample","spi.sr0",
  "i2c.phase","i2c.sample","i2c.rxack","i2c.intf","i2c.al",
  "tcm.ext_fault","tcm.ext_wdata","tcm.ext_wmask","tcm.ext_itcm_go","tcm.ext_dtcm_go",
  "tcm.itcm_enable","tcm.itcm_addr","tcm.itcm_ready","tcm.itcm_rdata","tcm.dtcm_enable",
  "tcm.dtcm_addr","tcm.dtcm_write","tcm.dtcm_rdata","tcm.iext_valid","tcm.dext_valid",
  "tcm.ibus_addr","core.iflush","core.dcache_flush_busy"
];
const basicPrograms = {
  "uart-hello": [436, 1, 8, "84510618d649e4b30096009b372028af657ef71b1186357f5f1086bc090014f6",
    "f804b7d22dcc087383015887aae41e8a0eb30f3e3f2f2d06d14fd1f4a367f476"],
  "gpio-led-irq": [173, 1, 12, "44b832e323b2ac503dd545e92cc9bd3f42407d739d2520b2da0b0573c94d4524",
    "52c531c091549d1eadb9ab382e40900baccd4afbf23eee857a1a8aacac046978"],
  "bus-fault-trap": [181, 1, 9, "ef7ddf97be79d51c62b39a8cb49d7111ddbfd608e9c9cb1f95458801c4d93c3e",
    "6e8f52a5b2b5dfe6f91010990ee4036cc9bda780f88ddfd9df98eaf4667bcf4e"]
};
const singlePrograms = {...basicPrograms, ...peripheralPrograms};
const programPins = ["sram.mem_200c","sram.mem_2010","sram.mem_2014","core.trap_mtval",
  "core.dbg_mtval","uart.dll","uart.dlm","bridge.present","bridge.p_err"];
const baselines = {
  "timer-uart": [352, 5, 6, "b49da8135f1910b396763cf96827bca04f2c8d3e5c83d1e3d9e408f2fba02b14"],
  "plic-irq": [320, 4, 5, "0235d6f894ff64509c94769dafe3d029b6113294f05ea3be3d68b3d5fee3caa0"],
  "dma-coherence": [387, 6, 6, "38f0c7a7560bade8138c62e1cdd9ec6e7487a93d6cdeb789acff5dd63f19795d"],
  "nor-sdram": [427, 4, 6, "81bd20055bc6078a6dde377eef260714cd5e5f7454c15ab766049a059ea6e016"]
};
const datapathBaseline = [214, 1, 6, "1d2101de76535d5507b7dfabefc466c42e063382b31aa59399fc2e219e65ac64"];
const datapathCompanion = "cac6ea7e87413902ca6cff8e62153ce348c2cf199ba45783a666fe72aafc6225";
// SHA-256 of JSON [path, native width, expanded hexadecimal samples] columns,
// ordered by path and generated directly from the independent little-endian capture.
const publicDigests = {
  "timer-uart": "9be04d58d5c344a424f9a58fe670ecc003c8bdc6b0f0fc987ebafab026dc8ad3",
  "plic-irq": "34e62991bd17ed27e95bdb746464b329d8361acadcade40f8619f3702692f3f9",
  "dma-coherence": "016f35f595d5150fe0aa150100796e0e988ad824ae6295a93e594324985fd007",
  "nor-sdram": "5a1ff83c9fbfd443d07f0aabf542c6cd28f08868a81a1cbefb763296dea1e9ab"
};
// SHA-256 of UTF-8 JSON.stringify(JSON.parse(original)) from the four complete
// b031880a v1 companions, before packing. Preserve array and JS property order.
const companionDigests = {
  "timer-uart": "9ea4f4398cfdb9ed7da72946f0e68b940deaa0c95e811bd212596c151614f28a",
  "plic-irq": "321672546ac635edd3fd4c518b161bd455c82a76d10f831f2ffcd78ac2917d40",
  "dma-coherence": "c71524f8e426ca7f2d4bcbf75e730682b51d8f5456a3deeea8c4aa427359a790",
  "nor-sdram": "3de52a79933dec5c362f156b19ea096d4531a48125fb5ecd0fa8ed8692469d6e"
};
// SHA-256 of sorted JSON path arrays from the pinned capture signal manifest.
const constantPathsDigest = "1f68c946aa41a2827e816476c6b00e27df6bacd0f6d9833c61412f895e68d335";
const generatePathsDigest = "ce4f6d194e8dcfc1071da540627a296293f11810cf9125c9b0bceef0e09332f4";
const units = ["alu", "bru", "csr", "mlu", "dvu", "lsu"];
const channels = ["ar", "aw", "r", "w", "b"];
const rtl = "top.u_core.";
const unitPath = unit => rtl + "u_" + unit;
const english = (_, text) => text;
const wideParameters = ["top.", "top.u_ibus_router."].flatMap(prefix =>
  ["IEXT_EXEC_BASE", "IEXT_EXEC_SIZE"].map(name => prefix + name));
const retirePins = units.map(u => "core." + u + (["bru", "csr"].includes(u) ? "_retire" : "_wb_valid"));

function atPins(state, pins, where) {
  for (const [pin, value] of Object.entries(pins)) assert.equal(state[pin], value, where + " " + pin);
}

function keyCycles(id, rows) {
  const byTime = new Map(rows.map(row => [row.t, row]));
  const pins = (t, values) => atPins(byTime.get(t).s, values, id + " T" + t);
  const expectTransfers = (t, expected) => {
    const observed = transfers(byTime.get(t).s).map(({m,ch,id,fire,last,value}) => [m,ch,id,fire,last,value]);
    assert.deepEqual(observed, expected, id + " T" + t + " current AXI transfers");
  };

  if (id === "timer-uart") {
    expectTransfers(98902, []);
    pins(98902, {"bridge.pwdata":0x53, "bridge.pstrb":1, "uart.thr_wr":1,
      "uart.thr_push":1, "uart.wbyte":0x53});
    pins(39762, {"core.irq_timer": 1, "core.trap_valid": 1, "core.trap_mcause": 0x80000007,
      "core.trap_mepc": 0x30000494, "core.csr_redirect_valid": 1,
      "core.csr_redirect_pc": 0x30000080, "core.dbg_mcause": 0, "core.dispatch_fire": 0,
      "core.inst_ready": 0});
    assert.notEqual(byTime.get(39762).s["core.dbg_fetch_pc"], 0x30000080);
    pins(39763, {"core.trap_valid": 0, "core.dbg_mcause": 0x80000007,
      "core.dbg_fetch_pc": 0x30000080, "core.inst_valid": 0});
  } else if (id === "plic-irq") {
    expectTransfers(56137, [[0,"AR","plic",true,null,0x0c200004]]);
    expectTransfers(56138, [[0,"R","plic",true,true,1]]);
    pins(56138, {"m0.arvalid": 0, "m0.araddr": 0x300004e0, "plic.claim_fire": 1,
      "plic.pending": 1, "plic.claimed": 0, "core.lsu_wb_valid": 0});
    pins(56139, {"plic.claim_fire": 0, "plic.pending": 0, "plic.claimed": 1, "core.lsu_wb_valid": 1});
  } else if (id === "dma-coherence") {
    assert.ok(rows.some(({s}) => {
      const bus = apb(s);
      return bus?.id === "dmactl" && bus.fire && bus.write && bus.offset === 12 && bus.value === 3;
    }), "DMA IRQ stimulus control word");
    pins(36819, {"core.dbus_valid": 1, "core.dbus_cbo": 2, "core.dbus_ready": 1,
      "core.lsu_store_retire": 1, ...Object.fromEntries(channels.map(ch => ["m0." + ch + "valid", 0]))});
    const clean = byTime.get(36819);
    assert.ok(clean.instructions.some(i => i.unit === "lsu" && i.stage === "retire" && /^cbo\.clean\b/.test(i.asm)));
    assert.equal(byTime.get(36816).segment, clean.segment);
    assert.equal(byTime.get(36818).segment, clean.segment);
    expectTransfers(36816, [[0,"W","sdram",true,true,4055591021]]);
    expectTransfers(36818, [[0,"B","sdram",true,null,0]]);
    expectTransfers(36819, []);
    pins(36820, {"core.dbus_valid": 0, "core.lsu_wb_valid": 0});
    expectTransfers(36820, []);
    expectTransfers(48105, [[0,"R","bridge",true,true,1],[1,"R","sdram",true,true,3816242741]]);
  }
}

// Work backwards from the selected APB sample through the pinned SoC rows.
// The lookup is confined to this capture window, including its initial snapshot.
function apbOrigin(rows, k, sample, where) {
  const {slot, write, access, offset} = sample;
  const {segment, s} = rows[k];
  const inWindow = i => rows[i]?.segment === segment;
  const address = 0x10000000 + (slot << 12) + offset;
  const setupState = write ? 5 : 1, accessState = write ? 6 : 2;
  const handshake = (pins, ch) => pins["m0." + ch + "valid"] === 1 && pins["m0." + ch + "ready"] === 1;
  const writeRoute = {"xbar.wr_busy":1, "xbar.wr_g":0, "xbar.wr_t":3};
  const selected = {"reset.rst":0, "bridge.addr":address, "bridge.psel":1 << slot,
    "bridge.win":slot, "bridge.paddr":offset, "bridge.pwrite":Number(write)};
  const checkSelected = (pins, enabled) => atPins(pins, {...selected,
    "bridge.state":enabled ? accessState : setupState, "bridge.penable":Number(enabled),
    ...(write ? {...writeRoute, "bridge.pwdata":s["bridge.pwdata"], "bridge.pstrb":s["bridge.pstrb"]} : {})
  }, where + " selected bridge");
  checkSelected(s, access);
  let setup = k;
  if (access) {
    while (inWindow(--setup) && rows[setup].s["bridge.penable"] === 1) {
      checkSelected(rows[setup].s, true);
      assert.equal(rows[setup].s["bridge.pready"] & (1 << slot), 0, where + " preceding APB wait");
    }
    if (!inWindow(setup)) return null;
    checkSelected(rows[setup].s, false);
  }
  const inactive = {"reset.rst":0, "bridge.psel":0, "bridge.penable":0};
  let request = setup - 1;
  let writeDataAbsCycle = null;
  if (write) {
    if (!inWindow(request)) return null;
    const beat = rows[request];
    atPins(beat.s, {"xbar.w_fire":1, "m0.wlast":1, "m0.wdata":s["bridge.pwdata"],
      "m0.wstrb":s["bridge.pstrb"]}, where + " bridge write beat");
    assert.ok(handshake(beat.s, "w"), where + " M0 W handshake");
    writeDataAbsCycle = beat.t;
    while (inWindow(request) && rows[request].s["bridge.state"] === 4) {
      const {s:pins} = rows[request];
      atPins(pins, {...inactive, ...writeRoute, "bridge.addr":address}, where + " bridge awaiting W");
      assert.equal(handshake(pins, "w"), rows[request] === beat, where + " W timing");
      request--;
    }
    assert.ok(request < setup - 1, where + " W captured in bridge write-data state");
  }
  if (!inWindow(request)) return null;
  const source = rows[request];
  const ch = write ? "aw" : "ar", m0 = "m0." + ch;
  const grant = write ? "w" : "ar";
  atPins(source.s, {...inactive, "bridge.state":0, [m0 + "addr"]:address, [m0 + "len"]:0,
    ["xbar.s0_" + ch + "t"]:3, ["xbar." + ch + "_fire"]:1,
    ["xbar." + grant + "_g"]:0, ["xbar." + grant + "_t"]:3}, where + " M0 bridge " + ch.toUpperCase());
  assert.ok(handshake(source.s, ch), where + " M0 address handshake");
  return {master:"M0", bridgeAddress:address, sourceAbsCycle:source.t,
    writeDataAbsCycle, setupAbsCycle:rows[setup].t};
}

function checkApb(raw, {rows}) {
  const peers = coreApbPeers(raw);
  assert.equal(peers.length, rows.length, raw.id + " APB result length");
  const counts = {setup:0, wait:0, access:0, unconfirmed:[]};
  const samples = rows.map(({s,t}, k) => {
    const where = raw.id + " T" + t;
    const sample = apb(s);
    if (!sample) {
      assert.equal(peers[k], null, where + " no APB attribution");
      return null;
    }
    const target = {0:"UART16550", 2:"GPIO", 3:"SPI", 4:"I2C", 14:"DMA Control", 15:"SYSCTRL"}[sample.slot];
    assert.ok(target, where + " observed APB slot");
    const phase = !sample.access ? "setup" : sample.fire ? "access" : "wait";
    const origin = apbOrigin(rows, k, sample, where);
    const entry = raw.meta.peer[k].peripherals.find(p => p.detail.bus === "apb");
    if (origin) {
      assert.deepEqual(peers[k], {...entry, detail:{...entry.detail, ...origin, target, phase}},
        where + " independently derived APB destination and origin");
      counts[phase]++;
    } else {
      assert.equal(peers[k], null, where + " APB with no in-window source");
      counts.unconfirmed.push(t);
    }
    if (t === 98902 && raw.id === "timer-uart") {
      assert.deepEqual({target,phase,...origin}, {target:"UART16550",phase:"access",master:"M0",
        bridgeAddress:0x10000000,sourceAbsCycle:98899,writeDataAbsCycle:98900,setupAbsCycle:98901},
      where + " UART write provenance");
    }
    const thrByte = s["uart.thr_wr"] === 1 && sample.id === "uart" && sample.write && sample.fire ?
      s["uart.wbyte"] : null;
    return {...sample, target, phase, origin, thrByte, wstrb:s["bridge.pstrb"],
      m0Handshake:transfers(s).some(x => x.m === 0 && x.fire)};
  });
  const expected = {
    "spi-i2c":{setup:35, wait:0, access:35, unconfirmed:[]},
    "dma-tcm":{setup:20, wait:0, access:20, unconfirmed:[]},
    "uart-hello":{setup:40, wait:0, access:40, unconfirmed:[]},
    "gpio-led-irq":{setup:7, wait:0, access:7, unconfirmed:[]},
    "bus-fault-trap":{setup:0, wait:0, access:0, unconfirmed:[]},
    [datapath]:{setup:0, wait:0, access:0, unconfirmed:[]},
    "timer-uart":{setup:5, wait:0, access:5, unconfirmed:[98888,98889]},
    "plic-irq":{setup:3, wait:0, access:3, unconfirmed:[]},
    "dma-coherence":{setup:20, wait:0, access:20, unconfirmed:[]},
    "nor-sdram":{setup:5, wait:0, access:4, unconfirmed:[]}
  };
  assert.deepEqual(counts, expected[raw.id], raw.id + " APB coverage");
  return {samples, counts};
}

async function readReplay(id) {
  const bytes = await readFile(data("proto-soc/traces/" + id));
  const digest = sha256(bytes);
  const [cycles, windows, bookmarks, pinned] = id === datapath ? datapathBaseline : singlePrograms[id] ?? baselines[id];
  assert.equal(digest, pinned, id + " pinned SoC replay");
  const old = JSON.parse(bytes);
  assert.equal(old.schema, "proto-soc-replay/v1");
  assert.equal(old.id, id);
  assert.equal(old.soc, soc);
  assert.equal(old.core, core);
  assert.equal(old.sample, sample);
  assert.equal(old.frames.length, cycles);
  assert.equal(old.windows.length, windows);
  assert.equal(old.bookmarks.length, bookmarks);

  const rows = decodeFrames(old);
  const keys = Object.keys(old.frames[0].delta).sort();
  if (id === datapath) {
    assert.deepEqual(keys, [...legacy[0].keys, ...datapathPins].sort(), id + " extended boundary");
    assert.deepEqual(old.windows, [[0, cycles - 1]], id + " continuous from reset");
    assert.deepEqual([old.start_cycle, old.end_cycle, old.cycles], [0, cycles - 1, cycles]);
    assert.deepEqual(old.parameters, legacy[0].old.parameters, id + " SoC configuration");
    assert.equal(old.boot, "SRAM 0x0f000000");
    assert.equal(old.result, "PASS");
    assert.deepEqual(old.uart, []);
    assert.equal(old.uartText, "");
    const source = await readFile(new URL("../programs/multi-datapath.S", import.meta.url), "utf8");
    assert.equal(old.source_sha256, sha256(source), id + " original program");
    assert.equal(old.stimulus_sha256, sha256(source.replace("lui  s0, 0x80100", "lui  s0, 0x0f002")),
      id + " only the SRAM base changes");
  } else if (singlePrograms[id]) {
    const extra = peripheralPrograms[id] ? peripheralPins : [];
    assert.deepEqual(keys, [...legacy[0].keys, ...datapathPins, ...programPins, ...extra].sort(), id + " boundary");
    assert.deepEqual(old.windows, [[0, cycles-1]]);
    assert.deepEqual([old.start_cycle,old.end_cycle,old.cycles], [0,cycles-1,cycles]);
    assert.deepEqual(old.parameters, legacy[0].old.parameters);
    assert.equal(old.result, "PASS");
  } else assert.equal(keys.length, 264);
  const times = new Map(rows.map(row => [row.t, row]));
  const windowOwners = [];
  let cursor = 0;
  for (const [segment, [first, last]] of old.windows.entries()) {
    assert.ok(!cursor || first > rows[cursor - 1].t + 1, id + " distinct windows");
    for (let t = first; t <= last; t++, cursor++) {
      const row = rows[cursor], {s, instructions} = row;
      const where = id + " T" + t;
      assert.equal(row.t, t, where);
      assert.equal(row.segment, segment, where);
      assert.equal(row.start, t === first, where);
      assert.deepEqual(Object.keys(s).sort(), keys, where + " snapshot");
      if (row.start) {
        assert.equal(row.changed.size, 0, where);
        for (const i of instructions.filter(i => i.issue < t)) windowOwners.push({t, ...i});
      }
      for (const value of Object.values(s))
        assert.ok(value === null || Number.isSafeInteger(value), where + " raw value");
      const issued = units.filter(u => s["core.dispatch_fire"] && s["core." + u + "_valid"]);
      assert.deepEqual(instructions.filter(i => i.stage === "issue").map(i => i.unit), issued, where);
      const retired = retirePins.reduce((n, pin) => n + s[pin], s["core.lsu_store_retire"]);
      assert.equal(retired, s["core.retire_cnt"], where);
      assert.equal(instructions.filter(i => i.stage === "retire").length, retired, where);
      if (t < last) assert.equal(rows[cursor + 1].s["core.dbg_minstret"] - s["core.dbg_minstret"], retired, where);
      for (const i of instructions) {
        assert.ok(i.issue <= t && (i.stage === "issue") === (i.issue === t), where);
        const origin = times.get(i.issue);
        if (id === datapath || singlePrograms[id]) assert.equal(origin?.segment, segment, where + " in-window issue");
        if (origin?.segment !== segment) continue;
        atPins(origin.s, {"core.dispatch_fire": 1, ["core." + i.unit + "_valid"]: 1,
          "core.inst_addr": i.pc, "core.inst_bits": i.word}, where + " owner T" + i.issue);
      }
    }
  }
  assert.equal(cursor, cycles);
  for (const [t, zh, en] of old.bookmarks) assert.ok(times.has(t) && zh && en, id + " bookmark T" + t);
  keyCycles(id, rows);
  if (id === "dma-coherence") {
    const row = times.get(48105);
    const graph = describe(row, english);
    for (const [m, peer] of [[0,"bridge"],[1,"sdram"]]) {
      assert.ok(graph.axi.some(x => x.m === m && x.ch === "R" && x.id === peer && x.fire),
        id + " T48105 SoC graph routing");
    }
  }
  return {old, rows, keys, windowOwners, digest};
}

async function readAsset() {
  const asset = await load("single-issue/datapath-trace");
  const widths = new Map(asset.signals.map(({path,width}) => [path,width]));
  assert.equal(widths.size, 1575);
  const wide = [...widths.values()].filter(w => w > 32);
  assert.equal(wide.length, 22);
  assert.equal(Math.max(...wide), 128);
  return widths;
}

async function readCaptureMap(widths) {
  const manifest = join(captureDirectory, "signal-map.json");
  assert.ok((await stat(manifest)).size <= 2 ** 20, "oversized capture signal map");
  const {boundary, signals, missing, issueContext, parameters} = JSON.parse(await readFile(manifest));
  assert.equal(boundary[0], "t");
  const pins = new Map();
  let stride = boundary.length;
  for (const {path, width, referenceWidth = width} of signals) {
    assert.equal(referenceWidth, widths.get(path), "capture reference width " + path);
    assert.ok(Number.isInteger(width) && width > 0 && width <= 4096, "capture width " + path);
    assert.ok(!pins.has(path), "duplicate capture pin " + path);
    const words = Math.ceil(width / 32);
    pins.set(path, {width, referenceWidth, words, offset:stride});
    stride += words;
  }
  const absent = new Map();
  for (const {path,width,observedWidth = null} of missing) {
    assert.equal(width, widths.get(path), "unavailable pin " + path);
    assert.ok(!pins.has(path) && !absent.has(path), "duplicate unavailable pin " + path);
    assert.ok(observedWidth === null || Number.isInteger(observedWidth) && observedWidth !== width,
      "unavailable width " + path);
    absent.set(path, {width, observedWidth});
  }
  assert.equal(pins.size + absent.size, widths.size, "capture field coverage");
  const originOffset = stride;
  if (issueContext) {
    assert.deepEqual(issueContext.units, units, "capture issue context units");
    assert.deepEqual(issueContext.fields, ["cyclePlusOne","pc","word"], "capture issue context fields");
    stride += units.length * issueContext.fields.length;
  }
  const constants = signals.filter(pin => pin.kind === "constexpr").map(pin => pin.path);
  if (constants.length || pins.size === 1553) {
    assert.ok(missing.every(pin => pin.kind === "genvar"), "raw unavailable generate indices");
    checkSignalManifest("raw capture", pins, constants, absent);
  }
  return {boundary, pins, absent, stride, parameters, originOffset, issueContext,
    constants:constants.length ? constants : null};
}

async function readCapture(baseline, map) {
  const {old, rows, keys} = baseline;
  const id = old.id;
  const {boundary, pins, stride, parameters, issueContext, originOffset} = map;
  assert.deepEqual(parameters, old.parameters, id + " captured build parameters");
  assert.deepEqual(boundary.slice(1).sort(), keys, id + " raw boundary schema");
  const file = join(captureDirectory, id, "samples.raw");
  const bytes = stride * rows.length * 4;
  assert.equal((await stat(file)).size, bytes, id + " raw sample size");
  const raw = await readFile(file);
  assert.equal(raw.length, bytes, id + " raw sample size changed while reading");
  const word = (k, i) => raw.readUInt32LE(4 * (k * stride + i));
  const value = (k, {offset, words}) => {
    let bits = 0n;
    for (let j = words - 1; j >= 0; j--) bits = (bits << 32n) | BigInt(word(k, offset + j));
    return bits;
  };
  const boundaryIndex = new Map(boundary.map((key, i) => [key,i]));
  const wide = {}, origins = [];
  const pinMapping = coreMapping(keys);
  for (const [k, row] of rows.entries()) {
    const where = id + " T" + row.t;
    assert.equal(word(k, 0), row.t, where + " raw absolute cycle");
    for (const key of keys) {
      const observed = key === "bridge.prdata" && !word(k, boundaryIndex.get("bridge.psel")) ?
        null : word(k, boundaryIndex.get(key));
      assert.equal(observed, row.s[key], where + " raw " + key);
    }
    for (const [path, pin] of pins) {
      const observed = value(k, pin);
      assert.ok(observed < (1n << BigInt(pin.width)), where + " raw width overflow " + path);
      if (pin.width > 32 && observed > 0xffffffffn && !Object.hasOwn(wide, path))
        wide[path] = {cycle:row.t, width:pin.width, value:observed.toString(16)};
    }
    if (issueContext) {
      for (const owner of row.instructions) {
        if (owner.stage === "issue") continue;
        const offset = originOffset + 3 * units.indexOf(owner.unit);
        const sampled = [word(k, offset) - 1, word(k, offset + 1), word(k, offset + 2)];
        assert.deepEqual(sampled, [owner.issue, owner.pc, owner.word], where + " independent issue " + owner.unit);
        if (row.start) origins.push({cycle:row.t, unit:owner.unit, issue:sampled[0], pc:sampled[1], word:sampled[2]});
      }
    }
    for (const [key, path] of pinMapping) {
      assert.ok(pins.has(path), where + " raw capture has no " + path);
      assert.equal(value(k, pins.get(path)), BigInt(row.s[key]), where + " raw alias " + key + " / " + path);
    }
  }
  const digest = sha256(raw);
  const reportFile = join(captureDirectory, id, "comparison.json");
  assert.ok((await stat(reportFile)).size <= 2 ** 20, id + " oversized capture report");
  const report = JSON.parse(await readFile(reportFile));
  assert.equal(report.sampleSha256, digest, id + " capture sample fingerprint");
  assert.deepEqual(report.elf, old.elf, id + " capture ELF fingerprints");
  assert.equal(report.imageSha256, old.image_sha256, id + " capture image fingerprint");
  const log = join(captureDirectory, id, "run.log");
  assert.ok((await stat(log)).size <= 2 ** 20, id + " oversized run log");
  assert.equal(sha256(await readFile(log)), report.logSha256, id + " run log fingerprint");
  console.log(JSON.stringify({scene:id, rawSha256:digest, capturedPins:pins.size,
    unavailablePins:map.absent.size, boundary:{signals:keys.length, compared:rows.length * keys.length, mismatches:0}, wideSamples:wide,
    independentlyCheckedWindowOwners:origins, issueContextPresent:Boolean(issueContext)}));
  return {value, digest, logDigest:report.logSha256};
}

function checkedColumns(raw, captureMap) {
  assert.equal(raw.signals.length, raw.values.length, raw.id + " signal/column count");
  const seen = new Set();
  const ends = raw.meta.windows.map(([, last]) => last + 1);
  for (const [i, {path,width}] of raw.signals.entries()) {
    assert.ok(typeof path === "string" && path.length && !seen.has(path), raw.id + " duplicate or invalid pin " + path);
    seen.add(path);
    assert.ok(Number.isInteger(width) && width > 0 && width <= 4096, raw.id + " width " + path);
    const observed = captureMap.pins.get(path);
    assert.ok(observed, raw.id + " signal missing from independent capture " + path);
    assert.equal(width, observed.width, raw.id + " captured width " + path);
    let length = 0, window = 0;
    for (const [count, value] of raw.values[i]) {
      const where = raw.id + " " + path + " row " + length;
      assert.ok(Number.isSafeInteger(count) && count > 0 && length + count <= raw.cycles, where + " RLE length");
      assert.ok(typeof value === "string" && /^[0-9a-fxz]+$/.test(value) &&
        value.length <= Math.ceil(width / 4), where + " hex sample");
      if (/^[0-9a-f]+$/.test(value)) {
        assert.ok(BigInt("0x" + value) < (1n << BigInt(width)), where + " width overflow");
        if (width === 1) assert.match(value, /^[01]$/, where + " binary pin");
      }
      length += count;
      assert.ok(length <= ends[window], where + " RLE run crosses capture window");
      if (length === ends[window]) window++;
    }
    assert.equal(length, raw.cycles, raw.id + " incomplete column " + path);
  }
  for (const path of captureMap.pins.keys())
    assert.ok(seen.has(path), raw.id + " undisplayed captured pin " + path);
  for (const path of captureMap.absent.keys())
    assert.ok(!seen.has(path), raw.id + " unavailable sample published as observation " + path);
  return new Trace(raw);
}

function coreMapping(keys) {
  const debug = {
    iflush: "top.iflush",
    dcache_flush_busy: "top.dcache_flush_busy",
    dbg_fetch_pc: unitPath("ifu") + ".fetch_pc",
    dbg_mtval: unitPath("csr") + ".mtval_r",
    dbg_mcause: unitPath("csr") + ".mcause_r",
    dbg_mepc: unitPath("csr") + ".mepc_r",
    dbg_mcycle: unitPath("csr") + ".mcycle_r",
    dbg_minstret: unitPath("csr") + ".minstret_r",
    dispatch_fire: unitPath("dispatch") + ".dispatch_fire"
  };
  return keys.flatMap(key => {
    const [group, pin] = key.split(".");
    if (group === "m0") return [[key, "top.axi_" + pin]];
    if (group === "core") return [[key, debug[pin] ?? rtl + pin]];
    if (key === "reset.rst_core") return [[key, "top.rst"]];
    if (key === "reset.reset_vector" || (group === "tcm" && pin !== "state"))
      return [[key, "top." + pin]];
    if (group === "icache" || group === "dcache") return [[key, "top.g_" + group + ".u_" + group + "." + pin]];
    return [];
  });
}

function equalPin(trace, path, k, value, where) {
  const hex = trace.value(path, k);
  assert.ok(typeof hex === "string" && /^[0-9a-f]+$/.test(hex), where + " required sample " + path);
  assert.equal(BigInt("0x" + hex), BigInt(value), where + " " + path);
}

// With a contiguous capture from reset, the preceding issue for each unit
// is known at every edge. Rebuild the native little-endian probe rows from
// the SoC boundary and decoded core columns, including all wide limbs.
function checkContinuousCapture(raw, rows, trace, socDigest) {
  const socHash = createHash("sha256");
  const keys = Object.keys(raw.frames[0].delta);
  const columns = raw.signals.map(({path,width}) => [trace.column(path), Math.ceil(width / 32)]);
  const previous = new Map(units.map(unit => [unit, [0,0,0]]));
  const words = 1 + keys.length + columns.reduce((n,[,count]) => n + count, 0) + 3 * units.length;
  const buffer = Buffer.alloc(4 * words), hash = createHash("sha256");
  for (const {t,s,instructions} of rows) {
    let offset = 0;
    const put = value => { offset = buffer.writeUInt32LE(value, offset); };
    put(t);
    for (const key of keys) {
      if (key === "bridge.prdata" && !s["bridge.psel"]) {
        assert.equal(s[key], null);
        put(0);
      } else {
        assert.ok(Number.isInteger(s[key]), raw.id + " T" + t + " " + key);
        put(s[key]);
      }
    }
    if (socDigest) socHash.update(buffer.subarray(0,offset));
    for (const [column, count] of columns) {
      let bits = BigInt("0x" + column[t]);
      for (let j = 0; j < count; j++, bits >>= 32n) put(Number(bits & 0xffffffffn));
    }
    for (const context of previous.values()) context.forEach(put);
    hash.update(buffer);
    for (const {unit,issue,pc,word,stage} of instructions) {
      if (stage !== "issue") assert.deepEqual(previous.get(unit), [issue + 1, pc, word],
        raw.id + " T" + t + " prior " + unit + " issue");
    }
    for (const {unit,pc,word,stage} of instructions)
      if (stage === "issue") previous.set(unit, [t + 1, pc, word]);
  }
  assert.equal(hash.digest("hex"), raw.meta.provenance.rawSha256, raw.id + " full capture digest");
  if (socDigest) assert.equal(socHash.digest("hex"), socDigest, raw.id + " SoC capture digest");
}

function checkDatapath(raw, rows, trace) {
  checkContinuousCapture(raw, rows, trace);
  const [fetch, word, loop, narrow, csr, pass] = raw.meta.bookmarks.map(mark => mark.cycle);
  assert.deepEqual([fetch,word,loop,narrow,csr,pass], [4,61,115,147,198,210], "captured Datapath anchors");
  atPins(rows[0].s, {"reset.rst":1, "reset.rst_core":1, "straps.rst_n":1, "straps.boot_vector":boot,
    "reset.reset_vector":boot, "core.dbg_fetch_pc":boot, "core.dbg_mcycle":0, "core.dbg_minstret":0}, "T0 reset");
  const fire = (s,ch) => s["m0." + ch + "valid"] === 1 && s["m0." + ch + "ready"] === 1;
  assert.equal(rows.find(row => fire(row.s,"ar"))?.t, fetch, "first instruction refill");
  atPins(rows[fetch].s, {"m0.araddr":boot, "m0.arid":1, "m0.arlen":7,
    "xbar.ar_fire":1, "xbar.ar_g":0, "xbar.ar_t":2, "xbar.s0_art":2}, "SRAM boot fetch");
  atPins(rows[loop].s, {"icache.ibus_fire":1, "icache.hit":1, "icache.ibus_addr":boot + 0x94,
    "core.dispatch_fire":1, "core.bru_valid":1, "core.inst_addr":boot + 0xa0,
    ...Object.fromEntries(channels.map(ch => ["m0." + ch + "valid", 0]))}, "loop I-cache hit");
  assert.deepEqual([0,1,2].map(i => trace.int(unitPath("csr") + ".mscratch_r", csr + i)),
    [126,127,126], "mscratch set and clear");
  atPins(rows[csr].s, {"core.dispatch_fire":1, "core.csr_valid":1, "core.csr_retire":1,
    "core.inst_addr":boot + 0x6c}, "CSR dispatch and retirement");
  const issued = raw.instructions.filter(i => i.dispatch != null);
  assert.deepEqual(Object.keys(raw.disasm).map(pc=>parseInt(pc,16)).sort((a,b)=>a-b),
    Array.from({length:45},(_,i)=>boot+4*i), "45 static words including the speculative fail path");
  assert.equal(issued[0].dispatch, 18, "first dispatch after initial refill");
  assert.equal(issued.length, 53, "dispatch count excluding speculative fetches");
  assert.equal(issued.filter(i => i.retired).length, 52, "retired instruction count");
  assert.equal(issued.at(-1).dispatch, 213);
  assert.equal(issued.at(-1).complete, null, "repeated report store still in flight");
  atPins(rows[213].s, {"core.dbg_minstret":51,"core.retire_cnt":1,"core.bru_retire":1}, "final pre-edge state");
  atPins(rows[narrow].s, {"m0.rvalid":1,"m0.rready":1,"m0.rid":1}, "refill returns during halfword write");
  assert.deepEqual(["aw","w","b"].map(ch=>rows.filter(row=>fire(row.s,ch)).map(row=>row.t)),
    [[60,139,209],[61,147,210],[62,148,211]], "separate SRAM address, data and response handshakes");
  assert.equal(Number.parseInt(issued[0].pc,16), boot, "boot PC");
  assert.ok(issued.every(i => Number.parseInt(i.pc,16) !== boot + 0xa8), "fail path never dispatched");
  assert.ok(issued.some(i => Number.parseInt(i.pc,16) === boot + 16 && Number.parseInt(i.inst,16) === 0x0f002437),
    "LUI s0,0x0f002 dispatched");
  assert.deepEqual(issued.filter(i => i.unit === "lsu" && i.wb).map(i => Number.parseInt(i.wb.data,16)),
    [21,0xffffff04,0xff04,0xffffffff,0xff], "word, signed and unsigned narrow loads");

  // Each uncached store remains owned by the issuing LSU instruction until
  // the B handshake. The final report-loop dispatch has no bus request yet.
  const stores = [
    {pc:boot + 0x14, inst:0x01c42223, addr:report + 4, data:21, mask:15, mark:word},
    {pc:boot + 0x38, inst:0x00541423, addr:report + 8, data:0xffffff04, mask:3, mark:narrow},
    {pc:boot + 0xac, inst:0x00a42023, addr:report, data:1, mask:15, mark:pass}
  ];
  const memory = {"sram.mem_2000":0, "sram.mem_2004":0, "sram.mem_2008":0};
  let pending = null, completed = 0;
  for (const {t,s,instructions} of rows) {
    const where = datapath + " T" + t;
    const aw = fire(s,"aw"), w = fire(s,"w"), b = fire(s,"b");
    atPins(s, {...memory, "core.trap_valid":0, "xbar.aw_fire":+aw, "xbar.w_fire":+w,
      "xbar.b_fire":+b, "sram.w_fire":+w, "core.lsu_store_retire":+b}, where);
    assert.equal(Boolean(s["sram.a_en"] && s["sram.a_we"] && s["sram.a_ws"]), w, where + " array write");
    equalPin(trace,"top.clk",t,0,where);
    for (const ch of ["aw","w","b"])
      equalPin(trace,"top.g_dcache.u_dcache." + ch + "_fire",t,+fire(s,ch),where);
    if (s["dcache.u_start"] && s["core.dbus_write"]) {
      assert.ok(!pending && completed < stores.length, where + " uncached store start");
      const expected = stores[completed];
      const owner = issued.find(i => i.unit === "lsu" && i.dispatch < t && i.complete >= t &&
        Number.parseInt(i.pc,16) === expected.pc && Number.parseInt(i.inst,16) === expected.inst);
      assert.ok(owner?.retired, where + " dispatched LSU owner");
      assert.deepEqual([owner.rd,owner.wb,Number.parseInt(owner.addr,16)], [null,null,expected.addr],
        where + " store address and no register writeback");
      pending = {...expected, owner, start:t};
    }
    const active = Boolean(s["core.dbus_valid"] && s["core.dbus_write"]);
    assert.equal(active, Boolean(pending), where + " DBus write lifetime");
    if (!pending) {
      atPins(s, {"m0.awvalid":0, "m0.wvalid":0, "m0.bvalid":0}, where);
      continue;
    }
    const {pc,inst,addr,data,mask,mark,owner} = pending;
    assert.ok(instructions.some(i => i.unit === "lsu" && i.issue === owner.dispatch &&
      i.pc === pc && i.word === inst && i.stage === (b ? "retire" : "ex")), where + " current store");
    atPins(s, {"dcache.cacheable":0, "core.dbus_cbo":0, "core.dbus_addr":addr, "core.dbus_ready":+b}, where);
    equalPin(trace,unitPath("lsu") + ".dbus_wdata",t,data,where);
    equalPin(trace,unitPath("lsu") + ".dbus_wmask",t,mask,where);
    if (aw) {
      assert.ok(pending.start < t && pending.aw == null, where + " single AW grant");
      atPins(s, {"m0.awaddr":addr, "m0.awid":0, "m0.awlen":0, "xbar.s0_awt":2,
        "xbar.w_g":0, "xbar.w_t":2, "xbar.wr_busy":0, "m0.wvalid":1, "m0.wready":0}, where);
      pending.aw = t;
    }
    if (s["m0.wvalid"]) atPins(s, {"m0.wdata":data, "m0.wstrb":mask, "m0.wlast":1}, where);
    if (w || b) atPins(s, {"xbar.wr_busy":1, "xbar.wr_g":0, "xbar.wr_t":2}, where);
    if (w) {
      assert.ok(pending.aw < t && pending.w == null, where + " W after AW");
      assert.equal(t, mark, where + " store bookmark");
      const off = addr - boot, hi = (off >> 2) & 1;
      atPins(s, {"sram.w_busy":1, "sram.w_addr":off, "sram.w_hi":hi, "sram.a_idx":off >> 3,
        "sram.a_ws":mask << (4 * hi), "sram.a_wd":data, "sram.a_wd_hi":data}, where);
      // These are pre-edge samples. Only the following row sees the new bytes.
      memory["sram.mem_" + off.toString(16)] = mask === 3 ? data & 0xffff : data;
      pending.w = t;
    }
    if (b) {
      assert.ok(pending.w < t, where + " B after last W");
      atPins(s, {"sram.b_pend":1, "m0.bid":0, "m0.bresp":0}, where);
      assert.equal(owner.complete, t, where + " B and store retirement");
      completed++;
      pending = null;
    }
  }
  assert.equal(completed, stores.length, "word, halfword and report write responses");
  assert.ok(rows.length > pass + 3 && rows.slice(pass + 1).every(row => row.s["sram.mem_2000"] === 1),
    "PASS stable for at least three subsequent samples");
}

function checkLifecycle(raw, rows) {
  const {instructions, events, occupancy} = raw;
  const key = ({unit,pc,word}) => unit + ":" + pc + ":" + word;
  const rowKey = i => key({unit:i.unit, pc:Number.parseInt(i.pc,16), word:Number.parseInt(i.inst,16)});
  const segmentOf = new Map();
  const recordSegment = (id, k, where) => {
    assert.ok(Number.isInteger(id) && instructions[id]?.id === id, where + " instruction id");
    assert.ok(Number.isInteger(k) && rows[k], where + " sample index");
    if (!segmentOf.has(id)) segmentOf.set(id, rows[k].segment);
    assert.equal(rows[k].segment, segmentOf.get(id), where + " instruction crosses capture gap");
  };
  for (const [id, i] of instructions.entries()) {
    assert.equal(i.id, id, raw.id + " dense instruction id");
    for (const k of [i.fetch,i.data,i.head,i.dispatch,i.issue,i.complete,i.retire,i.killed,
      i.wb?.cycle,i.redirect?.cycle,i.fault?.cycle,...(i.stalls ?? [])]) {
      if (k != null) recordSegment(id, k, raw.id + " instruction " + id);
    }
  }
  const boundaryCompletions = new Map();
  for (const event of events) {
    const {cycle:k, absCycle, inst, kind} = event;
    const where = raw.id + " " + kind + " row " + k;
    assert.equal(absCycle, rows[k]?.t, where + " absolute cycle");
    if (inst != null) recordSegment(inst, k, where);
    if (kind === "dispatch") {
      const i = instructions[inst];
      assert.equal(i?.dispatch, k, where);
      assert.ok(rows[k].instructions.some(x => x.stage === "issue" && key(x) === rowKey(i)), where + " dispatch pins");
    }
    if (kind === "complete" && event.retired && inst == null) {
      const i = rows[k].instructions.find(x => x.stage === "retire" && x.unit === event.unit &&
        x.issue === event.issueAbsCycle);
      assert.ok(i && i.issue < raw.meta.windows[rows[k].segment][2], where + " cut-off completion");
      if (!boundaryCompletions.has(k)) boundaryCompletions.set(k, []);
      boundaryCompletions.get(k).push(key(i));
    }
    if (kind === "trap") assert.equal(rows[k].s["core.trap_valid"], 1, where + " trap request");
    if (kind === "redirect") {
      const word = Number.parseInt(event.pc,16);
      if (rows[k].s["core.csr_redirect_valid"]) assert.equal(word, rows[k].s["core.csr_redirect_pc"], where);
    }
  }

  const rowFields = [["dispatch","issue"], ["complete","retire"]];
  const indexed = rowFields.map(([field]) => {
    const byRow = new Map();
    for (const i of instructions) {
      const k = i[field];
      if (k == null || field === "complete" && !i.retired) continue;
      if (!byRow.has(k)) byRow.set(k, []);
      byRow.get(k).push(rowKey(i));
    }
    return byRow;
  });
  for (const [k, row] of rows.entries()) {
    for (const [idx, [,stage]] of rowFields.entries())
      assert.deepEqual([...(indexed[idx].get(k) ?? []),
        ...(stage === "retire" ? boundaryCompletions.get(k) ?? [] : [])].sort(),
        row.instructions.filter(i => i.stage === stage).map(key).sort(),
        raw.id + " T" + row.t + " lifecycle " + stage);
  }
  for (const [path, column] of Object.entries(occupancy)) {
    assert.equal(column.length, rows.length, raw.id + " occupancy window count " + path);
    for (const [k, occupants] of column.entries()) {
      for (const {inst,slot,fetch} of occupants) {
        const where = raw.id + " T" + rows[k].t + " occupancy " + path;
        if (fetch != null) {
          const entry = raw.fetches[fetch];
          assert.equal(entry?.id, fetch, where + " fetch id");
          assert.equal(rows[entry.cycle]?.segment, rows[k].segment, where + " fetch crosses capture gap");
        }
        if (inst == null) {
          assert.ok(fetch != null && slot === "pend", where + " unknown instruction owner");
          continue;
        }
        recordSegment(inst, k, where);
        const i = instructions[inst];
        if (slot === "exec" && path === unitPath(i.unit)) assert.ok(rows[k].instructions.some(x =>
          x.stage !== "issue" && key(x) === rowKey(i)), where + " execution pins");
      }
    }
  }
}

function checkPeer(peer, state, mie, globalEnable, where) {
  assert.ok(Array.isArray(peer.peripherals) && Array.isArray(peer.interrupts), where + " peer shape");
  const axi = transfers(state);
  const bridge = apb(state);
  const targets = ["clint","plic","sram","apb","nor-xip","sdram","tcm","boot-rom","unmapped"];
  const apbNames = {norctl:"nor-control",dmactl:"dma-control",sys:"sysctrl"};
  assert.equal(peer.peripherals.length, axi.length + Number(Boolean(bridge)), where + " peripheral coverage");
  for (const {m,ch,target,fire,endsTransaction} of axi) {
    const master = "M" + m, channel = ch.toLowerCase();
    const matches = peer.peripherals.filter(p => p.detail?.bus === "axi" &&
      p.detail.master === master && p.detail.channel === ch);
    assert.equal(matches.length, 1, where + " " + master + " " + ch);
    const [entry] = matches;
    assert.equal(entry.name, targets[target] ?? "unresolved", where + " AXI target");
    assert.equal(entry.request, true, where + " AXI request");
    assert.equal(entry.accepted, fire, where + " AXI handshake");
    assert.equal(entry.wait, !fire, where + " AXI wait");
    assert.equal(entry.completion, endsTransaction ? "response" : null, where + " AXI completion");
    assert.equal(entry.detail.targetIndex, target, where + " AXI target index");
    assert.equal(entry.detail.owner, m === 0 ? "cpu" : "dma", where + " AXI master owner");
    const prefix = master.toLowerCase() + ".";
    for (const [pin,value] of Object.entries(state)) {
      if (pin.startsWith(prefix + channel)) assert.equal(entry.detail[pin.slice(prefix.length)],value,where + " peer " + pin);
    }
  }
  if (bridge) {
    const matches = peer.peripherals.filter(p => p.detail?.bus === "apb");
    assert.equal(matches.length,1,where + " APB coverage");
    const [entry] = matches;
    assert.equal(entry.name,apbNames[bridge.id] ?? bridge.id,where + " APB target");
    assert.equal(entry.request,true,where + " APB request");
    assert.equal(entry.accepted,bridge.fire,where + " APB handshake");
    assert.equal(entry.wait,bridge.access && !bridge.ready,where + " APB wait");
    assert.equal(entry.completion,bridge.fire ? "apb-access" : null,where + " APB completion");
    atPins(entry.detail,{slot:bridge.slot, access:bridge.access, ready:bridge.ready, write:bridge.write,
      addr:bridge.offset, wdata:state["bridge.pwdata"], wstrb:state["bridge.pstrb"],
      rdata:state["bridge.prdata"]},where + " APB detail");
  }
  const machineIrqs = [["timer",7],["software",3],["external",11]];
  const deviceIrqs = ["uart","nor","gpio","spi","i2c","dma"];
  const irq = name => {
    const matches = peer.interrupts.filter(i => i.source === name);
    assert.equal(matches.length,1,where + " IRQ " + name);
    return matches[0];
  };
  assert.equal(peer.interrupts.length,machineIrqs.length + deviceIrqs.length,where + " IRQ coverage");
  for (const [name,cause] of machineIrqs) {
    const entry = irq(name);
    const delivered = state["core.irq_" + name] === 1;
    atPins(entry,{pending:name === "software" ? Boolean(state["clint.msip"]) : delivered,
      enabled:Boolean(mie & (1n << BigInt(cause))), claimed:null, delivered},where + " IRQ " + name);
    assert.equal(entry.detail.globalEnable, globalEnable, where + " machine interrupt enable");
    assert.equal(entry.detail.trap, Boolean(state["core.trap_valid"] &&
      state["core.trap_mcause"] === 0x80000000 + cause),where + " IRQ trap " + name);
  }
  atPins(irq("external").detail,{bestId:state["plic.best_id"], threshold:state["plic.threshold"],
    claimFire:Boolean(state["plic.claim_fire"]), completeWrite:Boolean(state["plic.wr_complete"] && state["plic.w_fire"])},where + " PLIC detail");
  for (const [index,name] of deviceIrqs.entries()) {
    const entry = irq(name), mask = 1 << index, number = index + 1;
    const selected = state["plic.best_id"] === number;
    atPins(entry,{pending:Boolean(state["plic.pending"] & mask), enabled:Boolean(state["plic.enable"] & mask),
      claimed:Boolean(state["plic.claimed"] & mask), delivered:Boolean(selected && state["core.irq_external"])},
    where + " PLIC source " + name);
    atPins(entry.detail,{id:number, level:Boolean(state["plic." + name + "_irq"]),
      priority:state["plic.prio" + number], claimFire:Boolean(selected && state["plic.claim_fire"])},
    where + " PLIC source detail " + name);
  }
  for (const namespace of ["dma","nor","sdram"]) {
    const prefix = namespace + ".";
    const expected = Object.fromEntries(Object.entries(state)
      .filter(([key]) => key.startsWith(prefix)).map(([key,value]) => [key.slice(prefix.length),value]));
    assert.deepEqual(peer.deviceState[namespace], expected, where + " " + namespace + " state");
  }
}

function checkRecordTable(table, rows, where, many = false) {
  assert.deepEqual(Object.keys(table), ["records","refs"], where + " table fields");
  const {records, refs} = table;
  assert.ok(Array.isArray(records) && Array.isArray(refs) && refs.length === rows.length, where + " shape");
  assert.equal(new Set(records.map(record => JSON.stringify(record))).size, records.length, where + " duplicate records");
  let next = 0;
  function match(ref, item) {
    assert.ok(Number.isSafeInteger(ref) && ref >= 0 && ref < records.length &&
      ref <= next && records[ref] === item, where + " invalid index, first-use order or mapping");
    if (ref === next) next++;
  }
  for (const [i,row] of rows.entries()) {
    if (many) {
      assert.ok(Array.isArray(refs[i]) && refs[i].length === row.length, where + " row " + i);
      row.forEach((item,j) => match(refs[i][j], item));
    } else match(refs[i], row);
  }
  assert.equal(next, records.length, where + " unused records");
}

function checkedDecode(input, id, publicMode) {
  // --capture also accepts an archived v1 export with two independent peer copies.
  if (!publicMode && input.schema === "proto-soc-core/v1") return decodeCompanion(input);
  assert.equal(input.schema, "proto-soc-core/v2", id + " compact companion");
  const {frames, meta:{peer}} = input;
  assert.deepEqual(Object.keys(frames), ["keys","delta","instructions"], id + " no frame peer or duplicate cycles");
  assert.deepEqual(Object.keys(peer), ["peripherals","interrupts","deviceState"], id + " single peer store");
  assert.deepEqual(Object.keys(peer.deviceState), ["dma","nor","sdram"], id + " device tables");
  const raw = decodeCompanion(input);
  assert.ok(decodeCompanion(input) === raw && decodeCompanion(raw) === raw, id + " repeated decoding");
  if (publicMode && baselines[id])
    assert.equal(sha256(JSON.stringify(raw)), companionDigests[id], id + " complete b031880a companion");
  const samples = raw.meta.peer;
  checkRecordTable(input.values, raw.values, id + " signal columns");
  checkRecordTable(frames.instructions, raw.frames.map(f => f.instructions), id + " owners", true);
  for (const name of ["peripherals","interrupts"])
    checkRecordTable(peer[name], samples.map(p => p[name]), id + " " + name, true);
  for (const [name,table] of Object.entries(peer.deviceState))
    checkRecordTable(table, samples.map(p => p.deviceState[name]), id + " " + name);
  assert.deepEqual(frames.keys, Object.keys(raw.frames[0].delta), id + " boundary dictionary");
  for (const [i,frame] of raw.frames.entries()) {
    assert.ok(frame.peer === samples[i], id + " shared peer row " + i);
    const pairs = frames.delta[i], entries = Object.entries(frame.delta);
    assert.ok(Array.isArray(pairs) && pairs.length === 2 * entries.length, id + " delta shape " + i);
    for (const [j,[key,value]] of entries.entries()) {
      const index = pairs[2*j];
      assert.ok(Number.isSafeInteger(index) && frames.keys[index] === key && Object.is(pairs[2*j+1], value),
        id + " delta mapping " + i + " " + key);
    }
  }
  return raw;
}

function checkCompanion(raw, baseline, captureMap, observed) {
  const {old, rows, keys} = baseline;
  const {meta} = raw;
  const id = old.id;
  assert.equal(raw.schema, "proto-soc-core/v1");
  assert.equal(raw.id, id);
  assert.equal(meta.socScene, id);
  for (const field of ["soc","core","flags","parameters","verilator","compiler","sample","elf",
    "source_sha256","stimulus_sha256","image_sha256"])
    assert.deepEqual(meta[field], old[field], id + " provenance " + field);
  assert.equal(meta.rtl_revision, core, id + " pipeline RTL revision");
  assert.equal(meta.architecture, "single-issue", id + " architecture");
  assert.equal(meta.cyclesSimulated, old.cycles, id + " simulation duration");
  if (observed) {
    assert.equal(meta.provenance.rawSha256, observed.digest, id + " raw provenance");
    assert.equal(meta.provenance.logSha256, observed.logDigest, id + " run log provenance");
  } else {
    assert.match(meta.provenance.rawSha256, /^[0-9a-f]{64}$/, id + " raw provenance format");
    assert.match(meta.provenance.logSha256, /^[0-9a-f]{64}$/, id + " log provenance format");
  }
  assert.equal(meta.signalCoverage.captured, captureMap.pins.size, id + " signal coverage");
  assert.equal(meta.signalCoverage.requested, captureMap.pins.size + captureMap.absent.size, id + " requested coverage");
  assert.equal(meta.signalCoverage.unavailable.length, captureMap.absent.size, id + " unavailable ledger length");
  assert.deepEqual(new Map(meta.signalCoverage.unavailable.map(({path,width}) => [path,width])),
    new Map([...captureMap.absent].map(([path,pin]) => [path,pin.width])), id + " unavailable pin ledger");
  const widthChanges = [...captureMap.pins].filter(([,p]) => p.width !== p.referenceWidth)
    .map(([path,pin]) => ({path,reference:pin.referenceWidth,observed:pin.width}));
  assert.deepEqual(meta.signalCoverage.widthDifferences, widthChanges, id + " native width differences");
  assert.equal(raw.cycles, rows.length);
  assert.equal(raw.frames.length, rows.length);
  assert.equal(meta.peer.length, rows.length, id + " peer frame count");
  assert.deepEqual(meta.absCycles, rows.map(r => r.t), id + " absolute cycles");
  assert.deepEqual(meta.bookmarks, old.bookmarks.map(([cycle,labelZh,labelEn]) => ({cycle,labelZh,labelEn})), id + " bookmarks");
  let start = 0;
  const windows = old.windows.map(([first,last]) => {
    const end = start + last - first;
    const row = [start,end,first,last];
    start = end + 1;
    return row;
  });
  assert.deepEqual(meta.windows, windows, id + " windows");

  const origins = [];
  for (const [k,row] of rows.entries()) {
    row.instructions.forEach((instruction, i) => {
      if (instruction.issue >= windows[row.segment][2]) return;
      const issueRow = meta.absCycles.indexOf(instruction.issue);
      origins.push({window:row.segment, evidenceRow:k, evidenceInstruction:i,
        issueRow:issueRow < 0 ? null : issueRow, issueWindow:rows[issueRow]?.segment ?? null});
    });
  }
  // The ledger records the first sampled evidence for each prior issue in a window.
  const seen = new Set();
  const firstEvidence = origins.filter(origin => {
    const i = rows[origin.evidenceRow].instructions[origin.evidenceInstruction];
    const key = [origin.window, i.unit, i.issue].join("/");
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  assert.deepEqual(meta.windowIssueOrigins, firstEvidence, id + " window issue origin ledger");
  const constants = meta.signalCoverage.compileTimeConstants;
  checkSignalManifest(id, captureMap.pins, constants, captureMap.absent);
  if (observed) assert.deepEqual(constants, captureMap.constants, id + " raw constant manifest");
  for (const path of wideParameters) assert.ok(constants.includes(path), id + " wide constant " + path);
  const trace = checkedColumns(raw, captureMap);
  for (const path of constants) {
    const values = trace.column(path);
    assert.ok(values.every(value => value === values[0]), id + " invariant compile-time pin " + path);
  }
  checkLifecycle(raw, rows);
  const mapping = coreMapping(keys);
  let state;
  for (const [k, row] of rows.entries()) {
    const where = id + " T" + row.t;
    const frame = raw.frames[k];
    assert.equal(frame.t, k, where + " frame index");
    assert.equal(frame.absCycle, row.t, where + " frame absolute cycle");
    if (row.start) {
      assert.deepEqual(Object.keys(frame.delta).sort(), keys, where + " complete snapshot");
      state = {};
    }
    Object.assign(state, frame.delta);
    assert.deepEqual(state, row.s, where + " boundary");
    for (const [key, path] of mapping) equalPin(trace, path, k, row.s[key], where + " " + key);
    assert.deepEqual(frame.instructions, row.instructions, where + " sampled instruction ownership");
    if (observed) {
      for (const [path, pin] of captureMap.pins)
        equalPin(trace, path, k, observed.value(k, pin), where + " independent raw");
    }
    assert.deepEqual(meta.peer[k], frame.peer, where + " peer consumed by UI");
    const graph = describe(row, english);
    const reverse = new Set();
    for (const transfer of graph.axi) {
      const upstream = transfer.m === 0 ? "core-xbar" : "dma-xbar";
      assert.ok(graph.edges.some(edge => edge.id === upstream), where + " AXI graph master edge");
      if (!["R", "B"].includes(transfer.ch)) continue;
      reverse.add(upstream);
      if (transfer.fire && transfer.id) reverse.add("xbar-" + transfer.id);
    }
    assert.deepEqual(graph.reverse, reverse, where + " AXI graph response direction");
    const mie = BigInt("0x" + trace.value(unitPath("csr") + ".mie_val", k));
    const globalEnable = trace.bit(unitPath("csr") + ".mie_r", k);
    checkPeer(frame.peer, row.s, mie, globalEnable, where);
  }
  if (id === datapath) {
    assert.equal(meta.boot, old.boot, id + " boot vector");
    assert.equal(meta.provenance.logSha256, old.log_sha256, id + " shared run");
    checkDatapath(raw, rows, trace);
  }
  return trace;
}

function signalDigest(columns) {
  return sha256(JSON.stringify(columns.sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0)));
}

function checkSignalManifest(id, pins, constants, absent) {
  const pathDigest = paths => sha256(JSON.stringify([...paths].sort()));
  assert.ok(Array.isArray(constants), id + " compile-time constant ledger");
  assert.equal(constants.length, 161, id + " compile-time constant count");
  assert.equal(pathDigest(constants), constantPathsDigest, id + " compile-time constant paths");
  for (const path of constants) assert.ok(pins.has(path), id + " constant pin " + path);
  assert.equal(pins.size - constants.length, 1392, id + " dynamic signal count");
  assert.equal(absent.size, 22, id + " unavailable generate index count");
  assert.equal(pathDigest(absent.keys()), generatePathsDigest, id + " unavailable generate index paths");
}

function normalizedSample(sample) {
  return typeof sample === "string" && /^[0-9a-f]+$/.test(sample) ? BigInt("0x" + sample).toString(16) : sample;
}

function publicCaptureMap(raw, widths) {
  const absent = new Map(raw.meta.signalCoverage.unavailable.map(({path,width}) => [path,{width}]));
  const pins = new Map(raw.signals.map(({path,width}) => [path, {width, referenceWidth:widths.get(path)}]));
  assert.equal(pins.size, 1553, raw.id + " sampled signal count");
  assert.equal(absent.size, 22, raw.id + " unavailable generate indices");
  for (const [path, {width}] of absent) {
    assert.equal(width, widths.get(path), raw.id + " unavailable pin " + path);
    assert.ok(!pins.has(path), raw.id + " overlapping coverage " + path);
  }
  for (const [path, pin] of pins) assert.ok(pin.referenceWidth, raw.id + " reference pin " + path);
  assert.equal([...pins.values()].filter(pin => pin.width > 32).length, 22, raw.id + " wide pins");
  for (const path of wideParameters) assert.equal(pins.get(path)?.width, 128, raw.id + " " + path);
  for (let i = 0; i < 32; i++)
    assert.equal(pins.get(unitPath("regfile") + ".regs[" + i + "]")?.width, 32, raw.id + " GPR " + i);
  return {pins, absent};
}

const widths = await readAsset();
const legacy = await Promise.all(Object.keys(baselines).map(readReplay));
const total = (fn, scenes = legacy) => scenes.reduce((n, item) => n + fn(item), 0);
assert.equal(total(x => x.rows.length), 1486);
assert.equal(total(x => x.old.windows.length), 19);
assert.equal(total(x => x.old.bookmarks.length), 23);
assert.equal(total(x => x.windowOwners.length), 8);
for (const {old, rows, keys, windowOwners, digest} of legacy) {
  if (mode === "--public") continue;
  console.log(JSON.stringify({scene:old.id, frames:rows.length, windows:old.windows,
    bookmarks:old.bookmarks, fullCycles:old.cycles, boundarySignals:keys.length, digest,
    elf:old.elf, source:old.source_sha256, stimulus:old.stimulus_sha256, image:old.image_sha256, windowOwners}));
}

if (mode === "--capture" || mode === "--raw-only") {
  const captureMap = await readCaptureMap(widths);
  console.log(JSON.stringify({captureUnavailable:[...captureMap.absent]}));
  for (const baseline of legacy) {
    baseline.observed = await readCapture(baseline, captureMap);
  }
  if (mode === "--capture") {
    assert.ok(captureMap.issueContext, "capture has no independent prior-issue context");
    if (companionDirectory) await checkPrograms(captureMap, companionDirectory);
    await checkPrograms(captureMap);
  }
} else if (mode === "--public") {
  await checkPrograms(null);
  await checkWideCoreSync(widePrograms);
  await checkSinglePrograms(basicPrograms);
  await checkSinglePrograms(peripheralPrograms);
}

// Only the DOM calls made by the peer inspector are provided. Each assertion
// reads the actual text and navigation state emitted by the drilldown module.
function mountPeer(drilldown, architecture, program) {
  const nodes = new Map();
  class Element {
    children = [];
    dataset = {};
    attributes = new Map();
    textContent = "";
    append(...entries) {
      this.children.push(...entries);
      for (const entry of entries) if (entry.id) nodes.set(entry.id, entry);
    }
    replaceChildren() {
      for (const child of this.children) {
        child.replaceChildren();
        if (child.id) nodes.delete(child.id);
      }
      this.children.length = 0;
    }
    setAttribute(key, value) { this.attributes.set(key, String(value)); }
    getAttribute(key) { return this.attributes.get(key); }
    removeAttribute(key) { this.attributes.delete(key); }
    toggleAttribute(key, force) {
      const present = this.attributes.has(key);
      const enabled = force === undefined ? !present : Boolean(force);
      if (enabled && !present) this.setAttribute(key, "");
      if (!enabled && present) this.removeAttribute(key);
      return enabled;
    }
    get firstElementChild() { return this.children[0]; }
    get lastElementChild() { return this.children.at(-1); }
    getComputedTextLength() { return this.textContent.length * 8; }
    addEventListener() {}
    focus() { document.activeElement = this; }
    querySelector(key) {
      assert.equal(this.id, "traceSelect");
      assert.equal(key, '[value="soc"]');
      return socOption;
    }
    after() {}
    before() {}
  }
  const socOption = new Element();
  for (const id of ["traceSelect","inspectorPanel","inspector","prevBtn","nextBtn","cycleSlider","themeBtn","cycleLabel","canvasCycle","inspectorRail"]) {
    const element = new Element();
    element.id = id;
    nodes.set(id, element);
  }
  const get = id => nodes.get(id) ?? null;
  globalThis.document = {createElement:() => new Element(), createElementNS:() => new Element(), getElementById:get,
    documentElement:{dataset:{theme:"light"}}};
  globalThis.window = {addEventListener() {}};
  const app = new Element();
  const appNodes = new Map([".mc-canvas-nav",".si-cycle-band",".si-cycle-band > strong",".timeline-tools",
    ".si-evidence"].map(selector => [selector,new Element()]));
  app.querySelector = selector => appNodes.get(selector) ?? null;
  const link = new Element();
  const player = {program, source:"soc", k:0, onCycle() {}, stop() {},
    replay:{isOpen:() => false},
    seek(k) {
      this.k = k;
      this.onCycle(program.frames[k], k);
    }
  };
  const graph = {nodeEls:new Map([["proto_core_nic400",{g:new Element(),node:{w:160}}]]),linkEls:new Map()};
  drilldown.mount({app,player,architecture,graph},link);
  const render = k => {
    player.k = k;
    player.onCycle(program.frames[k], k);
    const target = new URL(link.href, "http://localhost/docs/visual/pipeline.html");
    assert.equal(target.searchParams.get("t"), String(program.trace.meta.absCycles[k]));
    assert.equal(target.searchParams.get("scene"), program.trace.meta.socScene);
    assert.equal(target.searchParams.get("mode"), "replay");
    assert.equal(get("socCoreReturn").href, link.href);
    assert.equal(get("socCoreInspectorReturn").href, link.href);
    assert.equal(get("socCoreAxiBadge").getAttribute("href"), link.href);
    assert.equal(get("prevBtn").disabled, k === 0);
    assert.equal(get("nextBtn").disabled, k === program.trace.cycles - 1);
    assert.equal(get("socCorePrev").disabled, k === 0);
    assert.equal(get("socCoreNext").disabled, k === program.trace.cycles - 1);
    return get("socCorePeerSummary").children.map(el => el.textContent);
  };
  render.get = get;
  render.clickEarlier = (from, to, parentId = "socCorePeerSummary") => {
    render(program.trace.meta.absCycles.indexOf(from));
    const control = get(parentId)?.children.find(el => Number(el.dataset.absCycle) === to);
    assert.equal(control?.type, "button", "T" + from + " earlier control T" + to);
    assert.equal(typeof control.onclick, "function", "T" + to + " earlier control handler");
    control.onclick();
    assert.equal(program.trace.meta.absCycles[player.k], to, "earlier control selected absolute cycle");
    assert.equal(new URL(link.href, "http://localhost/").searchParams.get("t"), String(to));
    if (parentId === "socCoreApb")
      assert.equal(document.activeElement, get("socCoreInspectAxi"), "APB source jump returned inspector focus");
  };
  return render;
}

function checkRenderedPeer(t, text, issues) {
  const joined = text.join("\n");
  if (t === 39762) {
    assert.match(joined,/TRAP.*mcause=0x80000007.*mepc=0x30000494.*CSR redirect request.*0x30000080/i);
    assert.doesNotMatch(joined,/^Issue ·/m);
  } else if (t === 56138) {
    assert.match(joined,/M0 · R · PLIC · Handshake/);
    assert.match(joined,/IRQ · uart · pending=1 · enabled=1 · claimed=0/);
    assert.match(joined,/T56139 · IRQ UART · claimed=1 · LSU writeback/);
    assert.doesNotMatch(joined,/NOR XIP/);
  } else if (t === 36819) {
    assert.match(joined,/Retire · LSU · cbo\.clean/i);
    assert.match(joined,/No channel record at this cycle/);
    assert.match(joined,/Earlier in this window · T36816 · M0 · W · SDRAM/);
    assert.match(joined,/Earlier in this window · T36818 · M0 · B · SDRAM/);
  } else if (t === 48105) {
    assert.match(joined,/M0 · R · APB Bridge · Handshake/);
    if (/\bM1\b/.test(joined)) issues.push("T48105 displays DMA M1 in core inspector");
  }
}

function checkRenderedDatapath(render, rows, k, where) {
  const {s,t,datapath:{aw}} = rows[k];
  const panel = render.get("socCorePeerSummary");
  const lines = panel.children.filter(el => el.dataset.channel);
  const axi = transfers(s);
  assert.equal(lines.length, axi.length, where + " current channels");
  if (t===60 || t===61 || t===62) {
    const channel = ["AW","W","B"][t-60];
    const route = render.get("socCoreRoute").textContent;
    assert.ok(route.startsWith(channel+" · "), where + " current write channel");
    assert.ok(route.includes(t===62 ? "16 KiB SRAM → AXI4 Xbar → Core (M0)" :
      "Core (M0) → AXI4 Xbar → 16 KiB SRAM"), where + " CPU write route");
    const badge=render.get("socCoreAxiBadge").getAttribute("aria-label");
    assert.match(badge,/sw t3,4\(s0\).*0x0f002004/);
    if (t===60) assert.match(badge,/AW M0 → SRAM ✓.*W Wait/);
    if (t===61) assert.match(badge,/W M0 → SRAM ✓.*AW T60.*WDATA 0x00000015.*WSTRB 0xf/);
    if (t===62) assert.match(badge,/B SRAM → M0 ✓.*BRESP=0/);
  }
  for (const {ch,fire,target,value} of axi) {
    const line = lines.find(el => el.dataset.channel === ch);
    assert.equal(line?.dataset.accepted, String(fire), where + " " + ch + " handshake");
    const text = line.textContent;
    assert.ok(text.includes(fire ? "Handshake" : "Wait"), where + " " + ch + " status");
    assert.equal(text.includes("SRAM"), target === 2, where + " " + ch + " target");
    if (ch === "B") assert.ok(text.includes("BRESP=" + value), where + " response");
    else assert.ok(text.includes(hex(value)), where + " " + ch + " value");
    if (ch === "W") assert.ok(text.includes("WSTRB=" + hex(s["m0.wstrb"],1)), where + " strobes");
    if (ch === "W" || ch === "B") {
      if (aw) assert.ok(text.includes("AW T" + aw.t) && text.includes(hex(aw.address)), where + " accepted AW");
      else assert.doesNotMatch(text, /AW T/, where + " W before grant");
    }
  }
  const cache = render.get("socCoreCache")?.textContent ?? "";
  assert.equal(cache.includes("I-Cache hit"), Boolean(s["icache.hit"] && s["icache.ibus_fire"]), where);
  assert.equal(cache.includes("D-Cache uncached"), Boolean(s["dcache.u_start"] && !s["dcache.cacheable"] &&
    s["core.dbus_valid"]), where);
  assert.equal(Boolean(render.get("socCorePass")), s["sram.mem_2000"] === 1, where + " sampled PASS");
  const array = render.get("socCoreSram");
  assert.equal(Boolean(array), Boolean(s["sram.w_fire"]), where + " write edge");
  if (array) assert.ok(array.textContent.includes("a_ws=" + hex(s["sram.a_ws"],2)), where + " SRAM lanes");
  if (array || s["xbar.b_fire"]) {
    const value = s["sram.mem_" + (aw.address - boot).toString(16)];
    assert.ok(render.get("socCoreMemory")?.textContent.includes("SRAM[" + hex(aw.address) + "] = " + hex(value)),
      where + " pre-edge SRAM word");
    render.clickEarlier(t, aw.t);
    if (s["xbar.b_fire"]) {
      const beat = rows.find(row => row.t > aw.t && row.t < t && row.s["sram.w_fire"]);
      assert.ok(beat, where + " earlier W handshake");
      render.clickEarlier(t, beat.t);
    }
  }
}

function checkRenderedApb(render, k, sample, where) {
  const text = render(k).join("\n");
  assert.doesNotMatch(text, /\bM1\b/, where + " core inspector ownership");
  const panel = render.get("socCoreApb");
  const badge = render.get("socCoreAxiBadge").getAttribute("aria-label");
  if (!sample) {
    assert.equal(panel, null, where + " no APB panel");
    assert.doesNotMatch(badge, /APB [→←·]/, where + " no APB badge");
    if (where === "dma-coherence T48105") {
      assert.doesNotMatch(text, /SDRAM/, where + " DMA R excluded from CPU inspector");
      assert.match(badge, /R APB Bridge → M0/, where + " CPU R badge");
      assert.doesNotMatch(badge, /M1|SDRAM/, where + " DMA R excluded from CPU badge");
    }
    return;
  }
  const {target, phase, origin, access, ready, offset, slot, write, value, thrByte, wstrb, m0Handshake} = sample;
  assert.equal(panel?.dataset.phase, phase, where + " APB panel phase");
  assert.equal(panel.dataset.origin, origin ? "M0" : "unconfirmed", where + " APB panel ownership");
  const uartWrite = where === "timer-uart T98902";
  const operation = write ? (sample.fire ? "Write " : "Write data ") +
    (thrByte === null ? hex(value) : hex(thrByte, 2)) : sample.fire ? "Read " + hex(value) : "Read";
  const state = {setup:"Setup",wait:"Wait",access:"Handshake"}[phase];
  const route = sample.fire ? (write ? "APB → " : "APB ← ") : "APB · ";
  const activity = route + target + " · " + operation + " · " + state;
  const source = origin ? "Source M0" : "Source unconfirmed";
  assert.equal(render.get("socCoreApbActivity")?.textContent, activity + " · " + source, where + " APB text");
  assert.ok(badge.includes(activity) && (origin || badge.includes(source)), where + " APB badge text");
  const pins = panel.children.map(node => node.textContent).join("\n");
  for (const fact of ["PADDR=" + hex(offset, 3), "PSEL[" + slot + "]=1", "PENABLE=" + Number(access),
    "PREADY=" + Number(ready), ...(write ? ["PSTRB=" + wstrb] : [])])
    assert.ok(pins.includes(fact), where + " APB inspector " + fact);
  assert.equal(pins.includes("M0 · No new AXI handshake at this cycle"), !m0Handshake, where + " APB versus current AXI");
  const buttons = panel.children.filter(node => node.type === "button");
  const sources = origin ? [[origin.sourceAbsCycle, write ? "AW" : "AR"],
    ...(write ? [[origin.writeDataAbsCycle,"W"]] : [])] : [];
  assert.deepEqual(buttons.map(node => Number(node.dataset.absCycle)), sources.map(([t]) => t), where + " APB source buttons");
  for (const [i, [t, channel]] of sources.entries()) {
    const button = buttons[i];
    assert.ok(button.textContent.includes("T" + t + " · M0 · " + channel + " · APB Bridge · Handshake"),
      where + " APB source text T" + t);
    assert.ok(button.textContent.includes(hex(channel === "W" ? value : origin.bridgeAddress)), where + " APB source value");
  }
  if (uartWrite) {
    assert.match(pins, /THR · PADDR=0x000.*PSTRB=1/);
    assert.match(text, /M0 · No channel record at this cycle/);
    render.clickEarlier(98902, 98899, "socCoreApb");
    render.clickEarlier(98902, 98900, "socCoreApb");
  }
}

async function checkPrograms(captureMap, archive = null) {
  // The optional archived v1/v2 directory and original raw runs cover four
  // scenes. Always exercise all five public files, even with --capture.
  const scenes = archive ? legacy : [...legacy, await readReplay(datapath)];
  globalThis.location = new URL("http://localhost/?lang=en");
  const {createPipelineProgram} = await import("../js/single-issue-program.js");
  const {bindCacheTopology} = await import("../js/single-cache.js?v=split-cache-1");
  const {openDrilldown} = await import("../js/soc-core-pipeline.js?v=uxm1");
  const topology = await load("single-issue/topology");
  assert.equal(topology.revision, core);
  const model = new Model(await load("structure"));
  bindCacheTopology(topology);
  const internalNodes = new Map(Object.entries(topology.nodes).map(([id,node]) => [
    id, {...node, module:node.symbol, tracePath:node.rtlPath, architecture:"single-issue",
      registerBank:node.symbol === "regfile" ? {hardwiredZero:true} : undefined}
  ]).filter(([,node]) => internalType(node)));
  assert.equal(internalNodes.size, 11);
  const internalModel = {nodeById:internalNodes};
  const caches = Object.entries(cacheMachines).map(([type,spec]) => {
    const node = topology.nodes["top.g_" + type + ".u_" + type];
    const path = (node.cacheIntegration ?? node).rtlPath;
    return {type, path, machine:bindMachine(spec,path,core)};
  });
  // openDrilldown updates the bookmark before the inspector mounts.
  globalThis.history = {replaceState() {}};
  const uiIssues = [];
  const apbTotals = {setup:0, wait:0, access:0, unconfirmed:0};
  let companionBytes = 0, referenceSignals;
  for (const baseline of scenes) {
    const id = baseline.old.id;
    const file = archive ? join(archive, id + ".json") : data("proto-soc/core-traces/" + id);
    assert.ok((await stat(file)).size <= 32 * 2 ** 20, id + " oversized companion");
    const bytes = await readFile(file);
    if (id === datapath) assert.equal(sha256(bytes), datapathCompanion, id + " pinned compact companion");
    companionBytes += bytes.length;
    const input = JSON.parse(bytes);
    const raw = checkedDecode(input, id, !archive);
    if (id === "timer-uart") referenceSignals = raw.signals;
    if (id === datapath) assert.deepEqual(raw.signals, referenceSignals, id + " native paths and widths");
    const observed = baseline.observed;
    const publishedMap = archive ? null : publicCaptureMap(raw, widths);
    const activeMap = observed ? captureMap : publishedMap;
    const trace = checkCompanion(raw, baseline, activeMap, observed);
    const {samples:apbSamples, counts:apbCounts} = checkApb(raw, baseline);
    for (const phase of ["setup","wait","access"]) apbTotals[phase] += apbCounts[phase];
    apbTotals.unconfirmed += apbCounts.unconfirmed.length;
    const rendered = !archive ? new Map(raw.signals.map(({path,width}) => [path,[path,width,[]]])) : null;
    let digest;
    if (rendered) {
      digest = signalDigest(raw.signals.map(({path,width}) =>
        [path,width,trace.column(path).map(normalizedSample)]));
      if (id !== datapath) assert.equal(digest, publicDigests[id], id + " independent run-03 signal digest");
    }
    if (id === datapath) {
      const url = new URL("http://localhost/docs/visual/pipeline.html?arch=single&socScene=" + id);
      const entry = await openDrilldown(url, async () => input, english);
      const arch = {traces:[],initialCycles:{}};
      entry.configure(arch);
      assert.equal(arch.initialCycles.soc, 0, "Datapath starts at reset before bookmark one");
      assert.equal(url.searchParams.get("t"), "0", "default absolute cycle");
      assert.equal(new URLSearchParams(url.hash.slice(1)).get("c"), "0", "default local cycle");
    }
    for (const [w, [first,last,firstCycle,lastCycle]] of raw.meta.windows.entries()) {
      const arch = {traces:[{id:"datapath"}, {id:"trap"}], initialCycles:{}};
      const url = new URL("http://localhost/docs/visual/pipeline.html?arch=single&socScene=" + id +
        "&t=" + lastCycle + "#t=datapath&c=0");
      const drilldown = await openDrilldown(url, async path => {
        assert.equal(path, "data/proto-soc/core-traces/" + id + ".json");
        return input;
      }, english);
      drilldown.configure(arch);
      const hash = new URLSearchParams(url.hash.slice(1));
      if (hash.get("t") !== "soc" || hash.get("c") !== String(last - first))
        uiIssues.push(id + " T" + lastCycle + " retained " + url.hash);
      const view = arch.traces[0].data;
      assert.deepEqual(view.meta.absCycles, raw.meta.absCycles.slice(first,last+1));
      assert.equal(view.meta.window, w);
      assert.equal(view.meta.absCycles[0], firstCycle);
      assert.equal(view.meta.absCycles.at(-1), lastCycle);
      assert.equal(arch.initialCycles.soc, last - first);
      const program = createPipelineProgram(view, model, topology.links);
      for (const [path, pin] of activeMap.pins)
        assert.equal(program.trace.width(path), pin.width, id + " pipeline width " + path);
      assert.equal(program.frames.length, last - first + 1, id + " pipeline window count");
      const renderPeer = mountPeer(drilldown, arch, program);
      if (id === datapath) {
        const {staticInstructions,dispatched,retired}=program.statistics;
        assert.deepEqual([staticInstructions,dispatched,retired],[45,53,52],"Datapath statistics");
        assert.equal(program.rows.length,54,"Datapath queue heads");
        assert.deepEqual(program.rows.filter(row=>row.dispatch==null).map(row=>row.killed),[131]);
        assert.equal(program.frames.findIndex((_,k)=>program.trace.eventsAt(k).some(e=>e.kind==="dispatch")),18);
        assert.equal(program.frames[18].phase,"issue");
        const buttons = renderPeer.get("socCoreEventCards").children.filter(el =>
          el.type === "button" && el.dataset.window == null);
        assert.deepEqual(buttons.map(el => Number(el.dataset.absCycle)), raw.meta.bookmarks.map(mark => mark.cycle),
          id + " six event controls");
        assert.deepEqual(buttons.map(el => el.dataset.bookmark), ["fetch","word","loop","narrow","csr","pass"]);
        for (const mark of raw.meta.bookmarks)
          renderPeer.clickEarlier(0, mark.cycle, "socCoreEventCards");
        renderPeer(61);
        for (const [button,t,ch] of [["socCorePrev",60,"AW"],["socCoreNext",61,"W"],["socCoreNext",62,"B"]]) {
          renderPeer.get(button).onclick();
          assert.ok(renderPeer.get("socCoreRoute").textContent.startsWith(ch+" · "));
          for (const link of ["socCoreReturn","socCoreInspectorReturn"])
            assert.equal(new URL(renderPeer.get(link).href,"http://localhost/").searchParams.get("t"),String(t));
        }
      }
      const startText = renderPeer(0).join("\n");
      assert.doesNotMatch(startText,/Earlier in this window/);
      for (const owner of baseline.windowOwners.filter(owner => owner.t === firstCycle)) {
        assert.ok(startText.includes(owner.asm) && startText.includes("Issue before this window T" + owner.issue),
          id + " rendered owner at window start T" + firstCycle);
      }
      assert.doesNotMatch(renderPeer(view.cycles - 1).join("\n"), /Next captured cycle/);
      for (const t of [39762,56138,36819,48105]) {
        const k = view.meta.absCycles.indexOf(t);
        if (k >= 0) checkRenderedPeer(t, renderPeer(k), uiIssues);
      }
      if (view.meta.absCycles.includes(36819)) {
        renderPeer.clickEarlier(36819, 36816);
        renderPeer.clickEarlier(36819, 36818);
      }
      for (const [k, t] of view.meta.absCycles.entries()) {
        const where = id + " T" + t;
        checkRenderedApb(renderPeer, k, apbSamples[first + k], where);
        if (id === datapath) checkRenderedDatapath(renderPeer, baseline.rows, first + k, where);
        const frame = program.frames[k];
        const boundary = baseline.rows[first + k].s;
        assert.ok(frame.gate && frame.byInstruction instanceof Map, where);
        const story = program.transitionReason(k);
        assert.equal(typeof story, "string", where + " pipeline story");
        const previous = k > 0 ? baseline.rows[first + k - 1].s : null;
        const acceptedDBus = previous?.["core.dbus_valid"] === 1 && previous["core.dbus_ready"] === 1;
        const acceptedCbo = acceptedDBus && previous["core.dbus_cbo"] > 0;
        if (id === "dma-coherence" && t === 36820) {
          assert.equal(view.meta.absCycles[k - 1], 36819, where + " preceding CBO sample");
          assert.ok(acceptedCbo, where + " preceding CBO handshake");
        }
        const acceptedFault = acceptedDBus && program.trace.int(unitPath("lsu") + ".dbus_fault", k - 1) > 0;
        if (acceptedCbo || acceptedFault) {
          for (const {link, fields} of frame.transfers) {
            if (link === "lsu--dbus_router" || (acceptedCbo && link === "drouter--dcache"))
              assert.ok(fields.every(({path}) => !path.endsWith("_rdata")), where + " false read response on " + link);
          }
        }
        if (id === "plic-irq" && t === 56139) {
          assert.equal(boundary["core.lsu_wb_valid"], 1, where + " sampled LSU writeback");
          const load = program.rows.find(row => row.unit === "lsu" && row.wb?.cycle === k);
          assert.ok(load && frame.actions.some(action => action.kind === "wb" && action.inst === load.id),
            where + " projected LSU writeback");
          assert.equal(Number.parseInt(load.wb.data, 16), 1, where + " PLIC claim writeback value");
        }
        if (id === "dma-coherence" && t === 36806) {
          assert.equal(boundary["core.inst_valid"], 1, where + " valid dispatch head");
          assert.equal(boundary["core.dispatch_fire"], 0, where + " ADD held before issue");
          const stall = frame.actions.find(action => action.kind === "stall" &&
            /^add\b/i.test(program.rows[action.inst]?.asm ?? ""));
          assert.ok(stall, where + " sampled ADD dispatch stall");
          const row = program.rows[stall.inst];
          const replay = program.build(row.id);
          assert.ok(replay, where + " ADD replay");
          const step = program.timelineCycles(row, replay.cycles).find(item => item.cycle === k)?.steps[0];
          assert.equal(step?.kind, "stall", where + " ADD detail step");
          const card = program.detailText(step, k);
          assert.equal(card[0], "Dispatch Stall", where + " ADD detail heading");
          assert.doesNotMatch(card.join(" "), /\bAXI W\b/, where + " ADD detail inherited AXI W");
          const description = program.describeStep(step.focusAction, k, row);
          assert.match(description, /held at Dispatch:/, where + " ADD stall narrative");
          assert.doesNotMatch(description, /\bAXI W\b/, where + " ADD narrative inherited AXI W");
          assert.match(story, /\bAXI W\b/, where + " cycle narrative retains AXI W");
          assert.match(program.transitionReason(k, true), /\bAXI W\b/, where + " cycle summary retains AXI W handshake");
        }
        assert.equal(program.trace.meta.absCycles[k], t, where + " pipeline metadata absolute cycle");
        assert.equal(program.trace.displayCycle(k), t, where + " pipeline display cycle");
        assert.equal(view.frames[k].t, first + k, where + " window frame index");
        assert.equal(view.frames[k].absCycle, t, where + " window frame absolute cycle");
        for (const [path, pin] of activeMap.pins) {
          if (observed) equalPin(program.trace, path, k, observed.value(first + k, pin), where + " pipeline trace");
          if (rendered) rendered.get(path)[2].push(normalizedSample(program.trace.value(path, k)));
        }
        for (const [moduleId, node] of internalNodes) {
          const state = buildInternalModel(internalModel, program.trace, moduleId, k);
          assert.ok(state?.observed, where + " internal " + moduleId);
          const markup = renderCompactInternals(state);
          assert.ok(markup.includes('data-internal-cycle="' + k + '"'), where + " glyph " + moduleId);
          assert.doesNotMatch(markup, /\b(?:NaN|undefined)\b/, where + " glyph " + moduleId);
          if (node.symbol === "dispatch") {
            assert.equal(state.frame.instBits,boundary["core.inst_bits"],where);
            assert.equal(state.frame.instValid,boundary["core.inst_valid"],where);
            assert.equal(state.frame.dispatchFire,boundary["core.dispatch_fire"],where);
          }
          if (node.symbol === "fault_ctrl")
            assert.equal(state.data.trapValid,boundary["core.trap_valid"],where);
          if (node.symbol === "ifu") assert.equal(state.data.pc,boundary["core.dbg_fetch_pc"],where);
          if (k === 0) {
            for (const cell of state.cells ?? []) assert.ok(!cell.changed, where + " change across gap " + moduleId);
            if (node.symbol === "lsu") assert.equal(state.previousState, null, where + " LSU state across gap");
          }
        }
        for (const type of ["gates","wb0","wb1"])
          assert.ok(portDiagram(type, program.trace, k)?.observed, where + " port " + type);
        for (const {type,path,machine} of caches) {
          const state = observedTransition(machine,program.trace,k);
          assert.ok(state.to, where + " sampled " + type + " state");
          assert.equal(typeof cacheActivity(type,path,program.trace,k,state.to), "string", where + " " + type);
          if (k === 0) {
            assert.equal(state.from,null,where + " " + type + " previous state across gap");
            assert.equal(state.sample,undefined,where + " " + type + " transition across gap");
          }
        }
        if (k === 0) {
          for (const transfer of frame.transfers) {
            if (["ifu--ibus_router","irouter--icache","lsu--dbus_router","drouter--dcache"].includes(transfer.link))
              assert.ok(transfer.fields.every(({path}) => !path.endsWith("_rdata")), where + " response inferred across gap");
          }
        }
        if (boundary["core.trap_valid"]) assert.equal(frame.phase, "trap", where);
      }
      for (const row of program.rows) {
        const replay = program.build(row.id);
        if (!replay) continue;
        assert.ok(0 <= replay.start && replay.end < view.cycles, id + " replay crosses capture gap");
      }
    }
    if (rendered) assert.equal(signalDigest([...rendered.values()]), digest, id + " rendered signal digest");
    console.log(JSON.stringify({scene:id, companionSha256:sha256(bytes),
      rawSignalDigest:digest, pipelineRows:raw.cycles,
      boundaryValues:raw.cycles * baseline.keys.length, anchors:raw.meta.bookmarks.length,
      windowOwners:baseline.windowOwners.length, widePins:raw.signals.filter(pin => pin.width > 32).length,
      pipelineWindows:raw.meta.windows.length, internalViewsPerRow:internalNodes.size,
      apb:apbCounts,
      independentlyCheckedCoreValues:raw.cycles * activeMap.pins.size}));
  }
  if (!archive) assert.ok(companionBytes <= 3000000, "combined companion size " + companionBytes);
  assert.deepEqual(uiIssues, [], "SoC core inspector ownership and absolute cycle routing");
  assert.deepEqual(apbTotals, {setup:33, wait:0, access:32, unconfirmed:2}, "all APB observations");
  console.log(JSON.stringify({status:"passed", scenes:scenes.length, frames:total(x => x.rows.length, scenes),
    windows:total(x => x.old.windows.length, scenes), anchors:total(x => x.old.bookmarks.length, scenes),
    apb:{...apbTotals, samples:67, misattributed:0},
    windowOwners:total(x => x.windowOwners.length, scenes)}));
}


// Each group shares one simulator. Check the companion independently of
// frontend registration, including both reconstructed raw capture digests.
async function checkSinglePrograms(group) {
  const reference = await load("proto-soc/core-traces/" + datapath);
  const simulators = new Set();
  let frames = 0, compared = 0;
  for (const [id, spec] of Object.entries(group)) {
    const baseline = await readReplay(id);
    const {old, rows, keys} = baseline;
    const bytes = await readFile(data("proto-soc/core-traces/" + id));
    assert.equal(sha256(bytes), spec[4], id + " pinned compact companion");
    const raw = checkedDecode(JSON.parse(bytes), id, true);
    const {meta, summary} = raw;
    assert.deepEqual(raw.signals, reference.signals, id + " native paths and widths");
    assert.equal(summary.boundaryFields, keys.length);
    assert.equal(summary.completionsFromBeforeWindow, 0);
    assert.deepEqual(summary.retire_mismatch_cycles, []);
    assert.deepEqual(summary.problems, []);
    assert.equal(summary.colour_overflow, 0);
    assert.equal(meta.boot, old.boot);
    for (const k of ["modelArchiveSha256","bootRomSha256"])
      assert.equal(meta.provenance[k], reference.meta.provenance[k], id + " " + k);
    assert.equal(meta.provenance.logSha256, old.log_sha256);
    assert.equal(meta.provenance.simulatorSha256, old.simulator_sha256);
    if (peripheralPrograms[id]) assert.deepEqual(meta.pinStimulus, old.pinStimulus);
    simulators.add(old.simulator_sha256);
    const trace = checkCompanion(raw, baseline, publicCaptureMap(raw, widths), null);
    checkContinuousCapture(raw, rows, trace, old.raw_sha256);
    checkApb(raw, baseline);
    assert.deepEqual(raw.instructions.filter(i => i.fault).map(i => [i.dispatch,i.complete,i.fault,i.retired]),
      id === "bus-fault-trap" ? [[25,36,"access_load",false],[86,91,"access_store",false]] : []);
    if (peripheralPrograms[id]) {
      // Dispatch, writeback and the first pre-edge row with the updated GPR
      // are separate events. In particular, LBU extracts 0x5a from 0x5a5a.
      const expected = id === "spi-i2c" ? [
        [20,26,10,0x50534f43], [37,43,7,0x50534f43], [124,137,11,0x5a],
        [140,144,7,0x10], [308,314,12,0xc1], [347,353,6,0x81]
      ] : [
        [235,236,10,7], [240,241,5,14], [241,242,10,21], [242,243,10,26],
        [304,306,7,0x80000000], [307,309,7,0x1000e000], [366,372,7,0x80000000],
        [374,389,7,0x80100000], [391,397,7,0x0f002000], [399,405,7,0x1000e000]
      ];
      const writes = new Map(raw.instructions.filter(i => i.wb).map(i => [i.dispatch, i.wb]));
      for (const [issue,cycle,addr,data] of expected) {
        const wb = writes.get(issue);
        assert.ok(wb, id+" T"+issue+" instruction writeback");
        assert.deepEqual([wb.cycle, wb.addr, parseInt(wb.data,16)], [cycle,addr,data]);
        equalPin(trace, rtl+"u_regfile.regs["+addr+"]", cycle+1, data, id);
      }
    }
    if (id === "gpio-led-irq") {
      for (const pin of ["mie_r","meie_r"]) equalPin(trace, unitPath("csr")+"."+pin, 108, 1, id);
    }
    frames += rows.length;
    compared += keys.length * rows.length;
    console.log(JSON.stringify({scene:id, frames:rows.length, boundaryFields:keys.length,
      checkedValues:keys.length * rows.length, mismatches:0, companionBytes:bytes.length}));
  }
  assert.equal(simulators.size, 1);
  console.log(JSON.stringify({singlePrograms:Object.keys(group).length,
    frames, compared, mismatches:0}));
}
