// State encodings and case arms from the RTL revisions in the two topology files.
// Coordinates are local to the inspector. Edges carry RTL predicates; observed
// state register samples, not evaluation of these expressions, select the edge.
const triangle = [[65,45],[253,45],[160,136]];
const threeStatePaths = {
  "0:0":"M48 31 C34 2 89 2 81 31", "1:1":"M236 31 C223 2 277 2 269 31",
  "2:2":"M142 150 C131 178 190 178 178 150",
  "0:1":"M104 40 H213", "1:0":"M213 52 H105",
  "1:2":"M250 60 Q241 98 184 120", "2:1":"M191 128 Q264 106 266 61",
  "2:0":"M132 122 Q77 95 68 61", "0:2":"M50 61 Q51 109 120 135"
};
export function threeState(names, guards) {
  return {height:177, states:names.map((name,i)=>[name,...triangle[i]]),
    edges:Object.entries(guards).map(([pair,guard])=>{
      const [from,to] = pair.split(":").map(i=>names[+i]);
      return [from,to,threeStatePaths[pair],guard];
    })};
}

export const lsuMachine = {
  ...threeState(["IDLE","EXEC","LOAD_WB"], {
    "0:0":"!lsu_valid", "0:1":"lsu_valid",
    "1:1":"!misaligned && !dbus_fire", "1:0":"misaligned || (dbus_fire && (store_q || is_cbo || dbus_fault))",
    "1:2":"!misaligned && dbus_fire && !store_q && !is_cbo && !dbus_fault",
    "2:0":"!lsu_valid", "2:1":"lsu_valid"
  }), file:"rtl/core/ex_stage/lsu.v#L68-L120"
};

const instructionBridge = {
  ...threeState(["AR","R","RESP"], {
    "0:0":"!axi_ar_fire", "0:1":"axi_ar_fire",
    "1:1":"!axi_r_fire", "1:0":"axi_r_fire && (drop || (fetch_araddr_match && !defer))",
    "1:2":"axi_r_fire && !drop && (!fetch_araddr_match || defer)",
    "2:1":"axi_ar_fire", "2:0":"!axi_ar_fire && (iflush || (fetch_araddr_match && ibus_valid && ibus_ready))",
    "2:2":"!axi_ar_fire && !iflush && !(fetch_araddr_match && ibus_valid && ibus_ready)"
  }), file:"rtl/bus/ibus_to_axi.v#L101-L162"
};

const dataBridge = {
  file:"rtl/bus/dbus_to_axi.v#L81-L143",height:262,
  states:[["IDLE",160,34],["AR",76,99],["R",76,167],["AW",244,99],["B",244,167],["RESP",160,230]],
  edges:[
    ["IDLE","IDLE","M144 20 C132 -2 188 -2 176 20","!dbus_valid"],
    ["IDLE","AR","M129 48 L86 83","dbus_valid && !dbus_cbo && !dbus_write"],
    ["IDLE","AW","M191 48 L234 83","dbus_valid && !dbus_cbo && dbus_write"],
    ["IDLE","RESP","M154 50 V213","dbus_valid && dbus_cbo != 0"],
    ["AR","AR","M47 85 C19 65 18 122 36 103","!(axi_arvalid && axi_arready)"],
    ["AR","R","M76 115 V150","axi_arvalid && axi_arready"],
    ["R","R","M48 153 C18 134 18 186 36 170","!axi_rvalid"],
    ["R","RESP","M89 183 L130 213","axi_rvalid"],
    ["AW","AW","M272 85 C302 65 302 122 284 103","!((aw_done || aw_fire) && (w_done || w_fire))"],
    ["AW","B","M244 115 V150","(aw_done || aw_fire) && (w_done || w_fire)"],
    ["B","B","M272 153 C302 134 302 186 284 170","!axi_bvalid"],
    ["B","RESP","M231 183 L190 213","axi_bvalid"],
    ["RESP","RESP","M146 245 C134 266 186 266 175 246","!dbus_valid"],
    ["RESP","IDLE","M168 214 V51","dbus_valid"]
  ]
};

export const coreMachine = {
  file:"rtl/core/core.v#L462-L542", height:275,
  states:[["FETCH",59,43],["DECODE",164,43],["EXECUTE",269,43],["MEMORY",164,147],
    ["DIVIDE",269,147],["WRITEBACK",164,232],["TRAP",59,147],["HALT",59,232]],
  edges:[
    ["FETCH","FETCH","M42 29 C32 3 87 3 76 29","!int_request && !ibus_fire"],
    ["FETCH","DECODE","M98 43 H124","!int_request && ibus_fire && !ibus_fault"],
    ["FETCH","TRAP","M67 59 V130","int_request || (ibus_fire && ibus_fault)"],
    ["DECODE","EXECUTE","M203 43 H229","1"],
    ["EXECUTE","TRAP","M247 59 V83 H86 V131","ex_trap"],
    ["EXECUTE","MEMORY","M259 59 V103 H171 V130","!ex_trap && is_mem"],
    ["EXECUTE","DIVIDE","M278 59 V130","!ex_trap && !is_mem && is_div"],
    ["EXECUTE","WRITEBACK","M309 43 H317 V232 H205","!ex_trap && !is_mem && !is_div"],
    ["MEMORY","MEMORY","M144 132 C117 103 185 103 176 131","!dbus_fire"],
    ["MEMORY","TRAP","M124 147 H100","dbus_fire && dbus_fault"],
    ["MEMORY","WRITEBACK","M164 163 V215","dbus_fire && !dbus_fault"],
    ["DIVIDE","DIVIDE","M291 132 C313 109 315 164 309 153","!div_done"],
    ["DIVIDE","WRITEBACK","M269 163 V193 H184 V215","div_done"],
    ["WRITEBACK","FETCH","M164 248 V263 H10 V43 H18","1"],
    ["TRAP","FETCH","M49 131 V60","!trap_halt"],
    ["TRAP","HALT","M59 163 V215","trap_halt"],
    ["HALT","HALT","M87 217 C106 192 118 242 99 235","1"]
  ]
};

// A two-state projection of a real one-bit register, explicitly named as such.
function flagMachine(register, names, set, clear, file, fields) {
  return {register, title:"Control register",file,fields,height:92,states:[[names[0],65,49],[names[1],253,49]],
    edges:[[names[0],names[1],"M105 42 H212",set],[names[1],names[0],"M213 56 H106",clear],
      [names[0],names[0],"M48 34 C30 6 91 6 82 34","!("+set+")"],
      [names[1],names[1],"M236 34 C220 6 280 6 270 34","!("+clear+")"]]};
}

export const multiDivider = flagMachine("busy",["IDLE","BUSY"],"start","!start && cnt == 0",
  "rtl/core/div.v#L39-L65",["cnt","done","result"]);
export const singleDivider = flagMachine("busy",["IDLE","BUSY"],"valid_q","!valid_q && cnt == 0",
  "rtl/core/ex_stage/dvu.v#L41-L76",["cnt","wb_valid","wb_data"]);
export const faultPending = flagMachine("pending_q",["CLEAR","PENDING"],"any_fault && !halted","trap_valid",
  "rtl/core/fault_ctrl.v#L111-L135",["drained","mcause_q","mepc_q"]);
export const busMachines = {
  ibus_to_axi:instructionBridge, dbus_to_axi:dataBridge,
  axi_arbiter:flagMachine("ar_locked",["FREE","LOCKED"],"axi_arvalid && !axi_arready","axi_arvalid && axi_arready",
    "rtl/bus/axi_arbiter.v#L100-L112",["sel_ibus","ar_sel_ibus"])
};

busMachines.ibus_router = flagMachine("itcm_resp",["EXTERNAL","ITCM"],"ibus_valid && ibus_ready && itcm_hit",
  "ibus_valid && ibus_ready && !itcm_hit","rtl/bus/ibus_router.v#L71-L82",["ibus_rdata"]);
const destinations = ["dtcm_hit","!dtcm_hit && itcm_hit","!dtcm_hit && !itcm_hit"];
const responseGuards = {};
for (const from of [0,1,2]) {
  for (const to of [0,1,2]) {
    responseGuards[from+":"+to] = (from === to ? "!(dbus_valid && dbus_ready) || (" : "dbus_valid && dbus_ready && (") + destinations[to] + ")";
  }
}
busMachines.dbus_router = {...threeState(["DTCM","ITCM","EXT"],responseGuards),
  register:"resp_sel",title:"Response selector",file:"rtl/bus/dbus_router.v#L82-L96"};

export function bindMachine(spec, owner, revision) {
  return spec && {...spec, owner, path:owner+"."+(spec.register ?? "state"),
    reset:{state:spec.states[0][0],path:owner+".rst",level:"1"},
    source:"https://github.com/openecos-projects/proto-core/blob/"+revision+"/"+spec.file};
}

export const systemStatusPins = {
  itcm_arbiter:"dbus_valid ibus_enable ibus_ready dbus_ready itcm_enable itcm_write",
  itcm:"enable write addr wmask rdata", dtcm:"enable write addr wmask rdata",
  top:"axi_arvalid axi_arready axi_rvalid axi_awvalid axi_wvalid axi_bvalid"
};
