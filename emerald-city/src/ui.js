// Everything between the player's hands and the game that is not the keyboard: gamepad, touch stick, the
// full-screen map with fast travel, the controls reference and the "what you can do now" prompts.
import { AVE_NAMES, aveX, stZ, N_AVE, N_ST, PARK, NEEDLE, WHEEL, KERRY, SEA_X, SHOPS } from './world.js';

const $ = (id) => document.getElementById(id);

// ---------------------------------------------------------------------------------------------------------------
/** Standard-mapping gamepad: analog sticks and triggers each frame, button presses as edges. */
export class Pad {
  constructor(onButton) { this.onButton = onButton; this.prev = []; this.zero(); this.connected = false; }
  zero() { this.lx = this.ly = this.rx = this.ry = this.rt = this.lt = 0; this.a = this.b = this.x = this.y = false; }
  poll() {
    let g = null; const list = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const p of list) if (p && p.connected && p.buttons.length >= 10) { g = p; break; }
    this.connected = !!g;
    if (!g) { this.zero(); return false; }
    const dz = (v) => (Math.abs(v) < 0.15 ? 0 : (v - Math.sign(v) * 0.15) / 0.85);
    const bv = (i) => { const b = g.buttons[i]; return b ? (typeof b.value === 'number' && b.value > 0 ? b.value : b.pressed ? 1 : 0) : 0; };
    this.lx = dz(g.axes[0] || 0); this.ly = dz(g.axes[1] || 0); this.rx = dz(g.axes[2] || 0); this.ry = dz(g.axes[3] || 0);
    this.lt = bv(6); this.rt = bv(7); this.a = bv(0) > 0.5; this.b = bv(1) > 0.5; this.x = bv(2) > 0.5; this.y = bv(3) > 0.5;
    let used = Math.abs(this.lx) + Math.abs(this.ly) + Math.abs(this.rx) + Math.abs(this.ry) + this.lt + this.rt > 0.2;
    for (let i = 0; i < g.buttons.length; i++) {
      const down = bv(i) > 0.5;
      if (down && !this.prev[i]) { used = true; this.onButton(i); }
      this.prev[i] = down;
    }
    return used;
  }
}

// ---------------------------------------------------------------------------------------------------------------
/** A thumb stick that appears wherever the left thumb lands. x right, y up, both -1..1. */
export class TouchStick {
  constructor(zone, knob) {
    this.x = this.y = 0; this.id = null; const R = 52;
    const ring = knob.parentElement;
    // at rest the stick waits, dimmed, where a left thumb naturally lands, so it is clear where to put it
    const rest = () => { ring.classList.add('rest'); ring.style.left = ring.style.top = ''; knob.style.transform = ''; };
    rest();
    zone.addEventListener('pointerdown', (e) => {
      if (this.id !== null) return; this.id = e.pointerId; zone.setPointerCapture?.(e.pointerId);
      const r = zone.getBoundingClientRect(); this.ox = e.clientX; this.oy = e.clientY;
      ring.classList.remove('rest'); ring.style.left = `${e.clientX - r.left}px`; ring.style.top = `${e.clientY - r.top}px`; knob.style.transform = '';
      e.preventDefault();
    });
    zone.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.id) return;
      let dx = e.clientX - this.ox, dy = e.clientY - this.oy; const d = Math.hypot(dx, dy);
      if (d > R) { dx *= R / d; dy *= R / d; }
      this.x = dx / R; this.y = -dy / R; knob.style.transform = `translate(${dx}px, ${dy}px)`;
    });
    const end = (e) => { if (e.pointerId !== this.id) return; this.id = null; this.x = this.y = 0; rest(); };
    zone.addEventListener('pointerup', end); zone.addEventListener('pointercancel', end);
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Key labels for each device, by action
const KB = { use: 'F', jump: '空格', glide: '按住空格', chute: '空格', dive: 'J', walkOn: '空格', toCar: 'Enter', throttle: 'W', pitchUp: '↓', callCar: 'R', hand: '空格', nitro: 'Shift', map: 'M', menu: 'Esc' };
const PADK = { use: ['Y', 'y'], jump: ['A', 'a'], glide: ['A', 'a'], chute: ['A', 'a'], dive: ['RB', ''], walkOn: ['A', 'a'], toCar: ['Y', 'y'], throttle: ['RT', ''], pitchUp: ['L↓', ''], callCar: ['↓', ''], hand: ['A', 'a'], nitro: ['X', 'x'], map: ['View', ''], menu: ['Menu', ''] };
/** list: [[action, text], ...] -> HTML of prompt pills for the device in use */
export function promptsHTML(list, dev) {
  return list.map(([act, text]) => {
    if (dev === 'touch') return `<span>${text}</span>`;
    if (dev === 'pad') { const [k, c] = PADK[act] || ['?', '']; return `<span><i class="key pad ${c}"${k.length > 1 ? ' style="border-radius:5px;padding:0 .4em"' : ''}>${k}</i>${text}</span>`; }
    return `<span><i class="key">${KB[act] || '?'}</i>${text}</span>`;
  }).join('');
}

// ---------------------------------------------------------------------------------------------------------------
// The controls card: what your hands do in this mode, drawn as the keys themselves, not a sentence.
// Touch has no keys to draw: it gets labels pinned next to the stick and over the look area instead.
const PADROUND = { A: 'a', B: 'b', X: 'x', Y: 'y' };
const cap = (k, dev) => {
  if (dev === 'pad') return PADROUND[k] ? `<i class="key pad ${PADROUND[k]}">${k}</i>` : `<i class="key padw">${k}</i>`;
  return `<i class="key${k.length > 2 ? ' w' : ''}">${k}</i>`;
};
export const KEYTIPS = {
  walk: {
    kb: [[['W', 'A', 'S', 'D'], '移动'], [['鼠标'], '看四周'], [['Shift'], '冲刺'], [['空格'], '跳，空中再按扇翅膀，按住滑翔'], [['F'], '上车（走到车旁边）']],
    pad: [[['左摇杆'], '移动'], [['右摇杆'], '看四周'], [['X'], '冲刺'], [['A'], '跳，按住滑翔'], [['Y'], '上车']],
    touch: { stick: '按住拖动 · 走路', look: '在这边拖动 · 看四周' },
  },
  drive: {
    kb: [[['W'], '油门'], [['S'], '刹车 · 倒车'], [['A', 'D'], '转向'], [['空格'], '手刹漂移'], [['Shift'], '氮气'], [['F'], '下车']],
    pad: [[['RT'], '油门'], [['LT'], '刹车 · 倒车'], [['左摇杆'], '转向'], [['A'], '手刹'], [['X'], '氮气'], [['Y'], '下车']],
    touch: { stick: '上推油门 · 下拉刹车 · 左右转向', look: '在这边拖动 · 看四周' },
  },
  fly: {
    kb: [[['W'], '推油门，在水面滑跑'], [['↓'], '到 130 公里/时后按住：拉起'], [['←', '→'], '横滚'], [['A', 'D'], '方向舵'], [['J'], '跳伞']],
    pad: [[['RT'], '推油门'], [['左摇杆'], '起速后往后拉：起飞 · 左右横滚'], [['RB'], '跳伞']],
    touch: { stick: '起速后往下拉：起飞 · 左右横滚', look: '在这边拖动 · 看四周' },
  },
  flyAir: {
    kb: [[['↑', '↓'], '压低 / 拉起机头'], [['←', '→'], '横滚'], [['A', 'D'], '方向舵'], [['W', 'S'], '油门'], [['J'], '跳伞']],
    pad: [[['左摇杆'], '俯仰和横滚'], [['RT', 'LT'], '油门'], [['RB'], '跳伞']],
    touch: { stick: '前推俯冲 · 后拉抬头 · 左右横滚', look: '在这边拖动 · 看四周' },
  },
  dive: {
    kb: [[['W'], '向前冲'], [['S'], '减速'], [['A', 'D'], '转向'], [['空格'], '开伞']],
    pad: [[['左摇杆'], '方向'], [['A'], '开伞']],
    touch: { stick: '拖动控制方向', look: '在这边拖动 · 看四周' },
  },
};
const MODE_CN = { walk: '步行', drive: '驾驶', fly: '水上飞机', flyAir: '飞行', dive: '跳伞' };
/** HTML for the controls card of a mode, for a keyboard or a gamepad. */
export function keysHTML(mode, dev) {
  const t = KEYTIPS[mode]; if (!t) return '';
  const d = dev === 'pad' ? 'pad' : 'kb', rows = t[d] || t.kb;
  const foot = d === 'pad' ? `${cap('Menu', 'pad')}菜单　${cap('View', 'pad')}地图` : `${cap('H', 'kb')}显示 / 收起　${cap('Esc', 'kb')}菜单　${cap('M', 'kb')}地图`;
  return `<div class="kt">${MODE_CN[mode] || ''} · 操作</div>` + rows.map(([ks, label]) => `<div class="kr"><span class="kk">${ks.map((k) => cap(k, d)).join('')}</span><span>${label}</span></div>`).join('') + `<div class="kf">${foot}</div>`;
}

// ---------------------------------------------------------------------------------------------------------------
// Controls reference: one table per mode, keyboard and gamepad side by side
const K = (...k) => k.map((x) => `<span class="key">${x}</span>`).join('');
const CONTROLS = {
  '步行': [['移动', K('W', 'A', 'S', 'D'), '左摇杆'], ['看四周', '移动鼠标（先点击画面）', '右摇杆'], ['冲刺', K('Shift'), K('X')], ['跳 · 空中再按扇翅膀', K('空格'), K('A')], ['滑翔', '按住 ' + K('空格'), '按住 ' + K('A')],
    ['上车 / 下车', K('F') + ' 或 ' + K('E'), K('Y')], ['把车叫过来', K('R'), '十字键 ↓'], ['吼叫', K('B'), K('B')], ['跳舞', K('X'), '十字键 ←'], ['镜头远近', '滚轮 或 ' + K('C'), K('LB')]],
  '驾驶': [['油门 / 刹车倒车', K('W') + ' / ' + K('S'), 'RT / LT'], ['转向', K('A') + ' / ' + K('D'), '左摇杆'], ['手刹（漂移）', K('空格'), K('A')], ['氮气加速', K('Shift'), K('X')],
    ['下车', K('F') + ' 或 ' + K('E'), K('Y')], ['喇叭', K('B'), K('B')], ['看四周', '移动鼠标', '右摇杆'], ['切换镜头', K('C'), K('LB')], ['回到车道上', K('R'), '十字键 ↓']],
  '飞行': [['油门 加 / 减', K('W') + ' / ' + K('S'), 'RT / LT'], ['拉起 / 压低机头', K('↓') + ' / ' + K('↑'), '左摇杆 后 / 前'], ['横滚', K('←') + ' / ' + K('→'), '左摇杆 左右'], ['方向舵', K('A') + ' / ' + K('D'), '—'],
    ['起飞', '油门推满，到约 130 公里/时后按住 ' + K('↓'), 'RT 推满后拉左摇杆'], ['跳伞', K('J'), K('RB')], ['切换镜头', K('C'), K('LB')], ['回到开车', K('G'), '暂停菜单']],
  '跳伞': [['向前冲 / 减速', K('W') + ' / ' + K('S'), '左摇杆 前 / 后'], ['转向', K('A') + ' / ' + K('D'), '左摇杆 左右'], ['开伞', K('空格'), K('A')], ['开伞后刹车 / 着陆前拉平', K('S'), '左摇杆 后'],
    ['着陆后步行', K('空格'), K('A')], ['着陆后回到车上', K('Enter'), K('Y')], ['重新跳', K('R') + ' 或 ' + K('1') + '–' + K('5'), '—']],
  '通用': [['暂停菜单', K('Esc'), K('Menu')], ['地图 · 快速旅行', K('M') + ' 或 ' + K('Tab'), K('View')], ['换时间', K('T'), '十字键 ↑'], ['下雨 / 放晴', K('N'), '十字键 →'], ['慢动作', K('Z'), '—'],
    ['拍照模式', K('P'), '—'], ['显示 / 收起操作卡', K('H'), '—'], ['隐藏界面', K('U'), '—'], ['帧率显示', K('O'), '—']],
};
export function showControls(mode) {
  const tabs = $('ctl-tabs'), table = $('ctl-table'), names = Object.keys(CONTROLS);
  const first = { walk: '步行', drive: '驾驶', fly: '飞行', dive: '跳伞' }[mode] || '步行';
  const render = (n) => {
    table.innerHTML = `<tr><td></td><td><b>键盘 + 鼠标</b></td><td><b>手柄</b></td></tr>` + CONTROLS[n].map(([a, k, p]) => `<tr><td>${a}</td><td>${k}</td><td>${p}</td></tr>`).join('');
    for (const b of tabs.children) b.setAttribute('aria-pressed', b.textContent === n);
  };
  tabs.innerHTML = ''; for (const n of names) { const b = document.createElement('button'); b.type = 'button'; b.className = 'chip'; b.textContent = n; b.onclick = () => render(n); tabs.appendChild(b); }
  render(first);
}

// ---------------------------------------------------------------------------------------------------------------
/** Full-screen map: the street grid, landmarks, you, your car, the objective; click to fast-travel. */
export const PLACES = [
  { name: "海滨 · Pudding's Boba 奶茶店", x: -14.5, z: 558.5, h: -1.75, foot: true },
  { name: '西雅图中心 · 太空针塔', x: 305, z: -5, h: 2.6, foot: true },
  { name: 'Kerry Park 观景台', x: 150, z: -682.5, h: 0, foot: true },
  { name: '市中心 · 4th Ave', x: 409.3, z: 700, h: 0.2, foot: true },
  { name: '贝尔敦', x: 308.6, z: 400, h: 0, foot: true },
  { name: '先锋广场', x: 191, z: 1492, h: 0.3, foot: true },
  { name: '安妮女王山 住宅区', x: 108.8, z: -800, h: 0, foot: true },
  { name: 'Emerald Books 书店', x: -14.5, z: 1092.5, h: -1.75, foot: true },
];
export class MapView {
  constructor(canvas, onTravel) {
    this.cv = canvas; this.ctx = canvas.getContext('2d'); this.onTravel = onTravel; this.st = null;
    this.box = { x0: -420, x1: 1020, z0: -1100, z1: 1790 }; this.zoom = 2.2; this.cx = 400; this.cz = 300; this.reset = true;
    // wheel to zoom, drag to pan, a click that did not drag travels there
    let down = null;
    canvas.addEventListener('wheel', (e) => { e.preventDefault(); this.zoom = Math.min(7, Math.max(1, this.zoom * (e.deltaY > 0 ? 0.88 : 1.14))); this.draw(this.st); }, { passive: false });
    canvas.addEventListener('pointerdown', (e) => { down = { x: e.clientX, y: e.clientY, moved: 0 }; canvas.setPointerCapture?.(e.pointerId); });
    canvas.addEventListener('pointermove', (e) => {
      if (!down) return; const dx = e.clientX - down.x, dy = e.clientY - down.y; down.x = e.clientX; down.y = e.clientY; down.moved += Math.abs(dx) + Math.abs(dy);
      this.cx -= dx * this.d / this.s; this.cz -= dy * this.d / this.s; this.draw(this.st);
    });
    canvas.addEventListener('pointerup', (e) => {
      const d = down; down = null; if (!d || d.moved > 6) return;
      const r = canvas.getBoundingClientRect(), [x, z] = this.toWorld(e.clientX - r.left, e.clientY - r.top);
      if (x > -40 && x < 860 && z > -1000 && z < 1720) this.onTravel({ name: '地图上的这个位置', x, z, street: true });
    });
  }
  zoomBy(f) { this.zoom = Math.min(7, Math.max(1, this.zoom * f)); this.draw(this.st); }
  centerMe() { if (this.st && this.st.me) { this.cx = this.st.me[0]; this.cz = this.st.me[1]; this.draw(this.st); } }
  fit() {
    const r = this.cv.getBoundingClientRect(), d = Math.min(devicePixelRatio || 1, 2);
    this.cv.width = Math.max(2, Math.round(r.width * d)); this.cv.height = Math.max(2, Math.round(r.height * d)); this.d = d;
    const b = this.box, W = this.cv.width, H = this.cv.height, s = Math.min(W / (b.x1 - b.x0), H / (b.z1 - b.z0)) * 0.94 * this.zoom;
    this.cx = Math.min(b.x1, Math.max(b.x0, this.cx)); this.cz = Math.min(b.z1, Math.max(b.z0, this.cz));
    this.s = s; this.ox = W / 2 - this.cx * s; this.oz = H / 2 - this.cz * s;
  }
  toScreen(x, z) { return [this.ox + x * this.s, this.oz + z * this.s]; }
  toWorld(px, py) { return [(px * this.d - this.ox) / this.s, (py * this.d - this.oz) / this.s]; }
  /** st: { me: [x, z, heading], car: [x, z], target, errand, races: [[x, z], ...] } */
  draw(st) {
    this.st = st;
    if (this.reset && st.me) {
      // open on you, but keep the city filling the frame: no half-screen of open bay when you stand on the waterfront
      this.reset = false; this.zoom = 1.7; this.cx = st.me[0]; this.cz = st.me[1]; this.fit();
      const hw = this.cv.width / 2 / this.s, hh = this.cv.height / 2 / this.s;
      const lim = (v, lo, hi, h) => (hi - lo < 2 * h ? (lo + hi) / 2 : Math.min(hi - h, Math.max(lo + h, v)));
      const inCity = st.me[0] > -160 && st.me[0] < 860 && st.me[1] > -1000 && st.me[1] < 1720;
      if (inCity) { this.cx = lim(st.me[0], -160, 860, hw); this.cz = lim(st.me[1], -1000, 1720, hh); }
    }
    this.fit();
    const c = this.ctx, s = this.s, W = this.cv.width, Hh = this.cv.height, P = (x, z) => this.toScreen(x, z);
    c.fillStyle = '#1a2127'; c.fillRect(0, 0, W, Hh);
    // water west of the seawall
    c.fillStyle = '#20455a'; const [wx] = P(SEA_X, 0); c.fillRect(0, 0, wx, Hh);
    // city blocks, park, Kerry Park
    const [bx0, bz0] = P(-12, stZ(0) - 12), [bx1, bz1] = P(812, stZ(N_ST - 1) + 12);
    c.fillStyle = '#2b333a'; c.fillRect(bx0, bz0, bx1 - bx0, bz1 - bz0);
    const [px0, pz0] = P(PARK.x0 + 11, PARK.z0 + 11), [px1, pz1] = P(PARK.x1 - 11, PARK.z1 - 11);
    c.fillStyle = '#2f5a35'; c.fillRect(px0, pz0, px1 - px0, pz1 - pz0);
    const [kx0, kz0] = P(111, -709), [kx1, kz1] = P(189, -611); c.fillRect(kx0, kz0, kx1 - kx0, kz1 - kz0);
    // streets
    c.strokeStyle = '#59636b'; c.lineWidth = Math.max(2, 13 * s);
    c.beginPath();
    for (let k = 0; k < N_AVE; k++) { const [x, z0] = P(aveX(k), stZ(0)), [, z1] = P(0, stZ(N_ST - 1)); c.moveTo(x, z0); c.lineTo(x, z1); }
    for (let j = 0; j < N_ST; j++) { const [x0, z] = P(0, stZ(j)), [x1] = P(800, 0); c.moveTo(x0, z); c.lineTo(x1, z); }
    c.stroke();
    // avenue names along the top, district names over the blocks
    const fs = Math.max(11, Math.round(12 * this.d));
    c.font = `500 ${fs}px "Barlow Semi Condensed","Noto Sans SC",sans-serif`; c.fillStyle = 'rgba(243,239,230,0.55)'; c.textAlign = 'center';
    for (let k = 0; k < N_AVE; k++) { const [x, z] = P(aveX(k), stZ(0) - 26); c.save(); c.translate(x, z); c.rotate(-Math.PI / 2); c.textAlign = 'left'; c.fillText(AVE_NAMES[k], 0, fs * 0.35); c.restore(); }
    c.font = `700 ${Math.round(fs * 1.35)}px "Noto Sans SC",sans-serif`; c.fillStyle = 'rgba(243,239,230,0.34)';
    for (const [t, x, z] of [['安妮女王山', 520, -820], ['西雅图中心', 350, 60], ['贝尔敦', 300, 300], ['市中心', 450, 900], ['先锋广场', 400, 1580], ['艾略特湾', -260, 300]]) { const [sx, sz] = P(x, z); c.fillText(t, sx, sz); }
    // landmarks
    const mark = (x, z, col, r, label) => { const [sx, sz] = P(x, z); c.fillStyle = col; c.beginPath(); c.arc(sx, sz, r * this.d, 0, 6.2832); c.fill(); if (label) { c.font = `600 ${fs}px "Noto Sans SC",sans-serif`; c.fillStyle = '#f3efe6'; c.textAlign = 'left'; c.fillText(label, sx + r * this.d + 5, sz + fs * 0.35); } };
    mark(NEEDLE.x, NEEDLE.z, '#ffb454', 7, '太空针塔'); mark(WHEEL.x, WHEEL.z, '#8fd0e8', 6, '摩天轮'); mark(KERRY.x, KERRY.z, '#bfe3a0', 6, 'Kerry Park');
    for (const sh of SHOPS) mark(sh.x, sh.z, '#e8c63a', 4, null);
    c.fillStyle = 'rgba(243,239,230,0.5)'; c.textAlign = 'center'; const [rx, rz] = P(200, 1760); c.fillText('↓ 雷尼尔山 约 13 公里', rx, rz);
    for (const r of st.races || []) mark(r[0], r[1], '#9fe8ff', 5, null);
    if (st.errand) mark(st.errand[0], st.errand[1], '#ffb326', 7, null);
    if (st.car) mark(st.car[0], st.car[1], '#d7263d', 6, null);
    if (st.target) { const [tx, tz] = P(st.target[0], st.target[1]); c.strokeStyle = '#ff6a3d'; c.lineWidth = 3 * this.d; c.beginPath(); c.arc(tx, tz, 11 * this.d, 0, 6.2832); c.stroke(); mark(st.target[0], st.target[1], '#ff6a3d', 4, null); }
    // you
    if (st.me) {
      const [mx, mz] = P(st.me[0], st.me[1]), h = st.me[2], d = this.d;
      c.save(); c.translate(mx, mz); c.rotate(-h + Math.PI); c.fillStyle = '#f3efe6'; c.strokeStyle = '#000'; c.lineWidth = 2 * d;
      c.beginPath(); c.moveTo(0, -12 * d); c.lineTo(9 * d, 10 * d); c.lineTo(0, 5 * d); c.lineTo(-9 * d, 10 * d); c.closePath(); c.fill(); c.stroke(); c.restore();
      // "you" tag, so the arrow cannot be mistaken for a landmark
      c.font = `700 ${Math.round(fs * 1.05)}px "Noto Sans SC",sans-serif`; const tw = c.measureText('你在这里').width + 12 * d;
      c.fillStyle = 'rgba(243,239,230,0.95)'; c.beginPath(); c.roundRect?.(mx - tw / 2, mz + 16 * d, tw, fs * 1.6, 4 * d); c.fill();
      c.fillStyle = '#0a0d10'; c.textAlign = 'center'; c.fillText('你在这里', mx, mz + 16 * d + fs * 1.15);
    }
  }
}
