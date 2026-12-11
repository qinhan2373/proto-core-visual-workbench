import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {nodes,links,route,ruleNodes,pathNodes,ipNodes,windows,slots} from "../js/soc-map.js?v=soc-a1";
import {lessons} from "../js/soc-lessons.js?v=soc-a1";
import {panel} from "../js/soc-panels.js?v=soc-a1";

const [timing,rules]=await Promise.all(["timing","sdc-rules"].map(async name=>
  JSON.parse(await readFile(new URL("../data/proto-soc/"+name+".json",import.meta.url),"utf8"))));
const boxes=Object.values(nodes);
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
for(const {a,b,points,id} of links){
  assert(edge(points[0],nodes[a])&&edge(points.at(-1),nodes[b]),"Detached "+id);
  for(let i=1;i<points.length;i++) {
    const [x,y]=points[i-1],[u,v]=points[i];
    assert((x===u)!==(y===v),id);
    for(const n of boxes)assert(Math.min(x,u)>=n.x+n.w||Math.max(x,u)<=n.x||
      Math.min(y,v)>=n.y+n.h||Math.max(y,v)<=n.y,id+" crosses "+n.id);
  }
}
const counts={top:0,ip:0};
function checkPanel(state,ids) {
  for(const L of [(zh,en)=>zh,(zh,en)=>en]){
    const result=panel(state,timing,rules,L);
    assert(!/undefined|NaN/.test(result.band+result.content),JSON.stringify(state));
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
      counts[view]++;
    }
  }
}
console.log("SoC UI · "+boxes.length+" nodes, "+links.length+" orthogonal routes, 16 IPs, 15 SDC groups, "+
  counts.top+" top paths, "+counts.ip+" IP paths (zh/en)");
