// Validate the published evidence without requiring installed EDA tools.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { readFile } from "node:fs/promises";

const architecture = process.argv[2] ?? "single-issue";
assert.ok(["single-issue","dual-issue","quad-issue"].includes(architecture));
const directory = new URL(`../data/${architecture}/`,import.meta.url);
const load = async name => JSON.parse(await readFile(new URL(name+".json",directory)));
const [evidence,topology,...views] = await Promise.all(
  ["timing","topology","pipeline","control","retirement"].map(load));
const {scenarios,paths,rtl_source:rtl,physical} = evidence;
assert.equal(evidence.schema,`${architecture}-timing/v3`);
const revisions = {"dual-issue":"fb56a68751a16e2af8a2f24165120b0257da7829",
  "quad-issue":"efecd37c746a698bfa522220cff95633c44b7fda"};
if (architecture in revisions) {
  assert.equal(evidence.revision,revisions[architecture]);
  assert.equal(evidence.clock,"core_clock");
}
assert.equal(evidence.revision,topology.revision);
assert.equal(rtl.revision,evidence.revision);
assert.ok(evidence.period_ns>0);
assert.equal(physical.drc_violations,0);
for(const digest of [evidence.netlist_sha256,evidence.yosys_json_sha256,physical.spef_sha256,
  physical.cell_lef_sha256,physical.tech_lef_sha256]) assert.match(digest,/^[0-9a-f]{64}$/);
for(const [name,file] of Object.entries(rtl.files)){
  const contents=file.lines.join("\n");
  assert.ok([contents,contents+"\n"].some(text=>createHash("sha256").update(text).digest("hex")===file.sha256),name);
  assert.equal(file.sha256,evidence.inputs[name]);
}
const scenes=new Set(scenarios.map(s=>s.id));
assert.equal(scenes.size,12);
for(const stage of ["synth","routed"]) for(const corner of ["ss","tt","ff"]) for(const mode of ["setup","hold"]){
  const id=[stage,corner,mode].join("-");
  const scene=scenarios.find(s=>s.id===id);
  assert.ok(scene,id);
  assert.equal(scene.liberty,evidence.libraries[corner].file);
  const ranked=paths.filter(p=>p.scenario===id && p.query==="global");
  assert.equal(ranked.length,8,id);
  assert.ok(ranked.every((p,i)=>p.rank===i+1 && (!i || p.timing.slack_ns>=ranked[i-1].timing.slack_ns)));
  for(const query of Object.keys(scene.report_sha256)) assert.match(scene.report_sha256[query],/^[0-9a-f]{64}$/);
  if(architecture in revisions){
    const names = ["global","multiply","divide","branch","lsu","scoreboard","writeback","trap",
      ...Array.from({length:topology.lanes},(_,lane)=>"alu"+lane)];
    assert.deepEqual(Object.keys(scene.report_sha256).sort(),names.sort());
    for(const name of names){
      assert.ok(paths.some(p=>p.scenario===id && p.query===name), id+"/"+name);
      if(name!=="global") assert.ok(evidence.queries[name]);
    }
    for(const hash of [evidence.libraries[corner].sha256,...Object.values(evidence.inputs)])
      assert.match(hash,/^[0-9a-f]{64}$/);
  }
  if(stage==="routed"){
    const audit=physical.annotation[corner];
    assert.equal(audit.unannotated_loaded_drivers,0);
    assert.equal(audit.partial_drivers,0);
  }
}
const edges=new Set(),ids=new Set();
let directTerminalSteps=0;
for(const p of paths){
  assert.ok(scenes.has(p.scenario) && !ids.has(p.id),p.id);
  ids.add(p.id);
  const {steps,timing,report}=p, pins=report.source_path;
  assert.equal(pins[0].pin,report.startpoint);
  assert.equal(pins.at(-1).pin,report.endpoint);
  assert.equal(steps[0].point,0);
  assert.equal(steps.at(-1).point,pins.length-1);
  assert.equal(timing.point_ns.length,pins.length);
  assert.equal(timing.point_ns.at(-1),timing.arrival_ns);
  const margin=timing.required_ns-timing.arrival_ns;
  const magnitude = Math.max(Math.abs(timing.arrival_ns),Math.abs(timing.slack_ns),Math.abs(timing.required_ns));
  const tolerance = Math.max(0.00001, magnitude * 2**-23 + 0.000002);
  assert.ok(Math.abs(timing.slack_ns-(report.path_type==="max" ? margin : -margin)) <= tolerance);
  for(const {rtl:refs} of [...pins,...steps]){
    assert.ok(refs.length);
    for(const id of refs){
      const {file,line,end}=rtl.locations[id];
      assert.ok(Number.isInteger(line) && line>=1 && line<=end && end<=rtl.files[file].lines.length);
    }
  }
  for(const [i,step] of steps.entries()){
    if(i) assert.ok(step.point>steps[i-1].point);
    if(step.node) assert.ok(topology.nodes[step.node],step.node);
    if(!step.edge) continue;
    edges.add(step.edge);
    const link=topology.links[step.edge];
    assert.deepEqual([steps[i-1].node,step.node],[link.from,link.to]);
    const binding = link.signals.indexOf(step.binding);
    assert.ok(binding >= 0);
    if (architecture in revisions) assert.ok(!link.reverseFields.includes(binding));
    for(const [index,view] of ["pipeline","control","retirement"].entries()){
      const layout=views[index];
      const terminals=Object.values(layout.nodes).flatMap(n=>n.terminals ?? []).filter(t=>t.links.includes(step.edge));
      const folded=terminals.filter(t=>!t.bindings);
      const direct=terminals.filter(t=>t.bindings?.[step.edge]?.includes(step.binding));
      if(direct.length) {
        assert.ok(Object.hasOwn(layout.routes,step.edge));
        for(const owner of [link.from,link.to])
          assert.ok(layout.nodes[owner].terminals?.some(t=>direct.includes(t)),owner+" · "+step.binding);
        directTerminalSteps++;
      }
      assert.deepEqual(step.terminals?.[view] ?? [],[...new Set(folded.map(t=>t.code))].sort());
      assert.deepEqual(step.routes[view],Object.hasOwn(layout.routes,step.edge) && !folded.length ? [step.edge] : []);
    }
  }
}
assert.ok(edges.size>0);
if(architecture in revisions) {
  assert.ok(directTerminalSteps>0);
  console.log(directTerminalSteps+" STA steps matched direct terminal pin bindings.");
}
// On the EDA host, also compare the exported fingerprints to the native files.
const [build,rtlDir,pdk] = process.argv.slice(3);
if (build) {
  async function verifyFile(file, expected) {
    assert.equal(createHash("sha256").update(await readFile(file)).digest("hex"),expected,file);
  }
  await verifyFile(join(build,"core.v"),evidence.netlist_sha256);
  await verifyFile(join(build,"core.json"),evidence.yosys_json_sha256);
  await verifyFile(join(build,"core.spef"),physical.spef_sha256);
  assert.equal((await readFile(join(build,"core.drc"),"utf8")).trim(),"");
  for (const scene of scenarios) {
    const dir = join(build,scene.stage+"-"+scene.corner);
    for (const [query,hash] of Object.entries(scene.report_sha256)) {
      await verifyFile(join(dir,scene.mode,query+".rpt"),hash);
    }
    if (scene.stage==="routed" && scene.mode==="setup") {
      await verifyFile(join(dir,"annotation.txt"),physical.annotation[scene.corner].report_sha256);
    }
  }
  if (rtlDir) {
    for (const [name,hash] of Object.entries(evidence.inputs)) await verifyFile(join(rtlDir,name),hash);
  }
  if (pdk) {
    const cells = join(pdk,"IP/STD_cell/ics55_LLSC_H7C_V1p10C100/ics55_LLSC_H7CL");
    for (const lib of Object.values(evidence.libraries)) await verifyFile(join(cells,"liberty",lib.file),lib.sha256);
    await verifyFile(join(cells,"lef/ics55_LLSC_H7CL_ecos.lef"),physical.cell_lef_sha256);
    await verifyFile(join(pdk,"prtech/techLEF/N551P6M_ecos.lef"),physical.tech_lef_sha256);
  }
}
console.log(`Verified ${scenarios.length} scenarios, ${paths.length} paths, ${edges.size} directed schematic connections.`);
