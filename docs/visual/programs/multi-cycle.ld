/* Multi-cycle program testbench. Reserve its tohost mailbox even for
   programs that finish with ebreak and only declare ordinary data. */
OUTPUT_ARCH("riscv")
ENTRY(_start)
MEMORY {
    ITCM (rx) : ORIGIN = 0x80000000, LENGTH = 16K
    DTCM (rw) : ORIGIN = 0x80100000, LENGTH = 16K
}
SECTIONS {
    .text : { *(.text.init) *(.text .text.*) } > ITCM
    .tohost : { PROVIDE(tohost = .); KEEP(*(.tohost)) . = MAX(., 4); } > DTCM
    .rodata : { *(.rodata .rodata.* .srodata .srodata.*) } > DTCM
    .data : { *(.data .data.* .sdata .sdata.*) } > DTCM
    .bss (NOLOAD) : { *(.bss .bss.* .sbss .sbss.*) *(COMMON) } > DTCM
}
