import {nodes,aliases} from "./soc-map.js?v=soc-b1";
import {replayGuide} from "./soc-replay-guide.js?v=soc-guide-1";
import {scenarios,decodeFrames,describe,command,hex,pair,byte,sources,norStates,dramStates,dmaStates} from "./soc-transactions.js?v=soc-stage-b2";

const esc=s=>String(s).replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;");
const lamp=(on,label)=>`<span class="sr-lamp${on?" on":""}" title="${on?1:0}" aria-label="${label} ${on?1:0}">${label}</span>`;
const kv=(label,value)=>`<div class="kv"><span>${label}</span><strong>${value}</strong></div>`;
const group=(name,body)=>`<section><h3>${name}</h3>${body}</section>`;
const bits=(value,start=1)=>Array.from({length:6},(_,i)=>value&(1<<i)?i+start:null).filter(Boolean).join(", ")||"—";
const bar=ratio=>`<progress max="1" value="${Math.min(1,ratio)}"></progress>`;
const primary={"timer-uart":"clint","plic-irq":"plic","dma-coherence":"dma","nor-sdram":"nor"};
const snapshotGroup={clock:"reset",dramio:"sdram",flash:"nor",pads:"gpio",sd:"spi",twi:"i2c",serial:"uart"};

function snapshot(id,frame,L){
  const key=aliases[id]??snapshotGroup[id]??id;
  const {s,changed}=frame;
  const keys=Object.keys(s).filter(k=>k.startsWith(key+".")||key==="xbar"&&/^m[01]\./.test(k)||
    k==="plic."+key+"_irq"||key==="clint"&&["core.irq_timer","core.irq_software"].includes(k));
  const title=nodes[id].title;
  if(!keys.length)return group(title,L("当前配置未启用此模块。","Inactive in this configuration."));
  return `<div class="drawer-heading"><h2>${title}</h2><small>RTL · T${frame.t}</small></div>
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
  return group("DMA · "+dmaStates[s["dma.state"]],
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
  return group("NOR · "+norStates[s["nor.state"]],
    kv("Opcode · Address",hex(s["nor.opcode"],2)+" · "+hex(s["nor.address"],6))+
    kv("IO in / out / OE",["in","out","oe"].map(k=>hex(s["nor.nor_io_"+k],1)).join(" / "))+
    wave("nor.nor_cs_n","CS_N")+wave("nor.nor_sck","SCK")+kv("Refill",hex(s["nor.refill_data"])))+
    group("SDRAM · "+dramStates[s["sdram.state"]],kv("CMD[3:0]",cmd+" · "+s["sdram.cmd_r"].toString(2).padStart(4,"0"))+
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

function provenance(trace,L){
  return `<h2>${trace.source}</h2><p>${L("每拍取上升沿前的稳定信号。仅展示所列连续窗口，分段处跳过未收录周期。串口按整个仿真的非回环 THR 写入逐字节还原。","Samples precede the rising edge. Gaps between the listed windows are skipped. UART text follows non-loopback THR writes from the full run.")}</p>
    ${trace.dmaAudit?`<p>${L("原测试以轮询检查结果。演示程序只把 DMA CTRL 从 1 改为 3，额外使能 IRQ6。两次运行均通过。","The polling test and its IRQ6-enabled variant both passed. Only DMA CTRL changed from 1 to 3.")}</p>`:""}
    ${kv(L("仿真总拍数","Full run"),trace.cycles)}${kv(L("教学窗口","Captured cycles"),trace.frames.length)}
    <pre>${trace.windows.map(([a,b])=>"T"+a+" – T"+b).join("\n")}</pre>
    ${kv("Boot",trace.boot)}${kv("proto-soc",trace.soc.slice(0,12))}${kv("proto-core",trace.core.slice(0,12))}
    <p>${esc(trace.verilator)}</p><pre>${esc(trace.flags)}\n${esc(JSON.stringify(trace.parameters,null,2))}</pre>
    <h3>${L("完整串口日志","Full UART log")}</h3><pre>${esc(trace.uartText)}</pre>`;
}

export function mountReplay({app,L,read,paintGraph,camera,state,url,showLive}){
  const $=s=>app.querySelector(s),transport=$("#socTransport"),content=$("#socContent");
  const requested=url.searchParams.get("scene");
  let name=Object.hasOwn(scenarios,requested)?requested:"timer-uart",index=0,trace,frames,version=0;
  let timer=null,speed=1,expanded=false,guide;
  const options=()=>Object.entries(scenarios).map(([key,names])=>
    `<option value="${key}" ${name===key?"selected":""}>${L(...names)}</option>`).join("");
  const eventButton=(action,title,label)=>`<button data-replay="${action}" aria-label="${title}" title="${title}">${label}</button>`;
  const nextLabel=()=>L("下一步","Next step");
  function livePanel(){
    const previous=L("上一步","Previous step");
    const total=trace.cycles.toLocaleString("en-US"),n=trace.windows.length;
    const scope=L(`原仿真约 ${(trace.cycles/10000).toFixed(2)} 万拍 · 节选 ${n} 段，保留 RTL 绝对拍号`,
      `${total} cycles · ${n} excerpts · absolute RTL cycle numbers`);
    const marks=guide.steps.map(({t,title},i)=>
      `<button data-tick="${t}" title="T${t} · ${title}"><b>${i+1}</b>${title}</button>`).join("");
    return `<div class="sr-guide">
      <div class="sr-intro">${guide.intro}<small title="${total} ${L("拍","cycles")}">${scope}</small></div>
      <div class="sr-nav"><b id="srPosition"></b><button id="srReturn" data-replay="return" hidden></button>
        ${eventButton("back",previous,"← "+previous)}
        ${eventButton("event",nextLabel(),nextLabel()+" →")}
      </div>
      <div class="sr-marks">${marks}</div>
      <div class="sr-hints">
        <b>${L("这一步","Action")}</b><span id="srAction"></span>
        <b>${L("看哪里","Watch")}</b><span id="srWatch"></span>
      </div>
    </div><div id="srMonitors"></div>`;
  }
  function updateGuide(t){
    const {steps,nearest}=guide,i=nearest(t),step=steps[i],near=step.t!==t;
    const badge=$("#srStep"),count=(i+1)+"/"+steps.length;
    const position=L("步骤 ","Step ")+count;
    const label=near?L(position+" 附近","Near step "+count):position;
    const heading=label+" · "+step.title;
    // Keep the step announcement and controls stable during cycle playback.
    if(badge.textContent===heading)return;
    badge.textContent=heading;
    badge.classList.toggle("near",near);
    const wrap=i===steps.length-1;
    const next=wrap?L("回到第 1 步","Back to step 1"):nextLabel();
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
      b.setAttribute("aria-pressed",Number(b.dataset.tick)===step.t);
    }
    $("#srAction").textContent=step.action;
    $("#srWatch").textContent=step.watch;
    $("#srReturn").hidden=!near;
    $("#srReturn").textContent=L("回到 T","Go to T")+step.t;
    $("#srReturn").title=L("回到本步关键拍","Return to this step")+" · T"+step.t;
  }
  function layout(){
    transport.hidden=state.mode!=="replay";
    app.style.setProperty("--transport",transport.hidden?"0px":expanded?"108px":"50px");
    camera.fit();
  }
  function stop(){
    clearInterval(timer);timer=null;
    const play=$("[data-replay=play]");
    if(play){
      play.textContent="▶";play.title=L("播放","Play");play.setAttribute("aria-label",play.title);
    }
  }
  function play(){
    if(timer)return stop();
    if(index===frames.length-1)seek(0);
    const btn=$("[data-replay=play]");
    btn.textContent="Ⅱ";btn.title=L("暂停","Pause");btn.setAttribute("aria-label",btn.title);
    timer=setInterval(()=>seek(index+1),250/speed);
  }
  function seek(i){
    if(!trace)return;
    index=Math.max(0,Math.min(i,frames.length-1));
    if(index===frames.length-1)stop();
    const f=frames[index],{t,segment}=f;
    const d=describe(f,L);
    const [first,last]=trace.windows[segment];
    updateGuide(t);
    const story=(f.start&&index?L("新窗口，上一段止于 T","New window, previous segment ended at T")+frames[index-1].t+" · ":"")+d.notes.join(" · ");
    $("#srCycle").title=L("上升沿前采样","Pre-edge sample")+" · "+L("窗口","Window")+" "+(segment+1);
    $("#srCycle").textContent="T"+t;
    $("#srSummary").textContent=story;
    $("#srSummary").title=$("#srSummary").textContent;
    $("#srSlider").value=index;
    $("#srSlider").setAttribute("aria-valuetext","T"+t);
    $("#srRange").textContent=`${L("窗口 ","Win ")}${segment+1}/${trace.windows.length} · T${first}–${last}`;
    $("#srRange").title=L("按连续窗口回放，段间跳过未采集周期","Continuous windows only. Gaps are skipped.");
    for(const b of app.querySelectorAll("[data-replay=prev]"))b.disabled=!index;
    $("[data-replay=next]").disabled=index===frames.length-1;
    for(const button of transport.querySelectorAll(".sr-segments button"))button.setAttribute("aria-pressed",Number(button.dataset.tick)===first);
    if(state.view==="live"){
      $("#srMonitors").innerHTML=monitor(trace,frames,index,d,L);
      const screen=$(".sr-console");
      if(screen)screen.scrollTop=screen.scrollHeight;
    }else if(state.view==="samples")content.innerHTML=snapshot(state.node,f,L);
    paintGraph(d);
    app.dataset.cycle=t;app.dataset.scenario=name;
  }
  function render(){
    const label=nextLabel();
    $("#socBand").innerHTML=`<strong id="srStep" aria-live="polite"></strong><b id="srCycle"></b><span id="srSummary"></span>
      <select id="srScene" aria-label="${L("仿真场景","Scenario")}">${options()}</select>${eventButton("event",label,label+" →")}`;
    if(!trace){
      $("#srSummary").textContent=L("正在读取仿真窗口…","Loading capture…");
      content.textContent="";transport.replaceChildren();return;
    }
    const stops=frames.map((f,i)=>`<i style="left:${100*i/frames.length}%;width:${100/frames.length}%" class="${f.kind}${f.start?" start":""}"></i>`).join("");
    const bars=trace.windows.map(([a,b],i)=>`<button data-tick="${a}" title="T${a} – T${b}" style="flex:${b-a+1}">${i+1} · T${a}</button>`).join("");
    const timeline=L("事件时间轴","Events");
    transport.innerHTML=`<div class="sr-timeline" ${expanded?"":"hidden"}>
      <div class="sr-segments">${bars}</div>
      <div class="sr-key"><span class="axi">AXI</span><span class="apb">APB</span><span class="irq">IRQ</span><span class="pin">I/O</span>
      ${L("竖线为窗口边界，段间跳过未收录拍","Dividers separate windows. Gaps are skipped.")}</div></div>
      <div class="sr-controls">${eventButton("prev",L("上一拍","Previous cycle"),"‹")}
      ${eventButton("play",L("播放","Play"),"▶")}${eventButton("next",L("下一拍","Next cycle"),"›")}
      ${eventButton("event",label,"⇥")}
      <div class="sr-scrub"><div class="sr-track">${stops}</div><input type="range" id="srSlider" min="0" max="${frames.length-1}" aria-label="${L("回放周期","Replay cycle")}"></div>
      <span id="srRange"></span><select id="srSpeed" aria-label="${L("倍速","Speed")}">${[.5,1,2,4].map(v=>
        `<option value="${v}" ${v===speed?"selected":""}>${v}×</option>`).join("")}</select>
      <button data-replay="timeline" aria-expanded="${expanded}">${timeline} ${expanded?"▾":"▴"}</button></div>`;
    guide=replayGuide(trace,frames,L);
    if(state.view==="live")content.innerHTML=livePanel();
    if(state.view==="capture")content.innerHTML=provenance(trace,L);
    seek(index??guide.steps[0].index);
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
    if(action==="next"||action==="prev")return seek(index+(action==="next"?1:-1));
    const {steps,nearest}=guide,i=nearest(frames[index].t);
    const target=action==="event"?(i+1)%steps.length:action==="back"?Math.max(0,i-1):i;
    if(state.view==="live")content.scrollTop=0;
    seek(steps[target].index);
  }
  app.addEventListener("click",e=>{
    const b=e.target.closest("[data-tick],[data-replay]");
    if(state.mode!=="replay"||!b||!trace)return;
    if(b.dataset.tick){stop();seek(frames.findIndex(f=>f.t===Number(b.dataset.tick)));}
    else move(b.dataset.replay);
  });
  app.addEventListener("input",e=>{
    if(e.target.id==="srSlider"){stop();seek(Number(e.target.value));}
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
    tabs:()=>[["live",L("实时监视","Live")],["samples",L("寄存器","Signals")],["capture",L("采集信息","Capture")]],
    render,stop,layout,refresh:()=>seek(index),
    enter:()=>load(name),
    leave(){stop();version++;trace=null;frames=null;delete app.dataset.scenario;delete app.dataset.cycle;}
  };
}
