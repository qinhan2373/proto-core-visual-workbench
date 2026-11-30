// Encodings and case arms of rtl/cache/{i,d}cache.v in the multi-cycle topology.
import { threeState } from "./proto-core-fsm.js?v=5e832a8284d1e9ce";

const icache = {
  ...threeState(["IDLE","AR","R"], {
    "0:0":"!start", "0:1":"start", "1:1":"!axi_arready", "1:2":"axi_arready",
    "2:2":"!(r_fire && axi_rlast)", "2:0":"r_fire && axi_rlast"
  }),
  title:"I-Cache controller", file:"rtl/cache/icache.v#L222-L260",
  fields:["ibus_addr","ibus_valid","ibus_ready","hit","start","axi_arvalid","axi_arready","axi_rvalid","axi_rlast","rf_beat","hold","iflush"]
};

const wbDone = "(wb_aw_done || aw_fire) && (wb_w_done || (w_fire && last_beat))";
const uncachedDone = "(u_aw_done || aw_fire) && (u_w_done || w_fire)";
// The two outer branches below IDLE are uncached reads and writes. Above it,
// the flush scan, dirty write-back and refill share WB_B's response paths.
const states = [
  ["IDLE",184,220,"接收请求"], ["WB_B",184,36,"写回应答"],
  ["FLUSH",42,112,"扫描脏行"], ["WB",130,112,"写回脏行"],
  ["RF_AR",240,112,"回填地址"], ["CBO",342,112,"维护应答"],
  ["FL_TAG",84,162,"读脏行标签"], ["RF_R",282,162,"回填数据"],
  ["U_AR",51,272,"非缓存读地址"], ["U_R",51,331,"非缓存读数据"],
  ["U_AW",327,272,"非缓存写请求"], ["U_B",327,331,"非缓存写应答"]
];
const holdGuards = {
  IDLE:"!flush_pend && !miss && !cbo_wb && !u_start", FLUSH:"!fl_last && !fl_hit",
  WB:"!("+wbDone+")", WB_B:"!b_fire",
  RF_AR:"!axi_arready", RF_R:"!(r_fire && axi_rlast)",
  U_AR:"!axi_arready", U_R:"!r_fire", U_AW:"!("+uncachedDone+")", U_B:"!b_fire"
};
const dcache = {
  title:"D-Cache controller", file:"rtl/cache/dcache.v#L460-L615",
  width:384, height:354, nodeWidth:68, nodeHeight:32, listGuards:true,
  // RTL leaves encoding 2 unused.
  codes:["IDLE","WB",null,"WB_B","RF_AR","RF_R","U_AR","U_R","U_AW","U_B","FLUSH","CBO","FL_TAG"],
  states,
  fields:["dbus_addr","dbus_valid","dbus_ready","dbus_write","hit_read","hit_write","miss","beat","r_fire","w_fire","flush_busy"],
  edges:[
    ["IDLE","FLUSH","M149 222 H20 Q12 222 12 214 V130","flush_pend"],
    ["IDLE","WB","M165 203 Q149 172 143 130","(miss && victim_dirty) || cbo_wb"],
    ["IDLE","RF_AR","M204 203 Q219 167 228 130","miss && !victim_dirty"],
    ["IDLE","U_AW","M219 231 C247 244 263 269 291 269","u_start && dbus_write"],
    ["IDLE","U_AR","M149 231 C119 244 111 269 87 269","u_start && !dbus_write"],
    ["WB","WB_B","M119 95 Q122 66 161 54",wbDone],
    ["WB_B","CBO","M219 36 H332 Q342 36 342 46 V94","b_fire && wb_from_cbo"],
    ["WB_B","FLUSH","M149 36 H52 Q42 36 42 46 V94","b_fire && !wb_from_cbo && wb_from_flush"],
    ["WB_B","IDLE","M184 53 V202","b_fire && !wb_from_cbo && !wb_from_flush && axi_bresp[1]"],
    ["WB_B","RF_AR","M207 53 Q225 69 231 94","b_fire && !wb_from_cbo && !wb_from_flush && !axi_bresp[1]"],
    ["CBO","IDLE","M342 129 V209 Q342 220 332 220 H220","1"],
    ["FL_TAG","WB","M98 145 L119 130","1"],
    ["RF_AR","RF_R","M253 129 L271 144","axi_arready"],
    ["RF_R","IDLE","M277 179 Q257 197 220 211","r_fire && axi_rlast"],
    ["U_AR","U_R","M51 289 V313","axi_arready"],
    ["U_R","IDLE","M86 331 H150 Q168 331 168 313 V238","r_fire"],
    ["U_AW","U_B","M327 289 V313",uncachedDone],
    ["U_B","IDLE","M292 331 H218 Q200 331 200 313 V238","b_fire"],
    ["FLUSH","IDLE","M39 129 V184 Q39 195 50 195 H110 Q128 195 148 211","fl_last"],
    ["FLUSH","FL_TAG","M56 129 L74 144","!fl_last && fl_hit"],
    ...states.filter(([name])=>holdGuards[name]).map(([name,x,y])=>[
      name,name,name === "IDLE" ? "M177 237 C173 260 195 260 191 238" :
        `M${x+8} ${y-17} c-4 -20 26 -20 22 -1`,holdGuards[name]
    ])
  ]
};
export const cacheMachines = {icache,dcache};

// capture_multi.py sets the capacity and line size. The pinned testbench
// inherits the two-way top parameters. Imported captures may use another setup.
export function cacheConfiguration(trace) {
  if (trace?.meta.memory_config !== "split-cache-4k") return null;
  return [["数据容量","4 KiB"],["组相联","64 组 × 2 路"],["缓存行","32 B / 行"]];
}

const operations = {
  AR:"AXI 读地址", RF_AR:"AXI 回填读地址", WB:"通过 AXI 写回脏行", WB_B:"等待 AXI 写回响应",
  U_AR:"发送非缓存读地址", U_R:"接收非缓存读数据", U_AW:"发送非缓存写地址与数据", U_B:"接收非缓存写响应",
  FLUSH:"扫描缓存行，查找需要写回的脏行", FL_TAG:"读取待写回行的标签", CBO:"向 D-Bus 返回缓存块操作结果"
};

export function refillPosition(path, trace, k, state) {
  if (state !== "R" && state !== "RF_R") return null;
  const beat = trace.int(path + (state === "R" ? ".rf_beat" : ".beat"), k);
  const len = trace.int(path + ".burst_len", k);
  return beat != null && len != null && beat <= len ? {beat:beat+1, total:len+1} : null;
}

export function cacheActivity(type, path, trace, k, state) {
  const value = name=>trace.int(path+"."+name,k);
  if (!state) return "";
  if (value("rst") === 1) return "复位，清除缓存行有效位";
  if (state === "R" || state === "RF_R") {
    const position = refillPosition(path, trace, k, state);
    const fire = value("r_fire");
    return (fire === 1 ? "缓存行回填，读数据握手" : fire === 0 ? "缓存行回填，等待读数据" : "缓存行回填") +
      (position ? ` · 第 ${position.beat} / ${position.total} 拍` : "");
  }
  if (state === "AR" || state === "RF_AR") {
    const ready = value("axi_arready");
    return operations[state]+(ready === 1 ? "握手" : ready === 0 ? "等待握手" : "");
  }
  if (state !== "IDLE") return operations[state];
  if (type === "icache") {
    if (value("iflush") === 1) return "FENCE.I 使指令行失效";
    if (value("hold") === 1) return "暂停取指，等待 D-Cache 刷新";
    if (value("ibus_fault") === 1) return "向 I-Bus 返回取指故障";
    if (value("ibus_fire") === 1) return "取指命中，I-Bus 握手";
    if (value("start") === 1) return "取指缺失，准备回填";
    if (value("ibus_valid") === 1) return "查找指令所在的缓存行";
    if (value("ibus_valid") === 0) return "等待取指请求";
  } else {
    if (value("flush_pend") === 1) return "准备扫描缓存行";
    if (value("hit_read") === 1) return "Load 命中，读取缓存行";
    if (value("hit_write") === 1) return "Store 命中，更新数据并置脏";
    if (value("miss") === 1) return "访存缺失，选择替换行";
    if (value("u_start") === 1) return "启动非缓存访问";
    if (value("dbus_valid") === 1) return value("is_cbo") === 1 ? "处理缓存块操作" : "处理 D-Bus 请求";
    if (value("dbus_valid") === 0) return "等待 Load / Store 请求";
  }
  return "";
}
