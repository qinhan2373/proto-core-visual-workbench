import {nodes,links,windows,slots,aliases,ipNodes,ruleNodes,pathNodes,route} from "./soc-map.js?v=soc-b1";
import {lessons,registers,boot} from "./soc-lessons.js?v=soc-b1";

export const num=value=>value.toLocaleString("en-US",{maximumFractionDigits:0});
const fixed=x=>x==null?"—":x.toFixed(3);
const escape=s=>String(s).replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;");
const slack=x=>`<b class="${x==null?"":x<0?"fail":"pass"}">${fixed(x)}</b>`;
const addr=(id)=>"0x"+nodes[id].base;
const row=(label,value)=>`<div class="kv"><span>${label}</span><strong>${value}</strong></div>`;
const section=(title,body)=>`<section><h3>${title}</h3>${body}</section>`;
const details=(title,body)=>`<details><summary>${title}</summary>${body}</details>`;
const tile=(label,value)=>`<div><small>${label}</small><strong>${value}</strong></div>`;
const option=(key,label,current)=>`<option value="${key}" ${key===current?"selected":""}>${label}</option>`;
const metricFns={area:s=>s.stats.area_um2.total,ff:s=>s.stats.ff,fmax:s=>s.scenarios["40-ss"].setup.all.equivalent_mhz};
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
    return n+"["+(hi-lo+1===b.length?hi+":"+lo:b.join(","))+"]";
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
    const name=!pin.includes("/")?"@port":ip??Object.values(nodes).find(n=>pin.startsWith(n.instance+"/"))?.title??"@top";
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
    ${keys.some(k=>k.v<0)?`<small>${L("条形图按正增量归一，负增量单列。","Bar normalized to positive increments. Negative increments listed separately.")}</small>`:""}</div>`;
}

export function panel(state,timing,rules,L) {
  const {mode,view,node,ip,query,check,mhz,corner,sort,rule,step}=state;
  const designs=timing.designs,top=designs.protosoc,sc=mhz+"-"+corner,scenario=top.scenarios[sc];
  const tabs=[],select=(id,label)=>tabs.push([id,label]);
  let ids=[],edges=[],content="",band="",metric=()=>"";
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
  const routeText=()=>`<div class="chain">${ids.map(i=>nodes[i].title).join(" → ")}</div>`;
  const heading=(title,extra="")=>`<div class="drawer-heading"><h2>${title}</h2>${extra}</div>`;
  const config=`<label>${L("频率","Clock")}<select aria-label="MHz" data-field="mhz">${["40","100"].map(x=>option(x,x+" MHz",mhz)).join("")}</select></label>
    <label>PVT<select aria-label="PVT" data-field="corner">${["ss","tt","ff"].map(x=>option(x,x.toUpperCase(),corner)).join("")}</select></label>`;
  const summary=top.stats,macros=Object.values(summary.macros);
  const counts=`${num(summary.standard_cells)} cells · ${num(summary.ff)} FF · ${macros.length} SRAM`;
  const flow=id=>id==="tcm"?["dma","xbar","tcm","core"]:nodes[id].group==="island"?
    ["core","xbar","bridge",id,...(aliases[id]?[aliases[id]]:[])]:["core","xbar",id];
  const jump=(id,label)=>`<button class="cta" data-ip="${id}">${label} →</button>`;
  const mapRow=(id,label,side,target=node)=>`<button data-pick="${id}" class="list-row" aria-pressed="${target===id}"><span>${label}</span><code>${side}</code></button>`;
  const decode=id=>{
    const {base,mask,port}=nodes[id];
    const val=s=>Number("0x"+s.replace("_",""));
    const end=(val(base)+0xffffffff-val(mask)).toString(16).padStart(8,"0").replace(/(.{4})/,"$1_");
    return `<div class="decode">${row(port,addr(id)+" – 0x"+end)}${row("MASK","0x"+mask)}
      <code>(addr &amp; MASK) == BASE</code></div>`;
  };
  function modulePanel(id) {
    const n=nodes[id],origin=aliases[id]??id,key=nodes[origin].ip,regId=origin==="nor"?"norctl":origin;
    const [bus,zh,en]=lessons[id],address=id==="dma"?"dmactl":id;
    let result=heading(n.title,rtl(id))+`<div class="overline">${bus}${n.irq?" · IRQ "+n.irq:""}</div><p>${L(zh,en)}</p>`;
    if(["dma","nor","dmactl","norctl"].includes(id)){
      const pair=aliases[id]??id+"ctl";
      result+=`<button class="cta" data-node="${pair}">${L("同一实例的另一接口","Other interface of")} · ${n.instance} → ${nodes[pair].title}</button>`;
    }
    if(nodes[address].base) result+=decode(address);
    if(id==="tcm") result+=row("ITCM / DTCM","0x8000_0000 / 0x8010_0000");
    if(registers[regId]) {
      result+=section("MMIO · "+(regId==="norctl"?addr("norctl"):addr(address)),
        `<table class="regs"><thead><tr><th>+Hex</th><th>${L("寄存器","Register")}</th><th>${L("关键位","Fields")}</th></tr></thead><tbody>${registers[regId].map(arr=>"<tr>"+arr.map(v=>"<td>"+v+"</td>").join("")+"</tr>").join("")}</tbody></table>`);
    }
    if(key) {
      const design=designs[key],s=design.stats;
      result+=section(L("独立综合","Standalone synthesis")+" · "+key,
        `<div class="tiles">${tile("Cells",num(s.standard_cells))}${tile("FF",num(s.ff))}
        ${tile(L("面积","Area")+" · µm²",num(s.area_um2.total))}${tile("SS Fmax",metricFns.fmax(design).toFixed(1)+" MHz")}</div>`+
        jump(key,L("查看独立时序路径","Inspect IP timing")));
    } else if(n.group==="pins"){
      result+=rules.rules.filter(r=>ruleNodes[r.id].includes(id)&&r.id!=="electrical").map(r=>
        `<button class="cta" data-rule="${r.id}">SDC · ${r.id} →</button>`).join("");
    } else {
      const inst=summary.by_instance[n.instance];
      result+=section(L("顶层实例","Top instance")+" · "+n.instance,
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
  function architecture() {
    select("modules",L("模块","Module"));select("map",L("地址空间","Address map"));
    select("irq",L("中断链路","IRQs"));select("boot",L("启动流程","Boot"));
    band=`<strong>Proto-SoC</strong><b>Single-Issue · AXI4 32-bit</b><span>2 ${L("主设备","masters")} · 8 ${L("从端口","slaves")} · 7 APB · 6 IRQ</span>
      <span class="tail">${source("soc/docs/address-map.md",null,"Address map v3")} · ${timing.revisions.soc.slice(0,7)}</span>`;
    if(view==="modules"){
      if(state.selected) {
        edges=links.filter(e=>[e.a,e.b].includes(node)||(node==="nor"&&e.a==="flash"));
        ids=[...new Set([node,...edges.flatMap(e=>[e.a,e.b])])];
      }
      return modulePanel(node);
    }
    if(view==="map") {
      focus(flow(node));
      const target=state.slot;
      const ranges={itcm:"0x8000_0000 – 0x800f_ffff",dtcm:"0x8010_0000 – 0x801f_ffff"};
      return heading(L("地址空间地图","Address map"))+routeText()+decode(node)+
        (target?row(target.toUpperCase(),ranges[target]):"")+
        `<p>${L(lessons[node][1],lessons[node][2])}</p>`+
        section("AXI4 · BASE",windows.map(([id])=>mapRow(id,nodes[id].port+"  "+nodes[id].title,addr(id))).join(""))+
        section("TCM · 2 × 1 MiB",mapRow("itcm","ITCM · 64 B","0x8000_0000",state.slot)+mapRow("dtcm","DTCM · 64 B","0x8010_0000",state.slot))+
        section("APB4 · 16 × 4 KiB",slots.map(([id])=>mapRow(id,nodes[id].title,addr(id))).join("")+
        `<p>0x1000_5000 – 0x1000_dfff · ${L("保留","Reserved")}</p>`);
    }
    if(view==="irq") {
      focus(node==="clint"||node==="plic"?[node,"core"]:[node,"plic","core"],"irq");
      return heading(L("中断链路","Interrupt tree"))+routeText()+`<p>${L(lessons[node][1],lessons[node][2])}</p>`+
        section("CLINT",mapRow("clint",L("定时器与软件中断","Timer & software"),"MTIP / MSIP"))+
        section("PLIC · MEIP",irqIds.map(id=>mapRow(id,nodes[id].title,"IRQ "+nodes[id].irq)).join("")+
          `<p>${L("IRQ 7、8 未接入。屏蔽或低于阈值的请求不会送入 CPU。","IRQ 7 and 8 are unused. Masked requests and priorities at or below threshold do not reach the CPU.")}</p>`)+
        `<button class="cta" data-node="${node==="clint"?"clint":"plic"}">${L("查看中断寄存器","Inspect interrupt registers")} →</button>`;
    }
    const target=boot[step][0];
    focus(step===2?["nor","xbar","dma","xbar","sdram"]:flow(target));
    if(step===2){ids.push("sram","core");edges.push(...route(flow("sram")));}
    if(step===1){ids.push("flash","norctl","sram");edges.push(...route(["flash","nor"]),...route(["norctl","nor"]),...route(["xbar","sram"]));}
    return heading(L("默认启动流程","Default boot sequence"),source("soc/docs/nor-boot.md",null,"Boot"))+
      `<p>${L("这里展示默认固件流程。本次综合的 Boot ROM 为 64 B 停放接口，未载入启动镜像。","This is the normal firmware sequence. The STA build parks a 64 B Boot ROM interface with no boot image.")}</p>`+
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
  function timingPanel() {
    select("top",L("全芯片顶层","SoC top"));select("compare",L("16 个独立 IP","16 IPs"));
    if(view==="ip")select("ip",L("独立路径","IP path"));
    const key=view==="ip"?ip:"protosoc",design=designs[key],scene=design.scenarios[sc],checks=scene[check];
    band=`<strong>STA</strong><b>${L("综合后","Post-synthesis")} · ${mhz} MHz · ${corner.toUpperCase()} · ${check==="setup"?"Setup":"Hold"}</b>
      <span class="center">protosoc · OpenSTA ${timing.tools.sta}</span><span class="tail">${counts}</span>`;
    const controls=`<div class="filters">${config}<label>${L("检查","Check")}<select aria-label="Check" data-field="check">${option("setup","Setup",check)}${option("hold","Hold",check)}</select></label></div>`;
    if(view==="compare") {
      const metrics={area:L("面积","Area")+" µm²",ff:"FF",fmax:"SS MHz"};
      const records=Object.entries(ipNodes).sort(([a],[b])=>metricFns[sort](designs[b])-metricFns[sort](designs[a]));
      metric=n=>n.ip?num(metricFns[sort](designs[n.ip]))+" "+{area:"µm²",ff:"FF",fmax:"MHz"}[sort]:"";
      const ff=summary.by_instance.u_nor.sequential;
      return heading(L("独立 IP 对比","Standalone IPs"))+controls+
        `<p class="callout">axi_nor · ${num(ff)} FF · ${L("占顶层 FF 的","share of top FFs")} <b>${(100*ff/summary.ff).toFixed(1)}%</b></p>
        <p>${L("点列头排序，点行查看路径。频率取 SS 建立检查，裕量随上方条件切换。","Select a column to sort or an IP to inspect. Fmax uses SS setup. Slack follows the selected check.")}</p>
        <table class="ip-list"><thead><tr><th>IP</th>${Object.entries(metrics).map(([k,v])=>`<th><button data-sort="${k}">${v}${sort===k?" ↓":""}</button></th>`).join("")}<th>Slack ns</th></tr></thead>
        <tbody>${records.map(([name])=>{
          const item=designs[name],path=item.scenarios[sc][check].all;
          return `<tr data-ip="${name}" title="${check} · ${fixed(path.slack_ns)} ns"><td><button data-ip="${name}">${name}</button></td><td>${num(metricFns.area(item))}</td><td>${num(item.stats.ff)}</td><td>${metricFns.fmax(item).toFixed(1)}</td><td>${slack(path.slack_ns)}</td></tr>`;
        }).join("")}</tbody></table><p>${L("独立综合结果不可相加。宽核适配器未计入 32 位顶层。","Independent builds are not additive. The 32-bit top excludes the downsizer.")}</p>`;
    }
    const path=checks[query],stats=design.stats;
    if(view==="ip") ids=[ipNodes[ip]];
    else focus(pathNodes(path,rules.port_classes));
    const endpoint=(pin,label)=>{
      const ref=design.rtl[pin];
      return `<article class="endpoint"><div><b>${label}</b>${ref?source(ref.file,ref.line):""}</div>
        <code>${escape(pin)}</code>${ref?`<pre class="rtl-line"><span>${ref.line}</span><mark>${escape(ref.excerpt)}</mark></pre>`:""}</article>`;
    };
    const mask=`<select data-field="query" aria-label="STA path">${Object.keys(checks).map(q=>option(q,queryName(q,scene),query)).join("")}</select>`;
    const worst=scene.hold.all.slack_ns;
    const ends=[path.start,path.end].map(pin=>design.rtl[pin]?.signal||pin.split("/").slice(-2).join("/"));
    const info=(title,value,note,cls="")=>`<div class="sta-metric"><span>${title}</span><strong class="${cls}">${value}</strong><small>${note}</small></div>`;
    return `<div class="path-kicker">${key} · ${check.toUpperCase()} · ${corner.toUpperCase()}</div>`+
      heading(ends.map(escape).join(" → "),view==="ip"?rtl(ipNodes[ip]):source("soc/rtl/protosoc.v",null,"RTL"))+
      routeText()+`<div class="mc-decision-kpis">
        ${info(L("目标时钟","Target clock"),scene.period_ns+" ns",mhz+" MHz")}
        ${info(check==="setup"?L("到达时间 / 等效 Fmax","Arrival / Path eq. Fmax"):L("到达时间","Arrival"),fixed(path.arrival_ns)+" ns",
          check==="setup"?"≈ "+path.equivalent_mhz.toFixed(2)+" MHz":L("保持检查","Hold check"))}
        ${info("Slack",fixed(path.slack_ns)+" ns",L("要求 ","Req. ")+fixed(path.required_ns),path.slack_ns<0?"bad":"good")}</div>`+
      delayChart(delayParts(path,view==="ip"?ip:null,state.delays),L)+controls+
      `<label class="query-select">${L("报告路径","Report path")}${mask}</label>`+
      row(L("全局最差保持裕量","Global hold slack"),slack(worst)+" ns")+
      section(L("路径与源码","Path & RTL")+" · "+num(path.endpoints)+" "+L("端点","endpoints"),
        endpoint(path.start,L("起点","Launch"))+endpoint(path.end,L("终点","Capture")))+
      details(L("全部引脚","All pins")+" · "+path.pins.length,path.pins.map(p=>`<code>${escape(p)}</code>`).join(""))+
      section(L("综合规模","Synthesis"),row("Cells / FF",num(stats.standard_cells)+" / "+num(stats.ff))+
        row(L("总面积","Total area"),num(stats.area_um2.total)+" µm²")+row(L("最大扇出","Max fanout"),stats.max_fanout))+
      (view==="top"?`<p>${L("Boot ROM 仅保留 64 B 接口，未装入固件。5 颗 SRAM 含 2 组缓存 Tag / Data 及主存。","Boot ROM is a 64 B interface without firmware. Five SRAMs cover two cache tag/data pairs and main memory.")}</p>`+fingerprints():"")+
      details(L("报告指纹","Report fingerprints"),`<code>Netlist · SHA-256<br>${design.netlist_sha256}</code><code>OpenSTA · SHA-256<br>${path.report_sha256}</code>`);
  }
  function sdcPanel() {
    const current=rules.rules.find(r=>r.id===rule),setup=scenario.setup;
    const n=Object.keys(rules.port_classes).length;
    band=`<strong>SDC</strong><b>${n} / ${rules.port_bits} · ${100*n/rules.port_bits}% ${L("端口已归类","classified")}</b>
      <span>${scenario.audit.unexpected.length} ${L("意外未约束端点","unexpected unconstrained endpoints")}</span>
      <span class="tail">rst ${num(setup.rst.endpoints)} / rst_core ${num(setup.rst_core.endpoints)} ${L("受检端点","endpoints")}</span>`;
    const controls=`<div class="filters sdc-filters">${config}</div>`;
    select("rules",L("约束透视","Rule detail"));select("index",L("全部 15 组","All 15 groups"));
    const label=id=>ruleNames[id]?L(...ruleNames[id]):id.toUpperCase().replace("_IN",L(" 输入"," input")).replace("_OUT",L(" 输出"," output"));
    const byId=id=>rules.rules.find(r=>r.id===id);
    if(view==="index")return heading(L("约束审计","Constraint audit"))+controls+
      `<p>${mhz} MHz · ${corner.toUpperCase()} · Setup / Hold (ns)</p>`+groups.map(([zh,en,keys])=>section(L(zh,en),keys.map(id=>{
        const check=byId(id).checks[sc];
        return `<button class="list-row" data-rule="${id}">${label(id)}<code>${slack(check.setup.slack_ns)} / ${slack(check.hold.slack_ns)}</code></button>`;
      }).join(""))).join("");
    ids=ruleNodes[rule];
    // System-level constraints cover clocks or loads, not functional data transfers.
    edges=links.filter(e=>ids.includes(e.a)&&ids.includes(e.b)&&
      (e.kind==="pin" || (rule.startsWith("nor_")&&e.a==="norctl") || (rule==="reset"&&e.a==="reset") || (rule==="straps"&&e.a==="sys")));
    const actual=current.checks[sc],idx=groups.flatMap(g=>g[2]),pos=idx.indexOf(rule);
    const explain=rule.startsWith("spi_")?`<p class="callout">${L("SS · 100 MHz 下，MISO 返回晚于建立期限","SS · 100 MHz. MISO misses setup by")}
      ${fixed(-scenarioAt100("spi_in","setup"))} ns${L("。输出保持裕量为",". Output hold slack is")} ${fixed(scenarioAt100("spi_out","hold"))} ns${L("，降到 40 MHz 仍有保持违例。"," and still fails at 40 MHz.")}</p>`:"";
    function scenarioAt100(id,type){return byId(id).checks["100-ss"][type].slack_ns;}
    return controls+`<div class="rule-nav"><button data-rule="${idx[pos-1]??""}" ${pos===0?"disabled":""}>‹</button><select data-field="rule" aria-label="SDC">
      ${groups.map(([zh,en,keys])=>`<optgroup label="${L(zh,en)}">${keys.map(k=>option(k,label(k),rule)).join("")}</optgroup>`).join("")}</select>
      <button data-rule="${idx[pos+1]??""}" ${pos===idx.length-1?"disabled":""}>›</button></div>`+
      heading(rule,`<button data-raw>${L("完整 SDC","Full SDC")} ↗</button>`)+
      `<p>${L(current.zh,current.en)}</p><pre>${escape(current.sdc)}</pre>`+
      section(L("端口覆盖","Port coverage")+" · "+current.ports.length+" bit",
        `<div class="chips">${busNames(current.ports).map(bus=>`<code>${bus}</code>`).join("")}</div><p>${current.modules.join(" · ")}</p>`)+
      section(L("时序裕量","Slack")+" · "+corner.toUpperCase()+" · ns",
      `<table><thead><tr><th>MHz</th><th>Setup</th><th>Hold</th></tr></thead><tbody>${["40","100"].map(f=>{
        const stats=current.checks[f+"-"+corner];
        return `<tr class="${mhz===f?"chosen":""}"><td>${f}</td><td>${slack(stats.setup.slack_ns)}</td><td>${slack(stats.hold.slack_ns)}</td></tr>`;
      }).join("")}</tbody></table>`+row(L("受检端点","Endpoints")+" · Setup / Hold",num(actual.setup.endpoints)+" / "+num(actual.hold.endpoints)))+
      explain+(current.query?`<button class="cta" data-query="${current.query}">${L("查看对应 STA 路径","See STA path")} →</button>`:
        `<p>${L("该组显式豁免，横线表示没有同步裕量。","This is an explicit exception. A dash means no synchronous slack.")}</p>`)+
      (/^(nor|spi)_/.test(rule)?`<p>${L("板级走线按 0–0.5 ns 预算，未作板上实测。","The 0–0.5 ns board allowance is an estimate, not a board measurement.")}</p>`:"");
  }
  content=mode==="arch"?architecture():mode==="sta"?timingPanel():sdcPanel();
  return {ids,edges,tabs,band,content,metric};
}
