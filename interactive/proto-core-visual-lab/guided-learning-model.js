// A lesson arranges observations of an existing single-instruction RTL trace.
// Teaching steps may share a cycle. No CPU behavior is implemented here.
import trace from "./fixtures/execution-traces.js";
import { executionDemoCases } from "./execution-demo-cases.js";
import {
  additionalCourses,
  executionLearningModules,
  futureLearningFeatures,
} from "./guided-learning-curriculum.js";
export { executionLearningModules, futureLearningFeatures };

export const learningStorageKey = "proto-core-guided-learning-v1";
export const learningRevision = trace.source.revision;
const common = [
  {
    id: "ifu",
    title: "指令从哪里来？",
    short: "认识 IFU",
    stage: "IF",
    scene: "ifu",
    cycle: 0,
    module: "ifu",
    duration: 5200,
    text: "程序放在存储系统中。IFU（取指单元）根据 PC，也就是当前指令地址，去取回一条指令。",
    focus: "先认识负责找指令的模块。",
    fact: "PC 保存的是指令地址。",
    term: ["PC", "Program Counter，程序计数器，指明要取的指令地址。"],
  },
  {
    id: "request",
    title: "向存储系统要一条指令",
    short: "取指请求",
    stage: "IF",
    scene: "fetch",
    cycle: 0,
    endCycle: 1,
    module: "ifu",
    duration: 5800,
    text: "IFU 通过 IBUS 发出读请求。valid 表示请求有效，ready 表示存储端可接受；两个条件同时满足，请求在时钟沿被接受。",
    focus: "观察请求票据与 valid / ready 接受闸口。",
    fact: "发出请求和接受请求是两个概念。",
    term: ["IBUS", "核的取指接口。此处将核外存储系统折叠为一个学习对象。"],
  },
  {
    id: "return",
    title: "指令回来了",
    short: "指令返回",
    stage: "IF",
    scene: "return",
    cycle: 1,
    endCycle: 2,
    module: "ifu",
    duration: 5500,
    text: "这次返回的是一条 32 位指令。IFU 接收返回内容，把指令与它的地址送到译码端。现在先记住它要做什么。",
    focus: "沿绿色返回路径，找到指令内容。",
    fact: "本例返回时序来自测试环境，内存并非总是固定一拍。",
    term: ["指令", "一段有编码规则的二进制。汇编写法是方便人阅读的表达。"],
  },
  {
    id: "decode",
    title: "读懂这条指令",
    short: "识别指令",
    stage: "ID",
    scene: "decode",
    cycle: 2,
    module: "dispatch",
    duration: 5600,
    text: "Dispatch 内部的 Decode 识别操作类型、源寄存器与目的寄存器。编号说明去哪里取数据，编号本身不是操作数。",
    focus: "看一看哪些字段用来读取，哪个字段表示写入目的。",
    fact: "Decode 位于 Dispatch 内部。",
    term: ["译码", "按照指令编码提取操作、寄存器编号和立即数。"],
  },
  {
    id: "dispatch",
    title: "分发命令，指定数据来源",
    short: "准备派发",
    stage: "ID",
    scene: "dispatch",
    cycle: 2,
    module: "dispatch",
    duration: 6000,
    text: "Dispatch 把命令送给对应的执行单元，同时指定 Regfile 本次读取的源编号。实际操作数由 Regfile 直接送往执行单元。",
    focus: "控制命令与操作数有各自的路径。",
    fact: "Regfile 是寄存器文件，保存 x0～x31 的值。",
    term: ["派发", "满足条件后，把一条指令的命令交给选定的执行单元。"],
  },
  {
    id: "accept",
    title: "推进一次派发沿",
    short: "接受命令",
    stage: "ID → EX",
    scene: "dispatch",
    cycle: 2,
    endCycle: 3,
    module: "regfile",
    duration: 5500,
    text: "在这个时钟沿，执行单元接受命令，Regfile 锁存读索引。Scoreboard 将 x3 标为 busy，表示这个目的寄存器正在等待结果。",
    focus: "观察命令接受前后，源索引和 x3 等待标记的变化。",
    fact: "busy 记录占用，不保存运算结果。",
    term: [
      "时钟沿",
      "寄存器更新发生的边界。讲解的一幕可以停在同一个硬件周期。",
    ],
  },
];
const resultQuestion = {
  question: "结果已经有效，x3 是否已经更新？",
  options: ["已经更新", "还要等写入沿"],
  answer: 1,
  explanation:
    "结果有效表示写口已有待写入的数据；当前 x3 仍为 0x00000000，下一写入沿才更新。",
};
const add = [
  ...common,
  {
    id: "alu",
    title: "让数据进入 ALU",
    short: "读取与计算",
    stage: "EX",
    scene: "execute",
    cycle: 3,
    module: "alu",
    duration: 6500,
    text: "Regfile 把 x1 中的 0x00000005 和 x2 中的 0x00000007 直接送入 ALU，得到 0x0000000C。此刻结果有效，目的寄存器仍保留旧值。",
    focus: "跟随两路橙色管道，看十六进制数据到达运算端。",
    fact: "这一幕始终观察 C3，没有新增硬件周期。",
    term: ["ALU", "算术逻辑单元，执行加减、逻辑、移位和比较等运算。"],
    quiz: resultQuestion,
  },
  {
    id: "writeback",
    title: "把结果写进 x3",
    short: "结果写回",
    stage: "写回事件",
    scene: "writeback",
    cycle: 3,
    endCycle: 4,
    module: "regfile",
    duration: 6000,
    text: "ALU 的结果通过 wb0 组合选择逻辑到达 Regfile 写口。在写入沿，x3 从 0x00000000 变成 0x0000000C，Scoreboard 中 x3 的 busy 标记同时清除。",
    focus: "看结果落到具体的 x3 格子，再看写入沿发生。",
    fact: "wb0 是 core 内的组合选择逻辑，不是额外流水级。",
    term: ["写回", "把执行结果写入目的寄存器，使它成为保存下来的值。"],
  },
  {
    id: "finish",
    title: "你已经走过一条加法指令",
    short: "回看与选路",
    stage: "完成",
    scene: "finish",
    cycle: 4,
    module: "regfile",
    duration: 3500,
    text: "从 IFU 取指，到 Dispatch 译码派发，再由 Regfile 提供操作数，ALU 计算，最后写入 x3。接下来，可以从已经熟悉的片段出发学习访存。",
    focus: "打开学习地图，选择下一段探索。",
    fact: "本例 x3 = 0x0000000C，busy[x3] = 0。",
  },
];
const lw = [
  ...common,
  {
    id: "lsu",
    title: "计算要读取的内存地址",
    short: "地址计算",
    stage: "EX",
    scene: "execute",
    cycle: 3,
    module: "lsu",
    duration: 6200,
    text: "基址来自 Regfile 的 x1。偏移由 Dispatch 内的 Decode 从指令中提取，经命令接口在上一派发沿传入 LSU 并锁存。LSU 将基址 0x80100000 与偏移 0x00000000 相加。",
    focus: "上方是 Dispatch 已传入的命令偏移；下方是 Regfile 当前提供的基址。",
    fact: "imm_q 是 LSU 已锁存的命令字段；本幕 C3 不再发送新命令。LW 读取 32 位字。",
    term: ["LSU", "访存单元，负责地址处理、读写请求以及 load 返回数据的处理。"],
  },
  {
    id: "wait",
    title: "存储端还没有接受",
    short: "请求等待",
    stage: "EX",
    scene: "memory",
    cycle: 4,
    module: "lsu",
    duration: 5500,
    text: "LSU 已经给出读请求，但存储端 ready 仍为 0。本例用等待来演示：请求有效不代表已经被接受，LSU 保持在 EXEC。",
    focus: "请求票据停留在源端，闸口仍关闭。",
    fact: "当前 x3 = 0x00000000，busy[x3] = 1。",
    quiz: {
      question: "valid = 1，ready = 0，这次请求接受了吗？",
      options: ["已经接受", "还在等待"],
      answer: 1,
      explanation:
        "请求有效，但存储端还不能接受。必须同时满足接受条件并到达时钟沿。",
    },
  },
  {
    id: "memory-accept",
    title: "这一次，请求被接受",
    short: "接受访存",
    stage: "EX",
    scene: "memory",
    cycle: 5,
    endCycle: 6,
    module: "lsu",
    duration: 5500,
    text: "现在 valid 和 ready 同为 1。跨过接受沿后，LSU 进入 LOAD_WB；存储环境提供本例的返回数据，供下一幕观察。",
    focus: "看接受闸口打开，再观察 LSU 状态更新。",
    fact: "请求沿和返回数据有效期需要分别观察。",
  },
  {
    id: "load-return",
    title: "内存数据返回了",
    short: "访存返回",
    stage: "EX",
    scene: "load-return",
    cycle: 6,
    module: "lsu",
    duration: 6000,
    text: "LSU 处于 LOAD_WB，取得返回数据 0x0000002A（十进制 42）。这个 load 的结果通过独立的 wb1 写口提供给 Regfile，当前 x3 仍为 0x00000000。",
    focus: "沿返回路径找到数据，注意写回端口变成 wb1。",
    fact: "本例内存数据预置为 0x0000002A。",
    quiz: resultQuestion,
  },
  {
    id: "writeback",
    title: "把内存数据写入 x3",
    short: "结果写回",
    stage: "写回事件",
    scene: "writeback",
    cycle: 6,
    endCycle: 7,
    module: "regfile",
    duration: 6000,
    text: "到写入沿，wb1 将 0x0000002A 写入 x3，busy 标记清除，LSU 回到 IDLE。与 ADD 相比，取指和操作数基础相同，执行与返回的过程不同。",
    focus: "观察 x3 从 0x00000000 变为 0x0000002A，等待标记清除。",
    fact: "ALU 结果走 wb0，LSU load 结果走 wb1。",
  },
  {
    id: "finish",
    title: "你又认识了一条访存路线",
    short: "回看与选路",
    stage: "完成",
    scene: "finish",
    cycle: 7,
    module: "regfile",
    duration: 3500,
    text: "这次你看到 LSU 计算地址、等待请求接受、接收数据并写回。学习地图将保留你看过的片段；也可以到整核架构中寻找它们的位置。",
    focus: "回到地图，比较 ADD 与 LW 的不同路径。",
    fact: "本例 x3 = 0x0000002A，LSU = IDLE，busy[x3] = 0。",
  },
];

export const courses = {
  add: {
    id: "add",
    title: "一条加法指令的旅程",
    name: "算术指令",
    color: "#b87932",
    steps: add,
  },
  lw: {
    id: "lw",
    title: "从内存取回一个数",
    name: "访存指令",
    color: "#25867e",
    steps: lw,
  },
  ...additionalCourses(common, resultQuestion),
};
for (const course of Object.values(courses)) {
  course.example = executionDemoCases.find((e) => e.id === course.id);
  course.frames = trace.cases[course.id];
  course.unit = course.example.unit;
  course.executeStep = course.unit === "lsu" ? "lsu" : course.unit;
  course.steps = course.steps.map((s) => {
    if (s.id === "accept" && !course.frames[2].markValid)
      return {
        ...s,
        text: "在这个时钟沿，执行单元接受命令，Regfile 锁存读索引。这条指令不写通用寄存器，不为 x3 设置 busy。",
        focus: "接受命令不一定意味着存在目的寄存器写回。",
      };
    return s;
  });
}
export const sharedLessonIds = ["ifu", "request", "return"];
export const lessonIndex = (course, id) =>
  Math.max(0, courses[course]?.steps.findIndex((s) => s.id === id) ?? 0);
export function lessonFrame(course, stepIndex, progress = 0) {
  const c = courses[course],
    step = c.steps[stepIndex];
  if (step.sampleRange)
    return c.frames[
      step.cycle +
        Math.floor(
          Math.min(1, Math.max(0, progress)) * (step.endCycle - step.cycle),
        )
    ];
  return c.frames[
    progress >= 1 && step.endCycle != null ? step.endCycle : step.cycle
  ];
}
export function emptyLearningProgress() {
  return {
    revision: learningRevision,
    viewed: Object.fromEntries(Object.keys(courses).map((id) => [id, []])),
    completed: [],
    practiced: [],
  };
}
export function readLearningProgress(raw) {
  try {
    const value = JSON.parse(raw);
    if (value?.revision !== learningRevision) return emptyLearningProgress();
    const progress = emptyLearningProgress();
    for (const id of Object.keys(courses))
      progress.viewed[id] = [
        ...new Set(
          (Array.isArray(value.viewed?.[id]) ? value.viewed[id] : []).filter(
            (s) => courses[id].steps.some((step) => step.id === s),
          ),
        ),
      ];
    progress.completed = [
      ...new Set(
        (Array.isArray(value.completed) ? value.completed : []).filter(
          (id) => courses[id] && courseViewed(progress, id),
        ),
      ),
    ];
    const questions = Object.values(courses).flatMap((c) =>
      c.steps.filter((s) => s.quiz).map((s) => `${c.id}:${s.id}`),
    );
    progress.practiced = [
      ...new Set(
        (Array.isArray(value.practiced) ? value.practiced : []).filter((id) =>
          questions.includes(id),
        ),
      ),
    ];
    return progress;
  } catch {
    return emptyLearningProgress();
  }
}
export function hasSharedIntroduction(progress) {
  return sharedLessonIds.every((id) =>
    Object.keys(courses).some((c) => progress.viewed[c].includes(id)),
  );
}
export function courseViewed(progress, id) {
  return courses[id].steps.every(
    (s) =>
      progress.viewed[id].includes(s.id) ||
      (sharedLessonIds.includes(s.id) &&
        Object.keys(courses).some((c) => progress.viewed[c].includes(s.id))),
  );
}
export function visitLesson(progress, course, step) {
  if (!progress.viewed[course].includes(step))
    progress.viewed[course].push(step);
}
export const mapChapters = [
  {
    id: "ifu",
    title: "取指",
    module: "IFU",
    ids: ["ifu", "request", "return"],
    x: 80,
    y: 150,
  },
  {
    id: "decode",
    title: "识别指令",
    module: "Dispatch",
    ids: ["decode"],
    x: 335,
    y: 150,
  },
  {
    id: "dispatch",
    title: "准备操作数",
    module: "Regfile",
    ids: ["dispatch", "accept"],
    x: 590,
    y: 150,
  },
];
export function chapterStatus(progress, chapter, course) {
  const route = chapter.route || course;
  const all = chapter.ids.every(
    (id) =>
      progress.viewed[route].includes(id) ||
      (sharedLessonIds.includes(id) &&
        Object.keys(courses).some((c) => progress.viewed[c].includes(id))),
  );
  return all ? "已浏览" : "可探索";
}

export function learningModuleProgress(progress, module) {
  const completed = module.routes.filter((id) =>
    progress.completed.includes(id),
  );
  const visited = module.routes.reduce(
    (n, id) => n + progress.viewed[id].length,
    0,
  );
  return {
    learned: completed.length > 0,
    completed: completed.length,
    total: module.routes.length,
    status: completed.length ? "已学习" : visited ? "学习中" : "待学习",
  };
}
export function learningProgressSummary(progress) {
  const modules = executionLearningModules.map((m) => ({
    ...m,
    ...learningModuleProgress(progress, m),
  }));
  return {
    modules,
    learned: modules.filter((m) => m.learned).length,
    total: modules.length,
    completedRoutes: progress.completed.length,
    totalRoutes: Object.keys(courses).length,
    upcoming: futureLearningFeatures.length,
  };
}
