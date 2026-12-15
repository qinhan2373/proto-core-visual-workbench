// Browser regression on a fresh soc.html?mode=arch page after data-ready.
// await (await import("./tools/check_soc_camera.mjs")).checkCamera()
const q=s=>document.querySelector(s);
const rect=s=>q(s).getBoundingClientRect();
const click=s=>q(s).click();
function select(s,value){
  const el=q(s);
  el.value=value;
  if(el.value!==value)throw Error("Missing option "+value);
  el.dispatchEvent(new Event("change",{bubbles:true}));
}
async function loaded(scene){
  const start=performance.now();
  while(q("#app").dataset.scenario!==scene){
    if(performance.now()-start>10000)throw Error("Scene not ready: "+scene);
    await new Promise(resolve=>requestAnimationFrame(resolve));
  }
}

// Measure the rendered groups, including STA badges and packet text. This
// intentionally uses the visible UI, not the camera's own framing math.
export function checkFrame(label,selector=".device.lit,.sta-pass,.sta-pair,.trace.hot,.soc-packet,.packet-leader"){
  const graph=rect("#socGraph"),scene=q("#socScene");
  const left=Math.max(graph.left,rect(".atlas-rail").right);
  const top=rect(".mc-canvas-nav").bottom;
  const right=q("#socDrawer").hidden?graph.right:rect("#socDrawer").left;
  const bottom=Math.min(rect("#socFoot").top,q("#socTransport").hidden?graph.bottom:rect("#socTransport").top);
  const targets=scene.querySelectorAll(selector);
  if(!targets.length)throw Error(label+" has no target");
  for(const el of targets){
    const r=el.getBoundingClientRect();
    if(r.left<left||r.right>right||r.top<top||r.bottom>bottom||getComputedStyle(el).visibility==="hidden")
      throw Error(label+" clipped: "+(el.dataset.node||el.dataset.link||el.textContent));
  }
  const m=scene.getScreenCTM();
  return {label,k:m.a,cx:((left+right)/2-m.e)/m.a,cy:((top+bottom)/2-m.f)/m.d};
}

export async function checkCamera(){
  const records=[];
  const test=(label,selector)=>records.push(checkFrame(label,selector));
  const mode=m=>click(".mode-button[data-mode="+m+"]");
  const focus=()=>click('[data-zoom="focus"]');
  const query=value=>select("[data-field=query]",value);
  const fourth=()=>click('button[data-pass="4"]');
  click("#atlasToggle");
  const list=q(".atlas-modules");
  const pick=(id,event)=>{
    const before=q("#socScene").getAttribute("transform");
    q(`.device[data-node="${id}"]`).dispatchEvent(event);
    const row=rect(`.atlas-module.selected[data-module="${id}"]`),bounds=list.getBoundingClientRect();
    if(row.top<bounds.top||row.bottom>bounds.bottom)throw Error(id+" outside module list");
    if(q("#socScene").getAttribute("transform")!==before)throw Error(id+" moved Fit camera");
  };
  pick("spi",new MouseEvent("click",{bubbles:true}));
  const scroll=list.scrollTop;
  pick("gpio",new MouseEvent("click",{bubbles:true}));
  if(list.scrollTop!==scroll)throw Error("Visible row moved");
  pick("core",new KeyboardEvent("keydown",{key:"Enter",bubbles:true}));
  if(document.activeElement!==q(".device[data-node=core]"))throw Error("Lost canvas focus");
  click("#atlasToggle");
  q('.device[data-node=dma]').dispatchEvent(new MouseEvent("click",{bubbles:true}));
  test("DMA",".device.primary[data-node=dma]");
  mode("sta");
  query("spi_in");
  focus();
  mode("arch");
  test("DMA restored",".device.primary[data-node=dma]");
  for(const key of ["cx","cy","k"])if(Math.abs(records[0][key]-records[1][key])>.001)throw Error("DMA "+key);

  mode("sta");
  click("#atlasToggle");
  query("direct_sram_dma");
  fourth();focus();fourth();
  if(q(".isolated")||document.querySelectorAll(".sta-pass").length!==6)throw Error("Expected all six passes");
  test("All passes");
  fourth();focus();
  select("[data-field=check]","hold");
  test("Hold");
  query("nor_in");
  click("button[data-pass]");focus();
  test("NOR pin and instance");
  click("#atlasToggle");

  mode("replay");
  await loaded("timer-uart");
  click("[data-replay=timeline]");
  focus();
  select("#srScene","nor-sdram");
  await loaded("nor-sdram");
  click(".sr-marks button:last-child");
  test("SDRAM refresh");
  select("#srScene","plic-irq");
  await loaded("plic-irq");
  click("[data-lens=pins]");
  click('.sr-marks [data-tick="56138"]');
  test("CLAIM");
  const transform=q("#socScene").getAttribute("transform");
  click("[data-replay=next]");
  if(q("#app").dataset.cycle!=="56139"||q("#socScene").getAttribute("transform")!==transform)
    throw Error("Manual step moved camera or skipped cycle");
  return records;
}
