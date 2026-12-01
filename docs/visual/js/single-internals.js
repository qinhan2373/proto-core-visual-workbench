// These three catalog diagrams describe combinational blocks or ports, not
// extra instances. Read the same sampled endpoints that drive the real boxes.
export function portDiagram(type, trace, cycle) {
  const core="top.u_core.", dispatch=core+"u_dispatch.";
  const read=path=>trace.int(path,cycle);
  if(type==="gates") {
    if(!trace.has(dispatch+"blocked")) return null;
    return {id:type,title:"Dispatch Gate",cycle,observed:true,
      frame:{exInFlight:read(dispatch+"ex_in_flight"),lsuBlock:read(dispatch+"lsu_block"),
        exKill:read(dispatch+"ex_kill"),modules:{dispatch:{blocked:read(dispatch+"blocked")}}},
      data:{trapPending:read(dispatch+"trap_pending")},before:{}};
  }
  const port=type==="wb0" ? 0 : 1, prefix=core+"u_regfile."+type+"_";
  if(!trace.has(prefix+"valid")) return null;
  const frame={};
  for (const [suffix,name] of [["Valid","valid"],["Address","addr"],["Data","data"]]) frame[type+suffix]=read(prefix+name);
  const candidates=(port ? ["lsu"] : ["alu","bru","mlu","dvu","csr"]).map(unit=>({unit,wbValid:read(core+"u_"+unit+".wb_valid")}));
  return {id:type,title:type,cycle,observed:true,port,candidates,frame,data:{},before:{}};
}
