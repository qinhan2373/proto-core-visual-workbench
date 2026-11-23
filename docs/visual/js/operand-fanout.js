// The three exits of the operand register bank are the comparison bundle and
// the two execution data rails. Each receiver retains its own logical route.
import { parallelGuide, simplify } from "./routing.js";

export const operandBundles = ["branch_inputs", "op_u_alu", "op_u_mul", "op_u_div"];
const pitch = 10;

export function bindOperandFanout(links, lanes, port) {
  const byId = new Map(links.map(e => [e.id, e]));
  const reference = byId.get("op_u_div")?.guide;
  if (!reference) return;
  const rail = index => parallelGuide(reference, (index - .5) * pitch);
  const assign = (e, points, net, pin) => {
    const guide = simplify(points);
    e.fanout = { group: e.bundle === "branch_inputs" ? "compare" : net, guide, start: port(e.from, guide[0]), end: port(e.to, guide.at(-1)), net, pin };
  };

  function routeTo(bus, index, separatePins) {
    const main = rail(index);
    const end = bus.guide.at(-1);
    // The last horizontal distribution run has one Y per source net,
    // including destinations on the opposite side of the first junction.
    const tap = { x: end.x + (separatePins ? (.5 - index) * pitch : 0), y: main.at(-2).y };
    return [...main.slice(0, -2), tap, { x: tap.x, y: end.y }];
  }
  for (const e of lanes.filter(l => operandBundles.includes(l.bundle))) {
    const bus = byId.get(e.bundle), index = bus.members.indexOf(e.id);
    const net = index === 0 ? "a_q" : "b_q";
    if (bus.id === "branch_inputs") {
      const last = bus.guide.at(-1), before = bus.guide.at(-2), target = e.guide.at(-1);
      const horizontal = before.y === last.y;
      const distance = Math.min(14, (Math.abs(last.x - before.x) + Math.abs(last.y - before.y)) / 2);
      const tap = { x: last.x - Math.sign(last.x-before.x)*distance, y: last.y - Math.sign(last.y-before.y)*distance };
      const elbow = horizontal ? {x:tap.x, y:target.y} : {x:target.x, y:tap.y};
      assign(e, [...bus.guide.slice(0, -1), tap, elbow, target], net, net);
    } else {
      assign(e, routeTo(bus, index, true), net, e.label);
    }
  }
  for (const [id, index, pin] of [["op_address", 0, "Address base"], ["op_dbus", 1, "Store operand"]]) {
    const e = byId.get(id);
    if (!e) continue;
    assign(e, routeTo(e, index, false), index ? "b_q" : "a_q", pin);
  }
  const csr = byId.get("csr_a");
  if (!csr) return;
  const a = rail(0), turn = csr.guide[1];
  if (csr.guide.length === 2 && turn.x === csr.guide[0].x) {
    // The folded view can have a straight wire on a separate port. When
    // expanded it taps the shared a_q stem and still reaches that same input.
    const tapY = a[0].y + (turn.y - a[0].y) / 2;
    assign(csr, [a[0], {x:a[0].x, y:tapY}, {x:turn.x, y:tapY}, turn], "a_q", "csr_src");
    return;
  }
  // Follow the shared a_q rail up to the CSR tap on the stem or distribution run.
  const y = a[1].y;
  const prefix = turn.y <= y ? [a[0], {x:a[0].x, y:turn.y}]
    : [a[0], a[1], {x:turn.x, y}, turn];
  assign(csr, [...prefix, ...csr.guide.slice(2)], "a_q", "csr_src");
}
