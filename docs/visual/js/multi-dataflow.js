import { axiPhase, channelState, payloadSignature, physicalChannels, readReturns } from "./multi-bus.js?v=5e832a8284d1e9ce";
import { WorkbenchDataflow, inspectionOnly } from "./workbench-dataflow.js?v=5e832a8284d1e9ce";
import { parsePathPoints } from "./dataflow.js?v=5e832a8284d1e9ce";
import { sampledState } from "./workbench-state.js?v=5e832a8284d1e9ce";
import { draw } from "./workbench-dom.js?v=5e832a8284d1e9ce";
import { animateCoreChips, cancelCoreChips, drawCoreFlows, placeCoreArrows, retimeCoreFlows } from "./core-flow-beads.js";
import { refillPosition } from "./multi-cache.js?v=5e832a8284d1e9ce";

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
export class MultiDataflow extends WorkbenchDataflow {
  labelLimit = 16;
  parkCrowdedCaptions = true;
  followValues = true;
  tokenClearance = 10;

  measureOverlays() {
    // Resizing the event strip while dragging does not move the inspector.
    if (this.graph.corridor?.dragging && this._screen) return this._screen.overlays;
    return super.measureOverlays();
  }

  writebackClearance(id) {
    return id==="u_regfile" && this.program?.frames[this.k]?.active.has("write") ? 8 : 0;
  }

  chipTitle(item, data, macro) {
    const relay = item.captionRelay;
    if (relay && !this.replayStepData) {
      return [relay.source,relay.sink].map(hop=>this.signalTitle(hop)).join("\n");
    }
    return this.signalTitle(item,data,macro);
  }

  signalTitle(item,data,macro) {
    const title = super.chipTitle(item,data,macro);
    const values = (item.row?.payload ?? []).filter(pin=>/^[\da-f]+$/i.test(pin.value)).map(pin=>{
      const n = BigInt("0x"+pin.value);
      return pin.name+" = 0x"+n.toString(16).padStart(Math.ceil(pin.width/4),"0")+" ("+n.toString(10)+")";
    });
    return [title,...values].join("\n");
  }

  constructor(graph,pins) {
    super(graph,pins);
    import("./core-wire-corridor.js").then(({CoreWireCorridor})=>{
      graph.corridor=new CoreWireCorridor(graph);
    });
    // Hash navigation synchronously restyles the SVG. Coalesce the bookmark
    // during a slider drag, keeping explicit seeks and release synchronous.
    const {session} = graph, sync = session.syncLocation.bind(session);
    session.syncLocation = () => {
      clearTimeout(session.locationTimer);
      if (session.player?.scrubbing) session.locationTimer = setTimeout(sync,80);
      else sync();
    };
    globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").addEventListener("change",event=>{
      this.reduced = event.matches;
      this.sync(true);
    });
    const refresh = () => { if (!this.replayStepData) this.sync(true); };
    document.getElementById("cycleFocusToggle").addEventListener("click",refresh);
    document.getElementById("wireContrast").addEventListener("change",refresh);
    document.getElementById("speedSelect").addEventListener("change",event=>{
      if (!graph.svg.classList.contains("core-flow-on")) return;
      if (+event.target.value>=4 && this.glidingChips?.length) {
        cancelCoreChips(this);
        placeCoreArrows(this,this.coreArrows);
      }
      retimeCoreFlows(this);
    });
  }

  paint(snapshot,animate) {
    // Replay owns the step windows and scrubbing. Park overview chips first.
    super.paint(snapshot,animate && !!this.replayStepData);
  }

  placeWireCaptions() {
    super.placeWireCaptions();
    // Parking can move an initially obstructed chip clear of the receiver.
    if (!this.replayStepData && this.chipLayer) {
      for (const chip of this.chipLayer.children)
        if (chip.classList.contains("mc-live-token") && chip.style.display!=="none") chip.style.pointerEvents = "auto";
    }
    const travel = animateCoreChips(this,{includeLevel:true});
    if (!this.coreArrows?.length) return;
    placeCoreArrows(this,this.coreArrows,travel);
    // A short run can be completely occupied until the chips have parked.
    if (travel?.size && this.coreArrows.some(({arrow})=>arrow.style.display==="none"))
      this.glidingChips[0]._glideAnim.onfinish = () => placeCoreArrows(this,this.coreArrows);
  }

  clear() {
    cancelCoreChips(this);
    this.coreArrows = [];
    this.graph.svg.classList.remove("core-flow-on");
    if (this.graph.tooltip?.hasAttribute("data-token")) this.graph.hideTip();
    super.clear();
  }

  chipMagnification() {
    return this.replayStepData ? super.chipMagnification() : 1.30;
  }

  chipData(item) {
    const data = super.chipData(item);
    if (!this.replayStepData) data.chipHeight = 16;
    return data;
  }

  makeChip(item, mode) {
    const chip = super.makeChip(item,mode);
    chip._flowItem = item;
    if (item.view.state !== "stalled") {
      const relay = item.captionRelay;
      // In overview the source leg is for travel only. Let both parking
      // radii try the sink before a nearby sender can steal the caption.
      const hops = relay && this.replayStepData ? [relay.sink,relay.source] : [relay?.sink ?? item];
      chip._arrivalRoutes = hops.map(hop=>({
        item:hop, points:hop.track?.points ?? parsePathPoints(hop.d)
      }));
    }
    const graph=this.graph;
    const route=graph.linkEls.get(item.view.linkId)?.e;
    if(route) chip.classList.add("reference-bundle","layer-"+route.layer);
    chip.addEventListener("pointerenter",event=>{
      graph.hideTip();
      const tip=graph.tooltip;
      tip.dataset.token="";
      tip.textContent=chip.querySelector("title")?.textContent || this.chipTitle(item);
      tip.hidden=false; graph._tipW=graph._tipH=0; graph.placeTip(event);
    });
    chip.addEventListener("pointermove",event=>graph.moveTip(event));
    chip.addEventListener("pointerleave",()=>graph.hideTip());
    if (chip.classList.contains("detail")) return chip;
    const body = chip._chipBody, box = body.querySelector("rect");
    const width = chip._chipWidth + 9, left = -width/2;
    chip._chipWidth = width;
    box.setAttribute("x",left);
    box.setAttribute("width",width);
    box.setAttribute("rx",chip._chipHeight/2);
    for (const line of body.querySelectorAll("text")) line.setAttribute("x",4.5);
    draw(body,"circle",{class:"mc-token-dot",cx:left+5,cy:chip._chipTop+chip._chipHeight/2,r:2.5});
    chip.classList.add("mc-live-token");
    const frame = this.program.frames[this.k];
    const trap = (frame.name === "Trap" || frame.active.has("capture")) &&
      ["u_csr","trap","cause"].some(id=>id===item.row.from || id===item.row.to);
    chip.dataset.tone = item.view.state === "stalled" ? "wait" : trap ? "trap" : "data";
    return chip;
  }

  sync(force) {
    super.sync(force);
    this.syncWireCaptions();
  }

  syncWireCaptions() {
    const {captions,captionOwners,linkEls}=this.graph;
    if (!captions?.size) return;
    const namesByWire=new Map();
    const signalName=text=>text.trim().replace(/\s+\[\d+\]$/,"");
    for (const chip of this.chipLayer?.children ?? []) {
      const name=chip.querySelector(".flow-chip-name")?.textContent;
      if (!name || chip.style.display==="none") continue;
      const id=chip.dataset.flowLink;
      if (!namesByWire.has(id)) namesByWire.set(id,new Set());
      namesByWire.get(id).add(signalName(name));
    }
    for (const [key,label] of captions) {
      const owners=captionOwners.get(key);
      label.classList.toggle("mc-caption-active",owners.some(id=>
        linkEls.get(id)?.g.matches(".cycle-active:not(.mc-secondary-activity),.cycle-wait")));
      const name=signalName(label.querySelector(".wire-name").textContent);
      label.classList.toggle("mc-caption-duplicate",owners.some(id=>namesByWire.get(id)?.has(name)));
    }
  }

  get restrictToSelection() {
    return this.graph.session.app.classList.contains("atlas-spotlight");
  }

  replayPlan(step) {
    if (step.axiPhase) {
      return this.sampledTransfers(this.events.filter(event => event.state === "fired" &&
        step.linkIds.includes(event.bus.id) && axiPhase(event.validPort) === step.axiPhase), null);
    }
    // The step selects a qualified event. Panel evidence can also include
    // enables and receiver aliases, which are useful to read but never travel.
    const local = () => {
      if (!step.linkId || !step.evidence) return [];
      const matches = this.events.flatMap(event => {
        if (event.validPort || this.channels.has(event.bus)) return [];
        const fields = event.fields.filter(f => event.bus.id === step.linkId || f.lane.id === step.linkId);
        return fields.length ? [{...event, fields}] : [];
      });
      return this.sampledTransfers(matches, {kind:"link", id:step.linkId});
    };
    if (!step.router) return local();
    const returning = step.evidence === "data";
    const events = this.events.filter(({bus, validPort, state}) =>
      [bus.from,bus.to].includes(step.router) && (returning ? !validPort : !!validPort) &&
      state === (step.stalled ? "stalled" : "fired"));
    const hops = this.sampledTransfers(events, null);
    return returning ? [...local(), ...hops] : hops;
  }

  replayMotionNote(step) {
    if (!step.animatable || this.sweeps.length) return "";
    if (!this.enabled) return "Flow off";
    if (this.graph.wireEditor?.enabled) return "Editing wiring";
    if (this.reduced) return "Reduced motion";
    const entry = this.graph.linkEls.get(step.linkId);
    if (!entry) return "";
    if (entry.e.internal) {
      const owner = this.graph.model.nodeById.get(this.graph.model.canvasId(entry.e.from));
      return "Inside "+owner.label;
    }
    return this.lastPainted.some(item => item.view.state === "stalled") ? "Waiting" : "No visible transfer";
  }

  presentTransfers(items) {
    const hidden=this.graph.corridor?.ids;
    if (hidden) items=items.filter(item=>!hidden.has(item.bus.id) && !hidden.has(item.view.linkId));
    const selection = this.graph.selected;
    const visible = this.restrictToSelection ? items.filter(item => item.focused) : items;
    const accepted = new Map();
    for (const item of visible) {
      const {bus, row} = item;
      const inspecting = !this.replayStepData && item.focused && ["link","bundle","pair","net","logic"].includes(selection?.kind);
      item.inspected = inspecting;
      const waiting = item.view.state === "stalled";
      const axi = bus.from === "top.u_axi_arbiter" || bus.to === "top.u_axi_arbiter";
      const front = [bus.from, bus.to].find(id => id === "top.u_ibus_router" || id === "top.u_dbus_router");
      let channel;
      if (axi) {
        const phase = axiPhase(row.validPort);
        if (!phase) continue;
        channel = "AXI " + phase.toUpperCase();
        // On a refill the real beat deserves a label even while the CPU waits.
        // Prefer the cache-facing hop so its destination is clear on a return.
        if (!inspecting) item.priority = (waiting ? -.5 : -1.5) + (bus.to === "top" ? .1 : 0);
      } else if (front) {
        channel = front === "top.u_ibus_router" ? "I-Bus" : "D-Bus";
        if (!inspecting && bus.from === front) item.priority += .1;
      } else if (bus.id === "fetch" || waiting) {
        // The held core address and store operand are visible upstream of the
        // very same I/D request. Keep their activity without another WAIT box.
        channel = bus.id === "fetch" ? "I-Bus" : "D-Bus";
        if (!inspecting) item.priority += .3;
      } else {
        item.labelKey ??= item.view.linkId;
        continue;
      }
      const pin = row.payload[0];
      item.wireCaption = inspecting ? pin.name : channel;
      if (!inspecting && !waiting && channel === "AXI R" && row.to === bus.from) {
        const cache = this.graph.model.nodeById.get(row.to);
        if (cache?.configuration) {
          const trace = this.program.trace;
          const position = refillPosition(cache.rtlPath, trace, this.k, sampledState(cache.stateMachine, trace, this.k));
          if (position) item.wireCaption += ` · ${position.beat}/${position.total}`;
        }
      }
      // One annotation per channel/phase. All accepted hops retain their own
      // direction, packet and trace sample, including the two sides of AXI.
      const phase = waiting ? "wait" : /rdata$/.test(pin.name) ? "return" : "request";
      item.labelKey = channel + "/" + phase;
      if ((axi || front) && item.view.state === "fired" && item.view.linkId === bus.id) {
        const key = item.labelKey+"/"+payloadSignature(row.payload);
        const hops = accepted.get(key) ?? [];
        hops.push(item);
        accepted.set(key,hops);
      }
    }
    // The two links are sampled on the same clock. Follow the payload through
    // the intermediate router/arbiter in one animation, in its actual direction.
    for (const hops of accepted.values()) {
      if (hops.length !== 2) continue;
      const [a,b] = hops;
      if (b.row.to === a.row.from) hops.reverse();
      const [first,second] = hops;
      if (first.row.to !== second.row.from) continue;
      first.window = [0,.5];
      second.window = [.5,1];
      if (!first.inspected && !second.inspected)
        first.captionRelay = second.captionRelay = {source:first,sink:second};
    }
    const frame = this.program.frames[this.k];
    if (!this.replayStepData && frame.phase!=="reset" && frame.name!=="Reset" &&
        !this.graph.session.timing?.active && this.graph.svg.classList.contains("mc-cycle-focus")) {
      this.graph.svg.classList.add("core-flow-on");
      this.coreArrows = drawCoreFlows(this,visible,frame,{includeLevel:true});
    }
    return visible.sort((a,b) => (a.priority ?? 0) - (b.priority ?? 0));
  }

  bindSignals(graph) {
    this.channels = new Map(graph.model.links
      .filter(bus => bus.signals?.[0]?.startsWith("top."))
      .map(bus => [bus, physicalChannels(bus, i => graph.linkEls.get(bus.members?.[i])?.e ?? bus)]));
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
      for (const channel of channels) {
        const { control, ack, payload, write } = channel;
        // Older traces can sample the router without the Cache at its far end.
        const state = channelState(channel, trace, k);
        if (!state) continue;
        const writing = trace.bit(write, k),
          from = control.lane.from;
        if (ack && state !== "offered") {
          this.active.add(ack.lane.id);
          if (state === "stalled") this.waiting.add(ack.lane.id);
        }
        const req = payload.filter(
          (f) => f.lane.from === from && (writing || axiPhase(control.src) || !/_w(data|mask)$/.test(f.src))
        );
        const response = payload.filter((f) => f.lane.from !== from && !(writing && /rdata$/.test(f.src)));
        if (state === "offered") {
          for (const f of [...req,control]) this.active.add(f.lane.id);
          this.active.add(bus.id);
        } else record(bus, [...req, control], state, control.src.split(".").at(-1));
        if (state === "fired") record(bus, response, "fired");
      }
      if (bus.id === "top.g_dcache.u_dcache>top.g_icache.u_icache" && trace.bit("top.g_dcache.u_dcache.flush_busy", k))
        this.active.add(bus.id);
      // FENCE.I fans out a control pulse; there is no payload to transport.
      if (!channels.length && bus.from === "iflush" && trace.bit(bus.to + ".iflush", k)) {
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
      // S_DECODE latches IR on the edge into Execute. Later stages can use
      // its combinational decode without delivering another instruction word.
      if (bus.id === "inst" && (frame.name !== "Execute" || this.program.frames[k-1]?.name !== "Decode")) continue;
      if (["decode_rd","rd","write","result_wb","load_wb"].includes(bus.id) &&
          !(bit("rd_wen") && trace.int("top.u_core.rd", k) > 0)) continue;
      if (["fetch","addr","op_dbus"].includes(bus.id)) {
        const prefix = bus.id === "fetch" ? "ibus" : "dbus";
        const ready = trace.value("top.u_core."+prefix+"_ready", k);
        if (!bit(prefix+"_valid") || !["0","1"].includes(ready) || (bus.id === "op_dbus" && !bit("dbus_write"))) continue;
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
    // values available for inspection without using an overview label.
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
