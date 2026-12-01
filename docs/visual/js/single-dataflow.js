import { WorkbenchDataflow } from "./workbench-dataflow.js?v=5e832a8284d1e9ce";
import { parsePathPoints } from "./dataflow.js?v=5e832a8284d1e9ce";

// Only the sampled wb0 mux handoff has two legs on this floorplan. Link labels
// never relay through the cache integration shown beside the TCM demonstration.
export class SingleDataflow extends WorkbenchDataflow {
  followValues = true;
  tokenClearance = 8;

  presentTransfers(items) {
    const visible=super.presentTransfers(items);
    const selected=this.graph.selected;
    for (const item of visible) {
      item.inspected=item.focused && ["bundle","link","pair"].includes(selected?.kind);
      if(item.inspected) item.priority=-2;
    }
    const sink=visible.find(i=>i.bus?.id==="wb0_select--regfile");
    const source=visible.find(i=>i.row.to==="wb0_select" && i.bus?.layer==="writeback");
    const data=i=>i?.row.payload.find(p=>/wb(?:0)?_data$/.test(p.name));
    const a=data(source), b=data(sink);
    if(a && b && /^[0-9a-f]+$/i.test(a.value) && a.value===b.value && a.width===b.width &&
        source.view.state==="fired" && sink.view.state==="fired" && !source.inspected && !sink.inspected) {
      source.window=[0,.5]; sink.window=[.5,1];
      source.captionRelay=sink.captionRelay={source,sink};
      source.labelKey=sink.labelKey="wb0_data";
    }
    return visible;
  }

  replayPlan(step) {
    const trace=this.program?.trace;
    if (!trace || !step.evidence) return [];
    return (step.links ?? []).flatMap(id=>{
      const edge=this.graph.linkEls.get(id)?.e;
      if (!edge) return [];
      const fields=this.program.frames[this.k].transfers.filter(event=>event.link===id &&
        event.instruction===this.graph.session.player.replay.inst?.inst).flatMap(event=>event.fields);
      const values=[...new Set(fields.map(f=>f.path))].flatMap(path=>{
        const value=trace.value(path,this.k), width=trace.width(path);
        if (!step.values.some(v=>v.width===width && v.value===value &&
          edge.signals.some(binding=>binding.startsWith(path+" → ") &&
            binding.split(" → ").some(pin=>pin.split(".").at(-1)===v.name)))) return [];
        return [{name:path.split(".").at(-1),path,value,width}];
      });
      return super.replayPlan({...step,module:edge.from,linkId:id,values});
    });
  }

  makeChip(item,mode) {
    const chip=super.makeChip(item,mode);
    chip._flowItem=item;
    const hops=item.captionRelay ? [item.captionRelay.sink,item.captionRelay.source] : [item];
    chip._arrivalRoutes=hops.map(hop=>({item:hop,points:hop.track?.points ?? parsePathPoints(hop.d)}));
    const edge=this.graph.linkEls.get(item.view.linkId)?.e;
    if(edge) chip.classList.add("reference-bundle","layer-"+edge.layer);
    chip.classList.add("mc-live-token");
    return chip;
  }

  tick(now) {
    super.tick(now);
    if(this.raf || this.replayStepData) return;
    for(const hop of this.sweeps) {
      const chip=hop.relay?.chip ?? hop.chip;
      if(!chip?._follow || hop.handoff) continue;
      chip._follow=false;
      chip._station=hop.dir>0 ? hop.track.points.at(-1) : hop.track.points[0];
    }
    this.placeWireCaptions();
  }
}
