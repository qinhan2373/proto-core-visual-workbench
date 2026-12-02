// Validate the published evidence without requiring installed EDA tools.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

const directory = new URL("../data/single-issue/",import.meta.url);
const load = async name => JSON.parse(await readFile(new URL(name+".json",directory)));
const [evidence,topology,...views] = await Promise.all(
  ["timing","topology","pipeline","control","retirement"].map(load));
const {scenarios,paths,rtl_source:rtl,physical} = evidence;
assert.equal(evidence.schema,"single-issue-timing/v3");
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
  if(stage==="routed"){
    const audit=physical.annotation[corner];
    assert.equal(audit.unannotated_loaded_drivers,0);
    assert.equal(audit.partial_drivers,0);
  }
}
const edges=new Set(),ids=new Set();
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
  assert.ok(Math.abs(timing.slack_ns-(report.path_type==="max" ? margin : -margin))<0.00001);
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
    assert.ok(link.signals.includes(step.binding));
    for(const [index,view] of ["pipeline","control","retirement"].entries()){
      const layout=views[index];
      const terminals=Object.values(layout.nodes).flatMap(n=>n.terminals ?? []).filter(t=>t.links.includes(step.edge));
      assert.deepEqual(step.terminals?.[view] ?? [],[...new Set(terminals.map(t=>t.code))].sort());
      assert.deepEqual(step.routes[view],Object.hasOwn(layout.routes,step.edge) && !terminals.length ? [step.edge] : []);
    }
  }
}
assert.ok(edges.size>0);
console.log(`Verified ${scenarios.length} scenarios, ${paths.length} paths, ${edges.size} directed schematic connections.`);
