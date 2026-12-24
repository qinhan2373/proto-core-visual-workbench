import {nodes,links,windows,slots,aliases,ipNodes,ruleNodes,pathNodes,route,timingSegments} from "./soc-map.js?v=soc-sta-5";
import {lessons,registers,irqSources,boot,bootPaths,addressValue,hexAddress,lookupLabel,
  addressConfig,romCapacity,romSummary,memorySize,registerAccess} from "./soc-lessons.js?v=soc-address-a2";

export const num=value=>value.toLocaleString("en-US",{maximumFractionDigits:0});
const fixed=x=>x==null?"—":x.toFixed(3);
const escape=s=>String(s).replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;");
const slack=(x,signed=false)=>`<b class="${x==null?"":x<0?"fail":"pass"}">${signed&&x>0?"+":""}${fixed(x)}</b>`;
const addr=(id)=>"0x"+nodes[id].base;
const windowBytes=id=>2**32-addressValue(nodes[id].mask);
const row=(label,value)=>`<div class="kv"><span>${label}</span><strong>${value}</strong></div>`;
const section=(title,body)=>`<section><h3>${title}</h3>${body}</section>`;
const details=(title,body)=>`<details><summary>${title}</summary>${body}</details>`;
const tile=(label,value)=>`<div><small>${label}</small><strong>${value}</strong></div>`;
const option=(key,label,current)=>`<option value="${key}" ${key===current?"selected":""}>${label}</option>`;
const timingName=id=>id==="bridge"?"APB Bridge":nodes[id].title;
const metricFns={area:s=>s.stats.area_um2.total,ff:s=>s.stats.ff,fmax:s=>s.scenarios["40-ss"].setup.all.equivalent_mhz};
const countCells=({standard_cells,ff,macros})=>{
  const count=Object.keys(macros).length;
  return `${num(standard_cells)} cells · ${num(ff)} FF`+(count?` · ${count} SRAM`:"");
};
export function downsizerWidth(timing){
  const {ports,parameters}=timing.designs.axi_downsizer;
  return parameters.S_DATA_WIDTH+"→"+Object.keys(ports).filter(p=>p.startsWith("m_wdata[")).length;
}
const external=(url,title)=>`<a href="${url}" rel="noopener" target="_blank">${title} ↗</a>`;
const irqIds=slots.filter(([id])=>nodes[id].irq).map(([id])=>id);
const groups=[
  ["时钟与电气环境","Clocks & electrical",["clock","uncertainty","electrical"]],
  ["异步复位与静态脚","Reset & straps",["reset","straps"]],
  ["片外 SDRAM","SDRAM",["sdram_in","sdram_out"]],
  ["串行接口","NOR / SPI",["nor_in","nor_out","spi_in","spi_out"]],
  ["异步低速接口","Asynchronous I/O",["i2c","uart","gpio"]],
  ["未启用接口","Inactive interface",["memory_off"]]
];
const ruleNames={
  clock:["系统时钟与虚拟时钟","System & virtual clocks"],uncertainty:["时钟不确定度与转换时间","Clock uncertainty & slew"],
  electrical:["输入驱动与输出负载","Input drive & output load"],reset:["异步复位","Asynchronous reset"],straps:["启动与相位绑带","Boot & phase straps"],
  memory_off:["停用的 mem_* 接口","Disabled mem_* ports"]
};
function busNames(bits) {
  const buses=new Map();
  for(const bit of bits) {
    const [name,i]=bit.split("[");
    if(!buses.has(name)) buses.set(name,[]);
    if(i) buses.get(name).push(parseInt(i,10));
  }
  return Array.from(buses,([n,b])=>{
    if(!b.length)return n;
    const hi=Math.max(...b),lo=Math.min(...b);
    return n+"["+(b.length>1&&hi-lo+1===b.length?hi+":"+lo:b.join(","))+"]";
  });
}
// Report export retains the cumulative arrival at the last pin of each hierarchy.
// The input delay belongs to the external timing budget, not the input cell.
export function delayParts(path,ip,delays) {
  const spans=delays.get(path.report_sha256);
  let last=0;
  const totals=new Map();
  for(const span of spans) {
    const [at,arrival]=span.split(":").map(Number);
    const pin=path.pins[at];
    const owner=Object.values(nodes).find(n=>n.instance&&pin.startsWith(n.instance+"/"));
    const name=!pin.includes("/")?"@port":ip??(owner?timingName(owner.id):"@top");
    totals.set(name,(totals.get(name)??0)+arrival-last);
    last=arrival;
  }
  return [...totals].filter(([,value])=>value!==0);
}

function delayChart(parts,L){
  const names={"@port":L("输入延迟","Input delay"),"@top":L("顶层逻辑","Top logic")};
  const colors=["#3975aa","#36867c","#925eaa","#bd7229","#b95568","#648399"];
  const positive=parts.reduce((sum,[,v])=>sum+Math.max(0,v),0);
  const keys=parts.map(([name,v],i)=>{
    const value=v/1e6;
    const label=`${names[name]??name} ${value.toFixed(3)} ns${v>0?" · "+(100*v/positive).toFixed(1)+"%":""}`;
    return {label,v,color:colors[i%colors.length]};
  });
  return `<div class="delay-share"><h3>${L("模块延迟占比","Module delay share")}</h3>
    <div class="mc-delay-bar">${keys.filter(k=>k.v>0).map(k=>`<span style="flex:${k.v};background:${k.color}" title="${k.label}"></span>`).join("")}</div>
    <div class="mc-delay-legend">${keys.map(k=>`<span style="--segment:${k.color}">${k.label}</span>`).join("")}</div>
    ${keys.some(k=>k.v<0)?`<small>${L("条形图按正向延迟占比绘制，负延迟单独列出。","Bar normalized to positive increments. Negative increments listed separately.")}</small>`:""}</div>`;
}

export function panel(state,timing,rules,L) {
  const {mode,view,node,ip,query,check,mhz,corner,sort,rule,step}=state;
  const designs=timing.designs,top=designs.protosoc,sc=mhz+"-"+corner,scenario=top.scenarios[sc];
  const tabs=[],select=(id,label)=>tabs.push([id,label]);
  let ids=[],edges=[],segments=[],content="",band="",metric=()=>"";
  const source=(file,line,label)=>{
    const [repo,...path]=file.split("/");
    const base=repo==="core"?"openecos-projects/proto-core":"till-sat/proto-soc";
    const url="https://github.com/"+base+"/blob/"+timing.revisions[repo]+"/"+path.join("/")+(line?"#L"+line:"");
    return external(url,label??path.at(-1)+(line?" · L"+line:""));
  };
  const rtl=id=>{
    const n=nodes[aliases[id]??id];
    const file=n.id==="core"?"core/rtl/top.v":n.id==="rom"?"soc/rtl/mem/axi_ram.v":
      Object.keys(timing.sha256).find(f=>f.startsWith("soc/rtl/")&&f.endsWith("/"+n.ip+".v"))??"soc/rtl/protosoc.v";
    return source(file,null,"RTL");
  };
  function focus(path,kind) {
    ids=path;
    edges=route(path,kind).filter(Boolean);
  }
  const routeText=()=>`<div class="chain">${ids.map(id=>id==="core"?"Core":timingName(id)).join(" → ")}</div>`;
  const heading=(title,extra="")=>`<div class="drawer-heading"><h2>${title}</h2>${extra}</div>`;
  const config=`<label>${L("频率","Clock")}<select aria-label="MHz" data-field="mhz">${["40","100"].map(x=>option(x,x+" MHz",mhz)).join("")}</select></label>
    <label>PVT<select aria-label="PVT" data-field="corner">${["ss","tt","ff"].map(x=>option(x,x.toUpperCase(),corner)).join("")}</select></label>`;
  const summary=top.stats;
  const flow=id=>id==="tcm"?["dma","xbar","tcm","core"]:nodes[id].group==="island"?
    ["core","xbar","bridge",id]:["core","xbar",id];
  const jump=(id,label)=>`<button class="cta" data-ip="${id}">${label} →</button>`;
  const mapRow=(id,label,side,target=node)=>`<button data-pick="${id}" class="list-row" aria-pressed="${target===id}"><span>${label}</span><code>${side}</code></button>`;
  const params=addressConfig(mode,timing);
  const {SRAM_SP,SRAM_AW}=params;
  const sramBytes=2**SRAM_AW;
  const romBytes=romCapacity(params);
  function bootConfig(){
    const parts=[];
    if(view==="boot"||state.hit?.id!=="rom")parts.push(romSummary(params,L));
    if(romBytes)parts.push(source("soc/rtl/protosoc.v",54,"BOOTROM_AW="+params.BOOTROM_AW));
    return parts.length?`<p>${parts.join(" · ")}</p>`:"";
  }
  const decode=id=>{
    const {base,mask,port}=nodes[id];
    const end=hexAddress(addressValue(base)+windowBytes(id)-1);
    const sram=id==="sram"&&SRAM_SP===1;
    return `<div class="decode">${row(sram||id==="rom"?"Xbar · "+port:port,addr(id)+" – "+end)}
      ${id==="rom"&&romBytes?row(L("ROM 范围","ROM range"),addr(id)+" – "+hexAddress(addressValue(base)+romBytes-1)):""}
      ${sram?row(L("软件可用","Software range"),addr(id)+" – "+hexAddress(addressValue(base)+sramBytes-1)):""}
      ${row("MASK","0x"+mask)}
      <code>(addr &amp; MASK) == BASE</code></div>`;
  };
  function description(id) {
    const [,zh,en]=lessons[id];
    if(id==="rom")return `<p>${L(zh,en)}</p>`+bootConfig()+
      `<p>${L("S7 选中只读接口。写请求、地址未按传输宽度对齐、每拍超过 4 字节或突发越过 ROM 容量时，该接口返回 SLVERR。",
        "This read-only slave returns SLVERR for writes, misaligned transfers, beats wider than 4 bytes or bursts beyond the ROM capacity.")}</p>`;
    if(id!=="sram"||SRAM_SP!==1)return `<p>${L(zh,en)}</p>`;
    // axi_ram_sp.v truncates both AXI addresses before subtracting BASE.
    const firstAlias=hexAddress(addressValue(nodes[id].base)+sramBytes);
    const alias=sramBytes<windowBytes(id)?L(
      `${firstAlias} 与基址 ${addr(id)} 可指向同一位置。`,
      `${firstAlias} can alias the base address ${addr(id)}. `):"";
    return `<p>${L(zh,en)} ${L(
      `Xbar 解码窗口为 ${windowBytes(id)/1024} KiB，软件只应使用前 ${sramBytes/1024} KiB 的独立物理存储（${sramBytes/8} × 64 位）。`,
      `The Xbar decodes ${windowBytes(id)/1024} KiB. Software should use only the first ${sramBytes/1024} KiB of physical storage (${sramBytes/8} × 64 bits).`)}</p>
      <p><b>SRAM_SP=${SRAM_SP} · SRAM_AW=${SRAM_AW}</b><br>${L(
        `单端口从设备只取地址低 ${SRAM_AW} 位，RRESP/BRESP 固定为 OKAY。${alias}通用地址文档中的越界 SLVERR 规则不适用于这个从设备。CPU 访问结果还取决于核侧检查。`,
        `This single-port slave uses only the low ${SRAM_AW} address bits and ties RRESP/BRESP to OKAY. ${alias}The generic address map’s SLVERR rule for out-of-range accesses does not apply to this slave. CPU accesses also depend on core-side checks.`)}</p>`;
  }
  function modulePanel(id) {
    const n=nodes[id],origin=aliases[id]??id,key=nodes[origin].ip,regId=origin==="nor"?"norctl":origin;
    const [bus]=lessons[id],address=id==="dma"?"dmactl":id;
    const intro=id==="xbar"?`<p class="xbar-intro">${L(
      "CPU 和 DMA 发出读写地址，Xbar 按地址选择目标。访问 UART 时，请求先到 APB 桥，再由桥选中串口。",
      "The CPU and DMA issue addresses. The Xbar routes each access to its target. For UART, it selects the APB bridge, which selects the serial port.")}</p>`:"";
    const catalog=key||origin==="rom"
      ? `<a href="../../interactive/proto-core-visual-lab/#catalog/proto-soc/${origin}">${L("模块图鉴","Catalog")} ↗</a>` : "";
    let result=heading(n.title,catalog+rtl(id))+`<div class="overline">${bus}${n.irq?" · IRQ "+n.irq:""}</div>`+intro+searchNote()+description(id);
    if(["dma","nor","dmactl","norctl"].includes(id)){
      const pair=aliases[id]??id+"ctl";
      result+=`<button class="cta" data-node="${pair}">${L("查看 "+n.instance+" 的另一接口 → "+nodes[pair].title,"View "+nodes[pair].title+" on "+n.instance+" →")}</button>`;
    }
    if(id==="dma")result+=`<h3>DMA Ctrl · ${L("APB 编程口","APB programming port")}</h3>`;
    if(nodes[address].base) result+=decode(address);
    if(id==="tcm") result+=row("ITCM / DTCM","0x8000_0000 / 0x8010_0000");
    if(registers[regId]) {
      result+=section("MMIO · "+(regId==="norctl"?addr("norctl"):addr(address)),
        `<table class="regs"><thead><tr><th>+Hex</th><th>${L("寄存器","Register")}</th><th>${L("关键位","Fields")}</th></tr></thead><tbody>${registers[regId].map(([off,name,fields])=>
          `<tr><td>${off}</td><td>${name}</td><td>${fields.replaceAll("] ","]&nbsp;")}</td></tr>`).join("")}</tbody></table>`);
    }
    if(key) {
      const design=designs[key],s=design.stats;
      result+=(id==="xbar"?details:section)(L("独立综合","Standalone synthesis")+" · "+key,
        `<div class="tiles">${tile("Cells",num(s.standard_cells))}${tile("FF",num(s.ff))}
        ${tile(L("面积","Area")+" · µm²",num(s.area_um2.total))}${tile(L("SS 建立等效频率","SS setup equivalent"),metricFns.fmax(design).toFixed(1)+" MHz")}</div>`+
        jump(key,L("查看独立时序路径","Inspect IP timing")));
    } else if(n.group==="pins"){
      result+=rules.rules.filter(r=>ruleNodes[r.id].includes(id)&&r.id!=="electrical").map(r=>
        `<button class="cta" data-rule="${r.id}">SDC · ${r.id} →</button>`).join("");
    } else {
      const inst=summary.by_instance[n.instance];
      result+=section(L("顶层实例","Top instance")+" · "+n.instance,
        (id==="rom"&&romCapacity(top.parameters)?`<p>STA · ${memorySize(romCapacity(top.parameters))} ${L("占位接口（无固件）。下列统计不含启动固件。","parked interface. Counts exclude boot firmware.")}</p>`:"")+
        row("Cells / FF",num(inst.combinational+inst.sequential)+" / "+num(inst.sequential))+
        jump("protosoc",L("查看顶层时序","Inspect top-level STA")));
    }
    if(id==="core") result+=`<a class="cta" href="pipeline.html?arch=single">${L("打开单发射工作台","Open Single-Issue")} ↗</a>`;
    const adjacent=links.filter(e=>e.a===id||e.b===id);
    if(adjacent.length)result+=section(L("相连模块","Connected modules"),`<div class="connections">${adjacent.map(e=>{
      const other=e.a===id?e.b:e.a;
      return `<button data-node="${other}">${nodes[other].title}</button>`;
    }).join("")}</div>`);
    return result;
  }
  function searchNote(){
    const hit=state.hit;
    if(hit?.id!==node)return "";
    const description=lookupLabel(hit,params,L),access=registerAccess(hit,L);
    return `<div class="lookup-note">${hit.address==null?"":hexAddress(hit.address)+" · "}${description}${access?"<br>"+access:""}</div>`;
  }
  function lessonActions(){
    const id=state.candidate??node;
    const action=(attr,label)=>`<button ${attr}>${label} →</button>`;
    const irqTarget=view==="irq"?(node==="clint"?"clint":"plic"):null;
    const detail=id===irqTarget?"":action(`data-inspect="${id}"`,L("查看 "+nodes[id].title+" 详情",nodes[id].title+" details"));
    const irq=irqTarget?action(`class="cta" data-inspect="${irqTarget}"`,L("查看中断寄存器","Inspect interrupt registers")):"";
    const follow=view==="map"&&nodes[node].irq?action('data-view="irq"',L("跟踪 IRQ","Trace IRQ")+nodes[node].irq):
      view==="irq"&&node==="uart"?action('data-view="boot"',L("启动流程","Boot sequence")):"";
    const program=id==="dma"&&view!=="boot"?action('data-pick="dmactl"',L("DMA 编程口","DMA control port")):"";
    return `<div class="connections lesson-actions">${detail}${program}${irq}${follow}</div>`;
  }
  function architecture() {
    select("modules",L("模块","Module"));select("map",L("地址空间","Address map"));
    select("irq",L("中断链路","IRQs"));select("boot",L("启动流程","Boot"));
    band=`<strong>Proto-SoC</strong><b>Single-Issue · AXI4 32-bit</b><span>2 ${L("主设备","masters")} · 8 ${L("从端口","slaves")} · 7 APB · 6 IRQ</span>
      <span class="tail">${source("soc/docs/address-map.md",null,"Address map v3")} · ${timing.revisions.soc.slice(0,7)}</span>`;
    if(view==="modules"){
      // The initial Xbar inspector is a real selection, just like a manual pick.
      edges=links.filter(e=>[e.a,e.b].includes(node)||(node==="nor"&&e.a==="flash"));
      ids=[...new Set([node,...edges.flatMap(e=>[e.a,e.b])])];
      const back=state.returnTo?.view;
      const resume=back?`<button class="lesson-return" data-resume="${back}">← ${L("返回","Back to ")}${tabs.find(([v])=>v===back)[1]}</button>`:"";
      return resume+modulePanel(node);
    }
    if(view==="map") {
      focus(flow(node));
      const target=state.slot;
      const ranges={itcm:"0x8000_0000 – 0x800f_ffff",dtcm:"0x8010_0000 – 0x801f_ffff"};
      return heading(L("地址空间地图","Address map"))+routeText()+searchNote()+lessonActions()+decode(node)+
        (target?row(target.toUpperCase(),ranges[target]):"")+
        description(node)+
        section("AXI4 · BASE",windows.map(([id])=>mapRow(id,nodes[id].port+"  "+nodes[id].title,addr(id))).join(""))+
        section("TCM · 2 × 1 MiB",mapRow("itcm","ITCM · 64 B","0x8000_0000",state.slot)+mapRow("dtcm","DTCM · 64 B","0x8010_0000",state.slot))+
        section("APB4 · 16 × 4 KiB",slots.map(([id])=>mapRow(id,nodes[id].title,addr(id))).join("")+
        `<p>0x1000_5000 – 0x1000_dfff · ${L("保留","Reserved")}</p>`);
    }
    if(view==="irq") {
      focus(node==="clint"||node==="plic"?[node,"core"]:[node,"plic","core"],"irq");
      const source=irqSources[node];
      const detail=source?`<p><b>IRQ${nodes[node].irq} · ${L("触发条件","Trigger")}</b> ${L(...source[0])}</p>
        <p><b>${L("外设清源","Clear at source")}</b> ${L(...source[1])}</p>`:node==="clint"?description(node):"";
      return heading(L("中断链路","Interrupt tree"))+routeText()+lessonActions()+detail+
        section("CLINT",mapRow("clint",L("直达 CPU","Direct to CPU"),"MTIP / MSIP"))+
        section("PLIC · MEIP",irqIds.map(id=>mapRow(id,nodes[id].title,"IRQ "+nodes[id].irq)).join("")+description("plic"));
    }
    const paths=bootPaths[step];
    ids=[...new Set(paths.flat())];
    edges=[...new Set(paths.flatMap(path=>route(path)))];
    return heading(L("默认启动流程","Default boot sequence"),source("soc/docs/nor-boot.md",null,"Boot"))+
      lessonActions()+
      bootConfig()+
      `<p>${L("这里展示默认固件流程。STA 单独使用占位接口（无固件）。","This is the default firmware flow. STA uses a separate parked interface without firmware.")}</p>`+
      boot.map(([id,zh,en],i)=>`<button class="boot-step" data-step="${i}" aria-pressed="${step===i}"><strong>0${i+1} · ${nodes[id].title}</strong><code>${addr(id)}</code><span>${L(zh,en)}</span></button>`).join("")+
      `<div class="stepper"><button data-step="${step-1}" ${step===0?"disabled":""}>← ${L("上一步","Previous")}</button>
      <button data-step="${(step+1)%4}">${step===3?L("重新开始","Restart"):L("下一步","Next")} →</button></div>`;
  }

  function queryName(key,scene) {
    const names={
      all:L("全局最差路径","Global worst path"),reg2reg:L("片内寄存器路径","Register to register"),
      clint_timer:"CLINT · Timer",clint_software:"CLINT · Software",plic:"PLIC · External IRQ",
      rst:"Reset · rst",rst_core:"Reset · rst_core"
    };
    if(names[key])return names[key];
    if(key.startsWith("sram_launch")) {
      const pin=scene[check][key].start;
      return "SRAM Q · "+(pin.includes("cache")?(pin.includes("icache")?"I-Cache":"D-Cache")+(pin.includes("u_tag")?" Tag":" Data"):"16 KiB");
    }
    if(/_(in|out)$/.test(key))return key.split("_")[0].toUpperCase()+" · "+(key.endsWith("_in")?"in → reg":"reg → out");
    return (key.startsWith("direct_")?L("端点限定","Endpoints"):L("经由","Through"))+" · "+
      key.replace(/^direct_/,"").split("_").map(x=>({core:"Core",xbar:"Xbar"}[x]??x.toUpperCase())).join(" → ");
  }
  function fingerprints() {
    const hashes=Object.entries(timing.sha256).filter(([file])=>file.includes("/lib/")&&file.includes("_"+corner+"1"));
    return details("SRAM · Liberty SHA-256",Object.entries(summary.macros).map(([path,name])=>
      `<p><b>${name}</b><br>${path}</p>`).join("")+hashes.map(([f,h])=>`<code>${f.split("/").at(-1)}<br>${h}</code>`).join(""));
  }
  function propagation(path){
    const serial=ids.includes("flash");
    const name=id=>serial&&id==="nor"?"NOR Ctrl (u_nor)":timingName(id);
    const chain=`<div class="chain">${ids.map(name).join(" → ")}</div>`;
    if(!segments.length)return chain;
    const scope=query.startsWith("direct_")?
      L("「端点限定」指定起终模块，路径仍可经过其他模块。","Endpoint constraints allow intermediate modules."):
      query.split("_").includes("xbar")?
        L("「经由」限定途经的接口引脚，实际起终点见报告。","Through selects interface pins. The report gives the actual endpoints."):"";
    const note=serial?L("串行引脚接 NOR Ctrl。虚线连接同一 u_nor 的 APB 和 XIP 视图，不计传播段或延迟。",
      "Serial pins connect to NOR Ctrl. The dotted line links the APB and XIP views of u_nor and adds no stage or delay."):scope;
    return chain+`<div class="sta-steps"><span>${L("传播段","STA steps")}</span>${segments.map(({order,from,to,exit,entry})=>{
      const step=name(from)+" → "+name(to);
      const pins=escape(path.pins[exit]+" → "+path.pins[entry]);
      return `<button data-pass="${order}" title="${step}" aria-label="${order} · ${step}" aria-pressed="false"
        data-pins="${pins}" aria-controls="staDirection">${order}</button>`;
    }).join("")}</div><small id="staDirection" aria-live="polite">${L("点编号查看边界引脚，再点恢复全部。","Select a step for boundary pins. Select again to reset.")}</small>
    <small class="sta-projection">${L("箭头表示 STA 引脚间的传播顺序，与软件访存顺序无关。","Arrows show STA propagation in pin order, independent of bus traffic.")} ${note}</small>`;
  }
  function worstSlacks(key,scene){
    const verdict=(type,name)=>{
      const value=scene[type].all.slack_ns;
      return `<div data-worst="${type}"><span>${name}</span>
        <small class="${value<0?"fail":"pass"}">${value<0?L("违例","Violated"):L("通过","Met")}</small>
        <code>${slack(value,true)} ns</code></div>`;
    };
    return `<div class="sta-global"><h3>${L("全局最差裕量","Worst global slack")} · ${key}</h3>
      ${verdict("setup","Setup")}${verdict("hold","Hold")}</div>`;
  }
  function timingPanel() {
    const size=Object.keys(ipNodes).length;
    select("top",L("全芯片顶层","SoC top"));select("compare",size+L(" 个独立 IP"," IPs"));
    if(view==="ip")select("ip",L("独立路径","IP path"));
    const checkLabel=check==="setup"?"Setup":"Hold",filter=`${mhz} MHz · ${corner.toUpperCase()} · ${checkLabel}`;
    const key=view==="ip"?ip:timing.top;
    const subject=view==="compare"?size+L(" 个独立 IP 对比"," standalone IPs"):key;
    const budget="ip.sdc · "+L("同步 I/O 预算","synchronous I/O budget")+" 0–0.5 ns";
    const context=view==="top"?"protosoc.sdc · OpenSTA "+timing.tools.sta:budget;
    const tail=view==="compare"?L("SS 等效频率 · 当前筛选裕量","SS equivalent MHz · filtered slack"):countCells(designs[key].stats);
    band=`<strong>STA</strong><b>${subject} · ${L("综合后","Post-synthesis")} · ${filter}</b>
      <span class="sta-context">${context}</span><span class="tail">${tail}</span>`;
    const base=top.parameters.CLK_HZ/1e6;
    const stress=timing.stress_sdc_only&&Number(mhz)!==base?L(
      `${mhz} MHz 仅收紧时钟约束，沿用 ${base} MHz 网表和外设参数。`,
      `${mhz} MHz tightens only the clock constraint on the ${base} MHz netlist with unchanged peripheral settings.`):"";
    const basis=L(
      "综合后采用理想时钟，未计布线寄生和封装延迟。等效频率仅由 Setup 推算，不能证明时序收敛，也未经板级实测。",
      "Ideal clocks after synthesis, without extracted routing or package delays. Setup alone estimates equivalent MHz. This neither proves timing closure nor measures board speed.");
    const down=()=>`<div class="sta-basis"><b>axi_downsizer · ${downsizerWidth(timing)}${L(" 位"," bits")}</b>${L(
      `仅独立评估，${top.parameters.CORE_AXI_DW} 位顶层未实例化该模块。`,
      `Standalone only. The ${top.parameters.CORE_AXI_DW}-bit top does not instantiate this IP.`)}</div>`;
    const controls=`<div class="filters">${config}<label>${L("检查","Check")}<select aria-label="Check" data-field="check">${option("setup","Setup",check)}${option("hold","Hold",check)}</select></label></div>`;
    if(view==="compare") {
      const metrics={area:L("面积","Area")+" µm²",ff:"FF",fmax:"SS MHz"};
      const records=Object.entries(ipNodes).sort(([a],[b])=>metricFns[sort](designs[b])-metricFns[sort](designs[a]));
      metric=n=>n.ip?num(metricFns[sort](designs[n.ip]))+" "+{area:"µm²",ff:"FF",fmax:"MHz"}[sort]:"";
      const ff=summary.by_instance.u_nor.sequential;
      return heading(L("独立 IP 对比","Standalone IPs"))+controls+
        `<div class="sta-basis"><b>SS MHz · ${L("固定取 40 MHz / SS 的 Setup 等效频率","Equivalent frequency at 40 MHz / SS / Setup")}</b>
        Slack · ${filter} · ${L("各 IP 全局最差裕量","worst per IP")}${stress?"<br>"+stress:""}</div>`+
        down()+`<small>${L("点列头排序，点行查看路径。各 IP 面积不可相加。","Sort by heading or open a row. Do not sum IP areas.")}</small>
        <table class="ip-list"><thead><tr><th>IP</th>${Object.entries(metrics).map(([k,v])=>`<th><button data-sort="${k}">${v}${sort===k?" ↓":""}</button></th>`).join("")}<th>Slack ns</th></tr></thead>
        <tbody>${records.map(([name])=>{
          const item=designs[name],path=item.scenarios[sc][check].all;
          return `<tr data-ip="${name}" title="${check} · ${fixed(path.slack_ns)} ns"><td><button data-ip="${name}">${name}</button></td><td>${num(metricFns.area(item))}</td><td>${num(item.stats.ff)}</td><td>${metricFns.fmax(item).toFixed(1)}</td><td>${slack(path.slack_ns)}</td></tr>`;
        }).join("")}</tbody></table><p class="sta-basis">${basis}</p>`+
        section(L("集成参考","Integration reference")+" · protosoc",
          row("u_nor · "+L("占顶层 FF","share of top FFs"),`${num(ff)} / ${num(summary.ff)} · ${(100*ff/summary.ff).toFixed(1)}%`));
    }
    const design=designs[key],scene=design.scenarios[sc],checks=scene[check];
    const path=checks[query],stats=design.stats;
    const endpointCount=num(path.endpoints)+" "+L("端点",path.endpoints===1?"endpoint":"endpoints");
    if(view==="ip") ids=[ipNodes[ip]];
    else {
      const boundaries=[];
      ids=pathNodes(path,rules.port_classes,boundaries);
      edges=route(ids);
      segments=timingSegments(ids,edges,boundaries);
    }
    const endpoint=(pin,label)=>{
      const ref=design.rtl[pin];
      return `<article class="endpoint"><div><b>${label}</b>${ref?source(ref.file,ref.line):""}</div>
        <code>${escape(pin)}</code>${ref?`<pre class="rtl-line"><span>${ref.line}</span><mark>${escape(ref.excerpt)}</mark></pre>`:""}</article>`;
    };
    const mask=`<select data-field="query" aria-label="STA path">${Object.keys(checks).map(q=>option(q,queryName(q,scene),query)).join("")}</select>`;
    const ends=[path.start,path.end].map(pin=>design.rtl[pin]?.signal||pin.split("/").slice(-2).join("/"));
    const info=(title,value,note,cls="")=>`<div class="sta-metric"><span>${title}</span><strong class="${cls}">${value}</strong><small>${note}</small></div>`;
    return controls+worstSlacks(key,scene)+
      `<label class="query-select">${L("报告路径","Report path")}${mask}</label>
      <div class="path-meta"><span class="path-kicker">${key} · ${check.toUpperCase()} · ${corner.toUpperCase()}</span>
        <span>${L("所选路径","Selected path")} · ${endpointCount}</span></div>`+
      heading(ends.map(escape).join(" → "),view==="ip"?rtl(ipNodes[ip]):source("soc/rtl/protosoc.v",null,"RTL"))+
      `<div class="mc-decision-kpis">
        ${info(L("目标时钟","Target clock"),scene.period_ns+" ns",mhz+" MHz")}
        ${info(check==="setup"?L("到达时间 / 等效频率","Arrival / Eq. MHz"):L("到达时间","Arrival"),fixed(path.arrival_ns)+" ns",
          check==="setup"?"≈ "+path.equivalent_mhz.toFixed(2)+" MHz":L("保持检查","Hold check"))}
        ${info(L("路径裕量","Path slack"),fixed(path.slack_ns)+" ns",L("要求 ","Req. ")+fixed(path.required_ns),path.slack_ns<0?"bad":"good")}</div>`+
      propagation(path)+
      (key==="axi_downsizer"?down():"")+`<div class="sta-basis">${stress?`<b>${stress}</b>`:""}${basis}</div>`+
      delayChart(delayParts(path,view==="ip"?ip:null,state.delays),L)+
      section(L("路径与源码","Path & RTL")+" · "+endpointCount,
        endpoint(path.start,L("起点","Launch"))+endpoint(path.end,L("终点","Capture")))+
      details(L("全部引脚","All pins")+" · "+path.pins.length,path.pins.map(p=>`<code>${escape(p)}</code>`).join(""))+
      section(L("综合规模","Synthesis"),row("Cells / FF",num(stats.standard_cells)+" / "+num(stats.ff))+
        row(L("总面积","Total area"),num(stats.area_um2.total)+" µm²")+row(L("最大扇出","Max fanout"),stats.max_fanout))+
      (view==="top"?`<p>${L(
        `STA 仅保留 ${2**top.parameters.BOOTROM_AW} B Boot ROM 占位接口（无固件），未评估 ROM 宏。SRAM 包括两组缓存 Tag / Data 和主存。`,
        `STA parks a ${2**top.parameters.BOOTROM_AW} B Boot ROM interface without replay firmware or a timed ROM macro. SRAM covers both cache tag/data pairs and main memory.`)}</p>`+fingerprints():"")+
      details(L("报告指纹","Report fingerprints"),`<code>Netlist · SHA-256<br>${design.netlist_sha256}</code><code>OpenSTA · SHA-256<br>${path.report_sha256}</code>`);
  }
  function sdcPanel() {
    const current=rules.rules.find(r=>r.id===rule),{setup,audit}=scenario;
    const n=Object.keys(rules.port_classes).length;
    const exempt=audit.unconstrained.filter(pin=>top.ports[pin]==="output"&&!audit.unexpected.includes(pin));
    const constants=rules.constant_outputs;
    const auditItem=(name,value)=>`<span class="sdc-count">${name} <b>${value}</b></span>`;
    band=`<strong>SDC</strong>`+
      auditItem(L("端口位已归类","Port bits classified"),n+"/"+rules.port_bits)+
      auditItem(L("已显式豁免输出端点","Exempt output endpoints"),exempt.length)+
      auditItem(L("受约束常量输出","Constrained constant outputs"),constants.length)+
      auditItem(L("意外未约束端点","Unexpected unconstrained endpoints"),audit.unexpected.length)+
      `<span class="tail">${mhz} MHz · ${corner.toUpperCase()}</span>`;
    const controls=`<div class="filters sdc-filters">${config}</div>`;
    select("rules",L("约束透视","Rule detail"));select("index",L("全部 15 组","All 15 groups"));
    const label=id=>ruleNames[id]?L(...ruleNames[id]):id.toUpperCase().replace("_IN",L(" 输入"," input")).replace("_OUT",L(" 输出"," output"));
    const byId=id=>rules.rules.find(r=>r.id===id);
    const classes=L("每个顶层端口位归类一次。豁免端点与常量输出分别统计，不能从端口位数相减来推算受检端点。一个端口位可驱动多个端点，多位也可汇入同一端点。",
      "Each top port bit has one class. Do not subtract exemptions or constants from the bit count. One bit can drive many endpoints, and several bits can share an endpoint.");
    const sharedNote=L("时钟、不确定度和电气规则共用顶层全局最差路径及端点集合，不能重复计数。",
      "Clock, uncertainty and electrical rules share the same top-level worst paths and endpoints. Count them only once.");
    const resetCounts=row("rst / rst_core · Setup",num(setup.rst.endpoints)+" / "+num(setup.rst_core.endpoints)+" "+L("端点","endpoints"));
    if(view==="index")return heading(L("约束审计","Constraint audit"))+controls+
      `<p>${classes}</p>${details(L("豁免与常量明细","Exemptions and constants"),
        `<p>${L("已显式豁免输出端点","Exempt output endpoints")} · ${exempt.length}</p><code>${busNames(exempt).join(" · ")}</code>
        <p>${L("受约束常量输出","Constrained constant outputs")} · ${constants.length}</p><code>${busNames(constants).join(" · ")}</code>`+resetCounts)}
        <p>${sharedNote}</p>`+
      `<p>${mhz} MHz · ${corner.toUpperCase()} · Setup / Hold (ns)</p>`+groups.map(([zh,en,keys])=>section(L(zh,en),keys.map(id=>{
        const check=byId(id).checks[sc];
        return `<button class="list-row" data-rule="${id}">${label(id)}<code>${slack(check.setup.slack_ns)} / ${slack(check.hold.slack_ns)}</code></button>`;
      }).join(""))).join("");
    ids=ruleNodes[rule];
    // System-level constraints cover clocks or loads, not functional data transfers.
    edges=links.filter(e=>ids.includes(e.a)&&ids.includes(e.b)&&
      (e.kind==="pin" || (rule.startsWith("nor_")&&e.a==="norctl") || (rule==="reset"&&e.a==="reset") || (rule==="straps"&&e.a==="sys")));
    const actual=current.checks[sc],idx=groups.flatMap(g=>g[2]),pos=idx.indexOf(rule);
    const shared=current.query==="all";
    const checkName=type=>type==="setup"?"Setup":"Hold";
    function slackLink(f,type){
      const value=current.checks[f+"-"+corner][type].slack_ns;
      if(!current.query||value==null)return "—";
      const target=`${shared?queryName("all",scenario):label(rule)} · ${f} MHz · ${corner.toUpperCase()} · ${checkName(type)} · ${fixed(value)} ns`;
      return `<button class="sdc-slack" data-query="${current.query}" data-mhz="${f}" data-corner="${corner}" data-check="${type}"
        aria-label="${L("查看顶层路径","Open top-level path")} · ${target}" title="${target}">${slack(value,true)} ↗</button>`;
    }
    function spiCheck(type){
      const value=actual[type].slack_ns;
      if(value==null)return checkName(type)+" —";
      // The limiting output pin can differ between Setup and Hold.
      const path=scenario[type][current.query],pin=rule==="spi_in"?path.start:path.end;
      const result=value<0?L("违例","violated"):L("通过","met");
      return `<span>${checkName(type)}</span><code>${escape(pin)}</code><span>${slack(value,true)} ns · ${result}</span>`;
    }
    const explain=rule.startsWith("spi_")?`<div class="callout sdc-verdict">
      <strong>${label(rule)} · ${mhz} MHz · ${corner.toUpperCase()}</strong>
      ${spiCheck("setup")}${spiCheck("hold")}</div>`:"";
    const fixedOutputs=constants.filter(pin=>current.ports.includes(pin));
    const scope=!current.query?L("本组已显式豁免，— 表示无同步裕量。","Explicit exception. A dash means no synchronous slack."):
      shared?sharedNote:
      fixedOutputs.length?L(
        `本组 ${fixedOutputs.length} 位输出为常量，无数据跳变。${busNames(fixedOutputs).join(" · ")}`,
        `${fixedOutputs.length} constant outputs have no transitions. ${busNames(fixedOutputs).join(" · ")}`):
      L("端口位与受检端点可一对多或多对一。","Port bits and checked endpoints may map one-to-many or many-to-one.");
    const coverage=`<div class="sdc-coverage">
      ${tile(L("涉及端口位","Port bits"),num(current.ports.length))}
      ${tile(L("Setup 端点","Setup endpoints"),num(actual.setup.endpoints))}
      ${tile(L("Hold 端点","Hold endpoints"),num(actual.hold.endpoints))}
      </div><small class="sdc-scope">${scope}</small>`;
    return controls+`<div class="rule-nav"><button data-rule="${idx[pos-1]??""}" ${pos===0?"disabled":""}>‹</button><select data-field="rule" aria-label="SDC">
      ${groups.map(([zh,en,keys])=>`<optgroup label="${L(zh,en)}">${keys.map(k=>option(k,label(k),rule)).join("")}</optgroup>`).join("")}</select>
      <button data-rule="${idx[pos+1]??""}" ${pos===idx.length-1?"disabled":""}>›</button></div>`+
      heading(rule,`<button data-raw aria-haspopup="dialog" aria-controls="socModal">${L("完整 SDC","Full SDC")} ↗</button>`)+
      `<p>${L(current.zh,current.en)}</p>`+
      section(L("时序裕量","Slack")+" · "+corner.toUpperCase()+" · ns",
      `<table><thead><tr><th>MHz</th><th>Setup</th><th>Hold</th></tr></thead><tbody>${["40","100"].map(f=>
        `<tr class="${mhz===f?"chosen":""}"><th scope="row">${f}</th><td>${slackLink(f,"setup")}</td><td>${slackLink(f,"hold")}</td></tr>`
      ).join("")}</tbody></table>`+explain+coverage+
      (current.query?`<small>${L("点击裕量查看对应频率和检查的顶层路径。","Select a slack value to inspect its top-level STA path.")}</small>`:"")+
      (rule==="reset"?resetCounts:""))+
      `<pre>${escape(current.sdc)}</pre>`+
      section(L("端口覆盖","Port coverage")+" · "+current.ports.length+L(" 位",current.ports.length===1?" bit":" bits"),
        `<div class="chips">${busNames(current.ports).map(bus=>`<code>${bus}</code>`).join("")}</div><p>${current.modules.join(" · ")}</p>`)+
      (/^(nor|spi)_/.test(rule)?`<p>${L("板级走线按 0–0.5 ns 预算，未作板上实测。","The 0–0.5 ns board allowance is an estimate, not a board measurement.")}</p>`:"");
  }
  content=mode==="arch"?architecture():mode==="sta"?timingPanel():sdcPanel();
  return {ids,edges,segments,tabs,band,content,metric};
}
