// Logical drawing for address map v3. Coordinates are drawing units, not floorplan µm.
export const regions = [
  ["master",24,252,"Masters & Reset"], ["fabric",288,232,"Interconnect"],
  ["memory",556,248,"AXI Slaves & Memory"], ["island",850,234,"APB Island · 16 × 4 KiB"]
];
export const nodes = {};
function box(id,group,x,y,w,h,title,sub,ip,instance) {
  nodes[id]={id,group,x,y,w,h,title,sub,ip,instance};
}
box("core","master",48,98,204,168,"Proto-Core Top","Single-Issue",null,"u_top");
box("dma","master",48,342,204,82,"DMA Engine","M1 · 8-word burst","apb_dma","u_dma");
box("reset","master",48,502,204,66,"Reset Sync","rst_n → rst_sync","rst_sync","u_rst_sync");
box("xbar","fabric",312,98,184,368,"AXI4 Xbar","2M × 8S · 32-bit","axi_xbar","u_xbar");
box("bridge","fabric",312,490,184,58,"AXI → APB Bridge","0x1000_0000","axi2apb","u_apb");
box("down","fabric",312,568,184,50,"AXI Downsizer","64 / 128 → 32 bit","axi_downsizer");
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
  if(s!==3) box(id,"memory",582,[98,170,242,0,422,494,566,350][s],196,52,title,"0x"+base,ip,path);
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
  box(id,"island",883,98+i*78,176,52,title,"+0x"+offset+(irq?" · IRQ"+irq:""),ip,path);
  Object.assign(nodes[id],{irq,base:"1000_"+offset,mask:"ffff_f000",port:"APB "+num});
}
const terminals = [
  ["clock","Clock / Reset","clk · rst_n"],["straps","Boot Straps","boot_vector"],["mem","External RAM","mem_* · off"],
  ["dramio","SDRAM Pins","sdram_*"],["flash","W25Q128JV","nor_*"],["sd","microSD SPI","spi_*"],
  ["twi","I2C","i2c_*"],["serial","UART","uart_*"],["pads","GPIO / LED","gpio_* · seg"]
];
for(const [i,[id,title,sub]] of terminals.entries()) box(id,"pins",12+127*i,718,118,52,title,sub);

export const links=[];
function wire(a,b,kind,...points) { links.push({a,b,kind,points,id:a+"-"+b}); }
wire("core","xbar","axi",[252,200],[312,200]);
wire("dma","xbar","axi",[252,383],[312,383]);
for(const id of ["clint","plic","sram","rom","nor","sdram","tcm"]) {
  const y=nodes[id].y+26;
  if(y<=450) wire("xbar",id,"axi",[496,y],[582,y]);
  else {
    const x=id==="tcm"?525:535,exit=id==="tcm"?426:405;
    wire("xbar",id,"axi",[496,exit],[x,exit],[x,y],[582,y]);
  }
}
wire("xbar","bridge","axi",[404,466],[404,490]);
for(const [id] of slots) {
  const y=nodes[id].y+26;
  wire("bridge",id,"apb",[496,500],[545,500],[545,321],[838,321],[838,y],[883,y]);
  if(nodes[id].irq) wire(id,"plic","irq",[1059,y],[1097,y],[1097,35],[819,35],[819,196],[778,196]);
}
wire("clint","core","irq",[768,98],[768,10],[60,10],[60,98]);
wire("plic","core","irq",[582,181],[566,181],[566,29],[238,29],[238,98]);
wire("tcm","core","tcm",[681,618],[681,642],[13,642],[13,233],[48,233]);
wire("norctl","nor","control",[883,215],[811,215],[811,448],[778,448]);
wire("dmactl","dma","control",[883,527],[828,527],[828,632],[266,632],[266,408],[252,408]);
wire("reset","core","control",[48,528],[34,528],[34,179],[48,179]);
wire("reset","tcm","control",[252,544],[272,544],[272,625],[597,625],[597,618]);
wire("sys","core","control",[883,605],[841,605],[841,653],[3,653],[3,136],[48,136]);
wire("clock","reset","pin",[68,718],[68,568]);
wire("straps","sys","pin",[196,718],[196,663],[978,663],[978,618]);
wire("dramio","sdram","pin",[450,718],[450,675],[569,675],[569,533],[582,533]);
wire("flash","nor","pin",[580,718],[580,682],[795,682],[795,459],[778,459]);
for(const [i,[from,to]] of [["serial","uart"],["pads","gpio"],["sd","spi"],["twi","i2c"]].entries()) {
  const x=nodes[from].x+59,y=nodes[to].y+39,rail=1137-9*i,track=711-8*i;
  wire(from,to,"pin",[x,718],[x,track],[rail,track],[rail,y],[1059,y]);
}

export const aliases={dmactl:"dma",norctl:"nor"};
export const ruleNodes={
  clock:["clock","reset","core","sdram","dramio"],uncertainty:["clock","core","sdram","dramio"],
  electrical:Object.keys(nodes).filter(id=>!["down","clock","straps"].includes(id)),reset:["clock","reset","core"],
  straps:["straps","sys","core","dramio","sdram"],sdram_in:["dramio","sdram"],sdram_out:["sdram","dramio"],
  nor_in:["flash","nor"],nor_out:["nor","flash"],spi_in:["sd","spi"],spi_out:["spi","sd"],
  i2c:["twi","i2c"],uart:["serial","uart"],gpio:["pads","gpio","core"],memory_off:["mem"]
};
export const ipNodes=Object.fromEntries(Object.values(nodes).filter(n=>n.ip).map(n=>[n.ip,n.id]));
const owners=new Map(Object.values(nodes).filter(n=>n.instance&&!aliases[n.id]).map(n=>[n.instance,n.id]));
export function pathNodes(path,classes) {
  const result=[];
  for(const pin of path.pins) {
    const id=owners.get(pin.split("/")[0]) ?? ruleNodes[classes[pin]]?.find(id=>nodes[id].group==="pins");
    // Top-level combinational gates have no separate symbol.
    if(id && result.at(-1)!==id) result.push(id);
  }
  return result;
}
export function route(ids,kind) {
  return ids.slice(1).map((id,i)=>links.find(w=>(!kind||w.kind===kind) &&
    ((w.a===ids[i]&&w.b===id)||(w.b===ids[i]&&w.a===id))));
}
