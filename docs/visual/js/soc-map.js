// Logical drawing for address map v3. Coordinates are drawing units, not floorplan µm.
export const regions = [
  ["axi",8,6,1230,479,"高速 AXI4","High-speed AXI4"],
  ["apb",8,500,1100,181,"APB4 外设岛","APB4 peripheral island"],
  ["pin",8,699,1230,145,"芯片引脚边界","Chip I/O boundary"]
];
export const nodes = {};
function box(id,group,x,y,w,h,title,sub,ip,instance) {
  nodes[id]={id,group,x,y,w,h,title,sub,ip,instance};
}
box("core","master",52,106,230,106,"Proto-Core Top","Single-Issue",null,"u_top");
box("dma","master",52,260,230,74,"DMA Engine","M1 · 8-word burst","apb_dma","u_dma");
box("reset","master",52,378,230,64,"Reset Sync","rst_n → rst_sync","rst_sync","u_rst_sync");
box("xbar","fabric",348,86,164,306,"AXI4 Xbar","2M × 8S · 32-bit","axi_xbar","u_xbar");
box("bridge","fabric",54,551,132,96,"AXI → APB","axi2apb","axi2apb","u_apb");
box("down","fabric",348,413,164,44,"AXI Downsizer","64 / 128 → 32 bits","axi_downsizer");
export const windows = [
  // S index follows BASE/MASK concatenation in rtl/protosoc.v (least significant first).
  ["clint","0200_0000","ffff_0000","CLINT","clint_axi","u_clint"],
  ["plic","0c00_0000","ffc0_0000","PLIC","plic_axi","u_plic"],
  ["sram","0f00_0000","fffe_0000","16 KiB SRAM","axi_ram_sp","g_sram_sp.u_sram"],
  ["bridge","1000_0000","ffff_0000","APB Bridge"],
  ["nor","3000_0000","ff00_0000","NOR Controller","axi_nor","u_nor"],
  ["sdram","a000_0000","fc00_0000","SDRAM Controller","axi_sdram","genblk3.g_sdram_ctrl.u_sdram"],
  ["tcm","8000_0000","ffe0_0000","TCM Slave","tcm_slave","u_tcm_slave"],
  ["rom","2000_0000","ffff_0000","Boot ROM",null,"u_bootrom"]
];
for(const [s,[id,base,mask,title,ip,path]] of windows.entries()) {
  if(s!==3) {
    const external=id==="nor"||id==="sdram";
    const y=[86,162,238,0,107,259,390,314][s];
    box(id,"memory",external?934:622,y,external?262:194,external?88:54,title,"0x"+base,ip,path);
  }
  Object.assign(nodes[id],{base,mask,port:"S"+s});
}
export const slots = [
  ["uart",0,"UART16550","apb_uart16550","u_uart"], ["norctl",1,"NOR Ctrl",null,"u_nor"],
  ["gpio",2,"GPIO","apb_gpio","u_gpio"], ["spi",3,"SPI","apb_spi","u_spi"],
  ["i2c",4,"I2C","apb_i2c","u_i2c"], ["dmactl",14,"DMA Ctrl",null,"u_dma"],
  ["sys",15,"SYSCTRL","apb_sysctrl","u_sysctrl"]
];
for(const [i,[id,num,title,ip,path]] of slots.entries()) {
  const offset=num.toString(16)+"000",irq=i<6?i+1:null;
  box(id,"island",214+i*128,597,114,62,title,"+0x"+offset,ip,path);
  Object.assign(nodes[id],{irq,base:"1000_"+offset,mask:"ffff_f000",port:"APB "+num});
}
const terminals = [
  ["clock","Clock / Reset","clk · rst_n",20,92],["straps","Boot Straps","boot_vector",118,88],
  ["serial","UART","uart_*"],["flash","W25Q128JV","nor_*"],["pads","GPIO / LED","gpio_* · seg"],
  ["sd","microSD SPI","spi_*"],["twi","I2C","i2c_*"],["mem","External RAM","mem_* · off",982],
  ["dramio","SDRAM Pins","sdram_*",1110]
];
for(const [i,[id,title,sub,x,w]] of terminals.entries()) box(id,"pins",x??214+(i-2)*128,750,w??114,78,title,sub);

// A pin group and its controller can share the same short canvas label.
export function wireEndpoint(id,L){
  if(id==="twi")return L("I²C 引脚","I²C pins");
  if(id==="i2c")return L("I²C 控制器","I²C controller");
  if(id==="bridge")return L("AXI–APB 桥","AXI–APB bridge");
  const {title,group}=nodes[id];
  return group==="pins"&&id!=="dramio"?title+L(" 引脚"," pins"):title;
}

export const links=[];
function wire(a,b,kind,points,folded=false) {
  links.push({a,b,kind,points,id:a+"-"+b,folded});
}
wire("core","xbar","axi",[[282,160],[348,160]]);
wire("dma","xbar","axi",[[282,297],[348,297]]);
for(const id of ["clint","plic","sram","rom","nor","sdram"]) {
  const n=nodes[id],y=n.y+n.h/2;
  wire("xbar",id,"axi",[[512,y],[n.x,y]]);
}
wire("xbar","tcm","axi",[[512,365],[584,365],[584,417],[622,417]]);
wire("xbar","bridge","axi",[[512,382],[551,382],[551,473],[217,473],[217,537],[167,537],[167,551]]);
for(const [id] of slots) {
  const x=nodes[id].x+57;
  wire("bridge",id,"apb",[[186,570],[x,570],[x,597]]);
  if(nodes[id].irq)wire(id,"plic","irq",[[x+36,597],[x+36,540],[865,540],[865,189],[816,189]],true);
}
wire("clint","core","irq",[[681,86],[681,67],[250,67],[250,106]]);
wire("plic","core","irq",[[816,181],[835,181],[835,50],[213,50],[213,106]]);
wire("tcm","core","tcm",[[622,409],[606,409],[606,464],[325,464],[325,191],[282,191]],true);
wire("norctl","nor","control",[[363,597],[363,556],[897,556],[897,177],[934,177]],true);
wire("dmactl","dma","control",[[875,597],[875,494],[308,494],[308,318],[282,318]],true);
wire("reset","core","control",[[52,407],[36,407],[36,176],[52,176]],true);
wire("reset","tcm","control",[[282,395],[294,395],[294,481],[598,481],[598,431],[622,431]],true);
wire("sys","core","control",[[1039,659],[1039,673],[26,673],[26,132],[52,132]],true);
wire("clock","reset","pin",[[66,750],[66,736],[14,736],[14,453],[82,453],[82,442]]);
wire("straps","sys","pin",[[190,750],[190,691],[1074,691],[1074,659]],true);
wire("dramio","sdram","pin",[[1167,750],[1167,347]]);
// NOR Ctrl and XIP are two faces of u_nor. Terminate the serial port at the APB face.
for(const [from,to] of [["serial","uart"],["pads","gpio"],["sd","spi"],["twi","i2c"],["flash","norctl"]]) {
  const x=nodes[from].x+57;
  wire(from,to,"pin",[[x,750],[x,659]]);
}

export const aliases={dmactl:"dma",norctl:"nor"};
export const ruleNodes={
  clock:["clock","reset","core","sdram","dramio"],uncertainty:["clock","core","sdram","dramio"],
  electrical:Object.keys(nodes).filter(id=>!["down","clock","straps"].includes(id)),reset:["clock","reset","core"],
  straps:["straps","sys","core","dramio","sdram"],sdram_in:["dramio","sdram"],sdram_out:["sdram","dramio"],
  nor_in:["flash","norctl","nor"],nor_out:["nor","norctl","flash"],spi_in:["sd","spi"],spi_out:["spi","sd"],
  i2c:["twi","i2c"],uart:["serial","uart"],gpio:["pads","gpio","core"],memory_off:["mem"]
};
export const ipNodes=Object.fromEntries(Object.values(nodes).filter(n=>n.ip).map(n=>[n.ip,n.id]));
const owners=new Map(Object.values(nodes).filter(n=>n.instance&&!aliases[n.id]).map(n=>[n.instance,n.id]));
// Keep the pin indices on both sides of each module boundary. A return to
// an earlier instance is another visit, even if the drawing reuses a wire.
export function pathNodes(path,classes,boundaries=[]) {
  const result=[];
  let last;
  for(const [index,pin] of path.pins.entries()) {
    const id=owners.get(pin.split("/")[0]) ?? ruleNodes[classes[pin]]?.find(id=>nodes[id].group==="pins");
    // Top-level combinational gates have no separate symbol.
    if(!id)continue;
    if(result.at(-1)!==id){
      if(result.length)boundaries.push({exit:last,entry:index});
      result.push(id);
    }
    last=index;
  }
  return result;
}
export function route(ids,kind) {
  return ids.slice(1).map((id,i)=>links.find(w=>{
    if(kind&&w.kind!==kind)return false;
    const end=w.a==="flash"?"nor":w.b;
    return (w.a===ids[i]&&end===id)||(w.a===id&&end===ids[i]);
  }));
}

export function timingSegments(ids,edges,boundaries=[]){
  return edges.map((edge,i)=>{
    const from=ids[i],to=ids[i+1];
    if(!edge)throw new Error(`Missing STA projection: ${from} → ${to}`);
    const reverse=edge.a===to;
    const source=reverse?edge.b:edge.a,target=reverse?edge.a:edge.b;
    if((aliases[source]??source)!==from||(aliases[target]??target)!==to)
      throw new Error(`STA edge ${edge.id} does not connect ${from} → ${to}`);
    const visits=edges.filter(e=>e.id===edge.id).length;
    const lane=edges.slice(0,i).filter(e=>e.id===edge.id).length-(visits-1)/2;
    return {order:i+1,from,to,edge,reverse,source,target,lane,...boundaries[i]};
  });
}
