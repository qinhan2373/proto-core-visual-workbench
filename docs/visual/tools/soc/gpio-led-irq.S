// A pushbutton acknowledges the display. Only the handler sets s3.
    .option norvc
    .text
    .globl _start
_start:
    lui   s0, 0x10002
    li    t0, 0xa5
    sw    t0, 0(s0)
    li    t0, 0x2026
    sw    t0, 8(s0)
    li    s1, 1
    lui   t0, 0x0c000
    sw    s1, 12(t0)             // priority[3]
    lui   s2, 0x0c200
    sw    zero, 0(s2)            // threshold
    lui   t0, 0x0c002
    li    t1, 8
    sw    t1, 0(t0)              // enable IRQ3
    sw    s1, 16(s0)             // clear button pending (W1C)
    sw    s1, 20(s0)
    la    t0, handler
    csrw  mtvec, t0
    li    s3, 0
    li    t0, 0x800
    csrs  mie, t0
    csrsi mstatus, 8
wait:
    beqz  s3, wait
    li    t0, 0xff
    sw    t0, 0(s0)
    sw    s1, 8(s0)
    lui   t0, 0x0f002
    sw    s1, 0(t0)
done:
    j     done

handler:
    lw    t0, 4(s2)              // claim
    li    t1, 3
    bne   t0, t1, failed
    sw    s1, 16(s0)             // clear source before completion
    sw    t0, 4(s2)
    li    s3, 1
    mret
failed:
    j     failed
