"""Capture the pinned split-cache single-issue testbench; requires Icarus and RISC-V GCC on PATH."""
from isa_replay_capture import catalog, trap_ebreak

import argparse
import hashlib
import json
from pathlib import Path
import tempfile

from capture_multi import TB, DUT, VISUAL, cache_sim_command, load_elf, run
from single_events import build_trace, parse_disasm, parse_ops

REVISION = "6347db3f710ded93924461f94d4d3d599018920a"


def verify(trace):
    summary = trace["summary"]
    if summary["missing_signals"] or summary["problems"] or summary["retire_mismatch_cycles"]:
        raise ValueError(summary)
    cols = {s["path"]: r for s, r in zip(trace["signals"], trace["values"])}
    def column(path):
        return [v for length, v, *_ in cols[path] for _ in range(length)]
    n = trace["cycles"]
    retired = [0] * n
    for row in trace["instructions"]:
        if row["retired"]:
            retired[row["complete"]] += 1
    if any(int(v, 16) != retired[k] for k, v in enumerate(column("top.u_core.retire_cnt"))):
        raise ValueError("retire_cnt disagrees with instruction completions")
    total = 0
    for k, value in enumerate(column("top.u_core.u_csr.minstret_r")):
        if int(value, 16) != total:
            raise ValueError(f"minstret mismatch at T{k}")
        total += retired[k]
    handshake = zip(*(column("top.dbus_" + field) for field in ("valid", "ready", "write", "addr", "wdata")))
    if ("1", "1", "1", "80100000", "1") not in handshake:
        raise ValueError("No accepted tohost pass store in the VCD")
    for i in range(32):
        if f"top.u_core.u_regfile.regs[{i}]" not in cols:
            raise ValueError(f"Register x{i} missing from the VCD")
    for bus, prefix, refill in [("i", "ibus", ("1","2")), ("d", "dbus", ("4","5"))]:
        cache = f"top.g_{bus}cache.u_{bus}cache."
        for param, expected in {"SETS": 64, "WAYS": 2, "LINE_BYTES": 32, "SIZE_KB": 4}.items():
            if set(column(cache + param)) != {format(expected, "x")}:
                raise ValueError(f"Unexpected cache geometry: {cache}{param}")
        states = column(cache + "state")
        # Count a miss request once per waiting clock, including the IDLE detection cycle.
        start = column(cache + ("start" if bus == "i" else "miss"))
        summary[bus + "cache_miss_wait_cycles"] = sum(
            valid == "1" and ready == "0" and (miss == "1" or state in refill)
            for valid, ready, miss, state in zip(column(cache + prefix + "_valid"),
                                                  column(cache + prefix + "_ready"), start, states))


def capture(core, program, work, *, isa_replay=False):
    if run(["git", "rev-parse", "HEAD"], core).strip() != REVISION or run(
            ["git", "status", "--porcelain", "--", "rtl", "tb/program", "soc/nic400"], core):
        raise ValueError("Expected clean single-issue RTL " + REVISION)
    if json.loads((VISUAL / "data/single-issue/topology.json").read_text())["revision"] != REVISION:
        raise ValueError("Topology revision mismatch")
    linker = VISUAL / "programs/multi-cycle.ld"
    elf = work / "program.elf"
    run(["riscv64-linux-gnu-gcc", "-march=rv32im_zicsr_zifencei", "-mabi=ilp32", "-nostdlib",
         "-static", "-fno-pic", "-no-pie", "-Wl,--build-id=none,--no-relax", "-T", linker,
         "-I", program.parent, program, "-o", elf], work)
    images = load_elf(elf, work)
    dis = work / "program.dis"
    dis.write_text(run(["riscv64-linux-gnu-objdump", "-d", elf], work))
    regs = ", ".join(f"{DUT}u_core.u_regfile.regs[{i}]" for i in range(32))
    (work / "wave.v").write_text(
        f'module wave; initial begin $dumpfile("wave.vcd"); $dumpvars(0,{TB}.dut); '
        f'$dumpvars(0,{regs}); end initial begin repeat(10000) @(posedge {DUT}clk); '
        '$fatal(1,"capture limit"); end endmodule')
    run([*cache_sim_command(core, work, "sim"), *(trap_ebreak(work, TB) if isa_replay else []), "-s", "wave", "wave.v"], work)
    log = run(["vvp", "sim", "+seed=1", *images], work)
    if "RISCV TEST PASS" not in log:
        raise ValueError(log)
    print(next(line for line in log.splitlines() if "RISCV TEST PASS" in line))
    trace = build_trace(work / "wave.vcd", parse_disasm(dis), parse_ops(core / "rtl/core/ops.vh"), DUT)
    trace["meta"].update(architecture="single-issue", rtl_revision=REVISION, name=program.name,
                         memory_config="split-cache-4k", stop_reason="tohost-pass", seed=1,
                         elf_sha256=hashlib.sha256(elf.read_bytes()).hexdigest())
    if isa_replay:
        trace["meta"]["isa_replay"] = catalog(elf, program)
    verify(trace)
    return trace


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("program", type=Path)
    parser.add_argument("--rtl", type=Path, required=True)
    parser.add_argument("-o", type=Path, required=True)
    parser.add_argument("--isa-replay", action="store_true", help="capture isa_* examples with architectural ebreak traps")
    args = parser.parse_args()
    with tempfile.TemporaryDirectory() as tmp:
        trace = capture(args.rtl.resolve(), args.program.resolve(), Path(tmp), isa_replay=args.isa_replay)
    args.o.write_bytes((json.dumps(trace, separators=(",", ":")) + "\n").encode())
    print(trace["cycles"], trace["summary"])
