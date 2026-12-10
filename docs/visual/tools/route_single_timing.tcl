# Preserve hierarchical pin names through physical repair for top-level STA.
# Run in the timing build directory with the generated route-inputs.tcl.
source route-inputs.tcl
read_lef $tech_lef
read_lef $cell_lef
read_liberty $liberty
if {$design eq "top"} {
    foreach lef $sram_lefs { read_lef $lef }
    foreach lib $sram_libs { read_liberty $lib }
}
read_verilog $design.v
if {$design eq "top"} { link_design -hier $design } else { link_design $design }
read_sdc $sdc
if {$design eq "top"} {
    set width [dict get {1 720 2 910 4 1460} $lanes]
    set height [dict get {1 600 2 802 4 870} $lanes]
    initialize_floorplan -die_area [list 0 0 $width $height] \
        -core_area [list 10 10 [expr {$width-10}] [expr {$height-10}]] -site core7
} else {
    initialize_floorplan -utilization 30 -aspect_ratio 1 -core_space 6 -site core7
}
make_tracks
if {$design eq "top"} {
    # All signal pins lie on the lower edge of the LEF. Face the logic channel.
    set count 0
    foreach inst [[ord::get_db_block] getInsts] {
        set master [$inst getMaster]
        if {![$master isBlock]} { continue }
        set name [$inst getName]
        set upper [string match "g_icache.*" $name]
        set data [string match "*512x64*" [$master getName]]
        set x [expr {$data ? 70 : 440}]
        set y [expr {$upper ? 555 - ($data ? 91 : 35) : 45}]
        if {$lanes > 1} {
            if {![regexp {bank[^0-9]*([0-9]+)} $name -> bank]} { error "Unidentified data bank $name" }
            set x [expr {($width / $lanes) * ($bank + 0.5) - [ord::dbu_to_microns [$master getWidth]] / 2.0}]
            set y [expr {$upper ? $height - 45 - [ord::dbu_to_microns [$master getHeight]] : 45}]
        }
        set orient [expr {$upper ? "R0" : "MX"}]
        place_macro -macro_name $name -location [list $x $y] -orientation $orient
        set box [$inst getBBox]
        set region {}
        foreach side {xMin yMin xMax yMax} margin {-12 -12 12 12} {
            lappend region [expr {[ord::dbu_to_microns [$box $side]] + $margin}]
        }
        create_blockage -region $region
        incr count
    }
    if {$count != max(4, 2 * $lanes)} { error "Wrong number of placed SRAMs: $count" }
}
place_pins -hor_layers MET3 -ver_layers MET2
if {$design eq "top"} {
    set_wire_rc -signal -layer MET3
    set_wire_rc -clock -layer MET4
    set_max_fanout 32 [current_design]
    # Leave whitespace for the Quad tag muxes and high-fanout repair trees.
    global_placement -density [expr {$lanes == 4 ? 0.31 : 0.43}]
    estimate_parasitics -placement
    repair_design -slew_margin 10 -cap_margin 10
    estimate_parasitics -placement
    # Preserve named logic pins used by RTL attribution; allow resizing and buffering.
    repair_timing -setup -skip_pin_swap -skip_gate_cloning -max_iterations 40 -max_passes 10 -repair_tns 10
    repair_timing -hold -hold_margin 0.20 -allow_setup_violations
} else {
    global_placement -density 0.48
}
detailed_placement
check_placement
set_routing_layers -signal MET1-MET5 -clock MET1-MET5
# OpenDB can create a synthetic constant net for a hierarchical unused port.
# No pins means there is no physical wire to route. Keep connected nets intact.
foreach net [[ord::get_db_block] getNets] {
    if {[$net getSigType] in {GROUND POWER} && ![llength [$net getITerms]] &&
        ![llength [$net getBTerms]]} { $net setSpecial }
}
if {$design eq "top" && $lanes == 4} { set_global_routing_layer_adjustment MET1-MET5 0.20 }
global_route -guide_file $design.guide
if {$design eq "top"} {
    estimate_parasitics -global_routing
    report_worst_slack -max
    report_worst_slack -min
}
write_db guided.odb
detailed_route -output_drc $design.drc
if {![design_is_routed]} { error "Core has unrouted signal nets" }
write_db routed.odb
if {$design eq "top"} { write_verilog openroad.v }
extract_parasitics -lef_rc -version 2.0
if {$design eq "top"} {
    write_spef extracted.spef
    # Audit every routed terminal independently of the Verilog writer.
    set block [ord::get_db_block]
    set out [open native.tsv w]
    foreach inst [$block getInsts] {
        foreach pin [$inst getITerms] {
            set net [$pin getNet]
            if {$net ne "NULL"} { puts $out "[$inst getName] [[$pin getMTerm] getName] [$net getName]" }
        }
    }
    foreach pin [$block getBTerms] {
        set net [$pin getNet]
        if {$net ne "NULL"} { puts $out "- [$pin getName] [$net getName]" }
    }
    close $out
} else {
    write_spef $design.spef
}
