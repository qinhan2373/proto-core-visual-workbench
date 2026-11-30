// Alternative presentation of the existing symbol geometry. Pins, outline,
// RTL identity and sampled internal-state renderer remain authoritative.
const NS = 'http://www.w3.org/2000/svg';
const COPY = {
  ifu: ['IFU', 'Fetch & redirect', 'FETCH'], dispatch: ['Dispatch', 'Decode · check · issue', 'ISSUE'],
  regfile: ['Regfile', '32 × 32-bit · x0 = 0', 'STORAGE'], scoreboard: ['Scoreboard', 'Register dependencies', 'CONTROL'],
  alu: ['ALU', 'Integer arithmetic', 'EXECUTE'], bru: ['BRU', 'Branch & system', 'EXECUTE'],
  mlu: ['MLU', 'Multiply', 'EXECUTE'], dvu: ['DVU', 'Divide & remainder', 'EXECUTE'],
  csr: ['CSR', 'System registers', 'CONTROL'], lsu: ['LSU', 'Load · store · CBO', 'MEMORY'],
  fault_ctrl: ['Fault Ctrl', 'Capture · drain · trap', 'EXCEPTION'],
};
const ROLES = {
  ifu: 'frontend', dispatch: 'frontend', decode: 'frontend',
  alu: 'compute', mlu: 'compute', dvu: 'compute',
  scoreboard: 'control', bru: 'control', csr: 'control', fault_ctrl: 'control',
  regfile: 'memory', lsu: 'memory',
  itcm: 'memory', dtcm: 'memory', tcm: 'memory', icache: 'memory', dcache: 'memory', sram_sp: 'memory',
  ibus_router: 'memory', dbus_router: 'memory',
  itcm_arbiter: 'control', axi_arbiter: 'control',
  ibus_to_axi: 'memory', dbus_to_axi: 'memory',
};
const add = (parent, name, attrs, value) => {
  const e = document.createElementNS(NS, name);
  for (const [key, val] of Object.entries(attrs)) e.setAttribute(key, val);
  if (value !== undefined) e.textContent = value;
  parent.append(e); return e;
};
export const moduleRole = symbol => ROLES[symbol];

export function addModuleFace(entry, { title, caption, readPorts = 2, writePorts = 2 } = {}) {
  entry.g.dataset.moduleRole = ROLES[entry.geometry?.specimen?.id] || ROLES[entry.node?.module]
    || (entry.g.classList.contains('family-memory') ? 'memory' : 'neutral');
  if (!entry.geometry?.outline || entry.g.querySelector('.atlas-face')) return;
  const { width: w, height: h, outline } = entry.geometry;
  const type = entry.geometry.specimen?.id || entry.node?.module, copy = COPY[type];
  if (!copy) return;
  entry.g.classList.add('atlas-faced');
  const group = add(entry.g, 'g', { class: 'atlas-face', 'aria-hidden': 'true' });
  const d = outline.map(([x, y], i) => `${i ? 'L' : 'M'}${x},${y}`).join(' ') + ' Z';
  add(group, 'path', { d, class: 'face-surface' });
  const name = title ?? copy[0];
  const lanes = entry.node?.symbolOptions?.issueWidth;
  const contentWidth = w - (entry.node?.faceRightInset ?? 0);
  const faceScale = entry.node?.fitFace ? Math.min(1, contentWidth / 260, h / 162)
    : type === 'regfile' || entry.node?.architecture === 'multi-cycle' ? Math.min(1, w / 340) : 1;
  const titleSize = Math.min(38 * faceScale, contentWidth / Math.max(6, name.length) * 1.25);
  const titleX = contentWidth / 2;
  add(group, 'text', { x: titleX, y: Math.min(56, h * (entry.node?.fitFace ? .24 : .19)), 'text-anchor': 'middle', class: 'face-title', 'font-size': titleSize }, name);
  add(group, 'text', { x: titleX, y: Math.min(87, h * (entry.node?.fitFace ? .37 : .30)), 'text-anchor': 'middle', class: 'face-caption', 'font-size': 19 * faceScale }, caption ?? copy[1]);
  // Fit the same glyph uniformly in a small horizontal card or a detail view.
  const gw = contentWidth * .72;
  const gh = h * .48;
  const scale = Math.min(gw / 300, gh / 150);
  const gx = titleX - 150 * scale;
  const gy = h * (entry.node?.fitFace ? .45 : .39) + (gh - 150 * scale) / 2;
  const glyph = add(group, 'g', { transform: `translate(${gx},${gy}) scale(${scale})`, class: 'face-glyph' });
  const text = (x, y, value, size = 20) => add(glyph, 'text', { x, y, 'text-anchor': 'middle', 'font-size': size }, value);
  const rect = (x,y,width,height, cls = '') => add(glyph, 'rect', { x,y,width,height,rx:1.5,class:cls });
  const line = d => add(glyph, 'path', { d, fill: 'none' });
  if (type === 'regfile' || type === 'scoreboard') {
    const cols = 8;
    for (let i = 0; i < 32; i++) rect(5 + (i % cols) * 37, 5 + Math.floor(i / cols) * 33, 31, 26, i === 0 ? 'face-cell-zero' : '');
    text(20,23,'0',14);
    text(150,150,type === 'regfile' ? `${readPorts} READ  /  ${writePorts} WRITE` : 'BUSY REGISTER MAP',16);
  } else if (type === 'dispatch') {
    rect(36,0,228,42); text(150,27,lanes ? lanes+' × DECODE' : 'DECODE',19);
    line('M150 42 V65 M40 65 H260 M40 65 V85 M150 65 V85 M260 65 V85');
    ['HAZARD','READY','IN FLIGHT'].forEach((s,i) => { rect(i*102,85,96,40);text(i*102+48,110,s,16); });
    text(150,150,'ISSUE WHEN CONDITIONS PASS',16);
  } else if (type === 'ifu') {
    rect(16,10,105,105); text(68,52,'PC',28);text(68,86,lanes ? 'next / target' : '+4 / target',15);
    line('M121 62 H167');rect(170,10,116,42);text(228,38,'FETCH',19);rect(170,73,116,42);text(228,100,'BUFFER',18);
  } else if (type === 'alu' || type === 'mlu' || type === 'dvu') {
    const arithmetic = type === 'alu';
    text(150,72,arithmetic ? '+   ∧   ≪' : type === 'mlu' ? '×' : '÷',arithmetic ? 46 : 72);
    line('M25 110 H275');
    text(150,144,type === 'dvu' ? 'QUOTIENT / REMAINDER' : type === 'mlu' ? 'PRODUCT' : '32-BIT RESULT',17);
  } else if (type === 'bru') {
    line('M150 6 L237 65 L150 124 L63 65 Z M3 65 H63 M237 65 H297');text(150,72,'=  <',29);text(150,148,'TARGET / REDIRECT',17);
  } else if (type === 'lsu') {
    rect(4,12,112,98);text(60,56,'ADDR',23);text(60,86,'base + imm',15);
    line('M116 61 H182');rect(184,12,112,98);text(240,56,'D-BUS',23);text(240,86,'align / ext',15);text(150,146,'REQUEST → RESPONSE',17);
  } else if (type === 'csr') {
    ['mstatus / mie', 'mtvec / mepc', 'mcause / mtval'].forEach((label,i) => {rect(10,i*47,280,38);text(150,i*47+25,label,20);});
  } else if (type === 'fault_ctrl') {
    rect(28,6,244,45);text(150,35,'CAPTURE',23);line('M150 51 V70');rect(28,72,244,45);text(150,101,'DRAIN',23);text(150,148,'PENDING → TRAP',17);
  }
}
