// Explain sampled dispatch decisions. Expressions and dependencies come from
// structure.json; no RTL expressions are evaluated or simulated here.
export const DISPATCH = "top.u_core.u_dispatch";
export const GATING_ID = "gates";

const groups = [
  { id: "instruction", title: "Inst Valid", fields: [
    { id: "inst_valid", label: "inst_valid", expected: "1", reason: "no valid instruction" },
    { id: "decode_undef", label: "decode_undef", expected: "0", reason: "illegal instruction → undef_fire" },
  ] },
  { id: "hazard", title: "Hazard", fields: [
    { id: "score_hazard", label: "score_hazard", expected: "0", reason: "Scoreboard hazard" },
  ] },
  { id: "target", title: "Target Ready", fields: [
    { id: "target_ready", label: "target_ready", expected: "1", reason: "target not ready" },
    { id: "lsu_ready", label: "lsu_ready", target: "lsu" },
    { id: "csr_ready", label: "csr_ready", target: "csr" },
    { id: "is_lsu", label: "is_lsu", context: true },
    { id: "is_csr", label: "is_csr", context: true },
  ] },
  { id: "occupancy", title: "In-flight / Mem", fields: [
    { id: "ex_in_flight", label: "ex_in_flight", expected: "0", reason: "MLU / DVU active" },
    { id: "lsu_block", label: "lsu_block", expected: "0", reason: "LSU memory wait" },
  ] },
  { id: "redirect", title: "Flush / Exception", fields: [
    { id: "ex_kill", label: "ex_kill", expected: "0", reason: "redirect / flush" },
    { id: "trap_pending", label: "trap_pending", expected: "0", reason: "trap or interrupt" },
  ] },
];
const outputs = ["dispatch_fire", "undef_fire", "inst_ready"];
const caches = new WeakMap();

export function gatingModel(model) {
  if (caches.has(model)) return caches.get(model);
  const structure = model.s;
  const nets = new Map();
  for (const net of structure.nets) for (const path of [net.path, ...net.aliases]) nets.set(path, net);
  const instances = new Map(structure.instances.map(instance => [instance.path, instance]));
  const ownerOf = path => {
    let owner = path;
    while (owner && !instances.has(owner)) owner = owner.slice(0, owner.lastIndexOf("."));
    return owner;
  };
  const unitOf = path => {
    let instance = instances.get(path);
    while (instance && !["unit", "external"].includes(instance.role) && instance.path !== structure.top) instance = instances.get(instance.parent);
    return instance?.path || path;
  };
  const binding = path => {
    const net = nets.get(path), scope = ownerOf(path), name = path.slice(scope.length + 1);
    const module = structure.modules[instances.get(scope)?.module];
    const assign = module?.assigns.find(item => item.lhs === name && !item.clocked);
    const glue = net?.glue;
    const expression = glue && !glue.clocked ? {
      scope: glue.scope, lhs: glue.lhs, expr: glue.expr, line: glue.line,
      file: structure.modules[instances.get(glue.scope)?.module]?.file,
      inputs: glue.sources.map(source => `${glue.scope}.${source}`),
    } : assign ? {
      scope, lhs: assign.lhs, expr: assign.expr, line: assign.line, file: module.file,
      inputs: assign.rhs.map(source => `${scope}.${source}`),
    } : null;
    return { path, name: path.split(".").pop(), width: net?.width || 1, net, scope, expression };
  };
  const inputPorts = new Set(structure.modules[instances.get(DISPATCH)?.module]?.ports.filter(port => port.dir === "in").map(port => port.name) || []);
  const field = definition => {
    const root = binding(`${DISPATCH}.${definition.id}`);
    const netIds = new Set(), ports = new Set(), sources = new Map(), expressions = new Map(), seen = new Set();
    const visit = (value, depth = 0) => {
      if (seen.has(value.path)) return;
      seen.add(value.path);
      if (value.net) netIds.add(value.net.id);
      if (value.scope === DISPATCH && inputPorts.has(value.name)) ports.add(value.name);
      // Decode predicates are local context. Stop at the Dispatch boundary,
      // and never follow a clocked state assignment back to reset/old inputs.
      const expand = value.expression && (!depth || value.net?.glue || value.scope === DISPATCH && ["blocked", "target_ready"].includes(value.name));
      if (expand) {
        expressions.set(value.path, { ...value.expression, path: value.path });
        for (const path of value.expression.inputs) visit(binding(path), depth + 1);
        return;
      }
      const drivers = value.net?.drivers.filter(driver => driver.inst) || [];
      for (const driver of drivers) {
        const path = `${driver.inst}.${driver.port}`;
        sources.set(path, { path, owner: unitOf(driver.inst), width: value.width, net: value.net?.id });
      }
      if (!drivers.length) sources.set(value.path, {
        path: value.path, owner: instances.get(value.scope)?.role === "container" ? value.scope : unitOf(value.scope),
        width: value.width, net: value.net?.id,
        internal: !model.nodeById.has(value.scope) && instances.get(value.scope)?.role === "container",
      });
    };
    visit(root);
    return { ...definition, ...root, netIds, ports, sources: [...sources.values()], expressions: [...expressions.values()] };
  };
  const definitions = groups.map(group => ({ ...group, fields: group.fields.map(item => field({ ...item, group: group.id })) }));
  const fields = new Map(definitions.flatMap(group => group.fields).map(item => [item.id, item]));
  for (const id of [...outputs, "blocked"]) fields.set(id, field({ id, label: id }));
  const result = { groups: definitions, fields, outputs };
  caches.set(model, result);
  return result;
}

export function sampledValue(trace, path, cycle) {
  const raw = trace?.value(path, cycle) ?? null;
  return { raw, text: raw === null ? "unsampled" : /^[01]$/.test(raw) ? raw : /[xz]/i.test(raw) ? "X" : raw,
    known: raw === "0" || raw === "1", missing: raw === null };
}

// This is a presentation layer over the sampled RTL result.  It deliberately
// does not recalculate dispatch_fire or change `state`; the trace remains the
// authority.  The extra label gives the overview a short teaching-oriented
// conclusion while the inspector still exposes every sampled output.
function resultPresentation(fields, blockers, state) {
  const raw = id => fields.get(id)?.raw;
  const explanations = [];
  for (const field of blockers) {
    if (field.id === "score_hazard") explanations.push("score_hazard=1");
    else if (field.id === "target_ready") {
      if (raw("is_lsu") === "1") explanations.push("target_ready=0 · LSU not ready");
      else if (raw("is_csr") === "1") explanations.push("target_ready=0 · CSR not ready");
      else explanations.push("target_ready=0");
    } else if (field.id === "lsu_block") explanations.push("lsu_block=1");
    else if (field.id === "ex_in_flight") explanations.push("ex_in_flight=1");
    else if (field.id === "ex_kill") explanations.push("ex_kill=1 · flush");
    else if (field.id === "trap_pending") explanations.push("trap_pending=1");
    else if (field.id === "inst_valid") explanations.push("inst_valid=0");
    else if (field.reason) explanations.push(field.reason);
  }
  if (raw("dispatch_fire") === "1") return {
    resultKind: "dispatch_fire", resultLabel: "Dispatch Fire", explanation: "all checks pass · dispatch_fire=1",
  };
  if (raw("undef_fire") === "1") return {
    resultKind: "undef_fire", resultLabel: "Undef Fire", explanation: "undef_fire=1 · illegal instruction accepted",
  };
  // A missing/X/Z output must remain visibly unknown. Context flags such as
  // inst_valid or trap_pending must not make an unobserved result look like a
  // proven no-op or a proven trap decision.
  if (state === "unknown") return {
    resultKind: "unknown", resultLabel: "Unknown", explanation: "decision unknown or unsampled · result not inferred",
  };
  if (raw("trap_pending") === "1") return {
    resultKind: "trap_pending", resultLabel: "Trap Pending", explanation: "trap_pending=1 · issue held",
  };
  if (raw("inst_valid") === "0") return {
    resultKind: "no_valid", resultLabel: "No Valid Instruction", explanation: "inst_valid=0",
  };
  return {
    resultKind: state === "blocked" || explanations.length ? "blocked" : "idle",
    resultLabel: state === "blocked" || explanations.length ? "Blocked" : "No Dispatch",
    explanation: explanations.length ? `dispatch_fire=0 · ${explanations.join(" · ")}` : "dispatch_fire=0 · sampled result retained",
  };
}

export function gatingSnapshot(model, trace, cycle) {
  const definition = gatingModel(model);
  const fields = new Map([...definition.fields].map(([id, field]) => {
    const sample = sampledValue(trace, field.path, cycle);
    const state = !sample.known ? "unknown" : field.expected ? sample.raw === field.expected ? "pass" : "fail" : "info";
    return [id, { ...field, ...sample, state }];
  }));
  const value = id => fields.get(id).raw;
  const blockers = [...fields.values()].filter(field => field.reason && field.state === "fail");
  const fire = value("dispatch_fire"), undef = value("undef_fire");
  // These labels interpret sampled flags; the sampled result remains the
  // authority, including when a condition is unavailable or inconsistent.
  const state = fire === "1" ? "fired" : undef === "1" ? "undefined" :
    !fields.get("dispatch_fire").known || !fields.get("undef_fire").known ? "unknown" : value("inst_valid") === "0" ? "idle" :
    blockers.length ? "blocked" : "idle";
  const status = { fired: "Fired", undefined: "Undef accepted", idle: value("inst_valid") === "0" ? "No valid instruction" : "No dispatch", blocked: `${blockers.length} check${blockers.length === 1 ? "" : "s"} failed`, unknown: "Unknown / unsampled" }[state];
  const missing = [...fields.values()].filter(field => !field.known);
  const target = value("is_lsu") === "1" ? "LSU · lsu_ready" : value("is_lsu") === "0" && value("is_csr") === "1" ? "CSR · ready from Core" :
    value("is_lsu") === "0" && value("is_csr") === "0" ? "Other unit · no dedicated ready" : "Target type unknown / unsampled";
  const presentation = resultPresentation(fields, blockers, state);
  return { definition, fields, blockers, state, status, target, missing, cycle,
    ...presentation,
    groups: definition.groups.map(group => ({ ...group, fields: group.fields.map(field => fields.get(field.id)) })) };
}

export function gatingFocus(model, id) {
  const definition = gatingModel(model);
  const fields = id && definition.fields.has(id) ? [definition.fields.get(id)] : definition.groups.flatMap(group => group.fields.filter(field => field.expected));
  return {
    id, fields, owners: new Set([DISPATCH, ...fields.flatMap(field => field.sources.map(source => source.owner))]),
    matches: record => record.to === DISPATCH && fields.some(field => field.ports.has(record.dst_port) && field.netIds.has(record.src_net)),
  };
}
