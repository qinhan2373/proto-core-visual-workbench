import {physicalChannels, channelState, readReturns} from "./multi-bus.js?v=5e832a8284d1e9ce";

const memoryLinks = ["ifu--ibus_router","irouter--icache","lsu--dbus_router","drouter--dcache",
  "icache--axi","dcache--axi","axi--master","iflush--icache","iflush--dcache","dcache--icache-hold"];

// The external-memory TB instantiates top directly. Show the actual core-side
// AXI ports (4-bit IDs), before the SoC wrapper extends IDs or encodes ARPROT.
function benchPath(text) {
  return text.replace("u_axi_arbiter.axi_arid → proto_core_nic400.m_axi_arprot", "u_axi_arbiter.axi_arprot → proto_core_nic400.m_axi_arprot")
    .replaceAll("proto_core_nic400.u_top.", "top.")
    .replaceAll("proto_core_nic400.m_axi_", "top.axi_");
}
export function bindCacheTopology(topology) {
  const master = topology.nodes.proto_core_nic400;
  master.rtlPath = "top";
  master.file = "rtl/top.v";
  for (const [id,node] of Object.entries(topology.nodes)) {
    const n = node.cacheIntegration ?? node;
    n.rtlPath = benchPath(n.rtlPath);
    n.pins = n.pins.map(benchPath);
    if (n.dependencies) n.dependencies = n.dependencies.map(benchPath);
    if (n.portBindings) n.portBindings = n.portBindings.map(([p,d,net])=>[
      net === "proto_core_nic400.m_axi_arprot" ? "axi_arprot" : p, d, benchPath(net)
    ]);
    if (id === "proto_core_nic400") {
      // Look up the exact top-level AXI ports in the capture, not NIC-400 pins.
      n.portBindings = topology.pins[id].map(([port,direction])=>{
        const pin = port.replace(/^m_/, "");
        return [pin,direction,"top.u_axi_arbiter."+pin];
      });
    }
  }
  for (const id of memoryLinks) {
    const e = topology.links[id];
    e.signals = e.signals.map(benchPath);
  }
  master.dependencies = topology.links["axi--master"].signals;
  topology.pins.proto_core_nic400 = master.portBindings;
}

export function waitingForBus(trace,k,side) {
  const path=side==="i" ? "top.u_core.u_ifu.ibus_" : "top.u_core.u_lsu.dbus_";
  return trace.int(path+"valid",k)===1 && trace.int(path+"ready",k)===0;
}

export function cacheProjector(links, ids=memoryLinks) {
  const buses = ids.map(id=>{
    const bus = {id,...links[id]};
    const lane = i=>({index:i,path:bus.signals[i].split(" → ")[0],lane:bus.signals.length>1 ? id+"#"+i : undefined});
    return {bus,lane,...physicalChannels(bus,lane)};
  });
  return (frame, trace, k)=>{
    if (trace.int("top.rst", k)!==0) return;
    for (const {bus,lane,channels} of buses) {
      const emit = (state,fields,validPort,priority=1)=>{
        frame.active.add(bus.id);
        if (state==="stalled") frame.waiting.add(bus.id);
        for (const id of [bus.from,bus.to]) if (!frame.modules.includes(id)) frame.modules.push(id);
        if (fields.length) frame.transfers.push({link:bus.id,state,fields,validPort,priority});
      };
      if (bus.signals.length===1) {
        const [src,dst]=bus.signals[0].split(" → ");
        if (trace.bit(src,k) && trace.bit(dst,k)) emit("level",[]);
        continue;
      }
      for (const channel of channels) {
        const state=channelState(channel,trace,k);
        if (!state || state==="offered" || !trace.bit(channel.control.dst,k)) continue;
        const payload=channel.payload.filter(f=>{
          if (f.src.slice(0,f.src.lastIndexOf("."))!==channel.control.src.slice(0,channel.control.src.lastIndexOf("."))) return false;
          if (readReturns[f.dst] || /\b(?:ibus|dbus)_rdata$/.test(f.src) && !f.src.includes("axi")) return false;
          if (/_(wdata|wmask)$/.test(f.src) && trace.has(channel.write) && !trace.bit(channel.write,k)) return false;
          return trace.has(f.src) && trace.value(f.src,k)===trace.value(f.dst,k);
        });
        const priority = /_rvalid$/.test(channel.control.src) && state==="fired" ? 0 : 1;
        emit(state,payload.map(f=>f.lane),channel.control.src.split(".").at(-1),priority);
      }
      // The core-side read response follows the accepted request by one edge.
      if (k && /^(ifu--|lsu--|irouter--|drouter--)/.test(bus.id)) {
        const request=channels[0];
        if (!request || channelState(request,trace,k-1)!=="fired" ||
            (trace.has(request.write) && trace.int(request.write,k-1)!==0)) continue;
        // In the linked SoC trace, CBO completion returns directly to IDLE
        // without a LOAD_WB state. D-Bus read responses require a non-faulting
        // load handshake followed by a sampled LSU writeback.
        if (trace.meta?.socScene && (bus.id === "lsu--dbus_router" || bus.id === "drouter--dcache") &&
            ((trace.has("top.u_core.u_lsu.dbus_cbo") && trace.int("top.u_core.u_lsu.dbus_cbo",k-1)!==0) ||
             (trace.has("top.u_core.u_lsu.dbus_fault") && trace.int("top.u_core.u_lsu.dbus_fault",k-1)!==0) ||
             !trace.bit("top.u_core.lsu_wb_valid",k))) continue;
        const field=bus.signals.findIndex(s=>/_(?:rdata) → /.test(s));
        if (field>=0) {
          const [src,dst]=bus.signals[field].split(" → ");
          if (trace.has(src) && trace.value(src,k)===trace.value(dst,k)) emit("fired",[lane(field)]);
        }
      }
    }
  };
}
