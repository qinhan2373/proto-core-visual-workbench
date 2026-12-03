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
  let clearCycles=0;
  for(const [k,f] of frames.entries()) {
    const where=name+" T"+k, int=pin=>trace.int(pin,k);
    const clear=int("top.u_core.score_clear_mask")>0;
    const mark=int(scoreboard+".score_mark_valid")===1 && int(scoreboard+".set_mask")>0;
    const hazard=int("top.u_core.u_dispatch.inst_valid")===1 && int(scoreboard+".score_hazard")===1;
    const nodes=new Set(), wires=new Set();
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
