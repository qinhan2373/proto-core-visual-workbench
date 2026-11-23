import { escape } from "./modules.js";
import { clone, createLayoutModel } from "./architecture-edit-model.js";

export function createArchitectureEditor({
  root,
  svg,
  nodes,
  relationships,
  size,
  revision,
  getView,
  getConfig,
  getSelection,
  select,
  clearSelection,
  redraw,
  focusBox,
}) {
  const model = createLayoutModel({ nodes, relationships, size, revision });
  const storageKey = `proto-core-layout-v5-${revision}-${size.width}x${size.height}`;
  const legacyStorageKeys = [
    `proto-core-layout-v4-${revision}-${size.width}x${size.height}`,
    `proto-core-layout-v3-${revision}-${size.width}x${size.height}`,
    `proto-core-layout-v2-${revision}-${size.width}x${size.height}`,
    `proto-core-layout-v1-${revision}-6800x3450`,
  ];
  const panel = root.querySelector("#architecture-editor-toolbar");
  const toggle = root.querySelector("#architecture-edit-toggle");
  const status = root.querySelector("#architecture-edit-save-state");
  const picker = root.querySelector("#architecture-edit-connection");
  const fileInput = root.querySelector("#architecture-edit-file");
  let active = false,
    drag = null,
    pendingFrame = null,
    lastEvent = null,
    skipClick = false;
  let segment = null,
    endpoint = null,
    history = [model.capture()],
    historyIndex = 0;
  let message = "修改后自动保存在当前浏览器；导出文件可交接布局";
  try {
    const saved = [storageKey, ...legacyStorageKeys]
      .map((key) => localStorage.getItem(key))
      .find(Boolean);
    if (saved) {
      model.apply(model.decode(JSON.parse(saved)));
      history = [model.capture()];
      message = "已恢复当前浏览器保存的布局";
      if (!localStorage.getItem(storageKey)) {
        localStorage.setItem(
          storageKey,
          JSON.stringify(model.encode(model.capture())),
        );
        message =
          "已按模块对合并 Fault Ctrl 线束，保留模块位置和其他走线；旧布局保留为备份";
      }
    }
  } catch {
    message = "未能读取本机布局，已使用默认布局；可重新导入文件";
  }
  function notify(value) {
    message = value;
    status.textContent = value;
  }
  function save() {
    try {
      localStorage.setItem(
        storageKey,
        JSON.stringify(model.encode(model.capture())),
      );
      notify("已保存到当前浏览器 · 可导出 JSON 交接布局");
    } catch {
      notify("本机保存不可用，请导出 JSON 保存这份布局");
    }
  }
  function commit(doc) {
    const checked = model.finish(doc);
    const current = history[historyIndex];
    model.apply(checked);
    if (JSON.stringify(checked) !== JSON.stringify(current)) {
      history = history.slice(0, historyIndex + 1);
      history.push(clone(checked));
      if (history.length > 80) history.shift();
      historyIndex = history.length - 1;
      save();
    }
    redraw();
  }
  function cancelDrag() {
    if (!drag) return;
    const id = drag.pointerId;
    if (pendingFrame) cancelAnimationFrame(pendingFrame);
    pendingFrame = null;
    lastEvent = null;
    model.apply(drag.before);
    drag = null;
    if (svg.hasPointerCapture(id)) svg.releasePointerCapture(id);
    svg.classList.remove("arch-edit-dragging");
    redraw();
  }
  function undo(redo = false) {
    cancelDrag();
    const next = historyIndex + (redo ? 1 : -1);
    if (next < 0 || next >= history.length) return;
    historyIndex = next;
    model.apply(history[historyIndex]);
    segment = null;
    endpoint = null;
    save();
    redraw();
  }
  function pathsFor(id) {
    const doc = model.capture();
    return doc.routes[id][model.slotFor(id, getConfig())];
  }
  function longestSegment(id) {
    let best = { path: 0, index: 0, length: -1 };
    pathsFor(id).forEach((path, p) =>
      path.slice(1).forEach((b, i) => {
        const a = path[i],
          length = Math.abs(b[0] - a[0]) + Math.abs(b[1] - a[1]);
        if (length > best.length) best = { path: p, index: i, length };
      }),
    );
    return best;
  }
  function choose(type, id, selectedSegment = null, selectedEndpoint = null) {
    segment = type === "edge" ? selectedSegment || longestSegment(id) : null;
    endpoint = selectedEndpoint;
    select(type, id);
  }
  function setActive(value) {
    cancelDrag();
    active = value;
    root.classList.toggle("arch-editing", active);
    panel.classList.toggle("hidden", !active);
    toggle.textContent = active ? "完成编辑" : "编辑布局";
    toggle.setAttribute("aria-pressed", String(active));
    toggle.setAttribute("aria-expanded", String(active));
    clearSelection();
    redraw();
    svg.focus({ preventScroll: true });
  }
  function render() {
    svg.classList.toggle("arch-edit-mode", active);
    const overlay = svg.querySelector("#architecture-editor-overlay");
    if (!overlay) return;
    overlay.innerHTML = "";
    if (!active) return;
    const selection = getSelection(),
      scale = getView().scale;
    root.querySelector('[data-arch-edit-action="undo"]').disabled =
      historyIndex === 0;
    root.querySelector('[data-arch-edit-action="redo"]').disabled =
      historyIndex === history.length - 1;
    const visible = relationships.filter(
      (r) => !r.cacheOnly || getConfig() === "cache16",
    );
    const options =
      '<option value="">按名称选择连线…</option>' +
      visible
        .map(
          (r) =>
            `<option value="${r.id}">${escape((getConfig() === "default" && r.defaultVariant?.title) || r.title)}</option>`,
        )
        .join("");
    if (picker.dataset.config !== getConfig()) {
      picker.innerHTML = options;
      picker.dataset.config = getConfig();
    }
    picker.value = selection?.type === "edge" ? selection.id : "";
    status.textContent = message;
    const summary = root.querySelector("#architecture-editor-selection");
    const isEdge = selection?.type === "edge";
    root.querySelectorAll("[data-edit-requires-edge]").forEach((b) => {
      b.disabled = !isEdge;
    });
    root.querySelector('[data-arch-edit-action="focus"]').disabled = !selection;
    const restoreButton = root.querySelector(
      '[data-arch-edit-action="restore"]',
    );
    restoreButton.disabled = !selection;
    restoreButton.textContent = isEdge ? "恢复选中线组" : "恢复模块";
    const px = (n) => n / scale;
    if (!selection) {
      summary.textContent =
        "拖模块整理位置；选中连线，拖青色圆点调整落点，拖方块调整通道。滚轮缩放，空白处拖动平移。";
      return;
    }
    let markup = "";
    if (selection.type === "node") {
      const n = nodes.find((n) => n.id === selection.id),
        b = n.body;
      const label =
        svg.querySelector(`[data-arch-node="${n.id}"] title`)?.textContent ||
        n.id;
      summary.textContent = `${label} · 拖动模块，右下角方块等比缩放；连线端点跟随。`;
      markup = `<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" class="arch-edit-node-outline"/><rect x="${b.x + b.w - px(6)}" y="${b.y + b.h - px(6)}" width="${px(12)}" height="${px(12)}" class="arch-edit-resize" data-edit-resize="${n.id}" role="button" tabindex="0" aria-label="拖动以等比调整模块大小"><title>拖动以等比调整模块大小</title></rect>`;
    } else {
      const paths = pathsFor(selection.id);
      if (!segment || !paths[segment.path]?.[segment.index + 1])
        segment = longestSegment(selection.id);
      summary.textContent = `${selection.id} · 路径 ${segment.path + 1}/${paths.length} · 拖圆点改变模块落点，拖方块调整线段。`;
      paths.forEach((path, pathIndex) => {
        path.slice(1).forEach((b, i) => {
          const a = path[i],
            horizontal = a[1] === b[1];
          const selected = segment.path === pathIndex && segment.index === i;
          markup += `<g data-edit-path="${pathIndex}" data-edit-segment="${i}" class="arch-edit-segment${selected ? " current" : ""}" style="cursor:${horizontal ? "ns-resize" : "ew-resize"}"><path d="M ${a[0]} ${a[1]} L ${b[0]} ${b[1]}" class="arch-edit-segment-hit"/><rect x="${(a[0] + b[0]) / 2 - px(4)}" y="${(a[1] + b[1]) / 2 - px(4)}" width="${px(8)}" height="${px(8)}" class="arch-edit-segment-handle"><title>拖动${horizontal ? "上下" : "左右"}移动此线段</title></rect></g>`;
        });
        for (const end of [0, 1]) {
          const p = end ? path.at(-1) : path[0];
          const info = model.endpointInfo(
            model.capture(),
            selection.id,
            getConfig(),
            pathIndex,
            end,
          );
          markup += `<circle cx="${p[0]}" cy="${p[1]}" r="${px(info.draggable ? 7 : 3)}" class="arch-edit-endpoint${info.draggable ? " draggable" : ""}${endpoint?.path === pathIndex && endpoint.end === end ? " current" : ""}" ${info.draggable ? `data-edit-endpoint="${end}" data-edit-path="${pathIndex}" role="button" tabindex="0" aria-label="路径 ${pathIndex + 1} ${end ? "终点" : "起点"}，拖动改变 ${info.node} 上的落点"` : ""}><title>${info.draggable ? `拖动改变 ${info.node} 上的落点，可换到模块其他边` : "主干汇合点随线段调整"}</title></circle>`;
        }
      });
      const label = model.capture().routes[selection.id].label;
      if (label)
        markup += `<circle cx="${label[0]}" cy="${label[1]}" r="${px(6)}" class="arch-edit-label-handle" data-edit-label="${selection.id}"><title>拖动连线文字标签</title></circle>`;
    }
    overlay.innerHTML = markup;
  }
  function world(event) {
    const rect = svg.getBoundingClientRect(),
      view = getView();
    return [
      (event.clientX - rect.left - view.x) / view.scale,
      (event.clientY - rect.top - view.y) / view.scale,
    ];
  }
  function nearest(id, p) {
    let result = null,
      distance = Infinity;
    pathsFor(id).forEach((path, pathIndex) =>
      path.slice(1).forEach((b, i) => {
        const a = path[i],
          q = [
            Math.max(
              Math.min(a[0], b[0]),
              Math.min(p[0], Math.max(a[0], b[0])),
            ),
            Math.max(
              Math.min(a[1], b[1]),
              Math.min(p[1], Math.max(a[1], b[1])),
            ),
          ];
        const dist = Math.hypot(q[0] - p[0], q[1] - p[1]);
        if (dist < distance) {
          distance = dist;
          result = { path: pathIndex, index: i };
        }
      }),
    );
    return result;
  }
  function dragFrame(event) {
    if (!drag) return;
    const p = world(event),
      snap =
        root.querySelector("#architecture-edit-snap").checked && !event.altKey
          ? 20
          : 1;
    const dx = Math.round((p[0] - drag.start[0]) / snap) * snap,
      dy = Math.round((p[1] - drag.start[1]) / snap) * snap;
    if (
      Math.abs(event.clientX - drag.clientX) +
        Math.abs(event.clientY - drag.clientY) >
      4
    )
      drag.moved = true;
    if (!drag.moved) return;
    let doc;
    if (drag.kind === "node")
      doc = model.moveNode(drag.before, drag.id, dx, dy);
    else if (drag.kind === "resize") {
      const b = drag.before.nodes[drag.id].body;
      doc = model.moveNode(
        drag.before,
        drag.id,
        0,
        0,
        1 + (dx * b.w + dy * b.h) / (b.w * b.w + b.h * b.h),
      );
    } else if (drag.kind === "label") {
      doc = clone(drag.before);
      doc.routes[drag.id].label[0] += dx;
      doc.routes[drag.id].label[1] += dy;
    } else if (drag.kind === "endpoint") {
      const path =
        drag.before.routes[drag.id][model.slotFor(drag.id, getConfig())][
          drag.endpoint.path
        ];
      const start = drag.endpoint.end ? path.at(-1) : path[0];
      doc = model.moveEndpoint(
        drag.before,
        drag.id,
        getConfig(),
        drag.endpoint.path,
        drag.endpoint.end,
        [start[0] + dx, start[1] + dy],
      );
    } else {
      const path =
        drag.before.routes[drag.id][model.slotFor(drag.id, getConfig())][
          drag.segment.path
        ];
      const amount =
        path[drag.segment.index][0] === path[drag.segment.index + 1][0]
          ? dx
          : dy;
      doc = model.moveSegment(
        drag.before,
        drag.id,
        getConfig(),
        drag.segment.path,
        drag.segment.index,
        amount,
      );
    }
    try {
      model.apply(model.validate(doc));
      redraw();
    } catch (e) {
      notify(`本次移动未应用：${e.message}`);
    }
  }
  svg.addEventListener(
    "pointerdown",
    (event) => {
      if (!active || event.button !== 0) return;
      const port = event.target.closest("[data-edit-endpoint]"),
        resize = event.target.closest("[data-edit-resize]"),
        label = event.target.closest("[data-edit-label]"),
        line = event.target.closest("[data-edit-segment]"),
        node = event.target.closest("[data-arch-node]"),
        edge = event.target.closest("[data-arch-edge]");
      if (!port && !resize && !label && !line && !node && !edge) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      svg.focus({ preventScroll: true });
      const p = world(event);
      let kind, id, selectedSegment, selectedEndpoint;
      if (port) {
        kind = "endpoint";
        id = getSelection().id;
        selectedEndpoint = {
          path: Number(port.dataset.editPath),
          end: Number(port.dataset.editEndpoint),
        };
        const path = pathsFor(id)[selectedEndpoint.path];
        selectedSegment = {
          path: selectedEndpoint.path,
          index: selectedEndpoint.end ? path.length - 2 : 0,
        };
      } else if (resize) {
        kind = "resize";
        id = resize.dataset.editResize;
      } else if (label) {
        kind = "label";
        id = label.dataset.editLabel;
      } else if (node) {
        kind = "node";
        id = node.dataset.archNode;
      } else {
        kind = "segment";
        id = edge?.dataset.archEdge || getSelection().id;
        selectedSegment = line
          ? {
              path: Number(line.dataset.editPath),
              index: Number(line.dataset.editSegment),
            }
          : nearest(id, p);
      }
      choose(
        kind === "node" || kind === "resize" ? "node" : "edge",
        id,
        selectedSegment,
        selectedEndpoint,
      );
      drag = {
        kind,
        id,
        segment: selectedSegment,
        endpoint: selectedEndpoint,
        pointerId: event.pointerId,
        start: p,
        clientX: event.clientX,
        clientY: event.clientY,
        before: model.capture(),
        moved: false,
      };
      svg.setPointerCapture(event.pointerId);
      svg.classList.add("arch-edit-dragging");
    },
    true,
  );
  svg.addEventListener(
    "pointermove",
    (event) => {
      if (!drag || event.pointerId !== drag.pointerId) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      lastEvent = event;
      if (!pendingFrame)
        pendingFrame = requestAnimationFrame(() => {
          pendingFrame = null;
          if (lastEvent) dragFrame(lastEvent);
        });
    },
    true,
  );
  for (const name of ["pointerup", "pointercancel"])
    svg.addEventListener(
      name,
      (event) => {
        if (!drag || drag.pointerId !== event.pointerId) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        skipClick = true;
        if (name === "pointercancel") {
          cancelDrag();
          return;
        }
        if (pendingFrame) cancelAnimationFrame(pendingFrame);
        pendingFrame = null;
        lastEvent = null;
        dragFrame(event);
        const moved = drag.moved,
          before = drag.before,
          completed = drag;
        drag = null;
        svg.classList.remove("arch-edit-dragging");
        if (svg.hasPointerCapture(event.pointerId))
          svg.releasePointerCapture(event.pointerId);
        if (moved) {
          try {
            commit(model.capture());
            if (completed.kind === "segment") {
              segment = nearest(completed.id, world(event));
              render();
            }
          } catch (e) {
            model.apply(before);
            notify(e.message);
            redraw();
          }
        }
      },
      true,
    );
  svg.addEventListener(
    "click",
    (event) => {
      if (!active) return;
      if (
        skipClick ||
        event.target.closest(
          "[data-arch-node],[data-arch-edge],[data-edit-segment],[data-edit-resize],[data-edit-label],[data-edit-endpoint]",
        )
      ) {
        skipClick = false;
        event.stopImmediatePropagation();
      }
    },
    true,
  );
  svg.addEventListener(
    "dblclick",
    (event) => {
      if (active) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    },
    true,
  );
  function selectedBounds() {
    const selection = getSelection();
    if (!selection) return null;
    if (selection.type === "node")
      return nodes.find((n) => n.id === selection.id).body;
    const points = pathsFor(selection.id).flat(),
      xs = points.map((p) => p[0]),
      ys = points.map((p) => p[1]);
    return {
      x: Math.min(...xs),
      y: Math.min(...ys),
      w: Math.max(...xs) - Math.min(...xs),
      h: Math.max(...ys) - Math.min(...ys),
    };
  }
  root.addEventListener("click", (event) => {
    const button = event.target.closest("[data-arch-edit-action]");
    if (!button) return;
    event.preventDefault();
    const action = button.dataset.archEditAction,
      selection = getSelection();
    try {
      if (action === "toggle") setActive(!active);
      else if (action === "undo") undo();
      else if (action === "redo") undo(true);
      else if (action === "save") save();
      else if (action === "import") fileInput.click();
      else if (action === "export") {
        const blob = new Blob(
          [JSON.stringify(model.encode(model.capture()), null, 2) + "\n"],
          { type: "application/json" },
        );
        const url = URL.createObjectURL(blob),
          link = document.createElement("a");
        link.href = url;
        link.download = "proto-core-single-issue-layout.json";
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        notify("已导出布局 JSON，可分享或纳入项目版本管理");
      } else if (action === "reset") {
        segment = null;
        endpoint = null;
        commit(clone(model.defaults));
        notify("已恢复默认布局；可撤销本次操作");
      } else if (action === "focus") {
        const b = selectedBounds();
        if (b) focusBox(b);
      } else if (action === "dogleg" && selection?.type === "edge" && segment) {
        commit(
          model.dogleg(
            model.capture(),
            selection.id,
            getConfig(),
            segment.path,
            segment.index,
          ),
        );
      } else if (action === "restore" && selection) {
        const doc = model.capture();
        if (selection.type === "edge") {
          // Reset the route against the current module positions, not old ports.
          const current = model.capture();
          let restored = clone(model.defaults);
          for (const n of nodes) {
            const b = restored.nodes[n.id].body,
              target = current.nodes[n.id].body;
            restored = model.moveNode(
              restored,
              n.id,
              target.x - b.x,
              target.y - b.y,
              target.w / b.w,
            );
          }
          const selectedRelation = relationships.find(
            (r) => r.id === selection.id,
          );
          const family = selectedRelation.parent || selectedRelation.id;
          for (const r of relationships.filter(
            (r) => (r.parent || r.id) === family,
          ))
            doc.routes[r.id] = restored.routes[r.id];
          segment = null;
          endpoint = null;
          commit(doc);
        } else {
          const b = doc.nodes[selection.id].body,
            target = model.defaults.nodes[selection.id].body;
          commit(
            model.moveNode(
              doc,
              selection.id,
              target.x - b.x,
              target.y - b.y,
              target.w / b.w,
            ),
          );
        }
      }
    } catch (e) {
      notify(e.message);
    }
  });
  picker.addEventListener("change", () => {
    if (picker.value) choose("edge", picker.value);
  });
  fileInput.addEventListener("change", async () => {
    const file = fileInput.files[0];
    if (!file) return;
    try {
      if (file.size > 2 * 1024 * 1024)
        throw new Error("布局文件超过 2 MB，请选择导出的布局 JSON");
      const doc = model.decode(JSON.parse(await file.text()));
      segment = null;
      endpoint = null;
      commit(doc);
      notify("布局已导入并保存；可撤销本次导入");
    } catch (e) {
      notify(`导入失败：${e.message}`);
    } finally {
      fileInput.value = "";
    }
  });
  document.addEventListener(
    "keydown",
    (event) => {
      if (
        !active ||
        root.classList.contains("hidden") ||
        event.target.closest("input,select,textarea,[contenteditable]")
      )
        return;
      const ctrl = event.ctrlKey || event.metaKey;
      if (ctrl && ["z", "y", "s"].includes(event.key.toLowerCase())) {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (event.key.toLowerCase() === "s") save();
        else undo(event.key.toLowerCase() === "y" || event.shiftKey);
      } else if (event.key === "Escape" && drag) {
        event.preventDefault();
        event.stopImmediatePropagation();
        cancelDrag();
      } else if (
        event.key.startsWith("Arrow") &&
        getSelection() &&
        (event.target === svg || svg.contains(event.target))
      ) {
        const step = event.altKey ? 1 : event.shiftKey ? 100 : 20,
          selection = getSelection();
        let doc;
        if (selection.type === "node")
          doc = model.moveNode(
            model.capture(),
            selection.id,
            event.key === "ArrowLeft"
              ? -step
              : event.key === "ArrowRight"
                ? step
                : 0,
            event.key === "ArrowUp"
              ? -step
              : event.key === "ArrowDown"
                ? step
                : 0,
          );
        else if (endpoint) {
          const path = pathsFor(selection.id)[endpoint.path],
            p = endpoint.end ? path.at(-1) : path[0];
          doc = model.moveEndpoint(
            model.capture(),
            selection.id,
            getConfig(),
            endpoint.path,
            endpoint.end,
            [
              p[0] +
                (event.key === "ArrowLeft"
                  ? -step
                  : event.key === "ArrowRight"
                    ? step
                    : 0),
              p[1] +
                (event.key === "ArrowUp"
                  ? -step
                  : event.key === "ArrowDown"
                    ? step
                    : 0),
            ],
          );
        } else if (segment) {
          const path = pathsFor(selection.id)[segment.path],
            vertical = path[segment.index][0] === path[segment.index + 1][0];
          if (
            (vertical && !["ArrowLeft", "ArrowRight"].includes(event.key)) ||
            (!vertical && !["ArrowUp", "ArrowDown"].includes(event.key))
          )
            return;
          doc = model.moveSegment(
            model.capture(),
            selection.id,
            getConfig(),
            segment.path,
            segment.index,
            ["ArrowLeft", "ArrowUp"].includes(event.key) ? -step : step,
          );
        }
        if (doc) {
          event.preventDefault();
          event.stopImmediatePropagation();
          try {
            commit(doc);
          } catch (e) {
            notify(e.message);
          }
        }
      }
    },
    true,
  );
  return {
    deactivate() {
      if (active) setActive(false);
    },
    get active() {
      return active;
    },
    render,
    cancelDrag,
  };
}
