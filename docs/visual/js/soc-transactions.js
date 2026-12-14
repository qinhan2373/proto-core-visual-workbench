// Each segment starts with a full pre-edge sample. Never diff across a gap.
import {nodes,links,windows,slots} from "./soc-map.js?v=soc-b1";

export const scenarios={
  "timer-uart":["定时中断与串口","Timer & UART"],
  "plic-irq":["外设中断与 PLIC","Peripheral IRQ & PLIC"],
  "dma-coherence":["DMA 与缓存一致性","DMA & cache coherence"],
  "nor-sdram":["NOR 启动与 SDRAM","NOR XIP & SDRAM"]
};
export const hex=(v,n=8)=>"0x"+v.toString(16).padStart(n,"0");
export const pair=(s,key)=>BigInt(s[key+"_hi"])<<32n|BigInt(s[key]);
export const sources=["uart","nor","gpio","spi","i2c","dma"];
export const norStates=["IDLE","HEADER","DATA","FINISH"];
export const dramStates=["INIT WAIT","INIT PRE","INIT REF","INIT LMR","IDLE","REF","RUN","PRE","RP"];
export const dmaStates=["IDLE","AR","R","W","B"];
const commands={0:"LMR",1:"REF",2:"PRE",3:"ACT",4:"WR",5:"RD",7:"NOP"};
export const command=s=>commands[s["sdram.cmd_r"]]??"—";
export const byte=v=>v===13?"CR":v===10?"LF":v>=32&&v<127?"‘"+String.fromCharCode(v)+"’":hex(v,2);

export function decodeFrames(trace){
  let last,segment=-1;
  return trace.frames.map(({t,delta,instructions})=>{
    const start=last?.t!==t-1;
    if(start)segment++;
    const s={...(start?{}:last.s),...delta};
    const frame={t,s,instructions,segment,start,changed:new Set(start?[]:Object.keys(delta))};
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
      result.push({m,ch:ch.toUpperCase(),target,id:windows[target]?.[0],fire:!!get(ch+"ready"),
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
  return {slot,id,write,access,fire:access&&!!(sel&s["bridge.pready"]),offset:s["bridge.paddr"],
    value:s[write?"bridge.pwdata":"bridge.prdata"]};
}

export function describe(frame,L){
  const {s,instructions,changed}=frame,axi=transfers(s),bus=apb(s);
  const ids=new Set(),wires=new Set(),captions=[],notes=[];
  const line=id=>wires.add(id);
  const chip=(x,y,kind,label)=>captions.push({x,y,kind,label});
  const irq=sources.flatMap((name,i)=>s["plic."+name+"_irq"]?[i+1]:[]);
  const timer=s["core.irq_timer"],soft=s["core.irq_software"],ext=s["core.irq_external"];
  const cmd=command(s),serial=!s["nor.nor_cs_n"],tx=s["uart.thr_wr"]&&!s["uart.loopback"];
  const active=axi.filter(x=>x.fire);
  const claim=s["plic.claim_fire"],complete=s["plic.wr_complete"]&&s["plic.w_fire"];
  if(instructions.length||s["core.trap_valid"]||s["core.dbus_valid"])ids.add("core");
  if(s["dma.busy_r"]||s["dma.start"])ids.add("dma");
  if(s["tcm.ext_valid"])line("tcm-core");
  if(timer||soft){
    line("clint-core");
    chip(427,67,"irq",[timer?"MTIP":"",soft?"MSIP":""].filter(Boolean).join(" + ")+" → Core");
  }
  if(ext)line("plic-core");
  for(const n of irq)line(slots[n-1][0]+"-plic");
  if(irq.length)chip(865,463,"irq","IRQ"+irq.join("/")+" → PLIC");
  if(claim||complete){
    const op=claim?"CLAIM":"COMPLETE",id=claim?s["plic.best_id"]:s["m0.wdata"];
    notes.push(L("CPU "+(claim?"读取":"写入")+" PLIC "+op+"，中断源 "+id,
      "CPU "+(claim?"reads":"writes")+" PLIC "+op+" · source "+id));
    chip(567,189,"irq",op+" "+id);
  }
  if(s["core.trap_valid"]){
    const cause=s["core.trap_mcause"];
    const reason=({2147483655:L("定时中断","timer interrupt"),2147483651:L("软件中断","software interrupt"),
      2147483659:L("外部中断","external interrupt")})[cause]??hex(cause);
    notes.push(L("CPU 响应"+reason+"，进入 Trap","CPU takes "+reason));
  }
  if(claim)notes.push(L("读握手后，挂起状态转为已认领","Pending clears and Claim sets after the read"));
  if(complete)notes.push(L("上升沿后释放中断源","The rising edge releases the source"));
  if(changed.has("plic.uart_irq")&&!s["plic.uart_irq"])notes.push(L("UART 撤销 IRQ1","UART deasserts IRQ1"));
  if(changed.has("core.irq_external")&&ext)notes.push(L("PLIC 已选中 IRQ","PLIC selected IRQ")+s["plic.best_id"]);
  if(changed.has("core.irq_timer")&&timer)notes.push(L("mtime 已达到比较值，CLINT 拉高 MTIP","mtime reached mtimecmp · CLINT asserts MTIP"));
  if(s["core.dbus_valid"]&&s["core.dbus_ready"]&&s["core.dbus_cbo"]){
    const op=["","cbo.inval","cbo.clean","cbo.flush"][s["core.dbus_cbo"]];
    const why=[null,L("失效缓存行","Invalidate line"),L("清理缓存行","Clean line"),L("清理并失效缓存行","Flush line")];
    notes.push(op+" · "+why[s["core.dbus_cbo"]]+" "+hex(s["core.dbus_addr"]));
  }
  if(s["core.dbus_valid"]&&s["core.dbus_ready"]&&s["core.dbus_write"]&&!s["core.dbus_cbo"])
    notes.push(L("CPU 存储指令写入地址 ","CPU stores to ")+hex(s["core.dbus_addr"]));
  if(tx){
    const value=byte(s["uart.wbyte"]);
    notes.push(L("CPU 向 UART16550 发送保持寄存器写入字符 "+value,
      "CPU writes "+value+" to the UART16550 transmit holding register (THR)"));
  }
  if(bus?.id){
    line("bridge-"+bus.id);
    if(["dmactl","norctl"].includes(bus.id))line(bus.id+"-"+bus.id.slice(0,-3));
    const op=bus.write?"W":"R",name=nodes[bus.id].title;
    chip(Math.max(320,(186+nodes[bus.id].x+57)/2),553,"apb","APB "+op+" "+name+" "+(tx?byte(s["uart.wbyte"]):"+"+hex(bus.offset,2)));
    if(!tx){
      const reg=bus.id==="dmactl"?({0:"SRC",4:"DST",8:"LEN",12:"CTRL",16:"STATUS"})[bus.offset]:null;
      notes.push("APB "+(bus.fire?op:bus.access?"WAIT":"SETUP")+" · "+name+" "+(reg??"+"+hex(bus.offset,2))+
        (bus.fire?" = "+hex(bus.value):""));
    }
  }
  if(s["uart.tx_busy"]&&!s["uart.loopback"])line("serial-uart");
  if(s["spi.busy"])line("sd-spi");
  if(s["i2c.tip"])line("twi-i2c");
  if(changed.has("gpio.gpio_out")||changed.has("gpio.gpio_in"))line("pads-gpio");
  if(irq.includes(6)&&changed.has("plic.dma_irq"))notes.push(L("DMA 搬运完成，拉高 IRQ6","DMA completed · IRQ6 asserted"));
  const reverse=new Set();
  for(const x of axi){
    line(x.m?"dma-xbar":"core-xbar");
    if(x.id&&x.fire)line("xbar-"+x.id);
    if(["R","B"].includes(x.ch)&&x.fire){
      reverse.add(x.m?"dma-xbar":"core-xbar");
      if(x.id)reverse.add("xbar-"+x.id);
    }
  }
  if(active.some(x=>x.m===0&&x.ch==="R"&&x.id==="bridge")&&s["core.dbus_valid"]&&s["core.dbus_addr"]===0x1000e010&&
      active.some(x=>x.m===1&&x.id==="sdram"))notes.push(L("CPU 读回 DMA 状态，DMA 同拍访问 SDRAM","CPU receives DMA status while DMA accesses SDRAM"));
  if(active.some(x=>x.ch==="W"&&x.id==="clint")){
    const field=({0:"msip",16384:"mtimecmp[31:0]",16388:"mtimecmp[63:32]"})[s["clint.wr_addr"]];
    if(field)notes.push(L("AXI 写入 CLINT 寄存器 ","AXI write to CLINT register ")+field);
  }
  for(const m of [0,1]){
    const events=axi.filter(x=>x.m===m);
    if(!events.length)continue;
    const tr=events.find(x=>x.fire)??events[0],name=tr.id==="bridge"?"APB Bridge":tr.id?nodes[tr.id].title:"";
    const value=hex(tr.value,tr.ch==="B"?1:8);
    const label="M"+m+" "+tr.ch+" "+(tr.fire?"":"WAIT ")+value;
    chip(177,m?356:232,"axi",label);
    if(tr.fire)notes.push("M"+m+" "+tr.ch+" "+(["R","B"].includes(tr.ch)?"← ":"→ ")+name+" · "+value);
  }
  if(serial){
    line("flash-norctl");line("norctl-nor");
    chip(1056,222,"pin","NOR "+norStates[s["nor.state"]]+" · SCK "+s["nor.nor_sck"]);
    notes.push("NOR "+(s["nor.owner_xip"]?"XIP ":"")+norStates[s["nor.state"]]+" · "+hex(s["nor.opcode"],2));
  }
  if(cmd!=="NOP"||s["sdram.sdram_dq_oe"]){
    line("dramio-sdram");
    chip(1106,378,"pin","SDRAM "+(cmd==="NOP"?"DQ":cmd));
    const purpose=({ACT:L("行激活","ACTIVATE"),WR:L("写命令","WRITE"),RD:L("读命令","READ"),
      REF:L("自动刷新","AUTO REFRESH"),PRE:L("行预充电","PRECHARGE")})[cmd]??(cmd==="NOP"?"DQ":cmd);
    const addr=s["sdram.sdram_addr"],bank=s["sdram.sdram_ba"];
    notes.unshift("SDRAM "+purpose+(cmd==="ACT"?" · B"+bank+" Row "+addr:
      cmd==="RD"||cmd==="WR"?" · B"+bank+" Col "+(addr&1023):""));
  }
  if(irq.length&&!claim&&!complete&&!s["core.trap_valid"]&&irq.some(n=>changed.has("plic."+sources[n-1]+"_irq")))
    notes.unshift(irq.length===1&&irq[0]===1?L("UART16550 置位 IRQ1，向 PLIC 请求中断","UART16550 asserts IRQ1 to the PLIC"):"IRQ"+irq.join("/")+" → PLIC");
  const kind=claim||complete||s["core.trap_valid"]||irq.length&&changed.has("plic."+sources[irq[0]-1]+"_irq")?"irq":
    bus?.fire?"apb":active.length?"axi":cmd!=="NOP"||serial?"pin":"idle";
  if(axi.length&&!active.length&&(!notes.length||kind==="idle"))notes.push(L("等待 AXI 握手","Waiting for AXI handshake"));
  if(!notes.length&&irq.length)notes.push("IRQ"+irq.join("/")+" → PLIC");
  if(instructions.length&&(!notes.length||kind==="idle")){
    const stage={issue:L("派发","Issue"),ex:L("执行","Execute"),retire:L("提交","Retire")};
    notes.push(instructions.map(i=>stage[i.stage]+" · "+i.unit.toUpperCase()+" · "+i.asm).join(" / "));
  }
  if(!notes.length&&(timer||soft||ext))notes.push(L("中断请求有效","Interrupt asserted")+" · "+(timer?"MTIP":soft?"MSIP":"MEIP"));
  if(kind==="idle"){
    // Gray means no completed AXI/APB transfer. Requests may still be pending.
    if(!notes.length)notes.push(L("本拍无核内指令记录","No core instruction recorded"));
    notes.unshift(bus||axi.length?L("核内 / 总线空闲（未握手）","Core / bus idle (no handshake)"):
      instructions.length?L("核内执行（总线空闲）","Core active (bus idle)"):L("总线空闲","Bus idle"));
  }
  const edges=links.filter(x=>wires.has(x.id));
  for(const e of edges){ids.add(e.a);ids.add(e.b);}
  return {ids:[...ids],edges,reverse,metric:()=>"",captions,axi,bus,irq,notes,kind};
}
