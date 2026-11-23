import { colors, escape, text } from "./modules.js";
import { families, rtlBase } from "./catalog-model.js";
import { renderSymbol } from "./module-symbols.js";
import { createArchitectureEditor } from "./architecture-editor.js";
import { createArchitecturePlayback } from "./architecture-playback.js";
import { createArchitectureWorkbench } from "./architecture-deck.js";
import { demoDiagramBounds } from "./architecture-demo-model.js";
import { architectureLeftExtension } from "./architecture-layout.js";
import {
  nodeVisibleInMode,
  relationVisibleInMode,
  relationInMode,
  instructionCategories,
  selectableInstructions as instructions,
  instructionFocus,
  instructionPaths,
  partialFocusRelations,
  operandRelevant,
} from "./architecture-learning.js";
import {
  canExpandSignals,
  signalBranches,
  renderSignalWires,
  signalFocusBox,
} from "./architecture-signals.js";
import {
  architectureSize as size,
  architectureRegions as regions,
  architectureStages as stages,
  architectureNodes as nodes,
  relationships,
  executionUnits,
  layers,
  resolvedModule,
  resolvedRelation,
  revision,
} from "./architecture-model.js";

const nodeMap = new Map(nodes.map((node) => [node.id, node]));
const relationMap = new Map(
  relationships.map((relation) => [relation.id, relation]),
);
const layerMap = new Map(layers.map((layer) => [layer.id, layer]));
const titleOf = (node, config) =>
  resolvedModule(node, config)?.title || node.title;
const d = (points) =>
  points.map(([x, y], i) => `${i ? "L" : "M"} ${x} ${y}`).join(" ");
const txt = (x, y, value, size = 22, attrs = "") =>
  text(x, y, value, size, "currentColor", attrs);
const defaultLayers = () =>
  Object.fromEntries(
    layers.map((layer) => [
      layer.id,
      ["control", "feedback"].includes(layer.id) ? "dim" : "normal",
    ]),
  );

function diagramBackground() {
  let result = `<rect x="20" y="20" width="${size.width - 40}" height="${size.height - 40}" rx="12" class="arch-top-boundary"/>`;
  for (const region of regions) {
    result += `<rect x="${region.x}" y="${region.y}" width="${region.w}" height="${region.h}" rx="12" class="arch-region arch-region-${region.id}"/>`;
    if (region.id === "memory")
      result += `<path class="arch-region-accent" d="M ${region.x + 16} ${region.y + 36} V ${region.y + region.h - 28}"/>`;
  }
  // A stage is a horizontal slice through the pipeline, not a coloured card.
  // The shelf keeps its top rule, left spine and corner registration marks;
  // the wash is only strong enough to group the stage without tinting the
  // modules or competing with the functional family colours.
  for (const stage of stages) {
    const { x, y, w, h } = stage;
    result += `<g class="arch-stage arch-stage-${stage.id} arch-stage-kind-${stage.kind}" data-stage="${stage.id}">
      <rect class="arch-stage-bg" x="${x}" y="${y}" width="${w}" height="${h}" rx="14"/>
      <path class="arch-stage-top" d="M ${x + 18} ${y} H ${x + w - 18}"/>
      <path class="arch-stage-top-accent" d="M ${x + 18} ${y} H ${x + Math.min(w - 18, 210)}"/>
      <path class="arch-stage-bottom" d="M ${x + 18} ${y + h} H ${x + w - 18}"/>
      <path class="arch-stage-spine" d="M ${x} ${y + 16} V ${y + h - 16}"/>
      <path class="arch-stage-corner" d="M ${x} ${y + 16} V ${y} H ${x + 16} M ${x + w - 16} ${y} H ${x + w} V ${y + 16} M ${x} ${y + h - 16} V ${y + h} H ${x + 16} M ${x + w - 16} ${y + h} H ${x + w} V ${y + h - 16}"/>
    </g>`;
  }
  result += `${txt(5150 + architectureLeftExtension, 3190, "ITCM  0x8000_0000 · 16 KiB", 22, 'class="arch-muted arch-mono"')}${txt(5150 + architectureLeftExtension, 3235, "DTCM  0x8010_0000 · 16 KiB", 22, 'class="arch-muted arch-mono"')}`;
  return result;
}

function definitions() {
  const signalColors = {
    data: colors.data,
    request: colors.request,
    response: colors.response,
    handshake: colors.handshake,
    control: colors.control,
    feedback: colors.feedback,
    writeback: colors.writeback,
  };
  return `<defs>${stages.map((stage) => `<linearGradient id="arch-stage-wash-${stage.id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${stage.color}" stop-opacity=".045"/><stop offset=".2" stop-color="${stage.color}" stop-opacity=".012"/><stop offset="1" stop-color="${stage.color}" stop-opacity=".004"/></linearGradient>`).join("")}<pattern id="arch-grid" width="40" height="40" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r="1.15" fill="#b7c7bd" opacity=".2"/></pattern>${layers.map((layer) => `<marker id="arch-arrow-${layer.id}" markerUnits="userSpaceOnUse" viewBox="0 0 14 14" refX="12" refY="7" markerWidth="14" markerHeight="14" orient="auto-start-reverse"><path d="M 1 1 L 12 7 L 1 13" fill="none" stroke="${layer.color}" stroke-width="2.2" stroke-linejoin="round"/></marker>`).join("")}${Object.entries(
    signalColors,
  )
    .map(
      ([id, color]) =>
        `<marker id="arch-signal-arrow-${id}" markerUnits="userSpaceOnUse" viewBox="0 0 14 14" refX="12" refY="7" markerWidth="14" markerHeight="14" orient="auto-start-reverse"><path d="M 1 1 L 12 7 L 1 13" fill="none" stroke="${color}" stroke-width="2.2" stroke-linejoin="round"/></marker>`,
    )
    .join("")}</defs>`;
}

function renderNode(node, config) {
  const module = resolvedModule(node, config);
  const title = titleOf(node, config);
  let graphic = "";
  if (module) {
    const symbol = renderSymbol(module, {
      labels: false,
      orientation: node.symbolOrientation || 0,
    });
    const body = symbol.slice(
      symbol.indexOf(">") + 1,
      symbol.lastIndexOf("</svg>"),
    );
    graphic = `<g class="arch-symbol" transform="translate(${node.x} ${node.y}) scale(${node.w / 520})" style="color:${families[module.family].color};--symbol-tint:${families[module.family].tint};--arch-symbol-scale:${node.w / 520}">${body}</g>`;
  } else if (node.kind === "mux") {
    graphic = `<path class="arch-combination" d="M ${node.x} ${node.y} H ${node.x + node.w} L ${node.x + node.w - 45} ${node.y + node.h} H ${node.x + 45} Z"/>${txt(node.x + node.w / 2, node.y + 28, node.title, 27, 'text-anchor="middle" font-weight="600"')}${txt(node.x + node.w / 2, node.y + 61, "ALU / BRU / MLU / DVU / CSR · 同拍候选互斥 · core.v 组合逻辑", 22, 'text-anchor="middle" class="arch-muted"')}`;
  } else {
    graphic = `<rect x="${node.x}" y="${node.y}" width="${node.w}" height="${node.h}" rx="5" class="${node.kind === "port" ? "arch-external-port" : "arch-combination"}"/>${txt(node.x + node.w / 2, node.y + 30, node.id === "gates" ? "派发门控汇聚" : title, node.kind === "port" ? 22 : 25, 'text-anchor="middle" font-weight="600"')}`;
    if (node.id === "gates")
      graphic +=
        txt(
          node.x + node.w / 2,
          node.y + 70,
          "MDU · LSU · redirect",
          19,
          'text-anchor="middle" class="arch-mono arch-muted"',
        ) +
        txt(
          node.x + node.w / 2,
          node.y + 103,
          "trap / IRQ / halt",
          19,
          'text-anchor="middle" class="arch-mono arch-muted"',
        ) +
        txt(
          node.x + node.w / 2,
          node.y + 156,
          "core.v · 组合条件，非独立实例",
          18,
          'text-anchor="middle" class="arch-muted"',
        );
    if (node.id === "wb1")
      graphic += txt(
        node.x + node.w / 2,
        node.y + 60,
        "直接接 Regfile 写口 1",
        20,
        'text-anchor="middle" class="arch-muted"',
      );
    if (node.kind === "port")
      graphic +=
        txt(
          node.x + node.w / 2,
          node.y + 80,
          "AR / R",
          22,
          'text-anchor="middle" class="arch-mono"',
        ) +
        txt(
          node.x + node.w / 2,
          node.y + 120,
          "AW / W / B",
          20,
          'text-anchor="middle" class="arch-mono"',
        ) +
        txt(
          node.x + node.w / 2,
          node.y + 164,
          "32 bit",
          20,
          'text-anchor="middle" class="arch-muted"',
        );
  }
  const familyCode = module
    ? { compute: "COMPUTE", storage: "MEMORY", control: "CONTROL", interface: "INTERFACE", composite: "COMPOSITE" }[module.family] || "MODULE"
    : "";
  const familyCaption = module
    ? `<text class="arch-node-family arch-mono" x="${(node.body || node).x + (node.body || node).w / 2}" y="${(node.body || node).y - 14}" text-anchor="middle" fill="${families[module.family].color}">${familyCode}</text>`
    : "";
  const hit = node.symbolOrientation
    ? node.body
    : module
      ? {
          x: node.x + (node.w * 85) / 520,
          y: node.y + (node.w * 27) / 520,
          w: (node.w * 355) / 520,
          h: (node.w * 260) / 520,
        }
      : node;
  const body = node.body || node;
  const plate = module
    ? `<rect class="arch-node-plate" x="${body.x - 6}" y="${body.y - 6}" width="${body.w + 12}" height="${body.h + 12}" rx="9"/><rect class="arch-node-accent" x="${body.x - 6}" y="${body.y + 7}" width="3" height="${Math.max(10, body.h - 14)}" rx="1.5" fill="${families[module.family].color}"/>`
    : "";
  return `<g class="arch-node" data-arch-node="${node.id}" ${node.group ? `data-arch-group="${node.group}"` : ""} ${module ? `data-rtl-module="${module.type}" data-hierarchy="${escape(module.paths[0])}"` : `data-visual-kind="${node.kind}"`} tabindex="0" role="button" aria-label="选中 ${escape(title)}"><title>${escape(title)}</title>${plate}${familyCaption}${graphic}<rect class="arch-node-hit" x="${hit.x}" y="${hit.y}" width="${hit.w}" height="${hit.h}" rx="5"/></g>`;
}

function wireMarkup(
  relation,
  config,
  {
    highlight = false,
    hit = true,
    expanded = false,
    selectedField = null,
    fanout = false,
    operandFocus = null,
  } = {},
) {
  relation = resolvedRelation(relation, config);
  const layer = layerMap.get(relation.layer);
  if (expanded) {
    return `<g class="arch-relation arch-expanded-relation${highlight ? " arch-relation-highlight" : ""}" ${hit ? `data-arch-edge="${relation.id}" role="button" tabindex="0" aria-expanded="true" aria-label="收起 ${escape(relation.title)} 细线"` : 'aria-hidden="true"'} style="color:${layer.color}"><title>${escape(relation.title)} · ${relation.fields.length} 个字段</title>${renderSignalWires(relation, { hit, selectedField, fanout, operandFocus })}</g>`;
  }
  let body = "";
  const lineWidth = relation.width || layer.width,
    dash = relation.detail?.mode === "routed" ? "" : layer.dash;
  for (const [index, path] of relation.paths.entries()) {
    const geometry = d(path),
      arrow = `url(#arch-arrow-${relation.layer})`,
      junction = relation.junctionPaths?.includes(index);
    if (relation.layer === "operand")
      body += `<path d="${geometry}" class="arch-data-tube" stroke="${layer.color}"/>`;
    body += `<path d="${geometry}" class="arch-wire-casing" stroke="#f7fbf5" stroke-width="${lineWidth + 4}"/>`;
    body += `<path d="${geometry}" class="arch-wire" stroke="${layer.color}" stroke-width="${lineWidth}" ${dash ? `stroke-dasharray="${dash}"` : ""} ${relation.bus || junction ? "" : `marker-end="${arrow}" ${relation.duplex ? `marker-start="${arrow}"` : ""}`}/>`;
    if (junction) {
      const end = path.at(-1);
      body += `<circle cx="${end[0]}" cy="${end[1]}" r="5.5" fill="${layer.color}" class="arch-junction"/>`;
    }
    if (hit)
      body += `<path d="${geometry}" class="arch-wire-hit" stroke-width="${Math.max(22, lineWidth + 15)}"/>`;
  }
  if (relation.parent) {
    const start = relation.paths[0][0];
    body += `<circle cx="${start[0]}" cy="${start[1]}" r="5.5" fill="${layer.color}" class="arch-junction"/>`;
    const end = relation.paths[0].at(-1);
    body += `<rect x="${end[0] - 4}" y="${end[1] - 4}" width="8" height="8" fill="white" stroke="${layer.color}" stroke-width="2"/>`;
  }
  relation.endpointLabels?.forEach((caption, i) => {
    const path = relation.paths[i],
      end = path.at(-1),
      previous = path.at(-2),
      horizontal = end[1] === previous[1],
      sign = Math.sign(end[horizontal ? 0 : 1] - previous[horizontal ? 0 : 1]);
    body += txt(
      end[0] + (horizontal ? -sign * 20 : 18),
      end[1] + (horizontal ? -15 : -sign * 24),
      caption,
      21,
      `text-anchor="${horizontal && sign > 0 ? "end" : "start"}" class="arch-wire-label arch-mono"`,
    );
  });
  if (relation.label) {
    const [x, y, caption] = relation.label;
    body += txt(
      x,
      y,
      caption,
      21,
      'text-anchor="middle" class="arch-wire-label"',
    );
  }
  if (relation.relays) {
    for (const [x, y, code] of relation.relays) {
      const w = Math.max(44, code.length * 12 + 14);
      body += `<g class="arch-relay"><rect x="${x - w / 2}" y="${y - 14}" width="${w}" height="28" rx="4" fill="#fafcfe" stroke="${layer.color}" stroke-width="1.4"/>${txt(x, y + 1, code, 17, 'text-anchor="middle" class="arch-mono"')}</g>`;
    }
  }
  return `<g class="arch-relation${highlight ? " arch-relation-highlight" : ""}${expanded ? " arch-expanded-trunk" : ""}${relation.secondary ? " arch-secondary-relation" : ""}" ${hit ? `data-arch-edge="${relation.id}" role="button" tabindex="0" ${canExpandSignals(relation) ? `aria-expanded="${expanded}"` : ""} aria-label="${canExpandSignals(relation) ? "展开或收起细线：" : "选中 "}${escape(relation.title)}"` : 'aria-hidden="true"'} style="color:${layer.color}"><title>${escape(relation.title)}</title>${body}</g>`;
}

export function initArchitecture({ navigate }) {
  const root = document.querySelector("#architecture-view"),
    svg = document.querySelector("#architecture-svg"),
    viewport = document.querySelector("#architecture-viewport");
  const zoneLayer = document.createElement("div");
  zoneLayer.className = "architecture-zones";
  zoneLayer.innerHTML = `<div class="architecture-stage-tags" aria-hidden="true"></div><div class="architecture-stage-strip" aria-hidden="true"></div><div class="architecture-area-tags" aria-hidden="true"></div><div class="architecture-span-tags" aria-hidden="true"></div>`;
  svg.insertAdjacentElement("afterend", zoneLayer);
  const state = {
    config: "default",
    mode: "full",
    instructionCategory: "all",
    instruction: "",
    instructionFocus: null,
    scale: 1,
    x: 0,
    y: 0,
    selected: null,
    layers: defaultLayers(),
    pipelineLayer: false,
    pinned: [],
    expanded: new Set(),
    fit: "all",
    card: null,
    initialized: false,
    demoFitBefore: null,
    railWasClosed: false,
  };
  let width = 1000,
    height = 650,
    gesture = null,
    suppressClick = false,
    selectOrigin = null,
    editor = null,
    demo = null;
  // Pipeline stages are an optional reading layer. Off by default: the drawing
  // shows only modules and their connections. Cross-stage blocks (Fault Ctrl,
  // Regfile, the dispatch gates) and the wb0/wb1 completion path are never
  // forced into a stage, whatever this layer does.
  function applyPipelineLayer() {
    const on = !!state.pipelineLayer;
    root.classList.toggle("pipeline-on", on);
    svg.classList.toggle("pipeline-on", on);
    const button = document.querySelector("#architecture-pipeline-toggle");
    if (button) {
      button.setAttribute("aria-pressed", String(on));
      button.classList.toggle("is-on", on);
      button.title = on
        ? "隐藏流水级划分，只看模块与连接"
        : "显示流水级划分（IF / ID / EX）";
    }
    // Zone labels size themselves from the laid-out DOM, so a hidden layer has
    // to be measured again once it is actually rendered. The first pass runs
    // while the tags are still being un-hidden, so repeat it on the next frame.
    if (on && width) {
      const refit = () => (state.fit ? setFit(state.fit) : updateTransform());
      refit();
      requestAnimationFrame(() => {
        if (state.pipelineLayer) refit();
      });
    }
  }

  function renderZoneOverlay() {
    zoneLayer.querySelector(".architecture-stage-tags").innerHTML = stages
      .map(
        (stage) =>
          `<div class="arch-stage-tag stage-${stage.id}" data-stage="${stage.id}" style="--stage:${stage.color}" title="STAGE ${stage.order} · ${stage.title} · ${stage.label}${stage.meta ? ` · ${stage.meta}` : ""}"><span class="arch-stage-index">${stage.order}</span><span class="arch-stage-copy"><span class="arch-stage-title"><b>${stage.title}</b><em>${stage.label}</em></span><span class="arch-stage-meta">${stage.meta}</span></span></div>`,
      )
      .join("");
    zoneLayer.querySelector(".architecture-stage-strip").innerHTML =
      `<span class="arch-strip-head">PIPELINE</span>${stages
        .map(
          (stage) =>
            `<span class="arch-strip-entry stage-${stage.id}" data-stage="${stage.id}" style="--stage:${stage.color}"><b>${stage.order}</b>${stage.title}</span>`,
        )
        .join("")}`;
    const areaTitles = {
      control: "跨级控制 · Fault Ctrl / 派发门控 / 清位",
      execution: "EX 内的六个并行执行单元",
      writeback:
        "EX 完成逻辑 · wb0 五路结果选择 · wb1 LSU load · 非独立流水级",
      memory: "核外存储 · TCM / AXI / 地址选路",
    };
    zoneLayer.querySelector(".architecture-area-tags").innerHTML = [
      ["control", "CONTROL", "跨级 · Fault / 门控", "control", "fault"],
      ["execution", "EXECUTION", "6 个并行单元", "execute", "alu"],
      ["writeback", "WB PATH", "EX 完成 · wb0 / wb1", "writeback", "wb0"],
      ["memory", "MEMORY SYSTEM", "TCM · AXI · 8 modules", "memory", null, "memory"],
    ]
      .map(
        ([key, label, meta, tone, node, region]) =>
          `<div class="arch-area-tag tone-${tone}" data-area="${key}"${node ? ` data-node="${node}"` : ""}${region ? ` data-region="${region}"` : ""}${key === "execution" ? ' data-align="right"' : ""} title="${areaTitles[key]}"><i></i><b>${label}</b><small>${meta}</small></div>`,
      )
      .join("");
    zoneLayer.querySelector(".architecture-span-tags").innerHTML =
      `<div class="arch-span-tag" data-node="regfile" title="Regfile 的读口在 ID 锁存、操作数在 EX 使用，写口接收 wb0 / wb1">ID ⇄ EX</div>`;
  }
  function overlaps(a, b, gap = 2) {
    return (
      a.left < b.right + gap &&
      a.right > b.left - gap &&
      a.top < b.bottom + gap &&
      a.bottom > b.top - gap
    );
  }
  function layoutZones() {
    const k = state.scale;
    const strip = zoneLayer.querySelector(".architecture-stage-strip");
    // Below the point where three region tags would collide, or on a phone,
    // fall back to one compact legend instead of stacking labels on top of the
    // drawing. The full tags remain anchored to their shelves at normal zoom.
    const stripMode = width <= 720 || k < 0.085;
    strip.classList.toggle("hidden", !stripMode || state.fit === "memory");
    const stageBoxes = [];
    zoneLayer.querySelectorAll(".arch-stage-tag").forEach((tag) => {
      if (stripMode) {
        tag.classList.add("hidden");
        return;
      }
      const stage = stages.find((item) => item.id === tag.dataset.stage);
      if (!stage) {
        tag.classList.add("hidden");
        return;
      }
      const left = state.x + stage.x * k;
      const top = state.y + stage.y * k;
      const bottom = state.y + (stage.y + stage.h) * k;
      const visible =
        state.fit !== "memory" &&
        bottom > 40 &&
        top < height - 54 &&
        left >= 8 &&
        left < width - 8 &&
        left + stage.w * k > 8;
      tag.classList.toggle("hidden", !visible);
      if (!visible) return;
      tag.classList.toggle("is-compact", k < 0.26 || width < 1080);
      tag.classList.toggle("is-mini", width < 1280);
      tag.classList.toggle("is-detail", k >= 0.36 && width > 1180);
      const tagWidth = tag.offsetWidth || 104;
      const tagHeight = tag.offsetHeight || 28;
      // Never park a label on top of a module: walk down the stage's left
      // spine and use the first clear position. Top-left is preferred, then
      // the middle, then just inside the lower edge.
      if (left - tagWidth - 16 < 8) {
        tag.classList.add("hidden");
        return;
      }
      const center = (top + bottom) / 2;
      const tagLeft = left - 16 - tagWidth;
      const moduleBoxes = visibleNodes()
        .map((node) => node.body || node)
        .filter((body) => body.w > 0 && body.h > 0)
        .map((body) => ({
          left: state.x + body.x * k,
          right: state.x + (body.x + body.w) * k,
          top: state.y + body.y * k,
          bottom: state.y + (body.y + body.h) * k,
        }));
      const clear = (y) => {
        const rect = {
          left: tagLeft,
          right: left - 16,
          top: y,
          bottom: y + tagHeight,
        };
        return !moduleBoxes.some((body) => overlaps(rect, body, 3));
      };
      // Preferred reading: a small flag sitting on the stage's top-left
      // corner. It belongs to the shelf, but does not sit over the modules or
      // the horizontal bundles inside the stage. Fallbacks walk down the left
      // spine only when there is no room above.
      const candidates = [
        top - tagHeight,
        top + 10,
        center - tagHeight / 2,
        bottom - tagHeight - 10,
        bottom + 8,
      ];
      let ty = candidates.find(
        (y) => y >= 6 && y <= height - 46 && clear(y),
      );
      if (ty === undefined) ty = center - tagHeight / 2;
      const placedY = Math.max(70, Math.min(height - 46, ty));
      const above = placedY + tagHeight <= top + 1;
      tag.classList.toggle("is-above", above);
      tag.style.transform = `translate(${left - 16}px, ${placedY}px) translateX(-100%)`;
      stageBoxes.push(tag.getBoundingClientRect());
    });
    const shownNodes = new Set(visibleNodes().map((node) => node.id));
    const placedAreaTags = [];
    for (const tag of zoneLayer.querySelectorAll(".arch-area-tag")) {
      const node = tag.dataset.node ? nodeMap.get(tag.dataset.node) : null;
      if (tag.dataset.node && !shownNodes.has(tag.dataset.node)) {
        tag.classList.add("hidden");
        continue;
      }
      const region = tag.dataset.region
        ? regions.find((item) => item.id === tag.dataset.region)
        : null;
      const body = region || node?.body || node;
      if (!body) {
        tag.classList.add("hidden");
        continue;
      }
      let left = state.x + body.x * k + (region ? 18 : 0);
      let top =
        tag.dataset.area === "execution"
          ? state.y + (body.y + body.h) * k + 10
          : state.y + body.y * k + (region ? 16 : -24);
      if (tag.dataset.area === "control")
        top = state.y + body.y * k - 54;
      const bodyTop = state.y + body.y * k;
      const bodyBottom = state.y + (body.y + body.h) * k;
      const visible =
        left + (region ? body.w * k : 0) > 0 &&
        left < width &&
        bodyBottom > 70 &&
        bodyTop < height - 30;
      tag.classList.toggle("hidden", !visible);
      if (!visible) continue;
      const alignRight = tag.dataset.align === "right";
      const x = alignRight
        ? Math.min(width - 8, Math.max(150, left))
        : Math.max(8, Math.min(width - 150, left));
      tag.style.transform = `translate(${x}px, ${Math.max(70, Math.min(height - 50, top))}px)${alignRight ? " translateX(-100%)" : ""}`;
      placedAreaTags.push(tag);
    }
    // Region tags own the foreground. A functional annotation that would sit
    // on top of a stage index is removed instead of nudged into a wire.
    const accepted = [...stageBoxes];
    for (const tag of placedAreaTags) {
      if (tag.classList.contains("hidden")) continue;
      const box = tag.getBoundingClientRect();
      if (accepted.some((other) => overlaps(box, other))) {
        tag.classList.add("hidden");
      } else {
        accepted.push(box);
      }
    }
    for (const tag of zoneLayer.querySelectorAll(".arch-span-tag")) {
      const node = nodeMap.get(tag.dataset.node);
      const body = node?.body || node;
      if (!body) {
        tag.classList.add("hidden");
        continue;
      }
      const right = state.x + (body.x + body.w) * k;
      const top = state.y + body.y * k - 16;
      const visible =
        state.fit !== "memory" &&
        right > 0 &&
        right - 120 < width &&
        top > 60 &&
        top < height - 40;
      tag.classList.toggle("hidden", !visible);
      if (!visible) continue;
      tag.style.transform = `translate(${Math.max(8, Math.min(width - 8, right))}px, ${Math.max(70, Math.min(height - 40, top))}px) translateX(-100%)`;
      const box = tag.getBoundingClientRect();
      if (accepted.some((other) => overlaps(box, other))) tag.classList.add("hidden");
    }
  }
  renderZoneOverlay();
  const relationOf = (id) =>
    relationInMode(
      resolvedRelation(relationMap.get(id), state.config),
      state.mode,
    );
  const renderRelation = (relation, options = {}) =>
    wireMarkup(relation, state.config, {
      ...options,
      expanded: !editor?.active && state.expanded.has(relation.id),
      fanout: !editor?.active && state.expanded.has(relation.parent),
      selectedField:
        state.selected?.id === relation.id ? state.selected.field : null,
    });
  const activeRelations = () =>
    relationships
      .filter(
        (relation) =>
          (!relation.cacheOnly || state.config === "cache16") &&
          relationVisibleInMode(relation, state.mode),
      )
      .map((relation) => relationOf(relation.id));
  const visibleNodes = () =>
    nodes.filter((node) => nodeVisibleInMode(node, state.mode));
  const visibleRelations = () =>
    activeRelations().filter(
      (relation) => state.layers[relation.layer] !== "hidden",
    );
  const selectedOperand = () => {
    if (state.selected?.type !== "edge" || state.selected.field === null)
      return null;
    const relation = relationOf(state.selected.id);
    return relation.id === "operand-trunk" ||
      relation.parent === "operand-trunk"
      ? relation.fields[state.selected.field]?.name
      : null;
  };
  const operandConsumers = () =>
    visibleRelations().filter(
      (relation) =>
        (relation.id === "operand-trunk" ||
          relation.parent === "operand-trunk") &&
        relation.fields.some((field) => field.name === selectedOperand()),
    );
  const relatedIds = () => {
    if (!state.selected) return [];
    if (selectedOperand())
      return [
        ...new Set(
          operandConsumers().flatMap((relation) =>
            relation.id === "operand-trunk"
              ? relation.from
              : [...relation.from, ...relation.to],
          ),
        ),
      ];
    if (state.selected.type === "edge") {
      const relation = relationOf(state.selected.id);
      return [...relation.from, ...relation.to];
    }
    return [state.selected.id];
  };
  const relatedEdges = () => {
    if (!state.selected) return [];
    if (selectedOperand())
      return operandConsumers().map((relation) => relation.id);
    if (state.selected.type === "edge") {
      const selected = relationOf(state.selected.id);
      return visibleRelations()
        .filter(
          (relation) =>
            relation.id === selected.id ||
            relation.id === selected.parent ||
            relation.parent === selected.id,
        )
        .map((relation) => relation.id);
    }
    return visibleRelations()
      .filter((relation) =>
        [...relation.from, ...relation.to].includes(state.selected.id),
      )
      .map((relation) => relation.id);
  };

  function clearHover() {
    svg.classList.remove("has-hover");
    delete svg.dataset.hoverStage;
    svg
      .querySelectorAll(".hover-related, .hover-context")
      .forEach((element) => element.classList.remove("hover-related", "hover-context"));
    const layer = svg.querySelector("#architecture-hover");
    if (layer) layer.innerHTML = "";
  }
  // A shared command / operand trunk is one long spine, so highlighting the
  // whole relation for a single execution unit would also light up every
  // other unit's tap. Trim the hover overlay to the run between the source
  // stub and the hovered unit's own tap.
  function trunkHoverGeometry(trunk, branch) {
    const source = trunk.paths[0]?.[0];
    const base = trunk.paths[0]?.[1];
    const tap = branch.paths[0]?.[0];
    if (!source || !base || !tap) return null;
    if (Math.abs(base[1] - tap[1]) > 0.5) return null;
    return [source, [source[0], base[1]], [tap[0], tap[1]]]
      .filter(
        (point, index, points) =>
          !index ||
          point[0] !== points[index - 1][0] ||
          point[1] !== points[index - 1][1],
      );
  }
  function hoverNode(id) {
    clearHover();
    if (editor?.active || demo?.active || state.selected || state.instructionFocus) return;
    const hoverStage = { if: "if", id: "id", ex: "ex" }[nodeMap.get(id)?.group];
    if (hoverStage) svg.dataset.hoverStage = hoverStage;
    const relations = visibleRelations();
    const branchesByTrunk = new Map();
    for (const relation of relations) {
      if (!relation.parent) continue;
      if (!branchesByTrunk.has(relation.parent)) branchesByTrunk.set(relation.parent, []);
      branchesByTrunk.get(relation.parent).push(relation);
    }
    const related = new Set([id]);
    const edges = new Set();
    const contexts = new Set();
    const overlays = [];
    for (const relation of relations) {
      if (![...relation.from, ...relation.to].includes(id)) continue;
      const branches = branchesByTrunk.get(relation.id);
      // Only the far side of a shared bundle is related: highlighting every
      // peer on the near side would light up all six units for one feedback
      // or gate condition.
      const opposite = relation.from.includes(id)
        ? relation.to
        : relation.to.includes(id)
          ? relation.from
          : [];
      if (branches && relation.to.includes(id) && !relation.from.includes(id)) {
        const branch = branches.find((candidate) => candidate.to.includes(id));
        const geometry = branch && trunkHoverGeometry(relation, branch);
        if (branch && geometry) {
          contexts.add(relation.id);
          edges.add(branch.id);
          opposite.forEach((node) => related.add(node));
          overlays.push({ geometry, color: layerMap.get(relation.layer).color, relation: relation.id });
          continue;
        }
      }
      // Bundles with one path per endpoint (score_clear, gating, redirect) are
      // drawn as separate strokes; keep only the hovering unit's stroke bright.
      // Hovering the common source / sink still means the whole bundle.
      const commonSide =
        (relation.from.length === 1 && relation.from.includes(id)) ||
        (relation.to.length === 1 && relation.to.includes(id));
      if (relation.paths.length > 1 && opposite.length && !commonSide) {
        const body = nodeMap.get(id)?.body || nodeMap.get(id);
        const own = body
          ? relation.paths.filter((path) => {
              const onBody = ([x, y]) =>
                x >= body.x - 2 &&
                x <= body.x + body.w + 2 &&
                y >= body.y - 2 &&
                y <= body.y + body.h + 2;
              return onBody(path[0]) || onBody(path.at(-1));
            })
          : [];
        if (own.length && own.length < relation.paths.length) {
          contexts.add(relation.id);
          opposite.forEach((node) => related.add(node));
          own.forEach((geometry) =>
            overlays.push({
              geometry,
              color: layerMap.get(relation.layer).color,
              relation: relation.id,
            }),
          );
          continue;
        }
      }
      edges.add(relation.id);
      opposite.forEach((node) => related.add(node));
    }
    svg.classList.add("has-hover");
    svg.querySelectorAll("#architecture-nodes .arch-node").forEach((node) => {
      node.classList.toggle("hover-related", related.has(node.dataset.archNode));
    });
    svg.querySelectorAll("#architecture-edges .arch-relation").forEach((edge) => {
      const edgeId = edge.dataset.archEdge;
      edge.classList.toggle("hover-related", edges.has(edgeId));
      edge.classList.toggle("hover-context", contexts.has(edgeId));
    });
    const layer = svg.querySelector("#architecture-hover");
    if (layer) {
      layer.innerHTML = overlays
        .map(({ geometry, color, relation }) => {
          const d = geometry
            .map(([x, y], index) => `${index ? "L" : "M"} ${x} ${y}`)
            .join(" ");
          return `<g class="arch-hover-trunk" data-hover-relation="${relation}" style="color:${color}"><path class="arch-hover-casing" d="${d}"/><path class="arch-hover-line" d="${d}"/></g>`;
        })
        .join("");
    }
  }
  function buildDiagram() {
    clearHover();
    const selected = state.selected;
    const available = activeRelations();
    const edgeGroups = ["dim", "normal"]
      .map(
        (mode) =>
          `<g class="arch-edge-layer arch-layer-${mode}">${available
            .filter((relation) => state.layers[relation.layer] === mode)
            .map((relation) => renderRelation(relation))
            .join("")}</g>`,
      )
      .join("");
    svg.innerHTML =
      definitions() +
      `<rect width="100%" height="100%" class="arch-view-background"/><g id="architecture-world">${diagramBackground()}<g id="architecture-edges">${edgeGroups}</g><g id="architecture-hover" aria-hidden="true"></g><g id="architecture-instruction-highlight" aria-hidden="true"></g><g id="architecture-nodes">${visibleNodes()
        .map((node) => renderNode(node, state.config))
        .join(
          "",
        )}</g><g id="architecture-highlight"></g><g id="architecture-demo-paths" aria-hidden="true"></g><g id="architecture-demo-states" aria-hidden="true"></g><g id="architecture-editor-overlay"></g><g id="architecture-card"></g></g>`;
    svg
      .querySelectorAll(".arch-symbol")
      .forEach((symbol) =>
        symbol
          .querySelector(".symbol-interior text[font-weight]")
          ?.classList.add("arch-module-title"),
      );
    svg
      .querySelectorAll(
        '.arch-node[data-visual-kind="logic"], .arch-node[data-visual-kind="mux"]',
      )
      .forEach((node) =>
        node
          .querySelector("text[font-weight]")
          ?.classList.add("arch-helper-title"),
      );
    svg.dataset.config = state.config;
    svg.dataset.mode = state.mode;
    const nodeCount = document.querySelector("#architecture-count");
    if (nodeCount) {
      const shown = visibleNodes().filter((node) => node.moduleId);
      nodeCount.textContent = `${shown.filter((node) => node.group !== "memory").length} 核内 / ${shown.filter((node) => node.group === "memory").length} 核外`;
    }
    state.selected = selected;
    updateTransform();
    updateSelection();
    renderLayers();
    renderModeControls();
    renderInstructionControls();
    renderMinimap();
    demo?.refresh();
  }
  function updateTransform() {
    svg.classList.toggle("arch-overview", state.scale < 0.55);
    svg.dataset.fit = state.fit || "";
    svg.style.setProperty(
      "--arch-label-world",
      `${(window.innerWidth < 700 ? 9 : 12) / state.scale}px`,
    );
    svg
      .querySelector("#architecture-world")
      ?.setAttribute(
        "transform",
        `translate(${state.x} ${state.y}) scale(${state.scale})`,
      );
    document.querySelector("#architecture-zoom-value").textContent =
      `${Math.round(state.scale * 100)}%`;
    document
      .querySelectorAll("[data-arch-fit]")
      .forEach((button) =>
        button.classList.toggle("active", button.dataset.archFit === state.fit),
      );
    layoutZones();
    updateMinimapWindow();
    editor?.render();
    demo?.zoom();
  }
  function setFit(which, { bottomInset = null } = {}) {
    // The analysis console is a sibling below the viewport, not an overlay.
    // The camera uses the full viewport; only explicit callers reserve space.
    const reserved = bottomInset ?? 0;
    const usableHeight = Math.max(240, height - reserved);
    const nodesForFit =
      which === "memory"
        ? visibleNodes().filter((node) => node.group === "memory")
        : which === "core"
          ? visibleNodes().filter((node) => node.group !== "memory")
          : visibleNodes();
    const bounds = nodesForFit
      .map((node) => node.body || node)
      .reduce(
        (box, node) => [
          Math.min(box[0], node.x),
          Math.min(box[1], node.y),
          Math.max(box[2], node.x + node.w),
          Math.max(box[3], node.y + node.h),
        ],
        [Infinity, Infinity, -Infinity, -Infinity],
      );
    const pad = Math.max(150, Math.min(240, Math.min(width, height) * 0.16));
    const box =
      which === "demo"
        ? demoDiagramBounds(
            demo?.id || "add",
            activeRelations(),
            visibleNodes(),
            state.expanded,
          )
        : nodesForFit.length
          ? [bounds[0] - pad, bounds[1] - pad, bounds[2] - bounds[0] + pad * 2, bounds[3] - bounds[1] + pad * 2]
          : [0, 0, size.width, size.height];
    const margin = Math.min(20, width * 0.018);
    state.scale = Math.max(
      0.035,
      Math.min(
        1.6,
        (width - 2 * margin) / box[2],
        (usableHeight - 2 * margin) / box[3],
      ),
    );
    state.x = (width - box[2] * state.scale) / 2 - box[0] * state.scale;
    state.y = (usableHeight - box[3] * state.scale) / 2 - box[1] * state.scale;
    state.fit = which;
    updateTransform();
  }
  function zoomAt(factor, x = width / 2, y = height / 2) {
    const next = Math.min(2.4, Math.max(0.035, state.scale * factor));
    state.x = x - ((x - state.x) / state.scale) * next;
    state.y = y - ((y - state.y) / state.scale) * next;
    state.scale = next;
    state.fit = null;
    updateTransform();
  }
  function focusNode(id) {
    const node = nodeMap.get(id).body || nodeMap.get(id);
    state.scale = Math.max(
      0.3,
      Math.min(
        1.5,
        (width - 80) / (node.w + 240),
        (height - 60) / (node.h + 170),
      ),
    );
    state.x = width / 2 - (node.x + node.w / 2) * state.scale;
    state.y = height / 2 - (node.y + node.h / 2) * state.scale;
    state.fit = null;
    updateTransform();
  }
  function updateSelection() {
    const edges = relatedEdges(),
      ids = relatedIds();
    svg.classList.toggle("has-selection", !!state.selected);
    svg
      .querySelectorAll(".arch-relation[data-arch-edge]")
      .forEach((group) =>
        group.classList.toggle(
          "related",
          edges.includes(group.dataset.archEdge),
        ),
      );
    const selectedNet = selectedOperand();
    svg
      .querySelectorAll("#architecture-edges [data-arch-field]")
      .forEach((field) =>
        field.classList.toggle(
          "selected-field",
          selectedNet
            ? field.dataset.archNet === `operand:${selectedNet}`
            : state.selected?.type === "edge" &&
                field.closest("[data-arch-edge]").dataset.archEdge ===
                  state.selected.id &&
                Number(field.dataset.archField) === state.selected.field,
        ),
      );
    svg.querySelectorAll(".arch-node").forEach((group) => {
      group.classList.toggle("related", ids.includes(group.dataset.archNode));
      group.classList.toggle(
        "selected",
        state.selected?.type === "node" &&
          state.selected.id === group.dataset.archNode,
      );
      group.setAttribute(
        "aria-pressed",
        String(
          state.selected?.type === "node" &&
            state.selected.id === group.dataset.archNode,
        ),
      );
    });
    const highlight = svg.querySelector("#architecture-highlight");
    // Instruction focus stays visible while cards and fields are inspected.
    // The normal selection overlay includes every consumer of shared buses.
    highlight.innerHTML =
      state.instructionFocus && !editor?.active
        ? ""
        : edges
            .map((id) =>
              renderRelation(relationOf(id), {
                highlight: true,
                hit: false,
              }),
            )
            .join("");
    document
      .querySelector("#architecture-hint")
      .classList.toggle(
        "hidden",
        !!state.selected ||
          activeRelations().some((relation) => state.expanded.has(relation.id)),
      );
    const status = document.querySelector("#architecture-selection-status");
    status.textContent = state.selected
      ? state.selected.type === "node"
        ? titleOf(nodeMap.get(state.selected.id), state.config)
        : relationOf(state.selected.id).title
      : "选择模块或连线";
    renderCard();
    renderRelationshipList();
    renderSignalToolbar();
    applyInstructionFocus();
    editor?.render();
  }

  function applyInstructionFocus() {
    const focus = editor?.active ? null : state.instructionFocus;
    svg.classList.toggle("has-instruction", !!focus);
    svg.dataset.instruction = focus
      ? state.instruction || focus.category
      : "all";
    const role = (id, primary, context) =>
      primary.has(id) ? "primary" : context.has(id) ? "context" : "muted";
    svg
      .querySelectorAll("#architecture-nodes [data-arch-node]")
      .forEach((group) => {
        if (!focus) delete group.dataset.instructionRole;
        else
          group.dataset.instructionRole = role(
            group.dataset.archNode,
            focus.primaryNodes,
            focus.contextNodes,
          );
      });
    svg
      .querySelectorAll("#architecture-edges [data-arch-edge]")
      .forEach((group) => {
        const relation = relationOf(group.dataset.archEdge);
        if (!focus) delete group.dataset.instructionRole;
        else
          group.dataset.instructionRole =
            focus.primaryEdges.has(relation.id) &&
            partialFocusRelations.has(relation.id) &&
            (!state.expanded.has(relation.id) || relation.id === "score-clear")
              ? "partial"
              : role(relation.id, focus.primaryEdges, focus.contextEdges);
        group.querySelectorAll("[data-arch-field]").forEach((field) => {
          if (!focus) delete field.dataset.instructionRole;
          else
            field.dataset.instructionRole = operandRelevant(
              relation,
              relation.fields[Number(field.dataset.archField)],
              focus,
            )
              ? ["operand-trunk", "score-clear"].includes(relation.id)
                ? "partial"
                : "primary"
              : "muted";
        });
      });
    svg.querySelector("#architecture-instruction-highlight").innerHTML = focus
      ? visibleRelations()
          .filter(
            (relation) =>
              focus.primaryEdges.has(relation.id) &&
              partialFocusRelations.has(relation.id) &&
              (!state.expanded.has(relation.id) ||
                ["operand-trunk", "score-clear"].includes(relation.id)),
          )
          .map((relation) =>
            wireMarkup(
              {
                ...relation,
                paths: instructionPaths(relation, focus),
                label: null,
                junctionPaths: [],
              },
              state.config,
              {
                highlight: true,
                hit: false,
                expanded:
                  ["operand-trunk", "score-clear"].includes(relation.id) &&
                  state.expanded.has(relation.id),
                operandFocus: (branch, field) =>
                  operandRelevant(branch, field, focus),
                selectedField: relation.fields.findIndex(
                  (field) => field.name === selectedOperand(),
                ),
              },
            ),
          )
          .join("")
      : "";
  }

  function renderInstructionControls() {
    const focus = state.instructionFocus;
    document.querySelector("#architecture-instruction-categories").innerHTML =
      instructionCategories
        .map(
          (category) =>
            `<button type="button" data-arch-category="${category.id}" class="${state.instructionCategory === category.id ? "active" : ""}" aria-pressed="${state.instructionCategory === category.id}">${category.label}${category.id === "all" ? "" : `<small>${instructions.filter((item) => item.category === category.id).length}</small>`}</button>`,
        )
        .join("");
    const select = document.querySelector("#architecture-instruction");
    const categories = instructionCategories.filter(
      (category) =>
        category.id !== "all" &&
        (state.instructionCategory === "all" ||
          state.instructionCategory === category.id),
    );
    select.innerHTML = `<option value="">${state.instructionCategory === "all" ? "选择具体指令（48 条 RV32IM + CSR 示例）" : "本类全部指令"}</option>${categories
      .map(
        (category) =>
          `<optgroup label="${category.label}">${instructions
            .filter((item) => item.category === category.id)
            .map((item) => `<option value="${item.name}">${item.name}</option>`)
            .join("")}</optgroup>`,
      )
      .join("")}`;
    select.value = state.instruction;
    const description = document.querySelector(
      "#architecture-instruction-description",
    );
    description.innerHTML = `${focus ? `<strong>${escape(focus.title)}</strong><span>${escape(focus.detail)}</span>` : "选择指令类别或具体指令，在整核图中查看关联模块与路径。"}${focus?.exception && state.mode === "normal" ? '<span class="architecture-instruction-exception">当前隐藏异常处理，系统指令的后半段路径未显示。<button type="button" data-arch-mode="full">显示异常处理</button></span>' : ""}${editor?.active && focus ? "<span>编辑布局时暂停指令淡化，完成编辑后恢复。</span>" : ""}`;
    document
      .querySelector("#architecture-instruction-legend")
      .classList.toggle("hidden", !focus);
  }

  function setInstruction(category, name = "") {
    if (!instructionCategories.some((item) => item.id === category)) return;
    if (demo?.active) demo.exit();
    state.instructionCategory = category;
    state.instruction = name;
    state.instructionFocus = instructionFocus(category, name);
    state.selected = null;
    state.card = null;
    buildDiagram();
  }
  function select(type, id, { field = null } = {}) {
    clearHover();
    state.selected = { type, id, field };
    selectOrigin = document.activeElement;
    if (editor?.active) {
      state.card = null;
      if (
        type === "edge" &&
        state.layers[relationMap.get(id).layer] === "hidden"
      ) {
        state.layers[relationMap.get(id).layer] = "normal";
        buildDiagram();
        return;
      }
      updateSelection();
      return;
    }
    const node = type === "node" ? nodeMap.get(id) : null;
    const relation = type === "edge" ? relationOf(id) : null;
    const focus = node
      ? [node.x + node.w * 0.7, node.y + 30]
      : relation.paths[0][Math.floor(relation.paths[0].length / 2)];
    const seenLeft = -state.x / state.scale,
      seenTop = -state.y / state.scale;
    const cardScale =
      Math.min(1.2, (width - 32) / 470, 360 / 470) / state.scale;
    const cardWidth = 470 * cardScale;
    const cardHeight =
      (type === "node" ? (demo?.moduleDetails(id) ? 760 : 420) : 520) *
      cardScale;
    state.card = {
      x: Math.max(
        seenLeft + 20 / state.scale,
        Math.min(
          focus[0] + 80,
          seenLeft + width / state.scale - cardWidth - 25 / state.scale,
        ),
      ),
      y: Math.max(
        seenTop + 20 / state.scale,
        Math.min(
          focus[1] + 35,
          seenTop + height / state.scale - cardHeight - 25 / state.scale,
        ),
      ),
      scale: cardScale,
      height: cardHeight,
    };
    updateSelection();
  }
  function clearSelection() {
    state.selected = null;
    state.card = null;
    updateSelection();
    if (selectOrigin?.isConnected) selectOrigin.focus({ preventScroll: true });
  }
  function toggleSignals(id) {
    if (editor?.active) return;
    let relation = relationOf(id);
    // A fully expanded fanout is one continuous view. Collapse it as a unit;
    // when its trunk is closed, individual branches remain independently openable.
    if (state.expanded.has(relation.parent))
      relation = relationOf(relation.parent);
    if (!canExpandSignals(relation)) return;
    const ids = signalBranches(relation);
    const collapse = ids.every((id) => state.expanded.has(id));
    ids.forEach((id) =>
      collapse ? state.expanded.delete(id) : state.expanded.add(id),
    );
    state.card = null;
    state.selected = { type: "edge", id: relation.id, field: null };
    buildDiagram();
    svg
      .querySelector(`[data-arch-edge="${relation.id}"]`)
      ?.focus({ preventScroll: true });
  }
  function focusSignals(id) {
    const relation = relationOf(id);
    const box = signalFocusBox(relation, {
      fanout: state.expanded.has(relation.parent),
    });
    state.scale = Math.min(1.5, (width - 70) / box.w, (height - 70) / box.h);
    state.x = width / 2 - (box.x + box.w / 2) * state.scale;
    state.y = height / 2 - (box.y + box.h / 2) * state.scale;
    state.fit = null;
    updateTransform();
  }
  function renderSignalToolbar() {
    const toolbar = document.querySelector("#architecture-signal-toolbar");
    const relation =
      state.selected?.type === "edge" && relationOf(state.selected.id);
    const selected = relation && canExpandSignals(relation);
    const expandedCount = activeRelations().filter(
      (item) => state.expanded.has(item.id) && !item.bus,
    ).length;
    const focusButton = document.querySelector("#architecture-focus-signals");
    focusButton.classList.toggle("hidden", !!editor?.active || !expandedCount);
    document
      .querySelector("#architecture-collapse-signals")
      .classList.toggle("hidden", !!editor?.active || !expandedCount);
    focusButton.dataset.archFocusSignals = selected
      ? relation.id
      : activeRelations().find((item) => state.expanded.has(item.id))?.id ||
        "cmd-trunk";
    toolbar.classList.toggle(
      "hidden",
      !!editor?.active || (!expandedCount && !selected),
    );
    const family =
      selected &&
      (state.expanded.has(relation.parent) ? relation.parent : relation.id);
    const hint =
      family === "cmd-trunk"
        ? "每个目标的独立信号在自己的分支离开主干；点击细线查看字段"
        : family === "operand-trunk"
          ? "rs1 / rs2 各一根共享总线；圆点是实际分接点，CSR 只接 rs1"
          : "点细线查看字段；滚轮放大读名称与位宽";
    const openFamily =
      ["cmd-trunk", "operand-trunk"].includes(family) &&
      state.expanded.has(family);
    toolbar.innerHTML = `<div><strong>${expandedCount} 组细线已展开</strong><span>${hint}</span></div><div class="architecture-signal-actions">${selected ? `<button data-arch-expand-signals="${relation.id}">${openFamily ? "收起整组" : signalBranches(relation).every((id) => state.expanded.has(id)) ? "收起这组" : "展开这组"}</button><button data-arch-focus-signals="${relation.id}">放大这组细线</button><button data-arch-pin="${relation.id}">查看接口表 ↓</button>` : ""}<button data-arch-collapse-signals>收起全部细线</button></div>`;
  }
  function renderCard() {
    const target = svg.querySelector("#architecture-card");
    if (editor?.active || !state.selected || !state.card) {
      target.innerHTML = "";
      delete target.dataset.selection;
      workbench?.setRailContent({
        title: demo?.active ? "周期信息" : "上下文信息",
        html: demo?.active
          ? ""
          : '<p class="architecture-info-empty">点击画布中的模块或连线，这里会显示它的职责、接口字段和当前周期的状态。</p>',
      });
      workbench?.setRailHint("展开模块信息");
      return;
    }
    const { type, id } = state.selected,
      node = type === "node" ? nodeMap.get(id) : null;
    const module = node && resolvedModule(node, state.config),
      relation = type === "edge" && relationOf(id);
    const field =
      relation && state.selected.field !== null
        ? relation.fields[state.selected.field]
        : null;
    const title = field
      ? field.name
      : node
        ? titleOf(node, state.config)
        : relation.title;
    const extra = node
      ? `${demo?.moduleDetails(id) || ""}<p>${escape(module?.summary || node.summary)}</p><div class="arch-card-badges"><span>${escape(module?.stage || (node.kind === "port" ? "TOP 接口" : "core.v 组合逻辑"))}</span>${module ? `<span>${escape(families[module.family].label)}</span>` : ""}</div><div class="arch-card-actions"><button data-arch-focus-node="${id}">聚焦模块</button>${module ? `<button data-catalog-open="${module.id}">查看模块详情 ↗</button>` : ""}</div>${id === "dispatch" ? '<button class="arch-card-secondary" data-arch-expand-signals="cmd-trunk">展开六路派发细线</button><button class="arch-card-secondary" data-arch-expand-all>查看六路接口表 ↓</button>' : id === "lsu" ? '<button class="arch-card-secondary" data-arch-open-demo>查看 Dispatch ↔ LSU 演示 ↗</button>' : ""}`
      : `${field ? `<div class="arch-card-badges"><span>${escape(field.width)} bit</span><span>${field.flow === "←" ? "in" : field.flow === "↔" ? "in / out" : "out"} · 相对 ${escape(titleOf(nodeMap.get(relation.from[0]), state.config))}</span></div>` : ""}<p>${escape(relation.note)}</p><div class="arch-card-fields">${relation.fields
          .slice(0, 3)
          .map((field) => `<code>${escape(field.name)}</code>`)
          .join(
            "",
          )}${relation.fields.length > 3 ? `<small>另有 ${relation.fields.length - 3} 项字段</small>` : ""}</div><div class="arch-card-actions">${canExpandSignals(relation) ? `<button data-arch-expand-signals="${id}">${signalBranches(relation).every((branch) => state.expanded.has(branch)) ? "收起细线" : "展开细线"}</button>` : ""}<button data-arch-pin="${id}">查看接口表 ↓</button><a href="${rtlBase}${nodeMap.get(relation.from[0])?.group === "memory" ? "top.v" : "core/core.v"}" target="_blank" rel="noopener noreferrer">RTL 来源 ↗</a></div>`;
    const identity = `${type}:${id}`;
    const previousScroll =
      target.dataset.selection === identity
        ? target.querySelector(".arch-selection-card")?.scrollTop || 0
        : 0;
    target.dataset.selection = identity;
    target.innerHTML = `<foreignObject x="${state.card.x}" y="${state.card.y}" width="${470 * state.card.scale}" height="${state.card.height}" class="arch-card-object"><div xmlns="http://www.w3.org/1999/xhtml" class="arch-selection-card" style="transform:scale(${state.card.scale});transform-origin:top left"><header data-arch-card-handle><span>${type === "node" ? "MODULE" : "CONNECTION"}</span><button data-arch-clear aria-label="关闭选择卡片">×</button></header><div class="arch-card-body"><h3>${escape(title)}</h3>${extra}</div></div></foreignObject>`;
    target.querySelector(".arch-selection-card").scrollTop = previousScroll;
    workbench?.setRailContent({
      title: type === "node" ? "模块信息" : "信号信息",
      html: `<h3>${escape(title)}</h3>${extra}`,
    });
    workbench?.setRailHint(
      `${type === "node" ? "展开模块信息" : "展开信号信息"}：${title}`,
    );
    // The rail and the in-canvas card carry the same content. When the rail is
    // open it owns the detail, so the canvas stays clear of a second copy.
    if (workbench?.snapshot().railOpen) {
      target.innerHTML = "";
      delete target.dataset.selection;
      return;
    }
  }
  function renderLayers() {
    document.querySelector("#architecture-layer-controls").innerHTML = layers
      .map(
        (layer) =>
          `<button data-arch-layer="${layer.id}" aria-label="${layer.label}，当前${{ normal: "前层", dim: "底层", hidden: "隐藏" }[state.layers[layer.id]]}"><i style="--layer-color:${layer.color};--layer-dash:${layer.dash ? "dashed" : "solid"}"></i><span>${layer.label}</span><small>${{ normal: "前层", dim: "底层", hidden: "隐藏" }[state.layers[layer.id]]}</small></button>`,
      )
      .join("");
  }
  function renderModeControls() {
    document.querySelectorAll("[data-arch-mode]").forEach((button) => {
      const active = button.dataset.archMode === state.mode;
      button.classList.toggle("active", active);
      button.setAttribute("aria-pressed", String(active));
    });
  }
  function setMode(mode) {
    if (!["full", "normal"].includes(mode) || state.mode === mode) return;
    state.mode = mode;
    state.selected = null;
    state.card = null;
    buildDiagram();
    renderDock();
    renderModeControls();
  }
  function renderRelationshipList() {
    const box = document.querySelector("#architecture-relation-list");
    if (!box) return;
    const items =
      state.selected?.type === "node"
        ? activeRelations().filter((relation) =>
            [...relation.from, ...relation.to].includes(state.selected.id),
          )
        : [];
    box.innerHTML = items.length
      ? `<div class="side-label">相关连接 · ${items.length}</div>${items
          .slice(0, 12)
          .map(
            (relation) =>
              `<button data-arch-select-edge="${relation.id}"><i style="background:${layerMap.get(relation.layer).color}"></i>${escape(relation.parent ? `${relation.layer === "operand" ? "操作数" : "派发"} → ${titleOf(nodeMap.get(relation.to[0]), state.config)}` : relation.title.split("·").at(-1).trim())}</button>`,
          )
          .join("")}`
      : "<p>选中模块，查看它的相关连接。点击线束可展开接口。</p>";
  }
  function renderMinimap() {
    const mini = document.querySelector("#architecture-minimap");
    mini.setAttribute("viewBox", `0 0 ${size.width} ${size.height}`);
    mini.innerHTML = `<rect width="${size.width}" height="${size.height}" fill="#f1f5f8"/>${regions.map((region) => `<rect x="${region.x}" y="${region.y}" width="${region.w}" height="${region.h}" fill="#e6edf3" stroke="#b4c5d1" stroke-width="10"/>`).join("")}${visibleNodes()
      .map(
        (node) =>
          `<rect x="${node.x + node.w * 0.15}" y="${node.y + node.h * 0.1}" width="${node.w * 0.7}" height="${node.h * 0.8}" fill="${resolvedModule(node, state.config) ? families[resolvedModule(node, state.config).family].color : "#9eafbb"}" opacity=".58"/>`,
      )
      .join(
        "",
      )}<rect id="architecture-mini-window" fill="#6699bb20" stroke="#4d7da0" stroke-width="24"/>`;
    updateMinimapWindow();
  }
  function updateMinimapWindow() {
    const window = document.querySelector("#architecture-mini-window");
    if (!window) return;
    window.setAttribute("x", -state.x / state.scale);
    window.setAttribute("y", -state.y / state.scale);
    window.setAttribute("width", width / state.scale);
    window.setAttribute("height", height / state.scale);
  }
  function pin(id, { scroll = true } = {}) {
    const relation = relationOf(id);
    if (relation.id === "cmd-trunk") {
      state.pinned = [
        ...new Set([
          ...state.pinned,
          ...executionUnits.map((unit) => `cmd-${unit}`),
        ]),
      ];
    } else if (!state.pinned.includes(id)) state.pinned.push(id);
    renderDock();
    if (scroll)
      document.querySelector("#architecture-interface-dock").scrollIntoView({
        behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
          ? "instant"
          : "smooth",
        block: "start",
      });
  }
  function renderDock() {
    const dock = document.querySelector("#architecture-interface-dock");
    const activeIds = new Set(activeRelations().map((relation) => relation.id));
    const visiblePinned = state.pinned.filter((id) => activeIds.has(id));
    dock.classList.toggle("hidden", visiblePinned.length === 0);
    document.querySelector("#architecture-interface-count").textContent =
      visiblePinned.length ? `${visiblePinned.length} 条` : "";
    document.querySelector("#architecture-interface-cards").innerHTML =
      visiblePinned
        .map((id) => {
          const relation = relationOf(id),
            from = titleOf(nodeMap.get(relation.from[0]), state.config),
            to = relation.to
              .map((target) => titleOf(nodeMap.get(target), state.config))
              .join(" / ");
          return `<article class="architecture-interface-card" data-arch-detail="${id}" style="--connection-color:${layerMap.get(relation.layer).color}"><header><div><span class="eyebrow">${escape(relation.id.toUpperCase())}</span><h3>${escape(relation.title)}</h3></div><button data-arch-unpin="${id}" aria-label="收起 ${escape(relation.title)}">×</button></header><div class="architecture-detail-link"><span>${escape(from)}</span><div><i></i><i></i><i></i><b>${relation.duplex ? "↔" : "→"}</b></div><span>${escape(to)}</span></div><p>${escape(relation.note)}</p><div class="architecture-table-scroll"><table><caption>方向以 ${escape(from)} 为参照；成组字段以斜线分隔。</caption><thead><tr><th>信号 / 条件</th><th>方向</th><th>位宽</th><th>角色</th></tr></thead><tbody>${relation.fields.map((field) => `<tr><td><code>${escape(field.name)}</code></td><td>${field.flow === "←" ? "in" : field.flow === "↔" ? "in / out" : "out"}</td><td>${escape(field.width)}</td><td>${{ data: "数据", valid: "有效", ready: "就绪", control: "控制" }[field.role] || "控制"}</td></tr>`).join("")}</tbody></table></div><footer><button data-arch-select-edge="${id}">在图中选中</button><a href="${rtlBase}${nodeMap.get(relation.from[0])?.group === "memory" ? "top.v" : "core/core.v"}" target="_blank" rel="noopener noreferrer">查看 RTL ↗</a></footer></article>`;
        })
        .join("");
  }

  document.querySelector("#architecture-side-nav").innerHTML =
    `<div class="side-label">阅读区域</div><nav class="architecture-read-nav" aria-label="架构阅读区域"><button data-arch-fit="core">IF / ID / EX</button><button data-arch-fit="all">整核与核外集成</button><button data-arch-fit="memory">TCM / Cache / AXI</button><button data-arch-expand-all>Dispatch 六路接口</button></nav><div class="architecture-side-separator"></div><div id="architecture-relation-list"></div>`;
  document.addEventListener("click", (event) => {
    const button = event.target.closest(
      "[data-arch-fit],[data-arch-mode],[data-arch-category],[data-arch-action],[data-arch-zoom],[data-arch-layer],[data-arch-node],[data-arch-field],[data-arch-edge],[data-arch-clear],[data-arch-focus-node],[data-arch-pin],[data-arch-unpin],[data-arch-expand-all],[data-arch-clear-details],[data-arch-select-edge],[data-arch-open-demo],[data-arch-expand-signals],[data-arch-focus-signals],[data-arch-collapse-signals]",
    );
    if (!button || root.classList.contains("hidden")) return;
    if (suppressClick && button.closest("svg")) {
      suppressClick = false;
      return;
    }
    const data = button.dataset;
    if (data.archMode) setMode(data.archMode);
    else if (data.archCategory) {
      setInstruction(data.archCategory);
      document
        .querySelector(`[data-arch-category="${data.archCategory}"]`)
        ?.focus();
    } else if (data.archFit) setFit(data.archFit);
    else if (data.archExpandSignals) toggleSignals(data.archExpandSignals);
    else if (data.archFocusSignals) focusSignals(data.archFocusSignals);
    else if ("archCollapseSignals" in data) {
      state.expanded.clear();
      state.selected = null;
      state.card = null;
      buildDiagram();
    } else if ("archField" in data)
      select("edge", button.closest("[data-arch-edge]").dataset.archEdge, {
        field: Number(data.archField),
      });
    else if (data.archZoom) zoomAt(data.archZoom === "in" ? 1.25 : 0.8);
    else if (data.archLayer) {
      state.layers[data.archLayer] = {
        normal: "dim",
        dim: "hidden",
        hidden: "normal",
      }[state.layers[data.archLayer]];
      if (
        state.selected?.type === "edge" &&
        state.layers[relationMap.get(state.selected.id).layer] === "hidden"
      )
        state.selected = null;
      buildDiagram();
      document.querySelector(`[data-arch-layer="${data.archLayer}"]`)?.focus();
    } else if (data.archAction === "pipeline") {
      state.pipelineLayer = !state.pipelineLayer;
      applyPipelineLayer();
    } else if (data.archAction === "layers") {
      const panel = document.querySelector("#architecture-layers");
      panel.classList.toggle("hidden");
      document
        .querySelector("[aria-controls='architecture-layers']")
        .setAttribute(
          "aria-expanded",
          String(!panel.classList.contains("hidden")),
        );
    } else if (data.archAction === "reset-layers") {
      state.layers = defaultLayers();
      buildDiagram();
    } else if (data.archAction === "fullscreen") {
      const frame = document.querySelector("#architecture-frame");
      if (document.fullscreenElement) document.exitFullscreen();
      else frame.requestFullscreen?.().catch(() => {});
    } else if ("archClear" in data) clearSelection();
    else if (data.archFocusNode) {
      focusNode(data.archFocusNode);
      select("node", data.archFocusNode);
    } else if (data.archPin) pin(data.archPin);
    else if (data.archUnpin) {
      state.pinned = state.pinned.filter((id) => id !== data.archUnpin);
      renderDock();
    } else if ("archClearDetails" in data) {
      state.pinned = [];
      renderDock();
    } else if ("archExpandAll" in data) pin("cmd-trunk");
    else if (data.archSelectEdge) {
      const relation = relationOf(data.archSelectEdge);
      state.layers[relation.layer] = "normal";
      buildDiagram();
      setFit(
        relation.to.every((target) => nodeMap.get(target).group === "memory")
          ? "memory"
          : "core",
      );
      select("edge", relation.id);
      document
        .querySelector("#architecture-frame")
        .scrollIntoView({ behavior: "smooth", block: "start" });
    } else if ("archOpenDemo" in data) navigate("connections");
    else if (data.archNode) select("node", data.archNode);
    else if (data.archEdge) {
      if (!editor?.active && canExpandSignals(relationOf(data.archEdge)))
        toggleSignals(data.archEdge);
      else select("edge", data.archEdge);
    }
  });
  document
    .querySelector("#architecture-instruction")
    .addEventListener("change", (event) => {
      const name = event.target.value;
      const instruction = instructions.find((item) => item.name === name);
      setInstruction(instruction?.category || state.instructionCategory, name);
    });
  document
    .querySelector("#architecture-config")
    .addEventListener("change", (event) => {
      editor?.cancelDrag();
      state.config = event.target.value;
      state.pinned = state.pinned.filter(
        (id) => !relationMap.get(id).cacheOnly || state.config === "cache16",
      );
      if (
        state.selected?.type === "edge" &&
        relationMap.get(state.selected.id).cacheOnly &&
        state.config === "default"
      )
        state.selected = null;
      buildDiagram();
      renderDock();
    });
  svg.addEventListener(
    "wheel",
    (event) => {
      if (event.target.closest("foreignObject")) return;
      event.preventDefault();
      const rect = svg.getBoundingClientRect();
      zoomAt(
        Math.exp(-Math.max(-200, Math.min(200, event.deltaY)) * 0.0015),
        event.clientX - rect.left,
        event.clientY - rect.top,
      );
    },
    { passive: false },
  );
  svg.addEventListener("dblclick", (event) => {
    const node = event.target.closest("[data-arch-node]");
    if (node) {
      event.preventDefault();
      focusNode(node.dataset.archNode);
      select("node", node.dataset.archNode);
    }
  });
  svg.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 && event.button !== 1) return;
    const handle = event.target.closest("[data-arch-card-handle]");
    if (
      event.target.closest("foreignObject") &&
      (!handle || event.target.closest("button"))
    )
      return;
    if (
      event.target.closest("[data-arch-node],[data-arch-edge]") &&
      event.button !== 1
    )
      return;
    gesture = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      tx: state.x,
      ty: state.y,
      card: handle && { ...state.card },
      moved: false,
    };
    svg.setPointerCapture(event.pointerId);
    svg.classList.add("dragging");
  });
  svg.addEventListener("pointermove", (event) => {
    if (!gesture || event.pointerId !== gesture.id) return;
    const dx = event.clientX - gesture.x,
      dy = event.clientY - gesture.y;
    if (Math.abs(dx) + Math.abs(dy) > 4) gesture.moved = true;
    if (gesture.card) {
      state.card = {
        ...gesture.card,
        x: gesture.card.x + dx / state.scale,
        y: gesture.card.y + dy / state.scale,
      };
      const card = svg.querySelector(".arch-card-object");
      card.setAttribute("x", state.card.x);
      card.setAttribute("y", state.card.y);
    } else {
      state.x = gesture.tx + dx;
      state.y = gesture.ty + dy;
      state.fit = null;
      updateTransform();
    }
  });
  const endGesture = (event) => {
    if (!gesture || gesture.id !== event.pointerId) return;
    suppressClick = gesture.moved;
    gesture = null;
    svg.classList.remove("dragging");
    if (svg.hasPointerCapture(event.pointerId))
      svg.releasePointerCapture(event.pointerId);
  };
  svg.addEventListener("pointerup", endGesture);
  svg.addEventListener("pointercancel", endGesture);
  svg.addEventListener("click", (event) => {
    if (
      event.target.closest(
        "[data-arch-node],[data-arch-edge],foreignObject,#architecture-editor-overlay",
      )
    )
      return;
    if (!suppressClick) clearSelection();
    suppressClick = false;
  });
  document.addEventListener("keydown", (event) => {
    if (
      root.classList.contains("hidden") ||
      document.querySelector("#catalog-detail").open ||
      document.querySelector("#architecture-internal-detail")?.open
    )
      return;
    if (event.key === "Escape") clearSelection();
    if (
      event.target === svg &&
      [
        "+",
        "=",
        "-",
        "0",
        "ArrowLeft",
        "ArrowRight",
        "ArrowUp",
        "ArrowDown",
      ].includes(event.key)
    ) {
      event.preventDefault();
      if (["+", "="].includes(event.key)) zoomAt(1.25);
      else if (event.key === "-") zoomAt(0.8);
      else if (event.key === "0") setFit("core");
      else {
        state.x +=
          event.key === "ArrowLeft" ? 70 : event.key === "ArrowRight" ? -70 : 0;
        state.y +=
          event.key === "ArrowUp" ? 70 : event.key === "ArrowDown" ? -70 : 0;
        state.fit = null;
        updateTransform();
      }
    }
  });
  const mini = document.querySelector("#architecture-minimap");
  mini.addEventListener("click", (event) => {
    const bounds = mini.getBoundingClientRect();
    const mx = ((event.clientX - bounds.left) / bounds.width) * size.width,
      my = ((event.clientY - bounds.top) / bounds.height) * size.height;
    state.x = width / 2 - mx * state.scale;
    state.y = height / 2 - my * state.scale;
    state.fit = null;
    updateTransform();
  });
  mini.addEventListener("keydown", (event) => {
    if (["Enter", " "].includes(event.key)) {
      event.preventDefault();
      setFit("all");
    }
  });
  svg.addEventListener("pointerover", (event) => {
    const node = event.target.closest?.(".arch-node");
    if (node && svg.contains(node)) hoverNode(node.dataset.archNode);
    else if (!event.target.closest?.(".arch-selection-card")) clearHover();
  });
  svg.addEventListener("pointerleave", clearHover);
  const frame = viewport.parentElement;
  const workbench = createArchitectureWorkbench({ root });
  new ResizeObserver(() => {
    if (!viewport.clientWidth || !viewport.clientHeight) return;
    const oldW = width,
      oldH = height;
    width = viewport.clientWidth;
    height = viewport.clientHeight;
    svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
    if (state.fit) setFit(state.fit);
    else {
      state.x += (width - oldW) / 2;
      state.y += (height - oldH) / 2;
      updateTransform();
    }
  }).observe(viewport);
  editor = createArchitectureEditor({
    root,
    svg,
    nodes,
    relationships,
    size,
    revision,
    getView: () => ({ x: state.x, y: state.y, scale: state.scale }),
    getConfig: () => state.config,
    getSelection: () => state.selected,
    select,
    clearSelection,
    redraw: buildDiagram,
    focusBox(box) {
      state.scale = Math.min(
        1.5,
        (width - 90) / Math.max(250, box.w + 200),
        (height - 90) / Math.max(250, box.h + 200),
      );
      state.x = width / 2 - (box.x + box.w / 2) * state.scale;
      state.y = height / 2 - (box.y + box.h / 2) * state.scale;
      state.fit = null;
      updateTransform();
    },
  });
  demo = createArchitecturePlayback({
    root,
    svg,
    getContext: () => ({
      relations: activeRelations(),
      nodes: visibleNodes(),
      expanded: state.expanded,
      layers: state.layers,
      scale: state.scale,
      editing: !!editor?.active,
    }),
    prepare(example) {
      const inspected =
        document.querySelector("#architecture-internal-detail")?.open &&
        state.selected?.type === "node"
          ? state.selected.id
          : null;
      setInstruction(example.category, example.mnemonic);
      // Entering playback only changes the top workspace mode. The camera is
      // left exactly as the reader had it, so switching modes never rescales
      // or relayouts the canvas; "路径" still fits the demo path on demand.
      workbench?.setMode("analysis");
      // The cycle detail lives in the rail; open it for playback and restore
      // the reader's previous rail state on exit.
      if (workbench && !workbench.snapshot().railOpen) {
        state.railWasClosed = true;
        workbench.setRail(true);
      }
      if (inspected) select("node", inspected);
    },
    onFrame: renderCard,
    onExit() {
      // Leaving playback restores the console; the camera is untouched.
      workbench?.setMode("console");
      if (state.railWasClosed) {
        state.railWasClosed = false;
        workbench?.setRail(false);
      }
    },
  });
  buildDiagram();
  applyPipelineLayer();
  return {
    exploreLesson(caseId, cycle) {
      editor?.deactivate();
      demo.openLesson(caseId, cycle);
    },
    resetDemo() {
      demo.reset();
    },
    deactivate() {
      demo.pause("离开整核图，播放已暂停");
      demo.closeInspector();
    },
    workbench,
    resetWorkbench() {
      workbench?.reset();
    },
    activate() {
      if (!state.initialized) {
        width = viewport.clientWidth || 1000;
        height = viewport.clientHeight || 650;
        svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
        state.initialized = true;
        setFit(window.innerWidth < 1100 ? "core" : "all");
      }
    },
  };
}
