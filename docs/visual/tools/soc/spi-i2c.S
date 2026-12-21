// Read back PSOC, exchange a byte in SPI mode 0 and address an empty I2C bus.
    .option norvc
    .text
    .globl _start
_start:
    lui   s0, 0x0f002
    lui   t0, 0x1000f
    lw    a0, 16(t0)             // SYSCTRL.ID
    li    t1, 0x50534f43
    bne   a0, t1, failed
    sw    a0, 12(t0)
    lw    t2, 12(t0)             // SCRATCH
    bne   t2, a0, failed
    sw    a0, 4(s0)

    lui   s1, 0x10003
    li    s2, 1
    li    s3, 0x5a
    sw    s3, 0(s1)
    sw    s2, 20(s1)             // DIVIDER
    sw    s2, 24(s1)             // SS0 low
    li    t0, 0x1508             // IE | TX_NEG | GO_BSY | 8, sample on rising edges
    sw    t0, 16(s1)
spi_wait:
    lw    t0, 16(s1)
    andi  t0, t0, 0x100
    bnez  t0, spi_wait
    lbu   a1, 0(s1)              // low byte of the 128-bit shift register
    bne   a1, s3, failed
    lui   t1, 0x0c001
    lw    t2, 0(t1)              // PLIC pending register reserves bit 0
    andi  t2, t2, 0x10
    beqz  t2, failed
    sw    zero, 16(s1)           // clear SPI source
    sw    zero, 24(s1)
    sw    a1, 8(s0)

    lui   s1, 0x10004
    sw    s2, 0(s1)              // PRER
    li    t0, 0xc0
    sw    t0, 4(s1)              // EN | IEN
    li    t0, 0x4e
    sw    t0, 8(s1)              // 0x27, write
    li    t0, 0x90
    sw    t0, 12(s1)             // STA | WR
address_wait:
    lw    a2, 12(s1)
    andi  t0, a2, 2
    bnez  t0, address_wait
    li    t0, 0xc1               // RxACK (NACK) | BUSY | IF
    bne   a2, t0, failed
    li    t0, 0x40
    sw    t0, 12(s1)             // STO
stop_wait:
    lw    t1, 12(s1)
    andi  t0, t1, 2
    bnez  t0, stop_wait
    li    t0, 0x81               // BUSY cleared
    bne   t1, t0, failed
    sw    s2, 12(s1)             // IACK
    sw    zero, 4(s1)
    sw    a2, 12(s0)
    sw    s2, 0(s0)
done:
    j     done
failed:
    j     failed
