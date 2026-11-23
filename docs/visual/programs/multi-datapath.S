    .option norelax
    .section .text.init
    .globl _start
_start:
    li   t0, 21
    li   t1, 3
    mul  t2, t0, t1
    div  t3, t2, t1
    lui  s0, 0x80100            # DTCM; offset 0 is the tohost mailbox
    sw   t3, 4(s0)
    lw   t4, 4(s0)
    bne  t4, t0, fail

    li   a1, 3
    jal  ra, sum_multiples      # a0 = 21 + 42 + 63 = 126
    li   t5, 126
    bne  a0, t5, fail

    # -252 is 0xff04 as a halfword. Read the same bytes four ways.
    slli t0, a0, 1
    neg  t0, t0
    sh   t0, 8(s0)
    lh   t1, 8(s0)
    lhu  t2, 8(s0)
    lb   t3, 9(s0)
    lbu  t4, 9(s0)
    bne  t0, t1, fail
    srli t2, t2, 8
    bne  t2, t4, fail
    sub  t5, t4, t3            # 255 - (-1) = 256
    li   t6, 256
    bne  t5, t6, fail

    # Set and clear the low bit of mscratch. rd receives the old value.
    csrw   mscratch, a0
    csrrsi t0, mscratch, 1
    csrrci t1, mscratch, 1
    csrr   t2, mscratch
    bne    t0, a0, fail
    bne    t2, a0, fail
    sub    t1, t1, t0          # 127 - 126 = 1
    li     a0, 1
    bne    t1, a0, fail
    j      report

sum_multiples:
    li   t0, 0
    li   a0, 0
loop:
    add  t0, t0, t4
    add  a0, a0, t0
    addi a1, a1, -1
    bnez a1, loop
    ret

fail:
    li   a0, 3
report:
    sw   a0, 0(s0)
    j    report
