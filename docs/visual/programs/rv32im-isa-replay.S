/* Each isa_* symbol marks one real instruction. Checks and setup have no
 * such symbols and never enter the picker. Both cores execute this ELF. */
    .option norvc
    .option norelax
    .section .text.init
    .globl _start
    .macro check reg, expected
    li t6, \expected
    bne \reg, t6, fail
    .endm

_start:
    la t0, trap_handler
    csrw mtvec, t0
    la s0, sample
    li t0, -13
    li t1, 5
    li s3, 0                  # Number of synchronous traps observed

isa_lui:
    lui a0, 0x84210
    check a0, 0x84210000
isa_auipc:
    auipc a0, 0
    la t2, isa_auipc
    bne a0, t2, fail
isa_jal:
    jal ra, jal_target
    j fail
jal_target:
    la t2, isa_jal+4
    bne ra, t2, fail
    la t3, jalr_target
isa_jalr:
    jalr ra, 0(t3)
    j fail
jalr_target:
    la t2, isa_jalr+4
    bne ra, t2, fail
isa_beq:
    beq t1, t1, 1f
    j fail
1:
isa_bne:
    bne t0, t1, 1f
    j fail
1:
isa_blt:
    blt t0, t1, 1f
    j fail
1:
isa_bge:
    bge t1, t0, 1f
    j fail
1:
isa_bltu:
    bltu t1, t0, 1f
    j fail
1:
isa_bgeu:
    bgeu t0, t1, 1f
    j fail
1:

isa_lb:
    lb a0, 0(s0)
    check a0, -127
isa_lh:
    lh a0, 0(s0)
    check a0, -32639
isa_lw:
    lw a0, 0(s0)
    check a0, 0x75318081
isa_lbu:
    lbu a0, 0(s0)
    check a0, 129
isa_lhu:
    lhu a0, 0(s0)
    check a0, 0x8081
    li t2, 0x1234abcd
isa_sb:
    sb t2, 4(s0)
    lbu a0, 4(s0)
    check a0, 0xcd
isa_sh:
    sh t2, 6(s0)
    lhu a0, 6(s0)
    check a0, 0xabcd
isa_sw:
    sw t2, 8(s0)
    lw a0, 8(s0)
    check a0, 0x1234abcd

isa_addi:
    addi a0, t0, 5
    check a0, -8
isa_slti:
    slti a0, t0, 5
    check a0, 1
isa_sltiu:
    sltiu a0, t0, 5
    check a0, 0
isa_xori:
    xori a0, t0, 5
    check a0, -10
isa_ori:
    ori a0, t0, 5
    check a0, -9
isa_andi:
    andi a0, t0, 5
    check a0, 1
isa_slli:
    slli a0, t0, 5
    check a0, 0xfffffe60
isa_srli:
    srli a0, t0, 5
    check a0, 0x07ffffff
isa_srai:
    srai a0, t0, 5
    check a0, -1
isa_add:
    add a0, t0, t1
    check a0, -8
isa_sub:
    sub a0, t0, t1
    check a0, -18
isa_sll:
    sll a0, t0, t1
    check a0, 0xfffffe60
isa_slt:
    slt a0, t0, t1
    check a0, 1
isa_sltu:
    sltu a0, t0, t1
    check a0, 0
isa_xor:
    xor a0, t0, t1
    check a0, -10
isa_srl:
    srl a0, t0, t1
    check a0, 0x07ffffff
isa_sra:
    sra a0, t0, t1
    check a0, -1
isa_or:
    or a0, t0, t1
    check a0, -9
isa_and:
    and a0, t0, t1
    check a0, 1

    li t0, 0x80000005
    li t1, 0xfffffff9
isa_mul:
    mul a0, t0, t1
    check a0, 0x7fffffdd
isa_mulh:
    mulh a0, t0, t1
    check a0, 0x3
isa_mulhsu:
    mulhsu a0, t0, t1
    check a0, 0x80000008
isa_mulhu:
    mulhu a0, t0, t1
    check a0, 0x80000001
isa_div:
    div a0, t0, t1
    check a0, 0x12492491
isa_divu:
    divu a0, t0, t1
    check a0, 0x0
isa_rem:
    rem a0, t0, t1
    check a0, 0xfffffffc
isa_remu:
    remu a0, t0, t1
    check a0, 0x80000005

    li t0, 0x54
    li t1, 0x0f
    li t2, 0x30
isa_csrrw:
    csrrw a0, mscratch, t0
    check a0, 0
    csrr a2, mscratch
    check a2, 84
isa_csrrs:
    csrrs a0, mscratch, t1
    check a0, 84
    csrr a2, mscratch
    check a2, 95
isa_csrrc:
    csrrc a0, mscratch, t2
    check a0, 95
    csrr a2, mscratch
    check a2, 79
isa_csrrwi:
    csrrwi a0, mscratch, 12
    check a0, 79
    csrr a2, mscratch
    check a2, 12
isa_csrrsi:
    csrrsi a0, mscratch, 3
    check a0, 12
    csrr a2, mscratch
    check a2, 15
isa_csrrci:
    csrrci a0, mscratch, 5
    check a0, 15
    csrr a2, mscratch
    check a2, 10
isa_fence:
    fence rw, rw
isa_fence_i:
    fence.i
isa_wfi:
    wfi
    # Clean the dirty line before invalidating it. Verify memory after refill.
isa_cbo_clean:
    .insn i 0x0f, 2, x0, s0, 1   # cbo.clean (s0)
isa_cbo_inval:
    .insn i 0x0f, 2, x0, s0, 0   # cbo.inval (s0)
isa_cbo_flush:
    .insn i 0x0f, 2, x0, s0, 2   # cbo.flush (s0)
    lw a0, 8(s0)
    check a0, 0x1234abcd
isa_ecall:
    ecall
    check s3, 1
    check s4, 11
isa_ebreak:
    ebreak
    check s3, 2
    check s4, 3
    li a0, 1
    j report

trap_handler:
    csrr s4, mcause
    csrr s5, mepc
    addi s3, s3, 1
    addi s5, s5, 4
    csrw mepc, s5
    li t5, 11
    beq s4, t5, isa_mret
    check s4, 3
    mret                      # helper return for ebreak
isa_mret:
    mret                      # catalog example: return from ecall

fail:
    li a0, 3
report:
    lui s1, 0x80100
    sw a0, 0(s1)
1:  j 1b                      # wait for testbench to observe tohost

    .section .data
    .balign 32
sample:
    .word 0x75318081, 0, 0
