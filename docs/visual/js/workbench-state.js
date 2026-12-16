import {addText, draw} from "./workbench-dom.js?v=5e832a8284d1e9ce";
import {formatValue} from "./data.js?v=5e832a8284d1e9ce";

export function sampledState(machine, trace, k) {
  if (!trace || k < 0 || k >= trace.cycles) return null;
  const code = trace.int(machine.path,k);
  if (code == null) return null;
  return machine.codes ? machine.codes[code] ?? null : machine.states[code]?.[0] ?? null;
}

const changeCache = new WeakMap();
function changeCycles(machine, trace) {
  if (!changeCache.has(trace)) changeCache.set(trace,new Map());
  const cache = changeCache.get(trace);
  if (cache.has(machine.path)) return cache.get(machine.path);
  const changes = [];
  let before = null;
  if (trace.has(machine.path)) {
    for (let k=0; k<trace.cycles; k++) {
      const current = sampledState(machine,trace,k);
      if (before && current && before !== current) changes.push(k);
      before = current;
    }
  }
  cache.set(machine.path,changes);
  return changes;
}

function atOrAfter(cycles, k) {
  let lo=0, hi=cycles.length;
  while (lo<hi) {
    const mid=Math.floor((lo+hi)/2);
    if (cycles[mid]<k) lo=mid+1;
    else hi=mid;
  }
  return lo;
}

// Both endpoints are sampled. A guard is a description of an RTL case arm,
// never a substitute for either missing state register value.
export function observedTransition(machine, trace, k) {
  const from = sampledState(machine,trace,k-1), to = sampledState(machine,trace,k);
  if (!trace?.has(machine.path)) return {from,to,note:"未采样状态寄存器"};
  if (!to || (k > 0 && !from)) return {from,to,note:"状态含 X/Z 或未定义编码"};
  if (k === 0) return {from,to,note:"初始状态"};
  const resetAt = trace.meta?.sample_phase === "posedge-readonly" ? k : k-1;
  const reset = machine.reset;
  if (reset && to === reset.state && trace.value(reset.path,resetAt) === reset.level)
    return {from,to,reset:true,guard:reset.path.split(".").at(-1),sample:resetAt,note:"复位"};
  const edge = machine.edges.find(([a,b])=>a===from && b===to);
  if (!edge && machine.observedSelector && from===to) return {from,to,note:"保持"};
  if (!edge) return {from,to,note:"采样状态对无已映射的 RTL 转移"};
  return {from,to,edge,guard:edge[3],sample:k-1,note:from === to ? "保持" : "转移"};
}

function machineDiagram(host,machine,localize) {
  const svg = draw(host,"svg",{class:"fsm-diagram",viewBox:`0 0 ${machine.width ?? 324} ${machine.height}`,role:"img",
    "aria-label":machine.path+" state transitions"});
  const defs = draw(svg,"defs",{});
  // Only one module inspector is mounted in a workbench.
  for (const tone of ["idle","active"]) {
    const marker = draw(defs,"marker",{id:"state-arrow-"+tone,viewBox:"0 0 8 8",refX:7,refY:4,
      markerWidth:5,markerHeight:5,orient:"auto"});
    draw(marker,"path",{d:"M0 0 L8 4 L0 8 Z",class:"fsm-tip "+tone});
  }
  const routes = draw(svg,"g",{});
  const edges = new Map();
  for (const edge of machine.edges) {
    const [a,b,d,guard] = edge;
    const path = draw(routes,"path",{d,class:"fsm-edge","data-edge":a+"-"+b,"marker-end":"url(#state-arrow-idle)"});
    draw(path,"title",{},a+" → "+b+" · "+guard);
    edges.set(edge,path);
  }
  const states = new Map();
  const width = machine.nodeWidth ?? 76, height = machine.nodeHeight ?? 28;
  for (const [name,x,y,caption] of machine.states) {
    const box = draw(svg,"g",{class:"fsm-state","data-state":name,transform:'translate('+x+' '+y+')'});
    draw(box,"rect",{x:-width/2,y:-height/2,width,height,rx:4});
    draw(box,"text",{"text-anchor":"middle",y:caption ? -2 : 4},name);
    if (caption) draw(box,"text",{class:"fsm-caption","text-anchor":"middle",y:11},localize(caption));
    states.set(name,box);
  }
  let reset;
  if (machine.reset) {
    const [,x,y] = machine.states.find(([name])=>name===machine.reset.state);
    reset = draw(svg,"g",{class:"fsm-reset",display:"none"});
    draw(reset,"text",{x,y:y-31,"text-anchor":"middle"},machine.reset.path.split(".").at(-1));
    draw(reset,"path",{d:"M"+x+" "+(y-29)+" V"+(y-16),class:"fsm-edge",
      "marker-end":"url(#state-arrow-active)"});
  }
  let highlighted;
  return result => {
    reset?.setAttribute("display",result.reset ? "inline" : "none");
    if (highlighted) {
      highlighted.removeAttribute("data-active");
      highlighted.setAttribute("marker-end","url(#state-arrow-idle)");
    }
    highlighted = edges.get(result.edge);
    if (highlighted) {
      highlighted.dataset.active = "";
      highlighted.setAttribute("marker-end","url(#state-arrow-active)");
      routes.append(highlighted);
    }
    for (const [name,box] of states) {
      box.toggleAttribute("data-current",name===result.to);
      box.toggleAttribute("data-previous",name===result.from && name!==result.to);
    }
  };
}

const stateCodes = {
  FETCH:"F", DECODE:"D", EXECUTE:"EX", MEMORY:"M", DIVIDE:"÷", WRITEBACK:"WB", TRAP:"T", HALT:"H",
  FLUSH:"FLSH", FL_TAG:"FTAG", RF_AR:"RFAR"
};

function stateTone(machine, local, program, t, state) {
  if (!state) return "unknown";
  if (!local) {
    const kind = program.cycleKind(t);
    if (kind === "trap" || program.frames[t].active.has("capture")) return "trap";
    return ["ibus","dbus","div"].includes(kind) ? "wait" : "normal";
  }
  const pin = name => program.trace.int(machine.owner + "." + name, t);
  for (const bus of ["ibus_", "dbus_"]) {
    if (pin(bus+"valid") !== 1) continue;
    const ready = pin(bus+"ready");
    if (ready === 1 && pin(bus+"fault") === 1) return "trap";
    if (ready === 0) return "wait";
  }
  if (state === "BUSY") return "wait";
  // Local controllers can stall independently of the core. Use their own handshake samples.
  if (["ar","r","aw","w","b"].some(ch => pin("axi_"+ch+"valid") === 1 && pin("axi_"+ch+"ready") === 0)) return "wait";
  if (["R","RF_R","U_R"].includes(state) && pin("axi_rvalid") === 0) return "wait";
  if (["B","WB_B","U_B"].includes(state) && pin("axi_bvalid") === 0) return "wait";
  return "normal";
}

function mountStateWindow(host, machine, local, seek, phrase) {
  const radius = 4;
  const figure = addText(host,"figure","");
  figure.className = "fsm-window";
  const caption = addText(figure,"figcaption","");
  const track = addText(figure,"div","");
  track.className = "fsm-window-track";
  const slots = Array.from({length:2 * radius + 1}, () => {
    const button = addText(track,"button","");
    button.type = "button";
    const code = addText(button,"span","");
    code.className = "fsm-window-code";
    const tick = addText(button,"span","");
    tick.className = "fsm-window-tick";
    button.onclick = () => seek(Number(button.dataset.cycle));
    return {button,code,tick};
  });
  return (program, k, replay) => {
    const trace = program?.trace;
    figure.hidden = !trace;
    if (!trace) return;
    const start = k - radius, end = k + radius;
    caption.textContent = phrase("近期状态","State window") + " · T" + trace.displayCycle(Math.max(0,start)) + "–T" + trace.displayCycle(Math.min(trace.cycles-1,end));
    let prior = null;
    slots.forEach(({button,code,tick}, i) => {
      const t = start + i, valid = t >= 0 && t < trace.cycles;
      const state = sampledState(machine,trace,t);
      button.disabled = !valid || replay;
      button.dataset.cycle = valid ? String(t) : "";
      button.setAttribute("aria-hidden", String(!valid));
      button.setAttribute("aria-current", t === k ? "step" : "false");
      button.toggleAttribute("data-change", !!(prior && state && prior !== state));
      button.dataset.tone = stateTone(machine,local,program,t,state);
      const label = state ?? (trace.has(machine.path) ? phrase("状态未知","Unknown state") : phrase("未采样状态寄存器","State register not sampled"));
      button.title = valid ? "T" + trace.displayCycle(t) + " · " + label : phrase("超出采样范围","Outside the sampled range");
      if (valid && replay) button.title += phrase(" · 回放中，无法跳拍"," · Seeking is disabled during replay");
      button.setAttribute("aria-label", button.title);
      code.textContent = state ? machine.windowCodes?.[state] ?? stateCodes[state] ?? state.slice(0,4) : valid ? "—" : "";
      code.toggleAttribute("data-long",code.textContent.length>5);
      tick.textContent = valid ? (trace.meta.absCycles ? "T" : "") + trace.displayCycle(t) : "";
      prior = state;
    });
  };
}

function transitionConditions(host,machine,phrase) {
  const catalog = addText(host,"details","");
  catalog.className = "fsm-cases";
  addText(catalog,"summary",phrase("全部 "+machine.states.length+" 个状态与转移条件",machine.states.length+" states and transition conditions"));
  for (const [name] of machine.states) {
    addText(catalog,"strong",name);
    for (const [from,to,,guard] of machine.edges) {
      if (from === name) addText(catalog,"code","→ "+to+"   "+(guard === "1" ? phrase("无条件","unconditional") : guard));
    }
  }
}

export function changedSample(trace,path,k) {
  if (!trace.changed(path,k)) return false;
  return [trace.value(path,k-1),trace.value(path,k)].every(v=>v != null && !/[xz]/i.test(v));
}

function sampleTable(host, emphasize, changesHost, phrase, reader) {
  const table = addText(host,"table","");
  table.className = "cycle-facts";
  const caption = emphasize && table.createCaption();
  const header = table.createTHead().insertRow();
  addText(header,"th",reader ? phrase("信号","Signal") : "Signal");
  const before = addText(header,"th",""), after = addText(header,"th","");
  const body = table.createTBody();
  function cell(row,bits,width) {
    const known=emphasize && bits!=null && /^[\da-f]+$/i.test(bits);
    const value=known ? "0x"+bits.padStart(Math.ceil(width/4),"0")+" ("+BigInt("0x"+bits).toString()+")" : formatValue(bits,width);
    const td=addText(row,"td",value);
    if(emphasize && bits && /[xz]/i.test(bits)) td.title=phrase("X：未初始化或未知位；Z：高阻态","X: uninitialized or unknown bit. Z: high impedance.");
  }
  return (paths, trace, k) => {
    if (caption) caption.textContent = phrase("模块信号 · 变化项置顶","Module signals · changed first");
    table.hidden = !paths.length;
    before.textContent = k > 0 ? "T"+trace.displayCycle(k-1) : "—";
    after.textContent = "T"+trace.displayCycle(k);
    body.replaceChildren();
    const changed = new Set(paths.filter(path=>changedSample(trace,path,k)));
    if (changesHost) {
      changesHost.replaceChildren();
      if (changed.size) addText(changesHost,"span", document.body.classList.contains("mc") ? (document.documentElement.lang === "en" ? "Changes (Δ)" : "本拍变化 (Δ)") : "本拍变化");
      for (const path of [...changed].filter(path=>trace.has(path)).slice(0,5)) {
        const width = trace.width(path);
        const before = formatValue(trace.value(path,k-1),width), after = formatValue(trace.value(path,k),width);
        const marker = width === 1 ? (after === "1" ? "↑ " : "↓ ") : "Δ ";
        const chip = addText(changesHost,"b",marker+path.split(".").at(-1));
        chip.title = before+" → "+after;
      }
    }
    const ordered = emphasize ? [...changed,...paths.filter(path=>!changed.has(path))].filter(path=>trace.has(path)).slice(0,5) : paths;
    for (const path of ordered) {
      const row = body.insertRow();
      const name = addText(row,"th",path.split(".").at(-1));
      name.title = path;
      const previous = k > 0 ? trace.value(path,k-1) : null, current = trace.value(path,k);
      const width=trace.width(path);
      if(reader) {
        for(const t of [k-1,k]) {
          const value=reader.value(trace,path,t), td=addText(row,"td",value.text);
          td.title=value.title;td.classList.toggle("mc-unknown",!!value.unknown);
        }
      } else {cell(row,previous,width);cell(row,current,width);}
      if (changed.has(path)) row.dataset.changed = "";
    }
    return ordered;
  };
}

export function mountCycleState(host, {machine, node, emphasize, player, reader, showStateWindow, phrase = zh => zh, localize = text => text}) {
  const card = addText(host,"section","");
  card.className = "cycle-state-card";
  if (machine) card.dataset.machineScope = node ? "local" : "core";
  const config = node?.configuration && addText(card,"div","");
  if (config) config.className = "cache-geometry";
  const heading = addText(card,"div","");
  heading.className = "cycle-state-heading";
  const title=machine?.title ?? (machine ? "State machine" : node.statusTitle ?? "Module signals");
  const localizedTitle=machine && reader ? phrase("状态机","State machine") : title==="Module signals" && reader ? phrase("模块信号",title) :
    emphasize && title==="Combinational signals" ? phrase("组合逻辑信号",title) : localize(title);
  addText(heading,"strong",localizedTitle);
  const badge=node?.statusBadge && addText(heading,"b","");
  const cycle = addText(heading,"span","");
  const status = addText(card,"strong","");
  status.className = "cycle-state-result";
  const activity = (node?.activity || (!node && machine && showStateWindow)) && addText(card,"p","");
  if (activity) activity.className = "cache-activity";
  const changesHost = !reader && emphasize && node && addText(card,"div","");
  if (changesHost) changesHost.className = "signal-changes";
  let paint, updateWindow, guard, evidence, previous, next;
  if (machine) {
    const source = addText(card,"a",machine.path+" ↗");
    source.href = machine.source;
    source.target = "_blank";
    source.rel = "noopener";
    paint = machineDiagram(card,machine,localize);
    if (showStateWindow) updateWindow = mountStateWindow(card,machine,!!node,seek,phrase);
    if (machine.listGuards && changesHost) card.append(changesHost);
    if (machine.listGuards) transitionConditions(card,machine,phrase);
    if (emphasize) {
      const details=addText(card,"details","");
      addText(details,"summary",phrase("FSM 的 RTL 源码","FSM RTL source"));
      details.append(source);
    }
    guard = addText(card,"code","");
    evidence = addText(card,"small","");
    const nav = addText(card,"div","");
    nav.className = "state-seek";
    previous = addText(nav,"button",phrase("← 上次变化","← Previous change"));
    next = addText(nav,"button",phrase("下次变化 →","Next change →"));
  }
  const overview=reader && machine && node ? addText(heading,"strong","") : null;
  if(overview) {overview.className="mc-operation";heading.after(overview);}
  const facts = sampleTable(card,emphasize,changesHost,phrase,reader);
  let lastTrace, changes = [], index = 0, keys;
  function configure(trace) {
    const metrics = node.configuration(trace);
    config.replaceChildren();
    if (!metrics) {
      addText(config,"span",trace ? phrase("此轨迹未提供已知的 Cache 配置","Cache configuration unavailable") : phrase("等待轨迹配置","Waiting for trace configuration"));
      return;
    }
    for (const [label,value] of metrics) {
      const field = addText(config,"div","");
      addText(field,"small",localize(label));
      addText(field,"strong",localize(value));
    }
  }
  function seek(t) {
    const p = player();
    if (t == null || !p || p.replay?.isOpen()) return;
    p.stop();
    p.seek(t);
  }
  if (machine) {
    previous.onclick = () => seek(changes[index - 1]);
    next.onclick = () => seek(changes[changes[index] === player().k ? index+1 : index]);
  }
  return {card, update(program,k) {
    const trace = program?.trace;
    const replay = !!player()?.replay?.isOpen();
    updateWindow?.(program,k,replay);
    if (badge) {badge.textContent=trace ? node.statusBadge(program,k) : "";badge.hidden=!badge.textContent;}
    cycle.textContent = trace ? "T"+trace.displayCycle(k) : "No trace";
    if (!trace) {
      if (config) configure(null);
      if (activity) activity.textContent = "";
      if (changesHost) changesHost.replaceChildren();
      lastTrace = undefined;
      status.textContent = phrase("等待 RTL 采样","Waiting for RTL samples");
      if (machine) { previous.disabled = next.disabled = true; paint({}); guard.textContent = evidence.textContent = ""; }
      card.querySelector("table").hidden = true;
      return;
    }
    if (trace !== lastTrace) {
      lastTrace = trace;
      if (config) configure(trace);
      if (machine) changes = changeCycles(machine,trace);
      if (machine) {
        keys = (machine.fields ?? []).map(name=>machine.owner+"."+name);
        if(emphasize && !machine.observedSelector) keys=[...new Set([machine.path,...keys,...(node.statusPins ?? [])])];
      } else {
        const prefix = (node.tracePath ?? node.rtlPath ?? node.id)+".";
        const available = node.statusPins ?? node.pins ?? trace.signals.map(s=>s.path)
          .filter(path=>path.startsWith(prefix) && !path.slice(prefix.length).includes("."));
        keys = node.statusPins ?? available.filter(path=>!/[.](?:clk|rst|[A-Z_0-9]+)$/.test(path)).slice(0,6);
      }
    }
    const visibleKeys=facts(keys,trace,k);
    if(overview) overview.textContent=localize(reader.moduleSummary(node,program,k));
    if (machine) {
      const result = observedTransition(machine,trace,k);
      paint(result);
      if (activity) activity.textContent = node ? localize(node.activity(trace,k,result.to)) : program.transitionReason(k);
      const label = result.from ? result.from+" → "+(result.to ?? "?") : result.to ?? "—";
      status.textContent = label+" · "+localize(result.note);
      guard.textContent = result.guard === "1" ? phrase("无条件","unconditional") : result.guard ?? "";
      const pins = [...new Set(result.guard?.match(/[a-z_]\w*/gi) ?? [])];
      evidence.textContent = "";
      if (pins.length) {
        const readings = pins.map(name=>{
          const path = result.reset ? machine.reset.path : machine.owner+"."+name;
          return name+"="+(reader ? reader.value(trace,path,result.sample).text : formatValue(trace.value(path,result.sample),trace.width(path)));
        });
        evidence.textContent = "T"+trace.displayCycle(result.sample)+" · "+readings.join("  ");
      } else if ((!result.to || (k>0 && !result.from)) && trace.has(machine.path)) {
        evidence.textContent = [k-1,k].filter(t=>t>=0)
          .map(t=>"T"+trace.displayCycle(t)+" = "+(reader ? reader.value(trace,machine.path,t).text : formatValue(trace.value(machine.path,t),trace.width(machine.path)))).join(" · ");
      }
      index = atOrAfter(changes,k);
      previous.disabled = replay || index === 0;
      next.disabled = replay || (changes[index] === k ? index+1 : index) >= changes.length;
    } else if(reader) {
      status.classList.add("mc-operation");
      status.textContent=localize(reader.moduleSummary(node,program,k));
    } else {
      const sampled = visibleKeys.filter(path=>trace.has(path));
      const known = sampled.filter(path=>[trace.value(path,k),trace.value(path,k-1)].every(v=>v!=null && !/[xz]/i.test(v)));
      const changed = known.filter(path=>trace.changed(path,k)).length;
      let summary = phrase("初始状态","First sample");
      if (k) summary = known.length ? phrase("已知信号变化 ","Known signal changes ")+changed+" / "+known.length : phrase("缺少可比较的已知值","No comparable known values");
      if(emphasize && k && known.length) summary=phrase("已知信号变化 ","Known signal changes ")+changed+" / "+known.length+phrase("（本表可比较项）"," (comparable summary rows)");
      status.textContent = sampled.length ? localize(node.statusLabel?.(program,k) ?? summary) : phrase("此模块缺少所列信号的采样","No listed signal was sampled for this module");
    }
  }};
}
