// Organize existing fields by the RTL consumer or protocol channel. A decode
// bit can feed more than one expression without gaining a second wire ID.
const fieldRoles = {
  "top.u_core>top.g_ibus_bridge.u_ibus_to_axi": [["I-bridge flush and request gating", /^iflush$/]],
  alu_cmd: [
    ["Opcode · alu_op", /^d_(sub|slti?u?|xori?|ori?|andi?|slli?|srli?|srai?|lui)$/],
    ["Operand A · alu_a", /^d_auipc$/],
    ["Operand B · alu_b", /^(d_(lui|auipc)|imm_[iu])$/]
  ],
  decode_branch: [
    ["Jump", /^d_jal/], ["Branch compare", /^d_b/], ["Target immediate", /^imm_/]
  ],
  ex_trap: [
    ["Instruction exceptions", /^d_(undef|ecall|ebreak)$/], ["CSR write intent", /^(d_csrrw|rs1)$/]
  ],
  match_alu_imm: [
    ["Arithmetic & compare", /^d_(addi|sltiu?)$/], ["Bitwise", /^d_(xori|ori|andi)$/],
    ["Shift", /^d_(slli|srli|srai)$/]
  ],
  csr_cmd: [["CSR read-modify-write", /^d_/], ["Immediate source", /^imm_z$/]],
  decode_dbus: [["Cache-block operation", /^d_cbo_/]]
};
const axiGroups = [
  ["AW · Write address", /_aw/], ["W · Write data", /_w/], ["B · Write response", /_b/],
  ["AR · Read address", /_ar/], ["R · Read data", /_r/]
];
const dataBusGroups = [
  ["Request", /_(valid|write|cbo|addr)$/], ["Write payload", /_w(data|mask)$/],
  ["Response", /_(rdata|ready|fault)$/]
];

export function bundleFieldGroups(bus, fields) {
  let rules = fieldRoles[bus.id];
  if (bus.signals && bus.id.includes("u_axi_arbiter")) rules = axiGroups;
  if (bus.signals && fields.length > 6 && !rules) rules = dataBusGroups;
  const groups = (rules ?? []).map(([title, match]) => ({
    title, fields: fields.filter(f => match.test(f.label)).map(f => f.id)
  })).filter(g => g.fields.length);
  const grouped = new Set(groups.flatMap(g => g.fields));
  const rest = fields.filter(f => !grouped.has(f.id)).map(f => f.id);
  if (rest.length) groups.push({title: groups.length ? "Other signals" : "Signals", fields: rest});
  return groups;
}

export function hasFieldRoles(id) {
  return !!fieldRoles[id];
}
