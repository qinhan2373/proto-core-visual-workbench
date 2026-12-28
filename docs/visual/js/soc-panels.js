import {wireEndpoint,nodes,links,windows,slots,aliases,ipNodes,ruleNodes,pathNodes,route,timingSegments} from "./soc-map.js?v=soc-sta-5";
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
    if(state.link){
      ids=state.link.split("-");
      edges=links.filter(w=>w.id===state.link);
      return state.endpoint?modulePanel(node):"";
    }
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

// protosoc.v @ 1b76001. Arrows follow the ordered endpoints in the drawing.
// Slave ports are projections of the routed master channels, not x_* probes.
export function routedMaster(s,port,ch){
  const x=k=>s["xbar."+k];
  if(ch==="r")return [0,1].find(m=>x("r_sel"+m)===port&&s["m"+m+".rvalid"]===1);
  if(ch==="ar")return x("ar_v")===1&&x("ar_t")===port?x("ar_g"):null;
  if(ch==="aw")return x("aw_v")===1&&x("w_t")===port?x("w_g"):null;
  const m=x("wr_g");
  if(x("wr_busy")===1&&x("wr_t")===port&&s["m"+m+"."+ch+"valid"]===1)return m;
}

function axiBundle(id,L,width){
  const [a,b]=id.split("-"),wide=b==="down",slave=a==="xbar",dma=a==="dma";
  const port=slave?Number(nodes[b].port.slice(1)):null;
  const data=wide?width:32,bits=slave?5:4,prefix=wide||slave?"s_":dma?"d_":"c_";
  const title="AXI4 · "+(slave?"S"+port:dma?"M1":"M0")+" · "+data+"-bit · ID "+bits+"-bit";
  const about=slave?
    L("Xbar 在主侧 4 位事务号前加一位，ID[4] 标识主设备。","The Xbar prefixes the 4-bit master ID with the master number in ID[4]."):
    wide?L("降宽器将宽口突发拆成 32 位传输，并拼回读数据。","The downsizer splits wide bursts into 32-bit transfers and reassembles read data."):
    dma?L("DMA 通过 M1 复制数据。地址 ID 仅低 4 位接入 Xbar。","DMA copies data over M1. Only the low four address ID bits enter the Xbar."):
    L("M0 向 Xbar 发起 32 位访问。保护属性止于 c_*，Xbar 不接收。","M0 issues 32-bit accesses. The protection bits terminate at c_* before the Xbar.");
  const groups=["aw","w","b","ar","r"].map((ch,i)=>{
    const returning=ch==="r"||ch==="b",key=ch.toUpperCase();
    const label=L(["写地址","写数据","写响应","读地址","读数据"][i],
      ["Write address","Write data","Write response","Read address","Read data"][i]);
    const fields=[];
    function field(suffix,n,zh,en){
      const name=ch+suffix;
      fields.push({name:prefix+name,bits:n,dir:returning!==(suffix==="ready")?"←":"→",desc:L(zh,en),
        read(s,m){
          if(wide)return s["ds.s_"+name];
          if(m==null)return;
          let value=s["m"+m+"."+name];
          // ds.m_* includes attributes omitted from the standard m0 capture.
          if(value===undefined&&m===0&&["size","burst","prot"].includes(suffix))value=s["ds.m_"+name];
          if(value==null||suffix!=="id")return value;
          return (value&15)+(slave?m*16:0);
        }});
    }
    field("valid",1,"有效","Valid");
    field("ready",1,"可接收","Ready");
    if(ch!=="w")field("id",bits,slave?"主设备位 + 事务号":"事务号",slave?"Master bit + ID":"Transaction ID");
    if(ch==="ar"||ch==="aw"){
      field("addr",32,"起始地址","Start address");
      field("len",8,"拍数减一","Beats minus one");
      field("size",3,"log₂ 每拍字节数","log₂ bytes per beat");
      field("burst",2,"突发类型","Burst type");
      if(!slave&&!dma)field("prot",3,"保护属性","Protection");
    }
    if(ch==="r"||ch==="w"){
      field("data",data,ch==="r"?"读数据":"写数据",label);
      if(ch==="w")field("strb",data/8,"字节选通","Byte enables");
      field("last",1,"突发末拍","Final beat");
    }
    if(returning)field("resp",2,"响应码","Response code");
    return {key,label,fields,master:s=>slave?routedMaster(s,port,ch):Number(dma)};
  });
  return {title,about,groups,slave};
}

function apbBundle(id,L){
  const node=nodes[id],slot=node.port.split(" ")[1];
  const bit=(s,key)=>s[key]==null?undefined:(s[key]>>>slot)&1;
  const selected=s=>bit(s,"bridge.psel");
  const signal=(name,bits,zh,en,dir="→")=>{
    const vector=["psel","pready","pslverr"].includes(name);
    return {name:name+(vector?"["+slot+"]":""),bits,dir,desc:L(zh,en),read(s){
      if(name==="psel"||name==="pready")return bit(s,"bridge."+name);
      if(!selected(s))return;
      // capture_replay.py already slices PRDATA. p_err is the bridge mux,
      // including its absent-window error, not a sampled PSLVERR vector.
      if(name==="pslverr")return s["bridge.win"]===Number(slot)&&s["bridge.present"]===1?s["bridge.p_err"]:undefined;
      return s["bridge."+name];
    }};
  };
  return {title:"APB4 · Slot "+slot+" · "+addr(id),
    about:L("桥按地址位 [15:12] 选槽，低 12 位寻址槽内寄存器。","Address bits [15:12] select the slot. The low 12 bits address its registers."),
    groups:[
      {label:L("地址与控制","Address and control"),fields:[
        signal("psel",1,"槽位选通","Slot select"),signal("penable",1,"访问阶段","Access phase"),
        signal("pwrite",1,"写入为 1","High for write"),signal("paddr",12,"寄存器偏移","Register offset")]},
      {label:L("写数据","Write data"),fields:[
        signal("pwdata",32,"写入值","Write value"),signal("pstrb",4,"字节选通","Byte enables")]},
      {label:L("返回与应答","Response"),fields:[
        signal("pready",1,"本槽就绪","Slot ready","←"),signal("prdata",32,"本槽读数据","Slot read data","←"),
        signal("pslverr",1,"本槽错误","Slot error","←")]}
    ]};
}

export function wireBundle(id,L,{CORE_AXI_DW,SDRAM_DQ}){
  const [a,b]=id.split("-");
  if(a==="xbar"||b==="xbar"||b==="down")return axiBundle(id,L,CORE_AXI_DW);
  if(a==="bridge")return apbBundle(b,L);
  const groups=[];
  function group(zh,en,source,...rows){
    groups.push({label:L(zh,en),fields:rows.map(([dir,name,bits,cn,english,key=source+"."+name])=>
      ({dir,name,bits,desc:L(cn,english),read:s=>s[key]}))});
  }
  const bundle=(title,zh,en)=>({title,about:L(zh,en),groups});
  const high=L("高电平有效","Active high");
  if(b==="plic"){
    const irq=nodes[a].irq,name=({norctl:"nor",dmactl:"dma"}[a]??a)+"_irq";
    group("外设中断","Peripheral interrupt","plic",["→",name,1,"送至 PLIC","To PLIC"]);
    return {title:"IRQ"+irq+" · u_plic.src["+irq+"] · "+high,about:irqSources[a].map(pair=>L(...pair)).join(" "),groups};
  }
  switch(id){
    case "clint-core":
      group("计时器中断","Timer interrupt","core",
        ["→","irq_timer",1,"计时器到期","Timer expired"]);
      group("软件中断","Software interrupt","core",["→","irq_software",1,"软件置位","Software request"]);
      return bundle("CLINT · "+high,"mtime ≥ mtimecmp 时触发计时器中断。将比较值推迟可撤销。写 msip=0 清软件中断。",
        "The timer asserts when mtime ≥ mtimecmp. Advance the deadline to clear it. Write msip=0 to clear the software interrupt.");
    case "plic-core":
      group("外部中断","External interrupt","core",["→","irq_external",1,"优先级超过阈值","Above threshold"]);
      return bundle("PLIC · "+high,"已使能的挂起源超过阈值时置位。读 claim 领取，清外设源后写 complete。",
        "An enabled pending source above threshold asserts IRQ. Read claim, clear the peripheral source and write complete.");
    case "tcm-core":
      group("共享端口请求","Shared port request","tcm",
        ["→","ext_valid",1,"外部请求","External request"],["→","ext_write",1,"写入为 1","High for write"],
        ["→","ext_addr",32,"字节地址","Byte address"],["→","ext_wdata",32,"写数据","Write data"],
        ["→","ext_wmask",4,"字节选通","Byte enables"]);
      group("授权与读回","Grant and readback","tcm",["←","ext_grant",1,"请求已接收","Request accepted"],
        ["←","ext_fault",1,"地址越界","Address fault"],["←","ext_rdata",32,"次拍读回","Next-cycle data"]);
      for(const bank of ["itcm","dtcm"]){
        const label=bank.toUpperCase(),base=bank==="itcm"?"8000":"8010";
        group(label+" · 核内旁路",label+" · Core bypass","tcm",
          ["→","ext_"+bank,1,"命中 "+label,label+" hit"],["→","ext_"+bank+"_go",1,"获准访问","Access granted"],
          ["→","ext_"+bank[0]+"off",32,"相对 0x"+base+"_0000","Offset from 0x"+base+"_0000"]);
      }
      group("读回选择 · 核内","Read mux · Core","tcm",["←","ext_rsel",1,"1 选 DTCM","1 selects DTCM"]);
      group("辅助观测 · 核内外访请求","Core probes · External requests","tcm",
        ["←","iext_valid",1,"取指总线外访","I-bus request"],["←","dext_valid",1,"数据总线外访","D-bus request"]);
      return bundle("TCM Bypass","S6 共用一个外部端口。ext_*_go 指示获准的存储体，核内 I/D 外访独立采样。",
        "S6 shares one external port. ext_*_go identifies the granted bank. Core I/D requests are independent probes.");
    case "reset-core":
      group("复位输入","Reset input","reset",["→","rst_core",1,"高有效","Active high"]);
      return bundle("Reset · u_top.rst","rst 与 core_reset_req 取或，任一置位即复位内核。","Either rst or core_reset_req resets the core.");
    case "reset-tcm":
      group("复位输入","Reset input","reset",["→","rst",1,"高有效","Active high"]);
      return bundle("Reset · u_tcm_slave.rst","TCM 从端随系统复位，独立于内核软复位。","System reset clears the TCM slave independently of core soft reset.");
    case "sys-core":
      group("复位与启动","Reset and boot","reset",
        ["→","core_reset_req",1,"请求内核复位","Request core reset","sys.core_rst"],
        ["→","reset_vector",32,"复位入口","Reset PC"]);
      group("停机状态","Halt status","core",["←","halted",1,"接 core_halted","To core_halted","core.halted"]);
      return bundle("SYSCTRL · u_sysctrl","SYSCTRL 设置启动地址和软复位，并从 halted 读取停机状态。",
        "SYSCTRL sets the reset vector and soft reset, and reads back halted.");
    case "norctl-nor":
      group("命令与状态","Command and status","nor",
        ["→","lock",1,"命令锁","Command lock"],["→","cmd_addr",32,"命令地址","Command address"],
        ["→","cmd_len",32,"命令长度","Command length"],["→","start",1,"启动命令","Start command"],
        ["←","state",2,"串行状态","Serial state"],["←","owner_xip",1,"XIP 占用","XIP owner"],
        ["←","done",1,"完成","Complete"],["←","error",1,"错误","Error"]);
      return bundle("u_nor · "+L("实例内部","Internal state"),"APB 控制口与 AXI XIP 共用串行引擎。箭头表示内部控制和状态反馈，顶层无独立线束。",
        "APB control and AXI XIP share a serial engine. Arrows show internal control and feedback within one instance.");
    case "dmactl-dma":
      group("传输与状态","Transfer and status","dma",
        ["→","src_r",32,"源地址","Source address"],["→","dst_r",32,"目的地址","Destination address"],
        ["→","len_r",32,"字节数","Byte count"],["→","start",1,"启动传输","Start transfer"],
        ["←","state",3,"引擎状态","Engine state"],["←","busy_r",1,"忙","Busy"],
        ["←","done_r",1,"完成","Complete"],["←","err_r",1,"错误","Error"]);
      return bundle("u_dma · "+L("实例内部","Internal state"),"APB 寄存器驱动 AXI 主口。箭头表示内部控制和状态反馈，顶层无独立线束。",
        "APB registers drive the AXI master. Arrows show internal control and feedback within one instance.");
  }
  const pins=(zh,en)=>bundle("Chip I/O · "+nodes[a].title,zh,en);
  switch(a){
    case "clock":
      group("时钟","Clock","straps",["→","clk",1,"系统时钟","System clock"]);
      group("复位","Reset","straps",["→","rst_n",1,"低有效","Active low"]);
      return pins("rst_n 异步拉低复位，释放经两级触发器同步。","Reset asserts asynchronously on rst_n low and releases through two flip-flops.");
    case "straps":
      group("启动配置","Boot configuration","straps",["→","boot_vector",32,"初始入口","Initial PC"]);
      return pins("系统复位期间 SYSCTRL 将 boot_vector 装入 rvec。","SYSCTRL loads boot_vector into rvec during system reset.");
    case "serial":
      group("串行发送","Transmit","uart",["←","uart_txd",1,"发送","Transmit"]);
      group("串行接收","Receive","uart",["→","uart_rxd",1,"接收","Receive"]);
      return pins("UART16550 从 RXD 采样，在 TXD 上逐位发送。","The UART samples RXD and shifts output bits onto TXD.");
    case "pads":
      group("板级输出","Board outputs","gpio",
        ["←","gpio_out",16,"LED 输出","LED outputs"],["←","seg_out",32,"数码管输出","Display outputs"]);
      group("数字输入","Digital inputs","gpio",["→","gpio_in",16,"数字输入","Digital inputs"]);
      return pins("GPIO 采样外部输入，分别驱动 LED 与数码管。","GPIO samples the inputs and drives LEDs and the segment display.");
    case "flash":
      group("串行控制","Serial control","nor",["←","nor_cs_n",1,"低有效片选","Active-low select"],["←","nor_sck",1,"串行时钟","Serial clock"]);
      group("三态数据","Tri-state data","nor",["→","nor_io_in",4,"引脚采样","Pin input"],["←","nor_io_out",4,"驱动数据","Output data"],["←","nor_io_oe",4,"逐位使能","Per-bit enable"]);
      return pins("专用 NOR 端口按位控制驱动方向，未使能时释放引脚。","Each NOR data pin is driven only when its enable bit is high.");
    case "sd":
      group("时钟与片选","Clock and select","spi",["←","spi_sck",1,"串行时钟","Serial clock"],["←","spi_ss_n",8,"低有效片选","Active-low selects"]);
      group("主机发送","Master output","spi",["←","spi_mosi",1,"主机发送","Master output"]);
      group("主机接收","Master input","spi",["→","spi_miso",1,"主机接收","Master input"]);
      return pins("SPI 主机输出时钟和片选，按位交换数据。","The SPI master drives clock and chip selects and exchanges data one bit at a time.");
    case "twi":
      for(const line of ["scl","sda"])group(line==="scl"?"SCL · 时钟":"SDA · 数据",line==="scl"?"SCL · Clock":"SDA · Data","i2c",
        ["→","i2c_"+line+"_in",1,"总线电平","Line level"],["←","i2c_"+line+"_oe",1,"拉低使能","Pull low"]);
      return pins("SCL 和 SDA 均为开漏。oe=1 拉低，oe=0 释放，由上拉电阻拉高。",
        "Both lines are open drain. An enable of 1 pulls the line low. With 0 the driver releases it to the pull-up.");
    case "dramio":
      group("命令与地址","Command and address","sdram",
        ["←","sdram_cke",1,"时钟使能","Clock enable"],["←","sdram_cs_n",1,"片选","Chip select"],
        ["←","sdram_ras_n",1,"行选通","Row strobe"],["←","sdram_cas_n",1,"列选通","Column strobe"],
        ["←","sdram_we_n",1,"写使能","Write enable"],["←","sdram_ba",2,"存储体","Bank"],["←","sdram_addr",13,"行列地址","Row / column"]);
      group("三态数据","Tri-state data","sdram",["←","sdram_dqm",SDRAM_DQ/8,"字节掩码","Byte masks"],
        ["→","sdram_dq_in",SDRAM_DQ,"数据输入","Data input"],["←","sdram_dq_out",SDRAM_DQ,"数据输出","Data output"],
        ["←","sdram_dq_oe",1,"总线驱动","Drive enable"]);
      group("时序配置","Timing inputs","sdram",["→","sdram_rd_lat_sel",2,"读延迟选择","Read latency"],["→","sdram_wr_lag",1,"写延迟","Write lag"]);
      return pins("控制器复用行列地址，写入时驱动 DQ，读取时释放。","The controller multiplexes row and column addresses and drives DQ during writes.");
  }
}

// Each lane owns a disclosure. The remaining groups are auxiliary probes.
// Direction follows the physical endpoints, including pins drawn board first.
const laneKeys={
  "tcm-core":["REQ","RSP"],"clint-core":["MTIP","MSIP"],"sys-core":["RST/VEC","HALTED"],
  "clock-reset":["clk","rst_n"],"serial-uart":["TXD","RXD"],"sd-spi":["SCK/CS","MOSI","MISO"],
  "twi-i2c":["SCL","SDA"],"flash-norctl":["CS/SCK","IO[3:0]"],
  "pads-gpio":["OUT/SEG","IN"],"dramio-sdram":["CMD/ADDR","DQ16"]
};
function bundleLanes(link,groups){
  const keys=link.startsWith("bridge-")?["CTRL","WDATA","RESP"]:laneKeys[link];
  return groups.flatMap(({key,fields},i)=>{
    const name=key??keys?.[i];
    if(!name)return [];
    const dir=fields[0].dir;
    const both=!key&&fields.some(f=>f.dir!==dir);
    return [{name,dir:both?"⇄":dir,data:["W","R","WDATA","RESP","DQ16","IO[3:0]"].includes(name)}];
  });
}

// Keep the disclosure elements mounted while seeking. A manual choice takes
// precedence over automatic expansion, including on a language/theme redraw.
export function mountWire(content,state,L,parameters,replay,detail=""){
  const {link,wireFolds}=state,[a,b]=link.split("-");
  const {title,about,groups,slave}=wireBundle(link,L,parameters);
  const lanes=state.wireLanes=bundleLanes(link,groups);
  const toggle=lanes.length?`<button id="wireToggle" aria-pressed="${state.corridor}">${state.corridor?
    L("收起通道","Collapse lanes"):L("展开通道","Expand lanes")}</button>`:"";
  const arrow=groups.some(g=>g.fields.some(f=>f.dir==="←"))?"⇄":"→";
  if(state.endpoint){
    content.innerHTML=`<div class="wire-context">
      <span>${L("已展开：","Expanded: ")}${wireEndpoint(a,L)} ${arrow} ${wireEndpoint(b,L)}</span>
      <button id="wireReturn">${L("查看连线","Wire")}</button>
      <button id="wireToggle">${L("收起通道","Collapse")}</button>
    </div><div class="wire-detail">${detail}</div>`;
    // Keep sampling the same lanes without mounting a hidden signal table.
    const body=content.querySelector(".wire-detail");
    return (s,prev,html)=>{
      groups.forEach(({key,fields,master},i)=>{
        if(!key)return;
        const m=master(s);
        sampleAxi(i,fields,fields.map(f=>f.read(s,m)));
      });
      body.innerHTML=html;
    };
  }
  function sampleAxi(i,fields,values){
    const lane=lanes[i];
    lane.status=values[0]!==1?"idle":values[1]===1?"fire":"wait";
    const data=fields.findIndex(f=>f.name.endsWith("data"));
    lane.value=values[data]?.toString(16);
  }
  const endpoint=id=>`<button data-node="${id}">${wireEndpoint(id,L)} ↗</button>`;
  const signal=({name,dir,bits,desc})=>`<div class="wire-row" data-signal="${name}">
    <i>${dir}</i><code>${name}${bits>1?"["+(bits-1)+":0]":""}</code><span>${desc}</span>${replay?"<b></b>":""}</div>`;
  const group=({key,label,fields},i)=>{
    const name=key??(state.corridor?lanes[i]?.name:null);
    return `<details data-group="${name??i}"${name&&name===state.lane?' class="lane-selected"':""}>
    <summary>${name&&!label.startsWith(name)?name+" · ":""}${label} <small>${fields.length}</small><strong></strong></summary>
    ${replay&&slave?'<div class="wire-route"></div>':""}${fields.map(signal).join("")}</details>`;
  };
  const note=slave?L("从端值按各通道的仲裁与返回源从主侧还原。","Slave values follow the routed master for each channel. "):
    a==="bridge"?L("PREADY 逐槽取位，读数据和错误仅显示选中槽。","PREADY is per slot. Read data and errors require selection. "):"";
  content.innerHTML=`<article class="wire-panel" data-wire="${link}">
    <div class="wire-caption">${L("RTL 信号束","RTL signals")}${replay?"<b id=srSampleCycle></b>":""}${toggle}</div>
    <h2>${wireEndpoint(a,L)} ${arrow} ${wireEndpoint(b,L)}</h2><strong class="wire-protocol">${title}</strong>
    <div class="connections">${endpoint(a)}${endpoint(b)}</div><p>${about}</p>
    ${groups.map(group).join("")}
    <footer>${L("无位宽范围表示 1 位。","A single bit has no range. ")}${replay?note+L("Δ 较上一拍变化，— 无采样或未路由。","Δ changed since the prior cycle. — unavailable or unrouted."):""}</footer></article>`;
  const sections=content.querySelectorAll("details");
  const updates=groups.map(({fields,key,master},i)=>{
    const el=sections[i],badge=el.querySelector("summary strong");
    el.querySelector("summary").addEventListener("click",()=>wireFolds.set(i,!el.open));
    const cells=el.querySelectorAll(".wire-row b"),route=el.querySelector(".wire-route");
    if(!replay)el.open=wireFolds.get(i)??(!key||key==="AW"||key==="W");
    return (s,prev)=>{
      const m=master?.(s),before=prev&&master?.(prev);
      const values=fields.map(f=>f.read(s,m));
      if(key){
        const active=values[0]===1;
        if(state.corridor)sampleAxi(i,fields,values);
        badge.textContent=active?(slave?"M"+m+" · ":"")+(values[1]===1?L("握手","Transfer"):values[1]===0?L("等待","Wait"):"VALID"):"";
        el.classList.toggle("wire-active",active);
        if(route){
          const selector={AW:"w_t",W:"wr_t",B:"wr_t",AR:"s"+m+"_art",R:"r_sel"+m}[key];
          const target=s["xbar."+selector];
          route.textContent=m==null?L("本拍未路由","No routed transfer"):
            "xbar."+selector+" = "+(target??"—")+" · "+(key==="R"||key==="B"?"→ M":"← M")+m;
        }
      }
      el.open=wireFolds.get(i)??(!key||values[0]===1);
      fields.forEach(({bits,read},j)=>{
        const value=values[j],old=prev&&read(prev,before),cell=cells[j];
        const delta=value!=null&&old!=null&&before===m&&old!==value;
        // Wide DATA samples are already hexadecimal strings, including digit-only words.
        const text=value==null?"—":bits===1?String(value):"0x"+value.toString(16);
        cell.textContent=(delta?"Δ ":"")+text;
        cell.classList.toggle("wire-delta",delta);
        cell.classList.toggle("wire-wide",text.length>12);
      });
    };
  });
  return (s,prev)=>updates.forEach(update=>update(s,prev));
}
