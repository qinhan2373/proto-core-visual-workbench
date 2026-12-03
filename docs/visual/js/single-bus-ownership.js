// Resolve owners on the CPU's request/response channels. AXI line transfers
// are independent transactions and do not take an instruction tag.
const ifu="top.u_core.u_ifu.ibus_", lsu="top.u_core.u_lsu", dbus=lsu+".dbus_";
const channels=new Map([
  ["ifu--ibus_router",ifu],["irouter--icache",ifu],
  ["lsu--dbus_router",dbus],["drouter--dcache",dbus]
]);
const external=new Map([
  ["irouter--icache","top.u_ibus_router.iext_"],["drouter--dcache","top.u_dbus_router.dext_"]
]);

function fetchOwners(trace) {
  const request=new Map(), response=new Map();
  const dropped=new Set(trace.events.filter(e=>e.kind==="fetch_drop" && Number.isInteger(e.fetch)).map(e=>e.fetch));
  const discarded=new Set(trace.fetches.filter(f=>f.dropped!=null || dropped.has(f.id)).map(f=>f.cycle));
  for(const e of trace.events)
    if(e.kind==="fetch" && dropped.has(e.fetch)) discarded.add(e.cycle);

  const match=(owners,k,word,pin,id)=>{
    if(!Number.isInteger(k) || !/^(?:0x)?[\da-f]+$/i.test(word) || trace.int(ifu+pin,k)!==parseInt(word,16)) return;
    // Retain ambiguity even if another matching record follows the second.
    owners.set(k,owners.has(k) ? null : id);
  };
  for(const row of trace.instructions) {
    if(!Number.isInteger(row.id) || discarded.has(row.fetch)) continue;
    if(trace.bit(ifu+"valid",row.fetch) && trace.bit(ifu+"ready",row.fetch))
      match(request,row.fetch,row.pc,"addr",row.id);
    match(response,row.data,row.inst,"rdata",row.id);
  }
  // Walk back from a proven acceptance. Gaps, redirects and address changes
  // break the chain, including a later fetch of the same loop PC.
  for(let k=trace.cycles-2;k>=0;k--) {
    const owner=request.get(k+1);
    if(owner==null || !trace.bit(ifu+"valid",k) || trace.int(ifu+"ready",k)!==0 ||
        trace.int("top.rst",k)!==0 || trace.bit("top.u_core.u_ifu.redirect_valid",k)) continue;
    const addr=trace.int(ifu+"addr",k);
    if(addr!==null && addr===trace.int(ifu+"addr",k+1)) request.set(k,owner);
  }
  return {request,response};
}

function lsuOwner(trace,k) {
  if(k<0) return;
  const ids=new Set(trace.occupants(lsu,k).filter(o=>o.slot==="exec").map(o=>o.inst));
  if(ids.size!==1) return;
  const [id]=ids;
  if(Number.isInteger(id) && trace.instructions[id]?.id===id && trace.instructions[id].unit==="lsu") return id;
}

export function attributeBusTransfers(frames,trace) {
  const fetch=fetchOwners(trace);
  for(const [k,frame] of frames.entries()) {
    for(const t of frame.transfers) {
      const bus=channels.get(t.link);
      if(!bus) continue;
      // Independently qualify replay-derived copies as well as cache samples.
      t.instruction=undefined;
      const field=t.fields.find(f=>f.path.endsWith("_rdata")) ?? t.fields.find(f=>f.path.endsWith("_addr"));
      if(!field) continue;
      const reply=field.path.endsWith("_rdata"), pin=reply ? "rdata" : "addr";
      const evidence=trace.int(field.path,k), accepted=reply ? k-1 : k;
      const ready=t.state==="stalled" ? 0 : 1;
      if(evidence===null || evidence!==trace.int(bus+pin,k) || !trace.bit(bus+"valid",accepted) ||
          trace.int(bus+"ready",accepted)!==ready || (reply && bus===dbus && trace.int(dbus+"write",accepted)!==0)) continue;

      // A cache-side leg must correspond to the same physical request. For
      // read data this is the previous edge, even if a new request fires now.
      const ext=external.get(t.link);
      if(ext && (!trace.bit(ext+"valid",accepted) || trace.int(ext+"ready",accepted)!==ready ||
          trace.int(ext+"addr",accepted)===null || trace.int(ext+"addr",accepted)!==trace.int(bus+"addr",accepted) ||
          (bus===dbus && trace.int(ext+"write",accepted)!==trace.int(dbus+"write",accepted)))) continue;

      if(bus===ifu) t.instruction=(reply ? fetch.response : fetch.request).get(k) ?? undefined;
      else {
        const owner=lsuOwner(trace,k);
        if(!reply || owner===lsuOwner(trace,accepted)) t.instruction=owner;
      }
    }
  }
}
