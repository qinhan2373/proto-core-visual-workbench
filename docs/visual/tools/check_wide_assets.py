"""Offline cross-check of wide-core floorplans, trace events and cache traffic against sampled RTL."""

import argparse
from collections import Counter, defaultdict, deque
from hashlib import sha256
from itertools import combinations
import json
from pathlib import Path

from capture_wide import ARCH, REVISIONS
from vcd import Vcd, sample_cycles

VISUAL = Path(__file__).resolve().parents[1]
CORE = "top.u_core."
ISA = set(
    """lui auipc jal jalr beq bne blt bge bltu bgeu lb lh lw lbu lhu sb sh sw
    addi slti sltiu xori ori andi slli srli srai add sub sll slt sltu xor srl sra or and
    mul mulh mulhsu mulhu div divu rem remu csrrw csrrs csrrc csrrwi csrrsi csrrci
    fence fence.i ecall ebreak mret wfi cbo.inval cbo.clean cbo.flush""".split()
)


def geometry(directory, topology):
    def rect(box):
        x, y, w, h = (round(box[key] * 100) for key in ("x", "y", "w", "h"))
        assert w > 0 and h > 0
        return x, y, x + w, y + h

    for view in ("pipeline", "control", "retirement"):
        layout = json.loads((directory / (view + ".json")).read_bytes())
        boxes = {key: rect(box) for key, box in layout["nodes"].items()}
        for a, b in combinations(boxes, 2):
            l, t, r, d = boxes[a]
            x, y, xx, yy = boxes[b]
            assert r <= x or xx <= l or d <= y or yy <= t, (view, a, b)
        for key, route in layout["routes"].items():
            edge = topology["links"][key]
            points = [(round(x * 100), round(y * 100)) for x, y in route]
            for point, owner in [(points[0], edge["from"]), (points[-1], edge["to"])]:
                x, y = point
                l, t, r, d = boxes[owner]
                assert (x in (l, r) and t <= y <= d) or (y in (t, d) and l <= x <= r), (key, owner)
            for (x, y), (xx, yy) in zip(points, points[1:]):
                assert (x == xx) != (y == yy), (key, x, y, xx, yy)
                for unit, (l, t, r, d) in boxes.items():
                    if x == xx and l < x < r:
                        assert max(min(y, yy), t) >= min(max(y, yy), d), (key, unit)
                    if y == yy and t < y < d:
                        assert max(min(x, xx), l) >= min(max(x, xx), r), (key, unit)
        if view == "pipeline":
            assert boxes.keys() == topology["nodes"].keys()
            assert layout["routes"].keys() == topology["links"].keys()
            cache = next(rect(r) for r in layout["regions"] if r["group"] == "memory")
            for name in ("irouter", "drouter", "icache", "dcache", "arbiter", "axi"):
                l, t, r, d = boxes[name]
                assert cache[0] <= l < r <= cache[2] and cache[1] <= t < d <= cache[3]
            nodes = layout["nodes"]
            lanes = topology["lanes"]
            assert nodes["redirect"]["outputSide"] == "bottom" and nodes["writeback"]["outputSide"] == "right"
            assert topology["nodes"]["writeback"]["sub"] == f"{lanes+2} write ports"
            alus = [nodes[f"alu{i}"] for i in range(lanes)]
            width, height, gap = (114, 52, 10) if lanes == 2 else (104, 46, 8)
            bank = next(r for r in layout["regions"] if r["group"] == "lanes")
            assert (bank["x"], bank["w"]) == (820, 150)
            assert all((b["w"], b["h"]) == (width, height) and 2*b["x"] + width == 1790 for b in alus)
            shared = ["bru", "csr", "mlu", "dvu", "lsu"]
            for unit in shared:
                b = nodes[unit]
                assert (b["x"], b["w"], b["h"]) == (820, 150, 54), unit
            for unit in [*shared, *(f"alu{i}" for i in range(lanes))]:
                b = nodes[unit]
                x, y, w, h = (b[key] for key in ("x", "y", "w", "h"))
                offset = round(.26 * h)
                assert layout["routes"]["dispatch--"+unit][-1] == [x, y+offset]
                assert layout["routes"]["regfile--"+unit][-1] == [x, y+h-offset]
                assert layout["routes"][unit+"--writeback"][0] == [x+w, y+h//2]
            assert all(b["y"] - a["y"] == height + gap for a, b in zip(alus, alus[1:]))
            assert 2*nodes["dispatch"]["y"] + nodes["dispatch"]["h"] == alus[0]["y"] + alus[-1]["y"] + height
            for owner, codes in {"dispatch": "IL TH", "fault_ctrl": "TR TH", "bru": "IL TR", "csr": "IL TH TR",
                                 "mlu": "IL", "dvu": "IL", "lsu": "IL TR"}.items():
                ports = nodes[owner]["terminals"]
                assert [p["code"] for p in ports] == codes.split(), owner
                for port in ports:
                    assert port["links"] == list(port["bindings"]) and port["links"]
                    for link, fields in port["bindings"].items():
                        e = topology["links"][link]
                        assert owner in (e["from"], e["to"]) and fields and set(fields) <= set(e["signals"])
            top_row = [boxes[n] for n in ("irouter", "icache", "dcache", "drouter")]
            lower_row = [boxes[n] for n in ("arbiter", "axi")]
            for row in (top_row, lower_row):
                assert len({t + d for _, t, _, d in row}) == 1
                assert row == sorted(row)
            assert max(d for _, _, _, d in top_row) < min(t for _, t, _, _ in lower_row)
            regions = list(map(rect, layout["regions"]))
            width = (max(b[2] for b in regions) - min(b[0] for b in regions)) / 100
            height = (max(b[3] for b in regions) - min(b[1] for b in regions)) / 100
            fit = min((1440 - 32) / width, (900 - 3 * 38 - 44 - 16) / height)
            print(f"  Pipeline {width:g} × {height:g}, 1440×900 full-canvas fit {fit:.1%}")


def audit_wave(directory, meta, columns, widths):
    wave_file, elf = directory / "wave.vcd", directory / "program.elf"
    assert sha256(wave_file.read_bytes()).hexdigest() == meta["vcd_sha256"]
    assert sha256(elf.read_bytes()).hexdigest() == meta["elf_sha256"]
    wave = Vcd(wave_file)
    root = meta["hierarchy"]["top"]
    _, snaps = sample_cycles(wave, root+".clk", after_edge=True)
    signals = {s["path"]: s for s in wave.vars}
    for key, values in columns.items():
        source = signals[root + "." + key.removeprefix("top.")]
        assert source["width"] == widths[key]
        assert values == [int(s[source["code"]],2) for s in snaps], key


def audit_trace(path, topology, native_root):
    data = json.loads(path.read_bytes())
    lanes, nwb = topology["lanes"], topology["rfWritePorts"]
    n, summary, meta = data["cycles"], data["summary"], data["meta"]
    assert len(data["occupancy"]) == n
    assert meta["architecture"] == ARCH[lanes] and meta["rtl_revision"] == REVISIONS[lanes]
    program = (VISUAL / "programs" / meta["name"]).read_bytes()
    assert meta["source_sha256"] in (
        sha256(program).hexdigest(),
        sha256(program.replace(b"\r\n", b"\n")).hexdigest(),
    )
    columns, widths = {}, {}
    for sig, runs in zip(data["signals"], data["values"], strict=True):
        key, width = sig["path"], sig["width"]
        assert key not in columns
        values = []
        for length, hex_value in runs:
            value = int(hex_value, 16)
            assert length > 0 and value.bit_length() <= width, key
            values.extend([value] * length)
        assert len(values) == n, key
        columns[key], widths[key] = values, width
    if native_root is not None:
        directory = ARCH[lanes].split("-")[0] + "-" + Path(meta["name"]).stem
        audit_wave(native_root / directory, meta, columns, widths)
    for name, node in topology["nodes"].items():
        assert node["sourceLine"] > 0 and node["pins"]
        for pin in node["pins"]:
            port = node["portInfo"][pin.split(".")[-1]]
            assert widths[pin] == port["width"] and port["sourceLine"] > 0, pin
    for edge in topology["links"].values():
        for index, pair in enumerate(edge["signals"]):
            a, b = edge["from"], edge["to"]
            if index in edge["reverseFields"]:
                a, b = b, a
            left, right = pair.split(" → ")
            assert left in topology["nodes"][a]["pins"] and right in topology["nodes"][b]["pins"], pair

    def constant(key, expected):
        assert set(columns[key]) == {expected}, key

    constant(CORE + "LANES", lanes)
    constant(CORE + "u_regfile.NRD", topology["rfReadPorts"])
    constant(CORE + "u_regfile.NWB", nwb)
    for cache in ("icache", "dcache"):
        stem = f"top.g_{cache}.u_{cache}."
        for key, value in {
            "SIZE_KB": 4,
            "SETS": 64,
            "WAYS": 2,
            "LINE_BYTES": 32,
            "AXI_DATA_WIDTH": 32 * lanes,
            "BEATS": 8 // lanes,
        }.items():
            constant(stem + key, value)
    assert widths["top.axi_rdata"] == widths["top.axi_wdata"] == topology["axiDataWidth"]
    rows = data["instructions"]
    completions = defaultdict(list)
    for row in rows:
        if row["complete"] is not None:
            assert row["killed"] is None
            completions[row["complete"]].append(row)
    previous = None
    total = 0
    tohost = []
    burst = {"ar": deque(), "aw": deque()}
    bursts = Counter()
    for k, occupancy in enumerate(data["occupancy"]):

        def sig(name):
            return columns[CORE + name][k]

        def axi(channel, field):
            return columns["top.axi_" + channel + field][k]

        regs = [sig(f"u_regfile.regs[{i}]") for i in range(32)]
        assert regs[0] == 0
        if previous is not None:
            assert regs == previous, (path.name, k, "physical GPRs")
        previous = list(regs)
        mask = sig("u_regfile.wb_eff" if lanes == 4 else "wb_valid")
        for port in range(nwb):
            rd = sig("wb_addr") >> (5 * port) & 31
            if mask >> port & 1 and rd:
                previous[rd] = sig("wb_data") >> (32 * port) & 0xFFFFFFFF
        assert sig("u_csr.minstret_r") == total, (k, "minstret")
        valid = sig("rvfi_valid")
        retired = (valid & ~sig("rvfi_trap")).bit_count()
        assert retired == sig("retire_cnt") == sum(r["retired"] for r in completions[k])
        total += retired
        assert sorted(occupancy["completions"]) == sorted(r["id"] for r in completions[k])
        assert valid.bit_count() == len(completions[k])
        for row in completions[k]:
            ch = row["rvfiChannel"]
            assert valid & (1 << ch)
            for field, key, w in [
                ("pc_rdata", "pc", 32),
                ("insn", "inst", 32),
                ("pc_wdata", "nextPc", 32),
                ("order", "order", 64),
            ]:
                sample = sig("rvfi_" + field) >> (ch * w) & ((1 << w) - 1)
                assert sample == (row[key] if key == "order" else int(row[key], 16)), (row["id"], key)
            assert bool(sig("rvfi_trap") & (1 << ch)) == bool(row["fault"])
            wb = row["wb"]
            if wb:
                port = int(wb["port"][2:])
                assert sig("wb_valid") & 1 << port and wb["cycle"] == k
                assert (sig("wb_addr") >> (port * 5) & 31) == wb["addr"]
                assert (sig("wb_data") >> (port * 32) & 0xFFFFFFFF) == int(wb["data"], 16)
        accepted = sig("inst_valid") & sig("inst_ready")
        assert accepted == sum(1 << s["lane"] for s in occupancy["slots"])
        for slot in occupancy["slots"]:
            row, lane = rows[slot["inst"]], slot["lane"]
            assert row["dispatch"] == k and row["lane"] == lane and row["unit"] == slot["unit"]
            assert sig("inst_addr") >> (lane * 32) & 0xFFFFFFFF == int(row["pc"], 16)
            assert sig("inst_bits") >> (lane * 32) & 0xFFFFFFFF == int(row["inst"], 16)
        if (
            sig("dbus_valid")
            and sig("dbus_ready")
            and sig("dbus_write")
            and sig("dbus_addr") == 0x80100000
        ):
            assert sig("dbus_wdata") == 1
            tohost.append((k, total))
        for channel, beat in [("ar", "r"), ("aw", "w")]:
            if axi(channel, "valid") and axi(channel, "ready"):
                length = 1 + axi(channel, "len")
                if length > 1:
                    assert length == 8 // lanes and 1 << axi(channel, "size") == 4 * lanes
                burst[channel].append(length)
                bursts[channel, length] += 1
            if axi(beat, "valid") and axi(beat, "ready"):
                assert burst[channel], (k, beat)
                burst[channel][0] -= 1
                assert bool(axi(beat, "last")) == (burst[channel][0] == 0), (k, beat)
                if not burst[channel][0]:
                    burst[channel].popleft()
    assert bursts["ar", 8 // lanes] and tohost[0][0] == summary["tohost_cycle"]
    assert summary["tohost"] == 1
    assert (
        not summary["problems"]
        and not summary["missing_signals"]
        and summary["retire_mismatch_cycles"] == 0
    )
    assert summary["retired_by_model"] == total
    for event in data["events"]:
        k = event["cycle"]
        if event["kind"] == "pipeline-signal":
            assert event["mask"] == columns[event["signal"]][k] != 0
        elif event["kind"] == "late-forward":
            reader = CORE + "u_regfile.g_read[" + str(event["readPort"]) + "]."
            assert columns[reader+"late"][k] == 1 and columns[reader+"src_q"][k] == event["source"]
            assert columns[reader+"late_data"][k] == int(event["data"],16)
        elif event["kind"] == "stall":
            assert event["reasons"] and k in rows[event["inst"]]["stalls"]
            assert columns[CORE+"inst_valid"][k] & ~columns[CORE+"inst_ready"][k] & (1 << event["lane"])
    if path.name == "isa-replay-trace.json":
        cat = meta["isa_replay"]
        assert cat["elf_sha256"] == meta["elf_sha256"] and cat["source_sha256"] == meta["source_sha256"]
        entries = cat["examples"]
        assert len(entries) == len(ISA) == len({e["instruction"] for e in entries})
        assert set(e["mnemonic"] for e in entries) == ISA
        for entry in entries:
            row = rows[entry["instruction"]]
            assert (row["pc"], row["inst"]) == (entry["pc"], entry["word"])
            assert row["killed"] is None and row["complete"] is not None
            assert row["retired"] == (entry["mnemonic"] not in {"ecall", "ebreak"})
            assert [k for k, s in entry["clocks"] if s] == list(
                range(row["fetch"], row["complete"] + 1)
            )
        assert bursts["aw", 8 // lanes]
    k, retired = tohost[0]
    print(
        f"  {path.stem}: {n} samples, {len(columns)} pins, {retired}/{k+1} = {retired/(k+1):.4f} IPC, {path.stat().st_size:,} bytes"
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--native-root", type=Path, help="EDA work root containing <dual|quad>-<program>/wave.vcd and program.elf")
    args = parser.parse_args()
    for lanes, arch in ARCH.items():
        directory = VISUAL / "data" / arch
        topology = json.loads((directory / "topology.json").read_bytes())
        assert (
            topology["revision"] == REVISIONS[lanes]
            and topology["lanes"] == topology["aluCount"] == lanes
        )
        assert (topology["rfReadPorts"], topology["rfWritePorts"], topology["axiDataWidth"]) == (
            2 * lanes,
            lanes + 2,
            32 * lanes,
        )
        alus = [topology["nodes"][f"alu{i}"]["rtlPath"] for i in range(lanes)]
        assert alus == [
            CORE + p
            for p in (["u_alu", "u_alu1"] if lanes == 2 else [f"g_alu[{i}].u_alu" for i in range(4)])
        ]
        print(arch)
        geometry(directory, topology)
        for name in ("datapath", "trap", "isa-replay"):
            audit_trace(directory / (name + "-trace.json"), topology, args.native_root)
