// Heads-up display: speed, clock, district/street toast, rotating radar.
import { H, district, AVE_NAMES, aveX, stZ, N_AVE, N_ST, PARK, NEEDLE, WHEEL, KERRY, SEA_X, ROAD_HALF, RAINIER } from './world.js';

export const ST_NAMES = ['W Lee St', 'W Comstock St', 'W Highland Dr', 'W Prospect St', 'Aloha St', 'Roy St', 'Mercer St', 'Harrison St', 'Thomas St', 'Denny Way', 'Vine St', 'Battery St', 'Bell St', 'Lenora St', 'Stewart St', 'Pine St', 'Pike St', 'Union St', 'Seneca St', 'Madison St', 'Columbia St', 'James St', 'Yesler Way'];
const $ = (id) => document.getElementById(id);
const CN = { 'Queen Anne': '安妮女王山', 'Seattle Center': '西雅图中心', Waterfront: '海滨', Belltown: '贝尔敦', Downtown: '市中心', 'Pioneer Square': '先锋广场',
  'Mount Rainier': '雷尼尔山', 'Elliott Bay': '艾略特湾', 'Puget Sound': '普吉特湾', 'Pierce County': '皮尔斯县', 'King County': '金县' };

export class Hud {
  constructor() {
    this.spd = $('spd'); this.gear = $('gear'); this.clock = $('clock'); this.sky = $('sky'); this.dist = $('area'); this.distName = $('dname'); this.distEn = $('dname-en'); this.street = $('street');
    this.stats = $('stats'); this.speedo = $('speedo');
    this.cv = $('radar-cv'); this.ctx = this.cv.getContext('2d'); this.lastDistrict = ''; this.lastStreet = ''; this.tick = 0; this.toastT = 0;
    this.hint = $('help'); this.hintT = 0; this.unit = $('unit'); this.sub = $('sub');
    this.tdist = $('tdist'); this.keysEl = $('keys'); this.keysT = 0; this.keysOn = false; this.keysPinned = false;
  }
  /** The controls card. secs = 0 keeps it up until hideKeys(). */
  keys(html, secs = 12) {
    if (html) this.keysEl.innerHTML = html;
    this.keysEl.classList.add('has'); requestAnimationFrame(() => requestAnimationFrame(() => { if (this.keysOn) this.keysEl.classList.add('on'); }));
    this.keysOn = true; this.keysPinned = secs === 0; this.keysT = secs;
  }
  hideKeys() {
    this.keysOn = false; this.keysPinned = false; this.keysEl.classList.remove('on');
    setTimeout(() => { if (!this.keysOn) this.keysEl.classList.remove('has'); }, 400);
  }
  /** A line in the help box, top-left. */
  say(text, secs = 4) { this.hint.textContent = String(text).split(' · ').join('\u00a0· '); this.hint.classList.add('on'); this.hintT = secs; }
  /** o: { x, z, heading, big, unit, chip, sub, air, range } */
  update(dt, o, atm, presetName) {
    const show = o.big !== null && o.big !== undefined;
    if (show !== this._show) { this._show = show; this.speedo.classList.toggle('hide', !show); }
    if (show && o.big !== this._big) { this._big = o.big; this.spd.textContent = o.big; }
    const sk = (o.stats || []).map((x) => x.join('|')).join('/');
    if (sk !== this._stats) { this._stats = sk; this.stats.innerHTML = (o.stats || []).map(([c, t]) => `<span class="${c}">${t}</span>`).join(''); }
    if (o.chip !== this._g) { this._g = o.chip; this.gear.textContent = o.chip; }
    if (o.unit !== this._unit) { this._unit = o.unit; this.unit.textContent = o.unit; }
    if (o.sub !== this._sub) { this._sub = o.sub; this.sub.textContent = o.sub || ''; }
    if ((this.tick++ & 15) === 0) {
      const h = Math.floor(atm.hour), m = Math.floor((atm.hour - h) * 60);
      this.clock.textContent = `${h}:${String(m).padStart(2, '0')}`;
      this.sky.textContent = atm.rain > 0.5 ? '下雨' : presetName;
      let d = district(o.x, o.z), st = '';
      const inCity = o.x > -40 && o.x < 860 && o.z > -1000 && o.z < 1720;
      if (!inCity) { const dr = Math.hypot(o.x - RAINIER.x, o.z - RAINIER.z); d = dr < RAINIER.r * 0.78 ? 'Mount Rainier' : H(o.x, o.z) < -1 ? (o.x > -2500 && o.z < 2600 ? 'Elliott Bay' : 'Puget Sound') : o.z > 4500 ? 'Pierce County' : 'King County'; }
      else if (!o.air) {
        const k = Math.round(o.x / 100), j = Math.round((o.z - stZ(0)) / 120);
        const da = Math.abs(o.x - aveX(k)), ds = Math.abs(o.z - stZ(j));
        if (Math.min(da, ds) < ROAD_HALF + 4) {
          const an = AVE_NAMES[Math.max(0, Math.min(N_AVE - 1, k))], sn = ST_NAMES[Math.max(0, Math.min(N_ST - 1, j))];
          st = da < ROAD_HALF && ds < ROAD_HALF ? `${an} & ${sn}` : da < ds ? an : sn;
        }
      }
      if (o.air) st = o.label || '';
      if (st !== this.lastStreet) { this.lastStreet = st; this.street.textContent = st; }
      if (d !== this.lastDistrict) {
        if (this.quiet) { this.quiet = false; this.lastDistrict = d; } else {
        this.lastDistrict = d; this.distName.textContent = CN[d] || d; this.distEn.textContent = CN[d] ? d : ''; this.dist.classList.remove('on'); void this.dist.offsetWidth; this.dist.classList.add('on'); this.toastT = 3.5; }
      }
    }
    if (this.toastT > 0) { this.toastT -= dt; if (this.toastT <= 0) this.dist.classList.remove('on'); }
    if (this.hintT > 0) { this.hintT -= dt; if (this.hintT <= 0) this.hint.classList.remove('on'); }
    if (this.keysOn && !this.keysPinned) { this.keysT -= dt; if (this.keysT <= 0) this.hideKeys(); }
    if ((this.tick & 1) === 0) this.radar(o);
    if ((this.tick & 7) === 0) {
      // how far the objective is, under the radar
      let t = '';
      if (o.target) { const d = Math.hypot(o.target[0] - o.x, o.target[1] - o.z); t = d < 1000 ? `目标 ${Math.max(10, Math.round(d / 10) * 10)} 米` : `目标 ${(d / 1000).toFixed(1)} 公里`; }
      if (t !== this._td) { this._td = t; this.tdist.textContent = t; }
    }
  }
  radar(o) {
    const p = { pos: { x: o.x, z: o.z }, heading: o.heading };
    const c = this.ctx, S = this.cv.width, R = S / 2, range = o.range || 420, sc = S / range;
    const fx = Math.sin(p.heading), fz = Math.cos(p.heading), rx = -fz, rz = fx;
    c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, S, S);
    c.save(); c.beginPath(); c.arc(R, R, R - 2, 0, 6.2832); c.clip();
    c.fillStyle = 'rgba(16,20,24,0.78)'; c.fillRect(0, 0, S, S);
    const cy = R * 1.25;
    c.setTransform(sc * rx, -sc * fx, sc * rz, -sc * fz, R - sc * (p.pos.x * rx + p.pos.z * rz), cy + sc * (p.pos.x * fx + p.pos.z * fz));
    c.fillStyle = 'rgba(52,96,120,0.85)'; c.beginPath(); c.moveTo(-40000, -40000); c.lineTo(SEA_X - 2400, -40000); c.lineTo(SEA_X - 2400, -2900); c.lineTo(SEA_X, -1150); c.lineTo(SEA_X, 2500); c.lineTo(SEA_X - 11000, 5600); c.lineTo(-40000, 5600); c.closePath(); c.fill();
    c.fillStyle = 'rgba(60,104,62,0.75)'; c.fillRect(PARK.x0 + 11, PARK.z0 + 11, PARK.x1 - PARK.x0 - 22, PARK.z1 - PARK.z0 - 22);
    c.fillRect(111, -709, 78, 98);
    // the street grid's blocks, a shade lighter than open ground so the city reads as a place
    c.fillStyle = 'rgba(44,50,58,0.9)'; c.fillRect(-12, stZ(0) - 12, 824, stZ(N_ST - 1) - stZ(0) + 24);
    const lw = Math.max(15, range / 55);
    c.strokeStyle = 'rgba(214,208,196,0.55)'; c.lineWidth = lw; c.beginPath();
    const vr = range * 0.8, x0 = p.pos.x - vr, x1 = p.pos.x + vr, z0 = p.pos.z - vr, z1 = p.pos.z + vr;
    for (let k = 0; k < N_AVE; k++) { const x = aveX(k); if (x < x0 || x > x1) continue;
      if (k === 3 || k === 4) { c.moveTo(x, stZ(0)); c.lineTo(x, PARK.z0); c.moveTo(x, PARK.z1); c.lineTo(x, stZ(N_ST - 1)); } else { c.moveTo(x, stZ(0)); c.lineTo(x, stZ(N_ST - 1)); } }
    if (range < 2600) for (let j = 0; j < N_ST; j++) { const z = stZ(j); if (z < z0 || z > z1) continue;
      if (j === 7 || j === 8) { c.moveTo(0, z); c.lineTo(PARK.x0, z); c.moveTo(PARK.x1, z); c.lineTo(800, z); } else { c.moveTo(0, z); c.lineTo(800, z); } }
    c.stroke();
    if (range < 2600) { c.strokeStyle = 'rgba(255,180,84,0.8)'; c.lineWidth = lw / 3; c.beginPath(); c.moveTo(500, -60); c.lineTo(500, 880); c.stroke(); }
    const k2 = Math.max(1, range / 420);
    // GPS: a route along the streets to the objective (down this avenue, along the street nearest the target, up its avenue)
    if (o.target) {
      const snapA = (x) => Math.max(0, Math.min(800, Math.round(x / 100) * 100));
      const snapS = (z) => stZ(Math.max(0, Math.min(N_ST - 1, Math.round((z - stZ(0)) / (stZ(1) - stZ(0))))));
      const [tx, tz] = o.target, inG = (x, z) => x > -15 && x < 815 && z > stZ(0) - 15 && z < stZ(N_ST - 1) + 15;
      const pts = [[p.pos.x, p.pos.z]];
      if (inG(p.pos.x, p.pos.z)) {
        const onAve = Math.abs(p.pos.x - snapA(p.pos.x)) < Math.abs(p.pos.z - snapS(p.pos.z));
        const pa = snapA(onAve ? p.pos.x : tx), zs = snapS(tz), ta = snapA(tx);
        if (onAve) pts.push([pa, p.pos.z]); else pts.push([p.pos.x, snapS(p.pos.z)], [pa, snapS(p.pos.z)]);
        pts.push([pa, zs], [ta, zs], [ta, Math.max(stZ(0), Math.min(stZ(N_ST - 1), tz))]);
      }
      pts.push([tx, tz]);
      c.lineJoin = 'round'; c.lineCap = 'round';
      c.strokeStyle = 'rgba(0,0,0,0.55)'; c.lineWidth = lw * 0.9; c.beginPath(); pts.forEach(([x, z], i) => (i ? c.lineTo(x, z) : c.moveTo(x, z))); c.stroke();
      c.strokeStyle = '#ff7a3d'; c.lineWidth = lw * 0.55; c.stroke();
    }
    // landmarks
    const mark = (x, z, col, r) => { c.fillStyle = col; c.beginPath(); c.arc(x, z, r, 0, 6.2832); c.fill(); };
    mark(NEEDLE.x, NEEDLE.z, '#ffb454', 17 * k2); mark(NEEDLE.x, NEEDLE.z, '#1a1d20', 8 * k2);
    mark(WHEEL.x, WHEEL.z, '#8fd0e8', 13 * k2); mark(KERRY.x, KERRY.z, '#bfe3a0', 10 * k2);
    if (o.car) { mark(o.car[0], o.car[1], '#1a1d20', 13 * k2); mark(o.car[0], o.car[1], '#d7263d', 9 * k2); }
    if (o.target) { c.strokeStyle = '#ff6a3d'; c.lineWidth = 4 * k2; c.beginPath(); c.arc(o.target[0], o.target[1], 14 * k2, 0, 6.2832); c.stroke(); mark(o.target[0], o.target[1], '#ff6a3d', 5 * k2); }
    if (range > 3000) { c.fillStyle = '#e8eef2'; c.beginPath(); c.moveTo(RAINIER.x, RAINIER.z - 900); c.lineTo(RAINIER.x + 800, RAINIER.z + 600); c.lineTo(RAINIER.x - 800, RAINIER.z + 600); c.closePath(); c.fill(); }
    c.setTransform(1, 0, 0, 1, 0, 0);
    // player arrow
    c.fillStyle = '#f3efe6'; c.strokeStyle = 'rgba(0,0,0,0.6)'; c.lineWidth = 2;
    c.beginPath(); c.moveTo(R, cy - 15); c.lineTo(R + 10, cy + 11); c.lineTo(R, cy + 5); c.lineTo(R - 10, cy + 11); c.closePath(); c.fill(); c.stroke();
    c.restore();
    // a target beyond the edge of the map rides the rim
    if (o.target) {
      const tx = o.target[0] - p.pos.x, tz = o.target[1] - p.pos.z, dx = sc * (tx * rx + tz * rz), dy = cy - sc * (tx * fx + tz * fz) - R, d = Math.hypot(dx, dy);
      if (d > R * 0.9) { c.fillStyle = '#ff6a3d'; c.strokeStyle = 'rgba(0,0,0,0.65)'; c.lineWidth = 2; c.beginPath(); c.arc(R + dx / d * R * 0.9, R + dy / d * R * 0.9, S * 0.04, 0, 6.2832); c.fill(); c.stroke(); }
    }
    // north tick on the rim
    const na = Math.atan2(-(0 * rx + -1 * rz), (0 * fx + -1 * fz));
    c.fillStyle = '#ffb454'; c.font = `600 ${Math.round(S * 0.085)}px "Barlow Semi Condensed", sans-serif`; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText('N', R - Math.sin(na) * (R - 15), R - Math.cos(na) * (R - 15));
  }
}
