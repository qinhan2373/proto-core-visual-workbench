// Keep the replay selector and Single-Issue trace menu on the same labels.
export const singlePrograms={
  "uart-hello":['串口打印 "HI"（UART Hello · 436 拍）','UART Hello ("HI" · 436 cyc)'],
  "gpio-led-irq":["点灯、数码管与按键中断（GPIO + IRQ3 · 173 拍）","GPIO LEDs, 7-seg & IRQ3 (173 cyc)"],
  "bus-fault-trap":["总线越界异常（DECERR / SLVERR · 181 拍）","Bus Fault (DECERR / SLVERR · 181 cyc)"]
};
export const isSingleProgram=id=>Object.hasOwn(singlePrograms,id);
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
