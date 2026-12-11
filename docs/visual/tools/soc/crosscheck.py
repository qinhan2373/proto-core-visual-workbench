"""Replay the upstream Verilator bench's exact reference transactions in Icarus."""
import re
from build_soc import HERE, MAIN_RAM, macro_files, run, save, sha

STIMULUS = "awvalid,awaddr,awlen,awsize,wvalid,wdata,wstrb,wlast,bready,arvalid,araddr,arlen,arsize,rready"
RESPONSE = ("awready,wready,arready,rvalid,bvalid,rvalid ? rdata : 32'd0,"
            "rvalid ? rid : 5'd0,bvalid ? bid : 5'd0,bvalid ? bresp : 2'd0,"
            "rvalid ? rresp : 2'd0,rvalid && rlast")


def verify(a):
    path = a.build / "equivalence"
    path.mkdir(exist_ok=True, parents=True)
    tb = a.soc / "tb/axi_ram_sp_vtb.v"
    dut = a.soc / "rtl/mem/axi_ram_sp.v"
    # Observe the original testbench without touching pick(), either master
    # or the checker. Only assertion-qualified outputs are compared.
    signals = set(re.findall(r"\b[a-z]\w*", STIMULUS+","+RESPONSE)) - {"d0"}

    def observe(s):
        return re.sub(r"\b[a-z]\w*", lambda m: "tb."+m[0] if m[0] in signals else m[0], s)

    (path / "observe.sv").write_text(chr(96)+"""timescale 1ns/1ps
module observe;
    axi_ram_sp_vtb tb();
    bit started;
    always @(posedge tb.clk) if (started || tb.awvalid) begin
        started <= 1;
        $display("VECTOR %b %b", {""" + observe(STIMULUS) + "}, {" + observe(RESPONSE) + """});
    end
endmodule
""")
    run(["verilator", "--binary", "--timing", "-j", "2", "-Wno-fatal", "-Wno-lint", "-Wno-style",
         "--top-module", "observe", "--Mdir", "observe-vl", dut, tb, "observe.sv"], path, "observe.compile")
    run(["observe-vl/Vobserve"], path, "observe.log")
    log = (path / "observe.log").read_text().splitlines()
    vectors = [x[7:] for x in log if x.startswith("VECTOR ")]
    assert "PASS" in log and not any(x.startswith("FAIL") for x in log) and vectors
    (path / "transactions.txt").write_text("\n".join(vectors)+"\n")
    raw = tb.read_text()
    ports = raw[raw.index("    reg         awvalid"):raw.index("    reg [7:0] model")]
    # Reuse exactly the upstream parameters and port wiring in temporary files.
    params = raw[raw.index("    localparam"):raw.index("    reg clk")]
    (path / "compare.sv").write_text(chr(96)+"""timescale 1ns/1ps
module compare;
    reg clk=0, rst=1;
""" + params + ports + """
    integer fd, cycles=0;
    reg [128:0] stimulus;
    reg [51:0] expected;
    initial begin
        fd=$fopen("transactions.txt", "r");
        repeat (5) begin #5 clk=1; #5 clk=0; end
        rst=0;
        while ($fscanf(fd, "%b %b", stimulus, expected)==2) begin
            {""" + STIMULUS + """}=stimulus;
            #5;
            if ({""" + RESPONSE + """} !== expected)
                $fatal(1,"AXI divergence at vector %d", cycles);
            clk=1;
            #5 clk=0;
            cycles=cycles+1;
        end
        $display("PASS %0d",cycles);
        $finish;
    end
endmodule
""")
    run(["iverilog", "-g2012", "-DPROTOSOC_SRAM_ICS55", "-s", "compare", "-o", "compare.vvp",
         dut, HERE / "soc_sram_shim.v", macro_files(a, MAIN_RAM)["model"], "compare.sv"], path, "compare.compile")
    run(["vvp", "compare.vvp"], path, "compare.log")
    assert f"PASS {len(vectors)}" in (path / "compare.log").read_text().splitlines()
    save(path / "crosscheck.json", dict(cycles=len(vectors), transactions_sha256=sha(path / "transactions.txt"),
                                        coverage=next(x for x in log if x.startswith("coverage:"))))
