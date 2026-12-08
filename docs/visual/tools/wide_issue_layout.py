"""Horizontal IF/ID/EX floorplan. Coordinates refer to visible catalog bodies."""


def floorplan(lanes, nodes, bindings):
    boxes, regions, routes, links = {}, [], {}, {}

    def box(key, x, y, w, h, **extra):
        boxes[key] = dict(x=x, y=y, w=w, h=h, **extra)

    def region(group, label, x, y, w, h, fill, **text):
        regions.append(dict(group=group, label=label, x=x, y=y, w=w, h=h, fill=fill, **text))

    alus = [f"alu{i}" for i in range(lanes)]
    units = ["bru", "csr", *alus, "mlu", "dvu", "lsu"]
    ex_left, ex_width = 820, 150
    lane_width, lane_height, lane_gap = (114, 52, 10) if lanes == 2 else (104, 46, 8)
    lane_top = 294
    lane_bottom = lane_top + lanes * lane_height + (lanes - 1) * lane_gap
    pos = {"bru": 124, "csr": 194}
    pos.update({u: lane_top + i * (lane_height + lane_gap) for i, u in enumerate(alus)})
    # Reserve a header and footer inside the integer bank, then a 20-unit gap to the next group.
    pos.update({u: lane_bottom + 28 + i * 70 for i, u in enumerate(("mlu", "dvu", "lsu"))})
    for unit in units:
        w, h = (lane_width, lane_height) if unit in alus else (ex_width, 54)
        box(unit, ex_left + (ex_width - w) // 2, pos[unit], w, h)
    center = (lane_top + lane_bottom) // 2
    rf = pos["dvu"] - 21
    last = pos["lsu"] + 54
    mem = last + 126

    region("fetch", "IF  /  Fetch", 24, 18, 272, last - 212, "#edf3f7", titleOffsetY=16)
    region("decode", "ID  /  Decode & issue", 312, 18, 324, last + 58, "#f6f3eb", titleOffsetY=16)
    region("execute", "EX  /  Execute & writeback", 652, 18, 632, last + 58, "#edf3f0", titleOffsetY=16)
    region(
        "lanes",
        f"Integer lanes ×{lanes}",
        ex_left,
        lane_top - 26,
        ex_width,
        lane_bottom - lane_top + 34,
        "#e1ebe6", titleOffsetY=18,
    )
    region("fault", "Exceptions", 24, last - 178, 272, 254, "#f3f0f4", titleX=145)
    region("memory", "Cache subsystem", 24, mem - 22, 1260, 246, "#eef2f5", titleX=75)
    box("ifu", 87, center - 47, 164, 94)
    box("redirect", 87, 146, 164, 78, outputSide="bottom")
    box("scoreboard", 402, 128, 152, 82)
    box("dispatch", 364, center - 50, 208, 100)
    box("regfile", 374, rf, 208, 96)
    box("fault_ctrl", 86, last - 108, 168, 74, orientation=0)
    irq_y = pos["csr"] + 12
    box("system", 1080, irq_y - 28, 148, 56, auxiliaryOnly=True)
    box("writeback", 1088, center - 52, 180, 104, outputSide="right")
    box("irouter", 85, mem + 52, 140, 48)
    box("icache", 330, mem + 44, 158, 64)
    box("dcache", 672, mem + 44, 158, 64)
    box("drouter", 854, mem + 52, 140, 48)
    box("arbiter", 858, mem + 150, 154, 54)
    box("axi", 1082, mem + 152, 160, 50)
    assert nodes.keys() == boxes.keys(), nodes.keys() ^ boxes.keys()

    def right(key):
        return boxes[key]["x"] + boxes[key]["w"]

    def cable(a, b, label, layer, path, *, secondary=False, **meta):
        forward = sorted(bindings.get((a, b), ()))
        reverse = sorted(bindings.get((b, a), ()))
        if not forward and not reverse:
            return
        key = a + "--" + b
        assert key not in links
        fields = forward + reverse
        path = [p for i, p in enumerate(path) if not i or p != path[i - 1]]
        assert all(x == xx or y == yy for (x, y), (xx, yy) in zip(path, path[1:])), key
        links[key] = {
            "from": a,
            "to": b,
            "label": label,
            "layer": layer,
            "secondary": secondary,
            "detail": f"{label} · {len(fields)} RTL port bindings",
            "signals": [f"{o} → {i}" for o, i in fields],
            "reverseFields": list(range(len(forward), len(fields))),
            "bidirectional": bool(forward and reverse),
            **meta,
        }
        if layer == "instruction":
            links[key]["secondaryContrast"] = False
        if len(fields) > 2 or meta.get("routeChannel") or meta.get("sinkChannel"):
            links[key]["preferPanel"] = True
        routes[key] = path

    cable(
        "ifu",
        "dispatch",
        f"Fetch group ×{lanes} / accept",
        "instruction",
        [(251, center), (364, center)],
    )
    cable("redirect", "ifu", "Redirect PC", "feedback", [(169, 224), (169, center - 47)])
    cable("bru", "redirect", "BRU redirect", "feedback",
          [(950, pos["bru"]), (950, 78), (195, 78), (195, 146)])
    # Exit above CSR to leave its right face clear for IRQ inputs and writeback.
    cable("csr", "redirect", "CSR redirect", "feedback",
          [(940, pos["csr"]), (940, 186), (1008, 186), (1008, 62), (141, 62), (141, 146)])
    cable(
        "system",
        "csr",
        "Interrupt inputs / halted",
        "control",
        [(1080, irq_y), (right("csr"), irq_y)],
        secondary=True,
    )
    cable(
        "dispatch", "scoreboard", "Check / mark / hazard", "control", [(445, center - 50), (445, 210)]
    )
    cable("dispatch", "regfile", "Register addresses", "operand", [(451, center + 50), (451, rf)])
    cable(
        "writeback",
        "scoreboard",
        "Clear busy mask",
        "feedback",
        [(1252, center - 52), (1252, 44), (522, 44), (522, 128)],
        secondary=True,
    )
    cable(
        "writeback",
        "regfile",
        f"Register write ×{lanes+2}",
        "writeback",
        [(1268, center), (1280, center), (1280, last + 60), (518, last + 60), (518, rf + 96)],
    )
    for u in units:
        b = boxes[u]
        top_pin = round(b["h"] * .26)
        command_y = b["y"] + top_pin
        operand_y = b["y"] + b["h"] - top_pin
        result_y = b["y"] + b["h"] // 2
        packed = dict(routeChannel="Issue commands", branchSignals=[])
        cable(
            "dispatch",
            u,
            u.upper() + " issue",
            "instruction",
            [(572, center - 10), (680, center - 10), (680, command_y), (b["x"], command_y)],
            **packed,
        )
        name = "Operands / late bypass" if lanes == 4 and u in ("mlu", "lsu") else "Operands"
        cable(
            "regfile",
            u,
            u.upper() + " " + name.lower(),
            "operand",
            [(582, rf + 44), (742, rf + 44), (742, operand_y), (b["x"], operand_y)],
            routeChannel="Operand lanes",
            branchSignals=[],
        )
        cable(
            u,
            "writeback",
            u.upper() + " result",
            "writeback",
            [(right(u), result_y), (1040, result_y), (1040, center), (1088, center)],
            sinkChannel="Execution results",
        )
    # The fault collector occupies its own lower-left region. All exception
    # producers use the same return corridor; detailed event fields stay inspectable.
    fy = last - 73
    fault_rail = last + 30
    # East-face pins, top to bottom: scoreboard, dispatch, shared exception return.
    fault_return = [(273, fault_rail), (273, fy + 18), (254, fy + 18)]
    for u in ("bru", "csr", "mlu", "dvu", "lsu"):
        y = pos[u] + 47
        cable(
            u,
            "fault_ctrl",
            u.upper() + " event / trap" if u == "csr" else u.upper() + " fault status",
            "control",
            [(right(u), y), (1020, y), (1020, fault_rail), *fault_return],
            sinkChannel="Exception events",
            secondary=u != "csr",
        )
    cable(
        "writeback", "fault_ctrl", "Writeback idle", "control",
        [(1148, center + 52), (1148, fault_rail), *fault_return],
        secondary=True, sinkChannel="Exception events",
    )
    cable("ifu", "fault_ctrl", "Fetch fault / PC", "control", [(119, center + 47), (119, last - 108)])
    cable(
        "dispatch",
        "fault_ctrl",
        "Issue exception / hold",
        "control",
        [(364, center + 28), (303, center + 28), (303, fy), (254, fy)],
        secondary=True,
    )
    cable(
        "scoreboard",
        "fault_ctrl",
        "Drain status",
        "control",
        [(402, 162), (286, 162), (286, fy - 20), (254, fy - 20)],
        secondary=True,
    )
    cable(
        "bru",
        "csr",
        "System instruction",
        "control",
        [(875, pos["bru"] + 54), (875, pos["csr"])],
        secondary=True,
    )
    cable(
        "dispatch",
        "writeback",
        "Retire accounting",
        "control",
        [
            (572, center - 32),
            (608, center - 32),
            (608, 110),
            (1068, 110),
            (1068, center - 70),
            (1118, center - 70),
            (1118, center - 52),
        ],
        secondary=True,
    )
    cable(
        "ifu",
        "irouter",
        "Instruction bus",
        "memory",
        [(87, center + 16), (48, center + 16), (48, mem + 76), (85, mem + 76)],
    )
    cable("lsu", "drouter", "Data bus", "memory", [(924, last), (924, mem + 52)])
    cable("irouter", "icache", "Fetch / refill", "memory", [(225, mem + 76), (330, mem + 76)])
    cable("drouter", "dcache", "Data / response", "memory", [(854, mem + 76), (830, mem + 76)])
    cable("icache", "arbiter", "I-cache AXI", "memory", [(410, mem + 108), (410, mem + 188), (858, mem + 188)])
    cable("dcache", "arbiter", "D-cache AXI", "memory", [(751, mem + 108), (751, mem + 162), (858, mem + 162)])
    cable("arbiter", "axi", "AXI master", "memory", [(1012, mem + 177), (1082, mem + 177)])
    cable(
        "dcache",
        "icache",
        "Cache maintenance",
        "control",
        [(672, mem + 76), (488, mem + 76)],
        secondary=True,
    )
    cable(
        "drouter",
        "writeback",
        "Load return qualification",
        "control",
        [(978, mem + 52), (978, last + 92), (1208, last + 92), (1208, center + 52)],
        secondary=True,
    )
    # Both maintenance inputs bind to the same iflush output. The common
    # geometry and audited driver let the renderer draw a real junction.
    flush_stem = [(552, center + 50), (552, center + 66), (596, center + 66), (596, mem + 16)]
    for key, col in [("icache", 392), ("dcache", 778)]:
        cable(
            "dispatch",
            key,
            ("I" if key == "icache" else "D") + "-cache maintenance",
            "control",
            [*flush_stem, (col, mem + 16), (col, mem + 44)],
            secondary=True,
        )
    if lanes == 4:
        cable(
            "bru",
            "ifu",
            "Predictor update",
            "feedback",
            # Descend outside the MUX before crossing to the IFU's left
            # corridor, clear of both redirect inputs on the MUX's top face.
            [(855, pos["bru"]), (855, 94), (270, 94), (270, 244),
             (52, 244), (52, center - 18), (87, center - 18)],
            secondary=True,
        )
        cable(
            "bru",
            "lsu",
            "Branch resolution",
            "control",
            [
                (right("bru"), pos["bru"] + 8),
                (1002, pos["bru"] + 8),
                (1002, pos["lsu"] + 9),
                (right("lsu"), pos["lsu"] + 9),
            ],
            secondary=True,
        )
        sb = boxes["scoreboard"]
        sb_y = sb["y"] + sb["h"] // 2
        for u in ("mlu", "lsu"):
            y = pos[u] + boxes[u]["h"] // 2
            cable(
                u,
                "scoreboard",
                u.upper() + " early clear",
                "feedback",
                [(boxes[u]["x"], y), (644, y), (644, sb_y), (right("scoreboard"), sb_y)],
                secondary=True, sinkChannel="Early clear",
            )
    audited = {frozenset(pair) for pair, fields in bindings.items() if fields}
    authored = {frozenset((e["from"], e["to"])) for e in links.values()}
    assert audited == authored, f"Unrouted RTL connections: {audited - authored}; extra routes: {authored - audited}"
    for key, route in routes.items():
        edge = links[key]
        for pin, owner in [(route[0], edge["from"]), (route[-1], edge["to"])]:
            x, y = pin
            b = boxes[owner]
            left, top = b["x"], b["y"]
            right, bottom = left + b["w"], top + b["h"]
            assert (x in (left, right) and top <= y <= bottom) or (
                y in (top, bottom) and left <= x <= right
            ), (key, owner, pin)
        for (x, y), (xx, yy) in zip(route, route[1:]):
            for owner, b in boxes.items():
                left, top = b["x"], b["y"]
                right, bottom = left + b["w"], top + b["h"]
                if x == xx and left < x < right:
                    assert max(min(y, yy), top) >= min(max(y, yy), bottom), (key, owner)
                if y == yy and top < y < bottom:
                    assert max(min(x, xx), left) >= min(max(x, xx), right), (key, owner)
    add_terminals(boxes, links)
    return dict(nodes=boxes, regions=regions, routes=routes), links


def add_terminals(boxes, links):
    """Index feedback pins inside real bidirectional bundles, separately from forward commands."""
    ports = {}
    for key, edge in links.items():
        a, b = edge["from"], edge["to"]
        for binding in edge["signals"]:
            src, dst = binding.split(" → ")
            source, sink = src.rsplit(".", 1)[1], dst.rsplit(".", 1)[1]
            code = None
            if ".u_dispatch." in dst:
                if sink in {"ex_kill", "lsu_block", "mdu_in_flight"}:
                    code = "IL"
                elif sink == "trap_pending":
                    code = "TH"
            if b == "fault_ctrl" and a in {"bru", "csr", "lsu"}:
                if (".u_fault_ctrl." in dst and not sink.endswith("_idle")) or source.startswith("trap_"):
                    code = "TR"
            if not code:
                continue
            for owner in (a, b):
                port = ports.setdefault(owner, {}).setdefault(code, {})
                port.setdefault(key, []).append(binding)
    for owner, codes in ports.items():
        node = boxes[owner]
        height, pitch = 14, 16
        y = (node["h"] - (height + pitch * (len(codes) - 1))) // 2
        node["terminals"] = []
        for code in ("IL", "TR", "TH") if owner == "fault_ctrl" else ("IL", "TH", "TR"):
            if code in codes:
                bindings = codes[code]
                node["terminals"].append(dict(code=code, links=list(bindings), bindings=bindings,
                                              x=node["w"]-33, y=y, w=24, h=height))
                y += pitch


def focused_layout(view, pipeline, links):
    if view == "control":
        visible = {
            "ifu",
            "redirect",
            "dispatch",
            "scoreboard",
            "fault_ctrl",
            "bru",
            "csr",
            "lsu",
            "system",
        }
    else:
        visible = {"writeback", "regfile", "scoreboard", "mlu", "dvu", "lsu", "csr", "bru"}
        visible.update(k for k in pipeline["nodes"] if k.startswith("alu"))
    boxes = {k: {field: value for field, value in v.items() if field != "terminals"}
             for k, v in pipeline["nodes"].items() if k in visible}
    routes = {
        k: v
        for k, v in pipeline["routes"].items()
        if links[k]["from"] in visible and links[k]["to"] in visible
    }
    points = [p for route in routes.values() for p in route]
    xs = [x for x, _ in points] + [n["x"] for n in boxes.values()]
    ys = [y for _, y in points] + [n["y"] for n in boxes.values()]
    x, y = min(xs) - 20, min(ys) - 36
    right = max([max(xs), *(n["x"] + n["w"] for n in boxes.values())])
    bottom = max([max(ys), *(n["y"] + n["h"] for n in boxes.values())])
    region = dict(
        group=view,
        label="Exception control" if view == "control" else "Instruction retirement",
        x=x,
        y=y,
        w=right - x + 20,
        h=bottom - y + 20,
        fill="#edf3f7",
    )
    return dict(nodes=boxes, routes=routes, regions=[region])
