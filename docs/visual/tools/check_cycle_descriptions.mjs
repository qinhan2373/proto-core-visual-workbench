// Check the reader's clock-edge and instruction attribution against the shipped samples.
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {MultiProgram} from "../js/multi-program.js";
import {MultiReplay} from "../js/multi-replay.js";
import {Model} from "../js/model.js";
import {ProgramDetail, buildProgramRows} from "../js/program-detail.js";
import {ProgramControls} from "../js/workbench-program.js";

globalThis.location = new URL("http://localhost/?lang=en");
const {createPipelineProgram} = await import("../js/single-issue-program.js");
const {bindCacheTopology} = await import("../js/single-cache.js");
const read = async path => JSON.parse(await readFile(new URL("../data/"+path+".json",import.meta.url)));
const multi = await read("multi-cycle/topology");
const single = await read("single-issue/topology");
const model = new Model(await read("structure"));
bindCacheTopology(single);

// Resolve the inspector step against the same timeline rows the reader clicks.
function stepReader(program) {
  const detail = Object.create(ProgramDetail.prototype);
  detail.model = buildProgramRows(program.trace, program);
  const rowsById = new Map(program.rows.map(row => [row.id, row]));
  return ProgramControls.prototype.readingAction.bind({program, detail, rowsById});
}

function checkText(text) {
  assert.equal(typeof text,"string");
  assert.ok(text.trim().length);
  assert.doesNotMatch(text,/\b(?:undefined|null|NaN)\b|\[object Object\]/);
}

function checkWriteback(program,replay,row,record) {
  const {trace}=program;
  const core="top.u_core.";
  for(const cycle of record.cycles) {
    const k=cycle.cycle, steps=cycle.steps;
    assert.ok(steps.length,row.asm+" empty replay cycle T"+k);
    if(cycle.postEdge) {
      assert.equal(steps.length,1);
      const [step]=steps;
      assert.ok(!step.animatable && !step.linkId);
      let pins=["pc"], nodes=["pc"];
      if(row.wb) {
        pins.push("u_regfile.regs["+row.wb.addr+"]");
        nodes.push("u_regfile");
        assert.ok(replay.describeStep(step,cycle).includes("(x"+row.wb.addr+")"));
      }
      if(cycle.postEdge==="Trap") {
        nodes.push("u_csr");
        pins.push("u_csr.mepc","u_csr.mcause_r","u_csr.mtval_r","u_csr.mstatus_val","halted");
      } else if(trace.bit(core+"u_csr.csr_wen",k-1)) {
        nodes.push("u_csr"); pins.push("u_csr.csr_addr","u_csr.csr_rdata");
      } else if(trace.bit(core+"u_csr.mret",k-1)) {
        nodes.push("u_csr"); pins.push("u_csr.mstatus_val");
      }
      assert.deepEqual(new Set(step.cursorNodes),new Set(nodes));
      for(const node of nodes) assert.ok(record.replayFootprint.nodes.has(node));
      for(const pin of pins) assert.equal(step.values.find(s=>s.path===core+pin)?.value,trace.value(core+pin,k));
      continue;
    }
    if(program.frames[k].name!=="Writeback") continue;
    const actions=steps.filter(s=>!s.axiPhase && s.label!=="End of capture" && s.label!=="Interrupted");
    const links=[];
    if(trace.bit(core+"is_load",k)) links.push("load");
    if(trace.bit(core+"rd_wen",k) && trace.int(core+"rd",k)>0) links.push("write");
    if(trace.bit(core+"u_csr.csr_wen",k)) links.push("csr_data");
    assert.deepEqual(actions.filter(s=>s.animatable).map(s=>s.linkId),links);
    const output=links.includes("write") || links.includes("csr_data") || trace.bit(core+"u_csr.mret",k);
    assert.equal(actions.filter(s=>s.label==="Next PC").length,output ? 0 : 1);
    const withPC=actions.filter(s=>s.values.some(v=>v.name==="npc_q"));
    assert.deepEqual(withPC,[actions.at(-1)]);
    assert.equal(withPC[0].values.find(s=>s.name==="npc_q").value,trace.value(core+"npc_q",k));
    assert.ok(replay.describeStep(withPC[0],cycle).includes("0x"+trace.int(core+"npc_q",k).toString(16)));
  }
}

for (const name of ["datapath","trap"]) {
  const raw = await read("multi-cycle/"+name+"-trace");
  for (const translate of [zh=>zh,(_,en)=>en]) {
    const program = new MultiProgram(raw,multi.revision,translate);
    const replay = new MultiReplay(program,multi.links);
    for (const [k] of program.frames.entries()) checkText(program.transitionReason(k));
    for (const row of program.rows) {
      const record=replay.build(row.id);
      checkWriteback(program,replay,row,record);
      for (const cycle of record.cycles) {
        for (const step of cycle.steps) checkText(replay.describeStep(step,cycle));
      }
    }
    if (name==="datapath") {
      const read = stepReader(program);
      assert.equal(read(2,0).action.module,"ibus");
      assert.equal(read(25,0).action.label,"Latch / RegRead");
      assert.equal(read(25,0).action.short,"L");
      assert.equal(read(26,0).action.module,"u_alu");
      assert.equal(replay.build(0).cycles.find(c=>c.cycle===25).phase.text,"Latch / RegRead");
      assert.match(program.transitionReason(25),/S_DECODE.*I-Bus.*rs1\/rs2.*IR.*a_q \/ b_q.*u_decode/);
      assert.match(program.transitionReason(31),/u_decode.*Instruction Class.*a_q \/ imm_i.*0x0 \+ 0x3 = 0x3.*Writeback/);
      const steps = replay.build(0).cycles.find(c=>c.cycle===26).steps;
      assert.deepEqual(steps.map(s=>s.label),["Decode latched IR","Classify instruction","ALU register operands","ALU immediate","ALU result"]);
      assert.equal(steps[1].values[0].value,"1");
    }
  }

  const program = createPipelineProgram(await read("single-issue/"+name+"-trace"),model,single.links);
  for (const [k] of program.frames.entries()) checkText(program.transitionReason(k));
  for (const row of program.rows) {
    const {cycles} = program.build(row.id);
    for (const cycle of [...cycles,...program.timelineCycles(row,cycles)]) {
      for (const step of cycle.steps) checkText(program.describeStep(step,cycle.cycle,row));
    }
  }
  if (name==="datapath") {
    assert.match(program.transitionReason(29),/Scoreboard.*t2.*MLU/);
    const read = stepReader(program);
    assert.equal(read(26,0).action.kind,"dispatch");
    assert.equal(read(27,0).action.kind,"wb");
    assert.equal(read(28,0).row.id,2);
    const wait = read(117,9);
    assert.equal(wait.row.id,10);
    assert.ok(wait.action.fetchWait);
    assert.equal(read(0,0).row,undefined);
    const write = program.actionsFor(0,27).find(s=>s.kind==="wb");
    assert.match(program.describeStep(write,27,program.rows[0]),/0x15.*t0 \(x5\).*wb0/);
    assert.match(program.describeStep({kind:"exec"},48,program.rows[3]),/DVU.*16\/32/);
  } else {
    assert.match(program.transitionReason(31),/0xb.*0x8000007c/);
  }
  console.log(name+": "+raw.cycles+" multi-cycle and "+program.frames.length+" single-issue cycles, timeline cards and replay actions passed");
}

const channels = {ar:"addr", r:"data", aw:"addr", w:"data", b:"resp"};

// Decode the reference directly from the unmodified samples, independently of the story.
function verifyCacheCycles(program, name, replay, requireWrites=false) {
  const {trace} = program;
  const counts = {ar:0,r:0,aw:0,w:0,b:0};
  const readStep = stepReader(program);
  const acceptedIn = text => [...text.matchAll(/[（(]AXI (AR|AW|R|W|B)\b/g)].map(m=>m[1].toLowerCase()).sort();
  for (let k=0; k<trace.cycles; k++) {
    const text = program.transitionReason(k);
    const reported = acceptedIn(text);
    const expected = [];
    for (const [phase,field] of Object.entries(channels)) {
      const external = "top.axi_"+phase;
      if (!(trace.bit(external+"valid",k) && trace.bit(external+"ready",k))) continue;
      expected.push(phase);
      counts[phase]++;
      const owners = ["i","d"].filter(side=>{
        const pin = `top.g_${side}cache.u_${side}cache.axi_${phase}`;
        return trace.bit(pin+"valid",k) && trace.bit(pin+"ready",k);
      });
      assert.equal(owners.length,1,name+" owner T"+k);
      const side = owners[0], cache = side.toUpperCase()+"-Cache", path = `top.g_${side}cache.u_${side}cache`;
      const value = trace.int(external+field,k);
      assert.equal(trace.value(external+field,k),trace.value(path+".axi_"+phase+field,k));
      const clause = text.split(/(?<=[。.)])\s*/u).find(s=>s.includes("(AXI "+phase.toUpperCase()) || s.includes("（AXI "+phase.toUpperCase()));
      assert.ok(clause && clause.includes("AXI Arbiter") && clause.includes("External AXI") && clause.includes(cache),
        name+" T"+k+": "+text);
      const inbound = phase==="r" || phase==="b";
      assert.equal(clause.indexOf("External AXI") < clause.indexOf(cache),inbound,name+" direction T"+k);
      if (value!=null) assert.ok(clause.match(/0x[0-9a-f]+/ig)?.includes("0x"+BigInt("0x"+trace.value(external+field,k)).toString(16)),name+" sampled payload T"+k);
      if (phase==="r" && trace.int(path+".state",k)===(side==="i"?2:5)) {
        const pos=trace.int(path+(side==="i"?".rf_beat":".beat"),k)+1;
        const total=trace.int(path+".burst_len",k)+1;
        if (program.config?.wide) assert.equal(total,256/program.config.axiDataWidth,name+" beats per 32-byte line");
        assert.ok(clause.includes(pos+"/"+total),name+" refill T"+k);
      }
      if (replay) {
        const step = replay.axiSteps(k).find(s=>s.axiPhase===phase);
        assert.ok(step,name+" missing replay action T"+k);
        const description = replay.describeStep(step,{cycle:k});
        assert.ok(description.includes(cache) && description.includes("AXI Arbiter"),description);
      }
    }
    assert.deepEqual(reported,expected.sort(),name+" accepted channels T"+k);
    if (program.describeStep) {
      const {action,row} = readStep(k);
      if (action) assert.deepEqual(acceptedIn(program.describeStep(action,k,row)),expected,name+" step T"+k);
    }
    if (!expected.length) {
      for (const side of ["i","d"]) {
        const path = `top.g_${side}cache.u_${side}cache`;
        const state = trace.int(path+".state",k);
        const phase = (side==="i" ? state===2 : [5,7].includes(state)) ? "r" :
          side==="d" && [3,9].includes(state) ? "b" : null;
        if (phase && trace.bit(path+".axi_"+phase+"ready",k) && trace.int(path+".axi_"+phase+"valid",k)===0)
          assert.ok(text.includes(side.toUpperCase()+"-Cache is waiting for AXI "+phase.toUpperCase()),name+" pending T"+k);
      }
    }
  }
  if (requireWrites) for (const n of Object.values(counts)) assert.ok(n>0,name+" missing channel");
  return counts;
}

async function checkCapturePair(label, multiRaw, singleRaw, writes=false) {
  const mc = new MultiProgram(multiRaw,multi.revision,(_,en)=>en);
  const si = createPipelineProgram(singleRaw,model,single.links);
  if (writes) for (const raw of [multiRaw,singleRaw]) assert.equal(raw.meta.stop_reason,"tohost-pass");
  const report = (arch,program,replay) => console.log(label,arch,program.trace.cycles,
    verifyCacheCycles(program,label+" "+arch,replay,writes));
  report("multi-cycle",mc,new MultiReplay(mc,multi.links));
  report("single-issue",si);
}

for (const name of ["datapath","trap"])
  await checkCapturePair(name,await read("multi-cycle/"+name+"-trace"),await read("single-issue/"+name+"-trace"));

// Optional pair from capture_multi.py / capture_single.py using programs/cache-writeback.S.
if (process.argv.length>2) {
  assert.equal(process.argv.length,4,"Expected multi-cycle and single-issue capture paths");
  const [mc,si]=await Promise.all(process.argv.slice(2).map(async path=>JSON.parse(await readFile(path))));
  await checkCapturePair("dirty eviction",mc,si,true);
}

const {createWideProgram}=await import("../js/wide-program.js");
const {pipelineConfig}=await import("../js/pipeline-config.js");
for(const key of ["dual","quad"]) {
  const config=pipelineConfig(key),topology=await read(config.id+"/topology");
  for(const trace of ["datapath","trap","isa-replay"]) {
    const raw=await read(config.id+"/"+trace+"-trace");
    const program=createWideProgram(raw,config,topology.links,topology.revision);
    const counts=verifyCacheCycles(program,config.id+"/"+trace,null,trace==="isa-replay");
    for(const [k,frame] of program.frames.entries()) {
      checkText(program.transitionReason(k));
      for(const step of frame.actions)checkText(program.describeStep(step,k));
    }
    console.log(config.id,trace,raw.cycles,"cycles",counts);
  }
}
