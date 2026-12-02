import {phrase} from "./workbench-i18n.js?v=5e832a8284d1e9ce";
import {waitingForBus} from "./single-cache.js?v=split-cache-1";

// Summarize only the detail grid. Replay retains its original per-hop steps.
export function timelineCycles(record, cycles, trace, execution) {
  const result=[];
  for (let k=record.fetch-1; k>=0 && waitingForBus(trace,k,"i") &&
      trace.int("top.u_core.u_ifu.ibus_addr",k)===parseInt(record.pc,16); k--) {
    result.push({cycle:k,steps:[{kind:"stall",short:"IF",fetchWait:true,record,
      focusAction:{kind:"stall",module:"top.u_core.u_ifu",label:"ibus_valid=1 · ibus_ready=0",inst:record.id,cycle:k}}]});
  }
  result.reverse();
  for (const {cycle,steps} of cycles) {
    if (!steps.length) continue;
    const actions=execution.actionsFor(record.id,cycle);
    const preferred=["trap","undef","redirect","kill","wb","dispatch","stall","exec","complete",
      "fetch-return","fetch","dispatch-wait","ifu-skid","ifu-hold"];
    const action=preferred.map(kind=>actions.find(a=>a.kind===kind)).find(Boolean) ?? actions[0] ?? steps[0];
    const both=action.kind==="wb" && actions.some(a=>a.kind==="exec");
    const summary={...action,record,focusAction:action,short:both ? "EX·WB" :
      ({wb:"WB",exec:"EX",dispatch:"ID",stall:"ST",trap:"T",undef:"T",redirect:"PC",fetch:"IF","fetch-return":"IF"})[action.kind] ?? action.short,
      detail:steps.map(s=>s.label).join(" · "),unit:(record.unit ?? "").toUpperCase(),combined:both};
    if (action.kind==="exec" && record.unit==="dvu" && trace.bit("top.u_core.u_dvu.busy",cycle))
      summary.divCount=trace.int("top.u_core.u_dvu.cnt",cycle);
    if (action.kind==="exec" && record.unit==="lsu" && trace.bit("top.u_core.u_lsu.dbus_valid",cycle)) {
      summary.address=trace.value("top.u_core.u_lsu.dbus_addr",cycle);
      summary.busWait=waitingForBus(trace,cycle,"d");
    }
    result.push({cycle,steps:[summary]});
  }
  return result;
}

export function detailText(s) {
  const r=s.record, pc="PC 0x"+r.pc;
  if(s.fetchWait) return [phrase("等待取指","Fetch wait"),pc];
  if(s.kind==="trap" || s.kind==="undef") {
    const reason=r.undef ? phrase("非法指令","Illegal instruction") : r.sys ?? r.fault ?? "";
    return [phrase("异常","Trap")+(reason ? " · "+reason : ""),pc];
  }
  if(s.kind==="redirect") {
    const dest=r.redirect?.pc;
    return [s.unit+" · "+phrase("重定向","Redirect"),dest ? "PC → 0x"+dest : s.detail];
  }
  if(s.kind==="wb" && r.wb) return [(s.combined ? s.unit+" · " : "")+phrase("写回","Writeback")+" x"+r.wb.addr,
    "x"+r.wb.addr+" = 0x"+r.wb.data];
  if(s.kind==="dispatch") return [phrase("派发","Issue")+" → "+s.unit,r.rd ? "rd x"+r.rd+" · "+pc : pc];
  if(s.kind==="fetch") return [phrase("取指请求","Fetch request"),pc];
  if(s.kind==="fetch-return") return [phrase("取指应答","Fetch response"),"0x"+r.inst];
  if(s.divCount!=null) return [phrase("除法迭代","Divide iteration"),"cnt = "+s.divCount];
  if(s.address!=null) return [s.busWait ? phrase("LSU · 访存等待","LSU · Memory wait") : phrase("LSU · 访存","LSU · Memory"),"0x"+s.address];
  if(s.kind==="exec") return [s.unit+" · "+phrase("执行","Execute"),pc];
  if(s.kind==="stall") return [phrase("派发停顿","Dispatch stall"),s.reasons?.join(" · ") || pc];
  return [s.label,pc];
}
