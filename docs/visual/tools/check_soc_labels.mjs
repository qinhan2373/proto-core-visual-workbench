// Browser regression. On soc.html, after the workbench is ready, run
// (await import("./tools/check_soc_labels.mjs")).checkLabels()
// Pass the expected caption count when sweeping capture frames.
export function checkLabels(expected){
  const scene=document.querySelector("#socScene");
  const all=q=>[...scene.querySelectorAll(q)];
  const rect=el=>el.getBoundingClientRect();
  const overlaps=(a,b)=>a.left<b.right&&b.left<a.right&&a.top<b.bottom&&b.top<a.bottom;
  const inside=(a,b)=>a.left>=b.left-.1&&a.right<=b.right+.1&&a.top>=b.top-.1&&a.bottom<=b.bottom+.1;
  const failures=[];
  const packets=all(".soc-packet");
  const k=scene.getScreenCTM().a;
  for(const el of all(".step-number,.packet-text")){
    if(k>=.529&&parseFloat(getComputedStyle(el).fontSize)*k<8.99)
      failures.push("small event text "+el.textContent);
  }
  const passes=all(".sta-pass");
  const marker=scene.querySelector("#arrow-sta");
  // SVG path bounds exclude markers. Check the final oriented arrow box
  // against every numbered disc, including its rim on an adjacent lane.
  for(const pass of passes){
    const path=pass.querySelector("path"),length=path.getTotalLength();
    const tip=path.getPointAtLength(length),prev=path.getPointAtLength(length-1);
    const dx=tip.x-prev.x,dy=tip.y-prev.y;
    const tail=marker.refX.baseVal.value,half=marker.markerHeight.baseVal.value/2;
    for(const badge of passes){
      const c=badge.querySelector("circle"),style=getComputedStyle(c);
      const x=c.cx.baseVal.value-tip.x,y=c.cy.baseVal.value-tip.y;
      const along=dx*x+dy*y,across=dx*y-dy*x;
      const gap=Math.hypot(Math.max(0,-tail-along,along+tail-marker.markerWidth.baseVal.value),
        Math.max(0,Math.abs(across)-half));
      if(gap<parseFloat(style.r)+parseFloat(style.strokeWidth)/2)
        failures.push(`arrow ${pass.dataset.order} intersects badge ${badge.dataset.order}`);
    }
    if(!inside(rect(pass.querySelector("text")),rect(pass.querySelector("circle"))))
      failures.push("step outside badge "+pass.dataset.order);
  }
  if(expected!=null&&expected!==packets.length)failures.push("caption count");
  const boxes=all(".outline,.pipeline-terminal,.wire-note,.region,.island-label,.sta-pass circle")
    .map(el=>[el.closest(".device")?.dataset.node??el.textContent,rect(el)]).filter(([,b])=>b.width);
  for(const el of packets){
    const b=rect(el),name=el.textContent.trim();
    if(!b.width||getComputedStyle(el).visibility!=="visible")failures.push("hidden "+name);
    if(!inside(rect(el.querySelector("text")),rect(el.querySelector("rect"))))failures.push("text outside "+name);
    for(const [label,other] of boxes)if(overlaps(b,other))failures.push(name+" overlaps "+label);
    boxes.push([name,b]);
  }
  const labels=all(".wire-note,.pipeline-terminal,.region,.island-label,.title,.jump,.detail,.number,.sta-pass circle")
    .map(el=>[el.textContent.trim()||el.getAttribute("class"),rect(el)]).filter(([,b])=>b.width);
  for(const mark of all(".sr-handshake")){
    const node=mark.parentNode,id=node.dataset.node,outline=node.querySelector(".outline");
    const style=getComputedStyle(mark),radius=parseFloat(style.strokeWidth)/2,b=rect(mark);
    if(style.vectorEffect!=="non-scaling-stroke"||style.pointerEvents!=="none"||
      !b.width||style.stroke==="none"||k>=.4&&Math.abs(radius-1)>.01)
      failures.push("invalid handshake mark "+id);
    // Include the stroke in screen space. The bridge and cut corners are not rectangles.
    const ink={left:b.left-radius,right:b.right+radius,top:b.top-radius,bottom:b.bottom+radius};
    for(const [label,r] of labels)if(overlaps(ink,r))failures.push(id+" handshake overlaps "+label);
    if(overlaps(ink,rect(node.querySelector(".selection-corner"))))failures.push("selection overlaps "+id);
    const margin=radius/k+parseFloat(getComputedStyle(outline).strokeWidth)/2;
    for(let i=0;i<=8;i++){
      const p=mark.getPointAtLength(mark.getTotalLength()*i/8);
      if(!outline.isPointInFill(new DOMPoint(p.x-margin,p.y+margin)))
        failures.push("handshake touches outline "+id);
    }
  }
  for(const [i,[name,b]] of labels.entries()){
    for(let j=0;j<i;j++)if(overlaps(b,labels[j][1]))failures.push(name+" intersects "+labels[j][0]);
  }
  for(const el of all(".device .title,.pipeline-terminal text")){
    const boundary=el.parentNode.querySelector(".outline,.pad");
    if(!inside(rect(el),rect(boundary)))failures.push(el.textContent+" outside "+boundary.getAttribute("class"));
  }
  if(failures.length)throw Error(failures.join(", "));
  return {labels:labels.length,packets:packets.length};
}
