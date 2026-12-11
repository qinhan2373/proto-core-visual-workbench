import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {readFile} from "node:fs/promises";
import {decodeFrames,describe,scenarios,pair,transfers,apb,command} from "../js/soc-transactions.js?v=soc-stage-b2";
import {nodes,windows} from "../js/soc-map.js?v=soc-b1";

const paths=Object.keys(scenarios);
const traces=await Promise.all(paths.map(async name=>{
  const file=new URL("../data/proto-soc/traces/"+name+".json",import.meta.url);
  return JSON.parse(await readFile(file,"utf8"));
}));
const sigs=new Set(Object.keys(traces[0].frames[0].delta));
const hash=/^[0-9a-f]{64}$/;
function checkPackets(items){
  const occupied=Object.values(nodes).map(n=>({...n}));
  for(const {x,y,label} of items){
    const w=label.length*8.5+17;
    const a={x:x-w/2,y:y-12,w,h:24,id:label};
    for(const b of occupied)assert(a.x+a.w<=b.x||a.y+a.h<=b.y||a.x>=b.x+b.w||a.y>=b.y+b.h,label+" overlaps "+b.id);
    occupied.push(a);
  }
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

for(const [index,trace] of traces.entries()){
  assert.equal(trace.id,paths[index]);
  assert.equal(trace.schema,"proto-soc-replay/v1");
  assert.equal(trace.soc,"1b76001fa6293f4de9ac0cd3bb10e0ae4dc4e678");
  assert.equal(trace.core,"6347db3f710ded93924461f94d4d3d599018920a");
  assert.equal(trace.result,"HIT GOOD TRAP");
  assert.equal(trace.sample,"pre-rising-edge");
  assert(Object.keys(trace.elf).length);
  for(const h of [trace.source_sha256,trace.stimulus_sha256,trace.image_sha256,trace.log_sha256,...Object.values(trace.elf)])assert.match(h,hash);
  for(const [key,n] of Object.entries({CORE_AXI_DW:32,ICACHE_KB:4,DCACHE_KB:4,SRAM_SP:1,
    SDRAM_CTRL:1,SDRAM_DQ:16,WSRAM_AW:0,EXTERNAL_SDRAM:0}))assert.equal(trace.parameters[key],n);
  const tx=Buffer.from(trace.uart.map(([,v])=>v));
  assert.equal(tx.toString(),trace.uartText);
  assert.match(trace.uartText,/: PASS\r?\n$/);
  assert.equal(createHash("sha256").update(tx).digest("hex"),trace.uart_sha256);
  const bytes=new Map(trace.uart);
  assert.equal(bytes.size,trace.uart.length);
  const frames=decodeFrames(trace),seen=new Map(frames.map(f=>[f.t,f.s]));
  assert(frames.length>=200&&frames.length<=450);
  assert.equal(trace.start_cycle,frames[0].t);assert.equal(trace.end_cycle,frames.at(-1).t);
  assert.deepEqual(frames.map(f=>f.t),trace.windows.flatMap(([a,b])=>Array.from({length:b-a+1},(_,i)=>a+i)));
  assert(trace.bookmarks.length>=4&&trace.bookmarks.length<=6);
  // Verify each teaching cut against handshakes, not just its timestamp.
  const checks={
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
      assert.equal(s["core.dbg_mcycle"],prev["core.dbg_mcycle"]+1);
      assert.equal(pair(s,"clint.mtime"),pair(prev,"clint.mtime")+1n);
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
