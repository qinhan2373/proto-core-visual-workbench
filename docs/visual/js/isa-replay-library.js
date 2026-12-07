import {decodeRiscvWord} from "./riscv-decode.js";

const groups = [
  ["ALU 立即数 (RV32I)", "ALU immediate (RV32I)", "addi slti sltiu xori ori andi slli srli srai"],
  ["ALU 寄存器 (RV32I)", "ALU register (RV32I)", "add sub sll slt sltu xor srl sra or and"],
  ["高位与跳转 (U / J)", "Upper immediate & jump (U / J)", "lui auipc jal jalr"],
  ["条件分支 (Branch)", "Conditional branch", "beq bne blt bge bltu bgeu"],
  ["访存加载 (Load)", "Load", "lb lh lw lbu lhu"],
  ["访存存储 (Store)", "Store", "sb sh sw"],
  ["乘除扩展 (RV32M)", "Multiply & divide (RV32M)", "mul mulh mulhsu mulhu div divu rem remu"],
  ["控制状态寄存器 (Zicsr)", "Control/status registers (Zicsr)", "csrrw csrrs csrrc csrrwi csrrsi csrrci"],
  ["系统与同步", "System / Fence / CBO", "ecall ebreak mret wfi fence fence.i cbo.inval cbo.clean cbo.flush"]
];

export function createReplayLibrary(raw, architecture, revision, links) {
  if (raw.meta?.rtl_revision !== revision || raw.meta.architecture !== architecture.id ||
      raw.meta.stop_reason !== "tohost-pass") throw Error("ISA replay: incompatible capture");
  const examples = raw.meta.isa_replay.examples;
  const assembly = new Map(examples.map(({pc,word}) => [pc, decodeRiscvWord(parseInt(word,16)).assembly]));
  // objdump can spell JALR as a pseudo-instruction and CBO as .4byte.
  // Use the canonical encoding for the panel, steps and imported ELF labels alike.
  const instructions = raw.instructions?.map(row => ({...row, asm:assembly.get(row.pc) ?? row.asm}));
  const program = architecture.createProgram({...raw, instructions, disasm:{...raw.disasm,...Object.fromEntries(assembly)}}, revision, links);
  const engine = architecture.createReplay(program, links);
  const items = new Map();
  for (const {pc,word,mnemonic} of examples) {
    const asm = assembly.get(pc);
    const matches = program.rows.filter(row => {
      if (row.pc !== pc || row.complete == null || row.killed != null || row.undef) return false;
      if (architecture.id === "multi-cycle") {
        const execute = row.steps.find(s => program.frames[s.cycle].name === "Execute");
        return execute && program.trace.int("top.u_core.ir",execute.cycle) === parseInt(word,16);
      }
      return row.inst === word && (row.retired || ["ECALL","EBREAK"].includes(row.sys) || (row.fault?.cycle===row.complete && ["ecall","ebreak"].includes(mnemonic)));
    });
    if (matches.length !== 1 || items.has(mnemonic) || asm.split(" ")[0] !== mnemonic)
      throw Error("ISA replay: ambiguous or missing " + mnemonic + " at " + pc);
    items.set(mnemonic,{id:matches[0].id,mnemonic,asm});
  }
  const catalog = groups.map(([zh,en,ops]) => ({
    zh, en, entries:ops.split(" ").map(op => items.get(op)).filter(Boolean)
  })).filter(group => group.entries.length);
  if (!catalog.length || catalog.flatMap(group => group.entries).length !== items.size)
    throw Error("ISA replay: unclassified examples");
  return {program,engine,catalog};
}
