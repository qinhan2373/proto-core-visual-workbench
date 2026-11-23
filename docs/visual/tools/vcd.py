"""Minimal VCD reader tuned for Verilator output.

parse(path) -> Vcd with
  vars:    list of {"id", "path", "width", "code"}   (path without the TOP. prefix)
  changes: iterator over (time, code, value_string)   value is a bit string
           ('0'/'1'/'x'/'z' characters, msb first, no leading 'b')

sample_cycles(vcd, clock_path, ...) -> (posedge_times, snapshots) where
  snapshots[k][code] = value string of the signal as it stands just before the
  timestamp of posedge k+1, i.e. everything that settled after posedge k.
"""

import io


class Vcd:
    def __init__(self, path):
        self.path = path
        self.vars = []
        self.timescale = None
        self._body_offset = 0
        self._parse_header()

    def _parse_header(self):
        scope = []
        seen_codes = set()
        with open(self.path, "rb") as f:
            while True:
                line = f.readline()
                if not line:
                    raise ValueError("no $enddefinitions in %s" % self.path)
                text = line.decode("ascii", "replace").strip()
                if text.startswith("$timescale"):
                    self.timescale = text.split()[1] if len(text.split()) > 1 else None
                elif text.startswith("$scope"):
                    scope.append(text.split()[2])
                elif text.startswith("$upscope"):
                    scope.pop()
                elif text.startswith("$var"):
                    parts = text.split()
                    # $var wire 32 b$ reset_vector [31:0] $end
                    width = int(parts[2])
                    code = parts[3]
                    name = parts[4]
                    path = ".".join(scope[1:] + [name]) if scope and scope[0] == "TOP" \
                        else ".".join(scope + [name])
                    self.vars.append({"path": path, "width": width, "code": code,
                                      "kind": parts[1]})
                    seen_codes.add(code)
                elif text.startswith("$enddefinitions"):
                    self._body_offset = f.tell()
                    break

    def changes(self):
        """Yield (time, code, value) in file order."""
        with open(self.path, "rb") as f:
            f.seek(self._body_offset)
            time = 0
            for raw in f:
                line = raw.rstrip(b"\n")
                if not line:
                    continue
                c = line[:1]
                if c == b"#":
                    time = int(line[1:])
                    yield (time, None, None)
                elif c == b"b" or c == b"B":
                    value, code = line[1:].split(b" ", 1)
                    yield (time, code.decode("ascii"), value.decode("ascii"))
                elif c in b"01xXzZ":
                    yield (time, line[1:].decode("ascii"), line[:1].decode("ascii").lower())
                elif c == b"$":
                    continue  # $dumpvars / $end markers
                # r (real) values are not produced by this design


def sample_cycles(vcd, clock_path, *, after_edge=False):
    """Sample every signal once per clock cycle.

    Cycle k is defined as the state settled after posedge k.  We take the
    snapshot of all values as they stand *immediately before* the timestamp
    that carries posedge k+1 (the final cycle is sampled at end of file).

    A VCD timestamp lists its changes in arbitrary order, so the changes of a
    timestamp are buffered and only applied once the next timestamp (or EOF)
    proves the list complete; the snapshot is taken before applying a
    timestamp that contains a rising clock edge. With after_edge=True, sample
    after applying the entire rising-edge timestamp (VPI read-only phase).
    """
    code_of = {v["path"]: v["code"] for v in vcd.vars}
    clk = code_of.get(clock_path)
    if clk is None:
        raise KeyError("clock %s not in VCD" % clock_path)
    width_of = {v["code"]: v["width"] for v in vcd.vars}
    current = {v["code"]: "x" * v["width"] for v in vcd.vars}
    snapshots = []
    posedge_times = []
    clk_val = "x"

    def normalise(code, value):
        w = width_of[code]
        if len(value) < w:
            fill = "0" if value[0] in "01" else value[0]
            value = fill * (w - len(value)) + value
        return value

    def apply(time, buffered):
        nonlocal clk_val
        rising = False
        for code, value in buffered:
            if code == clk and clk_val != "1" and value == "1":
                rising = True
        if rising:
            if posedge_times and not after_edge:
                snapshots.append(dict(current))
            posedge_times.append(time)
        for code, value in buffered:
            current[code] = normalise(code, value)
            if code == clk:
                clk_val = value
        if rising and after_edge:
            snapshots.append(dict(current))

    buffered = []
    buffered_time = 0
    for time, code, value in vcd.changes():
        if code is None:
            if buffered:
                apply(buffered_time, buffered)
                buffered = []
            buffered_time = time
            continue
        buffered.append((code, value))
    if buffered:
        apply(buffered_time, buffered)
    if posedge_times and not after_edge:
        snapshots.append(dict(current))
    return posedge_times, snapshots


def bits_to_hex(bits):
    """'0101' -> '5'; any x/z inside a nibble makes that nibble 'x'."""
    if all(c in "01" for c in bits):
        return "%x" % int(bits, 2)
    pad = (-len(bits)) % 4
    bits = "0" * pad + bits
    out = []
    for i in range(0, len(bits), 4):
        nib = bits[i:i + 4]
        out.append("%x" % int(nib, 2) if all(c in "01" for c in nib) else "x")
    return "".join(out)


def bits_to_int(bits):
    return int(bits, 2) if all(c in "01" for c in bits) else None
