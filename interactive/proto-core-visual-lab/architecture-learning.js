import { relationships } from "./architecture-model.js";
import { fanoutRoute } from "./architecture-fanout.js";

const exceptionNodes = new Set(["fault"]);
export const nodeVisibleInMode = (node, mode) =>
  mode === "full" || !exceptionNodes.has(node.id);

export function relationVisibleInMode(relation, mode) {
  return (
    mode === "full" ||
    relation.id === "gating" ||
    ![...relation.from, ...relation.to].some((id) => exceptionNodes.has(id))
  );
}

// A shared control bundle survives when just one of its sources is hidden.
// Keep the RTL conditions in its interface table; remove only the route to
// Fault Ctrl. This projection never changes the editable/saved relationship.
export function relationInMode(relation, mode) {
  if (mode === "full" || relation.id !== "gating") return relation;
  return {
    ...relation,
    from: relation.from.filter((id) => !exceptionNodes.has(id)),
    paths: relation.paths.filter((_, i) => relation.pathSources[i] !== "fault"),
    pathSources: relation.pathSources.filter((id) => id !== "fault"),
    note: `${relation.note} 当前隐藏 Fault Ctrl 的专用分支；接口表保留完整 RTL 条件。乘除法在途、LSU 等待和重定向等共享门控仍然存在。`,
  };
}

export const instructionCategories = [
  { id: "all", label: "全部架构" },
  {
    id: "arithmetic",
    label: "算术与逻辑",
    detail:
      "ALU 执行算术、比较、逻辑和移位；LUI / AUIPC 与立即数也经 Regfile 的常量选择送入执行级。",
  },
  {
    id: "memory",
    label: "访存",
    detail:
      "LSU 计算基址加立即数。地址决定使用 DTCM、ITCM 或外部通道，高亮展示这些可选路径。",
  },
  {
    id: "branch",
    label: "分支与跳转",
    detail:
      "BRU 判断分支或计算跳转目标，并在需要时重定向 IFU；JAL / JALR 的链接地址走 wb0。",
  },
  {
    id: "multiply",
    label: "乘法",
    detail:
      "MLU 执行乘法，结果经 wb0 写回；在途信息经公共派发门控阻止后续派发。",
  },
  {
    id: "divide",
    label: "除法与取余",
    detail: "DVU 迭代计算商或余数，结果经 wb0 写回；在途信息参与公共派发门控。",
  },
  {
    id: "csr",
    label: "CSR 示例 · Zicsr",
    detail:
      "CSRRW / CSRRS 读出 CSR 旧值经 wb0 写回，并按各自规则更新所选 CSR；属于 Zicsr 扩展。",
  },
  {
    id: "system",
    label: "系统",
    detail:
      "本核将 FENCE 派发到 ALU，rd 强制为 x0；ECALL / EBREAK 经 BRU 进入系统处理路径。",
  },
];

const make = (names, category, unit, operands, writesRd, extra = {}) =>
  names
    .split(" ")
    .map((name) => ({ name, category, unit, operands, writesRd, ...extra }));

// RV32I (40) + M (8). Zicsr, Zifencei and Zicbom are separate extensions.
// Routing follows the pinned decode.v / dispatch.v / core.v, not a generic
// textbook pipeline. Operand names refer to execution buses, including constants.
export const instructions = [
  ...make(
    "ADD SUB SLT SLTU XOR OR AND SLL SRL SRA",
    "arithmetic",
    "alu",
    ["rf_rs1_data", "rf_rs2_data"],
    true,
  ),
  ...make(
    "ADDI SLTI SLTIU XORI ORI ANDI SLLI SRLI SRAI",
    "arithmetic",
    "alu",
    ["rf_rs1_data", "rf_rs2_data"],
    true,
    { note: "rs1 来自寄存器，立即数经 Regfile 的 rs2 常量选择送入 ALU。" },
  ),
  ...make("LUI", "arithmetic", "alu", ["rf_rs2_data"], true, {
    note: "高位立即数经 Regfile 的 rs2 常量选择送入 ALU；不读取源寄存器。",
  }),
  ...make("AUIPC", "arithmetic", "alu", ["rf_rs1_data", "rf_rs2_data"], true, {
    note: "PC 与高位立即数分别经 Regfile 的 rs1 / rs2 常量选择送入 ALU。",
  }),
  ...make("LB LH LW LBU LHU", "memory", "lsu", ["rf_rs1_data"], true, {
    kind: "load",
    note: "基址经 rs1 输入，返回数据由 LSU 扩展后，经 wb1 写入 rd。",
  }),
  ...make("SB SH SW", "memory", "lsu", ["rf_rs1_data", "rf_rs2_data"], false, {
    kind: "store",
    note: "rs1 提供基址，rs2 提供待存数据；store 不写回通用寄存器。",
  }),
  ...make(
    "BEQ BNE BLT BGE BLTU BGEU",
    "branch",
    "bru",
    ["rf_rs1_data", "rf_rs2_data"],
    false,
    { note: "比较两个源寄存器并判断是否重定向，不写回通用寄存器。" },
  ),
  ...make("JAL", "branch", "bru", [], true, {
    note: "目标地址与 PC 来自 Dispatch，链接地址经 wb0 写入 rd；不读取源寄存器。",
  }),
  ...make("JALR", "branch", "bru", ["rf_rs1_data"], true, {
    note: "基址来自 rs1，目标立即数来自 Dispatch；链接地址经 wb0 写入 rd。",
  }),
  ...make(
    "MUL MULH MULHSU MULHU",
    "multiply",
    "mlu",
    ["rf_rs1_data", "rf_rs2_data"],
    true,
  ),
  ...make(
    "DIV DIVU REM REMU",
    "divide",
    "dvu",
    ["rf_rs1_data", "rf_rs2_data"],
    true,
  ),
  ...make("FENCE", "system", "alu", [], false, {
    note: "在公共阻塞条件解除后派发到 ALU，rd 强制为 x0，不更新通用寄存器。",
  }),
  ...make("ECALL EBREAK", "system", "bru", [], false, {
    exception: true,
    note: "BRU 发出系统操作，经 Fault Ctrl 与 CSR 处理；EBREAK 是否停机还取决于本核的配置。",
  }),
];

// Keep the RV32IM inventory distinct from the extra teaching example.
export const supplementalInstructions = make(
  "CSRRW CSRRS",
  "csr",
  "csr",
  ["rf_rs1_data"],
  true,
  {
    extension: "Zicsr",
    note: "本例读取 mscratch 旧值，并按 CSRRW / CSRRS 规则更新 CSR。",
  },
);
export const selectableInstructions = [
  ...instructions,
  ...supplementalInstructions,
];

const fetchEdges = [
  "ibus",
  "i-itcm",
  "itcm-cmd",
  "itcm-rsp",
  "i-external",
  "i-axi",
  "axi",
  "hint-i",
];
const fetchNodes = [
  "ibus_router",
  "itcm_arbiter",
  "itcm",
  "ipath",
  "axi_arbiter",
  "axi_port",
];
const dataEdges = [
  "dbus",
  "d-itcm",
  "itcm-cmd",
  "itcm-rsp",
  "dtcm",
  "d-external",
  "d-axi",
  "axi",
  "hint-d",
];
const dataNodes = [
  "dbus_router",
  "dtcm",
  "dpath",
  "itcm_arbiter",
  "itcm",
  "axi_arbiter",
  "axi_port",
];

export function instructionFocus(category = "all", name = "") {
  if (category === "all" && !name) return null;
  const members = selectableInstructions.filter((item) =>
    name ? item.name === name : item.category === category,
  );
  if (!members.length) return null;
  const actualCategory = instructionCategories.find(
    (item) => item.id === members[0].category,
  );
  const primaryNodes = new Set(["ifu", "dispatch"]);
  const primaryEdges = new Set(["inst", "cmd-trunk"]);
  const contextNodes = new Set(["scoreboard", "gates", ...fetchNodes]);
  const contextEdges = new Set(["score", "gating", ...fetchEdges]);
  const operands = new Set();
  const operandUnits = new Set();
  const writeback = new Set();
  const redirectSources = new Set();
  for (const item of members) {
    primaryNodes.add(item.unit);
    primaryEdges.add(`cmd-${item.unit}`);
    if (item.operands.length) {
      primaryNodes.add("regfile");
      primaryEdges.add("rf-select");
      primaryEdges.add("operand-trunk");
      primaryEdges.add(`operand-${item.unit}`);
      operandUnits.add(item.unit);
      item.operands.forEach((operand) => operands.add(operand));
    }
    if (item.writesRd) {
      const wb = item.unit === "lsu" ? "wb1" : "wb0";
      primaryNodes.add(wb);
      primaryNodes.add("regfile");
      primaryEdges.add(item.unit === "lsu" ? "lsu-wb1" : `wb-${item.unit}`);
      primaryEdges.add(`${wb}-rf`);
      primaryEdges.add("score-clear");
      writeback.add(wb);
    }
    if (item.unit === "lsu") {
      dataNodes.forEach((id) => primaryNodes.add(id));
      dataEdges.forEach((id) => primaryEdges.add(id));
    }
    if (item.category === "branch") {
      primaryEdges.add("redirect");
      redirectSources.add("bru");
    }
    if (item.exception) {
      primaryNodes.add("fault");
      primaryNodes.add("csr");
      primaryEdges.add("fault-bru");
      primaryEdges.add("fault-csr");
      primaryEdges.add("redirect");
      redirectSources.add("csr");
    }
  }
  return {
    category: actualCategory.id,
    title: name || `${actualCategory.label} · ${members.length} 条指令`,
    detail: `${actualCategory.detail}${name && members[0].note ? ` ${members[0].note}` : ""}`,
    members,
    units: new Set(members.map((item) => item.unit)),
    primaryNodes,
    primaryEdges,
    contextNodes,
    contextEdges,
    operands,
    operandUnits,
    writeback,
    redirectSources,
    exception: members.some((item) => item.exception),
  };
}

export const partialFocusRelations = new Set([
  "cmd-trunk",
  "operand-trunk",
  "score-clear",
  "redirect",
  "itcm-rsp",
]);

// Highlight only the used portion of shared compact routes. Other branches
// remain visible in the background, with the original hit area and layout.
export function instructionPaths(relation, focus) {
  if (relation.id === "cmd-trunk" || relation.id === "operand-trunk") {
    const units =
      relation.id === "cmd-trunk" ? focus.units : focus.operandUnits;
    return relationships
      .filter((r) => r.parent === relation.id && units.has(r.to[0]))
      .map((r) => fanoutRoute(relation, r.paths[0][0]));
  }
  if (relation.id === "redirect")
    return relation.paths.filter((_, i) =>
      focus.redirectSources.has(i === 0 ? "bru" : "csr"),
    );
  if (relation.id === "itcm-rsp")
    return focus.units.has("lsu") ? relation.paths : relation.paths.slice(0, 1);
  if (relation.id === "score-clear") {
    return [...focus.writeback].map((wb) => {
      const source = relation.paths[wb === "wb0" ? 0 : 1];
      return fanoutRoute(
        {
          ...relation,
          paths: [source, ...relation.paths.filter((path) => path !== source)],
        },
        relation.paths[0].at(-1),
      );
    });
  }
  return relation.paths;
}

export function operandRelevant(relation, field, focus) {
  if (relation.id === "redirect") {
    if (field.name.startsWith("csr_redirect"))
      return focus.redirectSources.has("csr");
    if (field.name.startsWith("redirect_"))
      return focus.redirectSources.has("bru");
    return focus.redirectSources.size > 0;
  }
  if (relation.id !== "operand-trunk" && relation.parent !== "operand-trunk")
    return true;
  return focus.members.some(
    (item) =>
      (relation.id === "operand-trunk" || item.unit === relation.to[0]) &&
      item.operands.includes(field.name),
  );
}
