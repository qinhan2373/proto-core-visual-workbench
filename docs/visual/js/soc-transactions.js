// Each segment starts with a full pre-edge sample. Never diff across a gap.
import {nodes,links,windows,slots} from "./soc-map.js?v=soc-sta-5";
import {decodeRegister} from "./soc-lessons.js?v=soc-address-a2";
import {singlePrograms,wideProgramScenes,programBase,isProgramScene,captureField,busFault,accessFault,responses,serialSample,i2cPhase,tcmSample,tcmAction} from "./soc-single-programs.js?v=wide-programs-1";

export const scenarios={
  ...singlePrograms,...wideProgramScenes,
  "timer-uart":["定时中断与串口","Timer & UART"],
  "plic-irq":["外设中断与 PLIC","Peripheral IRQ & PLIC"],
  "dma-coherence":["DMA 与缓存一致性","DMA & cache coherence"],
  "nor-sdram":["NOR 启动与 SDRAM","NOR XIP & SDRAM"],
  "core-datapath":["核心指令流（Single · 32-bit · 214 拍）","Core stream (Single · 32-bit · 214 cycles)"],
  "core-datapath-dual":["核心指令流（Dual · 64-bit · 165 拍）","Core stream (Dual · 64-bit · 165 cycles)"],
  "core-datapath-quad":["核心指令流（Quad · 128-bit · 147 拍）","Core stream (Quad · 128-bit · 147 cycles)"]
};
export const hex=(v,n=8)=>"0x"+v.toString(16).padStart(n,"0");
export const pair=(s,key)=>BigInt(s[key+"_hi"])<<32n|BigInt(s[key]);
export const sources=["uart","nor","gpio","spi","i2c","dma"];
export const dramStates=[
  ["上电等待","Power-up wait"],["初始化预充电","Initial precharge"],["初始化刷新","Initial refresh"],
  ["设置模式寄存器(LMR)","Load mode register (LMR)"],["空闲","Idle"],["自动刷新(REF)","Auto refresh (REF)"],
  ["行访问(RUN)","Row access (RUN)"],["等待预充电(PRE)","Await precharge (PRE)"],["行预充电(RP)","Row precharge (RP)"]
];
export const dmaStates=[
  ["空闲","Idle"],["读地址(AR)","Read address (AR)"],["读突发(R)","Read burst (R)"],
  ["写突发(W)","Write burst (W)"],["写响应(B)","Write response (B)"]
];
const axiChannels={
  AR:["读地址(AR)","read addr (AR)"],AW:["写地址(AW)","write addr (AW)"],
  W:["写数据(W)","write data (W)"],R:["读返回(R)","read data (R)"],B:["写响应(B)","write resp (B)"]
};
export const eventNames={
  axi:["AXI 握手","AXI handshake"],axiWait:["AXI 等待","AXI wait"],
  setup:["APB 建立","APB setup"],apbWait:["APB 等待","APB wait"],apb:["APB 完成","APB transfer"],
  irq:["IRQ 事件","IRQ event"],pin:["I/O 引脚","Pin I/O"],idle:["AXI / APB 无活动","No AXI / APB activity"]
};
const commands={0:"LMR",1:"REF",2:"PRE",3:"ACT",4:"WR",5:"RD",7:"NOP"};
export const command=s=>commands[s["sdram.cmd_r"]]??"—";
export const byte=v=>v===13?"CR":v===10?"LF":v>=32&&v<127?"‘"+String.fromCharCode(v)+"’":hex(v,2);

// A non-XIP transaction need not be a read. The opcode can persist in IDLE.
export function norPhase(s,L){
  const xip=s["nor.owner_xip"],state=s["nor.state"];
  if(state===0)return {title:L("空闲","Idle"),chip:L("空闲","idle"),note:L("NOR 空闲","NOR idle")};
  const owner=xip?L("NOR 闪存（XIP）","NOR XIP "):L("NOR 控制器","NOR controller ");
  const phase=(title,chip,action)=>({title,chip,note:owner+action+L(" · 指令 "," · opcode ")+hex(s["nor.opcode"],2)});
  if(state===1)return phase(L("发送命令头","CMD+ADDR"),L("发命令头","cmd/addr"),
    xip?L("发送读命令与地址","sending read cmd/addr"):L("发送命令与地址","sending cmd/addr"));
  if(state===2)return xip?
    phase(L("串行读数据","Read data"),L("读数据","read data"),L("串行读回数据","shifting read data")):
    phase(L("串行传输数据","Data transfer"),L("传数据","data"),L("串行传输数据","shifting data"));
  return phase(L("结束传输","Finish"),L("收尾","finish"),L("结束本次传输","finishing transfer"));
}

const sramBase=0x0f000000;
export const sramWord=(s,address)=>s["sram.mem_"+(address-sramBase).toString(16)];

// The single-port array has eight byte lanes. Its write enable alone can
// stay high while the port is disabled. Sample the selected 32-bit half.
function arrayWrite(s){
  if(!s["sram.a_en"]||!s["sram.a_we"]||!s["sram.a_ws"])return null;
  const high=s["sram.w_hi"];
  return {address:sramBase+8*s["sram.a_idx"]+4*high,lanes:s["sram.a_ws"],
    data:s[high?"sram.a_wd_hi":"sram.a_wd"]};
}

// Address pins may change immediately after acceptance. Keep independent
// read and write contexts until the last R beat or the B response.
function sampleDownsizer(s,t,inflight){
  const side=prefix=>["AR","AW","R","W","B"].flatMap(ch=>{
    const key="ds."+prefix+"_"+ch.toLowerCase();
    return s[key+"valid"]?[{ch,fire:!!s[key+"ready"],returning:ch==="R"||ch==="B"}]:[];
  });
  const wide=side("s"),narrow=side("m");
  const accepted=ch=>wide.some(c=>c.ch===ch&&c.fire);
  for(const ch of ["AR","AW"]){
    if(!accepted(ch))continue;
    const pin="ds.s_"+ch.toLowerCase();
    inflight[ch]={ch,t,size:s[pin+"size"],len:s[pin+"len"],address:s[pin+"addr"]};
  }
  const requests=Object.values(inflight).map(req=>({...req,
    remaining:s[req.ch==="AR"?"dsProgress.readRemaining":"dsProgress.writeRemaining"]}));
  const mask=wide.some(c=>c.ch==="W")&&narrow.some(c=>c.ch==="W")?
    hex(s["ds.s_wstrb"],1)+" → "+hex(s["ds.m_wstrb"],1):"";
  if(accepted("R")&&s["ds.s_rlast"])delete inflight.AR;
  if(accepted("B"))delete inflight.AW;
  return {wide,narrow,requests,mask};
}

export function downsizerMode({size,len},L){
  const bits=8*2**size;
  if(bits>32)return bits+" → 32 (1:"+bits/32+")";
  return bits+L(" 位","-bit")+(len===0?L("单拍透传"," single-beat pass-through"):L("突发透传"," burst pass-through"));
}

export function decodeFrames(trace){
  const program=isProgramScene(trace.id)?programBase(trace.id):null;
  const txdFrames=captureField(trace,"txdFrames")??[];
  let inflight;
  let last,segment=-1,aw,consoleText="";
  return trace.frames.map(({t,delta,instructions})=>{
    const start=last?.t!==t-1;
    if(start)segment++;
    const s={...(start?{}:last.s),...delta};
    const frame={t,s,instructions,segment,start,changed:new Set(start?[]:Object.keys(delta))};
    if(trace.meta?.downsizerActive===true){
      if(start||s["ds.rst"])inflight={};
      frame.ds=sampleDownsizer(s,t,inflight);
    }
    if(program)frame.program=program;
    const prev=start?null:last;
    if(program==="dma-tcm"){
      frame.tcm=tcmSample(s,prev?.s,instructions);
      frame.tcm.fetchBits=trace.meta?.boundaryWidths?.["tcm.itcm_rdata"]??32;
      // A refill already in flight may return during local ITCM execution.
      if((frame.tcm.fetch||frame.tcm.executing)&&s["m0.rvalid"]&&s["m0.rid"]===1&&s["xbar.r_sel0"]===2)
        frame.tcm.refill=frame.ds?.requests.find(req=>req.ch==="AR");
    }
    if(program==="spi-i2c"){
      const bus=apb(s);
      const readId=bus?.id==="sys"&&bus.fire&&!bus.write&&bus.offset===16;
      // SR0 also holds the TX preload. Only a completed byte can be shown
      // as RX. Keep it after IRQ clear, until the next transfer or gap.
      const complete=prev?.s["spi.busy"]===1&&s["spi.busy"]===0&&s["spi.bits_left"]===0;
      const rx=complete&&s["spi.char_len"]===8&&s["spi.sr0"]!=null?s["spi.sr0"]&255:null;
      frame.io={...serialSample(s,prev?.s),
        rx:s["spi.busy"]||s["reset.rst"]?null:rx??prev?.io.rx,
        id:readId?bus.value:prev?.io.id,
        focus:bus?.id??prev?.io.focus??"sys"};
    }
    // THR acceptance and the physical TXD phase are separate observations.
    if(start||s["reset.rst"])consoleText="";
    if(s["uart.thr_wr"]&&s["uart.thr_push"]&&!s["uart.loopback"]&&!s["reset.rst"]){
      const bus=apb(s);
      if(bus?.id==="uart"&&bus.fire&&bus.write)consoleText+=String.fromCharCode(s["uart.wbyte"]);
    }
    if(consoleText||program==="uart-hello")frame.consoleText=consoleText;
    if(program==="uart-hello"){
      // A FIFO pop precedes the first low bit. Do not reuse the previous
      // byte while TX is loading the next frame.
      if(s["uart.tx_busy"]&&!s["uart.loopback"]){
        const tx=txdFrames.findLast(row=>row.start<=t);
        const ticks=16*(s["uart.dll"]+256*s["uart.dlm"]);
        const bit=tx&&ticks?Math.floor((t-tx.start)/ticks):null;
        if(bit!=null&&bit<=9&&s["uart.lcr"]===3)frame.tx={byte:tx.byte,bit};
      }
    }
    if(program||trace.id.startsWith("core-datapath")){
      // This Xbar serializes writes. Retain only an accepted, single-beat
      // CPU address for the lifetime of the matching write grant.
      if(start||!s["xbar.wr_busy"]||s["xbar.wr_g"]!==0||s["xbar.wr_t"]!==aw?.target)aw=null;
      const fetch=s["icache.ibus_fire"]?{address:s["icache.ibus_addr"],hit:!!s["icache.hit"]}:null;
      frame.datapath={aw,fetch,write:arrayWrite(s)};
      // Carry a completed APB store only with its own outstanding AW grant.
      if(aw?.target===3&&s["m0.wvalid"]&&s["m0.wready"]&&s["m0.wlast"])
        aw={...aw,data:s["m0.wdata"],strb:s["m0.wstrb"]};
      if(aw?.target===3&&s["bridge.addr"]===aw.address&&aw.data===s["bridge.pwdata"]&&
        aw.strb===s["bridge.pstrb"]&&s["bridge.pwrite"]){
        const bus=apb(s);
        if(bus?.fire&&!s["bridge.p_err"])aw={...aw,store:apbChip(bus,s),completed:t};
      }
      if(s["m0.bvalid"]&&s["m0.bready"])aw=null;
      if(s["m0.awvalid"]&&s["m0.awready"]&&!s["m0.awlen"])
        aw={t,address:s["m0.awaddr"],target:s["xbar.s0_awt"]};
    }
    last=frame;
    return frame;
  });
}

// AW and AR decode their own addresses. R uses a per-master return mux.
// W/B belong to the outstanding write, never to an unaccepted AW.
export function transfers(s){
  const result=[];
  for(const m of [0,1]){
    const get=k=>s["m"+m+"."+k], x=k=>s["xbar."+k];
    for(const ch of ["ar","aw","r","w","b"]){
      if(!get(ch+"valid"))continue;
      const addr=ch==="ar"||ch==="aw";
      const target=addr?x("s"+m+"_"+ch+"t"):ch==="r"?x("r_sel"+m):
        x("wr_busy")&&x("wr_g")===m?x("wr_t"):null;
      const fire=!!get(ch+"ready"),last=ch==="r"||ch==="w"?!!get(ch+"last"):null;
      result.push({m,ch:ch.toUpperCase(),target,id:windows[target]?.[0],fire,last,
        kind:fire?"axi":"axiWait",returning:ch==="r"||ch==="b",
        endsTransaction:fire&&(ch==="b"||ch==="r"&&last),
        beats:addr?get(ch+"len")+1:null,value:get(ch+(addr?"addr":ch==="b"?"resp":"data"))});
    }
  }
  return result;
}

export function apb(s){
  const sel=s["bridge.psel"];
  if(!sel)return null;
  const slot=Math.log2(sel),id=slots.find(([,n])=>n===slot)?.[0];
  const write=!!s["bridge.pwrite"], access=!!s["bridge.penable"];
  const ready=!!(sel&s["bridge.pready"]),fire=access&&ready;
  return {slot,id,write,access,ready,fire,kind:!access?"setup":ready?"apb":"apbWait",
    offset:s["bridge.paddr"],value:write?s["bridge.pwdata"]:fire?s["bridge.prdata"]:null};
}

const axiValue=x=>hex(x.value,x.ch==="B"?1:8);

function axiEvent(x,s,L){
  const master=x.m?"DMA(M1)":"CPU(M0)",value=x.response&&x.response!=="OKAY"?x.response:axiValue(x);
  const name=windows[x.target]?.[3],arrow=x.returning?" ← ":" → ";
  // W may already be valid on the AW handshake. Until the write owner is
  // latched, do not attach a destination or imply that data was accepted.
  const route=!name?"":x.fire?arrow+name:L(" · 目标 "," · target ")+name;
  const status=x.fire?" ✓":L(" 等待握手 (WAIT)"," WAIT");
  const source=x.aw?" · AW T"+x.aw.t+" "+hex(x.aw.address):"";
  const mask=x.strb==null?"":" · WSTRB="+hex(x.strb,1);
  const owner=x.readId===1?" · I-Cache":x.readId===0?" · LSU":"";
  const brief="M"+x.m+" "+x.ch+(x.fire?" ✓"+route.replace(" Controller","")+" "+value:" WAIT")+source+owner;
  let text=master+" "+L(...axiChannels[x.ch])+status+route+" · "+value+source+mask+owner;
  if(x.fire&&x.ch==="W"&&x.id==="clint"){
    const field=({0:"msip",16384:"mtimecmp[31:0]",16388:"mtimecmp[63:32]"})[s["clint.wr_addr"]];
    if(field)text+=" · "+field;
  }
  if(x.fire&&x.ch==="R"&&x.id==="bridge"&&!x.m&&s["core.dbus_valid"]&&s["core.dbus_addr"]===0x1000e010)
    text+=" · "+L("CPU 轮询 DMA 状态","CPU polls DMA");
  const end=x.endsTransaction?(x.ch==="B"?L("写事务结束","Write transaction ends"):L("读事务结束","Read transaction ends")):
    x.ch==="W"&&x.fire&&x.last?L("末拍数据，等待 B 响应","Final data beat, B response pending"):"";
  const evidence=[x.ch+"VALID=1",x.ch+"READY="+Number(x.fire),x.last===null?"":x.ch+"LAST="+Number(x.last),
    x.beats?x.beats+L(" 拍",x.beats===1?" beat":" beats"):"",end].filter(Boolean).join(" · ");
  return {kind:x.kind,text,brief,evidence,channel:x};
}

// Use the same register decoder as the address inspector. A bridge address
// is latched, whereas the master's address pins may already name another job.
function apbChip({id,slot,offset,write,access,fire,value},s){
  if(!id||!Number.isInteger(offset)||offset<0||offset>=4096||s["bridge.win"]!==slot||s["bridge.addr"]!==0x10000000+slot*4096+offset||
    (fire&&(s["bridge.p_err"]||!Number.isInteger(value))))return;
  const reg=decodeRegister(id,offset);
  if(!reg?.name)return;
  const {base}=reg;
  let name=reg.name;
  const lane=offset&3,mask=s["bridge.pstrb"];
  if(id==="uart"){
    if(base<2){
      if(s["uart.lcr"]==null)return;
      name=s["uart.lcr"]&128?(base?"DLM":"DLL"):base?"IER":write?"THR":"RBR";
    }else if(base===2)name=write?"FCR":"IIR";
    if(write&&(base===5||base===6||!(mask&(1<<lane))))return;
    value=value>>>(lane*8)&255;
  }else{
    if(id==="spi"&&base<16)name=(write?"TX":"RX")+base/4;
    if(id==="i2c"&&base===8)name=write?"TXR":"RXR";
    if(id==="i2c"&&base===12)name=write?"CR":"SR";
    if(id==="norctl"&&base>=256)name+="+"+hex(base-256,2);
    // Do not present unstrobed byte lanes as a full register write.
    if(write&&(id==="gpio"&&base===4||id==="sys"&&![0,4,12].includes(base)))return;
    if(write&&mask!==15){
      if(mask!==1||lane)return;
      value&=255;
    }
  }
  const device=({uart:"UART",dmactl:"DMA",norctl:"NOR",sys:"SYSCTRL",i2c:"I²C"})[id]??nodes[id].title;
  const target=device+"."+name;
  if(!fire)return "APB "+(access?"WAIT ":"SETUP ")+target;
  const digits=id==="gpio"&&(base===0||base===8)?4:id==="dmactl"?1:2;
  const data=name==="THR"&&value>=32&&value<127?"'"+String.fromCharCode(value)+"'":hex(value,digits);
  return target+(write?" ← ":" → ")+data;
}

function apbEvent(bus,s,L){
  const {id,write,slot,fire,kind,offset,access,ready}=bus;
  const op=write?"W":"R",dir=L(write?"写":"读",op);
  const label="APB "+(fire?L(dir+"("+op+")",op)+" ✓":access?
    L(dir+"等待(WAIT)","WAIT · "+dir):L(dir+"建立(SETUP)","SETUP · "+dir));
  const name=nodes[id]?.title??"P"+slot;
  const reg=id==="sys"?({12:"SCRATCH",16:"ID"})[offset]:id==="dmactl"?({0:"SRC",4:"DST",8:"LEN",12:"CTRL",16:"STATUS"})[offset]:null;
  const tx=fire&&write&&id==="uart"&&s["uart.thr_wr"]&&!s["uart.loopback"];
  const field=tx?"THR":reg??"+"+hex(offset,2);
  const target=name+" "+field;
  const value=tx?byte(s["uart.wbyte"]):fire?hex(bus.value):null;
  const brief=label+" · "+target+(fire?" = "+value:"");
  const text=tx?label+" · "+L("CPU 向 UART16550 发送保持寄存器写入字符 "+value,
    "CPU writes "+value+" to the UART16550 transmit holding register (THR)"):brief;
  const evidence=`PSEL[${slot}]=1 · PENABLE=${+access} · PREADY[${slot}]=${+ready}`;
  const chip=apbChip(bus,s)??("APB "+op+(fire?"✓":access?" WAIT":" SETUP")+" "+name+" +"+hex(offset,2));
  return {kind,text,brief,evidence,channel:bus,chip};
}

export function describe(frame,L){
  const {s,instructions,changed,datapath,program}=frame,axi=transfers(s),bus=apb(s);
  const fault=program==="bus-fault-trap"?busFault(s):null;
  const gpio=program==="gpio-led-irq";
  const ids=new Set(),wires=new Set(),captions=[],events=[];
  let signal;
  const record=(kind,text,brief=text,evidence)=>{
    const event={kind,text,brief,evidence};
    events.push(event);
    return event;
  };
  const line=id=>wires.add(id);
  const chip=(x,y,kind,label,wire,channel,reverse=false,maxWidth)=>captions.push({
    x,y,kind,label,maxWidth,link:wire?.endsWith("-xbar")?wire:null,wire,channel,reverse
  });
  const irq=sources.flatMap((name,i)=>s["plic."+name+"_irq"]?[i+1]:[]);
  const timer=s["core.irq_timer"],soft=s["core.irq_software"],ext=s["core.irq_external"];
  const cmd=command(s),serial=!s["nor.nor_cs_n"];
  const claim=s["plic.claim_fire"];
  const complete=s["plic.wr_complete"]&&s["plic.w_fire"]&&axi.find(x=>x.id==="plic"&&x.fire&&x.ch==="W");
  if(instructions.length||s["core.trap_valid"]||s["core.dbus_valid"])ids.add("core");
  if(s["dma.busy_r"]||s["dma.start"])ids.add("dma");
  if(s["tcm.ext_valid"])line("tcm-core");
  const {tcm,io}=frame;
  if(tcm){
    const action=tcmAction(tcm,L);
    if(tcm.external){
      chip(535,464,"tcm",action,"tcm-core","TCM",!tcm.write);
      const grant=s["tcm.ext_grant"]?L("已授权","granted"):L("等待授权","waiting");
      const value=tcm.write?" · "+hex(s["tcm.ext_wdata"]):"";
      signal=record("level",action+" · "+hex(s["tcm.ext_addr"])+" · "+grant+value,action+value+" · "+grant);
    }else if(tcm.returned){
      ids.add("tcm");
      signal=record("level",action+" · "+hex(s["tcm.ext_rdata"]));
    }else if(tcm.readBeat){
      signal=record("level",action+" · "+hex(s["m1.rdata"]),action);
    }else if(action){
      ids.add("core");
      const value=tcm.load?s["core.dbus_addr"]:tcm.localReturn?s["tcm.dtcm_rdata"]:tcm.fetch?s["tcm.ibus_addr"]:null;
      signal=record("core",action+(value==null?"":" · "+(tcm.executing?"IF ":"")+hex(value)),action);
    }
  }
  if(timer||soft){
    line("clint-core");
    const rising=timer&&changed.has("core.irq_timer")||soft&&changed.has("core.irq_software");
    chip(427,67,"irq",[timer?"MTIP":"",soft?"MSIP":""].filter(Boolean).join(" + ")+" → Core","clint-core",rising?"IRQ":null);
  }
  if(ext)line("plic-core");
  if(ext)chip(524,50,"irq","MEIP → Core","plic-core",changed.has("core.irq_external")?"IRQ":null);
  if(fault&&!fault.channel){
    ids.add("bridge");
    chip(121,525,"fault","APB · "+fault.code);
    signal=record("level",L("APB 保留槽","Reserved APB slot")+" P"+s["bridge.win"]+" · PSEL="+s["bridge.psel"]+" · "+fault.code);
  }
  for(const n of irq)line(slots[n-1][0]+"-plic");
  if(irq.length){
    const rising=irq.find(n=>changed.has("plic."+sources[n-1]+"_irq"));
    chip(865,463,"irq","IRQ"+irq.join("/")+" → PLIC",slots[(rising??irq[0])-1][0]+"-plic",rising?"IRQ":null);
  }
  if(claim||complete){
    const op=claim?"CLAIM":"COMPLETE";
    const beat=claim?axi.find(x=>x.id==="plic"&&x.fire&&x.ch==="R"):complete;
    const id=claim?s["plic.best_id"]:complete.value;
    record("irq",claim?L("读取 PLIC CLAIM，上升沿后中断源 "+id+" 从挂起转为已认领","PLIC CLAIM · IRQ"+id+" goes from pending to claimed"):
      L("写入 PLIC COMPLETE，上升沿后释放中断源 "+id,"PLIC COMPLETE · IRQ"+id+" is released on the rising edge"),"PLIC "+op+" · IRQ"+id);
    const port=nodes.plic,left=nodes.xbar.x+nodes.xbar.w;
    chip((left+port.x)/2,port.y+port.h/2,"irq",op+(gpio?"=":" ")+id,"xbar-plic",beat?.ch,!!claim,port.x-left-12);
  }
  if(s["core.trap_valid"]){
    const cause=s["core.trap_mcause"];
    const reason=(program&&accessFault(cause))||({2147483655:L("定时中断","timer interrupt"),2147483651:L("软件中断","software interrupt"),
      2147483659:L("外部中断","external interrupt")})[cause]||hex(cause);
    record("irq",L("CPU 响应"+reason+"，进入 Trap","CPU takes "+reason));
  }
  if(changed.has("plic.uart_irq")&&!s["plic.uart_irq"])record("irq",L("UART 撤销 IRQ1","UART deasserts IRQ1"));
  if(changed.has("core.irq_external")&&ext)record("irq",L("PLIC 已选中 IRQ","PLIC selected IRQ")+s["plic.best_id"]);
  if(changed.has("core.irq_timer")&&timer)record("irq",L("mtime 已达到比较值，CLINT 拉高 MTIP","mtime reached mtimecmp · CLINT asserts MTIP"));
  if(s["core.dbus_valid"]&&s["core.dbus_ready"]&&s["core.dbus_cbo"]){
    const op=["","cbo.inval","cbo.clean","cbo.flush"][s["core.dbus_cbo"]];
    const why=[null,L("失效缓存行","Invalidate line"),L("清理缓存行","Clean line"),L("清理并失效缓存行","Flush line")];
    record("core",op+" · "+why[s["core.dbus_cbo"]]+" "+hex(s["core.dbus_addr"]));
  }
  if(datapath){
    const {fetch,write}=datapath;
    if(s["reset.rst_core"]){
      line("reset-core");
      record("level",L("核内复位有效","Core reset asserted"));
    }else if(changed.has("reset.rst_core")){
      line("reset-core");
      record("level",L("核内复位释放","Core reset released")+" · "+hex(s["reset.reset_vector"]));
    }
    if(fetch){
      ids.add("core");
      record("core",(fetch.hit?L("I-Cache 命中","I-Cache hit"):L("I-Cache 未命中","I-Cache miss"))+" · "+hex(fetch.address));
    }
    if(s["dcache.u_start"]&&!s["dcache.cacheable"]&&s["core.dbus_valid"])
      record("core",L("LSU 启动非缓存访问","LSU starts uncached access")+" · "+hex(s["core.dbus_addr"]));
    if(s["sram.a_en"])ids.add("sram");
    if(write){
      const text=L("SRAM 上升沿写入 ","SRAM write on the rising edge ")+hex(write.address);
      record("level",text+" · a_ws="+hex(write.lanes,2)+" · "+L("端口数据 ","Port data ")+hex(write.data),text,
        "w_fire="+s["sram.w_fire"]+" · a_en=1 · a_we=1 · a_idx="+hex(s["sram.a_idx"],3));
    }
  }else if(s["core.dbus_valid"]&&s["core.dbus_ready"]&&s["core.dbus_write"]&&!s["core.dbus_cbo"])
    record("core",L("CPU 存储指令写入地址 ","CPU stores to ")+hex(s["core.dbus_addr"]));
  if(bus){
    const event=apbEvent(bus,s,L);
    events.push(event);
    if(bus.id)line("bridge-"+bus.id);
    if(["dmactl","norctl"].includes(bus.id))line(bus.id+"-"+bus.id.slice(0,-3));
    if(bus.id){
      const end=nodes[bus.id].x+57;
      const x=bus.id==="uart"&&bus.write?end:(nodes.bridge.x+nodes.bridge.w+end)/2;
      chip(x,570,"apb",event.chip,"bridge-"+bus.id,"APB",!bus.write);
    }
  }
  if(s["uart.tx_busy"]&&!s["uart.loopback"]){
    line("serial-uart");
    if(frame.tx){
      const {byte:value,bit}=frame.tx;
      const phase=bit===0?L("起始位","Start"):bit===9?L("停止位","Stop"):"D"+(bit-1);
      const label="TXD · "+byte(value)+" "+phase+" = "+s["uart.uart_txd"];
      chip(nodes.serial.x+nodes.serial.w/2,716,"apb",label,"serial-uart","UART",true);
      signal=record("pin",label);
    }
    record("level",L("UART 正在发送","UART TX busy"));
  }
  if(s["spi.busy"]||io?.selected)line("sd-spi");
  if(s["i2c.tip"]||io&&(s["i2c.busy"]||changed.has("i2c.busy")))line("twi-i2c");
  if(io){
    // Highlight the decoded SYSCTRL route during the CPU request. Only
    // the observed APB phases can animate a transfer on the bridge.
    if(s["core.dbus_valid"]&&(s["core.dbus_addr"]>>>12)===0x1000f){
      line("bridge-sys");
      const reg=(s["core.dbus_addr"]&4095)===16?"ID":"SCRATCH";
      if(bus?.id!=="sys")chip(1039,542,"apb","SYSCTRL · "+reg);
      if(io.id!=null&&s["m0.rvalid"]&&s["xbar.r_sel0"]===3){
        signal=record("level","SYSCTRL · "+reg+" = "+hex(s["m0.rdata"])+(s["m0.rdata"]===0x50534f43?' · "PSOC"':""));
      }
    }
    if(io.selected){
      const label=s["spi.busy"]?"SPI · MOSI "+s["spi.spi_mosi"]+" ↔ MISO "+s["spi.spi_miso"]:
        s["plic.spi_irq"]?L("SPI · 环回完成","SPI · Loopback done"):L("SPI · SS0 选中","SPI · SS0 selected");
      chip(nodes.sd.x+57,716,"pin",label,"sd-spi","MOSI",true);
      if(s["spi.busy"]||changed.has("spi.spi_ss_n"))signal=record("pin",label+" · SCK "+s["spi.spi_sck"]);
    }
    if(wires.has("twi-i2c")){
      const phase=i2cPhase(s,io.condition,L);
      const label="I²C · "+hex(s["i2c.txr"],2)+" · "+phase;
      const clock=changed.has("i2c.i2c_scl_oe"),drive=clock||changed.has("i2c.i2c_sda_oe");
      chip(nodes.twi.x+57,716,"pin",label,"twi-i2c",clock?"SCL":"SDA",drive);
      signal=record("pin",label+" · SCL "+s["i2c.i2c_scl_in"]+" / SDA "+s["i2c.i2c_sda_in"],label);
    }
    if(io.irq){
      const pending=s["plic.pending"]&(1<<(io.irq-1));
      const label="IRQ"+io.irq+" · "+(pending?L("PLIC 已锁存挂起","Pending in PLIC"):L("外设拉高中断线","Source asserted"));
      signal=record("irq",label+" · MEIP="+ext);
    }
  }
  if(changed.has("gpio.gpio_out")||changed.has("gpio.gpio_in")||gpio&&changed.has("gpio.seg_out"))line("pads-gpio");
  if(gpio){
    // A driven output keeps the wire lit. Only changes animate the pins.
    if(s["gpio.gpio_out"]||s["gpio.seg_out"])line("pads-gpio");
    if(changed.has("gpio.gpio_in")){
      const level=s["gpio.gpio_in"]&1;
      const label="gpio_in[0] "+(level?"↑ 1":"↓ 0");
      chip(nodes.pads.x+nodes.pads.w/2,716,"pin",label,"pads-gpio","GPIO");
      signal=record("pin",label);
    }
  }
  if(irq.includes(6)&&changed.has("plic.dma_irq"))record("irq",L("DMA 搬运完成，拉高 IRQ6","DMA completed · IRQ6 asserted"));
  const reverse=new Set(),forward=new Set(),waiting=new Set();
  if(bus?.id&&!bus.fire)waiting.add("bridge-"+bus.id);
  for(const x of axi){
    if(datapath&&x.m===0){
      if(x.ch==="AR"||x.ch==="R")x.readId=s["m0."+x.ch.toLowerCase()+"id"];
      if(x.ch==="W")x.strb=s["m0.wstrb"];
      if((x.ch==="W"||x.ch==="B")&&datapath.aw)x.aw=datapath.aw;
    }
    if(program==="bus-fault-trap"&&x.returning&&!x.m)
      x.response=responses[s["m0."+x.ch.toLowerCase()+"resp"]];
    events.push(axiEvent(x,s,L));
    const upstream=x.m?"dma-xbar":"core-xbar";
    line(upstream);
    if(x.id&&x.fire)line("xbar-"+x.id);
    if(x.returning){
      reverse.add(upstream);
      if(x.id&&x.fire)reverse.add("xbar-"+x.id);
    }else if(x.fire){
      forward.add(upstream);
      if(x.id)forward.add("xbar-"+x.id);
    }
  }
  for(const m of [0,1]){
    const channels=axi.filter(x=>x.m===m);
    if(!channels.length)continue;
    if(!channels.some(x=>x.fire))waiting.add(m?"dma-xbar":"core-xbar");
    const write=channels.find(x=>x.ch==="W"&&x.fire&&x.aw);
    // Follow the payload in the label. Prefer an accepted response over
    // a concurrent address unless the label describes a tracked store.
    const primary=write??channels.find(x=>x.fire&&x.returning)??channels.find(x=>x.fire);
    const describeChannel=x=>{
      const status=x.ch+(x.fire?"✓":" WAIT");
      if(write&&x.fire&&x!==write)return status;
      if(channels.length===1&&x.ch==="B"&&x.fire&&!x.value&&x.aw?.store)
        return status+" OKAY · T"+x.aw.completed+" "+x.aw.store;
      if(x.response&&x.response!=="OKAY")return status+" · "+x.response;
      const response=(x.response==="OKAY"||x.ch==="B"&&x.value===0)&&x.fire?" · OKAY":"";
      return status+" "+(x===write?hex(x.aw.address)+" · ":"")+axiValue(x)+response;
    };
    const label=items=>"M"+m+" "+items.map(describeChannel).join(" ");
    const master=m?nodes.dma:nodes.core,below=m?nodes.reset:nodes.dma;
    chip(master.x+master.w/2,(master.y+master.h+below.y)/2,fault?.channel&&m===0?"fault":"axi",label(channels),master.id+"-xbar",primary?.ch,primary?.returning);
    // Keep the full channel summary, but never carry a stalled payload
    // along another channel's accepted route.
    if(primary&&channels.some(x=>!x.fire)){
      const packet=captions.at(-1);
      packet.parts=[
        {...packet,label:label(channels.filter(x=>!x.fire)),channel:null,reverse:false,shared:primary.returning},
        {...packet,label:label(channels.filter(x=>x.fire)),shared:primary.returning}
      ];
    }
  }
  if(serial){
    line("flash-norctl");line("norctl-nor");
    const phase=norPhase(s,L);
    chip(nodes.flash.x+57,716,"pin","NOR "+phase.chip+" · SCK "+s["nor.nor_sck"],"flash-norctl","NOR",s["nor.state"]!==2||!!s["nor.nor_io_oe"]);
    record("pin",phase.note);
  }
  const dramActive=cmd!=="NOP"||s["sdram.sdram_dq_oe"];
  if(dramActive){
    line("dramio-sdram");
    const purpose=({ACT:L("行激活(ACT)","Activate (ACT)"),WR:L("写命令(WR)","Write (WR)"),RD:L("读命令(RD)","Read (RD)"),
      REF:L("自动刷新(REF)","Refresh (REF)"),PRE:L("行预充电(PRE)","Precharge (PRE)"),LMR:L("设置模式寄存器(LMR)","Load mode (LMR)"),
      NOP:L("写入数据(DQ)","driving write data (DQ)")})[cmd]??cmd;
    chip(1106,378,"pin","SDRAM "+(cmd==="NOP"?L("写数据(DQ)","write data (DQ)"):purpose),"dramio-sdram","SDRAM",true);
    const addr=s["sdram.sdram_addr"],bank=s["sdram.sdram_ba"];
    record("pin","SDRAM "+purpose+(cmd==="ACT"?" · B"+bank+" Row "+addr:
      cmd==="RD"||cmd==="WR"?" · B"+bank+" Col "+(addr&1023):""));
  }
  if(irq.length&&!claim&&!complete&&!s["core.trap_valid"]&&irq.some(n=>changed.has("plic."+sources[n-1]+"_irq")))
    record("irq",irq.length===1&&irq[0]===1?L("UART16550 置位 IRQ1，向 PLIC 请求中断","UART16550 asserts IRQ1 to the PLIC"):"IRQ"+irq.join("/")+" → PLIC");
  if(irq.length)record("level","IRQ"+irq.join("/")+" → PLIC");
  if(timer||soft||ext)record("level",L("中断请求有效","Interrupt asserted")+" · "+
    [timer&&"MTIP",soft&&"MSIP",ext&&"MEIP"].filter(Boolean).join(" + "));
  const stage={issue:L("派发","Issue"),ex:L("执行","Execute"),retire:L("提交","Retire")};
  const ops=instructions.map(i=>{
    const text=stage[i.stage]+" · "+i.unit.toUpperCase()+" · "+i.asm;
    return {kind:"core",text,brief:text,instruction:i};
  });
  events.push(...ops);
  // Classify observed channels only. An outstanding transaction may span quiet samples.
  const classes=new Set(events.map(e=>e.kind));
  const kind=["irq","apb","axi","apbWait","setup","axiWait","pin"].find(k=>classes.has(k))??"idle";
  const quiet=L("本拍 AXI / APB 无活动","No AXI / APB activity");
  if(!events.length)record("idle",quiet);
  // One colour per timeline cell, but keep every simultaneous channel and
  // prioritise the same event in the header, reader, preview and dialog.
  const writeEvent=datapath&&events.find(e=>e.channel?.ch==="W"&&e.channel.m===0&&e.channel.fire);
  const csr=datapath&&kind==="idle"&&ops.find(e=>e.instruction.unit==="csr");
  const main=writeEvent||signal||csr||events.find(e=>e.kind===kind)||events.find(e=>e.kind==="core")||events[0];
  const headline=[main,...events.filter(e=>e.channel&&e!==main)];
  const rest=events.filter(e=>!headline.includes(e));
  const ordered=[...headline,...rest];
  let summary=headline.length===1&&main.channel?main.text:headline.map(e=>
    e.kind==="axiWait"&&headline.length===2?e.brief+" "+axiValue(e.channel):e.brief).join(" · ");
  const store=datapath&&s["core.dbus_valid"]&&s["core.dbus_write"]&&
    axi.some(x=>x.m===0&&["AW","W","B"].includes(x.ch))&&
    ops.find(e=>e.instruction.unit==="lsu"&&e.instruction.stage!=="issue");
  if(store)summary=store.instruction.asm+" · "+summary;
  if(writeEvent&&headline.length>1)summary+=" · WSTRB="+hex(writeEvent.channel.strb,1);
  if(datapath&&s["sram.mem_2000"]===1)summary+=" · PASS";
  const companion=store||(csr&&ops.find(e=>e!==main))||rest.find(e=>e.kind!=="level");
  const now=((headline.length===1||store)&&companion?[...headline,companion]:headline).map(e=>e.text).join(" · ");
  const notes=ordered.map(e=>e.text);
  const edges=links.filter(x=>wires.has(x.id));
  for(const e of edges){ids.add(e.a);ids.add(e.b);}
  const metric=n=>fault?.node===n.id?fault.code:writeEvent&&n.id==="xbar"?"WSTRB="+hex(writeEvent.channel.strb,1):"";
  return {ids:[...ids],fault,signal,edges,reverse,forward,waiting,metric,captions,axi,bus,irq,notes,kind,events:ordered,summary,now};
}
