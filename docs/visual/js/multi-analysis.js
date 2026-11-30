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
    const description=item.label+" · "+percent.toFixed(1)+"% · "+item.detail;
    const tag=onPick?"button":"span";
    const share=percent.toFixed(1)+"%";
    const key=addText(legend,tag,item.label+" "+(onPick ? share : item.detail+" · "+share));
    if(!onPick && percent.toFixed(1)==="0.0") key.classList.add("mc-zero-share");
    key.style.setProperty("--segment",colors[i%colors.length]);key.title=description;
    if(onPick) key.onclick=()=>onPick(item);
    if(!item.value) continue;
    const part=addText(bar,tag,"");
    part.style.flexGrow=Math.abs(item.value);part.style.background=colors[i%colors.length];
    part.title=part.ariaLabel=description;part.dataset.value=item.value;
    if(onPick){part.dataset.step=item.index;part.onclick=()=>onPick(item);}
  }
  if(items.some(item=>item.value<0)) addText(host,"small",phrase("色条长度按绝对值绘制，百分比保留正负号。","Widths show magnitudes. Percentages retain the interval sign."));
}
export function timingDecision(view,host) {
  const {path,scenario,evidence,graph}=view, {slack_ns:slack,arrival_ns:arrival,required_ns:required,point_ns:points}=path.timing;
  const period=evidence.period_ns, effective=period-slack;
  const cards=section(host,"mc-decision-kpis");
  function metric(id,title,value,detail) {
    const card=section(cards,"sta-metric");card.dataset.metric=id;
    addText(card,"span",title);const main=addText(card,"strong",value);addText(card,"small",detail);return main;
  }
  metric("target",phrase("目标时钟","Target clock"),period.toFixed(1)+" ns",(1000/period).toLocaleString("en",{maximumFractionDigits:2})+" MHz");
  const setup=scenario.mode==="setup";
  const speed=metric("arrival",phrase("到达时间 / Fmax","Arrival / est. Fmax"),arrival.toFixed(3)+" ns",
    setup && effective>0 ? "≈ "+(1000/effective).toFixed(1)+" MHz" : setup ? "—" : phrase("Hold 检查","Hold check"));
  if(setup) speed.parentNode.title="1000 / (period − slack) · "+effective.toFixed(3)+" ns";
  metric("slack","Slack",(slack<0?"":"+")+slack.toFixed(3)+" ns","Required "+required.toFixed(3)+" ns").className=slack<0?"bad":"good";
  const box=section(host,"mc-bottleneck");
  addText(box,"h3",phrase("模块延迟占比","Module delay share"));
  box.title=phrase("按各段终点归属模块统计，未映射逻辑单独列出。","Intervals grouped by destination landmark. Unmapped logic is listed separately.");
  const groups=new Map();let last=0;
  path.steps.forEach((step,index)=>{
    const time=points[step.point],delta=time-last;last=time;
    const owner=step.gap || !step.node ? null : graph.model.canvasId(step.node);
    const label=owner ? graph.model.nodeById.get(owner)?.label ?? view.nodes[owner]?.label ?? owner : phrase("未映射区间","Unmapped interval");
    let group=groups.get(owner);
    if(!group){group={label,value:0,peak:-Infinity,index};groups.set(owner,group);}
    group.value+=delta;
    if(delta>group.peak){group.peak=delta;group.index=index;}
    group.detail=group.value.toFixed(3)+" ns";
  });
  segments(box,[...groups.values()],last,item=>{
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
  return {cycles:program.frames.length,completed:program.rows.filter(r=>r.complete!=null).length,totals,top};
}

export function mountLedger(session) {
  const menu=document.createElement("details");menu.id="mcLedger";menu.className="app-menu";
  document.getElementById("gatingModeBtn").before(menu);
  const trigger=addText(menu,"summary",""),box=section(menu,"popover");
  let last,stats;
  function paint() {
    trigger.textContent=phrase("周期统计","Perf");if(!menu.open) return;
    const {program}=session.player;box.replaceChildren();
    if(!program){addText(box,"p",phrase("加载中…","Waiting for trace"));return;}
    if(program!==last){stats=ledger(program);last=program;}
    const {cycles,completed,totals,top}=stats;
    addText(box,"h3",phrase("周期分布","Whole trace"));
    const metrics=section(box,"mc-ledger-counts");
    for(const [key,label,value] of [["cycles",phrase("总周期","Sampled cycles"),cycles],["completed",phrase("指令数","Completed instructions"),completed],["cpi","CPI ≈",completed?(cycles/completed).toFixed(2):"—"]]){
      const cell=section(metrics,"");addText(cell,"small",label);addText(cell,"strong",value).dataset.metric=key;
    }
    metrics.title=phrase("CPI = 总周期 / 已完成指令数（含异常返回）。","CPI = all sampled cycles / completed instruction records, including trap completions.");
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
  };onLanguage(paint);paint();
  return ()=>{
    if(!last || session.player.program===last) return;
    if(menu.open) paint();
    else {box.replaceChildren();last=undefined;}
  };
}
