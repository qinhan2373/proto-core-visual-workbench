// The user's reference sketch supplies the topology: control on the left,
// fetch/decode/execution/writeback in the middle, and memory on the right.
// Coordinates describe the visible bodies, so routing never depends on the
// empty margins in the reusable 520 × 310 module specimens.
export const architectureLeftExtension = 1400;
export const architectureSize = {
  width: 6800 + architectureLeftExtension,
  height: 3450,
};
export const architectureRegions = [
  {
    id: "core",
    label: "CPU CORE",
    detail:
      "top.u_core · 11 个直属实例 · clk / rst / reset_vector；IRQ 进入 CSR",
    x: 60,
    y: 130,
    w: 4820,
    h: 3220,
  },
  {
    id: "memory",
    label: "TOP · MEMORY SYSTEM",
    detail: "TCM 与外部 AXI 共存 · 按地址选路",
    x: 4960,
    y: 130,
    w: 1780,
    h: 3220,
  },
];
export const architectureStages = [
  {
    id: "if",
    order: "01",
    kind: "stage",
    title: "IF",
    label: "Fetch",
    color: "#3f718f",
    meta: "PC · IFU · 预测重定向",
    detail: "IFU + IF/ID 寄存器",
    x: 2060,
    y: 285,
    w: 570,
    h: 380,
  },
  {
    id: "id",
    order: "02",
    kind: "stage",
    title: "ID",
    label: "Decode / Dispatch",
    color: "#74763f",
    meta: "Decode · Scoreboard · Regfile 读 · Dispatch",
    detail: "IDU / 相关性 / 读口 / 派发",
    x: 900,
    y: 700,
    w: 3200,
    h: 650,
  },
  {
    id: "ex",
    order: "03",
    kind: "stage",
    title: "EX",
    label: "Execute / Mem",
    color: "#9a5a43",
    meta: "6 个并行单元 · 写回选择",
    detail: "ALU · BRU · MLU · DVU · CSR · LSU",
    x: 900,
    y: 1850,
    w: 3900,
    h: 650,
  },
];
// Cross-stage functional areas are not pipeline stages. They describe a
// different dimension and never receive a stage number or a stage shelf.
export const architectureFunctionalAreas = [
  {
    id: "control",
    title: "CONTROL",
    label: "Cross-stage",
    meta: "Fault Ctrl · Dispatch Gate · clear",
    kind: "function",
    color: "#a67429",
    // Reading region only: start at the visible left edge of the control
    // column, not in the empty page margin.
    x: 900,
    y: 880,
    w: 1300,
    h: 1980,
  },
];

// wb0 / wb1 are the two writeback result-selection structures inside EX's
// completion path. They are deliberately kept out of architectureStages:
// proto-core has three real pipeline stages (IF, ID, EX), and a writeback
// event is not a fourth stage.
export const architectureCompletion = {
  id: "completion",
  title: "WB PATH",
  label: "Writeback",
  meta: "wb0 select · wb1 LSU load · EX complete",
  x: 900,
  y: 2870,
  w: 3900,
  h: 250,
};
// Add real space on the left; keep the existing layout's internal coordinates.
architectureRegions[0].w += architectureLeftExtension;
architectureRegions[1].x += architectureLeftExtension;
for (const stage of architectureStages)
  stage.x += architectureLeftExtension;
architectureCompletion.x += architectureLeftExtension;
const round = (value) => Math.round(value * 100) / 100;

export function applyReferenceLayout({ nodes, relationships, point }) {
  const nodeMap = new Map(nodes.map((node) => [node.id, node]));
  const edgeMap = new Map(
    relationships.map((relation) => [relation.id, relation]),
  );
  const p = point;
  function place(id, left, top, width, bounds, anchors) {
    const node = nodeMap.get(id),
      [bx, by, bw, bh] = bounds;
    const scale = width / bw;
    Object.assign(node, {
      x: round(left - bx * scale),
      y: round(top - by * scale),
      w: round(520 * scale),
      h: round(310 * scale),
      anchors,
      body: { x: left, y: top, w: width, h: round(bh * scale) },
    });
  }
  function helper(id, x, y, w, h, anchors) {
    Object.assign(nodeMap.get(id), {
      x,
      y,
      w,
      h,
      anchors,
      body: { x, y, w, h },
    });
  }
  // Keep the established component geometry. High-fanout components are
  // deliberately larger; expanding wires never changes their size or position.
  place("dispatch", 2040, 800, 560, [100, 34, 274, 242], {
    inst: [235, 34],
    cmd: [260, 276],
    rf: [374, 195],
    score: [100, 150],
    gate: [200, 276],
    fault: [100, 120],
    flush: [374, 60],
  });
  place("ifu", p("dispatch", "inst")[0] - 180, 330, 360, [100, 40, 300, 227], {
    inst: [250, 267],
    bus: [400, 165.7143],
    hint: [300, 40],
    redirect: [180, 40],
    redirectCsr: [240, 40],
    fault: [100, 100],
  });
  place("scoreboard", 980, 850, 450, [100, 35, 320, 241], {
    check: [420, 168.48],
    idle: [100, 95],
    clear: [260, 35],
  });
  place("regfile", 3340, 800, 650, [100, 36, 320, 243], {
    select: [100, 198],
    operand: [300, 279],
    w0: [420, 110],
    w1: [420, 170],
    hint: [420, 222],
  });
  place("fault", -300, 1050, 560, [148.5, -3.5, 223, 320], {
    fetch: [371.5, 36.5],
    undef: [371.5, 83.5],
    event: [371.5, 130.5],
    eventCsr: [371.5, 177.5],
    eventLsu: [371.5, 224.5],
    trap: [148.5, 83.5],
    pending: [260, 316.5],
    drain: [148.5, 177.5],
    drainBru: [148.5, 230.5],
    drainLsu: [148.5, 283.5],
    bundleBru: [148.5, 125.5],
  });
  nodeMap.get("fault").symbolOrientation = 90;
  place("alu", 950, 1950, 320, [142, 42, 248, 226], {
    cmd: [230, 42 + (88 * 26) / 190],
    operand: [310, 42 + (168 * 26) / 190],
    wb: [270, 268 - (128 * 26) / 190],
  });
  place("bru", 1540, 1950, 360, [100, 48, 320, 216], {
    cmd: [195, 48],
    operand: [310, 48],
    wb: [260, 264],
    redirect: [100, 140],
    event: [420, 222],
    gate: [100, 180],
    drain: [200, 264],
    clear: [235, 264],
  });
  place("mlu", 2170, 1950, 390, [100, 47, 320, 217], {
    cmd: [195, 47],
    operand: [310, 47],
    wb: [260, 264],
    busy: [420, 222],
  });
  place("dvu", 2830, 1950, 400, [100, 47, 320, 217], {
    cmd: [195, 47],
    operand: [310, 47],
    wb: [260, 264],
    busy: [420, 222],
  });
  place("csr", 3490, 1950, 450, [100, 43, 320, 225], {
    cmd: [195, 43],
    operand: [310, 43],
    wb: [260, 268],
    redirect: [100, 140],
    event: [420, 222],
    trap: [330, 268],
    gate: [420, 100],
    clear: [180, 268],
  });
  place("lsu", 4210, 1950, 520, [100, 43, 320, 224], {
    cmd: [195, 43],
    operand: [310, 43],
    wb: [260, 267],
    bus: [420, 145],
    event: [420, 222],
    block: [335, 267],
    drain: [380, 267],
    clear: [145, 267],
  });
  helper("wb0", 950, 2930, 2990, 110, { out: [1495, 110], clear: [0, 55] });
  helper("wb1", 4250, 2930, 440, 110, {
    in: [220, 0],
    out: [220, 110],
    clear: [440, 60],
  });
  helper("gates", 250, 1900, 440, 200, {
    in: [440, 140],
    pending: [340, 0],
    out: [220, 0],
  });

  place("ibus_router", 5160, 330, 330, [118, 46, 280, 224], {
    bus: [118, 174],
    tcm: [258, 270],
    ext: [398, 154],
    rsp: [398, 218],
  });
  place("itcm_arbiter", 5160, 860, 330, [128, 45, 252, 223], {
    i: [254, 64.5],
    d: [128, 220],
    cmd: [254, 248.5],
  });
  place("itcm", 5160, 1390, 330, [152, 34, 258, 231], {
    cmd: [281, 34],
    rsp: [410, 170],
  });
  const dRouterY = p("lsu", "bus")[1] - ((174 - 46) * 330) / 280;
  place("dbus_router", 5160, dRouterY, 330, [118, 46, 280, 224], {
    bus: [118, 174],
    itcm: [118, 130],
    dtcm: [258, 270],
    ext: [398, 154],
    rsp: [258, 46],
  });
  place("dtcm", 5160, 2510, 330, [152, 34, 258, 231], { cmd: [281, 34] });
  // Cache and bridge variants occupy one slot; side ports are on the boundary
  // of both symbols. Only the maintenance input of the I bridge differs.
  for (const [id, top] of [
    ["ipath", 330],
    ["dpath", dRouterY],
  ]) {
    place(id, 5900, top, 370, [100, 35, 320, 255], {
      bus: [100, 145],
      axi: [420, 170],
      hint: [220, 35],
      flush: [300, 35],
      bridgeFlush: [100, 80],
      hold: [100, id === "ipath" ? 220 : 260],
    });
  }
  place("axi_arbiter", 5900, 1250, 370, [100, 43, 320, 225], {
    i: [260, 43],
    d: [260, 268],
    axi: [420, 155],
  });
  helper("axi_port", 6500, p("axi_arbiter", "axi")[1] - 100, 200, 200, {
    axi: [0, 100],
  });

  // Align the main lateral interfaces exactly instead of adding tiny elbows.
  function alignY(id, anchor, y) {
    const node = nodeMap.get(id);
    node.anchors[anchor][1] = (y - node.y) / (node.w / 520);
  }
  alignY("ifu", "bus", p("ibus_router", "bus")[1]);
  alignY("regfile", "select", p("dispatch", "rf")[1]);
  alignY("scoreboard", "check", p("dispatch", "score")[1]);
  alignY("ibus_router", "ext", p("ipath", "bus")[1]);
  alignY("dbus_router", "ext", p("dpath", "bus")[1]);

  const clean = (points) => {
    const rounded = points.map(([x, y]) => [round(x), round(y)]);
    return rounded.filter(
      (v, i) => !i || v[0] !== rounded[i - 1][0] || v[1] !== rounded[i - 1][1],
    );
  };
  const viaX = (a, b, x) => clean([a, [x, a[1]], [x, b[1]], b]);
  const viaY = (a, b, y) => clean([a, [a[0], y], [b[0], y], b]);
  function set(id, paths, label = null, extra = {}) {
    const relation = edgeMap.get(id);
    if (!relation) throw new Error(`Unknown architecture relation: ${id}`);
    Object.assign(relation, { paths: paths.map(clean), label, ...extra });
  }

  set(
    "inst",
    [[p("ifu", "inst"), p("dispatch", "inst")]],
    [2500, 725, "指令 · valid / ready"],
  );
  set(
    "score",
    [[p("dispatch", "score"), p("scoreboard", "check")]],
    [1730, p("dispatch", "score")[1] - 24, "相关性检查"],
  );
  set(
    "rf-select",
    [[p("dispatch", "rf"), p("regfile", "select")]],
    [2965, p("dispatch", "rf")[1] - 24, "读索引 / 常量"],
  );
  const commandY = 1450,
    operandY = 1630;
  for (const [id, source, anchor, y, caption] of [
    ["cmd-trunk", "dispatch", "cmd", commandY, "DISPATCH · 每目标独立命令"],
    ["operand-trunk", "regfile", "operand", operandY, "OPERANDS · rs1 / rs2"],
  ]) {
    const a = p(source, anchor),
      left = p("alu", anchor),
      right = p("lsu", anchor);
    set(
      id,
      [
        [a, [a[0], y], [right[0], y]],
        [
          [left[0], y],
          [a[0], y],
        ],
      ],
      [id === "cmd-trunk" ? 3050 : 3550, y - 27, caption],
    );
  }
  for (const id of ["alu", "bru", "mlu", "dvu", "csr", "lsu"]) {
    for (const [prefix, anchor, y] of [
      ["cmd", "cmd", commandY],
      ["operand", "operand", operandY],
    ]) {
      const end = p(id, anchor);
      set(`${prefix}-${id}`, [[[end[0], y], end]], null, {
        detail: { fork: operandY + 55, join: end[1] - 42, pitch: 26 },
      });
    }
    if (id !== "lsu") {
      const wb = p(id, "wb");
      set(`wb-${id}`, [[wb, [wb[0], nodeMap.get("wb0").y]]]);
    }
  }
  set("lsu-wb1", [[p("lsu", "wb"), p("wb1", "in")]]);
  set(
    "wb0-rf",
    [
      [
        p("wb0", "out"),
        [p("wb0", "out")[0], 3150],
        [4780, 3150],
        [4780, p("regfile", "w0")[1]],
        p("regfile", "w0"),
      ],
    ],
    [3500, 3126, "wb0 → Regfile"],
  );
  set(
    "wb1-rf",
    [
      [
        p("wb1", "out"),
        [p("wb1", "out")[0], 3210],
        [4820, 3210],
        [4820, p("regfile", "w1")[1]],
        p("regfile", "w1"),
      ],
    ],
    [4500, 3186, "wb1 → Regfile"],
  );

  set(
    "score-clear",
    [
      [
        p("wb0", "clear"),
        [-800, p("wb0", "clear")[1]],
        [-800, 720],
        [p("scoreboard", "clear")[0], 720],
        p("scoreboard", "clear"),
      ],
      [
        p("wb1", "clear"),
        [4860, p("wb1", "clear")[1]],
        [4860, 3340],
        [-800, 3340],
        [-800, p("wb0", "clear")[1]],
      ],
      ...[
        ["bru", 2820],
        ["csr", 2780],
        ["lsu", 2800],
      ].map(([source, y]) => [
        p(source, "clear"),
        [p(source, "clear")[0], y],
        [-800, y],
      ]),
    ],
    [500, 697, "清位 · core.v 合成 score_clear_mask [32]"],
  );
  set(
    "redirect",
    [
      [
        p("bru", "redirect"),
        [1480, p("bru", "redirect")[1]],
        [1480, 1820],
        [730, 1820],
        [730, 250],
        [p("ifu", "redirect")[0], 250],
        p("ifu", "redirect"),
      ],
      [
        p("csr", "redirect"),
        [3420, p("csr", "redirect")[1]],
        [3420, 1790],
        [700, 1790],
        [700, 270],
        [p("ifu", "redirectCsr")[0], 270],
        p("ifu", "redirectCsr"),
      ],
    ],
    [1490, 232, "REDIRECT · core 选择来源"],
  );
  set("ifu-fault", [viaX(p("ifu", "fault"), p("fault", "fetch"), 760)]);
  set("decode-fault", [
    [
      p("dispatch", "fault"),
      [1600, p("dispatch", "fault")[1]],
      [1600, 1220],
      [780, 1220],
      [780, p("fault", "undef")[1]],
      p("fault", "undef"),
    ],
  ]);
  for (const [source, dest, x, y, collector] of [
    ["bru", "bundleBru", 2020, 2375, -680],
    ["csr", "eventCsr", 4075, 2610, 820],
    ["lsu", "drainLsu", 4860, 2845, -400],
  ])
    set(`fault-${source}`, [
      [
        p(source, "event"),
        [x, p(source, "event")[1]],
        [x, y],
        [collector, y],
        [collector, p("fault", dest)[1]],
        p("fault", dest),
      ],
    ]);
  set("drain", [viaX(p("scoreboard", "idle"), p("fault", "drain"), -560)]);

  const gateY = 2640,
    gateLeft = 900;
  const gateBranches = [
    ["bru", "gate", 1480],
    ["mlu", "busy", 2630],
    ["dvu", "busy", 3310],
    ["csr", "gate", 4080],
  ];
  const lsuBlock = p("lsu", "block");
  set(
    "gating",
    [
      [
        p("gates", "out"),
        [p("gates", "out")[0], 1490],
        [760, 1490],
        [760, 1370],
        [p("dispatch", "gate")[0], 1370],
        p("dispatch", "gate"),
      ],
      ...gateBranches.map(([source, anchor, x]) => [
        p(source, anchor),
        [x, p(source, anchor)[1]],
        [x, gateY],
      ]),
      [lsuBlock, [lsuBlock[0], gateY]],
      [
        [lsuBlock[0], gateY],
        [gateLeft, gateY],
        [gateLeft, p("gates", "in")[1]],
        p("gates", "in"),
      ],
      viaY(p("fault", "pending"), p("gates", "pending"), 1880),
    ],
    [1130, 2616, "门控条件组 · core.v 汇聚"],
  );

  set(
    "ibus",
    [[p("ifu", "bus"), p("ibus_router", "bus")]],
    [3860, p("ifu", "bus")[1] - 24, "ibus · 取指请求 / 返回"],
  );
  set(
    "dbus",
    [[p("lsu", "bus"), p("dbus_router", "bus")]],
    [4945, p("lsu", "bus")[1] - 24, "dbus · load / store"],
  );
  set("i-itcm", [[p("ibus_router", "tcm"), p("itcm_arbiter", "i")]]);
  set("d-itcm", [viaX(p("dbus_router", "itcm"), p("itcm_arbiter", "d"), 5030)]);
  set("itcm-cmd", [[p("itcm_arbiter", "cmd"), p("itcm", "cmd")]]);
  const rdata = p("itcm", "rsp");
  set("itcm-rsp", [
    viaX(rdata, p("ibus_router", "rsp"), 5640),
    [
      rdata,
      [5640, rdata[1]],
      [5640, 1820],
      [p("dbus_router", "rsp")[0], 1820],
      p("dbus_router", "rsp"),
    ],
  ]);
  set("dtcm", [[p("dbus_router", "dtcm"), p("dtcm", "cmd")]]);
  set("i-external", [[p("ibus_router", "ext"), p("ipath", "bus")]]);
  set("d-external", [[p("dbus_router", "ext"), p("dpath", "bus")]]);
  set("i-axi", [
    [
      p("ipath", "axi"),
      [6350, p("ipath", "axi")[1]],
      [6350, 1130],
      [p("axi_arbiter", "i")[0], 1130],
      p("axi_arbiter", "i"),
    ],
  ]);
  set("d-axi", [
    [
      p("dpath", "axi"),
      [6350, p("dpath", "axi")[1]],
      [6350, 1630],
      [p("axi_arbiter", "d")[0], 1630],
      p("axi_arbiter", "d"),
    ],
  ]);
  set("axi", [[p("axi_arbiter", "axi"), p("axi_port", "axi")]]);

  set("hint-i", [viaY(p("ifu", "hint"), p("ipath", "hint"), 290)], null, {
    secondary: true,
  });
  set(
    "hint-d",
    [
      [
        p("regfile", "hint"),
        [4080, p("regfile", "hint")[1]],
        [4080, 310],
        [5740, 310],
        [5740, dRouterY - 70],
        [p("dpath", "hint")[0], dRouterY - 70],
        p("dpath", "hint"),
      ],
    ],
    null,
    { secondary: true },
  );
  const flush = p("dispatch", "flush");
  const flushStem = [flush, [2700, flush[1]], [2700, 250]];
  set("fence-i", [
    [...flushStem, [p("ipath", "flush")[0], 250], p("ipath", "flush")],
    [
      [2700, 250],
      [5760, 250],
      [5760, dRouterY - 50],
      [p("dpath", "flush")[0], dRouterY - 50],
      p("dpath", "flush"),
    ],
  ]);
  Object.assign(edgeMap.get("fence-i").defaultVariant, {
    paths: [
      clean([
        ...flushStem,
        [5800, 250],
        [5800, p("ipath", "bridgeFlush")[1]],
        p("ipath", "bridgeFlush"),
      ]),
    ],
  });
  set(
    "flush-hold",
    [viaX(p("dpath", "hold"), p("ipath", "hold"), 5780)],
    null,
    { secondary: true },
  );

  for (const node of nodes) {
    node.x = round(node.x + architectureLeftExtension);
    node.body.x = round(node.body.x + architectureLeftExtension);
  }
  for (const relation of relationships) {
    for (const variant of [
      relation,
      ...(relation.defaultVariant?.paths ? [relation.defaultVariant] : []),
    ]) {
      variant.paths = variant.paths.map((path) =>
        path.map(([x, y]) => [round(x + architectureLeftExtension), y]),
      );
      if (variant.label) variant.label[0] += architectureLeftExtension;
    }
  }
  for (const relation of relationships) {
    if (!relation.paths?.length)
      throw new Error(`Unrouted relation: ${relation.id}`);
    for (const variant of [
      relation,
      ...(relation.defaultVariant ? [relation.defaultVariant] : []),
    ]) {
      for (const path of variant.paths)
        for (let i = 1; i < path.length; i++) {
          if (path[i][0] !== path[i - 1][0] && path[i][1] !== path[i - 1][1]) {
            throw new Error(
              `${relation.id}: diagonal segment ${JSON.stringify(path.slice(i - 1, i + 1))}`,
            );
          }
        }
    }
  }
}
