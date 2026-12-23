import { catalog, groups, revision } from "./catalog-model.js?v=reader-b2";
import { logicGroups, operationFor, operationBadges } from "../../docs/visual/js/multi-logic.js?v=5e832a8284d1e9ce";

const originals = new Map(catalog.map(m => [m.id, m]));
const unitRoles = {
  regfile: ["Regfile", "保存整数架构寄存器，提供源操作数并接收写回。", "x0 的架构读值恒为零。读地址何时生效、写口数量及旁路取决于具体实现。"],
  decode: ["Decode", "把指令字拆成寄存器字段、立即数和指令匹配位。", "rd、rs1、rs2 标识寄存器，立即数按指令格式拼接。"],
  alu: ["ALU", "执行整数加减、比较、逻辑和移位运算。", "运算控制选择操作，两个操作数经过运算得到一个结果。"],
  mlu: ["Multiply", "执行整数乘法，按指令选取乘积的低位或高位。", "MUL 取积的低 32 位，MULH、MULHSU、MULHU 按有符号性选择高 32 位。"],
  dvu: ["Divide", "执行有符号或无符号整数除法，给出商或余数。", "DIV、DIVU 选择商，REM、REMU 选择余数。"],
  csr: ["CSR", "维护机器态控制与状态寄存器，记录异常并提供中断状态。", "软件通过 CSR 指令访问寄存器，异常入口会更新 mepc、mcause 和 mtval。"],
};
const configuredCatalog = catalog.filter(m => !["itcm", "dtcm", "itcm_arbiter"].includes(m.id));
const sharedSystem = configuredCatalog.filter(m => ["bus", "memory"].includes(m.group) || m.id === "top");
const coreCommon = Object.entries(unitRoles).map(([id, [title, summary, role]]) => ({
  id, title, type: title, family: originals.get(id).family, group: "units", stage: "核内模块",
  summary, details: [role], paths: [], shape: summary, commonSymbol: true,
}));

export const pages = {
  common: {
    title: "通用模块", description: "查阅跨架构的模块职责，打开具体实现可查看端口和源码。",
    groups: [{id: "units", label: "核内模块"}, ...groups.filter(g => ["bus", "memory", "boundary"].includes(g.id))],
    entries: [...coreCommon, ...sharedSystem],
  },
  multi: {
    title: "Multi", load: loadMultiPage, resource: "多周期拓扑", description: "浏览多周期核心的局部逻辑、寄存器和接口。搜索模块名可直接查看本核实现。",
    groups: [{id: "units", label: "核内实例"}, {id: "logic", label: "局部逻辑",
      order: ["branch", "npc", "instruction_class", "address", "load", "csr_new", "ex_result", "wb", "trap", "pc_write"]},
      {id: "registers", label: "状态寄存器"}, {id: "ports", label: "接口"},
      {id: "system", label: "存储系统"}, {id: "integration", label: "集成与可选配置"}],
  },
  "proto-soc": {
    title: "Proto-SoC", description: "按总线、存储器和外设查阅地址窗口、寄存器与 RTL 端口。",
    groups: [
      {id: "fabric", label: "总线与复位"},
      {id: "memory", label: "片上与外部存储"},
      {id: "control", label: "中断、DMA 与系统控制"},
      {id: "peripherals", label: "APB4 片上外设"},
    ],
    load: loadSocPage, resource: "SoC 综合数据",
  },
  "single-issue": {
    title: "Single-Issue", description: "按流水区域查阅单发射实现的模块、实例层次与端口。", groups, entries: configuredCatalog, revision,
  },
};

// The IDs below are from the workbench topology. Line anchors refer to its pinned RTL.
const lines = {
  instruction_class: "213-L221", ir: "485-L489", operands: "485-L489", npc_q: "492-L496",
  result_q: "493", csr_wdata_q: "496", pc: "96", pc_write: "529-L539",
  cause: "104-L105", irq: "40-L42", reset_vector: "465-L466", ibus: "44-L54",
  dbus: "56-L64", trap: "345-L371",
};
const unitNotes = {
  regfile: ["两个组合读口从取回的指令字取得 rs1_addr、rs2_addr。DECODE 结束时 a_q、b_q 锁存读值。",
    "WRITEBACK 中 rd_wen 与 writes_rd 对应，时钟上升沿将 rd_data 写入非零 rd_addr。"],
  decode: ["u_decode 直接实例化在 core 内。inst 接 ir，decode_lb 等输出连接到 d_lb 等核内信号。is_load 等分类由 core.v 组合生成。"],
  alu: ["alu_op 选择运算，alu_a、alu_b 是 core 已选择的操作数。alu_result 直接进入执行结果选择逻辑。"],
  mul: ["两个输入各扩展到 33 位，组合乘法产生乘积，mul_op 选择返回高字或低字。"],
  div: ["start 接收输入，is_signed 和 want_rem 选择运算模式。启动后第 33 拍 done 与结果一起有效。"],
  csr: ["csr_addr 取自 ir[31:20]。csr_rdata 提供旧值，csr_wdata 接 csr_wdata_q。"],
};
const multiSymbol = {mul: "mlu", div: "dvu"};
export function implementationId(page, id) {
  return page === "multi" ? ({mlu: "mul", dvu: "div"}[id] ?? id) : id;
}
// Membership is explicit by module identity. Reusing a glyph alone does not
// make a piece of architecture-specific logic a shared module.
const commonByImplementation = new Map(["multi", "single-issue"].map(key => [
  key, new Map(pages.common.entries.map(module => [implementationId(key, module.id), module])),
]));
export function commonEntry(page, id) {
  return commonByImplementation.get(page)?.get(id);
}
export function catalogHash(page, id) {
  const prefix = page === "common" && !id ? "#catalog" : "#catalog/" + page;
  return id ? prefix + "/" + id : prefix;
}

function multiEntries(topology) {
  const entries = Object.entries(topology.nodes).map(([nodeId, n]) => {
    const related = logicGroups.filter(g => g.node === nodeId);
    const type = nodeId.split(".").at(-1).replace(/^u_/, "");
    if (n.kind === "memory") {
      const base = originals.get(type);
      return {...base, title: n.label, group: "system", paths: [nodeId], alias: base.title};
    }
    if (n.kind === "unit") {
      const symbol = multiSymbol[type] ?? type;
      const base = originals.get(symbol);
      return {id: type, type, symbol, title: n.label, family: base.family, group: "units", stage: "核内 RTL 实例",
        alias: n.alias, paths: ["top.u_core." + nodeId], file: "core/" + type + ".v",
        pins: topology.pins[nodeId], summary: n.description ?? unitRoles[symbol][1],
        details: [...unitNotes[type], ...related.map(g => g.reads)], shape: n.sub};
    }

    const op = operationFor(nodeId);
    const group = n.kind === "interface" ? "ports" : op ? "logic" : "registers";
    const stage = {ports: "接口", logic: "核内局部逻辑", registers: "状态寄存器"}[group];
    const classes = Object.entries(n.classes ?? {}).map(([signal, terms]) => signal + " = " + terms.join(" || "));
    return {id: nodeId === "top" ? "axi_port" : nodeId, type: n.sub, title: n.label, group, stage,
      alias: n.alias, family: {ports: "interface", logic: "control", registers: "storage"}[group],
      glyph: operationBadges[op] ?? (group === "ports" ? "I/O" : "REG"),
      shape: n.sub, summary: n.description ?? related[0]?.reads, details: related.map(g => g.reads),
      equations: classes, paths: [nodeId === "top" ? "top" : "top.u_core"],
      file: nodeId === "top" ? "top.v" : "core/core.v", line: lines[nodeId] ?? related[0]?.lines};
  });
  const represented = new Set(entries.map(m => m.id));
  return [...entries, ...sharedSystem.filter(m => !represented.has(m.id)).map(m => ({...m, group: "integration"}))];
}

let loading;
export function loadMultiPage() {
  if (!loading) {
    const url = new URL("../../docs/visual/data/multi-cycle/topology.json?v=5e832a8284d1e9ce", import.meta.url);
    loading = fetch(url).then(async response => {
      if (!response.ok) throw new Error("Topology HTTP " + response.status);
      const topology = await response.json();
      pages.multi.entries = multiEntries(topology);
      pages.multi.revision = topology.revision;
    }).catch(error => { loading = undefined; throw error; });
  }
  return loading;
}

let socLoading;
function loadSocPage() {
  return socLoading ??= import("./soc-catalog.js?v=soc-catalog-1")
    .then(soc => soc.loadCatalog())
    .then(data => Object.assign(pages["proto-soc"], data))
    .catch(error => { socLoading = undefined; throw error; });
}
