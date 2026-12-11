import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {nodes,links,regions,route,ruleNodes,pathNodes,ipNodes,windows,slots} from "../js/soc-map.js?v=soc-b1";
import {lessons} from "../js/soc-lessons.js?v=soc-b1";
import {panel,delayParts} from "../js/soc-panels.js?v=soc-b1";

const [timing,rules]=await Promise.all(["timing","sdc-rules"].map(async name=>
  JSON.parse(await readFile(new URL("../data/proto-soc/"+name+".json",import.meta.url),"utf8"))));
const table=await readFile(new URL("../reports/proto-soc-delay.tsv",import.meta.url),"utf8");
const delays=new Map(table.trim().split(/\r?\n/).map(line=>{
  const [hash,...spans]=line.split("\t");
  return [hash,spans];
}));
const [shell,css,atlas,entry]=await Promise.all(["soc.html","css/soc.css","js/soc-atlas.js","js/soc.js"].map(file=>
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
for(const n of boxes){
  assert.equal(lessons[n.id]?.length,3,n.id);
  for(const b of boxes)if(b!==n)assert(n.x+n.w<=b.x||b.x+b.w<=n.x||n.y+n.h<=b.y||b.y+b.h<=n.y,n.id+" / "+b.id);
}
function edge([x,y],b) {
  return ((x===b.x||x===b.x+b.w)&&y>=b.y&&y<=b.y+b.h)||
    ((y===b.y||y===b.y+b.h)&&x>=b.x&&x<=b.x+b.w);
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
const counts={top:0,ip:0};
function checkPanel(state,ids) {
  for(const L of [(zh,en)=>zh,(zh,en)=>en]){
    const result=panel({...state,delays},timing,rules,L);
    assert(!/undefined|NaN/.test(result.band+result.content),JSON.stringify(state));
    assert(!result.band.includes("<select"),"Read-only status band");
    assert.deepEqual(result.ids,ids);
    if(state.mode==="sta")assert.equal(result.edges.length,ids.length-1);
  }
}
for(const [ip,design] of Object.entries(timing.designs)){
  const view=ip==="protosoc"?"top":"ip";
  for(const [sc,scene] of Object.entries(design.scenarios)){
    const [mhz,corner]=sc.split("-");
    if(view==="top")for(const {id,query} of rules.rules){
      if(query)assert(scene.setup[query]&&scene.hold[query],id+" missing STA target");
      checkPanel({mode:"sdc",view:"rules",mhz,corner,rule:id},ruleNodes[id]);
    }
    for(const check of ["setup","hold"])for(const [query,path] of Object.entries(scene[check])){
      const ids=view==="top"?pathNodes(path,rules.port_classes):[ipNodes[ip]];
      assert(ids.length&&route(ids).every(Boolean),query+" "+ids);
      checkPanel({mode:"sta",view,ip,mhz,corner,query,check},ids);
      const parts=delayParts(path,view==="ip"?ip:null,delays);
      const spans=delays.get(path.report_sha256);
      assert.equal(Number(spans.at(-1).split(":")[0]),path.pins.length-1);
      assert(Math.abs(parts.reduce((sum,[,ns])=>sum+ns,0)/1e6-path.arrival_ns)<.006);
      counts[view]++;
    }
  }
}
console.log("SoC UI · "+boxes.length+" nodes, "+links.length+" orthogonal routes, 16 IPs, 15 SDC groups, "+
  counts.top+" top paths, "+counts.ip+" IP paths (zh/en)");
