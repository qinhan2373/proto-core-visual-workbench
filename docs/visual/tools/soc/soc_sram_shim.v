// Adapter for the 16 KiB SRAM. All masks and enables are active low.
module TMHDSPZ055ABA_V0L0R0_2048X64M8W0F1 (
    input CLK, CEB, GWEB, MARE,
    input [3:0] MAR,
    input [10:0] A,
    input [63:0] D, WEB,
    output [63:0] Q
);
    ics55_ecos_sram_2048x64_m8 u_sram (
        .CLK(CLK), .CEB(CEB), .GWEB(GWEB), .MARE(MARE), .MAR(MAR),
        .A(A), .D(D), .WEB(WEB), .Q(Q)
    );
endmodule
