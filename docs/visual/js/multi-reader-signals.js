import {multiAluOperations} from "./module-state.js?v=5e832a8284d1e9ce";
import {changedSample, sampledState} from "./workbench-state.js?v=5e832a8284d1e9ce";
import {phrase} from "./workbench-i18n.js?v=5e832a8284d1e9ce";
import {multiplyOperations} from "./riscv-decode.js?v=5e832a8284d1e9ce";

export function unknownReading(raw) {
  if (raw == null || !/[xz]/i.test(raw)) return null;
  const text = /^x+$/i.test(raw) ? "X" : /^z+$/i.test(raw) ? "Z" : raw.toUpperCase();
  return {text, unknown:true, title:phrase("X：未初始化或未知位。Z：高阻态。","X: uninitialized or unknown bit. Z: high impedance.")};
}

export function reading(trace,path,k,machines) {
  const raw = k >= 0 ? trace?.value(path,k) : null;
  if (raw == null) return {text:"—",title:""};
  const unknown = unknownReading(raw);
  if (unknown) return unknown;
  const number=BigInt("0x"+raw), name=path.split(".").at(-1), machine=machines.get(path);
  const decoded=machine ? sampledState(machine,trace,k) : trace.enums?.[name.toUpperCase()]?.[number] ??
    (name==="alu_op" ? multiAluOperations[number] : name==="mul_op" ? multiplyOperations[number] : null);
  const text=decoded ? decoded+" ("+number+")" : trace.width(path)===1 ? String(number) : "0x"+number.toString(16)+" ("+number+")";
  return {text,title:path,zero:number===0n,decoded};
}

// Only an explicit direct binding with identical samples throughout this capture
// is an alias. Equal values at one clock edge do not establish connectivity.
export function aliasGroups(trace,signals) {
  const paths=signals.paths.filter(p=>trace.has(p)), roots=new Map(paths.map(p=>[p,p]));
  function root(p) {while (roots.get(p)!==p) p=roots.get(p); return p;}
  for (const binding of signals.bindings) {
    const [a,b]=binding.split(" → ");
    if (!roots.has(a)||!roots.has(b)||trace.width(a)!==trace.width(b)||root(a)===root(b)) continue;
    const av=trace.column(a),bv=trace.column(b);
    if (av.every((v,i)=>v===bv[i])) roots.set(root(b),root(a));
  }
  const groups=new Map();
  for(const path of paths) {
    const key=root(path);
    if (!groups.has(key)) groups.set(key,[]);
    groups.get(key).push(path);
  }
  return [...groups.values()].map(list=>list.sort((a,b)=>a.length-b.length));
}

export function orderedSamples(reader,edges,program,k) {
  const trace=program.trace;
  if(reader.aliasTrace!==trace) {reader.aliases=new Map();reader.aliasTrace=trace;}
  const key=edges.map(e=>e.id).join("|");
  if(!reader.aliases.has(key)) {
    const signals=reader.signals(edges);
    reader.aliases.set(key,{groups:aliasGroups(trace,signals),receivers:signals.receivers});
  }
  const {groups,receivers}=reader.aliases.get(key), immediate=program.immediateAt(k)?.signal;
  return groups.map(aliases=>{
    const path=aliases[0], leaf=path.split(".").at(-1);
    const value=reader.value(trace,path,k), changed=changedSample(trace,path,k);
    const receiver=aliases.some(p=>receivers.has(p));
    const matched=leaf===immediate, unrelated=leaf.startsWith("imm_") && !matched;
    const keep=changed||receiver||matched||!value.zero;
    const rank=receiver && value.decoded ? -1 : receiver && !value.zero ? 0 : matched ? 1 : receiver ? 2 :
      unrelated ? 7 : changed ? 3 : !value.zero && !value.unknown ? 4 : value.unknown ? 6 : 8;
    return {path,aliases,leaf,value,changed,receiver,keep,rank};
  }).sort((a,b)=>a.rank-b.rank || Number(b.changed)-Number(a.changed) || a.path.localeCompare(b.path));
}
