// Heads-up display: speed, clock, district/street toast, rotating radar.
import { district, AVE_NAMES, aveX, stZ, N_AVE, N_ST, PARK, NEEDLE, WHEEL, KERRY, SEA_X, ROAD_HALF } from './world.js';

export const ST_NAMES = ['W Lee St', 'W Comstock St', 'W Highland Dr', 'W Prospect St', 'Aloha St', 'Roy St', 'Mercer St', 'Harrison St', 'Thomas St', 'Denny Way', 'Vine St', 'Battery St', 'Bell St', 'Lenora St', 'Stewart St', 'Pine St', 'Pike St', 'Union St', 'Seneca St', 'Madison St', 'Columbia St', 'James St', 'Yesler Way'];
const $ = (id) => document.getElementById(id);

export class Hud {
  constructor() {
    this.spd = $('spd'); this.gear = $('gear'); this.clock = $('clock'); this.sky = $('sky'); this.dist = $('district'); this.distName = $('dname'); this.street = $('street');
    this.cv = $('radar-cv'); this.ctx = this.cv.getContext('2d'); this.lastDistrict = ''; this.lastStreet = ''; this.tick = 0; this.toastT = 0;
    this.hint = $('hint'); this.hintT = 0;
  }
  say(text, secs = 3.5) { this.hint.textContent = text; this.hint.classList.add('on'); this.hintT = secs; }
  update(dt, p, atm, presetName) {
    const mph = Math.round(Math.abs(p.vf) * 2.237);
    if (mph !== this._mph) { this._mph = mph; this.spd.textContent = mph; }
    const g = p.vf < -0.5 ? 'R' : Math.abs(p.vf) < 0.3 ? 'N' : 'D';
    if (g !== this._g) { this._g = g; this.gear.textContent = g; }
    if ((this.tick++ & 15) === 0) {
      const h = Math.floor(atm.hour), m = Math.floor((atm.hour - h) * 60);
      this.clock.textContent = `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
      this.sky.textContent = atm.rain > 0.5 ? 'Rain' : presetName;
      const d = district(p.pos.x, p.pos.z);
      // nearest road name
      const k = Math.round(p.pos.x / 100), j = Math.round((p.pos.z - stZ(0)) / 120);
      const da = Math.abs(p.pos.x - aveX(k)), ds = Math.abs(p.pos.z - stZ(j));
      let st = '';
      if (Math.min(da, ds) < ROAD_HALF + 4) {
        const an = AVE_NAMES[Math.max(0, Math.min(N_AVE - 1, k))], sn = ST_NAMES[Math.max(0, Math.min(N_ST - 1, j))];
        st = da < ROAD_HALF && ds < ROAD_HALF ? `${an} & ${sn}` : da < ds ? an : sn;
      }
      if (st && st !== this.lastStreet) { this.lastStreet = st; this.street.textContent = st; }
      if (d !== this.lastDistrict) {
        this.lastDistrict = d; this.distName.textContent = d; this.dist.classList.remove('on'); void this.dist.offsetWidth; this.dist.classList.add('on'); this.toastT = 4.5;
      }
    }
    if (this.toastT > 0) { this.toastT -= dt; if (this.toastT <= 0) this.dist.classList.remove('on'); }
    if (this.hintT > 0) { this.hintT -= dt; if (this.hintT <= 0) this.hint.classList.remove('on'); }
    if ((this.tick & 1) === 0) this.radar(p);
  }
  radar(p) {
    const c = this.ctx, S = this.cv.width, R = S / 2, sc = S / 420;
    const fx = Math.sin(p.heading), fz = Math.cos(p.heading), rx = -fz, rz = fx;
    c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, S, S);
    c.save(); c.beginPath(); c.arc(R, R, R - 2, 0, 6.2832); c.clip();
    c.fillStyle = 'rgba(16,20,24,0.78)'; c.fillRect(0, 0, S, S);
    const cy = R * 1.25;
    c.setTransform(sc * rx, -sc * fx, sc * rz, -sc * fz, R - sc * (p.pos.x * rx + p.pos.z * rz), cy + sc * (p.pos.x * fx + p.pos.z * fz));
    c.fillStyle = 'rgba(52,96,120,0.85)'; c.fillRect(-4000, -3000, 4000 + SEA_X, 8000);
    c.fillStyle = 'rgba(60,104,62,0.75)'; c.fillRect(PARK.x0 + 11, PARK.z0 + 11, PARK.x1 - PARK.x0 - 22, PARK.z1 - PARK.z0 - 22);
    c.fillRect(111, -709, 78, 98);
    c.strokeStyle = 'rgba(214,208,196,0.55)'; c.lineWidth = 15; c.beginPath();
    const x0 = p.pos.x - 330, x1 = p.pos.x + 330, z0 = p.pos.z - 330, z1 = p.pos.z + 330;
    for (let k = 0; k < N_AVE; k++) { const x = aveX(k); if (x < x0 || x > x1) continue;
      if (k === 3 || k === 4) { c.moveTo(x, stZ(0)); c.lineTo(x, PARK.z0); c.moveTo(x, PARK.z1); c.lineTo(x, stZ(N_ST - 1)); } else { c.moveTo(x, stZ(0)); c.lineTo(x, stZ(N_ST - 1)); } }
    for (let j = 0; j < N_ST; j++) { const z = stZ(j); if (z < z0 || z > z1) continue;
      if (j === 7 || j === 8) { c.moveTo(0, z); c.lineTo(PARK.x0, z); c.moveTo(PARK.x1, z); c.lineTo(800, z); } else { c.moveTo(0, z); c.lineTo(800, z); } }
    c.stroke();
    c.strokeStyle = 'rgba(255,180,84,0.8)'; c.lineWidth = 5; c.beginPath(); c.moveTo(500, -60); c.lineTo(500, 880); c.stroke();
    // landmarks
    const mark = (x, z, col, r) => { c.fillStyle = col; c.beginPath(); c.arc(x, z, r, 0, 6.2832); c.fill(); };
    mark(NEEDLE.x, NEEDLE.z, '#ffb454', 17); mark(NEEDLE.x, NEEDLE.z, '#1a1d20', 8);
    mark(WHEEL.x, WHEEL.z, '#8fd0e8', 13); mark(KERRY.x, KERRY.z, '#bfe3a0', 10);
    c.setTransform(1, 0, 0, 1, 0, 0);
    // player arrow
    c.fillStyle = '#f3efe6'; c.strokeStyle = 'rgba(0,0,0,0.6)'; c.lineWidth = 2;
    c.beginPath(); c.moveTo(R, cy - 15); c.lineTo(R + 10, cy + 11); c.lineTo(R, cy + 5); c.lineTo(R - 10, cy + 11); c.closePath(); c.fill(); c.stroke();
    c.restore();
    // north tick on the rim
    const na = Math.atan2(-(0 * rx + -1 * rz), (0 * fx + -1 * fz));
    c.fillStyle = '#ffb454'; c.font = `600 ${Math.round(S * 0.085)}px "Barlow Semi Condensed", sans-serif`; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText('N', R - Math.sin(na) * (R - 15), R - Math.cos(na) * (R - 15));
  }
}
