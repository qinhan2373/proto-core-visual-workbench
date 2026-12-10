// Pin-for-pin adapters for the SRAM names in the pinned Proto-Core RTL.
module TMHDSPZ055ABA_V0L0R0_512X64M4W0F1 (
    input CLK, CEB, GWEB, MARE,
    input [3:0] MAR,
    input [8:0] A,
    input [63:0] D, WEB,
    output [63:0] Q
);
    ics55_ecos_sram_512x64_m4 u_sram (
        .CLK(CLK), .CEB(CEB), .GWEB(GWEB), .MARE(MARE), .MAR(MAR),
        .A(A), .D(D), .WEB(WEB), .Q(Q)
    );
endmodule

module TM1PRFZ055ABA_V0L0R0_64X42M2W0F1 (
    input CLK, CEB, GWEB, MARE,
    input [3:0] MAR,
    input [5:0] A,
    input [41:0] D, WEB,
    output [41:0] Q
);
    ics55_ecos_sram_64x42_m4 u_sram (
        .CLK(CLK), .CEB(CEB), .GWEB(GWEB), .MARE(MARE), .MAR(MAR),
        .A(A), .D(D), .WEB(WEB), .Q(Q)
    );
endmodule
