import { WorkbenchDataflow, inspectionOnly } from "./workbench-dataflow.js";

const latched = new Set([
  "word",
  "read",
  "npc",
  "latch",
  "csr_new",
  "div_result",
  "pc_wb",
  "pc_update",
  "write",
  "csr_data",
  "trap_record",
  "trap_pc",
  "capture"
]);
// Core value paths carry a sample when consumed, even if its bits did not
// toggle. Match bits, enables and selectors remain visible as activity.
const valuePaths = new Set(`fetch rs inst branch_inputs op_u_alu op_u_mul op_u_div op_address op_dbus
  alu_result mul_result result_wb addr load load_wb csr_a csr_addr csr_feedback csr_old pc_normal
  mtvec mepc pc_plus4 pc_next pc_branch pc_alu ir_trap pc_trap`.split(/\s+/));
const valueFields = {
  alu_cmd:["imm_i","imm_u"], decode_addr:["imm_i","imm_s"], decode_branch:["imm_i","imm_j","imm_b"],
  csr_cmd:["imm_z"], taken:["target"], decode_rd:["rd"], csr_trap_status:["int_cause"],
  target_mis:["target"], mem_mis:["mem_addr","addr_q"]
};
// ibus_router.itcm_resp and dbus_router.resp_sel latch the target on a
// successful request. The core consumes read data in the following state.
const readReturns = {
  "top.u_core.ibus_rdata": "fetch",
  "top.u_ibus_router.itcm_rdata": "fetch-itcm",
  "top.u_ibus_router.iext_rdata": "fetch-ext",
  "top.u_core.dbus_rdata": "load",
  "top.u_dbus_router.dtcm_rdata": "load-0",
  "top.u_dbus_router.ditcm_rdata": "load-1",
  "top.u_dbus_router.dext_rdata": "load-2"
};

function physicalChannels(bus, graph) {
  const fields = bus.signals.map((binding, index) => {
    const [src, dst] = binding.replace("（经组合逻辑）", "").split(" → ");
    const lane = graph.linkEls.get(bus.members?.[index])?.e ?? bus;
    return { src, dst, lane };
  });
  const channels = [];
  for (const control of fields) {
    const valid = control.src.endsWith("valid"),
      enabled = /(?:[._])enable$/.test(control.src);
    if (!valid && !enabled) continue;
    const root = control.src.slice(0, valid ? -5 : -6);
    const readyPin = root + "ready";
    const ack = fields.find((f) => f.src === readyPin || f.dst === readyPin);
    const ready = ack ? readyPin : null;
    if (valid && !ready) continue;
    const payload = fields.filter(
      (f) =>
        [f.src, f.dst].some((path) => path.startsWith(root)) &&
        f !== control &&
        !readReturns[f.dst] &&
        !/(valid|ready|enable)$/.test(f.src) &&
        !(bus.id.includes("u_core>") && /_next_/.test(f.src))
    );
    channels.push({ control, ready, ack, payload, write: root + "write" });
  }
  return { channels, returns: fields.filter((f) => readReturns[f.dst]) };
}

export class MultiDataflow extends WorkbenchDataflow {
  bindSignals(graph) {
    this.channels = new Map(graph.model.links
      .filter(bus => bus.signals?.[0]?.startsWith("top."))
      .map(bus => [bus, physicalChannels(bus, graph)]));
  }

  qualify(frame, trace, k) {
    const graph = this.graph;
    if (frame.name === "Reset") return;
    const bit = name => trace.bit("top.u_core." + name, k);
    if (frame.name === "Fetch" && bit("ibus_valid") && trace.value("top.u_core.ibus_ready", k) === "0")
      this.waiting.add("fetch");
    if (frame.name === "Memory" && bit("dbus_valid") && trace.value("top.u_core.dbus_ready", k) === "0")
      for (const id of ["addr","op_dbus","ir_dbus","class_dbus","decode_dbus"])
        if (frame.active.has(id)) this.waiting.add(id);
    const record = (bus, fields, state, validPort, priority = 2) => {
      if (!fields?.length) return;
      for (const field of fields) {
        this.active.add(field.lane.id);
        if (state === "stalled") this.waiting.add(field.lane.id);
      }
      this.active.add(bus.id);
      if (state === "stalled") this.waiting.add(bus.id);
      if (this.channels.has(bus)) {
        // Handshake and sideband pins qualify a transaction. Only its address,
        // data, byte mask or response code gets a travelling value label.
        fields = fields.filter(f => trace.has(f.src) && /(?:addr|data|mask|strb|resp)$/.test(f.src));
      }
      if (fields.length) this.events.push({ bus, fields, state, validPort, priority });
    };
    const returning = new Set();
    if (frame.name === "Decode") {
      returning.add("fetch");
      const itcm = trace.value("top.u_ibus_router.itcm_resp", k);
      if (itcm === "0" || itcm === "1") returning.add(itcm === "1" ? "fetch-itcm" : "fetch-ext");
    }
    if (frame.name === "Writeback" && trace.bit("top.u_core.is_load", k)) {
      returning.add("load");
      returning.add("load-" + trace.int("top.u_dbus_router.resp_sel", k));
    }
    for (const [bus, { channels, returns }] of this.channels) {
      record(
        bus,
        returns.filter((f) => returning.has(readReturns[f.dst]) && trace.has(f.src)),
        "fired"
      );
      for (const { control, ready, ack, payload, write } of channels) {
        if (!trace.bit(control.src, k)) continue;
        const readyValue = ready ? trace.value(ready, k) : "1";
        const state = readyValue === "1" ? "fired" : readyValue === "0" ? "stalled" : "offered";
        const writing = trace.bit(write, k),
          from = control.lane.from;
        if (ack && state !== "offered") {
          this.active.add(ack.lane.id);
          if (state === "stalled") this.waiting.add(ack.lane.id);
        }
        const req = payload.filter(
          (f) => f.lane.from === from && (writing || !trace.has(write) || !/_w(data|mask)$/.test(f.src))
        );
        const response = payload.filter((f) => f.lane.from !== from && !(writing && /rdata$/.test(f.src)));
        if (state === "offered") {
          for (const f of [...req,control]) this.active.add(f.lane.id);
          this.active.add(bus.id);
        } else record(bus, [...req, control], state, control.src.split(".").at(-1));
        if (state === "fired") record(bus, response, "fired");
      }
      // FENCE.I fans out a control pulse; there is no payload to transport.
      if (!channels.length && bus.from === "iflush" && trace.bit("top.u_core.iflush", k)) {
        this.active.add(bus.id);
        for (const id of bus.members ?? []) this.active.add(id);
      }
    }
    for (const bus of [
      ...graph.model.bundles,
      ...graph.model.links.filter((e) => !e.bundle && !this.channels.has(e))
    ]) {
      const members = bus.members?.map((id) => graph.linkEls.get(id).e) ?? [bus];
      const sourcePins = lane => {
        if (bus.id === "pc_update") return ["top.u_core." + (frame.name === "Trap" ? "mtvec" : "npc_q")];
        if (lane.classFlag)
          return frame.active.has(lane.id) ? this.getPins(lane).filter(src => trace.bit(src, k)) : [];
        const pin = lane.sample?.split(".").at(-1);
        if (lane.from === "u_decode" && pin?.startsWith("d_") && !bit(pin)) return [];
        if (bus.id === "csr_cmd" && pin === "imm_z" && !(trace.int("top.u_core.funct3", k) & 4)) return [];
        if (bus.id === "alu_cmd" && pin === "imm_i" && !bit("is_alu_imm")) return [];
        if (bus.id === "alu_cmd" && pin === "imm_u" && !(bit("d_lui") || bit("d_auipc"))) return [];
        if (bus.id === "decode_addr" && pin !== (bit("is_store") ? "imm_s" : "imm_i")) return [];
        if (bus.id === "decode_branch" && pin?.startsWith("imm_")) {
          const target = bit("d_jal") ? "imm_j" : bit("d_jalr") ? "imm_i" : "imm_b";
          if (pin !== target || !bit("taken")) return [];
        }
        if (bus.id === "taken" && pin === "target" && !bit("taken")) return [];
        if (bus.id === "mem_mis" && (pin === "addr_q") !== (frame.name === "Memory")) return [];
        if (bus.id === "irq" && !bit(pin)) return [];
        if (!lane.fanout) return this.getPins(lane);
        const net = lane.fanout.net;
        if (bus.id === "op_u_alu" && (bit("d_auipc") || bit("d_lui") ||
          (net === "b_q" && bit("is_alu_imm")))) return [];
        if (bus.id === "branch_inputs" && (bit("d_jal") || (bit("d_jalr") && net === "b_q"))) return [];
        if (bus.id === "csr_a" && (trace.int("top.u_core.funct3", k) & 4)) return [];
        return ["top.u_core." + net];
      };
      const fields = members
        .filter((lane) => frame.active.has(bus.id) || frame.active.has(lane.id))
        .flatMap((lane) =>
          sourcePins(lane)
            .filter((src) => trace.has(src))
            .map((src) => ({ src, lane }))
        );
      if (!fields.length) continue;
      // A qualified input participates even if it holds last cycle's value.
      // Animation events below have a stricter rule and a separate display budget.
      this.active.add(bus.id);
      for (const {lane, src} of fields) {
        this.active.add(lane.id);
        const leaf = lane.members?.find(id => graph.linkEls.get(id).e.sample === src);
        if (leaf) this.active.add(leaf);
        if (this.waiting.has(bus.id)) {
          this.waiting.add(lane.id);
          if (leaf) this.waiting.add(leaf);
        }
      }
      let payload = fields;
      if (valueFields[bus.id]) payload = fields.filter(f => valueFields[bus.id].includes(f.src.split(".").at(-1)));
      else if (!latched.has(bus.id) && !valuePaths.has(bus.id)) continue;
      if (bus.id === "div_result") payload = fields.filter(f => f.src.endsWith(".result"));
      if (bus.id === "capture") {
        // These two pins are the destination registers. The next sample
        // contains the cause/tval just captured, including bus-fault constants.
        if (this.program.frames[k+1]?.name !== "Trap") continue;
        payload = fields.map(f => ({...f, cycle:k+1}));
      }
      const state = this.waiting.has(bus.id) ? "stalled" : latched.has(bus.id) ? "fired" : "level";
      record(bus, payload, state, null, this.valuePriority(bus.id, frame, bit));
    }
  }

  valuePriority(id, frame, bit) {
    // Execute writes several scratch registers unconditionally. Keep incidental
    // values available for inspection without using the overview's two labels.
    if (frame.name === "Execute") {
      const csr = bit("is_csr"), mem = bit("is_mem");
      const alu = bit("writes_rd") && !csr && !mem && !bit("is_div") &&
        !bit("is_mul") && !bit("d_jal") && !bit("d_jalr") && !bit("ex_trap");
      switch (id) {
        case "op_u_alu": case "pc_alu": return alu ? 0 : inspectionOnly;
        case "op_address": case "decode_addr": return mem ? 0 : inspectionOnly;
        case "csr_a": case "csr_cmd": case "csr_new": case "csr_feedback":
          return csr && bit("csr_write") ? (id === "csr_new" ? 1 : 0) : inspectionOnly;
        case "op_u_mul": case "op_u_div": case "branch_inputs": case "capture": return 0;
        case "alu_result": return alu ? 1 : inspectionOnly;
        case "mul_result": case "taken": case "mepc": case "csr_old": case "pc_plus4": return 1;
        case "latch": return mem || bit("is_div") || bit("ex_trap") ? inspectionOnly : 3;
      }
    }
    if (["word","read","op_dbus","div_result","write","csr_data","trap_record","mtvec"].includes(id)) return 0;
    return 3;
  }
}
