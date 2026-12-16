import { rtlCodeHtml, rtlContextWindow, upstreamRtlLink } from "./rtl-source.js?v=5e832a8284d1e9ce";

// Project verified STA landmarks onto the current editable schematic.
const $ = id => document.getElementById(id);
const stageNames = {synth:"Post-synthesis", routed:"Post-route"};
const modeNames = {setup:"Setup", hold:"Hold"};
const nsFine = value => value.toFixed(6);
const ns = value => value.toFixed(3);
const endpoint = p => p.bit == null ? p.signal : p.signal + "[" + p.bit + "]";
function leaf(p) {
  const name = endpoint(p).split("/").at(-1);
  if (p.signal.startsWith("u_itcm/") || p.signal.startsWith("u_dtcm/")) return endpoint(p);
  if (p.signal.includes(".u_macro/")) return (p.signal.includes("/u_tag/") ? "Tag." : "Data.") + name;
  const bank = p.signal.match(/^g_[id]cache\.u_[id]cache\/(?:bank(\d+)|g_bank\[(\d+)\]\.u_data)\//);
  if (bank) return "Data"+(bank[1] ?? bank[2])+"."+name;
  return name;
}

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
    this.translate ??= label => label;
    this.setEvidence(evidence, revision);
    this.active = false;
    this.overlay = svg(this.graph.root, "g", {class:"mc-timing-overlay", "pointer-events":"none"});
    this.graph.root.insertBefore(this.overlay, this.graph.gNodes);
    const arrow = svg(this.graph.svg.querySelector("defs"), "marker", {id:"mc-sta-tip",viewBox:"0 0 10 10",
      refX:9,refY:5,markerWidth:10,markerHeight:10,markerUnits:"userSpaceOnUse",orient:"auto-start-reverse"});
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

  setEvidence(evidence, revision) {
    this.evidence = evidence && evidence.schema === this.profile.schema && evidence.revision === revision ? evidence : null;
    const source = this.evidence?.rtl_source;
    this.rtl = source?.revision === revision ? source : null;
    this.paths = this.evidence?.paths ?? [];
    this.scenarios = this.evidence?.scenarios ?? [];
    this.available = this.paths.length > 0 && this.scenarios.length > 0;
  }

  get pointTimes() {
    const {timing,report}=this.path;
    const pins=report.source_path, times=timing.point_ns;
    if (pins?.length && (times?.length!==pins.length || !times.every(Number.isFinite)) &&
        pins.every(pin=>Number.isFinite(pin.arrival))) return pins.map(pin=>pin.arrival*1e9);
    return times ?? [];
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
      this.previous = {selection:this.graph.selected, logic:this.graph.logic?.id, view:{...(this.graph.cameraTarget ?? this.graph.view)}, variant:this.variant(),
        modeLabel:$("canvasMode").textContent, loadLabel:$("canvasLoad").textContent,
        scope:$("scopeSelect").value, collapsed:$("inspectorPanel").classList.contains("is-collapsed"),
        camera:this.workbench.camera, expanded:[...this.graph.expanded], field:this.graph.focusedField?.id, inst:this.app.classList.contains("inst-collapsed"),
        timeline:this.app.classList.contains("timeline-collapsed")};
      if (this.previous.collapsed) $("inspectorRail").click();
      if (this.profile.scope === "all" && this.previous.scope !== "all") {
        this.changeView(this.previous.variant,"all");
      }
      this.active = true;
      this.graph.selected = null;
      if (this.profile.timingDecision) this.graph.logic = null;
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
    this.project();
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
    if (this.profile.timingDecision) this.graph.logic = this.graph.model.logicGroups.get(old.logic);
    if (s && (this.graph.nodeEls.has(s.id) || this.graph.linkEls.has(s.id) || s.kind === "state" ||
      (s.kind === "logic" && this.graph.model.logicGroups.has(s.id)) ||
      (s.kind === "net" && this.graph.model.links.some(e => e.classNet === s.id))))
      this.graph.select(s.kind, s.id);
    else this.graph.select(null);
    if (old.collapsed && !$("inspectorPanel").classList.contains("is-collapsed")) $("inspectorCollapse").click();
    this.workbench.restoreCamera(old.camera || "all");
    this.graph.setCameraView(old.view);
    this.sync();
  }

  get scenarioPaths() {
    return this.paths.filter(p => p.scenario === this.scenario.id);
  }

  edges(step) {
    return step.routes?.[this.variant()] ?? step.edges ?? (step.edge ? [step.edge] : []);
  }

  nodesAt(step) {
    // Only a serial route implies intermediate nodes. Separate bindings can fan out.
    if (step.series) return [step.node,...step.series.slice(1).map(h=>this.links[h.edge][h.reverse?"to":"from"])];
    const intermediate = step.routes ? this.edges(step).slice(1).map(id=>this.links[id].from) : [];
    return [step.node, ...intermediate];
  }

  touches(path, node) {
    return path.steps.some(s=>this.nodesAt(s).some(id=>id === node || this.graph.model.canvasId(id) === node)) ||
      path.report.source_path?.some(p=>p.instance?.startsWith(node+"/"));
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
    if(this.profile.timingDecision) this.graph.update();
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
    if(this.profile.timingDecision) return this.graph.fit();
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

  focus(index, center=true, point=null) {
    if (!this.path?.steps[index]) return;
    this.index = index;
    this.rawIndex = point;
    this.refresh();
    const target = this.path.steps[index].node;
    const node = target && this.graph.model.canvasId(target);
    if (center && this.path.steps[index].terminals?.[this.variant()]) this.fit();
    else if (center && node && this.profile.scope==="all") this.graph.reveal(node);
    else if (center && this.graph.nodeEls.has(node)) this.graph.centerOn(node, Math.max(.7,this.graph.view.k), true);
  }

  inspect(kind, id) {
    if (kind === "node") {
      this.moduleId = id;
      const paths = this.candidates;
      const preferred = paths.find(p=>p.query===this.profile.preferredQuery?.[id]);
      const keep = paths.includes(this.path) && (!this.profile.selectPreferred || !preferred || this.path.query === preferred.query);
      this.select(keep ? this.path.id : preferred?.id, false);
      const index = this.path?.steps.findIndex(s=>this.nodesAt(s).some(node=>node === id || this.graph.model.canvasId(node) === id)) ?? -1;
      if (index >= 0) this.focus(index, false);
      return;
    }
    if (this.profile.selectOnWire && ["link","bundle","pair"].includes(kind)) {
      const members = kind === "pair" ? this.graph.pairWires?.byWire.get(id)?.entries.map(entry=>entry.e.id) : [id];
      const ids = new Set(members?.flatMap(key=>[key,this.graph.linkEls.get(key)?.e.bundle]));
      const paths = [this.path,...this.scenarioPaths].filter(Boolean);
      for (const path of paths) {
        const index = path.steps.findIndex(step=>this.edges(step).some(edge=>ids.has(edge)) ||
          (step.terminals?.[this.variant()] && ids.has(step.edge)));
        if (index < 0) continue;
        if (path !== this.path) {
          this.moduleId = null;
          this.select(path.id,false);
        }
        this.focus(index,false);
        return;
      }
    }
    if (this.path && (kind === "link" || kind === "bundle")) {
      const parent = this.graph.linkEls.get(id)?.e.bundle;
      for (const [index,step] of this.path.steps.entries()) {
        const point = step.wirePoints?.[id] ?? step.wirePoints?.[parent];
        if (point != null) { this.focus(index, false, point); return; }
      }
    }
    if (kind === "link" && this.path) {
      const index = this.path.steps.findIndex(s=>this.edges(s).some(edge=>edge===id || edge.split("#")[0]===id));
      if (index >= 0) { this.focus(index, false); return; }
    }
    this.refresh();
  }

  revealTerminal(index, directBinding=false) {
    const step = this.path?.steps[index];
    if (directBinding && step) {
      this.focus(index,false);
      if (this.variant()==="pipeline" && step.routes?.control?.includes(step.edge))
        this.changeView("control",this.scopes[0].id);
      this.sync();
      return;
    }
    if (!step?.terminals?.[this.variant()]) return;
    const direct = this.views.find(view=>step.routes[view.id]?.includes(step.edge));
    if (direct) {
      this.index = index;
      this.rawIndex = null;
      this.changeView(direct.id,this.scopes[0].id);
    } else {
      this.focus(index,false);
    }
    this.sync();
  }

  project() {
    this.overlay.replaceChildren();
    this.badges.replaceChildren();
    const steps = this.active ? this.path?.steps ?? [] : [];
    const variant = this.variant();
    const shown = steps.map(s=>this.nodesAt(s).map(this.graph.model.canvasId));
    for (const [id,{g,terminals}] of this.graph.nodeEls) {
      g.classList.toggle("sta-node", shown.some(nodes=>nodes.includes(id)));
      g.classList.toggle("sta-current", !!shown[this.index]?.includes(id));
      for (const {badge,port} of terminals ?? []) {
        const matches = step => step && (port.bindings
          ? port.bindings[step.edge]?.includes(step.binding)
          : step.terminals?.[variant]?.includes(port.code) && port.links.includes(step.edge));
        const index = matches(steps[this.index]) ? this.index : steps.findIndex(matches);
        badge.classList.toggle("sta-terminal",index >= 0);
        badge.classList.toggle("sta-terminal-current",index >= 0 && index === this.index);
        if (index >= 0) badge.dataset.staStep = index;
        else delete badge.dataset.staStep;
      }
    }
    steps.forEach((s,i) => {
      for (const edge of this.edges(s)) {
        const paths=this.profile.timingDecision ? this.graph.visibleConductors(edge) : [this.graph.linkEls.get(edge)?.line];
        for(const path of paths){
          if(!path) continue;
          const attrs={class:"mc-sta-wire"+(i===this.index?" current":""),d:path.getAttribute("d"),"data-edge":edge};
          if(s.candidateEdges?.includes(edge)) attrs.class += " sta-candidate-wire";
          if(path.hasAttribute("clip-path")) attrs["clip-path"]=path.getAttribute("clip-path");
          const reverse=s.reverse || s.series?.find(h=>h.edge===edge)?.reverse;
          if(paths.length===1 && (reverse || path.hasAttribute("marker-end")))
            attrs[reverse?"marker-start":"marker-end"]="url(#mc-sta-tip)";
          svg(this.overlay,"path",attrs);
        }
      }
    });
    if (!steps.length) return;
    for (const [s, label] of [[steps[0],"Q"],[steps.at(-1),this.path.capture.port ?? "D"]]) {
      if (!this.graph.nodeEls.has(s.node)) continue;
      const b = this.graph.body(s.node), outside=this.profile.timingDecision ? 17 : 0;
      const width=Math.max(22,10+label.length*8);
      const x=label==="Q" ? b.x-outside : b.x+b.w+outside+(width-22)/2, y=outside ? b.y+Math.min(b.h/2,18) : b.y;
      const g = svg(this.badges,"g",{transform:`translate(${x} ${y})`});
      if (label === "Q") svg(g,"circle",{r:11});
      else svg(g,"rect",{x:-width/2,y:-11,width,height:22,rx:2});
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
    const t = this.translate;
    const p = this.path, index = Math.max(0,this.index), step = p.steps[index];
    const anchor = this.rawIndex ?? step.point, points = p.report.source_path ?? [], pin = points[anchor];
    const section = element(host,"section",null,"mc-sta-rtl");
    section.id = "mcTimingSource";
    const heading = element(section,"div",null,"mc-sta-section");
    element(heading,"h3",t("RTL source"));
    const nav = element(heading,"div",null,"mc-rtl-nav");
    for (const [label,n] of [["Previous",index-1],["Next",index+1]]) {
      const b = button(nav,t(label),()=>{
        this.focus(n);
        $("mcTimingSource").scrollIntoView({block:"nearest"});
      },"sta-back-link");
      b.disabled = n<0 || n>=p.steps.length;
    }
    const label = this.profile.landmark?.(step,pin) ?? t(step.label);
    element(section,"strong",this.rawIndex==null ? label : t("Reported pin")+" "+(anchor+1));
    if (pin) element(section,"code",[pin.pin,pin.cell,pin.net].filter((v,i,a)=>v && v!=="—" && a.indexOf(v)===i).join(" · "),"mc-rtl-pin");
    const context = this.rtl;
    if (!context) { element(section,"p",t("RTL source for this report revision is unavailable.")); return; }
    const refs = this.rawIndex==null ? [...(step.rtl ?? [])] : (pin?.rtl ?? [context.nets?.[pin?.net]]);
    if (this.rawIndex==null && step.gap) refs.push(...(p.steps[index-1]?.rtl ?? []));
    const locations = [...new Set(refs)].map(id=>context.locations[id]).filter(Boolean);
    if (!locations.length) {
      element(section,"p",p.sourceNote ? t(p.sourceNote) : (pin?.instance?.includes("/")?pin.instance.split("/")[0]:"core")+" · "+t("Mapped cell. The netlist retains no source location for this pin."));
    } else {
      const panel = element(section,"div",null,"mc-rtl-code");
      let picker;
      if (locations.length>1) {
        picker = element(panel,"select");
        picker.ariaLabel = t("Source location");
        locations.forEach((r,i)=>picker.add(new Option(t(r.kind)+" · "+r.signal+" · L"+r.line,i)));
      }
      const content = element(panel,"div");
      const render = ref => {
        content.replaceChildren();
        const file = context.files[ref.file];
        const view = rtlContextWindow(ref.file,ref.line,2,ref.end-ref.line+2,context);
        element(content,"small",t(ref.kind)+" · "+ref.file+":"+ref.line+" · "+context.revision.slice(0,7),"mc-rtl-meta");
        if (view) {
          view.focusEnd = ref.end;
          element(content,"div").innerHTML = rtlCodeHtml(view);
        }
        const url = upstreamRtlLink(file, ref.line, ref.end);
        if (url) {
          const link = element(content, "a", ref.signal+" · "+t("View RTL on GitHub ↗"));
          Object.assign(link, {href: url, target: "_blank", rel: "noopener noreferrer"});
        }
        if (!view || !file.lines?.length) return;
        const full = element(content,"details",null,"mc-rtl-full");
        element(full,"summary",t("Full file")+" · "+file.lines.length+" "+t("lines"));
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
    if (this.rawIndex!=null || !pin || !points[0] || !points.at(-1)) return;
    if (index===p.steps.length-1 && !p.capture.port && points[0].instance===points.at(-1).instance)
      element(section,"p",t("Q feeds the D input of the same mapped register. The RTL lists its write sites."));

    if (!step.gap || !points[p.steps[index-1]?.point]) return;
    const from = p.steps[index-1].point, to = step.point;
    element(section,"p",t(step.gap));
    element(section,"code",points[from].net+" → "+(to===points.length-1 ? endpoint(p.capture) : pin.net),"mc-rtl-pin");
    const interval = element(section,"details",null,"mc-rtl-interval");
    const times=this.pointTimes, duration=times[to]-times[from];
    element(interval,"summary",t("Interval evidence")+" · "+(to-from+1)+" "+t("pins")+
      (Number.isFinite(duration) ? " · "+nsFine(duration)+" ns" : ""));
    const list = element(interval,"ol");
    list.start = from+1;
    for (let i=from;i<=to;i++) button(element(list,"li"),points[i].pin+" · "+points[i].net,()=>this.pickPin(i),"mc-sta-pin");
  }

  refresh() {
    if (!this.active) return;
    this.project();
    const host = $("content"), p = this.path, ep = this.evidence, scene = this.scenario;
    const t = this.translate;
    $("inspectorPanel").hidden = false;
    $("canvasLoad").textContent = (this.profile.design ?? "core")+" · "+(stageNames[scene.stage] ?? scene.stage);
    this.profile.statusBand?.(this);
    const oldScroll = $("inspector").scrollTop;
    const rawOpen = host.querySelector(".mc-sta-raw")?.open;
    const sourceOpen = host.querySelector(".mc-sta-source")?.open;
    host.replaceChildren();
    const decision=this.profile.timingDecision;
    const toolbar=decision && element(host,"div",null,"mc-sta-toolbar");
    if(toolbar) button(toolbar,"← "+t("Back to Program"),()=>{
      this.close();if(this.player?.replay.isOpen()) this.player.replay.close();
    },"sta-back-link");
    const controls = element(host,"div",null,"mc-sta-scenarios");
    for (const [field,names] of [["stage",stageNames],["corner",this.profile.corners ?? {}],["mode",modeNames]]) {
      const label = element(controls,"label",t(field==="corner"?"PVT":field==="mode"?"Check":"Stage"));
      const picker = element(label,"select");
      picker.dataset.field = field;
      for (const v of new Set(this.scenarios.map(s=>s[field]))) picker.add(new Option(t(names[v] ?? v),v));
      picker.value = scene[field];
      picker.onchange = () => this.changeScenario(field,picker.value);
    }
    const filter = element(host,"label",t("Module"),"mc-sta-picker mc-sta-module");
    const modulePicker = element(filter,"select");
    modulePicker.id = "mcTimingModule";
    modulePicker.add(new Option(t("All paths"),""));
    const nodes = new Set(this.scenarioPaths.flatMap(path=>path.steps.flatMap(s=>this.nodesAt(s))).filter(Boolean).map(this.graph.model.canvasId));
    if (this.moduleId) nodes.add(this.moduleId);
    for (const id of nodes) {
      const label = this.graph.model.nodeById.get(id)?.label ?? this.nodes[id]?.label ?? id;
      modulePicker.add(new Option(label,id));
    }
    modulePicker.value = this.moduleId ?? "";
    modulePicker.onchange = () => {
      if (modulePicker.value) { this.inspect("node",modulePicker.value); this.fit(); }
      else { this.moduleId=null; this.select(this.path?.id); }
    };
    if (!p) {
      element(host,"p",t("No reported path crosses this module in this scenario."));
      button(host,t(this.player?.replay.isOpen()?"Return to Replay":this.player?"Return to Program":"Return to Structure"),()=>this.close(),"menu-action");
      return;
    }
    const r = p.report;
    const head = element(host,"header",null,"critical-head");
    if(toolbar) toolbar.after(head); else host.prepend(head);
    element(head,"span",(stageNames[scene.stage] ?? t(scene.stage)).toUpperCase()+"  /  "+modeNames[scene.mode].toUpperCase(),"critical-kicker");
    element(head,"h2",leaf(p.launch)+" → "+leaf(p.capture));
    element(head,"small",(this.profile.corners?.[scene.corner] ?? scene.corner)+" · "+ep.period_ns+" ns "+t("clock"),"critical-meta");
    const match = this.fromReplay && this.profile.replayMatch?.(p, this.player);
    if (match) {
      const trace = element(host,"section",null,"mc-sta-replay");
      host.insertBefore(trace,controls);
      element(trace,"strong","T"+match.cycle+" · "+match.instruction);
      element(trace,"span",match.match+" · "+match.detail);
      element(trace,"small",t("RTL cycle sample · gate delays below come from static analysis."));
    }
    if(decision){
      const panel=element(host,"section",null,"mc-sta-decision");host.insertBefore(panel,controls);decision(this,panel);
    } else {
      const metrics = element(host,"section",null,"sta-metric-strip");
      host.insertBefore(metrics,controls);
      for (const [name,value] of [["Slack",p.timing.slack_ns],["Arrival",p.timing.arrival_ns],["Required",p.timing.required_ns]]) {
        const m = element(metrics,"div",null,"sta-metric");
        element(m,"span",name.toUpperCase());
        element(m,"strong",(name==="Slack" && value>=0?"+":"")+ns(value)+" ns",name==="Slack"?(value<0?"bad":"good"):"");
      }
    }
    const list = element(host,"div",null,"mc-sta-picker");
    element(list,"label",t("Report path")).htmlFor = "mcTimingPath";
    const select = element(list,"select");
    select.id = "mcTimingPath";
    const groups = new Map();
    for (const entry of this.candidates) {
      // Collapse endpoint bits sharing the same architectural route, retaining each raw check.
      const group = entry.optionLabel || entry.sramPort ? entry.id : [entry.query,entry.launch.signal,entry.capture.signal,...entry.steps.map(s=>s.edge)].join("|");
      if (!groups.has(group)) groups.set(group,[]);
      groups.get(group).push(entry);
    }
    for (const entries of groups.values()) {
      const first = entries[0];
      const opt = new Option(first.optionLabel ?? ((first.query==="global" ? t("Ranked")+" "+modeNames[scene.mode]+" · #"+first.rank : t("Targeted")+" · "+t(this.profile.queries?.[first.query] ?? first.query)) +
        (first.sramPort ? " · "+first.sramPort : "") +
        (entries.length>1 ? " · "+entries.length+" "+t("paths") : "")), first.id);
      opt.selected = entries.includes(p);
      select.add(opt);
      if (entries.length>1 && entries.includes(p)) {
        const bit = element(list,"select");
        bit.id = "mcTimingBit";
        bit.ariaLabel = t("Reported endpoint bit and slack");
        for (const v of entries) bit.add(new Option("#"+v.rank+"  "+leaf(v.launch)+" → "+leaf(v.capture)+"   "+ns(v.timing.slack_ns)+" ns",v.id));
        bit.value = p.id;
        bit.onchange = () => this.select(bit.value);
      }
    }
    select.onchange = () => this.select(select.value);
    const folded = p.steps.filter(step=>step.terminals?.[this.variant()]);
    if (folded.length) {
      const badges = [...new Set(folded.flatMap(step=>step.terminals[this.variant()]))];
      element(list,"small",t("Shown as terminal badges")+" · "+badges.join(" / "));
      const alternate = this.views.find(v=>folded.every(step=>step.routes[v.id]?.length));
      if (alternate) button(list,t("Open in")+" "+t(alternate.label),()=>{
        this.changeView(alternate.id,this.scopes[0].id);
        this.refresh();
        this.fit();
      },"sta-back-link");
    }
    const missing = p.steps.filter(s => s.node && !this.graph.nodeEls.has(s.node));
    if (missing.length) {
      const ordered = [this.variant(), ...Object.keys(this.designs).filter(id => id !== this.variant())];
      const view = ordered.find(id => p.steps.every(step => !step.node || Object.hasOwn(this.designs[id].nodes, step.node)));
      if (view) {
        const label = this.views.find(entry => entry.id === view).label;
        const scope = this.scopes.find(entry => entry.id === this.profile.scope &&
          p.steps.every(step => !step.node || !entry.node || entry.node({id:step.node, ...this.nodes[step.node]}))) ?? this.scopes[0];
        button(host, view === this.variant() ? t("Show full") + " " + t(scope.label) : t("Open in") + " " + t(label), () => {
          this.changeView(view, scope.id);
          this.refresh();
          this.fit();
        },"menu-action");
      }
    }
    const nav = element(host,"section",null,"mc-sta-steps");
    const header = element(nav,"div",null,"mc-sta-section");
    element(header,"h3",t("Propagation"));
    button(header,t("Fit path"),()=>this.fit(),"sta-back-link");
    const pointTimes = this.pointTimes;
    const times = p.steps.map(step=>pointTimes[step.point]);
    const deltas = times.map((t,i)=>t-(i?times[i-1]:0));
    const largest = deltas.indexOf(Math.max(...deltas.filter(Number.isFinite)));
    const columns = element(nav,"div",null,"mc-sta-columns");
    for (const title of ["Landmark","Interval","Arrival"]) element(columns,"span",t(title));
    p.steps.forEach((s,i) => {
      const point = r.source_path?.[s.point];
      const row = button(nav,"",()=>{
        this.focus(i);
        $("mcTimingSource").scrollIntoView({block:"nearest"});
      },"mc-sta-step");
      row.setAttribute("aria-controls","mcTimingSource");
      row.dataset.step = i;
      row.title = point ? point.pin + " · " + point.cell : s.label;
      row.setAttribute("aria-pressed",String(this.index===i));
      element(row,"b",i===0?"Q":i===p.steps.length-1 ? (p.capture.port ? "IN" : "D") : String(i));
      const where = element(row,"span");
      element(where,"strong",this.profile.landmark?.(s,point) ?? t(s.label));
      const name = i===0?endpoint(p.launch):i===p.steps.length-1?endpoint(p.capture):s.signal ?? point?.net ?? "—";
      element(where,"small",name);
      if (s.gap) element(where,"small",t("Synthesized interval · inspect pins"));
      const delta = element(row,"em",Number.isFinite(deltas[i]) ? ns(deltas[i])+" ns" : "—");
      if(Number.isFinite(deltas[i])) delta.title = nsFine(deltas[i])+" ns since "+(i?p.steps[i-1].label:"launch clock edge");
      if (i===largest) {
        row.classList.add("largest");
        element(where,"small",t("Longest interval"),"mc-sta-longest").title = delta.title;
      }
      const time=element(row,"em",Number.isFinite(times[i]) ? ns(times[i])+" ns" : "—");
      if(Number.isFinite(times[i])) time.title=nsFine(times[i])+" ns from launch clock";
    });
    for (const note of this.profile.pathNotes?.(p) ?? []) element(nav,"p",note);
    this.renderSource(host);
    if (this.profile.sourceFirst) nav.before($("mcTimingSource"));
    const raw = element(host,"details",null,"mc-sta-raw");
    raw.open = !!rawOpen;
    element(raw,"summary",t(this.profile.evidenceLabel ?? "OpenSTA evidence")+" · "+(r.source_path?.length ?? 0)+" "+t(this.profile.pointUnit ?? "pins"));
    const scroller = element(raw,"div",null,"mc-sta-pin-list");
    const table = element(scroller,"table");
    const headerRow = table.createTHead().insertRow();
    for (const name of ["Pin / net","Cell","Δ (ns)","Arrival (ns)"]) element(headerRow,"th",t(name));
    const body = table.createTBody();
    r.source_path?.forEach((point,i) => {
      const row = body.insertRow();
      row.classList.toggle("current",i===(this.rawIndex ?? p.steps[this.index]?.point));
      const pin = row.insertCell();
      const pick = button(pin,"",()=>this.pickPin(i),"mc-sta-pin");
      element(pick,"strong",point.pin);
      if (point.net && point.net!==point.pin && point.net!=="—") element(pin,"small",point.net);
      row.insertCell().textContent = point.cell;
      const delta=Object.hasOwn(point,"increment") ? point.increment : pointTimes[i]-(i ? pointTimes[i-1] : 0);
      row.insertCell().textContent = Number.isFinite(delta) ? nsFine(delta) : "—";
      row.insertCell().textContent = Number.isFinite(pointTimes[i]) ? nsFine(pointTimes[i]) : "—";
    });
    const showPoint = () => {
      const current = body.querySelector(".current");
      if (raw.open && current) scroller.scrollTop = current.offsetTop - scroller.clientHeight / 2;
    };
    raw.ontoggle = showPoint;
    if (raw.open) showPoint();
    const source = element(host,"details",null,"mc-sta-source");
    source.open=!!sourceOpen;
    element(source,"summary",t("Report scope & inputs"));
    element(source,"p",this.profile.conditions?.(ep, scene) ?? (ep.clock + " · " + ep.period_ns + " ns"));
    element(source,"code",scene.liberty+" · "+(ep.engine ?? "OpenSTA "+ep.tools.opensta));
    const download = element(source,"a",t("Download timing report"));
    download.href = this.profile.url;
    download.download = this.profile.filename ?? "timing.json";
    button(host,this.player?.replay.isOpen()?t("Return to Replay")+" · T"+this.player.program.trace.displayCycle(this.player.k):t(this.player?"Return to Program":"Return to Structure"),()=>this.close(),"menu-action");
    $("inspector").scrollTop = oldScroll;
  }
}
