// Two consecutive 32-bit words share one physical row. Smaller upstream
// unit-test instances use the low rows of the same silicon macro.
module wide_cache_bank #(parameter integer ADDR_WIDTH = 9) (
    input clk, enable, write,
    input [ADDR_WIDTH-1:0] addr,
    input [31:0] wdata,
    input [3:0] wmask,
    output [31:0] rdata
);
    localparam integer ROW_BITS = `CACHE_ROW_BITS;
    wire [ROW_BITS-1:0] row = {{(ROW_BITS+1-ADDR_WIDTH){1'b0}},addr[ADDR_WIDTH-1:1]};
    wire [31:0] mask = {{8{wmask[3]}},{8{wmask[2]}},{8{wmask[1]}},{8{wmask[0]}}};
    wire [63:0] web = ~(addr[0] ? {mask,32'b0} : {32'b0,mask});
    wire [63:0] q;
    `CACHE_DATA_MACRO u_sram (
        .CLK(clk), .CEB(!enable), .GWEB(!write), .WEB(web),
        .A(row), .D({wdata,wdata}), .Q(q), .MAR(4'b0), .MARE(1'b0)
    );

    // Expose Q in the read cycle without adding latency. Save that read
    // before a subsequent write can change Q, including a write to its row.
    reg read_q, high_q;
    reg [31:0] last_read;
    wire [31:0] selected = high_q ? q[63:32] : q[31:0];
    always @(posedge clk) begin
        read_q <= enable && !write;
        if (enable && !write) high_q <= addr[0];
        if (read_q) last_read <= selected;
    end
    assign rdata = read_q ? selected : last_read;
endmodule
