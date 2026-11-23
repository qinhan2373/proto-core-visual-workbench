    .option norelax
    .section .text.init
    .globl _start
_start:
    la   t0, handler
    csrw mtvec, t0
    ecall
    li   t1, 11                  # Machine-mode ECALL
    bne  t2, t1, fail
    bnez t4, fail                # mtval = 0

    lui  s0, 0x80100
    li   s1, 42
    sw   s1, 4(s0)
    addi s2, s0, 6
    lw   s1, 0(s2)              # Misaligned word load; s1 must keep 42
    li   t1, 4
    bne  t2, t1, fail
    bne  t4, s2, fail            # mtval holds the faulting address
    li   t5, 42
    bne  s1, t5, fail

    addi s2, s0, 5
    sh   s1, 0(s2)              # Misaligned halfword store
    li   t1, 6
    bne  t2, t1, fail
    bne  t4, s2, fail
    lw   t5, 4(s0)
    bne  t5, s1, fail            # The original word is intact

    .word 0xffffffff            # Illegal instruction; mtval holds the word
    li   t1, 2
    bne  t2, t1, fail
    li   t5, -1
    bne  t4, t5, fail
    li   a0, 1
    j    report

handler:
    csrr t2, mcause
    csrr t3, mepc
    csrr t4, mtval
    addi t3, t3, 4              # All instructions in this image are 32-bit
    csrw mepc, t3
    mret

fail:
    li   a0, 3
report:
    lui  s0, 0x80100
    sw   a0, 0(s0)
    j    report
