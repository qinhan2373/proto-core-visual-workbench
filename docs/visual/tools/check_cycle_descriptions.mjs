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

for (const name of ["datapath","trap"]) {
  const raw = await read("multi-cycle/"+name+"-trace");
  for (const translate of [zh=>zh,(_,en)=>en]) {
    const program = new MultiProgram(raw,multi.revision,translate);
    const replay = new MultiReplay(program,multi.links);
    for (const [k] of program.frames.entries()) checkText(program.transitionReason(k));
    for (const row of program.rows) {
      for (const cycle of replay.build(row.id).cycles) {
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
