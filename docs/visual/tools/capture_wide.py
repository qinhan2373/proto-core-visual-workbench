"""Capture a cache-enabled wide core with its upstream RVFI observation adapter."""

import argparse
from pathlib import Path
import json
import hashlib

from capture_multi import TB, VISUAL, program_image, run
from isa_replay_capture import catalog
from single_events import parse_disasm

REVISIONS = {
    2: "fb56a68751a16e2af8a2f24165120b0257da7829",
    4: "efecd37c746a698bfa522220cff95633c44b7fda",
}
ARCH = {2: "dual-issue", 4: "quad-issue"}


def simulate(rtl, work, program, lanes):
    import fcntl  # Linux EDA host; offline validation also runs on Windows.

    work.mkdir(parents=True, exist_ok=True)
    source = rtl / "rtl"
    tb = rtl / ("tb/program" if lanes == 2 else "tb") / (TB + ".v")
    # Instrument only a copy of the bench. Verilator accepts the pinned RTL's
    # declaration order, including its formal observation ports.
    src = tb.read_text()
    if lanes == 4:
        src = src.replace(".SIM_HALT          (1),", ".EBREAK_HALT (0), .SIM_HALT (1),")
        if ".EBREAK_HALT (0)" not in src:
            raise ValueError("Missing testbench EBREAK_HALT override")
    src = src.replace("endmodule", 'initial begin $dumpfile("wave.vcd"); $dumpvars; end\nendmodule')
    # Share the compiled simulator across the three unchanged program images.
    build = work.parent / (ARCH[lanes] + "-sim-" + run(["git", "rev-parse", "HEAD"], rtl).strip())
    build.mkdir(exist_ok=True)
    with (build / "compile.lock").open("w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        bench = build / (TB + ".v")
        exe = build / "obj_dir" / ("V" + TB)
        fingerprint = hashlib.sha256((src + run(["verilator", "--version"], work)).encode()).hexdigest()
        stamp = build / "bench.sha256"
        if not exe.exists() or not stamp.exists() or stamp.read_text() != fingerprint:
            bench.write_text(src)
            cmd = [
                "verilator",
                "--binary",
                "--timing",
                "--trace",
                "--trace-max-array",
                "32",
                "--trace-max-width",
                "1024",
                "-j",
                "4",
                "-Wno-fatal",
                "--top-module",
                TB,
                "-DRISCV_FORMAL",
                "-DICACHE_KB=4",
                "-DDCACHE_KB=4",
                "-DLINE_BYTES=32",
                "-I" + str(rtl / "tb"),
                "-I" + str(source / "core"),
            ]
            run([*cmd, *sorted(source.rglob("*.v")), bench], build)
            stamp.write_text(fingerprint)
    images = program_image(program, work)
    log = run([exe, "+seed=1", *images], work)
    (work / "sim.log").write_text(log)
    if "RISCV TEST PASS" not in log or "RISCV TEST FAIL" in log:
        raise ValueError(log[-1500:])
    print(next(line for line in log.splitlines() if "RISCV TEST PASS" in line))


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--rtl", required=True, type=Path)
    p.add_argument("--work", required=True, type=Path)
    p.add_argument("--program", required=True, type=Path)
    p.add_argument("--output", type=Path)
    p.add_argument("--reuse-wave", action="store_true")
    args = p.parse_args()
    rtl, work, program = (path.resolve() for path in (args.rtl, args.work, args.program))
    revision = run(["git", "rev-parse", "HEAD"], rtl).strip()
    lanes = next(lanes for lanes, sha in REVISIONS.items() if sha == revision)
    if run(["git", "status", "--porcelain", "--", "rtl", "tb"], rtl).strip():
        raise ValueError("Modified RTL/testbench")
    stamp = work / "capture.json"

    def fingerprint():
        return {
            name: hashlib.sha256(path.read_bytes()).hexdigest()
            for name, path in [
                ("elf", work / "program.elf"),
                ("wave", work / "wave.vcd"),
                ("program", program),
                ("linker", VISUAL / "programs/multi-cycle.ld"),
            ]
        } | {"revision": revision}

    if not args.reuse_wave:
        simulate(rtl, work, program, lanes)
        stamp.write_text(json.dumps(fingerprint()))
    elif json.loads(stamp.read_text()) != fingerprint():
        raise ValueError("Wave, ELF, assembly or RTL revision differs from capture")

    if args.output:
        from wide_events import build

        elf = work / "program.elf"
        dis = work / "program.dis"
        dis.write_text(run(["riscv64-linux-gnu-objdump", "-d", elf], work))
        examples = catalog(elf, program) if program.stem == "rv32im-isa-replay" else None
        trace = build(work / "wave.vcd", lanes, parse_disasm(dis), examples)
        trace["meta"].update(
            vcd_sha256=fingerprint()["wave"],
            simulator=run(["verilator", "--version"], work).strip(),
            architecture=ARCH[lanes],
            rtl_revision=revision,
            name=program.name,
            elf_sha256=hashlib.sha256(elf.read_bytes()).hexdigest(),
            source_sha256=hashlib.sha256(program.read_bytes()).hexdigest(),
            seed=1,
            stop_reason="tohost-pass",
            memory_config="split-cache-4k",
        )
        args.output.write_text(json.dumps(trace, separators=(",", ":")) + "\n")
        print(trace["cycles"], trace["summary"])


if __name__ == "__main__":
    main()
