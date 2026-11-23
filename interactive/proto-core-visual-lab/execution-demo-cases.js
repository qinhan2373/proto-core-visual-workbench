// 48 RV32IM cases, two Zicsr cases, and an extra misaligned LW stimulus.
// Stimuli and architectural outcomes are declared here;
// timing and internal states always come from RTL.
const baseExecutionDemoCases = [
  {
    id: "add",
    unit: "alu",
    mnemonic: "ADD",
    category: "arithmetic",
    instruction: "ADD x3, x1, x2",
    encoding: 0x002081b3,
    rs1: 5,
    rs2: 7,
    expected: 12,
    operands: 2,
    lesson: "ALU 组合运算，结果经 wb0 返回 Regfile。",
  },
  {
    id: "sub",
    unit: "alu",
    mnemonic: "SUB",
    category: "arithmetic",
    instruction: "SUB x3, x1, x2",
    encoding: 0x402081b3,
    rs1: 19,
    rs2: 7,
    expected: 12,
    operands: 2,
    lesson:
      "与 ADD 共用 ALU 数据路径，但选择减法运算；结果经 wb0 返回 Regfile。",
  },
  {
    id: "and",
    unit: "alu",
    mnemonic: "AND",
    category: "arithmetic",
    instruction: "AND x3, x1, x2",
    encoding: 0x0020f1b3,
    rs1: 13,
    rs2: 7,
    expected: 5,
    operands: 2,
    lesson: "展示逻辑运算仍沿用 ALU、wb0 和 Scoreboard 的同一条单指令路径。",
  },
  {
    id: "beq",
    unit: "bru",
    mnemonic: "BEQ",
    category: "branch",
    instruction: "BEQ x1, x2, +8",
    encoding: 0x00208463,
    rs1: 5,
    rs2: 5,
    expected: 0,
    operands: 2,
    target: 0x80000008,
    lesson: "两个操作数相等，纠正未取跳预测，重定向 IFU；不写通用寄存器。",
  },
  {
    id: "bne",
    unit: "bru",
    mnemonic: "BNE",
    category: "branch",
    instruction: "BNE x1, x2, +8",
    encoding: 0x00209463,
    rs1: 5,
    rs2: 7,
    expected: 0,
    operands: 2,
    target: 0x80000008,
    lesson: "两个操作数不相等，BRU 采用 BNE 条件并重定向 IFU；不写通用寄存器。",
  },
  {
    id: "mul",
    unit: "mlu",
    mnemonic: "MUL",
    category: "multiply",
    instruction: "MUL x3, x1, x2",
    encoding: 0x022081b3,
    rs1: 5,
    rs2: 7,
    expected: 35,
    operands: 2,
    lesson: "乘积先进入 MLU 结果寄存器，再经 wb0 写回；在途信号参与派发门控。",
  },
  {
    id: "mulh",
    unit: "mlu",
    mnemonic: "MULH",
    category: "multiply",
    instruction: "MULH x3, x1, x2",
    encoding: 0x022091b3,
    rs1: 0x70000000,
    rs2: 4,
    expected: 1,
    operands: 2,
    lesson:
      "展示 MLU 选择有符号乘积的高 32 位，仍先锁存 result_q 再经 wb0 写回。",
  },
  {
    id: "div",
    unit: "dvu",
    mnemonic: "DIV",
    category: "divide",
    instruction: "DIV x3, x1, x2",
    encoding: 0x0220c1b3,
    rs1: 20,
    rs2: 3,
    expected: 6,
    remainder: 2,
    operands: 2,
    lesson: "逐周期查看除法计数、商与余数；迭代完成后经 wb0 写回商。",
  },
  {
    id: "rem",
    unit: "dvu",
    mnemonic: "REM",
    category: "divide",
    instruction: "REM x3, x1, x2",
    encoding: 0x0220e1b3,
    rs1: 20,
    rs2: 3,
    expected: 2,
    remainder: 2,
    resultPart: "remainder",
    operands: 2,
    lesson: "与 DIV 共用 32 轮迭代，但 wb0 选择最终余数而不是商。",
  },
  {
    id: "csrrw",
    unit: "csr",
    mnemonic: "CSRRW",
    category: "csr",
    instruction: "CSRRW x3, mscratch, x1",
    encoding: 0x340091f3,
    rs1: 42,
    rs2: 0,
    csrInitial: 7,
    expected: 7,
    operands: 1,
    lesson:
      "Zicsr：x3 取得 mscratch 的旧值 7，mscratch 在写入沿更新为 x1 的 42。",
  },
  {
    id: "csrrs",
    unit: "csr",
    mnemonic: "CSRRS",
    category: "csr",
    instruction: "CSRRS x3, mscratch, x1",
    encoding: 0x3400a1f3,
    rs1: 42,
    rs2: 0,
    csrInitial: 7,
    csrExpected: 47,
    expected: 7,
    operands: 1,
    lesson:
      "Zicsr：x3 取得 mscratch 的旧值 7，CSRRS 将 rs1 的置位掩码与旧值合成为 47。",
  },
  {
    id: "lw",
    unit: "lsu",
    mnemonic: "LW",
    category: "memory",
    instruction: "LW x3, 0(x1)",
    encoding: 0x0000a183,
    rs1: 0x80100000,
    rs2: 0,
    expected: 42,
    operands: 1,
    memory: { address: 0x80100000, value: 42, waitCycles: 2 },
    lesson: "观察请求等待、同步返回与 LOAD_WB；load 经独立的 wb1 写回。",
  },
  {
    id: "lb",
    unit: "lsu",
    mnemonic: "LB",
    category: "memory",
    instruction: "LB x3, 0(x1)",
    encoding: 0x00008183,
    rs1: 0x80100000,
    rs2: 0,
    expected: 42,
    operands: 1,
    memory: { address: 0x80100000, value: 42, waitCycles: 2 },
    lesson: "展示字节加载的扩展结果沿同一 LSU 请求、响应和 wb1 路径返回。",
  },
];

const rType = (funct7, funct3, rs1 = 1, rs2 = 2, rd = 3) =>
  ((funct7 << 25) |
    (rs2 << 20) |
    (rs1 << 15) |
    (funct3 << 12) |
    (rd << 7) |
    0x33) >>>
  0;
const iType = (imm, funct3, rs1 = 1, rd = 3, opcode = 0x13) =>
  (((imm & 0xfff) << 20) |
    (rs1 << 15) |
    (funct3 << 12) |
    (rd << 7) |
    opcode) >>>
  0;
const uType = (imm20, opcode) => ((imm20 << 12) | (3 << 7) | opcode) >>> 0;
const bType = (offset, funct3, rs1 = 1, rs2 = 2) =>
  ((((offset >> 12) & 1) << 31) |
    (((offset >> 5) & 0x3f) << 25) |
    (rs2 << 20) |
    (rs1 << 15) |
    (funct3 << 12) |
    (((offset >> 1) & 0xf) << 8) |
    (((offset >> 11) & 1) << 7) |
    0x63) >>>
  0;
const jType = (offset, rd = 3) =>
  ((((offset >> 20) & 1) << 31) |
    (((offset >> 1) & 0x3ff) << 21) |
    (((offset >> 11) & 1) << 20) |
    (((offset >> 12) & 0xff) << 12) |
    (rd << 7) |
    0x6f) >>>
  0;

const baseAddress = 0x80100000;
const memoryExample = (
  id,
  mnemonic,
  encoding,
  funct3,
  value,
  expected,
  lesson,
  extra = {},
) => ({
  id,
  unit: "lsu",
  mnemonic,
  category: "memory",
  instruction: `${mnemonic} x3, 0(x1)`,
  encoding,
  rs1: baseAddress,
  rs2: 0,
  expected,
  operands: 1,
  operandSources: ["rs1"],
  memory: { address: baseAddress, value, waitCycles: 2 },
  lesson,
  ...extra,
});

const rv32iAdditionalCases = [
  ["slt", "SLT", 2, 5, 7, 1],
  ["sltu", "SLTU", 3, 5, 7, 1],
  ["xor", "XOR", 4, 5, 7, 2],
  ["or", "OR", 6, 5, 7, 7],
  ["sll", "SLL", 1, 3, 2, 12],
  ["srl", "SRL", 5, 20, 2, 5],
  ["sra", "SRA", 5, 0xffff_ffec, 2, 0xffff_fffb],
].map(([id, mnemonic, funct3, rs1, rs2, expected]) => ({
  id,
  unit: "alu",
  mnemonic,
  category: "arithmetic",
  instruction: `${mnemonic} x3, x1, x2`,
  encoding: rType(mnemonic === "SRA" ? 0x20 : 0, funct3),
  rs1,
  rs2,
  expected,
  operands: 2,
  lesson: `${mnemonic} 沿 ALU 的寄存器操作数路径执行，结果经 wb0 写回。`,
}));

const aluImmediateCases = [
  ["addi", "ADDI", 0, 5, 7, 12],
  ["slti", "SLTI", 2, 5, 7, 1],
  ["sltiu", "SLTIU", 3, 5, 7, 1],
  ["xori", "XORI", 4, 5, 3, 6],
  ["ori", "ORI", 6, 5, 3, 7],
  ["andi", "ANDI", 7, 5, 3, 1],
  ["slli", "SLLI", 1, 3, 2, 12],
  ["srli", "SRLI", 5, 20, 2, 5],
  ["srai", "SRAI", 5, 0xffff_fff0, 2, 0xffff_fffc],
].map(([id, mnemonic, funct3, rs1, immediate, expected]) => ({
  id,
  unit: "alu",
  mnemonic,
  category: "arithmetic",
  instruction: `${mnemonic} x3, x1, ${immediate}`,
  encoding: iType(mnemonic === "SRAI" ? immediate | 0x400 : immediate, funct3),
  rs1,
  rs2: 0,
  immediate,
  operandValues: { rs1, rs2: immediate },
  operandLabels: { rs2: "imm" },
  expected,
  operands: 2,
  operandSources: ["rs1", "rs2"],
  lesson: `${mnemonic} 展示 rs1 与立即数常量选择进入 ALU，结果经 wb0 写回。`,
}));

const rv32mAdditionalCases = [
  {
    id: "mulhsu",
    mnemonic: "MULHSU",
    funct3: 2,
    rs1: 0xffff_fffe,
    rs2: 3,
    expected: 0xffff_ffff,
    lesson: "MLU 计算有符号 rs1 与无符号 rs2 的乘积高 32 位。",
  },
  {
    id: "mulhu",
    mnemonic: "MULHU",
    funct3: 3,
    rs1: 0x80000000,
    rs2: 2,
    expected: 1,
    lesson: "MLU 计算无符号乘积的高 32 位，再经 wb0 写回。",
  },
  {
    id: "divu",
    mnemonic: "DIVU",
    funct3: 5,
    rs1: 20,
    rs2: 3,
    expected: 6,
    remainder: 2,
    lesson: "DVU 复用 32 轮迭代，按无符号规则写回商。",
  },
  {
    id: "remu",
    mnemonic: "REMU",
    funct3: 7,
    rs1: 20,
    rs2: 3,
    expected: 2,
    remainder: 2,
    resultPart: "remainder",
    lesson: "DVU 复用 32 轮迭代，按无符号规则写回余数。",
  },
].map((item) => ({
  ...item,
  unit: item.funct3 >= 4 ? "dvu" : "mlu",
  category: item.funct3 >= 4 ? "divide" : "multiply",
  instruction: `${item.mnemonic} x3, x1, x2`,
  encoding: rType(1, item.funct3),
  operands: 2,
}));

const rv32iControlCases = [
  ["blt", "BLT", 4, 0xffff_ffff, 1],
  ["bge", "BGE", 5, 1, 1],
  ["bltu", "BLTU", 6, 1, 2],
  ["bgeu", "BGEU", 7, 2, 1],
].map(([id, mnemonic, funct3, rs1, rs2]) => ({
  id,
  unit: "bru",
  mnemonic,
  category: "branch",
  instruction: `${mnemonic} x1, x2, +8`,
  encoding: bType(8, funct3),
  rs1,
  rs2,
  expected: 0,
  operands: 2,
  target: 0x80000008,
  writesRd: false,
  completion: "redirect",
  lesson: `${mnemonic} 在 BRU 中完成有符号或无符号比较并重定向 IFU，不写回寄存器。`,
}));

const rv32iMemoryCases = [
  memoryExample(
    "lh",
    "LH",
    0x00009183,
    1,
    0x00008001,
    0xffff_8001,
    "展示半字加载的符号扩展，结果经 wb1 写回。",
  ),
  memoryExample(
    "lbu",
    "LBU",
    0x0000c183,
    4,
    0x00000080,
    0x80,
    "展示字节加载的零扩展，结果经 wb1 写回。",
  ),
  memoryExample(
    "lhu",
    "LHU",
    0x0000d183,
    5,
    0x00008001,
    0x8001,
    "展示半字加载的零扩展，结果经 wb1 写回。",
  ),
];

const storeCases = [
  ["sb", "SB", 0, 0xab, 1],
  ["sh", "SH", 1, 0xbeef, 3],
  ["sw", "SW", 2, 0xdead_beef, 15],
].map(([id, mnemonic, funct3, value, mask]) => ({
  id,
  unit: "lsu",
  mnemonic,
  category: "memory",
  instruction: `${mnemonic} x2, 0(x1)`,
  encoding: ((2 << 20) | (1 << 15) | (funct3 << 12) | 0x23) >>> 0,
  rs1: baseAddress,
  rs2: value,
  expected: 0,
  operands: 2,
  operandSources: ["rs1", "rs2"],
  memory: {
    address: baseAddress,
    value,
    store: true,
    writeMask: mask,
    waitCycles: 2,
  },
  writesRd: false,
  completion: "memory",
  lesson: `${mnemonic} 通过 LSU 发出写请求，观察写数据、字节掩码和握手；不产生通用寄存器写回。`,
}));

const jumpCases = [
  {
    id: "jal",
    mnemonic: "JAL",
    instruction: "JAL x3, +8",
    encoding: jType(8),
    rs1: 0,
    rs2: 0,
    expected: 0x80000004,
    operands: 0,
    operandSources: [],
    target: 0x80000008,
    writesRd: true,
    completion: "writeback",
    lesson: "BRU 计算 JAL 目标并同时把 PC+4 作为链接地址经 wb0 写回 x3。",
  },
  {
    id: "jalr",
    mnemonic: "JALR",
    instruction: "JALR x3, 8(x1)",
    encoding: iType(8, 0, 1, 3, 0x67),
    rs1: 0x80000000,
    rs2: 0,
    immediate: 8,
    expected: 0x80000004,
    operands: 1,
    operandSources: ["rs1"],
    target: 0x80000008,
    writesRd: true,
    completion: "writeback",
    lesson: "JALR 使用 rs1 加立即数生成对齐目标，同时经 wb0 写回链接地址。",
  },
].map((item) => ({ ...item, unit: "bru", category: "branch" }));

const specialCases = [
  {
    id: "lui",
    unit: "alu",
    mnemonic: "LUI",
    category: "arithmetic",
    instruction: "LUI x3, 0x12345",
    encoding: uType(0x12345, 0x37),
    rs1: 0,
    rs2: 0,
    expected: 0x12345000,
    operands: 1,
    operandSources: ["rs2"],
    operandValues: { rs2: 0x12345000 },
    operandLabels: { rs2: "imm<<12" },
    lesson: "高位立即数通过 Regfile 的 rs2 常量选择进入 ALU。",
  },
  {
    id: "auipc",
    unit: "alu",
    mnemonic: "AUIPC",
    category: "arithmetic",
    instruction: "AUIPC x3, 0x1",
    encoding: uType(1, 0x17),
    rs1: 0,
    rs2: 0,
    expected: 0x80001000,
    operands: 2,
    operandSources: ["rs1", "rs2"],
    operandValues: { rs1: 0x80000000, rs2: 0x1000 },
    operandLabels: { rs1: "PC", rs2: "imm<<12" },
    lesson: "IFU 的当前 PC 与高位立即数分别通过两个常量选择进入 ALU。",
  },
  {
    id: "fence",
    unit: "alu",
    mnemonic: "FENCE",
    category: "system",
    instruction: "FENCE",
    encoding: 0x0000000f,
    rs1: 0,
    rs2: 0,
    expected: 0,
    operands: 0,
    operandSources: [],
    writesRd: false,
    completion: "writeback",
    lesson:
      "FENCE 沿本核的 ALU 派发路径完成，但 rd 固定为 x0，不产生架构写回。",
  },
  {
    id: "ecall",
    unit: "bru",
    mnemonic: "ECALL",
    category: "system",
    instruction: "ECALL",
    encoding: 0x00000073,
    rs1: 0,
    rs2: 0,
    expected: 0,
    operands: 0,
    operandSources: [],
    writesRd: false,
    completion: "halt",
    allowFault: true,
    lesson: "ECALL 进入 Fault Ctrl / CSR 异常处理；仿真配置在捕获异常后停止。",
  },
  {
    id: "ebreak",
    unit: "bru",
    mnemonic: "EBREAK",
    category: "system",
    instruction: "EBREAK",
    encoding: 0x00100073,
    rs1: 0,
    rs2: 0,
    expected: 0,
    operands: 0,
    operandSources: [],
    writesRd: false,
    completion: "halt",
    allowFault: true,
    lesson: "EBREAK 进入 Fault Ctrl / CSR 异常处理；仿真配置在捕获异常后停止。",
  },
];

// A second LW stimulus exercises the LSU's alignment guard before any DBUS
// request. SIM_HALT stops after fault capture, not after a handler executes.
const alignmentCase = {
  id: "lw-misaligned",
  unit: "lsu",
  mnemonic: "LW",
  variant: "非对齐",
  category: "memory",
  instruction: "LW x3, 0(x1)",
  encoding: 0x0000a183,
  rs1: 0x80100001,
  rs2: 0,
  expected: 0,
  operands: 1,
  writesRd: true,
  completion: "halt",
  allowFault: true,
  misaligned: true,
  lesson:
    "字地址非对齐，LSU 阻止 DBUS 请求并上报故障；本例停在异常捕获，不执行异常处理程序。",
};

export const executionDemoCases = [
  ...baseExecutionDemoCases,
  ...rv32iAdditionalCases,
  ...aluImmediateCases,
  ...rv32mAdditionalCases,
  ...rv32iControlCases,
  ...rv32iMemoryCases,
  ...storeCases,
  ...jumpCases,
  ...specialCases,
  alignmentCase,
].map((example) => ({
  writesRd: example.writesRd ?? !example.target,
  completion:
    example.completion ??
    (example.target
      ? example.writesRd
        ? "writeback"
        : "redirect"
      : example.memory?.store
        ? "memory"
        : "writeback"),
  operandSources:
    example.operandSources ??
    Array.from({ length: example.operands || 0 }, (_, i) => `rs${i + 1}`),
  ...example,
}));
export const demoCaseById = (id) =>
  executionDemoCases.find((example) => example.id === id);
