/* Three dirty lines in one two-way set force a writeback and a refill.
   Read the first word back from external memory before signalling pass. */
.section .text.init
.globl _start
_start:
    li s0, 0x80100000
    addi s1, s0, 128
    li s2, 2048
    li t0, 0x12345678
    sw t0, 0(s1)
    add s1, s1, s2
    li t1, 0x23456789
    sw t1, 0(s1)
    add s1, s1, s2
    li t1, 0x3456789a
    sw t1, 0(s1)
    lw t2, 128(s0)
    li t1, 1
    beq t2, t0, finish
    li t1, 3
finish:
    sw t1, 0(s0)
1:  j 1b

.section .data
.balign 32
    .zero 4352
