// Fold presentation only. Every visible path keeps its RTL edge ID, sampling
// direction and probes. Wiring uses the outline that is currently on screen.
import { $, draw } from "./workbench-dom.js?v=5e832a8284d1e9ce";
import { crosses, routeOrthogonal, simplify } from "./routing.js?v=5e832a8284d1e9ce";

function inside(p, box) {
  return p.x >= box.x && p.x <= box.x + box.w && p.y >= box.y && p.y <= box.y + box.h;
}

function outsidePath(points, box) {
  if (!box || !inside(points[0], box)) return points;
  for (let i = points.length - 1; i > 0; --i) {
    const a = points[i-1], b = points[i];
    if (!inside(a, box) || inside(b, box)) continue;
    const exit = a.x === b.x
      ? {x:a.x, y:b.y < box.y ? box.y : box.y + box.h}
      : {x:b.x < box.x ? box.x : box.x + box.w, y:a.y};
    return [exit, ...points.slice(i)];
  }
  return points;
}

function port(box, point, original = point) {
  if (!box) return {...original, ...point};
  const side = point.x === box.x ? "left" : point.x === box.x + box.w ? "right"
    : point.y === box.y ? "top" : "bottom";
  return {...point, side, owner:box.id};
}

export class LogicBlocks {
  constructor(graph, definitions) {
    this.graph = graph;
    this.blocks = [];
    this.owner = new Map();
    this.partByMember = new Map();
    const mount = (def, parent) => {
      const merged = def.merged || !!parent;
      const members = def.members.map(id => graph.model.nodeById.get(id));
      const x = Math.min(...members.map(n=>n.x)) - 8, y = Math.min(...members.map(n=>n.y)) - 8;
      const w = Math.max(...members.map(n=>n.x+n.w)) + 8 - x;
      const h = Math.max(...members.map(n=>n.y+n.h)) + 8 - y;
      const g = draw(graph.gNodes,"g",{class:"logic-block", "data-block":def.id, role:"button",
        tabindex:0, "aria-label":def.label+" · Inspect RTL"});
      draw(g,"rect",{width:w,height:h,rx:4,class:"halo"});
      draw(g,"rect",{width:w,height:h,rx:4,class:"logic-block-shell"});
      const first = (h - (def.lines.length + 1) * 21) / 2 + 16;
      draw(g,"text",{class:"logic-block-title", x:15, y:first},def.label);
      def.lines.forEach((line,i)=>draw(g,"text",{class:"logic-block-detail",x:15,y:first+24+i*19},line));
      if (!merged) draw(g,"path",{class:"logic-block-open",d:`M${w-23} 16 h12 M${w-17} 10 v12`});
      draw(g,"title",{},def.label+" · "+members.map(n=>n.label).join(" / ")+" · Click to inspect RTL");
      const inspect = () => graph.select("node",def.owner ?? members[0].id);
      g.addEventListener("pointerenter", () => graph.hoverConnections("node",def.id));
      g.addEventListener("pointerleave", () => graph.hoverConnections(null));
      g.addEventListener("pointerdown", ev=>ev.stopPropagation());
      g.addEventListener("click", inspect);
      g.addEventListener("keydown", ev=>{
        if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); inspect(); }
      });
      const geometry = {width:w,height:h,outline:[[0,0],[w,0],[w,h],[0,h],[0,0]]};
      const block = {...def,merged,parent,members,g,x,y,w,h,geometry,refX:x,refY:y};
      this.blocks.push(block);
      const index = parent ? this.partByMember : this.owner;
      for (const n of members) index.set(n.id,block);
      return block;
    };
    for (const def of definitions) {
      const group = mount(def,null);
      for (const part of def.parts ?? []) mount(part,group);
    }
    this.byMember = new Map();
  }

  state() {
    const g = this.graph;
    const timing=g.session.timing;
    if (timing?.active ? !timing.profile.timingDecision : (g.logic || $("edit").checked)) return "detail";
    const open = new Set();
    if(timing?.active){
      for(const s of timing.path?.steps ?? []){
        const nodes=new Set(timing.nodesAt(s));
        for(const id of timing.edges(s)){
          const e=g.linkEls.get(id)?.e;
          if(e){nodes.add(e.from);nodes.add(e.to);}
        }
        for(const id of nodes){
          const owner=this.owner.get(id),part=this.partByMember.get(id);
          if(owner) open.add(owner.id);
          if(part) open.add(part.id);
        }
      }
      return [...open].sort().join("|");
    }
    if ($("viaToggle").checked) open.add("*");
    const step = g.session.player?.replayStep;
    for (const id of [g.selected?.kind === "node" && g.selected.id, step && !step.linkId && step.module]) {
      const group = this.owner.get(id);
      if (group && !group.merged) open.add(group.id);
    }
    const selectedLink = ["link","bundle"].includes(g.selected?.kind) && g.selected.id;
    for (const id of [selectedLink,step?.linkId]) {
      const edge = g.linkEls.get(id)?.e;
      const group = edge && this.owner.get(edge.from);
      if (!group || group !== this.owner.get(edge.to)) continue;
      open.add(group.id);
      const part = this.partByMember.get(edge.from);
      if (part && part === this.partByMember.get(edge.to)) open.add(part.id);
    }
    return [...open].filter(Boolean).sort().join("|");
  }

  sync(boxes) {
    const g = this.graph;
    this.presentation = this.state();
    const open = new Set(this.presentation.split("|"));
    this.byMember.clear();
    for (const block of this.blocks) {
      const ids = block.members.map(n=>n.id);
      const origin = block.members[0], dx = g.layout[origin.id].x - origin.x, dy = g.layout[origin.id].y - origin.y;
      block.x = block.refX + dx;
      block.y = block.refY + dy;
      // A hand edit can split an assembly or place another node inside it.
      const intact = this.presentation !== "detail" && block.members.every(n=>g.layout[n.id].x-n.x===dx && g.layout[n.id].y-n.y===dy)
        && !boxes.some(n=>!ids.includes(n.id) && n.x < block.x+block.w && n.x+n.w > block.x &&
          n.y < block.y+block.h && n.y+n.h > block.y);
      block.closed = intact && !open.has(block.id) && (block.parent ? !block.parent.closed : block.merged || !open.has("*"));
      if (block.closed) for (const id of ids) this.byMember.set(id,block);
      block.g.style.display = block.closed ? "" : "none";
      block.g.setAttribute("transform",`translate(${block.x},${block.y})`);
    }
    for (const id of this.owner.keys()) g.nodeEls.get(id).g.style.display = this.byMember.has(id) ? "none" : "";
    this.closed = this.blocks.filter(b=>b.closed);
    this.obstacles = [...boxes.filter(n=>!this.byMember.has(n.id)), ...this.closed];
  }

  project(entry, ends) {
    const a = this.byMember.get(entry.e.from), b = this.byMember.get(entry.e.to);
    entry.blockInternal = Boolean(a && a === b);
    if (entry.blockInternal || !this.closed.length) return;
    let points = outsidePath(entry.points, a);
    if (b) points = outsidePath([...points].reverse(), b).reverse();
    points = simplify(points);
    if (this.closed.some(rect=>crosses(points,rect))) {
      const from = port(a,points[0],ends[0]), to = port(b,points.at(-1),ends[1]);
      const route = routeOrthogonal(from,to,this.obstacles);
      if (!route.blocked) points = route.points;
    }
    entry.points = points;
  }

  visibleEnd(id, point) {
    const block = this.byMember.get(id);
    return block ? {...port(block,point), geometry:block.geometry, position:block} : point;
  }

  highlight(active, waiting, focus, step) {
    const selected = this.graph.selected;
    for (const b of this.blocks) {
      const picked = b.closed && selected?.kind === "node" && this.byMember.get(selected.id) === b;
      b.g.classList.toggle("selected",!!picked);
      b.g.classList.toggle("cycle-active",b.closed && b.members.some(n=>active.has(n.id)));
      b.g.classList.toggle("cycle-wait",b.closed && b.members.some(n=>waiting.has(n.id)));
      b.g.classList.toggle("replay-focus",!!step && b.members.some(n=>n.id===step.module || n.id===step.target));
      b.g.classList.toggle("muted",!!this.graph.selected && !b.members.some(n=>focus.has(n.id)));
    }
  }
}
