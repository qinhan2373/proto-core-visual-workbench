"""Reproducible hierarchical post-synthesis STA for the pinned Proto-SoC.

Run with Python 3.10+, Icarus, Yosys/ABC and OpenSTA on PATH. See README.md.
The 100 MHz stress test changes SDC only, never the netlist or peripheral timers.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
import single_cache_macros as cache
import tool_process

TOOL_TIMEOUTS = {"iverilog": 180, "vvp": 180, "yosys": 900, "sta": 300,
                 "verilator": 1200, "observe-vl/Vobserve": 180}

SOC_REV = "1b76001fa6293f4de9ac0cd3bb10e0ae4dc4e678"
MAIN_RAM = "ics55_ecos_sram_2048x64_m8"
MACROS = (*cache.MACROS, MAIN_RAM)
CORNERS = {"ss": "ss_rcworst_1p08_125", "tt": "typ_tt_1p2_25", "ff": "ff_rcbest_1p32_m40"}
TOP = "protosoc"
IPS = ["axi_xbar", "axi_downsizer", "axi2apb", "tcm_slave", "rst_sync", "clint_axi", "plic_axi",
       "apb_uart16550", "apb_dma", "apb_gpio", "apb_spi", "apb_i2c", "apb_sysctrl",
       "axi_ram_sp", "axi_nor", "axi_sdram"]
PARAMS = {
    TOP: dict(CORE_AXI_DW=32, ICACHE_KB=4, DCACHE_KB=4, ICACHE_WAYS=2, DCACHE_WAYS=2,
              ICACHE_LINE_BYTES=32, DCACHE_LINE_BYTES=32, ITCM_AW=4, DTCM_AW=4,
              SRAM_AW=14, SRAM_SP=1, WSRAM_AW=0, SDRAM_CTRL=1, EXTERNAL_SDRAM=0,
              SDRAM_DQ=16, FPGA=0, BOOTROM_AW=6, BOOTROM_INIT="none", CLK_HZ=40000000),
    # Match the eight real windows. The default standalone zero mask would prune decoding.
    "axi_xbar": dict(N_S=8, ID_W=4,
                     BASE="256'h20000000_80000000_a0000000_30000000_10000000_0f000000_0c000000_02000000",
                     MASK="256'hffff0000_ffe00000_fc000000_ff000000_ffff0000_fffe0000_ffc00000_ffff0000"),
    "axi2apb": dict(PRESENT=0xc01f),
    "axi_downsizer": dict(S_DATA_WIDTH=64, ID_W=4),
    "apb_sysctrl": dict(ITCM_BYTES=64, DTCM_BYTES=64, SRAM_BYTES=16384, ROM_BYTES=2**24,
                       BOOTROM_BYTES=64, SDRAM_BYTES=2**26, DCACHE_LINE=32, ICACHE_LINE=32),
    "axi_sdram": dict(DQ_W=16, RD_FIRST=1, CLK_HZ=40000000, CAS=2),
    "axi_ram_sp": dict(ADDR_W=14, ID_W=5),
}


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def save(path, obj):
    path.write_text(json.dumps(obj, ensure_ascii=False, separators=(",", ":")) + "\n")


def run(cmd, folder, log, **env):
    with (folder / log).open("w") as out:
        tool_process.run(cmd, timeout=TOOL_TIMEOUTS[cmd[0]], cwd=folder, stdout=out, stderr=subprocess.STDOUT,
                       env={**os.environ, **env}, check=True)
    if re.search(r"^Error:", (folder / log).read_text(), re.M):
        raise RuntimeError(str(folder / log))


def git(root, *args):
    return tool_process.check_output(["git", "-C", root, *args], timeout=30, text=True).strip()


def verify_sources(a):
    for root, rev in ((a.soc, SOC_REV), (a.core, cache.REVISION)):
        if git(root, "rev-parse", "HEAD") != rev or git(root, "status", "--porcelain", "--", "rtl", "tb"):
            raise ValueError(f"Expected clean locked RTL and testbenches: {root}")


def macro_files(a, name):
    base = a.macros / name
    return dict(stub=base / "verilog" / (name + "_stub.v"), model=base / "verilog" / (name + ".v"),
                **{c: base / "lib" / f"{name}_{suf}.lib" for c, suf in cache.CORNERS.items()})


def libraries(a, design, corner):
    std = a.pdk / "IP/STD_cell/ics55_LLSC_H7C_V1p10C100/ics55_LLSC_H7CL/liberty"
    names = MACROS if design == TOP else (MAIN_RAM,) if design == "axi_ram_sp" else ()
    return [std / f"ics55_LLSC_H7CL_{CORNERS[corner]}_nldm.lib",
            *(macro_files(a, n)[corner] for n in names)]


def verify_ram(a):
    folder = a.build / "equivalence"
    folder.mkdir(parents=True, exist_ok=True)
    tb = a.soc / "tb/axi_ram_sp_vtb.v"
    rtl = a.soc / "rtl/mem/axi_ram_sp.v"
    # Icarus schedules both masters' calls in the same time slot. Prevent
    # shared task arguments. Do not edit the DUT, scoreboard, RNG or checks.
    test, count = re.subn(r"\btask pick\(", "task automatic pick(", tb.read_text())
    assert count == 1
    # Include handshake-qualified responses in the cycle-by-cycle comparison.
    monitor = '''    always @(posedge clk) if (!rst)
        $display("AXI %b %b %b %b %b %h %h %h %h %b",
            awready, wready, arready, rvalid, bvalid, rvalid ? rdata : 32'd0,
            rvalid ? rid : 5'd0, bvalid ? bid : 5'd0, {bresp, rresp}, rvalid && rlast);
'''
    adapted = folder / tb.name
    adapted.write_text(test.replace("endmodule", monitor + "endmodule"))
    results = {}
    for target in ("reference", "macro"):
        model = macro_files(a, MAIN_RAM)["model"]
        flags = [] if target == "reference" else ["-DPROTOSOC_SRAM_ICS55", HERE / "soc_sram_shim.v", model]
        run(["iverilog", "-g2012", "-s", "axi_ram_sp_vtb", "-o", target+".vvp",
             rtl, *flags, adapted], folder, target+".compile")
        run(["vvp", target+".vvp"], folder, target+".log")
        lines = (folder / (target+".log")).read_text().splitlines()
        if "PASS" not in lines or any(line.startswith("FAIL") for line in lines):
            raise ValueError(f"axi_ram_sp_vtb failed: {target}")
        samples = [line for line in lines if line.startswith("AXI ")]
        coverage = next(line for line in lines if line.startswith("coverage:"))
        if target == "reference":
            reference = samples
        elif not samples or samples != reference:
            raise ValueError("Mismatch between RTL and SRAM model")
        results[target] = dict(cycles=len(samples), coverage=coverage,
                               samples_sha256=hashlib.sha256("\n".join(samples).encode()).hexdigest(),
                               log_sha256=sha(folder / (target+".log")),
                               diagnostics=[l for l in lines if "Error_Message:" in l])
    save(folder / "result.json", dict(**results, adapted_tb_sha256=sha(adapted), original_tb_sha256=sha(tb)))
    print(coverage, len(reference), "cycle comparisons PASS", flush=True)
    cache.verify(a.core, a.macros, folder, "iverilog", "vvp")
    from crosscheck import verify
    verify(a)


def sources(a, design):
    if design == TOP:
        files = sorted((a.soc / "rtl").rglob("*.v")) + sorted((a.core / "rtl").rglob("*.v"))
        # The unused DPI-only flash model is never instantiated by protosoc.
        files = [p for p in files if p.name != "axi_rom.v"]
        return files + [cache.SHIM, HERE / "soc_sram_shim.v"]
    files = [next((a.soc / "rtl").rglob(design+".v"))]
    if design == "axi_nor":
        files.append(a.soc / "rtl/mem/nor_spi.v")
    if design == "axi_ram_sp":
        files.append(HERE / "soc_sram_shim.v")
    return files


def synth(a, design):
    folder = a.build / design
    folder.mkdir(parents=True, exist_ok=True)
    libs = libraries(a, design, "ss")
    commands = [f'read_liberty -lib -ignore_miss_func "{libs[0]}"']
    for lib in libs[1:]:
        stub = macro_files(a, lib.parent.parent.name)["stub"]
        commands += [f'read_verilog -lib "{stub}"', f'read_liberty -lib -overwrite "{lib}"']
    files = " ".join(f'"{p}"' for p in sources(a, design))
    # Use the pinned BOOTROM_INIT string default, checked at export.
    params = " ".join(f"-chparam {k} {v}" for k, v in PARAMS.get(design, {}).items()
                      if k != "BOOTROM_INIT")
    commands += [f"read_verilog -sv -defer -DPROTOSOC_SRAM_ICS55 -DPROTOSOC_PLAIN_CORE -I{a.core}/rtl/core {files}",
                 f"hierarchy -check -top {design} {params}", f"synth -top {design}",
                 f'dfflibmap -liberty "{libs[0]}"', f'abc -liberty "{libs[0]}" -constr abc.constr -D 25000',
                 "clean", "hilomap -hicell TIEHIH7L Z -locell TIELOH7L Z", "rename -enumerate",
                 "check -assert", "write_verilog -noattr -noexpr -nodec -nohex mapped.v", "write_json mapped.json"]
    if design == TOP:
        # Keep the origin of private memory-read address FFs before enumeration.
        where = commands.index("rename -enumerate")
        commands[where:where] = [f'setattr -set read_array "{name}" w:*{name}$rdreg*$q'
                                 for name in ("regs", "buf_r", "rq")]
    (folder / "abc.constr").write_text("set_driving_cell BUFX4H7L\nset_load 10.0\n")
    (folder / "map.ys").write_text("\n".join(commands)+"\n")
    run(["yosys", "-Q", "-q", "-l", "yosys.log", "map.ys"], folder, "synthesis.log")
    print(design, "mapped", flush=True)


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("stage", choices=["verify", "synth", "sta", "export", "all"])
    for key in ("soc", "core", "macros", "pdk", "build"):
        p.add_argument("--"+key, required=True, type=Path)
    p.add_argument("--out", type=Path, default=HERE.parents[1] / "data/proto-soc")
    p.add_argument("--jobs", type=int, default=2)
    p.add_argument("--only", choices=[TOP, *IPS])
    a = p.parse_args()
    for key in ("soc", "core", "macros", "pdk", "build", "out"):
        setattr(a, key, getattr(a, key).resolve())
    verify_sources(a)
    designs = [a.only] if a.only else [TOP, *IPS]
    if a.stage in ("verify", "all"):
        verify_ram(a)
    if a.stage in ("synth", "all"):
        tool_process.run_parallel(lambda d: synth(a, d), designs, max_workers=a.jobs)
    if a.stage in ("sta", "all"):
        from analyze import analyze
        tool_process.run_parallel(lambda d: analyze(a, d), designs, max_workers=a.jobs)
    if a.stage in ("export", "all"):
        from report import export
        export(a)


if __name__ == "__main__":
    main()
