import { $ } from "./workbench-dom.js";
import { WiringEditor } from "./wiring-editor.js";
import { validateWiring } from "./wiring-model.js";

// Untouched nodes follow the reference. Edited nodes retain the coordinate
// origin used by exported layouts and by the browser's undo history.
function positions(model, offsets) {
  return Object.fromEntries(
    model.nodes.map((n) => {
      const p = offsets[n.id];
      const [x, y] = n.offsetOrigin ?? [n.x, n.y];
      return [n.id, p ? { x: x + p.x, y: y + p.y } : { x: n.x, y: n.y }];
    })
  );
}

function readHistory(model, view, storageKey, migrate) {
  const state = { past: [], current: {}, future: [], wiringVersion: 3 };
  let wiringVersion = 1;
  function offsets(saved, legacy = false) {
    saved = migrate(saved, model, view, wiringVersion);
    const result = {};
    for (const n of model.nodes) {
      const p = saved?.[n.id];
      if (!Number.isFinite(p?.x) || !Number.isFinite(p?.y)) continue;
      const [x, y] = legacy ? (n.v1Origin ?? [n.x, n.y]) : [0, 0];
      const [ox, oy] = n.offsetOrigin ?? [n.x, n.y];
      if (legacy && p.x === x && p.y === y) continue;
      const dx = p.x - x, dy = p.y - y;
      if (ox + dx !== n.x || oy + dy !== n.y) result[n.id] = { x: dx, y: dy };
    }
    if (saved?.wiring && !legacy) result.wiring = validateWiring(saved.wiring);
    return result;
  }
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey(2)));
    if (saved) {
      wiringVersion = saved.wiringVersion ?? 1;
      state.current = offsets(saved.current);
      if (saved.previous) state.previous = offsets(saved.previous);
      state.past = saved.past.slice(-60).map((p) => offsets(p));
      state.future = saved.future.slice(-60).map((p) => offsets(p));
      for (const stack of [state.past, state.future]) {
        for (let i=stack.length-1;i>=0;i--)
          if (JSON.stringify(stack[i])===JSON.stringify(stack[i+1] ?? state.current)) stack.splice(i,1);
      }
    } else {
      state.current = offsets(JSON.parse(localStorage.getItem(storageKey(1))), true);
      // v1 kept the final positions only. A single moved node can return
      // directly to reference. Multiple edits can be recovered per node.
      if (Object.keys(state.current).length === 1) state.past.push({});
    }
  } catch {
    /* The editor is usable in memory if storage is unavailable. */
  }
  return state;
}

class LayoutWiringEditor extends WiringEditor {
  select(key) {
    const field = this.graph.focusedField;
    super.select(key);
    if (field) {
      const entry = this.graph.linkEls.get(key.slice(key.indexOf(":") + 1));
      if (entry) this.graph.select(entry.e.members ? "bundle" : "link", entry.e.id);
    }
  }
  undo(redo = false) {
    this.graph.cb.session.layout.stepHistory(redo);
  }
  expand() {
    const id = this.graph.editRoutes.get(this.selection)?.link;
    if (!this.graph.linkEls.get(id)?.e?.members) return;
    this.clearSelection();
    this.graph.toggleBundle(id);
  }
  render() {
    super.render();
    this.controls.undo.disabled = !this.graph.cb.session.layout.edits.past.length;
    this.controls.redo.disabled = !this.graph.cb.session.layout.edits.future.length;
    const e = this.graph.linkEls.get(this.graph.editRoutes.get(this.selection)?.link)?.e;
    this.controls.expand.disabled = !this.enabled || !e?.members;
  }
}

export class WorkbenchLayout {
  constructor(session) {
    this.session = session;
    this.histories = new Map();
    this.migrate = session.architecture.migrateLayout ?? (saved => saved);
  }

  storageKey(version) {
    const { architecture, topology } = this.session;
    return `vis-flow:${architecture.id}:${topology.revision}:${this.view}:layout-v${version}`;
  }

  open(view, fullModel, visibleModel) {
    this.view = view;
    this.model = fullModel;
    if (!this.histories.has(view)) {
      this.histories.set(view, readHistory(fullModel, view, version => this.storageKey(version), this.migrate));
    }
    this.edits = this.histories.get(view);
    const layout = positions(visibleModel, this.edits.current);
    layout.wiring = structuredClone(this.edits.current.wiring);
    return layout;
  }

  updateHistoryControls() {
    $("restoreLayoutBtn").disabled = !this.edits.previous;
    $("undo").disabled = !this.edits.past.length;
    $("redo").disabled = !this.edits.future.length;
    const reset = $("resetNode");
    if (reset) reset.disabled = !this.edits.current[this.session.graph.selected?.id];
  }

  applyEdit(message) {
    this.session.graph.layout = positions(this.session.graph.model, this.edits.current);
    this.session.graph.layout.wiring = structuredClone(this.edits.current.wiring);
    this.session.graph.relayout();
    this.session.graph.update();
    this.session.graph.recheckOpenFields();
    this.updateHistoryControls();
    try {
      localStorage.setItem(this.storageKey(2), JSON.stringify(this.edits));
      const blocked = this.session.graph.gEdges.querySelectorAll(".blocked:not(.bundle-spine)").length;
      $("status").value = blocked ? `${message} · ${blocked} 条连线的端口受阻，可移开模块或撤销` : message;
    } catch {
      $("status").value = "浏览器存储不可用，布局仅在当前页面生效";
    }
  }

  recordLayout(next, message) {
    if (JSON.stringify(next) === JSON.stringify(this.edits.current)) return;
    this.edits.past.push(this.edits.current);
    if (this.edits.past.length > 60) this.edits.past.shift();
    this.edits.future = [];
    this.edits.current = next;
    this.applyEdit(message);
  }

  saveDrag() {
    const next = { ...this.edits.current };
    if (this.session.graph.layout.wiring) next.wiring = structuredClone(this.session.graph.layout.wiring);
    else delete next.wiring;
    for (const n of this.session.graph.model.nodes) {
      const p = this.session.graph.layout[n.id];
      const [x, y] = n.offsetOrigin ?? [n.x, n.y];
      if (p.x !== n.x || p.y !== n.y) next[n.id] = { x: p.x - x, y: p.y - y };
      else delete next[n.id];
    }
    this.recordLayout(next, "布局已保存到此浏览器");
  }

  stepHistory(redo) {
    const source = redo ? this.edits.future : this.edits.past;
    if (!source.length) return;
    (redo ? this.edits.past : this.edits.future).push(this.edits.current);
    this.edits.current = source.pop();
    this.applyEdit(redo ? "已重做布局修改" : "已撤销布局修改");
  }

  bindEditing() {
    const { graph, architecture, topology } = this.session;
    const change = () => {
      graph.authoring = $("edit").checked || $("editWiringToggle").checked;
      document.body.dataset.edit = String(graph.authoring);
      this.editor.setEnabled($("editWiringToggle").checked);
    };
    for (const id of ["edit", "editWiringToggle"]) $(id).onchange = change;
    this.editor = new LayoutWiringEditor(graph, {
      bar: $("wiringToolbar"),
      help: document.querySelector(".wiring-help"),
      notice: $("status"),
      undo: $("undoWiringBtn"),
      redo: $("redoWiringBtn"),
      expand: $("expandEditRouteBtn"),
      bend: $("addWireBendBtn"),
      straighten: $("straightenWireBtn"),
      straightenAll: $("straightenAllWireBtn")
    });
    for (const [id, redo] of [
      ["undo", false],
      ["redo", true]
    ])
      $(id).onclick = () => this.stepHistory(redo);
    $("restoreLayoutBtn").onclick = () => {
      if (this.edits.previous) {
        const saved = this.edits.previous;
        this.edits.previous = this.edits.current;
        this.recordLayout(saved, "已恢复之前的布局");
      }
    };
    $("resetLayoutBtn").onclick = () => {
      if (Object.keys(this.edits.current).length) this.edits.previous = this.edits.current;
      this.recordLayout({}, "已恢复参考布局");
      graph.select(null);
      graph.fit();
    };
    $("exportLayoutBtn").onclick = () => {
      const data = {
        format: architecture.layoutFormat,
        version: 3,
        revision: topology.revision,
        view: this.view,
        layout: this.edits.current
      };
      const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = architecture.id + "-" + this.view + "-layout.json";
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    };
    $("layoutFile").onchange = async (event) => {
      const file = event.target.files[0];
      event.target.value = "";
      if (!file) return;
      const view = this.view;
      try {
        const data = JSON.parse(await file.text());
        if (this.view !== view) return;
        let next = data.layout;
        if (
          data.format !== architecture.layoutFormat ||
          ![1, 2, 3].includes(data.version) ||
          data.revision !== topology.revision ||
          data.view !== this.view ||
          !next ||
          Array.isArray(next) ||
          typeof next !== "object"
        )
          throw Error("布局格式、视图或 RTL 版本不匹配");
        const fullModel = this.model;
        next = this.migrate(next, fullModel, this.view, data.version);
        for (const [id, p] of Object.entries(next)) {
          if (id === "wiring") {
            next.wiring = validateWiring(p);
            continue;
          }
          if (!fullModel.nodeById.has(id) || !Number.isFinite(p?.x) || !Number.isFinite(p?.y))
            throw Error("无效模块位置 " + id);
        }
        const links = new Map([...fullModel.links, ...fullModel.bundles, ...fullModel.lanes].map((e) => [e.id, e]));
        for (const [key, route] of Object.entries(next.wiring?.routes ?? {})) {
          const e = links.get(key.slice(key.indexOf(":") + 1));
          if (!e || route.startOwner !== e.from || route.endOwner !== e.to) throw Error("无效线路 " + key);
        }
        for (const [key, port] of Object.entries(next.wiring?.ports ?? {})) {
          const parts = /^anchor:(.+):([01])$/.exec(key),
            e = parts && links.get(parts[1]);
          if (!e || port.owner !== (parts[2] === "0" ? e.from : e.to)) throw Error("无效接线点 " + key);
        }
        this.edits.previous = this.edits.current;
        this.recordLayout(next, "已导入布局");
        graph.fit();
      } catch (e) {
        $("status").value = "导入失败 · " + e.message;
      }
    };
    $("arrangeSignalsBtn").onclick = () => {
      const next = structuredClone(this.edits.current);
      if (!next.wiring) return;
      for (const id of graph.expanded)
        for (const member of graph.linkEls.get(id)?.e.members ?? []) {
          if (graph.focusedField?.bundle === id && graph.focusedField.id !== member) continue;
          delete next.wiring.routes["signal:" + member];
          for (const i of [0, 1]) delete next.wiring.ports["anchor:" + member + ":" + i];
        }
      this.recordLayout(next, "已整理展开的信号线");
    };
  }
}
