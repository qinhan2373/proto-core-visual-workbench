# Vis Flow

Vis Flow 是用于学习 Proto-Core 多周期处理器的交互式 RTL 工作台。可以从架构图选择模块和连线，逐拍查看示例程序中的寄存器、信号和写回结果，也可以编辑布局并导出 JSON。

## 本地启动

在仓库根目录运行以下命令，然后用浏览器打开 [多周期工作台](http://localhost:8000/)。

```sh
python3 -m http.server 8000 --bind 127.0.0.1
```

| 页面 | 主要用途 |
| --- | --- |
| [Multi-Cycle](docs/visual/multi-cycle.html) | 切换基础数据通路与异常视图，观察各周期参与传输的模块和信号 |
| [模块图鉴](interactive/proto-core-visual-lab/index.html#catalog) | 查找模块职责、接口与对应的 RTL 位置 |

在架构图中点击模块查看状态，点击线束查看信号。拖动画布平移，滚轮缩放。用程序面板选择指令或周期，对照图中的活动路径。在 Layout 菜单勾选 Move modules 可拖动模块，选择 Export layout JSON 可将布局保存到文件。

## 导入自己的多周期程序

采集工具需要 Python 3、Git、Icarus Verilog（含 `iverilog-vpi`）以及与页面匹配的 Proto-Core RTL 检出。读取 [拓扑文件](docs/visual/data/multi-cycle/topology.json) 的 `revision` 确认提交。使用 RV32 汇编输入时还需要 RISC-V GCC。也可直接传入已链接的 RV32IM 裸机 ELF。

```sh
python3 docs/visual/tools/capture_multi.py docs/visual/programs/multi-sum.S \
  --rtl /path/to/proto-core --verify-wave -o /tmp/multi-sum.trace.json
```

在多周期页的程序菜单中导入生成的 JSON。`--verify-wave` 会在采集时用同次运行的 VCD 逐拍比对。已有示例直接在浏览器中播放。

## 数据来源

多周期工作台记录了所用 RTL 的提交，回放数据来自该版本的仿真采样。RTL 项目见 [Proto-Core](https://github.com/openecos-projects/proto-core)。

工作台随附关键路径样例。选择有 RTL 映射的报告点可查看文件名和行号。源码链接指向 GitHub 上的固定提交，读者需要有权访问上游仓库。浏览架构、回放程序和查看时序样例均可在本地完成。
