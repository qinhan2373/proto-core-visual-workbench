// Format the word presented at u_decode.inst (the held IR can differ from
// ibus_rdata and from the instruction currently named by the fetch PC).
import { registerAliases } from "../../../interactive/proto-core-visual-lab/module-state-model.js?v=5e832a8284d1e9ce";

const alu = ["add", "sll", "slt", "sltu", "xor", "srl", "or", "and"];
const mul = ["mul", "mulh", "mulhsu", "mulhu", "div", "divu", "rem", "remu"];
export const multiplyOperations = mul.slice(0,4).map(name=>name.toUpperCase());
const branch = ["beq", "bne", null, null, "blt", "bge", "bltu", "bgeu"];
const loads = ["lb", "lh", "lw", null, "lbu", "lhu"];
const system = new Map([[0x00000073, "ecall"], [0x00100073, "ebreak"], [0x30200073, "mret"], [0x10500073, "wfi"]]);
const csrNames = { 0x300:"mstatus", 0x301:"misa", 0x304:"mie", 0x305:"mtvec", 0x340:"mscratch",
  0x310:"mstatush", 0x341:"mepc", 0x342:"mcause", 0x343:"mtval", 0x344:"mip", 0xb00:"mcycle", 0xb80:"mcycleh",
  0xb02:"minstret", 0xb82:"minstreth", 0xf11:"mvendorid", 0xf12:"marchid", 0xf13:"mimpid", 0xf14:"mhartid", 0xf15:"mconfigptr" };
const reg = index => registerAliases[index].split("/")[0];
const signed = (bits, width) => bits << (32 - width) >> (32 - width);
const relative = offset => "." + (offset >= 0 ? "+" : "") + offset;
const fenceMask = mask => [..."iorw"].filter((_, i) => mask & (8 >> i)).join("") || "0";

export function decodeRiscvWord(word) {
  const unknown = { assembly: word == null ? "Unknown instruction" : "Illegal instruction", format: "—", fields: [] };
  if (word == null) return unknown;
  const opcode = word & 127, f3 = word >>> 12 & 7, f7 = word >>> 25;
  const rd = word >>> 7 & 31, rs1 = word >>> 15 & 31, rs2 = word >>> 20 & 31;
  const i = word >> 20, u = word >>> 12;
  const d = ["rd", reg(rd)], a = ["rs1", reg(rs1)], b = ["rs2", reg(rs2)];
  const make = (op, args, format, fields) => op ? { assembly: [op, args].filter(Boolean).join(" "), format, fields } : unknown;
  switch (opcode) {
    case 0x33: {
      const op = f7 === 1 ? mul[f3] : f7 === 0 ? alu[f3] : f7 === 32 ? ({0:"sub",5:"sra"})[f3] : null;
      return make(op, [d[1], a[1], b[1]].join(", "), "R", [d, a, b]);
    }
    case 0x13: {
      const shift = f3 === 1 || f3 === 5;
      const op = shift && f7 !== 0 ? (f7 === 32 && f3 === 5 ? "srai" : null)
        : ["addi","slli","slti","sltiu","xori","srli","ori","andi"][f3];
      const value = shift ? rs2 : i;
      return make(op, [d[1], a[1], value].join(", "), "I", [d, a, [shift ? "shamt" : "imm", value]]);
    }
    case 0x03:
    case 0x67:
      return make(opcode === 3 ? loads[f3] : f3 === 0 && "jalr", d[1]+", "+i+"("+a[1]+")", "I", [d, a, ["imm", i]]);
    case 0x23: {
      const imm = signed(f7 << 5 | rd, 12);
      return make(["sb","sh","sw"][f3], b[1]+", "+imm+"("+a[1]+")", "S", [a, b, ["imm", imm]]);
    }
    case 0x63: {
      const imm = signed((word >>> 31 << 12) | ((rd & 1) << 11) | ((f7 & 63) << 5) | (rd & 30), 13);
      return make(branch[f3], [a[1], b[1], relative(imm)].join(", "), "B", [a, b, ["offset", imm]]);
    }
    case 0x6f: {
      const imm = signed((word >>> 31 << 20) | (word & 0xff000) | ((word >>> 20 & 1) << 11) | (word >>> 20 & 0x7fe), 21);
      return make("jal", d[1]+", "+relative(imm), "J", [d, ["offset", imm]]);
    }
    case 0x17:
    case 0x37:
      return make(opcode === 0x17 ? "auipc" : "lui", d[1]+", 0x"+u.toString(16), "U", [d, ["imm[31:12]", "0x"+u.toString(16)]]);
    case 0x73: {
      if (!f3) return make(system.get(word), "", "SYSTEM", []);
      const op = [null,"csrrw","csrrs","csrrc"][f3 & 3];
      if (!op) return unknown;
      const address = word >>> 20, csr = csrNames[address] ?? "0x"+address.toString(16);
      const src = f3 & 4 ? ["zimm", rs1] : a;
      return make(op + (f3 & 4 ? "i" : ""), [d[1], csr, src[1]].join(", "), "CSR", [d, ["CSR", csr], src]);
    }
    case 0x0f:
      if (!f3) return make("fence", fenceMask(word >>> 24 & 15)+", "+fenceMask(word >>> 20 & 15), "FENCE", []);
      if (f3 === 1) return make("fence.i", "", "FENCE", []);
      if (f3 === 2 && rd === 0) return make(["cbo.inval","cbo.clean","cbo.flush"][word >>> 20], "("+a[1]+")", "CBO", [a]);
      return unknown;
    default: return unknown;
  }
}
