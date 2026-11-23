# Proto-Core Visual Workbench

Explore the Proto-Core RTL datapath, trace signals cycle by cycle, and inspect critical timing paths.

The workbench includes two views of the multi-cycle core. Use the base datapath to follow an instruction from fetch to writeback. Switch to the exception view to see how the core handles a trap. Both views include recorded programs you can replay in your browser.

## Run locally

From the repository root, start a static server with Python 3.

```sh
python3 -m http.server 8000 --bind 127.0.0.1
```

Open the [workbench](http://localhost:8000/) to explore the core, or browse the [module catalog](http://localhost:8000/interactive/proto-core-visual-lab/#catalog) for shared module roles. The [Multi tab](http://localhost:8000/interactive/proto-core-visual-lab/#catalog/multi) shows logic, registers and interfaces specific to this core. Search for a shared module such as Regfile, or expand the shared module index, to inspect its multi-cycle RTL port bindings.

## Explore the datapath

- Select a module to inspect its state, or select a wire bundle to see the signals it carries. Step through a recorded instruction to see which modules and connections are active in each cycle.
- Drag the canvas to pan and scroll to zoom. To rearrange the diagram, open **Layout** and enable **Move modules**. Use **Export layout JSON** to save your layout or **Import layout JSON** to restore it.
- Open **Timing** and select a path step to read its RTL in the inspector. The highlighted lines show the mapped statement, with surrounding code for context. These excerpts work offline. The file link opens the same lines at the pinned upstream commit and requires access to that repository.

## Capture your own program

The capture tool runs a program on the multi-cycle RTL and exports a trace for the workbench. You need Python 3, Git, Icarus Verilog (including `iverilog-vpi`), and a [Proto-Core](https://github.com/openecos-projects/proto-core) checkout at the commit identified by `revision` in the [topology file](docs/visual/data/multi-cycle/topology.json).

To try the bundled [sum program](docs/visual/programs/multi-sum.S), run the following command from the repository root. Replace `/path/to/proto-core` with your RTL checkout. Assembly inputs require a RISC-V GCC toolchain. You can also supply a linked RV32IM bare-metal ELF.

```sh
python3 docs/visual/tools/capture_multi.py docs/visual/programs/multi-sum.S \
  --rtl /path/to/proto-core --verify-wave -o /tmp/multi-sum.trace.json
```

The optional `--verify-wave` flag compares the captured signal values against the VCD waveform from the same run, cycle by cycle. To replay the result, open the menu showing the current trace name and choose **Load trace JSON**.
