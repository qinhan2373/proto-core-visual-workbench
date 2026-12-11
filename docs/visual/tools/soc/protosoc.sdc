# Proto-SoC, Single-Issue, 4 KiB split caches, 16 KiB SRAM, SDRAM x16.
# Time in ns, capacitive load in pF. No multicycle assumptions on programmable dividers.
# @rule clock
set mhz 40
if {[info exists ::env(CLK_FREQ_MHZ)]} { set mhz $::env(CLK_FREQ_MHZ) }
if {$mhz ni {40 100}} { error "CLK_FREQ_MHZ must be 40 or 100" }
set period [expr {1000.0 / $mhz}]
create_clock -name sys_clk -period $period [get_ports clk]
create_clock -name sdram_clk -period $period
# @rule uncertainty
set_clock_uncertainty -setup 0.30 [get_clocks {sys_clk sdram_clk}]
set_clock_uncertainty -hold 0.15 [get_clocks {sys_clk sdram_clk}]
set_clock_transition 0.15 [get_clocks sys_clk]
# @rule electrical
set_driving_cell -lib_cell BUFX4H7L -pin Y [get_ports -filter {direction == input} {sdram_dq_in* nor_io_in* spi_miso}]
set_load 0.010 [all_outputs]
set_max_fanout 32 [current_design]
# @rule reset
set_false_path -from [get_ports rst_n]
# @rule sdram_in
set_input_delay -clock sdram_clk -max 6.0 [get_ports sdram_dq_in*]
set_input_delay -clock sdram_clk -min 2.5 [get_ports sdram_dq_in*]
# @rule sdram_out
set sd_out [get_ports {sdram_cke sdram_cs_n sdram_ras_n sdram_cas_n sdram_we_n sdram_ba* sdram_addr* sdram_dqm* sdram_dq_out* sdram_dq_oe}]
set_output_delay -clock sdram_clk -max 1.5 $sd_out
set_output_delay -clock sdram_clk -min -0.8 $sd_out
# @rule straps
set_false_path -from [get_ports {boot_vector* sdram_rd_lat_sel* sdram_wr_lag}]
# @rule nor_in
# W25Q128JV 9.6, tCLQV / tCLQX, plus 0.5 ns max external routing budget.
set_input_delay -clock sys_clk -max 6.5 [get_ports nor_io_in*]
set_input_delay -clock sys_clk -min 1.5 [get_ports nor_io_in*]
# @rule nor_out
set nor_out [get_ports {nor_cs_n nor_sck nor_io_out* nor_io_oe*}]
set_output_delay -clock sys_clk -max 3.5 $nor_out
set_output_delay -clock sys_clk -min -2.0 $nor_out
# @rule spi_in
# Default-speed microSD interface envelope, tODLY 0..14 ns + max board allowance.
set_input_delay -clock sys_clk -max 14.5 [get_ports spi_miso]
set_input_delay -clock sys_clk -min 0.0 [get_ports spi_miso]
# @rule spi_out
set spi_out [get_ports {spi_sck spi_mosi spi_ss_n*}]
set_output_delay -clock sys_clk -max 5.5 $spi_out
set_output_delay -clock sys_clk -min -5.0 $spi_out
# @rule i2c
set_false_path -from [get_ports {i2c_scl_in i2c_sda_in}]
set_false_path -to [get_ports {i2c_scl_oe i2c_sda_oe}]
# @rule uart
set_false_path -from [get_ports uart_rxd]
set_false_path -to [get_ports uart_txd]
# @rule gpio
set_false_path -from [get_ports gpio_in*]
set_false_path -to [get_ports {gpio_out* seg_out* halted}]
# @rule memory_off
set_false_path -from [get_ports -filter {direction == input} mem_*]
set_false_path -to [get_ports -filter {direction == output} mem_*]
