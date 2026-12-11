# Run after linking and applying SDC. PathEnd quantities use SI seconds.
check_setup -verbose > audit.txt
set out [open summary.tsv w]
set clks [all_registers -clock_pins]
set data [all_registers -data_pins]
set macros {}
foreach p [get_ports *] {
    puts $out "port\t[get_property $p direction]\t[get_full_name $p]"
}
foreach p $clks {
    set name [get_full_name $p]
    if {[string match */u_sram/CLK $name]} {
        puts $out "macro\t$name"
        lappend macros $p
    }
}
foreach p $data {
    if {[regexp {/u_sram/(A|D|WEB|CEB|GWEB)(\[|$)} [get_full_name $p]]} {
        puts $out "capture\t[get_full_name $p]"
    }
}

proc measure {id args} {
    global delay out
    foreach {key pins} $args {
        if {![llength $pins]} { error "Empty $key for $id" }
    }
    set paths [find_timing_paths -path_delay $delay -sort_by_slack \
        -group_path_count 100000 -endpoint_path_count 1 {*}$args]
    if {[llength $paths] >= 100000} { error "Path limit reached" }
    set endpoints {}
    foreach path $paths {
        dict set endpoints [get_full_name [$path pin]] 1
    }
    if {$id eq "all"} {
        set checked [open $delay.endpoints w]
        foreach name [lsort [dict keys $endpoints]] { puts $checked $name }
        close $checked
    }
    set row [list $delay $id [dict size $endpoints]]
    if {[llength $paths]} {
        set p [lindex $paths 0]
        lappend row [get_full_name [$p pin]] [expr {[$p data_arrival_time] * 1e9}] \
            [expr {[$p data_required_time] * 1e9}] [expr {[$p slack] * 1e9}]
        report_checks -path_delay $delay -sort_by_slack -group_path_count 1 \
            -format json {*}$args > $delay.$id.json
    }
    puts $out [join $row "\t"]
}

proc pins {pattern dir} {
    return [get_pins -filter "direction == $dir" $pattern]
}
foreach delay {max min} {
    measure all
    measure reg2reg -from $clks -to $data
    set i 0
    foreach clk $macros {
        measure sram_launch_$i -from $clk -to $data
        incr i
    }
    if {$design ne "protosoc"} { continue }
    foreach {id pat} {sdram_in sdram_dq_in* nor_in nor_io_in* spi_in spi_miso} {
        measure $id -from [get_ports $pat] -to $data
    }
    foreach id {sdram_out nor_out spi_out} {
        set outputs [expr {$id eq "sdram_out" ? $sd_out : [set $id]}]
        measure $id -from $clks -to $outputs
    }
    foreach {id pat} {
        rst u_rst_sync/rst rst_core u_top/rst
        clint_timer u_clint/irq_timer clint_software u_clint/irq_software plic u_plic/irq
    } {
        measure $id -from $clks -through [get_pins $pat] -to $data
    }
    foreach {src dst pat} {
        core xbar u_xbar/s0_*
        xbar apb u_apb/s_*
        dma xbar u_xbar/s1_*
        xbar sram g_sram_sp.u_sram/s_*
        xbar sdram genblk3.g_sdram_ctrl.u_sdram/s_*
    } {
        measure ${src}_$dst -from $clks -through [pins $pat input] -to $data
        measure ${dst}_$src -from $clks -through [pins $pat output] -to $data
        if {$dst in {sram sdram}} {
            measure dma_xbar_$dst -from $clks -through [pins u_xbar/s1_* input] \
                -through [pins $pat input] -to $data
            measure ${dst}_xbar_dma -from $clks -through [pins $pat output] \
                -through [pins u_xbar/s1_* output] -to $data
        }
    }
}
puts $out done
close $out
