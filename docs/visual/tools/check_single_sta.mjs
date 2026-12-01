// Run with node. Checks the browser adapter against the three original reports.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { adaptSingleSta } from "../js/single-sta-report.js";

const directory = new URL("../data/single-issue/", import.meta.url);
const files = await Promise.all(["sta-paths","rtl-netlist-mapping","rtl-context","topology"].map(
  name => readFile(new URL(name+".json",directory))));
const [report,mapping,context,topology] = files.map(data => JSON.parse(data));
const sha256 = data => createHash("sha256").update(data).digest("hex");
assert.equal(sha256(files[0]),mapping.source.sta_sha256);
assert.equal(sha256(files[1]),context.generated_from.mapping_sha256);
const evidence = adaptSingleSta(report,mapping,context,topology);
assert.equal(evidence.scenarios.length,6);
assert.equal(evidence.paths.length,report.paths.length);

for (const original of report.paths) {
  const path = evidence.paths.find(p => p.id === original.id);
  assert.ok(path,original.id);
  const {timing,steps} = path;
  assert.equal(timing.slack_ns,original.slack_ns);
  assert.equal(timing.required_ns,original.required_ns);
  assert.equal(timing.arrival_ns,original.path_delay_ns);
  assert.equal(timing.freq_mhz,original.freq_mhz);
  assert.equal(steps[0].point,0);
  assert.equal(steps.at(-1).point,path.report.source_path.length-1);
  for (const step of steps) {
    if (step.node) assert.ok(topology.nodes[step.node]);
    for (const id of step.edges) assert.ok(topology.links[id],id);
  }
  for (const point of path.report.source_path) {
    for (const id of point.rtl) {
      const ref = evidence.rtl_source.locations[id];
      assert.ok(context.files[ref.file]?.lines[ref.line-1] !== undefined,id);
    }
  }
}

const scenario = evidence.scenarios[0].id;
const worst = evidence.paths.find(p => p.scenario === scenario);
assert.equal(worst.id,"slow-max-01");
assert.equal(worst.timing.freq_mhz,229.058);
const source = evidence.rtl_source.locations[worst.steps[0].rtl[0]];
assert.deepEqual([source.file,source.line,source.kind],["rtl/core/regfile.v",31,"RTL candidate"]);
const faultWire = worst.steps.find(s => s.candidateEdges.includes("ifu--fault_ctrl"));
const faultPin = worst.report.source_path[faultWire.wirePoints["ifu--fault_ctrl"]];
assert.ok(faultPin.rtl.some(id => evidence.rtl_source.locations[id].signal.startsWith("fetch_fault_pc")));
assert.equal(evidence.paths.filter(p => !p.mapped).length,10);
for (const p of evidence.paths.filter(p => !p.mapped)) {
  assert.ok(p.report.source_path.every(pin => pin.rtl.length === 0),p.id);
}
const hold = evidence.paths.find(p => p.id === "slow-min-03");
assert.ok(hold.steps.some(s => s.edges.includes("dispatch--bru") && !s.candidateEdges.includes("dispatch--bru")));
assert.equal(hold.timing.freq_mhz,null);
console.log(`Verified ${evidence.paths.length} reported paths, their RTL mapping and their canvas wire bindings.`);
