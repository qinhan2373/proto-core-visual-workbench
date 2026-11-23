// Presentation reads sampled state. No instruction execution or state machine
// is reimplemented here; pending writes are kept distinct from stored values.
export const internalModuleIds = [
  "ifu",
  "dispatch",
  "regfile",
  "scoreboard",
  "alu",
  "bru",
  "mlu",
  "dvu",
  "csr",
  "lsu",
  "fault",
  "wb0",
  "wb1",
  "gates",
];
export const internalTitles = {
  ifu: "IFU",
  dispatch: "Dispatch",
  regfile: "Regfile",
  scoreboard: "Scoreboard",
  alu: "ALU",
  bru: "BRU",
  mlu: "MLU",
  dvu: "DVU",
  csr: "CSR",
  lsu: "LSU",
  fault: "Fault Ctrl",
  wb0: "wb0",
  wb1: "wb1",
  gates: "Dispatch Gate",
};
export const registerAliases = [
  "zero",
  "ra",
  "sp",
  "gp",
  "tp",
  "t0",
  "t1",
  "t2",
  "s0/fp",
  "s1",
  "a0",
  "a1",
  "a2",
  "a3",
  "a4",
  "a5",
  "a6",
  "a7",
  "s2",
  "s3",
  "s4",
  "s5",
  "s6",
  "s7",
  "s8",
  "s9",
  "s10",
  "s11",
  "t3",
  "t4",
  "t5",
  "t6",
];
export function formatWord(value, radix = "hex") {
  if (value == null) return "—";
  if (radix === "signed") return String(value | 0);
  if (radix === "unsigned") return String(value >>> 0);
  const digits = (value >>> 0).toString(16).toUpperCase().padStart(8, "0");
  return `0x${digits.slice(0, 4)} ${digits.slice(4)}`;
}
export const bitSet = (mask, index) =>
  mask == null ? null : (mask >>> index) & 1;
const changed = (value, before) =>
  before != null && value != null && value !== before;
const csrDefinitions = [
  ["mstatus", 0x300, "mstatus"],
  ["mie", 0x304, "mie"],
  ["mtvec", 0x305, "mtvec"],
  ["mscratch", 0x340, "mscratch"],
  ["mepc", 0x341, "mepc"],
  ["mcause", 0x342, "mcause"],
  ["mtval", 0x343, "mtval"],
  ["mip", 0x344, "mip"],
  ["mcycle", 0xb00, "cycleLow"],
  ["mcycleh", 0xb80, "cycleHigh"],
  ["minstret", 0xb02, "retiredLow"],
  ["minstreth", 0xb82, "retiredHigh"],
];

export function moduleInternalState(id, frame = null, previous = null) {
  if (!internalModuleIds.includes(id)) return null;
  const data = frame?.modules?.[id] || null,
    before = previous?.modules?.[id];
  const observed = Boolean(data || (frame && ["wb0", "wb1"].includes(id)));
  const model = {
    id,
    title: internalTitles[id],
    observed,
    cycle: frame?.cycle ?? null,
    frame,
    previous,
    data,
    before,
  };
  if (id === "regfile" || id === "scoreboard") {
    model.cells = Array.from({ length: 32 }, (_, index) => {
      const value =
        id === "regfile"
          ? (data?.registers[index] ?? null)
          : bitSet(data?.busy, index);
      const old =
        id === "regfile"
          ? (before?.registers[index] ?? null)
          : bitSet(before?.busy, index);
      const writes = frame
        ? [0, 1].filter(
            (port) =>
              frame[`wb${port}Valid`] === 1 &&
              frame[`wb${port}Address`] === index &&
              index !== 0,
          )
        : [];
      return {
        index,
        alias: registerAliases[index],
        value,
        previous: old,
        changed: changed(value, old),
        locked: index === 0,
        read1:
          id === "regfile" && data?.rs1Set === 0 && data.rs1Index === index,
        read2:
          id === "regfile" && data?.rs2Set === 0 && data.rs2Index === index,
        request1: frame?.rs1ReadValid === 1 && frame.rs1Address === index,
        request2: frame?.rs2ReadValid === 1 && frame.rs2Address === index,
        writes:
          id === "regfile"
            ? writes.map((port) => ({ port, value: frame[`wb${port}Data`] }))
            : [],
        mark: index !== 0 && bitSet(data?.setMask, index) === 1,
        clear: index !== 0 && bitSet(data?.clearMask, index) === 1,
      };
    });
  }
  if (id === "regfile")
    model.ports = [1, 2].map((port) => ({
      name: `rs${port}`,
      index: data?.[`rs${port}Index`] ?? null,
      constant: data?.[`rs${port}Set`] ?? null,
      value: frame?.[`rs${port}Data`] ?? null,
    }));
  if (id === "csr")
    model.cells = csrDefinitions.map(([name, address, key]) => ({
      name,
      address,
      value: data?.[key] ?? null,
      previous: before?.[key] ?? null,
      changed: changed(data?.[key], before?.[key]),
      read: data?.validQ === 1 && data.address === address,
      write: data?.writeFire === 1 && data.address === address,
      pending: data?.writeValue ?? null,
    }));
  if (id === "wb0" || id === "wb1") {
    model.port = id === "wb0" ? 0 : 1;
    model.candidates = (
      model.port === 0 ? ["alu", "bru", "mlu", "dvu", "csr"] : ["lsu"]
    ).map((unit) => ({ unit, ...frame?.modules?.[unit] }));
  }
  if (id === "dispatch")
    model.outlets = ["alu", "bru", "mlu", "dvu", "csr", "lsu"].map((unit) => ({
      unit,
      valid: frame?.modules?.[unit]?.commandValid ?? null,
    }));
  if (id === "lsu") {
    model.state = data?.stateName ?? null;
    model.previousState = before?.stateName ?? null;
    model.transition =
      model.previousState && model.state
        ? `${model.previousState}:${model.state}`
        : null;
  }
  return model;
}

export function internalSummary(id, frame) {
  const model = moduleInternalState(id, frame);
  if (!model?.observed) return null;
  const d = model.data;
  if (id === "fault")
    return {
      badge: d.pending ? "pending=1" : "pending=0",
      active: !!(d.pending || d.trapValid),
      rows: [
        ["pending_q", d.pending],
        ["drained", d.drained],
        ["trap_valid", d.trapValid],
        ["mepc / mcause", `${formatWord(d.mepc)} / ${formatWord(d.mcause)}`],
      ],
    };
  if (["alu", "bru", "mlu", "dvu", "csr", "lsu"].includes(id))
    return {
      badge:
        id === "lsu"
          ? d.stateName
          : `${id === "dvu" ? "busy" : "valid_q"}=${id === "dvu" ? d.busy : d.validQ}`,
      active: !!(
        d.validQ ||
        d.valid2Q ||
        d.busy ||
        (id === "lsu" && d.state !== 0)
      ),
      rows: [
        ["输入 valid", d.commandValid],
        [
          "执行有效",
          id === "dvu" ? d.busy : id === "lsu" ? d.inFlight : d.validQ,
        ],
        ["wb_valid", d.wbValid],
        ["保存的目的寄存器", d.destination == null ? "—" : `x${d.destination}`],
      ],
    };
  return null;
}
