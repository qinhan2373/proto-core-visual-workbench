"""Reconstruct wide IF queues and match dispatch slots to the RTL's RVFI retire channels."""

from itertools import groupby
import re

from capture_multi import DUT, encode
from vcd import Vcd, sample_cycles

CORE = "top.u_core."
IF = "u_ifu."
DP = "u_dispatch."
SB = "u_scoreboard."
RV = "u_rvfi."


def part(value, lane, width):
    return (value >> (lane * width)) & ((1 << width) - 1)


def word(value):
    return f"{value:08x}"


def decode_stall(v, lane, lanes):
    """Report every asserted qualifier; an older lane can block a younger prefix."""
    gate = f"{DP}g_lane[{lane}]."
    score = f"{SB}g_lane[{lane}]."
    reasons = []
    for flag, reg in (("raw_rs1", "rs1"), ("raw_rs2", "rs2"), ("waw_rd", "rd")):
        if v(score + flag):
            mask = 1 << v(score + reg)
            if part(v(SB + "prefix"), lane, 32) & mask:
                reasons.append("group_" + flag)
            busy = v(SB + "busy_after_clear")
            if lanes == 4:
                early = "early_waw" if flag == "waw_rd" else "early"
                busy &= ~v(score + early)
            if busy & mask:
                reasons.append("score_" + flag)
    if not v(gate + "slot0_ok"):
        reasons.append("slot0_exclusive")
    if lane and v(gate + "decode_undef"):
        reasons.append("upper_slot_undefined")
    if (v(gate + "is_mlu") or v(gate + "is_dvu")) and v(DP + "mdu_in_flight"):
        reasons.append("mdu_in_flight")
    if not part(v(DP + "l_target_ready"), lane, 1):
        reasons.append("target_not_ready")
    reasons.extend(n for n in ("lsu_block", "ex_kill", "trap_pending") if v(DP + n))
    if lane and not part(v(DP + "l_fire"), lane - 1, 1):
        reasons.append("older_slot")
    is_alu = v(gate + "is_alu")
    prefix_blocks = {
        "jumped": True,
        "cf_before": not (is_alu or (lanes == 4 and v(gate + "is_load"))),
        "lsu_before": not (is_alu or (lanes == 4 and v(gate + "is_cf"))),
        "mlu_before": v(gate + "is_mlu"),
    }
    for signal, blocks in prefix_blocks.items():
        if blocks and part(v(DP + signal), lane, 1):
            reasons.append(signal)
    return reasons


def reconstruct(snaps, codes, lanes, disasm, *, mailbox_addr=0x80100000):
    queue, rows, orders, fetches, events = [], [], {}, [], []
    buffered = []
    total = 0
    mailbox = []
    for k, snap in enumerate(snaps):

        def val(path):
            return int(snap[codes[path]], 2)

        def v(path):
            return val(CORE + path)

        def event(kind, **fields):
            events.append(dict(cycle=k, kind=kind, **fields))

        def enqueue(packet):
            fetch, data, pc, insn = packet
            row = dict(
                id=len(rows),
                pc=word(pc),
                inst=word(insn),
                asm=disasm.get(word(pc)),
                fetch=fetch,
                data=data,
                head=None,
                dispatch=None,
                complete=None,
                lane=None,
                unit=None,
                wb=None,
                killed=None,
                retired=False,
                fault=None,
                stalls=[],
            )
            queue.append(row)
            rows.append(row)

        if v("u_csr.minstret_r") != total:
            raise ValueError(f"T{k} minstret {v('u_csr.minstret_r')} != {total}")
        if len(queue) != v(IF + "count"):
            raise ValueError(f"T{k}: IFU queue count {len(queue)} != RTL {v(IF+'count')}")
        accepted = v("inst_ready") & v("inst_valid")
        for lane in range(lanes):
            if not part(v("inst_valid"), lane, 1):
                continue
            row = queue[lane]
            pc, bits = part(v("inst_addr"), lane, 32), part(v("inst_bits"), lane, 32)
            if (word(pc), word(bits)) != (row["pc"], row["inst"]):
                raise ValueError(f"T{k} lane {lane}: fetch/dispatch words disagree")
            if row["head"] is None:
                row["head"] = k
            if not part(accepted, lane, 1):
                reasons = decode_stall(v, lane, lanes)
                row["stalls"].append(k)
                event("stall", inst=row["id"], lane=lane, reasons=reasons)
                continue
            units = [u for u in ("bru", "mlu", "lsu") if v(u + "_valid") and v(u + "_lane") == lane]
            units += [u for u in ("csr", "dvu") if lane == 0 and v(u + "_valid")]
            if part(v("alu_valid_lanes"), lane, 1):
                units.append(f"alu{lane}")
            if lane == 0 and v("fault_valid"):
                units.append("undef")
            if len(units) != 1:
                raise ValueError(f"T{k} lane {lane}: expected one issue target, got {units}")
            order = v(RV + "order_cnt") + lane
            if order in orders:
                raise ValueError(f"T{k}: occupied RVFI order {order}")
            row["operands"] = {
                rs: part(v("score_" + rs), lane, 5)
                for rs in ("rs1", "rs2")
                if part(v("score_uses_" + rs), lane, 1)
            }
            if part(v("score_writes_rd"), lane, 1):
                row["rd"] = part(v("score_rd"), lane, 5)
            orders[order] = row
            row.update(dispatch=k, lane=lane, unit=units[0], order=order)
            event("dispatch", inst=row["id"], lane=lane, unit=units[0])
        del queue[: accepted.bit_count()]

        # Follow the IFU's actual enqueue enables, including alternate-path replay.
        if v(IF + "redirect_valid"):
            for row in queue:
                row["killed"] = k
            queue.clear()
            if lanes == 4 and v(IF + "alt_hit"):
                for i in range(v(IF + "a_nenq_q")):
                    packet = buffered[i]
                    if packet[2:] != (part(v(IF + "a_addr"), i, 32), part(v(IF + "alt_bits"), i, 32)):
                        raise ValueError(f"T{k}: alternate fetch buffer mismatch")
                    enqueue(packet)
        mask = v(IF + "w_enq") if lanes == 4 else v(IF + "enq0") | v(IF + "enq1") << 1
        if v(IF + "pend_valid"):
            if (
                not fetches
                or fetches[-1]["cycle"] != k - 1
                or fetches[-1]["addr"] != word(v(IF + "pend_addr"))
            ):
                raise ValueError(f"T{k}: fetch response without matching request")
            f = fetches[-1]
            packet = [
                (k - 1, k, v(IF + "pend_addr") + 4 * i, part(v("ibus_rdata"), i, 32))
                for i in range(f["words"])
            ]
            f.update(data=k, inst=[word(p[3]) for p in packet], enqueueMask=mask)
            for i, p in enumerate(packet):
                if mask & (1 << i):
                    enqueue(p)
            if lanes == 4 and v(IF + "alt_load"):
                buffered = packet if v(IF + "a_take") else packet[v(IF + "w_fill").bit_length() :]
        if v(IF + "ibus_fire"):
            words = lanes if v(IF + ("ibus_pair" if lanes == 2 else "ibus_quad")) else 1
            fetches.append(dict(cycle=k, addr=word(v("ibus_addr")), words=words))
            event("fetch", fetch=len(fetches) - 1, words=words)

        # Record masks exactly as driven (pulses, held states, and early/late bypass).
        signals = (
            (
                "lane1_kill",
                "lane1_defer",
                "hold_valid",
                "lane1_held_write",
                "lane1_held_drop",
                "alu1_write",
                "behind_lsu",
            )
            if lanes == 2
            else (
                "lane_kill",
                "lane_defer",
                "hold_valid",
                "lane_held_write",
                "lane_held_drop",
                "alu_write",
                "bru_behind_lsu",
                "lsu_kill",
                "bru_drop_valid",
                "lsu_early_mask",
                "mlu_early_mask",
                "u_regfile.rf_rs1_fwd",
                "u_regfile.rf_rs2_fwd",
            )
        )
        for name in signals:
            if v(name):
                event("pipeline-signal", signal=CORE + name, mask=v(name))
        if lanes == 4:
            for port in range(2 * lanes):
                reader = f"u_regfile.g_read[{port}]."
                if v(reader + "late"):
                    event(
                        "late-forward",
                        readPort=port,
                        source=v(reader + "src_q"),
                        data=word(v(reader + "late_data")),
                    )
        kill = (v("lane1_kill") << 1) if lanes == 2 else v("lane_kill")
        drop = (v("lane1_held_drop") << 1) if lanes == 2 else v("lane_held_drop")

        def squash(order):
            row = orders.pop(order)
            row["killed"] = k
            event("kill", inst=row["id"], lane=row["lane"])

        for i in range(1, lanes):
            if kill & (1 << i):
                squash(v(RV + "ex1_order") if lanes == 2 else part(v(RV + "ex_order"), i, 64))
            if drop & (1 << i):
                squash(v(RV + "h_order") if lanes == 2 else part(v(RV + "h_order"), i, 64))
        if lanes == 4:
            if v("lsu_kill"):
                squash(v(RV + "lsu_cur_order"))
            if v("bru_drop_valid"):
                squash(v(RV + "b_order"))
        retired = 0
        for channel in range(lanes + 3):
            if not part(v("rvfi_valid"), channel, 1):
                continue

            def field(name, width):
                return part(v("rvfi_" + name), channel, width)

            order = field("order", 64)
            row = orders.pop(order)
            if (row["pc"], row["inst"]) != (word(field("pc_rdata", 32)), word(field("insn", 32))):
                raise ValueError(f"T{k}: RVFI channel {channel} disagrees with issue order {order}")
            trap = bool(field("trap", 1))
            row.update(
                complete=k, retired=not trap, rvfiChannel=channel, nextPc=word(field("pc_wdata", 32))
            )
            row["operandValues"] = {name: word(field(name + "_rdata", 32)) for name in row["operands"]}
            for name, reg in row["operands"].items():
                if not trap and field(name + "_addr", 5) != reg:
                    raise ValueError(f"T{k}: RVFI {name} register and dispatch disagree")
            mask_r, mask_w = field("mem_rmask", 4), field("mem_wmask", 4)
            if mask_r or mask_w:
                row["memory"] = dict(
                    addr=word(field("mem_addr", 32)), readMask=mask_r, writeMask=mask_w
                )
                if mask_r:
                    row["memory"]["rdata"] = word(field("mem_rdata", 32))
                if mask_w:
                    row["memory"]["wdata"] = word(field("mem_wdata", 32))
            retired += int(not trap)
            if trap:
                row["fault"] = dict(cycle=k, mcause=word(v("trap_mcause")), mepc=word(v("trap_mepc")))
            rd = field("rd_addr", 5)
            if rd:
                port = {0: 0, 1: lanes + 1, 2: lanes, 3: 1, 5: 2, 6: 3}[channel]
                data = field("rd_wdata", 32)
                if not (
                    part(v("wb_valid"), port, 1)
                    and rd == part(v("wb_addr"), port, 5)
                    and data == part(v("wb_data"), port, 32)
                ):
                    raise ValueError(f"T{k}: RVFI and physical write port {port} disagree")
                row["wb"] = dict(cycle=k, port=f"wb{port}", addr=rd, data=word(data))
            event("trap" if trap else "complete", inst=row["id"], lane=row["lane"], channel=channel)
        if retired != v("retire_cnt"):
            raise ValueError(f"T{k}: {retired} RVFI completions vs retire_cnt={v('retire_cnt')}")
        total += retired
        if v("dbus_valid") and v("dbus_ready") and v("dbus_write") and v("dbus_addr") == mailbox_addr:
            mailbox.append((k, v("dbus_wdata")))
    if not mailbox or any(value != 1 for _, value in mailbox):
        raise ValueError(f"Expected tohost pass: {mailbox}")
    for event in events:
        if event["kind"] != "stall" or "upper_slot_undefined" not in event["reasons"]:
            continue
        # Only label a slot-0-only operation when the same fetched row later
        # succeeds in lane 0. Squashed rows retain the sampled decoder result.
        row = rows[event["inst"]]
        if row["lane"] == 0 and row["unit"] != "undef":
            event["reasons"].append("slot0_required")
    return rows, fetches, events, total, mailbox[0]


def build(path, lanes, disasm, catalog):
    wave = Vcd(path)
    times, snaps = sample_cycles(wave, DUT + "clk", after_edge=True)
    vars = {"top." + x["path"][len(DUT) :]: x for x in wave.vars if x["path"].startswith(DUT)}
    codes = {p: x["code"] for p, x in vars.items()}
    rows, fetches, events, total, mailbox = reconstruct(snaps, codes, lanes, disasm)
    meta = dict(
        sampling="settled post-edge Verilator VCD, two-state simulation",
        hierarchy=dict(top=DUT.rstrip(".")),
        posedge_times=times[:2],
    )
    if catalog:
        for item in catalog["examples"]:
            match = [
                r
                for r in rows
                if r["pc"] == item["pc"]
                and r["inst"] == item["word"]
                and r["complete"] is not None
                and r["killed"] is None
            ]
            if len(match) != 1 or (item["mnemonic"] in {"ecall", "ebreak"}) != bool(match[0]["fault"]):
                raise ValueError(f"ISA case {item} has invalid RVFI completion: {match}")
            item["instruction"] = match[0]["id"]
        if len(catalog["examples"]) != 60:
            raise ValueError("Missing ISA cases")
        meta["isa_replay"] = catalog
    signals, values = [], []
    for name, var in vars.items():
        # Drop formal bookkeeping, memory arrays, duplicate debug counters and wide CSR RVFI buses.
        if (
            ".u_inv." in name
            or ".u_rvfi." in name
            or ".fv_" in name
            or ".rvfi_csr_" in name
            or ".unused" in name
            or re.search(r"\.(?:q_bits|q_addr|q_fault|q_fwd|data_mem|tag_mem)\[", name)
        ):
            continue
        signals.append({"path": name, "width": var["width"]})
        values.append(
            [[sum(1 for _ in g), *encode(bits)] for bits, g in groupby(s[var["code"]] for s in snaps)]
        )
    occupancy = [dict(slots=[], execution=[], completions=[]) for _ in snaps]
    for row in rows:
        end = next((row[key] for key in ("complete", "killed") if row[key] is not None), len(snaps) - 1)
        issue = row["dispatch"]
        if issue is not None:
            occupancy[issue]["slots"].append(dict(lane=row["lane"], unit=row["unit"], inst=row["id"]))
            for k in range(issue + 1, end + 1):
                occupancy[k]["execution"].append(dict(unit=row["unit"], inst=row["id"]))
        if row["complete"] is not None:
            occupancy[end]["completions"].append(row["id"])
    if catalog:
        # Explicit per-clock indices into the real fetch/queue, dispatch, in-flight
        # and completion evidence. Alternate fetches can wait in the IFU buffer.
        for entry in catalog["examples"]:
            r = rows[entry["instruction"]]

            def stage(k):
                if k == r["complete"]:
                    return "trap" if r["fault"] else "complete"
                if k == r["dispatch"]:
                    return "dispatch"
                if k > r["dispatch"]:
                    return "in_flight"
                if k == r["fetch"]:
                    return "fetch"
                if k == r["data"]:
                    return "fetch_data"
                if k in r["stalls"]:
                    return "stall"
                return "ifu"

            entry["clocks"] = [[k, stage(k)] for k in range(r["fetch"], r["complete"] + 1)]
    return dict(
        meta=meta,
        occupancy=occupancy,
        cycles=len(snaps),
        signals=signals,
        values=values,
        instructions=rows,
        fetches=fetches,
        events=events,
        disasm=disasm,
        summary=dict(
            instructions=len(rows),
            retired_by_model=total,
            tohost_cycle=mailbox[0],
            tohost=mailbox[1],
            minstret_rtl=int(snaps[-1][codes[CORE + "u_csr.minstret_r"]], 2),
            retire_mismatch_cycles=0,
            missing_signals=[],
            problems=[],
        ),
    )
