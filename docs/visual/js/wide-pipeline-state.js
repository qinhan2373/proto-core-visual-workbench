import {registerAliases} from "../../../interactive/proto-core-visual-lab/module-state-model.js?v=5e832a8284d1e9ce";
import {portValue} from "./packed-port.js";

// These ports are sampled on the module instance itself, in little-endian slot order.
export function widePipelineState(model, node, trace, cycle) {
  const {lanes, writePorts, tracePath} = node;
  const path = name => tracePath + "." + name;
  const read = (name, at = cycle) => trace.int(path(name), at);
  const slice = (name, width, index, at = cycle) => {
    const pin = path(name);
    const field = portValue(trace.value(pin, at), width, index, trace.width(pin));
    return field != null && !/[xz]/i.test(field) ? parseInt(field, 16) : null;
  };
  const mapSlots = fn => Array.from({length: lanes}, (_, i) => fn(i));
  const d = model.data;
  if (model.id === "dispatch") {
    if (!trace.has(path("l_fire"))) return null;
    d.blocked = read("blocked");
    d.slots = mapSlots(i => ({
      word: slice("inst_bits",32,i), valid: slice("inst_valid",1,i), hazard: slice("score_hazard",1,i),
      ready: slice("l_target_ready",1,i), fire: slice("l_fire",1,i),
    }));
    d.issued = d.slots.every(s => s.fire !== null) ? d.slots.reduce((n,s) => n+s.fire,0) : null;
    model.outlets = [
      ...mapSlots(i => ({unit:"ALU"+i, valid:slice("alu_valid",1,i)})),
      ...["bru","csr","mlu","dvu","lsu"].map(unit => ({unit:unit.toUpperCase(), valid:read(unit+"_valid")})),
    ];
  } else if (model.id === "ifu") {
    if (!trace.has(path("count"))) return null;
    Object.assign(d, {
      pc:read("fetch_pc"), pendingValid:read("pend_valid"), pendingPc:read("pend_addr"),
      count:read("count"), depth:read("DEPTH"), head:read("head"), tail:read("tail"),
      valid:read("inst_valid"), redirectValid:read("redirect_valid"), redirectPc:read("redirect_pc"),
    });
    if (trace.has(path("alt_valid"))) Object.assign(d, {altValid:read("alt_valid"), altHit:read("alt_hit")});
  } else if (model.id === "regfile") {
    if (!trace.has(path("wb_valid"))) return null;
    model.reads = mapSlots(i => ["rs1","rs2"].map(source => ({
      valid:slice("rf_"+source+"_read_valid",1,i), addr:slice("rf_"+source+"_read_addr",5,i),
    })));
    const enable = trace.has(path("wb_eff")) ? "wb_eff" : "wb_valid";
    const writes = at => Array.from({length:writePorts}, (_,port) => ({
      port, valid:slice("wb_valid",1,port,at), effective:slice(enable,1,port,at),
      addr:slice("wb_addr",5,port,at), value:slice("wb_data",32,port,at),
    }));
    model.writes = writes(cycle);
    const previous = cycle ? writes(cycle-1) : [];
    model.cells = Array.from({length:32}, (_,index) => {
      const value = index ? read("regs["+index+"]") : 0;
      const old = cycle && index ? read("regs["+index+"]",cycle-1) : null;
      const isRead = source => model.reads.some(pair => pair[source].valid === 1 && pair[source].addr === index);
      return {
        index, alias:registerAliases[index], value, previous:old, locked:index===0,
        changed:index!==0 && value!==null && ((old!==null && old!==value) ||
          previous.some(p => p.effective===1 && p.addr===index && p.value===value)),
        writes:index ? model.writes.filter(p => p.valid===1 && p.addr===index) : [],
        read1:isRead(0), read2:isRead(1),
      };
    });
  } else if (model.id === "lsu") {
    if (!trace.has(path("e_valid"))) return null;
    Object.assign(d, {
      execute:read("e_valid"), writeback:read("w_valid"), external:read("ext_q"),
      address:read("addr"), loadData:read("load_data"), dbusValid:read("dbus_valid"),
      dbusReady:read("dbus_ready"), wbValid:read("wb_valid"),
    });
    const states = [];
    if (d.execute === 1) states.push(d.external === 1 && d.dbusValid === 1 && d.dbusReady === 0 ? "EXT_WAIT" : "EXEC");
    if (d.writeback === 1) states.push("LOAD_WB");
    d.stateName = states.join(" + ") || (d.execute === 0 && d.writeback === 0 ? "IDLE" : null);
    model.state = d.stateName;
  }
  model.observed = true;
  return model;
}
