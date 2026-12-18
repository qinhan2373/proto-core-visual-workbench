// Send a short console greeting. THRE means the FIFO emptied into the
// shifter, so the last byte may still be on the wire at PASS.
    .option norvc
    .text
    .globl _start
_start:
    lui   s0, 0x10000
    li    t0, 0x80
    sb    t0, 3(s0)              // LCR.DLAB
    li    s1, 1
    sb    s1, 0(s0)              // DLL
    sb    zero, 1(s0)            // DLM
    li    t0, 3
    sb    t0, 3(s0)              // 8N1, select THR

    li    a0, 'H'
    jal   ra, putc
    li    a0, 'I'
    jal   ra, putc
    li    a0, 10
    jal   ra, putc
drain:
    lbu   t0, 5(s0)
    andi  t0, t0, 0x20
    beqz  t0, drain              // LF dequeued, H and I fully transmitted
    lui   t1, 0x0f002
    sw    s1, 0(t1)
done:
    j     done

putc:
    lbu   t0, 5(s0)              // LSR.THRE
    andi  t0, t0, 0x20
    beqz  t0, putc
    sb    a0, 0(s0)
    ret
