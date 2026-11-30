const selectors = new Set(["npc", "pc_write", "ex_result", "wb"]);
const operations = {
  instruction_class: "classify",
  branch: "compare",
  csr_new: "mask",
  address: "add",
  load: "align",
  trap: "collect"
};
export const operationBadges = {
  classify: "OR",
  select: "MUX",
  compare: "CMP",
  mask: "RMW",
  add: "ADD",
  align: "EXT",
  collect: "PRI"
};
export function operationFor(id) {
  return selectors.has(id) ? "select" : operations[id];
}

// A group is a reading of existing core.v expressions at their consumer.
// Members are real canvas routes. A scoped name identifies the portion of a
// composite route read by this expression (mem_addr in EXECUTE, addr_q in MEMORY).
export const logicGroups = [
  {
    id:"alu-inputs", node:"u_alu", name:"ALU operand & opcode select", lines:"250-L267",
    reads:"Decode 的匹配位选择 alu_op。AUIPC 取 pc 作 alu_a。alu_b 在 imm_u、imm_i、b_q 中选择。",
    samples:["alu_op","alu_a","alu_b"], routes:["alu_cmd","op_u_alu","pc_alu","class_alu"]
  },
  {
    id:"mul-mode", node:"u_mul", name:"Multiply mode", lines:"274-L282",
    reads:"funct3[1:0] 选择乘法模式，a_q、b_q 提供两个操作数。",
    samples:["funct3","mul_result"], routes:["ir_mul","op_u_mul"]
  },
  {
    id:"div-mode", node:"u_div", name:"Divide start & mode", lines:"285-L298",
    reads:"start = (state == S_EXECUTE) && is_div。is_signed 取 !funct3[0]，want_rem 取 funct3[1]。",
    samples:["state","is_div","funct3","div_done"], routes:["class_div","ir_div","op_u_div"]
  },
  {
    id:"branch-target", node:"branch", name:"Branch compare & target", lines:"300-L315",
    reads:"a_q、b_q 参与条件比较。JAL 和条件分支使用 PC 相对目标。JALR 对 a_q + imm_i 的结果清零最低位。",
    samples:["taken","target","target_mis"], routes:["branch_inputs","decode_branch","pc_branch","taken"]
  },
  {
    id:"next-pc", node:"npc", name:"Next PC select", lines:"373",
    reads:"顺序执行取 pc_plus4，跳转成立取 target。异常版还显示最高优先级的 d_mret 选择 mepc。",
    samples:["npc","taken","pc_plus4"], routes:["taken","pc_next","decode_npc","mepc","npc"]
  },
  {
    id:"address", node:"address", name:"Effective address", lines:"318",
    reads:"mem_addr = a_q + (is_store ? imm_s : is_cbo ? 0 : imm_i)。EXECUTE 将结果锁存到 addr_q。",
    samples:["mem_addr","addr_q"], routes:["op_address","decode_addr","class_addr","class_addr_cbo","addr"]
  },
  {
    id:"alignment", node:"address", name:"Access alignment", lines:"322-L324", traps:true,
    reads:"Load 和 Store 按 funct3 指定的半字或字宽检查 mem_addr 的低位，得到 mem_mis。CBO 跳过此检查。",
    samples:["funct3","mem_addr","mem_mis"], routes:["class_addr_load","class_addr","ir_align","mem_mis"],
    labels:{mem_mis:"mem_mis / mem_addr"}, pins:{mem_mis:["mem_mis","mem_addr"]}
  },
  {
    id:"store-format", node:"dbus", name:"D-Bus request format", lines:"383-L394",
    reads:"is_store 驱动 dbus_write，CBO 匹配位编码为 dbus_cbo。addr_q 的低两位和 funct3 决定写数据的位置及字节掩码。",
    samples:["dbus_write","dbus_cbo","dbus_wmask","dbus_wdata"], routes:["class_dbus","decode_dbus","addr","op_dbus","ir_dbus"]
  },
  {
    id:"load-format", node:"load", name:"Load alignment & extension", lines:"397-L409",
    reads:"用 addr_q[1:0] 对返回字移位，再按 funct3 选取宽度、符号扩展或零扩展，得到 load_data。",
    samples:["shifted","load_data"], routes:["load","addr_load","ir_load","load_wb"]
  },
  {
    id:"ex-select", node:"ex_result", name:"Execution result select", lines:"375-L377",
    reads:"按优先级依次选择 JAL/JALR 的 pc_plus4、CSR 旧值、乘法结果，最后取 ALU 结果。",
    samples:["ex_result"], routes:["decode_result","pc_plus4","class_result","csr_old","class_result_mul","mul_result","alu_result","latch"]
  },
  {
    id:"wb-select", node:"wb", name:"Writeback data select", lines:"414",
    reads:"rd_data = is_load ? load_data : result_q。",
    samples:["rd_data","is_load"], routes:["class_wb","load_wb","result_wb","write"]
  },
  {
    id:"csr-update", node:"csr_new", name:"CSR read-modify-write", lines:"332-L335",
    reads:"funct3[2] 选择 imm_z 或 a_q。CSRRS 对 csr_rdata 置位，CSRRC 清位，CSRRW 直接取源值。",
    samples:["csr_src","csr_new","csr_wdata_q"], routes:["csr_cmd","ir_csr_new","csr_a","csr_feedback","csr_new"]
  },
  {
    id:"csr-port", node:"u_csr", name:"CSR write port", lines:"423-L431",
    reads:"ir[31:20] 选择 CSR。写口在 WRITEBACK 且 is_csr、csr_write 同时成立时使能。csr_write 取 d_csrrw 或 rs1 非零，数据来自 csr_wdata_q。",
    samples:["csr_write","u_csr.csr_wen","csr_wdata_q"], routes:["csr_addr","wen","class_csr","csr_data"]
  },
  {
    id:"csr-illegal", node:"trap", name:"Illegal CSR access", lines:"332-L338", traps:true,
    reads:"csr_illegal = is_csr && (!csr_known || (csr_write && ir[31:30] == 3))。其中 csr_write 由 d_csrrw 和 rs1 判定。",
    samples:["csr_write","csr_known","csr_illegal"], routes:["class_trap","known","ex_trap","ir_trap"],
    labels:{ex_trap:"d_csrrw / rs1",ir_trap:"ir[31:30]"}, pins:{ex_trap:["d_csrrw","rs1"]}
  },
  {
    id:"fetch-fault", node:"trap", name:"Fetch fault & interrupt", lines:"469-L481", traps:true,
    reads:"FETCH 优先接受中断。若取指握手完成且 I-Bus 报错，时钟沿将 MCAUSE_IACCESS 和当前 pc 写入 cause_q、tval_q。",
    samples:["state","int_request","ibus_fire","ibus_fault","cause_q","tval_q"], routes:["int","ibus_fault","pc_trap","capture"]
  },
  {
    id:"execute-fault", node:"trap", name:"Execute exception priority", lines:"345-L371", traps:true,
    reads:"组合逻辑按非法指令或非法 CSR、ECALL、EBREAK、跳转目标未对齐、访存未对齐的顺序判断。EXECUTE 仅在 ex_trap 有效时锁存 ex_cause 和 ex_tval。",
    samples:["ex_trap","ex_cause","ex_tval"], routes:["ex_trap","class_trap","known","ir_trap","pc_trap","target_mis","mem_mis","class_trap_store","capture"],
    labels:{mem_mis:"mem_mis / mem_addr"}, pins:{mem_mis:["mem_mis","mem_addr"]}
  },
  {
    id:"memory-fault", node:"trap", name:"Memory access fault", lines:"510-L520", traps:true,
    reads:"MEMORY 在 dbus_fire && dbus_fault 时采集。is_load 选择 MCAUSE_LACCESS 或 MCAUSE_SACCESS，tval_q 取已锁存的 addr_q。",
    samples:["state","dbus_fire","dbus_fault","is_load","addr_q","cause_q","tval_q"], routes:["dbus_fault","class_trap_load","mem_mis","capture"],
    labels:{mem_mis:"addr_q"}, pins:{mem_mis:["addr_q"]}
  },
  {
    id:"fetch-enable", node:"ibus", name:"Fetch request enable", lines:"450-L451", traps:true,
    reads:"ibus_valid = !rst && state == S_FETCH && !int_request。请求地址取 pc。",
    samples:["state","int_request","ibus_valid","ibus_addr"], routes:["csr_fetch","fetch"]
  },
  {
    id:"iflush", node:"iflush", name:"Instruction cache flush", lines:"453",
    reads:"iflush = (state == S_EXECUTE) && d_fencei。",
    samples:["state","d_fencei","iflush"], routes:["flush","top.u_core>top.g_icache.u_icache", "top.u_core>top.g_dcache.u_dcache"]
  },
  {
    id:"trap-commit", node:"u_csr", name:"Trap entry & return", lines:"427-L439", traps:true,
    reads:"进入 TRAP 时，CSR 采集 pc、cause_q 和 tval_q。返回时，mret 由 WRITEBACK 限定。mtvec 和 mepc 分别用于异常入口与返回的 PC 选择。",
    samples:["state","cause_q","tval_q","mtvec","mepc"], routes:["trap_pc","trap_record","mret","mtvec","mepc"]
  }
];

export function logicGroupsFor(view, model) {
  const links = new Set(model.links.map(e => e.id));
  const result = new Map();
  for (const group of logicGroups) {
    if ((group.traps && view !== "traps") || !model.nodeById.has(group.node)) continue;
    // A partial scope must not imply that a cropped-out input does not exist.
    const routes = group.routes.filter(id => links.has(id));
    if (routes.length) result.set(group.id, {...group, routes});
  }
  return result;
}
