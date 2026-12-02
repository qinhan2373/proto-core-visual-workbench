"""Instruction event reconstruction from the reviewed single-issue VCD decoder."""
import re

import vcd as vcdlib
from capture_multi import encode

# ---------------------------------------------------------------------------
# helpers
# ---------------------------------------------------------------------------

def parse_ops(path):
    """`define BRU_OP_MRET 4'd10  ->  {"BRU_OP": {10: "MRET"}}"""
    enums = {}
    if not path:
        return enums
    rx = re.compile(r"^`define\s+([A-Z0-9]+_OP)_([A-Z0-9]+)\s+(\d+)'([dhb])([0-9a-fA-F]+)")
    with open(path) as f:
        for line in f:
            m = rx.match(line.strip())
            if not m:
                continue
            group, name, _w, base, digits = m.groups()
            value = int(digits, {"d": 10, "h": 16, "b": 2}[base])
            enums.setdefault(group, {})[value] = name
    return enums


def parse_disasm(path):
    """objdump -d output -> {pc_hex: "mnemonic operands"}"""
    out = {}
    if not path:
        return out
    rx = re.compile(r"^\s*([0-9a-f]+):\s+([0-9a-f]{8})\s+(\S+)\s*(.*)$")
    with open(path) as f:
        for line in f:
            # LLVM prints four little-endian bytes where GNU prints one word.
            llvm = re.match(r"^(\s*[0-9a-f]+:)\s+((?:[0-9a-f]{2}\s+){4})(.*)$", line)
            if llvm:
                line = llvm[1] + "\t" + "".join(reversed(llvm[2].split())) + "\t" + llvm[3]
            m = rx.match(line.rstrip())
            if not m:
                continue
            pc, _word, mnem, ops = m.groups()
            ops = ops.split("#")[0].strip()
            out[pc] = (mnem + " " + ops).strip()
    return out


# ---------------------------------------------------------------------------
# event model
# ---------------------------------------------------------------------------

UNITS = ("alu", "mlu", "dvu", "bru", "lsu", "csr")
STALL_REASONS = ("score_hazard", "lsu_block", "ex_in_flight", "ex_kill", "trap_pending")


class EventModel:
    def __init__(self, snapshots, code_of, enums, disasm, core="top.u_core."):
        self.snaps = snapshots
        self.code_of = code_of
        self.enums = enums
        self.disasm = disasm
        self.core = core
        self.events = []
        self.instructions = []
        self.fetches = []
        self.problems = []
        self.retire_mismatch = []
        self.missing = set()
        self.by_unit = {u: [] for u in UNITS}   # dispatched, not yet complete
        self.head = None                         # instruction record at dispatch
        self.bru_ops = enums.get("BRU_OP", {})

    # --- signal access ------------------------------------------------------
    def _code(self, path):
        c = self.code_of.get(path)
        if c is None:
            self.missing.add(path)
        return c

    def bit(self, snap, path):
        c = self._code(path)
        return c is not None and snap[c] == "1"

    def val(self, snap, path):
        c = self._code(path)
        return None if c is None else vcdlib.bits_to_int(snap[c])

    def hexv(self, snap, path):
        c = self._code(path)
        if c is None:
            return None
        v = snap[c]
        width = len(v)
        h = vcdlib.bits_to_hex(v)
        return h.rjust((width + 3) // 4, "0")

    # --- records ------------------------------------------------------------
    def ev(self, cycle, kind, **fields):
        e = {"cycle": cycle, "kind": kind}
        e.update(fields)
        self.events.append(e)
        return e

    def new_instruction(self, cycle, pc, inst, fwd):
        rec = {"id": len(self.instructions), "pc": pc, "inst": inst,
               "asm": self.disasm.get(pc.lstrip("0") or "0", None),
               "fetch": None, "data": None, "head": cycle, "stalls": [],
               "dispatch": None, "unit": None, "rd": None, "fwd": fwd,
               "complete": None, "wb": None, "retired": False,
               "fault": None, "redirect": None, "killed": None, "undef": False}
        # link the most recent fetch of this pc that no instruction claimed
        for f in reversed(self.fetches):
            if f["addr"] == pc and f.get("inst") is None and not f.get("dropped"):
                f["inst"] = rec["id"]
                rec["fetch"] = f["cycle"]
                rec["data"] = f.get("data")
                break
        self.instructions.append(rec)
        return rec

    # --- per-cycle rules ----------------------------------------------------
    def run(self):
        core = self.core
        for k, s in enumerate(self.snaps):
            if self.bit(s, "top.rst"):
                continue
            self.fetch_rules(k, s)
            self.dispatch_rules(k, s)
            self.completion_rules(k, s)
            self.control_rules(k, s)
        # instructions still in flight at the end are left open (no complete)

    def fetch_rules(self, k, s):
        ifu = self.core + "u_ifu."
        if self.bit(s, ifu + "pend_valid"):
            # the response for pend_addr is on the bus this cycle
            addr = self.hexv(s, ifu + "pend_addr")
            for f in reversed(self.fetches):
                if f["addr"] == addr and f.get("data") is None:
                    f["data"] = k
                    if not self.bit(s, ifu + "e_valid"):
                        f["dropped"] = k
                        reason = "discard" if self.bit(s, ifu + "pend_discard") else "redirect"
                        self.ev(k, "fetch_drop", addr=addr, reason=reason, fetch=f["id"])
                    elif self.bit(s, ifu + "e_to_s"):
                        f["skid"] = k
                    break
        if self.bit(s, ifu + "ibus_fire"):
            f = {"id": len(self.fetches), "addr": self.hexv(s, ifu + "ibus_addr"),
                 "cycle": k}
            self.fetches.append(f)
            self.ev(k, "fetch", addr=f["addr"], fetch=f["id"])

    def dispatch_rules(self, k, s):
        core = self.core
        disp = core + "u_dispatch."
        inst_valid = self.bit(s, core + "inst_valid")
        pc = self.hexv(s, core + "inst_addr")
        inst = self.hexv(s, core + "inst_bits")
        fwd = self.bit(s, core + "inst_branch_forward")
        head = self.head
        if head is not None and (not inst_valid or head["pc"] != pc or head["inst"] != inst):
            # the previous head went away without dispatching: killed
            head["killed"] = k
            self.ev(k, "kill", inst=head["id"], pc=head["pc"])
            self.head = head = None
        if not inst_valid:
            return
        if head is None:
            head = self.head = self.new_instruction(k, pc, inst, fwd)
            self.ev(k, "head", inst=head["id"], pc=pc)
        if self.bit(s, disp + "dispatch_fire"):
            unit = None
            for u in UNITS:
                if self.bit(s, core + u + "_valid"):
                    unit = u
                    break
            if unit is None:
                self.problems.append("cycle %d: dispatch_fire with no unit valid" % k)
                unit = "?"
            rd = self.val(s, disp + "decode_rd") if self.bit(s, disp + "decode_writes_rd") else None
            head["dispatch"] = k
            head["unit"] = unit
            head["rd"] = rd
            self.ev(k, "dispatch", inst=head["id"], pc=pc, unit=unit, rd=rd)
            if unit in self.by_unit:
                self.by_unit[unit].append(head)
            self.head = None
        elif self.bit(s, disp + "undef_fire"):
            head["dispatch"] = k
            head["undef"] = True
            head["complete"] = k
            head["fault"] = "undef"
            head["unit"] = "trap"
            self.ev(k, "undef", inst=head["id"], pc=pc)
            self.head = None
        else:
            reasons = [r for r in STALL_REASONS if self.bit(s, disp + r)]
            is_lsu = self.bit(s, disp + "is_lsu")
            if is_lsu and not self.bit(s, disp + "lsu_ready"):
                reasons.append("lsu_busy")
            if not reasons:
                reasons.append("unknown")
            head["stalls"].append(k)
            self.ev(k, "stall", inst=head["id"], pc=pc, reasons=reasons)

    def _complete(self, k, unit, retired, wb=None, fault=None, **extra):
        queue = self.by_unit[unit]
        if not queue:
            self.problems.append("cycle %d: %s completion with nothing in flight" % (k, unit))
            self.ev(k, "complete", inst=None, unit=unit, retired=retired, **extra)
            return None
        rec = queue.pop(0)
        rec["complete"] = k
        rec["retired"] = retired
        if wb:
            rec["wb"] = wb
        if fault:
            rec["fault"] = fault
        rec.update(extra)
        self.ev(k, "complete", inst=rec["id"], unit=unit, retired=retired, **extra)
        return rec

    def completion_rules(self, k, s):
        core = self.core
        my_retire = 0
        # ALU / MLU / DVU: one-shot writeback
        for u in ("alu", "mlu", "dvu"):
            if self.bit(s, core + u + "_wb_valid"):
                wb = {"cycle": k, "port": "wb0",
                      "addr": self.val(s, core + u + "_wb_addr"),
                      "data": self.hexv(s, core + u + "_wb_data")}
                self._complete(k, u, True, wb=wb)
                my_retire += 1
        # BRU resolves the cycle after dispatch (bru_in_flight)
        if self.bit(s, core + "bru_in_flight"):
            sys_valid = self.bit(s, core + "sys_valid")
            sys_op = self.val(s, core + "sys_op")
            sys_name = self.bru_ops.get(sys_op) if sys_valid else None
            mis = self.bit(s, core + "bru_mis_valid")
            retired = not mis and not (sys_valid and sys_name in ("ECALL", "EBREAK"))
            wb = None
            if self.bit(s, core + "bru_wb_valid"):
                wb = {"cycle": k, "port": "wb0",
                      "addr": self.val(s, core + "bru_wb_addr"),
                      "data": self.hexv(s, core + "bru_wb_data")}
            extra = {}
            if self.bit(s, core + "redirect_valid"):
                extra["redirect"] = {"cycle": k, "pc": self.hexv(s, core + "redirect_pc")}
            if sys_valid:
                extra["sys"] = sys_name
            self._complete(k, "bru", retired, wb=wb,
                           fault="misaligned_target" if mis else None, **extra)
            if retired:
                my_retire += 1
        # LSU: load writeback, store retire, or fault (oldest first)
        if self.bit(s, core + "lsu_wb_valid"):
            wb = {"cycle": k, "port": "wb1",
                  "addr": self.val(s, core + "lsu_wb_addr"),
                  "data": self.hexv(s, core + "lsu_wb_data")}
            self._complete(k, "lsu", True, wb=wb)
            my_retire += 1
        if self.bit(s, core + "lsu_store_retire"):
            self._complete(k, "lsu", True, store=True,
                           addr=self.hexv(s, core + "dbus_addr"))
            my_retire += 1
        if self.bit(s, core + "lsu_fault_valid"):
            kind = "misaligned" if self.bit(s, core + "lsu_fault_misalign") else "access"
            kind += "_store" if self.bit(s, core + "lsu_fault_write") else "_load"
            self._complete(k, "lsu", False, fault=kind,
                           addr=self.hexv(s, core + "lsu_fault_addr"))
        # CSR: retire or fault, one cycle after dispatch
        if self.bit(s, core + "csr_retire"):
            wb = None
            if self.bit(s, core + "csr_wb_valid"):
                wb = {"cycle": k, "port": "wb0",
                      "addr": self.val(s, core + "csr_wb_addr"),
                      "data": self.hexv(s, core + "csr_wb_data")}
            self._complete(k, "csr", True, wb=wb)
            my_retire += 1
        elif self.bit(s, core + "csr_fault_valid"):
            self._complete(k, "csr", False, fault="illegal_csr")
        # cross-check against the RTL's own retire count
        rtl_retire = self.val(s, core + "retire_cnt")
        if rtl_retire is not None and rtl_retire != my_retire:
            self.retire_mismatch.append((k, my_retire, rtl_retire))
        # writeback events (register file view)
        if self.bit(s, core + "wb0_valid"):
            self.ev(k, "wb", port="wb0", addr=self.val(s, core + "wb0_addr"),
                    data=self.hexv(s, core + "wb0_data"))
        if self.bit(s, core + "lsu_wb_valid"):
            self.ev(k, "wb", port="wb1", addr=self.val(s, core + "lsu_wb_addr"),
                    data=self.hexv(s, core + "lsu_wb_data"))

    def control_rules(self, k, s):
        core = self.core
        if self.bit(s, core + "redirect_valid"):
            self.ev(k, "redirect", source="bru", pc=self.hexv(s, core + "redirect_pc"))
        if self.bit(s, core + "csr_redirect_valid"):
            kind = "trap" if self.bit(s, core + "trap_valid") else "mret"
            self.ev(k, "redirect", source="csr", reason=kind,
                    pc=self.hexv(s, core + "csr_redirect_pc"))
        if self.bit(s, core + "trap_valid"):
            self.ev(k, "trap", mcause=self.hexv(s, core + "trap_mcause"),
                    mepc=self.hexv(s, core + "trap_mepc"),
                    mtval=self.hexv(s, core + "trap_mtval"))
        if self.bit(s, core + "halt_valid"):
            self.ev(k, "halt")


# ---------------------------------------------------------------------------
# occupancy: which instruction is in which unit, every cycle
# ---------------------------------------------------------------------------

UNIT_PATHS = {u: "top.u_core.u_" + u for u in UNITS}
IFU, DISPATCH, REGFILE, SCOREBOARD, FAULT, CSR = ("top.u_core.u_ifu", "top.u_core.u_dispatch",
    "top.u_core.u_regfile", "top.u_core.u_scoreboard", "top.u_core.u_fault_ctrl", "top.u_core.u_csr")


def build_occupancy(model, cycles):
    """occupancy[path][k] = list of {"inst", "fetch", "slot"} ordered oldest first.

    Sampling convention: cycle k is the state after posedge k, so an
    instruction dispatched in cycle d (dispatch_fire sampled high) sits in
    its unit from d+1 until the cycle its completion is sampled.
    """
    paths = [IFU, DISPATCH, REGFILE, SCOREBOARD, FAULT, CSR] + list(UNIT_PATHS.values())
    occ = {p: [[] for _ in range(cycles)] for p in paths}

    def put(path, k, entry):
        if 0 <= k < cycles:
            occ[path][k].append(entry)

    inst_by_id = {i["id"]: i for i in model.instructions}
    for f in model.fetches:
        inst = f.get("inst")
        rec = inst_by_id.get(inst) if inst is not None else None
        end_pend = f["cycle"] + 1                      # response cycle
        put(IFU, end_pend, {"inst": inst, "fetch": f["id"], "slot": "pend"})
        if f.get("dropped") is not None:
            continue
        if rec is None:
            continue
        if f.get("skid") is not None:
            for k in range(f["skid"] + 1, rec["head"]):
                put(IFU, k, {"inst": inst, "fetch": f["id"], "slot": "skid"})
    for r in model.instructions:
        last_head = r["dispatch"] if r["dispatch"] is not None else (r["killed"] - 1 if r["killed"] is not None else cycles - 1)
        for k in range(r["head"], last_head + 1):
            put(IFU, k, {"inst": r["id"], "fetch": None, "slot": "hold"})
            put(DISPATCH, k, {"inst": r["id"], "slot": "head", "stalled": k in r["stalls"]})
        if r["dispatch"] is not None and r["unit"] in UNIT_PATHS:
            end = r["complete"] if r["complete"] is not None else cycles - 1
            for k in range(r["dispatch"] + 1, end + 1):
                put(UNIT_PATHS[r["unit"]], k, {"inst": r["id"], "slot": "exec"})
        if r.get("wb"):
            put(REGFILE, r["wb"]["cycle"], {"inst": r["id"], "slot": "wb", "port": r["wb"]["port"]})
            put(SCOREBOARD, r["wb"]["cycle"], {"inst": r["id"], "slot": "clear"})
        if r["dispatch"] is not None and r.get("rd"):
            put(SCOREBOARD, r["dispatch"], {"inst": r["id"], "slot": "mark"})
        trapping = r["fault"] or r.get("sys") in ("ECALL", "EBREAK")
        if trapping and r["complete"] is not None:
            put(FAULT, r["complete"], {"inst": r["id"], "slot": "trap"})
            put(CSR, r["complete"], {"inst": r["id"], "slot": "trap"})
    # sort each slot list oldest first (by instruction id, fetch id)
    for p in paths:
        for k in range(cycles):
            occ[p][k].sort(key=lambda e: (e["inst"] if e["inst"] is not None else 10 ** 9, e.get("fetch") or 0))
    return occ


COLOUR_POOL = 6


def assign_colours(model, cycles):
    """Give every fetch (and the instruction it becomes) a colour from a pool
    of COLOUR_POOL, taken when the fetch fires and returned the cycle after
    the instruction completes, is killed, or the fetch is dropped.  Two
    instructions that are alive at the same time never share a colour
    unless the pool overflowed, which is counted."""
    inst_by_id = {i["id"]: i for i in model.instructions}
    items = []
    for f in model.fetches:
        rec = inst_by_id.get(f.get("inst")) if f.get("inst") is not None else None
        if f.get("dropped") is not None:
            end = f["dropped"]
        elif rec is not None:
            end = rec["complete"] if rec["complete"] is not None else (rec["killed"] if rec["killed"] is not None else cycles - 1)
        else:
            end = f.get("data", f["cycle"] + 1) if f.get("data") is not None else f["cycle"] + 1
        items.append((f["cycle"], end, "fetch", f["id"]))
    for r in model.instructions:
        if r["fetch"] is None:      # no fetch record linked: colour from head
            end = r["complete"] if r["complete"] is not None else (r["killed"] if r["killed"] is not None else cycles - 1)
            items.append((r["head"], end, "inst", r["id"]))
    items.sort(key=lambda t: (t[0], t[3]))
    free_at = [-1] * COLOUR_POOL       # colour c is free from cycle free_at[c]+1
    overflow = 0
    for start, end, kind, ident in items:
        cands = [c for c in range(COLOUR_POOL) if free_at[c] < start]
        if cands:
            c = min(cands, key=lambda c: free_at[c])   # least recently returned
        else:
            c = min(range(COLOUR_POOL), key=lambda c: free_at[c])
            overflow += 1
        free_at[c] = max(free_at[c], end)
        if kind == "fetch":
            model.fetches[ident]["colour"] = c
            inst = model.fetches[ident].get("inst")
            if inst is not None:
                inst_by_id[inst]["colour"] = c
        else:
            inst_by_id[ident]["colour"] = c
    for r in model.instructions:
        r.setdefault("colour", r["id"] % COLOUR_POOL)
    return overflow


# ---------------------------------------------------------------------------
# output
# ---------------------------------------------------------------------------

def rle(values):
    out = []
    for v in values:
        if out and out[-1][1] == v:
            out[-1][0] += 1
        else:
            out.append([1, v])
    return out


def build_trace(vcd_path, disasm, enums, dut):
    """Normalize the testbench instance name before decoding the post-edge samples."""
    clock = 'top.clk'

    v = vcdlib.Vcd(vcd_path)
    for var in v.vars:
        if not var["path"].startswith(dut):
            raise ValueError("Unexpected VCD scope: " + var["path"])
        var["path"] = "top." + var["path"][len(dut):].replace(chr(92), "")
    posedges, snaps = vcdlib.sample_cycles(v, clock, after_edge=True)
    code_of = {x["path"]: x["code"] for x in v.vars}
    signals = []
    values = []
    seen = set()
    for x in v.vars:
        path = x["path"]
        if "." not in path or path in seen:
            continue  # TOP-level duplicates of top's ports
        seen.add(path)
        column = (s[x["code"]] for s in snaps)
        signals.append({"path": path, "width": x["width"]})
        values.append([[length, *encode(bits)] for length, bits in rle(column)])

    model = EventModel(snaps, code_of, enums, disasm)
    model.run()
    for r in model.instructions:
        r["op"] = (r["asm"] or "").split(" ")[0] or None
    colour_overflow = assign_colours(model, len(snaps))
    occupancy = build_occupancy(model, len(snaps))
    max_live = max((sum(1 for r in model.instructions
                        if r["head"] <= k and ((r["complete"] if r["complete"] is not None else 10 ** 9) >= k)
                        and (r["killed"] is None or r["killed"] > k))
                    for k in range(len(snaps))), default=0)
    # minstret in cycle k counts the retirements of cycles < k: a retirement
    # in the last sampled cycle is only added at the edge after the trace ends.
    minstret = model.val(snaps[-1], "top.u_core.u_csr.minstret_r") if snaps else None
    last = len(snaps) - 1
    retired = sum(1 for i in model.instructions if i["retired"])
    retired_before_last = sum(1 for i in model.instructions
                              if i["retired"] and i["complete"] < last)
    trace = {
        "meta": {
            "sampling": "settled post-edge VCD snapshots",
            "posedge_times": [posedges[0], posedges[1] if len(posedges) > 1 else None],
            "timescale": v.timescale,
        },
        "cycles": len(snaps),
        "signals": signals,
        "values": values,
        "enums": {g: {str(k): n for k, n in e.items()} for g, e in enums.items()},
        "disasm": disasm,
        "events": model.events,
        "instructions": model.instructions,
        "fetches": model.fetches,
        "occupancy": occupancy,
        "colour_pool": COLOUR_POOL,
        "summary": {
            "instructions": len(model.instructions),
            "retired_by_model": retired,
            "retired_before_last_cycle": retired_before_last,
            "minstret_rtl": minstret,
            "retire_mismatch_cycles": model.retire_mismatch,
            "open_at_end": [i["id"] for i in model.instructions
                            if i["complete"] is None and i["killed"] is None],
            "max_live_instructions": max_live,
            "colour_overflow": colour_overflow,
            "missing_signals": sorted(model.missing),
            "problems": model.problems,
        },
    }
    return trace
