import { $, draw, addText, drawInstance } from "./workbench-dom.js?v=5e832a8284d1e9ce";
import { fieldLabel, visibleFieldGroups } from "./wire-fields.js?v=5e832a8284d1e9ce";
import { catalogGeometry } from "./symbols.js?v=5e832a8284d1e9ce";
import { buildInternalModel } from "./module-state.js?v=5e832a8284d1e9ce";
import { formatValue } from "./data.js?v=5e832a8284d1e9ce";
import { changedSample, mountCycleState } from "./workbench-state.js?v=5e832a8284d1e9ce";
import { phrase } from "./workbench-i18n.js?v=5e832a8284d1e9ce";

function sourceLink(host, source) {
  const link = addText(host, "a", source.label ?? "RTL source ↗");
  link.href = source.href;
  link.target = "_blank";
  link.rel = "noopener";
}

function connection(parent, label, sub, action) {
  const button = addText(parent, "button", label);
  button.className = "connection";
  if (sub) addText(button, "small", sub);
  button.addEventListener("click", action);
}

function fieldReader(graph, host, bundle, selected, previous) {
  const groups = visibleFieldGroups(graph, bundle);
  const reader = addText(host, "section", "");
  reader.className = "field-reader";
  reader.dataset.fieldBundle = bundle.id;
  const count = new Set(groups.flatMap(group => group.fields.map(e => e.id))).size;
  addText(reader, "h3", "RTL fields · " + count);
  if (selected) {
    const back = addText(reader, "button", "← 返回整束");
    back.onclick = () => graph.select("bundle", bundle.id);
  } else addText(reader, "p", "选择字段，在画布上追踪它的方向。");
  for (const {title, fields} of groups) {
    const section = addText(reader, "details", "");
    section.dataset.group = title;
    section.open = previous?.id === bundle.id ? previous.open.has(title)
      : groups.length === 1 || fields.some(e => e.id === selected?.id);
    const summary = addText(section, "summary", title);
    addText(summary, "span", String(fields.length));
    for (const field of fields) {
      const button = addText(section, "button", "");
      button.type = "button";
      button.dataset.field = field.id;
      button.setAttribute("aria-pressed", String(field.id === selected?.id));
      const name = addText(button, "span", fieldLabel(field));
      name.title = field.signals?.[0] ?? field.sample;
      const value = addText(button, "output", "");
      value.dataset.fieldSample = field.sample;
      button.onclick = () => {
        graph.select("link", field.id);
        const choices = $("content").querySelectorAll('.field-reader button[aria-pressed="true"]');
        const sameGroup = [...choices].find(b => b.closest("details").dataset.group === title);
        (sameGroup ?? choices[0])?.focus({preventScroll: true});
      };
    }
  }
  if (!selected && !graph.logic) {
    for (const logic of graph.model.logicGroups.values()) {
      if (!logic.routes.includes(bundle.id)) continue;
      const link = addText(reader, "button", logic.name + " ↗");
      link.className = "logic-choice";
      link.onclick = () => graph.select("logic", logic.id);
    }
  }
}

function pinList(host, title, rows, caption) {
  if (!rows?.length) return;
  const details = addText(host, "details", "");
  const count = " (" + rows.length + ")";
  const heading = addText(details, "summary", title + count);
  caption?.(heading,title,count);
  for (const row of rows) addText(details, "code", row);
}

export class WorkbenchInspector {
  constructor(session) { this.session = session; }

  syncHiddenWireControls() {
    const { graph } = this.session;
    const restore = $("restoreHiddenWires");
    restore.hidden = graph.hiddenWires.size === 0;
    restore.textContent = "Restore hidden wires (" + graph.hiddenWires.size + ")";
    const toggle = $("toggleWireHidden");
    if (!toggle) return;
    const id = toggle.dataset.wire, entry = graph.linkEls.get(id);
    const noun = id.startsWith("pair:") ? "cable" : entry ? (entry.e.members ? "bundle" : "wire") : "signal";
    const cable = entry && graph.pairWires?.byWire.get(id);
    const parent = (cable && graph.hiddenWires.has("pair:"+cable.id) && "pair:"+cable.id) ||
      entry?.family.find(key => key !== id && graph.hiddenWires.has(key));
    const hidden=graph.hiddenWires.has(id);
    const english = parent ? (parent.startsWith("pair:") ? "Show containing cable" : parent.startsWith("net:") ? "Show signal" : "Show containing bundle")
      : (hidden ? "Show " : "Hide ") + noun;
    const chinese = parent ? "显示所属连线" : hidden ? "显示此线" : "隐藏此线";
    toggle.textContent = this.session.architecture.id==="multi-cycle" || this.session.architecture.compactReader ? this.session.architecture.phrase(chinese,english) : english;
  }

  wireVisibilityButton(host, id) {
    const { graph } = this.session;
    const button = addText(host, "button", "");
    button.id = "toggleWireHidden";
    button.dataset.wire = id;
    button.onclick = () => {
      const family = graph.linkEls.get(id)?.family ?? [id];
      const cable = graph.pairWires?.byWire.get(id);
      if (cable && graph.hiddenWires.has("pair:"+cable.id)) graph.hiddenWires.delete("pair:"+cable.id);
      else if (family.some(key => graph.hiddenWires.has(key))) {
        for (const key of family) graph.hiddenWires.delete(key);
      } else graph.hiddenWires.add(id);
      graph.dataflow?.invalidate();
      graph.update();
      graph.recheckOpenFields();
      this.syncHiddenWireControls();
    };
    this.syncHiddenWireControls();
  }

  refreshLanguage() {
    const {graph}=this.session, selection=graph.selected;
    if((selection?.kind!=="node" && !(selection?.kind==="state" && graph.readerWires?.reading) && !graph.readerWires?.edges(selection)) || $("inspectorPanel").hidden) return this.renderSamples();
    const host=$("content"), scroll=$("inspector").scrollTop;
    const open=[...host.querySelectorAll("details")].map(d=>d.open);
    this.inspect(selection.kind,selection.id,false);
    [...host.querySelectorAll("details")].forEach((d,i)=>{if(open[i]) d.open=true;});
    this.renderSamples(); $("inspector").scrollTop=scroll;
  }

  inspect(kind, id, reveal=true) {
    const { graph, topology, player, timing, watch, explorer, layout, architecture } = this.session;
    if (timing?.active) { timing.inspect(kind,id); return; }
    const host = $("content");
    const oldReader = host.querySelector(".field-reader");
    const previous = oldReader && {
      id: oldReader.dataset.fieldBundle, scroll: $("inspector").scrollTop,
      open: new Set([...oldReader.querySelectorAll("details[open]")].map(d => d.dataset.group))
    };
    host.replaceChildren();
    this.cyclePanel = null;
    this.session.syncLocation();
    const floatingState = kind === "state" && graph.gating?.open;
    const showDefault = !this.defaultDismissed && architecture.defaultInspector?.(player);
    $("inspectorPanel").hidden = (graph.usingProbe || (!kind && !showDefault) || floatingState) && !watch.pinned.size;
    $("moduleList").value = kind === "node" ? graph.model.canvasId(id) : "";
    explorer?.schedule();
    $("gatingModeBtn").setAttribute("aria-pressed", String(kind === "state" && !floatingState));
    const signal = graph.linkEls.get(id)?.e;
    player?.matrix.setHighlightModules(kind === "node" ? graph.model.nodeById.get(id).rtlMembers ?? [id] : signal ? [signal.from, signal.to] : []);
    if (!kind || floatingState || (graph.usingProbe && $("inspectorPanel").hidden)) {
      this.renderSamples();
      return;
    }
    if (kind === "state") {
      if (architecture.mountStatePanel) {
        if (!player?.replay.isOpen()) this.cyclePanel = architecture.mountStatePanel(host,this.session);
      } else {
        addText(host, "h2", architecture.stateLabel ?? "State conditions");
        if (architecture.controller) this.cyclePanel = mountCycleState(host,{
          machine:architecture.controller(topology),player:()=>this.session.player,reader:graph.readerWires?.reading && graph.readerWires,
          showStateWindow:architecture.id === "multi-cycle", phrase:architecture.phrase, localize:architecture.inspectorText
        });
      }
      this.renderSamples();
      $("inspector").scrollTop = 0;
      return;
    }
    if (kind==="node" && graph.corridor?.open) {
      const bar=addText(host,"div","");
      bar.className="corridor-context";
      addText(bar,"button",phrase("查看连线","Inspect wire")).onclick=()=>graph.corridor.inspect();
      addText(bar,"button",phrase("收起通道","Collapse lanes")).onclick=()=>{
        graph.corridor.close();
        graph.select(kind,id);
      };
    }
    const { model } = graph;
    const readerEdges = graph.readerWires?.edges({kind,id});
    if (readerEdges) {
      graph.readerWires.heading(this,host,readerEdges,kind,id);
      this.renderSamples();
      $("inspector").scrollTop=0;
      return;
    }
    if (kind === "logic") {
      const group = model.logicGroups.get(id);
      addText(host, "h2", group.name);
      connection(host, model.nodeById.get(group.node).label, "返回模块", () => graph.select("node", group.node));
      addText(host, "p", group.reads);
      if (group.source) sourceLink(host, group.source);
      const peers = new Set([group.node]);
      const edges = group.routes.map(route => graph.linkEls.get(route).e);
      for (const [title, side] of [["Inputs","to"], ["Outputs","from"]]) {
        const rows = edges.filter(e => e[side] === group.node);
        if (rows.length) addText(host, "h3", title);
        for (const e of rows) {
          peers.add(e.from); peers.add(e.to);
          connection(host, group.labels?.[e.id] ?? e.label,
            model.nodeById.get(e.from).label + " → " + model.nodeById.get(e.to).label,
            () => graph.select(e.members ? "bundle" : "link", e.id));
        }
      }
      player?.matrix.setHighlightModules([...peers]);
      this.renderSamples();
      $("inspector").scrollTop = 0;
      return;
    }
    const pair = kind === "pair" && graph.pairWires?.byWire.get(id);
    if (pair) {
      addText(host,"h2",pair.label);
      addText(host,"p",pair.from.label + (pair.bidirectional ? " ↔ " : " → ") + pair.to.label);
      this.wireVisibilityButton(host,"pair:"+pair.id);
      const probe = addText(host,"button","打开信号卡");
      probe.onclick = () => { graph.select("pair",pair.id,true); graph.probes.pair(pair); };
      for (const {e} of pair.entries) {
        const endpoints = graph.pairWires.body(e.from).label + " → " + graph.pairWires.body(e.to).label;
        connection(host,e.label,endpoints,()=>graph.select(e.members ? "bundle" : "link",e.id));
      }
      this.renderSamples();
      return;
    }
    if (kind === "net") {
      const branches = model.links.filter(e => e.classNet === id);
      addText(host, "h2", id);
      const source = branches[0];
      if (source.netPath) addText(host, "code", source.netPath);
      if (source.equation) addText(host, "p", source.equation);
      this.wireVisibilityButton(host, "net:" + id);
      connection(host, model.nodeById.get(source.from).label, "发送端", () => graph.select("node", source.from));
      addText(host, "h3", "Receivers (" + branches.length + ")");
      for (const e of branches)
        connection(host, model.nodeById.get(e.end.owner).label, e.detail, () => graph.select("link", e.id));
      player?.matrix.setHighlightModules([source.from, ...branches.map(e => e.to)]);
      this.renderSamples();
      $("inspector").scrollTop = 0;
      return;
    }
    if (kind === "node") {
      const n = model.nodeById.get(id);
      const owner = model.nodeById.get(model.canvasId(id));
      const block = graph.logicBlocks?.byMember.get(id);
      const part = block?.merged ? block : null;
      const multi = architecture.id === "multi-cycle" || architecture.compactReader;
      addText(host, "h2", part?.label ?? owner.label);
      if (multi && n.description) {
        const role=addText(host,"p",architecture.phrase(n.description,n.roleEnglish));
        role.className="mc-module-role";
        role.dataset.roleZh=n.description;role.dataset.roleEn=n.roleEnglish;
      }
      // The cache diagram links its full instance.state path below the graph.
      if (!n.configuration || architecture.compactReader) {
        const kind = n.kindLabel ?? n.kind, path = n.rtlPath ? " · " + n.rtlPath : "";
        const instance = addText(host,"code",kind + path);
        architecture.caption?.(instance,kind,path);
      }
      const rtlMembers = part?.members ?? owner.rtlMembers?.filter(key=>model.nodeById.has(key)).map(key=>model.nodeById.get(key));
      if (rtlMembers) {
        const members = addText(host,"div","");
        members.className = "logic-members";
        for (const member of rtlMembers) {
          const button = addText(members,"button",member.label);
          button.setAttribute("aria-pressed",String(member.id === id));
          button.onclick = () => graph.select("node",member.id);
        }
      }
      this.cyclePanel = mountCycleState(host,{
        node:n,machine:n.stateMachine,reader:graph.readerWires?.reading && graph.readerWires,emphasize:multi,
        showStateWindow:multi || architecture.showStateWindow,player:()=>this.session.player,phrase:architecture.phrase, localize:architecture.inspectorText
      });
      const readerPreview = architecture.compactReader && (n.kind === "unit" || n.internalModel);
      if (readerPreview || n.geometry?.specimen && (!multi || n.kind==="unit")) {
        const previewHost=multi || readerPreview ? addText(host,"details","") : host;
        if(multi || readerPreview) {
          previewHost.className="mc-internal-preview";
          previewHost.open=readerPreview || !!graph.readerWires?.reading && ["u_alu","u_decode","u_regfile","u_mul","u_div","u_csr"].includes(id);
          architecture.caption(addText(previewHost,"summary",""),"Module internals");
        }
        if(n.alternateDiagram) {
          const picker=addText(previewHost,"select","");
          picker.setAttribute("aria-label",architecture.phrase("模块内部视图","Module internals"));
          picker.add(new Option(n.label,"main")); picker.add(new Option(n.alternateDiagram.label,"port"));
          picker.value=n.showAlternate ? "port" : "main";
          picker.onchange=()=>{
            n.showAlternate=picker.value==="port";
            graph.moduleState.built.delete(id);
            graph.sampledInternals(); this.renderSamples();
          };
        }
        if (readerPreview && n.stateMachine) this.cyclePanel.card.before(previewHost);
        const symbol = n.geometry?.specimen?.id;
        const geometry = symbol ? catalogGeometry(symbol, { w: 360, orientation: n.orientation }, n.symbolOptions) : {width:n.w,height:n.h};
        // Stacked TCM banks extend left and below the front face.
        const stacked = symbol === "itcm" || symbol === "dtcm";
        const padding = stacked ? 52 : 5;
        const preview = draw(previewHost, "svg", {
          class: "symbol-preview",
          role: "img",
          "aria-label": n.label,
          viewBox: `${-padding} -5 ${geometry.width + padding + 5} ${geometry.height + padding + 5}`
        });
        const artwork = draw(preview, "g", {});
        const standalone=(multi || readerPreview) && previewHost.open;
        if (standalone) artwork.classList.add("symbol-node");
        else drawInstance(artwork, geometry);
        if(multi) for(const title of artwork.querySelectorAll("title")) title.textContent=n.label;
        if (n.kind === "unit" || readerPreview) {
          if (multi || readerPreview) {
            const note = addText(previewHost, "p", architecture.phrase("当前 Trace 未采样模块内部信号。", "Internal signals are unavailable in this trace."));
            note.className = "muted";
            note.dataset.previewUnavailable = "";
            note.hidden = true;
          }
          const holder = draw(standalone ? artwork : artwork.querySelector(".module-art"), "g", {class:"module-internals"});
          if (standalone) holder.dataset.readerDiagram="";
          holder.dataset.modulePreview = id;
          if (n.registerBank) holder.dataset.regfilePreview = "";
        }
      }
      if (!multi) addText(host, "p", n.description ?? n.sub);
      for (const view of architecture.views) {
        const detail = view.detail;
        if (detail?.owner !== id) continue;
        const section = addText(host,"section","");
        section.className = "register-detail";
        addText(section,"strong",detail.field);
        addText(section,"code","—").dataset.fieldSample = detail.sample;
        if (view.id === this.session.mode) continue;
        const open = addText(section,"button",detail.action);
        open.dataset.openDetail = view.id;
        open.onclick = () => this.session.showView(view.id);
      }
      const groups = [...model.logicGroups.values()].filter(group => group.node === id);
      if (groups.length) {
        const heading=addText(host,"h3","Local logic");
        architecture.caption?.(heading,"Local logic");
        for (const group of groups) {
          const button = addText(host, "button", group.name);
          button.className = "logic-choice";
          button.onclick = () => graph.select("logic", group.id);
        }
      }
      let sourceHost=host;
      if (n.source || n.children?.some(child=>child.source)) {
        sourceHost=multi ? addText(host,"details","") : host;
        if(multi) architecture.caption(addText(sourceHost,"summary",""),"Upstream RTL source");
        if(n.source) sourceLink(sourceHost,n.source);
      }
      for (const child of n.children ?? []) {
        if (child.source) sourceLink(sourceHost, child.source);
        pinList(host, child.label + " · internal port bindings", child.pins);
      }
      if (n.classes) {
        addText(host, "h3", n.equationsTitle);
        for (const [flag, inputs] of Object.entries(n.classes))
          addText(host, "code", flag + " = " + inputs.join(" || "));
      }
      if (n.registerBank) {
        const bank = addText(host, "details", "");
        addText(bank, "summary", architecture.inspectorText?.(n.registerBank.title) ?? n.registerBank.title);
        addText(bank, "div", "").className = "abi-bank";
        addText(bank, "small", architecture.inspectorText?.(n.registerBank.note) ?? n.registerBank.note);
      }
      const reset = addText(host, "button", architecture.phrase?.("复位此模块","Reset module layout") ?? "复位此模块");
      reset.id = "resetNode";
      reset.setAttribute("data-authoring-only","");
      reset.disabled = !layout.edits.current[owner.id];
      reset.onclick = () => {
        const next = { ...layout.edits.current };
        delete next[owner.id];
        layout.recordLayout(next, owner.label + " 已复位");
      };
      const wholeUnit = owner === n && !!owner.rtlMembers;
      const overviewBody = graph.pairWires?.body(id);
      const shell = graph.logicBlocks?.byMember.get(id);
      const links = [...model.bundles, ...model.links.filter((e) => !e.bundle)].filter(e =>
        shell?.owner === id && graph.pairWires ? id === e.from || id === e.to ||
          (shell === graph.pairWires.body(e.from)) !== (shell === graph.pairWires.body(e.to)) :
        wholeUnit ? !e.internal && (id === e.start.owner || id === e.end.owner) : id === e.from || id === e.to);
      if (n.fanoutSource && model.fanoutBundles.some(key => graph.linkEls.has(key))) {
        const button = addText(host, "button", graph.fanoutOpen ? (architecture.phrase?.("收起操作数主干","Collapse operand trunks") ?? "收起操作数主干") : (architecture.phrase?.("展开操作数主干","Expand operand trunks") ?? "展开操作数主干"));
        button.dataset.operandToggle = "";
        button.onclick = () => {
          graph.setBundleOpen(model.fanoutBundles.find(key => graph.linkEls.has(key)), !graph.fanoutOpen);
          graph.select("node", id);
        };
      }
      const outputs = new Set(links.filter(e => e.from === id && e.classNet).map(e => e.classNet));
      if (outputs.size) {
        addText(host, "h3", "Output signals (" + outputs.size + ")");
        if (model.controlBus?.source === id) {
          const button = addText(host,"button",graph.splitControlBus ? "Bundle class signals" : "Split class signals");
          button.dataset.classToggle = "";
          button.setAttribute("aria-pressed",String(graph.splitControlBus));
          button.onclick = () => {
            graph.splitControlBus = !graph.splitControlBus;
            graph.select("node",id);
          };
        }
        for (const net of outputs) {
          const receivers = new Set(links.filter(e => e.classNet === net).map(e => model.nodeById.get(e.end.owner).label));
          connection(host, net, [...receivers].join(" · "), () => graph.select("net", net));
        }
      }
      const seen = new Set();
      const connections = links.filter(e => {
        if (outputs.has(e.classNet)) return false;
        const pair = graph.pairWires?.byWire.get(e.id);
        if (!pair || (owner !== n && !shell)) return true;
        if (seen.has(pair)) return false;
        seen.add(pair);
        return true;
      });
      const count = " (" + connections.length + ")";
      const pathsHost=multi ? addText(host,"details","") : host;
      if(multi) pathsHost.className="mc-connected-paths";
      const pathsTitle = addText(pathsHost, multi ? "summary" : "h3", "相连路径" + count);
      architecture.caption?.(pathsTitle,"Connected paths",count);
      for (const e of connections) {
        const pair = graph.pairWires?.byWire.get(e.id);
        if (pair && seen.has(pair)) {
          const outgoing = pair.from === overviewBody;
          const peer = outgoing ? pair.to : pair.from;
          connection(pathsHost,(pair.bidirectional ? "↔ " : outgoing ? "→ " : "← ")+peer.label,
            pair.label,()=>graph.select("pair",pair.id));
          continue;
        }
        const outgoing = wholeUnit ? e.start.owner === id : e.from === id;
        const arrow = e.bidirectional ? "↔" : outgoing ? "→" : "←";
        const other = outgoing ? e.to : e.from;
        const peer = model.nodeById.get(wholeUnit ? model.canvasId(other) : other);
        connection(pathsHost, arrow + " " + peer.label, e.label, () => graph.select(e.members ? "bundle" : "link", e.id));
      }
      if (n.showPortConsumers) {
        const outputs = topology.pins[id].filter(([, dir]) => dir === "out");
        const sinks = new Map();
        for (const edge of model.links.filter(e => e.from === id)) {
          for (const path of this.session.pins(edge)) {
            if (!sinks.has(path)) sinks.set(path, new Set());
            sinks.get(path).add(model.nodeById.get(edge.to).label);
          }
        }
        const ports=multi ? addText(host,"details","") : host;
        if(multi) architecture.caption(addText(ports,"summary",""),"Instance port bindings"," ("+topology.pins[id].length+")");
        pinList(ports, "Input ports", topology.pins[id].filter(([,dir]) => dir === "in").map(([pin,,net]) => pin + " ← " + net),architecture.caption);
        pinList(ports, "Output ports", outputs.map(([pin,,net]) => {
          const uses = sinks.get(n.bindingPrefix + net);
          return pin + " → " + net + " · " + (uses ? [...uses].join(", ") : architecture.phrase?.("当前视图无接收端","No receiver in this view") ?? "当前视图无接收端");
        }),architecture.caption);
      } else {
        const pins = (n.portBindings ?? topology.pins?.[id])?.map(([pin, dir, expr]) => pin + (dir === "in" ? " ← " : " → ") + expr);
        pinList(host, multi ? "Instance port bindings" : "实例端口绑定", pins, architecture.caption);
        pinList(host, multi ? "RTL connection audit" : "RTL 连接核对", n.dependencies, architecture.caption);
      }
    } else {
      const { e, g } = graph.linkEls.get(id);
      addText(host, "h2", graph.logic?.labels?.[id] ?? e.label);
      if (graph.logic) {
        const group = graph.logic;
        const back = addText(host, "button", "← " + group.name);
        back.onclick = () => graph.select("logic", group.id);
      }
      addText(host, "code", architecture.layers[e.layer] + (e.bidirectional ? " · 双向接口" : ""));
      if (e.detail) addText(host, "p", graph.logic?.labels?.[id] ? graph.logic.reads : e.detail);
      if (e.internal) {
        const owner = model.nodeById.get(model.canvasId(e.from));
        addText(host,"h3",owner.label + " · Internal RTL");
        for (const member of [e.from,e.to])
          connection(host,model.nodeById.get(member).label,member === e.from ? "发送端" : "接收端",()=>graph.select("node",member));
        this.renderSamples();
        return;
      }
      const bundle = e.members ? e : graph.linkEls.get(e.bundle)?.e;
      const inReader = bundle && graph.fieldPanels.has(bundle.id);
      const producer = model.nodeById.get(e.from);
      if (producer.showPortConsumers && !(inReader && e.members)) {
        const sources = new Set(this.session.pins(e, graph.logic));
        const pins = topology.pins[producer.id].filter(([,dir,net]) => dir === "out" && sources.has(producer.bindingPrefix + net));
        pinList(host, producer.label + " output bindings", pins.map(([pin,,net]) => producer.id + "." + pin + " → " + producer.bindingLabel + net));
      }
      this.wireVisibilityButton(host, id);
      const probe = addText(host, "button", architecture.phrase?.("打开信号卡","Open signal card") ?? "打开信号卡");
      probe.onclick = () => { graph.select(kind, id, true); graph.probes.wire(e); };
      if (inReader) fieldReader(graph, host, bundle, e === bundle ? null : e, previous);
      else if (bundle) {
        const expanded = graph.expanded.has(bundle.id);
        const toggle = addText(host, "button", expanded ? "收起线束" : "展开线束");
        toggle.setAttribute("aria-expanded", String(expanded));
        toggle.onclick = () => graph.toggleBundle(bundle.id);
        if (e.members) {
          for (const member of e.members) {
            const field = graph.linkEls.get(member).e;
            if (graph.logic?.pins?.[id] && !graph.logic.pins[id].includes(field.label)) continue;
            connection(host, field.label, field.detail, () => {
              graph.setBundleOpen(e.id, true);
              graph.select(field.members ? "bundle" : "link", member);
            });
          }
        }
      }
      for (const [index, end] of [e.from, e.to].entries()) {
        const node = model.nodeById.get(end);
        const role = e.bidirectional ? "接口端 " + (index + 1) : index ? "接收端" : "发送端";
        const owner = model.nodeById.get(model.canvasId(end));
        connection(host, owner.label, owner === node ? role : role + " · " + node.label, () => graph.select("node", end));
      }
      if (!inReader || !e.members) pinList(host, "RTL 端口连接", e.signals);
      if (g.classList.contains("blocked")) addText(host, "p", "端口周围空间不足，拖开相邻模块可重新布线。");
    }
    this.renderSamples();
    $("inspector").scrollTop = previous && host.querySelector(".field-reader")?.dataset.fieldBundle === previous.id ? previous.scroll : 0;
    if (reveal && kind === "node" && !graph.usingProbe && !graph.corridor?.open) graph.reveal(id);
  }

  renderSamples() {
    const { graph, player, timing, watch, architecture } = this.session;
    if (timing?.active) return;
    const p = player?.program,
      sel = graph?.selected,
      host = $("content");
    graph?.probes?.sync(p, player?.k);
    if (this.cyclePanel?.card.isConnected && !$("inspectorPanel").hidden)
      this.cyclePanel.update(p,player?.k);
    if (!host || $("inspectorPanel").hidden || (!sel && !watch.pinned.size && !host.hasChildNodes())) return;
    const preview = host.querySelector("[data-module-preview]");
    const previewSection = preview?.closest(".mc-internal-preview");
    const id = preview?.dataset.modulePreview;
    const diagram = graph.model.nodeById.get(id)?.inspectorDiagram;
    const state = preview && (diagram && p ? diagram(p.trace,player.k) : buildInternalModel(graph.model,p?.trace,id,player?.k));
    if (previewSection) {
      preview.ownerSVGElement.toggleAttribute("hidden", !state);
      previewSection.querySelector("[data-preview-unavailable]").hidden = !!state;
    }
    if (!p) return;
    architecture.renderOperandProvenance?.(host,this.session,sel);
    let block = host.querySelector(":scope > .sample-block");
    if (!block) {
      block = document.createElement("section");
      block.className = "sample-block";
      host.append(block);
    }
    const openZeros=!!block.querySelector(".mc-zero-fields[open]");
    block.replaceChildren();
    const k = player.k, stamp = "T"+p.trace.displayCycle(k);
    host.querySelector("[data-soc-link]")?.updateSocLink?.(p.trace,k);
    for (const value of host.querySelectorAll("[data-field-sample]")) {
      const row = p.values([value.dataset.fieldSample], k)[0];
      value.textContent = row?.[1] ?? "—";
      value.title = row ? value.dataset.fieldSample + " · " + stamp : "当前 Trace 未采样该信号";
    }
    if (preview) {
      preview.closest(".symbol-node").classList.toggle("has-internals", !!state);
      if (state) {
        graph.moduleState.paint(preview,state,graph.model.nodeById.get(id).orientation);
        if (!(graph.corridor?.open && player.scrubbing) && preview.hasAttribute("data-reader-diagram") && preview.closest("details").open) {
          const box=preview.getBBox();
          if (box.width && box.height) preview.ownerSVGElement.setAttribute("viewBox",
            [box.x-5,box.y-5,box.width+10,box.height+10].join(" "));
        }
      } else preview.replaceChildren();
    }
    watch.reader=graph.readerWires?.reading && graph.readerWires;
    watch.trace = p.trace;
    watch.cycle = k;
    const array = host.querySelector(".abi-bank");
    if (array) {
      const bank = graph.model.nodeById.get(sel.id).registerBank;
      array.innerHTML = watch.arrayGrid(bank.path, bank, { pinnable: true });
    }
    host.querySelector(".watch")?.remove();
    host.insertAdjacentHTML("afterbegin", watch.renderWatch());
    const readerEdges = graph.readerWires?.edges(sel);
    if (!sel || (sel.kind === "state" && (graph.gating?.open || architecture.mountStatePanel)) || (!readerEdges && graph.fieldPanels.has(sel.id) && host.querySelector(".field-reader"))) {
      block.remove();
      watch.bindWatch(
        host,
        () => this.inspect(sel?.kind, sel?.id),
        (k) => {
          player.stop();
          player.seek(k);
        }
      );
      return;
    }
    const frame = p.frames[k];
    const owners = sel.kind === "node" ? frame.instructions.filter(id =>
      p.actionsFor(id, k).some(action => action.module === sel.id || graph.model.canvasId(action.module) === sel.id)) : [];
    for (const id of player.replay.isOpen() ? [] : owners) {
      const label = "Show "+stamp+" in Timeline";
      const jump = addText(block,"button",(architecture.phrase?.("在时间轴定位 "+stamp,label) ?? label) + (owners.length > 1 ? " · #" + id : ""));
      jump.className = "action-jump";
      jump.onclick = () => {
        player.showTimeline();
        player.pickAction(id, k);
      };
    }
    const bindSamples = ()=>watch.bindWatch(host,()=>this.renderSamples(),t=>{ player.stop(); player.seek(t); });
    if(readerEdges) {
      graph.readerWires.samples(block,readerEdges,this.session,openZeros);
      bindSamples();
      return;
    }
    let sampleHost = block;
    const multi = architecture.id === "multi-cycle" || architecture.compactReader;
    if (multi && sel.kind === "node") {
      let raw = host.querySelector(".raw-module-samples");
      if (!raw) {
        raw = addText(host,"details","");
        raw.className = "raw-module-samples";
        const anchor=architecture.compactReader && this.cyclePanel?.card.dataset.machineScope
          ? this.cyclePanel.card : host.querySelector(".mc-provenance") ?? host.querySelector(".mc-internal-preview") ?? this.cyclePanel?.card;
        anchor?.after(raw);
        addText(raw,"summary","");
        addText(raw,"div","").className = "sample-block raw-table";
        raw.ontoggle = ()=>{ if (raw.isConnected) this.renderSamples(); };
      }
      const keys = this.session.architecture.samplePins(sel,this.session);
      const count=keys.filter(path=>p.trace.has(path)).length;
      raw.querySelector("summary").textContent = this.session.architecture.phrase("RTL 采样明细","RTL sample details")+" ("+count+") · "+stamp;
      sampleHost = raw.querySelector(".raw-table");
      sampleHost.replaceChildren();
      if (!raw.open) {
        bindSamples();
        return;
      }
    } else addText(block, "h3", (multi ? (document.documentElement.lang === "en" ? "RTL sample details" : "RTL 采样明细") : "RTL samples") + " · " + stamp);
    const pair = sel.kind === "pair" && graph.pairWires?.byWire.get(sel.id);
    const keys = pair ? [...new Set(pair.entries.flatMap(({e})=>this.session.pins(e,graph.logic)))]
      : architecture.samplePins?.(sel, this.session) ?? (sel.kind === "node"
      ? graph.model.nodeById.get(sel.id)?.pins ?? []
      : graph.linkEls.has(sel.id) ? this.session.pins(graph.linkEls.get(sel.id).e, graph.logic) : []);
    const rows = p.values(keys,k);
    if (sel.kind === "state" && architecture.renderState) {
      architecture.renderState(block, this.session);
    } else if (sel.kind === "state" && !architecture.controller) {
      addText(block, "p", p.frames[k].name + " → " + (p.frames[k + 1]?.name ?? "end of capture"));
      addText(block, "p", p.transitionReason(k));
    }
    if (!rows.length) {
      if (!(sel.kind === "state" && architecture.renderState)) addText(sampleHost, "p", architecture.phrase?.("当前 Trace 未采样该路径。","This trace has no sample for this path.") ?? "当前 Trace 未采样该路径。");
      bindSamples();
      return;
    }
    const table = addText(sampleHost, "table", ""),
      head = table.createTHead().insertRow();
    const compare = multi && sel.kind === "node";
    for (const label of (compare ? ["Signal","Width",k ? "T"+p.trace.displayCycle(k-1) : "—",stamp] : ["Signal","Width","Value"]))
      addText(head,"th",multi ? ({Signal:architecture.phrase("信号","Signal"),Width:architecture.phrase("位宽","Width"),Value:architecture.phrase("值","Value")})[label] ?? label : label);
    const body = table.createTBody();
    const changes = multi ? new Set(rows.filter(([path])=>changedSample(p.trace,path,k)).map(([path])=>path)) : null;
    if (compare && k>0) {
      const comparable=rows.filter(([path])=>[k-1,k].every(i=>/^[0-9a-f]+$/i.test(p.trace.value(path,i) ?? ""))).length;
      table.createCaption().textContent=architecture.phrase("已知变化信号 ","Known changes in detailed rows ")+changes.size+" / "+comparable;
    }
    if (changes?.size) rows.sort(([a],[b])=>Number(changes.has(b))-Number(changes.has(a)));
    for (const [path] of rows) {
      const row = body.insertRow(),
        pin = path.split(".").at(-1),
        width = p.trace.width(path);
      const name = addText(row, "td", pin);
      name.className = "name";
      name.title = path;
      if (changes?.has(path)) row.dataset.changed = "";
      addText(row, "td", width).className = "w";
      if (compare) {
        const previous=watch.reader ? watch.reader.value(p.trace,path,k-1) : watch.reading(k ? p.trace.value(path,k-1) : null,width);
        addText(row,"td",previous.text).title=previous.title;
      }
      row.insertAdjacentHTML("beforeend", watch.valueCell(path,width,pin,compare));
    }
    bindSamples();
  }
}
