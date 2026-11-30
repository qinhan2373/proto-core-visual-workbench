# Proto-Core 多周期 CPU 可视化工作台

在公开包根目录运行以下命令，然后打开[首页](http://localhost:8000/)或[多周期工作台](http://localhost:8000/docs/visual/multi-cycle.html)或[多周期模块图鉴](http://localhost:8000/interactive/proto-core-visual-lab/#catalog/multi)。

```sh
python3 -m http.server 8000 --bind 127.0.0.1
```

## 五个精选场景

打开顶栏「精选场景」，可用引导条的箭头连续体验。拖动周期滑块即可自由探索。

| 场景 | 观察点 |
|---|---|
| ALU 常规计算 · T26 | 看 `li t0,21` 的操作数进入 ALU，结果为 `0x15`。 |
| 寄存器写回 · T27 | Regfile 写入 `t0 ← 0x15`，PC 更新到下一条。 |
| 多周期除法 · T58 | DIV 显示 `16/32`，核心等待 `div_done`，本拍没有总线传输。 |
| 异常接管 · With Traps T42 | 跟随 `ecall` 的异常原因 `0xb` 和 `mtvec` 转向。 |
| 关键时序 → RTL | 观察默认 OpenSTA 报告的最差路径，点击路径节点核对引脚、时序和对应 RTL 行。 |

点击模块可查看角色、本拍变化和关键信号。展开「RTL 采样明细」可钉选值。用「复制链接」分享当前视角；自有程序的接收者还需在浏览器选择相同的 trace 文件。

## 采集自有程序

准备 Python 3、Git、Icarus Verilog（含 `iverilog-vpi`），以及与 [topology.json](docs/visual/data/multi-cycle/topology.json) 中 `revision` 一致的 [Proto-Core RTL](https://github.com/openecos-projects/proto-core)。汇编输入需要 RISC-V GCC，也可使用已链接的 RV32IM 裸机 ELF。

```sh
python3 docs/visual/tools/capture_multi.py docs/visual/programs/multi-sum.S \
  --rtl /path/to/proto-core --verify-wave -o /tmp/multi-sum.trace.json
```

`--verify-wave` 用同次运行的 VCD 波形逐拍核对导出值。在「轨迹 → 导入 JSON」选择生成的文件，使用回放查看每条指令。

## 离线核验时序

保持本地静态服务运行即可断开外网。打开「时序」，选择阶段、PVT、Setup/Hold 和路径，核对 Arrival、Required、Slack，再点路径节点对照本地源码摘录。报告保留了对应 RTL 版本和来源，完整上游源码链接在联网时可访问。导入程序会改变执行轨迹，STA 报告对应的综合版本和工况由报告本身记录。

内网更新时替换整份公开包，并让入口 HTML 每次刷新重新验证。导出的脚本、样式与采样资源使用同一个内容版本号。
