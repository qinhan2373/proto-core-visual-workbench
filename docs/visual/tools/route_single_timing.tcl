# Route the same mapped core without resizing or changing its register names.
# Run in the timing build directory with the generated route-inputs.tcl.
source route-inputs.tcl
read_lef $tech_lef
read_lef $cell_lef
read_liberty $liberty
read_verilog core.v
link_design core
read_sdc $sdc
initialize_floorplan -utilization 30 -aspect_ratio 1 -core_space 6 -site core7
make_tracks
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
global_route -guide_file core.guide
write_db guided.odb
detailed_route -output_drc core.drc
if {![design_is_routed]} { error "Core has unrouted signal nets" }
write_db routed.odb
extract_parasitics -lef_rc -version 2.0
write_spef core.spef
