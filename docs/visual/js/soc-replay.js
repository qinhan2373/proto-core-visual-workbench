import {mountWire,routedMaster} from "./soc-panels.js?v=soc-parity-02";
import {nodes,aliases,slots} from "./soc-map.js?v=soc-sta-5";
import {addressConfig,romSummary} from "./soc-lessons.js?v=soc-address-a2";
import {adjacentSample,replayGuide} from "./soc-replay-guide.js?v=wide-programs-1";
import {downsizerMode,scenarios,decodeFrames,describe,command,byte,hex,pair,sources,norPhase,dramStates,dmaStates,eventNames,sramWord} from "./soc-transactions.js?v=pin-widgets-1";
import {hasIfuRequest} from "./soc-core-focus.js?v=drill15-1";
import {programBase,programArch,isProgramScene,programNames,sceneForArch,supportsArch,captureField,accessFault,responses,i2cPhase,tcmAction} from "./soc-single-programs.js?v=wide-programs-1";

const eventKey=L=>Object.entries(eventNames).map(([kind,label])=>
  `<span class="sr-event ${kind}">${L(...label)}</span>`).join("");
const esc=s=>String(s).replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;");
function eventRows(detail,L,full=false){
  const labels={...eventNames,core:["核内","Core"],level:["电平 / 状态","Level / state"]};
  return detail.events.map(e=>`<div class="sr-row">
    <b class="sr-event ${e.kind}">${L(...labels[e.kind])}</b>
    <div>${esc(e.text)}${full&&e.evidence?`<small>${esc(e.evidence)}</small>`:""}</div>
  </div>`).join("");
}
const lamp=(on,label)=>`<span class="sr-lamp${on?" on":""}" title="${on?1:0}" aria-label="${label} ${on?1:0}">${label}</span>`;
const kv=(label,value)=>`<div class="kv"><span>${label}</span><strong>${value}</strong></div>`;
const group=(name,body,action="")=>`<section><h3>${name}${action}</h3>${body}</section>`;
const bits=(value,start=1)=>Array.from({length:6},(_,i)=>value&(1<<i)?i+start:null).filter(Boolean).join(", ")||"—";
const bar=ratio=>`<progress max="1" value="${Math.min(1,ratio)}"></progress>`;
const primary={"spi-i2c":"sys","dma-tcm":"tcm","uart-hello":"uart","gpio-led-irq":"gpio","bus-fault-trap":"xbar","timer-uart":"clint","plic-irq":"plic","dma-coherence":"dma","nor-sdram":"nor","core-datapath":"core"};
const pinDemos={serial:"uart-hello",pads:"gpio-led-irq",sd:"spi-i2c",twi:"spi-i2c",flash:"nor-sdram",dramio:"nor-sdram"};
const snapshotGroup={clock:"reset",dramio:"sdram",flash:"nor",pads:"gpio",sd:"spi",twi:"i2c",serial:"uart"};
const numeric=new Intl.NumberFormat("en-US");
const cycleLabel=(t,L)=>L("仿真周期 ","Sim cycle ")+numeric.format(t);
const windowLabel=(i,L)=>L("窗口 ","Window ")+(i+1);
const cycleRange=({first,last},L)=>cycleLabel(first,L)+"–"+numeric.format(last);
const replayHeading=(title,link="")=>`<div class="drawer-heading sr-meta"><h2>${title}</h2><small id="srSampleCycle"></small>${link}</div>`;

function coreFocus(scene,{s,instructions,t,tcm}){
  if(tcm?.fetch)return "IFU · ITCM";
  if(tcm?.load)return "LSU · DTCM";
  if(s["core.trap_valid"])return "TRAP";
  if(s["core.dbus_valid"]&&s["core.dbus_cbo"])
    return ["","cbo.inval","cbo.clean","cbo.flush"][s["core.dbus_cbo"]];
  if(scene.startsWith("core-datapath")&&s["core.dbus_valid"]&&s["core.dbus_write"]){
    const store=instructions.find(i=>i.unit==="lsu"&&i.stage!=="issue");
    if(store)return "LSU · "+esc(store.asm);
  }
  if(s["core.dbus_valid"]||instructions.some(i=>i.unit==="lsu"))return "LSU";
  if(supportsArch(scene)){
    if(instructions.some(i=>i.unit==="csr"))return "CSR";
    if(s["icache.ibus_fire"]||s["m0.arvalid"]&&s["m0.arid"]===1||s["m0.rvalid"]&&s["m0.rid"]===1)return "IFU";
  }else if(hasIfuRequest(scene,t))return "IFU";
  return instructions.find(i=>i.stage==="ex"||i.stage==="issue")?.unit.toUpperCase()??"—";
}

// The two capture formats expose different sides of the fetch interface.
// A held instruction at dispatch says nothing about a new I-bus request.
function coreStages(scene,{s,t,datapath,instructions,tcm},d,L){
  const stages=[];
  const add=(key,name,state,label,detail)=>stages.push({key,name,state,label,detail});
  const wait=L("等待","Wait"),fire=L("握手","Accepted"),quiet="—";
  const reset=s["reset.rst_core"],fetch=datapath?.fetch;
  const m0=d.axi.filter(x=>x.m===0);
  const request=hasIfuRequest(scene,t);
  if(reset)add("ifu","IFU","reset",L("复位","Reset"),"reset.rst_core=1");
  else if(tcm?.fetch)add("ifu","IFU","fire","ITCM ✓","itcm_enable=1 · itcm_ready=1 · "+hex(s["tcm.ibus_addr"]));
  else if(datapath)add("ifu","IFU",fetch?"fire":"no-fire",fetch?L("握手","Fetch ✓"):L("无取指","No fire"),
    fetch?"icache.ibus_fire=1 · "+hex(fetch.address):"icache.ibus_fire=0 · "+L("未采集请求电平","Request level not sampled"));
  else add("ifu","IFU",request?"request":"idle",request?L("请求","Req"):quiet,
    "top.u_core.ibus_valid="+Number(request)+" · "+L("仅采集请求电平","Only the request level is available"));

  const issued=s["core.dispatch_fire"],valid=s["core.inst_valid"],ready=s["core.inst_ready"];
  const dispatchCount=typeof issued==="number"?issued.toString(2).replaceAll("0","").length:Number(!!issued);
  const held=valid&&!ready&&!s["core.csr_redirect_valid"]&&!s["core.trap_valid"];
  add("dispatch","Dispatch",issued?"issue":held?"wait":valid?"valid":"idle",
    issued?L("派发 ×"+dispatchCount,"Issue ×"+dispatchCount):held?wait:valid?L("有效","Valid"):quiet,
    `inst_valid=${valid} · inst_ready=${ready} · dispatch_fire=${issued}`);

  const retiredCount=s["core.retire_cnt"];
  if(programArch(scene)!=="single"&&retiredCount){
    const stage=stages.at(-1);
    const commit=L("提交 ×","Retire ×")+retiredCount;
    if(issued)stage.name=stage.label;
    stage.label=commit;
    stage.detail+=" · retire_cnt="+retiredCount;
    if(!issued)stage.state="retire";
  }
  const dbus=s["core.dbus_valid"],accepted=s["core.dbus_ready"];
  const cbo=dbus&&["","cbo.inval","cbo.clean","cbo.flush"][s["core.dbus_cbo"]];
  const irq=[s["core.irq_timer"]&&"MTIP",s["core.irq_software"]&&"MSIP",s["core.irq_external"]&&"MEIP"].filter(Boolean);
  const ex=(state,label,detail)=>add("ex","EX/LSU",state,label,[detail,...irq].join(" · "));
  if(s["core.trap_valid"])ex("trap","TRAP","trap_valid=1 · trap_mcause="+hex(s["core.trap_mcause"]));
  else if(tcm?.load)ex("fire",L("读 DTCM","DTCM read"),"dtcm_enable=1 · "+hex(s["core.dbus_addr"]));
  else if(dbus){
    const op=cbo?"CBO":s["core.dbus_write"]?L("写","Store"):L("读","Load");
    ex(accepted?"fire":"wait",accepted?op+" ✓":L(op+"等待",op+" wait"),
      (cbo||op)+" "+hex(s["core.dbus_addr"])+" · dbus_valid=1 · dbus_ready="+accepted);
  }else{
    const active=instructions.find(i=>i.stage==="ex"),retired=instructions.find(i=>i.stage==="retire");
    if(active)ex("ex",active.unit.toUpperCase(),L("执行","Executing")+" · "+active.asm);
    else if(retired)ex("retire",L("提交","Retire"),retired.asm+" · retire_cnt="+s["core.retire_cnt"]);
    else if(s["core.trap_pending"])ex("wait",L("待处理","Pending"),"trap_pending=1 · trap_valid=0");
    else ex("idle",quiet,L("本拍无执行、提交、访存或异常","No observed execution, retirement, D-bus request or trap"));
  }

  // A cacheability bit qualifies the current request. It cannot prove a hit.
  const cache=(state,label,detail)=>add("cache","Cache",state,label,detail);
  // ARID/RID are also sampled in the four captures without cache internals.
  // ID 1 identifies the instruction side, not the outcome of its lookup.
  const refill=m0.find(x=>(x.ch==="AR"||x.ch==="R")&&s["m0."+x.ch.toLowerCase()+"id"]===1);
  const dataPath=dbus&&s["dcache.cacheable"]!=null?
    "dcache.cacheable="+s["dcache.cacheable"]+" · dcache.u_start="+s["dcache.u_start"]:"";
  if(tcm?.fetch||tcm?.load)cache("bypass",L("本地端口","Local"),tcmAction(tcm,L));
  else if(fetch)cache(fetch.hit?"hit":"miss",fetch.hit?L("I$ 命中","I$ hit"):L("I$ 未命中","I$ miss"),
    "icache.ibus_fire=1 · icache.hit="+Number(fetch.hit)+(dataPath?" · "+dataPath:""));
  else if(cbo)cache(accepted?"fire":"wait",accepted?"CBO ✓":"CBO…",cbo+" · dbus_valid=1 · dbus_ready="+accepted);
  else if(refill)cache(refill.fire?"fire":"wait","I$ "+refill.ch+(refill.fire?"✓":"…"),
    "M0 · "+refill.ch+"ID=1 · "+(refill.fire?fire:wait)+(dataPath?" · "+dataPath:""));
  else if(dataPath)cache(s["dcache.cacheable"]?"cacheable":"bypass",
    s["dcache.cacheable"]?L("可缓存","Cacheable"):L("非缓存","Uncached"),"dbus_valid=1 · "+dataPath);
  else if(datapath)cache("idle",quiet,L("未见取指握手或数据请求","No fetch handshake or data request"));
  else cache("unknown",quiet,L("未采集缓存命中及可缓存信号","Cache hit and cacheability were not sampled"));

  const fired=m0.some(x=>x.fire),waiting=m0.some(x=>!x.fire);
  const channels=m0.map(x=>{
    if(!x.fire){
      if(m0.length===1)return x.ch+" "+wait;
      return x.ch+(m0.length===2&&fired?L("等待"," wait"):"…");
    }
    if(m0.length>1)return x.ch+"✓";
    return x.returning?"← "+x.ch+"✓":x.ch+"✓ →";
  });
  const events=d.events.filter(e=>e.channel?.m===0).map(e=>e.text+" · "+e.evidence);
  add("axi","AXI M0",fired?(waiting?"mixed":"fire"):waiting?"wait":"idle",
    channels.join(" ")||L("静默","Quiet"),events.join("\n")||L("M0 各通道 VALID 均为 0","All M0 VALID signals are low"));
  return stages;
}

function stageStrip(stages,L){
  const action=L("查看本拍核内信号","View core signals for this cycle");
  const summary=stages.map(x=>x.name+" "+x.label).join(" · ");
  const cells=stages.map(({key,name,state,label,detail})=>
    `<span data-stage="${key}" data-state="${state}" title="${esc(name+" · "+label+"\n"+detail)}"><b>${name}</b><span>${label}</span></span>`);
  return `<button type="button" id="socCoreStages" data-replay="stages" aria-haspopup="dialog" aria-controls="socModal"
    aria-label="${action} · ${summary}">${cells.join('<span class="sr-chevron" aria-hidden="true">›</span>')}</button>`;
}

function captureScope(trace,L){
  const n=trace.windows.length;
  if(n===1)return L(`单窗口连续采集 ${trace.frames.length} 拍，保留原始仿真周期号。`,
    `One continuous window of ${trace.frames.length} samples with original simulation cycle numbers.`);
  return L(`全仿真约 ${(trace.cycles/10000).toFixed(2)} 万周期，截取 ${n} 个关键交互窗口，保留原始仿真周期号用于波形溯源。`,
    `${numeric.format(trace.cycles)} cycles in the full run. ${n} captured windows retain original cycle numbers for waveform lookup.`);
}

function pinDemo(id,widget,name,L){
  if(!widget||widget.active)return "";
  const demo=pinDemos[id],scene=sceneForArch(demo,programArch(name));
  if(scene===name)return "";
  const title=L(...(programNames[demo]??scenarios[demo]));
  return `<div class="sr-pin-demo">${L("此引脚当前空闲","This pin is idle")}
    <button type="button" data-pin-demo="${scene}">${esc(L(`切换到${title}演示`,`Open ${title} demo`))} →</button></div>`;
}

// Drawer only. Node order follows the localparams in Proto-SoC 1b76001.
// Coordinates are [label, left, centre Y, width] in a 320-unit viewBox.
// Show changes of state, omitting reset, disable and wait-in-place cycles.
const splitPaths=[
  "M49 61H58V32H68","M49 79H58V108H68", // AR wins over AW
  "M134 32H158","M226 32H250",
  "M283 20V4H25V56","M283 44V57H101V46", // last R / another beat
  "M298 120V136H25V84" // B accepted
];
const controllers={
  bridge:{
    height:140,
    labels:[["空闲","Idle"],["读建立","Read setup"],["读访问","Read access"],["读响应","Read response"],
      ["等待写数据","Wait for write data"],["写建立","Write setup"],["写访问","Write access"],["写响应","Write response"]],
    nodes:[["IDLE",2,70,47],["RSETUP",70,32,64],["RACC",160,32,66],["RRESP",252,32,66],
      ["WWAIT",70,108,50],["WSETUP",136,108,58],["WACC",210,108,50],["B",276,108,42]],
    paths:[...splitPaths,"M120 108H134","M194 108H208","M260 108H274","M235 96V83H95V94"],
    // An absent APB device skips RACC on reads but skips WSETUP on writes.
    alternate:["M101 20V12H267V18","M95 120V128H235V122"],
    note:["虚线表示槽位未实现","Dashed paths skip absent slots"]
  },
  tcm:{
    height:140,
    nodes:[["IDLE",2,70,47],["RREQ",70,32,64],["RWAIT",160,32,66],["RRESP",252,32,66],
      ["W",70,108,64],["WREQ",160,108,66],["B",252,108,66]],
    paths:[...splitPaths,"M134 108H158","M226 108H250","M193 96V83H101V94"]
  },
  dma:{
    height:82,labels:dmaStates,
    nodes:[["IDLE",2,34,56],["AR",74,34,48],["R",140,34,46],["W",204,34,46],["B",268,34,50]],
    paths:["M58 34H72","M122 34H138","M186 34H202","M250 34H266",
      "M306 46V77H30V48","M281 46V62H98V48"],
    alternate:["M163 22V6H30V20"],
    note:["读突发出错时直接回到 IDLE","A read error ends the burst in IDLE"]
  },
  nor:{
    height:82,
    nodes:[["IDLE",2,34,52],["CMD+ADDR",73,34,86],["DATA",178,34,55],["FINISH",252,34,66]],
    paths:["M54 34H71","M159 34H176","M233 34H250","M286 46V77H20V48","M116 22V6H286V20"],
    alternate:["M116 46V56H44V48","M205 46V66H32V48"],
    note:["无数据时跳过 DATA，超时返回 IDLE","Skip DATA for an empty payload. Timeout returns to IDLE."]
  },
  sdram:{
    height:108,labels:dramStates,
    nodes:[["PWR",2,16,50],["INIT_PRE",70,16,78],["INIT_REF",166,16,78],["LMR",262,16,56],
      ["IDLE",74,74,52],["REF",2,74,48],["RUN",148,74,46],["PRE",212,74,46],["RP",276,74,42]],
    paths:["M52 16H68","M148 16H164","M244 16H260","M290 28V44H100V60",
      "M74 69H52","M50 79H72","M126 74H146","M194 74H210","M258 74H274","M297 86V103H100V88"]
  },
  i2c:{
    height:98,
    nodes:[["IDLE",2,45,51],["START",70,45,56],["BIT",143,45,45],["ACK",205,45,44],["STOP",266,45,52]],
    paths:["M53 45H68","M126 45H141","M188 45H203","M249 45H264",
      "M302 57V93H14V59","M227 57V81H28V59","M14 33V5H302V31","M28 33V17H165V31",
      "M98 33V20M98 14V11H282V31"],
    alternate:["M165 57V69H42V59"],
    note:["仲裁丢失时从 BIT 返回 IDLE","Arbitration loss returns BIT to IDLE"]
  }
};
function stateGraph(spec,state,L){
  const name=spec.nodes[state]?.[0]??"—";
  const edges=paths=>paths.map(d=>`<path d="${d}" marker-end="url(#srArrow)"/>`).join("");
  return `<svg class="sr-fsm" role="img" aria-label="${L("当前状态","Current state")} · ${name}" viewBox="0 0 320 ${spec.height}">
    <defs><marker id="srArrow" viewBox="0 0 6 6" refX="5" refY="3" markerWidth="5" markerHeight="5" orient="auto">
      <path d="M0 0L6 3L0 6Z"/></marker></defs>
    <g class="sr-edges">${edges(spec.paths)}${spec.alternate?`<g stroke-dasharray="3 2"><title>${L(...spec.note)}</title>${edges(spec.alternate)}</g>`:""}</g>
    ${spec.nodes.map(([label,x,y,w],i)=>`<g data-state="${i}"${state===i?' class="current"':""}>
      <rect x="${x}" y="${y-12}" width="${w}" height="24" rx="5"/><text x="${x+w/2}" y="${y+4}">${label}</text></g>`).join("")}
  </svg>`;
}

const show=v=>v??"—";
const word=(v,width)=>v==null?"—":hex(v,width);
const line=(...items)=>`<div class="sr-status-line">${items.filter(item=>item!=="").map(item=>
  typeof item==="string"&&item.startsWith("<")?item:`<span>${item}</span>`).join("")}</div>`;
const flag=(label,v)=>v==null?`<span>${label} —</span>`:lamp(v,label);
const segments=(labels,current)=>`<div class="sr-segments-state">${labels.map((label,i)=>
  `<span${i===current?' class="current"':""}>${label}</span>`).join("")}</div>`;
function gauge(label,value,max){
  return `<div class="sr-gauge"><span>${label}</span>${value==null||!max?"—":bar(value/max)}<b>${show(value)} / ${show(max)}</b></div>`;
}

function controllerDetail(key,s,L){
  const get=k=>s[key+"."+k],state=get("state");
  switch(key){
    case "bridge":{
      const selected=get("psel")>0?get("win"):null;
      const fault=get("penable")&&get("p_err");
      const target=slots.find(([,n])=>n===selected);
      const slot=target?`APB ${selected} · ${target[2]}`:"APB —";
      return line(fault?'<b class="sr-fault">SLVERR</b>':`<b>${slot}</b>`,flag("PENABLE",get("penable")));
    }
    case "dma":{
      // Counters retain the preceding burst until AR or the last R handshake.
      const count=state===2?"rbeat":"wbeat";
      const progress=state>=2&&state<=4?gauge(state===2?L("读突发","Read burst"):L("写突发","Write burst"),get(count),get("chunk")):
        state===1?line(get("chunk")===0?L("计算突发长度","Preparing burst"):"AR · "+show(get("chunk"))+L(" 拍"," beats")):"";
      return progress+line(...["start","busy_r","done_r","err_r"].map(k=>flag(k.split("_")[0].toUpperCase(),get(k))));
    }
    case "sdram":{
      const rb=get("open_rb"),open=(state===6||state===7)&&rb!=null;
      return line(`<b>CMD=${command(s)}</b>`,open?`Bank ${rb&3} · ${L("行","Row")} ${rb>>2}`:"",
        flag(L("待刷新","REF due"),get("ref_due")));
    }
    case "nor":{
      const xip=get("owner_xip"),active=state>0&&state<=3;
      return line(active&&xip!=null?`<b>${xip?"XIP":"APB"}</b>`:"",active?"Opcode "+word(get("opcode"),2):"",flag("LOCK",get("lock")));
    }
    case "i2c":{
      // SDA is sampled on the upcoming edge. RxACK still holds the previous bit.
      const phase=get("phase"),rx=get("rxack"),sda=get("i2c_sda_in");
      const sampling=state===3&&get("sample")&&get("i2c_scl_in")&&sda!=null;
      const steps=phase==null?"":line(L("相位","Phase"),segments(["0","1","2","3",L("4 收尾","4 End")],state===0?null:phase));
      return steps+line("RxACK = "+show(rx),sampling?L("即将采样 ","Sampling ")+(sda?"NACK":"ACK"):
        rx===1?L("已锁存 NACK","NACK latched"):"",flag("TIP",get("tip")));
    }
    case "tcm":{
      const target=get("ext_itcm_go")?"ITCM":get("ext_dtcm_go")?"DTCM":"—";
      return line(flag("ext_valid",get("ext_valid")),flag("ext_grant",get("ext_grant")),
        get("ext_valid")?`<b>${get("ext_grant")&&get("ext_fault")?"ext_fault":target}</b>`:"");
    }
  }
}

// axi_ram_sp samples r_addr[2] on rd_go. Track only accepted S2 addresses
// within a continuous window. Without ARSIZE only the first beat is known.
function trackSramReads(frames){
  let address,step;
  for(const frame of frames){
    const {s,start}=frame;
    if(start||!s["sram.r_busy"])address=null;
    if(s["sram.rd_go"]&&address!=null){
      frame.readHalf=address>>2&1;
      address=step==null?null:address+step;
    }
    if(s["xbar.ar_fire"]&&s["xbar.ar_t"]===2){
      const master="m"+s["xbar.ar_g"]+".";
      address=s[master+"araddr"];
      step=s[master+"arsize"]==null?null:2**s[master+"arsize"];
    }
  }
}

function arrayStatus({s,readHalf},L){
  const en=s["sram.a_en"],we=s["sram.a_we"],ws=s["sram.a_ws"];
  // a_we can remain set with the array disabled. Older captures only
  // expose rd_go and transaction occupancy, not the write handshake.
  const port=en===0?0:en===1&&we!=null?1+we:s["sram.rd_go"]?1:null;
  const half=port===1?readHalf:port===2&&ws>0?s["sram.w_hi"]:null;
  const unknown=port==null?L("端口状态未采集","Port state unavailable"):
    port===1&&half==null?L("读选通未知","Read half unknown"):"";
  const row=port>0?show(s["sram.a_idx"]):"—";
  return segments([L("空闲","Idle"),L("读","Read"),L("写","Write")],port)+
    line("64b · "+L("阵列行 ","Row ")+row,port===2?"WSTRB "+word(ws,2):unknown)+
    segments([L("低 32b","Low 32b"),L("高 32b","High 32b")],half)+
    line(...["r_busy","w_busy","b_pend"].map(k=>flag(k,s["sram."+k])));
}

function statusStrip(key,frame,L){
  const {s,ds}=frame,get=k=>s[key+"."+k];
  switch(key){
    case "sram":return arrayStatus(frame,L);
    case "xbar":{
      const route=(m,t)=>m==null||t==null?"—":`M${m} → ${t===8?"DECERR":"S"+t}`;
      const responses=[0,1].filter(m=>s["m"+m+".rvalid"]).map(m=>{
        const t=get("r_sel"+m);
        return t==null?"—":(t===8?"DECERR":"S"+t)+" → M"+m;
      });
      return line(flag("AR",get("ar_fire")),get("ar_fire")?route(get("ar_g"),get("ar_t")):"—")+
        line(L("读返回","Read data"),responses.join(" · ")||"—")+
        line(segments(["IDLE","WR_BUSY"],get("wr_busy")),get("wr_busy")?route(get("wr_g"),get("wr_t")):"");
    }
    case "down":
      if(!ds)return L("单发射核直连 32 位总线，未实例化 Downsizer。","Single-Issue connects directly to the 32-bit bus. No downsizer is instantiated.");
      return line(L("窄端剩余拍数","Narrow beats left"))+
        line(L("读拼接 ","Read assembly ")+show(s["dsProgress.readRemaining"]),L("写拆拍 ","Write split ")+show(s["dsProgress.writeRemaining"]))+
        line("WSTRB",s["ds.s_wstrb"]!=null&&s["ds.m_wstrb"]!=null&&ds.mask||"—");
    case "uart":{
      const lsr=get("lsr"),bit=n=>lsr==null?null:lsr>>n&1;
      return gauge("TX FIFO",get("tx_cnt"),16)+gauge("RX FIFO",get("rx_cnt"),16)+
        line(flag("TX BUSY",get("tx_busy")),"LSR "+word(lsr,2))+line(flag("DR",bit(0)),flag("THRE",bit(5)),flag("TEMT",bit(6)));
    }
    case "spi":{
      const len=get("char_len"),ss=get("spi_ss_n");
      return segments(["IDLE","SHIFTING"],get("busy"))+gauge(L("剩余位数","Bits left"),get("bits_left"),len===0?128:len)+
        line("SS_N "+word(ss,2),flag(L("SS0 选中","SS0 selected"),ss==null?null:!(ss&1)));
    }
    case "plic":{
      const irq=sources.map(k=>get(k+"_irq"));
      const ids=mask=>mask==null?"—":mask&63?bits(mask):L("无","None");
      const active=irq.some(v=>v==null)?"—":ids(irq.reduce((mask,v,i)=>mask|(v<<i),0));
      const stages=[["IRQ1–6",active],[L("待处理","Pending"),ids(get("pending"))],
        [L("使能","Enable"),ids(get("enable"))],[L("已领取","Claimed"),ids(get("claimed"))]];
      return `<div class="sr-irq-stages">${stages.map(([label,value])=>
        `<span>${label}<b>${value}</b></span>`).join("")}</div>`+
        line("Best ID "+show(get("best_id")),L("阈值 ","Threshold ")+show(get("threshold")),flag("MEIP",s["core.irq_external"]));
    }
    case "clint":{
      const counter=k=>get(k)==null||get(k+"_hi")==null?null:pair(s,"clint."+k);
      const t=counter("mtime"),cmp=counter("mtimecmp");
      return line("mtime",show(t))+(t==null||cmp==null?"":bar(cmp?Number(t)/Number(cmp):1))+
        line("mtimecmp",show(cmp))+line(flag("MTIP",s["core.irq_timer"]),flag("MSIP",s["core.irq_software"]));
    }
    case "reset":{
      const stage=(name,v,asserted)=>v==null?`<span>${name} —</span>`:
        `<span class="sr-lamp${v===asserted?"":" on"}">${name} ${v}</span>`;
      return line(stage("rst_n",s["straps.rst_n"],0),"→",stage("rst",get("rst"),1),"→",stage("rst_core",get("rst_core"),1))+
        L("亮起表示复位已释放","Lit when reset is released");
    }
    case "rom":return segments(["IDLE","READ"],get("rd_busy"));
    case "sys":return line(flag("core_rst",get("core_rst")))+line("RESET_VECTOR",word(get("rvec")))+line("SCRATCH",word(get("scratch")));
    case "gpio":return line("LED (16b)",word(get("led"),4))+line("SEG (32b)",word(get("seg")))+
      line(flag("PENDING",get("pending")),"∧",flag("ENABLE",get("enable")),"→",flag("IRQ3",s["plic.gpio_irq"]));
  }
}

function moduleStatus(key,frame,L){
  const spec=controllers[key],state=frame.s[key+".state"];
  const role=key==="dma"?"frontend":nodes[key].group==="fabric"?"compute":
    ["clint","plic","reset"].includes(key)?"control":"memory";
  const title=spec?L("状态机","State machine"):key==="sram"?L("单端口阵列","Single-port array"):L("运行状态","Status");
  const description=spec?.labels?.[state];
  const current=spec?`<b>${spec.nodes[state]?.[0]??"—"} · ${show(state)}</b>`:"";
  const body=spec?stateGraph(spec,state,L)+controllerDetail(key,frame.s,L):statusStrip(key,frame,L);
  return `<div class="sr-status" data-module="${key}" data-module-role="${role}">
    <div class="sr-status-title">${title}${description?" · "+L(...description):""}${current}</div>${body}</div>`;
}

function snapshot(id,frame,L,widget,name,detail){
  const key=aliases[id]??snapshotGroup[id]??id;
  const {s,changed}=frame;
  const keys=Object.keys(s).filter(k=>k.startsWith(key+".")||key==="xbar"&&/^m[01]\./.test(k)||
    key==="down"&&/^(ds|dsProgress)\./.test(k)||
    key==="core"&&/^[id]cache\./.test(k)||
    k==="plic."+key+"_irq"||key==="clint"&&["core.irq_timer","core.irq_software"].includes(k));
  // Same eligibility as the architecture panel. Boot ROM has no IP report.
  const catalog=nodes[key].ip||key==="rom";
  const core=detail&&id==="core";
  const path=core?"common/top":catalog?"proto-soc/"+key:null;
  const link=path?`<a href="../../interactive/proto-core-visual-lab/#catalog/${path}">${L("模块图鉴","Catalog")} ↗</a>`:"";
  const status=core?stageStrip(coreStages(name,frame,detail,L),L):catalog?moduleStatus(key,frame,L):"";
  const heading=replayHeading(id==="bridge"?"AXI → APB Bridge":nodes[id].title,link)+pinDemo(id,widget,name,L)+status;
  if(!keys.length)return catalog?heading:heading+L("当前配置未启用此模块。","Inactive in this configuration.");
  return `${heading}
    <p>${nodes[aliases[id]??id].instance??nodes[id].sub} · ${L("上升沿前","Before rising edge")} · ${frame.start?L("窗口首拍","Window start"):L("Δ 相比上一拍变化","Δ since last cycle")}</p>
    <div class="sr-signals">${keys.map(k=>{
      const name=k.startsWith(key+".")?k.slice(key.length+1):k;
      const value=s[k]==null?"—":k==="tcm.itcm_rdata"&&frame.tcm?hex(s[k],frame.tcm.fetchBits/4):
        k==="bridge.prdata"&&!s["bridge.psel"]?"—":s[k]<10?s[k]:hex(s[k],2);
      return `<div class="kv" data-changed="${changed.has(k)}"><span>${name}</span><strong>${value}</strong></div>`;
    }).join("")}</div>`;
}

function terminal(trace,{s,t},L){
  const output=captureField(trace,"uart").filter(([k])=>k<=t).map(([,v])=>String.fromCharCode(v)).join("");
  return group("UART16550 · "+L("非回环 THR 写入日志","Non-loopback THR write log"),
    `<div class="sr-line"><b>TX FIFO ${s["uart.tx_cnt"]}</b><b>RX FIFO ${s["uart.rx_cnt"]}</b>
      ${lamp(s["uart.tx_busy"],"TX BUSY")}</div>
      <small>${L("按 THR 写入重建，日志中的字符可能仍未从 TX 引脚发完。","Rebuilt from THR writes. Logged bytes may still be pending on TX.")}</small>
      <div class="sr-console">${esc(output.replaceAll("\r",""))}<i></i></div>`+
    kv("LSR · IER · LCR",["lsr","ier","lcr"].map(k=>hex(s["uart."+k],2)).join(" · ")));
}

function clint(s,detail,L){
  const time=pair(s,"clint.mtime"),cmp=pair(s,"clint.mtimecmp");
  const distant=s["clint.mtimecmp_hi"]===0xffffffff&&time<cmp;
  const writing=detail.axi.some(x=>x.id==="clint"&&x.ch==="W"&&x.fire)&&[0x4000,0x4004].includes(s["clint.wr_addr"]);
  const note=writing?L("比较值为沿前原值，写数据在上升沿锁存。","The compare value shown precedes the write on the rising edge."):
    time>=cmp?L("计时已达到比较值，定时中断有效。","Timer reached the compare value. MTIP asserted."):
    distant?L("比较值高 32 位为全 1，当前未触发定时中断。","The compare high word is all ones. MTIP is inactive."):
    L("距离定时中断还有 ","Ticks to timer interrupt · ")+(cmp-time)+L(" 拍。","");
  return group("CLINT · "+L("本地中断","Local interrupts"),
    `<div class="sr-line">${lamp(s["core.irq_timer"],"MTIP · irq_timer")}${lamp(s["core.irq_software"],"MSIP · irq_software")}</div>`+
    kv("mtime",time)+(writing?"":bar(cmp?Number(time)/Number(cmp):1))+kv("mtimecmp",distant?hex(cmp,16):cmp)+
    kv("msip",s["clint.msip"])+`<small>${note}</small>`);
}

function plic(s,L,gpio=false){
  const rows=sources.map((key,i)=>`<tr><td>${i+1} · ${key.toUpperCase()}</td><td>${s["plic.prio"+(i+1)]}</td>
    <td>${lamp(s["plic."+key+"_irq"],"")}</td>${["pending","enable","claimed"].map(k=>
      `<td>${lamp(s["plic."+k]&(1<<i),"")}</td>`).join("")}</tr>`).join("");
  return group("PLIC · "+L("中断仲裁","IRQ arbitration"),
    (gpio?"":kv("RX FIFO · IRQ1 · Claim",[s["uart.rx_cnt"],s["plic.uart_irq"],s["plic.claimed"]&1].join(" · ")))+
    `<div class="sr-line">${lamp(s["core.irq_external"],"MEIP · irq_external")}<b>threshold ${s["plic.threshold"]}</b></div>
      <table class="sr-irq"><thead><tr><th>${L("来源","Source")}</th><th>Prio</th><th>IRQ</th><th>Pend</th><th>En</th><th>Claim</th></tr></thead>
      <tbody>${rows}</tbody></table>`+kv("Best ID · Claimed",(s["plic.best_id"]||"—")+" · "+bits(s["plic.claimed"]))+
    `<div class="sr-line">${lamp(s["plic.claim_fire"],"CLAIM")}${lamp(s["plic.w_fire"]&&s["plic.wr_complete"],"COMPLETE")}</div>`);
}

function dma(s,L,compact=false){
  const len=s["dma.len_r"],left=s["dma.left"],chunk=s["dma.chunk"],busy=s["dma.busy_r"];
  const loaded=!s["dma.start"]&&(busy||s["dma.done_r"]);
  const moved=loaded?len-left:0;
  const pending=busy&&!chunk;
  const state=s["dma.start"]?L("启动请求","Start request"):pending?L("计算突发长度","Preparing burst"):
    s["dma.done_r"]&&!busy?L("已完成 · IDLE","Done · IDLE"):L(...dmaStates[s["dma.state"]]);
  const route=kv("SRC → DST",hex(s["dma.src_r"])+" → "+hex(s["dma.dst_r"]));
  if(compact){
    // rbeat and wbeat retain the previous count until their address phase.
    const phase=s["dma.state"];
    const count=phase===2?s["dma.rbeat"]:phase>=3?s["dma.wbeat"]:0;
    const progress=busy&&phase>=2?(phase===2?"M1 R":"M1 W")+L(" 已接收 "," accepted ")+count+" / "+chunk:
      L("已确认 ","Confirmed ")+moved/4+" / "+len/4+L(" 字"," words");
    return group("DMA Engine · "+state,route+
      `<div class="sr-line"><b>${progress}</b>${lamp(busy,"BUSY")}${lamp(s["dma.done_r"],"DONE")}${lamp(s["dma.err_r"],"ERR")}</div>`);
  }
  return group("DMA · "+state,route+
    kv(L("已确认搬运","Acknowledged"),moved/4+" / "+len/4+L(" 字"," words"))+bar(len?moved/len:0)+
    kv(L("配置长度 (LEN) · 剩余字节","LEN · Remaining (left)"),len+" B · "+(loaded?left+" B":L("未装载","Not loaded")))+
    kv(L("当前突发","Current burst"),pending?L("待计算","Pending"):busy?chunk+L(" 字"," words"):"—")+
    `<div class="sr-line">${lamp(s["dma.busy_r"],"BUSY")}${lamp(s["dma.done_r"],"DONE")}
      ${lamp(s["dma.err_r"],"ERR")}${lamp(s["plic.dma_irq"],"IRQ6")}</div>`+
    kv("IRQ6 · PLIC enable · irq_external",[s["plic.dma_irq"],s["plic.enable"],s["core.irq_external"]].join(" · ")));
}

function busMonitor(detail,L){
  return group("AXI4 Xbar · "+L("主控通道","Master channels"),
    [0,1].map(m=>{
      const ts=detail.axi.filter(x=>x.m===m);
      const channels=ts.map(x=>`<div class="sr-event ${x.kind}">${x.ch} ${x.fire?"✓":"WAIT"}${x.target==null?"":x.target===8&&!x.id?" · Xbar":" · S"+x.target}
        ${x.response&&x.response!=="OKAY"?x.response:hex(x.value,x.ch==="B"?1:8)}${x.beats?" ×"+x.beats:""}</div>`).join("");
      return `<div class="sr-master">${lamp(ts.some(x=>x.fire),m?"M1 · DMA":"M0 · Core")}<div>${channels||L("总线空闲","No VALID")}</div></div>`;
    }).join("")+`<small>${L("✓ 表示通道握手，WAIT 表示 VALID 有效但 READY 未就绪。读事务在 RLAST 握手时结束，写事务在 B 握手时结束。","✓ marks a channel handshake. WAIT means VALID without READY. Reads end on an RLAST handshake, writes on a B handshake.")}</small>`);
}

function recentSamples(frames,index){
  const {s}=frames[index],recent=[s];
  for(let back=1;back<16;back++){
    const sample=adjacentSample(frames,index,-back);
    if(!sample)break;
    recent.unshift(sample);
  }
  return recent;
}

function twiStatus(s,condition){
  // SDA is sampled on the ninth clock before RxACK is latched.
  if(condition)return condition==="NACK"?"NACK · 9th":condition;
  switch(s["i2c.state"]){
    case 1:return "START…";
    case 2:return s["i2c.txr"]!=null?hex(s["i2c.txr"],2):"TX";
    case 4:return "STOP…";
    default:
      if(s["i2c.busy"]&&s["i2c.rxack"])return "NACK · SR";
      return s["i2c.state"]===3?"WAIT ACK":"IDLE";
  }
}

function dramWidget(s,cmd){
  const bank=s["sdram.sdram_ba"],addr=s["sdram.sdram_addr"];
  const badge=cmd==="NOP"?(s["sdram.sdram_dq_oe"]?"DQ":"IDLE"):cmd;
  let status="CMD "+s["sdram.cmd_r"].toString(2).padStart(4,"0");
  if(badge==="DQ")status="DQ OE";
  if(badge==="IDLE")status="CMD NOP";
  if(bank!=null&&addr!=null){
    if(badge==="PRE")status=addr&1024?"ALL BANKS":"B"+bank;
    if(badge==="ACT")status="B"+bank+" R"+addr;
    if(badge==="RD"||badge==="WR")status="B"+bank+" C"+(addr&1023);
  }
  return {badge,status};
}

function pinWidgets(frames,index,name,L){
  const {s,program,io,tx,consoleText=""}=frames[index],widgets={};
  const inReset=!!(s["reset.rst"]||s["straps.rst_n"]===0);
  const txd=s["uart.uart_txd"],busy=!!s["uart.tx_busy"]&&!s["uart.loopback"];
  if(txd!=null){
    const active=!inReset&&(program==="uart-hello"||!!consoleText||busy);
    const bit=tx&&(tx.bit===0?"Start":tx.bit===9?"Stop":"D"+(tx.bit-1));
    const status=bit?bit+"="+txd:busy?"TXD="+txd:s["uart.lcr"]===3?"IDLE · 8N1":"IDLE";
    widgets.serial={active,lamp:"TXD",on:txd===0,status,console:esc(consoleText.replace(/[^ -~]/g,"").slice(-6))};
  }
  const leds=s["gpio.gpio_out"],seg=s["gpio.seg_out"],input=s["gpio.gpio_in"];
  if(leds!=null&&seg!=null&&input!=null){
    const active=!inReset&&(program==="gpio-led-irq"||!!(leds||seg||input));
    widgets.pads={active,leds,digits:(seg&65535).toString(16).padStart(4,"0"),pressed:input&1};
  }

  // Right-align a partial capture. Never extend a trace over a window boundary.
  let recent;
  const samples=()=>recent??=recentSamples(frames,index);
  const track=(label,key,mask=1)=>({label,values:samples().map(row=>row[key]==null?null:!!(row[key]&mask))});
  const ss=s["spi.spi_ss_n"],selected=ss!=null&&(ss&1)===0;
  if(ss!=null&&s["spi.spi_sck"]!=null&&s["spi.spi_mosi"]!=null){
    const active=!inReset&&(program==="spi-i2c"||!!s["spi.busy"]||selected);
    const loop=program==="spi-i2c"&&samples().every(row=>
      row["spi.spi_mosi"]!=null&&row["spi.spi_mosi"]===row["spi.spi_miso"]);
    const status=s["spi.busy"]?(loop?"LOOP · SCK":"SCK"):io?.rx!=null?"RX "+hex(io.rx,2):"IDLE";
    widgets.sd={active,lamp:"CS",on:selected,status,tracks:[track("SCK","spi.spi_sck"),track(loop?"I/O":"MOSI","spi.spi_mosi")]};
  }
  if(s["i2c.i2c_scl_in"]!=null&&s["i2c.i2c_sda_in"]!=null&&s["i2c.state"]!=null){
    const active=!inReset&&(program==="spi-i2c"||!!s["i2c.tip"]||!!s["i2c.busy"]);
    const status=twiStatus(s,io?.condition);
    widgets.twi={active,note:L("开漏上拉","OD pull-up"),status,warn:status.startsWith("NACK"),
      tracks:[track("SCL","i2c.i2c_scl_in"),track("SDA","i2c.i2c_sda_in")]};
  }
  const cs=s["nor.nor_cs_n"],state=s["nor.state"];
  // Keep the instrument through inter-command gaps while the same strip
  // still contains activity. A stale opcode or address alone means nothing.
  const norActive=row=>row["nor.nor_cs_n"]===0||row["nor.state"]>0;
  const norScene=name==="nor-sdram"||name==="timer-uart"||name==="plic-irq";
  if(cs!=null&&state!=null&&s["nor.nor_sck"]!=null&&s["nor.nor_io_in"]!=null){
    const active=!inReset&&(norActive(s)||norScene&&samples().some(norActive));
    const opcode=s["nor.opcode"],read=s["nor.owner_xip"];
    const phase=state===1?(read?"XIP RD":"CMD"):state===2?"DATA":state?"END":"IDLE";
    const status=state&&opcode!=null?phase+" · "+hex(opcode,2):phase;
    // Sample one resolved pin throughout the strip. Single-lane reads return on IO1.
    const lane=state===2&&read&&(opcode===0x03||opcode===0x0b)?1:0;
    widgets.flash={active,lamp:"CS",on:cs===0,status,
      tracks:[track("SCK","nor.nor_sck"),track("IO"+lane,"nor.nor_io_in",1<<lane)]};
  }
  const dramActive=row=>{
    const op=command(row);
    return row["sdram.sdram_dq_oe"]===1||op!=="NOP"&&op!=="—";
  };
  const dramScene=name==="nor-sdram"||name==="dma-coherence";
  const cmd=command(s);
  if(cmd!=="—"&&s["sdram.sdram_dq_oe"]!=null){
    const active=!inReset&&(dramActive(s)||dramScene&&samples().some(dramActive));
    widgets.dramio={active,...dramWidget(s,cmd)};
  }
  return widgets;
}

function waveStrip(frames,index,L){
  const recent=recentSamples(frames,index);
  const axis=`<div class="sr-wave sr-axis"><b>${L("相对拍","Cycles")}</b><div>
    <span>−15</span><span>−10</span><span>−5</span><strong>${L("本拍","Now")}</strong></div></div>`;
  const wave=(signal,label,mask=~0)=>`<div class="sr-wave"><b>${label}${label.endsWith("_N")?L(" 低有效"," active low"):""}</b><svg viewBox="0 0 192 18" preserveAspectRatio="none"><path d="${recent.map((s,i)=>
    (i?"V":"M"+12*(16-recent.length)+" ")+((s[signal]&mask)?3:15)+"h12").join("")}"/></svg></div>`;
  return {recent,axis,wave};
}

function pins(frames,index,L,showDramFirst){
  const {s}=frames[index],{recent,axis,wave}=waveStrip(frames,index,L);
  const cmd=command(s),open=s["sdram.open_rb"];
  const cmds=recent.map(command).filter(c=>c!=="NOP");
  const nor=group("NOR · "+norPhase(s,L).title,
    kv("Opcode · Address",hex(s["nor.opcode"],2)+" · "+hex(s["nor.address"],6))+
    kv("IO in / out / OE",["in","out","oe"].map(k=>hex(s["nor.nor_io_"+k],1)).join(" / "))+
    axis+wave("nor.nor_cs_n","CS_N")+wave("nor.nor_sck","SCK")+kv("Refill",hex(s["nor.refill_data"])));
  const bank=s["sdram.sdram_ba"],addr=s["sdram.sdram_addr"];
  const dram=group("SDRAM · "+L(...dramStates[s["sdram.state"]]),kv("CMD[3:0]",cmd+" · "+s["sdram.cmd_r"].toString(2).padStart(4,"0"))+
    (cmd==="PRE"?kv(L("预充电范围","Precharge"),((addr>>10)&1)?L("所有 Bank","All banks")+" · A10=1":`Bank ${bank} · A10=0`):
    kv("Bank · Row · Col",["ACT","RD","WR"].includes(cmd)?
      [bank,cmd==="ACT"?addr:open>>2,cmd==="ACT"?"—":addr&1023].join(" · "):"—"))+
    axis+wave("sdram.sdram_ras_n","RAS_N")+wave("sdram.sdram_cas_n","CAS_N")+wave("sdram.sdram_we_n","WE_N")+
    kv(L("近 "+recent.length+" 拍命令","CMD · "+recent.length+" cyc"),cmds.join(" › ")||"NOP"));
  return showDramFirst?dram+nor:nor+dram;
}

function uartMonitor(frames,index,L){
  const {s,tx,consoleText}=frames[index],{axis,wave}=waveStrip(frames,index,L);
  const divisor=s["uart.dll"]+256*s["uart.dlm"];
  const phase=tx?(tx.bit===0?L("起始位","Start bit"):tx.bit===9?L("停止位","Stop bit"):"D"+(tx.bit-1)):
    s["uart.tx_busy"]?L("装载中","Loading"):L("空闲","Idle");
  const serial=(tx?byte(tx.byte)+" · ":"")+phase;
  return group("UART16550 · "+L("串口发送","Serial transmission"),
    kv("LCR · DLL · DLM",["lcr","dll","dlm"].map(k=>hex(s["uart."+k],2)).join(" · "))+
    `<div class="sr-line"><b>${L("分频","Divisor")} ${divisor}${s["uart.lcr"]===3?" · 8N1":""}</b>
      <b>TX FIFO ${s["uart.tx_cnt"]}</b>${lamp(s["uart.tx_busy"],"TX BUSY")}</div>`+
    kv(L("控制台 · THR 已接收","Console · accepted by THR"),consoleText.length+" B")+
    `<div class="sr-console">${esc(consoleText)}<i></i></div>`+
    kv("TXD · "+L("引脚","Pin"),serial)+axis+wave("uart.uart_txd","uart_txd = "+s["uart.uart_txd"]));
}

function serialMonitors(frames,index,L){
  const {s,io}=frames[index],{axis,wave}=waveStrip(frames,index,L);
  const id=io.id==null?L("待读取","Awaiting read"):hex(io.id)+(io.id===0x50534f43?' · "PSOC"':"");
  const sys=group(L("SYSCTRL · 系统控制","SYSCTRL · System control"),
    kv(L("芯片标识","Chip ID"),id)+kv("SCRATCH",hex(s["sys.scratch"])));
  const interrupt=(name,n)=>{
    const mask=1<<(n-1),pending=s["plic.pending"]&mask,source=s["plic."+name+"_irq"];
    const status=pending&&!s["core.irq_external"]?L("仅挂起，未向 CPU 投递","Pending, not delivered to CPU"):
      source&&!pending?L("中断源已拉高","Source asserted"):"";
    return `<div class="sr-line">${lamp(source,"IRQ"+n)}${lamp(pending,"PLIC "+L("挂起","pending"))}
      ${lamp(s["core.irq_external"],"MEIP="+s["core.irq_external"])}</div>`+
      (status?kv("PLIC EN"+n+" = "+Number(!!(s["plic.enable"]&mask)),status):"");
  };
  const spi=group(L("SPI · microSD 总线","SPI · microSD bus"),
    kv("SR0",hex(s["spi.sr0"]))+
    `<div class="sr-line"><b>bits_left = ${s["spi.bits_left"]}</b>${lamp(s["spi.busy"],"BUSY")}${lamp(io.selected,"SS0")}</div>`+
    axis+wave("spi.spi_ss_n","SS_N[0]",1)+wave("spi.spi_sck","SCK")+
    wave("spi.spi_mosi","MOSI")+wave("spi.spi_miso","MISO")+interrupt("spi",4));
  const phase=i2cPhase(s,io.condition,L);
  const i2c=group(L("I²C · 开漏双线","I²C · Open-drain bus"),
    kv("TXR = "+hex(s["i2c.txr"],2),phase)+
    `<div class="sr-line">${lamp(s["i2c.busy"],"BUSY")}${lamp(s["i2c.tip"],"TIP")}
      ${lamp(s["i2c.rxack"],"RxACK="+s["i2c.rxack"]+(s["i2c.rxack"]?" · NACK":""))}</div>`+
    axis+wave("i2c.i2c_scl_in","SCL")+wave("i2c.i2c_sda_in","SDA")+
    kv("SCL / SDA",["scl","sda"].map(pin=>s["i2c.i2c_"+pin+"_oe"]?L("拉低","Low"):L("释放","Released")).join(" / "))+
    interrupt("i2c",5));
  return io.focus==="i2c"?i2c+sys+spi:io.focus==="spi"?spi+sys+i2c:sys+spi+i2c;
}

function tcmMonitors({s,tcm},L){
  const {external,write,returned,readBeat,fetch,load,localReturn,executing}=tcm;
  const action=tcmAction(tcm,L);
  const data=write?kv("ext_wdata",hex(s["tcm.ext_wdata"])):
    returned?kv("ext_rdata",hex(s["tcm.ext_rdata"])):readBeat?kv("M1 R ✓",hex(s["m1.rdata"])):
    kv("ext_rdata",external?L("等待同步返回","Awaiting return"):"—");
  const externalPort=group(L("TCM 旁路 · 外部端口","TCM bypass · External port"),
    kv((external&&!write)||returned||readBeat?"ext_* → TCM Slave → DMA":"DMA → TCM Slave → ext_*",
      external||returned||readBeat?action:L("空闲","Idle"))+
    `<div class="sr-line">${lamp(s["tcm.ext_valid"],"ext_valid")}${lamp(s["tcm.ext_grant"],"ext_grant")}</div>`+
    kv("ext_addr",external||returned?hex(s["tcm.ext_addr"]):"—")+data);
  const localPort=group(L("核内本地端口","Core-local ports"),
    `<div class="sr-line">${lamp(s["tcm.itcm_enable"],"itcm_enable")}${lamp(s["tcm.dtcm_enable"],"dtcm_enable")}</div>`+
    (fetch||executing||load||localReturn||tcm.jump?kv(action,fetch?hex(s["tcm.ibus_addr"]):
      load?hex(s["core.dbus_addr"]):localReturn?hex(s["tcm.dtcm_rdata"]):""):
      s["core.iflush"]||s["core.dcache_flush_busy"]?
        kv("fence.i",s["core.iflush"]?L("发起刷新","Flush requested"):L("正在刷新缓存","Flushing caches")):""));
  const words=group(L("SRAM 校验字 · 沿前值","SRAM checks · Pre-edge"),
    [0x0f002004,0x0f002008,0x0f00200c,0x0f002010,0x0f002014].map((addr,i)=>{
      const word=sramWord(s,addr);
      return kv(hex(addr)+(i?"":" · f(7)"),i?hex(word):hex(word,2)+" ("+word+")");
    }).join(""));
  return externalPort+localPort+dma(s,L,true)+words;
}

function gpioMonitor(s,L){
  const led=s["gpio.led"],digits=hex(s["gpio.seg"],4).slice(2).toUpperCase();
  const lamps=Array.from({length:16},(_,i)=>{
    const bit=15-i,on=(led>>bit)&1;
    return `<i class="${on?"on":""}" title="LED[${bit}] = ${on}"></i>`;
  }).join("");
  // Standard hexadecimal glyphs, segments a..g in bits 0..6.
  const masks=[0x3f,6,0x5b,0x4f,0x66,0x6d,0x7d,7,0x7f,0x6f,0x77,0x7c,0x39,0x5e,0x79,0x71];
  const segments=["M3 1h8","M13 3v8","M13 15v8","M3 25h8","M1 15v8","M1 3v8","M3 13h8"];
  const display=[...digits].map(digit=>`<svg viewBox="-1 -1 16 28" aria-hidden="true">${segments.map((d,i)=>
    `<path d="${d}" opacity="${masks[parseInt(digit,16)]&(1<<i)?1:0.13}"/>`).join("")}</svg>`).join("");
  const claim=s["plic.claim_fire"]?"CLAIM="+s["plic.best_id"]:"";
  return group(L("GPIO · LED / 数码管 / 按键","GPIO · LEDs / 7-seg / Button"),
    kv("LED [15:0]",hex(led,4))+`<div class="sr-leds">${lamps}</div>
    <div class="sr-line"><span>${L("数码管","7-seg")} · ${digits}</span><span class="sr-digits">${display}</span></div>
    <div class="sr-line">${lamp(s["gpio.gpio_in"]&1,"gpio_in[0]="+(s["gpio.gpio_in"]&1))}
      <b>PENDING=${s["gpio.pending"]}</b><b>ENABLE=${s["gpio.enable"]}</b></div>
    <div class="sr-line">${lamp(s["plic.gpio_irq"],"IRQ3 · GPIO")}${lamp(s["core.irq_external"],"MEIP")}<b>${claim}</b></div>`);
}

function faultMonitor(s,fault,L){
  const response=ch=>{
    const key="m0."+ch;
    if(!s[key+"valid"])return "—";
    const code=s[key+"resp"];
    return code+" "+responses[code]+(s[key+"ready"]?" ✓":" WAIT");
  };
  const valid=s["core.trap_valid"],prefix=valid?"core.trap_":"core.dbg_",cause=s[prefix+"mcause"];
  const source=valid?"Trap":L("CSR 已保存","Saved CSR");
  const words=[["2004","mcause ①"],["2008","mtval ①"],["200c","mcause ②"],["2010","mtval ②"],["2014",L("读写校验","Readback")]];
  return group(L("总线异常与精确 Trap","Bus faults & precise traps"),
    `<div class="sr-responses${fault?" sr-error":""}">${kv("RRESP",response("r"))+kv("BRESP",response("b"))}</div>`+
    kv("bridge.p_err",s["bridge.p_err"]+(s["bridge.penable"]?" · present="+s["bridge.present"]+" · PSEL="+s["bridge.psel"]:
      s["bridge.p_err"]&&!fault?L(" · 桥已空闲"," · bridge idle"):""))+
    kv("Fault Ctrl · trap_valid",valid+(valid?" · TRAP":""))+
    kv(source+" · mcause",cause+(accessFault(cause)?" · "+accessFault(cause):""))+
    kv(source+" · mepc",hex(s[prefix+"mepc"]))+
    `<h3>SRAM · ${L("记录字（写前原值）","Log words (pre-edge)")}</h3>`+
    words.map(([offset,label])=>kv("0x0f00"+offset+" · "+label,hex(s["sram.mem_"+offset]))).join(""));
}

function coreTitle(trace){
  const {coreArch,coreAxiDw}=trace.meta??{};
  return "Proto-Core · "+(coreArch==="dual"||coreArch==="quad"?
    (coreArch==="dual"?"Dual":"Quad")+"-Issue · "+coreAxiDw+"-bit AXI":"Single-Issue");
}

function downsizerMonitor(ds,L){
  if(!ds)return "";
  const channels=side=>side.map(c=>c.ch+(c.fire?" ✓":" WAIT")).join(" · ")||"—";
  const modes=ds.requests.map(r=>
    kv(r.ch+" T"+r.t+" · "+downsizerMode(r,L),r.size>2?
      L("窄端剩余 "+r.remaining+" 拍",r.remaining+" narrow beats left"):
      r.ch+"SIZE "+r.size+" · LEN "+r.len)).join("");
  const sides=kv(L("宽端 ","Wide ")+channels(ds.wide),L("窄端 ","Narrow ")+channels(ds.narrow));
  return `<section data-monitor="down" data-active="${!!(ds.wide.length||ds.narrow.length)}">
    <h3>${nodes.down.title}</h3>${modes}${ds.mask?kv("WSTRB",ds.mask):""}${sides}</section>`;
}

function datapathMonitors({s,datapath,ds},d,core,link,L,trace){
  const {aw,fetch,write}=datapath;
  const active=new Set(d.ids);
  const monitor=(id,body,action="")=>`<section data-monitor="${id}" data-active="${active.has(id)}">
    <h3>${id==="core"?coreTitle(trace):nodes[id].title}${action}</h3>${body}</section>`;
  if(fetch)core+=kv("I-Cache",hex(fetch.address)+" · "+(fetch.hit?L("命中","Hit"):L("未命中","Miss")));
  if(s["core.dbus_valid"])core+=kv("LSU · "+(s["dcache.cacheable"]?L("可缓存","Cacheable"):L("非缓存","Uncached")),
    (s["core.dbus_write"]?L("写请求 ","Store "):L("读请求 ","Load "))+hex(s["core.dbus_addr"]));
  const channels=d.axi.map(x=>{
    const route=x.target==null?"":(x.fire?x.returning?" ← ":" → ":" · ")+"S"+x.target;
    const label="M"+x.m+" "+x.ch+(x.fire?" ✓":" WAIT")+route+(x.readId!=null?" · ID"+x.readId:"");
    const value=hex(x.value,x.ch==="B"?1:8);
    const suffix=x.strb!=null?" · WSTRB="+hex(x.strb,1):x.beats?" ×"+x.beats:
      x.ch==="B"&&x.value===0?" · OKAY":x.ch==="R"&&x.last?" · RLAST":"";
    return kv(`<span class="sr-event ${x.kind}">${label}</span>`,value+suffix);
  }).join("");
  const bus=(channels||kv("M0",L("总线空闲","No AXI VALID")))+
    (aw?kv(L("已接收 AW","Accepted AW")+" · T"+aw.t,hex(aw.address)):"");
  const access=d.axi.find(x=>x.id==="sram"&&x.fire&&(x.ch==="AW"||x.ch==="AR"));
  const target=write?.address??aw?.address??access?.value;
  const port=write?kv(L("上升沿写入 · 字节选通 / 端口数据","Write edge · lanes / port data"),hex(write.lanes,2)+" / "+hex(write.data)):
    s["sram.a_en"]&&!s["sram.a_we"]?kv(L("读取 SRAM 行","SRAM read row"),hex(s["sram.a_idx"],3)):"";
  const words=[0x0f002004,0x0f002008,0x0f002000].map(address=>{
    const value=sramWord(s,address),report=address===0x0f002000;
    const label=hex(address)+(report?" · "+(ds?L("结果字 (PASS)","Result (PASS)"):L("PASS 结果字","Report")):"");
    return `<div class="kv" data-target="${address===target}"><span>${label}</span>
      <strong>${hex(value)}${report&&value===1?" · PASS":""}</strong></div>`;
  }).join("");
  return monitor("core",core,link)+monitor("xbar",bus)+downsizerMonitor(ds,L)+monitor("sram",port+words,
    " · S2 · "+L("写前原值","Pre-edge values"));
}

export function replayMonitors(trace,frames,index,d,L,drilldown){
  const f=frames[index],s=f.s;
  const board={
    "spi-i2c":()=>serialMonitors(frames,index,L),
    "dma-tcm":()=>tcmMonitors(f,L),
    "uart-hello":()=>uartMonitor(frames,index,L),
    "gpio-led-irq":()=>gpioMonitor(s,L)+plic(s,L,true),
    "bus-fault-trap":()=>faultMonitor(s,d.fault,L),
    "timer-uart":()=>clint(s,d,L)+terminal(trace,f,L),
    "plic-irq":()=>plic(s,L)+terminal(trace,f,L),
    "dma-coherence":()=>dma(s,L)+busMonitor(d,L),
    "nor-sdram":()=>pins(frames,index,L,trace.bookmarks.some(([t,,key])=>
      key.startsWith("SDRAM ")&&t<=trace.windows[f.segment][1]))
  };
  const op={issue:L("派发","Issue"),ex:L("执行","EX"),retire:L("提交","Retire")};
  const stages=stageStrip(coreStages(trace.id,f,d,L),L);
  const registers=kv("Fetch PC",hex(s["core.dbg_fetch_pc"]))+
    f.instructions.map(i=>kv(op[i.stage]+" · "+i.unit.toUpperCase(),hex(i.pc)+" · "+esc(i.asm))).join("")+
    (s["core.trap_valid"]?kv("trap_mcause · trap_mepc",hex(s["core.trap_mcause"])+" · "+hex(s["core.trap_mepc"])):"");
  const b=d.bus;
  const apb=b?group("APB4 · P"+b.slot+" · "+L(...eventNames[b.kind]),
    kv("PENABLE · PREADY["+b.slot+"]",+b.access+" · "+(+b.ready))+kv("PADDR",hex(b.offset,4))+
    kv(b.write?"PWDATA":"PRDATA",b.value===null?L("尚未就绪","Not accepted"):hex(b.value))):"";
  const link=drilldown?`<a id="socCoreMonitorLink" href="${esc(drilldown.href)}">${drilldown.label}</a>`:"";
  const core=stages+registers;
  if(f.program){
    const result=kv(L("结果字 (PASS)","Result word (PASS)"),hex(s["sram.mem_2000"]));
    const devices=board[f.program]();
    const monitors=f.ds?downsizerMonitor(f.ds,L)+group(coreTitle(trace),stages,link)+devices+
      group(L("核内采样","Core signals"),registers+result):devices+group(coreTitle(trace),core+result,link);
    return monitors+apb+busMonitor(d,L);
  }
  if(f.datapath)return datapathMonitors(f,d,core,link,L,trace);
  return group(coreTitle(trace),core,link)+(board[trace.id]?.()??"")+apb+
    (trace.id==="dma-coherence"?"":busMonitor(d,L));
}

function provenance(trace,windows,L){
  const config=addressConfig("replay",null,trace);
  const gpio=captureField(trace,"gpioStimulus"),pins=captureField(trace,"pinStimulus");
  const program=isProgramScene(trace.id),datapath=trace.id.startsWith("core-datapath");
  return `${replayHeading(trace.source)}<p>${captureScope(trace,L)}</p>
    <p>${program?L("上升沿前采样。程序从 SRAM 启动，向 0x0f002000 写入 1 表示 PASS。",
      "Pre-edge samples. The program boots from SRAM and writes 1 to 0x0f002000 for PASS."):datapath?L("采样点位于上升沿前。程序仅将数据基址移至 0x0f002000。PASS 结果字写入 1 后，下一拍可见 PASS。",
      "Samples precede the rising edge. Only the data base changes to 0x0f002000. PASS is visible one sample after writing 1 to the report word."):
      L("采样点位于时钟上升沿前。每个窗口连续回放至末拍。串口输出按完整仿真中非回环模式的 THR 写入顺序还原。","Samples precede the rising edge. Playback stops at the end of each window. UART output follows non-loopback THR writes from the full run.")}</p>
    ${gpio?kv(esc(gpio.pin),"↑ T"+gpio.rise+" · ↓ T"+gpio.fall):""}
    ${pins?kv("SPI MISO",esc(pins.spi_miso))+kv(L("I²C 从机数","I²C slaves"),pins.i2cSlaves.length):""}
    ${trace.dmaAudit?`<p>${L("原测试以轮询检查结果。演示程序只把 DMA CTRL 从 1 改为 3，额外使能 IRQ6。两次运行均通过。","The polling test and its IRQ6-enabled variant both passed. Only DMA CTRL changed from 1 to 3.")}</p>`:""}
    ${kv(L("仿真总周期数","Full run"),numeric.format(trace.cycles))}${kv(L("已采集周期数","Captured cycles"),numeric.format(trace.frames.length))}
    <div class="sr-windows">${windows.map((w,i)=>`<div><span>${windowLabel(i,L)} · ${w.title}</span><small>${cycleRange(w,L)}</small></div>`).join("")}</div>
    ${kv("Boot",trace.boot)}${kv("proto-soc",trace.soc.slice(0,12))}${kv("proto-core",trace.core.slice(0,12))}
    ${datapath||program?kv("SRAM_CACHED",trace.parameters.SRAM_CACHED):`<p>${romSummary(config,L)}${config.romSource==="inherited"?"<br>"+L(
      "仿真加载 rom.hex。Trace 未列出 BOOTROM_AW，锁定版本的 sim/Makefile 未覆盖 protosoc.v:54 的默认值 13。",
      "Simulation loads rom.hex. The Trace omits BOOTROM_AW. The pinned sim/Makefile leaves the default of 13 in protosoc.v:54 unchanged."):""}</p>`}
    <p>${esc(trace.verilator)}</p><pre>${esc(trace.flags)}\n${esc(JSON.stringify(trace.parameters,null,2))}</pre>
    ${datapath||program?kv(L("仿真结果","Run result"),esc(trace.result)):`<h3>${L("完整串口日志","Full UART log")}</h3><pre>${esc(trace.uartText)}</pre>`}`;
}

// Lit routes also include arbitration, waits, IRQs and both faces of some IPs.
// Use the accepted channels themselves, keeping only the ends we can identify.
export function handshakeEndpoints({axi,bus}){
  const ends=new Set();
  for(const {m,id,fire} of axi){
    if(!fire)continue;
    if(m===0)ends.add("core");
    if(m===1)ends.add("dma");
    if(id)ends.add(id);
  }
  if(bus?.fire){
    ends.add("bridge");
    if(bus.id)ends.add(bus.id);
  }
  return ends;
}

// Use the same per-channel owner as the inspector. AW and W need not
// belong to the same target, and the two sides of the downsizer differ.
function axiPacket(link,{name,status},s,bits){
  if(status!=="fire"&&status!=="wait")return;
  const [from,to]=link.split("-"),ch=name.toLowerCase();
  const m=from==="xbar"?routedMaster(s,Number(nodes[to].port.slice(1)),ch):Number(from==="dma");
  const key=(to==="down"?"ds.s_":"m"+m+".")+ch;
  const resp=s[key+"resp"];
  if(name==="B"||name==="R"&&resp>=2){
    if(responses[resp])return {value:responses[resp],error:resp>=2};
    return;
  }
  const data=name==="R"||name==="W";
  const raw=s[key+(data?"data":"addr")];
  if(raw==null)return;
  // Wide captures are unpadded hex strings. Never round-trip through Number.
  if(data&&to==="down"){
    const digits=raw.toString(16);
    if(!/^[a-f0-9]+$/i.test(digits))return;
    const value=digits.length>8?"0x"+digits.slice(0,4)+"…"+digits.slice(-4):hex(raw);
    return {value,title:bits+"-bit · 0x"+digits};
  }
  return {value:hex(raw)};
}

function sampleLanes({link,wireLanes},frame,bus,prev,prior,bits){
  const {s,changed}=frame;
  const [a,b,c]=wireLanes;
  for(const lane of wireLanes)lane.packet=undefined;
  if(wireLanes.length===5){
    for(const lane of wireLanes)lane.packet=axiPacket(link,lane,s,bits);
    return;
  }
  if(link.startsWith("bridge-")){
    const selected=bus&&link==="bridge-"+bus.id;
    for(const lane of wireLanes){
      const enabled=selected&&(lane!==b||bus.write)&&(lane!==c||bus.access);
      lane.status=!enabled?"idle":bus.fire?"fire":bus.access?"wait":"setup";
    }
    if(!selected)return;
    // PWDATA is held through setup and stalls. PRDATA and the selected
    // slot's error are meaningful only on the completing access.
    if(bus.write&&bus.value!=null&&s["bridge.pstrb"]){
      const byte=bus.offset&3;
      if(bus.id!=="uart")b.packet={value:hex(bus.value)};
      else if(bus.offset!=null&&(s["bridge.pstrb"]&(1<<byte)))
        b.packet={value:hex((bus.value>>>(8*byte))&255,2)};
    }
    if(bus.fire&&s["bridge.present"]===1&&s["bridge.win"]===bus.slot&&s["bridge.p_err"]===1)
      c.packet={value:"SLVERR",error:true};
    else if(!bus.write&&bus.fire&&bus.value!=null)c.packet={name:"RDATA",value:hex(bus.value)};
    else if(!bus.write&&!bus.fire&&bus.offset!=null)a.packet={value:hex(bus.offset,3)};
    return;
  }
  for(const lane of wireLanes){
    lane.status="idle";
    lane.reverse=lane.dir==="←";
  }
  function fire(lane,on,reverse=lane.reverse){
    if(on){lane.status="fire";lane.reverse=reverse;}
  }
  function level(lane,key,high=1){
    if(s[key]===high)lane.status=changed.has(key)?"fire":"level";
  }
  // A transfer can advance without a new edge or sampling event.
  function pin(lane,name,value,event,reverse=lane.reverse,advance=true){
    if(value!==0&&value!==1)return;
    lane.packet={name,value:String(value),sample:true,advance};
    lane.reverse=reverse;
    lane.status=event?"fire":"level";
  }
  const reset=s["reset.rst"]!==0||s["straps.rst_n"]!==1;
  switch(link){
    case "tcm-core":
      if(s["tcm.ext_valid"]){
        a.status=s["tcm.ext_grant"]?"fire":"wait";
        const address=s["tcm.ext_addr"],data=s["tcm.ext_wdata"];
        if(address!=null){
          const write=s["tcm.ext_write"]&&data!=null&&s["tcm.ext_wmask"];
          a.packet={name:write?"WR":s["tcm.ext_write"]?"REQ":"RD",
            value:hex(address)+(write?" · "+hex(data):"")};
        }
        if(s["tcm.ext_grant"]&&s["tcm.ext_fault"])b.packet={value:"FAULT",error:true};
        if(s["tcm.ext_grant"])b.status=s["tcm.ext_write"]||s["tcm.ext_fault"]?"fire":"grant";
      }
      // Synchronous read data belongs to the preceding accepted request.
      if(s["tcm.state"]===2&&prev?.["tcm.ext_valid"]&&prev["tcm.ext_grant"]&&prev["tcm.ext_write"]===0&&prev["tcm.ext_fault"]===0){
        fire(b,true);
        if(s["tcm.ext_rdata"]!=null)b.packet={value:hex(s["tcm.ext_rdata"])};
      }
      break;
    case "clint-core":
      level(a,"core.irq_timer");level(b,"core.irq_software");
      break;
    case "sys-core":
      level(a,"sys.core_rst");fire(a,changed.has("reset.reset_vector"));level(b,"core.halted");
      break;
    case "clock-reset":
      // clk is implicit in the pre-edge capture, not a sampled data beat.
      level(b,"straps.rst_n",0);fire(b,changed.has("straps.rst_n"));
      break;
    case "serial-uart":
      if(reset||s["uart.loopback"]!==0)break;
      if(s["uart.tx_busy"]===1)
        pin(a,"TXD",s["uart.uart_txd"],changed.has("uart.uart_txd"));
      // No RX busy flag in the capture. Only report observed RX edges.
      if(changed.has("uart.uart_rxd"))pin(b,"RXD",s["uart.uart_rxd"],true);
      break;
    case "pads-gpio":{
      if(reset)break;
      const out=s["gpio.gpio_out"],seg=s["gpio.seg_out"],input=s["gpio.gpio_in"];
      if(changed.has("gpio.gpio_out")&&out!=null)a.packet={name:"OUT",value:hex(out,4)};
      if(changed.has("gpio.seg_out")&&seg!=null)a.packet={name:"SEG",value:hex(seg),short:hex(seg,4)};
      fire(a,!!a.packet);
      if(input!=null&&(input||changed.has("gpio.gpio_in"))){
        b.packet={value:hex(input,4)};
        b.status=changed.has("gpio.gpio_in")?"fire":"level";
      }
      break;
    }
    case "sd-spi":{
      if(reset)break;
      const selected=row=>Number.isInteger(row["spi.spi_ss_n"])&&(row["spi.spi_ss_n"]&1)===0;
      const done=prev?.["spi.busy"]===1&&selected(prev)&&s["spi.busy"]===0;
      if(selected(s)&&(s["spi.busy"]===1||done)){
        const clock=changed.has("spi.spi_sck");
        pin(a,"SCK",s["spi.spi_sck"],clock||changed.has("spi.spi_ss_n"));
        pin(b,"MOSI",s["spi.spi_mosi"],clock||changed.has("spi.spi_mosi"));
        pin(c,"MISO",s["spi.spi_miso"],clock||changed.has("spi.spi_miso")||s["spi.sample"]);
      }
      // The monitor retains rx. Only the completing eight-bit sample owns it.
      if(done&&s["spi.bits_left"]===0&&s["spi.char_len"]===8&&s["spi.sr0"]!=null&&frame.io?.rx!=null){
        fire(c,true);
        c.packet={value:hex(frame.io.rx,2)};
      }
      break;
    }
    case "twi-i2c":{
      const transfer=s["i2c.tip"]===1||s["i2c.state"]>0;
      if(reset||s["i2c.en"]!==1||!transfer&&!s["i2c.busy"])break;
      for(const lane of wireLanes){
        const line="i2c.i2c_"+lane.name.toLowerCase(),oe=s[line+"_oe"];
        // Open drain: OE means pull low. Read the resolved line even on release.
        if(oe===0||oe===1)pin(lane,lane.name,s[line+"_in"],
          changed.has(line+"_in")||changed.has(line+"_oe")||lane===b&&s["i2c.sample"],oe===1,transfer);
      }
      break;
    }
    case "flash-norctl":{
      const state=s["nor.state"],oe=s["nor.nor_io_oe"];
      if(reset||s["nor.nor_cs_n"]!==0||![1,2].includes(state))break;
      const clock=changed.has("nor.nor_sck");
      pin(a,"SCK",s["nor.nor_sck"],clock||changed.has("nor.nor_cs_n"));
      const input=s["nor.nor_io_in"],out=s["nor.nor_io_out"];
      // nor_spi drives IO0 with OE=0xd even on single-lane XIP reads.
      // axi_nor releases all four pins for quad dummy clocks and quad RX.
      if(state===1&&oe===0xd&&Number.isInteger(out))
        pin(b,"IO0",out&1,clock||changed.has("nor.nor_io_out"),true);
      if(state===2&&Number.isInteger(input)){
        if(s["nor.owner_xip"]===1){
          if(oe===0xd){
            const last=prev?.["nor.nor_io_in"];
            pin(b,"IO1",(input>>1)&1,clock||last!=null&&((last^input)&2),false);
          }
          if(oe===0){
            b.packet={name:"IO",value:input.toString(16),sample:true,advance:true};
            b.status=clock||changed.has("nor.nor_io_in")?"fire":"level";
          }
        }else{
          // Indirect op_read is absent. Show only the sensed nibble.
          b.packet={name:"IO",value:input.toString(16),sample:true,undirected:true};
          b.status="level";
        }
      }
      break;
    }
    case "dramio-sdram":{
      if(reset)break;
      const cmd=command(s),addr=s["sdram.sdram_addr"];
      fire(a,!["NOP","—"].includes(cmd));
      if(["ACT","WR","RD"].includes(cmd)&&addr!=null)a.packet={name:cmd,value:hex(addr,4)};
      // The CL2 x16 model drives the two halfwords at the next two
      // pre-edge samples after RD, even if consecutive values are equal.
      const write=s["sdram.sdram_dq_oe"]===1;
      const read=s["sdram.sdram_dq_oe"]===0&&[prev,prior].some(row=>row&&command(row)==="RD");
      const value=s[write?"sdram.sdram_dq_out":"sdram.sdram_dq_in"];
      fire(b,write||read,write);
      if((read||write&&s["sdram.sdram_dqm"]!==3)&&value!=null)
        b.packet={name:write?"DQ16 OUT":"DQ16 IN",value:hex(value,4)};
      break;
    }
  }
}

function replayFlows({s,changed,program},{edges,axi,bus,fault}){
  const flows=[];
  const add=(links,channel,options={})=>flows.push({links,channel,reverse:false,wait:false,background:false,...options});
  const covered=new Set();
  for(const {m,id,ch,returning,fire} of axi){
    const links=[m===0?"core-xbar":"dma-xbar"];
    if(id)links.push("xbar-"+id);
    links.forEach(link=>covered.add(link));
    add(links,ch,{m,reverse:returning,wait:!fire,fault:fault?.channel===ch&&m===0});
  }
  if(bus?.id){
    const link="bridge-"+bus.id;
    covered.add(link);
    add([link],"APB",{reverse:!bus.write,wait:!bus.fire});
  }
  const norData=s["nor.state"]===2;
  const norRead=norData&&!s["nor.nor_io_oe"];
  for(const {id,kind} of edges){
    if(covered.has(id))continue;
    if(kind==="irq")add([id],"IRQ");
    if(id==="flash-norctl"||id==="norctl-nor"){
      // The pin link is drawn flash → control face, while the internal IP
      // connection is drawn control face → XIP face.
      if(s["nor.nor_cs_n"]||s["nor.state"]!==1&&!norData)continue;
      if(id==="norctl-nor"&&!s["nor.owner_xip"])continue;
      add([id],"NOR",{reverse:!norRead,background:true});
    }
    if(id==="dramio-sdram")add([id],"SDRAM",{reverse:true,background:true}); // Command or controller DQ drive.
    if(id==="tcm-core")add([id],"TCM",{reverse:!s["tcm.ext_write"],wait:!s["tcm.ext_grant"]});
    if(id==="dmactl-dma"&&bus?.fire)add([id],"APB",{reverse:!bus.write});
    if(id==="sd-spi"&&changed.has("spi.spi_sck")){
      add([id],"MOSI",{reverse:true,background:true});
      add([id],"MISO",{background:true});
    }
    if(id==="twi-i2c"){
      if(changed.has("i2c.i2c_sda_oe"))add([id],"SDA",{reverse:true,background:true});
      if(program==="spi-i2c"&&changed.has("i2c.i2c_scl_oe"))add([id],"SCL",{reverse:true,background:true});
      if(program==="spi-i2c"&&s["i2c.sample"])add([id],"SDA",{background:true});
    }
    if(id==="serial-uart")add([id],"UART",{reverse:true,background:true});
    if(id==="pads-gpio"){
      if(changed.has("gpio.gpio_out")||program==="gpio-led-irq"&&changed.has("gpio.seg_out"))add([id],"GPIO",{reverse:true,background:true});
      if(changed.has("gpio.gpio_in"))add([id],"GPIO",{background:true});
    }
  }
  // While reading, an observed input change is evidence on the DQ pins.
  // The capture has no read-data-valid pin, so an idle DQ sample stays still.
  if(s["sdram.rd_busy"]&&!s["sdram.sdram_dq_oe"]&&changed.has("sdram.sdram_dq_in"))
    add(["dramio-sdram"],"SDRAM DQ",{background:true});
  return flows;
}

// Follow the bridge FSM backwards only within the current contiguous capture.
// The address pins and even the active M0 route may already name another job.
function bridgeSource(frames,details,index,bus){
  const {write,slot,offset}=bus,addr=0x10000000+slot*4096+offset;
  const setup=write?5:1,access=setup+1; // axi2apb RSETUP/RACC or WSETUP/WACC
  if(!Number.isInteger(offset)||offset<0||offset>=4096)return;
  const now=frames[index].s;
  let phase=bus.access?access:setup,owner,needData=write;
  for(let i=index;i>=0&&index-i<64;i--){
    const {s,segment}=frames[i],d=details[i];
    if(segment!==frames[index].segment||s["reset.rst"]||s["bridge.state"]!==phase)return;
    const accepted=ch=>d.axi.find(x=>x.fire&&x.id==="bridge"&&x.ch===ch&&
      s["xbar."+ch.toLowerCase()+"_fire"]===1&&routedMaster(s,3,ch.toLowerCase())===x.m);
    if(phase===0){
      const req=accepted(write?"AW":"AR");
      if(req?.value!==addr||write&&req.m!==owner)return;
      if(frames[i].ds&&!req.m&&!frames[i].ds.wide.some(c=>c.ch===req.ch&&c.fire))return;
      return req.m;
    }
    if(s["bridge.addr"]!==addr)return;
    if(write){
      if(owner==null)owner=s["xbar.wr_g"];
      if(s["xbar.wr_busy"]!==1||s["xbar.wr_t"]!==3||s["xbar.wr_g"]!==owner)return;
    }
    const prev=adjacentSample(frames,i,-1);
    if(!prev)return;
    if(phase===4){ // WWAIT follows AW and ends with the W captured for SETUP.
      const w=accepted("W");
      if(needData){
        if(!w||w.m!==owner||w.value==null||w.value!==now["bridge.pwdata"]||
          now["bridge.pstrb"]==null||s["m"+owner+".wstrb"]!==now["bridge.pstrb"])return;
        if(frames[i].ds&&!owner&&s["ds.s_wvalid"]!==1)return;
        needData=false;
      }else if(w)return;
      phase=prev["bridge.state"]===4?4:0;
      continue;
    }
    if(d.bus?.slot!==slot||d.bus.write!==write||d.bus.access!==(phase===access)||
      s["bridge.win"]!==slot||d.bus.offset!==offset||i!==index&&d.bus.fire)return;
    if(write&&(s["bridge.pwdata"]!==now["bridge.pwdata"]||s["bridge.pstrb"]!==now["bridge.pstrb"]))return;
    phase=phase===setup?(write?4:0):prev["bridge.state"]===access?access:setup;
  }
}

// Keep the two sides of the downsizer separate. A narrow read can be
// accumulating while the wide port has no RVALID, or is accepting a write.
function corridorFlows(link,frames,details,index,flows){
  const {s,ds}=frames[index],{bus}=details[index],context=[];
  if(bus?.id&&link==="bridge-"+bus.id){
    const m=bridgeSource(frames,details,index,bus);
    if(m==null)return context;
    const channel=bus.write?"W":"AR";
    context.push({links:[m?"dma-xbar":ds?"down-xbar":"core-xbar","xbar-bridge"],m,channel,latched:true});
    if(ds&&!m)context.push({links:["core-down"],m,channel,latched:true});
    return context;
  }
  for(const flow of flows){
    const {m,channel,links}=flow;
    if(links.length!==2)continue;
    const port=Number(nodes[links[1].split("-")[1]].port.slice(1));
    if(routedMaster(s,port,channel.toLowerCase())!==m)continue;
    const wide=ds&&m===0&&ds.narrow.some(c=>c.ch===channel)&&ds.wide.find(c=>c.ch===channel);
    if(!links.includes(link)&&!(link==="core-down"&&wide))continue;
    context.push(flow);
    if(!ds||m||link==="core-down")continue;
    if(wide)context.push({...flow,links:["core-down"],wait:!wide.fire});
    else if(channel==="R"&&s["ds.rd_busy"]&&s["ds.rd_last_w"]===0){
      // No wide beat yet. Only show the accepted request if its ID and
      // routed slave are known in this uninterrupted read assembly.
      const ar=ds.requests.find(r=>r.ch==="AR");
      const prior=ar&&adjacentSample(frames,index,ar.t-frames[index].t);
      if(prior&&prior["m0.arid"]!=null&&prior["m0.arid"]===s["m0.rid"]&&routedMaster(prior,port,"ar")===0)
        context.push({links:["core-down"],m,channel:"AR",latched:true});
    }
  }
  return context;
}

function quietCore({datapath,instructions},{axi,bus,edges},L){
  if(axi.length||bus||edges.some(edge=>["irq","pin","tcm","control"].includes(edge.kind)))return "";
  const executing=instructions.find(i=>i.stage==="ex");
  if(executing?.unit==="dvu")return "DVU · "+executing.asm.split(/\s+/,1)[0];
  if(datapath?.fetch?.hit)return L("I-Cache 命中","I-Cache hit");
  if(executing)return executing.unit.toUpperCase()+" · "+executing.asm.split(/\s+/,1)[0];
  return "";
}

export function mountReplay({app,L,read,paintGraph,camera,state,url,popup,showLive,onSpeed,onTraceLoaded,cancelGlide,revealActivity}){
  const $=s=>app.querySelector(s),transport=$("#socTransport"),content=$("#socContent");
  const timeline=$(".sr-timeline"),controls=$(".sr-controls");
  const reducedMotion=matchMedia("(prefers-reduced-motion: reduce)");
  reducedMotion.addEventListener("change",()=>{if(reducedMotion.matches)cancelGlide();});
  // The monitor is replaced on each seek. Follow its output after layout,
  // before paint, without forcing the new monitor to lay out during seek.
  const consoleScroll=new ResizeObserver(entries=>{
    for(const {target} of entries)if(target.isConnected)target.scrollTop=target.scrollHeight;
    consoleScroll.disconnect();
  });
  const preview=document.createElement("div");
  preview.className="sr-preview";
  preview.hidden=true;
  transport.after(preview);
  const requested=url.searchParams.get("scene");
  let name=Object.hasOwn(scenarios,requested)?requested:"timer-uart",index=0,trace,frames,capture,version=0;
  const rawCycle=url.searchParams.get("t");
  let initialCycle=Object.hasOwn(scenarios,requested)&&/^\d+$/.test(rawCycle)&&Number.isSafeInteger(Number(rawCycle))
    ? Number(rawCycle) : null;
  let updateWire;
  let timer=null,speed=1,expanded=false,guide,cursor,details,detailsLang,scrubFrame=0,pendingScrub=null,urlTimer=null;
  const options=()=>[
    [L("连续教学程序","Continuous programs"),Object.entries(programNames)],
    [L("核心指令流","Core stream"),[["core-datapath",["核心指令流","Core instruction stream"]]]],
    [L("系统交互 · 分段回放","System interactions · Capture windows"),Object.entries(scenarios).filter(([id])=>!supportsArch(id))]
  ].map(([label,items])=>`<optgroup label="${label}">`+items.map(([key,names])=>
    `<option value="${key}" ${programBase(name)===key?"selected":""}>${L(...names)}</option>`).join("")+"</optgroup>").join("");
  function architectureSwitch(){
    if(!supportsArch(name))return "";
    const choices=[["single","Single 32b"],["dual","Dual 64b"],["quad","Quad 128b"]];
    return `<div id="srArch" role="group" aria-label="${L("处理器架构","Architecture")}">`+
      choices.map(([key,label])=>`<button type="button" data-arch="${key}" aria-pressed="${programArch(name)===key}"
        title="${L("切换至同一阶段的起始拍","Switch to the start of this phase")}">${label}</button>`).join("")+"</div>";
  }
  const eventButton=(action,title,label)=>`<button data-replay="${action}" aria-label="${title}" title="${title}">${label}</button>`;
  const nextLabel=()=>L("下一阶段","Next phase");
  const timelineLabel=()=>L("事件时间轴","Events")+(expanded?" ▾":" ▴");
  function livePanel(){
    const previous=L("上一阶段","Previous phase");
    const flow=guide.intro.split(" → ").map(step=>`<span>${esc(step)}</span>`).join(" → ");
    const marks=guide.phases.map(({t,title},i)=>
      `<button data-tick="${t}" title="${title} · ${cycleLabel(t,L)}"><b>${supportsArch(name)?"T"+t:i+1+" ·"}</b> ${title}</button>`).join("");
    const bookmarks=["spi-i2c","dma-tcm"].includes(programBase(name))?
      `<select id="srBookmark" aria-label="${L("全部书签","All bookmarks")}"><option value="">${L("书签","Bookmarks")}</option>`+
      (trace.eventBookmarks??trace.bookmarks).map(([t,zh,en])=>`<option value="${t}">T${t} · ${esc(L(zh,en))}</option>`).join("")+"</select>":"";
    return `<div class="sr-guide">
      <div class="sr-intro"><b>${L("主线","Flow")}</b><div>${flow}</div></div>
      <div class="sr-nav"><b id="srPosition"></b>
        <button id="srReturn" data-replay="return" title="${L("返回最近已到达的关键拍","Return to the last key cycle reached")}" hidden>↶ ${L("返回关键拍","Key cycle")}</button>
        ${bookmarks}
        ${eventButton("back",previous,"← "+previous)}
        ${eventButton("event",nextLabel(),nextLabel()+" →")}
      </div>
      <div class="sr-marks">${marks}</div>
      <div class="sr-hints">
        <b>${L("当前","Now")}<small>${L("沿前采样","Pre-edge")}</small></b><span id="srAction"></span>
        <b id="srFollowLabel">${L("下一拍变化","Next sample")}</b><span id="srFollow"></span>
        <b>${L("为什么","Why")}</b><span id="srContext"></span>
        <b>${L("下一关键拍","Next event")}</b><span id="srWatch"></span>
        <b id="srGapLabel">${L("采样断点","Capture gap")}</b><span id="srGap"></span>
      </div>
    </div><div id="srMonitors"></div>`;
  }
  function updateGuide(){
    const {current,reference,previous,next,jump}=cursor;
    $("#srStep").textContent=cursor.title;
    const label=next?nextLabel():L("返回阶段 1","Back to phase 1");
    for(const b of app.querySelectorAll("[data-replay=event]")){
      b.title=jump?label+" · "+jump:label;
      b.setAttribute("aria-label",b.title);
      b.textContent=!next?"↺ "+label:transport.contains(b)?"⇥ "+(jump||label):label+" →";
    }
    if(state.view!=="live")return;
    $("#srAction").textContent=cursor.now;
    for(const [id,text] of [["srFollow",cursor.follow],["srGap",cursor.gap]]){
      $("#"+id+"Label").hidden=$("#"+id).hidden=!text;
      $("#"+id).textContent=text;
    }
    $("#srContext").textContent=cursor.context;
    $("#srWatch").textContent=cursor.watch+(jump?" · "+jump:"");
    $("#srPosition").hidden=!!reference;
    $("#srPosition").textContent=current?cursor.count:L("启动准备中","Before phase 1");
    $("[data-replay=back]").disabled=!previous;
    $("#srReturn").hidden=!reference;
    if(reference&&isProgramScene(name))$("#srReturn").textContent=L("↩ 跳回 T","↩ Back to T")+reference.t;
    for(const b of content.querySelectorAll(".sr-marks button")){
      const reached=Number(b.dataset.tick)===current?.t;
      b.setAttribute("aria-pressed",reached);
      b.toggleAttribute("data-reference",reached&&!!reference);
    }
  }
  function layout(){
    transport.hidden=state.mode!=="replay";
    app.style.setProperty("--transport",transport.hidden?"0px":expanded?"126px":"50px");
    camera.layout();
  }
  const currentWindow=()=>guide.windows[frames[index].segment];
  // The range input covers the cells. Map the pointer to the nearest thumb
  // centre without seeking or interrupting playback.
  controls.addEventListener("pointermove",e=>{
    if(e.target.id!=="srSlider"||!trace)return;
    if(e.buttons){preview.hidden=true;return;}
    const {start,end}=currentWindow(),track=$(".sr-track").getBoundingClientRect();
    const fraction=Math.max(0,Math.min(1,(e.clientX-track.left)/track.width));
    const i=start+Math.round(fraction*(end-start));
    if(!preview.hidden&&Number(preview.dataset.index)===i)return;
    const pos=`${i-start+1}/${end-start+1}`;
    preview.dataset.index=i;
    preview.innerHTML=`<b>${cycleLabel(frames[i].t,L)} · ${L("第 "+pos+" 拍","Cycle "+pos)}</b>
      ${eventRows(details[i],L)}`;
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
  let lastUrlAt=0,urlFrame=0;
  function flushUrl(){
    cancelAnimationFrame(urlFrame);urlFrame=0;
    clearTimeout(urlTimer);urlTimer=null;
    if(state.mode==="replay"&&trace&&url.href!==location.href){
      lastUrlAt=performance.now();
      history.replaceState(null,"",url);
    }
  }
  function scheduleUrl(dragging,changed){
    if(timer||dragging&&performance.now()-lastUrlAt<400){
      if(!urlTimer)urlTimer=setTimeout(flushUrl,400);
    }else if(dragging){
      // replaceState can force layout even on the range thumb alone.
      // Let the frame paint first. The change handler still flushes on release.
      clearTimeout(urlTimer);
      urlTimer=setTimeout(flushUrl,0);
    }else if(changed){
      // A trusted step click dirties button styles before history.replaceState.
      // Coalesce rapid steps and commit the latest URL after the next paint.
      clearTimeout(urlTimer);urlTimer=null;
      if(!urlFrame)urlFrame=requestAnimationFrame(()=>{
        urlFrame=0;
        urlTimer=setTimeout(flushUrl,0);
      });
    }else flushUrl();
  }
  function stop(){
    cancelGlide();
    clearTimeout(timer);timer=null;
    flushUrl();
    updatePlay();
  }
  function play(){
    if(timer)return stop();
    const {start,end}=currentWindow();
    if(start===end)return;
    if(index===end)seek(start);
    const delay=Math.max(16,450/speed);
    const step=()=>{
      if(!timer)return;
      scrub(index+1);
      if(timer&&index<currentWindow().end)timer=setTimeout(step,delay);
    };
    timer=setTimeout(step,delay);
    updatePlay();
  }
  // Only phase and window navigation can cross a gap in the capture.
  function scrub(i,dragging=false){
    const {start,end}=currentWindow();
    seek(Math.max(start,Math.min(i,end)),dragging,true);
  }
  function updateTransport({t,segment}){
    const {start,end,title}=currentWindow(),slider=$("#srSlider"),range=$("#srRange");
    if(slider.dataset.segment!==String(segment)){
      preview.hidden=true;
      slider.dataset.segment=segment;
      slider.min=start;slider.max=end;
      $(".sr-track").innerHTML=details.slice(start,end+1).map(d=>`<i class="${d.kind}"></i>`).join("");
      timeline.querySelectorAll(".sr-segments button").forEach((b,i)=>b.setAttribute("aria-pressed",i===segment));
    }
    const pos=`${segment+1}/${guide.windows.length}`,count=`${index-start+1}/${end-start+1}`;
    const mainText=guide.windows.length===1?L(`第 ${count} 拍`,`Sample ${count}`):L(`窗口 ${pos} · 第 ${count} 拍`,`Win ${pos} · ${count}`);
    const subText=L(`T${t}`,trace.id.startsWith("core-datapath")?"T"+t+" · Pre-edge":cycleLabel(t,L));
    range.innerHTML=`${mainText}<small>${subText}</small>`;
    range.title=title+" · "+cycleLabel(t,L)+"\n"+captureScope(trace,L);
    slider.value=index;
    slider.setAttribute("aria-valuetext",`${mainText} · ${subText}`);
    $("[data-replay=prev]").disabled=index===start;
    $("[data-replay=next]").disabled=index===end;
    if(index===end)stop();
    else if(!timer)updatePlay();
  }
  function seek(i,dragging=false,step=false){
    if(!trace)return;
    index=i;
    const f=frames[index],{t}=f;
    const d=details[index];
    // Only a new sample within this capture may travel.
    const cycle=String(t),lang=L("zh","en"),theme=document.documentElement.dataset.theme;
    const changed=app.dataset.cycle!=null&&app.dataset.cycle!==cycle;
    const glide=changed&&(!state.corridor||step)&&!dragging&&speed<4&&!reducedMotion.matches;
    url.searchParams.set("t",cycle);
    url.searchParams.set("lang",lang);
    url.searchParams.set("theme",theme);
    scheduleUrl(dragging,changed);
    cursor=guide.reading(f,d);
    updateGuide();
    updateTransport(f);
    const summary=$("#srSummary");
    summary.className="sr-event "+d.kind+(d.fault?" sr-error":"");
    summary.textContent=d.summary;
    summary.title=L(...eventNames[d.kind])+" · "+d.notes.join(" · ");
    $("#srDetails").textContent=L("本拍详情","Details")+" ("+d.events.length+")";
    const widgets=pinWidgets(frames,index,name,L);
    const flows=replayFlows(f,d);
    const query=new URLSearchParams({arch:programArch(name),socScene:name,t:cycle,lang,theme});
    const local=f.tcm&&(f.tcm.fetch||f.tcm.executing||f.tcm.jump||f.tcm.load||f.tcm.localReturn);
    const quiet=local?tcmAction(f.tcm,L):flows.length?"":quietCore(f,d,L);
    const coreDrilldown={href:"pipeline.html?"+query,label:L("打开流水线 ↗","Open pipeline ↗"),focus:coreFocus(name,f),quiet};
    if(state.view==="live"){
      const focused=document.activeElement?.id;
      $("#srMonitors").innerHTML=replayMonitors(trace,frames,index,d,L,coreDrilldown);
      if(focused==="socCoreMonitorLink"||focused==="socCoreStages")$("#"+focused)?.focus({preventScroll:true});
      const screen=$(".sr-console");
      consoleScroll.disconnect();
      if(screen)consoleScroll.observe(screen);
    }else{
      if(state.link){
        const prev=adjacentSample(frames,index,-1);
        updateWire(f.s,prev,state.endpoint?snapshot(state.node,f,L,widgets[state.node],name,d):null);
        if(state.corridor)sampleLanes(state,f,d.bus,prev,adjacentSample(frames,index,-2),trace.meta?.coreAxiDw);
      }
      else if(state.view==="samples")content.innerHTML=snapshot(state.node,f,L,widgets[state.node],name);
      $("#srSampleCycle").textContent=cycleLabel(t,L);
    }
    const handshakes=handshakeEndpoints(d),lit=new Set(d.ids);
    if(f.ds){
      const {wide,narrow}=f.ds;
      const fired=c=>c.fire;
      if(!wide.some(fired))handshakes.delete("core");
      else handshakes.add("core");
      if(wide.some(fired)||narrow.some(fired))handshakes.add("down");
      for(const flow of flows)if(flow.links[0]==="core-xbar")flow.links[0]="down-xbar";
      for(const {ch,returning,fire} of wide)
        flows.push({links:["core-down"],channel:ch,reverse:returning,wait:!fire,m:0,fault:d.fault?.channel===ch});
      if(wide.length||narrow.length)lit.add("down");
      if(wide.length)lit.add("core");
    }
    const duration=glide?Math.round(Math.min(1600,Math.max(160,360/speed))):0;
    let captions=d.captions.flatMap(packet=>packet.parts??packet);
    const context=state.corridor?corridorFlows(state.link,frames,details,index,flows):[];
    if(state.corridor){
      for(const flow of context)if(flow.latched){
        if(flow.links.includes("core-down")||flow.links.includes("core-xbar"))handshakes.delete("core");
        if(flow.links.includes("dma-xbar"))handshakes.delete("dma");
        if(flow.links.includes("down-xbar"))handshakes.delete("down");
      }
      const master=wire=>f.ds&&wire==="core-xbar"?"down-xbar":wire;
      captions=captions.filter(({wire,channel})=>{
        if(master(wire)===state.link)return false;
        // The dimmed M0 captions occupy the only bay below the wide port.
        if(state.link==="core-down"&&master(wire)==="down-xbar"&&state.wireLanes.some(l=>l.packet))return false;
        // A master packet can travel all the way to the selected slave.
        return !flows.some(flow=>flow.links.includes(state.link)&&flow.links.includes(master(wire))&&
          (!channel||flow.channel===channel));
      });
    }
    paintGraph({...d,context,pinWidgets:widgets,captions,speed,duration,ids:[...lit],handshakes,coreDrilldown,flows,meta:trace.meta});
    app.dataset.cycle=t;app.dataset.scenario=name;app.dataset.program=programBase(name);
  }
  function render(){
    preview.hidden=true;
    const label=nextLabel();
    $("#socBand").innerHTML=`<strong id="srStep" aria-live="polite"></strong><span id="srSummary"></span>
      <button id="srDetails" data-replay="details" aria-haspopup="dialog" aria-controls="socModal" ${trace?"":"hidden"}></button>
      <select id="srScene" aria-label="${L("仿真场景","Scenario")}">${options()}</select>${architectureSwitch()}${eventButton("event",label,label+" →")}`;
    if(!trace){
      $("#srSummary").textContent=L("正在读取仿真窗口…","Loading capture…");
      content.textContent="";timeline.replaceChildren();controls.replaceChildren();return;
    }
    guide=replayGuide(trace,frames,L);
    // One localised event list per sample, shared by every replay surface.
    // Rebuild on language change, not while dragging or playing.
    const lang=document.documentElement.lang;
    if(!details||detailsLang!==lang){
      details=frames.map(f=>describe(f,L));
      detailsLang=lang;
    }
    const bars=guide.windows.map((w,i)=>{
      const missed=i?w.first-guide.windows[i-1].last-1:0;
      const gap=missed?`<span class="sr-gap" aria-label="${L("未采样","Gap")} · ${numeric.format(missed)}" title="${L("未采样周期","Skipped cycles")} · ${numeric.format(missed)}">∥</span>`:"";
      return gap+`<button data-tick="${w.first}" title="${cycleRange(w,L)}">
        <span>${windowLabel(i,L)} · ${w.title}</span><small>${numeric.format(w.first)}–${numeric.format(w.last)}</small></button>`;
    }).join("");
    timeline.hidden=!expanded;
    timeline.innerHTML=`<div class="sr-segments">${bars}</div>
      <div class="sr-key">${eventKey(L)}
      <small>${guide.windows.length===1?L("连续采样 · 原始仿真周期","Continuous · original cycles"):
        "∥ "+L("窗口间未采样 · 范围为原始仿真周期","Unsampled gap · original cycle ranges")}</small></div>`;
    controls.innerHTML=`${eventButton("prev",L("上一拍","Previous cycle"),"‹")}
      ${eventButton("play",L("播放当前窗口","Play this window"),"▶")}${eventButton("next",L("下一拍","Next cycle"),"›")}
      ${eventButton("event",label,"⇥")}
      <div class="sr-scrub"><div class="sr-track" aria-hidden="true"></div><input type="range" id="srSlider" aria-label="${L("窗口内周期","Cycle within window")}" aria-describedby="srSummary"></div>
      <span id="srRange"></span><select id="srSpeed" aria-label="${L("倍速","Speed")}">${[.25,.5,1,2,4].map(v=>
        `<option value="${v}" ${v===speed?"selected":""}>${v}×</option>`).join("")}</select>
      <button data-replay="timeline" aria-expanded="${expanded}">${timelineLabel()}</button>`;
    updateWire=state.link?mountWire(content,state,L,trace.parameters,true):null;
    if(state.view==="live")content.innerHTML=livePanel();
    if(state.view==="capture")content.innerHTML=provenance(trace,guide.windows,L);
    seek(index??(initialCycle===null?guide.phases[0].index:frames.reduce((nearest,frame,i)=>
      Math.abs(frame.t-initialCycle)<Math.abs(frames[nearest].t-initialCycle)?i:nearest,0)));
    initialCycle=null;
    if(timer)updatePlay();
  }
  async function load(scene,redraw=render,requestedCycle=null,phase=-1){
    const request=++version;
    stop();name=scene;trace=null;details=null;index=null;
    state.endpoint=false;
    if(phase<0)state.link=null;
    else if(programArch(name)==="single"){
      if(["core-down","down-xbar"].includes(state.link))state.link="core-xbar";
    }else if(state.link==="core-xbar")state.link="core-down";
    state.view=state.link?"samples":"live";state.node=primary[programBase(name)];
    url.searchParams.set("scene",name);
    initialCycle=requestedCycle??(supportsArch(name)?0:null);
    if(initialCycle===null)url.searchParams.delete("t");
    else url.searchParams.set("t",initialCycle);
    history.replaceState(null,"",url);
    delete app.dataset.scenario;delete app.dataset.program;
    delete app.dataset.cycle;
    redraw();paintGraph({metric:()=>"",ids:[],edges:[],coreDrilldown:null});
    camera.activate("replay:"+name);
    try{
      // Reuse the current scene even when its read spans a mode change.
      if(capture?.scene!==scene)capture={scene,pending:read("data/proto-soc/traces/"+scene+".json?v=drill15-1")};
      const result=await capture.pending;
      if(request!==version)return;
      trace=result;frames=decodeFrames(trace);
      trackSramReads(frames);
      // Preserve the lesson, never the old architecture's cycle number.
      if(phase>=0)index=replayGuide(trace,frames,L).phases[phase].index;
      onTraceLoaded();
      render();
      revealActivity();
    }catch(err){
      if(request!==version)return;
      capture=null;
      if(!app.dataset.ready)throw err;
      $("#srSummary").textContent=L("读取失败","Load failed")+" · "+err.message;
    }
  }
  // Only an explicit jump should bring the guide back from the monitors.
  function jump(i){
    stop();
    seek(i);
    // Only explicit navigation frames the event. Playback and scrubbing
    // share seek() but must leave the reader's camera untouched.
    revealActivity();
    if(state.view==="live"&&content.clientHeight){
      content.scrollTop=0;
      $("#srAction").scrollIntoView({block:"nearest",behavior:"instant"});
    }
  }
  function move(action){
    if(!trace)return;
    if(action==="play")return play();
    if(action==="timeline"){
      expanded=!expanded;
      timeline.hidden=!expanded;
      const toggle=$("[data-replay=timeline]");
      toggle.setAttribute("aria-expanded",expanded);
      toggle.textContent=timelineLabel();
      layout();return;
    }
    if(action==="details"){
      preview.hidden=true;
      popup(cycleLabel(frames[index].t,L)+" · "+L("沿前采样","Pre-edge sample"),
        `<div class="sr-events">${eventRows(details[index],L,true)}</div>`);
      return;
    }
    if(action==="stages"){
      stop();
      const frame=frames[index],stages=coreStages(trace.id,frame,details[index],L);
      popup(L("核内信号","Core signals")+" · "+cycleLabel(frame.t,L),
        stages.map(({name,label,detail})=>`<div class="sr-row"><b>${name} · ${label}</b><div>${esc(detail).replaceAll("\n","<br>")}</div></div>`).join("")+
        `<p>${L("各格独立反映上升沿前的采样。✓ 表示握手，… 表示等待。中断电平与进入 TRAP 分开记录。",
        "Each stage shows its own pre-edge signals. ✓ marks a handshake and … marks a wait. IRQ levels and trap entry are recorded separately.")}</p>`);
      return;
    }
    if(action==="next"||action==="prev"){
      if(timer)stop();
      return scrub(index+(action==="next"?1:-1));
    }
    const target=action==="event"?cursor.forward:action==="back"?cursor.previous:cursor.reference;
    if(!target)return;
    jump(target.index);
  }
  // Keep both the link and the history entry on the sample the user chose.
  app.addEventListener("pointerdown",e=>{
    if(e.target.id==="srSlider"){stop();preview.hidden=true;}
    else if(e.target.closest("#socCoreGraphLink,#socCoreMonitorLink,#socCoreStages,[data-wire-hit],[data-wire-label],[data-corridor-lane],[data-lane-tag],[data-packet-lane]"))stop();
  });
  window.addEventListener("pagehide",stop);
  window.addEventListener("pageshow",e=>{
    if(e.persisted&&state.mode==="replay"&&trace)seek(index);
  });
  app.addEventListener("click",e=>{
    const arch=e.target.closest("#srArch button")?.dataset.arch;
    if(arch&&state.mode==="replay"&&trace&&arch!==programArch(name))
      return load(sceneForArch(name,arch),showLive,null,cursor.i);
    const b=e.target.closest("[data-tick],[data-replay],[data-pin-demo]");
    if(state.mode!=="replay"||!b||!trace)return;
    if(b.dataset.pinDemo)return load(b.dataset.pinDemo,showLive);
    if(b.dataset.tick!==undefined)jump(frames.findIndex(f=>f.t===Number(b.dataset.tick)));
    else move(b.dataset.replay);
  });
  app.addEventListener("input",e=>{
    if(e.target.id==="srSlider"){
      if(timer)stop();
      preview.hidden=true;
      pendingScrub=e.target.valueAsNumber;
      if(!scrubFrame)scrubFrame=requestAnimationFrame(()=>{
        scrubFrame=0;
        const target=pendingScrub;
        pendingScrub=null;
        if(target!=null)scrub(target,true);
      });
    }
  });
  app.addEventListener("change",e=>{
    if(e.target.id==="srSlider"){
      if(scrubFrame){cancelAnimationFrame(scrubFrame);scrubFrame=0;}
      const target=pendingScrub??e.target.valueAsNumber;
      pendingScrub=null;
      if(target!==index)scrub(target,true);
      flushUrl();
    }
    if(e.target.id==="srSpeed"){cancelGlide();speed=Number(e.target.value);onSpeed(speed);if(timer){stop();play();}}
    if(e.target.id==="srScene")load(sceneForArch(e.target.value,programArch(name)),showLive);
    if(e.target.id==="srBookmark"&&e.target.value){
      jump(frames.findIndex(f=>f.t===Number(e.target.value)));
      e.target.value="";
    }
  });
  document.addEventListener("keydown",e=>{
    if(e.defaultPrevented||state.mode!=="replay"||e.target.closest("input,select,dialog")||document.querySelector("dialog[open]"))return;
    if(e.key===" "&&e.target.closest("button,a,summary"))return;
    const action=({ArrowLeft:"prev",ArrowRight:"next"," ":"play"})[e.key];
    if(action){e.preventDefault();move(action);}
  });
  return {
    legend:()=>`<section class="sr-legend">
      <div class="sr-endpoint-key"><svg width="15" height="12" aria-hidden="true"><path d="M2 1V7L6 10H14"/></svg>
        ${L("本拍 AXI / APB 握手端点","AXI / APB handshake endpoints this cycle")}</div>
      <h3>${L("回放进度条","Replay progress bar")}</h3>
      <div class="sr-key">${eventKey(L)}</div>
      <small>${L("每格颜色表示主事件。斜纹表示等待或建立，灰色表示未观测到 AXI VALID 或 APB 选通。✓ 仅表示该通道握手。打开「本拍详情」可查看全部并发活动。","Each cell shows its main event. Stripes mark setup or wait. Gray means no AXI VALID or APB select. ✓ marks one channel handshake. Open Details for all concurrent activity.")}</small></section>`,
    tabs:()=>[["live",L("实时监视","Live")],["samples",L("寄存器","Signals")],["capture",L("采集信息","Capture")]],
    get trace(){return trace;},
    render,stop,layout,refresh:()=>trace&&seek(index),
    enter:()=>load(name,render,initialCycle),
    leave(){
      stop();preview.hidden=true;version++;
      if(trace&&frames?.[index])initialCycle=frames[index].t;
      trace=null;frames=null;details=null;
      delete app.dataset.scenario;delete app.dataset.program;delete app.dataset.cycle;
    }
  };
}
