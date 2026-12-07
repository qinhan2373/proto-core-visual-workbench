import {dividerSample} from "./pipeline-config.js";
import {Trace,formatValue} from "./data.js?v=5e832a8284d1e9ce";
import {phrase} from "./workbench-i18n.js?v=5e832a8284d1e9ce";
import {cacheProjector,waitingForBus} from "./single-cache.js?v=split-cache-1";
import {cacheBusStory} from "./cache-bus-story.js";

const stages={sample:"EX",fetch:"IF","fetch-return":"IF","ifu-hold":"IF",dispatch:"ID",stall:"ST",exec:"EX",wb:"WB",memory:"M",redirect:"PC",complete:"C",trap:"T",kill:"K"};
const names={sample:["保持","Hold"],fetch:["取指请求","Fetch request"],"fetch-return":["指令返回","Fetch return"],"ifu-hold":["等待派发","Queued"],
  dispatch:["派发","Issue"],stall:["派发等待","Dispatch Stall"],exec:["执行","Execute"],wb:["写回","Writeback"],
  memory:["访存","Memory"],redirect:["重定向","Redirect"],complete:["提交","Retire"],trap:["异常入口","Trap entry"],kill:["冲刷","Killed"]};
const memory=["ifu--irouter","lsu--drouter","irouter--icache","drouter--dcache","icache--arbiter","dcache--arbiter","arbiter--axi"];

export function reasonsText(reasons,t=phrase) {
  const labels={group_raw_rs1:"组内 RAW rs1",group_raw_rs2:"组内 RAW rs2",group_waw_rd:"组内 WAW rd",older_slot:"前槽尚未派发",
    upper_slot_undefined:"当前槽无法译码",slot0_required:"仅限 S0",slot0_exclusive:"S0 独占",score_raw_rs1:"Scoreboard RAW rs1",
    score_raw_rs2:"Scoreboard RAW rs2",score_waw_rd:"Scoreboard WAW rd",mdu_in_flight:"MDU 在途",target_not_ready:"目标单元未就绪",
    trap_pending:"正在处理异常",mlu_before:"前槽占用乘法单元",lsu_block:"LSU 忙",lsu_before:"前槽访存",cf_before:"前槽控制流",jumped:"重定向",ex_kill:"执行级冲刷"};
  return reasons.map(key=>t(labels[key] ?? key,key==="upper_slot_undefined" ? "unsupported in this slot" : key.replaceAll("_"," "))).join(" · ");
}
// Extract one packed port without converting wide buses to imprecise JS Numbers.
function portValue(raw, width, index, totalWidth) {
  if (raw==null || index==null || index<0 || (index+1)*width>totalWidth) return null;
  if (/^[a-f0-9]+$/i.test(raw)) {
    const bits=(BigInt("0x"+raw)>>BigInt(width*index)) & ((1n<<BigInt(width))-1n);
    return bits.toString(16).padStart(Math.ceil(width/4),"0");
  }
  // An inactive sibling port may be unknown even though this word is valid.
  if (width%4===0) {
    const hex=raw.padStart(Math.ceil(totalWidth/4),/^[xz]/i.test(raw)?raw[0]:"0");
    const end=hex.length-index*width/4;
    return hex.slice(end-width/4,end);
  }
  return "x";
}
export function writePortSample(trace,k,port) {
  const valid=trace.int("top.u_core.wb_valid",k);
  if(valid==null || !(valid & (1<<port))) return {valid:valid==null ? null : false};
  const word=(pin,width)=>portValue(trace.value(pin,k),width,port,trace.width(pin));
  const rd=word("top.u_core.wb_addr",5);
  return {valid:true,rd:/^[a-f0-9]+$/i.test(rd ?? "") ? parseInt(rd,16) : null,data:word("top.u_core.wb_data",32)};
}
function owner(frame,id) {
  if(!frame.byInstruction.has(id)) frame.byInstruction.set(id,{residents:new Set(),links:new Set()});
  return frame.byInstruction.get(id);
}
function decisionFrame(trace,k,lanes) {
  const occupancy=trace.occupancy[k], events=trace.eventsAt(k);
  const slots=Array.from({length:lanes},(_,lane)=>occupancy.slots.find(s=>s.lane===lane) ??
    events.find(e=>e.kind==="stall" && e.lane===lane) ?? {lane});
  const held=slots.filter(s=>s.reasons), issued=occupancy.slots.length;
  const phase=trace.bit("top.rst",k) ? "reset" : events.some(e=>e.kind==="trap") ? "trap" :
    trace.bit("top.u_core.ifu_redirect_valid",k) ? "redirect" : issued ? "issue" :
    held.some(s=>s.reasons.some(r=>/score_|group_/.test(r))) ? "hazard" : held.length ? "held" :
    waitingForBus(trace,k,"d") ? "memory" : waitingForBus(trace,k,"i") ? "fetch-wait" : "idle";
  return {slots,issued,phase,division:dividerSample(trace,k),name:phase,execution:occupancy.execution,gate:{state:issued?"ISSUED":held.length?"HELD":"IDLE",reasons:[]},
    instructions:[],actions:[],modules:[],active:new Set(),waiting:new Set(),byInstruction:new Map(),transfers:[],
    signals:events.filter(e=>e.kind==="pipeline-signal"||e.kind==="late-forward")};
}
function slotFeedback(frame,lane) {
  // These masks describe the previous EX/hold stage, independently of today's ID decision.
  const names=["lane_kill","lane_defer","lane_held_drop","lane_held_write","alu_write","hold_valid"];
  return frame.signals.filter(e=>{
    const name=e.signal?.split(".").at(-1);
    if(!name)return false;
    if(/^lane1_|^alu1_/.test(name))return lane===1 && e.mask!==0;
    return names.includes(name) && (e.mask>>>lane & 1);
  }).map(e=>e.signal.split(".").at(-1));
}
export {slotFeedback};

function stepText(step,t=phrase) {
  const {kind,row,k,slot,values}=step, name="I"+row.id+" · "+row.asm;
  const head=slot!=null ? "S"+slot+" · " : "";
  const value=values.map(v=>v.name+" = 0x"+v.value).join(" · ");
  switch(kind) {
    case "dispatch":return head+name+t(" 派发至 "," issued to ")+row.unit.toUpperCase();
    case "stall":return head+name+" · "+reasonsText(step.reasons,t);
    case "wb":return name+" · "+row.wb.port+" → x"+row.wb.addr+" = 0x"+row.wb.data;
    case "exec":return step.module==="regfile" ? name+" · Regfile → "+row.unit.toUpperCase()+" · "+value :
      name+" · "+row.unit.toUpperCase()+t(" 执行中"," executing");

    case "memory":return name+" · D-Bus · "+value;
    case "redirect":return name+t(" 将取指重定向至 "," redirects fetch to ")+"0x"+row.nextPc;
    case "complete":return name+t(" 已提交"," retired");
    case "trap":return name+" · mcause = 0x"+row.fault.mcause+" · mepc = 0x"+row.fault.mepc;
    case "kill":return name+t(" 被冲刷"," flushed");
    case "fetch":return name+t(" 所在取指组发起读取"," fetched with its instruction group")+" · PC 0x"+row.pc;
    case "fetch-return":return name+t(" 指令字返回"," instruction word returned")+" · 0x"+row.inst;
    default:return name+t(" 等待后续采样动作"," awaiting the next recorded action")+" · T"+k+(value?" · "+value:"");
  }
}

export function createWideProgram(raw,config,links,revision) {
  if(raw.meta?.architecture!==config.id || raw.meta.rtl_revision!==revision || !raw.occupancy)
    throw Error("Incompatible "+config.title+" capture");
  const trace=new Trace(raw),rows=trace.instructions,lanes=config.lanes;
  const frames=Array.from({length:trace.cycles},(_,k)=>decisionFrame(trace,k,lanes));
  const cache=cacheProjector(links,memory);
  frames.forEach((frame,k)=>cache(frame,trace,k));
  const fetchAt=new Map(trace.fetches.map(packet=>[packet.cycle,packet]));
  const records=new Map(),cycleActions=new Map();
  for(const row of rows) {
    const start=row.fetch,end=row.complete ?? row.killed ?? trace.cycles-1;
    if(start==null) continue;
    const cycles=[],footprint={nodes:new Set(),links:new Set()};
    let count=0;
    for(let k=start;k<=end;k++) {
      const f=frames[k],slot=f.slots.find(s=>s.inst===row.id),steps=[];
      const add=(kind,module,legs=[],values=[],reasons=[])=>{
        const ids=legs.map(l=>l[0]).filter(id=>links[id]);
        const nodes=new Set([module,...ids.flatMap(id=>[links[id].from,links[id].to])].filter(Boolean));
        const parts=owner(f,row.id);
        for(const node of nodes){parts.residents.add(node);footprint.nodes.add(node);}
        for(const [id,field] of legs) {
          const bus=links[id]; if(!bus)continue;
          parts.links.add(id);footprint.links.add(id);f.active.add(id);
          if(kind==="stall") f.waiting.add(id);
          const candidates=field ? bus.signals.map(s=>s.split(" → ")).map(([src,dst],i)=>({src,dst,i})).filter(b=>b.src.endsWith("."+field)) : [];
          const i=(candidates.find(b=>b.dst.endsWith("."+field)) ?? candidates[0])?.i ?? -1;
          if(i<0)continue;
          const path=bus.signals[i].split(" → ")[0];
          if(trace.has(path) && !["fetch","fetch-return","memory"].includes(kind))f.transfers.push({instruction:row.id,link:id,state:kind==="stall"?"stalled":"fired",
            fields:[{path,lane:bus.signals.length>1?id+"#"+i:undefined}]});
        }
        const index=steps.length, linkId=ids[0], target=ids.length?links[ids.at(-1)].to:module;
        const step={id:row.id+":"+k+":"+index,inst:row.id,row,k,cycle:k,index,kind,slot:slot?.lane ?? (row.dispatch!=null && k>=row.dispatch ? row.lane : null),stage:stages[kind],unit:row.unit,priority:({trap:10,wb:9,dispatch:8,stall:7,exec:6})[kind] ?? 1,
          get label(){return phrase(...names[kind]);},short:stages[kind],module,target,cursorNodes:[...nodes],links:ids,linkIds:ids,
          linkId,values,reasons,hasSampledActivity:nodes.size>0,evidence:ids.length?(kind==="stall"?"wait":"data"):null,
          animatable:kind!=="stall" && ids.length>0 && values.length>0,stalled:kind==="stall"};
        steps.push(step);return step;
      };
      const val=(name,value,width=32)=>({name,value,width});
      if(k===start) {
        const fetch=fetchAt.get(k);
        const pc=fetch && parseInt(row.pc,16)-parseInt(fetch.addr,16);
        const accepted=fetch && pc>=0 && pc<4*fetch.words && pc%4===0;
        const data=[val("pc",row.pc)];
        if(accepted)data.push(val("ibus_addr",fetch.addr));
        add("fetch","ifu",accepted?[["ifu--irouter","ibus_addr"]]:[],data);
      }
      if(k===row.data) {
        const packet=fetchAt.get(row.fetch);
        const index=packet && (parseInt(row.pc,16)-parseInt(packet.addr,16))/4;
        const returned=packet?.data===k && packet.inst[index]===row.inst &&
          f.transfers.some(t=>t.link==="ifu--irouter" && t.fields.some(v=>v.path.endsWith(".ibus_rdata")));
        add("fetch-return","ifu",returned?[["ifu--irouter","ibus_rdata"]]:[],[val("inst_bits",row.inst)]);
      }
      if(slot?.reasons) {
        const legs=[];
        if(slot.reasons.some(r=>r.startsWith("score_")))legs.push(["dispatch--scoreboard",null]);
        if(slot.reasons.includes("mdu_in_flight"))
          for(const unit of new Set(f.execution.map(e=>e.unit).filter(u=>["dvu","mlu"].includes(u))))legs.push(["dispatch--"+unit,null]);
        if(slot.reasons.includes("lsu_block"))legs.push(["dispatch--lsu",null]);
        add("stall","dispatch",legs,[],slot.reasons);
      }
      if(k===row.dispatch) {
        const op=row.unit.replace(/\d+$/,"");
        const legs=[["ifu--dispatch","inst_bits"]];
        if(row.unit==="undef") {
          if(trace.bit("top.u_core.u_dispatch.fault_valid",k)) legs.push(["dispatch--fault_ctrl","fault_inst"]);
        } else {
          legs.push(["dispatch--"+row.unit,op==="alu" ? "alu_op" : op+"_valid"]);
        }
        const source=Object.keys(row.operands ?? {})[0];
        if(source) legs.push(["dispatch--regfile","rf_"+source+"_read_addr"]);
        const mark=trace.int("top.u_core.u_dispatch.score_mark_valid",k);
        if(mark!=null && (mark>>>slot.lane & 1))legs.push(["dispatch--scoreboard","score_mark_addr"]);
        add("dispatch","ifu",legs,[val("inst_bits",row.inst)]);
      }
      if(f.execution.some(e=>e.inst===row.id)) {
        // Operand reads belong to the issue edge, not each subsequent busy clock.
        add("exec",row.unit==="undef"?"fault_ctrl":row.unit,[],[]);
      }
      if(k===row.dispatch && Object.keys(row.operands ?? {}).length) {
        const operand=Object.keys(row.operands)[0],field="rf_"+operand+"_data";
        const values=Object.keys(row.operands).flatMap(source=>{
          const pin="rf_"+source+"_data", path="top.u_core.u_regfile."+pin;
          const word=portValue(trace.value(path,k),32,row.lane,trace.width(path));
          return word===null?[]:[val(pin,word)];
        });
        add("exec","regfile",[["regfile--"+row.unit,field]],values);
      }
      if(row.unit==="lsu" && f.execution.some(e=>e.inst===row.id) && trace.bit("top.u_core.u_lsu.dbus_valid",k)) {
        const pin="top.u_core.u_lsu.dbus_addr",ready=trace.bit("top.u_core.u_lsu.dbus_ready",k);
        const step=add("memory","lsu",[["lsu--drouter","dbus_addr"]],[val("dbus_addr",trace.value(pin,k))]);
        step.stalled=!ready;step.evidence=ready?"handshake":"wait";step.animatable=ready;
        const duplicates=f.transfers.filter(t=>t.link==="lsu--drouter" && t.instruction==null);
        for(const t of duplicates) if(t.fields.some(v=>v.path===pin))t.instruction=row.id;
        if(!ready)f.waiting.add("lsu--drouter");
      }
      if(row.wb?.cycle===k) {
        const input=row.unit+"--writeback", values=links[input]?.signals ?? [];
        const sampled=values.map(v=>v.split(" → ")[0]).find(pin=>pin.endsWith(".wb_data") &&
          trace.int(pin,k)===parseInt(row.wb.data,16) && trace.bit(pin.replace(/wb_data$/,"wb_valid"),k));
        const legs=sampled?[[input,"wb_data"]]:[];
        legs.push(["writeback--regfile","wb_data"]);
        const mask=trace.int("top.u_core.score_clear_mask",k);
        if(row.wb.addr && mask!=null && (mask>>>row.wb.addr & 1))legs.push(["writeback--scoreboard","score_clear_mask"]);
        add("wb",sampled?row.unit:"writeback",legs,[val("wb_data",row.wb.data),val("wb_addr",row.wb.addr.toString(16),5)]);
      }
      if(k===row.complete && row.nextPc && trace.bit("top.u_core.ifu_redirect_valid",k) &&
          trace.int("top.u_core.ifu_redirect_pc",k)===parseInt(row.nextPc,16) && (row.fault || ["bru","csr"].includes(row.unit))) {
        const src=trace.bit("top.u_core.csr_redirect_valid",k) ? "csr" : "bru";
        add("redirect",src,[[src+"--redirect",src==="csr"?"csr_redirect_pc":"redirect_pc"],["redirect--ifu","ifu_redirect_pc"]],[val("ifu_redirect_pc",row.nextPc)]);
      }
      if(k===row.killed)add("kill",slot?"dispatch":"ifu");
      if(k===row.complete && row.fault)add("trap","fault_ctrl",[],[val("mcause",row.fault.mcause),val("mepc",row.fault.mepc)]);
      if(k===row.complete && row.retired && !row.wb)add("complete",row.unit);
      if(!steps.length) {
        const queued=k<(row.dispatch??Infinity);
        add(queued?"ifu-hold":"sample",queued?"ifu":row.unit==="undef"?"fault_ctrl":row.unit);
      }
      const last=steps.at(-1);steps.forEach(s=>s.count=steps.length);count+=steps.length;
      cycles.push({cycle:k,index:k-start+1,steps,state:[],phase:{kind:last.kind,get text(){return last.label;}}});
      f.instructions.push(row.id);f.actions.push(...steps);
    }
    records.set(row.id,{inst:row.id,record:row,start,end,unit:row.unit,total:cycles.length,cycles,steps:count,
      timing:"T"+start+"–T"+end+" · "+cycles.length+" samples",replayFootprint:footprint});
  }
  frames.forEach((f,k)=>{
    f.modules=[...new Set([...f.modules,...[...f.byInstruction.values()].flatMap(p=>[...p.residents])])];
    cycleActions.set(k,f.actions);
  });
  const actionsFor=(id,k)=>{const rec=records.get(id);return rec?.cycles[k-rec.start]?.steps ?? [];};
  const histogram=Array(lanes+1).fill(0);
  frames.forEach(f=>histogram[f.issued]++);
  const last=raw.summary.tohost_cycle ?? trace.cycles-1;
  const retired=trace.column("top.u_core.retire_cnt").slice(0,last+1).reduce((sum,word)=>sum+parseInt(word,16),0);
  const statistics={retired:raw.summary.retired_by_model,ipc:retired/(last+1),held:frames.filter(f=>f.slots.some(s=>s.reasons)).length,histogram};
  const describeStep=(step,k)=>[step.row ? stepText(step) : phrase("本拍派发 ","Issued this cycle: ")+frames[k].issued+"/"+lanes,cacheBusStory(trace,k,phrase).text].filter(Boolean).join(" ");
  const replay={instructions:()=>rows.filter(r=>records.has(r.id)),build:id=>records.get(id),describeStep:(s,c)=>describeStep(s,c.cycle)};
  return {config,trace,rows,frames,statistics,cycleActions,actionsFor,replay,build:replay.build,describeStep,
    projectPayload(row,k,payload) {
      const widths={inst_bits:32,inst_addr:32,wb_data:32,wb_addr:5,rf_rs1_data:32,rf_rs2_data:32,
        rf_rs1_read_addr:5,rf_rs2_read_addr:5,score_mark_addr:5,alu_op:4};
      const width=widths[payload.name];
      if(!width || payload.width<=width)return payload;
      const index=payload.name.startsWith("wb_") ? (row.wb?.cycle===k ? Number(row.wb.port.slice(2)) : null) :
        frames[k].slots.find(s=>s.inst===row.id)?.lane;
      const value=portValue(payload.value,width,index,payload.width);
      return value===null ? payload : {width,value};
    },
    detailText:s=>[s.label,s.slot!=null?"S"+s.slot+" · "+(s.row.unit??s.stage).toUpperCase():s.stage],
    stepSummary:s=>stepText(s),listStatus:(r,k,actions)=>actions.length?{text:actions.map(a=>a.short).join("·")}:null,
    transitionReason(k,short=false) {
      const f=frames[k],txt=f.slots.filter(s=>s.unit).map(s=>"S"+s.lane+" → "+s.unit.toUpperCase());
      const holds=f.slots.filter(s=>s.reasons).map(s=>"S"+s.lane+" "+reasonsText(s.reasons));
      const bus=cacheBusStory(trace,k,phrase);
      return [phrase("派发 ","Issued ")+f.issued+"/"+lanes,...txt,...holds,short?bus.brief:bus.text].filter(Boolean).join(" · ");
    },values:(keys,k)=>keys.filter(p=>trace.has(p)).map(p=>[p,formatValue(trace.value(p,k),trace.width(p))])};
}
