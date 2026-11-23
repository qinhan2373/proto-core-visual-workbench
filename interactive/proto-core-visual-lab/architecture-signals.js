import { colors, escape } from "./modules.js";
import { relationships } from "./architecture-model.js";
import {
  isFanoutTrunk,
  commandFanoutGeometry,
  operandFanoutGeometry,
  operandFocusGeometry,
  fanoutBounds,
} from "./architecture-fanout.js";

// Any relationship with modelled fields can be opened from its compact
// semantic line.  Trunks still expand as a group of child branches (below),
// while ordinary interfaces use their own field-level rendering.
export const canExpandSignals = (relation) => Boolean(relation?.fields?.length);

export function signalBranches(relation) {
  if (relation.parent || relation.detail?.mode === "routed")
    return [relation.id];
  const branches = relationships
    .filter((r) => r.parent === relation.id)
    .map((r) => r.id);
  return branches.length ? [relation.id, ...branches] : [relation.id];
}

function fanoutGeometry(relation) {
  const trunk = relation.parent
    ? relationships.find((r) => r.id === relation.parent)
    : relation;
  const branches = relationships.filter((r) => r.parent === trunk.id);
  if (trunk.id === "cmd-trunk") {
    const labelFloor =
      relationships.find((r) => r.id === "operand-trunk").paths[0].at(-1)[1] +
      85;
    const fields = commandFanoutGeometry(trunk, branches, { labelFloor });
    return relation.parent
      ? fields.get(relation.id)
      : [...fields.values()].flat();
  }
  const { shared, consumers } = operandFanoutGeometry(trunk, branches);
  return relation.parent ? consumers.get(relation.id) : shared;
}

export function signalGeometry(relation) {
  const start = relation.paths[0][0],
    end = relation.paths[0].at(-1);
  const operandY = relationships
    .find((r) => r.id === "operand-trunk")
    .paths[0].at(-1)[1];
  return {
    start,
    end,
    fork: Math.max(start[1] + 55, operandY + 55),
    join: end[1] - 42,
    pitch: relation.detail?.pitch ?? 26,
  };
}

const points = (p) =>
  p.map(([x, y], i) => `${i ? "L" : "M"} ${x} ${y}`).join(" ");
// These are the same visual grammar used by the connection experiments. The
// architecture view uses smaller widths, but keeps each semantic cue:
// data has a transparent tube, valid/ready form a paired handshake, request
// and response have distinct arrow colors, feedback has a return dash, and
// writeback ends in a double terminal.
const styles = {
  data: {
    kind: "data",
    color: colors.data,
    width: 2.4,
    marker: "data",
    label: "数据管道",
    tube: true,
  },
  request: {
    kind: "request",
    color: colors.request,
    width: 2.8,
    marker: "request",
    label: "请求",
  },
  response: {
    kind: "response",
    color: colors.response,
    width: 2.8,
    marker: "response",
    label: "响应",
  },
  handshake: {
    kind: "handshake",
    color: colors.handshake,
    width: 2.5,
    marker: "handshake",
    label: "握手",
  },
  control: {
    kind: "control",
    color: colors.control,
    width: 1.7,
    marker: "control",
    dash: "6 5",
    label: "控制",
  },
  feedback: {
    kind: "feedback",
    color: colors.feedback,
    width: 2.4,
    marker: "feedback",
    dash: "12 5 2 5",
    label: "反馈",
  },
  writeback: {
    kind: "writeback",
    color: colors.writeback,
    width: 2.8,
    marker: "writeback",
    label: "写回",
  },
};

export function signalStyle(relation, field) {
  if (relation.layer === "feedback") return styles.feedback;
  if (relation.layer === "writeback") return styles.writeback;
  if (field.role === "valid" || field.role === "ready") return styles.handshake;
  if (relation.layer === "response") return styles.response;
  if (relation.layer === "memory" && field.flow === "←") return styles.response;
  if (field.flow === "←") return styles.response;
  if (field.role === "data") return styles.data;
  if (relation.layer === "instruction") return styles.request;
  if (relation.layer === "memory") return styles.request;
  return styles.control;
}

export function hasRoutedSignals(relation) {
  const { start, end, fork, join } = signalGeometry(relation);
  return (
    relation.detail?.mode === "routed" ||
    relation.paths[0].length > 2 ||
    start[0] !== end[0] ||
    join - fork < 170
  );
}

// After manual routing, detailed fields follow the edited orthogonal spine.
// Offset every straight segment and intersect adjacent offsets at each corner.
export function routedSignalGeometry(relation) {
  const routes = relation.paths.map((path) =>
    path.filter(
      (p, i, all) => !i || p[0] !== all[i - 1][0] || p[1] !== all[i - 1][1],
    ),
  );
  // A relation can fan out to several endpoints while its fields remain one
  // logical bundle (for example score_clear_mask or fence.i). Assign fields
  // to routes in a stable round-robin fashion. Empty routes remain visible as
  // secondary spines, so expansion never hides an endpoint from the compact
  // drawing.
  const fieldsByRoute = routes.map(() => []);
  relation.fields.forEach((field, index) => {
    const routeIndex = routes.length === 1 ? 0 : index % routes.length;
    fieldsByRoute[routeIndex].push({ field, index });
  });
  const pitch = relation.detail?.pitch ?? 26;
  return routes.flatMap((route, routeIndex) =>
    fieldsByRoute[routeIndex].map(({ field, index }, localIndex) => {
      const offset =
        (localIndex - (fieldsByRoute[routeIndex].length - 1) / 2) * pitch;
      const segments = route.slice(1).map((b, j) => {
        const a = route[j],
          vertical = a[0] === b[0];
        return {
          vertical,
          value: vertical ? a[0] + offset : a[1] + offset,
        };
      });
      const shifted = route.map((p, j) => {
        if (!j || j === route.length - 1) {
          const s = segments[j ? j - 1 : 0];
          return s.vertical ? [s.value, p[1]] : [p[0], s.value];
        }
        const a = segments[j - 1],
          b = segments[j];
        return a.vertical !== b.vertical
          ? [a.vertical ? a.value : b.value, a.vertical ? b.value : a.value]
          : a.vertical
            ? [a.value, p[1]]
            : [p[0], a.value];
      });
      let longest = 0;
      for (let j = 1; j < shifted.length - 1; j++)
        if (
          Math.hypot(
            shifted[j + 1][0] - shifted[j][0],
            shifted[j + 1][1] - shifted[j][1],
          ) >
          Math.hypot(
            shifted[longest + 1][0] - shifted[longest][0],
            shifted[longest + 1][1] - shifted[longest][1],
          )
        )
          longest = j;
      const a = shifted[longest],
        b = shifted[longest + 1],
        vertical = a[0] === b[0],
        length = Math.hypot(b[0] - a[0], b[1] - a[1]),
        direction = vertical ? Math.sign(b[1] - a[1]) : Math.sign(b[0] - a[0]),
        labelDistance = Math.min(
          Math.max(30, 34 + index * 34),
          Math.max(30, length - 30),
        ),
        labelX = vertical ? a[0] + (offset >= 0 ? 15 : -15) : (a[0] + b[0]) / 2,
        labelY = vertical ? a[1] + direction * labelDistance : a[1] - 10;
      return {
        field,
        index,
        routeIndex,
        path: shifted,
        fan: [
          [route[0], shifted[0]],
          [shifted.at(-1), route.at(-1)],
        ],
        label: {
          x: labelX,
          y: labelY,
          vertical: false,
          anchor: vertical ? (offset >= 0 ? "start" : "end") : "middle",
        },
        mark: {
          x: (a[0] + b[0]) / 2,
          y: (a[1] + b[1]) / 2,
          vertical,
          direction,
          a,
          b,
        },
        tick: vertical
          ? [
              [a[0] - 7, a[1] + direction * labelDistance],
              [a[0] + 7, a[1] + direction * labelDistance],
            ]
          : [
              [(a[0] + b[0]) / 2, a[1] - 7],
              [(a[0] + b[0]) / 2, a[1] + 7],
            ],
      };
    }),
  );
}

export function secondarySignalRoutes(relation) {
  const used = new Set(
    routedSignalGeometry(relation).map((item) => item.routeIndex),
  );
  return relation.paths
    .map((path, routeIndex) => ({ path, routeIndex }))
    .filter(({ routeIndex }) => !used.has(routeIndex));
}

export function routedSignalFocusBox(relation) {
  const bounds = routedSignalGeometry(relation).map(({ field, label }) => {
    const length = `${field.name} [${field.width}]`.length * 11 + 70;
    const x =
      label.anchor === "end"
        ? label.x - length
        : label.anchor === "middle"
          ? label.x - length / 2
          : label.x;
    return {
      x,
      y: label.y - 19,
      w: length,
      h: 38,
    };
  });
  const routePoints = relation.paths.flat();
  const x =
      Math.min(...bounds.map((b) => b.x), ...routePoints.map(([px]) => px)) -
      45,
    y =
      Math.min(...bounds.map((b) => b.y), ...routePoints.map(([, py]) => py)) -
      45;
  return {
    x,
    y,
    w:
      Math.max(
        ...bounds.map((b) => b.x + b.w),
        ...routePoints.map(([px]) => px),
      ) -
      x +
      45,
    h:
      Math.max(
        ...bounds.map((b) => b.y + b.h),
        ...routePoints.map(([, py]) => py),
      ) -
      y +
      45,
  };
}

export function signalFocusBox(relation, { fanout = false } = {}) {
  if (isFanoutTrunk(relation)) {
    const branches = relationships.filter((r) => r.parent === relation.id);
    const fields =
      relation.id === "cmd-trunk"
        ? fanoutGeometry(relation)
        : (() => {
            const { shared, consumers } = operandFanoutGeometry(
              relation,
              branches,
            );
            return [...shared, ...[...consumers.values()].flat()];
          })();
    return fanoutBounds(fields);
  }
  if (fanout && relation.parent) return fanoutBounds(fanoutGeometry(relation));
  if (hasRoutedSignals(relation)) return routedSignalFocusBox(relation);
  const { start, end, fork, join, pitch } = signalGeometry(relation);
  const span = (relation.fields.length - 1) * pitch + 130;
  const left = Math.min(start[0], end[0]) - span / 2;
  const right = Math.max(start[0], end[0]) + span / 2;
  const top = Math.min(start[1], fork) - 60;
  const bottom = Math.max(end[1], join) + 120;
  return { x: left, y: top, w: right - left, h: bottom - top };
}

// Full source-to-destination route for a value travelling on a displayed field.
// Include the compact leads used before/after the parallel field lanes.
export function signalTransferPath(relation, index, { fanout = false } = {}) {
  if (fanout && relation.parent)
    return fanoutGeometry(relation).find((g) => g.index === index).path;
  if (hasRoutedSignals(relation)) {
    const geometry = routedSignalGeometry(relation).find(
      (g) => g.index === index,
    );
    return [geometry.fan[0][0], ...geometry.path, geometry.fan[1].at(-1)];
  }
  const { start, end, fork, join, pitch } = signalGeometry(relation);
  const x = end[0];
  const lane = x + (index - (relation.fields.length - 1) / 2) * pitch;
  return [
    start,
    [x, fork - 12],
    [lane, fork - 12],
    [lane, fork],
    [lane, join],
    [lane, join + 12],
    [x, join + 12],
    end,
  ];
}

function marker(field, style) {
  const value = `url(#arch-signal-arrow-${style.marker})`;
  if (field.flow === "↔")
    return `marker-start="${value}" marker-end="${value}"`;
  return `${field.flow === "←" ? "marker-start" : "marker-end"}="${value}"`;
}

function requestTicket(mark) {
  const s = 7;
  if (mark.vertical)
    return `M ${mark.x - s} ${mark.y - s} L ${mark.x + s} ${mark.y} L ${mark.x - s} ${mark.y + s}`;
  return `M ${mark.x - s} ${mark.y - s} L ${mark.x} ${mark.y + s} L ${mark.x + s} ${mark.y - s}`;
}

function terminal(mark, style, field, path) {
  const end = path.at(-1),
    reverse = field.flow === "←";
  if (style.kind === "response")
    return `<path class="arch-signal-response-slot" d="M ${end[0] - 6} ${end[1] - 8} V ${end[1] + 8} M ${end[0] - 1} ${end[1] - 8} V ${end[1] + 8}"/>`;
  if (style.kind === "writeback")
    return `<path class="arch-signal-writeback-terminal" d="M ${end[0] - 7} ${end[1] - 9} V ${end[1] + 9} M ${end[0]} ${end[1] - 9} V ${end[1] + 9}"/>`;
  if (style.kind === "control")
    return `<circle class="arch-signal-control-terminal" cx="${end[0]}" cy="${end[1]}" r="4"/>`;
  if (style.kind === "feedback" && reverse)
    return `<circle class="arch-signal-feedback-terminal" cx="${end[0]}" cy="${end[1]}" r="3.5"/>`;
  return "";
}

function fieldMarkup(
  relation,
  {
    field,
    index: i,
    path,
    paths,
    fan: leads,
    label: anchor,
    mark,
    tick,
    arrows = true,
    junctions = [],
  },
  { hit, selectedField, showLabel = true },
) {
  const wire = (paths || [path]).map(points).join(" "),
    fan = leads.map(points).join(" "),
    style = signalStyle(relation, field),
    label = `translate(${anchor.x} ${anchor.y})`,
    net =
      relation.id === "operand-trunk" || relation.parent === "operand-trunk"
        ? `operand:${field.name}`
        : `${relation.id}:${field.name}`,
    metadata = hit
      ? `data-arch-field="${i}" data-arch-net="${escape(net)}" role="button" tabindex="0" aria-label="${escape(field.name)}，${field.width} bit，${field.flow === "←" ? "in" : field.flow === "↔" ? "in / out" : "out"}"`
      : 'aria-hidden="true"';
  let extras = "";
  if (style.tube)
    extras += `<path class="arch-signal-tube arch-signal-data-tube" d="${wire}"/> <path class="arch-signal-data-flow" d="${wire}"/>`;
  if (style.kind === "handshake")
    extras += `<path class="arch-signal-pair" d="${wire}"/>${tick ? `<path class="arch-signal-handshake-tick" d="${points(tick)}"/>` : ""}`;
  if (style.kind === "request")
    extras += `<path class="arch-signal-request-ticket" d="${requestTicket(mark)}"/>`;
  if (style.kind === "feedback")
    extras += `<path class="arch-signal-feedback-rail" d="${wire}"/>`;
  if (arrows) extras += terminal(mark, style, field, path);
  extras += junctions
    .map(
      ([x, y]) =>
        `<circle class="arch-signal-tap" cx="${x}" cy="${y}" r="3.5"/>`,
    )
    .join("");
  return `<g class="arch-signal-field arch-signal-kind-${style.kind}${selectedField === i ? " selected-field" : ""}" ${metadata} style="color:${style.color}"><title>${escape(field.name)} · ${field.width} bit · ${style.label}</title><path class="arch-signal-fan" d="${fan}"/><path class="arch-signal-wire" d="${wire}" stroke-width="${style.width}" ${style.dash ? `stroke-dasharray="${style.dash}"` : ""} ${arrows ? marker(field, style) : ""}/>${extras}${showLabel ? `<text class="arch-signal-label" text-anchor="${anchor.anchor || "middle"}" dominant-baseline="middle" transform="${label}">${escape(field.name)} [${field.width}]</text>` : ""}${hit ? `<path class="arch-signal-hit" d="${wire}"/>` : ""}</g>`;
}

function fanoutCaption(relation, hit) {
  const [preferredX, y] = relation.label || relation.paths[0].at(-1);
  const branches = relationships.filter((r) => r.parent === relation.id);
  const command = relation.id === "cmd-trunk";
  const count = command
    ? branches.reduce((n, r) => n + r.fields.length, 0)
    : relation.fields.length;
  const caption = command
    ? `DISPATCH · ${count} 根独立信号 · 收起整组`
    : "OPERANDS · 2 根共享总线 · 收起整组";
  const labelY = y - (command ? 170 : 55),
    width = command ? 420 : 410;
  // Put the collapse control in a free corridor rather than over the wires.
  const wires = relationships.filter(isFanoutTrunk).flatMap((trunk) => {
    const branches = relationships.filter((r) => r.parent === trunk.id);
    if (trunk.id === "cmd-trunk")
      return fanoutGeometry(trunk).flatMap((g) => [g.path]);
    const { shared, consumers } = operandFanoutGeometry(trunk, branches);
    return [
      ...shared.flatMap((g) => g.paths),
      ...[...consumers.values()].flatMap((fields) => fields.map((g) => g.path)),
    ];
  });
  const intersects = (x) =>
    wires.some((path) =>
      path.slice(1).some((b, i) => {
        const a = path[i];
        return (
          Math.max(a[0], b[0]) > x - width / 2 - 12 &&
          Math.min(a[0], b[0]) < x + width / 2 + 12 &&
          Math.max(a[1], b[1]) > labelY - 31 &&
          Math.min(a[1], b[1]) < labelY + 31
        );
      }),
    );
  const candidates = [
    preferredX,
    ...Array.from({ length: 20 }, (_, i) => [
      preferredX - (i + 1) * 80,
      preferredX + (i + 1) * 80,
    ]).flat(),
  ];
  const x = candidates.find((value) => !intersects(value)) ?? preferredX;
  return `${hit ? `<path class="arch-wire-hit" stroke-width="20" d="${relation.paths.map(points).join(" ")}"/>` : ""}<g class="arch-fanout-caption"><rect x="${x - width / 2}" y="${labelY - 19}" width="${width}" height="38" rx="5"/><text x="${x}" y="${labelY}" text-anchor="middle" dominant-baseline="middle">${caption}</text></g>`;
}

function routedFields(relation, { hit, selectedField }) {
  const fields = routedSignalGeometry(relation)
    .map((geometry) => fieldMarkup(relation, geometry, { hit, selectedField }))
    .join("");
  const secondary = secondarySignalRoutes(relation)
    .map(({ path }) => {
      const field =
        relation.fields.find((item) => item.flow !== "←") || relation.fields[0];
      const style = signalStyle(relation, field);
      const markerEnd =
        field.flow === "←"
          ? ""
          : ` marker-end="url(#arch-signal-arrow-${style.marker})"`;
      return `<path class="arch-signal-secondary-route" d="${points(path)}"${markerEnd}/>`;
    })
    .join("");
  return `${secondary}${fields}`;
}

export function renderSignalWires(
  relation,
  {
    hit = true,
    selectedField = null,
    fanout = false,
    operandFocus = null,
  } = {},
) {
  if (relation.id === "operand-trunk" && operandFocus) {
    const branches = relationships.filter((r) => r.parent === relation.id);
    return operandFocusGeometry(relation, branches, operandFocus)
      .map((geometry) =>
        fieldMarkup(relation, geometry, {
          hit: false,
          selectedField,
          showLabel: false,
        }),
      )
      .join("");
  }
  if (isFanoutTrunk(relation)) {
    const fields =
      relation.id === "operand-trunk"
        ? fanoutGeometry(relation)
            .map((geometry) =>
              fieldMarkup(relation, geometry, { hit, selectedField }),
            )
            .join("")
        : "";
    return `${fields}${fanoutCaption(relation, hit)}`;
  }
  if (fanout && relation.parent)
    return fanoutGeometry(relation)
      .map((geometry) =>
        fieldMarkup(relation, geometry, { hit, selectedField }),
      )
      .join("");
  if (hasRoutedSignals(relation))
    return routedFields(relation, { hit, selectedField });
  const { start, end, fork, join, pitch } = signalGeometry(relation),
    [x] = end;
  let result = `<path class="arch-signal-stem" d="${points([start, [x, fork - 12]])}"/><path class="arch-signal-stem" d="${points([[x, join + 12], end])}"/><circle cx="${start[0]}" cy="${start[1]}" r="5.5" fill="currentColor"/><rect x="${end[0] - 5}" y="${end[1] - 4}" width="10" height="8" fill="white" stroke="currentColor" stroke-width="2"/>`;
  if (hit)
    result += `<path class="arch-wire-hit" stroke-width="22" d="${points([start, [x, fork - 12]])} ${points([[x, join + 12], end])}"/>`;
  relation.fields.forEach((field, i) => {
    const lane = x + (i - (relation.fields.length - 1) / 2) * pitch;
    const length = join - fork,
      operandLabel = relation.layer === "operand",
      labelCapacity = Math.max(1, Math.floor((length - 42) / 34)),
      labelY = operandLabel
        ? fork - 130 - i * 34
        : i < labelCapacity
          ? fork + 34 + i * 34
          : fork - 30 - (i - labelCapacity) * 34,
      offset = (i - (relation.fields.length - 1) / 2) * pitch,
      geometry = {
        field,
        index: i,
        path: [
          [lane, fork],
          [lane, join],
        ],
        fan: [
          [
            [x, fork - 12],
            [lane, fork - 12],
            [lane, fork],
          ],
          [
            [lane, join],
            [lane, join + 12],
            [x, join + 12],
          ],
        ],
        label: {
          x: lane + (offset >= 0 ? 15 : -15),
          y: labelY,
          vertical: false,
          anchor: offset >= 0 ? "start" : "end",
        },
        mark: {
          x: lane,
          y: (fork + join) / 2,
          vertical: true,
          direction: 1,
          a: [lane, fork],
          b: [lane, join],
        },
        tick: [
          [lane - 7, labelY],
          [lane + 7, labelY],
        ],
      };
    // Keep the two fan legs readable, while using the same semantic field
    // rendering as manually routed connections.
    result += fieldMarkup(relation, geometry, { hit, selectedField });
  });
  return result;
}
