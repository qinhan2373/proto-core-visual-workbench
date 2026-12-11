# Proto-SoC post-synthesis timing

Run on Linux with the locked, clean RTL trees, ICS55 LLSC H7CL, ECOSFactory SRAM libraries,
Icarus, Verilator, Yosys/ABC, OpenSTA, Python 3.10+ and Node. Keep BUILD outside the repository.
Use a fresh build directory for each run. The scripts read the original trees and never patch them.

```sh
export SOC=/path/to/proto-soc CORE=/path/to/proto-core
export MACROS=/path/to/ics55_sram_macros PDK=/path/to/icsprout55-pdk
export BUILD="$(mktemp -d)"
python3 docs/visual/tools/soc/build_soc.py all --soc "$SOC" --core "$CORE" \
  --macros "$MACROS" --pdk "$PDK" --build "$BUILD" --jobs 3
node docs/visual/tools/check_soc_sta.mjs --native
```

The driver accepts `verify`, `synth`, `sta`, and `export` as individual stages. Set
`--only <design>` for a single synth or STA run. Export needs all designs. Run the checker
without `--native` for a distribution-only audit. File hashes identify a particular run.
Absolute paths and tool logs can change their digests on a rebuild.

## Testbench and mapping

* The original bench is designed for Verilator. Both concurrent masters call the static
  `pick` task on the same edge. Icarus needs private task arguments. The generated bench
  changes only that task's lifetime and appends a response monitor. Both builds must pass
  the upstream scoreboard and have identical cycle samples. A second test runs the untouched
  upstream reference bench under Verilator, captures its input/output pairs and checks them
  against the vendor model under four-state Icarus. Counts can differ between simulator schedules.
  The vendor model may flag CEB before the first synchronous reset takes effect. The log is retained.
* The name adapters preserve active-low masks and macro pins. Standard cells map at SS, using
  ABC buffering and sizing with BUFX4H7L and 10 fF. The two-FF reset synchronizer has no
  combinational cone to map. The clocks under test are 40 MHz and 100 MHz. Both use the
  same 40 MHz netlist and peripheral timer parameters. No firmware is loaded into the 64 B
  boot interface. Its synthesized read-only shell area excludes any programmed ROM macro.
* Top uses a 32-bit master. The standalone downsizer evaluates 64 to 32 bits. Do not sum
  the IP areas to infer the integrated top. The NOR controller's response and APB buffers
  remain standard-cell storage, as in the locked design.

## Reading the reports

`timing.json` groups `designs[name].scenarios["40-ss"].setup` and `.hold` by query.
`all` includes timed ports. `reg2reg` includes the hard SRAMs. Standalone IP boundaries
use 0–0.5 ns synchronous budgets for block comparison. Top uses `protosoc.sdc` instead.
Equivalent MHz is 1000 divided by (period in ns minus setup slack). It says nothing about
hold closure. This is a pre-layout study with ideal clock distribution, without pad,
package or extracted routing delay.

The top-level `direct_*` queries constrain both endpoint hierarchies. `core` here means the
entire u_top subsystem. DMA transfers also cross the Xbar S1 interface. Other bus queries
measure any register path crossing the named boundary in the specified direction. Shared
ready and arbitration logic can put the worst endpoints in other devices. Path pins are
checked against the mapped netlist. Each endpoint indexes `designs[name].rtl` for its
source line. Array-read address FFs use their array declaration. Recoded FSM bits use
the state declaration without assuming RTL bit identity.

`sdc-rules.json` has one primary class per port bit. Clock and electrical rules report the
global checked population, which overlaps the individual I/O groups. Exceptions have null
slack. Six timed outputs have no data transition in this configuration. CKE stays high,
CS stays active, NOR IO[3:1] drive ones and NOR OE[1] stays low. The spare mem_* outputs
are tied off. The raw check_setup output lists intentionally exempt pins. Recovery/removal,
CDC, slew, fanout repair and board signoff need separate review.

For serial I/O the budgets use [W25Q128JV AC characteristics](https://www.mouser.com/catalog/specsheets/Winbond-Electronics-Corporation_W25Q128JV_Series.pdf#page=66)
and an example [default-speed memory card](https://project-homedo.oss-cn-shanghai.aliyuncs.com/product_attachment/100548093_Lexar%20microSD%20Card%20Product%20Specification_Commercial_OEM%2032GB~128GB.pdf#page=11).
Allow 0–0.5 ns for board routing. These are system-cycle design envelopes. No actual PCB
delay measurements, fixed serial divider or SCK-relative multicycle exceptions are assumed.
Validate against the attached part, selected protocol mode and measured board skew before signoff.
