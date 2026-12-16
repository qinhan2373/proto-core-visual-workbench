import { $ } from "./workbench-dom.js?v=5e832a8284d1e9ce";
import { validateWiring } from "./wiring-model.js?v=5e832a8284d1e9ce";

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

export class WorkbenchLayout {
  constructor(session) {
    this.session = session;
    this.histories = new Map();
    this.migrate = session.architecture.migrateLayout ?? (saved => saved);
  }

  storageKey(version) {
    const { architecture, topology } = this.session;
    const reference = this.viewDefinition.layoutReference ?? architecture.layoutReference;
    return `vis-flow:${architecture.id}:${topology.revision}:${this.view}${reference ? ":"+reference : ""}:layout-v${version}`;
  }

  open(view, fullModel, visibleModel) {
    this.view = view;
    this.viewDefinition = this.session.architecture.views.find(v=>v.id===view);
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
    if (reset) reset.disabled = !this.edits.current[this.session.graph.model.canvasId(this.session.graph.selected?.id)];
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

  async createWiringEditor(graph) {
    const {WiringEditor} = await import("./wiring-editor.js?v=5e832a8284d1e9ce");
    class LayoutWiringEditor extends WiringEditor {
      select(key) {
        // Editor handles have their own selection. Selecting the underlying RTL
        // link here would drill into a folded pair or change a selection-only view.
        super.select(key, false);
      }
      sharedSegmentRoutes(route, segment, point) {
        const {graph} = this, id = route.key.slice(route.key.indexOf(":")+1);
        const a = route.points[segment], b = route.points[segment+1];
        const along = a.y === b.y ? "x" : "y", across = along === "x" ? "y" : "x";
        const contains = (p,q) => p[across] === a[across] && q[across] === a[across] &&
          Math.min(p[along],q[along]) <= point[along] && point[along] <= Math.max(p[along],q[along]);
        const parts = [...graph.fanoutParts,...(graph.sharedHoverRuns?.get(id) ?? [])];
        const run = parts.find(p => p.points && p.owners.includes(id) && contains(...p.points));
        const peers = new Map();
        for (const owner of run?.owners ?? []) {
          const peer = graph.editRoutes.get(graph.linkEls.get(owner)?.g.dataset.editRoute);
          if (!peer?.shown || peer.storeKey === route.storeKey) continue;
          const at = peer.points.findIndex((p,i,pts) => pts[i+1] && contains(p,pts[i+1]));
          if (at >= 0) peers.set(peer.storeKey,{route:peer,segment:at});
        }
        return [...peers.values()];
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
  }

  bindEditing() {
    const { graph, architecture, topology } = this.session;
    const wiring = $("editWiringToggle");
    let loading;
    const change = async () => {
      if (wiring.checked && !this.editor) {
        try {
          await (loading ??= this.createWiringEditor(graph));
        } catch {
          loading = undefined;
          wiring.checked = false;
          $("status").value = "连线编辑器加载失败 / Could not load the wiring editor";
        }
      }
      graph.authoring = $("edit").checked || wiring.checked;
      document.body.dataset.edit = String(graph.authoring);
      this.editor?.setEnabled(wiring.checked);
      graph.update();
    };
    for (const id of ["edit", "editWiringToggle"]) $(id).onchange = change;
    if (wiring.checked) change();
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
        format: this.viewDefinition.layoutFormat ?? architecture.layoutFormat,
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
          data.format !== (this.viewDefinition.layoutFormat ?? architecture.layoutFormat) ||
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
        // Layouts can refer to the logical member or to its visible editing handle.
        const blocks = (fullModel.logicBlocks ?? []).flatMap(b => [b,...(b.parts ?? [])]);
        const matches = (saved, logical, key) => saved === logical || saved === fullModel.canvasId(logical) ||
          (key.startsWith("visible-") && blocks.some(b => b.id === saved && b.members.includes(logical)));
        for (const [key, route] of Object.entries(next.wiring?.routes ?? {})) {
          const e = links.get(key.slice(key.indexOf(":") + 1));
          if (!e || !matches(route.startOwner, e.from, key) || !matches(route.endOwner, e.to, key)) throw Error("无效连线 " + key);
        }
        for (const [key, port] of Object.entries(next.wiring?.ports ?? {})) {
          const parts = /^(?:visible-)?anchor:(.+):([01])$/.exec(key),
            e = parts && links.get(parts[1]);
          if (!e || !matches(port.owner, parts[2] === "0" ? e.from : e.to, key)) throw Error("无效接线点 " + key);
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
          delete next.wiring.routes["visible-signal:" + member];
          for (const i of [0, 1]) {
            delete next.wiring.ports["anchor:" + member + ":" + i];
            delete next.wiring.ports["visible-anchor:" + member + ":" + i];
          }
        }
      this.recordLayout(next, "已整理展开的信号线");
    };
  }
}
