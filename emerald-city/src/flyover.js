// "Fly over Seattle": a scripted FPV-drone flight. It dives off Elliott Bay onto the Space Needle,
// corkscrews down around the saucer, threads the canyon of 4th Avenue, pulls up into a barrel roll,
// skims the bay past the waterfront lights and ends on the skyline with Rainier behind it.
// The clock runs from late afternoon through golden hour into night while it flies.
import * as THREE from 'three';
import { H, NEEDLE } from './world.js';

const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

export function createFlyover() {
  const nb = H(NEEDLE.x, NEEDLE.z);
  const K = [];
  const key = (t, x, y, z) => K.push({ t, p: new THREE.Vector3(x, y, z) });
  // above ground: the city climbs from the water toward the east
  const ag = (t, x, z, h) => key(t, x, H(x, z) + h, z);

  // A: high over the bay at the start of golden hour, diving east onto the Needle
  key(0, -820, 300, -330);
  key(3.2, -470, 250, -210);
  key(6.0, -120, 215, -110);
  // B: corkscrew one and a half turns down around the saucer, always facing it
  const R = 62, B0 = 7.2, B1 = 17.6;
  for (let i = 0; i <= 13; i++) {
    const e = i / 13, a = Math.PI + e * Math.PI * 3;
    key(B0 + e * (B1 - B0), NEEDLE.x + Math.cos(a) * R * (1 - 0.12 * e), nb + 196 - 118 * smooth(0, 1, e), NEEDLE.z + Math.sin(a) * R * (1 - 0.12 * e));
  }
  // C: out of the spiral heading south, dropping into 4th Avenue where Seattle Center ends
  ag(19.4, 403, 60, 52);
  ag(20.8, 400, 170, 34);
  // D: the canyon run between the towers, low and fast
  ag(23.5, 400, 450, 30);
  ag(26.2, 400, 730, 28);
  ag(28.9, 400, 1010, 30);
  ag(31.0, 400, 1220, 40);
  // E: pull up hard over Pioneer Square and roll, turning west for the bay
  key(33.0, 370, 190, 1400);
  key(35.0, 200, 260, 1460);
  key(37.2, -60, 150, 1380);
  // F: down to the water and north along the waterfront, a few metres off the waves
  key(39.4, -230, 20, 1220);
  key(41.6, -262, 11, 960);
  key(44.0, -262, 10, 640);
  key(46.2, -270, 13, 330);
  // G: climb away north up the bay, turning round to look back: the skyline, and Rainier standing over it
  key(48.6, -360, 40, -150);
  key(51.4, -420, 85, -700);
  key(55.0, -450, 120, -1250);
  key(60.0, -460, 135, -1600);
  const END = 60;

  // cubic Hermite through the keys, tangents from the neighbours: smooth speed through uneven spacing
  const _a = new THREE.Vector3(), _b = new THREE.Vector3();
  const tan = (i, out) => {
    const p = K[Math.max(0, i - 1)], n = K[Math.min(K.length - 1, i + 1)];
    return out.copy(n.p).sub(p.p).divideScalar(Math.max(1e-3, n.t - p.t));
  };
  function pos(t, out) {
    t = Math.min(END, Math.max(0, t));
    let i = 0; while (i < K.length - 2 && K[i + 1].t < t) i++;
    const k0 = K[i], k1 = K[i + 1], h = k1.t - k0.t, s = (t - k0.t) / h;
    const s2 = s * s, s3 = s2 * s;
    tan(i, _a).multiplyScalar(h); tan(i + 1, _b).multiplyScalar(h);
    return out.copy(k0.p).multiplyScalar(2 * s3 - 3 * s2 + 1)
      .addScaledVector(_a, s3 - 2 * s2 + s)
      .addScaledVector(k1.p, -2 * s3 + 3 * s2)
      .addScaledVector(_b, s3 - s2);
  }

  // where the camera looks besides straight ahead
  const FOCUS = [
    { t0: 4.5, t1: 17.4, w: 0.72, p: new THREE.Vector3(NEEDLE.x, nb + 128, NEEDLE.z) },
    { t0: 39.0, t1: 46.5, w: 0.55, p: new THREE.Vector3(60, 60, 820) },
    { t0: 47.6, t1: END + 1, w: 1.0, p: new THREE.Vector3(300, 360, 2800) },
  ];
  const CAPTIONS = [
    { t0: 0.6, t1: 5.2, a: '飞越西雅图', b: 'EMERALD CITY' },
    { t0: 8.5, t1: 13.5, a: '太空针塔', b: 'SPACE NEEDLE · 184 M' },
    { t0: 22.0, t1: 26.5, a: '第四大道', b: 'DOWNTOWN' },
    { t0: 40.0, t1: 44.5, a: '艾略特湾', b: 'ELLIOTT BAY' },
    { t0: 51.5, t1: 59.5, a: '雷尼尔山', b: 'MOUNT RAINIER · 4392 M' },
  ];

  const p0 = new THREE.Vector3(), pm = new THREE.Vector3(), pp = new THREE.Vector3(), v = new THREE.Vector3(), acc = new THREE.Vector3();
  const look = new THREE.Vector3(), right = new THREE.Vector3(), tmp = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0);
  const st = { roll: 0, ready: false };

  /** Camera state at time t (seconds). dt only smooths the bank. */
  function sample(t, dt) {
    pos(t, p0);
    const e = 0.06;
    pos(t - e, pm); pos(t + e, pp);
    v.copy(pp).sub(pm).divideScalar(2 * e);
    acc.copy(pp).add(pm).addScaledVector(p0, -2).divideScalar(e * e);
    const speed = v.length();
    look.copy(v).normalize();
    for (const f of FOCUS) {
      const w = f.w * smooth(f.t0, f.t0 + 1.6, t) * (1 - smooth(f.t1 - 1.2, f.t1, t));
      if (w > 0) { tmp.copy(f.p).sub(p0).normalize(); look.lerp(tmp, w).normalize(); }
    }
    // a racing drone banks into every turn: roll with the sideways pull, against gravity
    right.crossVectors(look, UP).normalize();
    let bank = -Math.atan2(acc.dot(right), 9.8 + acc.y) * 0.85;
    bank = Math.max(-1.25, Math.min(1.25, bank));
    // and one barrel roll at the top of the climb
    bank += Math.PI * 2 * smooth(32.2, 36.2, t);   // four seconds: fast enough to thrill, slow enough to read the city through the blur
    // the ending settles level
    bank *= 1 - smooth(50, 54, t);
    if (!st.ready) { st.roll = bank; st.ready = true; }
    st.roll += (bank - st.roll) * Math.min(1, (dt || 1 / 60) * 7);
    const fov = (62 + Math.min(16, speed * 0.16)) * (1 - smooth(50, 56, t)) + 44 * smooth(50, 56, t);
    // the clock: golden hour at the Needle, dusk in the canyon, night on the water
    // ending in the blue hour, not full night: the city is lit and Rainier still stands out against the afterglow
    // (it holds at about six degrees below the horizon: the city lights are full on, and Rainier's summit is still in
    // its rose afterglow for the closing shot. Past nine degrees the alpenglow is gone and the mountain went to slate)
    const hour = 17.4 + 2.0 * smooth(0, 20, t) + 0.15 * smooth(20, 44, t);
    let cap = null;
    for (const c of CAPTIONS) if (t > c.t0 && t < c.t1) cap = { a: c.a, b: c.b, o: smooth(c.t0, c.t0 + 0.8, t) * (1 - smooth(c.t1 - 0.8, c.t1, t)) };
    return { pos: p0, look, roll: st.roll, fov, hour, speed, cap };
  }
  return { END, sample, pos, reset() { st.ready = false; } };
}
