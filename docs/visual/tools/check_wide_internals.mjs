// Compare the visible lane and port projections with the packed RTL samples.
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {Trace} from "../js/data.js";
import {buildInternalModel} from "../js/module-state.js";
import {portValue} from "../js/packed-port.js";
import {pipelineConfig} from "../js/pipeline-config.js";

assert.equal(portValue("xxffe",5,1,20),"1f");
assert.equal(portValue("xxffe",5,2,20),"x");
const load = async (arch,file) => JSON.parse(await readFile(new URL("../data/"+arch+"/"+file+".json", import.meta.url),"utf8"));
const aluOps = "ADD SUB SLT SLTU XOR OR AND SLL SRL SRA LUI".split(" ");
const bruOps = "JAL JALR BEQ BNE BLT BGE BLTU BGEU ECALL EBREAK MRET WFI".split(" ");

for (const key of ["dual","quad"]) {
  const config = pipelineConfig(key);
  const {id:arch,lanes,writePorts} = config;
  const {nodes,rfReadPorts,rfWritePorts} = await load(arch,"topology");
  assert.equal(config.readPorts,rfReadPorts);
  assert.equal(writePorts,rfWritePorts);
  const model = {nodeById:new Map(Object.entries(nodes).map(([id,n]) =>
    [id,{...n, module:n.symbol, tracePath:n.rtlPath, architecture:arch, lanes, writePorts}]))};
  for (const program of ["datapath","trap","isa-replay"]) {
    const trace = new Trace(await load(arch,program+"-trace"));
    const at = (id,k) => buildInternalModel(model,trace,id,k);
    const val = (id,pin,k) => trace.int(nodes[id].rtlPath+"."+pin,k);
    const field = (id,pin,k,i,width) => {
      const path = nodes[id].rtlPath+"."+pin;
      const raw = trace.value(path,k);
      assert.ok(raw!=null,path);
      const pad = /^[xz]/i.test(raw) ? raw[0] : "0";
      const bits = raw.padStart(Math.ceil(trace.width(path)/4),pad).split("").map(c =>
        /[xz]/i.test(c) ? c.repeat(4) : parseInt(c,16).toString(2).padStart(4,"0")).join("");
      const end = bits.length-i*width;
      const part = bits.slice(end-width,end);
      return /[xz]/i.test(part) ? null : parseInt(part,2);
    };
    for (let k=0;k<trace.cycles;k++) {
      const dispatch=at("dispatch",k), ifu=at("ifu",k).data, rf=at("regfile",k);
      const fields = [["word","inst_bits",32],["valid","inst_valid",1],["hazard","score_hazard",1],
        ["ready","l_target_ready",1],["fire","l_fire",1]];
      for (let i=0;i<lanes;i++) {
        for (const [name,pin,width] of fields)
          assert.equal(dispatch.data.slots[i][name],field("dispatch",pin,k,i,width));
        assert.equal(dispatch.outlets[i].valid,field("dispatch","alu_valid",k,i,1));
        for (const [j,src] of ["rs1","rs2"].entries()) {
          const prefix="rf_"+src+"_read_";
          assert.deepEqual(rf.reads[i][j],{valid:field("regfile",prefix+"valid",k,i,1),addr:field("regfile",prefix+"addr",k,i,5)});
        }
        const id="alu"+i;
        assert.equal(at(id,k).data.operation,aluOps[val(id,"op_q",k)] ?? "—");
      }
      for (const {unit,valid} of dispatch.outlets.slice(lanes))
        assert.equal(valid,val("dispatch",unit.toLowerCase()+"_valid",k));
      assert.equal(dispatch.data.blocked,val("dispatch","blocked",k));
      for (const [name,pin] of Object.entries({pc:"fetch_pc",count:"count",depth:"DEPTH",head:"head",tail:"tail",
        pendingValid:"pend_valid",pendingPc:"pend_addr",valid:"inst_valid",redirectValid:"redirect_valid",redirectPc:"redirect_pc"}))
        assert.equal(ifu[name],val("ifu",pin,k));
      assert.equal("altHit" in ifu,lanes===4);
      if (lanes===4) {
        assert.equal(ifu.altHit,val("ifu","alt_hit",k));
        assert.equal(ifu.altValid,val("ifu","alt_valid",k));
      }
      for (let w=0;w<writePorts;w++) {
        const p=rf.writes[w];
        assert.equal(p.valid,field("regfile","wb_valid",k,w,1));
        assert.equal(p.addr,field("regfile","wb_addr",k,w,5));
        assert.equal(p.value,field("regfile","wb_data",k,w,32));
        if (p.valid===1 && p.addr>0)
          assert.ok(rf.cells[p.addr].writes.some(entry=>entry.port===w));
        if (p.effective===1 && p.addr>0 && p.value!=null && k+1<trace.cycles) {
          const next=at("regfile",k+1).cells[p.addr];
          assert.equal(next.value,p.value,arch+" "+program+" T"+k+" wb"+w);
          assert.ok(next.changed);
        }
      }
      for (const c of rf.cells) {
        assert.equal(c.value,c.index===0 ? 0 : val("regfile","regs["+c.index+"]",k));
        assert.equal(c.read1 || c.read2,rf.reads.flat().some(p=>p.valid===1 && p.addr===c.index));
      }
      const lsu=at("lsu",k).data;
      assert.equal(lsu.stateName?.includes("LOAD_WB") ?? false,val("lsu","w_valid",k)===1);
      if (val("lsu","e_valid",k)===1) assert.match(lsu.stateName,/EXEC|EXT_WAIT/);
      assert.equal(at("bru",k).data.operation,bruOps[val("bru","op_q",k)] ?? "—");
      const m=at("mlu",k).data;
      assert.equal(m.resultQ,val("mlu",lanes===4 ? "result" : "result_q",k));
    }
    console.log(arch,program,trace.cycles+" cycles OK");
  }
}
