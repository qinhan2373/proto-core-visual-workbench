// Two parallel rails carry the held operand registers. Each receiver follows
// its own authored guide after the common trunk, including around intervening units.
import { parallelGuide } from "./routing.js?v=5e832a8284d1e9ce";

export const operandBundles = ["branch_inputs", "op_u_alu", "op_u_mul", "op_u_div"];

export function bindOperandFanout(links, lanes, port) {
  const buses = new Map(links.map(bus => [bus.id, bus]));
  const assign = (edge, guide, index, compare = false) => {
    const net = index === 0 ? "a_q" : "b_q";
    const offset = index === 0 ? -5 : 5;
    let points = parallelGuide(guide, offset);
    if (compare) {
      // Carry both fields on one guide up to the branch comparator's two inputs.
      const end = guide.at(-1), previous = guide.at(-2);
      const dx = Math.sign(end.x - previous.x), dy = Math.sign(end.y - previous.y);
      const lead = Math.min(18, (Math.abs(end.x - previous.x) + Math.abs(end.y - previous.y)) / 2);
      const tap = {x:end.x - dx * lead, y:end.y - dy * lead};
      points = [...guide.slice(0,-1), tap,
        {x:tap.x - dy * offset, y:tap.y + dx * offset}, points.at(-1)];
    }
    edge.fanout = {
      group: compare ? "compare" : net, net, pin: edge.label, guide: points,
      start: port(edge.from, points[0]), end: port(edge.to, points.at(-1))
    };
  };
  for (const lane of lanes) {
    if (!operandBundles.includes(lane.bundle)) continue;
    const bus = buses.get(lane.bundle);
    assign(lane, bus.guide, bus.members.indexOf(lane.id), bus.id === "branch_inputs");
  }
  for (const [id, index] of [["op_address", 0], ["op_dbus", 1], ["csr_a", 0]]) {
    const edge = buses.get(id);
    if (edge) assign(edge, edge.guide, index);
  }
}
