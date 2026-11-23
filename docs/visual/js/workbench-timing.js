import { rtlCodeHtml, rtlContextWindow, upstreamRtlLink } from "./rtl-source.js";

// Project verified STA landmarks onto the current editable schematic.
const $ = id => document.getElementById(id);
const stageNames = {synth:"Post-synthesis", routed:"Post-route"};
const modeNames = {setup:"Setup", hold:"Hold"};
const nsFine = value => value.toFixed(6);
const ns = value => value.toFixed(3);
const endpoint = p => p.bit == null ? p.signal : p.signal + "[" + p.bit + "]";
const leaf = p => endpoint(p).split("/").at(-1);

function element(parent, tag, text, cls) {
  const el = document.createElement(tag);
  if (text != null) el.textContent = text;
  if (cls) el.className = cls;
  parent.append(el);
  return el;
}
function button(parent, label, click, cls) {
  const b = element(parent, "button", label, cls);
  b.type = "button";
  b.onclick = click;
  return b;
}
function svg(parent, tag, attrs) {
  const child = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k,v] of Object.entries(attrs)) child.setAttribute(k,v);
  parent.append(child);
  return child;
}

export class WorkbenchTiming {
  constructor(profile, evidence, revision, context) {
    Object.assign(this, context);
    this.profile = profile;
    this.evidence = evidence && evidence.schema === profile.schema && evidence.revision === revision ? evidence : null;
    const source = this.evidence?.rtl_source;
    this.rtl = source?.revision === revision ? source : null;
    this.paths = this.evidence?.paths ?? [];
    this.scenarios = this.evidence?.scenarios ?? [];
    this.available = this.paths.length > 0 && this.scenarios.length > 0;
    this.active = false;
    this.overlay = svg(this.graph.root, "g", {class:"mc-timing-overlay", "pointer-events":"none"});
    this.graph.root.insertBefore(this.overlay, this.graph.gNodes);
    const arrow = svg(this.graph.svg.querySelector("defs"), "marker", {id:"mc-sta-tip",viewBox:"0 0 10 10",
      refX:9,refY:5,markerWidth:10,markerHeight:10,markerUnits:"userSpaceOnUse",orient:"auto"});
    svg(arrow,"path",{d:"M1 1 L9 5 L1 9",fill:"none",stroke:"var(--timing)","stroke-width":2});
    this.badges = svg(this.graph.root, "g", {class:"mc-timing-badges","pointer-events":"none"});
    if (!this.player) return;
    this.relatedBtn = document.createElement("button");
    this.relatedBtn.id = "rpTiming";
    this.relatedBtn.className = "rp-btn ghost";
    this.relatedBtn.textContent = "Related timing";
    this.relatedBtn.hidden = true;
    $("rpProgram").before(this.relatedBtn);
    this.relatedBtn.onclick = () => {
      const match = this.related();
      if (match) this.open(match.path.id, true);
    };
  }

  related() {
    if (!this.player?.replay.inst || !this.profile.replayMatch) return null;
    let best = null;
    for (const path of this.paths) {
      if (path.scenario !== (this.profile.defaultScenario ?? this.scenarios[0].id) || path.query === "global") continue;
      const match = this.profile.replayMatch?.(path, this.player);
      if (match && (!best || match.score > best.score)) best = match;
    }
    return best;
  }

  updateReplay() {
    if (!this.relatedBtn) return;
    const match = this.available && this.related();
    this.relatedBtn.hidden = !match;
    if (match) {
      this.relatedBtn.textContent = "Timing · "+(this.profile.queries?.[match.path.query] ?? match.path.query);
      this.relatedBtn.title = match.match+" · "+match.detail;
    }
  }

  open(key, fromReplay=false, moduleId=null) {
    if (!this.available) return;
    if (!this.active) {
      this.player?.stop();
      this.player?.replay.pause();
      this.previous = {selection:this.graph.selected, view:{...this.graph.view}, variant:this.variant(),
        modeLabel:$("canvasMode").textContent, loadLabel:$("canvasLoad").textContent,
        scope:$("scopeSelect").value, collapsed:$("inspectorPanel").classList.contains("is-collapsed"),
        camera:this.workbench.camera, expanded:[...this.graph.expanded], field:this.graph.focusedField?.id, inst:this.app.classList.contains("inst-collapsed"),
        timeline:this.app.classList.contains("timeline-collapsed")};
      if (this.previous.collapsed) $("inspectorRail").click();
      this.active = true;
      this.graph.selected = null;
      this.graph.hideTip();
      this.workbench.restoreCamera("all");
      this.app.classList.add("mc-timing");
      this.player?.fold("inst", true);
      this.player?.fold("timeline", true);
      this.workbench.setMode("critical");
      for (const id of ["execModeBtn","replayBtn","criticalPathBtn"]) {
        const on = id === "criticalPathBtn";
        $(id).classList.toggle("on", on);
        $(id).setAttribute("aria-pressed", String(on));
      }
      if (this.graph.dataflow) {
        this.graph.dataflow.enabled = false;
        this.graph.dataflow.invalidate();
      }
      this.graph.update();
    }
    this.moduleId = Object.hasOwn(this.nodes,moduleId) ? moduleId : null;
    this.fromReplay = fromReplay;
    this.scenario = this.scenarios.find(s=>s.id===key) ?? this.scenarios.find(s=>s.id===(this.profile.defaultScenario ?? this.scenarios[0].id)) ?? this.scenarios[0];
    this.select(this.profile.bookmark?.(key) ?? key);
  }

  close() {
    if (!this.active) return;
    this.active = false;
    this.app.classList.remove("mc-timing");
    this.overlay.replaceChildren();
    this.badges.replaceChildren();
    for (const {g} of this.graph.nodeEls.values()) g.classList.remove("sta-node","sta-current");
    const old = this.previous, replay = this.player?.replay.isOpen();
    this.previous = null;
    this.player?.fold("inst", old.inst);
    this.player?.fold("timeline", old.timeline);
    if (old.variant !== this.variant() || old.scope !== $("scopeSelect").value) this.changeView(old.variant, old.scope);
    this.graph.expanded = new Set(old.expanded.filter(id => this.graph.linkEls.has(id)));
    this.graph.focusedField = this.graph.linkEls.get(old.field)?.e ?? null;
    if (this.graph.focusedField) this.graph.fieldPanels.add(this.graph.focusedField.bundle);
    this.workbench.setMode(replay ? "single" : "program");
    $("canvasMode").textContent = old.modeLabel;
    if (!this.player?.program) $("canvasLoad").textContent = old.loadLabel;
    $("criticalPathBtn").classList.remove("on");
    $("criticalPathBtn").setAttribute("aria-pressed", "false");
    this.player?.setReplayButtons(replay);
    if (this.graph.dataflow) {
      this.graph.dataflow.enabled = $("flowToggle").checked;
      this.graph.dataflow.invalidate();
    }
    if (this.player?.program) this.player.seek(this.player.k, replay);
    const s = old.selection;
    if (s && (this.graph.nodeEls.has(s.id) || this.graph.linkEls.has(s.id) || s.kind === "state" ||
      (s.kind === "logic" && this.graph.model.logicGroups.has(s.id)) ||
      (s.kind === "net" && this.graph.model.links.some(e => e.classNet === s.id))))
      this.graph.select(s.kind, s.id);
    else this.graph.select(null);
    if (old.collapsed && !$("inspectorPanel").classList.contains("is-collapsed")) $("inspectorCollapse").click();
    this.workbench.restoreCamera(old.camera || "all");
    this.graph.view = old.view;
    this.graph.applyView();
    this.sync();
  }

  get scenarioPaths() {
    return this.paths.filter(p => p.scenario === this.scenario.id);
  }

  edges(step) {
    return step.routes?.[this.variant()] ?? (step.edge ? [step.edge] : []);
  }

  nodesAt(step) {
    return [step.node, ...this.edges(step).slice(1).map(id=>this.links[id].from)];
  }

  touches(path, node) {
    return path.steps.some(s=>this.nodesAt(s).includes(node)) || path.report.source_path.some(p=>p.instance.startsWith(node+"/"));
  }

  get candidates() {
    return this.moduleId ? this.scenarioPaths.filter(p=>this.touches(p,this.moduleId)) : this.scenarioPaths;
  }

  select(key, fit=true) {
    const exact = this.paths.find(p=>p.id===key);
    if (exact) this.scenario = this.scenarios.find(s=>s.id===exact.scenario);
    const candidates = this.candidates;
    this.path = candidates.find(p=>p===exact || p.query===key) ?? candidates[0] ?? null;
    this.index = -1;
    this.rawIndex = null;
    this.refresh();
    if (fit && this.path) this.fit();
    this.sync();
  }

  changeScenario(field,value) {
    const old = this.scenario, path = this.path;
    this.scenario = this.scenarios.find(s=>["stage","corner","mode"].every(k=>s[k]===(k===field?value:old[k])))
      ?? this.scenarios.find(s => s[field] === value);
    const same = path && this.candidates.find(p=>p.query===path.query && p.report.startpoint===path.report.startpoint && p.report.endpoint===path.report.endpoint);
    this.select(same?.id ?? path?.query);
  }

  fit() {
    if (!this.path) return;
    const boxes = this.path.steps.flatMap(s=>this.nodesAt(s)).filter(id=>this.graph.nodeEls.has(id)).map(id=>this.graph.body(id));
    if (!boxes.length) return;
    const svgRect = this.graph.svg.getBoundingClientRect();
    const room = Math.max(120, svgRect.width - (window.innerWidth > 760 ? $("inspectorPanel").clientWidth : 0));
    const height = Math.max(100, this.graph.visibleHeight());
    const x = Math.min(...boxes.map(b => b.x)), y = Math.min(...boxes.map(b => b.y));
    const w = Math.max(...boxes.map(b => b.x+b.w))-x, h = Math.max(...boxes.map(b => b.y+b.h))-y;
    const k = Math.max(.1, Math.min(1.65, room/(w+100), height/(h+165)));
    this.graph.view = {k, x:room/2-(x+w/2)*k, y:height/2-(y+h/2)*k};
    this.graph.applyView();
  }

  focus(index, center=true) {
    if (!this.path?.steps[index]) return;
    this.index = index;
    this.rawIndex = null;
    this.refresh();
    const node = this.path.steps[index].node;
    if (center && this.graph.nodeEls.has(node)) this.graph.centerOn(node, Math.max(.7,this.graph.view.k), true);
  }

  inspect(kind, id) {
    if (kind === "node") {
      this.moduleId = id;
      const paths = this.candidates;
      const preferred = paths.find(p=>p.query===this.profile.preferredQuery?.[id]);
      this.select(paths.includes(this.path) ? this.path.id : preferred?.id, false);
      const index = this.path?.steps.findIndex(s=>this.nodesAt(s).includes(id)) ?? -1;
      if (index >= 0) this.focus(index, false);
      return;
    }
    if (kind === "link" && this.path) {
      const index = this.path.steps.findIndex(s=>this.edges(s).some(edge=>edge===id || edge.split("#")[0]===id));
      if (index >= 0) { this.focus(index, false); return; }
    }
    this.refresh();
  }

  project() {
    this.overlay.replaceChildren();
    this.badges.replaceChildren();
    const steps = this.path?.steps ?? [];
    for (const [id,{g}] of this.graph.nodeEls) {
      g.classList.toggle("sta-node", steps.some(s => this.nodesAt(s).includes(id)));
      g.classList.toggle("sta-current", !!steps[this.index] && this.nodesAt(steps[this.index]).includes(id));
    }
    steps.forEach((s,i) => {
      for (const edge of this.edges(s)) {
        const d = this.graph.linkEls.get(edge)?.line.getAttribute("d");
        if (d) svg(this.overlay,"path",{class:"mc-sta-wire"+(i===this.index?" current":""),d,"data-edge":edge,"marker-end":"url(#mc-sta-tip)"});
      }
    });
    if (!steps.length) return;
    for (const [s, label] of [[steps[0],"Q"],[steps.at(-1),"D"]]) {
      if (!this.graph.nodeEls.has(s.node)) continue;
      const b = this.graph.body(s.node), x = label === "Q" ? b.x : b.x+b.w, y = b.y;
      const g = svg(this.badges,"g",{transform:`translate(${x} ${y})`});
      if (label === "Q") svg(g,"circle",{r:11});
      else svg(g,"rect",{x:-11,y:-11,width:22,height:22,rx:2});
      svg(g,"text",{"text-anchor":"middle",dy:4}).textContent=label;
    }
  }

  pickPin(point) {
    const index = this.path.steps.findIndex(s=>s.point>=point);
    this.index = index;
    this.rawIndex = this.path.steps[index].point===point ? null : point;
    this.refresh();
    $("mcTimingSource")?.scrollIntoView({block:"nearest"});
  }

  renderSource(host) {
    const p = this.path, index = Math.max(0,this.index), step = p.steps[index];
    const anchor = this.rawIndex ?? step.point, points = p.report.source_path, pin = points[anchor];
    const section = element(host,"section",null,"mc-sta-rtl");
    section.id = "mcTimingSource";
    const heading = element(section,"div",null,"mc-sta-section");
    element(heading,"h3","RTL source");
    const nav = element(heading,"div",null,"mc-rtl-nav");
    for (const [label,n] of [["Previous",index-1],["Next",index+1]]) {
      const b = button(nav,label,()=>{
        this.focus(n);
        $("mcTimingSource").scrollIntoView({block:"nearest"});
      },"sta-back-link");
      b.disabled = n<0 || n>=p.steps.length;
    }
    element(section,"strong",this.rawIndex==null ? step.label : "Reported pin "+(anchor+1));
    element(section,"code",pin.pin+" · "+pin.cell+" · "+pin.net,"mc-rtl-pin");
    const context = this.rtl;
    if (!context) { element(section,"p","RTL source for this report revision is unavailable."); return; }
    const refs = this.rawIndex==null ? [...(step.rtl ?? [])] : [context.nets[pin.net]];
    if (this.rawIndex==null && step.gap) refs.push(...(p.steps[index-1].rtl ?? []));
    const locations = [...new Set(refs)].map(id=>context.locations[id]).filter(Boolean);
    if (!locations.length) {
      element(section,"p",(pin.instance.includes("/")?pin.instance.split("/")[0]:"core")+" · Mapped cell. The netlist retains no source location for this pin.");
    } else {
      const panel = element(section,"div",null,"mc-rtl-code");
      let picker;
      if (locations.length>1) {
        picker = element(panel,"select");
        picker.ariaLabel = "Source location";
        locations.forEach((r,i)=>picker.add(new Option(r.kind+" · "+r.signal+" · L"+r.line,i)));
      }
      const content = element(panel,"div");
      const render = ref => {
        content.replaceChildren();
        const file = context.files[ref.file];
        const view = rtlContextWindow(ref.file,ref.line,2,ref.end-ref.line+2,context);
        element(content,"small",ref.kind+" · "+ref.file+":"+ref.line+" · "+context.revision.slice(0,7),"mc-rtl-meta");
        if (view) {
          view.focusEnd = ref.end;
          element(content,"div").innerHTML = rtlCodeHtml(view);
        }
        const url = upstreamRtlLink(file, ref.line, ref.end);
        if (url) {
          const link = element(content, "a", ref.signal+" · View RTL on GitHub ↗");
          Object.assign(link, {href: url, target: "_blank", rel: "noopener noreferrer"});
        }
        if (!view || !file.lines?.length) return;
        const full = element(content,"details",null,"mc-rtl-full");
        element(full,"summary","Full file · "+file.lines.length+" lines");
        full.ontoggle = () => {
          if (!full.open || full.querySelector(".rtl-file-code")) return;
          const all = rtlContextWindow(ref.file,ref.line,file.lines.length,file.lines.length,context);
          all.focusEnd = ref.end;
          element(full,"div").innerHTML = rtlCodeHtml(all,true);
          const box = full.querySelector(".rtl-file-code");
          const current = box.querySelector(".current");
          box.scrollTop = current.offsetTop - box.clientHeight/2;
        };
      };
      render(locations[0]);
      if (picker) picker.onchange = ()=>render(locations[picker.selectedIndex]);
    }
    if (this.rawIndex!=null) return;
    if (index===p.steps.length-1 && points[0].instance===points.at(-1).instance)
      element(section,"p","Q feeds the D input of the same mapped register. The RTL lists its write sites.");

    if (!step.gap) return;
    const from = p.steps[index-1].point, to = step.point;
    element(section,"p",step.gap);
    element(section,"code",points[from].net+" → "+(to===points.length-1 ? endpoint(p.capture) : pin.net),"mc-rtl-pin");
    const interval = element(section,"details",null,"mc-rtl-interval");
    element(interval,"summary","Interval evidence · "+(to-from+1)+" pins · "+nsFine(p.timing.point_ns[to]-p.timing.point_ns[from])+" ns");
    const list = element(interval,"ol");
    list.start = from+1;
    for (let i=from;i<=to;i++) button(element(list,"li"),points[i].pin+" · "+points[i].net,()=>this.pickPin(i),"mc-sta-pin");
  }

  refresh() {
    if (!this.active) return;
    this.project();
    const host = $("content"), p = this.path, ep = this.evidence, scene = this.scenario;
    $("inspectorPanel").hidden = false;
    $("canvasLoad").textContent = (this.profile.design ?? "core")+" · "+(stageNames[scene.stage] ?? scene.stage);
    const oldScroll = $("inspector").scrollTop;
    const rawOpen = host.querySelector(".mc-sta-raw")?.open;
    const sourceOpen = host.querySelector(".mc-sta-source")?.open;
    host.replaceChildren();
    const controls = element(host,"div",null,"mc-sta-scenarios");
    for (const [field,names] of [["stage",stageNames],["corner",this.profile.corners ?? {}],["mode",modeNames]]) {
      const label = element(controls,"label",field==="corner"?"PVT":field==="mode"?"Check":"Stage");
      const picker = element(label,"select");
      picker.dataset.field = field;
      for (const v of new Set(this.scenarios.map(s=>s[field]))) picker.add(new Option(names[v] ?? v,v));
      picker.value = scene[field];
      picker.onchange = () => this.changeScenario(field,picker.value);
    }
    const filter = element(host,"label","Module","mc-sta-picker mc-sta-module");
    const modulePicker = element(filter,"select");
    modulePicker.id = "mcTimingModule";
    modulePicker.add(new Option("All paths",""));
    const nodes = new Set(this.scenarioPaths.flatMap(path=>path.steps.flatMap(s=>this.nodesAt(s))).filter(Boolean));
    if (this.moduleId) nodes.add(this.moduleId);
    for (const id of nodes) {
      const label = this.nodes[id]?.label ?? id;
      modulePicker.add(new Option(label,id));
    }
    modulePicker.value = this.moduleId ?? "";
    modulePicker.onchange = () => {
      if (modulePicker.value) { this.inspect("node",modulePicker.value); this.fit(); }
      else { this.moduleId=null; this.select(this.path?.id); }
    };
    if (!p) {
      element(host,"p","No reported path crosses this module in this scenario.");
      button(host,"Return to "+(this.player?.replay.isOpen()?"Replay":this.player?"Program":"Structure"),()=>this.close(),"menu-action");
      return;
    }
    const r = p.report;
    const head = element(host,"header",null,"critical-head");
    host.prepend(head);
    element(head,"span",(stageNames[scene.stage] ?? scene.stage).toUpperCase()+"  /  "+modeNames[scene.mode].toUpperCase(),"critical-kicker");
    element(head,"h2",leaf(p.launch)+" → "+leaf(p.capture));
    element(head,"small",(this.profile.corners?.[scene.corner] ?? scene.corner)+" · "+ep.period_ns+" ns clock","critical-meta");
    const match = this.fromReplay && this.profile.replayMatch?.(p, this.player);
    if (match) {
      const trace = element(host,"section",null,"mc-sta-replay");
      host.insertBefore(trace,controls);
      element(trace,"strong","T"+match.cycle+" · "+match.instruction);
      element(trace,"span",match.match+" · "+match.detail);
      element(trace,"small","RTL cycle sample · gate delays below come from static analysis.");
    }
    const metrics = element(host,"section",null,"sta-metric-strip");
    host.insertBefore(metrics,controls);
    for (const [name,value] of [["Slack",p.timing.slack_ns],["Arrival",p.timing.arrival_ns],["Required",p.timing.required_ns]]) {
      const m = element(metrics,"div",null,"sta-metric");
      element(m,"span",name.toUpperCase());
      element(m,"strong",(name==="Slack" && value>=0?"+":"")+ns(value)+" ns",name==="Slack"?(value<0?"bad":"good"):"");
    }

    const list = element(host,"div",null,"mc-sta-picker");
    element(list,"label","Report path").htmlFor = "mcTimingPath";
    const select = element(list,"select");
    select.id = "mcTimingPath";
    const groups = new Map();
    for (const entry of this.candidates) {
      // Collapse endpoint bits sharing the same architectural route, retaining each raw check.
      const group = [entry.query,entry.launch.signal,entry.capture.signal,...entry.steps.map(s=>s.edge)].join("|");
      if (!groups.has(group)) groups.set(group,[]);
      groups.get(group).push(entry);
    }
    for (const entries of groups.values()) {
      const first = entries[0];
      const opt = new Option((first.query==="global" ? "Ranked "+scene.mode+" · #"+first.rank : "Targeted · "+(this.profile.queries?.[first.query] ?? first.query)) +
        (entries.length>1 ? " · "+entries.length+" paths" : ""), first.id);
      opt.selected = entries.includes(p);
      select.add(opt);
      if (entries.length>1 && entries.includes(p)) {
        const bit = element(list,"select");
        bit.id = "mcTimingBit";
        bit.ariaLabel = "Reported endpoint bit and slack";
        for (const v of entries) bit.add(new Option("#"+v.rank+"  "+leaf(v.launch)+" → "+leaf(v.capture)+"   "+ns(v.timing.slack_ns)+" ns",v.id));
        bit.value = p.id;
        bit.onchange = () => this.select(bit.value);
      }
    }
    select.onchange = () => this.select(select.value);
    const missing = p.steps.filter(s => s.node && !this.graph.nodeEls.has(s.node));
    if (missing.length) {
      const ordered = [this.variant(), ...Object.keys(this.designs).filter(id => id !== this.variant())];
      const view = ordered.find(id => p.steps.every(step => !step.node || Object.hasOwn(this.designs[id].nodes, step.node)));
      if (view) {
        const label = this.views.find(entry => entry.id === view).label;
        const scope = this.scopes.find(entry => entry.id === this.profile.scope &&
          p.steps.every(step => !step.node || !entry.node || entry.node({id:step.node, ...this.nodes[step.node]}))) ?? this.scopes[0];
        button(host, view === this.variant() ? "Show full " + scope.label.toLowerCase() : "Open in " + label, () => {
          this.changeView(view, scope.id);
          this.refresh();
          this.fit();
        },"menu-action");
      }
    }
    const nav = element(host,"section",null,"mc-sta-steps");
    const header = element(nav,"div",null,"mc-sta-section");
    element(header,"h3","Propagation");
    button(header,"Fit path",()=>this.fit(),"sta-back-link");
    const times = p.steps.map(step=>p.timing.point_ns[step.point]);
    const deltas = times.map((t,i)=>t-(i?times[i-1]:0));
    const largest = deltas.indexOf(Math.max(...deltas));
    const columns = element(nav,"div",null,"mc-sta-columns");
    for (const title of ["Landmark","Interval","Arrival"]) element(columns,"span",title);
    p.steps.forEach((s,i) => {
      const point = r.source_path[s.point];
      const row = button(nav,"",()=>{
        this.focus(i);
        $("mcTimingSource").scrollIntoView({block:"nearest"});
      },"mc-sta-step");
      row.setAttribute("aria-controls","mcTimingSource");
      row.dataset.step = i;
      row.title = point.pin + " · " + point.cell;
      row.setAttribute("aria-pressed",String(this.index===i));
      element(row,"b",i===0?"Q":i===p.steps.length-1?"D":String(i));
      const where = element(row,"span");
      element(where,"strong",s.label);
      const name = i===0?endpoint(p.launch):i===p.steps.length-1?endpoint(p.capture):point.net;
      element(where,"small",name);
      if (s.gap) element(where,"small","Synthesized interval · inspect pins");
      const delta = element(row,"em",ns(deltas[i])+" ns");
      delta.title = nsFine(deltas[i])+" ns since "+(i?p.steps[i-1].label:"launch clock edge");
      if (i===largest) {
        row.classList.add("largest");
        element(where,"small","Longest interval","mc-sta-longest").title = delta.title;
      }
      element(row,"em",ns(times[i])+" ns").title = nsFine(times[i])+" ns from launch clock";
    });
    for (const note of this.profile.pathNotes?.(p) ?? []) element(nav,"p",note);
    this.renderSource(host);
    const raw = element(host,"details",null,"mc-sta-raw");
    raw.open = !!rawOpen;
    element(raw,"summary","OpenSTA evidence · "+r.source_path.length+" pins");
    const scroller = element(raw,"div",null,"mc-sta-pin-list");
    const table = element(scroller,"table");
    const headerRow = table.createTHead().insertRow();
    for (const name of ["Pin / net","Cell","Δ (ns)","Arrival (ns)"]) element(headerRow,"th",name);
    const body = table.createTBody();
    r.source_path.forEach((point,i) => {
      const row = body.insertRow();
      row.classList.toggle("current",i===(this.rawIndex ?? p.steps[this.index]?.point));
      const pin = row.insertCell();
      const pick = button(pin,"",()=>this.pickPin(i),"mc-sta-pin");
      element(pick,"strong",point.pin);
      element(pin,"small",point.net);
      row.insertCell().textContent = point.cell;
      row.insertCell().textContent = nsFine(p.timing.point_ns[i]-(i?p.timing.point_ns[i-1]:0));
      row.insertCell().textContent = nsFine(p.timing.point_ns[i]);
    });
    const showPoint = () => {
      const current = body.querySelector(".current");
      if (raw.open && current) scroller.scrollTop = current.offsetTop - scroller.clientHeight / 2;
    };
    raw.ontoggle = showPoint;
    if (raw.open) showPoint();
    const source = element(host,"details",null,"mc-sta-source");
    source.open=!!sourceOpen;
    element(source,"summary","Report scope & inputs");
    element(source,"p",this.profile.conditions?.(ep, scene) ?? (ep.clock + " · " + ep.period_ns + " ns"));
    element(source,"code",scene.liberty+" · OpenSTA "+ep.tools.opensta);
    const download = element(source,"a","Download timing report");
    download.href = this.profile.url;
    download.download = this.profile.filename ?? "timing.json";
    button(host,this.player?.replay.isOpen()?"Return to Replay · T"+this.player.k:this.player?"Return to Program":"Return to Structure",()=>this.close(),"menu-action");
    $("inspector").scrollTop = oldScroll;
  }
}
