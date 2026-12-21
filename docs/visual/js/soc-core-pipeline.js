import {textWidth} from "./svg-metrics.js?v=svg-perf-1";
import {programBase,isProgramScene,busFault,accessFault,responses,tcmSample,tcmAction,serialSample,i2cPhase} from "./soc-single-programs.js?v=wide-programs-1";

const source="soc";
const $=id=>document.getElementById(id);
const svg="http://www.w3.org/2000/svg";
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

// Native wide traces already contain a continuous program. Enrich the
// companion panel with the matching absolute SoC samples.
async function wideCompanion(raw,soc){
  const {meta,cycles}=raw;
  if(!soc?.meta?.downsizerActive||soc.id!==meta.socScene||soc.meta.coreArch!==meta.coreArch||
    soc.meta.coreAxiDw!==meta.coreAxiDw||soc.cycles!==cycles||soc.frames.length!==cycles||
    !soc.frames.every((frame,i)=>frame.t===meta.absCycles[i]))throw Error("Wide SoC capture mismatch");
  const {decodeFrames,transfers,downsizerMode,sources}=await import("./soc-transactions.js?v=wide-programs-1");
  const {wideBookmarks}=await import("./soc-replay-guide.js?v=wide-programs-1");
  const samples=decodeFrames(soc);
  const peer=samples.map(({s,ds})=>{
    const peripherals=transfers(s).map(({m,ch,id,target,fire})=>{
      const key="m"+m+".",prefix=ch.toLowerCase();
      const detail={bus:"axi",targetIndex:target,master:"M"+m,channel:ch};
      for(const suffix of ["valid","ready","addr","data","strb","resp","id","len","size","last"]){
        const pin=prefix+suffix;
        if(s[key+pin]!=null)detail[pin]=s[key+pin];
      }
      const req=m===0&&["R","W","B"].includes(ch)&&ds.requests.find(r=>r.ch===(ch==="R"?"AR":"AW"));
      const origin=req?{channel:req.ch,address:req.address,cycle:req.t}:null;
      const name=id==="bridge"?"apb":id??(target===8?"unmapped":"unresolved");
      return {name,master:m,channel:ch,accepted:fire,wait:!fire,detail,origin};
    });
    const interrupts=[{source:"external",delivered:!!s["core.irq_external"]}];
    for(const [i,source] of sources.entries()){
      const mask=1<<i;
      interrupts.push({source,pending:!!(s["plic.pending"]&mask),enabled:!!(s["plic.enable"]&mask),
        claimed:!!(s["plic.claimed"]&mask),detail:{id:i+1,level:s["plic."+source+"_irq"],
          claimFire:!!s["plic.claim_fire"]&&s["plic.best_id"]===i+1}});
    }
    return {peripherals,ds,interrupts};
  });
  const windows=[[0,cycles-1,meta.absCycles[0],meta.absCycles.at(-1)]];
  const bookmarks=isProgramScene(soc.id)?(soc.eventBookmarks??soc.bookmarks)
    .map(([cycle,labelZh,labelEn])=>({cycle,labelZh,labelEn})):wideBookmarks(samples);
  const data={...raw,frames:soc.frames,meta:{...meta,peer,bookmarks,window:0,windows}};
  return {data,downsizerMode,samples};
}

// Slice only discontinuous captures with local instruction references.
function sliceTrace(raw,w,peer){
  const [first,last]=raw.meta.windows[w];
  const within=k=>Number.isInteger(k)&&k>=first&&k<=last;
  const local=k=>within(k)?k-first:null;
  const offset=(record,keys)=>({...record,...Object.fromEntries(keys.map(key=>[key,local(record[key])]))});
  const stages=["fetch","data","head","dispatch","issue","complete","retire","killed"];
  const events=raw.events.filter(event=>within(event.cycle));
  const fetches=(raw.fetches??[]).filter(fetch=>within(fetch.cycle)||within(fetch.data));
  const occupancy=Array.isArray(raw.occupancy)?raw.occupancy.slice(first,last+1):Object.fromEntries(Object.entries(raw.occupancy??{})
    .map(([path,rows])=>[path,rows.slice(first,last+1)]));
  const owners=new Map();
  const mark=(id,k)=>{
    if(Number.isInteger(id)&&within(k))owners.set(id,Math.min(owners.get(id)??k,k));
  };
  for(const event of events)mark(event.inst,event.cycle);
  for(const fetch of fetches){mark(fetch.inst,fetch.cycle);mark(fetch.inst,fetch.data);}
  if(!Array.isArray(occupancy))for(const rows of Object.values(occupancy))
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
    occupancy:Array.isArray(occupancy)?occupancy:Object.fromEntries(Object.entries(occupancy).map(([path,rows])=>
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
  tcm:"TCM Slave","boot-rom":"Boot ROM",uart:"UART","dma-control":"DMA"};
const targetOf=(entry,L)=>{
  const target=entry.target??entry.detail?.target??entry.name;
  if(target==="unmapped")return "Xbar";
  return target==="unresolved"?L("目标未确认","Unresolved target"):targets[target]??target.toUpperCase();
};
const active=entry=>entry.request===true||entry.accepted===true||entry.wait===true||entry.completion===true;
const channelOf=entry=>entry.channel??entry.detail?.channel;
const axiPin=(entry,pin)=>entry.detail?.[channelOf(entry)?.toLowerCase()+pin];
const irqPins={timer:"MTIP",software:"MSIP",external:"MEIP"};
const returning=channel=>channel==="R"||channel==="B";
const direction=(channel,target,master="M0")=>returning(channel)?target+" → "+master:master+" → "+target;
const hex=(value,width=8)=>"0x"+value.toString(16).padStart(width,"0");

function masterTransfers(sample,master){
  return (sample?.peripherals??[]).filter(entry=>{
    if(entry.detail?.bus!=="axi"||masterOf(entry)!==master||!channelOf(entry))return false;
    const valid=axiPin(entry,"valid");
    return valid==null?active(entry):valid===1||valid===true;
  });
}
const cpuTransfers=sample=>masterTransfers(sample,"M0");

function channelState(entry){
  const valid=axiPin(entry,"valid"),ready=axiPin(entry,"ready");
  if(ready===0||ready===false||entry.wait===true)return "wait";
  if((valid===1||valid===true)&&(ready===1||ready===true))return "handshake";
  if((valid==null||ready==null)&&entry.accepted===true)return "handshake";
  return "request";
}

function peerTransfer(entry,L){
  const master=masterOf(entry),channel=channelOf(entry),state=channelState(entry);
  const target=entry.name==="apb"?"APB":targetOf(entry,L);
  if(state!=="handshake"){
    const status=state==="wait"?L("等待","Wait"):L("请求","Request");
    return [master,channel,status,entry.name==="unresolved"?"":target].filter(Boolean).join(" ");
  }
  const address=channel==="AR"||channel==="AW";
  const value=axiPin(entry,address?"addr":channel==="B"?"resp":"data");
  let op=channel,info="";
  if(Number.isInteger(value)){
    if(channel==="B")op+=" "+(responses[value]??value);
    else if(channel==="R"&&axiPin(entry,"resp")===3)op+=" DECERR";
    else if(channel==="R")op+="="+(value<10?value:hex(value));
    else info=" · "+hex(value,address?8:1);
  }
  return master+" "+op+(returning(channel)?" ← ":" → ")+target+info+" ✓";
}

function coreFocus(trace,k,L){
  const pin=name=>trace.bit(core+name,k);
  if(pin("rst"))return L("复位","Reset");
  if(pin("trap_valid")||trace.eventsAt(k).some(event=>event.kind==="trap"))return "TRAP";
  const instructions=trace.json.frames?.[k]?.instructions??[];
  if(pin("dbus_valid")||instructions.some(inst=>inst.unit==="lsu"))return "LSU";
  if(pin("ibus_valid"))return "IFU";
  const active=instructions.find(inst=>inst.stage==="ex"||inst.stage==="issue");
  return (active??instructions[0])?.unit.toUpperCase()??"";
}

function setText(el,value){
  if(el.textContent!==value)el.textContent=value;
}
function setAttr(el,key,value){
  if(el.getAttribute(key)!==String(value))el.setAttribute(key,value);
}

function svgChild(parent,tag,attributes,text){
  const el=document.createElementNS(svg,tag);
  for(const [name,value] of Object.entries(attributes))el.setAttribute(name,value);
  if(text)el.textContent=text;
  parent.append(el);
  return el;
}

// Keep the sheet and its links mounted across ticks. Only the sampled paths
// and their captions change, so a focused slave stays usable during playback.
function mountPeerMap(panel,pause,L,width,downsizerMode,hasTcm){
  const downsizerActive=!!width;
  const map=svgChild(panel,"svg",{id:"socPeerMap",viewBox:"0 0 352 162",role:"group"});
  const live=svgChild(map,"g",{"aria-hidden":true});
  const activity=append(panel,"div","socPeerActivity");
  const label=(g,x,y,text,cls="")=>svgChild(g,"text",{x,y,class:cls},text);
  const path=(g,d,cls)=>svgChild(g,"path",{d,class:cls});
  function block(g,x,y,w,h){
    return path(g,`M${x} ${y+4}l5 -4h${w-10}l5 4v${h-8}l-5 4h-${w-10}l-5 -4Z`,"peer-body");
  }
  function device(id,role,x,y,w,h,text,link=false){
    const node=svgChild(map,link?"a":"g",{"data-peer-node":id,"data-module-role":role,class:"symbol-node"});
    block(node,x,y,w,h);
    label(node,x+w/2,y+h/2+(link?4:-3),text);
    if(link){
      node.addEventListener("pointerdown",()=>{if(node.getAttribute("href"))pause();});
      node.addEventListener("keydown",event=>{if(event.key==="Enter")pause();});
    }
    return node;
  }
  const cpu=device("M0","frontend",4,26,downsizerActive?53:94,50,downsizerActive?"Core":"Proto-Core");
  const focus=label(cpu,downsizerActive?30.5:51,65,"","peer-focus");
  let down=null;
  if(downsizerActive){
    down=device("down","compute",76,26,51,50,"AXI DS");
    label(down,101.5,65,width+"→32","peer-focus");
  }
  const dma=device("M1","frontend",4,101,94,40,"DMA");
  label(dma,51,133,"M1","peer-focus");
  // The key sits below the masters, outside the paths that carry samples.
  for(const [x,name,tone] of [[5,"AXI","M0"],[51,"APB","apb"],[97,"IRQ","irq"]]){
    const key=svgChild(map,"g",{"data-tone":tone,class:"peer-key"});
    path(key,"M"+x+" 152h14","peer-swatch");
    label(key,x+28,156,name);
  }
  const xbar=device("xbar","compute",146,14,60,140,"AXI4");
  label(xbar,176,94,"Xbar");
  const masters={M0:{node:cpu,y:51},M1:{node:dma,y:121}};
  const ports=new Map();
  for(const [i,id] of ["clint","plic","sram",hasTcm?"tcm":"boot-rom","nor-xip","sdram","apb"].entries()){
    const y=21+i*21;
    const name=({sram:"16 KiB SRAM",apb:"APB4"})[id]??targets[id];
    const node=device(id,i<2?"control":"memory",244,y-9,102,18,name,true);
    ports.set(id,{node,y,name});
  }
  // The peripheral island has its own phase and may be active with no
  // current CPU AXI beat. Its return data goes back to the bridge.
  const bridge=ports.get("apb").node;
  const island=svgChild(bridge,"g",{class:"peer-island"});
  block(island,222,138,46,18);
  label(island,245,151,"APB4");
  block(island,285,138,61,18);
  const peripheral=label(island,315.5,151,"");
  const apbWire=svgChild(island,"g",{});
  function leg(g,x1,x2,y,inbound,fire){
    const end=inbound?x1:x2;
    path(g,"M"+(inbound?x2:x1)+" "+y+"H"+end,"peer-wire");
    if(fire)path(g,"M"+end+" "+y+(inbound?"l7 -3.5v7Z":"l-7 -3.5v7Z"),"peer-arrow");
  }

  let idleWires=false;
  return function paint(trace,k,observed,m0,apb,display,href,action){
    let downsizerFact="";
    const m1=masterTransfers(observed,"M1");
    const transfers=[...m0,...m1];
    const hot=new Map();
    const unit=coreFocus(trace,k,L);
    const endpoint=id=>id==="apb"&&apb?222:244;
    setText(focus,down?unit||"M0":unit?"M0 · "+unit:"M0");
    const idle=!down&&!transfers.length&&!apb&&!observed?.interrupts?.some(irq=>irq.delivered===true);
    const reuse=idle&&idleWires;
    idleWires=idle;
    if(!reuse)live.replaceChildren();
    let notes=0;
    function note(text,tone){
      const item=activity.children[notes++]??append(activity,"span");
      setText(item,text);
      if(item.dataset.tone!==tone)item.dataset.tone=tone;
      if(item.title)item.removeAttribute("title");
      return item;
    }
    const ds=observed?.ds;
    if(down){
      const channels=[...ds.wide,...ds.narrow];
      const tone=items=>items.some(c=>c.fire)?"M0":items.length?"wait":"";
      down.dataset.tone=tone(channels);
      for(const [side,x1,x2] of [["wide",57,76],["narrow",127,146]]){
        const items=ds[side];
        if(!items.length)path(live,"M"+x1+" 51H"+x2,"peer-idle");
        items.forEach(({ch,returning,fire},i)=>{
          const y=51+20*(i-(items.length-1)/2);
          const group=svgChild(live,"g",{"data-side":side,"data-channel":ch,
            "data-state":fire?"handshake":"wait","data-tone":fire?"M0":"wait"});
          leg(group,x1,x2,y,returning,fire);
          label(group,(x1+x2)/2,y-5,ch,"peer-channel");
        });
      }
      const state=items=>items.map(c=>c.ch+(c.fire?" ✓":" WAIT")).join(" / ")||"—";
      const modes=ds.requests.map(r=>downsizerMode(r,L)+(r.size>2?
        L(" · 剩余 "+r.remaining+" 拍"," · "+r.remaining+" beats left"):""));
      downsizerFact=[...modes,ds.mask&&"WSTRB "+ds.mask].filter(Boolean).join(" · ");
      if(downsizerFact)note(downsizerFact,tone(channels));
      note(L("宽端 ","Wide ")+state(ds.wide)+" · "+L("窄端 ","Narrow ")+state(ds.narrow),tone(channels));
      cpu.dataset.tone=tone(ds.wide);
    }
    if(!reuse)for(const [id,{y}] of Object.entries(masters)){
      if(id==="M0"&&down)continue;
      if(!transfers.some(item=>masterOf(item)===id))path(live,"M98 "+y+"H146","peer-idle");
    }
    if(!reuse)for(const [id,{y}] of ports){
      if(!transfers.some(item=>item.name===id))path(live,"M206 "+y+"H"+endpoint(id),"peer-idle");
    }
    for(const entry of transfers){
      const master=masterOf(entry),channel=channelOf(entry),port=ports.get(entry.name);
      const state=channelState(entry),fire=state==="handshake",inbound=returning(channel);
      const tone=fire?master:"wait";
      const group=svgChild(live,"g",{"data-master":master,"data-channel":channel,
        "data-state":state,"data-tone":tone,"data-from":inbound?entry.name:master,
        "data-to":inbound?master:entry.name});
      const peers=master==="M0"?m0:m1;
      const lane=peers.length===1?0:peers.indexOf(entry)===0?-4:4;
      const y=masters[master].y+lane;
      if(master!=="M0"||!down){
        leg(group,98,146,y,inbound,fire);
        label(group,122,y+(lane>0?13:-4),channel,"peer-channel");
      }
      if(port){
        const row=port.y+(peers.every(item=>item.name===entry.name)?lane:0);
        leg(group,206,endpoint(entry.name),row,inbound,fire);
        if(m0.length&&m1.length)label(group,225,row-4,master,"peer-channel");
        if(fire||!hot.has(entry.name))hot.set(entry.name,tone);
      }
      if(fire||!hot.has(master))hot.set(master,tone);
      note(peerTransfer(entry,L),tone);
    }
    for(const [master,{node}] of Object.entries(masters)){
      if(!down||master!=="M0")node.dataset.tone=hot.get(master)??"";
    }
    xbar.dataset.tone=hot.get("M0")==="M0"?"M0":hot.get("M1")??hot.get("M0")??"";
    bridge.toggleAttribute("data-peripheral",Boolean(apb));
    if(apbWire.firstElementChild)apbWire.replaceChildren();
    if(!apb){
      delete apbWire.dataset.state;
      setText(peripheral,"");
    }
    if(apb){
      const name=apb.name==="dma-control"?"DMA Ctrl":apb.name==="uart"?"UART":targetOf(apb,L);
      const write=apb.detail.write;
      setText(peripheral,name);
      hot.set("apb","apb");
      apbWire.dataset.state=display.phase;
      leg(apbWire,268,285,147,!write,apb.accepted);
      note("APB4 "+(write?"W ":"R ")+(apb.accepted?(write?"→ ":"← "):"")+name+" · "+display.state,
        "apb").title=display.operation+" · "+display.origin;
    }
    for(const irq of observed?.interrupts??[]){
      const pin=irqPins[irq.source];
      if(!pin||irq.delivered!==true)continue;
      const id=irq.source==="external"?"plic":"clint";
      const g=svgChild(live,"g",{"data-irq":pin,"data-tone":"irq"});
      path(g,(id==="plic"?"M346 42H350V5":"M295 12V5")+"H51V26","peer-wire");
      path(g,"M51 26l-4 -7h8Z","peer-arrow");
      label(g,111,19,pin,"peer-channel");
      if(!hot.has(id))hot.set(id,"irq");
      note(targets[id]+" → "+pin,"irq");
    }
    const icache="top.g_icache.u_icache.";
    const hit=trace.int(core+"rst",k)===0&&trace.bit(icache+"ibus_fire",k)&&trace.bit(icache+"hit",k);
    if(hit)note(L("I-Cache 命中","I-Cache hit"),"hit").title="icache.ibus_fire=1 · icache.hit=1";
    if(!transfers.length&&!apb&&!downsizerFact){
      const held=trace.bit(core+"dbus_valid",k)&&trace.int(core+"dbus_ready",k)===0;
      if(held)note(L("D-Bus 等待","D-Bus wait"),"wait");
      const status=!hit&&!held&&unit?unit:"";
      note(observed?[status,L("AXI / APB 静默","AXI / APB quiet")].filter(Boolean).join(" · "):
        L("SoC · 未采样","SoC · No sample"),"idle");
    }
    for(const [id,{node,name}] of ports){
      const tone=hot.get(id)??"";
      if(node.dataset.tone!==tone)node.dataset.tone=tone;
      if(hot.has(id)){
        node.setAttribute("href",href);
        setAttr(node,"tabindex","0");
        node.setAttribute("aria-label",name+" · "+action);
      }else{
        for(const key of ["href","tabindex","aria-label"])node.removeAttribute(key);
      }
    }
    if(activity.children.length>notes)activity.replaceChildren(...Array.from(activity.children).slice(0,notes));
    map.setAttribute("aria-label",L("SoC 本拍拓扑","SoC topology")+" · T"+trace.displayCycle(k));
    return downsizerFact;
  };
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
    const route=item.name==="unresolved"?"":item.accepted?direction(channel,targetOf(item,L)):targetOf(item,L);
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
    if(channel==="B")lines.push("BRESP="+pins.bresp+" "+(responses[pins.bresp]??""));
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
  const phase=channelState(entry),accepted=phase==="handshake",waiting=phase==="wait";
  const state=accepted?L(moduleSummary?"已握手":"握手","Handshake"):waiting?L("等待","Wait"):L("请求","Request");
  const address=["AR","AW"].includes(channel)?pins[channel.toLowerCase()+"addr"]:entry.origin?.address;
  const data=channel==="R"?pins.rdata:channel==="W"?pins.wdata:undefined;
  const route=moduleSummary?["M0 "+channel+" "+state]:["M0",channel,target,state];
  if(moduleSummary&&entry.name!=="unresolved")route.push(accepted?direction(channel,target,"CPU"):target);
  return [...route,
    entry.origin?entry.origin.channel+" T"+entry.origin.cycle:null,
    Number.isInteger(address)?hex(address):null,
    channel==="R"&&pins.rresp===3?"RRESP=3 DECERR":Number.isInteger(data)?channel+"DATA="+hex(data):null,
    channel==="W"&&Number.isInteger(pins.wstrb)?"WSTRB="+hex(pins.wstrb,1):null,
    channel==="W"&&pins.wlast===1?(accepted?L("末拍写数据 (WLAST)","Last write beat"):"WLAST=1"):null,
    channel==="B"?L("写响应","Write response"):null,
    channel==="B"&&Number.isInteger(pins.bresp)?"BRESP="+pins.bresp+" "+(responses[pins.bresp]??""):null].filter(Boolean).join(" · ");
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
  const route="APB"+(entry.accepted?(pins.write?" → ":" ← "):" · ")+target;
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

const peripheralScenes=new Set(["uart-hello","gpio-led-irq","spi-i2c"]);
const uartChar=value=>value===10?"LF":"'"+String.fromCharCode(value)+"'";
const digits=value=>hex(value&0xffff,4).slice(2);

// Fold only confirmed transfers into the display history. A seek can then
// render any sample without depending on playback order or looking ahead.
function peripheralHistory(base,ports,apbPeers){
  let text="",tx,device="sysctrl",id,spiByte;
  const fifo=[];
  return ports.map((s,k)=>{
    const prev=ports[k-1],peer=apbPeers[k];
    const access=peer?.accepted&&!s["bridge.p_err"]?peer.detail:null;
    if(base==="uart-hello"){
      if(access?.write&&access.bridgeAddress===0x10000000&&(access.wstrb&1)&&
        !(s["uart.lcr"]&128)&&s["uart.thr_wr"]&&s["uart.thr_push"]&&!s["uart.loopback"]){
        const byte=s["uart.wbyte"];
        text+=byte===10?"↵":String.fromCharCode(byte);
        fifo.push(byte);
      }
      // BUSY includes a load cycle. The first falling edge starts 8N1,
      // with 16 divisor ticks per bit. Check the sampled wire as we go.
      if(!s["uart.tx_busy"]||s["uart.loopback"])tx=null;
      else if(!tx&&fifo.length&&prev?.["uart.uart_txd"]===1&&s["uart.uart_txd"]===0){
        tx={start:k,byte:fifo.shift(),ticks:16*(s["uart.dll"]+256*s["uart.dlm"])};
      }
      if(!tx||!tx.ticks||s["uart.lcr"]!==3)return {text};
      const bit=Math.floor((k-tx.start)/tx.ticks);
      const level=bit===0?0:bit===9?1:(tx.byte>>>(bit-1))&1;
      return bit<=9&&level===s["uart.uart_txd"]?{text,byte:tx.byte,bit}:{text};
    }
    if(peer)device=peer.name;
    if(access?.bridgeAddress===0x1000f010&&!access.write)id=access.rdata;
    if(access?.bridgeAddress===0x10003000&&access.write&&(access.wstrb&1))spiByte=access.wdata&255;
    return {device,id,spiByte,condition:serialSample(s,prev).condition};
  });
}

const registers={
  0x10000003:"UART.LCR",0x10000005:"UART.LSR",
  0x10002000:"GPIO.LED",0x10002008:"GPIO.SEG",0x10002010:"GPIO.PENDING",0x10002014:"GPIO.ENABLE",
  0x1000f010:"SYSCTRL.ID",0x1000f00c:"SYSCTRL.SCRATCH",
  0x10003010:"SPI.CTRL",0x10003014:"SPI.DIVIDER",0x10003018:"SPI.SS",
  0x10004000:"I²C.PRER",0x10004004:"I²C.CTR",
  0x0c00000c:"PLIC.PRIORITY3",0x0c001000:"PLIC.PENDING",0x0c002000:"PLIC.ENABLE",0x0c200000:"PLIC.THRESHOLD"
};

function registerName(address,write,s){
  const dlab=s["uart.lcr"]&128;
  switch(address){
    case 0x10000000:return dlab?"UART.DLL":write?"UART.THR":"UART.RBR";
    case 0x10000001:return dlab?"UART.DLM":"UART.IER";
    case 0x10003000:return write?"SPI.TX0":"SPI.RX0";
    case 0x10004008:return write?"I²C.TXR":"I²C.RXR";
    case 0x1000400c:return write?"I²C.CR":"I²C.SR";
    case 0x0c200004:return write?"PLIC.COMPLETE":"PLIC.CLAIM";
    default:return registers[address];
  }
}

function registerFact(name,value,write,L){
  if(name==="UART.LSR")return [L("轮询 UART.LSR","Poll UART.LSR"),L("检查发送空闲","Check TX readiness")];
  if(value==null)return [name];
  switch(name){
    case "UART.THR":return [name+" ← "+uartChar(value),hex(value,2)];
    case "UART.LCR":return [name+" = "+hex(value,2),value&128?L("开启分频锁存","Enable DLAB"):value===3?"8N1":""];
    case "UART.DLL":case "UART.DLM":return [name+" = "+value,L("分频","Divisor")];
    case "GPIO.LED":return [name+" = "+hex(value,4)];
    case "GPIO.SEG":return [name+" = "+digits(value)];
    case "GPIO.PENDING":if(write)return [name,L("清除挂起","Clear pending")];break;
    case "GPIO.ENABLE":if(write&&value)return [name,L("使能按键中断","Enable button IRQ")];break;
    case "PLIC.CLAIM":case "PLIC.COMPLETE":return [name+" = "+value,value?"IRQ"+value:""];
    case "SYSCTRL.ID":if(value===0x50534f43)return [name+' = "PSOC"'];break;
    case "SPI.RX0":return [name+" = "+hex(value,4),L("低字节 ","Low byte ")+hex(value&255,2)];
  }
  return [name+" = "+hex(value,2)];
}

function mmioFact(s,apb,m0,trace,k,L){
  const d=apb?.detail;
  if(!d&&!(s["core.dbus_valid"]===1&&s["dcache.cacheable"]===0))return;
  const address=d?.bridgeAddress??s["core.dbus_addr"],write=d?.write??Boolean(s["core.dbus_write"]);
  const name=registerName(address,write,s);
  if(!name)return;
  const target=name.startsWith("PLIC.")?"plic":"apb";
  const read=!write&&m0.find(e=>e.accepted&&channelOf(e)==="R"&&e.name===target&&e.detail.rresp===0);
  let value;
  if(write){
    const data=d?d.wdata:trace.int(core+"dbus_wdata",k);
    const mask=d?d.wstrb:trace.int(core+"dbus_wmask",k);
    if(data!=null&&mask===15)value=data;
    if(data!=null&&mask===(1<<(address&3)))value=data>>>((address&3)*8)&255;
  }else if(apb?.accepted&&!s["bridge.p_err"])value=d.rdata;
  else if(read&&(name!=="PLIC.CLAIM"||s["plic.claim_fire"]))value=read.detail.rdata;
  const [operation,note]=registerFact(name,value,write,L);
  const phase=apb?("APB "+(apb.accepted?"✓":apb.wait?L("等待","Wait"):L("建立","Setup"))):
    read?"AXI R ✓":s["plic.wr_complete"]&&s["plic.w_fire"]&&name==="PLIC.COMPLETE"?"AXI W ✓":
      write?L("D-Bus 写","D-Bus write"):L("D-Bus 读","D-Bus read");
  const label=L("MMIO 非缓存","Uncached MMIO");
  return {summary:label+" → "+operation+(note?" ("+note+")":"")+" · "+phase,
    rows:[label,operation,[note,phase].filter(Boolean).join(" · ")]};
}

function paintPeripheral(hud,base,s,io,L){
  // The HUD has a fixed set of slots for the lifetime of a scene.
  let slot=0;
  const item=(kind,text)=>{
    const el=hud.children[slot++]??append(hud,"span");
    if(text!=null)setText(el,text);
    if(el.className!==kind)el.className=kind;
    return el;
  };
  function lamp(label,on,alarm=false){
    const el=item("io-lamp",label);
    if(on)el.dataset.on=alarm?"irq":"tx";
    else delete el.dataset.on;
    setAttr(el,"aria-label",label+(on?L("，亮"," on"):L("，灭"," off")));
  }
  if(base==="uart-hello"){
    item("io-terminal","UART ▸ "+io.text+"▌");
    const phase=io.bit===0?L("起始位","Start"):io.bit===9?L("停止位","Stop"):"D"+(io.bit-1);
    const state=io.byte!=null?L("发送 ","Sending ")+uartChar(io.byte)+" · "+phase:
      s["uart.tx_busy"]?L("装载中","Loading"):L("空闲","Idle");
    lamp("TXD "+state,io.byte!=null);
  }else if(base==="gpio-led-irq"){
    const led=s["gpio.gpio_out"];
    item("io-label","LED "+hex(led,4));
    const grid=item("io-leds");
    for(let i=15;i>=0;i--)(grid.children[15-i]??append(grid,"i")).toggleAttribute("data-lit",Boolean(led&(1<<i)));
    item("io-digits",digits(s["gpio.seg_out"]));
    lamp("IRQ3",s["plic.gpio_irq"],true);
  }else{
    if(io.device==="spi"){
      item("io-label",["SPI",io.spiByte!=null&&hex(io.spiByte,2),"SCK "+s["spi.spi_sck"]].filter(Boolean).join(" · "));
    }else if(io.device==="i2c"){
      const phase=io.condition||(s["i2c.rxack"]?"RxACK=1 · NACK":i2cPhase(s,"",L));
      item("io-label","I²C "+hex(s["i2c.txr"],2)+" · "+phase);
    }else item("io-label",io.id===0x50534f43?'SYSCTRL "PSOC"':"SYSCTRL");
    for(const n of [4,5]){
      const pending=s["plic.pending"]&(1<<(n-1)),source=s[n===4?"plic.spi_irq":"plic.i2c_irq"];
      lamp("IRQ"+n+(pending?L(" 挂起"," pending"):source?L(" 源"," source"):""),pending,true);
    }
  }
  item("io-link","↗");
}

// The companion carries the same port deltas as the SoC replay. Read only
// this window, without borrowing a later bookmark or an idle data value.
function programActivity(base,s,prev,instructions,events,L){
  if(base==="dma-tcm"){
    const port=tcmSample(s,prev,instructions);
    const value=port.fetch?s["tcm.ibus_addr"]:port.load?s["core.dbus_addr"]:port.localReturn?s["tcm.dtcm_rdata"]:
      port.external?s["tcm.ext_addr"]:port.returned?s["tcm.ext_rdata"]:port.readBeat?s["m1.rdata"]:null;
    const wb=port.executing&&events.find(e=>e.kind==="wb"&&e.addr===10);
    const result=wb&&parseInt(wb.data,16);
    return [tcmAction(port,L),value!=null&&(port.executing&&port.fetch?"IF ":"")+hex(value),
      port.write&&hex(s["tcm.ext_wdata"]),wb&&"a0 ← "+hex(result,2)+" ("+result+")"].filter(Boolean).join(" · ");
  }
  const {condition,irq}=serialSample(s,prev);
  if(irq)return "IRQ"+irq+(s["plic.pending"]&(1<<(irq-1))?L(" · PLIC 已挂起"," · PLIC pending"):L(" · 中断源拉高"," · Source asserted"))+" · MEIP="+s["core.irq_external"];
  if(s["spi.busy"])return "SPI · SCK "+s["spi.spi_sck"]+" · MOSI "+s["spi.spi_mosi"]+" ↔ MISO "+s["spi.spi_miso"];
  if(s["i2c.tip"])return "I²C · "+hex(s["i2c.txr"],2)+" · "+i2cPhase(s,condition,L);
  return "";
}

export async function openDrilldown(url,read,L,apb=import("./soc-core-apb.js?v=wide-programs-1"),soc){
  const scene=url.searchParams.get("socScene");
  const {decodeCompanion,coreApbPeers}=await apb;
  const capture=decodeCompanion(await read("data/proto-soc/core-traces/"+scene+".json"));
  const wide=capture.meta?.downsizerActive===true;
  const {data:raw,downsizerMode,samples}=wide?await wideCompanion(capture,soc):{data:capture};
  const {meta}=raw, abs=meta?.absCycles;
  const windows=meta?.windows??(meta?.downsizerActive&&Array.isArray(abs)&&abs.length&&
    abs.every((cycle,i)=>i===0||cycle===abs[i-1]+1)?[[0,abs.length-1,abs[0],abs.at(-1)]]:null);
  let next=0;
  if((!wide&&raw.schema!=="proto-soc-core/v1") || meta?.socScene!==scene || !Array.isArray(abs) ||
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
  raw.meta={...meta,windows};
  const datapath=scene==="core-datapath"?datapathSamples(raw):null;
  const apbPeers=coreApbPeers(raw);
  const base=programBase(scene);
  const program=isProgramScene(scene);
  const ports=samples?.map(f=>f.s)??[];
  const peripheral=peripheralScenes.has(base);
  if(!wide&&(base==="dma-tcm"||peripheral)){
    for(const [k,{delta}] of raw.frames.entries()){
      const prev=abs[k]===abs[k-1]+1?ports[k-1]:null;
      ports.push({...prev,...delta});
    }
  }
  const ioHistory=peripheral&&base!=="gpio-led-irq"?peripheralHistory(base,ports,apbPeers):null;
  const peer=meta.peer??raw.frames?.map(frame=>frame.peer)??[];
  const bookmarks=(meta.bookmarks??[]).filter(mark=>abs.includes(mark.cycle));
  const input=url.searchParams.get("t");
  const requested=/^\d+$/.test(input)&&Number.isSafeInteger(Number(input))?Number(input):null;
  const start=program||scene.startsWith("core-datapath")?abs[0]:bookmarks[0]?.cycle??abs[0];
  let cycle=requested===null?start:abs.reduce((nearest,t)=>
    Math.abs(t-requested)<Math.abs(nearest-requested)?t:nearest);
  const containing=t=>windows.findIndex(([, ,a,b])=>t>=a&&t<=b);
  let w=containing(cycle);
  const descriptor={id:source,label:"SoC · "+scene,data:wide?raw:sliceTrace(raw,w,peer)};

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
        L("此总线传输未归属到单条指令","Bus activity is not tied to an individual instruction");
    };
  }

  function mount(session,topLink){
    const {app,player,architecture,graph}=session;
    const axiNode=wide?"axi":"proto_core_nic400";
    const arbiterNode=wide?"arbiter":"top.u_axi_arbiter";
    app.id="app";
    topLink.id="socCoreTopReturn";
    const hud=peripheral?append(app.querySelector(".graph-wrap"),"a","socCoreHud"):null;
    hud?.addEventListener("pointerdown",pause);
    const nav=app.querySelector(".mc-canvas-nav");
    const crumb=append(nav,"div","socCoreTrail");
    const title=append(crumb,"span","socCoreBreadcrumb");
    const actions=append(crumb,"div","socCoreTrailActions");
    const back=append(actions,"a","socCoreReturn");
    const inspectAxi=append(actions,"button","socCoreInspectAxi");
    inspectAxi.type="button";
    const lens=svgChild(inspectAxi,"svg",{width:13,height:13,viewBox:"0 0 16 16","aria-hidden":true,
      fill:"none",stroke:"currentColor","stroke-width":1.7});
    svgChild(lens,"circle",{cx:6.5,cy:6.5,r:4.7});
    svgChild(lens,"path",{d:"M10 10l4.5 4.5"});
    append(inspectAxi,"span",null,"AXI");
    const keepSpace=event=>{if(event.key===" ")event.stopPropagation();};
    inspectAxi.addEventListener("keydown",keepSpace);
    inspectAxi.onclick=()=>{
      if(!graph.nodeEls.has(axiNode))return;
      if($("inspectorPanel").classList.contains("is-collapsed"))$("inspectorRail").click();
      graph.select("node",axiNode);
      setCompact(false);
      graph.focusModule(axiNode,1.15);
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
    const bar=append(panel,"div","socPeerBar");
    const brief=append(bar,"span","socPeerBrief");
    const toggle=append(bar,"button","socPeerToggle");
    const open=append(bar,"a","socPeerOpen");
    toggle.type="button";
    toggle.setAttribute("aria-controls","socPeerMap");
    toggle.addEventListener("keydown",keepSpace);
    let compact=false;
    toggle.onclick=()=>setCompact(!compact);

    function setCompact(value){
      compact=value;
      panel.toggleAttribute("data-compact",compact);
      panel.setAttribute("aria-labelledby",compact?brief.id:"socCorePeerTitle");
      toggle.textContent=compact?L("展开","Expand"):L("收起","Collapse");
      toggle.setAttribute("aria-expanded",String(!compact));
      open.textContent=compact?"↗":open.title;
    }

    // Re-inspecting the same selection on a new cycle keeps the manual choice.
    let previousSelection;
    function syncPeer(){
      const selection=graph.selected;
      if(selection?.kind!==previousSelection?.kind||selection?.id!==previousSelection?.id){
        previousSelection=selection;
        const busNode=selection?.kind==="node"&&[axiNode,arbiterNode].includes(selection.id);
        setCompact(Boolean(selection&&!busNode));
        panel.scrollTop=0;
      }
    }
    const oldSelect=graph.cb?.onSelect;
    if(oldSelect)graph.cb.onSelect=(kind,id)=>{
      syncPeer();
      oldSelect(kind,id);
    };
    const paintPeer=mountPeerMap(panel,pause,L,wide?meta.coreAxiDw:null,downsizerMode,base==="dma-tcm");
    const controls=append(panel,"div","socCorePeerNav");
    const prev=append(controls,"button","socCorePrev"),next=append(controls,"button","socCoreNext");
    for(const [button,delta] of [[prev,-1],[next,1]]){
      button.type="button";
      button.addEventListener("keydown",keepSpace);
      button.onclick=()=>jump(cycle+delta,button);
    }
    const float=append(controls,"a","socCoreInspectorReturn");
    const heading=append(panel,"h3","socCorePeerTitle");
    const stamp=append(heading,"span");
    const fetchPC=append(heading,"span","socCoreFetch");
    const detail=append(panel,"div","socCorePeerSummary");
    const hint=append(panel,"p","socPeerHint");
    function pause(){
      player.stop();
      commitQuery();
      player.replay.pause();
    }
    for(const link of [topLink,back,float,open])link.addEventListener("pointerdown",pause);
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
        const caption=program?L("全程连续回放（启动至 PASS）","Continuous replay (reset to PASS)"):L("窗口 ","Window ")+(i+1);
        const card=button(list,caption+" · T"+a+"–T"+b,a,i);
        card.setAttribute("aria-current",i===w?"true":"false");
      }
      for(const [i,{cycle:t,labelZh,labelEn}] of bookmarks.entries()){
        const mark=button(list,"T"+t+" · "+L(labelZh,labelEn),t);
        if(program)mark.dataset.bookmark=String(t);
        else if(datapath||wide)mark.dataset.bookmark=["fetch","word","loop","narrow","csr","pass"][i];
      }
    }

    function earlier(t,text,parent=detail){
      const control=append(parent,"button",null,L("↩ 跳回 T","Earlier in this window · T")+t+" · "+text);
      control.type="button";
      control.addEventListener("keydown",keepSpace);
      control.dataset.absCycle=t;
      control.onclick=()=>jump(t,inspectAxi.hidden?back:inspectAxi);
    }

    function showBadge(href,parts,active){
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
        svgChild(badge,"rect",{width:entry.node.w+32,rx:5});
        svgChild(badge,"text",{});
        entry.g.append(badge);
      }
      if(!badge)return;
      setAttr(badge,"display",parts.length?"inline":"none");
      if(!parts.length)return;
      badge.setAttribute("href",href);
      const text=parts.join(" · ");
      badge.setAttribute("aria-label",text+" · "+float.textContent);
      badge.toggleAttribute("data-active",active);
      const caption=badge.lastElementChild;
      const rows=[...parts,L("↗ 在 SoC 查看 T"+cycle,"Open in SoC · T"+cycle+" ↗")];
      const height=rows.length*20+8,limit=entry.node.w+14;
      if(caption.children.length!==rows.length){
        caption.replaceChildren();
        rows.forEach((_,i)=>svgChild(caption,"tspan",{x:9,y:19+i*20,class:i===rows.length-1?"peer-cta":""}));
      }
      rows.forEach((part,i)=>{
        const line=caption.children[i];
        setText(line,part);
        if(textWidth(part,16,700,i===rows.length-1?"sans":"mono")>limit){
          setAttr(line,"textLength",limit);
          setAttr(line,"lengthAdjust","spacingAndGlyphs");
        }else if(line.getAttribute("textLength")!=null){
          line.removeAttribute("textLength");
          line.removeAttribute("lengthAdjust");
        }
      });
      setAttr(badge.firstElementChild,"height",height);
      setAttr(badge,"transform","translate(-32 "+(-height-5)+")");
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
        hud?.remove();
        badge?.remove();
        badge=null;
        for(const element of [crumb,picker,range,panel])element.remove();
        $("prevBtn").disabled=$("nextBtn").disabled=false;
        $("cycleSlider").removeAttribute("aria-valuetext");
        $("cycleLabel").removeAttribute("title");
        player.onCycle=oldCycle;
        if(oldSelect)graph.cb.onSelect=oldSelect;
        architecture.decorateNode=decorate;
        delete architecture.socAxiSummary;
        window.removeEventListener("workbench-language",refresh);
        topLink.removeEventListener("pointerdown",pause);
        window.removeEventListener("pagehide",pause);
        $("themeBtn").removeEventListener("click",refresh);
        window.removeEventListener("pageshow",refresh);
        if(!graph.selected&&!session.timing?.active){
          session.inspector?.inspect(null);
          if(graph.isFitView())graph.fit();
        }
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
      label.textContent=(program||datapath||wide?L("书签","Bookmarks"):win)+" ▾";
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
      const name=architecture.sceneLabel?.(scene)??scene;
      title.textContent="Proto-SoC · "+(datapath?L("核心指令流","Core instruction stream"):name)+" · T"+cycle;
      title.title="Proto-SoC · "+name+" · T"+cycle;
      back.href=float.href=open.href=href;
      float.textContent=back.title=L("↗ 在 Proto-SoC 查看 T"+cycle,"Open in Proto-SoC · T"+cycle+" ↗");
      back.textContent=L("↗ 在 SoC 查看","Open in SoC ↗");
      back.setAttribute("aria-label",float.textContent);
      inspectAxi.title=L("检视 External AXI","Inspect External AXI");
      inspectAxi.setAttribute("aria-label",inspectAxi.title);
      inspectAxi.hidden=!graph.nodeEls.has(axiNode);
      open.title=L("↗ 全屏查看 Proto-SoC (T"+cycle+")","Open Proto-SoC · T"+cycle+" ↗");
      open.setAttribute("aria-label",open.title);
      syncPeer();
      setCompact(compact);
      hint.textContent=L("✓ 表示握手，橙色虚线表示等待。选择模块或连线查看本拍信号。",
        "✓ marks a handshake. Amber dashes indicate a wait. Select a module or wire to inspect signals.");
      cards();
      const trace=player.program.trace,k=player.k;
      const coreSample=trace.json.frames?.[k];
      const pc=capturedPin(trace.json.frames,k,"core.dbg_fetch_pc");
      fetchPC.textContent=Number.isInteger(pc)?L("取指 PC ","Fetch PC ")+hex(pc):"";
      const bus=datapath?.[first+k],observed=sample.peer[k];
      const m0=bus?.transfers??cpuTransfers(observed),irqs=observed?.interrupts??[];
      app.toggleAttribute("data-soc-m0-idle",Boolean(observed&&!m0.length));
      for(const {e,g} of graph.linkEls.values()){
        if(e.from===axiNode||e.to===axiNode)g.classList.add("soc-core-axi-edge");
      }
      const confirmedApb=apbPeers[first+k];
      const currentApb=confirmedApb??observed?.peripherals?.find(entry=>entry.detail?.bus==="apb");
      const apb=currentApb&&apbDisplay(currentApb,confirmedApb,trace.json.frames,k,L);
      stamp.textContent=(apb?"M0 / APB":"M0")+" · "+L("上升沿前采样","Pre-edge sample")+" · T"+cycle;
      const wideFact=paintPeer(trace,k,observed,m0,currentApb,apb,href,float.textContent);
      const transfer=m0[0]??masterTransfers(observed,"M1")[0];
      let summary=apb?.operation||wideFact||(observed?L("总线静默","Bus idle"):L("未采样","No sample"));
      if(transfer){
        const channel=channelOf(transfer),state=channelState(transfer);
        const prefix=masterOf(transfer)==="M1"?"M1 ":wide?meta.coreAxiDw+"→32 ":"";
        const mark=state==="handshake"?"✓":state==="wait"?L("等待"," Wait"):L("请求"," Request");
        summary=prefix+channel+mark+(returning(channel)?" ← ":" → ")+targetOf(transfer,L);
      }
      brief.textContent=brief.title="Proto-SoC · T"+cycle+" · "+summary;
      const channels=m0.map(entry=>{
        const channel=channelOf(entry),state=channelState(entry);
        if(state!=="handshake")return "M0 "+channel+" "+(state==="wait"?L("等待","Wait"):L("请求","Request"));
        const code=program&&returning(channel)&&axiPin(entry,"resp");
        return channel+" "+direction(channel,targetOf(entry,L))+" ✓"+(code?" · "+responses[code]:"");
      });
      const irq=irqs.filter(item=>item.delivered&&irqPins[item.source]).map(item=>irqPins[item.source]);
      const pins=ports[first+k];
      const mmio=hud&&mmioFact(pins,confirmedApb,m0,trace,k,L);
      if(hud){
        hud.href=href;
        hud.title=float.textContent;
        paintPeripheral(hud,base,pins,ioHistory?.[first+k],L);
      }
      const badgeParts=bus?datapathBadge(bus,trace,k,L):[apb?.route,apb?.operation,apb?.state,apb&&!confirmedApb?apb.origin:null,
        ...channels,wideFact,!m0.length&&!apb&&!wideFact&&L("M0 · 无 AXI 活动","M0 · No AXI activity"),
        irq.length?"IRQ "+irq.join(" / "):null].filter(Boolean);
      const fault=wide&&base==="bus-fault-trap"&&busFault(pins);
      // Native wide trap events identify an instruction, not the CSR
      // payload. IRQ entry can also occur with no instruction event.
      const trap=wide?(pins["core.trap_valid"]?{
        mcause:pins["core.trap_mcause"].toString(16),mepc:pins["core.trap_mepc"].toString(16).padStart(8,"0"),
        mtval:pins["core.trap_mtval"].toString(16)}:null):trace.eventsAt(k).find(event=>event.kind==="trap");
      const cause=trap&&parseInt(trap.mcause,16);
      const pending=wide&&base==="bus-fault-trap"&&!trap&&pins["core.trap_pending"];
      const trapRows=base==="bus-fault-trap"&&(trap||pending)?
        [trap?"Fault Ctrl · TRAP":L("异常待处理","Trap pending"),"mcause="+(cause??pins["core.trap_mcause"]),
          accessFault(cause??pins["core.trap_mcause"])]:null;
      if(wide&&program){
        const rows=trapRows??mmio?.rows??(fault?[fault.code,fault.channel??"APB"]:[]);
        showBadge(href,rows,!!rows.length);
        badge?.toggleAttribute("data-mmio",!!rows.length);
      }else if(!wide){
        const rows=mmio?mmio.rows.concat(channels.length?channels:L("AXI 静默","AXI quiet")):badgeParts;
        showBadge(href,rows,Boolean(m0.length||confirmedApb||wideFact));
        badge?.toggleAttribute("data-mmio",Boolean(mmio));
      }
      detail.replaceChildren();
      const portActivity=pins&&(base==="dma-tcm"||base==="spi-i2c")&&
        programActivity(base,pins,k?ports[first+k-1]:null,coreSample.instructions,trace.eventsAt(k),L);
      const instruction=mmio&&coreSample.instructions.find(i=>i.unit==="lsu"&&i.stage==="ex");
      const refill=samples?.[k].tcm?.refill;
      const activity=[instruction?.asm,mmio?.summary,portActivity,
        refill&&L("SRAM 返回 T"+refill.t+" 的缓存行数据","SRAM refill from T"+refill.t),
        fault&&[fault.channel??"APB",fault.code].join(" · ")].filter(Boolean).join(" · ");
      if(activity){
        const evidence=app.querySelector(".si-evidence");
        const status=activity+(!m0.length&&!observed?.ds?.wide.length&&!masterTransfers(observed,"M1").length?L(" · AXI 静默"," · AXI quiet"):"");
        evidence.textContent=status;
        evidence.title=status+" · "+player.program.transitionReason(k);
        append(detail,"p","socCorePort",activity);
      }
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
          evidence.textContent=status;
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
        const clean=!wide&&inst.stage==="retire"&&inst.unit==="lsu"&&trace.value(core+"dbus_cbo",k)==="2"&&
          trace.bit(core+"dbus_ready",k)&&trace.bit(core+"lsu_store_retire",k);
        append(detail,"p",null,fact+(clean?" · "+L("清理完成","Clean complete"):"")+(carry?
          " · "+L("已在 T"+inst.issue+" 派发","Issue before this window T"+inst.issue):""));
      }
      const redirect=trace.eventsAt(k).find(event=>event.kind==="redirect"&&event.source==="csr");
      if(trapRows){
        const evidence=app.querySelector(".si-evidence");
        evidence.textContent=trapRows.join(" · ")+(trap?" · mepc=0x"+trap.mepc:"");
        evidence.title=evidence.textContent+(trap?" · mtval=0x"+trap.mtval:"");
      }
      if(wide&&trap&&cause===0x8000000b){
        const evidence=app.querySelector(".si-evidence");
        evidence.textContent=evidence.title="TRAP · "+L("机器外部中断","Machine external interrupt")+" · mcause="+hex(cause)+" · mepc=0x"+trap.mepc;
      }
      if(trap){
        const saved=trace.value(core+"u_csr.mcause_r",k);
        append(detail,"p",null,"Fault Ctrl · TRAP · mcause=0x"+trap.mcause+" · mepc=0x"+trap.mepc+
          (redirect?" · "+L("CSR 重定向请求","CSR redirect request")+" → 0x"+redirect.pc:"")+
          (saved!=null?" · mcause_r=0x"+saved:""));
      }
      if(!m0.length&&!wideFact)append(detail,"p",null,bus?L("M0 · 本拍无 AXI 活动","M0 · No AXI activity this cycle"):
        observed?L("M0 · 本拍无 AXI 传输","M0 · No channel record at this cycle"):L("SoC · 未采样","SoC · No sample"));
      const claim=irqs.find(item=>item.detail?.id&&item.detail.claimFire);
      for(const item of m0){
        const claimRead=claim&&channelOf(item)==="R"&&targetOf(item,L)==="PLIC"&&
          item.accepted===true&&item.detail?.rdata===claim.detail.id;
        const path=bus?readPath(item,trace,k,L):"";
        const handshake=bus||wide?" · "+channelOf(item)+"VALID=1 · "+channelOf(item)+"READY="+axiPin(item,"ready"):"";
        const line=append(detail,"p",null,transferFact(item,L)+handshake+(path?" · "+path:"")+(claimRead?
          " · CLAIM "+claim.detail.id+" · claimFire=1":""));
        line.dataset.channel=channelOf(item);
        line.dataset.accepted=String(item.accepted);
      }
      if(bus){
        const write=m0.find(item=>item.origin?.channel==="AW");
        if(bus.write)append(detail,"p","socCoreSram",L("16 KiB SRAM · 上升沿写入","16 KiB SRAM · Write on rising edge")+
          " · a_en=1 · a_we=1 · a_idx="+hex(bus.write.index,3)+" · a_ws="+hex(bus.write.lanes,2));
        if(Number.isInteger(bus.memory))append(detail,"p","socCoreMemory",L("写前原值","Pre-edge")+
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
      if(claimed)append(detail,"p",null,L("下一拍","Next captured cycle")+" · T"+sample.absCycles[k+1]+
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
              prior.detail?.wlast===1?L("末拍写数据 (WLAST)","Last write beat"):null].filter(Boolean).join(" · "));
          if(++shown===2)break;
        }
      }
      if(!player.scrubbing)syncQuery();
    }

    let queryTimer=null,lastQueryAt=0;
    function commitQuery(){
      clearTimeout(queryTimer);queryTimer=null;
      const current=new URL(location.href);
      current.searchParams.set("socScene",scene);
      current.searchParams.set("t",cycle);
      current.searchParams.set("lang",L("zh","en"));
      current.searchParams.set("theme",document.documentElement.dataset.theme);
      if(current.href!==location.href){
        lastQueryAt=typeof performance!=="undefined"?performance.now():0;
        history.replaceState(null,"",current);
      }
    }
    function syncQuery(){
      const now=typeof performance!=="undefined"?performance.now():1e9;
      if(player.timer||(lastQueryAt&&now-lastQueryAt<400)){
        if(!queryTimer)queryTimer=setTimeout(commitQuery,400);
      }else commitQuery();
    }

    player.onCycle=(frame,k)=>{oldCycle(frame,k);refresh();};
    const decorate=architecture.decorateNode;
    architecture.decorateNode=(entry,g)=>{decorate(entry,g);if(g.nodeEls.size===1)queueMicrotask(refresh);};
    window.addEventListener("workbench-language",refresh);
    $("themeBtn").addEventListener("click",refresh);
    window.addEventListener("pageshow",refresh);
    refresh();
  }
  return {configure,mount};
}
