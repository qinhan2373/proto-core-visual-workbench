#!/usr/bin/env python3
"""Build one pinned model per architecture, run all five programs and verify a replay.

Set CROSS and PATH as for capture_wide_datapath.py. Pass --soc-repo,
--core-repo, --kit (Verilator share directory) and a private --output.
"""
import argparse
import json
import os
from pathlib import Path
import tempfile

import capture_core_companion as capture
import capture_replay as replay
import capture_single_programs as programs
import capture_wide_datapath as wide
from capture_datapath import BASE, require
from export_core_companion import compact_json
from single_events import parse_disasm

DATA = capture.DATA / "proto-soc"
# Select the same six events as the Single lessons, independent of their timing.
LESSONS = {
    "uart-hello": (0, 1, 2, 4, 6, 7),
    "gpio-led-irq": (0, 1, 2, 6, 7, 10),
    "bus-fault-trap": (0, 1, 3, 4, 7, 8),
    "spi-i2c": (0, 2, 5, 8, 10, 13),
    "dma-tcm": (0, 3, 4, 8, 10, 12),
}


def probe(source, target, soc, core):
    wide.make_probe(source, target, soc, core)
    lanes, fire = soc["core.dispatch_fire"]
    require(lanes in (2, 4) and soc["core.inst_bits"][0] == 32 * lanes, "Unexpected dispatch width")
    words = wide.words({"inst": soc["core.inst_bits"]})
    wait = " ||\n             ".join(
        f"(({fire} & {1 << i}) && uint32_t({word}) == 0x00098063u)"
        for i, word in enumerate(words))
    loopback = """if (!strcmp(test, "spi-i2c") || !strcmp(test, "dma-tcm"))
            top->spi_miso = top->spi_mosi;"""
    programs.stimulate(target, loopback, f"({wait})")


def setup(work, model, arch):
    ref = json.loads((DATA / f"traces/core-datapath-{arch}.json").read_text())
    lanes = {"dual": 2, "quad": 4}[arch]
    params = wide.model_parameters(work, model, ref, lanes * 32)
    require(params == ref["parameters"] and ref["core"] == wide.REVISIONS[lanes]
            and ref["soc"] == replay.SOC, "Unexpected wide baseline")
    descriptors = json.loads((capture.DATA / f"{arch}-issue/datapath-trace.json").read_text())["signals"]
    soc, core = wide.streams(model, descriptors, programs.boundary_fields("peripherals"))
    provenance = dict(bootRomSha256=capture.sha(work / "soc" / params["BOOTROM_INIT"]),
                      modelArchiveSha256=capture.sha(model / "Vprotosoc__ALL.a"))
    return ref, descriptors, soc, core, provenance


def export(scene, destination, setup_data, digest):
    ref, descriptors, soc, core, provenance = setup_data
    name = scene.name
    arch = ref["meta"]["coreArch"]
    ident = f"{name}-{arch}"
    single = json.loads((DATA / f"traces/{name}.json").read_text())
    elf = scene / (name + ".elf")
    image = scene / (name + ".bin")
    src = scene / (name + ".S")
    require(single["elf"] == {elf.name: capture.sha(elf)} and
            single["image_sha256"] == capture.sha(image) and single["source_sha256"] == capture.sha(src),
            "Firmware differs from Single")
    s = wide.read_rows(scene / "soc.raw", soc)
    c = wide.read_rows(scene / "core.raw", core)
    count = len(s["t"])
    log = scene / "run.log"
    require(s["t"] == list(range(count)) and len(c[wide.CORE + "inst_valid"]) == count
            and f"cycles={count} stable=3 halted=0" in log.read_text(), "Unexpected stop or gap")
    rows = [dict(zip(s, row)) for row in zip(*s.values(), strict=True)]
    events = programs.events(name, rows)
    marks = events.pop("bookmarks")
    require([m[1:] for m in marks] == [m[1:] for m in single["bookmarks"]], "Changed event order")
    disassembly = scene / "disassembly.txt"
    capture.bounded([replay.CROSS + "objdump", "-d", "-M", "no-aliases", elf], scene, disassembly, 10)
    asm = {f"{int(pc, 16):08x}": text for pc, text in parse_disasm(disassembly).items()}
    dw = ref["parameters"]["CORE_AXI_DW"]
    meta = dict(coreArch=arch, coreAxiDw=dw, downsizerActive=True, totalCycles=count,
                provenance=dict(provenance, simulatorSha256=digest), **events)
    verilator = replay.output("verilator", "--version")
    companion = wide.wide_core(c, core, descriptors, dw // 32, asm,
        dict(meta, socScene=ident, sampling="settled pre-rising-edge Verilator, two-state simulation",
             hierarchy=dict(top="protosoc.u_top"), simulator=verilator, architecture=f"{arch}-issue",
             rtl_revision=ref["core"], socRevision=replay.SOC, name=src.name,
             elf_sha256=capture.sha(elf), source_sha256=capture.sha(src), seed=1,
             stop_reason="sram-pass-stable", memory_config="split-cache-4k",
             sampleSha256=capture.sha(scene / "core.raw")))
    code = image.read_bytes()
    for row in companion["instructions"]:
        if row["dispatch"] is None:
            continue
        pc = int(row["pc"], 16)
        # The linker puts .itcm at offset 0x1000 in the SRAM load image.
        offset = pc - 0x80000000 + 0x1000 if pc >= 0x80000000 else pc - BASE
        require(row["asm"] and int(row["inst"], 16).to_bytes(4, "little") == code[offset:offset+4],
                f"Instruction mismatch at {pc:08x}")
    meta.update(dynamicDispatches=companion["meta"]["dynamicDispatches"],
                sampleSha256=capture.sha(scene / "soc.raw"), derivedFields=ref["meta"]["derivedFields"],
                boundaryWidths={k: width for k, (width, _) in soc.items()})
    trace = {k: single[k] for k in ("schema", "boot", "sample", "source", "elf", "source_sha256",
                                    "stimulus_sha256", "image_sha256")}
    trace.update(id=ident, soc=replay.SOC, core=ref["core"], parameters=ref["parameters"],
                 flags=ref["flags"], verilator=verilator, result="PASS", meta=meta,
                 compiler=replay.output(replay.CROSS + "gcc", "--version").splitlines()[0],
                 log_sha256=capture.sha(log), simulator_sha256=digest, raw_sha256=meta["sampleSha256"],
                 cycles=count, start_cycle=0, end_cycle=count-1, windows=[[0, count-1]],
                 bookmarks=[marks[i] for i in LESSONS[name]], eventBookmarks=marks,
                 frames=wide.wide_frames(s, soc, companion), **events)
    for folder, obj in (("traces", trace), ("core-traces", companion)):
        path = destination / folder / (ident + ".json")
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(compact_json(obj) + "\n", encoding="utf-8")
    print(ident, count, meta["dynamicDispatches"], flush=True)


def run_group(work, model, arch, kit, destination):
    setup_data = setup(work, model, arch)
    run = work / arch
    run.mkdir()
    _, _, soc, core, _ = setup_data
    wide.compile_probe(work, model, kit, run, soc, core, probe=probe)
    binary = run / "Vsoc"
    digest = capture.sha(binary)
    for name in LESSONS:
        programs.simulate(binary, digest, run / name, wide=True)
        export(run / name, destination, setup_data, digest)
    repeat = run / "repeat"
    repeat.mkdir()
    name = "dma-tcm"
    programs.simulate(binary, digest, repeat / name, wide=True)
    export(repeat / name, repeat, setup_data, digest)
    for key in (name + ".elf", name + ".bin", "soc.raw", "core.raw"):
        require((run / name / key).read_bytes() == (repeat / name / key).read_bytes(), key)
    for folder in ("traces", "core-traces"):
        path = Path(folder) / f"{name}-{arch}.json"
        require((destination / path).read_bytes() == (repeat / path).read_bytes(), str(path))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for key in ("soc-repo", "core-repo", "kit", "output"):
        parser.add_argument("--" + key, type=lambda p: Path(p).resolve(), required=True)
    parser.add_argument("--arch", choices=("dual", "quad"))
    args = parser.parse_args()
    os.umask(0o077)
    require(not args.output.is_relative_to(capture.VISUAL), "Use a private output directory")
    for arch in ([args.arch] if args.arch else ("dual", "quad")):
        with tempfile.TemporaryDirectory(prefix="vis-soc-programs-") as d:
            work = Path(d)
            model = wide.build_model(work, args.soc_repo, args.core_repo, arch, jobs=1)
            run_group(work, model, arch, args.kit, args.output)


if __name__ == "__main__":
    main()
