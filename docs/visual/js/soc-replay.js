import {nodes,aliases} from "./soc-map.js?v=soc-b1";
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

function clint(s,L){
  const time=pair(s,"clint.mtime"),cmp=pair(s,"clint.mtimecmp");
  const distant=s["clint.mtimecmp_hi"]===0xffffffff&&time<cmp;
  return group("CLINT · "+L("本地中断","Local interrupts"),
    `<div class="sr-line">${lamp(s["core.irq_timer"],"irq_timer")}${lamp(s["core.irq_software"],"irq_software")}</div>`+
    kv("mtime",time)+bar(cmp?Number(time)/Number(cmp):1)+kv("mtimecmp",distant?hex(cmp,16):cmp)+
    kv("msip",s["clint.msip"])+`<small>${time>=cmp?L("计时已达到比较值，定时中断有效。","Timer reached the compare value. MTIP asserted."):
      distant?L("比较值高 32 位为全 1，当前未触发定时中断。","The compare high word is all ones. MTIP is inactive."):
      L("距离定时中断还有 ","Ticks to timer interrupt · ")+(cmp-time)+L(" 拍。","")}</small>`);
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
    "timer-uart":()=>clint(s,L)+terminal(trace,f,L),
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

export function mountReplay({app,L,read,paintGraph,camera,state,url}){
  const $=s=>app.querySelector(s),transport=$("#socTransport"),content=$("#socContent");
  const requested=url.searchParams.get("scene");
  let name=Object.hasOwn(scenarios,requested)?requested:"timer-uart",index=0,trace,frames,version=0;
  let timer=null,speed=1,expanded=false;
  const options=()=>Object.entries(scenarios).map(([key,names])=>
    `<option value="${key}" ${name===key?"selected":""}>${L(...names)}</option>`).join("");
  const eventButton=(action,title,label)=>`<button data-replay="${action}" aria-label="${title}" title="${title}">${label}</button>`;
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
    const [first,last]=trace.windows[segment],mark=trace.bookmarks.find(([k])=>k===t);
    const note=mark?L(mark[1],mark[2]):"";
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
      const bookmarks=trace.bookmarks.map(([k,zh,en])=>`<button data-tick="${k}" aria-pressed="${k===t}">
        <b>T${k}</b><span>${L(zh,en)}</span></button>`).join("");
      content.innerHTML=`<div class="sr-heading"><b>T${t}</b> ${note||L(...scenarios[name])}</div>
        <p class="sr-story">${esc(story)}</p><div class="sr-marks">${bookmarks}</div>`+monitor(trace,frames,index,d,L);
      const screen=$(".sr-console");
      if(screen)screen.scrollTop=screen.scrollHeight;
    }else if(state.view==="samples")content.innerHTML=snapshot(state.node,f,L);
    paintGraph(d);
    app.dataset.cycle=t;app.dataset.scenario=name;
  }
  function render(){
    const label=L("下一关键事件","Next event");
    $("#socBand").innerHTML=`<strong id="srCycle"></strong><span id="srSummary"></span>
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
    if(state.view==="capture")content.innerHTML=provenance(trace,L);
    seek(index);
  }
  async function load(scene){
    const request=++version;
    stop();name=scene;trace=null;
    state.view="live";state.node=primary[name];
    url.searchParams.set("scene",name);
    history.replaceState(null,"",url);
    delete app.dataset.scenario;
    render();paintGraph({metric:()=>"",ids:[],edges:[]});
    try{
      const result=await read("data/proto-soc/traces/"+name+".json?v=soc-stage-b2");
      if(request!==version)return;
      trace=result;frames=decodeFrames(trace);
      for(const f of frames)f.kind=describe(f,L).kind;
      index=frames.findIndex(f=>f.t===trace.bookmarks[0][0]);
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
    if(action==="event"){
      const isEvent=f=>trace.bookmarks.some(([t])=>t===f.t)||(f.s["bridge.psel"]===16384&&f.s["bridge.pwrite"]&&f.s["bridge.penable"])||
        command(f.s)==="ACT"||f.changed.has("core.irq_timer")||f.changed.has("core.irq_external");
      const next=frames.findIndex((f,i)=>i>index&&isEvent(f));
      seek(next<0?frames.findIndex(isEvent):next);
    }else seek(index+(action==="next"?1:-1));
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
    if(e.target.id==="srScene"){
      const scene=e.target.value;
      $("#socTabs [data-view=live]").click();
      load(scene);
    }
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
