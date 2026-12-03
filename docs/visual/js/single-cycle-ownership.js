// Canvas participation at one clock edge. Replay can combine the scoreboard
// clear and retirement into a single writeback step, but the physical wires
// still carry those qualifiers independently of the selected replay narrative.
const core="top.u_core.", dispatch=core+"u_dispatch", scoreboard=core+"u_scoreboard";
const clearInputs=[
  ["wb0_select--score_clear","wb0_valid","wb0_addr","wb0"],
  ["lsu--score_clear","u_lsu.wb_valid","u_lsu.wb_addr","wb1"],
  ["bru--score_clear","u_bru.mis_valid","u_bru.mis_rd"],
  ["csr--score_clear","u_csr.csr_fault_valid","u_csr.csr_fault_rd"],
  ["lsu--score_clear","u_lsu.lsu_fault_valid","u_lsu.lsu_fault_rd"]
];
const faultInputs=[
  ["bru--fault_ctrl","sys_valid"],["bru--fault_ctrl","mis_valid"],
  ["lsu--fault_ctrl","lsu_fault_valid"],["csr--fault_ctrl","csr_fault_valid"],
  ["fault_ctrl--csr","trap_valid"],["dispatch--fault_ctrl","fault_valid"],["ifu--fault_ctrl","fetch_fault_valid"]
];

export function projectCycleOwners(frame,trace,k,links) {
  const byInstruction=frame.byInstruction=new Map();
  const owners=id=>{
    if (!byInstruction.has(id)) byInstruction.set(id,{nodes:new Set(),residents:new Set(),links:new Set()});
    return byInstruction.get(id);
  };
  const attribute=(id,link)=>{
    if (!Number.isInteger(id) || !links[link]) return;
    const parts=owners(id);
    parts.links.add(link);
    parts.nodes.add(links[link].from);
    parts.nodes.add(links[link].to);
  };
  const activate=(link,id)=>{
    if (!links[link]) return;
    frame.active.add(link);
    attribute(id,link);
  };
  for (const transfer of frame.transfers) {
    attribute(transfer.instruction,transfer.link);
    if (!Number.isInteger(transfer.instruction)) continue;
    const parts=owners(transfer.instruction);
    for(const field of transfer.fields) if(field.lane) parts.links.add(field.lane);
  }
  // Resident instructions can legitimately have only an internal operation,
  // e.g. a DVU iteration or a held IFU queue entry. A replay action's target
  // alone (such as Dispatch on a squashed fetch) is not participation.
  for(const a of frame.actions) {
    if(!["exec","ifu-hold","ifu-skid","dispatch-wait"].includes(a.kind)) continue;
    if(!frame.modules.includes(a.module)) frame.modules.push(a.module);
    owners(a.inst).nodes.add(a.module);
    owners(a.inst).residents.add(a.module);
  }
  const head=trace.occupants(dispatch,k)[0]?.inst;
  for(const reason of frame.gate.reasons) {
    for(const link of reason.links) {
      const edge=links[link];
      if(!edge) continue;
      const resident=trace.occupants(edge.from,k).filter(o=>o.slot==="exec");
      const id=edge.to===dispatch && trace.bit(dispatch+".inst_valid",k) ? head :
        resident.length===1 ? resident[0].inst : null;
      activate(link,id);
      if(frame.gate.state==="HELD") frame.waiting.add(link);
    }
  }
  const sample=pin=>trace.int(core+pin,k);
  const mask=trace.int(scoreboard+".score_clear_mask",k);
  if(mask>0 && mask===sample("score_clear_mask")) {
    activate("score_clear--scoreboard");
    for(const [link,valid,addr,port] of clearInputs) {
      const rd=sample(addr);
      if(sample(valid)!==1 || !(rd>0 && rd<32 && ((mask>>>rd)&1))) continue;
      if(valid==="u_lsu.lsu_fault_valid" && sample("u_lsu.lsu_fault_write")!==0) continue;
      const writers=frame.actions.filter(a=>port ? a.kind==="wb" &&
        trace.instructions[a.inst]?.wb?.port===port && trace.instructions[a.inst].wb.addr===rd :
        a.kind==="exec" && a.module===links[link]?.from && trace.instructions[a.inst]?.rd===rd);
      const id=writers.length===1 ? writers[0].inst : null;
      activate(link,id);
      attribute(id,"score_clear--scoreboard");
    }
  }
  if(trace.bit(scoreboard+".score_mark_valid",k) && trace.int(scoreboard+".set_mask",k)>0) {
    const rd=trace.int(scoreboard+".score_mark_addr",k);
    const issue=trace.eventsAt(k).find(e=>e.kind==="dispatch" && e.rd===rd);
    activate("dispatch--scoreboard",issue?.inst);
  }
  // A local exception is visible as a terminal on Pipeline and as a full
  // edge on Exception Control. Require both sampled ends of the qualifier.
  for(const [link,pin] of faultInputs) {
    const edge=links[link], src=edge?.from+"."+pin;
    if(!trace.bit(src,k)) continue;
    const binding=edge.signals.find(s=>s.startsWith(src+" → "));
    if(!binding || !trace.bit(binding.split(" → ")[1],k)) continue;
    const records=frame.actions.filter(a=>a.kind==="trap" && trace.instructions[a.inst]?.unit &&
      (edge.from===dispatch ? a.inst===head : edge.from===core+"u_"+trace.instructions[a.inst].unit));
    activate(link,records.length===1 ? records[0].inst : null);
  }
  for(const a of frame.actions) {
    if(a.kind!=="complete" || !trace.instructions[a.inst]?.retired) continue;
    const unit=trace.instructions[a.inst].unit, link=unit+"--retire_count";
    if(frame.active.has(link)) {
      attribute(a.inst,link);
      if(frame.active.has("retire_count--csr")) attribute(a.inst,"retire_count--csr");
    }
  }
}
