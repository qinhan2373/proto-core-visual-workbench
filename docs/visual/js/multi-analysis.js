import { addText } from "./workbench-dom.js?v=5e832a8284d1e9ce";
import { phrase, onLanguage } from "./workbench-i18n.js?v=5e832a8284d1e9ce";

const colors=["#326baa","#aa642c","#448476","#8858a3","#ab4858","#687888","#537aa1"];
function section(host,cls) {
  const el=addText(host,"section","");el.className=cls;return el;
}
function segments(host,items,total,onPick) {
  const bar=addText(host,"div",""),legend=addText(host,"div","");
  bar.className="mc-delay-bar";legend.className="mc-delay-legend";
  for(const [i,item] of items.entries()) {
    const percent=total>0 ? 100*item.value/total : 0;
    if (item.hideRoundedZero && Math.abs(percent).toFixed(1)==="0.0") continue;
    const description=item.label+" · "+percent.toFixed(1)+"% · "+item.detail;
    const tag=onPick?"button":"span";
    const share=percent.toFixed(1)+"%";
    const key=addText(legend,tag,item.label+" "+item.detail+" · "+share);
    if(!onPick && percent.toFixed(1)==="0.0") key.classList.add("mc-zero-share");
    key.style.setProperty("--segment",colors[i%colors.length]);key.title=description;
    if(onPick) key.onclick=()=>onPick(item);
    if(!item.value) continue;
    const part=addText(bar,tag,"");
    // Fractional grow factors below one leave unused space on short Hold paths.
    part.style.flexGrow=total ? 100*Math.abs(item.value/total) : Math.abs(item.value);
    part.style.background=colors[i%colors.length];
    part.title=part.ariaLabel=description;part.dataset.value=item.value;
    if(onPick){part.dataset.step=item.index;part.onclick=()=>onPick(item);}
  }
  if(items.some(item=>item.value<0)) addText(host,"small",phrase("色条长度按绝对值绘制，百分比保留正负号。","Widths show magnitudes. Percentages retain the interval sign."));
}
export function timingDecision(view,host) {
  const {path,scenario,evidence,graph}=view, {slack_ns:slack,arrival_ns:arrival,required_ns:required}=path.timing;
  const period=evidence.period_ns, effective=period-slack;
  const cards=section(host,"mc-decision-kpis");
  function metric(id,title,value,detail) {
    const card=section(cards,"sta-metric");card.dataset.metric=id;
    addText(card,"span",title);const main=addText(card,"strong",value);addText(card,"small",detail);return main;
  }
  metric("target",phrase("目标时钟","Target clock"),period.toFixed(1)+" ns",(1000/period).toLocaleString("en",{maximumFractionDigits:2})+" MHz");
  const setup=scenario.mode==="setup";
  const arrivalTitle=setup ? phrase("到达时间 / 本路径等效 Fmax","Arrival / Path eq. Fmax") : phrase("到达时间","Arrival");
  const speed=metric("arrival",arrivalTitle,arrival.toFixed(3)+" ns",
    setup && effective>0 ? "≈ "+(1000/effective).toFixed(1)+" MHz" : setup ? "—" : "Hold");
  if(setup) {
    speed.parentNode.title="1000 / (period − slack) · "+effective.toFixed(3)+" ns";
    const worst=Math.min(...view.scenarioPaths.map(p=>p.timing.slack_ns));
    if(worst<slack && period>worst) addText(speed.parentNode,"small",
      phrase("本角最差 ","Corner worst ")+(1000/(period-worst)).toFixed(1)+" MHz");
  }
  metric("slack","Slack",(slack<0?"":"+")+slack.toFixed(3)+" ns","Required "+required.toFixed(3)+" ns").className=slack<0?"bad":"good";
  const box=section(host,"mc-bottleneck");
  const pins=path.report?.source_path, points=view.pointTimes;
  const detailed=pins?.length && pins.length===points?.length &&
    pins.every((p,i)=>p?.instance && Number.isFinite(points[i]));
  addText(box,"h3",detailed ? phrase("模块延迟占比","Module delay share") : phrase("起点 → 终点区间","Start → end intervals"));
  box.title=detailed ? phrase("按报告引脚的累计到达时间求差；跨模块与顶层延迟单列。","Differences between reported pin arrivals. Cross-module and top-level delays are grouped separately.")
    : phrase("缺少逐引脚明细，仅显示报告区间。","Pin detail unavailable. Showing reported intervals.");
  let items;
  if(detailed) {
    const groups=new Map();
    let previousOwner=null;
    pins.forEach((pin,i)=>{
      const hierarchy=pin.instance.split("/");
      const owner=hierarchy.length>1
        ? (view.profile.timingNode ? view.profile.timingNode(hierarchy[0],hierarchy) ?? null : hierarchy[0])
        : null;
      const groupId=i===0 || previousOwner===owner ? owner : null;
      previousOwner=owner;
      const delta=points[i]-(i ? points[i-1] : 0);
      const label=groupId ? view.nodes[groupId]?.label ?? groupId : evidence.top==="top"
        ? phrase("跨模块 / 未归属","Cross-module / unattributed") : phrase("核内逻辑 / 未归属","Core / unattributed");
      const group=groups.get(groupId) ?? {label,value:0,peak:-Infinity};
      group.value+=delta;
      if(delta>group.peak) { group.peak=delta; group.point=i; }
      groups.set(groupId,group);
    });
    items=Array.from(groups,([id,group])=>{
      const landmark=id ? path.steps.findIndex(step=>step.node===id) : -1;
      const index=landmark>=0 ? landmark : path.steps.findIndex(step=>step.point>=group.point);
      return {...group,index,hideRoundedZero:id===null && view.profile.hideZeroUnattributed,detail:group.value.toFixed(3)+" ns"};
    });
  } else {
    const landmarkTimes=path.steps.map(step=>points?.[step.point]);
    items=landmarkTimes.every(Number.isFinite) ? path.steps.map((step,index)=>{
      const value=landmarkTimes[index]-(index ? landmarkTimes[index-1] : 0);
      return {label:(index ? path.steps[index-1].label : evidence.clock)+" → "+step.label,
        index,value,detail:value.toFixed(3)+" ns"};
    }) : [{label:path.report.startpoint+" → "+path.report.endpoint,index:0,value:arrival,detail:arrival.toFixed(3)+" ns"}];
  }
  segments(box,items,items.reduce((total,item)=>total+item.value,0),item=>{
    const step=path.steps[item.index];
    if(step.node && !graph.nodeEls.has(step.node)){
      const variant=Object.keys(view.designs).find(id=>Object.hasOwn(view.designs[id].nodes,step.node));
      if(variant) view.changeView(variant,view.scopes[0].id);
    }
    view.focus(item.index,true);
    document.getElementById("mcTimingSource")?.scrollIntoView({block:"nearest"});
  });
}

function ledger(program) {
  const totals={run:0,ibus:0,dbus:0,div:0,trap:0,other:0};
  for (let k = 0; k < program.frames.length; k++) totals[program.cycleKind(k)]++;
  const top=program.rows.map(row=>{
    const counts={ibus:0,dbus:0,div:0,trap:0,run:0,other:0};
    for(const {cycle} of row.steps) counts[program.cycleKind(cycle)]++;
    const reason=Object.keys(counts).reduce((best,key)=>counts[key]>counts[best] ? key : best);
    return {row,count:row.steps.length,reason,amount:counts[reason],
      jump:row.steps.find(s=>program.frames[s.cycle].name==="Execute")?.cycle ?? row.fetch};
  })
    .sort((a,b)=>b.count-a.count || a.row.id-b.row.id).slice(0,4);
  const completed=program.rows.filter(row=>row.complete!=null);
  const traps=completed.filter(row=>row.fault==="trap").length;
  return {cycles:program.frames.length,completed:completed.length,traps,totals,top};
}

export function mountLedger(session) {
  const menu=document.createElement("details");menu.id="mcLedger";menu.className="app-menu";
  document.getElementById("gatingModeBtn").before(menu);
  const trigger=addText(menu,"summary",""),box=section(menu,"popover");
  box.setAttribute("popover","manual");
  let last,stats;
  function paint() {
    trigger.textContent=phrase("周期统计","Perf");if(!menu.open) return;
    const {program}=session.player;box.replaceChildren();
    if(!program){addText(box,"p",phrase("加载中…","Waiting for trace"));return;}
    if(program!==last){stats=ledger(program);last=program;}
    const {cycles,completed,traps,totals,top}=stats;
    addText(box,"h3",phrase("周期分布","Whole trace"));
    const metrics=section(box,"mc-ledger-counts");
    for(const [key,label,value] of [["cycles",phrase("总周期","Sampled cycles"),cycles],["completed",traps ? phrase("已完成记录","Completed records") : phrase("指令数","Completed instructions"),completed],["cpi",traps ? phrase("拍 / 记录","Cycles / record") : "CPI ≈",completed?(cycles/completed).toFixed(2):"—"]]){
      const cell=section(metrics,"");addText(cell,"small",label);addText(cell,"strong",value).dataset.metric=key;
    }
    metrics.title=traps ? phrase("总周期 / 已完成记录（写回提交或 Trap）。","Sampled cycles / completed records (writeback or trap).")
      : phrase("CPI = 总周期 / 写回提交数。","CPI = sampled cycles / writeback commits.");
    if(traps) addText(box,"p",phrase((completed-traps)+" 条提交 + "+traps+" 次 Trap，共 "+completed+" 条已完成动态记录。",
      (completed-traps)+" commits + "+traps+" traps, "+completed+" completed dynamic records." )).className="mc-ledger-outcomes";
    const names={run:phrase("正常执行","Execution"),ibus:phrase("I-Bus 等待","I-Bus wait"),dbus:phrase("D-Bus 等待","D-Bus wait"),div:phrase("除法迭代","Divide iterations"),trap:"Trap",other:phrase("复位 / 停机 / 未知","Reset / halt / unknown")};
    segments(box,Object.entries(totals).map(([k,value])=>({label:names[k],value,detail:value+phrase(" 拍"," cycles")})),cycles);
    addText(box,"h3",phrase("耗时最高指令","Longest instructions"));
    for(const {row,count,jump,reason,amount} of top){
      const b=addText(box,"button","");b.className="mc-ledger-row";b.dataset.jump=jump;
      addText(b,"span","#"+row.id+" "+(row.asm || "0x"+row.pc)).className="mc-ledger-asm";
      addText(b,"span",count+phrase(" 拍"," cycles"));
      const tag=addText(b,"small",names[reason]+" "+amount);
      tag.className="mc-cost-cause";
      const bar=addText(b,"span","");bar.className="mc-cost-bar";
      bar.style.setProperty("--share",(count ? 100*amount/count : 0)+"%");
      bar.style.setProperty("--segment",colors[Object.keys(totals).indexOf(reason)]);
      b.title=tag.textContent+" / "+count+phrase(" 拍"," cycles");
      b.onclick=()=>{menu.open=false;session.timing?.close();if(session.player.replay.isOpen())session.player.replay.close();session.player.stop();session.player.seek(jump);};
    }
  }
  document.querySelector(".mc .topbar").addEventListener("toggle",event=>{
    if(event.target.open && event.target.matches("details")) menu.open=false;
  },true);
  menu.ontoggle=()=>{
    if(menu.open) for(const other of document.querySelectorAll(".mc .topbar details[open]")) other.open=false;
    paint();
    if (menu.open) box.showPopover(); else box.hidePopover();
  };onLanguage(paint);paint();
  return ()=>{
    if(menu.open && session.player.replay.isOpen() && !session.timing?.active) menu.open=false;
    if(!last || session.player.program===last) return;
    if(menu.open) paint();
    else {box.replaceChildren();last=undefined;}
  };
}
