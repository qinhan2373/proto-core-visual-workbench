"""Extract hierarchy-boundary arrival times from the original OpenSTA build.

Run after report.py with the build root as argument. Keep timing.json read-only.
The output stores the last pin index and cumulative time (fs) for each run of
pins in one hierarchy. Repeated queries reuse the SHA-256 of the native report.
"""
import hashlib
import json
from pathlib import Path
import sys

VIS = Path(__file__).resolve().parents[2]


def extract(build):
    timing = json.loads((VIS / "data/proto-soc/timing.json").read_text(encoding="utf8"))
    reports = {}
    for mask in ("max.*.json", "min.*.json"):
        for file in build.rglob(mask):
            reports[hashlib.sha256(file.read_bytes()).hexdigest()] = file
    result = {}
    for name, design in timing["designs"].items():
        for scene in design["scenarios"].values():
            for side in ("setup", "hold"):
                for path in scene[side].values():
                    digest = path["report_sha256"]
                    checks = json.loads(reports[digest].read_bytes())["checks"]
                    points = next(c["source_path"] for c in checks
                                  if abs(c["slack"] * 1e9 - path["slack_ns"]) < .006
                                  and [p["pin"].replace(r"\[", "[").replace(r"\]", "]")
                                       for p in c["source_path"]] == path["pins"])
                    # OpenSTA native JSON prints four significant digits.
                    assert abs(points[-1]["arrival"] * 1e9 - path["arrival_ns"]) < .006
                    spans, previous = [], None
                    for i, point in enumerate(points):
                        inst = point["instance"]
                        owner = (inst.partition("/")[0] if "/" in inst else "@top") if inst else "@port"
                        if name != "protosoc" and inst:
                            owner = name
                        if owner != previous:
                            spans.append(None)
                        spans[-1] = f'{i}:{round(point["arrival"] * 1e15)}'
                        previous = owner
                    assert result.setdefault(digest, spans) == spans
    return "".join("\t".join([key, *result[key]]) + "\n" for key in sorted(result))


if __name__ == "__main__":
    target = VIS / "reports/proto-soc-delay.tsv"
    target.parent.mkdir(exist_ok=True)
    target.write_text(extract(Path(sys.argv[1])), encoding="utf8", newline="\n")
