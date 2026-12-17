#!/usr/bin/env python3
"""Export and verify the bounded same-edge SoC core samples."""
import argparse
import json
from pathlib import Path
import re
import sys

from capture_core_companion import DATA, TEST, BOOT, UNITS, replay, sha

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from single_events import EventModel, build_occupancy, assign_colours, parse_ops, rle, COLOUR_POOL

TARGETS = ("clint", "plic", "sram", "apb", "nor-xip", "sdram", "tcm", "boot-rom", "unmapped")
APB = {0: "uart", 1: "nor-control", 2: "gpio", 3: "spi", 4: "i2c", 14: "dma-control", 15: "sysctrl"}
IRQ = ("uart", "nor", "gpio", "spi", "i2c", "dma")
CHANNELS = ("ar", "aw", "w", "r", "b")


def peripheral(name, accepted, detail, completion=None, *, wait=None):
    return dict(name=name, request=True, accepted=accepted,
                wait=not accepted if wait is None else wait, completion=completion, detail=detail)


def peer(state, core):
    peripherals = []
    for master, owner in enumerate(("cpu", "dma")):
        prefix = f"m{master}."
        targets = dict(ar=state[f"xbar.s{master}_art"], aw=state[f"xbar.s{master}_awt"],
                       r=state[f"xbar.r_sel{master}"])
        if state["xbar.wr_busy"] and state["xbar.wr_g"] == master:
            targets.update(w=state["xbar.wr_t"], b=state["xbar.wr_t"])
        for channel in CHANNELS:
            if not state[prefix + channel + "valid"]:
                continue
            accepted = bool(state[prefix + channel + "ready"])
            target = targets.get(channel)
            fields = {key.removeprefix(prefix): value for key, value in state.items()
                      if key.startswith(prefix + channel)}
            detail = dict(bus="axi", channel=channel.upper(), master=f"M{master}", owner=owner,
                          targetIndex=target, **fields)
            last = channel == "b" or channel == "r" and bool(fields["rlast"])
            name = TARGETS[target] if target is not None else "unresolved"
            peripherals.append(peripheral(name, accepted, detail, "response" if last and accepted else None))
    for index, name in APB.items():
        if state["bridge.psel"] & (1 << index):
            access = bool(state["bridge.penable"])
            ready = bool(state["bridge.pready"] & (1 << index))
            detail = dict(bus="apb", slot=index, access=access, ready=ready,
                          write=bool(state["bridge.pwrite"]), addr=state["bridge.paddr"],
                          wdata=state["bridge.pwdata"], wstrb=state["bridge.pstrb"],
                          rdata=state["bridge.prdata"])
            peripherals.append(peripheral(name, access and ready, detail,
                                          "apb-access" if access and ready else None,
                                          wait=access and not ready))
    detail = {name: {key.split(".", 1)[1]: value for key, value in state.items()
                     if key.startswith(name + ".")}
              for name in ("dma", "nor", "sdram")}
    interrupts = []
    for name, cause, enable_pin, pending, evidence in (
        ("timer", 7, "mtie_r", bool(state["core.irq_timer"]),
         dict(mtime=state["clint.mtime"], mtimeHi=state["clint.mtime_hi"],
              mtimecmp=state["clint.mtimecmp"], mtimecmpHi=state["clint.mtimecmp_hi"])),
        ("software", 3, "msie_r", bool(state["clint.msip"]), dict(msip=state["clint.msip"])),
        ("external", 11, "meie_r", bool(state["core.irq_external"]),
         dict(bestId=state["plic.best_id"], threshold=state["plic.threshold"],
              claimFire=bool(state["plic.claim_fire"]),
              completeWrite=bool(state["plic.wr_complete"] and state["plic.w_fire"]))),
    ):
        take = bool(state["core.trap_valid"] and state["core.trap_mcause"] == (0x80000000 | cause))
        mie = core.get("top.u_core.u_csr.mie_r")
        local = core.get("top.u_core.u_csr." + enable_pin)
        enabled = bool(local) if local is not None else None
        interrupts.append(dict(source=name, pending=pending, enabled=enabled, claimed=None,
                               delivered=bool(state["core.irq_" + name]),
                               detail=dict(evidence, trap=take, globalEnable=bool(mie)
                                           if mie is not None else None)))
    for number, name in enumerate(IRQ, 1):
        # The sampled PLIC vectors are RTL [N_SRC:1], packed into C++ bit 0
        # for source 1. The memory-mapped register has an extra reserved bit 0.
        mask = 1 << (number - 1)
        level = bool(state["plic." + name + "_irq"])
        best = state["plic.best_id"] == number
        interrupts.append(dict(source=name, pending=bool(state["plic.pending"] & mask),
                               enabled=bool(state["plic.enable"] & mask),
                               claimed=bool(state["plic.claimed"] & mask),
                               delivered=bool(best and state["core.irq_external"]),
                               detail=dict(id=number, level=level, priority=state[f"plic.prio{number}"],
                                           claimFire=bool(best and state["plic.claim_fire"]))))
    return dict(peripherals=peripherals, interrupts=interrupts, deviceState=detail)


def read_asm(objdump, elfs):
    asm = {}
    for elf in elfs:
        text = replay.tool_process.check_output(
            [str(objdump), "-d", "-M", "no-aliases", str(elf)], timeout=10, text=True)
        for line in text.splitlines():
            match = re.match(r"\s*([0-9a-f]+):\s+([0-9a-f]{8})\s+(.+)", line)
            if match:
                pc, word, op = match.groups()
                asm[int(pc, 16), int(word, 16)] = " ".join(op.split("#")[0].split("<")[0].split())
    return asm


def decode(scene_dir, mapping):
    boundary = mapping["boundary"]
    signals = mapping["signals"]
    word_counts = [(s["width"] + 31) // 32 for s in signals]
    words = len(boundary) + sum(word_counts) + 3 * len(UNITS)
    if mapping["issueContext"]["units"] != list(UNITS):
        raise ValueError("Unknown issue-context layout")
    data = replay.np.fromfile(scene_dir / "samples.raw", dtype="<u4").reshape(-1, words)
    for raw in data:
        row = dict(zip(boundary, map(int, raw)))
        if not row["bridge.psel"]:
            row["bridge.prdata"] = None
        offset = len(boundary)
        pins = {}
        for signal, count in zip(signals, word_counts):
            value = sum(int(raw[offset + i]) << (32 * i) for i in range(count))
            if value >= 1 << signal["width"]:
                raise ValueError(f"Width overflow at {signal['path']}")
            pins[signal["path"]] = value
            offset += count
        context = {unit: tuple(map(int, raw[offset + 3 * i:offset + 3 * i + 3]))
                   for i, unit in enumerate(UNITS)}
        yield row, pins, context


def owners(row, context, asm):
    active = []
    for unit in UNITS:
        issued = row["core.dispatch_fire"] and row[f"core.{unit}_valid"]
        completed = row[f"core.{unit}_" + ("retire" if unit in ("bru", "csr") else "wb_valid")]
        if unit == "lsu":
            completed = completed or row["core.lsu_store_retire"]
        if completed or (unit != "alu" and row[f"core.{unit}_in_flight"]):
            cycle, pc, word = context[unit]
            if cycle == 0:
                raise ValueError(f"Missing sampled issue before T{row['t']}: {unit}")
            active.append(dict(unit=unit, issue=cycle-1, pc=pc, word=word,
                               asm=asm[pc, word], stage="retire" if completed else "ex"))
        if issued:
            pc, word = row["core.inst_addr"], row["core.inst_bits"]
            active.append(dict(unit=unit, issue=row["t"], pc=pc, word=word,
                               asm=asm[pc, word], stage="issue"))
    if sum(item["stage"] == "retire" for item in active) != row["core.retire_cnt"]:
        raise ValueError(f"Retirement count mismatch at T{row['t']}")
    return active


class WindowEvents(EventModel):
    def __init__(self, samples, paths, enums, asm):
        self.samples = samples
        self.asm = asm
        self.unowned = 0
        self.first = samples[0][0]["t"]
        self.snaps = [{path: format(pins[path], f"0{width}b") for path, width in paths.items()}
                      for _, pins, _ in samples]
        super().__init__(self.snaps, {path: path for path in paths}, enums, {})

    def new_instruction(self, cycle, pc, inst, fwd):
        record = super().new_instruction(cycle, pc, inst, fwd)
        record["asm"] = self.asm.get((int(pc, 16), int(inst, 16)))
        record["op"] = record["asm"].split()[0] if record["asm"] else None
        return record

    def _complete(self, k, unit, retired, wb=None, fault=None, **extra):
        cycle, _, _ = self.samples[k][2][unit]
        queue = self.by_unit[unit]
        if cycle and cycle - 1 < self.first:
            self.unowned += 1
            self.ev(k, "complete", inst=None, unit=unit, retired=retired,
                    issueAbsCycle=cycle-1, **extra)
            return None
        if not queue or queue[0]["dispatch"] != cycle - 1 - self.first:
            raise ValueError(f"T{self.first+k}: {unit} completion does not match sampled dispatch")
        return super()._complete(k, unit, retired, wb=wb, fault=fault, **extra)


def add_window(trace, samples, paths, enums, asm, index):
    model = WindowEvents(samples, paths, enums, asm)
    model.run()
    if model.missing or model.retire_mismatch or model.problems:
        raise ValueError((model.missing, model.retire_mismatch, model.problems))
    size = len(samples)
    trace["summary"]["colour_overflow"] += assign_colours(model, size)
    trace["summary"]["completionsFromBeforeWindow"] += model.unowned
    inst_base, fetch_base = len(trace["instructions"]), len(trace["fetches"])

    # Remap only entries from this continuous window.
    def offset(item, key, base):
        if item.get(key) is not None:
            item[key] += base

    for path, column in build_occupancy(model, size).items():
        for records in column:
            for record in records:
                offset(record, "inst", inst_base)
                offset(record, "fetch", fetch_base)
        trace["occupancy"].setdefault(path, []).extend(column)
    for record in model.instructions:
        offset(record, "id", inst_base)
        for key in ("head", "fetch", "data", "dispatch", "complete", "killed"):
            offset(record, key, index)
        record["stalls"] = [k + index for k in record["stalls"]]
        for key in ("wb", "redirect"):
            if record.get(key):
                offset(record[key], "cycle", index)
    for event in model.events:
        event["absCycle"] = model.first + event["cycle"]
        offset(event, "cycle", index)
        offset(event, "inst", inst_base)
        offset(event, "fetch", fetch_base)
    for fetch in model.fetches:
        offset(fetch, "id", fetch_base)
        offset(fetch, "inst", inst_base)
        for key in ("cycle", "data", "dropped", "skid"):
            offset(fetch, key, index)
    trace["instructions"].extend(model.instructions)
    trace["events"].extend(model.events)
    trace["fetches"].extend(model.fetches)


def issue_origins(trace):
    """Reference existing frame evidence for issues observed before each window."""
    meta = trace["meta"]
    locations = {meta["absCycles"][row]: (number, row)
                 for number, (first, last, _, _) in enumerate(meta["windows"])
                 for row in range(first, last + 1)}
    for window, (first, last, first_cycle, _) in enumerate(meta["windows"]):
        seen = set()
        for row in range(first, last + 1):
            for index, inst in enumerate(trace["frames"][row]["instructions"]):
                cycle = inst["issue"]
                key = inst["unit"], cycle
                if cycle >= first_cycle or key in seen:
                    continue
                seen.add(key)
                location = locations.get(cycle)
                issue_window, issue_row = location if location is not None else (None, None)
                if issue_row is not None and not any(
                        candidate["stage"] == "issue"
                        and all(candidate[k] == inst[k] for k in ("unit", "issue", "pc", "word"))
                        for candidate in trace["frames"][issue_row]["instructions"]):
                    raise ValueError(f"T{cycle}: captured issue does not match carry-in evidence")
                meta["windowIssueOrigins"].append(dict(
                    window=window, evidenceRow=row, evidenceInstruction=index,
                    issueWindow=issue_window, issueRow=issue_row))


def compact_json(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"), allow_nan=False)


def record_table(rows, *, many=False):
    """Intern exact JSON records in first-use order, including key order and types."""
    records, indices = [], {}

    def index(record):
        key = compact_json(record)  # Python equality alone would alias False and 0.
        if key not in indices:
            indices[key] = len(records)
            records.append(record)
        return indices[key]

    refs = [[index(item) for item in row] if many else index(row) for row in rows]
    return dict(records=records, refs=refs)


def pack_companion(trace):
    """Encode v1 for storage. Only row numbers, absolute cycles and peer links are implicit."""
    frames, meta = trace["frames"], trace["meta"]
    peers = meta["peer"]
    if trace["schema"] != "proto-soc-core/v1" or not (
            len(frames) == len(peers) == len(meta["absCycles"]) == trace["cycles"]):
        raise ValueError("Invalid companion layout")
    devices = list(peers[0]["deviceState"])
    keys = {key: i for i, key in enumerate(frames[0]["delta"])}
    deltas = []
    for t, (frame, sample) in enumerate(zip(frames, peers)):
        # Reject any new or inconsistent fields before removing redundant copies.
        expected = dict(t=t, absCycle=meta["absCycles"][t], delta=frame["delta"],
                        instructions=frame["instructions"], peer=sample)
        if (compact_json(frame) != compact_json(expected)
                or list(sample) != ["peripherals", "interrupts", "deviceState"]
                or list(sample["deviceState"]) != devices):
            raise ValueError(f"Unexpected frame or peer layout at row {t}")
        # Store every sampled delta entry in order, even an unchanged value or null.
        deltas.append([item for key, value in frame["delta"].items() for item in (keys[key], value)])

    peer = dict(peripherals=record_table((p["peripherals"] for p in peers), many=True),
                interrupts=record_table((p["interrupts"] for p in peers), many=True),
                deviceState={name: record_table(p["deviceState"][name] for p in peers)
                             for name in devices})
    rows = dict(keys=list(keys), delta=deltas,
                instructions=record_table((f["instructions"] for f in frames), many=True))
    # Reuse whole RLE columns only. Runs, window boundaries and hex strings stay intact.
    return dict(trace, schema="proto-soc-core/v2", meta=dict(meta, peer=peer),
                frames=rows, values=record_table(trace["values"]))


def write_companion(trace, dest):
    packed = pack_companion(trace)
    with dest.open("x", encoding="utf-8", newline="\n") as file:
        file.write(compact_json(packed) + "\n")


def export(scene, original, run, objdump, destination):
    ref = json.loads((DATA / f"proto-soc/traces/{scene}.json").read_text())
    mapping = json.loads((run / "signal-map.json").read_text())
    scene_dir = run / scene
    verified = json.loads((scene_dir / "comparison.json").read_text())
    if (set(verified["comparison"]) != set(replay.FIELDS) - {"t"}
            or sha(scene_dir / "samples.raw") != verified["sampleSha256"] or any(
            stat["mismatch"] or stat["equal"] != verified["frames"]
            for stat in verified["comparison"].values())):
        raise ValueError(f"{scene}: unverified sample stream")
    elfs = {name: original / (BOOT if name in ("rom.elf", "stage2.elf") else TEST) / name
            for name in verified["elf"]}
    if {name: sha(path) for name, path in elfs.items()} != verified["elf"]:
        raise ValueError("ELF changed after capture")
    asm = read_asm(objdump, elfs.values())
    enums = parse_ops(original / "single-issue/rtl/core/ops.vh")
    samples = list(decode(scene_dir, mapping))
    trace = build_companion(ref, mapping, verified, samples, asm, enums)
    dest = destination / f"{scene}.json"
    write_companion(trace, dest)
    print(f"{scene}: {len(samples)} frames, {len(trace['signals'])} signals, "
          f"{len(trace['instructions'])} window-local instructions, {dest.stat().st_size} bytes", flush=True)


def build_companion(ref, mapping, verified, samples, asm, enums):
    """Build CPU events, ownership and peer tables from the observed core stream."""
    scene = ref["id"]
    paths = {s["path"]: s["width"] for s in mapping["signals"]}
    widths = {s["path"]: s["referenceWidth"] for s in mapping["signals"]}
    meta = {k: ref[k] for k in ("soc", "core", "flags", "parameters", "verilator", "compiler",
                               "sample", "source_sha256", "stimulus_sha256", "image_sha256", "boot")}
    meta.update(socScene=scene, architecture="single-issue", rtl_revision=replay.CORE,
                memory_config="split-cache-4k", elf=verified["elf"], cyclesSimulated=ref["cycles"],
                absCycles=[row["t"] for row, _, _ in samples], windows=[], peer=[],
                windowIssueOrigins=[],
                bookmarks=[dict(cycle=t, labelZh=zh, labelEn=en) for t, zh, en in ref["bookmarks"]],
                sampling="settled pre-rising-edge SoC and CPU snapshots",
                provenance=dict(rawSha256=verified["sampleSha256"], logSha256=verified["logSha256"],
                                bootRomSha256=mapping["romSha256"],
                                modelArchiveSha256=mapping["modelSha256"]["Vprotosoc__ALL.a"],
                                stimulus="DMA CTRL 1 -> 3 (IRQ enable, polling retained)"
                                if scene == "dma-coherence" else ref["source"]),
                signalCoverage=dict(requested=len(paths) + len(mapping["missing"]), captured=len(paths),
                                    unavailable=mapping["missing"],
                                    compileTimeConstants=[s["path"] for s in mapping["signals"]
                                                          if s.get("kind") == "constexpr"],
                                    widthDifferences=[dict(path=p, reference=widths[p], observed=w)
                                                      for p, w in paths.items() if widths[p] != w]))
    trace = dict(schema="proto-soc-core/v1", id=scene, meta=meta, cycles=len(samples),
                 signals=[dict(path=p, width=w) for p, w in paths.items()], values=[],
                 enums=enums, disasm={}, events=[], instructions=[], fetches=[], frames=[],
                 occupancy={}, colour_pool=COLOUR_POOL, summary=dict(missing_signals=mapping["missing"],
                     retire_mismatch_cycles=[], problems=[], colour_overflow=0,
                     completionsFromBeforeWindow=0, boundaryFields=len(verified["comparison"])))
    start = 0
    for first, last in ref["windows"]:
        end = start + last - first + 1
        meta["windows"].append([start, end-1, first, last])
        window = samples[start:end]
        if [row["t"] for row, _, _ in window] != list(range(first, last+1)):
            raise ValueError("Window mismatch")
        add_window(trace, window, paths, enums, asm, start)
        previous = {}
        for k, (row, pins, issue_context) in enumerate(window, start):
            if previous and (row["core.dbg_minstret"] - previous["core.dbg_minstret"]
                             != previous["core.retire_cnt"]):
                raise ValueError(f"minstret delta mismatch at T{row['t']}")
            boundary = {key: value for key, value in row.items() if key != "t"}
            delta = {key: value for key, value in boundary.items()
                     if key not in previous or previous[key] != value}
            instructions = owners(row, issue_context, asm)
            if instructions != ref["frames"][k]["instructions"]:
                raise ValueError(f"Core and SoC ownership differ at T{row['t']}")
            summary = peer(row, pins)
            meta["peer"].append(summary)
            trace["frames"].append(dict(t=k, absCycle=row["t"], delta=delta,
                                        instructions=instructions, peer=summary))
            previous = boundary
        start = end
    if start != len(samples):
        raise ValueError("Extra samples after last window")
    issue_origins(trace)
    for path in paths:
        column = []
        for first, last, _, _ in meta["windows"]:
            column.extend(rle(format(pins[path], "x") for _, pins, _ in samples[first:last + 1]))
        trace["values"].append(column)
    for rec in trace["instructions"]:
        if rec["asm"]:
            trace["disasm"][rec["pc"].lstrip("0") or "0"] = rec["asm"]
    return trace


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--original", type=Path, required=True)
    parser.add_argument("--run", type=Path, required=True)
    parser.add_argument("--objdump", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("scenes", choices=tuple(replay.TESTS), nargs="+")
    args = parser.parse_args()
    args.output.mkdir(exist_ok=True)
    for scene in args.scenes:
        export(scene, args.original, args.run, args.objdump, args.output)


if __name__ == "__main__":
    main()
