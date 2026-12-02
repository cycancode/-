// Pedestrians: one instanced citizen mesh, walk cycle and flailing done in the vertex shader,
// sidewalk routing with signal-obeying crossings, and slapstick (non-violent) reactions to the player's car.
import * as THREE from 'three';
import { MB, rng, lerp, clamp, smoothstep } from './util.js';
import { H, aveX, stZ, N_AVE, N_ST, inPark, NEEDLE, KERRY, RAINIER, SHOPS, groundHeight, colliderAt } from './world.js';
import { patch } from './atmosphere.js';
import { parseGLB, mergeByMaterial } from './glb.js';
import ASSETS from './assets.gen.js';
import { blobMaterial } from './car.js';

const ring = (y, rx, rz, cx = 0, cz = 0, n = 12) => { const r = []; for (let k = 0; k < n; k++) { const a = k / n * Math.PI * 2; r.push([cx + Math.cos(a) * rx, y, cz + Math.sin(a) * rz]); } return r; };

export function pedGeometry() {
  const mb = new MB({ aRig: 2 });
  const P = (limb, zone) => mb.set('aRig', limb, zone);
  const sph = new THREE.SphereGeometry(1, 12, 9);
  // legs: thigh, shin + shoe
  for (const [s, th, sh] of [[1, 5, 6], [-1, 7, 8]]) {
    const x = s * 0.092;
    P(th, 2); mb.loft([[0.95, 0.082, 0.088], [0.80, 0.078, 0.084], [0.60, 0.064, 0.068], [0.50, 0.056, 0.058]].map(([y, a, b]) => ring(y, a, b, x)), { capStart: true, capEnd: true });
    P(sh, 2); mb.loft([[0.52, 0.056, 0.058], [0.40, 0.055, 0.060], [0.18, 0.042, 0.044], [0.07, 0.040, 0.042]].map(([y, a, b]) => ring(y, a, b, x)), { capStart: true });
    P(sh, 3); mb.geo(sph, new THREE.Matrix4().makeScale(0.050, 0.046, 0.125).setPosition(x, 0.046, 0.045));
  }
  // pelvis + torso with a jacket hem
  P(0, 2); mb.loft([[0.84, 0.150, 0.100], [0.92, 0.172, 0.116], [1.00, 0.168, 0.114]].map(([y, a, b]) => ring(y, a, b, 0, 0, 14)), { capStart: true });
  P(0, 1); mb.loft([[0.955, 0.188, 0.128], [1.00, 0.180, 0.124], [1.14, 0.168, 0.118], [1.30, 0.184, 0.126], [1.40, 0.192, 0.116], [1.455, 0.150, 0.095], [1.485, 0.070, 0.066]].map(([y, a, b]) => ring(y, a, b, 0, 0.004, 14)), { capStart: true, capEnd: true });
  // arms
  for (const [s, ua, fa] of [[1, 1, 2], [-1, 3, 4]]) {
    const x = s * 0.222;
    P(ua, 1); mb.geo(sph, new THREE.Matrix4().makeScale(0.052, 0.046, 0.054).setPosition(x - s * 0.012, 1.425, 0));
    mb.loft([[1.44, 0.052, 0.054], [1.30, 0.050, 0.052], [1.15, 0.042, 0.044]].map(([y, a, b]) => ring(y, a, b, x, 0, 10)), { capEnd: true });
    P(fa, 1); mb.loft([[1.16, 0.043, 0.045], [1.04, 0.041, 0.043], [0.91, 0.033, 0.034]].map(([y, a, b]) => ring(y, a, b, x, 0, 10)), { capStart: true, capEnd: true });
    P(fa, 0); mb.geo(sph, new THREE.Matrix4().makeScale(0.034, 0.056, 0.030).setPosition(x, 0.85, 0.004));
  }
  // neck, head, ears, nose, hair
  P(0, 0); mb.loft([[1.47, 0.050, 0.050], [1.56, 0.048, 0.050]].map(([y, a, b]) => ring(y, a, b, 0, 0.004, 10)), {});
  mb.geo(sph, new THREE.Matrix4().makeScale(0.098, 0.118, 0.108).setPosition(0, 1.655, 0.008));
  mb.geo(sph, new THREE.Matrix4().makeScale(0.016, 0.022, 0.022).setPosition(0, 1.64, 0.112));
  for (const s of [-1, 1]) mb.geo(sph, new THREE.Matrix4().makeScale(0.014, 0.026, 0.018).setPosition(s * 0.098, 1.65, 0.0));
  P(0, 3); for (const s of [-1, 1]) mb.geo(sph, new THREE.Matrix4().makeScale(0.011, 0.013, 0.008).setPosition(s * 0.036, 1.672, 0.104));      // eyes
  P(0, 4); mb.geo(new THREE.SphereGeometry(1, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.47), new THREE.Matrix4().makeRotationX(-0.72).scale(new THREE.Vector3(0.105, 0.124, 0.116)).setPosition(0, 1.668, -0.004));
  P(0, 6); mb.geo(sph, new THREE.Matrix4().makeScale(0.108, 0.16, 0.07).setPosition(0, 1.56, -0.062));          // long hair (some)
  P(0, 7); mb.loft([[1.715, 0.118, 0.128], [1.74, 0.108, 0.116], [1.80, 0.092, 0.098], [1.815, 0.02, 0.02]].map(([y, a, b]) => ring(y, a, b, 0, 0.0, 12)), {});   // beanie (some)
  // backpack and a coffee cup (some)
  P(0, 5); mb.box(0, 1.24, -0.175, 0.27, 0.38, 0.13); mb.box(0.12, 1.36, -0.11, 0.03, 0.26, 0.03); mb.box(-0.12, 1.36, -0.11, 0.03, 0.26, 0.03);
  P(4, 8); mb.lathe([[0.026, 0.80], [0.034, 0.93], [0.036, 0.94], [0.0, 0.945]], 8, { cx: -0.222, cz: 0.05 });
  return mb.build();
}

/** Citizen modelled in Blender (assets/citizen.glb): limb and zone ride in the vertex colour, AO in its blue channel. */
export const hasCitizenAsset = () => !!ASSETS.citizen;
export const CITIZEN_RIG = { sh: 1.340, el: 1.072, hip: 0.900, kn: 0.490 };      // joint heights of the Blender citizen
export function citizenGeometry() {
  const glb = parseGLB(ASSETS.citizen), merged = [...mergeByMaterial(glb).values()];
  const geo = merged[0].geometry, col = geo.attributes.color, n = geo.attributes.position.count;
  const rig = new Float32Array(n * 2), ao = new Float32Array(n);
  for (let i = 0; i < n; i++) { rig[i * 2] = Math.round(col.getX(i) * 16); rig[i * 2 + 1] = Math.round(col.getY(i) * 16); ao[i] = col.getZ(i); }
  geo.deleteAttribute('color'); if (geo.attributes.uv) geo.deleteAttribute('uv');
  geo.setAttribute('aRig', new THREE.BufferAttribute(rig, 2)); geo.setAttribute('aAO', new THREE.BufferAttribute(ao, 1));
  return geo;
}

export function pedMaterial(rig = { sh: 1.43, el: 1.15, hip: 0.93, kn: 0.50 }, hi = false) {
  const f = (x) => x.toFixed(4);
  const mat = patch(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.82 }), {
    vertPars: /* glsl */ `attribute vec2 aRig; attribute vec4 aPed; attribute vec3 aTop; attribute vec3 aBot;
      flat varying float vZone; flat varying vec3 vTop; flat varying vec3 vBot; flat varying float vSeed; varying vec3 vLocal; varying float vAO;
      ${hi ? 'attribute float aAO;' : ''}
      const float SH = ${f(rig.sh)}, EL = ${f(rig.el)}, HIP = ${f(rig.hip)}, KN = ${f(rig.kn)};
      vec3 rX(vec3 p, float a, float py){ float c = cos(a), s = sin(a), y = p.y - py; return vec3(p.x, py + y * c - p.z * s, y * s + p.z * c); }
      float gLimb, gSw, gWalk, gCup, gBend, gTwist, gHead, thL, thR, knL, knR, arL, arR, elL, elR;
      vec3 rY(vec3 p, float a){ float c = cos(a), s = sin(a); return vec3(p.x * c + p.z * s, p.y, p.z * c - p.x * s); }
      // joint angles for this citizen this frame; shared by the normal and the position
      void pedPose(){
        gLimb = floor(aRig.x + 0.5);
        // elbows and knees bend over a few centimetres instead of hinging on a line
        gBend = gLimb < 4.5 ? smoothstep(EL + 0.045, EL - 0.045, position.y) : smoothstep(KN + 0.055, KN - 0.055, position.y);
        float ph = uTime * aPed.y * 5.0 + aPed.x, walk = step(0.02, aPed.y), fl = aPed.z, var = aPed.w;
        float sw = sin(ph), cw = cos(ph), tw = uTime * 19.0 + aPed.x * 7.0;
        gSw = sw; gWalk = walk;
        thL = -0.50 * sw * walk + fl * sin(tw) * 1.2; thR = 0.50 * sw * walk + fl * sin(tw + 2.1) * 1.2;
        knL = walk * (0.10 + 0.85 * max(0.0, cw)) + fl * (0.6 + 0.6 * sin(tw * 1.3)); knR = walk * (0.10 + 0.85 * max(0.0, -cw)) + fl * (0.6 + 0.6 * cos(tw * 1.1));
        arL = 0.42 * sw * walk + fl * (sin(tw * 1.4 + 1.0) * 1.6 - 1.2); arR = -0.42 * sw * walk + fl * (cos(tw * 1.2) * 1.6 - 1.2);
        elL = -walk * (0.22 + 0.22 * max(0.0, -sw)) - fl * 0.8; elR = -walk * (0.22 + 0.22 * max(0.0, sw)) - fl * 0.8;
        float idle = 1.0 - max(walk, fl);
        float phone = idle * step(0.5, fract(var * 1.7));                 // standing citizens check their phones or film you
        arR += -0.95 * phone; elR += -1.55 * phone;
        gCup = step(0.62, fract(var * 5.3)) * (1.0 - fl);                // coffee carriers keep the cup arm steady, walking or not
        arR = mix(arR, -0.25, gCup); elR = mix(elR, -1.32, gCup);
        // the upper body turns against the legs as they stride; people standing about look around
        float up = gLimb < 4.5 ? 1.0 : 0.0;
        gTwist = up * (-0.13 * sw * walk + fl * sin(tw * 0.7) * 0.5) * smoothstep(HIP, SH, position.y);
        gHead = gLimb < 0.5 ? smoothstep(SH + 0.10, SH + 0.17, position.y) * (idle * sin(uTime * (0.35 + 0.3 * fract(var * 9.1)) + aPed.x) * 0.55 + walk * 0.10 * sw) : 0.0;
      }
      vec3 pedNormal(vec3 n){
        float a = gLimb < 0.5 ? 0.0 : gLimb < 2.5 ? arL + elL * gBend : gLimb < 4.5 ? arR + elR * gBend : gLimb < 6.5 ? thL + knL * gBend : thR + knR * gBend;
        float c = cos(a), s = sin(a); return rY(vec3(n.x, n.y * c - n.z * s, n.y * s + n.z * c), gTwist + gHead);
      }`,
    vertBegin: /* glsl */ `
      float limb = gLimb, zone = floor(aRig.y + 0.5), var = aPed.w;
      vec3 q = transformed;
      if (limb > 0.5) {
        if (limb < 2.5) q = rX(rX(q, elL * gBend, EL), arL, SH); else if (limb < 4.5) q = rX(rX(q, elR * gBend, EL), arR, SH);
        else if (limb < 6.5) q = rX(rX(q, knL * gBend, KN), thL, HIP); else q = rX(rX(q, knR * gBend, KN), thR, HIP);
      }
      q = rY(q, gTwist + gHead);
      q.y += abs(gSw) * 0.028 * gWalk; q.x += gSw * 0.022 * gWalk * smoothstep(0.2, 1.0, q.y);        // weight shifts over the standing foot
      // optional kit: collapse the pieces this citizen is not wearing
      if ((zone == 5.0 && fract(var * 3.7) < 0.58) || (zone == 6.0 && fract(var * 7.9) < 0.6) || (zone == 7.0 && fract(var * 11.3) < 0.72) || ((zone == 8.0 || (zone == 11.0 && limb == 4.0)) && gCup < 0.5)
        || (zone == 9.0 && fract(var * 17.3) < 0.72) || (zone == 10.0 && fract(var * 23.1) < 0.74)) q = vec3(0.0, 1.3, 0.0);
      vAO = ${hi ? 'aAO' : '1.0'};
      transformed = q; vZone = zone; vTop = aTop; vBot = aBot; vSeed = var; vLocal = position;`,
    fragPars: `flat varying float vZone; flat varying vec3 vTop; flat varying vec3 vBot; flat varying float vSeed; varying vec3 vLocal; varying float vAO;`,
    frag: /* glsl */ `
      float h1 = fract(vSeed * 13.7), h2 = fract(vSeed * 29.3);
      vec3 skin = mix(mix(vec3(0.62, 0.40, 0.30), vec3(0.42, 0.26, 0.18), smoothstep(0.3, 0.6, h1)), vec3(0.20, 0.12, 0.085), smoothstep(0.7, 0.95, h1));
      vec3 hair = h2 < 0.45 ? vec3(0.03, 0.025, 0.02) : h2 < 0.7 ? vec3(0.16, 0.09, 0.04) : h2 < 0.82 ? vec3(0.45, 0.33, 0.14) : h2 < 0.92 ? vec3(0.35, 0.35, 0.36) : vec3(0.05, 0.35, 0.38);
      vec3 col = vZone < 0.5 ? skin : vZone < 1.5 ? vTop : vZone < 2.5 ? vBot : vZone < 3.5 ? vec3(0.04, 0.04, 0.045) : vZone < 4.5 ? hair : vZone < 5.5 ? vBot * 0.6 + 0.03 : vZone < 6.5 ? hair : vZone < 7.5 ? vTop * 0.7 : vZone < 8.5 ? vec3(0.8, 0.78, 0.72) : vZone < 9.5 ? vec3(0.03) : vZone < 10.5 ? vBot.zxy * 0.6 + vTop.yzx * 0.7 + 0.04 : vec3(0.84, 0.83, 0.80);
      float weave = vnoise(vLocal.xy * 260.0) * vnoise(vLocal.zy * 260.0);
      if (vZone > 0.5 && vZone < 2.5) {
        col *= 0.84 + 0.3 * weave;
        // zip line, pocket seams, cuffs
        col *= 1.0 - 0.35 * step(abs(vLocal.x), 0.006) * step(0.0, vLocal.z) * step(1.0, vLocal.y) * step(vZone, 1.5);
        float wr = vnoise(vec2(vLocal.y * 30.0, vLocal.x * 12.0)); col *= 0.92 + 0.16 * wr;
        normal = normalize(normal + vec3(wr - 0.5, 0.0, 0.0) * 0.4);
      }
      diffuseColor.rgb = col * mix(0.62, 1.0, vAO); roughnessFactor = vZone < 0.5 ? 0.6 : 0.85; gAmbOcc = 0.85 * mix(0.5, 1.0, vAO);`,
    key: 'pedn' + (hi ? 'hi' : '') + f(rig.sh) + f(rig.kn),
  });
  // limbs turn their normals as well as their vertices (the shared patch has no hook that early)
  const base = mat.onBeforeCompile;
  mat.onBeforeCompile = (sh, r) => { base(sh, r); sh.vertexShader = sh.vertexShader.replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\npedPose(); objectNormal = pedNormal(objectNormal);'); };
  return mat;
}

const TOPS = [[0.05, 0.06, 0.08], [0.10, 0.16, 0.26], [0.28, 0.07, 0.07], [0.07, 0.20, 0.14], [0.42, 0.42, 0.40], [0.50, 0.30, 0.08], [0.16, 0.16, 0.18], [0.55, 0.55, 0.52], [0.05, 0.30, 0.32], [0.36, 0.22, 0.30], [0.60, 0.48, 0.10], [0.08, 0.10, 0.20]];
const BOTS = [[0.04, 0.05, 0.08], [0.08, 0.11, 0.20], [0.14, 0.13, 0.12], [0.30, 0.26, 0.20], [0.06, 0.06, 0.065], [0.20, 0.20, 0.22]];
const LINES = ['HEY!', 'MY LATTE!', 'NOT AGAIN', 'WATCH IT!', "I'M WALKIN' HERE", 'RUDE.', 'I JUST BOUGHT THIS JACKET', 'OW. MY KOMBUCHA', 'NICE PARKING', 'WHY THOUGH', 'YEET', 'CALL MY LAWYER', 'FIVE STARS, WOULD FLY AGAIN', 'IS THAT STREET LEGAL?', 'WORTH IT FOR THE VIEW', 'WHOA!'];

function makeBubbles(scene) {
  const c = document.createElement('canvas'); c.width = 512; c.height = 64 * LINES.length; const g = c.getContext('2d');
  LINES.forEach((t, i) => {
    const y = i * 64; g.font = '700 30px "Barlow Semi Condensed","Arial Narrow",Arial,sans-serif';
    const w = Math.min(492, g.measureText(t).width + 40), x = 256 - w / 2;
    g.fillStyle = 'rgba(250,247,240,0.96)'; g.beginPath(); g.roundRect(x, y + 8, w, 46, 22); g.fill();
    g.fillStyle = '#16181c'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(t, 256, y + 32, 470);
  });
  const base = new THREE.CanvasTexture(c); base.colorSpace = THREE.SRGBColorSpace;
  const pool = [];
  for (let i = 0; i < 12; i++) {
    const tex = base.clone(); tex.needsUpdate = true; tex.repeat.set(1, 1 / LINES.length);
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, depthTest: false }));
    s.visible = false; s.renderOrder = 20; scene.add(s); pool.push({ s, t: 0, tex });
  }
  let next = 0;
  return {
    say(x, y, z, line = -1) {
      const b = pool[next++ % pool.length], i = line < 0 ? Math.floor(Math.random() * (LINES.length - 1)) : line;
      b.tex.offset.set(0, 1 - (i + 1) / LINES.length); b.s.position.set(x, y, z); b.s.visible = true; b.t = 2.4; b.s.material.opacity = 1;
    },
    update(dt, cam) {
      for (const b of pool) { if (b.t <= 0) continue; b.t -= dt; b.s.position.y += dt * 0.5;
        const d = b.s.position.distanceTo(cam.position), k = clamp(d / 14, 0.6, 5); b.s.scale.set(3.6 * k, 0.45 * k, 1);
        b.s.material.opacity = clamp(b.t / 0.5, 0, 1); if (b.t <= 0) b.s.visible = false; }
    },
  };
}

const _m2 = new THREE.Matrix4();
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _s = new THREE.Vector3();

export class Pedestrians {
  constructor(scene, count = 300) {
    const R = rng(808);
    this.R = R; this.peds = []; this.hits = 0; this.bubbles = makeBubbles(scene);
    const lines = [];
    for (let k = 0; k < N_AVE; k++) for (const s of [-1, 1]) lines.push({ axis: 'z', line: aveX(k) + s * 9.7, a0: k === 3 || k === 4 ? 134 : -944, a1: 1664 });
    for (let j = 0; j < N_ST; j++) for (const s of [-1, 1]) {
      if (j === 7 || j === 8) { lines.push({ axis: 'x', line: stZ(j) + s * 9.7, a0: 6, a1: 188 }, { axis: 'x', line: stZ(j) + s * 9.7, a0: 512, a1: 794 }); }
      else lines.push({ axis: 'x', line: stZ(j) + s * 9.7, a0: 6, a1: 794 });
    }
    const weight = (x, z) => (z < -360 ? 0.22 : z < 480 ? 0.8 : z < 1440 ? 1.6 : 1.1) * (x < 60 ? 1.3 : 1);
    let guard = 0;
    while (this.peds.length < count && guard++ < 20000) {
      const L = lines[Math.floor(R() * lines.length)], s = lerp(L.a0, L.a1, R());
      const x = L.axis === 'z' ? L.line : s, z = L.axis === 'z' ? s : L.line;
      if (R() > weight(x, z) / 1.7 || inPark(x, z)) continue;
      this.peds.push(this.make(L, s, R() < 0.5 ? 1 : -1, lerp(1.15, 1.7, R())));
    }
    // people who are not going anywhere: tourists at Kerry Park, the Needle plaza, the fountain
    const idle = (x, z, face) => { const p = this.make(null, 0, 1, 0); p.x = x; p.z = z; p.heading = face; p.fixed = true; this.peds.push(p); };
    for (let i = 0; i < 9; i++) idle(lerp(120, 180, R()), KERRY.z + 9.3 + R() * 0.6, 0 + (R() - 0.5) * 0.5);
    for (let i = 0; i < 16; i++) { const a = R() * 6.283, r = lerp(22, 44, R()); idle(NEEDLE.x + Math.cos(a) * r, NEEDLE.z + Math.sin(a) * r, Math.atan2(-Math.cos(a), -Math.sin(a))); }
    for (let i = 0; i < 8; i++) { const a = R() * 6.283; idle(285 + Math.cos(a) * 19.5, 30 + Math.sin(a) * 19.5, Math.atan2(-Math.cos(a), -Math.sin(a))); }
    // staff and regulars at Pudding's Boba
    for (const S of SHOPS) {
      let y0 = -1e9; for (const [dx, dz] of [[-4, -6.5], [4, -6.5], [-4, 6.5], [4, 6.5], [0, 0]]) y0 = Math.max(y0, H(S.x + dx, S.z + dz));
      const cafe = (dx, dz, face) => { const p = this.make(null, 0, 1, 0); p.x = S.x + dx; p.z = S.z + dz; p.heading = face; p.fixed = true; p.y = y0 + 0.17; this.peds.push(p); };
      cafe(-3.2, -1.2, Math.PI / 2); cafe(-1.3, -2.6, -Math.PI / 2); cafe(-1.2, 0.6, -Math.PI / 2 + 0.3); cafe(0.3, 4.3, 0.2);
    }
    // and one resident of the mountain
    this.squatch = this.make(null, 0, 1, 0); Object.assign(this.squatch, { x: RAINIER.x + 1450, z: RAINIER.z - 2350, heading: 2.2, fixed: true, scale: 1.55, squatch: true }); this.peds.push(this.squatch);

    const n = this.peds.length;
    this.peds.forEach((p, i) => { p.top = p.squatch ? [0.10, 0.065, 0.04] : TOPS[Math.floor(R() * TOPS.length)]; p.bot = p.squatch ? [0.09, 0.06, 0.04] : BOTS[Math.floor(R() * BOTS.length)]; p.i = i; });
    // two levels of detail: the Blender citizen for the people around the camera, the light stand-in for everyone else
    const level = (geo, mat, cap) => {
      const L = { cap, n: 0, aPed: new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4), aTop: new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3), aBot: new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3) };
      for (const a of [L.aPed, L.aTop, L.aBot]) a.setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute('aPed', L.aPed); geo.setAttribute('aTop', L.aTop); geo.setAttribute('aBot', L.aBot);
      L.mesh = new THREE.InstancedMesh(geo, mat, cap);
      L.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage); L.mesh.frustumCulled = false; L.mesh.castShadow = true; L.mesh.receiveShadow = true;
      scene.add(L.mesh); return L;
    };
    this.lo = level(pedGeometry(), pedMaterial(), n);
    this.hi = hasCitizenAsset() ? level(citizenGeometry(), pedMaterial(CITIZEN_RIG, true), 64) : null;
    this.mesh = this.lo.mesh;
    // a soft contact shadow under everyone near the camera: it is what plants feet on the pavement in open shade
    this.blob = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.95, 0.95).rotateX(-Math.PI / 2).translate(0, 0.035, 0), blobMaterial(), 140);
    this.blob.frustumCulled = false; this.blob.renderOrder = 2; this.blob.instanceMatrix.setUsage(THREE.DynamicDrawUsage); this.blob.count = 0; scene.add(this.blob);
    this.update(0.016, 0, null, null, null);
  }
  make(L, s, dir, speed) {
    const R = this.R;
    return { L, s, dir, speed, base: speed, lat: (R() - 0.5) * 1.1, phase: R() * 40, variant: R(), scale: lerp(0.9, 1.08, R()), state: 'walk', t: 0, x: 0, y: 0, z: 0, heading: 0, vx: 0, vy: 0, vz: 0, pitch: 0, roll: 0, spin: 0, off: 0, wait: false };
  }
  fling(p, vx, vz, power, quiet) {
    if (p.state === 'fly') return false;
    p.state = 'fly'; p.t = 0; p.vx = vx; p.vz = vz; p.vy = 5.5 + power * 0.22 + this.R() * 3; p.spin = (this.R() - 0.5) * 16; p.spin2 = (this.R() - 0.5) * 10;
    if (!quiet) { this.hits++; this.bubbles.say(p.x, p.y + 2.4 * p.scale, p.z); }
    return true;
  }
  /** Everyone within radius hops (horn, sonic booms, saucers). */
  startle(x, z, radius) { let n = 0; for (const p of this.peds) if (p.state === 'walk' && Math.abs(p.x - x) < radius && Math.abs(p.z - z) < radius) { p.hop = 0.45; n++; if (n < 3) this.bubbles.say(p.x, p.y + 2.3, p.z, 15); } return n; }

  update(dt, t, player, traffic, cam) {
    const car = player && player.active ? player : null;
    const phT = traffic ? traffic.time % 28 : 0;
    const lo = this.lo, hi = this.hi; lo.n = 0; if (hi) hi.n = 0; let nb = 0;
    const cx = cam ? cam.position.x : 0, cy = cam ? cam.position.y : 0, cz = cam ? cam.position.z : 0;
    for (const p of this.peds) {
      let animSpeed = 0, flail = 0;
      if (p.state === 'walk' && !p.fixed) {
        const L = p.L, isZ = L.axis === 'z', pitch = isZ ? 120 : 100, baseC = isZ ? stZ(0) : 0;
        // the road this citizen is about to step into
        const jn = Math.round((p.s + p.dir * 9 - baseC) / pitch), cc = baseC + jn * pitch, d = (cc - p.s) * p.dir;
        let speed = p.base; p.wait = false;
        const cxp = isZ ? L.line : cc, czp = isZ ? cc : L.line;
        if (!inPark(cxp, czp)) {
          const canStart = isZ ? phT < 5 : phT >= 14 && phT < 19;
          if (d > 8.2 && d < 9.4 && !canStart) { speed = 0; p.wait = true; }
          else if (Math.abs(d) <= 8.2) speed = p.base * 1.45;                 // hustle across
        }
        p.s += p.dir * speed * dt;
        if (p.s > L.a1) { p.s = L.a1; p.dir = -1; } else if (p.s < L.a0) { p.s = L.a0; p.dir = 1; }
        p.off *= Math.exp(-1.2 * dt);
        if (isZ) { p.x = L.line + p.lat + p.off; p.z = p.s; p.heading = p.dir > 0 ? 0 : Math.PI; } else { p.x = p.s; p.z = L.line + p.lat + p.off; p.heading = p.dir > 0 ? Math.PI / 2 : -Math.PI / 2; }
        p.y = H(p.x, p.z); animSpeed = speed / 1.45;
        if (p.hop > 0) { p.hop -= dt; p.y += Math.sin(Math.max(p.hop, 0) / 0.45 * Math.PI) * 0.55; }
      } else if (p.fixed && p.state === 'walk') { if (p.y === 0) { p.y = p.squatch ? groundHeight(p.x, p.z) : H(p.x, p.z); const c = p.squatch ? null : colliderAt(p.x, p.z); if (c && c.top < p.y + 3) p.y = Math.max(p.y, c.top); } if (p.squatch) { p.heading += dt * 0.15; animSpeed = 0; } }
      // ---- the player's car ----
      if (car && p.state !== 'fly' && !p.squatch) {
        const dx = p.x - car.pos.x, dz = p.z - car.pos.z, d2 = dx * dx + dz * dz;
        if (d2 < 160 && Math.abs(p.y - car.y) < 3) {
          const sp = car.speed, fx = Math.sin(car.heading), fz = Math.cos(car.heading);
          const along = dx * fx + dz * fz, side = dx * fz - dz * fx;
          if (Math.abs(along) < 2.6 && Math.abs(side) < 1.25 && sp > 2.5) {
            this.fling(p, car.vel.x * 0.85 + side * 2.5 * fz, car.vel.z * 0.85 - side * 2.5 * fx, sp); car.pedHit = (car.pedHit || 0) + 1; car.impact = Math.max(car.impact, 0.25);
          } else if (p.state === 'walk' && sp > 6 && along > 0 && along < 4 + sp * 0.55 && Math.abs(side) < 1.9 && !p.dodged) {
            // dive out of the way
            const away = side >= 0 ? 1 : -1; p.dodged = 1.2; p.hop = 0.45;
            if (p.L) { const lx = p.L.axis === 'z' ? fz * away : 0, lz = p.L.axis === 'z' ? 0 : -fx * away; p.off += (p.L.axis === 'z' ? lx : lz) * 1.8; }
            if (this.R() < 0.4) this.bubbles.say(p.x, p.y + 2.3, p.z, 15);
          }
        }
      }
      if (p.dodged) p.dodged = Math.max(0, p.dodged - dt);
      if (p.state === 'fly') {
        p.t += dt; p.vy -= 9.81 * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt; p.pitch += p.spin * dt; p.roll += p.spin2 * dt; flail = 1;
        p.vx *= 1 - 0.3 * dt; p.vz *= 1 - 0.3 * dt;
        const g = Math.max(groundHeight(p.x, p.z), 0);
        if (p.y <= g) { p.y = g; if (p.vy < -5 && !p.bounced) { p.vy *= -0.35; p.vx *= 0.5; p.vz *= 0.5; p.bounced = true; } else { p.state = 'down'; p.t = 0; p.bounced = false; p.pitch = -Math.PI / 2; p.roll = 0; } }
      } else if (p.state === 'down') {
        p.t += dt; flail = p.t < 0.5 ? 0.3 : 0;
        if (p.t > 2.2) { p.state = 'up'; p.t = 0; }
      } else if (p.state === 'up') {
        p.t += dt; p.pitch = -Math.PI / 2 * (1 - smoothstep(0, 0.7, p.t));
        if (p.t > 0.9) { p.state = 'walk'; p.pitch = 0; if (p.L) { p.s = clamp(p.L.axis === 'z' ? p.z : p.x, p.L.a0, p.L.a1); p.off = (p.L.axis === 'z' ? p.x : p.z) - p.L.line - p.lat; } if (this.R() < 0.5 && cam) this.bubbles.say(p.x, p.y + 2.3, p.z, 5 + Math.floor(this.R() * 8)); }
      }
      _e.set(p.pitch, p.heading, p.roll, 'YXZ'); _q.setFromEuler(_e);
      const lie = p.state === 'down' || p.state === 'up' ? 0.13 * Math.abs(Math.sin(p.pitch)) : 0;
      _m.compose(_p.set(p.x, p.y + lie + (p.state === 'fly' ? 0.2 : 0), p.z), _q, _s.setScalar(p.scale));
      const dx = p.x - cx, dy = p.y - cy, dz = p.z - cz;
      if (cam && !p.squatch && dx * dx + dy * dy + dz * dz > 250 * 250) continue;      // too far to see: simulated, not drawn
      if (cam && nb < 140 && p.state !== 'fly' && dx * dx + dz * dz < 70 * 70) { _m2.makeScale(p.scale, 1, p.scale).setPosition(p.x, p.y - (p.hop > 0 ? Math.sin(Math.max(p.hop, 0) / 0.45 * Math.PI) * 0.55 : 0), p.z); this.blob.setMatrixAt(nb++, _m2); }
      const L = hi && cam && !p.squatch && hi.n < hi.cap && dx * dx + dy * dy + dz * dz < 46 * 46 ? hi : lo, slot = L.n++;
      L.mesh.setMatrixAt(slot, _m);
      const k = slot * 4, arr = L.aPed.array; arr[k] = p.phase; arr[k + 1] = animSpeed; arr[k + 2] = flail; arr[k + 3] = p.variant;
      L.aTop.array.set(p.top, slot * 3); L.aBot.array.set(p.bot, slot * 3);
    }
    this.blob.count = nb; this.blob.instanceMatrix.needsUpdate = true;
    for (const L of [lo, hi]) { if (!L) continue; L.mesh.count = L.n; L.mesh.instanceMatrix.needsUpdate = true; L.aPed.needsUpdate = true; L.aTop.needsUpdate = true; L.aBot.needsUpdate = true; }
    if (cam) this.bubbles.update(dt, cam);
  }
}

/** Viewer line-up. */
export function viewerPeds(lowDetail = false) {
  const useHi = hasCitizenAsset() && !lowDetail;
  const geo = useHi ? citizenGeometry() : pedGeometry(), n = 6, R = rng(4);
  const aPed = new Float32Array(n * 4), top = new Float32Array(n * 3), bot = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { aPed.set([i * 1.3, i === 2 ? 0 : i === 5 ? 0 : 1, i === 5 ? 1 : 0, R()], i * 4); top.set(TOPS[(i * 5) % TOPS.length], i * 3); bot.set(BOTS[i % BOTS.length], i * 3); }
  geo.setAttribute('aPed', new THREE.InstancedBufferAttribute(aPed, 4)); geo.setAttribute('aTop', new THREE.InstancedBufferAttribute(top, 3)); geo.setAttribute('aBot', new THREE.InstancedBufferAttribute(bot, 3));
  const m = new THREE.InstancedMesh(geo, useHi ? pedMaterial(CITIZEN_RIG, true) : pedMaterial(), n);
  for (let i = 0; i < n; i++) m.setMatrixAt(i, new THREE.Matrix4().makeRotationY(i === 5 ? 0.6 : -0.5 + i * 0.25).setPosition((i - 2.5) * 0.95, i === 5 ? 0.6 : 0, 0));
  m.castShadow = true; m.frustumCulled = false;
  return m;
}
