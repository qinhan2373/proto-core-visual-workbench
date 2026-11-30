/* Multi-cycle program testbench. Reserve its tohost mailbox even for
   programs that finish with ebreak and only declare ordinary data. */
OUTPUT_ARCH("riscv")
ENTRY(_start)
MEMORY {
    CODE (rx) : ORIGIN = 0x80000000, LENGTH = 16K
    DATA (rw) : ORIGIN = 0x80100000, LENGTH = 16K
}
SECTIONS {
    .text : { *(.text.init) *(.text .text.*) } > CODE
    .tohost : { PROVIDE(tohost = .); KEEP(*(.tohost)) . = MAX(., 4); } > DATA
    .rodata : { *(.rodata .rodata.* .srodata .srodata.*) } > DATA
    .data : { *(.data .data.* .sdata .sdata.*) } > DATA
    .bss (NOLOAD) : { *(.bss .bss.* .sbss .sbss.*) *(COMMON) } > DATA
}
