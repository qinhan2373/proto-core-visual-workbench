// Display bindings for core.v's combinational writeback paths. Values come
// from the RTL trace; this file neither arbitrates nor simulates instructions.
import { formatValue } from "./data.js?v=5e832a8284d1e9ce";

export const writebacks = {
  wb0: {
    title: "wb0 · Result Select", kind: "combinational select",
    summary: "ALU, BRU, CSR, MLU and DVU results are selected in core.v and drive Regfile write port 0.",
    sources: ["alu", "bru", "csr", "mlu", "dvu"], prefix: "top.u_core.wb0_", port: 0,
  },
  wb1: {
    title: "wb1 · LSU Writeback", kind: "direct writeback",
    summary: "LSU load data drives Regfile write port 1 through an independent write port.",
    sources: ["lsu"], prefix: "top.u_core.lsu_wb_", port: 1,
  },
};

export function writebackSnapshot(id, trace, cycle) {
  const definition = writebacks[id];
  const value = suffix => trace?.value(definition.prefix + suffix, cycle) ?? null;
  const valid = value("valid"), address = value("addr"), data = value("data");
  const sources = definition.sources.map(unit => ({
    unit, prefix: `top.u_core.${unit}_wb_`,
    active: trace?.bit(`top.u_core.${unit}_wb_valid`, cycle) || false,
  }));
  const active = valid === "1", knownAddress = address !== null && /^[0-9a-f]+$/i.test(address);
  const rd = knownAddress ? parseInt(address, 16) : null;
  const source = sources.filter(s => s.active).map(s => s.unit.toUpperCase()).join(" / ");
  const status = !trace ? "Waiting for trace" : active ? `${source || "?"} · ${rd === null ? "rd=?" : `x${rd}`} ← ${formatValue(data, 32)}${rd === 0 ? " (x0: no write)" : ""}` : valid === "0" ? "No writeback this cycle" : "valid unknown";
  return { definition, valid, address, data, rd, active, sources, status };
}

export function isWritebackRecord(id, record) {
  if (record.logicalWriteback) return record.logicalWriteback === id;
  if (!writebacks[id] || record.to !== "top.u_core.u_regfile") return false;
  // A mux condition is a dependency, not the corresponding data field.
  const suffix = /^wb_(valid|addr|data)$/.exec(record.src_port)?.[1];
  return !!suffix && writebacks[id].sources.some(unit => record.from === `top.u_core.u_${unit}`) && record.dst_port === `${id}_${suffix}`;
}

export function writebackGeometry(id, layout) {
  const body = writebacks[id] && layout.reference?.geometry.nodes[id]?.body;
  if (!body) return null;
  return resultLogicGeometry(body.w, body.h, id === "wb0");
}

// The result-select body represents combinational logic inside the core.
// Its drawing and its wire attachment points must use the same trapezoid.
export function resultLogicGeometry(width, height, select, inset = 40, outputSide = "bottom") {
  if (select && (outputSide === "left" || outputSide === "right")) {
    const inputX = outputSide === "right" ? 0 : width;
    const outputX = width - inputX;
    const trim = Math.min(inset, height * .25);
    return { width, height, ports: [], outline: [
      [inputX, 0], [outputX, trim], [outputX, height - trim], [inputX, height], [inputX, 0]
    ] };
  }
  const outline = select ? [[0, 0], [width, 0], [width - inset, height], [inset, height], [0, 0]] :
    [[0, 0], [width, 0], [width, height], [0, height], [0, 0]];
  return { width, height, outline, ports: [] };
}
