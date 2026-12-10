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
const wide = architecture !== "single-issue";
const lanes = wide ? topology.lanes : 1;
const {sram,top} = evidence;
const digest = /^[0-9a-f]{64}$/;
const suffixes = {ss:"ss1p08v125ccmax",tt:"tt1p2v25cctyp",ff:"ff1p32vm40ccmin"};
const cachePorts = new Map();
assert.equal(top,"top");
assert.equal(evidence.period_ns,5);
assert.ok(sram.standard_cells>sram.flip_flops && sram.flip_flops>0 && sram.flip_flops<65536);
const geometry = {ICACHE_KB:4,DCACHE_KB:4,ICACHE_WAYS:2,DCACHE_WAYS:2,
  ICACHE_LINE_BYTES:32,DCACHE_LINE_BYTES:32,ITCM_BASE_ADDR:0x04000000,DTCM_BASE_ADDR:0x04010000};
const sha = data => createHash("sha256").update(data).digest("hex");
async function sourceHash(name) {
  const source=await readFile(new URL(name,import.meta.url),"utf8");
  return sha(source.replaceAll("\r\n","\n"));
}
if (wide) {
  assert.equal(lanes,architecture==="dual-issue" ? 2 : 4);
  assert.deepEqual(sram.parameters,{...geometry,ITCM_ADDR_WIDTH:lanes===2?2:3,DTCM_ADDR_WIDTH:2,
    AXI_DATA_WIDTH:32*lanes,SIM_HALT:1,EBREAK_HALT:0,...(lanes===2?{TCM_ADDR_WIDTH:2}:{})});
  assert.equal(sram.tag_storage,"FF");
  assert.deepEqual(sram.tag_ff,{icache:2688,dcache:2688});
  assert.ok(sram.core_ff>0 && sram.flip_flops>sram.core_ff+5376);
  assert.equal(sram.overlay_sha256["wide_cache_bank.v"],await sourceHash("wide_cache_bank.v"));
  for(const file of ["icache.v","dcache.v"]) assert.match(sram.overlay_sha256[file],digest);
  assert.deepEqual(sram.defines,["-DCACHE_DATA_MACRO=ics55_ecos_sram_"+512/lanes+"x64_m4",
    "-DCACHE_ROW_BITS="+(lanes===2?8:7)]);
  const cases=["icache_tb-1k","icache_tb-4k","dcache_tb-1k","dcache_tb-4k","dcache_wberr_tb-1k"];
  assert.deepEqual(Object.keys(sram.equivalence).sort(),cases.sort());
  for(const key of cases){
    const test=sram.equivalence[key];
    assert.ok(test.compared>0);
    assert.match(test.samples_sha256,digest);
    for(const target of ["rtl","macro"]) assert.match(test.logs[target],digest);
    assert.ok(test.signals.includes("axi_arvalid") && test.signals.includes("axi_rready"));
    assert.ok(test.signals.includes(key.startsWith("i")?"ibus_rdata":"dbus_rdata"));
  }
  for(const hash of Object.values(sram.testbenches)) assert.match(hash,digest);
} else {
  assert.equal(evidence.revision,"6347db3f710ded93924461f94d4d3d599018920a");
  assert.equal(evidence.clock,"clk");
  assert.deepEqual(sram.parameters,{...geometry,ITCM_ADDR_WIDTH:4,DTCM_ADDR_WIDTH:4});
  assert.equal(await sourceHash("single_cache_sram_shim.v"),sram.shim_sha256);
  assert.match(sram.testbench_sha256,digest);
  for(const key of ["512x8x8","512x2x32","64x2x21"]){
    assert.ok(sram.equivalence[key].compared>0);
    assert.match(sram.equivalence[key].log_sha256,digest);
  }
}

const roles=wide ? Array.from({length:lanes},(_,i)=>"bank"+i) : ["data","tag"];
assert.equal(Object.keys(sram.instances).length,2*roles.length);
let expectedCapturePins=0;
for(const cache of ["icache","dcache"]) for(const [bank,role] of roles.entries()){
  const local=wide ? (cache==="icache" && lanes===2 ? role : "g_bank["+bank+"].u_data")
    : (cache==="dcache" && role==="data" ? "g_bank[0]." : "")+"u_"+role;
  const prefix="g_"+cache+".u_"+cache+"/"+local+"/";
  const instance=Object.keys(sram.instances).find(id=>id.startsWith(prefix) && id.endsWith("/u_sram"));
  assert.ok(instance,prefix);
  const depth=role==="tag" ? 64 : 512/lanes;
  const width=role==="tag" ? 42 : 64;
  const name="ics55_ecos_sram_"+depth+"x"+width+"_m4";
  assert.equal(sram.instances[instance],name);
  expectedCapturePins+=Math.log2(depth)+width*2+2;
  const lib=sram.libraries[name];
  for(const hash of [lib.lef_sha256,lib.stub_sha256,lib.model_sha256]) assert.match(hash,digest);
  for(const [corner,suffix] of Object.entries(suffixes)){
    assert.equal(lib.liberty[corner].file,name+"_"+suffix+".lib");
    assert.match(lib.liberty[corner].sha256,digest);
  }
  for(const port of ["Q","A","D","WEB","CEB","GWEB"])
    cachePorts.set([cache,role,port].join("-"),{instance,port,bank});
}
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
const {optimization:opt} = evidence;
assert.deepEqual(opt.abc_passes,["buffer","upsize","dnsize"]);
assert.deepEqual(opt.abc_constraints,["set_driving_cell BUFX4H7L","set_load 10.0"]);
assert.deepEqual(opt.physical_passes,["repair_design","repair_timing -setup","repair_timing -hold"]);
assert.equal(sha(opt.abc_constraints.join("\n")+"\n"),opt.abc_constraints_sha256);
const optimizationFiles = {
  "baseline/top.v":opt.baseline.netlist_sha256, "baseline/top.json":opt.baseline.yosys_json_sha256,
  "top_routed.v":physical.routed_netlist_sha256, "top_routed.json":physical.routed_yosys_json_sha256,
  "openroad.v":physical.openroad_verilog_sha256, "extracted.spef":physical.extracted_spef_sha256,
  "aliases.json":physical.aliases_sha256, "native.tsv":physical.routed_pins_sha256,
  "routed.odb":physical.routed_db_sha256,
  "abc.constr":opt.abc_constraints_sha256, "yosys.log":opt.yosys_log_sha256, "route.log":physical.route_log_sha256
};
if (physical.reextraction) {
  optimizationFiles["finish.tcl"]=physical.reextraction.script_sha256;
  optimizationFiles["finish.log"]=physical.reextraction.log_sha256;
}
for (const hash of Object.values(optimizationFiles)) assert.match(hash,digest);
for (const scene of scenarios) assert.match(scene.script_sha256,digest);
assert.equal(new Set([opt.baseline.netlist_sha256,evidence.netlist_sha256,physical.routed_netlist_sha256]).size,3);
for (const state of [opt.baseline,opt.synth,opt.routed]) {
  for (const field of ["standard_cells","buffers","delay_cells","clock_loads","max_fanout","over_32"])
    assert.ok(Number.isInteger(state[field]) && state[field]>=0,field);
  assert.ok(state.standard_cells>state.buffers+state.delay_cells+sram.flip_flops);
  assert.equal(state.clock_loads,sram.flip_flops+Object.keys(sram.instances).length);
  assert.ok(state.driver_pin && state.driver_cell && state.max_fanout>0);
  assert.ok(Object.values(state.drive_strengths).every(n=>Number.isInteger(n) && n>0));
  assert.ok(Object.values(state.drive_strengths).reduce((a,b)=>a+b,0)<=state.standard_cells);
}
assert.equal(opt.synth.standard_cells,sram.standard_cells);
assert.ok(opt.synth.buffers>opt.baseline.buffers && opt.synth.max_fanout<opt.baseline.max_fanout);
assert.ok(Object.keys(opt.synth.drive_strengths).length>2 && opt.repair.resized>0 && opt.repair.inserted>0);
assert.ok(opt.repair.verified_loads>opt.synth.standard_cells);
assert.equal(opt.synth.standard_cells+opt.repair.inserted-opt.repair.removed,opt.routed.standard_cells);
assert.ok(opt.routed.max_fanout<=32);
assert.equal(opt.routed.over_32,0);
for(const digest of [evidence.netlist_sha256,evidence.yosys_json_sha256,physical.spef_sha256,
  physical.cell_lef_sha256,physical.tech_lef_sha256]) assert.match(digest,/^[0-9a-f]{64}$/);
for(const [name,file] of Object.entries(rtl.files)){
  const contents=file.lines.join("\n");
  assert.ok([contents,contents+"\n"].some(text=>createHash("sha256").update(text).digest("hex")===file.sha256),name);
  assert.equal(file.sha256,evidence.inputs[name]);
}
const scenes=new Set(scenarios.map(s=>s.id));
assert.equal(scenes.size,12);
assert.equal(scenarios.length,12);
const names = ["global","multiply","divide","branch","lsu","scoreboard","writeback","trap",
  "icache","dcache","irouter","drouter","arbiter",...(!wide ? ["alu"] :
    Array.from({length:topology.lanes},(_,lane)=>"alu"+lane))].sort();
assert.deepEqual(Object.keys(evidence.queries).sort(),names);
for(const hash of Object.values(evidence.inputs)) assert.match(hash,digest);
for(const stage of ["synth","routed"]) for(const corner of ["ss","tt","ff"]) for(const mode of ["setup","hold"]){
  const id=[stage,corner,mode].join("-");
  const scene=scenarios.find(s=>s.id===id);
  assert.ok(scene,id);
  assert.equal(scene.liberty,evidence.libraries[corner].file);
  const scenePaths=paths.filter(p=>p.scenario===id);
  const ranked=scenePaths.filter(p=>p.query==="global");
  assert.equal(ranked.length,8,id);
  assert.ok(ranked.every((p,i)=>p.rank===i+1 && (!i || p.timing.slack_ns>=ranked[i-1].timing.slack_ns)));
  assert.equal(ranked[0].timing.slack_ns,Math.min(...scenePaths.map(p=>p.timing.slack_ns)));
  assert.deepEqual(Object.keys(scene.report_sha256).sort(),names);
  assert.match(evidence.libraries[corner].sha256,digest);
  for(const name of names){
    assert.match(scene.report_sha256[name],digest);
    if(name!=="global") assert.ok(evidence.queries[name]);
    const group=scenePaths.filter(p=>p.query===name);
    assert.ok(group.length,id+"/"+name);
    assert.equal(group[0].timing.slack_ns,Math.min(...group.map(p=>p.timing.slack_ns)),id+"/"+name);
  }
  const audit = scene.sram;
  assert.equal(audit.clock_pins,2*roles.length);
  // A, D, WEB, CEB and GWEB. Exclude MAR/MARE spare-row controls.
  assert.equal(audit.capture_pins,expectedCapturePins);
  assert.match(audit.pin_report_sha256,digest);
  assert.equal(Object.keys(audit.checks).length,cachePorts.size);
  for(const [key,{instance,port,bank}] of cachePorts){
    const check=audit.checks[key];
    assert.match(check.report_sha256,digest);
    if(/^icache-(?:data|bank\d+)-D$/.test(key)){
      assert.equal(check.external_input,"axi_rdata["+(32*bank+31)+":"+32*bank+"]");
      assert.equal(check.slack_ns,undefined);
      continue;
    }
    assert.ok(Number.isFinite(check.slack_ns),id+"/"+key);
    const pin = port==="Q" ? check.startpoint : check.endpoint;
    assert.equal(pin.replace(/\[\d+\]$/,""),instance+"/"+port);
  }
  const selected=scenePaths.filter(p=>["icache","dcache"].includes(p.query));
  for(const instance of Object.keys(sram.instances)){
    for(const endpoint of ["startpoint","endpoint"])
      assert.ok(selected.some(p=>p.report[endpoint].startsWith(instance+"/")),id+"/"+instance+"/"+endpoint);
  }
  for(const [query,unit] of Object.entries({icache:"g_icache.u_icache",dcache:"g_dcache.u_dcache",
    irouter:"u_ibus_router",drouter:"u_dbus_router",arbiter:"u_axi_arbiter"})){
    for(const path of scenePaths.filter(p=>p.query===query)){
      assert.ok(path.report.source_path.some(pin=>pin.instance.startsWith(unit+"/") ||
        pin.hier_pins?.some(name=>name.startsWith(unit+"/"))),path.id);
    }
  }
  if(stage==="routed"){
    const coverage=physical.annotation[corner];
    assert.equal(coverage.unannotated_loaded_drivers,0);
    assert.equal(coverage.partial_drivers,0);
  }
}
const edges=new Set(),ids=new Set();
let directTerminalSteps=0;
for(const p of paths){
  assert.ok(scenes.has(p.scenario) && !ids.has(p.id),p.id);
  ids.add(p.id);
  const {steps,timing,report}=p, pins=report.source_path;
  assert.equal(report.path_type,p.scenario.endsWith("-setup") ? "max" : "min");
  assert.equal(pins[0].pin,report.startpoint);
  assert.equal(pins.at(-1).pin,report.endpoint);
  assert.equal(steps[0].point,0);
  assert.equal(steps.at(-1).point,pins.length-1);
  assert.equal(timing.point_ns.length,pins.length);
  assert.equal(timing.point_ns.at(-1),timing.arrival_ns);
  const margin=timing.required_ns-timing.arrival_ns;
  // Match the independent float32-to-ns conversions in native_checks().
  const magnitude = Math.abs(timing.arrival_ns)+Math.abs(timing.slack_ns)+Math.abs(timing.required_ns);
  const tolerance = Math.max(0.00001, magnitude * 2**-23 + 0.000002);
  assert.ok(Math.abs(timing.slack_ns-(report.path_type==="max" ? margin : -margin)) <= tolerance);
  for (const [index,pin] of pins.entries()) {
    if (!pin.physical) continue;
    assert.equal(pin.physical,"OpenROAD buffer");
    assert.match(pin.cell,/^(?:CLK)?BUF|^DLY/);
    assert.ok(p.scenario.startsWith("routed-") && pin.context_point>=0 && pin.context_point<index);
    assert.deepEqual(pin.rtl,pins[pin.context_point].rtl);
  }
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
    if(step.series){
      assert.ok(step.series.length===2);
      let source=steps[i-1].node;
      for(const hop of step.series){
        const link=topology.links[hop.edge];
        const index=link.signals.indexOf(hop.binding);
        assert.ok(index>=0);
        assert.equal(hop.reverse,link.reverseFields?.includes(index) ?? false);
        if(hop.reverse) assert.ok(link.bidirectional);
        assert.equal(source,hop.reverse ? link.to : link.from);
        source=hop.reverse ? link.from : link.to;
        edges.add(hop.edge);
      }
      assert.equal(source,step.node);
      for(const [index,view] of ["pipeline","control","retirement"].entries()){
        const drawn=step.series.map(h=>h.edge).filter(id=>Object.hasOwn(views[index].routes,id));
        assert.deepEqual(step.routes[view],drawn);
      }
    }
    if(!step.edge) continue;
    edges.add(step.edge);
    const link=topology.links[step.edge];
    const binding = link.signals.indexOf(step.binding);
    assert.ok(binding >= 0);
    const reverse=link.reverseFields?.includes(binding) ?? false;
    if(reverse) assert.ok(link.bidirectional);
    assert.equal(!!step.reverse,reverse);
    assert.deepEqual([steps[i-1].node,step.node],reverse ? [link.to,link.from] : [link.from,link.to]);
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
for(const id of wide ? ["ifu--irouter","lsu--drouter","irouter--icache","drouter--dcache","icache--arbiter","dcache--arbiter"] :
  ["ifu--ibus_router","lsu--dbus_router","irouter--icache","drouter--dcache","icache--axi","dcache--axi"])
  assert.ok(edges.has(id),id);
if(architecture in revisions) {
  assert.ok(directTerminalSteps>0);
  console.log(directTerminalSteps+" STA steps matched direct terminal pin bindings.");
}
// On the EDA host, also compare the exported fingerprints to the native files.
const [build,rtlDir,pdk,macros] = process.argv.slice(3);
if (build) {
  async function verifyFile(file, expected) {
    assert.equal(createHash("sha256").update(await readFile(file)).digest("hex"),expected,file);
  }
  for (const [file,hash] of Object.entries(optimizationFiles)) await verifyFile(join(build,file),hash);
  const routeLog=await readFile(join(build,"route.log"),"utf8");
  assert.match(routeLog,/Number of violations = 0\./);
  let extractLog=routeLog;
  if (physical.reextraction) {
    const script=await readFile(join(build,"finish.tcl"),"utf8");
    assert.match(script,/^read_db routed\.odb$/m);
    assert.match(script,/^extract_parasitics -lef_rc/m);
    extractLog=await readFile(join(build,"finish.log"),"utf8");
  }
  assert.doesNotMatch(extractLog,/^Error:/m);
  assert.match(extractLog,/RCX-0443.*nets finished/);
  const spefBody = async file => (await readFile(join(build,file),"utf8")).split("\n*PORTS")[1];
  const raw = await spefBody("extracted.spef");
  assert.ok(raw?.includes("*D_NET"));
  assert.ok(raw===await spefBody("top.spef"),"SPEF topology or RC values changed");
  await verifyFile(join(build,top+".v"),evidence.netlist_sha256);
  await verifyFile(join(build,top+".json"),evidence.yosys_json_sha256);
  await verifyFile(join(build,top+".spef"),physical.spef_sha256);
  assert.equal((await readFile(join(build,top+".drc"),"utf8")).trim(),"");
  if(wide){
    for(const [name,hash] of Object.entries(sram.testbenches)) await verifyFile(join(rtlDir,name),hash);
    for(const name of ["icache.v","dcache.v"]) await verifyFile(join(build,"overlay",name),sram.overlay_sha256[name]);
    for(const [key,test] of Object.entries(sram.equivalence)){
      for(const [target,hash] of Object.entries(test.logs)){
        const log=await readFile(join(build,"equivalence",key+"-"+target+".log"),"utf8");
        assert.equal(sha(log),hash);
        assert.match(log,/: ALL PASS /);
        const samples=log.split("\n").filter(line=>line.startsWith("SAMPLE "));
        assert.equal(samples.length,test.compared);
        assert.equal(sha(samples.join("\n")),test.samples_sha256);
      }
    }
  } else {
    await verifyFile(join(rtlDir,"tb/unit/sram_sp_macro_tb.v"),sram.testbench_sha256);
    for(const [key,result] of Object.entries(sram.equivalence))
      await verifyFile(join(build,"equivalence","sram-"+key+".log"),result.log_sha256);
  }
  for(const [name,lib] of Object.entries(sram.libraries)){
    const base=join(macros,name);
    await verifyFile(join(base,"lef",name+".lef"),lib.lef_sha256);
    await verifyFile(join(base,"verilog",name+"_stub.v"),lib.stub_sha256);
    await verifyFile(join(base,"verilog",name+".v"),lib.model_sha256);
    for(const entry of Object.values(lib.liberty)) await verifyFile(join(base,"lib",entry.file),entry.sha256);
  }
  for (const scene of scenarios) {
    const dir = join(build,scene.stage+"-"+scene.corner);
    await verifyFile(join(dir,"checks.tcl"),scene.script_sha256);
    await verifyFile(join(dir,"sram-pins.txt"),scene.sram.pin_report_sha256);
    for(const [name,group] of Object.entries(scene.sram.checks))
      await verifyFile(join(dir,scene.mode,name+".rpt"),group.report_sha256);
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
