import { $, draw, addText, drawInstance } from "./workbench-dom.js";
import { fieldLabel, visibleFieldGroups } from "./wire-fields.js";
import { catalogGeometry } from "./symbols.js";
import { buildInternalModel } from "./module-state.js";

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

function pinList(host, title, rows) {
  if (!rows?.length) return;
  const details = addText(host, "details", "");
  addText(details, "summary", title + " (" + rows.length + ")");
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
    const noun = entry ? (entry.e.members ? "bundle" : "wire") : "signal";
    const parent = entry?.family.find(key => key !== id && graph.hiddenWires.has(key));
    toggle.textContent = parent ? (parent.startsWith("net:") ? "Show signal" : "Show containing bundle")
      : (graph.hiddenWires.has(id) ? "Show " : "Hide ") + noun;
  }

  wireVisibilityButton(host, id) {
    const { graph } = this.session;
    const button = addText(host, "button", "");
    button.id = "toggleWireHidden";
    button.dataset.wire = id;
    button.onclick = () => {
      const family = graph.linkEls.get(id)?.family ?? [id];
      if (family.some(key => graph.hiddenWires.has(key))) {
        for (const key of family) graph.hiddenWires.delete(key);
      } else graph.hiddenWires.add(id);
      graph.dataflow?.invalidate();
      graph.update();
      graph.recheckOpenFields();
      this.syncHiddenWireControls();
    };
    this.syncHiddenWireControls();
  }

  inspect(kind, id) {
    const { graph, topology, player, timing, watch, explorer, layout, architecture } = this.session;
    if (timing?.active) { timing.inspect(kind,id); return; }
    const host = $("content");
    const oldReader = host.querySelector(".field-reader");
    const previous = oldReader && {
      id: oldReader.dataset.fieldBundle, scroll: $("inspector").scrollTop,
      open: new Set([...oldReader.querySelectorAll("details[open]")].map(d => d.dataset.group))
    };
    host.replaceChildren();
    this.session.syncLocation();
    $("inspectorPanel").hidden = (graph.usingProbe || !kind) && !watch.pinned.size;
    $("moduleList").value = kind === "node" ? id : "";
    explorer?.schedule();
    $("gatingModeBtn").setAttribute("aria-pressed", String(kind === "state"));
    const signal = graph.linkEls.get(id)?.e;
    player?.matrix.setHighlightModules(kind === "node" ? [id] : signal ? [signal.from, signal.to] : []);
    if (!kind || (graph.usingProbe && $("inspectorPanel").hidden)) {
      this.renderSamples();
      return;
    }
    if (kind === "state") {
      addText(host, "h2", "State conditions");
      this.renderSamples();
      return;
    }
    const { model } = graph;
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
        connection(host, model.nodeById.get(e.to).label, e.detail, () => graph.select("link", e.id));
      player?.matrix.setHighlightModules([source.from, ...branches.map(e => e.to)]);
      this.renderSamples();
      $("inspector").scrollTop = 0;
      return;
    }
    if (kind === "node") {
      const n = model.nodeById.get(id);
      addText(host, "h2", n.label);
      addText(
        host,
        "code",
        [n.kindLabel ?? n.kind, n.rtlPath].filter(Boolean).join(" · ")
      );
      if (n.geometry?.specimen) {
        const symbol = n.geometry.specimen.id;
        const geometry = catalogGeometry(symbol, { w: 360, orientation: n.orientation }, n.symbolOptions);
        // Stacked TCM banks extend left and below the front face.
        const stacked = symbol === "itcm" || symbol === "dtcm";
        const padding = stacked ? 52 : 5;
        const preview = draw(host, "svg", {
          class: "symbol-preview",
          role: "img",
          "aria-label": n.label,
          viewBox: `${-padding} -5 ${geometry.width + padding + 5} ${geometry.height + padding + 5}`
        });
        const artwork = draw(preview, "g", {});
        drawInstance(artwork, geometry);
        if (n.kind === "unit") {
          const holder = draw(artwork.querySelector(".module-art"), "g", {class:"module-internals"});
          holder.dataset.modulePreview = id;
          if (n.registerBank) holder.dataset.regfilePreview = "";
        }
      }
      addText(host, "p", n.description ?? n.sub);
      const groups = [...model.logicGroups.values()].filter(group => group.node === id);
      if (groups.length) {
        addText(host, "h3", "Local logic");
        for (const group of groups) {
          const button = addText(host, "button", group.name);
          button.className = "logic-choice";
          button.onclick = () => graph.select("logic", group.id);
        }
      }
      if (n.source) sourceLink(host, n.source);
      if (n.classes) {
        addText(host, "h3", n.equationsTitle);
        for (const [flag, inputs] of Object.entries(n.classes))
          addText(host, "code", flag + " = " + inputs.join(" || "));
      }
      if (n.registerBank) {
        const bank = addText(host, "details", "");
        addText(bank, "summary", n.registerBank.title);
        addText(bank, "div", "").className = "abi-bank";
        addText(bank, "small", n.registerBank.note);
      }
      const reset = addText(host, "button", "复位此模块");
      reset.id = "resetNode";
      reset.disabled = !layout.edits.current[id];
      reset.onclick = () => {
        const next = { ...layout.edits.current };
        delete next[id];
        layout.recordLayout(next, n.label + " 已复位");
      };
      const links = [...model.bundles, ...model.links.filter((e) => !e.bundle)].filter(
        (e) => id === e.from || id === e.to
      );
      if (n.fanoutSource && model.fanoutBundles.some(key => graph.linkEls.has(key))) {
        const button = addText(host, "button", graph.fanoutOpen ? "收起操作数主干" : "展开操作数主干");
        button.dataset.operandToggle = "";
        button.onclick = () => {
          graph.setBundleOpen(model.fanoutBundles.find(key => graph.linkEls.has(key)), !graph.fanoutOpen);
          graph.select("node", id);
        };
      }
      const outputs = new Set(links.filter(e => e.from === id && e.classNet).map(e => e.classNet));
      if (outputs.size) {
        addText(host, "h3", "Output signals (" + outputs.size + ")");
        for (const net of outputs) {
          const receivers = links.filter(e => e.classNet === net).map(e => model.nodeById.get(e.to).label);
          connection(host, net, receivers.join(" · "), () => graph.select("net", net));
        }
      }
      const connections = links.filter(e => !outputs.has(e.classNet));
      addText(host, "h3", "相连路径 (" + connections.length + ")");
      for (const e of connections) {
        const outgoing = e.from === id;
        const arrow = e.bidirectional ? "↔" : outgoing ? "→" : "←";
        const peer = model.nodeById.get(outgoing ? e.to : e.from);
        connection(host, arrow + " " + peer.label, e.label, () => graph.select(e.members ? "bundle" : "link", e.id));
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
        pinList(host, "Input ports", topology.pins[id].filter(([,dir]) => dir === "in").map(([pin,,net]) => pin + " ← " + net));
        pinList(host, "Output ports", outputs.map(([pin,,net]) => {
          const uses = sinks.get(n.bindingPrefix + net);
          return pin + " → " + net + " · " + (uses ? [...uses].join(", ") : "当前视图无接收端");
        }));
      } else {
        const pins = topology.pins?.[id]?.map(([pin, dir, expr]) => pin + (dir === "in" ? " ← " : " → ") + expr);
        pinList(host, "实例端口绑定", pins);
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
      const bundle = e.members ? e : graph.linkEls.get(e.bundle)?.e;
      const inReader = bundle && graph.fieldPanels.has(bundle.id);
      const producer = model.nodeById.get(e.from);
      if (producer.showPortConsumers && !(inReader && e.members)) {
        const sources = new Set(this.session.pins(e, graph.logic));
        const pins = topology.pins[producer.id].filter(([,dir,net]) => dir === "out" && sources.has(producer.bindingPrefix + net));
        pinList(host, producer.label + " output bindings", pins.map(([pin,,net]) => producer.id + "." + pin + " → " + producer.bindingLabel + net));
      }
      this.wireVisibilityButton(host, id);
      const probe = addText(host, "button", "打开信号卡");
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
        connection(host, node.label, role, () => graph.select("node", end));
      }
      if (!inReader || !e.members) pinList(host, "RTL 端口连接", e.signals);
      if (g.classList.contains("blocked")) addText(host, "p", "端口周围空间不足，拖开相邻模块可重新布线。");
    }
    this.renderSamples();
    $("inspector").scrollTop = previous && host.querySelector(".field-reader")?.dataset.fieldBundle === previous.id ? previous.scroll : 0;
    if (kind === "node" && !graph.usingProbe) graph.reveal(id);
  }

  renderSamples() {
    const { graph, player, timing, watch, architecture } = this.session;
    if (timing?.active) return;
    const p = player?.program,
      sel = graph?.selected,
      host = $("content");
    graph?.probes?.sync(p, player?.k);
    if (!p || !host || $("inspectorPanel").hidden) return;
    let block = host.querySelector(".sample-block");
    if (!block) {
      block = document.createElement("section");
      block.className = "sample-block";
      host.append(block);
    }
    block.replaceChildren();
    const k = player.k;
    for (const value of host.querySelectorAll("[data-field-sample]")) {
      const row = p.values([value.dataset.fieldSample], k)[0];
      value.textContent = row?.[1] ?? "—";
      value.title = row ? value.dataset.fieldSample + " · T" + k : "此轨迹没有采样该字段";
    }
    const preview = host.querySelector("[data-module-preview]");
    if (preview) {
      const id = preview.dataset.modulePreview;
      const state = buildInternalModel(graph.model, p.trace, id, k);
      preview.closest(".symbol-node").classList.toggle("has-internals", !!state);
      if (state) graph.moduleState.paint(preview, state, graph.model.nodeById.get(id).orientation);
      else preview.replaceChildren();
    }
    watch.trace = p.trace;
    watch.cycle = k;
    const array = host.querySelector(".abi-bank");
    if (array) {
      const bank = graph.model.nodeById.get(sel.id).registerBank;
      array.innerHTML = watch.arrayGrid(bank.path, bank, { pinnable: true });
    }
    host.querySelector(".watch")?.remove();
    host.insertAdjacentHTML("afterbegin", watch.renderWatch());
    if (!sel || (graph.fieldPanels.has(sel.id) && host.querySelector(".field-reader"))) {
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
    const keys = architecture.samplePins?.(sel, this.session) ?? (sel.kind === "node"
      ? graph.model.nodeById.get(sel.id)?.pins ?? []
      : graph.linkEls.has(sel.id) ? this.session.pins(graph.linkEls.get(sel.id).e, graph.logic) : []);
    const rows = p.values(keys, k);
    const frame = p.frames[k];
    const owners = sel.kind === "node" ? frame.instructions.filter(id =>
      p.actionsFor(id, k).some(action => action.module === sel.id)) : [];
    for (const id of player.replay.isOpen() ? [] : owners) {
      const jump = addText(block, "button", "Show T" + k + " in Timeline" + (owners.length > 1 ? " · #" + id : ""));
      jump.className = "action-jump";
      jump.onclick = () => {
        player.showTimeline();
        player.pickAction(id, k);
      };
    }
    addText(block, "h3", "RTL samples · T" + k);
    if (sel.kind === "state") {
      addText(block, "p", p.frames[k].name + " → " + (p.frames[k + 1]?.name ?? "end of capture"));
      addText(block, "p", p.transitionReason(k));
    }
    if (!rows.length) {
      addText(block, "p", "此轨迹没有采样该路径。");
      watch.bindWatch(host, () => this.renderSamples(), (k) => {
        player.stop();
        player.seek(k);
      });
      return;
    }
    const table = addText(block, "table", ""),
      head = table.createTHead().insertRow();
    for (const label of ["Signal", "Width", "Value"]) addText(head, "th", label);
    const body = table.createTBody();
    for (const [path] of rows) {
      const row = body.insertRow(),
        pin = path.split(".").at(-1),
        width = p.trace.width(path);
      const name = addText(row, "td", pin);
      name.className = "name";
      name.title = path;
      addText(row, "td", width).className = "w";
      row.insertAdjacentHTML("beforeend", watch.valueCell(path, width, pin));
    }
    watch.bindWatch(host, () => this.renderSamples(), (k) => {
      player.stop();
      player.seek(k);
    });
  }
}
