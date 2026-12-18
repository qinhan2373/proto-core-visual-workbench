import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {nodes,links,regions,route,ruleNodes,ipNodes,windows,slots} from "../js/soc-map.js?v=soc-sta-5";
import {replaySheet,drawing,frameTarget,layoutView} from "../js/soc-drawing.js?v=drill15-1";
import {decodeFrames,describe} from "../js/soc-transactions.js?v=drill15-1";
import {lessons,resolveLookup,lookupLabel,selectLesson,bootPaths,addressConfig,romCapacity,
  decodeRegister,registerAccess} from "../js/soc-lessons.js?v=soc-address-a1";
import {panel,delayParts,downsizerWidth} from "../js/soc-panels.js?v=soc-parity-01";

const [timing,rules]=await Promise.all(["timing","sdc-rules"].map(async name=>
  JSON.parse(await readFile(new URL("../data/proto-soc/"+name+".json",import.meta.url),"utf8"))));
const table=await readFile(new URL("../reports/proto-soc-delay.tsv",import.meta.url),"utf8");
const delays=new Map(table.trim().split(/\r?\n/).map(line=>{
  const [hash,...spans]=line.split("\t");
  return [hash,spans];
}));
const [shell,css,atlas,entry,ipSdc]=await Promise.all(["soc.html","css/soc.css","js/soc-atlas.js","js/soc.js","tools/soc/ip.sdc"].map(file=>
  readFile(new URL("../"+file,import.meta.url),"utf8")));
for(const part of ["atlas-rail","atlas-rail-head","atlas-search","atlas-modules","atlas-map-wrap","atlasMap","socTransport"])
  assert(shell.includes('"'+part+'"'),"Missing "+part);
assert(!shell.includes("socModules"));
assert.match(shell,/css\/atlas\.css/);
assert.match(css,/#socGraph\s*\{[^}]*position:absolute;inset:0;width:100%;height:100%;margin:0;/);
assert.doesNotMatch(css,/#socGraph\s*\{[^}]*calc\(/);
assert.match(css,/\.mc-canvas-nav,\s*& #socFoot\s*\{[^}]*background:transparent;pointer-events:none/);
assert.match(atlas,/map-viewport/);
assert.match(entry,/atlas\.viewport\(percent,box\)/);
assert.match(entry,/replay:L\("系统回放","Replay"\)/);
const boxes=Object.values(nodes);
// A pick reveals only clipped axes. Opening either rail or Events must not
// silently turn a manually panned view back into a preset.
{
  const near=(a,b)=>assert(Math.abs(a-b)<1e-7,`${a} ≠ ${b}`);
  const center=(a,v)=>[(a.l+a.w/2-v.x)/v.k,(a.t+a.h/2-v.y)/v.k];
  const target=({x:l,y:t,w,h})=>({l,t,w,h});
  for(const width of [1280,1440]){
    const area={l:12,t:50,w:width-388-24,h:width===1280?620:720};
    const pins=layoutView(area,"pins");
    const plic=frameTarget(area,pins,target(nodes.plic));
    near(plic.x,pins.x);
    near(plic.k,pins.k);
    near(plic.y+nodes.plic.y*plic.k,area.t);
    const manual={x:-440,y:-261,k:1.3};
    const smaller={...area,l:area.l+208,w:area.w-208,h:area.h-76};
    const moved=layoutView(smaller,null,area,manual);
    near(moved.k,manual.k);
    center(smaller,moved).forEach((c,i)=>near(c,center(area,manual)[i]));
    assert.deepEqual(layoutView(area,null,smaller,moved),manual);
    for(const n of boxes){
      const t=target(n),v=frameTarget(smaller,{...moved,k:5},t);
      near(v.k,Math.min(5,smaller.w/t.w,smaller.h/t.h));
      const x=v.x+t.l*v.k,y=v.y+t.t*v.k;
      assert(x>=smaller.l-1e-7&&x+t.w*v.k<=smaller.l+smaller.w+1e-7,n.id);
      assert(y>=smaller.t-1e-7&&y+t.h*v.k<=smaller.t+smaller.h+1e-7,n.id);
      const fit=layoutView(area,"all");
      const kept=frameTarget(area,fit,t);
      near(kept.x,fit.x);near(kept.y,fit.y);near(kept.k,fit.k);
      const [cx,cy]=center(area,frameTarget(area,fit,t,true));
      near(cx,n.x+n.w/2);near(cy,n.y+n.h/2);
    }
  }
}
assert.equal(regions.length,3);
for(const n of boxes){
  const [,x,y,w,h]=regions[n.group==="pins"?2:n.group==="island"||n.id==="bridge"?1:0];
  assert(n.x>=x&&n.y>=y&&n.x+n.w<=x+w&&n.y+n.h<=y+h,n.id+" outside region");
}
assert.equal(new Set(links.map(w=>w.id)).size,links.length);
const trunk=links.filter(w=>w.kind==="apb");
assert.equal(trunk.length,7);
for(const w of trunk) {
  assert.deepEqual(w.points[0],trunk[0].points[0]);
  assert.equal(w.points[1][0],nodes[w.b].x+nodes[w.b].w/2);
  assert.equal(w.points[2][1],nodes[w.b].y);
}
for(const id of ["dma","nor"]){
  const pair=id+"ctl";
  assert.equal(nodes[id].instance,nodes[pair].instance);
  assert(links.some(w=>w.a===pair&&w.b===id&&w.folded));
}
for(const w of links.filter(w=>w.kind==="pin"&&!w.folded&&w.a!=="clock"))
  assert.equal(w.points.length,2,w.id);
assert.deepEqual(Object.keys(ipNodes).sort(),Object.keys(timing.designs).filter(k=>k!=="protosoc").sort());
assert.deepEqual(Object.keys(ruleNodes).sort(),rules.rules.map(r=>r.id).sort());
assert.equal(Object.keys(ipNodes).length,16);
assert.equal(rules.rules.length,15);
for(const ids of Object.values(ruleNodes)) assert(ids.length && ids.every(id=>nodes[id]));
assert.equal(windows.length,8);
assert.equal(slots.length,7);
// The single-port SRAM can return earlier R data while accepting a write.
// Only transfers in both directions warrant two arrowheads on the same wire.
{
  const file=new URL("../data/proto-soc/traces/core-datapath.json",import.meta.url);
  const frames=decodeFrames(JSON.parse(await readFile(file,"utf8")));
  let simultaneous=false;
  for(const frame of frames){
    const {s,t}=frame;
    const fire=ch=>s["m0."+ch+"valid"]===1&&s["m0."+ch+"ready"]===1;
    if(!fire("aw")&&!fire("w")&&!fire("b"))continue;
    const forward=fire("aw")||fire("w")||fire("ar"),reverse=fire("b")||fire("r");
    if(fire("w")&&fire("r"))simultaneous=true;
    for(const L of [zh=>zh,(_,en)=>en]){
      const graph=describe(frame,L);
      const svg=drawing({...graph,hidden:new Set(),L});
      for(const id of ["core-xbar","xbar-sram"]){
        const wire=svg.split('class="trace axi hot" data-link="'+id+'"')[1]?.split("</g>")[0];
        assert(wire?.includes('marker-end="url(#arrow-axi)"'),id+" T"+t);
        assert.equal(wire.includes('marker-start="url(#arrow-axi)"'),forward&&reverse,id+" T"+t);
        const points=links.find(link=>link.id===id).points;
        assert(wire.includes('d="M'+(reverse?points.at(-1):points[0])+"L"),id+" direction T"+t);
      }
    }
  }
  assert(simultaneous,"concurrent instruction return and SRAM write");
}
// Check the actual drawer output, including shared-offset registers and the
// distinction between peripheral acknowledgement and PLIC completion.
const irqChecks=[
  ["uart", /IER\[0\].*RDA.*IER\[1\].*THRE/, /RBR.*FCR\[1\]=1.*IIR.*THR/],
  ["norctl", /IRQ_EN\[0\]=1.*DONE.*ERR/, /STATUS\[1\].*DONE.*STATUS\[2\].*ERR/],
  ["gpio", /PENDING.*ENABLE/, /PENDING.*写 1|Write 1.*PENDING/],
  ["spi", /CTRL\.IE=1/, /写 CTRL.*0x10|Write CTRL.*0x10/],
  ["i2c", /SR\.IF.*CTR\.IEN/, /CR\.IACK=1.*PSTRB\[0\]=1.*EN.*TIP/],
  ["dmactl", /CTRL\.IE=1.*STATUS\.DONE=1/, /STATUS\[1\].*DONE.*STATUS\[2\].*ERR/]
];
const {SRAM_SP,SRAM_AW}=timing.designs.protosoc.parameters;
assert.deepEqual([SRAM_SP,SRAM_AW],[1,14]);
const params=timing.designs.protosoc.parameters;
for(const q of ["0x1000e010","0x1000_E010","0X1000e010","1000E010","IRQ6","irq 6"])
  assert.equal(resolveLookup(q).id,"dmactl",q);
for(const q of ["u_dma","串口","CPU","0x1000","1000_E01","0x1000e0100"])assert.equal(resolveLookup(q),null);
for(const [id,slot] of slots){
  const base=0x10000000+slot*4096;
  for(const offset of [0,4095])assert.equal(resolveLookup((base+offset).toString(16)).id,id);
  if(nodes[id].irq)assert.equal(resolveLookup("IRQ "+nodes[id].irq).id,id);
}
for(const [q,id] of [["0x10005000","bridge"],["0x1000dfff","bridge"],["0xa0000000","sdram"],
  ["0xa3ffffff","sdram"],["0x0f004000","sram"],["0x80100000","tcm"],["0x30000000","nor"],
  ["0xa4000000",undefined],["0xffffffff",undefined],["IRQ7",undefined]])
  assert.equal(resolveLookup(q).id,id,q);
assert.equal(resolveLookup("0x80100000").slot,"dtcm");
const archConfig=addressConfig("arch",timing);
assert.equal(romCapacity(archConfig),8192);
assert.equal(romCapacity(addressConfig("arch",{...timing,revisions:{soc:"unknown"}})),null);
for(const mode of ["sta","sdc"])assert.equal(romCapacity(addressConfig(mode,timing)),64);
// Independent address oracle. Walk every byte in every APB peripheral,
// including aliases, unimplemented words and the NOR alignment check.
for(const [id,slot] of slots)for(let off=0;off<4096;off++){
  const address=0x10000000+(slot<<12)+off;
  const hit=resolveLookup(address.toString(16));
  assert.equal(hit.id,id);
  const r=decodeRegister(id,off);
  if(id==="norctl"&&off%4){assert(r.unaligned);continue;}
  const word=Math.floor(off/4);
  const index=id==="uart"?off%8:id==="dmactl"?word%16:word;
  const implemented={uart:true,dmactl:index<5,gpio:[0,1,2,4,5].includes(index),sys:index<15,
    norctl:index<8||(index>=64&&index<128),spi:index<7,i2c:index<4};
  assert.equal(!!r.name,implemented[id],id+" "+off);
  assert.equal(r.base,id==="uart"?index:index*4);
  assert.equal(r.lane,id==="uart"?0:off%4);
  assert.equal(r.alias,(id==="uart"&&off>=8)||(id==="dmactl"&&off>=64));
}
console.log("Address selectors · 7 APB devices × 4096 byte offsets");
for(const paths of bootPaths)for(const path of paths)assert(route(path).every(Boolean),path.join(" → "));
console.log("Architecture · unsigned decode, APB slots, IRQ sources, boot routes");
for(const en of [false,true]){
  const L=(zh,eng)=>en?eng:zh;
  const hint=q=>lookupLabel(resolveLookup(q),params,L);
  assert.equal(hint("0x1000e010"),"STATUS +0x10");
  assert.match(hint("0x10005000"),L(/保留.*SLVERR/,/Reserved.*SLVERR/));
  assert.match(hint("0x0f004000"),L(/镜像.*0x0f00_0000/,/alias.*0x0f00_0000/));
  assert.match(hint("0x0f01fffc"),/0x0f00_3ffc/);
  assert.doesNotMatch(hint("0x0f003fff"),/镜像|alias/);
  assert.match(hint("0x80000040"),/SLVERR/);
  assert.match(hint("0x20000040"),/ROM/);
  assert.match(hint("0x10000000"),/RBR.*THR.*DLL/);
  assert.match(hint("0x0c200004"),/CLAIM.*COMPLETE/);
  assert.match(hint("0x02004004"),/MTIMECMP/);
  assert.match(hint("0x0c000008"),/PRIORITY/);
  assert.match(hint("0x10001104"),/BUFFER/);
  for(const addr of ["0x1000e014","0x1000200c","0x0c000024","0x10001ffc","0x10002040","0x10003040","0x10004040","0x1000f040","0x1000e054"])
    assert.match(hint(addr),L(/无独立寄存器/,/No distinct register/));
  assert.match(hint("0x0c000005"),/PRIORITY\[1\].*0x04/);
  assert.match(hint("0x10001001"),/PSLVERR/);
  assert.match(hint("0x100011ff"),/PSLVERR/);
  assert.match(hint("0x100011fc"),/BUFFER/);
  assert.match(hint("0x10003009"),/TX2.*RX2.*0x08/);
  for(const [q,name,offset,effect] of [
    ["0x1000000a","IIR / FCR","02","THRE"],["0x1000000d","LSR","05",L("只读","read-only")],
    ["0x10000008","RBR / THR / DLL","00","DLAB"],["0x1000e050","STATUS","10","DONE"],
    ["0x1000e04c","CTRL","0c","START"],["0x1000e0d1","STATUS","10","PSTRB[0]"]]){
    assert(hint(q).includes(name)&&hint(q).includes(L("镜像","Alias"))&&hint(q).endsWith("+0x"+offset),hint(q));
    assert(registerAccess(resolveLookup(q),L).includes(effect));
  }
  for(const off of [63,64,0x5c0,8191,8192,65535]){
    const hit=resolveLookup((0x20000000+off).toString(16));
    assert.equal(hit.id,"rom");
    for(const mode of ["arch","sta","sdc"]){
      const result=lookupLabel(hit,addressConfig(mode,timing),L);
      assert(result.includes("S7")&&result.includes("64 KiB"));
      assert.equal(result.includes(L("超出","Outside")),off>=(mode==="arch"?8192:64));
    }
    const unknown=lookupLabel(hit,addressConfig("replay",timing),L);
    assert(unknown.includes("64 KiB")&&unknown.includes(L("未知","unknown")));
    assert.doesNotMatch(unknown,/超出|Outside|8 KiB|64 B/);
  }
  const task={mode:"arch",view:"map",node:"sram",step:0};
  const choose=(id,hit)=>Object.assign(task,selectLesson(task,id,hit));
  const current=()=>panel(task,timing,rules,L);
  choose("uart");
  assert.deepEqual(current().edges.map(e=>e.id),["core-xbar","xbar-bridge","bridge-uart"]);
  assert.match(current().content,/data-view="irq".*IRQ1/);
  choose("dmactl",resolveLookup("0x1000e010"));
  assert.match(current().content,/STATUS \+0x10/);
  assert.deepEqual(current().ids,["core","xbar","bridge","dmactl"]);
  choose("dma");
  assert.equal(task.node,"dmactl");
  assert.match(current().content,/data-inspect="dma"/);
  task.view="irq";
  for(const id of ["plic","core","dma"]){
    choose(id);
    assert.deepEqual(current().ids,["dmactl","plic","core"]);
    assert(current().content.includes(`data-inspect="${id}"`));
  }
  choose("clint");choose("core");
  assert.deepEqual(current().ids,["clint","core"]);
  task.view="boot";
  for(const [id,index] of [["flash",1],["xbar",1],["dma",2],["core",2],["sram",2],["uart",2],["rom",0]]){
    choose(id);
    assert.equal(task.step,index);
    assert(current().content.includes(`data-inspect="${id}"`));
  }
  const arch=(node,view="modules")=>panel({mode:"arch",view,node,selected:true},timing,rules,L);
  const initial=panel({mode:"arch",view:"modules",node:"xbar",selected:false},timing,rules,L);
  assert.deepEqual(initial.edges,links.filter(e=>[e.a,e.b].includes("xbar")));
  assert.deepEqual(initial.ids,arch("xbar").ids);
  assert.deepEqual(initial.edges,arch("xbar").edges);
  const html=(node,view)=>arch(node,view).content.replaceAll("&nbsp;"," ");
  for(const view of ["modules","map"]){
    const rom=html("rom",view);
    for(const s of ["S7","64 KiB","0x2000_ffff","8 KiB","0x2000_1fff","BOOTROM_AW=13","protosoc.v#L54"])assert(rom.includes(s),s);
    assert.doesNotMatch(rom.split("<section>")[0],/64 B|0x2000_003f/);
    assert.equal(rom.includes("STA · 64 B"),view==="modules");
  }
  const reg=(id,off,name,fields)=>assert(html(id).includes(
    `<tr><td>${off}</td><td>${name}</td><td>${fields}</td></tr>`),id+" +"+off+" "+name);
  const sram=html("sram");
  for(const part of ["0x0f00_0000 – 0x0f01_ffff","0x0f00_0000 – 0x0f00_3fff","128 KiB","16 KiB",
    "SRAM_SP=1","SRAM_AW=14",L("低 14 位","low 14 address bits"),"RRESP/BRESP","OKAY",
    L("0x0f00_4000 与基址","0x0f00_4000 can alias"),L("SLVERR 规则不适用","SLVERR rule for out-of-range accesses does not apply")])
    assert(sram.includes(part),part);
  for(const id of ["sram","plic","clint",...slots.map(([key])=>key)]){
    const intro=view=>html(id,view).split("<section>")[0];
    const paragraphs=view=>intro(view).match(/<p>.*?<\/p>/gs);
    assert(paragraphs("modules")?.length,id+" description");
    assert.deepEqual(paragraphs("modules"),paragraphs("map"),id+" module / address map");
    assert.equal(intro("modules").match(/<div class="decode">.*?<\/code>/s)?.[0],
      intro("map").match(/<div class="decode">.*?<\/code>/s)?.[0],id+" decoding");
  }
  assert.match(html("xbar"),L(/每拍.*最多一次.*AR.*并行.*按主控.*DECERR/,/at most one.*AR.*per cycle.*parallel.*per master.*DECERR/));
  reg("i2c","0c","CR (W)","[7] STA [6] STO [5] RD [4] WR [3] ACK [0] IACK");
  reg("i2c","0c","SR (R)","[7] RxACK [6] BUSY [5] AL [1] TIP [0] IF");
  assert.match(html("i2c"),/PSTRB\[0\]=1.*EN=1.*TIP=0.*STA.*STO.*RD.*WR/);
  assert.match(html("i2c"),L(/ACK=0 应答.*ACK=1 不应答/,/ACK=0 sends an ACK.*ACK=1 sends a NACK/));
  assert.match(html("i2c"),L(/IACK=1.*独立清 IF.*即使 TIP=1.*EN=0/,/IACK=1.*clears IF even with TIP=1 or EN=0/));
  assert.doesNotMatch(html("i2c"),/TIP 为 1 时命令写入无效|Command writes are ignored while TIP/);
  reg("spi","10","CTRL","[13] ASS [12] IE [11] LSB [10] TX_NEG [9] RX_NEG [8] GO_BSY [6:0] CHAR_LEN");
  assert.match(html("spi"),L(/GO_BSY 读出 BUSY.*空闲时写 1.*CHAR_LEN=0.*128 位/,/GO_BSY reads as BUSY.*Write 1.*when idle.*CHAR_LEN=0.*128 bits/));
  reg("uart","00","RBR / THR","DLAB=0 · R / W");
  reg("uart","01","IER","DLAB=0 · [1] THRE [0] RDA");
  reg("uart","00","DLL","DLAB=1 · R/W · [7:0]");
  reg("uart","01","DLM","DLAB=1 · R/W · [7:0]");
  assert.doesNotMatch(html("uart"),/¹/);
  reg("plic","200004","CLAIM","R · ID");
  reg("plic","200004","COMPLETE","W · ID");
  assert.doesNotMatch(html("plic"),/CLAIM\s*\/\s*DONE/);
  const arbitration=L(/已使能.*严格大于阈值.*等于阈值时不触发.*小编号优先/,/enabled pending.*strictly above.*Equality does not qualify.*lowest ID wins ties/);
  assert.match(html("plic"),arbitration);
  for(const [i,[id,trigger,clear]] of irqChecks.entries()){
    const {ids,edges,content}=arch(id,"irq");
    assert.deepEqual(ids,[id,"plic","core"]);
    assert.deepEqual(edges.map(e=>e.id),[id+"-plic","plic-core"]);
    assert(content.includes("IRQ"+(i+1)+" · ")&&content.includes("IRQ7/8"),id);
    assert.match(content,trigger);
    assert.match(content,clear);
    assert.match(content,arbitration);
    assert.match(content,L(/读 CLAIM.*外设清源.*COMPLETE.*只释放认领/,/Read CLAIM.*clear the source at the peripheral.*COMPLETE.*only releases the claim/));
  }
  assert.deepEqual(arch("clint","irq").ids,["clint","core"]);
  assert.match(html("clint","irq"),L(/直达 CPU/,/directly to the CPU/));
  for(const id of ["dma","dmactl","nor","norctl"])assert.doesNotMatch(html(id),/Other interface of/);
  assert.doesNotMatch(html("clint")+html("spi")+nodes.down.sub,/\d+ bit\b/);
}
function edge([x,y],b) {
  return ((x===b.x||x===b.x+b.w)&&y>=b.y&&y<=b.y+b.h)||
    ((y===b.y||y===b.y+b.h)&&x>=b.x&&x<=b.x+b.w);
}
function validateSheet({nodes,links}){
  const boxes=Object.values(nodes);
  for(const n of boxes){
    assert.equal(lessons[n.id]?.length,3,n.id);
    for(const b of boxes)if(b!==n)assert(n.x+n.w<=b.x||b.x+b.w<=n.x||n.y+n.h<=b.y||b.y+b.h<=n.y,n.id+" / "+b.id);
  }
  const segments=[];
  for(const link of links){
    const {a,b,points,id}=link;
    assert(edge(points[0],nodes[a])&&edge(points.at(-1),nodes[b]),"Detached "+id);
    for(let i=1;i<points.length;i++) {
      const [x,y]=points[i-1],[u,v]=points[i];
      assert((x===u)!==(y===v),id);
      const axis=x===u?"v":"h",rail=x===u?x:y;
      const [lo,hi]=[x===u?y:x,x===u?v:u].sort((a,b)=>a-b);
      for(const s of segments) {
        if(s.axis!==axis||s.rail!==rail||Math.min(s.hi,hi)<=Math.max(s.lo,lo))continue;
        const commonBus=link.kind==="apb"&&a==="bridge"&&s.link.a===a;
        const commonIrq=link.kind==="irq"&&b==="plic"&&s.link.b===b;
        assert(link!==s.link&&link.kind===s.link.kind&&(commonBus||commonIrq),id+" overlaps "+s.link.id);
      }
      segments.push({axis,rail,lo,hi,link});
      for(const n of boxes)assert(Math.min(x,u)>=n.x+n.w||Math.max(x,u)<=n.x||
        Math.min(y,v)>=n.y+n.h||Math.max(y,v)<=n.y,id+" crosses "+n.id);
    }
  }
}
validateSheet({nodes,links});
for(const [coreArch,coreAxiDw] of [["dual",64],["quad",128]]){
  const sheet=replaySheet({coreArch,coreAxiDw,downsizerActive:true});
  assert.equal(sheet.nodes.xbar,nodes.xbar);
  assert(sheet.links.some(w=>w.id==="core-down"));
  assert(sheet.links.some(w=>w.id==="down-xbar"));
  assert(!sheet.links.some(w=>w.id==="core-xbar"));
  validateSheet(sheet);
}
const counts={top:0,ip:0,mapped:0,exempt:0,repeat:0,triple:0};
const formatted=x=>x.toLocaleString("en-US",{maximumFractionDigits:0});
const top=timing.designs[timing.top],down=timing.designs.axi_downsizer;
const width=side=>Object.keys(down.ports).filter(pin=>pin.startsWith(side+"_wdata[")).length;
assert.equal(downsizerWidth(timing),width("s")+"→"+width("m"));
const budget=dir=>["min","max"].map(k=>
  Number(ipSdc.match(new RegExp("set_"+dir+"_delay .*?-"+k+" ([0-9.]+) "))[1])).join("–")+" ns";
assert.equal(budget("input"),budget("output"));
const slackText=x=>(x>0?"+":"")+x.toFixed(3);
function checkScope({view,ip,mhz,corner,query,check},{band,content},L){
  const name=view==="ip"?ip:timing.top,{stats,scenarios}=timing.designs[name];
  const scene=scenarios[mhz+"-"+corner],path=scene[check][query];
  assert(band.includes(name+" · ")&&band.includes(mhz+" MHz · "+corner.toUpperCase()+" · "+(check==="setup"?"Setup":"Hold")));
  assert(band.includes(formatted(stats.standard_cells)+" cells · "+formatted(stats.ff)+" FF"));
  assert.equal(band.includes(" SRAM"),Object.keys(stats.macros).length>0);
  assert.equal(band.includes("protosoc.sdc"),view==="top");
  assert.equal(band.includes("ip.sdc")&&band.includes(budget("input")),view==="ip");
  assert.equal(content.includes("Boot ROM"),view==="top");
  assert.equal(content.includes(L("仅收紧时钟约束","tightens only the clock")),Number(mhz)!==top.parameters.CLK_HZ/1e6);
  assert(content.includes(L("理想时钟","Ideal clocks"))&&content.includes(L("板级实测","board speed")));
  if(name==="axi_downsizer")assert(content.includes(downsizerWidth(timing))&&content.includes(L("未实例化","does not instantiate")));
  for(const type of ["setup","hold"]){
    const value=scene[type].all.slack_ns;
    const card=content.split(`data-worst="${type}"`)[1].split("</div>")[0];
    assert(card.includes(value<0?L("违例","Violated"):L("通过","Met")));
    assert(card.includes(`<b class="${value<0?"fail":"pass"}">${slackText(value)}</b> ns`));
  }
  assert.match(content,/<div class="drawer-heading"><h2>[^<]+<\/h2>[^]*?<\/div><div class="mc-decision-kpis">/);
  assert(content.indexOf('class="mc-decision-kpis"')<content.indexOf('class="chain"'));
  const metrics=content.split('class="mc-decision-kpis"')[1].split('</div></div>')[0];
  assert(metrics.includes(`>${scene.period_ns} ns</strong>`));
  assert(metrics.includes(`>${path.arrival_ns.toFixed(3)} ns</strong>`));
  assert(metrics.includes(`>${path.slack_ns.toFixed(3)} ns</strong>`));
  assert.equal(metrics.includes("≈ "),check==="setup");
  if(check==="setup")assert(metrics.includes("≈ "+path.equivalent_mhz.toFixed(2)+" MHz"));
  assert(content.split('class="path-meta"')[1].split("</div>")[0].includes(formatted(path.endpoints)));
  const count=formatted(path.endpoints)+" "+L("端点",path.endpoints===1?"endpoint":"endpoints");
  assert(content.includes(L("路径与源码","Path & RTL")+" · "+count+"</h3>"));
  assert(content.includes(L("所选路径","Selected path")+" · "+count+"</span>"));
}
function checkOverview(mhz,corner,scene){
  for(const L of [z=>z,(_,e)=>e]){
    const {band,content}=panel({mode:"sdc",view:"index",mhz,corner},timing,rules,L);
    const exempt=scene.audit.unconstrained.filter(pin=>rules.rules.some(r=>!r.query&&r.ports.includes(pin))&&top.ports[pin]==="output");
    assert.deepEqual([...band.matchAll(/class="sdc-count">[^<]*<b>([\d/]+)<\/b>/g)].map(m=>m[1]),[
      Object.keys(rules.port_classes).length+"/"+rules.port_bits,String(exempt.length),String(rules.constant_outputs.length),String(scene.audit.unexpected.length)
    ]);
    assert(content.includes(L("不能重复计数","Count them only once")));
    assert(content.includes(L("多位也可汇入同一端点","several bits can share an endpoint")));
    for(const check of ["setup","hold"])for(const sort of ["area","ff","fmax"]){
      const page=panel({mode:"sta",view:"compare",mhz,corner,check,sort},timing,rules,L);
      assert(!/protosoc| cells | SRAM|undefined|NaN/.test(page.band));
      assert(page.band.includes("ip.sdc")&&page.band.includes(budget("input")));
      assert(page.content.includes("40 MHz / SS")&&page.content.includes(L("集成参考","Integration reference")));
      assert(page.content.includes(downsizerWidth(timing))&&page.content.includes(L("不可相加","Do not sum")));
      assert(page.content.includes(downsizerWidth(timing)+L(" 位"," bits")));
      const rows=[...page.content.matchAll(/<tr data-ip="([^"]+)"[^>]*>(.*?)<\/tr>/g)];
      assert.deepEqual(rows.map(m=>m[1]).sort(),Object.keys(ipNodes).sort());
      for(const [,key,row] of rows){
        const ip=timing.designs[key],report=ip.scenarios[mhz+"-"+corner][check].all;
        const cols=[...row.matchAll(/<td>(.*?)<\/td>/g)].map(m=>m[1].replace(/<[^>]*>/g,""));
        assert.deepEqual(cols,[key,formatted(ip.stats.area_um2.total),formatted(ip.stats.ff),
          ip.scenarios["40-ss"].setup.all.equivalent_mhz.toFixed(1),report.slack_ns.toFixed(3)]);
      }
    }
  }
}
function checkPanel(state,ids) {
  let result;
  for(const L of [(zh,en)=>zh,(zh,en)=>en]){
    result=panel({...state,delays},timing,rules,L);
    assert(!/undefined|NaN/.test(result.band+result.content),JSON.stringify(state));
    assert(!result.band.includes("<select"),"Read-only status band");
    assert.deepEqual(result.ids,ids);
    if(state.mode==="sta"){
      checkScope(state,result,L);
      assert.equal(result.edges.length,ids.length-1);
      assert.equal(result.segments.length,ids.length-1);
      assert.equal((result.content.match(/data-pass=/g)??[]).length,ids.length-1);
    }
  }
  return result;
}
// Click targets belong to the row and column, even when both previous selections differ.
function checkSdc(rule,mhz,corner,scene){
  const {id,query,ports}=rule,sc=mhz+"-"+corner;
  const state={mode:"sdc",view:"rules",mhz,corner,rule:id,ip:"axi_xbar"};
  checkPanel(state,ruleNodes[id]);
  for(const en of [false,true]){
    const L=(zh,english)=>en?english:zh;
    const content=panel(state,timing,rules,L).content;
    if(en)assert(content.includes(`Port coverage · ${ports.length} ${ports.length===1?"bit":"bits"}</h3>`));
    assert(content.includes(L(rule.zh,rule.en)));
    const coverage=content.split('class="sdc-coverage"')[1].split('class="sdc-scope"')[0];
    assert.deepEqual([...coverage.matchAll(/<strong>([\d,]+)<\/strong>/g)].map(m=>m[1]),
      [formatted(ports.length),...["setup","hold"].map(side=>formatted(rule.checks[sc][side].endpoints))]);
    const constants=ports.filter(pin=>rules.constant_outputs.includes(pin));
    if(constants.length&&query!=="all")assert(content.includes(constants.length+L(" 位输出为常量"," constant outputs")));
    if(!query)assert(!content.includes("data-query=")&&content.includes(L("无同步裕量","no synchronous slack")));
    if(query==="all")assert(content.includes(L("全局最差路径","top-level worst paths")));
    const spi=id.startsWith("spi_");
    const verdict=content.match(/class="callout sdc-verdict">([\s\S]*?)<\/div>/)?.[1];
    assert.equal(!!verdict,spi);
    if(spi){
      const direction=id==="spi_in"?L("输入","input"):L("输出","output");
      assert(verdict.includes(`SPI ${direction} · ${mhz} MHz · ${corner.toUpperCase()}`));
    }
    for(const [i,check] of ["setup","hold"].entries()){
      const value=rule.checks[sc][check].slack_ns;
      const prior={...state,mhz:mhz==="40"?"100":"40",check:i?"setup":"hold"};
      for(const html of [content,panel(prior,timing,rules,L).content]){
        const tr=html.split(`<th scope="row">${mhz}</th>`)[1].split("</tr>")[0];
        const cell=tr.split("<td>")[i+1].split("</td>")[0];
        if(value==null){assert.equal(cell,"—");continue;}
        const target=Object.fromEntries(Array.from(cell.matchAll(/data-(\w+)="([^"]+)"/g),m=>[m[1],m[2]]));
        assert.deepEqual(target,{query,mhz,corner,check});
        assert(cell.includes(`>${value>0?"+":""}${value.toFixed(3)}</b>`));
        const report=scene[check][query];
        assert.equal(value,report.slack_ns);
        const sta=panel({...prior,mode:"sta",view:"top",...target,delays},timing,rules,L);
        assert(sta.content.includes(report.report_sha256));
        if(spi){
          const pin=id==="spi_in"?report.start:report.end;
          const result=value<0?L("违例","violated"):L("通过","met");
          const line=verdict.split(i?">Hold<":">Setup<")[1].split(">Hold<")[0];
          assert(line.includes(pin)&&line.includes(value.toFixed(3))&&line.includes("ns · "+result));
        }
      }
      if(!en)counts[value==null?"exempt":"mapped"]++;
    }
  }
}
// Independent of pathNodes(): map the physical instance and port at every
// reported pin before collapsing adjacent visits.
function reportOwner(pin){
  if(!pin.includes("/"))return {spi:"sd",nor:"flash",sdram:"dramio"}[pin.split("_")[0]];
  return boxes.find(n=>n.instance===pin.split("/")[0]&&!["norctl","dmactl"].includes(n.id))?.id;
}
function checkProjection(result,path,ids){
  const {edges,content}=result;
  assert(content.includes(path.report_sha256));
  for(const end of [path.start,path.end])assert(content.includes(end));
  const svg=drawing({...result,sta:true,hidden:new Set(),L:z=>z});
  const passes=[...svg.matchAll(/<g class="sta-pass" ([^>]+)>([\s\S]*?)<\/g>/g)];
  assert.equal(passes.length,ids.length-1);
  assert.equal(svg.includes('class="sta-pair"'),ids.includes("flash"));
  if(ids.includes("flash")){
    assert.deepEqual(edges.map(e=>e.id),["flash-norctl"]);
    assert(!svg.match(/class="sta-pair"[^>]*>[^]*?<\/g>/)[0].includes("marker-end"));
  }
  const runs=[],badges=[];
  for(const [i,[,attrs,body]] of passes.entries()){
    const link=edges[i],s=result.segments[i];
    const from=ids[i],to=ids[i+1],reverse=link.a===to;
    const source=reverse?link.b:link.a,target=reverse?link.a:link.b;
    const data=Object.fromEntries([...attrs.matchAll(/data-(\w+)="([^"]+)"/g)].map(m=>[m[1],m[2]]));
    assert.deepEqual(data,{order:String(i+1),link:link.id,from,to,direction:reverse?"reverse":"forward",source,target});
    assert.equal(reportOwner(path.pins[s.exit]),from);
    assert.equal(reportOwner(path.pins[s.entry]),to);
    assert(s.exit<s.entry&&(!i||result.segments[i-1].entry<=s.exit));
    assert(content.includes(`data-pins="${path.pins[s.exit]} → ${path.pins[s.entry]}"`));
    const points=body.match(/<path d="M([^"]+)" marker-end="url\(#arrow-sta\)"/)[1].split("L").map(p=>p.split(",").map(Number));
    const original=reverse?link.points.toReversed():link.points;
    assert.equal(points.length,original.length);
    assert(edge(points[0],nodes[source]));
    if(link.id==="clint-core")assert.deepEqual(points.at(-1),[250,nodes.core.y-8]); // IRQ pad
    else assert(edge(points.at(-1),nodes[target]));
    for(const [j,[x,y]] of points.entries()){
      assert(Math.abs(x-original[j][0])<=14&&Math.abs(y-original[j][1])<=14);
      if(!j)continue;
      const [a,b]=points[j-1];
      for(const [axis,delta] of [x-a,y-b].entries())
        assert.equal(Math.sign(delta),Math.sign(original[j][axis]-original[j-1][axis]));
      const box=[Math.min(x,a),Math.min(y,b),Math.max(x,a),Math.max(y,b)];
      for(const p of runs)if(p.link===link&&p.index!==i)
        assert(box[0]>p.box[2]||box[2]<p.box[0]||box[1]>p.box[3]||box[3]<p.box[1],link.id+" lanes intersect");
      runs.push({box,index:i,link});
    }
    const [,x,y,r]=body.match(/<circle cx="([^"]+)" cy="([^"]+)" r="([^"]+)"/).map(Number);
    assert(body.includes(`class="step-number">${i+1}</text>`));
    assert(runs.some(({index,box:[a,b,c,d]})=>index===i&&x>=a&&x<=c&&y>=b&&y<=d));
    for(const [u,v] of badges)assert(Math.hypot(x-u,y-v)>2*r);
    for(const n of boxes)assert(x+r<=n.x||x-r>=n.x+n.w||y+r<=n.y||y-r>=n.y+n.h,link.id+" badge covers "+n.id);
    badges.push([x,y]);
  }
}
for(const [ip,design] of Object.entries(timing.designs)){
  const view=ip==="protosoc"?"top":"ip";
  for(const [sc,scene] of Object.entries(design.scenarios)){
    const [mhz,corner]=sc.split("-");
    if(view==="top"){
      checkOverview(mhz,corner,scene);
      for(const rule of rules.rules)checkSdc(rule,mhz,corner,scene);
    }
    for(const check of ["setup","hold"])for(const [query,path] of Object.entries(scene[check])){
      const ids=view==="top"?path.pins.map(reportOwner).filter(Boolean).filter((id,i,a)=>a[i-1]!==id):[ipNodes[ip]];
      assert(ids.length&&route(ids).every(Boolean),query+" "+ids);
      const result=checkPanel({mode:"sta",view,ip,mhz,corner,query,check},ids);
      checkProjection(result,path,ids);
      const edges=route(ids);
      const repeats=Math.max(0,...edges.map(e=>edges.filter(w=>w.id===e.id).length));
      if(repeats>1)counts.repeat++;
      if(repeats>2)counts.triple++;
      const parts=delayParts(path,view==="ip"?ip:null,delays);
      const spans=delays.get(path.report_sha256);
      assert.equal(Number(spans.at(-1).split(":")[0]),path.pins.length-1);
      assert(Math.abs(parts.reduce((sum,[,ns])=>sum+ns,0)/1e6-path.arrival_ns)<.006);
      counts[view]++;
    }
  }
}
assert.equal(counts.repeat,52);
assert.equal(counts.triple,6);
console.log("STA projection ·",counts.repeat,"repeated routes,",counts.triple,"triple passes");
assert.equal(counts.mapped,108);
assert.equal(counts.exempt,72);
console.log("SDC ·",counts.mapped,"routable checks,",counts.exempt,"exempt");
console.log("SoC UI · "+boxes.length+" nodes, "+links.length+" orthogonal routes, 16 IPs, 15 SDC groups, "+
  counts.top+" top paths, "+counts.ip+" IP paths (zh/en)");
