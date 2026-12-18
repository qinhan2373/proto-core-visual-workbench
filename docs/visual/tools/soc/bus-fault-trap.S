// Probe an unmapped AXI target and an absent APB device, then verify
// the exception log and prove that SRAM is still usable.
    .option norvc
    .text
    .globl _start
_start:
    lui   s0, 0x0f002
    mv    s1, s0
    la    t0, handler
    csrw  mtvec, t0
    lui   s2, 0x90000
    lui   s3, 0x10006
    lw    a0, 0(s2)              // DECERR
    sw    s2, 0(s3)              // SLVERR

    lw    t0, 4(s0)
    li    t1, 5
    bne   t0, t1, stop
    lw    t0, 8(s0)
    bne   t0, s2, stop
    lw    t0, 12(s0)
    li    t1, 7
    bne   t0, t1, stop
    lw    t0, 16(s0)
    bne   t0, s3, stop
    li    t0, 0x5a5
    sw    t0, 20(s0)
    lw    t1, 20(s0)
    bne   t0, t1, stop
    li    t0, 1
    sw    t0, 0(s0)
stop:                            // PASS is determined only by the mailbox
    j     stop

handler:
    csrr  t0, mcause
    csrr  t1, mtval
    sw    t0, 4(s1)
    sw    t1, 8(s1)
    addi  s1, s1, 8
    csrr  t0, mepc
    addi  t0, t0, 4             // all instructions are 32 bits
    csrw  mepc, t0
    mret
