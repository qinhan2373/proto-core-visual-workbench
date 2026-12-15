"""Run a student program on the multi-cycle Proto-Core RTL and export a Web trace."""
from isa_replay_capture import catalog, trap_ebreak

import argparse
import json
import os
from pathlib import Path
import re
import shutil
import struct
import subprocess
import tempfile

import tool_process

from vcd import Vcd, sample_cycles

VISUAL = Path(__file__).resolve().parents[1]
DATA = VISUAL / 'data/multi-cycle'
TB = 'riscv_tests_ext_tb'
DUT = TB + '.dut.'
CODE_BASE, DATA_BASE, REGION_SIZE = 0x80000000, 0x80100000, 16384


def run(args, cwd):
    executable = Path(args[0]).name.lower()
    timeout = 180
    if executable in ("git", "git.exe"):
        timeout = 30
    elif executable in ("verilator", "verilator.exe"):
        if "--version" in args[1:]:
            timeout = 30
        elif "--binary" in args[1:]:
            timeout = 1200
    result = tool_process.run(args, timeout=timeout, cwd=cwd, stdout=subprocess.PIPE,
                            stderr=subprocess.STDOUT, text=True)
    if result.returncode:
        raise ValueError(f'{Path(args[0]).name}: {result.stdout.strip()}')
    return result.stdout


def cache_sim_command(core, work, output):
    rtl = core / 'rtl'
    cmd = ['iverilog', '-g2012', '-DICACHE_KB=4', '-DDCACHE_KB=4', '-DLINE_BYTES=32',
           '-s', TB, '-o', output]
    for directory in sorted(p for p in rtl.iterdir() if p.is_dir()):
        cmd.extend(['-I', directory])
    # Icarus needs the vector declared before its first continuous-assignment use.
    # Reorder only that declaration in a simulation copy of the pinned source.
    dcache = rtl / 'cache/dcache.v'
    source = dcache.read_text()
    declaration = '    wire [AXI_DATA_WIDTH-1:0] wb_data;'
    insert_at = '    wire wb_state ='
    if source.count(declaration) != 1 or source.count(insert_at) != 1:
        raise ValueError('Unexpected dcache declaration order in the pinned RTL')
    compat = work / 'dcache.v'
    compat.write_text(source.replace(declaration, '').replace(insert_at, declaration + '\n' + insert_at))
    return [*cmd, *(compat if p == dcache else p for p in sorted(rtl.rglob('*.v'))),
            core / 'tb/program' / (TB + '.v')]


def load_elf(elf, work):
    """Load ELF32 PT_LOAD segments by address, including zero-filled BSS."""
    raw = elf.read_bytes()
    if len(raw) < 52 or raw[:7] != b'\x7fELF\x01\x01\x01':
        raise ValueError('需要小端 RV32 裸机 ELF，或提供 .S 汇编源文件')
    kind, machine, _, entry, phoff, _, flags, _, stride, count = struct.unpack_from('<HHIIIIIHHH', raw, 16)
    if (kind, machine, entry) != (2, 243, CODE_BASE) or flags & 0xf:
        raise ValueError('程序须为 RV32IM 裸机可执行文件，软浮点 ABI，无压缩指令，入口 0x80000000')
    if stride < 32 or phoff + count * stride > len(raw):
        raise ValueError('ELF 程序头表不完整')
    memory = {}
    executable_entry = False
    for i in range(count):
        typ, offset, vaddr, addr, size, memsize, perms, _ = struct.unpack_from('<8I', raw, phoff + i * stride)
        if typ in (2, 3):
            raise ValueError('该 ELF 依赖动态加载器，请提供静态裸机程序')
        if typ != 1 or not memsize:
            continue
        if (vaddr != addr or size > memsize or offset + size > len(raw) or
                not any(base <= addr and addr + memsize <= base + REGION_SIZE for base in (CODE_BASE, DATA_BASE))):
            raise ValueError(f'不支持的 ELF 加载段 0x{addr:08x}，请使用多周期程序链接脚本')
        executable_entry |= bool(perms & 1 and addr <= entry and entry + 4 <= addr + size)
        for address, byte in enumerate(raw[offset:offset + size] + bytes(memsize - size), addr):
            if address in memory and memory[address] != byte:
                raise ValueError(f'ELF 加载段冲突 0x{address:08x}')
            memory[address] = byte
    if not executable_entry:
        raise ValueError('复位地址没有可执行的指令')
    args = []
    for name, base in [('itcm', CODE_BASE), ('dtcm', DATA_BASE)]:
        words = sorted({address & ~3 for address in memory if base <= address < base + REGION_SIZE})
        if words:
            with (work / f'{name}.hex').open('w') as out:
                previous = None
                for address in words:
                    if previous is None or address != previous + 4:
                        print(f'@{(address - base) // 4:x}', file=out)
                    print(''.join(f'{memory[i]:02x}' if i in memory else 'xx'
                                  for i in range(address + 3, address - 1, -1)), file=out)
                    previous = address
            args.append(f'+{name}={name}.hex')
    return args


def program_image(program, work):
    if program.suffix.lower() != '.s':
        return load_elf(program, work)
    compiler = next((cc for prefix in ('riscv64-unknown-elf', 'riscv32-unknown-elf', 'riscv32-none-elf', 'riscv64-linux-gnu')
                     if (cc := shutil.which(prefix + '-gcc'))), None)
    if not compiler:
        raise ValueError('从汇编构建需要 RISC-V GCC，也可以直接传入已链接的 ELF')
    elf = work / 'program.elf'
    run([compiler, '-march=rv32im_zicsr_zifencei', '-mabi=ilp32', '-nostdlib', '-static', '-fno-pic',
         '-no-pie', '-Wl,--build-id=none,--no-relax', '-T', VISUAL / 'programs/multi-cycle.ld',
         '-I', program.parent, program, '-o', elf], program.parent)
    return load_elf(elf, work)


def encode(bits):
    """UI hex, plus exact bits only when a mixed X/Z nibble loses precision."""
    if 'x' not in bits and 'z' not in bits:
        return [format(int(bits, 2), 'x')]
    digits = []
    mixed = False
    end = len(bits)
    while end:
        nibble = bits[max(0, end - 4):end]
        if nibble == 'x' * len(nibble) or nibble == 'z' * len(nibble):
            digits.append(nibble[0])
        elif 'x' in nibble or 'z' in nibble:
            digits.append('x')
            mixed = True
        else:
            digits.append(format(int(nibble, 2), 'x'))
        end = max(0, end - 4)
    value = ''.join(reversed(digits))
    return [value, bits] if mixed else [value]


def read_delta(work, signals):
    values = [[] for _ in signals]
    writes = []
    cycle = -1
    with (work / 'capture.delta').open() as stream:
        for line in stream:
            key, *fields = line.split()
            if key == '@':
                cycle += 1
                if cycle != int(fields[0]):
                    raise ValueError('VPI 周期编号不连续')
            elif key == 'W':
                tick, addr, bits = fields
                writes.append({'cycle': int(tick), 'addr': int(addr), 'data': encode(bits)[0]})
            else:
                col = values[int(key)]
                if col:
                    col[-1][0] = cycle - col[-1][0]
                elif cycle != 0:
                    raise ValueError(f'第 0 拍缺少信号 {signals[int(key)]["path"]}')
                col.append([cycle, *encode(fields[0])])
    for col in values:
        if not col or cycle < 0:
            raise ValueError('采集结束，但缺少 RTL 快照')
        col[-1][0] = cycle + 1 - col[-1][0]
    return cycle + 1, values, writes


def verify_wave(work, trace):
    wave = Vcd(work / 'reference.vcd')
    _, frames = sample_cycles(wave, DUT + 'clk', after_edge=True)
    paths = {v['path'].replace('\\', ''): v for v in wave.vars}
    if len(frames) != trace['cycles']:
        raise ValueError('VCD 和 VPI 的周期数不一致')
    for signal, runs in zip(trace['signals'], trace['values']):
        path = DUT + signal['path'][4:]
        var = paths.get(path)
        if not var or var['width'] != signal['width']:
            raise ValueError('VCD 路径或位宽不符 ' + path)
        k = 0
        for length, *actual in runs:
            for _ in range(length):
                if actual != encode(frames[k][var['code']]):
                    raise ValueError(f'VPI 与 VCD 不符 T{k} {path}')
                k += 1
    # Check which writes actually occurred, including writes of an unchanged value.
    # Snapshot k in the legacy sampler precedes the edge that starts frame k+1.
    _, before = sample_cycles(wave, DUT + 'clk')
    rf = DUT + 'u_core.u_regfile.'
    expected = []
    for k, frame in enumerate(before[:-1], 1):
        addr = frame[paths[rf + 'rd_addr']['code']]
        if frame[paths[rf + 'rd_wen']['code']] == '1' and set(addr) <= {'0', '1'} and int(addr, 2):
            reg = int(addr, 2)
            bits = frame[paths[rf + 'rd_data']['code']]
            if frames[k][paths[f'{rf}regs[{reg}]']['code']] != bits:
                raise ValueError(f'VCD 写口与沿后寄存器不符 T{k} x{reg}')
            expected.append({'cycle': k, 'addr': reg, 'data': encode(bits)[0]})
    if expected != trace['gpr_writes']:
        raise ValueError('VPI 写回事件与 VCD 沿前写口不符')


def capture(program, core, limit, check_wave, work, *, stimulus=None, isa_replay=False):
    revision = json.loads((DATA / 'topology.json').read_text())['revision']
    if not core.is_dir() or run(['git', 'rev-parse', 'HEAD'], core).strip() != revision:
        raise ValueError(f'--rtl 需要 proto-core 的多周期检出 {revision}')
    tb = 'tb/program/' + TB + '.v'
    if run(['git', 'status', '--porcelain', '--untracked-files=all', '--', 'rtl/*.v', 'rtl/*.vh', tb], core):
        raise ValueError('RTL 或程序 testbench 有本地改动，无法标记为网页使用的 RTL 版本')
    images = program_image(program, work)
    # Reuse the pinned workbench signal names and widths. No example values are used.
    signals = json.loads((DATA / 'datapath-trace.json').read_text())['signals']
    (work / 'capture.list').write_text(f'{len(signals)} {limit}\n' + ''.join(
        f"{DUT}{s['path'][4:]} {s['width']}\n" for s in signals))
    run(['iverilog-vpi', VISUAL / 'harness/multi_capture.c'], work)
    cmd = cache_sim_command(core, work, 'sim')
    if isa_replay:
        cmd.extend(trap_ebreak(work, TB))
    if stimulus is not None:
        cmd.extend(['-s', stimulus.stem, stimulus])
    if check_wave:
        regs = ', '.join(f'{DUT}u_core.u_regfile.regs[{i}]' for i in range(32))
        (work / 'wave.v').write_text('module wave; initial begin $dumpfile("reference.vcd"); '
                                    f'$dumpvars(0,{TB}.dut); $dumpvars(0,{regs}); end endmodule')
        cmd.extend(['-s', 'wave', 'wave.v'])
    run(cmd, work)
    result = tool_process.run(['vvp', '-M.', '-mmulti_capture', 'sim', '+seed=1', *images], timeout=180, cwd=work,
                            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    log = result.stdout
    if 'VIS_CAPTURE_ERROR' in log:
        raise ValueError(log.strip())
    if 'RISCV TEST PASS' in log and result.returncode == 0:
        stop = 'tohost-pass'
    elif 'RISCV TEST FAIL tohost=' in log:
        stop = 'tohost-fail'
    elif 'core halted before tohost' in log:
        stop = 'halted'
    elif 'VIS_CAPTURE_LIMIT' in log and result.returncode == 0:
        stop = 'cycle-limit'
    else:
        raise ValueError(f'仿真异常结束\n{log.strip()}')
    if isa_replay and stop != "tohost-pass":
        raise ValueError(f"ISA replay self-check failed ({stop}): {log.strip()}")
    cycles, values, writes = read_delta(work, signals)
    meta = {'architecture': 'multi-cycle', 'rtl_revision': revision, 'name': program.name,
            'memory_config': 'split-cache-4k', 'simulator': 'Icarus VPI', 'sample_phase': 'posedge-readonly', 'stop_reason': stop}
    if stimulus is not None:
        meta['testbench_stimulus'] = stimulus.name
    if isa_replay:
        elf = work / "program.elf" if program.suffix.lower() == ".s" else program
        meta["isa_replay"] = catalog(elf, program)
    detail = re.search(r'RISCV TEST FAIL[^\n]*', log)
    if detail:
        meta['stop_detail'] = detail.group()
    trace = {'meta': meta, 'cycles': cycles, 'signals': signals, 'values': values, 'gpr_writes': writes}
    if check_wave:
        verify_wave(work, trace)
    return trace


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('program', type=Path, help='RV32IM .S/.s or a bare-metal ELF32')
    parser.add_argument('--rtl', type=Path, default=os.environ.get('RTL_ROOT'), required=not os.environ.get('RTL_ROOT'),
                        help='multi-cycle RTL checkout (default: RTL_ROOT)')
    parser.add_argument('-o', '--output', type=Path, help='default: <program>.trace.json beside the input')
    parser.add_argument('--max-cycles', type=int, default=2000, help='capture limit including reset (default 2000)')
    parser.add_argument('--verify-wave', action='store_true', help='compare every signal with a VCD from the same run')
    parser.add_argument("--isa-replay", action="store_true", help="capture isa_* examples with architectural ebreak traps")
    args = parser.parse_args()
    if not 1 <= args.max_cycles <= 100000:
        parser.error('--max-cycles 须在 1 到 100000 之间')
    output = args.output or args.program.with_suffix('.trace.json')
    if output.resolve() == args.program.resolve():
        parser.error('输出路径和程序输入路径相同')
    try:
        with tempfile.TemporaryDirectory() as tmp:
            trace = capture(args.program.resolve(), args.rtl.resolve(), args.max_cycles, args.verify_wave, Path(tmp), isa_replay=args.isa_replay)
        output.parent.mkdir(parents=True, exist_ok=True)
        out = tempfile.NamedTemporaryFile('w', dir=output.parent, delete=False)
        try:
            with out:
                json.dump(trace, out, separators=(',', ':'), ensure_ascii=False)
                out.write('\n')
            os.replace(out.name, output)
        finally:
            Path(out.name).unlink(missing_ok=True)
    except (OSError, ValueError) as exc:
        parser.exit(1, f'采集失败 · {exc}\n')
    status = trace['meta']['stop_reason']
    print(f"{output} · {trace['cycles']} cycles · {len(trace['signals'])} signals · {status}")
    if args.verify_wave:
        print('VPI / VCD 全部信号逐拍一致')


if __name__ == '__main__':
    main()
