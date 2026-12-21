import {widePrograms, checkWideProgram} from "./check_soc_wide_programs.mjs";
import {checkWideSocTraces} from "./check_soc_wide_datapath.mjs";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {readFile} from "node:fs/promises";
import {decodeFrames,describe,scenarios,pair,transfers,apb,command,hex} from "../js/soc-transactions.js?v=wide-programs-1";
import {nodes,windows,slots} from "../js/soc-map.js?v=soc-sta-5";
import {addressConfig,romCapacity,lookupLabel,resolveLookup} from "../js/soc-lessons.js?v=soc-address-a1";
import {placePacket} from "../js/soc-drawing.js?v=drill15-1";

import {coreApbPeers} from "../js/soc-core-apb.js?v=wide-programs-1";
import {adjacentSample,replayGuide} from "../js/soc-replay-guide.js?v=wide-programs-1";
import {handshakeEndpoints,replayMonitors} from "../js/soc-replay.js?v=wide-programs-1";

const peripheralPrograms = {
  "spi-i2c": {cycles:387, issued:102, marks:[25,36,74,86,88,116,117,136,212,221,301,304,305,335,367,383]},
  "dma-tcm": {cycles:414, issued:64, marks:[53,64,72,89,236,238,240,253,286,305,340,341,357,404,410]}
};
const programs = {
  ...peripheralPrograms,
  "uart-hello": {cycles:436, issued:123, marks:[49,90,93,123,255,275,417,432]},
  "gpio-led-irq": {cycles:173, issued:41, marks:[26,35,108,109,110,112,118,138,142,145,164,169]},
  "bus-fault-trap": {cycles:181, issued:45, marks:[36,37,82,91,92,111,156,170,177]}
};
const paths=Object.keys(scenarios);
assert.deepEqual(new Set(paths),new Set([...Object.keys(programs),...widePrograms.flatMap(id=>[id+"-dual",id+"-quad"]),"timer-uart","plic-irq","dma-coherence","nor-sdram","core-datapath","core-datapath-dual","core-datapath-quad"]));
assert.deepEqual(scenarios["core-datapath"],["核心指令流（Single · 32-bit · 214 拍）","Core stream (Single · 32-bit · 214 cycles)"]);
const legacyPaths=paths.filter(name=>!Object.hasOwn(programs,name)&&!name.endsWith("-dual")&&!name.endsWith("-quad"));
const traces=await Promise.all(legacyPaths.map(async name=>{
  const file=new URL("../data/proto-soc/traces/"+name+".json",import.meta.url);
  return JSON.parse(await readFile(file,"utf8"));
}));
const original=new Set(Object.keys(traces[legacyPaths.indexOf("timer-uart")].frames[0].delta));
assert.equal(original.size,264);
const hash=/^[0-9a-f]{64}$/;
function checkPackets(items){
  const occupied=Object.values(nodes).map(n=>({...n}));
  // Conservative port box at the smallest desktop Fit. The browser suite
  // checks all rendered labels including translated text and terminal pads.
  const plic=nodes.plic;
  occupied.push({x:nodes.xbar.x+nodes.xbar.w,y:plic.y+plic.h/2-24,w:34,h:26,id:plic.port});
  for(const {x,y,label,maxWidth=322} of items){
    const w=Math.min(maxWidth,label.length*10+16);
    const a=placePacket({x,y,w,h:26},occupied);
    assert(a,"No lane for "+label);
    a.id=label;
    for(const b of occupied)assert(a.x+a.w<=b.x||a.y+a.h<=b.y||a.x>=b.x+b.w||a.y>=b.y+b.h,label+" overlaps "+b.id);
    occupied.push(a);
  }
}

// Read VALID/READY and the selected PREADY bit directly. A frame may have
// several AXI channels, one APB phase and independent core/IRQ/pin activity.
// A missing target cannot be inferred from another channel on the same master.
assert.deepEqual(handshakeEndpoints({axi:[{m:0,fire:true},{m:0,id:"nor",fire:false}]}),new Set(["core"]));
assert.deepEqual(handshakeEndpoints({axi:[{m:1,fire:true,id:"sram"},{m:1,fire:true,id:"sdram"}]}),
  new Set(["dma","sram","sdram"]));

function checkProtocols({s,t,instructions},model){
  const ends=new Set();
  let count=0;
  for(const m of [0,1]){
    const read=key=>s["m"+m+"."+key];
    const packet=model.captions.find(c=>c.kind==="axi"&&c.label.startsWith("M"+m+" "));
    const valid=["aw","w","b","ar","r"].filter(ch=>read(ch+"valid"));
    assert.equal(!!packet,!!valid.length,t);
    assert.equal(model.waiting.has(m?"dma-xbar":"core-xbar"),!!valid.length&&valid.every(ch=>!read(ch+"ready")),t);
    for(const ch of valid){
      const name=ch.toUpperCase(),fire=!!read(ch+"ready"),response=ch==="r"||ch==="b";
      const e=model.events.find(e=>e.channel?.m===m&&e.channel.ch===name);
      assert(e&&e.kind===(fire?"axi":"axiWait"),t);
      assert.equal(e.channel.endsTransaction,fire&&(ch==="b"||ch==="r"&&!!read("rlast")),t);
      assert.equal(e.channel.returning,response,t);
      assert(e.evidence.includes(name+"VALID=1")&&e.evidence.includes(name+"READY="+Number(fire)),t);
      assert(e.text.includes("M"+m)&&e.text.includes("("+name+")")&&model.now.includes(e.text),t);
      assert(packet.label.includes(name+(fire?"✓":" WAIT")),t);
      if(fire){
        assert(e.text.includes(response?"←":"→"),t);
        ends.add(m?"dma":"core");
        const port=ch==="r"?s["xbar.r_sel"+m]:ch==="aw"||ch==="ar"?s[`xbar.s${m}_${ch}t`]:
          s["xbar.wr_busy"]&&s["xbar.wr_g"]===m?s["xbar.wr_t"]:null;
        if(windows[port])ends.add(windows[port][0]);
      }
      else{
        assert.doesNotMatch(e.text,/←|→|✓/);
        assert(e.text.includes("WAIT")&&model.summary.includes("WAIT"),t);
      }
      count++;
    }
  }
  const sel=s["bridge.psel"],bus=model.bus;
  assert.equal(!!bus,!!sel,t);
  if(sel){
    const ready=!!(s["bridge.pready"]&sel);
    const phase=!s["bridge.penable"]?"setup":ready?"apb":"apbWait";
    const event=model.events.find(e=>e.channel===bus);
    assert.equal(event.kind,phase,t);
    assert.equal(bus.ready,ready,t);
    assert.equal(bus.fire,phase==="apb",t);
    if(phase==="apb"){
      ends.add("bridge");
      for(const [id,slot] of slots)if(sel===(1<<slot))ends.add(id);
    }
    assert.equal(event.text.includes("✓"),bus.fire,t);
    assert(model.now.includes(event.text),t);
    if(!s["bridge.pwrite"]&&!bus.fire)assert.equal(bus.value,null,t);
    count++;
  }
  assert.deepEqual(handshakeEndpoints(model),ends,"handshake endpoints at "+t);
  assert.equal(model.events.filter(e=>e.channel).length,count,t);
  if(count){
    assert.notEqual(model.kind,"idle",t);
    assert.doesNotMatch([...model.notes,model.summary,model.now].join(" "),/总线空闲|bus idle|无总线活动|AXI \/ APB 无活动|No AXI \/ APB activity/i);
  }
  for(const i of instructions)assert(model.events.some(e=>e.kind==="core"&&e.text.includes(i.asm)),t);
  if(!s["nor.nor_cs_n"])assert(model.events.some(e=>e.kind==="pin"&&e.text.includes("NOR")),t);
  if(s["core.trap_valid"]||s["plic.claim_fire"])assert(model.events.some(e=>e.kind==="irq"),t);
}

function checkDma(trace,frames){
  const {ar,aw,r,w,b,concurrent,baseline}=trace.dmaAudit;
  assert.equal(baseline,"dma_coherence: PASS");
  const cfg=frames.map(f=>apb(f.s)).filter(x=>x?.id==="dmactl"&&x.fire&&x.write);
  const [src,dst,len,ctrl]=[0,4,8,12].map(offset=>cfg.find(x=>x.offset===offset).value);
  assert.equal(ctrl,3);assert.equal(len,512);
  assert.equal(ar.length,aw.length);assert.equal(b.length,aw.length);
  assert.equal(r.length,len/4);assert.equal(w.length,len/4);
  for(let i=0;i<ar.length;i++){
    assert.deepEqual(ar[i].slice(1),[src+i*32,7]);
    assert.deepEqual(aw[i].slice(1),[dst+i*32,7]);
    assert(ar[i][0]<r[8*i][0]&&r[8*i+7][0]<aw[i][0]&&w[8*i+7][0]<b[i][0]);
    assert.equal(b[i][1],0);
  }
  for(let i=0;i<r.length;i++){
    assert.equal(r[i][1],w[i][1]);
    assert.equal(r[i][1],(Math.imul(0x9e3779b9,i+1)^0xa5a5)>>>0);
    assert.deepEqual(r[i].slice(2),[+(i%8===7),0]);
    assert.deepEqual(w[i].slice(2),[+(i%8===7),15]);
  }
  for(const {s,t} of frames){
    const hits=transfers(s).filter(e=>e.fire);
    assert.equal(concurrent.includes(t),new Set(hits.map(x=>x.m)).size===2);
    for(const x of hits.filter(x=>x.m===1)){
      const match=trace.dmaAudit[x.ch.toLowerCase()].find(([k])=>t===k);
      assert.equal(match[1],x.value);
    }
    if(s["dma.busy_r"])assert.equal(s["dma.left"],len-b.filter(([k])=>k<t).length*32);
  }
  assert(frames.some(f=>f.s["dma.done_r"]&&f.s["plic.dma_irq"]&&!f.s["dma.left"]));
  assert(frames.some(f=>f.s["core.dbus_write"]&&f.s["core.dbus_addr"]===src&&f.s["core.dbus_ready"]&&f.s["core.dbus_valid"]));
  for(const [op,addr] of [[2,src],[1,dst]])assert(frames.some(({s})=>s["core.dbus_addr"]===addr&&
    s["core.dbus_valid"]&&s["core.dbus_ready"]&&s["core.dbus_cbo"]===op));
}

function checkSampling(trace,frames,index,p,detail,L){
  const {s,t,segment}=frames[index];
  const [first,last]=trace.windows[segment];
  const panel=replayMonitors(trace,frames,index,detail,L);
  const text=panel.replace(/<[^>]+>/g," ");
  assert.doesNotMatch([p.now,p.context,p.follow,p.gap,text].join(" "),/undefined|NaN|null/);
  if(t===last)assert.equal(p.follow,"");
  if(p.follow)assert(t<last&&frames[index+1].t===t+1);
  if(trace.id==="core-datapath"){
    const {write,fetch,aw}=frames[index].datapath;
    if(t===60||t===61||t===62){
      for(const module of ["core","xbar","sram"])
        assert(panel.includes('data-monitor="'+module+'" data-active="true"'));
      assert.match(panel,/data-target="true"><span>0x0f002004/);
      assert.match(detail.summary,/sw t3,4\(s0\)/);
      if(t===60)assert.match(detail.summary,/M0 AW ✓ → 16 KiB SRAM 0x0f002004.*M0 W WAIT/);
      if(t===61)assert.match(detail.summary,/\(W\) ✓ → 16 KiB SRAM.*0x00000015.*AW T60 0x0f002004.*WSTRB=0xf/);
      if(t===62)assert.match(p.now,/\(B\) ✓ ← 16 KiB SRAM.*SRAM\[0x0f002004\]=0x00000015/);
    }
    assert.deepEqual(fetch,s["icache.ibus_fire"]?{address:s["icache.ibus_addr"],hit:!!s["icache.hit"]}:null);
    const reportLabel=L("0x0f002000 · PASS 结果字","0x0f002000 · Report");
    assert(text.includes(reportLabel));
    assert.equal(text.replace(reportLabel,"").includes("PASS"),s["sram.mem_2000"]===1,"pre-edge report T"+t);
    assert.equal(!!write,!!(s["sram.a_en"]&&s["sram.a_we"]&&s["sram.a_ws"]));
    for(const x of detail.axi){
      if(x.ch!=="W"&&x.ch!=="B")continue;
      if(!s["xbar.wr_busy"]){
        assert(!x.fire&&!x.aw&&!aw&&x.target===null,"ungranted W at T"+t);
        continue;
      }
      assert(x.aw&&x.aw.t<t&&x.aw.address===s["core.dbus_addr"]&&x.target===2);
      const origin=frames[x.aw.t].s;
      assert(origin["m0.awvalid"]&&origin["m0.awready"]&&origin["m0.awaddr"]===x.aw.address);
    }
    if(write){
      assert(aw&&write.address===aw.address&&s["m0.wvalid"]&&s["m0.wready"]);
      assert.deepEqual(detail.summary.match(/WSTRB=0x[0-9a-f]+/g),["WSTRB="+hex(s["m0.wstrb"],1)]);
      assert.equal(write.data,s["m0.wdata"]);
      assert.equal(write.lanes,s["m0.wstrb"]<<(write.address&4));
      const key="sram.mem_"+(write.address-0x0f000000).toString(16);
      assert(p.now.includes("SRAM["+hex(write.address)+"]="+hex(s[key])));
      assert(p.follow.includes("SRAM["+hex(write.address)+"]="+hex(frames[index+1].s[key])));
      assert.equal(p.follow.includes("PASS"),write.address===0x0f002000);
    }
  }
  if(trace.id==="timer-uart"){
    if(t===39754){
      assert.match(p.now,/0x000095d4.*mtimecmp\[31:0\].*4294967295.*38356/);
      assert.equal(pair(s,"clint.mtimecmp"),4294967295n);
      assert.equal(pair(frames[index+1].s,"clint.mtimecmp"),38356n);
      assert.match(p.follow,/mtimecmp=38356.*MTIP=1/);
      assert.equal(s["core.irq_timer"],0);
    }
    if(t===98902){
      assert.match(text,L(/非回环 THR.*TX BUSY.*引脚.*PASS/s,/Non-loopback THR.*TX BUSY.*pending on TX.*PASS/s));
      assert.equal(s["uart.tx_busy"],0);
    }
  }
  if(trace.id==="plic-irq"){
    if(t===56138||t===71083){
      assert.match(p.now,t===56138?/CLAIM.*Pending=1.*Claim=0/:/COMPLETE.*Claim=1/);
      assert.match(p.follow,t===56138?/Pending=0.*Claim=1/:/Claim=0/);
    }
    if(t===68669||t===68670){
      assert.match(p.context,L(/0x41.*4 个字节通道.*lbu.*零扩展/,/0x41.*four byte lanes.*lbu zero-extends/));
      if(t===68669){
        assert.match(p.now,/PRDATA=0x41414141.*RX FIFO=1/);
        assert.match(p.follow,/RX FIFO=0.*IRQ1=0.*Claim=1/);
      }else assert.match(p.now,/CPU\(M0\).*0x41414141.*RX FIFO 1 → 0.*IRQ1=0.*Claim=1/);
    }
  }
  if(trace.id==="dma-coherence"){
    if(t===48026){
      assert.match(text,L(/512 B · 未装载/,/512 B · Not loaded/));
      assert.match(p.context,/CTRL.*1.*3.*IRQ6.*STATUS.BUSY/);
      assert.match(p.follow,/BUSY=1.*left=512 B/);
    }
    if(s["dma.busy_r"]&&!s["dma.chunk"]){
      assert.equal(s["m1.arvalid"],0);
      assert.match(text,L(/待计算/,/Pending/));
    }
    if(t===48027)assert.match(text,/512 B · 512 B/);
    if(t===48028)assert.match(text,L(/当前突发\s+8 字/,/Current burst\s+8 words/));
    if(t===48105)assert.match(p.context,/Xbar.*STATUS.*DMA/);
    if(t===51292)assert.match(p.context,L(/cbo.inval/,/Invalidate the destination/));
    if(t===48881){
      assert.match(p.now,/IRQ6=1.*PLIC enable=0.*irq_external=0/);
      assert(!detail.edges.some(e=>e.id==="plic-core"));
      assert.equal(s["core.trap_valid"],0);
    }
    if(t===48887||t===48888){
      assert.match(p.now,t===48887?/APB.*STATUS = 0x00000002/:/CPU\(M0\).*← APB Bridge.*0x00000002/);
      assert.match(p.now,/STATUS=2.*BUSY=0.*DONE=1.*ERR=0/);
    }
  }
  if(trace.id==="nor-sdram"){
    const signals=["nor.nor_cs_n","nor.nor_sck","sdram.sdram_ras_n","sdram.sdram_cas_n","sdram.sdram_we_n"];
    const order=text.indexOf("NOR ·")<text.indexOf("SDRAM ·")?signals:signals.slice(2).concat(signals.slice(0,2));
    const n=Math.min(16,t-first+1),samples=frames.slice(index-n+1,index+1);
    const paths=Array.from(panel.matchAll(/<path d="([^"]+)"/g),m=>m[1]);
    assert.equal(paths.length,5);
    assert.match(text,L(/−15.*−10.*−5.*本拍.*低有效/s,/−15.*−10.*−5.*Now.*active low/s));
    for(const [i,path] of paths.entries()){
      assert(path.startsWith("M"+12*(16-n)+" "));
      const levels=Array.from(path.matchAll(/(15|3)h12/g),m=>+(m[1]==="3"));
      assert.deepEqual(levels,samples.map(f=>f.s[order[i]]));
    }
    if(t===622159)assert.match(p.now+" "+text,/Bank 0 · A10=0.*Bank 0 · A10=0/s);
    if(t===622159||t===622341)assert.match(p.gap,/182.*143/);
  }
}

const bursts=new Set();
for(const [index,trace] of traces.entries()){
  const datapath=trace.id==="core-datapath";
  const sigs=datapath?new Set(Object.keys(trace.frames[0].delta)):original;
  if(datapath){
    assert.equal(sigs.size,282);
    for(const key of original)assert(sigs.has(key),key);
    assert.deepEqual(trace.windows,[[0,trace.cycles-1]]);
    assert.deepEqual([trace.parameters.SRAM_AW,trace.parameters.SRAM_CACHED],[14,0]);
  }
  assert.equal(trace.id,legacyPaths[index]);
  assert.equal(trace.schema,"proto-soc-replay/v1");
  assert.equal(trace.soc,"1b76001fa6293f4de9ac0cd3bb10e0ae4dc4e678");
  assert.equal(trace.core,"6347db3f710ded93924461f94d4d3d599018920a");
  assert.equal(trace.result,datapath?"PASS":"HIT GOOD TRAP");
  assert.equal(trace.sample,"pre-rising-edge");
  const config=addressConfig("replay",null,trace);
  assert.equal(romCapacity(config),8192);
  assert.equal(config.romSource,"inherited");
  assert(!Object.hasOwn(trace.parameters,"BOOTROM_AW"));
  const other={...trace,soc:"unknown"};
  assert.equal(romCapacity(addressConfig("replay",null,other)),null);
  for(const t of [trace,other]){
    const explicit={...t,parameters:{...t.parameters,BOOTROM_AW:12}};
    assert.equal(romCapacity(addressConfig("replay",null,explicit)),4096);
  }
  assert.equal(romCapacity(addressConfig("replay",null,{...trace,flags:trace.flags+" -GBOOTROM_AW=10"})),null);
  assert(Object.keys(trace.elf).length);
  for(const h of [trace.source_sha256,trace.stimulus_sha256,trace.image_sha256,trace.log_sha256,...Object.values(trace.elf)])assert.match(h,hash);
  for(const [key,n] of Object.entries({CORE_AXI_DW:32,ICACHE_KB:4,DCACHE_KB:4,SRAM_SP:1,
    SDRAM_CTRL:1,SDRAM_DQ:16,WSRAM_AW:0,EXTERNAL_SDRAM:0}))assert.equal(trace.parameters[key],n);
  const tx=Buffer.from(trace.uart.map(([,v])=>v));
  assert.equal(tx.toString(),trace.uartText);
  if(datapath)assert.deepEqual(trace.uart,[]);
  else assert.match(trace.uartText,/: PASS\r?\n$/);
  assert.equal(createHash("sha256").update(tx).digest("hex"),trace.uart_sha256);
  const bytes=new Map(trace.uart);
  assert.equal(bytes.size,trace.uart.length);
  const frames=decodeFrames(trace),seen=new Map(frames.map(f=>[f.t,f.s]));
  // Neither an adjacent array index nor an adjacent timestamp alone suffices.
  assert.equal(adjacentSample([frames[0],frames[2]],0,1),null);
  assert.equal(adjacentSample([frames[0],{...frames[1],segment:1}],0,1),null);
  assert(frames.length>=200&&frames.length<=450);
  assert.equal(trace.start_cycle,frames[0].t);assert.equal(trace.end_cycle,frames.at(-1).t);
  assert.deepEqual(frames.map(f=>f.t),trace.windows.flatMap(([a,b])=>Array.from({length:b-a+1},(_,i)=>a+i)));
  assert(trace.bookmarks.length>=4&&trace.bookmarks.length<=6);
  const marks=trace.bookmarks.map(b=>b[0]).sort((a,b)=>a-b);
  for(const lang of [(zh,en)=>zh,(zh,en)=>en]){
    const guide=replayGuide(trace,frames,lang);
    assert.deepEqual(guide.windows.map(w=>[w.first,w.last]),trace.windows);
    assert.deepEqual(guide.phases.map(p=>p.t),marks);
    // The oracle uses only raw bookmark times, independent of window and frame indices.
    for(const [index,frame] of frames.entries()){
      const {t,segment}=frame,detail=describe(frame,lang);
      if(trace.id==="nor-sdram"&&t===80726){
        assert(frame.instructions.some(op=>op.pc===0x200005c0&&op.asm.startsWith("lw ")));
        assert.equal(frame.s["core.dbg_fetch_pc"],0x200005cc);
        for(const addr of ["0x200005c0","0x200005cc"])
          assert(lookupLabel(resolveLookup(addr),config,lang).includes(lang("范围内","In range")));
      }
      for(const {channel,evidence} of detail.events){
        if(!channel?.beats)continue;
        const len=frame.s["m"+channel.m+"."+channel.ch.toLowerCase()+"len"]+1;
        assert.equal(channel.beats,len);
        assert(evidence.split(" · ").includes(len+lang(" 拍",len===1?" beat":" beats")),evidence);
        if(!datapath)bursts.add(len);
      }
      const p=guide.reading(frame,detail),expected=marks.find(m=>m>t);
      checkSampling(trace,frames,index,p,detail,lang);
      const reached=marks.filter(m=>m<=t).at(-1);
      assert.equal(p.current?.t,reached);
      assert.equal(p.previous?.t,marks.filter(m=>m<t).at(-1));
      assert.equal(p.next?.t,expected);
      assert.equal(frames[p.forward.index].t,expected??marks[0]);
      assert.equal(p.exact,marks.includes(t));
      assert.equal(p.reference?.t,marks.includes(t)?undefined:reached);
      const {first,last,start,end}=guide.windows[segment];
      assert(first<=t&&t<=last);
      assert.equal(frames[start].t,first);
      assert.equal(frames[end].t,last);
      assert.equal(Boolean(p.jump),expected>last);
      assert(p.title.startsWith(p.current?.title??lang("启动准备中","Before phase 1")));
      assert.doesNotMatch(p.title,/T[\d,]+|微调|undefined/);
      assert(p.context&&p.now&&detail.notes.some(note=>p.now.startsWith(note)));
      if(expected!=null){
        assert(p.watch.includes(p.next.title));
        assert(p.watch.endsWith("T"+expected.toLocaleString("en-US")));
      }else assert.equal(p.watch,lang("已到达最后一个关键事件。","Last key event reached."));
      if(trace.id==="timer-uart"&&t===39755){
        assert.match(p.now,/MTIP/);
        assert.match(p.watch,/CPU/);
        assert.doesNotMatch(p.watch,/MTIP/);
      }
      if(trace.id==="dma-coherence"&&t===45602){
        assert.match(p.now,/NOR Controller/);
        assert.doesNotMatch(p.context+p.now,/已配置|configured|programmed/i);
      }
    }
  }
  // Verify each teaching cut against handshakes, not just its timestamp.
  const store=(addr,value,strb)=>s=>s["m0.wvalid"]&&s["m0.wready"]&&s["m0.wlast"]&&
    s["xbar.wr_busy"]&&s["xbar.wr_g"]===0&&s["xbar.wr_t"]===2&&s["sram.w_fire"]&&
    s["core.dbus_addr"]===addr&&s["m0.wdata"]===value&&s["m0.wstrb"]===strb;
  const checks={
    "core-datapath":[s=>s["m0.arvalid"]&&s["m0.arready"]&&s["m0.arid"]===1&&s["m0.araddr"]===0x0f000000,
      store(0x0f002004,21,15),
      s=>s["icache.ibus_fire"]&&s["icache.hit"]&&s["icache.ibus_addr"]===0x0f000094&&!s["m0.arvalid"],
      store(0x0f002008,0xffffff04,3),
      s=>s["core.csr_retire"]&&s["core.csr_valid"]&&s["core.dispatch_fire"]&&s["core.inst_addr"]===0x0f00006c,
      store(0x0f002000,1,15)],
    "timer-uart":[s=>s["clint.wr_addr"]===0x4000&&s["xbar.w_fire"],s=>s["core.irq_timer"]&&s["core.trap_valid"],
      s=>s["core.dispatch_fire"]&&s["core.inst_addr"]===0x30000080,s=>!s["clint.wr_addr"]&&s["xbar.w_fire"]&&s["m0.wdata"]===1,
      s=>s["core.irq_software"]&&s["core.trap_valid"],s=>s["uart.thr_wr"]&&!s["uart.loopback"]],
    "plic-irq":[s=>s["plic.uart_irq"],s=>s["core.irq_external"]&&s["core.trap_valid"],s=>s["plic.claim_fire"],
      (s,t)=>!s["plic.uart_irq"]&&seen.get(t-1)["plic.uart_irq"],s=>s["plic.wr_complete"]&&s["plic.w_fire"]],
    "dma-coherence":[s=>s["core.dbus_write"]&&s["core.dbus_ready"],s=>s["core.dbus_cbo"]===2&&s["core.dbus_ready"],
      s=>s["dma.start"],(s,t)=>trace.dmaAudit.concurrent.includes(t),s=>s["plic.dma_irq"]&&s["dma.done_r"],
      s=>s["core.dbus_cbo"]===1&&s["core.dbus_ready"]],
    "nor-sdram":[s=>s["m0.araddr"]===0x30000000&&s["xbar.ar_fire"],s=>s["nor.owner_xip"]&&!s["nor.nor_cs_n"]&&s["nor.state"]===2,
      ...["WR","RD","PRE","REF"].map(op=>s=>command(s)===op)]
  }[trace.id];
  assert.equal(trace.bookmarks.length,checks.length);
  for(const [j,[t,zh,en]] of trace.bookmarks.entries())assert(zh&&en&&checks[j](seen.get(t),t),trace.id+" T"+t);
  for(const [i,f] of frames.entries()){
    const {s,t,instructions}=f,prev=frames[i-1]?.s;
    assert(t<trace.cycles&&(!i||t>frames[i-1].t));
    if(f.start)assert.deepEqual(new Set(Object.keys(s)),sigs);
    for(const [k,v] of Object.entries(trace.frames[i].delta)){
      if(k==="bridge.prdata"&&!s["bridge.psel"])assert.equal(v,null);
      else assert(sigs.has(k)&&Number.isInteger(v)&&v>=0&&v<=0xffffffff);
    }
    assert.equal(s["bridge.prdata"]===null,!s["bridge.psel"]);
    assert.equal(instructions.filter(a=>a.stage==="retire").length,s["core.retire_cnt"]);
    for(const op of instructions){
      assert(op.asm&&op.issue<=t&&op.pc%4===0);
      if(seen.has(op.issue)){
        const a=seen.get(op.issue);
        assert(a["core.dispatch_fire"]&&a["core."+op.unit+"_valid"]);
        assert.equal(op.pc,a["core.inst_addr"]);assert.equal(op.word,a["core.inst_bits"]);
      }
    }
    if(!f.start){
      assert.equal(s["core.dbg_minstret"],prev["core.dbg_minstret"]+prev["core.retire_cnt"]);
      assert.equal(s["core.dbg_mcycle"],datapath&&prev["reset.rst_core"]?0:prev["core.dbg_mcycle"]+1);
      assert.equal(pair(s,"clint.mtime"),datapath&&prev["reset.rst"]?0n:pair(prev,"clint.mtime")+1n);
    }
    assert.equal(bytes.get(t),s["uart.thr_wr"]&&!s["uart.loopback"]?s["uart.wbyte"]:undefined);
    assert.equal(s["core.irq_timer"],+(pair(s,"clint.mtime")>=pair(s,"clint.mtimecmp")));
    assert.equal(s["core.irq_software"],s["clint.msip"]);
    let win=0,priority=s["plic.threshold"];
    for(let n=1;n<=8;n++){
      const p=s["plic.prio"+n];
      if((s["plic.pending"]&s["plic.enable"]&(1<<(n-1)))&&p>priority){priority=p;win=n;}
    }
    assert.equal(win,s["plic.best_id"]);assert.equal(+!!win,s["core.irq_external"]);
    if(s["plic.claim_fire"]){
      assert.equal(s["m0.rdata"],win);
      assert(seen.get(t+1)["plic.claimed"]&(1<<(win-1)));
    }
    if(s["plic.wr_complete"]&&s["plic.w_fire"])assert(!(seen.get(t+1)["plic.claimed"]&(1<<(s["m0.wdata"]-1))));
    const pins=["cs","ras","cas","we"].reduce((acc,p)=>acc*2+s["sdram.sdram_"+p+"_n"],0);
    assert.equal(pins,s["sdram.cmd_r"]);
    const hits=transfers(s).filter(x=>x.fire);
    for(const ch of ["AR","AW","W","B"])assert.equal(s["xbar."+ch.toLowerCase()+"_fire"],hits.filter(x=>x.ch===ch).length);
    for(const x of hits){
      assert(x.id&&x.target<8);
      if(x.ch==="AR"||x.ch==="AW"){
        const [id,base,mask]=windows[x.target];
        const value=a=>parseInt(a.replaceAll("_",""),16);
        assert.equal((x.value&value(mask))>>>0,value(base),id);
        assert.equal(x.m,s[x.ch==="AR"?"xbar.ar_g":"xbar.w_g"]);
      }
    }
    if(s["bridge.psel"])assert(apb(s).id);
    for(const L of [(zh,en)=>zh,(zh,en)=>en]){
      const model=describe(f,L);
      assert(!/undefined|NaN/.test(model.notes.join(" ")));
      assert(model.summary&&!/undefined|NaN/.test(model.summary));
      checkProtocols(f,model);
      if(trace.id==="dma-coherence"){
        if(t===36825){
          assert.match(model.summary,/M0 AW ✓ → SDRAM.*M0 W WAIT/);
          assert.equal(model.axi.find(x=>x.ch==="W").target,null);
        }
        if(t===36826)assert.equal(model.kind,"axiWait");
        if(t===48058)assert.match(model.summary,/SETUP.*STATUS.*M1 W WAIT/);
        if(t===48105)assert.match(model.summary,/M0 R ✓ ← APB Bridge 0x00000001.*M1 R ✓ ← SDRAM 0xe3773e35/);
      }
      if(trace.id==="timer-uart"&&t===98888)assert.equal(model.kind,"setup");
      if(trace.id==="plic-irq"&&t===56138)assert.match(model.summary,/CLAIM.*IRQ1.*M0 R ✓ ← PLIC 0x00000001/);
      checkPackets(model.captions);
    }
  }
  const any=predicate=>assert(frames.some(({s})=>predicate(s)),String(predicate));
  if(trace.id==="timer-uart"){
    for(const [offset,cause] of [[0x4000,7],[0,3]]){
      any(s=>s["clint.wr_addr"]===offset&&transfers(s).some(x=>x.fire&&x.ch==="W"&&x.id==="clint"));
      any(s=>s["core.trap_valid"]&&s["core.trap_mcause"]===0x80000000+cause);
    }
    any(s=>s["uart.thr_wr"]&&apb(s)?.fire);
  }
  if(trace.id==="plic-irq"){
    any(s=>s["plic.uart_irq"]&&s["core.irq_external"]&&s["core.trap_valid"]);
    any(s=>s["plic.claim_fire"]);any(s=>s["plic.wr_complete"]&&s["plic.w_fire"]);
  }
  if(trace.id==="dma-coherence")checkDma(trace,frames);
  if(trace.id==="nor-sdram"){
    for(const op of ["ACT","WR","RD","PRE","REF"])any(s=>command(s)===op);
    for(const n of [0,1])any(s=>s["nor.owner_xip"]&&!s["nor.nor_cs_n"]&&s["nor.nor_sck"]===n);
    any(s=>transfers(s).some(x=>x.ch==="AR"&&x.fire&&x.value===0x30000000));
  }
  console.log(trace.id,trace.cycles,"cycles ·",frames.length,"frames ·",sigs.size,"fields ·",bytes.size,"UART bytes");
}
assert(bursts.has(1)&&[...bursts].some(n=>n>1));
// The captures have no APB waits. Isolate P0 and P14 from all other slaves
// without changing the source samples or treating SETUP as a completed read.
for(const slot of [0,14]){
  const sel=1<<slot;
  const original=traces.flatMap(decodeFrames).find(({s})=>s["bridge.psel"]===sel&&
    s["bridge.penable"]&&!s["bridge.pwrite"]&&!transfers(s).length);
  assert(original);
  for(const [enable,ready,kind] of [[0,0xffff,"setup"],[1,0xffff^sel,"apbWait"],[1,sel,"apb"]]){
    const frame={...original,s:{...original.s,"bridge.pready":ready,"bridge.penable":enable}};
    for(const lang of [zh=>zh,(_,en)=>en]){
      const result=describe(frame,lang);
      assert.equal(result.kind,kind);
      checkProtocols(frame,result);
      if(kind==="apbWait")assert(result.captions.some(x=>x.label.includes("WAIT")));
    }
  }
}
console.log("APB P0/P14 · isolated setup, wait and completion checks passed (zh/en)");

await checkWideSocTraces(widePrograms,(wide,transfers)=>{
  checkWideProgram(wide,transfers);
  const {trace,program,id}=wide;
  // Also exercise a metadata-only export without modifying the capture.
  const metaOnly={...trace};
  for(const key of ["uart","txdFrames","gpioStimulus","pinStimulus"])delete metaOnly[key];
  const frames=decodeFrames(metaOnly);
  const absCycles=frames.map(f=>f.t);
  const peers=coreApbPeers({...trace,meta:{...trace.meta,absCycles,windows:[[0,frames.length-1]]}});
  for(const [i,{s}] of frames.entries()){
    const bus=apb(s);
    assert.equal(!!peers[i],!!bus,id+" APB T"+i);
    if(bus)assert.equal(peers[i].accepted,bus.fire);
  }
  const marks=trace.bookmarks.map(([t])=>t);
  const events=new Set(trace.eventBookmarks.map(([t])=>t));
  assert.equal(marks.length,6);
  for(const lang of [zh=>zh,(_,en)=>en]){
    const guide=replayGuide(trace,frames,lang);
    assert.deepEqual(guide.phases.map(p=>p.t),marks,id);
    const story=[guide.intro,...guide.phases.flatMap(p=>[p.title,p.why])].join(" ");
    assert.doesNotMatch(story,/undefined|NaN/,id);
    for(const [,t] of story.matchAll(/T(\d+)/g))assert(events.has(Number(t)),id+" unexpected T"+t);
    for(const [i,f] of frames.entries()){
      assert.equal(f.program,program);
      const detail=describe(f,lang),read=guide.reading(f,detail);
      const html=replayMonitors(trace,frames,i,detail,lang);
      assert.match(html,/AXI Downsizer/);
      assert.match(html,trace.meta.coreArch==="dual"?/Dual-Issue/:/Quad-Issue/);
      assert.equal((html.match(/data-stage=/g)??[]).length,5);
      for(const line of [read.title,read.now,read.context,read.follow,read.watch,html]){
        assert(line,id+" T"+f.t);
        assert.doesNotMatch(line,/undefined|NaN/,id+" T"+f.t);
      }
      if(program==="uart-hello"){
        assert.equal(f.consoleText,String.fromCharCode(...trace.uart.filter(([t])=>t<=i).map(([,v])=>v)));
        if(i===marks[2])assert.equal(f.tx.bit,0);
      }
      if(program==="gpio-led-irq"&&i===marks[3])assert.match(read.now,/CLAIM=3/);
      if(program==="bus-fault-trap"&&[marks[0],marks[2]].includes(i))
        assert.equal(detail.fault.code,i===marks[0]?"DECERR":"SLVERR");
      if(id==="bus-fault-trap-quad"&&i===29)assert.match(read.follow,/T30.*mcause=5/);
      if(f.tcm?.fetch)assert(read.follow.includes("0x"+frames[i+1].s["tcm.itcm_rdata"].padStart(trace.meta.coreAxiDw/4,"0")));
      if(id==="dma-tcm-quad"&&[224,225].includes(i)){
        assert.equal(f.tcm.refill.t,221);
        assert.match(read.now,/ITCM.*SRAM.*T221/);
        assert(!f.ds.wide.some(c=>c.ch==="AR"));
      }
    }
  }
});

// Check the presentation against the native program's retired branch,
// independently of the B-immediate decoder used for the replay guide.
for(const arch of ["dual","quad"]){
  const id="core-datapath-"+arch;
  const load=async dir=>JSON.parse(await readFile(new URL("../data/proto-soc/"+dir+"/"+id+".json",import.meta.url)));
  const soc=await load("traces"),core=await load("core-traces");
  const frames=decodeFrames(soc);
  const branch=core.instructions.find(i=>i.retired&&i.asm.startsWith("bne ")&&parseInt(i.nextPc,16)<parseInt(i.pc,16));
  const zh=(zh,en)=>zh;
  const marks=replayGuide(soc,frames,zh).phases;
  assert.equal(marks.length,6);
  const hit=frames[marks[2].index];
  assert(hit.t>=branch.dispatch&&hit.t<=branch.complete);
  assert.equal(hit.datapath.fetch.address,parseInt(branch.nextPc,16));
  assert(hit.datapath.fetch.hit);
  const word=frames[marks[1].index];
  assert.equal(word.ds.mask,"0xf0 → 0xf");
  assert(word.ds.requests.some(r=>r.ch==="AW"&&r.t<word.t&&r.size===2&&r.len===0&&r.address===0x0f002004));
  for(const frame of frames){
    for(const [prefix,side] of [["s","wide"],["m","narrow"]]){
      for(const ch of ["AR","R","AW","W","B"]){
        const key="ds."+prefix+"_"+ch.toLowerCase();
        assert.equal(frame.ds[side].some(c=>c.ch===ch&&c.fire),!!(frame.s[key+"valid"]&&frame.s[key+"ready"]));
      }
    }
  }
  console.log(id,marks.map(m=>m.t),"loop",hex(hit.datapath.fetch.address));
}

const reference = traces.find(trace => trace.id === "core-datapath");
const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");
const fire = (s, ch) => s["m0."+ch+"valid"] && s["m0."+ch+"ready"];
const sharedSimulator = new Set(), peripheralSimulator = new Set();

for (const [id,{cycles,issued,marks}] of Object.entries(programs)) {
  const peripheral = Object.hasOwn(peripheralPrograms,id);
  const trace = JSON.parse(await readFile(new URL("../data/proto-soc/traces/"+id+".json",import.meta.url)));
  assert.equal(trace.id,id);
  for (const k of ["schema","parameters","soc","core","flags","boot","sample","result"])
    assert.deepEqual(trace[k],reference[k],id+" "+k);
  assert.deepEqual([trace.start_cycle,trace.end_cycle,trace.cycles,trace.frames.length],[0,cycles-1,cycles,cycles]);
  assert.deepEqual(trace.windows,[[0,cycles-1]]);
  assert.deepEqual(trace.bookmarks.map(([t])=>t),marks);
  for (const [,zh,en] of trace.bookmarks) assert(zh && en && zh!==en);
  assert.equal(trace.source,"tools/soc/"+id+".S");
  assert.equal(trace.source_sha256,sha256(await readFile(new URL("./soc/"+id+".S",import.meta.url))));
  assert.equal(trace.stimulus_sha256,trace.source_sha256);
  assert.deepEqual(Object.keys(trace.elf),[id+".elf"]);
  for (const h of [trace.elf[id+".elf"],trace.image_sha256,trace.log_sha256,trace.raw_sha256,trace.simulator_sha256])
    assert.match(h,hash);
  (peripheral ? peripheralSimulator : sharedSimulator).add(trace.simulator_sha256);

  const frames=decodeFrames(trace);
  for(const lang of [zh=>zh,(_,en)=>en]){
    const guide=replayGuide(trace,frames,lang);
    assert.equal(guide.phases.length,6);
    assert(guide.phases.every(p=>marks.includes(p.t)));
    for(const [index,frame] of frames.entries()){
      const detail=describe(frame,lang);
      const {now,follow,context,watch}=guide.reading(frame,detail);
      assert(now&&follow&&context&&watch);
      const panel=replayMonitors(trace,frames,index,detail,lang);
      assert.doesNotMatch(panel,/undefined|NaN/);
      if(id==="spi-i2c"){
        const {s}=frame;
        assert.equal(detail.edges.some(e=>e.id==="sd-spi"),!(s["spi.spi_ss_n"]&1));
        assert.equal(detail.edges.some(e=>e.id==="plic-core"),!!s["core.irq_external"]);
        for(const key of ["spi","i2c"])
          assert.equal(detail.edges.some(e=>e.id===key+"-plic"),!!s["plic."+key+"_irq"]);
        if(index===301)assert(panel.includes("NACK")&&panel.includes("RxACK=0"));
        if(index===302)assert(panel.includes("RxACK=1"));
      }
      if(id==="dma-tcm"){
        const {s,tcm}=frame;
        assert.equal(detail.edges.some(e=>e.id==="tcm-core"),!!s["tcm.ext_valid"]);
        if(tcm.external)assert(detail.captions.some(c=>c.kind==="tcm"&&c.label.includes(tcm.target)));
        assert.equal(tcm.returned,[341,344,347,350].includes(index));
        if(tcm.returned)assert(panel.includes(hex(s["tcm.ext_rdata"])));
        if(tcm.fetch||tcm.load)assert(!detail.axi.some(x=>!x.m));
      }
      if(id==="uart-hello")assert.equal(frame.consoleText,String.fromCharCode(...trace.uart.filter(([t])=>t<=index).map(([,v])=>v)));
      if(id==="gpio-led-irq")assert.equal(detail.edges.some(e=>e.id==="plic-core"),!!frame.s["core.irq_external"]);
      if(id==="bus-fault-trap")assert.equal(detail.fault?.code,({36:"DECERR",90:"SLVERR",91:"SLVERR"})[index]);
    }
  }
  const states = frames.map(({t,s,segment},i)=>{
    assert.equal(t,i);
    assert.equal(segment,0);
    assert.equal(Object.keys(s).length,peripheral?320:291);
    assert.equal(s["straps.boot_vector"],0x0f000000);
    assert.equal(s["reset.reset_vector"],0x0f000000);
    assert.equal(s["reset.rst_core"],Number(t<2));
    assert.equal(s["reset.rst"],Number(t<2));
    assert.equal(s["straps.rst_n"],1);
    assert.equal(s["sram.mem_2000"],Number(t>=cycles-3),id+" PASS T"+t);
    if (id!=="gpio-led-irq") assert.equal(s["gpio.gpio_in"],0);
    return s;
  });
  const times = test => states.flatMap((s,t)=>test(s,t)?[t]:[]);
  const pins = (t,expected) => {
    for (const [key,value] of Object.entries(expected))
      assert.equal(states[t][key],value,id+" T"+t+" "+key);
  };
  const handshake = (t,ch,expected) => {
    assert(fire(states[t],ch),id+" T"+t+" "+ch);
    pins(t,expected);
  };
  assert.equal(times(s=>s["core.dispatch_fire"]).length,issued);
  handshake(4,"ar",{"m0.araddr":0x0f000000,"m0.arid":1,"xbar.s0_art":2});
  handshake(cycles-5,"aw",{"m0.awaddr":0x0f002000,"xbar.s0_awt":2});
  handshake(cycles-4,"w",{"m0.wdata":1,"m0.wstrb":15,"sram.w_fire":1,"sram.w_addr":0x2000,
    "sram.a_en":1,"sram.a_we":1,"sram.a_idx":0x400,"sram.a_ws":15,"sram.a_wd":1});
  handshake(cycles-3,"b",{"m0.bresp":0,"core.lsu_store_retire":1});
  const faults = id==="bus-fault-trap", gpio = id==="gpio-led-irq";
  assert.deepEqual(times(s=>s["core.trap_valid"]),faults?[37,92]:gpio?[112]:[]);
  assert.deepEqual(times(s=>fire(s,"r")&&s["m0.rresp"]),faults?[36]:[]);
  assert.deepEqual(times(s=>fire(s,"b")&&s["m0.bresp"]),faults?[91]:[]);
  assert.deepEqual(times(s=>s["core.dispatch_fire"]&&s["core.inst_bits"]===0x30200073),
    faults?[82,111]:gpio?[145]:[]);
  const writes = times(s=>s["uart.thr_wr"]).map(t=>[t,states[t]["uart.wbyte"]]);
  assert.deepEqual(trace.uart,writes);
  assert.equal(trace.uartText,String.fromCharCode(...writes.map(([,v])=>v)));
  assert.equal(trace.uartText,id==="uart-hello"?"HI\n":"");
  assert.equal(trace.uart_sha256,sha256(trace.uartText));

  if (peripheral) {
    checkPeripheralProgram(trace,states,times,pins,handshake);
  } else if (id==="uart-hello") {
    assert.deepEqual(writes,[[90,72],[123,73],[275,10]]);
    const accesses = times(s=>s["bridge.psel"]===1 && s["bridge.penable"] && (s["bridge.pready"]&1));
    const stores = accesses.filter(t=>states[t]["bridge.pwrite"]);
    assert.deepEqual(stores,[25,33,40,48,90,123,275]);
    for (const [t,offset,value] of [[25,3,128],[33,0,1],[40,1,0],[48,3,3],...writes.map(([t,v])=>[t,0,v])])
      pins(t,{"bridge.paddr":offset,"bridge.pwdata":value*2**(8*offset),"bridge.pstrb":1<<offset});
    for (const t of [33,40,48]) pins(t,{"uart.lcr":128});
    pins(49,{"uart.dll":1,"uart.dlm":0,"uart.lcr":3});
    for (const [t] of writes) {
      pins(t,{"uart.thr_push":1,"uart.loopback":0,"uart.lcr":3,"uart.dll":1,"uart.dlm":0});
      const poll = accesses[accesses.indexOf(t)-1];
      pins(poll,{"bridge.paddr":5,"bridge.pwrite":0});
      assert(states[poll]["uart.lsr"]&32);
      assert(states[poll]["bridge.prdata"]&0x2000);
    }
    // Independently check every sampled clock of the 8N1 wire, LSB first.
    // The last frame is partial. No stop bit is asserted outside the window.
    assert.deepEqual(trace.txdFrames,[
      {byte:72,start:93,stop:237,complete:true},
      {byte:73,start:255,stop:399,complete:true},
      {byte:10,start:417,stop:null,complete:false}
    ]);
    const wire = new Array(cycles).fill(1);
    for (const {byte,start,complete} of trace.txdFrames) {
      pins(start-1,{"uart.uart_txd":1});
      for (let i=0;i<160 && start+i<cycles;i++) {
        const bit = Math.floor(i/16);
        wire[start+i] = bit===0 ? 0 : bit===9 ? 1 : (byte >> (bit-1)) & 1;
        pins(start+i,{"uart.tx_busy":1});
      }
      if (complete) pins(start+160,{"uart.tx_busy":0});
    }
    assert.deepEqual(states.map(s=>s["uart.uart_txd"]),wire);
  } else if (gpio) {
    assert.deepEqual(trace.gpioStimulus,{pin:"gpio_in[0]",waitDispatch:105,rise:108,fall:116});
    for (const [t,s] of states.entries()) {
      assert.equal(s["gpio.gpio_in"],Number(t>=108 && t<116));
      assert.equal(s["gpio.gpio_out"],t<26?0:t<157?0xa5:255);
      assert.equal(s["gpio.seg_out"],t<35?0:t<164?0x2026:1);
      assert.equal(s["gpio.pending"],Number(t>=109 && t<138));
      assert.equal(s["plic.gpio_irq"],s["gpio.pending"]);
      assert.equal(s["core.irq_external"],Number(t>=110 && t<119));
    }
    for (const [aw,addr,value] of [[53,0x0c00000c,1],[59,0x0c200000,0],[66,0x0c002000,8],
                                   [141,0x0c200004,3]]) {
      handshake(aw,"aw",{"m0.awaddr":addr,"xbar.s0_awt":1});
      handshake(aw+1,"w",{"m0.wdata":value,"m0.wstrb":15,"plic.w_fire":1});
    }
    for (const [t,offset] of [[74,16],[81,20],[137,16]]) {
      pins(t,{"bridge.psel":4,"bridge.penable":1,"bridge.pwrite":1,"bridge.paddr":offset,"bridge.pwdata":1});
      assert(states[t]["bridge.pready"]&4);
    }
    pins(105,{"core.dispatch_fire":1,"core.inst_bits":0x00098063,"gpio.enable":1});
    pins(110,{"plic.prio3":1,"plic.threshold":0,"plic.enable":4,"plic.pending":4,"plic.best_id":3});
    pins(112,{"core.trap_mcause":0x8000000b,"core.trap_mepc":0x0f000060,
      "core.csr_redirect_valid":1,"core.csr_redirect_pc":0x0f00007c});
    handshake(117,"ar",{"m0.araddr":0x0c200004,"xbar.s0_art":1});
    handshake(118,"r",{"plic.claim_fire":1,"m0.rdata":3,"m0.rresp":0});
    pins(119,{"plic.claimed":4,"plic.pending":0});
    pins(142,{"plic.wr_complete":1,"plic.claimed":4,"gpio.pending":0});
    pins(143,{"plic.claimed":0});
    pins(146,{"core.csr_redirect_valid":1,"core.csr_redirect_pc":0x0f000060});
    pins(149,{"core.dispatch_fire":1,"core.inst_addr":0x0f000060});
  } else {
    handshake(27,"ar",{"m0.araddr":0x90000000,"m0.arid":0,"xbar.s0_art":8});
    handshake(36,"r",{"m0.rresp":3,"m0.rid":0,"xbar.r_sel0":8});
    handshake(88,"aw",{"m0.awaddr":0x10006000,"xbar.s0_awt":3});
    handshake(89,"w",{"m0.wdata":0x90000000,"m0.wstrb":15});
    // The absent APB slot generates an error locally. No PSEL is asserted.
    pins(90,{"bridge.addr":0x10006000,"bridge.win":6,"bridge.present":0,"bridge.p_err":1,
      "bridge.pwrite":1,"bridge.penable":1,"bridge.psel":0});
    handshake(91,"b",{"m0.bresp":2,"xbar.wr_t":3});
    for (const [issue,t,cause,addr,pc,ret,resume] of [
      [25,37,5,0x90000000,0x0f00001c,83,86],[86,92,7,0x10006000,0x0f000020,112,115]]) {
      pins(issue,{"core.dispatch_fire":1,"core.inst_addr":pc,"core.lsu_valid":1});
      pins(t,{"core.trap_mcause":cause,"core.trap_mtval":addr,"core.trap_mepc":pc,
        "core.csr_redirect_valid":1,"core.csr_redirect_pc":0x0f000068});
      pins(t+1,{"core.dbg_mcause":cause,"core.dbg_mtval":addr,"core.dbg_mepc":pc});
      pins(ret,{"core.csr_redirect_valid":1,"core.csr_redirect_pc":pc+4});
      pins(resume,{"core.dispatch_fire":1,"core.inst_addr":pc+4});
    }
    for (const [i,[w,r,value]] of [[58,120,5],[63,129,0x90000000],[100,147,7],
                                   [105,156,0x10006000],[163,170,0x5a5]].entries()) {
      const offset = 0x2004+4*i, key = "sram.mem_"+offset.toString(16);
      handshake(w-1,"aw",{"m0.awaddr":0x0f000000+offset,"xbar.s0_awt":2});
      handshake(w,"w",{"sram.w_fire":1,"sram.w_addr":offset,"m0.wdata":value,"m0.wstrb":15});
      for (const [t,s] of states.entries()) assert.equal(s[key],t<=w?0:value,key+" T"+t);
      handshake(r-3,"ar",{"m0.araddr":0x0f000000+offset,"m0.arid":0,"xbar.s0_art":2});
      handshake(r,"r",{"m0.rdata":value,"m0.rresp":0,"m0.rid":0});
    }
  }
  console.log(id,cycles,"continuous cycles ·",issued,"dispatches · PASS");
}
assert.equal(sharedSimulator.size,1);
assert.equal(peripheralSimulator.size,1);

function checkPeripheralProgram(trace, states, times, pins, handshake) {
  assert.deepEqual(trace.pinStimulus,{spi_miso:"spi_mosi",i2c_scl_in:"!i2c_scl_oe",
    i2c_sda_in:"!i2c_sda_oe",i2cSlaves:[],gpio_in:0});
  for (const [t,s] of states.entries()) {
    pins(t,{"spi.spi_miso":s["spi.spi_mosi"],"i2c.i2c_scl_in":1-s["i2c.i2c_scl_oe"],
      "i2c.i2c_sda_in":1-s["i2c.i2c_sda_oe"],"core.irq_external":0,"plic.enable":0,
      "plic.claimed":0,"dma.err_r":0,"tcm.ext_fault":0});
  }

  // Collect only completed APB accesses. An AXI response may be delayed
  // behind a fetch burst, and the register can change before that response.
  const accesses = times(s=>s["bridge.penable"] && (s["bridge.psel"] & s["bridge.pready"]));
  const writes = [], reads = [];
  for (const t of accesses) {
    const s=states[t], addr=s["bridge.addr"], slot=(addr>>>12)&15;
    pins(t,{"bridge.psel":1<<slot,"bridge.win":slot,"bridge.paddr":addr&4095,
      "bridge.present":1,"bridge.p_err":0});
    if (s["bridge.pwrite"]) {
      pins(t,{"bridge.pstrb":15});
      handshake(t+1,"b",{"m0.bresp":0,"xbar.wr_t":3});
      writes.push([t,addr,s["bridge.pwdata"]]);
    } else {
      const response=states.findIndex((r,i)=>i>t && fire(r,"r") && !r["m0.rid"]);
      assert(response>t,"Missing AXI read response after APB T"+t);
      handshake(t-2,"ar",{"m0.araddr":addr,"m0.arid":0,"xbar.s0_art":3});
      handshake(response,"r",{"m0.rdata":s["bridge.prdata"],"xbar.r_sel0":3});
      reads.push([t,addr,s["bridge.prdata"],response]);
    }
  }
  function mailbox(records) {
    const addresses=times(s=>fire(s,"aw") && s["xbar.s0_awt"]===2);
    assert.deepEqual(addresses.map(t=>states[t]["m0.awaddr"]),[
      ...records.flatMap(([,,master],i)=>master?[]:[0x0f002004+4*i]),0x0f002000
    ]);
    assert.deepEqual(times(s=>s["sram.w_fire"]),[...records.map(([t])=>t),states.length-4]);
    for (const [i,[t,value,master=0]] of records.entries()) {
      const offset=0x2004+i*4, key="sram.mem_"+offset.toString(16);
      pins(t,{"sram.w_addr":offset,"sram.a_en":1,"sram.a_we":1,"sram.a_idx":offset>>3,
        "sram.a_ws":offset&4?240:15,[offset&4?"sram.a_wd_hi":"sram.a_wd"]:value,
        "xbar.wr_t":2,"xbar.wr_g":master});
      if (!master) {
        assert(addresses[i]<t);
        handshake(t,"w",{"m0.wstrb":15,"m0.wdata":value});
        handshake(t+1,"b",{"m0.bresp":0,"xbar.wr_t":2});
      }
      for (const [k,s] of states.entries()) assert.equal(s[key],k>t?value:0,key+" T"+k);
    }
  }
  if (trace.id==="spi-i2c") {
    const sys=0x1000f000, spi=0x10003000, i2c=0x10004000, psoc=0x50534f43;
    assert.deepEqual(writes,[
      [35,sys+12,psoc],[59,spi,0x5a],[66,spi+20,1],[73,spi+24,1],[83,spi+16,0x1508],
      [152,spi+16,0],[159,spi+24,0],[181,i2c,1],[189,i2c+4,0xc0],[197,i2c+8,0x4e],
      [205,i2c+12,0x90],[328,i2c+12,0x40],[366,i2c+12,1],[373,i2c+4,0]
    ]);
    assert.deepEqual(reads,[
      [24,sys+16,psoc,25],[41,sys+12,psoc,42],
      ...[89,98,107,116].map(t=>[t,spi+16,t===116?0x1408:0x1508,t+1]),
      [128,spi,0x5a5a,136],[211,i2c+12,2,212],
      ...[222,231,240,249,258,267,276,285,294].map(t=>[t,i2c+12,0x42,t+1]),
      [303,i2c+12,0xc2,304],[312,i2c+12,0xc1,313],[334,i2c+12,0xc3,342],[351,i2c+12,0x81,352]
    ]);
    handshake(142,"ar",{"m0.araddr":0x0c001000,"xbar.s0_art":1});
    handshake(143,"r",{"m0.rdata":0x10,"xbar.r_sel0":1,"plic.spi_irq":1});
    mailbox([[49,psoc],[171,0x5a],[378,0xc1]]);

    // The sample strobe precedes the visible SCK rising edge by one row.
    // TX_NEG advances MOSI on falling edges. RX0 retains the shifted TX byte.
    let sr=0;
    for (let t=0;t<states.length;t++) {
      const active=t>=84 && t<116, bit=Math.floor((t-84)/4);
      const sample=active && t%4===1;
      const data=active?(0x5a>>(7-bit))&1:0;
      if (t===60) sr=0x5a;
      pins(t,{"sys.scratch":t>=36?psoc:0,"spi.spi_ss_n":t>=74 && t<160?254:255,
        "spi.busy":+active,"spi.spi_sck":+(active && t%4>=2),"spi.sample":+sample,
        "spi.spi_mosi":data,"spi.sr0":sr,"plic.spi_irq":+(t>=116 && t<153),
        "plic.i2c_irq":+(t>=304 && t<367),"plic.pending":t<117?0:t<305?8:24,
        "sram.mem_2010":0,"sram.mem_2014":0});
      if (sample) {
        pins(t,{"spi.divider":1,"spi.char_len":8,"spi.ie":1,"spi.bits_left":8-bit,
          "spi.lsb":0,"spi.tx_neg":1,"spi.rx_neg":0});
        sr=(sr<<1)|states[t]["spi.spi_miso"];
      }
    }

    // Decode START/STOP from SDA transitions while SCL remains high.
    const scl="i2c.i2c_scl_in", sda="i2c.i2c_sda_in";
    assert.deepEqual(times((s,t)=>t && s[scl] && states[t-1][scl] && s[sda]!==states[t-1][sda]),[212,335]);
    pins(212,{[sda]:0});
    pins(335,{[sda]:1});
    const edges=times((s,t)=>t && s[scl]!==states[t-1][scl]);
    assert.deepEqual(edges,[208,210,214,...Array.from({length:9},(_,i)=>[220+10*i,224+10*i]).flat(),333]);
    for (let i=0;i<9;i++) {
      const rise=220+10*i, data=i===8?1:(0x4e>>(7-i))&1;
      for (let t=rise;t<rise+4;t++) pins(t,{[sda]:data,"i2c.state":i===8?3:2,
        "i2c.sample":+(t===rise+1),"i2c.prer":1,"i2c.txr":0x4e});
      pins(rise+1,{"i2c.phase":3});
    }
    for (let t=0;t<states.length;t++) {
      const enabled=+(t>=190 && t<374);
      pins(t,{"i2c.en":enabled,"i2c.ien":enabled,"i2c.al":0,"i2c.rxack":+(t>=302),
        "i2c.tip":+(t>=206 && t<304 || t>=329 && t<337),"i2c.busy":+(t>=212 && t<337),
        "i2c.intf":+(t>=304 && t<367)});
    }
    return;
  }

  const dma=0x1000e000, itcm=0x80000000, dtcm=0x80100000, report=0x0f002000;
  const code=[0x00151293,0x00550533,0x00550513,0x00008067], pattern=[itcm,dtcm,report,dma];
  assert.deepEqual(writes,[
    [28,dma,0x0f001000],[35,dma+4,itcm],[42,dma+8,16],[53,dma+12,1],[87,dma+16,2],
    [260,dma,0x0f000ff0],[267,dma+4,dtcm],[275,dma+12,1],
    [315,dma,dtcm],[330,dma+4,report+8],[337,dma+12,1]
  ]);
  assert.deepEqual(reads,[59,67,75,281,289,297,343,351,359].map((t,i)=>[t,dma+16,i%3===2?2:1,t+1]));
  assert.deepEqual(times(s=>s["dma.start"]),[53,275,337]);
  assert.deepEqual(times(s=>s["tcm.ext_valid"]),[64,66,68,70,286,288,290,292,340,343,346,349]);
  for (let t=0;t<states.length;t++) {
    pins(t,{"dma.busy_r":+(t>=54 && t<72 || t>=276 && t<294 || t>=338 && t<358),
      "dma.done_r":+(t>=72 && t<88 || t>=294 && t<338 || t>=358),
      "tcm.ext_grant":states[t]["tcm.ext_valid"],"core.iflush":+(t===89),
      "core.dcache_flush_busy":+(t>=90 && t<220)});
  }
  const beats=ch=>times(s=>s["m1."+ch+"valid"] && s["m1."+ch+"ready"]);
  const ar=beats("ar"), aw=beats("aw"), b=beats("b"), r=beats("r"), w=beats("w");
  assert.deepEqual([ar,aw,b],[[55,277,339],[62,284,352],[71,293,357]]);
  assert.deepEqual(r,[58,59,60,61,280,281,282,283,342,345,348,351]);
  assert.deepEqual(w,[63,65,67,69,285,287,289,291,353,354,355,356]);
  for (const [j,[src,dst,words]] of [[0x0f001000,itcm,code],[0x0f000ff0,dtcm,pattern],
                                      [dtcm,report+8,pattern]].entries()) {
    const from=j===2?6:2, to=j===2?2:6;
    pins(ar[j],{"dma.src_r":src,"dma.dst_r":dst,"dma.len_r":16,"m1.araddr":src,"m1.arlen":3,
      "xbar.ar_g":1,"xbar.ar_t":from,"xbar.ar_fire":1});
    pins(aw[j],{"m1.awaddr":dst,"m1.awlen":3,"xbar.w_g":1,"xbar.w_t":to,"xbar.aw_fire":1});
    pins(b[j],{"m1.bresp":0,"xbar.wr_g":1,"xbar.wr_t":to,"xbar.b_fire":1});
    for (const [i,word] of words.entries()) {
      const k=j*4+i, last=+(i===3);
      pins(r[k],{"xbar.r_sel1":from,"m1.rdata":word,"m1.rresp":0,"m1.rlast":last});
      pins(w[k],{"xbar.wr_g":1,"xbar.wr_t":to,"xbar.w_fire":1,"m1.wdata":word,"m1.wstrb":15,"m1.wlast":last});
      // S6 buffers W for one clock. Reads take a grant, a synchronous
      // return and a separate AXI R handshake on three consecutive rows.
      if (j<2) {
        pins(w[k]+1,{"tcm.state":5,"tcm.ext_grant":1,"tcm.ext_write":1,"tcm.ext_addr":dst+4*i,
          "tcm.ext_wdata":word,"tcm.ext_wmask":15,"tcm.ext_itcm_go":+(j===0),"tcm.ext_dtcm_go":+(j===1)});
      } else {
        pins(r[k]-2,{"tcm.state":1,"tcm.ext_grant":1,"tcm.ext_write":0,"tcm.ext_addr":src+4*i,"tcm.ext_dtcm_go":1});
        pins(r[k]-1,{"tcm.state":2,"tcm.ext_rdata":word});
        pins(r[k],{"tcm.state":3});
      }
    }
  }
  pins(89,{"core.dispatch_fire":1,"core.inst_bits":0x100f});
  pins(236,{"core.dispatch_fire":1,"core.inst_bits":0x000980e7});
  for (const [i,word] of code.entries()) {
    pins(238+i,{"tcm.itcm_enable":1,"tcm.itcm_ready":1,"tcm.itcm_addr":i,"tcm.ibus_addr":itcm+4*i,"tcm.iext_valid":0});
    pins(239+i,{"tcm.itcm_rdata":word});
    pins(240+i,{"core.dispatch_fire":1,"core.inst_addr":itcm+4*i,"core.inst_bits":word});
  }
  pins(247,{"core.dispatch_fire":1,"core.inst_addr":0x0f000048});
  assert.deepEqual(times(s=>s["tcm.dtcm_enable"]),[305,308]);
  for (const [t,i] of [[305,0],[308,3]]) {
    pins(t,{"core.dbus_valid":1,"core.dbus_ready":1,"core.dbus_addr":dtcm+4*i,
      "tcm.dtcm_write":0,"tcm.dtcm_addr":i,"tcm.dext_valid":0});
    pins(t+1,{"tcm.dtcm_rdata":pattern[i],"core.lsu_wb_valid":1});
  }
  for (const ch of ["ar","aw"]) {
    assert.deepEqual(times(s=>s["m0."+ch+"valid"] && s["xbar.s0_"+ch+"t"]===6),[]);
  }
  for (const ch of ["ar","r","aw","w","b"]) {
    for (let t=238;t<=243;t++) pins(t,{["m0."+ch+"valid"]:0});
  }
  mailbox([[252,26],...pattern.map((word,i)=>[353+i,word,1])]);
  for (const [i,t] of [371,388,396,404].entries()) {
    handshake(t-3,"ar",{"m0.araddr":report+8+4*i,"m0.arid":0,"xbar.s0_art":2});
    handshake(t,"r",{"m0.rid":0,"m0.rdata":pattern[i],"xbar.r_sel0":2});
  }
}
