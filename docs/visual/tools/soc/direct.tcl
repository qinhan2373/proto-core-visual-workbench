# Restrict both endpoints, not just a shared bus pin. An interface can be
# combinational in this direction even when no such register pair exists.
set owners {core u_top xbar u_xbar dma u_dma apb u_apb sram g_sram_sp.u_sram sdram genblk3.g_sdram_ctrl.u_sdram}
foreach group {clock_pins data_pins} {
    foreach pin [all_registers -$group] {
        set inst [lindex [split [get_full_name $pin] /] 0]
        foreach {id prefix} $owners {
            if {$prefix eq $inst} { lappend sets($id,$group) $pin }
        }
    }
}
set out [open pairs.tsv w]
foreach delay {max min} {
    foreach {a b} {core xbar xbar apb dma sram dma sdram} {
        foreach {src dst} [list $a $b $b $a] {
            set id "direct_${src}_$dst"
            set args [list -from $sets($src,clock_pins) -to $sets($dst,data_pins)]
            if {$a eq "dma"} {
                set dir [expr {$src eq "dma" ? "input" : "output"}]
                lappend args -through [get_pins -filter "direction == $dir" u_xbar/s1_*]
            }
            set paths [find_timing_paths -path_delay $delay -sort_by_slack -group_path_count 100000 -endpoint_path_count 1 {*}$args]
            set row [list $delay $id [llength $paths]]
            if {[llength $paths]} {
                set p [lindex $paths 0]
                lappend row [get_full_name [$p pin]] [expr {[$p data_arrival_time]*1e9}] \
                    [expr {[$p data_required_time]*1e9}] [expr {[$p slack]*1e9}]
                report_checks -path_delay $delay -sort_by_slack -group_path_count 1 \
                    -format json {*}$args > $delay.$id.json
            }
            puts $out [join $row "\t"]
        }
    }
}
puts $out done
close $out
