# Standalone synchronous block budgets, in ns and pF. Not pad constraints.
set mhz $::env(CLK_FREQ_MHZ)
if {$mhz ni {40 100}} { error "Expected 40 or 100 MHz" }
create_clock -name sys_clk -period [expr {1000.0 / $mhz}] [get_ports clk]
set_clock_uncertainty -setup 0.30 [get_clocks sys_clk]
set_clock_uncertainty -hold 0.15 [get_clocks sys_clk]
set_clock_transition 0.15 [get_clocks sys_clk]
set_max_fanout 32 [current_design]
set_load 0.010 [all_outputs]
set ins {}
foreach pin [all_inputs] {
    switch [get_full_name $pin] {
        clk {}
        rst_n_async { set_false_path -from $pin }
        default { lappend ins $pin }
    }
}
if {[llength $ins]} {
    set_driving_cell -lib_cell BUFX4H7L -pin Y $ins
    set_input_delay -clock sys_clk -max 0.5 $ins
    set_input_delay -clock sys_clk -min 0.0 $ins
}
set_output_delay -clock sys_clk -max 0.5 [all_outputs]
set_output_delay -clock sys_clk -min 0.0 [all_outputs]
