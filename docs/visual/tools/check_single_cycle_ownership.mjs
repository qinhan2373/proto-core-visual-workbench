// Audit the cycle projection against the shipped RTL samples, without a browser.
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {Model} from "../js/model.js";

// The reader's language selection runs at import time.
globalThis.location=new URL("http://localhost/?lang=en");
const {createPipelineProgram}=await import("../js/single-issue-program.js");
const {indexTrace}=await import("../js/single-dispatch-control.js");
const {gateCardData}=await import("../js/single-issue-dispatch.js");
const {bindCacheTopology}=await import("../js/single-cache.js");
const read=async path=>JSON.parse(await readFile(new URL("../data/"+path+".json",import.meta.url)));
const model=new Model(await read("structure")), topology=await read("single-issue/topology");
bindCacheTopology(topology);
const pipeline=await read("single-issue/pipeline");
const scoreboard="top.u_core.u_scoreboard";
const visible=id=>pipeline.nodes[id]?.representedBy ?? id;
for(const name of ["datapath","trap"]) {
  const program=createPipelineProgram(await read("single-issue/"+name+"-trace"),model,topology.links);
  const {frames,trace}=program, {buckets}=indexTrace(program);
  assert.equal(buckets.get("other").length,0,name+" unclassified cycles");
  const totals=[...buckets].filter(([id])=>id!=="other");
  assert.equal(totals.length,7);
  const cycles=totals.flatMap(([,list])=>list).sort((a,b)=>a-b);
  assert.deepEqual(cycles,frames.map((_,k)=>k),name+" one category per cycle");
  const drops=new Set(trace.events.filter(e=>e.kind==="fetch_drop").map(e=>e.fetch));
  const dropped=trace.fetches.filter(f=>f.dropped!=null || drops.has(f.id));
  let replaySteps=0, timelineCards=0;
  for(const row of program.rows) {
    const record=program.build(row.id);
    for(const {cycle,steps} of record.cycles) for(const step of steps) {
      assert.equal(step.hasSampledActivity, Boolean(step.module || step.target || step.links?.length),name+" replay cursor "+step.id);
      for(const {name:pin} of step.values) {
        if(pin==="rs1") assert.ok(record.fields.usesRs1,step.id+" spurious rs1");
        if(pin==="rs2") assert.ok(record.fields.usesRs2,step.id+" spurious rs2");
        if(pin==="rd_q") assert.ok(record.fields.writesRd && record.fields.rd,step.id+" spurious rd");
      }
      if(step.module) assert.ok(step.cursorNodes.includes(step.module),name+" missing module "+step.id);
      assert.ok(program.actionsFor(row.id,cycle).length);
      for(const id of step.linkIds) {
        const edge=topology.links[id];
        assert.ok(frames[cycle].active.has(id) && step.cursorNodes.includes(edge.from) && step.cursorNodes.includes(edge.to),
          name+" replay route "+step.id+" "+id);
      }
      replaySteps++;
    }
    for(const {cycle,steps} of program.timelineCycles(row,record.cycles)) {
      assert.equal(steps.length,1,name+" timeline I"+row.id+" T"+cycle);
      if(steps[0].fetchWait) assert.ok(frames[cycle].transfers.some(t=>t.link==="ifu--ibus_router" &&
        t.state==="stalled" && t.instruction===row.id),name+" fetch-wait owner T"+cycle);
      timelineCards++;
    }
  }
  console.log(name+": "+replaySteps+" replay steps, "+timelineCards+" instruction-cycle cards verified");
  let clearCycles=0;
  for(const [k,f] of frames.entries()) {
    const where=name+" T"+k, int=pin=>trace.int(pin,k);
    const clear=int("top.u_core.score_clear_mask")>0;
    const mark=int(scoreboard+".score_mark_valid")===1 && int(scoreboard+".set_mask")>0;
    const hazard=int("top.u_core.u_dispatch.inst_valid")===1 && int(scoreboard+".score_hazard")===1;
    const nodes=new Set(), wires=new Set();
    for(const t of f.transfers) {
      const row=trace.instructions[t.instruction];
      if(row) {
        const word=parseInt(row.inst,16), op=word&127, funct3=(word>>>12)&7;
        const rs1=[0x33,0x13,0x03,0x67,0x23,0x63].includes(op) ||
          (op===0x73 && [1,2,3].includes(funct3)) || (op===0x0f && funct3===2);
        const rs2=[0x33,0x23,0x63].includes(op);
        const rd=(word>>>7)&31;
        for(const {path} of t.fields) {
          const pin=path.split(".").at(-1);
          if (/_rd$/.test(pin)) assert.ok(rd && ([0x33,0x13,0x03,0x67,0x37,0x17,0x6f].includes(op) ||
            (op===0x73 && [1,2,3,5,6,7].includes(funct3))),where+" "+pin+" on "+row.asm);
          if (/^rf_rs1_/.test(pin)) assert.ok(rs1,where+" "+row.asm+" rs1");
          if (/^rf_rs2_/.test(pin)) assert.ok(rs2,where+" "+row.asm+" rs2");
        }
        if (!rs1 && !rs2) assert.ok(!t.link.startsWith("regfile--") && t.link!=="dispatch--regfile",where+" spurious read");
      }
      if(t.link.includes("axi")) assert.equal(t.instruction,undefined,where+" AXI line transfer");
      if(!["ifu--ibus_router","irouter--icache","lsu--dbus_router","drouter--dcache"].includes(t.link)) continue;
      const reply=t.fields.some(field=>field.path.endsWith("_rdata"));
      const isFetch=t.link==="ifu--ibus_router" || t.link==="irouter--icache";
      if(isFetch && dropped.some(tx=>(reply ? tx.data : tx.cycle)===k))
        assert.equal(t.instruction,undefined,where+" discarded fetch");
      if(t.instruction==null) continue;
      const owner=f.byInstruction.get(t.instruction);
      assert.ok(owner.links.has(t.link) && owner.nodes.has(topology.links[t.link].to),where+" hover footprint");
      if(!isFetch) {
        const residents=trace.occupants("top.u_core.u_lsu",k).filter(o=>o.slot==="exec");
        assert.deepEqual([...new Set(residents.map(o=>o.inst))],[t.instruction],where+" LSU owner");
        continue;
      }
      const pin="top.u_core.u_ifu.ibus_";
      let accepted=k;
      while(!reply && accepted<trace.cycles && trace.bit(pin+"valid",accepted) && trace.int(pin+"ready",accepted)===0 &&
          trace.int(pin+"addr",accepted)===int(pin+"addr")) accepted++;
      const matches=trace.instructions.filter(r=>reply ? r.data===k && parseInt(r.inst,16)===int(pin+"rdata") :
        r.fetch===accepted && parseInt(r.pc,16)===int(pin+"addr"));
      assert.deepEqual(matches.map(r=>r.id),[t.instruction],where+" unique fetch owner");
    }
    if(name==="datapath" && [8,28,92,117,223,255].includes(k)) {
      const expected={8:[0],28:[4,3],92:[8,undefined,6],117:[10],223:[38,37,34],255:[47,46]}[k];
      const owner=(link,pin)=>f.transfers.find(t=>t.link===link && t.fields.some(s=>s.path.endsWith(pin)))?.instruction;
      assert.equal(owner("ifu--ibus_router","_addr"),expected[0],where+" fetch request");
      assert.equal(owner("ifu--ibus_router","_rdata"),expected[1],where+" instruction word");
      if(expected.length===3) assert.equal(owner("lsu--dbus_router",k===223?"_rdata":"_addr"),expected[2],where+" LSU");
    }
    if(name==="trap" && k===31) {
      assert.ok(f.active.has("fault_ctrl--csr") && f.active.has("csr--redirect_select"));
      assert.ok(gateCardData(trace,k,f.gate).explanation.includes("trap_valid=1"));
    }
    if(name==="trap" && [30,31,84,155,197,216].includes(k)) assert.ok(buckets.get("redirect").includes(k));
    if(name==="datapath" && k===264) {
      assert.ok(f.active.has("bru--retire_count") && !f.active.has("regfile--bru") && !f.active.has("bru--wb0_select"));
    }
    if(name==="trap" && k===frames.length-1)
      assert.ok(f.transfers.some(t=>t.link==="ifu--ibus_router" && t.state==="stalled" && t.instruction==null),where+" unfinished wait");
    for(const link of f.active) {
      const edge=topology.links[link];
      if(!edge) continue;
      nodes.add(edge.from); nodes.add(edge.to);
      if(!pipeline.routes[link] || visible(edge.from)===visible(edge.to)) continue;
      wires.add(visible(edge.from)); wires.add(visible(edge.to));
    }
    for(const [id,n] of Object.entries(pipeline.nodes))
      if(n.terminals?.some(t=>t.links.some(link=>f.active.has(link)))) wires.add(visible(id));
    assert.equal(f.active.has("score_clear--scoreboard"),clear,where+" clear bus");
    assert.equal(nodes.has(scoreboard) || f.modules.includes(scoreboard),clear || mark || hazard,where+" scoreboard");
    if(clear) {
      clearCycles++;
      assert.ok([...f.active].some(link=>topology.links[link]?.to==="score_clear"),where+" clear driver");
    }
    for(const id of f.modules) {
      if(!pipeline.nodes[id] || wires.has(visible(id))) continue;
      assert.ok(trace.occupants(id,k).length,where+" isolated without local operation: "+id);
    }
    if(name==="datapath" && k===255) {
      const branch=f.byInstruction.get(45), writer=f.byInstruction.get(44);
      assert.equal(int(scoreboard+".score_clear_mask"),0x80);
      assert.ok(writer.links.has("wb0_select--score_clear") && writer.links.has("score_clear--scoreboard"));
      assert.ok(branch.links.has("dispatch--bru") && !branch.nodes.has(scoreboard));
    }
  }
  console.log(Object.fromEntries(totals.map(([id,cycles])=>[id,cycles.length])));
  console.log(name+": "+frames.length+" cycles, "+clearCycles+" clear cycles verified");
}

// Cross-check the displayed slot / write-port associations against packed RTL pins.
const {indexWideDecisions}=await import("../js/pipeline-controls.js");
const {createWideProgram,writePortSample}=await import("../js/wide-program.js");
const {pipelineConfig}=await import("../js/pipeline-config.js");
for (const architecture of ["dual","quad"]) {
  const config=pipelineConfig(architecture), topology=await read(config.id+"/topology");
  for (const name of ["datapath","trap","isa-replay"]) {
    const raw=await read(config.id+"/"+name+"-trace");
    const program=createWideProgram(raw,config,topology.links,topology.revision);
    const {trace,frames,statistics}=program;
    assert.equal(trace.width("top.axi_rdata"),config.axiDataWidth);
    const histogram=Array(config.lanes+1).fill(0);
    let writes=0,issues=0;
    for (const [k,frame] of frames.entries()) {
      const where=config.id+" "+name+" T"+k;
      const mask=trace.int("top.u_core.u_dispatch.inst_valid",k) & trace.int("top.u_core.u_dispatch.inst_ready",k);
      const accepted=frame.slots.filter(slot=>slot.unit);
      assert.equal(frame.slots.length,config.lanes);
      assert.equal(accepted.reduce((bits,slot)=>bits|(1<<slot.lane),0),mask,where+" accept mask");
      assert.equal(frame.issued,accepted.length);
      histogram[accepted.length]++;
      for (const slot of accepted) {
        const row=trace.instructions[slot.inst], parts=frame.byInstruction.get(row.id);
        assert.equal(row.lane,slot.lane);
        assert.equal(row.dispatch,k);
        if(slot.unit==="undef") {
          assert.equal(parts.links.has("dispatch--fault_ctrl"),trace.bit("top.u_core.u_dispatch.fault_valid",k),where+" fault output");
        } else {
          assert.ok(parts.links.has("dispatch--"+slot.unit),where+" destination");
        }
        const port="top.u_core.u_dispatch.inst_bits",bits=trace.value(port,k);
        const payload=program.projectPayload(row,k,{name:"inst_bits",value:bits,width:trace.width(port)});
        assert.equal(parseInt(payload.value,16),parseInt(row.inst,16),where+" issue word");
        const usesRF=Object.keys(row.operands).length>0;
        assert.equal(parts.links.has("regfile--"+slot.unit),usesRF,where+" register inputs");
        for(const s of program.actionsFor(row.id,k).filter(s=>s.module==="regfile")) {
          for(const v of s.values) {
            const pin="top.u_core.u_regfile."+v.name,packed=trace.value(pin,k);
            if(!/^[0-9a-f]+$/i.test(packed))continue;
            assert.equal(BigInt("0x"+v.value),(BigInt("0x"+packed)>>BigInt(32*slot.lane))&0xffffffffn,where+" operand slice");
          }
        }
        issues++;
      }
      for(const step of frame.actions.filter(s=>s.kind==="wb")) {
        const {wb}=step.row,port=Number(wb.port.slice(2));
        const sampled=writePortSample(trace,k,port);
        assert.ok(sampled.valid && sampled.rd===wb.addr && parseInt(sampled.data,16)===parseInt(wb.data,16),where+" sampled write port");
        assert.ok(port<config.writePorts && (trace.int("top.u_core.wb_valid",k) & (1<<port)),where+" wb_valid");
        for (const [name,width,value] of [["wb_addr",5,wb.addr],["wb_data",32,parseInt(wb.data,16)]]) {
          const path="top.u_core."+name;
          const projected=program.projectPayload(step.row,k,{name,width:trace.width(path),value:trace.value(path,k)});
          assert.equal(parseInt(projected.value,16),value,where+" "+wb.port+" "+name);
        }
        assert.ok(step.linkIds.includes("writeback--regfile"),where+" writeback route");
        writes++;
      }
      for(const t of frame.transfers) {
        if(t.instruction!=null) assert.ok(frame.byInstruction.get(t.instruction).links.has(t.link),where+" owner");
        t.fields.forEach(({path})=>assert.ok(trace.has(path),where+" "+path));
      }
    }
    assert.deepEqual(histogram,statistics.histogram);
    const {buckets}=indexWideDecisions(program);
    assert.deepEqual([...buckets.values()].flat().sort((a,b)=>a-b),frames.map((_,k)=>k));
    assert.equal(buckets.get("full").length,histogram[config.lanes]);
    assert.equal(buckets.get("partial").length,histogram.slice(1,-1).reduce((a,b)=>a+b,0));
    console.log(config.title+" "+name+": "+frames.length+" cycles, "+issues+" issues, "+writes+" port writes, histogram "+histogram.join("/"));
  }
}
