const source="soc";
const $=id=>document.getElementById(id);
const svg="http://www.w3.org/2000/svg";
const axiNode="proto_core_nic400";
const core="top.u_core.";

function append(parent,tag,id,text){
  const el=document.createElement(tag);
  if(id)el.id=id;
  if(text)el.textContent=text;
  parent.append(el);
  return el;
}

function sliceColumn(column,first,last){
  const runs=[];
  let start=0;
  for(const [length,value] of column){
    const end=start+length;
    const count=Math.min(last+1,end)-Math.max(first,start);
    if(count>0)runs.push([count,value]);
    if(end>last)break;
    start=end;
  }
  return runs;
}

// Build each RTL program from one contiguous window. The original row ids
// are retained as captureId while Trace's dense instruction references are remapped.
function sliceTrace(raw,w,peer){
  const [first,last]=raw.meta.windows[w];
  const within=k=>Number.isInteger(k)&&k>=first&&k<=last;
  const local=k=>within(k)?k-first:null;
  const offset=(record,keys)=>({...record,...Object.fromEntries(keys.map(key=>[key,local(record[key])]))});
  const stages=["fetch","data","head","dispatch","issue","complete","retire","killed"];
  const events=raw.events.filter(event=>within(event.cycle));
  const fetches=(raw.fetches??[]).filter(fetch=>within(fetch.cycle)||within(fetch.data));
  const occupancy=Object.fromEntries(Object.entries(raw.occupancy??{})
    .map(([path,rows])=>[path,rows.slice(first,last+1)]));
  const owners=new Map();
  const mark=(id,k)=>{
    if(Number.isInteger(id)&&within(k))owners.set(id,Math.min(owners.get(id)??k,k));
  };
  for(const event of events)mark(event.inst,event.cycle);
  for(const fetch of fetches){mark(fetch.inst,fetch.cycle);mark(fetch.inst,fetch.data);}
  for(const rows of Object.values(occupancy))
    rows.forEach((entries,k)=>entries?.forEach(entry=>mark(entry.inst,first+k)));
  for(const row of raw.instructions){
    for(const key of stages)mark(row.id,row[key]);
    for(const key of ["wb","redirect","fault"])mark(row.id,row[key]?.cycle);
  }
  const rows=raw.instructions.filter(row=>owners.has(row.id));
  const ids=new Map(rows.map((row,id)=>[row.id,id]));
  const reference=record=>ids.has(record.inst)?{...record,inst:ids.get(record.inst)}:record;
  const instructions=rows.map((row,id)=>{
    const result={...offset(row,stages),id,captureId:row.id,sampleStart:local(owners.get(row.id)),
      retired:within(row.complete)&&row.retired,stalls:(row.stalls??[]).filter(within).map(local)};
    for(const key of ["wb","redirect","fault"]){
      const event=row[key];
      if(event&&typeof event==="object")result[key]=within(event.cycle)?offset(event,["cycle"]):null;
    }
    if(result.complete==null&&result.head==null)result.fault=null;
    return result;
  });
  const absCycles=raw.meta.absCycles.slice(first,last+1);
  return {...raw, cycles:last-first+1, instructions,
    frames:raw.frames?.slice(first,last+1),
    events:events.map(event=>reference(offset(event,["cycle"]))),
    fetches:fetches.map(fetch=>reference(offset(fetch,["cycle","data","dropped"]))),
    occupancy:Object.fromEntries(Object.entries(occupancy).map(([path,rows])=>
      [path,rows.map(entries=>entries?.map(reference)??[])])),
    values:raw.values.map(column=>sliceColumn(column,first,last)),
    meta:{...raw.meta,absCycles,peer:peer.slice(first,last+1),window:w}};
}

const masterOf=entry=>{
  const master=entry.master??entry.detail?.master??/^M([01])\b/i.exec(entry.name)?.[1];
  return master===0||master==="0"||master==="M0"?"M0":
    master===1||master==="1"||master==="M1"?"M1":null;
};
const targets={plic:"PLIC",clint:"CLINT",apb:"APB Bridge",sdram:"SDRAM",sram:"SRAM","nor-xip":"NOR XIP",
  "boot-rom":"Boot ROM",uart:"UART","dma-control":"DMA"};
const targetOf=(entry,L)=>{
  const target=entry.target??entry.detail?.target??entry.name;
  return target==="unresolved"?L("目标未确认","Unresolved target"):targets[target]??target.toUpperCase();
};
const active=entry=>entry.request===true||entry.accepted===true||entry.wait===true||entry.completion===true;
const channelOf=entry=>entry.channel??entry.detail?.channel;
const axiPin=(entry,pin)=>entry.detail?.[channelOf(entry)?.toLowerCase()+pin];
const irqPins={timer:"MTIP",software:"MSIP",external:"MEIP"};
const direction=(channel,target,master="M0")=>["R","B"].includes(channel)?target+" → "+master:master+" → "+target;
const hex=(value,width=8)=>"0x"+value.toString(16).padStart(width,"0");

function cpuTransfers(sample){
  return (sample?.peripherals??[]).filter(entry=>{
    if(entry.detail?.bus!=="axi"||masterOf(entry)!=="M0"||!channelOf(entry))return false;
    const valid=axiPin(entry,"valid");
    return valid==null?active(entry):valid===1||valid===true;
  });
}

// Only the SRAM program captures these internal pins. Keep derived transaction
// context per sample, since compact peer records are shared by multiple cycles.
function datapathSamples(raw){
  const samples=[];
  for(const [first,last] of raw.meta.windows){
    const pins={}, reads=new Map();
    let write=null;
    for(let i=first;i<=last;i++){
      const frame=raw.frames[i],cycle=raw.meta.absCycles[i];
      Object.assign(pins,frame.delta);
      const transfers=cpuTransfers(raw.meta.peer?.[i]??frame.peer).map(item=>({...item}));
      const sample=samples[i]={transfers};
      if(pins["reset.rst"]!==0 || pins["reset.rst_core"]!==0){
        write=null;
        reads.clear();
        continue;
      }
      if(pins["sram.mem_2000"]===1)sample.pass=true;
      if(pins["icache.ibus_fire"]===1 && pins["icache.hit"]===1)sample.hit=pins["icache.ibus_addr"];
      if(pins["dcache.u_start"]===1 && pins["dcache.cacheable"]===0 && pins["core.dbus_valid"]===1)
        sample.uncached=pins["core.dbus_addr"];

      // The crossbar has one outstanding write. AW can coincide with WVALID
      // before the grant exists. Only later W/B use that latched AW address.
      if(pins["xbar.wr_busy"]!==1 || pins["xbar.wr_g"]!==0 || pins["xbar.wr_t"]!==2)write=null;
      const sram=channel=>transfers.find(item=>channelOf(item)===channel && item.detail.targetIndex===2);
      const w=sram("W"), b=sram("B"), aw=sram("AW");
      if(write && w){
        w.origin=write;
        if(w.accepted && pins["xbar.w_fire"]===1 && w.detail.wlast===1){
          const offset=write.address & 0x3fff, high=(offset>>2)&1;
          const lanes=w.detail.wstrb<<(high*4);
          const stored=pins["sram.w_fire"]===1 && pins["sram.a_en"]===1 && pins["sram.a_we"]===1 &&
            pins["sram.w_addr"]===offset && pins["sram.a_idx"]===(offset>>3) &&
            lanes!==0 && pins["sram.a_ws"]===lanes &&
            pins[high?"sram.a_wd_hi":"sram.a_wd"]===w.detail.wdata;
          if(stored){
            sample.write={lanes,index:pins["sram.a_idx"]};
            sample.memory=pins["sram.mem_"+(offset&0x3ffc).toString(16)];
          }
          write={...write,dataCycle:cycle,stored};
        }
      }
      if(write?.dataCycle!=null && b && b.detail.bid===write.id){
        b.origin=write;
        if(write.stored)sample.memory=pins["sram.mem_"+(write.address&0x3ffc).toString(16)];
        if(b.accepted)write=null;
      }
      if(aw?.accepted && pins["xbar.aw_fire"]===1 && pins["xbar.w_g"]===0 && pins["xbar.w_t"]===2 &&
          aw.detail.awlen===0 && Number.isInteger(aw.detail.awaddr))
        write={channel:"AW",cycle,address:aw.detail.awaddr,id:aw.detail.awid};
      const address=aw?.detail.awaddr??w?.origin?.address??b?.origin?.address;
      if(Number.isInteger(address) && pins["core.dbus_valid"]===1 && pins["core.dbus_write"]===1 &&
          pins["core.dbus_addr"]===address && pins["dcache.cacheable"]===0)
        sample.store=frame.instructions.find(inst=>inst.unit==="lsu" && Number.isInteger(inst.issue) &&
          inst.issue<cycle && (inst.stage==="ex" || inst.stage==="retire"))?.asm;

      // R has data and an ID, no address. Retain the originating AR for the
      // whole burst, even while an unrelated data request is waiting on AR.
      const ar=sram("AR"), r=sram("R");
      if(r && pins["xbar.r_sel0"]===2){
        r.origin=reads.get(r.detail.rid);
        if(r.accepted && r.detail.rlast===1)reads.delete(r.detail.rid);
      }
      if(ar?.accepted && pins["xbar.ar_fire"]===1 && pins["xbar.ar_g"]===0 && pins["xbar.ar_t"]===2)
        reads.set(ar.detail.arid,{channel:"AR",cycle,address:ar.detail.araddr});
    }
  }
  return samples;
}

function cacheFact(sample,L){
  const facts=[];
  if(Number.isInteger(sample?.hit))facts.push(L("I-Cache 命中","I-Cache hit")+" · "+hex(sample.hit));
  if(Number.isInteger(sample?.uncached))facts.push(L("D-Cache 非缓存访问","D-Cache uncached access")+" · "+hex(sample.uncached));
  return facts.join(" / ");
}

function readPath(entry,trace,k,L){
  const channel=channelOf(entry);
  if(channel!=="AR" && channel!=="R")return "";
  const field=channel==="AR"?"araddr":"rdata";
  const id=channel==="AR"?entry.detail.arid:entry.detail.rid;
  const side=id===1?"i":id===0?"d":null;
  if(!side)return "";
  const path="top.g_"+side+"cache.u_"+side+"cache.axi_";
  if(trace.bit(path+channel.toLowerCase()+"valid",k) && trace.int(path+field,k)===entry.detail[field] &&
      (!entry.accepted || trace.bit(path+channel.toLowerCase()+"ready",k)))
    return side==="i"?L("取指","Fetch"):L("数据读","Load");
  return "";
}

function datapathBadge(sample,trace,k,L){
  const lines=sample.store?[sample.store]:[];
  for(const item of sample.transfers){
    const channel=channelOf(item), pins=item.detail;
    const route=item.name==="unresolved"?"":direction(channel,targetOf(item,L));
    const state=item.accepted?"✓":L("等待","Wait");
    lines.push([channel,route,state].filter(Boolean).join(" "));
    const address=channel==="AW"?pins.awaddr:channel==="AR"?pins.araddr:item.origin?.address;
    const path=readPath(item,trace,k,L);
    if(channel==="R"){
      lines.push([path,"RDATA",hex(pins.rdata)].filter(Boolean).join(" "));
    }else if(Number.isInteger(address)){
      lines.push([path,item.origin?"AW T"+item.origin.cycle:null,hex(address)].filter(Boolean).join(" "));
    }
    if(channel==="W" && sample.write)lines.push("WDATA "+hex(pins.wdata),"WSTRB "+hex(pins.wstrb,1));
    if(channel==="B")lines.push("BRESP="+pins.bresp);
  }
  if(!lines.length){
    if(Number.isInteger(sample.hit))lines.push(L("I-Cache 命中","I-Cache hit"),hex(sample.hit));
    if(Number.isInteger(sample.uncached))lines.push(L("D-Cache 非缓存","D-Cache uncached"));
    lines.push(L("M0 · 无 AXI 活动","M0 · No AXI activity"));
  }
  return lines;
}

// The CPU's DBus request can outlive both the AXI address and data beats.
// Only an accepted channel identifies an active end-to-end write path here.
function storePath(sample,L){
  if(!sample?.store)return "";
  const transfer=sample.transfers.find(item=>item.accepted && item.detail.targetIndex===2 &&
    (channelOf(item)==="AW" || item.origin?.channel==="AW"));
  if(!transfer)return "";
  const channel=channelOf(transfer);
  const path=channel==="B"?"16 KiB SRAM → AXI4 Xbar → Core (M0)":"Core (M0) → AXI4 Xbar → 16 KiB SRAM";
  return channel+" · "+path+" · "+L("非缓存","Uncached");
}

function transferFact(entry,L,moduleSummary=false){
  const channel=channelOf(entry),target=targetOf(entry,L),pins=entry.detail??{};
  const ready=axiPin(entry,"ready");
  const accepted=ready==null?entry.accepted===true:ready===1||ready===true;
  const waiting=ready==null?entry.wait===true:ready===0||ready===false;
  const state=accepted?L(moduleSummary?"已握手":"握手","Handshake"):waiting?L("等待","Wait"):L("请求","Request");
  const address=["AR","AW"].includes(channel)?pins[channel.toLowerCase()+"addr"]:entry.origin?.address;
  const data=channel==="R"?pins.rdata:channel==="W"?pins.wdata:undefined;
  const route=moduleSummary?["M0 "+channel+" "+state]:["M0",channel,target,state];
  if(entry.name!=="unresolved")route.push(direction(channel,target,moduleSummary?"CPU":"M0"));
  return [...route,
    entry.origin?entry.origin.channel+" T"+entry.origin.cycle:null,
    Number.isInteger(address)?hex(address):null,
    Number.isInteger(data)?channel+"DATA="+hex(data):null,
    channel==="W"&&Number.isInteger(pins.wstrb)?"WSTRB="+hex(pins.wstrb,1):null,
    channel==="W"&&pins.wlast===1?(accepted?L("末次写数据","Last write beat"):"WLAST=1"):null,
    channel==="B"?L("写响应","Write response"):null,
    channel==="B"&&Number.isInteger(pins.bresp)?"BRESP="+pins.bresp:null].filter(Boolean).join(" · ");
}

function capturedPin(frames,k,name){
  for(let i=k;i>=0;i--){
    const value=frames[i]?.delta?.[name];
    if(value!==undefined)return value;
  }
}

function apbDisplay(entry,confirmed,frames,k,L){
  const pins=entry.detail;
  const target=pins.target??(entry.name==="uart"?"UART16550":targetOf(entry,L));
  const route="APB → "+target;
  const phase=pins.phase??(!pins.access?"setup":entry.accepted?"access":"wait");
  const state=phase==="setup"?L("建立","Setup"):phase==="wait"?L("等待","Wait"):L("握手","Handshake");
  const thr=pins.write&&entry.accepted&&entry.name==="uart"&&capturedPin(frames,k,"uart.thr_wr")===1;
  const operation=pins.write?
    (entry.accepted?L("写入","Write"):L("写数据","Write data"))+" "+
      hex(thr?capturedPin(frames,k,"uart.wbyte")??(pins.wdata&0xff):pins.wdata,thr?2:8):
    entry.accepted?L("读取","Read")+" "+hex(pins.rdata):L("读","Read");
  const origin=confirmed?L("来源 M0","Source M0"):L("来源未确认","Source unconfirmed");
  return {
    route, operation, phase, state, origin,
    pins:[thr?"THR":null,"PADDR="+hex(pins.addr,3),
      "PSEL["+pins.slot+"]=1","PENABLE="+Number(pins.access),"PREADY="+Number(pins.ready),
      pins.write?"PSTRB="+pins.wstrb:null].filter(Boolean).join(" · ")
  };
}

export async function openDrilldown(url,read,L,apb=import("./soc-core-apb.js?v=drill15-1")){
  const scene=url.searchParams.get("socScene");
  const {decodeCompanion,coreApbPeers}=await apb;
  const raw=decodeCompanion(await read("data/proto-soc/core-traces/"+scene+".json"));
  const {meta}=raw, abs=meta?.absCycles, windows=meta?.windows;
  let next=0;
  if(raw.schema!=="proto-soc-core/v1" || meta?.socScene!==scene || !Array.isArray(abs) ||
    abs.length!==raw.cycles || !Array.isArray(windows) || !windows.length ||
    !windows.every(([a,b,first,last],w)=>{
      if(a!==next||!Number.isSafeInteger(b)||b<a||b>=abs.length||
        !Number.isSafeInteger(first)||first<0||abs[a]!==first||abs[b]!==last||
        (w>0&&first<=abs[a-1]))return false;
      for(let k=a;k<=b;k++)if(abs[k]!==first+k-a)return false;
      next=b+1;
      return true;
    }) || next!==abs.length)
    throw Error(L("SoC 核内轨迹或窗口无效","Invalid SoC core trace or capture windows"));
  const datapath=scene==="core-datapath"?datapathSamples(raw):null;
  const apbPeers=coreApbPeers(raw);
  const peer=meta.peer??raw.frames?.map(frame=>frame.peer)??[];
  const bookmarks=(meta.bookmarks??[]).filter(mark=>abs.includes(mark.cycle));
  const input=url.searchParams.get("t");
  const requested=/^\d+$/.test(input)&&Number.isSafeInteger(Number(input))?Number(input):null;
  const start=scene==="core-datapath"?abs[0]:bookmarks[0]?.cycle??abs[0];
  let cycle=requested===null?start:abs.reduce((nearest,t)=>
    Math.abs(t-requested)<Math.abs(nearest-requested)?t:nearest);
  const containing=t=>windows.findIndex(([, ,a,b])=>t>=a&&t<=b);
  let w=containing(cycle);
  const descriptor={id:source,label:"SoC · "+scene,data:sliceTrace(raw,w,peer)};

  const hash=new URLSearchParams(url.hash.slice(1));
  const local=String(cycle-windows[w][2]);
  if(hash.get("t")!==source||hash.get("c")!==local||requested!==cycle||hash.has("lib"))
    for(const key of ["r","rc","rs","a","lib","op","pv","file","sig","tr"])hash.delete(key);
  if(hash.has("a") && hash.get("a").split(":")[1]!==local)hash.delete("a");
  hash.set("t",source);
  hash.set("c",local);
  url.searchParams.delete("socTrace");
  url.searchParams.set("t",cycle);
  url.hash=hash;
  history.replaceState(null,"",url);

  function configure(architecture){
    architecture.traces.unshift(descriptor);
    architecture.initialCycles[source]=cycle-windows[w][2];
    architecture.socAxiSummary=(program,k)=>{
      const meta=program.trace.meta;
      if(meta.socScene!==scene)return;
      const sample=meta.peer?.[k];
      const bus=datapath?.[windows[meta.window][0]+k];
      const transfers=bus?.transfers??cpuTransfers(sample);
      if(bus){
        const facts=transfers.map(item=>[readPath(item,program.trace,k,L),transferFact(item,L,true)].filter(Boolean).join(" · "));
        return [cacheFact(bus,L),facts.join(" / ")||L("M0 · 本拍无 AXI 活动","M0 · No AXI activity this cycle")].filter(Boolean).join(" · ");
      }
      if(!transfers.length)return sample?L("M0 · 本拍无 AXI 活动","M0 · No AXI activity this cycle"):
        L("SoC · 未采样","SoC · No sample");
      return transfers.map(item=>transferFact(item,L,true)).join(" / ")+" · "+
        L("该总线活动未绑定单条指令","Bus activity is not tied to an individual instruction");
    };
  }

  function mount(session,topLink){
    const {app,player,architecture,graph}=session;
    app.id="app";
    topLink.id="socCoreTopReturn";
    const nav=app.querySelector(".mc-canvas-nav");
    const crumb=append(nav,"div","socCoreTrail");
    const title=append(crumb,"span","socCoreBreadcrumb");
    const actions=append(crumb,"div","socCoreTrailActions");
    const back=append(actions,"a","socCoreReturn");
    const inspectAxi=append(actions,"button","socCoreInspectAxi");
    inspectAxi.type="button";
    const keepSpace=event=>{if(event.key===" ")event.stopPropagation();};
    inspectAxi.addEventListener("keydown",keepSpace);
    inspectAxi.onclick=()=>{
      if(!graph.nodeEls.has(axiNode))return;
      if($("inspectorPanel").classList.contains("is-collapsed"))$("inspectorRail").click();
      graph.select("node",axiNode);
      if(datapath)graph.focusModule(axiNode,1.15);
    };
    const picker=append(app.querySelector(".si-cycle-band"),"details","socCoreEvents");
    picker.className="app-menu";
    app.querySelector(".si-cycle-band > strong").after(picker);
    const label=append(picker,"summary","socCoreWindow");
    const list=append(picker,"div","socCoreEventCards");
    list.className="popover";
    const range=append(app.querySelector(".timeline-tools"),"span","socCoreTimelineRange");
    const panel=append($("inspectorPanel"),"section","socCorePeer");
    panel.setAttribute("aria-labelledby","socCorePeerTitle");
    $("inspector").before(panel);
    const heading=append(panel,"h3","socCorePeerTitle");
    const detail=append(panel,"div","socCorePeerSummary");
    const controls=append(panel,"div","socCorePeerNav");
    const prev=append(controls,"button","socCorePrev"),next=append(controls,"button","socCoreNext");
    for(const [button,delta] of [[prev,-1],[next,1]]){
      button.type="button";
      button.addEventListener("keydown",keepSpace);
      button.onclick=()=>jump(cycle+delta,button);
    }
    const float=append(controls,"a","socCoreInspectorReturn");
    function pause(){
      player.stop();
      player.replay.pause();
    }
    for(const link of [topLink,back,float])link.addEventListener("pointerdown",pause);
    window.addEventListener("pagehide",pause);
    const oldCycle=player.onCycle;
    let cardKey,badge,badgeNode;

    function returnURL(){
      return "soc.html?"+new URLSearchParams({mode:"replay",scene,t:cycle,lang:L("zh","en"),
        theme:document.documentElement.dataset.theme});
    }

    function jump(t,focus=label){
      detail.scrollTop=0;
      picker.open=false;
      focus.focus({preventScroll:true});
      player.stop();
      if(player.replay.isOpen())player.replay.close();
      const dest=containing(t);
      if(player.source===source&&player.program.trace.meta.window===dest){
        player.seek(t-windows[dest][2]);
      }else{
        descriptor.data=sliceTrace(raw,dest,peer);
        architecture.initialCycles[source]=t-windows[dest][2];
        void player.load(source);
      }
    }

    function cards(){
      const key=L("zh","en")+w;
      if(cardKey===key)return;
      cardKey=key;
      list.replaceChildren();
      const button=(parent,text,t,id)=>{
        const control=append(parent,"button",null,text);
        control.type="button";
        control.className="menu-action";
        control.dataset.absCycle=t;
        if(id!=null)control.dataset.window=id+1;
        control.onclick=()=>jump(t);
        return control;
      };
      for(const [i,[,,a,b]] of windows.entries()){
        if(i&&a>windows[i-1][3]+1)append(list,"small",null,"∥ "+L("未采样","Capture gap")+
          " · T"+(windows[i-1][3]+1)+"–T"+(a-1));
        const card=button(list,L("窗口 ","Window ")+(i+1)+" · T"+a+"–T"+b,a,i);
        card.setAttribute("aria-current",i===w?"true":"false");
      }
      for(const [i,{cycle:t,labelZh,labelEn}] of bookmarks.entries()){
        const mark=button(list,"T"+t+" · "+L(labelZh,labelEn),t);
        if(datapath)mark.dataset.bookmark=["fetch","word","loop","narrow","csr","pass"][i];
      }
    }

    function earlier(t,text,parent=detail){
      const control=append(parent,"button",null,L("同窗较早采样","Earlier in this window")+" · T"+t+" · "+text);
      control.type="button";
      control.addEventListener("keydown",keepSpace);
      control.dataset.absCycle=t;
      control.onclick=()=>jump(t,inspectAxi.hidden?back:inspectAxi);
    }

    function showBadge(href,parts){
      const entry=graph.nodeEls.get(axiNode);
      if(entry?.g!==badgeNode){
        badgeNode=entry?.g;
        badge=null;
      }
      if(!badge&&entry&&parts.length){
        badge=document.createElementNS(svg,"a");
        badge.id="socCoreAxiBadge";
        badge.setAttribute("tabindex","0");
        badge.addEventListener("pointerdown",pause);
        for(const type of ["click","keydown","pointerdown"])badge.addEventListener(type,e=>e.stopPropagation());
        const box=document.createElementNS(svg,"rect");
        box.setAttribute("width",entry.node.w+(datapath?32:0));
        box.setAttribute("rx","4");
        const caption=document.createElementNS(svg,"text");
        badge.append(box,caption);entry.g.append(badge);
      }
      if(!badge)return;
      badge.setAttribute("display",parts.length?"inline":"none");
      if(!parts.length)return;
      badge.setAttribute("href",href);
      const text=parts.join(" · ");
      badge.setAttribute("aria-label",text+" · "+L("返回本拍 SoC","Return to this SoC cycle"));
      const caption=badge.lastElementChild;
      caption.replaceChildren();
      if(datapath){
        const height=parts.length*20+8;
        parts.forEach((part,i)=>{
          const line=document.createElementNS(svg,"tspan");
          line.setAttribute("x","9");
          line.setAttribute("y",19+i*20);
          line.textContent=part;
          caption.append(line);
          if(line.getComputedTextLength()>entry.node.w+14){
            line.setAttribute("textLength",entry.node.w+14);
            line.setAttribute("lengthAdjust","spacingAndGlyphs");
          }
        });
        badge.firstElementChild.setAttribute("height",height);
        badge.setAttribute("transform","translate(-32 "+(-height-4)+")");
        return;
      }
      let line, row=0;
      for(const word of text.split(" ")){
        const previous=line?.textContent;
        if(line){
          line.textContent=previous+" "+word;
          if(line.getComputedTextLength()<=entry.node.w-16)continue;
          line.textContent=previous.endsWith(" ·")?previous.slice(0,-2):previous;
          if(word==="·")continue;
        }
        line=document.createElementNS(svg,"tspan");
        line.setAttribute("x","8");
        line.setAttribute("y",14+16*row++);
        line.textContent=word;
        caption.append(line);
      }
      const height=4+16*row;
      badge.firstElementChild.setAttribute("height",height);
      badge.setAttribute("transform","translate(0 "+(-height-2)+")");
    }

    function refresh(){
      const sample=player.program?.trace.meta,active=player.source===source&&sample?.socScene===scene;
      if(active){
        cycle=sample.absCycles[player.k];
        w=sample.window;
        architecture.initialCycles[source]=player.k;
      }
      crumb.hidden=picker.hidden=range.hidden=panel.hidden=!active;
      if(!active){
        if(!app.dataset.socScene)return;
        delete app.dataset.socScene;
        delete app.dataset.socCycle;
        delete app.dataset.socWindow;
        app.removeAttribute("data-soc-m0-idle");
        picker.open=false;
        delete topLink.dataset.socScene;
        delete topLink.dataset.socCycle;
        topLink.removeAttribute("id");
        topLink.href="soc.html?"+new URLSearchParams({lang:L("zh","en"),theme:document.documentElement.dataset.theme});
        badge?.remove();
        badge=null;
        for(const element of [crumb,picker,range,panel])element.remove();
        $("prevBtn").disabled=$("nextBtn").disabled=false;
        $("cycleSlider").removeAttribute("aria-valuetext");
        $("cycleLabel").removeAttribute("title");
        player.onCycle=oldCycle;
        architecture.decorateNode=decorate;
        delete architecture.socAxiSummary;
        window.removeEventListener("workbench-language",refresh);
        topLink.removeEventListener("pointerdown",pause);
        window.removeEventListener("pagehide",pause);
        $("themeBtn").removeEventListener("click",refresh);
        window.removeEventListener("pageshow",refresh);
        return;
      }
      const href=returnURL();
      topLink.href=href;
      topLink.dataset.socScene=scene;
      topLink.dataset.socCycle=cycle;
      app.dataset.socScene=scene;
      app.dataset.socCycle=cycle;
      app.dataset.socWindow=w+1;
      const [first,,a,b]=windows[w],bounds="T"+a+"–T"+b;
      const win=L("窗口 ","Win ")+(w+1)+"/"+windows.length;
      const timing="T"+cycle+" · "+win;
      const gap=windows.length>1?" · "+L("∥ 窗口间未采样","∥ Unsampled between windows"):"";
      label.textContent=(datapath?L("书签","Bookmarks"):win)+" ▾";
      label.title=bounds+gap;
      range.textContent=win+" · "+bounds+gap;
      $("cycleSlider").setAttribute("aria-valuetext",timing+" · "+bounds);
      $("cycleLabel").textContent=timing;
      $("cycleLabel").title=bounds+gap;
      $("canvasCycle").textContent=timing;
      prev.disabled=$("prevBtn").disabled=cycle===a;
      next.disabled=$("nextBtn").disabled=cycle===b;
      prev.textContent=L("‹ 上一拍","‹ Previous");
      next.textContent=L("下一拍 ›","Next ›");
      title.textContent=title.title="Proto-SoC · "+(architecture.sceneLabel?.(scene)??scene)+" › "+
        L("Proto-Core 核内流水线","Proto-Core pipeline")+" · T"+cycle;
      back.href=float.href=href;
      back.textContent=L("↗ 返回本拍 SoC","↗ Return to SoC cycle");
      inspectAxi.textContent=L("检视 External AXI","Inspect External AXI");
      inspectAxi.hidden=!graph.nodeEls.has(axiNode);
      float.textContent=back.textContent;
      heading.textContent=L("SoC 沿前采样","SoC pre-edge sample")+" · T"+cycle;
      cards();
      const trace=player.program.trace,k=player.k;
      const coreSample=trace.json.frames?.[k];
      const bus=datapath?.[first+k],observed=sample.peer[k];
      const m0=bus?.transfers??cpuTransfers(observed),irqs=observed?.interrupts??[];
      app.toggleAttribute("data-soc-m0-idle",Boolean(observed&&!m0.length));
      for(const {e,g} of graph.linkEls.values()){
        if(e.from===axiNode||e.to===axiNode)g.classList.add("soc-core-axi-edge");
      }
      const confirmedApb=apbPeers[first+k];
      const currentApb=confirmedApb??observed?.peripherals?.find(entry=>entry.detail?.bus==="apb");
      const apb=currentApb&&apbDisplay(currentApb,confirmedApb,trace.json.frames,k,L);
      const channels=m0.map(entry=>{
        const channel=channelOf(entry);
        return channel+" "+direction(channel,targetOf(entry,L));
      });
      const irq=irqs.filter(item=>item.delivered&&irqPins[item.source]).map(item=>irqPins[item.source]);
      const badgeParts=bus?datapathBadge(bus,trace,k,L):[apb?.route,apb?.operation,apb?.state,apb&&!confirmedApb?apb.origin:null,
        channels.join(" / ")||(!apb&&L("M0 · 无 AXI 活动","M0 · No AXI activity")),
        irq.length?"IRQ "+irq.join(" / "):null].filter(Boolean);
      showBadge(href,badgeParts);
      detail.replaceChildren();
      const route=storePath(bus,L);
      if(route)append(detail,"p","socCoreRoute",route);
      const cache=cacheFact(bus,L);
      if(cache)append(detail,"p","socCoreCache",cache);
      if(bus){
        const evidence=app.querySelector(".si-evidence");
        const summary=m0.length?badgeParts.join(" · "):
          cache?cache+" · "+L("M0 无 AXI 活动","M0 AXI idle"):null;
        const status=[summary,bus.write?L("SRAM 上升沿写入","SRAM write on rising edge"):null,
          bus.pass?"PASS · SRAM[0x0f002000] = 1":null].filter(Boolean).join(" · ");
        if(status){
          evidence.textContent=status+" · "+player.program.transitionReason(k,true);
          evidence.title=status+" · "+player.program.transitionReason(k);
        }
      }
      if(apb){
        const apbDetail=append(detail,"div","socCoreApb");
        apbDetail.dataset.phase=apb.phase;
        apbDetail.dataset.origin=confirmedApb?"M0":"unconfirmed";
        append(apbDetail,"p","socCoreApbActivity",[apb.route,apb.operation,apb.state,apb.origin].join(" · "));
        append(apbDetail,"p",null,apb.pins);
        if(!m0.some(item=>item.accepted===true))
          append(apbDetail,"p",null,L("M0 · 本拍无新 AXI 握手","M0 · No new AXI handshake at this cycle"));
        if(confirmedApb){
          const {sourceAbsCycle,writeDataAbsCycle,write}=confirmedApb.detail;
          for(const [t,channel] of [[sourceAbsCycle,write?"AW":"AR"],[writeDataAbsCycle,"W"]]){
            if(t==null)continue;
            const origin=cpuTransfers(sample.peer[t-a]).find(item=>channelOf(item)===channel&&
              item.accepted===true&&item.detail.targetIndex===3);
            if(origin)earlier(t,transferFact(origin,L),apbDetail);
          }
        }
      }
      const stages={issue:L("派发","Issue"),ex:L("执行","EX"),retire:L("提交","Retire")};
      for(const inst of coreSample?.instructions??[]){
        const fact=stages[inst.stage]+" · "+inst.unit.toUpperCase()+" · "+inst.asm;
        const carry=Number.isInteger(inst.issue)&&inst.issue<a;
        const clean=inst.stage==="retire"&&inst.unit==="lsu"&&trace.value(core+"dbus_cbo",k)==="2"&&
          trace.bit(core+"dbus_ready",k)&&trace.bit(core+"lsu_store_retire",k);
        append(detail,"p",null,fact+(clean?" · "+L("清理完成","Clean complete"):"")+(carry?
          " · "+L("窗前派发证据 ","Issue before this window ")+"T"+inst.issue:""));
      }
      const trap=trace.eventsAt(k).find(event=>event.kind==="trap");
      const redirect=trace.eventsAt(k).find(event=>event.kind==="redirect"&&event.source==="csr");
      if(trap){
        const saved=trace.value(core+"u_csr.mcause_r",k);
        append(detail,"p",null,"Fault Ctrl · TRAP · mcause=0x"+trap.mcause+" · mepc=0x"+trap.mepc+
          (redirect?" · "+L("CSR 重定向请求","CSR redirect request")+" → 0x"+redirect.pc:"")+
          (saved!=null?" · mcause_r=0x"+saved:""));
      }
      if(!m0.length)append(detail,"p",null,bus?L("M0 · 本拍无 AXI 活动","M0 · No AXI activity this cycle"):
        observed?L("M0 · 本拍无通道记录","M0 · No channel record at this cycle"):L("SoC · 未采样","SoC · No sample"));
      const claim=irqs.find(item=>item.detail?.id&&item.detail.claimFire);
      for(const item of m0){
        const claimRead=claim&&channelOf(item)==="R"&&targetOf(item,L)==="PLIC"&&
          item.accepted===true&&item.detail?.rdata===claim.detail.id;
        const path=bus?readPath(item,trace,k,L):"";
        const handshake=bus?" · "+channelOf(item)+"VALID=1 · "+channelOf(item)+"READY="+axiPin(item,"ready"):"";
        const line=append(detail,"p",null,transferFact(item,L)+handshake+(path?" · "+path:"")+(claimRead?
          " · CLAIM "+claim.detail.id+" · claimFire=1":""));
        line.dataset.channel=channelOf(item);
        line.dataset.accepted=String(item.accepted);
      }
      if(bus){
        const write=m0.find(item=>item.origin?.channel==="AW");
        if(bus.write)append(detail,"p","socCoreSram",L("16 KiB SRAM · 上升沿写入","16 KiB SRAM · Write on rising edge")+
          " · a_en=1 · a_we=1 · a_idx="+hex(bus.write.index,3)+" · a_ws="+hex(bus.write.lanes,2));
        if(Number.isInteger(bus.memory))append(detail,"p","socCoreMemory",L("沿前","Pre-edge")+
          " · SRAM["+hex(write.origin.address)+"] = "+hex(bus.memory));
        if(bus.pass)append(detail,"p","socCorePass","PASS · SRAM[0x0f002000] = 1");
        if(write){
          const {cycle:aw,address,dataCycle}=write.origin;
          earlier(aw,"M0 · AW → SRAM · "+hex(address));
          if(dataCycle!=null)earlier(dataCycle,"M0 · W → SRAM · "+hex(address));
        }
      }
      for(const item of irqs.filter(i=>i.pending||i.claimed||i.delivered||i.detail?.claimFire||i.detail?.level)){
        const states=["pending","enabled","claimed"].filter(key=>typeof item[key]==="boolean")
          .map(key=>key+"="+Number(item[key]));
        const pin=irqPins[item.source];
        append(detail,"p",null,["IRQ",pin??item.source,...states,
          pin&&item.delivered?L("核端有效","Core input asserted"):null].filter(Boolean).join(" · "));
      }
      const claimed=claim&&sample.peer[k+1]?.interrupts?.find(i=>i.claimed&&i.source===claim.source);
      if(claimed)append(detail,"p",null,L("下一实采拍","Next captured cycle")+" · T"+sample.absCycles[k+1]+
        " · IRQ "+claimed.source.toUpperCase()+" · claimed=1"+
        (trace.bit(core+"lsu_wb_valid",k+1)?" · "+L("LSU 写回","LSU writeback"):"")+
        (claimed.pending===false?" · pending=0":""));
      const priorAddress=claim&&cpuTransfers(sample.peer[k-1]).find(item=>
        channelOf(item)==="AR"&&item.accepted===true&&targetOf(item,L)==="PLIC");
      if(priorAddress)earlier(sample.absCycles[k-1],transferFact(priorAddress,L));
      if(!bus&&!m0.length&&observed&&!apb){
        let shown=0;
        for(let k=player.k-1;k>=Math.max(0,player.k-8);k--){
          const prior=cpuTransfers(sample.peer[k]).find(item=>channelOf(item)&&item.accepted===true);
          if(!prior)continue;
          earlier(sample.absCycles[k],["M0",channelOf(prior),targetOf(prior,L),L("握手","Handshake"),
            channelOf(prior)==="B"?L("写响应","Write response"):
              prior.detail?.wlast===1?L("末次写数据","Last write beat"):null].filter(Boolean).join(" · "));
          if(++shown===2)break;
        }
      }
      syncQuery();
    }

    function syncQuery(){
      const current=new URL(location.href);
      current.searchParams.set("socScene",scene);
      current.searchParams.set("t",cycle);
      current.searchParams.set("lang",L("zh","en"));
      current.searchParams.set("theme",document.documentElement.dataset.theme);
      if(current.href!==location.href)history.replaceState(null,"",current);
    }

    player.onCycle=(frame,k)=>{oldCycle(frame,k);refresh();};
    const decorate=architecture.decorateNode;
    architecture.decorateNode=(entry,g)=>{decorate(entry,g);if(g.nodeEls.size===1)queueMicrotask(refresh);};
    window.addEventListener("workbench-language",refresh);
    $("themeBtn").addEventListener("click",refresh);
    window.addEventListener("pageshow",refresh);
    refresh();
    if(player.source===source&&!graph.selected&&!session.timing?.active){
      const {trace}=player.program,k=player.k,observed=trace.meta.peer[k];
      const fault=trace.eventsAt(k).some(event=>event.kind==="trap");
      const lsu=observed?.interrupts?.some(item=>item.detail?.claimFire)||
        (trace.value(core+"dbus_cbo",k)==="2"&&trace.bit(core+"lsu_store_retire",k));
      const node=fault?core+"u_fault_ctrl":lsu?core+"u_lsu":null;
      if(node&&graph.nodeEls.has(node))graph.select("node",node);
    }
  }
  return {configure,mount};
}
