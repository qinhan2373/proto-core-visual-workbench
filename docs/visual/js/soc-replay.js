import {nodes,aliases} from "./soc-map.js?v=soc-b1";
import {replayGuide} from "./soc-replay-guide.js?v=soc-flow-1";
import {scenarios,decodeFrames,describe,command,hex,pair,sources,norPhase,dramStates,dmaStates} from "./soc-transactions.js?v=soc-terms-1";

const eventNames={
  axi:["AXI 握手","AXI handshake"],apb:["APB 传输","APB transfer"],
  irq:["IRQ 中断","IRQ event"],pin:["I/O 引脚","Pin I/O"],idle:["核内 / 总线空闲","Core / bus idle"]
};
const eventKey=L=>Object.entries(eventNames).map(([kind,label])=>
  `<span class="sr-event ${kind}">${L(...label)}</span>`).join("");
const esc=s=>String(s).replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;");
const lamp=(on,label)=>`<span class="sr-lamp${on?" on":""}" title="${on?1:0}" aria-label="${label} ${on?1:0}">${label}</span>`;
const kv=(label,value)=>`<div class="kv"><span>${label}</span><strong>${value}</strong></div>`;
const group=(name,body)=>`<section><h3>${name}</h3>${body}</section>`;
const bits=(value,start=1)=>Array.from({length:6},(_,i)=>value&(1<<i)?i+start:null).filter(Boolean).join(", ")||"—";
const bar=ratio=>`<progress max="1" value="${Math.min(1,ratio)}"></progress>`;
const primary={"timer-uart":"clint","plic-irq":"plic","dma-coherence":"dma","nor-sdram":"nor"};
const snapshotGroup={clock:"reset",dramio:"sdram",flash:"nor",pads:"gpio",sd:"spi",twi:"i2c",serial:"uart"};
const numeric=new Intl.NumberFormat("en-US");
const cycleLabel=(t,L)=>L("仿真周期 ","Sim cycle ")+numeric.format(t);
const windowLabel=(i,L)=>L("窗口 ","Window ")+(i+1);
const cycleRange=({first,last},L)=>cycleLabel(first,L)+"–"+numeric.format(last);
const replayHeading=title=>`<div class="drawer-heading sr-meta"><h2>${title}</h2><small id="srSampleCycle"></small></div>`;

function captureScope(trace,L){
  const n=trace.windows.length;
  return L(`全仿真约 ${(trace.cycles/10000).toFixed(2)} 万周期，截取 ${n} 个关键交互窗口，保留原始仿真周期号用于波形溯源。`,
    `${numeric.format(trace.cycles)} cycles in the full run. ${n} captured windows retain original cycle numbers for waveform lookup.`);
}

function snapshot(id,frame,L){
  const key=aliases[id]??snapshotGroup[id]??id;
  const {s,changed}=frame;
  const keys=Object.keys(s).filter(k=>k.startsWith(key+".")||key==="xbar"&&/^m[01]\./.test(k)||
    k==="plic."+key+"_irq"||key==="clint"&&["core.irq_timer","core.irq_software"].includes(k));
  const heading=replayHeading(nodes[id].title);
  if(!keys.length)return heading+L("当前配置未启用此模块。","Inactive in this configuration.");
  return `${heading}
    <p>${nodes[aliases[id]??id].instance??nodes[id].sub} · ${frame.start?L("窗口首拍","Window start"):L("Δ 相比上一拍变化","Δ since last cycle")}</p>
    <div class="sr-signals">${keys.map(k=>{
      const name=k.startsWith(key+".")?k.slice(key.length+1):k;
      const value=k==="bridge.prdata"&&!s["bridge.psel"]?"—":s[k]<10?s[k]:hex(s[k],2);
      return `<div class="kv" data-changed="${changed.has(k)}"><span>${name}</span><strong>${value}</strong></div>`;
    }).join("")}</div>`;
}

function terminal(trace,{s,t},L){
  const output=trace.uart.filter(([k])=>k<=t).map(([,v])=>String.fromCharCode(v)).join("");
  return group("UART16550 · "+L("发送终端","TX console"),
    `<div class="sr-console">${esc(output.replaceAll("\r",""))}<i></i></div>
      <div class="sr-line"><b>TX FIFO ${s["uart.tx_cnt"]}</b><b>RX FIFO ${s["uart.rx_cnt"]}</b>
      ${lamp(s["uart.tx_busy"],"TX BUSY")}</div>`+
    kv("LSR · IER · LCR",["lsr","ier","lcr"].map(k=>hex(s["uart."+k],2)).join(" · ")));
}

function clint(s,next,L){
  const time=pair(s,"clint.mtime"),cmp=pair(s,"clint.mtimecmp");
  const distant=s["clint.mtimecmp_hi"]===0xffffffff&&time<cmp;
  // Monitors show pre-edge values. On a write, a countdown to the old
  // deadline would be misleading. Only compare contiguous samples.
  const nextCmp=next?pair(next,"clint.mtimecmp"):cmp;
  const note=nextCmp!==cmp?L("上升沿后，mtimecmp 更新为 ","After the edge, mtimecmp becomes ")+nextCmp:
    next&&s["clint.msip"]!==next["clint.msip"]?L("上升沿后，msip 更新为 ","After the edge, msip becomes ")+next["clint.msip"]:
    time>=cmp?L("计时已达到比较值，定时中断有效。","Timer reached the compare value. MTIP asserted."):
    distant?L("比较值高 32 位为全 1，当前未触发定时中断。","The compare high word is all ones. MTIP is inactive."):
    L("距离定时中断还有 ","Ticks to timer interrupt · ")+(cmp-time)+L(" 拍。","");
  return group("CLINT · "+L("本地中断","Local interrupts"),
    `<div class="sr-line">${lamp(s["core.irq_timer"],"irq_timer")}${lamp(s["core.irq_software"],"irq_software")}</div>`+
    kv("mtime",time)+bar(cmp?Number(time)/Number(cmp):1)+kv("mtimecmp",distant?hex(cmp,16):cmp)+
    kv("msip",s["clint.msip"])+`<small>${note}</small>`);
}

function plic(s,L){
  const rows=sources.map((key,i)=>`<tr><td>${i+1} · ${key.toUpperCase()}</td><td>${s["plic.prio"+(i+1)]}</td>
    <td>${lamp(s["plic."+key+"_irq"],"")}</td>${["pending","enable","claimed"].map(k=>
      `<td>${lamp(s["plic."+k]&(1<<i),"")}</td>`).join("")}</tr>`).join("");
  return group("PLIC · "+L("中断仲裁","IRQ arbitration"),
    `<div class="sr-line">${lamp(s["core.irq_external"],"irq_external")}<b>threshold ${s["plic.threshold"]}</b></div>
      <table class="sr-irq"><thead><tr><th>${L("来源","Source")}</th><th>Prio</th><th>IRQ</th><th>Pend</th><th>En</th><th>Claim</th></tr></thead>
      <tbody>${rows}</tbody></table>`+kv("Best ID · Claimed",(s["plic.best_id"]||"—")+" · "+bits(s["plic.claimed"]))+
    `<div class="sr-line">${lamp(s["plic.claim_fire"],"CLAIM")}${lamp(s["plic.w_fire"]&&s["plic.wr_complete"],"COMPLETE")}</div>`);
}

function dma(s,L){
  const len=s["dma.len_r"],left=s["dma.left"];
  const moved=s["dma.done_r"]||s["dma.busy_r"]?len-left:0;
  return group("DMA · "+L(...dmaStates[s["dma.state"]]),
    kv("SRC → DST",hex(s["dma.src_r"])+" → "+hex(s["dma.dst_r"]))+
    kv(L("已确认搬运","Acknowledged"),moved/4+" / "+len/4+L(" 字"," words"))+bar(len?moved/len:0)+
    kv("LEN · "+L("剩余","Remaining"),len+" B · "+left+" B")+
    kv(L("当前突发","Current burst"),s["dma.busy_r"]?s["dma.chunk"]+L(" 字"," words"):"—")+
    `<div class="sr-line">${lamp(s["dma.busy_r"],"BUSY")}${lamp(s["dma.done_r"],"DONE")}
      ${lamp(s["dma.err_r"],"ERR")}${lamp(s["plic.dma_irq"],"IRQ6")}</div>`);
}

function busMonitor(detail,L){
  return group("AXI4 Xbar · "+L("主控仲裁","Master grants"),
    [0,1].map(m=>{
      const ts=detail.axi.filter(x=>x.m===m);
      const channels=ts.map(x=>`<div>${x.ch} ${x.fire?"✓":"WAIT"} · ${x.target==null?"—":"S"+x.target}
        ${hex(x.value,x.ch==="B"?1:8)}${x.beats?" ×"+x.beats:""}</div>`).join("");
      return `<div class="sr-master">${lamp(ts.some(x=>x.fire),m?"M1 · DMA":"M0 · Core")}<b>${channels||"IDLE"}</b></div>`;
    }).join("")+`<small>${L("✓ 表示本拍 valid 与 ready 同时有效。","✓ marks a valid / ready handshake.")}</small>`);
}

function pins(frames,index,L){
  const {s,segment}=frames[index],recent=frames.slice(Math.max(0,index-15),index+1).filter(f=>f.segment===segment);
  const wave=(signal,label)=>`<div class="sr-wave"><b>${label}</b><svg viewBox="0 0 192 18" preserveAspectRatio="none"><path d="${recent.map(({s},i)=>
    (i?"V":"M"+12*(16-recent.length)+" ")+(s[signal]?3:15)+"h12").join("")}"/></svg></div>`;
  const cmd=command(s),open=s["sdram.open_rb"];
  const cmds=recent.filter(f=>command(f.s)!=="NOP").map(f=>command(f.s));
  return group("NOR · "+norPhase(s,L).title,
    kv("Opcode · Address",hex(s["nor.opcode"],2)+" · "+hex(s["nor.address"],6))+
    kv("IO in / out / OE",["in","out","oe"].map(k=>hex(s["nor.nor_io_"+k],1)).join(" / "))+
    wave("nor.nor_cs_n","CS_N")+wave("nor.nor_sck","SCK")+kv("Refill",hex(s["nor.refill_data"])))+
    group("SDRAM · "+L(...dramStates[s["sdram.state"]]),kv("CMD[3:0]",cmd+" · "+s["sdram.cmd_r"].toString(2).padStart(4,"0"))+
    kv("Bank · Row · Col",["ACT","RD","WR"].includes(cmd)?
      [s["sdram.sdram_ba"],cmd==="ACT"?s["sdram.sdram_addr"]:open>>2,cmd==="ACT"?"—":s["sdram.sdram_addr"]&1023].join(" · "):"—")+
    wave("sdram.sdram_ras_n","RAS_N")+wave("sdram.sdram_cas_n","CAS_N")+wave("sdram.sdram_we_n","WE_N")+
    kv(L("近 16 拍命令","Last 16 cycles"),cmds.join(" › ")||"NOP"));
}

function monitor(trace,frames,index,d,L){
  const f=frames[index],s=f.s;
  const board={
    "timer-uart":()=>clint(s,frames[index+1]?.t===f.t+1?frames[index+1].s:null,L)+terminal(trace,f,L),
    "plic-irq":()=>plic(s,L)+terminal(trace,f,L),
    "dma-coherence":()=>dma(s,L)+busMonitor(d,L),
    "nor-sdram":()=>pins(frames,index,L)
  };
  const op={issue:L("派发","Issue"),ex:L("执行","EX"),retire:L("提交","Retire")};
  const core=kv("Fetch PC",hex(s["core.dbg_fetch_pc"]))+
    f.instructions.map(i=>kv(op[i.stage]+" · "+i.unit.toUpperCase(),hex(i.pc)+" · "+esc(i.asm))).join("")+
    (s["core.trap_valid"]?kv("mcause · mepc",hex(s["core.trap_mcause"])+" · "+hex(s["core.trap_mepc"])):"");
  const b=d.bus;
  const apb=b?group("APB4 · P"+b.slot,kv("PADDR",hex(b.offset,4))+kv(b.write?"PWDATA":"PRDATA",hex(b.value))):"";
  return board[trace.id]()+group("Proto-Core · Single-Issue",core)+apb+
    (trace.id==="dma-coherence"?"":busMonitor(d,L));
}

function provenance(trace,windows,L){
  return `${replayHeading(trace.source)}<p>${captureScope(trace,L)}</p>
    <p>${L("采样点位于时钟上升沿前。每个窗口连续回放至末拍。串口输出按完整仿真中非回环模式的 THR 写入顺序还原。","Samples precede the rising edge. Playback stops at the end of each window. UART output follows non-loopback THR writes from the full run.")}</p>
    ${trace.dmaAudit?`<p>${L("原测试以轮询检查结果。演示程序只把 DMA CTRL 从 1 改为 3，额外使能 IRQ6。两次运行均通过。","The polling test and its IRQ6-enabled variant both passed. Only DMA CTRL changed from 1 to 3.")}</p>`:""}
    ${kv(L("仿真总周期数","Full run"),numeric.format(trace.cycles))}${kv(L("已采集周期数","Captured cycles"),numeric.format(trace.frames.length))}
    <div class="sr-windows">${windows.map((w,i)=>`<div><span>${windowLabel(i,L)} · ${w.title}</span><small>${cycleRange(w,L)}</small></div>`).join("")}</div>
    ${kv("Boot",trace.boot)}${kv("proto-soc",trace.soc.slice(0,12))}${kv("proto-core",trace.core.slice(0,12))}
    <p>${esc(trace.verilator)}</p><pre>${esc(trace.flags)}\n${esc(JSON.stringify(trace.parameters,null,2))}</pre>
    <h3>${L("完整串口日志","Full UART log")}</h3><pre>${esc(trace.uartText)}</pre>`;
}

export function mountReplay({app,L,read,paintGraph,camera,state,url,showLive}){
  const $=s=>app.querySelector(s),transport=$("#socTransport"),content=$("#socContent");
  const timeline=$(".sr-timeline"),controls=$(".sr-controls");
  const preview=document.createElement("div");
  preview.className="sr-preview";
  preview.hidden=true;
  transport.after(preview);
  const requested=url.searchParams.get("scene");
  let name=Object.hasOwn(scenarios,requested)?requested:"timer-uart",index=0,trace,frames,version=0;
  let timer=null,speed=1,expanded=false,guide;
  const options=()=>Object.entries(scenarios).map(([key,names])=>
    `<option value="${key}" ${name===key?"selected":""}>${L(...names)}</option>`).join("");
  const eventButton=(action,title,label)=>`<button data-replay="${action}" aria-label="${title}" title="${title}">${label}</button>`;
  const nextLabel=()=>L("下一阶段","Next phase");
  function livePanel(){
    const previous=L("上一阶段","Previous phase");
    const flow=guide.intro.split(" → ").map(step=>`<span>${esc(step)}</span>`).join(" → ");
    const marks=guide.phases.map(({t,title},i)=>
      `<button data-tick="${t}"><b>${i+1} ·</b> ${title}</button>`).join("");
    return `<div class="sr-guide">
      <div class="sr-intro"><b>${L("主线","Flow")}</b><div>${flow}</div></div>
      <div class="sr-nav"><b id="srPosition"></b>
        <button id="srReturn" data-replay="return" title="${L("返回当前阶段关键周期","Return to the phase reference cycle")}" hidden>↶ ${L("关键拍","Key cycle")}</button>
        ${eventButton("back",previous,"← "+previous)}
        ${eventButton("event",nextLabel(),nextLabel()+" →")}
      </div>
      <div class="sr-marks">${marks}</div>
      <div class="sr-hints">
        <b>${L("当前","Now")}</b><span id="srAction"></span>
        <b>${L("下一步","Next")}</b><span id="srWatch"></span>
      </div>
    </div><div id="srMonitors"></div>`;
  }
  function updateGuide(t,detail){
    const {phases,nearest}=guide,i=nearest(t),phase=phases[i],near=phase.t!==t;
    const badge=$("#srStep"),position=L("阶段 ","Phase ")+(i+1)+"/"+phases.length;
    const heading=position+" · "+(near?L("微调","Step"):phase.title);
    // While scrubbing, describe the actual sample, not the nearest bookmark.
    if(state.view==="live"){
      const event=detail.kind==="idle"?detail.notes[1]:detail.notes[0];
      $("#srAction").textContent=near?event:phase.now;
      $("#srWatch").textContent=t<phase.t?phase.now:phase.next;
    }
    // Keep the phase announcement and controls stable during cycle playback.
    if(badge.textContent===heading)return;
    badge.textContent=heading;
    badge.classList.toggle("near",near);
    const wrap=i===phases.length-1;
    const next=wrap?L("返回阶段 1","Phase 1"):nextLabel();
    for(const b of app.querySelectorAll("[data-replay=event]")){
      b.title=next;
      b.setAttribute("aria-label",next);
      if(!transport.contains(b))b.textContent=wrap?"↺ "+next:next+" →";
    }
    if(state.view!=="live")return;
    $("#srPosition").hidden=near;
    $("#srPosition").textContent=position;
    $("[data-replay=back]").disabled=i===0;
    for(const b of content.querySelectorAll(".sr-marks button")){
      b.setAttribute("aria-pressed",Number(b.dataset.tick)===phase.t);
    }
    $("#srReturn").hidden=!near;
  }
  function layout(){
    transport.hidden=state.mode!=="replay";
    app.style.setProperty("--transport",transport.hidden?"0px":expanded?"108px":"50px");
    camera.fit();
  }
  const currentWindow=()=>guide.windows[frames[index].segment];
  // The range input covers the cells. Map the pointer to the nearest thumb
  // centre without seeking or interrupting playback.
  controls.addEventListener("pointermove",e=>{
    if(e.target.id!=="srSlider"||!trace)return;
    const {start,end}=currentWindow(),track=$(".sr-track").getBoundingClientRect();
    const fraction=Math.max(0,Math.min(1,(e.clientX-track.left)/track.width));
    const i=start+Math.round(fraction*(end-start));
    if(!preview.hidden&&Number(preview.dataset.index)===i)return;
    const {kind,notes}=describe(frames[i],L),pos=`${i-start+1}/${end-start+1}`;
    preview.dataset.index=i;
    preview.innerHTML=`<b class="sr-event ${kind}">${L(...eventNames[kind])} · ${L("第 "+pos+" 拍","Cycle "+pos)}</b>
      <div>${esc((kind==="idle"?notes.slice(1):notes).join(" · "))}</div>`;
    preview.hidden=false;
    const half=preview.offsetWidth/2,sheet=transport.parentElement.getBoundingClientRect();
    const left=$("#socFoot>span").getBoundingClientRect().right+8;
    const x=Math.max(left+half,Math.min(e.clientX,track.right-half));
    preview.style.left=Math.min(x,sheet.right-half-8)-sheet.left+"px";
  });
  controls.addEventListener("pointerout",e=>{if(e.target.id==="srSlider")preview.hidden=true;});
  function updatePlay(){
    const button=$("[data-replay=play]");
    if(!button)return;
    const ended=trace&&index===currentWindow().end;
    button.textContent=timer?"Ⅱ":ended?"↻":"▶";
    button.title=timer?L("暂停","Pause"):ended?L("重播当前窗口","Replay this window"):L("播放当前窗口","Play this window");
    button.setAttribute("aria-label",button.title);
  }
  function stop(){
    clearInterval(timer);timer=null;
    updatePlay();
  }
  function play(){
    if(timer)return stop();
    const {start,end}=currentWindow();
    if(start===end)return;
    if(index===end)seek(start);
    timer=setInterval(()=>scrub(index+1),250/speed);
    updatePlay();
  }
  // Only phase and window navigation can cross a gap in the capture.
  function scrub(i){
    const {start,end}=currentWindow();
    seek(Math.max(start,Math.min(i,end)));
  }
  function updateTransport({t,segment}){
    const {start,end,title}=currentWindow(),slider=$("#srSlider"),range=$("#srRange");
    if(slider.dataset.segment!==String(segment)){
      preview.hidden=true;
      slider.dataset.segment=segment;
      slider.min=start;slider.max=end;
      $(".sr-track").innerHTML=frames.slice(start,end+1).map(f=>`<i class="${f.kind}"></i>`).join("");
      timeline.querySelectorAll(".sr-segments button").forEach((b,i)=>b.setAttribute("aria-pressed",i===segment));
    }
    const pos=`${segment+1}/${guide.windows.length}`,count=`${index-start+1}/${end-start+1}`;
    range.textContent=L(`窗口 ${pos} · 第 ${count} 拍`,`Win ${pos} · ${count}`);
    range.title=title+" · "+cycleLabel(t,L)+"\n"+captureScope(trace,L);
    slider.value=index;
    slider.setAttribute("aria-valuetext",range.textContent);
    $("[data-replay=prev]").disabled=index===start;
    $("[data-replay=next]").disabled=index===end;
    if(index===end)stop();
    else if(!timer)updatePlay();
  }
  function seek(i){
    if(!trace)return;
    index=i;
    const f=frames[index],{t}=f;
    const d=describe(f,L);
    updateGuide(t,d);
    updateTransport(f);
    const summary=$("#srSummary");
    summary.className="sr-event "+d.kind;
    summary.textContent=d.notes.join(" · ");
    summary.title=d.kind==="idle"?summary.textContent:L(...eventNames[d.kind])+" · "+summary.textContent;
    if(state.view==="live"){
      $("#srMonitors").innerHTML=monitor(trace,frames,index,d,L);
      const screen=$(".sr-console");
      if(screen)screen.scrollTop=screen.scrollHeight;
    }else{
      if(state.view==="samples")content.innerHTML=snapshot(state.node,f,L);
      $("#srSampleCycle").textContent=cycleLabel(t,L);
    }
    paintGraph(d);
    app.dataset.cycle=t;app.dataset.scenario=name;
  }
  function render(){
    preview.hidden=true;
    const label=nextLabel();
    $("#socBand").innerHTML=`<strong id="srStep" aria-live="polite"></strong><span id="srSummary"></span>
      <select id="srScene" aria-label="${L("仿真场景","Scenario")}">${options()}</select>${eventButton("event",label,label+" →")}`;
    if(!trace){
      $("#srSummary").textContent=L("正在读取仿真窗口…","Loading capture…");
      content.textContent="";timeline.replaceChildren();controls.replaceChildren();return;
    }
    guide=replayGuide(trace,frames,L);
    const bars=guide.windows.map((w,i)=>
      `<button data-tick="${w.first}" title="${cycleRange(w,L)}"><span>${windowLabel(i,L)}</span> ${w.title}</button>`).join("");
    timeline.hidden=!expanded;
    timeline.innerHTML=`<div class="sr-segments">${bars}</div>
      <div class="sr-key">${eventKey(L)}
      <small>${captureScope(trace,L)}</small></div>`;
    controls.innerHTML=`${eventButton("prev",L("上一拍","Previous cycle"),"‹")}
      ${eventButton("play",L("播放当前窗口","Play this window"),"▶")}${eventButton("next",L("下一拍","Next cycle"),"›")}
      ${eventButton("event",label,"⇥")}
      <div class="sr-scrub"><div class="sr-track" aria-hidden="true"></div><input type="range" id="srSlider" aria-label="${L("窗口内周期","Cycle within window")}" aria-describedby="srSummary"></div>
      <span id="srRange"></span><select id="srSpeed" aria-label="${L("倍速","Speed")}">${[.5,1,2,4].map(v=>
        `<option value="${v}" ${v===speed?"selected":""}>${v}×</option>`).join("")}</select>
      <button data-replay="timeline" aria-expanded="${expanded}">${L("事件时间轴","Events")} ${expanded?"▾":"▴"}</button>`;
    if(state.view==="live")content.innerHTML=livePanel();
    if(state.view==="capture")content.innerHTML=provenance(trace,guide.windows,L);
    seek(index??guide.phases[0].index);
  }
  async function load(scene,redraw=render){
    const request=++version;
    stop();name=scene;trace=null;index=null;
    state.view="live";state.node=primary[name];
    url.searchParams.set("scene",name);
    history.replaceState(null,"",url);
    delete app.dataset.scenario;
    delete app.dataset.cycle;
    redraw();paintGraph({metric:()=>"",ids:[],edges:[]});
    try{
      const result=await read("data/proto-soc/traces/"+name+".json?v=soc-stage-b2");
      if(request!==version)return;
      trace=result;frames=decodeFrames(trace);
      for(const f of frames)f.kind=describe(f,L).kind;
      render();
    }catch(err){
      if(request!==version)return;
      $("#srSummary").textContent=L("读取失败","Load failed")+" · "+err.message;
    }
  }
  function move(action){
    if(!trace)return;
    if(action==="play")return play();
    stop();
    if(action==="timeline"){
      expanded=!expanded;render();layout();return;
    }
    if(action==="next"||action==="prev")return scrub(index+(action==="next"?1:-1));
    const {phases,nearest}=guide,i=nearest(frames[index].t);
    const target=action==="event"?(i+1)%phases.length:action==="back"?Math.max(0,i-1):i;
    if(state.view==="live")content.scrollTop=0;
    seek(phases[target].index);
  }
  app.addEventListener("click",e=>{
    const b=e.target.closest("[data-tick],[data-replay]");
    if(state.mode!=="replay"||!b||!trace)return;
    if(b.dataset.tick){stop();seek(frames.findIndex(f=>f.t===Number(b.dataset.tick)));}
    else move(b.dataset.replay);
  });
  app.addEventListener("input",e=>{
    if(e.target.id==="srSlider"){stop();scrub(e.target.valueAsNumber);}
  });
  app.addEventListener("change",e=>{
    if(e.target.id==="srSpeed"){speed=Number(e.target.value);if(timer){stop();play();}}
    if(e.target.id==="srScene")load(e.target.value,showLive);
  });
  document.addEventListener("keydown",e=>{
    if(state.mode!=="replay"||e.target.closest("input,select,dialog")||document.querySelector("dialog[open]"))return;
    if(e.key===" "&&e.target.closest("button"))return;
    const action=({ArrowLeft:"prev",ArrowRight:"next"," ":"play"})[e.key];
    if(action){e.preventDefault();move(action);}
  });
  return {
    legend:()=>`<section class="sr-legend"><h3>${L("回放进度条","Replay progress bar")}</h3>
      <div class="sr-key">${eventKey(L)}</div>
      <small>${L("灰色表示本拍无 AXI 或 APB 握手，核内仍可执行指令。","Gray means no AXI or APB handshake. The core may still execute instructions.")}</small></section>`,
    tabs:()=>[["live",L("实时监视","Live")],["samples",L("寄存器","Signals")],["capture",L("采集信息","Capture")]],
    render,stop,layout,refresh:()=>seek(index),
    enter:()=>load(name),
    leave(){stop();preview.hidden=true;version++;trace=null;frames=null;delete app.dataset.scenario;delete app.dataset.cycle;}
  };
}
