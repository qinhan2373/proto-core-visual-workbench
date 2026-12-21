// Compact companions intern read-only records in first-use order. A reference
// is either one record index or an ordered list of indices for a sampled row.
const decodedCompanions=new WeakMap();
function recordsAt(table,row){
  return table.refs[row].map(index=>table.records[index]);
}

export function decodeCompanion(raw){
  if(raw.schema!=="proto-soc-core/v2")return raw;
  const cached=decodedCompanions.get(raw);
  if(cached)return cached;
  const {absCycles,peer}=raw.meta;
  const devices=Object.entries(peer.deviceState);
  const {keys,delta,instructions}=raw.frames;
  const samples=absCycles.map((_,i)=>({
    peripherals:recordsAt(peer.peripherals,i),
    interrupts:recordsAt(peer.interrupts,i),
    deviceState:Object.fromEntries(devices.map(([name,table])=>[name,table.records[table.refs[i]]]))
  }));
  const frames=delta.map((pairs,t)=>{
    const changes={};
    for(let i=0;i<pairs.length;i+=2)changes[keys[pairs[i]]]=pairs[i+1];
    return {t,absCycle:absCycles[t],delta:changes,instructions:recordsAt(instructions,t),peer:samples[t]};
  });
  const values=raw.values.refs.map(index=>raw.values.records[index]);
  const trace={...raw,schema:"proto-soc-core/v1",meta:{...raw.meta,peer:samples},values,frames};
  decodedCompanions.set(raw,trace);
  return trace;
}

// Proto-SoC v3 APB bridge states and populated slots.
const IDLE=0, READ_SETUP=1, READ_ACCESS=2, WRITE_DATA=4, WRITE_SETUP=5, WRITE_ACCESS=6;
const targets={
  0:["uart","UART16550"],
  1:["nor-control","NOR Control"],
  2:["gpio","GPIO"],
  3:["spi","SPI"],
  4:["i2c","I2C"],
  14:["dma-control","DMA Control"],
  15:["sysctrl","SYSCTRL"]
};

const handshake=(pins,channel)=>pins["m0."+channel+"valid"]===1&&pins["m0."+channel+"ready"]===1;
const writeGrant=pins=>pins["xbar.wr_busy"]===1&&pins["xbar.wr_g"]===0&&pins["xbar.wr_t"]===3;

function addressOrigin(pins,cycle){
  const read=handshake(pins,"ar")&&pins["xbar.ar_fire"]===1&&
    pins["xbar.ar_g"]===0&&pins["xbar.ar_t"]===3;
  const write=handshake(pins,"aw")&&pins["xbar.aw_fire"]===1&&
    pins["xbar.w_g"]===0&&pins["xbar.w_t"]===3;
  if(read===write)return null;
  const channel=write?"aw":"ar";
  const address=pins["m0."+channel+"addr"];
  // The companion captures single-beat accesses to this bridge.
  if(pins["m0."+channel+"len"]!==0||!Number.isInteger(address)||
    address<0x10000000||address>0x1000ffff)return null;
  const slot=(address>>>12)&15;
  if(!targets[slot])return null;
  return {write,address,slot,cycle,expected:write?WRITE_DATA:READ_SETUP};
}

function peripheralSample(pins,entries,origin,access){
  const {write,address,slot}=origin;
  const [name,target]=targets[slot];
  const addr=address&0xfff;
  const select=1<<slot;
  const readyMask=pins["bridge.pready"];
  if(pins["bridge.psel"]!==select||pins["bridge.win"]!==slot||
    pins["bridge.paddr"]!==addr||pins["bridge.penable"]!==Number(access)||
    pins["bridge.pwrite"]!==Number(write)||!Number.isInteger(readyMask))return null;
  const ready=(readyMask&select)!==0;
  const accepted=access&&ready, wait=access&&!ready;
  const completion=accepted?"apb-access":null;
  // Wide captures have no companion table. Project the same fields from
  // bridge pins after validating the accepted M0 address and write grant.
  const entry=entries===null?{name,request:true,accepted,wait,completion,
    detail:{bus:"apb",slot,addr,write,access,ready,wdata:pins["bridge.pwdata"],
      wstrb:pins["bridge.pstrb"],rdata:pins["bridge.prdata"]}}:entries.length===1?entries[0]:null;
  const detail=entry?.detail;
  if(entry?.name!==name||entry.request!==true||entry.accepted!==accepted||
    entry.wait!==wait||entry.completion!==completion||detail.slot!==slot||
    detail.addr!==addr||detail.write!==write||detail.access!==access||
    detail.ready!==ready||detail.wdata!==pins["bridge.pwdata"]||
    detail.wstrb!==pins["bridge.pstrb"]||detail.rdata!==pins["bridge.prdata"])return null;
  if(write&&(detail.wdata!==origin.wdata||detail.wstrb!==origin.wstrb))return null;
  return {...entry,detail:{...detail,master:"M0",target,
    phase:accepted?"access":wait?"wait":"setup",
    bridgeAddress:address,sourceAbsCycle:origin.cycle,
    writeDataAbsCycle:origin.writeDataAbsCycle??null,setupAbsCycle:origin.setupAbsCycle}};
}

// Match only in-window, pre-rising-edge observations. The result is indexed
// by companion row and lives alongside the captured peer summaries.
export function coreApbPeers(raw){
  const result=Array(raw.cycles).fill(null);
  const {absCycles,windows,peer}=raw.meta;
  for(const [first,last] of windows){
    let pins={}, origin=null;
    for(let i=first;i<=last;i++){
      const frame=raw.frames?.[i], cycle=absCycles[i];
      if(i===first||cycle!==absCycles[i-1]+1||!frame?.delta){
        pins={};
        origin=null;
      }
      if(!frame?.delta)continue;
      Object.assign(pins,frame.delta);
      const state=pins["bridge.state"];
      if(pins["reset.rst"]!==0||!Number.isSafeInteger(cycle)){
        origin=null;
        continue;
      }
      if(state===IDLE&&pins["bridge.psel"]===0&&pins["bridge.penable"]===0){
        origin=addressOrigin(pins,cycle);
        continue;
      }
      if(!origin||state!==origin.expected||pins["bridge.addr"]!==origin.address||
        (origin.write&&!writeGrant(pins))){
        origin=null;
        continue;
      }
      if(state===WRITE_DATA){
        if(pins["bridge.psel"]!==0||pins["bridge.penable"]!==0){
          origin=null;
        }else if(handshake(pins,"w")){
          const wdata=pins["m0.wdata"], wstrb=pins["m0.wstrb"];
          origin=pins["xbar.w_fire"]===1&&pins["m0.wlast"]===1&&
            Number.isInteger(wdata)&&Number.isInteger(wstrb)?
            {...origin,wdata,wstrb,writeDataAbsCycle:cycle,expected:WRITE_SETUP}:null;
        }
        continue;
      }
      const access=state===READ_ACCESS||state===WRITE_ACCESS;
      if(!access)origin.setupAbsCycle=cycle;
      const entries=(peer?.[i]??frame.peer)?.peripherals??[];
      const sample=peripheralSample(pins,raw.meta.downsizerActive?null:entries.filter(entry=>entry.detail?.bus==="apb"),origin,access);
      result[i]=sample;
      if(!sample||sample.accepted)origin=null;
      else origin.expected=origin.write?WRITE_ACCESS:READ_ACCESS;
    }
  }
  return result;
}
