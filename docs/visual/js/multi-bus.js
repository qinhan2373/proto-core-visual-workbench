// ibus_router.itcm_resp and dbus_router.resp_sel latch the target on a
// successful request. The core consumes read data in the following state.
export const readReturns = {
  "top.u_core.ibus_rdata": "fetch",
  "top.u_ibus_router.itcm_rdata": "fetch-itcm",
  "top.u_ibus_router.iext_rdata": "fetch-ext",
  "top.u_core.dbus_rdata": "load",
  "top.u_dbus_router.dtcm_rdata": "load-0",
  "top.u_dbus_router.ditcm_rdata": "load-1",
  "top.u_dbus_router.dext_rdata": "load-2"
};

export function physicalChannels(bus, laneAt = () => bus) {
  const fields = bus.signals.map((binding, index) => {
    const [src, dst] = binding.replace("（经组合逻辑）", "").split(" → ");
    const lane = laneAt(index);
    return { src, dst, lane };
  });
  const channels = [];
  for (const control of fields) {
    const valid = control.src.endsWith("valid"),
      enabled = /(?:[._])enable$/.test(control.src);
    if (!valid && !enabled) continue;
    const root = control.src.slice(0, valid ? -5 : -6);
    const readyPin = root + "ready";
    const ack = fields.find((f) => f.src === readyPin || f.dst === readyPin);
    const ready = ack ? readyPin : null;
    if (valid && !ready) continue;
    const payload = fields.filter(
      (f) =>
        [f.src, f.dst].some((path) => path.startsWith(root)) &&
        f !== control &&
        !readReturns[f.dst] &&
        !/(valid|ready|enable)$/.test(f.src) &&
        !(bus.id.includes("u_core>") && /_next_/.test(f.src))
    );
    channels.push({ control, ready, ack, payload, write: root + "write" });
  }
  return { channels, returns: fields.filter((f) => readReturns[f.dst]) };
}

export const axiPhase = valid => valid?.match(/_(ar|r|aw|w|b)valid$/)?.[1];

// Router/arbiter pins use different interface prefixes for the same payload.
export function payloadSignature(values) {
  return values.map(v => v.name.split("_").at(-1)+"["+v.width+"]="+v.value).sort().join("/");
}

export function channelState({control, ready}, trace, k) {
  if (!trace.has(control.dst) || !trace.bit(control.src, k)) return null;
  const value = ready ? trace.value(ready, k) : "1";
  return value === "1" ? "fired" : value === "0" ? "stalled" : "offered";
}
