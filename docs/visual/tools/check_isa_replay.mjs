import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {createHash} from "node:crypto";
import {createReplayLibrary} from "../js/isa-replay-library.js";
import {MultiProgram} from "../js/multi-program.js";
import {MultiReplay} from "../js/multi-replay.js";
import {Model} from "../js/model.js";
import {decodeRiscvWord} from "../js/riscv-decode.js";

const read = async path => JSON.parse(await readFile(new URL("../data/"+path+".json",import.meta.url)));
const language = process.argv[2] ?? "zh";
globalThis.location = new URL("http://localhost/?lang="+language);
const {createPipelineProgram} = await import("../js/single-issue-program.js");
const {bindCacheTopology} = await import("../js/single-cache.js");
const source = await readFile(new URL("../programs/rv32im-isa-replay.S",import.meta.url),"utf8");
const sourceHash = createHash("sha256").update(source.replaceAll("\r\n","\n")).digest("hex");
const expected = `lui auipc jal jalr beq bne blt bge bltu bgeu lb lh lw lbu lhu sb sh sw
  addi slti sltiu xori ori andi slli srli srai add sub sll slt sltu xor srl sra or and
  mul mulh mulhsu mulhu div divu rem remu csrrw csrrs csrrc csrrwi csrrsi csrrci
  fence fence.i ecall ebreak mret wfi cbo.inval cbo.clean cbo.flush`.split(/\s+/).sort();

const {createWideProgram}=await import("../js/wide-program.js");
const {pipelineConfig}=await import("../js/pipeline-config.js");
for (const id of ["multi-cycle","single-issue","dual-issue","quad-issue"]) {
  const topology = await read(id+"/topology"), raw = await read(id+"/isa-replay-trace");
  const model = new Model(await read("structure")), multi = id === "multi-cycle";
  const config=pipelineConfig(id.split("-")[0]),wide=!multi && config.wide;
  if (id==="single-issue") bindCacheTopology(topology);
  assert.equal(raw.meta.isa_replay.source_sha256,sourceHash);
  const arch = {id, createProgram:multi ? (raw,rev)=>new MultiProgram(raw,rev,(zh,en)=>language==="zh"?zh:en)
    : wide ? (raw,rev,links)=>createWideProgram(raw,config,links,rev) : (raw,rev,links)=>createPipelineProgram(raw,model,links),
    createReplay:multi ? (p,links)=>new MultiReplay(p,links) : p=>p.replay};
  const {program,engine,catalog} = createReplayLibrary(raw,arch,topology.revision,topology.links);
  const entries = catalog.flatMap(group=>group.entries);
  assert.deepEqual(entries.map(item=>item.mnemonic).sort(),expected);
  assert.equal(new Set(entries.map(item=>item.id)).size,expected.length);
  const results={lb:0xffffff81,lh:0xffff8081,lw:0x75318081,lbu:0x81,lhu:0x8081,
    mulh:3,mulhsu:0x80000008,mulhu:0x80000001,rem:0xfffffffc,remu:0x80000005,
    csrrw:0,csrrs:84,csrrc:95,csrrwi:79,csrrsi:12,csrrci:15};
  let actions=0;
  for (const {mnemonic,id:rowId,asm} of entries) {
    const replay=engine.build(rowId), row=replay.record, isTrap=["ecall","ebreak"].includes(mnemonic);
    const word=raw.meta.isa_replay.examples.find(e=>e.pc===row.pc).word;
    const fields=Object.fromEntries(decodeRiscvWord(parseInt(word,16)).fields);
    assert.equal(row.asm,asm);
    assert.equal(row.killed,null);
    if (multi) assert.equal(replay.cycles.at(-1).postEdge,isTrap ? "Trap" : "Writeback");
    else { assert.equal(row.retired,!isTrap); assert.ok(row.dispatch!=null && row.complete>=row.dispatch); }
    if (Object.hasOwn(results,mnemonic)) {
      const wb=multi ? raw.gpr_writes.find(w=>w.cycle===replay.end && w.addr===10) : row.wb;
      assert.equal(parseInt(wb?.data,16),results[mnemonic],mnemonic+" observed writeback");
    }
    if (!multi && (mnemonic.startsWith("cbo.") || ["sb","sh","sw","lb","lh","lw","lbu","lhu"].includes(mnemonic))) {
      assert.ok(replay.cycles.some(c=>c.steps.some(s=>s.linkId===(wide?"lsu--drouter":"lsu--dbus_router") && s.animatable &&
        program.trace.bit("top.u_core.u_lsu.dbus_fire",c.cycle))),mnemonic+" sampled D-Bus handshake");
    }
    if (id==="single-issue" && ["srai","slli","srli"].includes(mnemonic)) assert.equal(replay.fields.imm,5);
    if(isTrap) {
      const cause=mnemonic==="ecall" ? 11 : 3;
      assert.ok(replay.cycles.some(({cycle:k})=>program.trace.bit("top.u_core.u_csr.trap_valid",k) &&
        program.trace.int("top.u_core.u_csr.trap_mcause",k)===cause),mnemonic+" trap entry");
    }
    for(const [i,cycle] of replay.cycles.entries()) {
      assert.equal(cycle.cycle,replay.start+i);
      assert.ok(cycle.steps.length,`${mnemonic} empty T${cycle.cycle}`);
      for(const step of cycle.steps) {
        const desc = engine.describeStep?.(step,cycle,row) ?? program.describeStep(step,cycle.cycle,row);
        assert.ok(desc && step.label,mnemonic);
        assert.doesNotMatch(desc+" "+step.label,/\b(?:undefined|null|NaN)\b|\[object Object\]/);
        if(language==="en") assert.doesNotMatch(desc,/\p{Script=Han}/u);
        // S_DECODE physically pre-reads both ports. Only Execute / Dispatch
        // may claim a register as a semantic operand of this instruction.
        if (step.label==="ALU register operands" || step.label==="Branch operands") {
          assert.ok(fields.rs1,mnemonic); if(!fields.rs2) assert.ok(!step.values.some(v=>v.name==="b_q"));
        }
        for (const v of step.values) {
          if (["rs1","rs2","decode_rd","rd_q"].includes(v.name) && !multi)
            assert.ok(fields[v.name.startsWith("r") && v.name!=="rd_q" ? v.name : "rd"],mnemonic+" "+v.name);
        }
        if(row.wb) assert.equal(row.wb.addr,parseInt(word,16)>>>7&31);
        actions++;
      }
    }
  }
  console.log(`${id} ${language}: ${entries.length} distinct instructions in ${catalog.length} groups, ${actions} actions, ${raw.cycles} clocks, tohost=1`);
}
