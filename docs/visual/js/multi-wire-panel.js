import {addText} from "./workbench-dom.js?v=5e832a8284d1e9ce";
import {phrase} from "./workbench-i18n.js?v=5e832a8284d1e9ce";
import {changedSample} from "./workbench-state.js?v=5e832a8284d1e9ce";

function section(parent,label,count) {
  const item=addText(parent,"details","");
  const summary=addText(item,"summary",label+" ");
  addText(summary,"small",String(count)).className="mc-count";
  return item;
}

export function wireHeading(inspector,host,edges,kind,id) {
  const {graph,architecture}=inspector.session, reader=graph.readerWires;
  const pair=kind==="pair" && graph.pairWires.byWire.get(id);
  const group=kind==="wireGroup" && reader.groups.get(id);
  const first=edges[0], label=pair?.label || group?.label || first.label;
  addText(host,"h2",label);
  addText(host,"small",[...new Set(edges.map(e=>architecture.layers[e.layer]))].join(" / ")).className="mc-wire-type";
  if(edges.length===1 && first.detail) addText(host,"p",reader.description(first)).className="mc-wire-description";
  const flow=addText(host,"div","");
  flow.className="mc-endpoint-flow";
  for(const side of ["from","to"]) {
    if(side==="to") addText(flow,"b",pair?.bidirectional || edges.some(e=>e.bidirectional) ? "↔" : "→");
    const end=addText(flow,"div","");
    addText(end,"small",side==="from" ? phrase("发送端","Sender") : phrase("接收端","Receiver"));
    const ids=[...new Set(edges.map(e=>e[side]))];
    if(ids.length===1) {
      const btn=addText(end,"button",graph.model.nodeById.get(ids[0]).label);
      btn.className="connection";btn.onclick=()=>graph.select("node",ids[0]);
    } else {
      const picker=addText(end,"select","");
      picker.setAttribute("aria-label",end.firstChild.textContent);
      addText(picker,"option",ids.length+phrase(" 个端点"," endpoints")).value="";
      for(const key of ids) addText(picker,"option",graph.model.nodeById.get(key).label).value=key;
      picker.onchange=()=>{if(picker.value) graph.select("node",picker.value);};
    }
  }
  const tools=addText(host,"div",""); tools.className="mc-wire-actions";
  if(!group) inspector.wireVisibilityButton(tools,pair ? "pair:"+id : id);
  const probe=addText(tools,"button",phrase("打开信号卡","Open signal card"));
  probe.dataset.openWireProbe="";probe.onclick=()=>reader.openProbe(kind,id);
  if(first.bundle && !group && !pair) {
    const parent=graph.linkEls.get(first.bundle).e;
    addText(tools,"button","↑ "+parent.label).onclick=()=>graph.select("bundle",parent.id);
  }
  if(!pair && !group && first.members) {
    const expanded=graph.expanded.has(id);
    const btn=addText(tools,"button",expanded ? phrase("收起线束","Collapse bundle") : phrase("展开线束","Expand bundle"));
    btn.setAttribute("aria-expanded",String(expanded));btn.onclick=()=>graph.toggleBundle(id);
  }
  const samples=addText(host,"section","");samples.className="sample-block";
  const members=pair||group ? edges : (first.members ?? []).map(key=>graph.linkEls.get(key).e);
  if(members.length) {
    const list=section(host,phrase("成员连线","Member wires"),members.length);
    for(const edge of members) {
      const b=addText(list,"button",edge.label);b.className="connection";
      b.title=reader.description(edge);
      b.onclick=()=>graph.select(edge.members?"bundle":"link",edge.id);
    }
  }
  const {bindings,paths}=reader.signals(edges), list=bindings.length ? bindings : paths;
  if(list.length) {
    const d=section(host,bindings.length ? phrase("RTL 端口绑定","RTL port bindings") : phrase("RTL 内部信号","Internal RTL signals"),list.length);
    d.open=list.length<=3;
    for(const path of list) addText(d,"code",path);
  }
}

export function wireSamples(block,edges,session,openZeros) {
  const {player,watch,graph}=session, reader=graph.readerWires;
  const {program,k}=player, trace=program.trace, rows=reader.rows(edges,program,k);
  const names=reader.sampleNames(rows.map(r=>r.path));
  addText(block,"h3",phrase("RTL 采样明细","RTL sample details")+" · T"+trace.displayCycle(k));
  if(!rows.length) {addText(block,"p",phrase("当前 Trace 未采样该路径。","This trace has no sample for this path."));return;}
  function table(host,items) {
    const t=addText(host,"table","");t.className="mc-samples";
    const h=t.createTHead().insertRow();
    for(const title of [phrase("信号","Signal"),phrase("位宽","Width"),k ? "T"+trace.displayCycle(k-1) : "—","T"+trace.displayCycle(k)]) addText(h,"th",title);
    const body=t.createTBody();
    for(const r of items) {
      const tr=body.insertRow();tr.dataset.path=r.path;if(r.changed) tr.dataset.changed="";
      const name=addText(tr,"td",names.get(r.path));name.title=r.aliases.join("\n");name.className="name";
      addText(tr,"td",String(trace.width(r.path))).className="w";
      const prev=reader.value(trace,r.path,k-1);
      const before=addText(tr,"td",prev.text);
      before.title=prev.title;
      if (prev.unknown) before.className="mc-unknown";
      tr.insertAdjacentHTML("beforeend",watch.valueCell(r.path,trace.width(r.path),r.leaf,true));
    }
  }
  const folded=rows.length>1 ? rows.filter(r=>!r.keep) : [];
  table(block,rows.filter(r=>!folded.includes(r)));
  if(folded.length) {
    const d=addText(block,"details","");d.className="mc-zero-fields";d.open=openZeros;
    addText(d,"summary",phrase("其余 "+folded.length+" 项为 0",folded.length+" other signals at 0"));
    table(d,folded);
  }
  const history=addText(block,"section","");history.className="mc-wire-history";
  addText(history,"h3",phrase("近期活动 · ±12 拍","Recent activity · ±12 cycles"));
  for(const r of rows.slice(0,3)) {
    addText(history,"code",names.get(r.path));
    const strip=addText(history,"div","");strip.className="mc-history-strip";
    const first=Math.max(0,k-12),last=Math.min(trace.cycles-1,k+12);
    for(let c=first;c<=last;c++) {
      const value=reader.value(trace,r.path,c), b=addText(strip,"button","");
      b.dataset.tick=c;b.dataset.level=value.unknown?"unknown":value.zero?"zero":"high";
      if(changedSample(trace,r.path,c)) b.dataset.changed="";
      if(c===k) b.setAttribute("aria-current","true");
      b.title="T"+trace.displayCycle(c)+" · "+r.leaf+" · "+value.text;
      b.setAttribute("aria-label",b.title);
      b.onclick=()=>{player.stop(); if(player.replay.isOpen()) player.replay.close();player.seek(c);};
    }
    if(r===rows[Math.min(rows.length,3)-1]) {
      const ticks=addText(history,"div","");ticks.className="mc-history-axis";
      for(const c of new Set([first,k,last])) addText(ticks,"span","T"+trace.displayCycle(c));
    }
  }
}
