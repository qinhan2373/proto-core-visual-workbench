import { buildRtlTrace, rtlModuleLabel, rtlSourceLocation } from "./rtl-source.js?v=5e832a8284d1e9ce";

const core = "top.u_core";
const withoutCell = name => name?.split(" (")[0];
const instanceId = module => module === "core" ? core : core + ".u_" + module;
const busName = signal => signal.replace(/(?:\[\d+\]|_\d+_)$/, "");

// Only a binding whose two RTL ports denote the same net can represent a reported
// wire. A computed dependency (e.g. a retire-count input) is not a conductor.
function wireLookup(topology) {
  const ports = new Map();
  for (const [owner, pins] of Object.entries(topology.pins)) {
    for (const [pin,,net] of pins) ports.set(owner + "." + pin, net);
  }
  const nets = new Map();
  for (const [id, link] of Object.entries(topology.links)) {
    for (const binding of link.signals) {
      const [a,b] = binding.split(" → ");
      const net = ports.get(a) ?? a;
      if (!net?.startsWith(core+".") || net !== (ports.get(b) ?? b)) continue;
      if (!nets.has(net)) nets.set(net, new Set());
      nets.get(net).add(id);
    }
  }
  return signal => {
    const base = busName(signal);
    const links = nets.get(ports.get(base) ?? base);
    return links?.size === 1 ? [...links][0] : null;
  };
}

function sourceRefs(mapping, context, locations) {
  const refs = [];
  const sources = [
    ...(mapping?.candidates ?? []).map(candidate => [candidate,"RTL candidate"]),
    ...(mapping?.source_provenance ?? []).map(hint => [hint,"Synthesis source hint"])
  ];
  for (const [ref,kind] of sources) {
    const loc = rtlSourceLocation(ref, context);
    if (!loc) continue;
    const end = Number.isInteger(ref.end_line) && ref.end_line >= loc.line && ref.end_line <= loc.file.line_count
      ? ref.end_line : loc.line;
    const id = [loc.key,loc.line,end,loc.signal,kind].join(":");
    locations[id] ??= {file:loc.key, line:loc.line, end, signal:loc.signal, kind};
    if (!refs.includes(id)) refs.push(id);
  }
  return refs;
}

function adaptPath(path, mapping, context, topology, findWire, locations) {
  const startInstance = path.startpoint.split(":")[0];
  const first = path.points.findIndex(p => p.instance === startInstance && /^Q[N]?$/.test(p.pin));
  const endPin = withoutCell(path.endpoint);
  const last = path.points.findIndex(p => withoutCell(p.name) === endPin);
  if (first < 0 || last <= first) throw new Error("Missing reported Q/D endpoints: " + path.id);
  const trace = buildRtlTrace(path, mapping, context);
  const mapped = trace.aligned && startInstance === mapping?.startpoint?.netlist?.split(":")[0] &&
    endPin === withoutCell(mapping?.endpoint?.netlist);
  const data = trace.steps.slice(first, last + 1);
  const pins = [], steps = [], pointTimes = [];
  let run;
  for (const [i, {point, mapping: entry}] of data.entries()) {
    const isEnd = i === data.length - 1;
    const rawName = withoutCell(point.name);
    const refs = mapped ? sourceRefs(entry, context, locations) : [];
    const end = i === 0 ? mapping?.startpoint : isEnd ? mapping?.endpoint : null;
    if (mapped && end) refs.unshift(...sourceRefs(end, context, locations));
    const rtl = [...new Set(refs)];
    pins.push({pin:rawName, instance:point.instance, cell:point.cell ?? "—",
      net:point.kind === "net" ? rawName : "—", increment:point.incr_ns, rtl});
    pointTimes.push(point.arrival_ns ?? undefined);
    // A landmark ends each contiguous cell-hierarchy interval. Q and D stay
    // separate even for a register feeding itself. Net rows belong to the interval.
    const startsInterval = !run || (point.kind === "cell" && (point.module !== run.module || run.point === 0 || isEnd));
    if (startsInterval) {
      const owner = instanceId(point.module);
      run = {module:point.module, node:Object.hasOwn(topology.nodes,owner) ? owner : null,
        label:point.module === "core" ? "Core logic" : rtlModuleLabel(point.module),
        point:i,signal:rawName,rtl:[],edges:[],candidateEdges:[],wirePoints:{}};
      steps.push(run);
    }
    if (point.kind === "cell") {
      run.point = i;
      run.signal = locations[rtl[0]]?.signal ?? rawName;
      run.rtl = rtl;
    }
    const exact = point.kind === "net" && findWire(core+"."+rawName);
    if (exact && !run.edges.includes(exact)) {
      run.edges.push(exact);
      run.wirePoints[exact] = i;
    }
    if (mapped && entry?.instance) {
      for (const ref of entry.candidates ?? []) {
        if (!ref.signal) continue;
        const candidate = findWire(entry.instance+"."+ref.signal);
        if (candidate && !run.candidateEdges.includes(candidate)) {
          run.candidateEdges.push(candidate);
          run.wirePoints[candidate] ??= i;
        }
      }
    }
  }
  for (const step of steps) {
    step.candidateEdges = step.candidateEdges.filter(id => !step.edges.includes(id));
    step.edges.push(...step.candidateEdges);
  }
  // Candidate names are navigation labels. Raw Q/D names remain available in
  // the reported pin table even when the separate mapping file is out of sync.
  const endpoint = (side,index) => ({signal:(mapped ? side?.candidates?.[0]?.signal : null) ?? pins[index].pin});
  const launch = endpoint(mapping?.startpoint,0), capture = endpoint(mapping?.endpoint,pins.length-1);
  return {
    id:path.id,scenario:path.corner_id+"-"+path.mode,query:"global",rank:path.rank,
    launch,capture,steps,optionLabel:"#"+path.rank+" · "+launch.signal+" → "+capture.signal,
    sourceNote:!mapped ? "Point order differs from the report. No RTL excerpt is shown." :
      "No source location for this pin. Only the reported hierarchy is available.",
    mapped, modules:path.modules ?? [],
    report:{startpoint:path.startpoint,endpoint:path.endpoint,source_path:pins},
    timing:{slack_ns:path.slack_ns,arrival_ns:path.points[last].arrival_ns,
      required_ns:path.required_ns,freq_mhz:path.freq_mhz,point_ns:pointTimes}
  };
}

export function adaptSingleSta(report, mapping, context, topology) {
  const revision = topology.revision;
  if (report.schema !== "proto-core-sta-paths/v2" || report.design.rtl_revision !== revision)
    throw new Error("Single-Issue STA report revision mismatch");
  if (mapping.schema !== "proto-core-rtl-netlist-mapping/v1" || mapping.source.rtl_revision !== revision ||
      context.schema !== "proto-core-rtl-context/v1" || context.generated_from.rtl_revision !== revision)
    throw new Error("Single-Issue RTL mapping revision mismatch");
  const locations = {}, findWire = wireLookup(topology);
  const byId = new Map(mapping.paths.map(p => [p.id,p]));
  const paths = report.paths.map(p => adaptPath(p,byId.get(p.id),context,topology,findWire,locations));
  const scenarios = new Map();
  for (const p of report.paths) {
    const id = p.corner_id+"-"+p.mode;
    scenarios.set(id,{id,stage:report.analysis.stage,mode:p.mode,corner:p.corner_id,liberty:p.corner_label});
  }
  const ranked = paths.filter(p => p.scenario.endsWith("-setup") && Number.isFinite(p.timing.slack_ns))
    .sort((a,b)=>a.timing.slack_ns-b.timing.slack_ns || a.rank-b.rank);
  const worst = ranked[0];
  const ordered = [...scenarios.values()].sort((a,b) =>
    Number(b.id === worst?.scenario) - Number(a.id === worst?.scenario));
  return {schema:report.schema,revision,engine:report.provenance.engine,analysis:report.analysis,design:report.design,
    clock:report.analysis.clock.name,period_ns:report.analysis.clock.period_ns,
    paths:paths.sort((a,b)=>a.rank-b.rank),scenarios:ordered,
    rtl_source:{revision,locations,files:context.files},
    reportStatus:report.status};
}
