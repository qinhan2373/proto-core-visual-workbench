// Extract one packed port without converting wide buses to imprecise JS Numbers.
export function portValue(raw, width, index, totalWidth) {
  if (raw==null || index==null || index<0 || (index+1)*width>totalWidth) return null;
  if (/^[a-f0-9]+$/i.test(raw)) {
    const bits=(BigInt("0x"+raw)>>BigInt(width*index)) & ((1n<<BigInt(width))-1n);
    return bits.toString(16).padStart(Math.ceil(width/4),"0");
  }
  // An inactive sibling port may be unknown even though this word is valid.
  if (width%4===0) {
    const hex=raw.padStart(Math.ceil(totalWidth/4),/^[xz]/i.test(raw)?raw[0]:"0");
    const end=hex.length-index*width/4;
    return hex.slice(end-width/4,end);
  }
  // Five-bit addresses can straddle nibbles. Preserve unknowns only in the selected field.
  const binary=raw.padStart(Math.ceil(totalWidth/4),/^[xz]/i.test(raw)?raw[0]:"0")
    .split("").map(c=>/[xz]/i.test(c) ? c.repeat(4) : parseInt(c,16).toString(2).padStart(4,"0")).join("");
  const end=binary.length-width*index;
  const field=binary.slice(end-width,end);
  return /[xz]/i.test(field) ? "x" : BigInt("0b"+field).toString(16).padStart(Math.ceil(width/4),"0");
}
