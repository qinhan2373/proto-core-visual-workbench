// Each transfer covers four words at the bottom of a 64-byte TCM.
    .option norvc
    .macro wait_done
1:  lw    t0, 16(s0)
    bne   t0, s2, 1b             // DONE only, no BUSY or ERR
    .endm

    .text
    .globl _start
_start:
    lui   s0, 0x1000e
    lui   s6, %hi(image)         // page-aligned load address
    lui   s3, 0x80000
    li    t0, 16
    li    s1, 1
    sw    s6, 0(s0)
    sw    s3, 4(s0)
    sw    t0, 8(s0)              // LEN persists across all three transfers

    li    s2, 2
    lui   s4, 0x0f002
    lui   s5, 0x80100
    sw    s1, 12(s0)
    wait_done
    sw    s2, 16(s0)             // W1C
    fence.i                      // resume at the start of a fresh cache line

    li    a0, 7
    jalr  ra, 0(s3)
    li    t0, 26
    bne   a0, t0, failed
    sw    a0, 4(s4)
    addi  s6, s6, -16            // pattern immediately precedes image
    sw    s6, 0(s0)
    sw    s5, 4(s0)

    sw    s1, 12(s0)
    wait_done
    // The pattern is a miniature address map. Check the two local reads
    // against the base registers, then verify all four DMA results in SRAM.
    lw    t2, 0(s5)
    bne   t2, s3, failed
    lw    t2, 12(s5)
    bne   t2, s0, failed
    sw    s5, 0(s0)
    addi  t0, s4, 8
    sw    t0, 4(s0)
    sw    s1, 12(s0)             // START also clears the previous DONE
    wait_done

    lw    t2, 8(s4)
    bne   t2, s3, failed
    lw    t2, 12(s4)
    bne   t2, s5, failed
    lw    t2, 16(s4)
    bne   t2, s4, failed
    lw    t2, 20(s4)
    bne   t2, s0, failed
    sw    s1, 0(s4)
done:
    j     done
failed:
    j     failed

    .section .rodata
pattern:
    .word 0x80000000, 0x80100000, 0x0f002000, 0x1000e000

// Linked for execution in ITCM, loaded in SRAM at the linker symbol image.
    .section .itcm,"ax"
triple_plus_five:
    slli  t0, a0, 1
    add   a0, a0, t0
    addi  a0, a0, 5
    ret
