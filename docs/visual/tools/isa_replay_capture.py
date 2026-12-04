"""Catalog PCs come from the exact ELF used to initialize the simulation."""
import hashlib
import re
import subprocess


def trap_ebreak(work, tb):
    # Use the RTL's architectural breakpoint behavior for this program alone.
    override = work / "replay_config.v"
    override.write_text(f"module replay_config; defparam {tb}.dut.EBREAK_HALT = 0; endmodule\n")
    return ["-s", "replay_config", override]


def catalog(elf, program):
    nm = subprocess.check_output(["riscv64-linux-gnu-nm", "-n", elf], text=True)
    disasm = subprocess.check_output(["riscv64-linux-gnu-objdump", "-d", elf], text=True)
    words = dict(re.findall(r"^\s*([0-9a-f]+):\s+([0-9a-f]{8})\b", disasm, re.M))
    examples = []
    for pc, symbol in re.findall(r"^([0-9a-f]+) [tT] isa_(\w+)$", nm, re.M):
        examples.append({"mnemonic": symbol.replace("_", "."), "pc": pc, "word": words[pc]})
    if not examples or len({e["mnemonic"] for e in examples}) != len(examples):
        raise ValueError("Expected unique isa_* labels in the captured program")
    return {"examples": examples, "EBREAK_HALT": 0,
            "elf_sha256": hashlib.sha256(elf.read_bytes()).hexdigest(),
            "source_sha256": hashlib.sha256(program.read_bytes()).hexdigest()}
