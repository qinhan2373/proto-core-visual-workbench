const widths = {single:1, dual:2, quad:4};

export function pipelineConfig(key) {
  if (!Object.hasOwn(widths,key)) key="single";
  const lanes=widths[key], id=key+"-issue", wide=lanes>1;
  const names={dispatch:"top.u_core.u_dispatch",csr:"top.u_core.u_csr",dvu:"top.u_core.u_dvu",
    fault_ctrl:"top.u_core.u_fault_ctrl",writeback:"wb0_select",redirect:"redirect_select"};
  return {key,id,lanes,wide,readPorts:2*lanes,writePorts:wide ? lanes+2 : 2,axiDataWidth:32*lanes,
    title:key[0].toUpperCase()+key.slice(1)+"-Issue",directory:"data/"+id+"/",schema:id+"-timing/v3",
    node:name=>wide ? name : names[name] ?? "top.u_core.u_"+name};
}

export function dividerSample(trace,k) {
  const path="top.u_core.u_dvu.";
  if(!trace.bit(path+"busy",k)) return null;
  const count=trace.int(path+"cnt",k);
  return {rounds:count!=null && count<=32 ? 32-count : null,
    quotient:trace.int(path+"quot",k),writeback:trace.int(path+"wb_valid",k)};
}
