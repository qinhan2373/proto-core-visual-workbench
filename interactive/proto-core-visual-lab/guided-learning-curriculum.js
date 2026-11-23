// Teaching routes share the fetch introduction, then branch by RTL behavior.
const step = (id, title, short, scene, cycle, text, extra = {}) => ({
  id,
  title,
  short,
  scene,
  cycle,
  text,
  stage: "EX",
  module: "regfile",
  duration: 6000,
  focus: "观察当前周期与下一更新沿的区别。",
  fact: "数值与状态来自当前案例的 RTL 采样。",
  ...extra,
});
const end = (cycle, text) =>
  step(
    "finish",
    "这一条路线，已经走通了",
    "回看与选路",
    "finish",
    cycle,
    text,
    {
      stage: "完成",
      duration: 3500,
      focus: "回到学习地图，尝试同一模块的其他分支。",
      fact: "完成一条完整路线即可标记对应执行单元已学习；其他分支仍保留独立进度。",
    },
  );
const write = (cycle, text) =>
  step("writeback", "跨过结果写入沿", "结果写回", "writeback", cycle, text, {
    endCycle: cycle + 1,
    stage: "写回事件",
    module: "regfile",
    focus: "同时观察结果写入与 busy 清除。",
  });
export function additionalCourses(common, question) {
  const start = () => common.map((s) => ({ ...s }));
  return {
    beq: {
      id: "beq",
      title: "一次比较，改变取指方向",
      name: "条件分支",
      color: "#ad7931",
      steps: [
        ...start(),
        step(
          "bru",
          "判断分支是否成立",
          "分支比较",
          "execute",
          3,
          "Regfile 将两个 0x00000005 送入 BRU。BEQ 判断相等，本例 taken=1，预测未取跳，需要把取指方向改到 0x80000008。",
          {
            module: "bru",
            focus: "比较结果控制取指方向；本例不写通用寄存器。",
          },
        ),
        step(
          "redirect",
          "把正确目标送回 IFU",
          "重定向取指",
          "redirect",
          3,
          "BRU 发出 redirect_valid 与目标 0x80000008。跨过更新沿，IFU 的 PC 改为这个目标；x3 保持 0x00000000。",
          {
            endCycle: 4,
            module: "ifu",
            stage: "重定向事件",
            quiz: {
              question: "这条 BEQ 是否需要把结果写入 x3？",
              options: ["需要", "不需要"],
              answer: 1,
              explanation: "BEQ 更新取指方向，没有目的寄存器写回。",
            },
          },
        ),
        end(
          4,
          "你已走过比较与重定向：执行结果可以改变 PC，也可以不写通用寄存器。",
        ),
      ],
    },
    mul: {
      id: "mul",
      title: "乘积怎样经过 MLU",
      name: "乘法",
      color: "#8160a8",
      steps: [
        ...start(),
        step(
          "mlu",
          "把两个乘数送入 MLU",
          "乘法输入",
          "execute",
          3,
          "MLU 接收来自 Regfile 的 0x00000005 与 0x00000007。MUL 选择乘积的低 32 位。",
          { module: "mlu" },
        ),
        step(
          "multiply-latch",
          "乘积先进入结果寄存器",
          "锁存乘积",
          "unit",
          3,
          "跨过本沿，result_q 保存 0x00000023，valid2_q 变为 1。结果已可经 wb0 提供，但 x3 还没有更新。",
          {
            endCycle: 4,
            module: "mlu",
            quiz: question,
            focus: "看 M1 / M2 的有效位与 result_q；这是 MLU 的局部阶段。",
          },
        ),
        write(
          4,
          "wb0 将已锁存的乘积 0x00000023 写入 x3，Scoreboard 清除相应 busy 位。",
        ),
        end(5, "你已认识 MLU 的输入、乘积锁存和 wb0 写回。"),
      ],
    },
    div: {
      id: "div",
      title: "跟随 DVU 完成一次迭代除法",
      name: "除法",
      color: "#8160a8",
      steps: [
        ...start(),
        step(
          "dvu",
          "开始一次除法",
          "锁存除法输入",
          "execute",
          3,
          "Regfile 提供被除数 0x00000014 与除数 0x00000003。跨过本沿，DVU 进入 busy，计数器从 32 开始。",
          { endCycle: 4, module: "dvu" },
        ),
        step(
          "divide-iterate",
          "逐周期观察商与余数",
          "32 轮迭代",
          "unit",
          4,
          "拖动进度条，可以逐个查看 C4～C36 的真实快照。计数从 32 降到 0，最终商为 0x00000006，余数为 0x00000002；本条 DIV 写回商。",
          {
            endCycle: 36,
            sampleRange: true,
            duration: 12000,
            module: "dvu",
            quiz: question,
            focus: "观察 cnt、quot 和 rem，页面每次更新都对应一个 RTL 周期。",
          },
        ),
        write(
          36,
          "迭代完成后，wb0 在写入沿把商 0x00000006 写入 x3；busy 随之解除。",
        ),
        end(
          37,
          "你已认识 DVU 的输入、32 轮迭代与结果写回。余数仍可在模块状态中查看。",
        ),
      ],
    },
    csrrw: {
      id: "csrrw",
      title: "交换一个 CSR 的旧值与新值",
      name: "CSR 读写",
      color: "#ad7931",
      steps: [
        ...start(),
        step(
          "csr",
          "读取旧值，准备新值",
          "CSR 交换",
          "execute",
          3,
          "这是 Zicsr 的 CSRRW。mscratch 当前保存 0x00000007，Regfile 提供新值 0x0000002A。旧值经 wb0 提供给 x3，新值等待写入 mscratch。",
          {
            module: "csr",
            focus: "目的寄存器接收 CSR 旧值；CSR 自身接收 rs1 新值。",
            quiz: {
              question: "x3 应取得哪个值？",
              options: ["旧值 0x00000007", "新值 0x0000002A"],
              answer: 0,
              explanation: "CSRRW 将 CSR 旧值写到 rd，同时用 rs1 更新 CSR。",
            },
          },
        ),
        write(
          3,
          "同一个更新沿，x3 保存 CSR 旧值 0x00000007，mscratch 更新为 0x0000002A。",
        ),
        end(
          4,
          "你已走过一次 CSR 读写。异常与中断涉及的完整 CSR 流程将在后续课程开放。",
        ),
      ],
    },
    sw: {
      id: "sw",
      title: "把一个字写入存储端口",
      name: "Store 写存储",
      color: "#25867e",
      steps: [
        ...start(),
        step(
          "lsu",
          "准备地址与待写数据",
          "Store 输入",
          "execute",
          3,
          "Dispatch 在上一派发沿送入 SW 命令与偏移；Regfile 同时提供 x1 的基址 0x80100000 和 x2 的待写数据 0xDEADBEEF。",
          {
            module: "lsu",
            focus: "store 需要基址与写数据两路操作数，没有目的寄存器写回。",
          },
        ),
        step(
          "wait",
          "保持写请求，等待 ready",
          "请求等待",
          "memory",
          4,
          "LSU 保持写地址、写数据与字节掩码，valid=1、ready=0，存储端尚未接受。本例写入完整的 32 位字。",
          { module: "lsu", focus: "地址与写数据停在源端，等待同一次接受沿。" },
        ),
        step(
          "memory-accept",
          "存储端接受了写请求",
          "接受写请求",
          "memory",
          5,
          "valid 与 ready 同时为 1。跨过接受沿，写请求完成，LSU 直接回到 IDLE；不进入 LOAD_WB，也不产生 wb1 写回。",
          {
            endCycle: 6,
            module: "lsu",
            stage: "请求接受事件",
            focus: "对比 load：store 接受后直接结束。",
            quiz: {
              question: "SW 接受后要经过 LOAD_WB 吗？",
              options: ["需要", "不需要"],
              answer: 1,
              explanation:
                "LOAD_WB 用于 load 返回；本例 store 在接受沿后直接回 IDLE。",
            },
          },
        ),
        end(
          6,
          "你已认识 LSU 的 store 分支：地址、写数据、掩码和接受沿。存储后端内部在这里折叠。",
        ),
      ],
    },
    "lw-misaligned": {
      id: "lw-misaligned",
      title: "地址没有对齐时，会发生什么",
      name: "非对齐访问",
      color: "#ac6a48",
      steps: [
        ...start(),
        step(
          "lsu",
          "检查字地址的对齐",
          "非对齐地址",
          "execute",
          3,
          "本例 x1=0x80100001，LW 要读取一个 32 位字，但地址低两位不是 00。LSU 检测 misaligned=1，阻止 DBUS 请求。",
          { module: "lsu", focus: "没有存储请求，也没有成功的 load 返回。" },
        ),
        step(
          "alignment-fault",
          "把故障交给 Fault Ctrl",
          "捕获访问故障",
          "fault",
          3,
          "LSU 上报非对齐访问。跨过沿，Fault Ctrl 捕获故障地址 0x80100001，mcause=0x00000004；目的寄存器占用被清除，x3 保持原值。",
          {
            endCycle: 4,
            module: "fault",
            stage: "故障捕获事件",
            focus: "看故障地址与原因码，DBUS 始终没有请求。",
          },
        ),
        step(
          "fault-stop",
          "停在异常捕获的边界",
          "观察捕获结果",
          "fault",
          4,
          "本例测试环境使用 SIM_HALT，在捕获异常后停止。这里展示 LSU 的对齐检测与故障捕获；异常处理程序、返回和中断教学仍在计划中。",
          {
            endCycle: 5,
            module: "fault",
            stage: "故障捕获事件",
            focus: "这是当前演示环境的停止行为，不表示硬件会永远停止。",
          },
        ),
        end(
          5,
          "你已走过 LSU 非对齐分支。完整异常处理课程可在进度中心查看开放状态。",
        ),
      ],
    },
  };
}
export const executionLearningModules = [
  {
    id: "alu",
    title: "ALU",
    name: "算术与逻辑",
    routes: ["add"],
    description: "读取操作数、计算、wb0 写回",
  },
  {
    id: "bru",
    title: "BRU",
    name: "分支与重定向",
    routes: ["beq"],
    description: "比较条件、计算目标、更新取指方向",
  },
  {
    id: "mlu",
    title: "MLU",
    name: "乘法",
    routes: ["mul"],
    description: "输入、乘积锁存、结果写回",
  },
  {
    id: "dvu",
    title: "DVU",
    name: "迭代除法",
    routes: ["div"],
    description: "锁存输入、32 轮迭代、商与余数",
  },
  {
    id: "csr",
    title: "CSR",
    name: "系统寄存器",
    routes: ["csrrw"],
    description: "区分旧值读取与新值写入",
  },
  {
    id: "lsu",
    title: "LSU",
    name: "访存的不同分支",
    routes: ["lw", "sw", "lw-misaligned"],
    description: "Load、Store 与非对齐访问",
  },
];
export const futureLearningFeatures = [
  {
    id: "trap",
    title: "完整异常处理",
    detail:
      "异常入口、CSR 更新、处理程序与返回；当前仅开放 LSU 非对齐检测与捕获。",
  },
  {
    id: "interrupt",
    title: "中断处理",
    detail: "中断到达、指令边界、响应与恢复。",
  },
  {
    id: "hazards",
    title: "多指令与相关性",
    detail: "RAW / WAW、Scoreboard 等待、派发门控与流水重叠。",
  },
  {
    id: "memory-system",
    title: "存储系统内部",
    detail: "TCM、Router、Cache 与 AXI 的内部交互；当前场景折叠端口环境。",
  },
  {
    id: "fetch-backpressure",
    title: "IFU 反压与重定向细节",
    detail: "pending / skid / hold 的连续指令与阻塞行为。",
  },
];
