# Proto-Core RTL 可视化工作台

面向 RISC-V 处理器核（RV32IM）的交互式 RTL 轨迹与静态时序可视化工具，目前包含 **Single-Issue（单发射流水线）** 与 **Multi-Cycle（多周期）** 两套工作台。页面基于真实 RTL 仿真波形和 OpenSTA 报告生成，纯静态部署，无需后端服务。

## 快速打开

在仓库根目录起一个静态 HTTP 服务即可：

```sh
python3 -m http.server 8000 --bind 127.0.0.1
```

主要入口：

- 首页门户：`http://localhost:8000/`（自动跳转至 `interactive/proto-core-visual-lab/`）
- 单发射工作台：`http://localhost:8000/docs/visual/single-issue.html`
- 多周期工作台：`http://localhost:8000/docs/visual/multi-cycle.html`
- 模块图鉴：`http://localhost:8000/interactive/proto-core-visual-lab/#catalog/single` / `#catalog/multi`

## 评审推荐看点

如果是第一次打开，可以直接看下面几个典型拍点：

### Single-Issue（单发射）

| 位置 | 看什么 |
|---|---|
| `Datapath · T28` | 多指令并发在轨、悬停指令聚焦路径；双击写回指令可逐步查看 `Regfile → ALU → wb0 → Regfile` 两跳写回。 |
| `Datapath · T48` | `DVU` 多周期迭代除法进度（`N/32`）、核内阻塞反馈线，以及右侧 `Dispatch Control` 状态。 |
| `Trap · T31` | 异常触发后的 `TRAP` 重定向、`GATE` 触发链，以及 230 拍轨迹的七类周期占比。 |
| `时序` 模式 | 12 组工况（Synth / Routed × SS / TT / FF × Setup / Hold）下的 OpenSTA 关键路径、节点延时与 RTL 源码行联动。 |

### Multi-Cycle（多周期）

| 位置 | 看什么 |
|---|---|
| `T26 / T27` | `li t0, 21` 经 ALU 算出 `0x15` 并写回 `Regfile`，同时更新 `PC`。 |
| `T58` | `DIV` 处于迭代计算（`16/32`），核心等待 `div_done`。 |
| `With Traps · T42` | `ecall` 触发异常，记录 `mcause = 0xb` 并跳转到 `mtvec`。 |
| `时序` 模式 | 默认 OpenSTA 最差路径，点选路径节点可核对引脚到达时间、Slack 与本地 RTL 源码。 |

## 常用交互

- **画布与检视**：滚轮缩放、拖拽平移；点击任意模块或连线查看信号值、角色说明和历史窗口，在「RTL 采样明细」里可钉选关心的信号。
- **指令库**：在内置程序中点顶栏「回放」，可按类别选择 60 种指令的真实执行记录。「返回程序」恢复原轨迹与周期。
- **当前程序回放**：双击指令列表或时间轴中的一条指令，可查看该次执行的逐拍动作。导入自己的 JSON 后，顶栏「回放」也使用该程序。
- **视角分享与自有轨迹**：顶栏「复制链接」可把当前视图与拍数发给同事；也可以通过「轨迹 → 导入 JSON」加载本地采集的仿真轨迹。
- **双语与主题**：右上角支持中/英文与浅色/暗色实时切换。

## 采集自有程序轨迹

依赖：Python 3、Git、Icarus Verilog（含 `iverilog-vpi`）、`riscv64-linux-gnu-gcc`，以及与对应 `topology.json` 中 `revision` 一致的上游 [Proto-Core RTL](https://github.com/openecos-projects/proto-core) 仓库。

**Single-Issue**（`split-cache-4k`，对应 [docs/visual/data/single-issue/topology.json](docs/visual/data/single-issue/topology.json)）：

```sh
python3 docs/visual/tools/capture_single.py docs/visual/programs/multi-datapath.S \
  --rtl /path/to/proto-core -o /tmp/single-datapath.trace.json
```

**Multi-Cycle**（对应 [docs/visual/data/multi-cycle/topology.json](docs/visual/data/multi-cycle/topology.json)）：

```sh
python3 docs/visual/tools/capture_multi.py docs/visual/programs/multi-sum.S \
  --rtl /path/to/proto-core --verify-wave -o /tmp/multi-sum.trace.json
```

生成的 JSON 可直接在对应工作台的「轨迹 → 导入 JSON」中加载查看。

### 复现指令库

两套核使用同一份 `docs/visual/programs/rv32im-isa-replay.S`。在上述采集命令中换用该程序并加 `--isa-replay`，Multi-Cycle 另加 `--max-cycles 4000 --verify-wave`。专用测试台启用架构断点异常（`EBREAK_HALT=0`），程序核对运算结果、内存和异常原因后报告 `tohost=1`。选择器按 ELF 中的 `isa_*` 符号及实际执行记录定位示例。运行 `node docs/visual/tools/check_isa_replay.mjs` 可复核两份轨迹。

## 静态部署说明

- 整个仓库即为静态站点包，所有入口均使用相对路径，可直接部署到内网 Nginx、对象存储或 GitHub Pages 子路径，离线环境同样可用（仅「查看上游完整源码」的外链需联网）。
- 版本更新时整包替换；入口 HTML 已声明 `Cache-Control: no-cache`，建议在静态服务器侧也对 `.html` 保持刷新校验，避免浏览器命中旧入口缓存。

本地生成工具为 Git 和版本探测设置 30 秒期限，为短编译及仿真设置 120–180 秒期限，为较大的 Make 或 Verilator 构建设置 1200 秒期限。综合通常为 900 秒。单发射 OpenROAD 布线的期限为带 SRAM 宏的 top 7200 秒、core-only 1800 秒。OpenSTA 通常为 300 秒，带 SRAM 宏的单发射 top 为 900 秒。工具子进程使用独立 POSIX 进程组或 Windows Job Object，超时会报告原命令及期限。Windows 需要系统支持在创建进程时通过 `PROC_THREAD_ATTRIBUTE_JOB_LIST` 原子绑定独立 Job，且允许当前进程所在 Job 下的嵌套绑定。绑定不可用时工具启动失败。
