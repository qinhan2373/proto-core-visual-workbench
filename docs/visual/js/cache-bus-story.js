import {cacheMachines, refillPosition} from "./multi-cache.js?v=5e832a8284d1e9ce";

const channels = {ar:"addr", r:"data", aw:"addr", w:"data", b:"resp"};
const payloadNames = {
  ar:["读地址","read address"], r:["读数据","read data"], aw:["写地址","write address"],
  w:["写数据","write data"], b:["写响应码","write response code"]
};
const arbiter = "AXI Arbiter", external = "External AXI";
const cachePaths = {icache:"top.g_icache.u_icache", dcache:"top.g_dcache.u_dcache"};
const samples = new WeakMap();

function sampleCycle(trace, k) {
  const events = [], waits = [];
  for (const [phase, field] of Object.entries(channels)) {
    const inbound = phase === "r" || phase === "b";
    const prefix = "top.axi_" + phase;
    const outside = trace.bit(prefix+"valid",k) && trace.bit(prefix+"ready",k);
    const outsideValue = trace.value(prefix+field,k);
    const inside = [];
    for (const [type, path] of Object.entries(cachePaths)) {
      const cache = type === "icache" ? "I-Cache" : "D-Cache";
      const pin = path + ".axi_" + phase;
      const valid = trace.int(pin+"valid",k), ready = trace.int(pin+"ready",k);
      if (valid == null || ready == null) continue;
      const code = trace.int(path+".state",k);
      const machine = cacheMachines[type];
      const state = machine.codes ? machine.codes[code] : machine.states[code]?.[0];
      if (valid && ready) {
        const position = phase === "r" ? refillPosition(path,trace,k,state) : null;
        inside.push({cache, phase, state, position, value:trace.value(pin+field,k)});
      } else if (valid || (ready && (phase === "r" && ["R","RF_R","U_R"].includes(state)
                                    || phase === "b" && ["WB_B","U_B"].includes(state)))) {
        waits.push({cache,phase,offered:valid === 1});
      }
    }
    // A buffered or partially sampled interface only supports describing its own hop.
    const joined = outside && inside.length === 1 && outsideValue != null && inside[0].value === outsideValue;
    for (const event of inside) {
      const route = joined ? [event.cache,arbiter,external] : [event.cache,arbiter];
      events.push({...event,route:inbound ? route.reverse() : route});
    }
    if (outside && !joined) events.push({phase,value:outsideValue,route:inbound ? [external,arbiter] : [arbiter,external]});
  }
  return {events,waits};
}

function at(trace,k) {
  let cycles = samples.get(trace);
  if (!cycles) samples.set(trace,cycles = []);
  return cycles[k] ??= sampleCycle(trace,k);
}

function describe(event, t) {
  const {phase, route, value, position, state} = event;
  const channel = "AXI " + phase.toUpperCase(), src = route[0], dst = route.at(-1);
  const via = route.length === 3 ? t(" 经 "+arbiter+" "," via "+arbiter) : "";
  const known = /^[0-9a-f]+$/i.test(value ?? "");
  const hex = known ? "0x"+value.replace(/^0+(?=.)/,"").toLowerCase() : value?.toUpperCase() ?? "—";
  let what = payloadNames[phase];
  if (phase === "r" && (state === "R" || state === "RF_R")) what = ["回填数据","refill data"];
  if (phase === "w" && state === "WB") what = ["脏行写回数据","dirty-line writeback data"];
  const beat = position ? position.beat+"/"+position.total : "";
  const returning = phase === "r" || phase === "b";
  const action = t(src+(via || " ")+"向 "+dst+(returning ? " 返回" : " 发送")+what[0]+" "+hex,
                   src+(returning ? " returns " : " sends ")+what[1]+" "+hex+" to "+dst+via);
  return {brief:channel+(beat ? " "+beat : "")+" → "+dst,
          text:action+t("（"+channel+(beat ? "，第 "+beat+" 拍" : "")+"）。",
                        " ("+channel+(beat ? ", beat "+beat : "")+").")};
}

// The caller may request a single replay action. Its route is already established
// by the two endpoint handshakes in MultiReplay. General narratives cover the clock.
export function cacheBusStory(trace,k,t,phase,route) {
  const {events,waits} = at(trace,k);
  const parts = events.filter(e=>!phase || (e.phase === phase && route.every(n=>e.route.includes(n))))
                      .map(e=>describe(e,t));
  if (parts.length) return {
    brief:parts.map(p=>parts.length > 1 ? p.brief.split(" → ")[0] : p.brief).join(" · "),
    text:parts.map(p=>p.text).join(t(""," "))
  };
  const text = phase || events.length ? "" : waits.map(({cache,phase,offered})=>{
    const ch = "AXI "+phase.toUpperCase();
    if (phase === "r" || phase === "b") {
      if (offered) return t(ch+" 已有效，"+cache+" 尚未就绪。",ch+" is valid, but "+cache+" is not ready.");
      return t(cache+" 正等待 "+ch+" "+(phase==="r"?"读数据":"写响应")+"。",
      cache+" is waiting for "+ch+" "+(phase==="r"?"read data":"write response")+".");
    }
    return t(cache+" 正等待 "+ch+" 握手。",cache+" is waiting for "+ch+" acceptance.");
  }).join(t(""," "));
  return {brief:"",text};
}
