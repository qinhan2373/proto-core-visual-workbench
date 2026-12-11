// Local checks need only the distribution. --native also reads original EDA artifacts.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const base = dirname(dirname(fileURLToPath(import.meta.url)));
const args = process.argv.slice(2);
const native = args[0] === "--native";
assert(!args.length || (native && args.length === 1), "Usage: node check_soc_sta.mjs [--native]");
const roots = { tools: join(base, "tools") };
if (native) {
  for (const name of ["CORE", "SOC", "BUILD", "PDK", "MACROS"]) {
    assert(process.env[name], "Missing " + name);
    roots[name.toLowerCase()] = resolve(process.env[name]);
  }
}
const read = name => readFileSync(join(base, "data/proto-soc", name));
const hash = buf => createHash("sha256").update(buf).digest("hex");
const hex = /^[0-9a-f]{64}$/;
const data = JSON.parse(read("timing.json"));
const guide = JSON.parse(read("sdc-rules.json"));
const hashes = data.sha256;
const same = (a, b) => assert.deepEqual([...a].sort(), [...b].sort());
const near = (a, b, epsilon = 0.00002) => assert(Math.abs(a - b) < epsilon, a + " != " + b);
const list = s => s.trim().split(/\s+/);
const ips = list("axi_xbar axi_downsizer axi2apb tcm_slave rst_sync clint_axi plic_axi apb_uart16550 apb_dma apb_gpio apb_spi apb_i2c apb_sysctrl axi_ram_sp axi_nor axi_sdram");
const io = list("sdram_in sdram_out nor_in nor_out spi_in spi_out");
const pairs = list("core_xbar xbar_core xbar_apb apb_xbar dma_sram sram_dma dma_sdram sdram_dma");
const queries = [...io, ...pairs.map(x => "direct_" + x), ...list(
  "core_xbar xbar_core xbar_apb apb_xbar dma_xbar xbar_dma xbar_sram sram_xbar xbar_sdram sdram_xbar " +
  "dma_xbar_sram sram_xbar_dma dma_xbar_sdram sdram_xbar_dma rst rst_core clint_timer clint_software plic")];
const scenes = [40, 100].flatMap(m => ["ss", "tt", "ff"].map(c => m + "-" + c));
const top = data.designs.protosoc;
const eq = data.equivalence;
assert.equal(data.schema, "protosoc-timing/v1");
assert.equal(guide.schema, "protosoc-sdc/v1");
assert.equal(data.stage, "post-synthesis");
assert.equal(data.abc_target_ps, 25000);
assert.equal(data.stress_sdc_only, true);
assert.deepEqual(data.revisions, {
  soc: "1b76001fa6293f4de9ac0cd3bb10e0ae4dc4e678",
  core: "6347db3f710ded93924461f94d4d3d599018920a"
});
same(Object.keys(data.designs), [...ips, "protosoc"]);
for (const [key, value] of Object.entries({
  CORE_AXI_DW: 32, ICACHE_KB: 4, DCACHE_KB: 4, ICACHE_WAYS: 2, DCACHE_WAYS: 2,
  ICACHE_LINE_BYTES: 32, DCACHE_LINE_BYTES: 32, ITCM_AW: 4, DTCM_AW: 4, SRAM_AW: 14,
  SRAM_SP: 1, WSRAM_AW: 0, SDRAM_CTRL: 1, EXTERNAL_SDRAM: 0, SDRAM_DQ: 16,
  FPGA: 0, BOOTROM_AW: 6, BOOTROM_INIT: "none", CLK_HZ: 40000000
})) assert.equal(top.parameters[key], value, key);

function digestFile(filename, digest, text = false) {
  const bytes = readFileSync(filename);
  if (hash(bytes) !== digest && text && !native) {
    // Git for Windows can check out the very same blob with CRLF.
    assert.equal(hash(bytes.toString().replaceAll("\r\n", "\n")), digest, filename);
  } else assert.equal(hash(bytes), digest, filename);
}
let originals = 0;
for (const [file, sha] of Object.entries(hashes)) {
  assert.match(sha, hex);
  const [root, ...parts] = file.split("/");
  assert(["build", "pdk", "macros", "core", "soc", "tools"].includes(root));
  assert(parts.every(p => p && !/[:\\]/.test(p) && p !== ".."));
  if (roots[root]) {
    digestFile(join(roots[root], ...parts), sha, root === "tools");
    originals++;
  }
}
for (const file of ["soc/rtl/protosoc.v", "core/rtl/top.v", "tools/soc/ip.sdc",
  "tools/soc/soc_sram_shim.v", "tools/single_cache_sram_shim.v", "tools/soc/checks.tcl", "tools/soc/direct.tcl"]) {
  assert.match(hashes[file], hex);
}
const libs = Object.keys(hashes).filter(k => k.endsWith(".lib"));
assert.equal(libs.filter(k => k.startsWith("pdk/")).length, 3);
for (const macro of new Set(Object.values(top.stats.macros))) {
  for (const suffix of ["ss1p08v125ccmax", "tt1p2v25cctyp", "ff1p32vm40ccmin"]) {
    assert.match(hashes["macros/" + macro + "/lib/" + macro + "_" + suffix + ".lib"], hex);
  }
  for (const suffix of [".v", "_stub.v"]) assert.match(hashes["macros/" + macro + "/verilog/" + macro + suffix], hex);
}
assert.equal(eq.original_tb_sha256, hashes["soc/tb/axi_ram_sp_vtb.v"]);
assert.equal(eq.adapted_tb_sha256, hashes["build/equivalence/axi_ram_sp_vtb.v"]);
assert(eq.reference.cycles > 0 && eq.original_bench_replay.cycles > 0);
assert.equal(eq.reference.cycles, eq.macro.cycles);
assert.equal(eq.macro.coverage, eq.reference.coverage);
assert.match(eq.macro.samples_sha256, hex);
assert.equal(eq.reference.samples_sha256, eq.macro.samples_sha256);
assert.equal(eq.original_bench_replay.transactions_sha256, hashes["build/equivalence/transactions.txt"]);
assert.equal(eq.cache.length, 3);
eq.cache.forEach(s => assert(s.includes("ALL PASS")));
assert.equal(guide.sdc_sha256, hashes["tools/soc/protosoc.sdc"]);
digestFile(join(base, "data/proto-soc/sdc-rules.json"), data.rules_sha256, true);
const sdc = readFileSync(join(base, "tools/soc/protosoc.sdc"), "utf8").replaceAll("\r\n", "\n");
const exceptions = list("straps gpio uart i2c memory_off reset");
same(guide.rules.map(r => r.id), ["clock", "uncertainty", "electrical", ...exceptions, ...io]);
const ports = Object.keys(top.ports);
same(ports, Object.keys(guide.port_classes));
assert.equal(guide.port_bits, 382);
assert.equal(ports.length, guide.port_bits);
const primary = [];
for (const r of guide.rules) {
  assert(r.zh && r.en && r.modules.length && r.sdc);
  assert.equal(sdc.split("# @rule " + r.id + "\n")[1].split("# @rule")[0].trimEnd(), r.sdc);
  if (!["uncertainty", "electrical"].includes(r.id)) {
    primary.push(...r.ports);
    for (const pin of r.ports) assert.equal(guide.port_classes[pin], r.id);
  }
  assert.equal(r.query, exceptions.includes(r.id) ? null : io.includes(r.id) ? r.id : "all");
  for (const key of scenes) for (const side of ["setup", "hold"]) {
    const path = top.scenarios[key][side][r.query];
    assert.deepEqual(r.checks[key][side], { endpoints: path?.endpoints ?? 0, slack_ns: path?.slack_ns ?? null });
  }
}
same(primary, ports);
const omitted = dir => ports.filter(pin => top.ports[pin] === dir && exceptions.includes(guide.port_classes[pin])
  && (dir === "input" || !pin.startsWith("mem_")));
const macroId = size => "ics55_ecos_sram_" + size;
const main = macroId("2048x64_m8");
const models = [main, ...["512x64_m4", "64x42_m4"].flatMap(x => [macroId(x), macroId(x)])];
let checks = 0;
for (const [name, design] of Object.entries(data.designs)) {
  const soc = name === "protosoc";
  const { stats: s, scenarios, rtl } = design;
  same(Object.keys(scenarios), scenes);
  const macros = soc ? models : name === "axi_ram_sp" ? [main] : [];
  same(Object.values(s.macros), macros);
  assert(s.ff > 0 && s.standard_cells >= s.ff && s.max_fanout > 0);
  assert.equal(s.ff + macros.length, s.clock_loads);
  if (soc) assert(s.ff < 30000);
  const area = s.area_um2;
  near(area.total, area.combinational + area.sequential + area.macro);
  assert(area.sequential > 0 && (macros.length ? area.macro > 0 : area.macro === 0));
  if (name !== "rst_sync") for (const op of ["buffer", "upsize", "dnsize"]) assert(design.abc[op] > 0);
  const build = "build/" + name + "/";
  for (const file of ["mapped.v", "mapped.json", "abc.constr", "map.ys", "yosys.log"]) assert.match(hashes[build + file], hex);
  assert.equal(design.netlist_sha256, hashes[build + "mapped.v"]);
  for (const ref of Object.values(rtl)) {
    assert(ref.line > 0 && ref.excerpt && ref.kind !== "module_context");
    assert.match(hashes[ref.file], hex);
    if (native) {
      const [root, ...parts] = ref.file.split("/");
      assert.equal(readFileSync(join(roots[root], ...parts), "utf8").split("\n")[ref.line-1].trim(), ref.excerpt);
    }
  }
  for (const [key, scene] of Object.entries(scenarios)) {
    const { period_ns, audit, sram } = scene;
    assert.equal(period_ns, key.startsWith("40-") ? 25 : 10);
    const folder = build + key + "/";
    for (const file of ["summary.tsv", "min.endpoints", "max.endpoints", "audit.txt", "checks.tcl"]) {
      assert.match(hashes[folder + file], hex);
    }
    same(audit.unexpected, []);
    same(audit.unconstrained, soc ? omitted("output") : []);
    same(audit.missing_outputs, audit.unconstrained);
    same(audit.missing_inputs, soc ? omitted("input") : name === "rst_sync" ? ["rst_n_async"] : []);
    same(sram.map(m => m.clk), Object.keys(s.macros).map(n => n + "/CLK"));
    const capturePins = new Set();
    for (const m of sram) {
      const type = s.macros[m.clk.slice(0, -4)];
      const [, depth, width] = type.match(/_(\d+)x(\d+)_/);
      assert.deepEqual(m.capture, { A: Math.log2(+depth), D: +width, WEB: +width, CEB: 1, GWEB: 1 });
      for (const [bus, bits] of Object.entries(m.capture)) {
        for (let i = 0; i < bits; i++) capturePins.add(m.clk.slice(0, -3) + bus + (bits > 1 ? "[" + i + "]" : ""));
      }
      for (const side of ["setup", "hold"]) {
        assert(scene[side][m.launch_query].start.startsWith(m.clk.slice(0, -3) + "Q["));
      }
    }
    assert.equal(capturePins.size, soc ? 603 : name === "axi_ram_sp" ? 141 : 0);
    const rawRows = new Map();
    if (native) {
      const files = soc ? ["summary.tsv", "direct/pairs.tsv"] : ["summary.tsv"];
      for (const file of files) {
        const rows = readFileSync(join(roots.build, name, key, file), "utf8").trimEnd().split("\n");
        assert.equal(rows.pop(), "done");
        for (const row of rows) {
          const [delay, id, count, end, a, r, s] = row.split("\t");
          if (delay === "max" || delay === "min") rawRows.set(delay + "/" + id, [+count, end, +a, +r, +s]);
        }
      }
    }
    for (const side of ["setup", "hold"]) {
      const setup = side === "setup", delay = setup ? "max" : "min";
      const paths = scene[side];
      if (native) {
        const checked = new Set(readFileSync(join(roots.build, name, key, delay + ".endpoints"), "utf8")
          .trimEnd().split("\n").map(p => p.replaceAll("\\[", "[").replaceAll("\\]", "]")));
        assert.equal(checked.size, paths.all.endpoints);
        for (const pin of capturePins) assert(checked.has(pin), pin);
      }
      same(Object.keys(paths), ["all", "reg2reg", ...sram.map(m => m.launch_query), ...(soc ? queries : [])]);
      for (const [query, p] of Object.entries(paths)) {
        assert(p.endpoints > 0 && p.pins.length >= 2);
        assert.equal(p.pins[0], p.start);
        assert.equal(p.pins.at(-1), p.end);
        assert(rtl[p.start] && rtl[p.end]);
        near(p.slack_ns, (setup ? 1 : -1) * (p.required_ns - p.arrival_ns));
        if (setup) near(p.equivalent_mhz, 1000 / (period_ns - p.slack_ns), 0.02);
        assert(paths.all.slack_ns <= p.slack_ns + 0.00002);
        if (io.includes(query)) assert.equal(guide.port_classes[query.endsWith("_in") ? p.start : p.end], query);
        assert.match(p.report_sha256, hex);
        if (native) {
          const [count, end, arrival, required, slack] = rawRows.get(delay + "/" + query);
          assert.equal(count, p.endpoints);
          assert.equal(end.replaceAll("\\[", "[").replaceAll("\\]", "]"), p.end);
          near(arrival, p.arrival_ns);
          near(required, p.required_ns);
          near(slack, p.slack_ns);
          const file = join(roots.build, name, key, query.startsWith("direct_") ? "direct" : "",
            delay + "." + query + ".json");
          digestFile(file, p.report_sha256);
          const raw = JSON.parse(readFileSync(file)).checks;
          assert(raw.some(c => c.startpoint === p.start && c.endpoint === p.end &&
            Math.abs(c.slack * 1e9 - p.slack_ns) < 0.006 && c.source_path.map(x => x.pin).join("\n") === p.pins.join("\n")));
        }
        checks++;
      }
    }
  }
}
console.log("16 independent IPs + protosoc, 102 PVT/frequency combinations, %d worst paths.", checks);
console.log("%d/%d port bits classified, %d intentional unconstrained outputs, zero unexpected.", primary.length, ports.length, omitted("output").length);
console.log("5 SRAM launches and 603 capture pins per top check. %d file hashes verified%s.", originals, native ? " plus all original path reports" : " locally");
