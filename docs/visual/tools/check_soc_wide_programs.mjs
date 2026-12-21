import assert from "node:assert/strict";
import {createHash} from "node:crypto";

const lessons = {
  "uart-hello":[0,1,2,4,6,7],
  "gpio-led-irq":[0,1,2,6,7,10],
  "bus-fault-trap":[0,1,3,4,7,8],
  "spi-i2c":[0,2,5,8,10,13],
  "dma-tcm":[0,3,4,8,10,12]
};
export const widePrograms = Object.keys(lessons);

const report = 0x0f002000;
const sha = input => createHash("sha256").update(input).digest("hex");
const between = (t,a,b) => +(a<=t && t<b);

// Recreate every sampled SoC word (including idle pins) in probe order.
function checkSamples(trace, rows) {
  const fields = Object.entries(trace.meta.boundaryWidths);
  assert.equal(fields.length,411);
  const stride = fields.reduce((n,[,w]) => n+4*Math.ceil(w/32),0);
  const bytes = Buffer.alloc(stride*rows.length);
  let offset = 0;
  for (const {t,s} of rows) {
    if (!s["bridge.psel"]) assert.equal(s["bridge.prdata"],null);
    for (const [key,width] of fields) {
      const value = key==="t" ? t : s[key];
      if (width<=32) offset = bytes.writeUInt32LE(value ?? 0,offset);
      else {
        let bits = BigInt("0x"+value);
        for (let i=0;i<width;i+=32,bits>>=32n)
          offset = bytes.writeUInt32LE(Number(bits & 0xffffffffn),offset);
      }
    }
  }
  assert.equal(sha(bytes),trace.raw_sha256,trace.id+" raw SoC digest");
}

export function checkWideProgram({trace,rows,id,program,single},{reads,writes}) {
  const {meta,cycles} = trace;
  assert.equal(trace.source,single.source);
  assert.equal(meta.provenance.bootRomSha256,"0a31bd878757c17764a18371ef078da423e1f1f73d776445f0e9b06305993ea9");
  assert.equal(meta.provenance.simulatorSha256,trace.simulator_sha256);
  assert.equal(meta.sampleSha256,trace.raw_sha256);
  for (const h of [trace.simulator_sha256,trace.log_sha256,meta.provenance.modelArchiveSha256])
    assert.match(h,/^[0-9a-f]{64}$/);
  checkSamples(trace,rows);
  const s = rows.map(row=>row.s);
  const times = test => s.flatMap((v,t)=>test(v,t)?[t]:[]);
  const issue = (word,pc) => times((_,t)=>rows[t].instructions.some(i=>i.stage==="issue" &&
    (word==null || i.word===word) && (pc==null || i.pc===pc)));
  const pins = (t,expected) => {
    for (const [key,value] of Object.entries(expected))
      assert.equal(s[t]?.[key],value,id+" T"+t+" "+key);
  };
  const traps = times(v=>v["core.trap_valid"]), returns = issue(0x30200073);
  const n = program==="gpio-led-irq"?1:program==="bus-fault-trap"?2:0;
  assert.deepEqual([traps.length,returns.length],[n,n]);
  const uart = times(v=>v["uart.thr_wr"]).map(t=>[t,s[t]["uart.wbyte"]]);
  assert.deepEqual(trace.uart,uart);
  assert.equal(trace.uartText,String.fromCharCode(...uart.map(([,v])=>v)));
  assert.equal(trace.uartText,program==="uart-hello"?"HI\n":"");
  assert.equal(trace.uart_sha256,sha(trace.uartText));
  for (const key of ["uart","uartText","uart_sha256","txdFrames","gpioStimulus","pinStimulus"])
    assert.deepEqual(meta[key],trace[key]);
  for (const {t} of rows) {
    pins(t,{"reset.rst":+(t<2),"reset.rst_core":+(t<2),"straps.rst_n":1,
      "reset.reset_vector":0x0f000000,"straps.boot_vector":0x0f000000,
      "sram.mem_2000":+(t>=cycles-3),"dma.err_r":0,"tcm.ext_fault":0});
    if (program!=="gpio-led-irq") pins(t,{"gpio.gpio_in":0,"core.irq_external":0});
    if (trace.pinStimulus) pins(t,{"spi.spi_miso":s[t]["spi.spi_mosi"],
      "i2c.i2c_scl_in":1-s[t]["i2c.i2c_scl_oe"],"i2c.i2c_sda_in":1-s[t]["i2c.i2c_sda_oe"],
      "plic.enable":0,"plic.claimed":0});
  }
  assert.deepEqual(trace.pinStimulus,single.pinStimulus);
  const data = reads.filter(r=>!r.tag);
  for (const r of reads.filter(r=>r.tag)) {
    assert.ok(r.addr>=0x0f000000 && r.addr<report);
    pins(r.t,{"xbar.s0_art":2});
  }
  const apb = times(v=>v["bridge.penable"] && (v["bridge.psel"] & v["bridge.pready"]));
  const stores = apb.filter(t=>s[t]["bridge.pwrite"]);
  const loads = apb.filter(t=>!s[t]["bridge.pwrite"]);
  const mmio = r=>r.addr>>>16===0x1000 && r.addr!==0x10006000;
  const aw = writes.filter(mmio), ar = data.filter(mmio);
  assert.deepEqual([stores.length,loads.length],[aw.length,ar.length]);
  for (const t of apb) {
    const addr=s[t]["bridge.addr"], slot=(addr>>>12)&15;
    pins(t,{"bridge.psel":1<<slot,"bridge.present":1,"bridge.win":slot,
      "bridge.paddr":addr&4095,"bridge.p_err":0});
  }
  for (const [i,t] of stores.entries()) {
    const w=aw[i], [beat]=w.narrow;
    assert.ok(w.t<=beat.t && beat.t<t && w.b===t+1);
    pins(w.t,{"xbar.s0_awt":3});
    pins(t,{"bridge.addr":w.addr,"bridge.pstrb":beat.strobe,"bridge.pwdata":beat.data});
  }
  for (const [i,t] of loads.entries()) {
    const r=ar[i], [k]=r.narrow;
    assert.ok(r.t<t && t<k);
    pins(r.t,{"xbar.s0_art":3});
    pins(t,{"bridge.addr":r.addr});
    pins(k,{"xbar.r_sel0":3,"m0.rdata":s[t]["bridge.prdata"]});
  }
  function mailbox(values, dma=false) {
    const events = times(v=>v["sram.w_fire"]);
    assert.equal(events.length,values.length+1);
    assert.deepEqual(writes.filter(w=>w.addr>>>16===0xf00).map(w=>w.addr),
      [...values.slice(0,dma?1:values.length).map((_,i)=>report+4*(i+1)),report]);
    for (const [i,value] of [...values,1].entries()) {
      const t=events[i], offset=i===values.length?0x2000:0x2004+i*4;
      const key="sram.mem_"+offset.toString(16);
      pins(t,{"sram.w_addr":offset,"sram.a_en":1,"sram.a_we":1,"sram.a_idx":offset>>3,
        "sram.a_ws":offset&4?240:15,[offset&4?"sram.a_wd_hi":"sram.a_wd"]:value,
        "xbar.wr_t":2,"xbar.wr_g":+(dma && i>0 && i<values.length)});
      for (const [k,v] of s.entries()) assert.equal(v[key],k>t?value:0,id+" "+key+" T"+k);
    }
    return events;
  }
  const pass=cycles-4, last=writes.at(-1);
  assert.deepEqual([last.addr,last.narrow[0].t,last.b],[report,pass,pass+1]);
  pins(pass,{"m0.wdata":1,"m0.wstrb":15,"sram.w_fire":1});
  pins(pass+1,{"core.lsu_store_retire":1});
  const context={s,times,pins,issue,mailbox,data,writes,loads,stores,traps,returns,trace,reads};
  const check={"uart-hello":checkUart,"gpio-led-irq":checkGpio,"bus-fault-trap":checkFaults,
    "spi-i2c":checkSerial,"dma-tcm":checkDma}[program];
  const events=[...check(context),pass];
  assert.deepEqual(trace.eventBookmarks,single.bookmarks.map(([,zh,en],i)=>[events[i],zh,en]),id);
  assert.deepEqual(trace.bookmarks,lessons[program].map(i=>trace.eventBookmarks[i]),id);
  console.log(id,cycles,"continuous cycles ·",meta.dynamicDispatches,"dispatches · PASS");
}

function checkUart({s,pins,stores,loads,mailbox,trace}) {
  mailbox([]);
  const expected=[[3,128],[0,1],[1,0],[3,3],[0,72],[0,73],[0,10]];
  assert.equal(stores.length,expected.length);
  for (const [i,[offset,value]] of expected.entries()) {
    pins(stores[i],{"bridge.psel":1,"bridge.paddr":offset,"bridge.pwdata":value*2**(8*offset),
      "bridge.pstrb":1<<offset,"uart.thr_wr":+(i>=4)});
    if (i>0 && i<4) pins(stores[i],{"uart.lcr":128});
  }
  for (const t of loads) pins(t,{"bridge.psel":1,"bridge.paddr":5});
  const ready=t=>assert.ok((s[t]["uart.lsr"]&32) && (s[t]["bridge.prdata"]&0x2000));
  ready(loads.at(-1));
  const config=stores[3]+1, wire=Array(s.length).fill(1);
  pins(config,{"uart.lcr":3,"uart.dll":1,"uart.dlm":0});
  const marks=[config];
  for (const [i,[t,byte]] of trace.uart.entries()) {
    assert.equal(t,stores[i+4]);
    ready(loads.findLast(k=>k<t));
    pins(t,{"uart.thr_push":1,"uart.loopback":0,"uart.lcr":3,"uart.dll":1,"uart.dlm":0});
    const start=s.findIndex((v,k)=>k>t && !v["uart.uart_txd"] && s[k-1]["uart.uart_txd"] && !s[k-2]["uart.tx_busy"]);
    assert.ok(start>t);
    const complete=start+160<=s.length;
    assert.deepEqual(trace.txdFrames[i],{byte,start,stop:complete?start+144:null,complete:i<2});
    assert.equal(complete,i<2);
    for (let k=start;k<Math.min(start+160,s.length);k++) {
      const bit=Math.floor((k-start)/16);
      wire[k]=bit===0?0:bit===9?1:(byte>>(bit-1))&1;
      pins(k,{"uart.tx_busy":1});
    }
    if (complete) pins(start+160,{"uart.tx_busy":0});
    marks.push(t,start);
  }
  assert.equal(trace.txdFrames.length,3);
  assert.deepEqual(s.map(v=>v["uart.uart_txd"]),wire);
  return marks.sort((a,b)=>a-b);
}

function checkGpio({s,times,pins,issue,stores,data,writes,traps:[trap],returns:[ret],mailbox,trace}) {
  mailbox([]);
  const wait=issue(0x00098063,0x0f000060)[0], rise=wait+3, fall=rise+8;
  assert.deepEqual(trace.gpioStimulus,{pin:"gpio_in[0]",waitDispatch:wait,rise,fall});
  pins(wait,{"gpio.enable":1});
  assert.deepEqual(stores.map(t=>[s[t]["bridge.addr"],s[t]["bridge.pwdata"]]),
    [[0,165],[8,0x2026],[16,1],[20,1],[16,1],[0,255],[8,1]].map(([o,v])=>[0x10002000+o,v]));
  const plic=writes.filter(w=>w.addr>>>24===12);
  assert.deepEqual(plic.map(w=>[w.addr,w.narrow[0].data]),
    [[0x0c00000c,1],[0x0c200000,0],[0x0c002000,8],[0x0c200004,3]]);
  for (const w of plic) pins(w.narrow[0].t,{"plic.w_fire":1});
  assert.deepEqual(data.map(r=>r.addr),[0x0c200004]);
  const claim=data[0].narrow[0], complete=plic.at(-1).narrow[0].t, clear=stores[4]+1;
  assert.deepEqual(times(v=>v["plic.claim_fire"]),[claim]);
  pins(claim,{"m0.rdata":3,"xbar.r_sel0":1});
  pins(complete,{"plic.wr_complete":1,"gpio.pending":0});
  pins(rise+2,{"plic.prio3":1,"plic.enable":4,"plic.threshold":0,"plic.best_id":3});
  const pc=0x0f000060;
  assert.ok(rise+2<=trap && trap<claim && claim<clear && clear<complete && complete<ret);
  pins(trap,{"core.trap_mcause":0x8000000b,"core.trap_mepc":pc,
    "core.csr_redirect_valid":1,"core.csr_redirect_pc":0x0f00007c});
  pins(trap+1,{"core.dbg_mcause":0x8000000b,"core.dbg_mepc":pc});
  pins(ret+1,{"core.csr_redirect_valid":1,"core.csr_redirect_pc":pc});
  assert.ok(issue(0x00098063,pc).some(t=>t>ret+1 && t<stores[5]));
  for (let t=0;t<s.length;t++) {
    const pending=between(t,rise+1,clear), irq=between(t,rise+2,claim+1);
    const led=t<=stores[0]?0:t<=stores[5]?165:255, seg=t<=stores[1]?0:t<=stores[6]?0x2026:1;
    pins(t,{"gpio.gpio_in":between(t,rise,fall),"gpio.led":led,"gpio.gpio_out":led,
      "gpio.seg":seg,"gpio.seg_out":seg,"gpio.pending":pending,"plic.gpio_irq":pending,
      "plic.pending":4*irq,"core.irq_external":irq,"plic.claimed":4*between(t,claim+1,complete+1)});
  }
  return [stores[0]+1,stores[1]+1,rise,rise+1,rise+2,trap,claim,clear,complete,ret,stores[6]+1];
}

function checkFaults({s,pins,issue,data,writes,traps,returns,mailbox}) {
  const values=[5,0x90000000,7,0x10006000,0x5a5], log=mailbox(values);
  const load=data[0], store=writes.find(w=>w.addr===0x10006000);
  assert.equal(load.addr,0x90000000);
  pins(load.t,{"xbar.s0_art":8});
  const dec=load.narrow[0], slv=store.b;
  pins(dec,{"m0.rresp":3,"xbar.r_sel0":8});
  pins(store.t,{"xbar.s0_awt":3});
  pins(store.narrow[0].t,{"m0.wdata":0x90000000});
  pins(slv-1,{"bridge.addr":store.addr,"bridge.win":6,"bridge.present":0,"bridge.p_err":1,
    "bridge.pwrite":1,"bridge.penable":1,"bridge.psel":0});
  pins(slv,{"m0.bresp":2,"xbar.wr_t":3});
  const marks=[];
  for (const [i,err] of [dec,slv].entries()) {
    const cause=values[2*i], addr=values[2*i+1], pc=0x0f00001c+4*i, t=traps[i], ret=returns[i];
    assert.ok(issue(null,pc).some(k=>k<err && s[k]["core.lsu_valid"]));
    assert.ok(err<t && t<log[2*i] && log[2*i+1]<ret);
    pins(t,{"core.trap_mcause":cause,"core.trap_mtval":addr,"core.trap_mepc":pc,
      "core.csr_redirect_valid":1,"core.csr_redirect_pc":0x0f000068});
    pins(t+1,{"core.dbg_mcause":cause,"core.dbg_mtval":addr,"core.dbg_mepc":pc});
    pins(ret+1,{"core.csr_redirect_valid":1,"core.csr_redirect_pc":pc+4});
    assert.ok(issue(null,pc+4).some(k=>k>ret+1));
    marks.push(err,t,ret);
  }
  assert.deepEqual(data.slice(1).map(r=>[r.addr,s[r.narrow[0]]["m0.rdata"]]),
    values.map((v,i)=>[report+4*i+4,v]));
  return [...marks,data[4].narrow[0],data[5].narrow[0]];
}

function checkSerial({s,pins,times,stores,loads,data,mailbox}) {
  const sys=0x1000f000, spi=0x10003000, i2c=0x10004000, psoc=0x50534f43;
  mailbox([psoc,0x5a,0xc1]);
  assert.deepEqual(stores.map(t=>[s[t]["bridge.addr"],s[t]["bridge.pwdata"]]),[
    [sys+12,psoc],[spi,0x5a],[spi+20,1],[spi+24,1],[spi+16,0x1508],[spi+16,0],[spi+24,0],
    [i2c,1],[i2c+4,0xc0],[i2c+8,0x4e],[i2c+12,0x90],[i2c+12,0x40],[i2c+12,1],[i2c+4,0]
  ]);
  for (const t of loads.filter(t=>s[t]["bridge.addr"]===spi+16))
    pins(t,{"bridge.prdata":s[t]["spi.busy"]?0x1508:0x1408});
  const results=data.filter(r=>![spi+16,i2c+12].includes(r.addr));
  assert.deepEqual(results.map(r=>[r.addr,s[r.narrow[0]]["m0.rdata"]]),
    [[sys+16,psoc],[sys+12,psoc],[spi,0x5a5a],[0x0c001000,0x10]]);
  const [id,,rx,pending]=results.map(r=>r.narrow[0]);
  pins(pending,{"plic.spi_irq":1,"xbar.r_sel0":1});
  const [scratch,tx,,ss,go,off,deselect,,enable,,command,stopCmd,clear,disable]=stores.map(t=>t+1);
  const start=command+6, stop=stopCmd+6, nack=start+89, irq=nack+3;
  const scl="i2c.i2c_scl_in", sda="i2c.i2c_sda_in";
  assert.deepEqual(times((v,t)=>t && v[scl] && s[t-1][scl] && v[sda]!==s[t-1][sda]),[start,stop]);
  assert.deepEqual(times((v,t)=>t && v[scl]!==s[t-1][scl]),[start-4,start-2,start+2,
    ...Array.from({length:9},(_,i)=>[start+8+10*i,start+12+10*i]).flat(),stop-2]);
  let shift=0;
  for (let t=0;t<s.length;t++) {
    const k=t-go, active=between(k,0,32), sample=+(active && k%4===1), bit=Math.floor(k/4);
    const mosi=active?(0x5a>>(7-bit))&1:0;
    if (t===tx) shift=0x5a;
    pins(t,{"sys.scratch":t>=scratch?psoc:0,"spi.spi_ss_n":between(t,ss,deselect)?254:255,
      "spi.busy":active,"spi.spi_sck":+(active && k%4>=2),"spi.sample":sample,
      "spi.spi_mosi":mosi,"spi.sr0":shift,"plic.spi_irq":between(t,go+32,off),
      "plic.i2c_irq":between(t,irq,clear),"plic.pending":t<=go+32?0:t<=irq?8:24});
    if (sample) {
      pins(t,{"spi.divider":1,"spi.char_len":8,"spi.ie":1,"spi.bits_left":8-bit,
        "spi.lsb":0,"spi.tx_neg":1,"spi.rx_neg":0});
      shift=(shift<<1)|s[t]["spi.spi_miso"];
    }
    // With PRER=1 each address bit spans ten clocks. The released ninth bit is high.
    const i=Math.floor((t-start-4)/10);
    const level=t<start || t>=stop ? 1 : t<start+4 || t>=stop-4 ? 0 : i>=8 ? 1 : (0x4e>>(7-i))&1;
    const addressSample=t>=start+9 && t<=nack && (t-start-9)%10===0;
    pins(t,{[sda]:level,"i2c.sample":+(t===start+1 || addressSample || t===stop+1),
      "i2c.en":between(t,enable,disable),"i2c.ien":between(t,enable,disable),"i2c.al":0,
      "i2c.rxack":+(t>nack),"i2c.tip":between(t,command,irq)||between(t,stopCmd,stop+2),
      "i2c.busy":between(t,start,stop+2),"i2c.intf":between(t,irq,clear)});
    if (addressSample) pins(t,{[scl]:1,"i2c.state":i===8?3:2,"i2c.phase":3,"i2c.prer":1,"i2c.txr":0x4e});
  }
  const polls=addr=>loads.filter(t=>s[t]["bridge.addr"]===addr);
  assert.equal(s[polls(spi+16).at(-1)]["bridge.prdata"],0x1408);
  const status=polls(i2c+12);
  for (const t of status) {
    const v=s[t];
    assert.equal(v["bridge.prdata"],128*v["i2c.rxack"]+64*v["i2c.busy"]+2*v["i2c.tip"]+v["i2c.intf"]);
  }
  assert.equal(s[status.findLast(t=>t<stopCmd)]["bridge.prdata"],0xc1);
  assert.equal(s[status.at(-1)]["bridge.prdata"],0x81);
  return [id,scratch,ss,go+2,go+4,go+32,go+33,rx,start,start+9,nack,irq,irq+1,stop,clear];
}

function checkDma({s,times,pins,issue,stores,loads,data,reads,mailbox,trace}) {
  const dma=0x1000e000, itcm=0x80000000, dtcm=0x80100000;
  const code=[0x00151293,0x00550533,0x00550513,0x00008067], pattern=[itcm,dtcm,report,dma];
  const log=mailbox([26,...pattern],true);
  assert.deepEqual(stores.map(t=>[s[t]["bridge.addr"]-dma,s[t]["bridge.pwdata"]]),[
    [0,0x0f001000],[4,itcm],[8,16],[12,1],[16,2],[0,0x0f000ff0],[4,dtcm],[12,1],
    [0,dtcm],[4,report+8],[12,1]
  ]);
  const starts=times(v=>v["dma.start"]);
  assert.deepEqual(starts,[stores[3],stores[7],stores[10]]);
  for (const t of loads) pins(t,{"bridge.addr":dma+16,"bridge.prdata":s[t]["dma.busy_r"]?1:2});
  const beats=ch=>times(v=>v["m1."+ch+"valid"] && v["m1."+ch+"ready"]);
  const ar=beats("ar"), aw=beats("aw"), b=beats("b"), r=beats("r"), w=beats("w");
  assert.deepEqual([ar,aw,b,r,w].map(a=>a.length),[3,3,3,12,12]);
  const grants=[...w.slice(0,8).map(t=>t+1),...r.slice(8).map(t=>t-2)];
  assert.deepEqual(times(v=>v["tcm.ext_valid"]),grants);
  assert.deepEqual(times(v=>v["tcm.ext_grant"]),grants);
  const transfers=[[0x0f001000,itcm,code],[0x0f000ff0,dtcm,pattern],[dtcm,report+8,pattern]];
  for (const [j,[src,dst,words]] of transfers.entries()) {
    const from=j===2?6:2, to=j===2?2:6;
    assert.ok(starts[j]<ar[j] && ar[j]<r[j*4] && r[j*4+3]<aw[j] && aw[j]<w[j*4] && w[j*4+3]<b[j]);
    pins(ar[j],{"dma.src_r":src,"dma.dst_r":dst,"dma.len_r":16,"m1.araddr":src,"m1.arlen":3,
      "xbar.ar_g":1,"xbar.ar_t":from,"xbar.ar_fire":1});
    pins(aw[j],{"m1.awaddr":dst,"m1.awlen":3,"xbar.w_g":1,"xbar.w_t":to,"xbar.aw_fire":1});
    pins(b[j],{"m1.bresp":0,"xbar.wr_g":1,"xbar.wr_t":to,"xbar.b_fire":1});
    for (const [i,word] of words.entries()) {
      const k=j*4+i, last=+(i===3), grant=grants[k];
      pins(r[k],{"xbar.r_sel1":from,"m1.rdata":word,"m1.rresp":0,"m1.rlast":last});
      pins(w[k],{"xbar.wr_g":1,"xbar.wr_t":to,"xbar.w_fire":1,"m1.wdata":word,"m1.wstrb":15,"m1.wlast":last});
      pins(grant,{"tcm.ext_write":+(j<2),"tcm.ext_itcm_go":+(j===0),"tcm.ext_dtcm_go":+(j!==0),
        "tcm.ext_addr":(j===2?src:dst)+4*i,"tcm.state":j===2?1:5});
      if (j<2) pins(grant,{"tcm.ext_wdata":word,"tcm.ext_wmask":15});
      else {
        pins(grant+1,{"tcm.state":2,"tcm.ext_rdata":word});
        pins(r[k],{"tcm.state":3});
        assert.equal(w[k],log[i+1]);
      }
    }
  }
  const flush=issue(0x100f)[0], jump=issue(0x000980e7)[0];
  assert.deepEqual(times(v=>v["core.iflush"]),[flush]);
  for (let t=0;t<s.length;t++) {
    pins(t,{"dma.busy_r":+starts.some((a,i)=>a<t && t<=b[i]),
      "dma.done_r":+(b[0]<t && t<=stores[4] || b[1]<t && t<=starts[2] || b[2]<t),
      "core.dcache_flush_busy":between(t,flush+1,flush+131)});
    for (const ch of ["ar","aw"])
      if (s[t]["m0."+ch+"valid"]) assert.notEqual(s[t]["xbar.s0_"+ch+"t"],6);
  }
  const lanes=trace.meta.coreAxiDw/32, fetch=times(v=>v["tcm.itcm_enable"]);
  assert.ok(flush<jump && jump<fetch[0] && fetch.length>=4/lanes);
  for (const [index,t] of fetch.entries()) {
    const base=index*lanes;
    pins(t,{"tcm.itcm_ready":1,"tcm.itcm_addr":base,"tcm.ibus_addr":itcm+4*base,
      "tcm.iext_valid":0,"m0.arvalid":0,"m0.awvalid":0});
    // Quad can still receive the tail of a previously requested SRAM line.
    if (s[t]["m0.rvalid"]) assert.ok(reads.some(req=>req.tag===1 && req.t<fetch[0] && req.narrow.includes(t)));
    const packed=BigInt("0x"+s[t+1]["tcm.itcm_rdata"]);
    for (let lane=0;lane<lanes;lane++)
      assert.equal(Number((packed>>BigInt(lane*32))&0xffffffffn),code[base+lane]??0);
  }
  const local=code.map((word,i)=>{
    const hits=issue(word,itcm+4*i);
    assert.equal(hits.length,1);
    assert.ok(hits[0]>fetch[Math.floor(i/lanes)]+1 && hits[0]<log[0]);
    return hits[0];
  });
  assert.ok(issue(null,0x0f000048).some(t=>t>local[3] && t<log[0]));
  const dt=times(v=>v["tcm.dtcm_enable"]);
  assert.equal(dt.length,2);
  for (const [t,i] of [[dt[0],0],[dt[1],3]]) {
    pins(t,{"core.dbus_valid":1,"core.dbus_ready":1,"core.dbus_addr":dtcm+4*i,
      "tcm.dtcm_write":0,"tcm.dtcm_addr":i,"tcm.dext_valid":0});
    pins(t+1,{"tcm.dtcm_rdata":pattern[i],"core.lsu_wb_valid":1});
  }
  const verify=data.filter(req=>req.addr!==dma+16);
  assert.deepEqual(verify.map(req=>[req.addr,s[req.narrow[0]]["m0.rdata"]]),pattern.map((v,i)=>[report+8+i*4,v]));
  return [starts[0],grants[0],b[0]+1,flush,jump,fetch[0],local[0],log[0]+1,grants[4],dt[0],
    grants[8],grants[8]+1,log[4]+1,verify.at(-1).narrow[0]];
}
