import { reflectCycleFocus } from "./multi-workbench-ui.js?v=5e832a8284d1e9ce";
import { decodeRiscvWord } from "./riscv-decode.js?v=5e832a8284d1e9ce";
import { registerAliases } from "../../../interactive/proto-core-visual-lab/module-state-model.js?v=5e832a8284d1e9ce";
import { addText, draw } from "./workbench-dom.js?v=5e832a8284d1e9ce";

import { phrase, onLanguage } from "./workbench-i18n.js?v=5e832a8284d1e9ce";

const glyphs = {Reset:"R", Fetch:"F", Decode:"D", Execute:"EX", Memory:"M", Divide:"÷", Writeback:"W", Trap:"T", Halt:"H"};
const stageLabels = () => ( {
  Reset:phrase("复位","Resetting the core"), Fetch:phrase("取指","Fetching instruction"), Decode:phrase("锁存指令和操作数","Latch instruction and operands"), Execute:phrase("执行","Execute instruction"), Memory:phrase("访存","Access memory"),
  Divide:phrase("除法器运行","Division in progress"), Writeback:phrase("写回 / 更新 PC","Writeback / PC update"), Trap:phrase("处理异常或中断","Handle trap or interrupt"), Halt:phrase("核心已停机","Core halted"), Unknown:phrase("状态未采样","State unavailable")
});

function evidence(program, k) {
  const frame = program.frames[k];
  const read = pin => program.trace.int("top.u_core." + pin, k);
  const hex = pin => {
    const n = read(pin);
    return n == null ? "—" : "0x" + n.toString(16).padStart(8, "0");
  };
  const label = stageLabels()[frame.name];
  if (frame.name === "Divide") {
    const done = read("div_done"), count = read("u_div.cnt");
    const steps = read("u_div.busy") === 1 && count !== null && count <= 32 ? 32 - count : null;
    if (done === 1) return {mode:"done", label:phrase("除法完成 · 结果 ","Division complete · result ") + hex("div_result"), steps};
    const detail = steps === null ? "" : phrase(" · 已完成 "," · completed ") + steps + phrase("/32 轮","/32 iterations");
    return {mode:done === 0 ? "wait" : "sample", label:(done === 0 ? phrase("等待除法完成","Core waiting for division") : label) + detail, steps};
  }
  if (frame.name === "Fetch" || frame.name === "Memory") {
    const fetch = frame.name === "Fetch", bus = fetch ? "ibus" : "dbus", name = fetch ? "I-Bus" : "D-Bus";
    if (fetch && read("int_request") === 1) return {mode:"trap", label:phrase("中断请求 · 保存中断原因","Interrupt requested · save cause")};
    const ready = read(bus + "_ready"), valid = read(bus + "_valid");
    if (valid === 1 && ready === 0)
      return {mode:"wait", label:name + phrase(" 等待应答 · 第 "," waiting for response · cycle ") + frame.busWaitCycles + phrase(" 拍","")};
    if (valid === 1 && ready === 1) return {mode:read(bus + "_fault") === 1 ? "trap" : "done",
      label:name + (read(bus + "_fault") === 1 ? phrase(" 握手 · 访问故障"," handshake · access fault") : phrase(" 握手 · "," handshake · ") + hex(bus + "_addr"))};
    return {mode:"sample", label:name + (valid === 0 ? phrase(" · 无有效请求"," · no valid request") : phrase(" · 握手状态未知"," · handshake undetermined"))};
  }
  if (frame.name === "Execute") {
    if (read("ex_trap") === 1) return {mode:"trap", label:phrase("执行异常 · 锁存原因和故障值","Execution trap · latch cause and fault value")};
    if (read("u_div.start") === 1) return {mode:"run", label:phrase("启动除法 · 送入被除数和除数","Start division · latch operands")};
    const unit = frame.actions[0]?.unit;
    return {mode:"run", label:({lsu:phrase("计算访存地址","Calculate memory address"), alu:phrase("ALU 计算","Compute ALU result"), mul:phrase("乘法器计算","Compute product"), branch:phrase("计算分支和目标 PC","Evaluate branch and target PC"),
      csr:phrase("计算 CSR 读写值","Compute CSR read/write value"), mret:phrase("选择异常返回地址","Select trap return address")})[unit] ?? label};
  }
  if (frame.name === "Writeback" && read("rd_wen") === 1 && read("rd") > 0)
    return {mode:"done", label:phrase("写回 / 更新 PC · x","Writeback / PC update · x") + read("rd") + " · " + hex("rd_data")};
  return {mode:frame.name === "Trap" ? "trap" : "sample", label};
}

const editLink = new URLSearchParams(location.search).get("edit") === "1";
const monitored = new Set(["u_decode","u_alu","u_mul","u_div","u_regfile","u_csr"]);
const hex = n => "0x"+n.toString(16);

function overviewLine(g,w,h,inset=9) {
  return draw(g,"text",{class:"mc-telemetry",x:w/2,y:h-inset,"text-anchor":"middle",lengthAdjust:"spacingAndGlyphs"});
}

function fitTelemetry(text,zoom) {
  const widthOfFace = 2*Number(text.getAttribute("x"));
  const limit = text.parentNode.dataset.node === "u_alu" ? widthOfFace*.58 : widthOfFace-14;
  const width = text.textContent.length*.61*Math.max(10.5,10.5/zoom);
  if (width > limit) text.setAttribute("textLength",limit);
  else text.removeAttribute("textLength");
}

function placePcText(block,zoom) {
  const title=block.g.querySelector(".logic-block-title"), active=block.g.classList.contains("mc-has-value");
  title.dataset.originalY ??= title.getAttribute("y");
  title.setAttribute("x",active ? block.w/2 : 15);
  title.setAttribute("text-anchor",active ? "middle" : "start");
  if(!active) { title.setAttribute("y",title.dataset.originalY); return; }
  // The title is 21 diagram units. Telemetry stays legible at 10.5 screen pixels.
  const valueSize=Math.max(10.5,10.5/zoom), baseline=block.h/2+7-.65*valueSize;
  title.setAttribute("y",baseline);
  block.telemetry.setAttribute("y",baseline+5+1.28*valueSize);
}

export function scaleOverview(graph) {
  const zoom = graph.view.k;
  graph.svg.style.setProperty("--mc-telemetry-size",Math.max(10.5,10.5/zoom)+"px");
  for (const text of graph.svg.querySelectorAll(".mc-telemetry:not(:empty)")) fitTelemetry(text,zoom);
  // Right-anchor the engraving and keep it legible at desktop Fit.
  for (const {node,capacity} of graph.nodeEls.values()) if (capacity) {
    const scale=Math.min(1.45,Math.max(1,.72/zoom));
    capacity.parentNode.setAttribute("transform",`translate(${node.w-7-49*scale} 5) scale(${scale})`);
  }
  const pc=graph.logicBlocks?.blocks.find(block=>block.id==="pc-registers");
  if(pc?.telemetry) placePcText(pc,zoom);
}

export function decorateOverview(entry) {
  const {g,node} = entry;
  if (node.kind === "interface") draw(g,"path",{class:"mc-interface-rail",d:`M2.5 4 V${node.h-4}`});
  if (node.configuration) {
    const badge=draw(g,"g",{class:"mc-cache-spec",transform:`translate(${node.w-56} 5)`});
    draw(badge,"rect",{width:49,height:15,rx:4});
    entry.capacity=draw(badge,"text",{x:24.5,y:11,"text-anchor":"middle"});
  }
  if (node.id==="top") draw(g,"rect",{class:"mc-offchip-rim",x:6,y:5,width:node.w-12,height:node.h-10,rx:3});
  if (node.id === "u_div") drawDividerProgress(entry);
  // The ALU narrows toward its lower-right corner. Place the complete line inside that face.
  if (monitored.has(node.id)) entry.telemetry = overviewLine(g,node.w,node.h,({u_alu:24,u_div:15})[node.id]);
}

export function measurement(id,frame,read) {
  const word = pin => {
    const n = read(pin);
    return n == null ? "" : hex(n);
  };
  if (id === "pc-registers") {
    const pc = read("pc");
    return pc == null ? "" : pc.toString(16).padStart(8,"0").replace(/^(.{4})/,"$1_");
  }
  if (id === "u_decode") {
    const inst = read("u_decode.inst");
    if (inst == null) return "";
    // The held IR can differ from the word on I-Bus or the fetch PC's disassembly.
    const asm = decodeRiscvWord(inst).assembly.replace(/,\s+/g,",");
    return asm.replace(/^addi ([^,]+),zero,(-?\d+)$/,"li $1,$2");
  }
  if (id === "u_alu" || id === "u_mul") {
    const pin = id === "u_mul" ? "mul_result" : "alu_result";
    const value = frame.active.has(pin) && word(pin);
    return value ? "→ "+value : "";
  }
  if (id === "u_div" && frame.name === "Divide") {
    const count = read("u_div.cnt");
    return read("u_div.busy") === 1 && count != null && count <= 32 ? (32-count)+"/32" : "";
  }
  if (id === "u_regfile" && frame.name === "Writeback" && read("rd_wen") === 1) {
    const rd = read("rd"), value = word("rd_data");
    return rd > 0 && registerAliases[rd] && value ? registerAliases[rd]+" ← "+value : "";
  }
  if (id === "u_csr") {
    if (frame.name === "Trap" && read("u_csr.trap_valid") === 1) {
      const cause = word("u_csr.trap_mcause");
      return cause ? "mcause="+cause : "";
    }
    if (read("u_csr.csr_wen") === 1) {
      const value = word("u_csr.csr_wdata");
      return value ? "← "+value : "";
    }
  }
  return "";
}

// Activity remains the transfer renderer's RTL evidence. Only the spotlight
// recedes for a checked or clocked value the current instruction does not use.
function updateCausalFocus(graph,frame,read) {
  const fetchCheck=frame?.state===0 && !["int_request","irq_external","irq_timer","irq_software"].some(pin=>read(pin)===1);
  const ordinaryExecute=frame?.state===2 && read("ex_trap")===0;
  const quietCsr=fetchCheck || (ordinaryExecute && read("is_csr")===0 && read("d_mret")===0) ||
    (frame?.state===5 && read("u_csr.csr_wen")===0 && read("d_mret")===0);
  const quietLsu=ordinaryExecute && read("is_mem")===0 && read("is_cbo")===0;
  const quiet=id=>quietCsr && ["u_csr","csr_new","csr_wdata_q"].includes(id) || quietLsu && ["dbus","address"].includes(id);
  const state=Number(quietCsr)+2*Number(quietLsu);
  if(graph.focusPolicy!==state || graph.focusPlanes!==graph.wirePlanes) {
    for(const [id,{g}] of graph.nodeEls) g.classList.toggle("mc-secondary-activity",quiet(id));
    for(const {e,g} of graph.linkEls.values()) g.classList.toggle("mc-secondary-activity",quiet(e.from)||quiet(e.to));
    graph.focusPolicy=state;graph.focusPlanes=graph.wirePlanes;
  }
  for(const {el,owners} of [...(graph.fanoutParts ?? []),...(graph.routeMarks ?? [])]){
    const quietBranch=state!==0 && el.classList.contains("cycle-active") && owners.every(id=>{
      const edge=graph.linkEls.get(id).g;
      return !edge.classList.contains("cycle-active") || edge.classList.contains("mc-secondary-activity");
    });
    el.classList.toggle("mc-secondary-activity",quietBranch);
  }
}

export function updateOverview({graph,player}, {frame,pathCount,participating,focus}) {
  const toggle = document.getElementById("cycleFocusToggle");
  const editing = document.body.dataset.edit === "true" || graph.wireEditor?.enabled || editLink;
  toggle.disabled = !frame || frame.name === "Reset" || editing || !(participating.size || pathCount);
  reflectCycleFocus(graph.svg,toggle);
  graph.svg.toggleAttribute("data-trap-cycle",frame?.name === "Trap");
  graph.svg.toggleAttribute("data-trap-capture",!!frame?.active?.has("capture"));
  for (const {node,capacity} of graph.nodeEls.values()) if (capacity) {
    const value=node.configuration(player?.program?.trace)?.[0]?.[1] ?? "";
    if (capacity.textContent!==value) capacity.textContent=value;
    capacity.parentNode.style.display=value ? "" : "none";
  }
  const read = pin => player.program.trace.int("top.u_core."+pin,player.k);
  updateCausalFocus(graph,frame,read);
  const blocked = frame?.name === "Divide" && read("div_done") === 0;
  graph.nodeEls.get("u_div")?.g.classList.toggle("cycle-wait",blocked && participating.has("u_div"));
  const show = (id,entry) => {
    const {g,telemetry} = entry;
    const value = frame && frame.name !== "Reset" && g.classList.contains("cycle-active") ? measurement(id,frame,read) : "";
    if (telemetry.textContent !== value) {
      telemetry.textContent = value;
      fitTelemetry(telemetry,graph.view.k);
    }
    g.classList.toggle("mc-has-value",!!value);
  };
  for (const [id,{g}] of graph.nodeEls) g.classList.toggle("mc-inspected",focus.has(id));
  for (const id of monitored) {
    const entry = graph.nodeEls.get(id);
    if (entry?.telemetry) show(id,entry);
  }
  for (const block of graph.logicBlocks?.blocks ?? []) {
    block.g.classList.toggle("mc-inspected",block.closed && block.members.some(node=>focus.has(node.id)));
    if (block.id !== "pc-registers") continue;
    block.telemetry ??= overviewLine(block.g,block.w,block.h,block.h*.21);
    const before=block.g.classList.contains("mc-has-value");
    show(block.id,block);
    const measured=block.g.classList.contains("mc-has-value");
    if(before!==measured) placePcText(block,graph.view.k);
  }
}

function drawDividerProgress({g, node}) {
  const x = node.w * .12, y = node.h - 8, width = node.w - 2*x;
  const group = draw(g, "g", {class:"mc-divider-progress", "aria-hidden":"true"});
  draw(group,"rect",{class:"div-track", x, y, width, height:5, rx:2});
  draw(group,"rect",{class:"div-fill", x, y, width, height:5, rx:2});
}

export function mountCycleActivity(strip, seek) {
  const graphWrap = strip.parentElement;
  const stage = document.createElement("div");
  stage.className = "mc-cycle-stage";
  graphWrap.before(stage);
  const band = document.createElement("section");
  band.className = "mc-cycle-band";
  band.setAttribute("aria-label","逐拍执行状态");
  const app = graphWrap.closest(".app");
  app.querySelector(".topbar").after(band);
  stage.append(graphWrap);
  band.append(strip);
  const label = addText(band,"strong","");
  label.className = "mc-activity-label";
  const meter = document.createElement("progress");
  meter.className = "mc-division-meter";
  meter.max = 32;
  meter.setAttribute("aria-label","已完成的除法迭代轮数");
  band.append(meter);
  const quotient = document.createElement("span");
  quotient.className = "mc-quotient";
  quotient.hidden = true;
  addText(quotient,"small","quot");
  const bits = Array.from({length:32}, () => addText(quotient,"i",""));
  band.append(quotient);
  const history = document.createElement("div");
  history.className = "mc-clock-history";
  history.setAttribute("aria-label","最近八个 RTL 采样，最右为当前拍");
  band.append(history);
  const cells = Array.from({length:8}, () => addText(history,"button",""));
  history.onclick = event => {
    const cell = event.target.closest("button[data-cycle]");
    if (cell && !cell.disabled) seek(Number(cell.dataset.cycle));
  };
  const fsm = app.querySelector("#gatingModeBtn");
  fsm.firstChild.textContent = "FSM";
  band.append(fsm);
  let last;
  onLanguage(() => { if (last) render(...last); });
  function render(program,k) {
    last = [program,k];

    const frame = program.frames[k], activity = evidence(program,k);
    band.dataset.mode = activity.mode;
    label.textContent = activity.label;
    const dividing = frame.name === "Divide";
    meter.hidden = activity.steps == null;
    if (!meter.hidden) meter.value = activity.steps;
    const word = dividing ? program.trace.int("top.u_core.u_div.quot",k) : null;
    quotient.hidden = word === null;
    if (word !== null) {
      quotient.title = "除法器工作寄存器 quot = 0x" + word.toString(16).padStart(8,"0") + "（高位在左）";
      quotient.setAttribute("aria-label",quotient.title);
      for (let i=0; i<bits.length; i++) bits[i].toggleAttribute("data-one", Boolean((word >>> (31-i)) & 1));
    }
    stage.toggleAttribute("data-dividing", dividing);
    stage.toggleAttribute("data-div-count", dividing && activity.steps != null);
    stage.style.setProperty("--div-fill", String((activity.steps ?? 0)/32));
    for (let i=0; i<cells.length; i++) {
      const t = k - (cells.length - 1 - i), cell = cells[i], sample = program.frames[t];
      cell.disabled = !sample;
      cell.textContent = sample ? glyphs[sample.name] ?? "?" : "";
      cell.dataset.cycle = sample ? String(t) : "";
      cell.title = sample ? "T" + t + " · " + sample.name : "无更早采样 / No earlier sample";
      cell.dataset.kind = sample?.busWaitCycles || sample?.name === "Divide" && program.trace.int("top.u_core.div_done",t) === 0
        ? "wait" : sample && (sample.name==="Trap" || sample.active.has("capture")) ? "trap" : sample?.name ?? "";
    }
  }
  return render;
}
