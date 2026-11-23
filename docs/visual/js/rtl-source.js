// Read-only RTL source context for the critical-path inspector.
//
// The mapping sidecar tells us which declarations and Yosys source spans a
// reported netlist point *may* belong to. This module turns those references
// into displayable source context and keeps the uncertainty explicit:
//   - mapping points are aligned to the real STA point order by exact name;
//   - a path whose mapping does not align is never shown with borrowed code;
//   - every source location resolves through the checked-in source copy, so
//     the browser never reads outside the published data directory.

const MODULE_LABEL = {
  ifu: "IFU", dispatch: "Dispatch", scoreboard: "Scoreboard", regfile: "Regfile",
  alu: "ALU", bru: "BRU", mlu: "MLU", dvu: "DVU", lsu: "LSU",
  fault_ctrl: "Fault Ctrl", csr: "CSR", core: "Core",
};

const STATUS = {
  candidate: { text: "Candidate", tone: "candidate" },
  source_hint: { text: "Source hint", tone: "hint" },
  ambiguous: { text: "Ambiguous", tone: "ambiguous" },
  module_hint: { text: "Hierarchy only", tone: "hint" },
  unmapped: { text: "Unmapped", tone: "unmapped" },
};

const MODULE_INSTANCE = /(?:^|\.)u_(ifu|dispatch|scoreboard|regfile|alu|bru|mlu|dvu|lsu|fault_ctrl|csr)(?:$|\.)/i;
const RTL_KEYWORDS = new Set([
  "module", "endmodule", "input", "output", "inout", "wire", "reg", "logic",
  "always", "always_ff", "always_comb", "assign", "if", "else", "case",
  "casez", "casex", "endcase", "begin", "end", "posedge", "negedge", "for",
  "generate", "endgenerate", "localparam", "parameter", "function",
  "endfunction", "task", "endtask", "initial", "default", "return", "while",
  "repeat", "integer", "genvar", "signed", "unsigned", "typedef", "struct",
  "packed", "interface", "endinterface", "assert", "property", "endproperty",
]);

let CONTEXT = null;

export function setRtlContext(context) {
  CONTEXT = context?.schema === "proto-core-rtl-context/v1" && context.files ? context : null;
}

export function rtlContextSnapshot() {
  return CONTEXT;
}

export function rtlMappingStatus(status) {
  return STATUS[status] || { text: status || "Unmapped", tone: "unmapped" };
}

export function canonicalModule(module, instance = null) {
  const instanceMatch = String(instance || "").match(MODULE_INSTANCE);
  if (instanceMatch) return instanceMatch[1].toLowerCase();
  const clean = String(module || "").replace(/__[A-Za-z0-9_]+$/, "").split(".").at(-1).replace(/^u_/, "").toLowerCase();
  return clean || null;
}

export function rtlModuleLabel(module) {
  return MODULE_LABEL[String(module || "").toLowerCase()] || String(module || "—");
}

export function rtlMappingSourceRef(mappingPoint) {
  if (!mappingPoint) return null;
  const candidate = mappingPoint.candidates?.[0];
  if (candidate) return { ...candidate, source_kind: "candidate", point_status: mappingPoint.status };
  const provenance = mappingPoint.source_provenance?.[0];
  if (provenance) return { ...provenance, source_kind: "provenance", point_status: mappingPoint.status };
  return null;
}

export function rtlSourceLocation(ref, context = CONTEXT) {
  if (!ref?.file) return null;
  const requested = String(ref.file).replaceAll("\\", "/");
  const alias = context?.aliases?.[requested];
  const key = alias?.file || requested;
  const file = context?.files?.[key];
  if (!file) return null;
  const line = Number(ref.line);
  const count = file.lines?.length ?? file.line_count ?? 0;
  if (!Number.isInteger(line) || line < 1 || line > count) return null;
  return {
    key,
    requested,
    file,
    normalized: !!alias,
    aliasReason: alias?.reason || null,
    line,
    signal: ref.signal || file.module || "—",
    kind: ref.kind || (ref.source_kind === "provenance" ? "source span" : "signal"),
    width: ref.width || null,
    text: ref.text || file.lines?.[line - 1],
    module: canonicalModule(file.module || ref.module, ref.instance),
    pointStatus: ref.point_status || null,
    sourceKind: ref.source_kind || "candidate",
  };
}

// A public distribution can carry verified source locations without source text.
export function upstreamRtlLink(file, first, last = first) {
  if (!file?.upstream_url || !Number.isInteger(first) || first < 1 || first > file.line_count) return null;
  const url = new URL(file.upstream_url);
  if (url.protocol !== "https:") return null;
  url.hash = Number.isInteger(last) && last > first && last <= file.line_count ? `L${first}-L${last}` : `L${first}`;
  return url.href;
}

export function rtlFileByKey(key, context = CONTEXT) {
  return context?.files?.[key] || null;
}

function instanceFromNetlistName(name) {
  const match = /(?:^|\.)(u_[a-z_0-9]+)\./.exec(String(name || ""));
  return match ? `top.u_core.${match[1]}` : null;
}

/**
 * Align mapping points to the report's actual point order by exact netlist
 * name. This is deliberately stricter than array-index pairing: the sidecar
 * was extended at different times, and an index-only lookup can show RTL from
 * another report path. A path is considered aligned only when almost every
 * mapping point is found in this report's sequence.
 */
export function buildRtlTrace(path, mapping, context = CONTEXT) {
  const points = path?.points || [];
  const mappingPoints = mapping?.point_mappings || [];
  let cursor = 0;
  let matched = 0;
  const steps = points.map((point, index) => {
    let mappingPoint = null;
    for (let scan = cursor; scan < mappingPoints.length; scan += 1) {
      if (mappingPoints[scan].name === point.name) {
        mappingPoint = mappingPoints[scan];
        cursor = scan + 1;
        matched += 1;
        break;
      }
    }
    return { index, point, mapping: mappingPoint };
  });
  const ratio = mappingPoints.length ? matched / mappingPoints.length : 0;
  const aligned = mappingPoints.length > 0 && matched >= Math.max(1, Math.ceil(mappingPoints.length * 0.9));
  let sourceCount = 0;
  for (const step of steps) {
    if (!aligned || !step.mapping) { step.source = null; continue; }
    const ref = rtlMappingSourceRef(step.mapping);
    const source = ref ? rtlSourceLocation(ref, context) : null;
    step.source = source;
    if (source) sourceCount += 1;
    const instance = step.mapping?.instance || instanceFromNetlistName(step.point.name);
    step.instance = instance;
    step.module = canonicalModule(source?.module || step.mapping?.module || step.point.module, instance) || canonicalModule(step.point.module, null);
    step.moduleLabel = rtlModuleLabel(step.module);
    step.status = step.mapping?.status || null;
  }
  for (const step of steps) {
    if (!step.module) {
      const instance = step.mapping?.instance || instanceFromNetlistName(step.point.name);
      step.instance = step.mapping?.instance || instance || null;
      step.module = canonicalModule(step.mapping?.module || step.point.module, instance) || canonicalModule(step.point.module, null);
      step.moduleLabel = rtlModuleLabel(step.module);
      step.status = step.mapping?.status || null;
    }
  }

  const locations = new Map();
  for (const step of steps) {
    if (!step.source) continue;
    const key = `${step.source.key}:${step.source.line}`;
    if (!locations.has(key)) {
      locations.set(key, {
        key,
        firstIndex: step.index,
        source: step.source,
        module: step.module,
        moduleLabel: step.moduleLabel,
      });
    }
  }
  const moduleSteps = steps.filter(step => step.module);
  const navigation = sourceCount ? steps.filter(step => step.source) : moduleSteps.length ? moduleSteps : steps;
  // Anchors are runs of the same source line in the navigable sequence. Raw
  // report indexes have net/clock rows between two cell rows, so comparing
  // step.index - 1 would split one RTL location into a dozen anchors.
  const anchors = [];
  for (const step of navigation) {
    if (!step.source) continue;
    const key = `${step.source.key}:${step.source.line}`;
    const previous = anchors.at(-1);
    if (previous && previous.key === key) {
      previous.end = step.index;
      continue;
    }
    anchors.push({
      key,
      start: step.index,
      end: step.index,
      source: step.source,
      module: step.module,
      moduleLabel: step.moduleLabel,
    });
  }
  const firstSource = steps.find(step => step.source);
  const firstModule = steps.find(step => step.module);
  let issue = null;
  if (!mapping) issue = { kind: "no-mapping", text: "RTL point mapping not loaded." };
  else if (!mappingPoints.length) issue = { kind: "no-points", text: "No report points in this mapping entry." };
  else if (!aligned) issue = { kind: "misaligned", text: `Mapping order does not match the STA report (${matched}/${mappingPoints.length} points); point RTL is not shown.` };
  else if (!sourceCount) issue = { kind: "no-source", text: "Mapping loaded, but this path has no source candidate." };
  return {
    pathId: path?.id || null,
    steps,
    anchors,
    sourceLocations: [...locations.values()],
    sourceCount,
    mappingCount: mappingPoints.length,
    mappingMatched: matched,
    mappingRatio: ratio,
    aligned,
    issue,
    // Point-by-point navigation follows the mappable report points when any
    // exist. The disabled clock/net rows stay available in the raw point list;
    // stepping every duplicate CK row would only repeat "no source" between
    // two RTL locations. A path with no source at all falls back to its real
    // report sequence so the module context is still inspectable.
    navigation,
    sourceMode: sourceCount > 0,
    firstSourceIndex: firstSource?.index ?? firstModule?.index ?? 0,
  };
}

export function rtlContextWindow(fileKey, line, before = 5, after = 6, context = CONTEXT) {
  const file = rtlFileByKey(fileKey, context);
  const count = file?.lines?.length ?? file?.line_count;
  if (!count) return null;
  const focus = Math.max(1, Math.min(count, Number(line) || 1));
  const read = n => file.lines?.[n - 1] ?? file.excerpt_lines?.[n];
  if (read(focus) == null) return null;
  const start = Math.max(1, focus - before);
  const end = Math.min(count, focus + after);
  const lines = [];
  for (let number = start; number <= end; number++) {
    const text = read(number);
    if (text != null) lines.push({number, text});
  }
  return {key: fileKey, file, focus, start: lines[0].number, end: lines.at(-1).number, lines};
}

function signalBase(signal) {
  return String(signal || "")
    .replace(/\s+/g, "")
    .replace(/\[[^\]]*\]$/, "")
    .split(".")
    .at(-1);
}

function escapeRegex(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Locate the statements that actually use a mapped declaration. A declaration
 * location alone does not explain the logic; the first two nearby statement
 * windows do, without pretending that every gate in the path maps to a line.
 */
export function rtlLogicUses(fileKey, declarationLine, signal, limit = 2, context = CONTEXT) {
  const file = rtlFileByKey(fileKey, context);
  const base = signalBase(signal);
  if (!file?.lines?.length || !base) return { snippets: [], totalHits: 0, signal: base || null };
  const name = new RegExp(`(^|[^A-Za-z0-9_$])${escapeRegex(base)}($|[^A-Za-z0-9_$])`);
  const hits = [];
  file.lines.forEach((text, index) => {
    const line = index + 1;
    if (line === declarationLine) return;
    if (!name.test(text)) return;
    const trimmed = text.trim();
    if (!trimmed || trimmed.startsWith("//")) return;
    const declaration = /^(reg|wire|input|output|inout|logic|parameter|localparam)\b/.test(trimmed);
    const hasAssignment = /<=/.test(text) || /[^=!<>]=[^=]/.test(text) || /\bassign\b/.test(text);
    if (declaration && !hasAssignment) return;
    if (/^(end|endmodule|endcase|begin|else)\b/.test(trimmed)) return;
    if (/^\/\*.*\*\/$/.test(trimmed)) return;
    hits.push(line);
  });
  if (!hits.length) return { snippets: [], totalHits: 0, signal: base };
  const groups = [];
  for (const line of hits) {
    const previous = groups.at(-1);
    if (previous && line - previous.end <= 3) previous.end = line;
    else groups.push({ start: line, end: line });
  }
  const selected = groups.slice(0, Math.max(1, Number(limit) || 2));
  const snippets = selected.map(group => {
    const start = Math.max(1, group.start - 2);
    const end = Math.min(file.lines.length, group.end + 2);
    const used = new Set(hits.filter(line => line >= start && line <= end));
    return {
      start,
      end,
      lines: file.lines.slice(start - 1, end).map((text, offset) => ({
        number: start + offset,
        text,
        use: used.has(start + offset),
      })),
    };
  });
  return { snippets, totalHits: hits.length, signal: base };
}

export function highlightRtl(text) {
  const source = String(text ?? "");
  const escape = value => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const token = /(\/\/.*$)|(\/\*.*?\*\/)|("(?:\\.|[^"\\])*")|(\b\d+'[bhd][0-9a-fxz_?]+\b)|(\b\d+\b)|([A-Za-z_$][A-Za-z0-9_$]*)/g;
  let html = "";
  let last = 0;
  for (const match of source.matchAll(token)) {
    html += escape(source.slice(last, match.index));
    const value = match[0];
    let className = null;
    if (match[1] || match[2]) className = "comment";
    else if (match[3]) className = "string";
    else if (match[4] || match[5]) className = "number";
    else if (match[6]) {
      const lower = value.toLowerCase();
      if (RTL_KEYWORDS.has(lower)) className = "keyword";
      else if (value.startsWith("$")) className = "system";
    }
    html += className ? `<span class="rtl-${className}">${escape(value)}</span>` : escape(value);
    last = match.index + value.length;
  }
  return html + escape(source.slice(last));
}

export function rtlCodeHtml(view, full=false) {
  if (!view?.lines?.length) return "";
  const rows = view.lines.map(({number, text, use}) => {
    const current = number >= view.focus && number <= (view.focusEnd ?? view.focus);
    return `<div class="rtl-code-line${current ? " current" : ""}${use ? " use" : ""}" data-line="${number}"><span class="rtl-line-no">${number}</span><code>${highlightRtl(text)}</code></div>`;
  });
  return `<div class="rtl-code-block${full ? " rtl-file-code" : ""}" role="region" aria-label="${full ? "Full RTL file" : "RTL source context"}">${rows.join("")}</div>`;
}
