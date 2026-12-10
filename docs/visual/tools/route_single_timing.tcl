# Route the same mapped core without resizing or changing its register names.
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
link_design $design
read_sdc $sdc
if {$design eq "top"} {
    initialize_floorplan -die_area {0 0 720 600} -core_area {10 10 710 590} -site core7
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
    if {$count != 4} { error "Expected four placed SRAMs" }
}
place_pins -hor_layers MET3 -ver_layers MET2
global_placement -density 0.48
detailed_placement
check_placement
set_routing_layers -signal MET1-MET5 -clock MET1-MET5
# OpenDB can create a synthetic constant net for a hierarchical unused port.
# No pins means there is no physical wire to route. Keep connected nets intact.
foreach net [[ord::get_db_block] getNets] {
    if {[$net getSigType] in {GROUND POWER} && ![llength [$net getITerms]] &&
        ![llength [$net getBTerms]]} { $net setSpecial }
}
global_route -guide_file $design.guide
write_db guided.odb
detailed_route -output_drc $design.drc
if {![design_is_routed]} { error "Core has unrouted signal nets" }
write_db routed.odb
extract_parasitics -lef_rc -version 2.0
write_spef $design.spef
