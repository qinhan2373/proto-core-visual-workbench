// Audit the cycle projection against the shipped RTL samples, without a browser.
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {Model} from "../js/model.js";

// The reader's language selection runs at import time.
globalThis.location=new URL("http://localhost/?lang=en");
const {createPipelineProgram}=await import("../js/single-issue-program.js");
const {bindCacheTopology}=await import("../js/single-cache.js");
const read=async path=>JSON.parse(await readFile(new URL("../data/"+path+".json",import.meta.url)));
const model=new Model(await read("structure")), topology=await read("single-issue/topology");
bindCacheTopology(topology);
const pipeline=await read("single-issue/pipeline");
const scoreboard="top.u_core.u_scoreboard";
const visible=id=>pipeline.nodes[id]?.representedBy ?? id;
for(const name of ["datapath","trap"]) {
  const {frames,trace}=createPipelineProgram(await read("single-issue/"+name+"-trace"),model,topology.links);
  const drops=new Set(trace.events.filter(e=>e.kind==="fetch_drop").map(e=>e.fetch));
  const dropped=trace.fetches.filter(f=>f.dropped!=null || drops.has(f.id));
  let clearCycles=0;
  for(const [k,f] of frames.entries()) {
    const where=name+" T"+k, int=pin=>trace.int(pin,k);
    const clear=int("top.u_core.score_clear_mask")>0;
    const mark=int(scoreboard+".score_mark_valid")===1 && int(scoreboard+".set_mask")>0;
    const hazard=int("top.u_core.u_dispatch.inst_valid")===1 && int(scoreboard+".score_hazard")===1;
    const nodes=new Set(), wires=new Set();
    for(const t of f.transfers) {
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
  console.log(name+": "+frames.length+" cycles, "+clearCycles+" clear cycles verified");
}
