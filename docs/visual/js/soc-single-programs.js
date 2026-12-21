// Keep the replay selector and Single-Issue trace menu on the same labels.
export const singlePrograms={
  "uart-hello":['串口打印 "HI"（UART Hello · 436 拍）','UART Hello ("HI" · 436 cyc)'],
  "gpio-led-irq":["点灯、数码管与按键中断（GPIO + IRQ3 · 173 拍）","GPIO LEDs, 7-seg & IRQ3 (173 cyc)"],
  "bus-fault-trap":["总线越界异常（DECERR / SLVERR · 181 拍）","Bus Fault (DECERR / SLVERR · 181 cyc)"],
  "spi-i2c":["SPI、I²C 与系统控制（387 拍）","SPI, I²C & SYSCTRL (387 cyc)"],
  "dma-tcm":["DMA 直通紧耦合存储（TCM 旁路 · 414 拍）","DMA to TCM Bypass (414 cyc)"]
};
export const isSingleProgram=id=>Object.hasOwn(singlePrograms,id);
// Keep a logical name for each menu item. Cycle counts on Single labels
// describe just that capture and must never be carried across architectures.
export const programNames={
  "uart-hello":['串口打印 "HI"（UART Hello）','UART Hello ("HI")'],
  "gpio-led-irq":["点灯、数码管与按键中断","GPIO LEDs, 7-seg & IRQ3"],
  "bus-fault-trap":["总线越界异常","Bus Fault (DECERR / SLVERR)"],
  "spi-i2c":["SPI、I²C 与系统控制","SPI, I²C & SYSCTRL"],
  "dma-tcm":["DMA 直通紧耦合存储","DMA to TCM Bypass"]
};
export const programBase=id=>id?.replace(/-(dual|quad)$/,"");
export const programArch=id=>id?.match(/-(dual|quad)$/)?.[1]??"single";
export const isProgramScene=id=>isSingleProgram(programBase(id));
export const supportsArch=id=>isProgramScene(id)||programBase(id)==="core-datapath";
export const sceneForArch=(id,arch)=>supportsArch(id)?programBase(id)+(arch==="single"?"":"-"+arch):id;
export const wideProgramScenes=Object.fromEntries(["dual","quad"].flatMap(arch=>
  Object.entries(programNames).map(([id,label])=>[sceneForArch(id,arch),label])));

export const captureField=(trace,key)=>trace[key]??trace.meta?.[key];
export const responses=["OKAY","EXOKAY","SLVERR","DECERR"];
export const accessFault=cause=>({5:"Load Access Fault",7:"Store Access Fault"})[cause];

// p_err also stays high after the bridge goes idle. Only its access
// phase reports a local error. AXI responses have their own validity.
export function busFault(s){
  if(s["m0.rvalid"]&&s["m0.rresp"]===3)return {code:"DECERR",node:"xbar",channel:"R"};
  if(s["m0.bvalid"]&&s["m0.bresp"]===2)return {code:"SLVERR",node:"bridge",channel:"B"};
  if(s["bridge.penable"]&&s["bridge.p_err"])return {code:"SLVERR",node:"bridge"};
  return null;
}

// Both views receive pre-edge deltas. Keep the request, synchronous return
// and AXI response distinct, even when a port holds its previous data.
export function tcmSample(s,prev,instructions){
  const external=s["tcm.ext_valid"]===1;
  const target=s["tcm.ext_itcm_go"]?"ITCM":s["tcm.ext_dtcm_go"]?"DTCM":null;
  const write=external&&s["tcm.ext_write"]===1;
  const returned=s["tcm.state"]===2&&prev?.["tcm.ext_valid"]===1&&
    prev["tcm.ext_grant"]===1&&!prev["tcm.ext_write"]&&!prev["tcm.ext_fault"];
  const readBeat=s["tcm.state"]===3&&s["m1.rvalid"]&&s["m1.rready"]&&s["xbar.r_sel1"]===6;
  const fetch=s["tcm.itcm_enable"]===1&&s["tcm.itcm_ready"]===1&&!s["tcm.iext_valid"];
  const load=s["tcm.dtcm_enable"]===1&&!s["tcm.dtcm_write"]&&!s["tcm.dext_valid"];
  const localReturn=prev?.["tcm.dtcm_enable"]===1&&!prev["tcm.dtcm_write"]&&s["core.lsu_wb_valid"];
  const executing=instructions.some(i=>i.pc>=0x80000000&&i.pc<0x80100000);
  const jump=instructions.some(i=>i.asm==="jalr ra,0(s3)");
  return {external,target,write,returned,readBeat,fetch,load,localReturn,executing,jump};
}

export function tcmAction(port,L){
  if(port.external)return (port.target??"TCM")+(port.write?L(" 旁路写"," bypass write"):L(" 旁路读"," bypass read"));
  if(port.returned)return L("DTCM 同步读返回","DTCM synchronous return");
  if(port.readBeat)return L("TCM Slave → DMA · M1 R 握手","TCM Slave → DMA · M1 R handshake");
  if(port.load)return L("本地 DTCM 读取","Local DTCM load");
  if(port.localReturn)return L("本地 DTCM 读返回","Local DTCM return");
  if(port.executing)return L("本地 ITCM 执行（绕过 AXI）","Local ITCM execution (AXI bypassed)");
  if(port.fetch)return L("本地 ITCM 取指（绕过 AXI）","Local ITCM fetch (AXI bypassed)");
  if(port.jump)return L("jalr · 跳入 ITCM","jalr · Jump to ITCM");
  return "";
}

export function serialSample(s,prev){
  // SS_N is a vector. The microSD socket uses active-low SS0.
  const selected=(s["spi.spi_ss_n"]&1)===0;
  const scl=s["i2c.i2c_scl_in"],sda=s["i2c.i2c_sda_in"];
  const edge=scl&&prev?.["i2c.i2c_scl_in"]&&prev["i2c.i2c_sda_in"]!==sda;
  const ninth=s["i2c.state"]===3&&s["i2c.sample"]===1&&scl;
  const condition=edge?(sda?"STOP":"START"):ninth?(sda?"NACK":"ACK"):"";
  const irq=[4,5].find(n=>{
    const key=n===4?"plic.spi_irq":"plic.i2c_irq",mask=1<<(n-1);
    return prev&&(s[key]&&!prev[key]||(s["plic.pending"]&mask)&&!(prev["plic.pending"]&mask));
  });
  return {selected,condition,irq};
}

export function i2cPhase(s,condition,L){
  if(condition==="NACK"||condition==="ACK")return L("第 9 位采样","9th bit sampled")+" · "+condition;
  if(condition)return condition;
  switch(s["i2c.state"]){
    case 1:return L("建立起始条件","Setting up START");
    case 2:return L("发送地址字节","Sending address byte");
    case 3:return s["i2c.rxack"]?"RxACK = 1 · NACK":L("等待应答","Awaiting ACK");
    case 4:return L("发送停止条件","Sending STOP");
    default:return s["i2c.busy"]?L("等待停止命令","Awaiting STOP command"):L("空闲","Idle");
  }
}
