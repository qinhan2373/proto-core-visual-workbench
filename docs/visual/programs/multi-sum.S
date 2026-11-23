    .section .text.init
    .globl _start
_start:
    la   t0, numbers
    li   t1, 3
    li   a0, 0
loop:
    lw   t2, 0(t0)
    add  a0, a0, t2
    addi t0, t0, 4
    addi t1, t1, -1
    bnez t1, loop

    # a0 (x10) holds the sum, 12. Report the check to the testbench.
    li   t2, 12
    li   t3, 1
    beq  a0, t2, done
    li   t3, 3
done:
    la   t0, tohost
    sw   t3, 0(t0)
    j    done

    .section .rodata
    .balign 4
numbers:
    .word 3, 4, 5
