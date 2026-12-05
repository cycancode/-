// The stuff people clip: stunt ramps, a flying saucer with a tractor beam, a giant rubber duck,
// and gulls. (Mount Rainier is where the phrase "flying saucer" was born, in 1947.)
import * as THREE from 'three';
import { MB, rng, lerp, clamp, smoothstep, damp } from './util.js';
import { H, RAMPS, NEEDLE, RAINIER, WHEEL, dynamics, groundHeight } from './world.js';
import { U, patch, ATM_GLSL } from './atmosphere.js';
import { makeGlows } from './props.js';

function createRamps() {
  const mb = new MB({ color: 3, aEm: 1 });
  for (const r of RAMPS) {
    const rx = r.fz, rz = -r.fx;                       // right-hand side vector
    const pt = (a, s, h) => [r.x + r.fx * a + rx * s, H(r.x + r.fx * a, r.z + r.fz * a) + h, r.z + r.fz * a + rz * s];
    const N = 12, top = [];
    for (let i = 0; i <= N; i++) { const a = r.len * i / N, h = r.hgt * Math.pow(i / N, 1.7) + 0.04; top.push([pt(a, -r.wid / 2, h), pt(a, r.wid / 2, h)]); }
    mb.set('color', 0.85, 0.42, 0.04).set('aEm', 6);
    for (let i = 0; i < N; i++) mb.quadN(top[i][0], top[i][1], top[i + 1][1], top[i + 1][0], null, [[0, i / N], [1, i / N], [1, (i + 1) / N], [0, (i + 1) / N]]);
    // the sides and the back are an open steel frame (drawn in the shader: uv is metres along, metres below the deck)
    mb.set('color', 0.42, 0.43, 0.44).set('aEm', 5);
    const hAt = (a) => r.hgt * Math.pow(a / r.len, 1.7) + 0.04;
    for (const side of [0, 1]) for (let i = 0; i < N; i++) { const a0 = r.len * i / N, a1 = r.len * (i + 1) / N, s = side ? r.wid / 2 : -r.wid / 2; mb.quadN(pt(a0, s, -0.5), pt(a1, s, -0.5), top[i + 1][side], top[i][side], null, [[a0, hAt(a0) + 0.5], [a1, hAt(a1) + 0.5], [a1, 0], [a0, 0]]); }
    mb.quadN(pt(r.len, -r.wid / 2, -0.5), pt(r.len, r.wid / 2, -0.5), top[N][1], top[N][0], null, [[0, r.hgt + 0.54], [r.wid, r.hgt + 0.54], [r.wid, 0], [0, 0]]);
    // and inside the frame, a few transverse bents under the deck, so the open sides show structure, not a void
    mb.set('color', 0.30, 0.31, 0.32).set('aEm', 4);
    for (let a = 1.6; a < r.len; a += 1.6) { const h = hAt(a); if (h < 0.5) continue; mb.tube(pt(a, -r.wid / 2 + 0.05, -0.3), pt(a, -r.wid / 2 + 0.05, h - 0.06), 0.05, 5); mb.tube(pt(a, r.wid / 2 - 0.05, -0.3), pt(a, r.wid / 2 - 0.05, h - 0.06), 0.05, 5); mb.tube(pt(a, -r.wid / 2, h - 0.1), pt(a, r.wid / 2, h - 0.1), 0.045, 5); }
    // side rails with lights
    for (const s of [-r.wid / 2 - 0.12, r.wid / 2 + 0.12]) for (let i = 0; i < N; i += 3) { const a = r.len * i / N, h = r.hgt * Math.pow(i / N, 1.7); mb.tube(pt(a, s, h), pt(a, s, h + 0.7), 0.05, 5); }
  }
  const mat = patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.2, side: THREE.DoubleSide }), {
    vertPars: `attribute float aEm; flat varying float vEm; varying vec2 vUv2;`, vert: `vEm = aEm; vUv2 = uv;`, fragPars: `flat varying float vEm; varying vec2 vUv2;`,
    frag: /* glsl */ `
      if (vEm > 5.5) {       // deck: hazard chevrons pointing up the ramp
        float ch = step(0.5, fract(vUv2.y * 5.0 - abs(vUv2.x - 0.5) * 2.4));
        diffuseColor.rgb = mix(vec3(0.03), diffuseColor.rgb, ch) * (0.8 + 0.3 * vnoise(vWPos.xz * 3.0));
        totalEmissiveRadiance += diffuseColor.rgb * ch * uNight * 0.6;
      } else if (vEm > 4.5) {
        // galvanised steel truss: a fascia under the deck edge, posts every 1.6 m, a diagonal brace in each bay,
        // daylight through the rest
        float u = vUv2.x, v = vUv2.y, fw = max(fwidth(u), fwidth(v)) + 1e-4;
        float fascia = 1.0 - smoothstep(0.24, 0.24 + fw, v);
        float post = 1.0 - smoothstep(0.05, 0.05 + fw, abs(fract(u / 1.6 + 0.5) - 0.5) * 1.6);
        float diag = 1.0 - smoothstep(0.045, 0.045 + fw, abs(fract((u - v) / 1.6 + 0.5) - 0.5) * 1.6 * 0.7071);
        float mem = max(max(fascia, post), diag);
        if (mem < 0.5) discard;
        diffuseColor.rgb *= 0.85 + 0.3 * vnoise(vWPos.xz * 2.0 + vWPos.y * 3.0);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.85, 0.42, 0.04), fascia * step(v, 0.12));   // the deck's orange edge band
        metalnessFactor = 0.6; roughnessFactor = 0.45;
      } else { metalnessFactor = 0.8; roughnessFactor = 0.4; }`,
    key: 'ramps',
  });
  const m = new THREE.Mesh(mb.build(), mat); m.castShadow = m.receiveShadow = true;
  return m;
}

function createSaucer() {
  const mb = new MB({ color: 3, aEm: 1 });
  mb.set('color', 0.55, 0.57, 0.60).set('aEm', 4);
  mb.lathe([[0.0, -1.5], [3.0, -1.4], [6.5, -0.7], [9.0, -0.1], [9.3, 0.15], [9.0, 0.4], [6.0, 1.0], [3.4, 1.35]], 40);
  mb.set('color', 0.12, 0.14, 0.16).set('aEm', 4); mb.lathe([[9.3, 0.15], [9.42, 0.15], [9.3, 0.3]], 40);
  mb.set('color', 0.25, 0.55, 0.50).set('aEm', 3); mb.lathe([[3.4, 1.35], [3.2, 2.2], [2.2, 3.0], [0.9, 3.4], [0.0, 3.45]], 28);
  mb.set('color', 0.6, 1.0, 0.8).set('aEm', 8); mb.lathe([[1.0, -1.52], [2.6, -1.46]], 28);
  for (let i = 0; i < 12; i++) { const a = i / 12 * 6.283; mb.set('color', 0.9, 0.9, 0.6).set('aEm', 8); mb.geo(new THREE.SphereGeometry(0.28, 8, 6), new THREE.Matrix4().setPosition(Math.cos(a) * 7.6, -0.42, Math.sin(a) * 7.6)); }
  const mat = patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.25, metalness: 0.9 }), {
    vertPars: `attribute float aEm; flat varying float vEm;`, vert: `vEm = aEm;`, fragPars: `flat varying float vEm;`,
    frag: `if (vEm > 7.5) totalEmissiveRadiance += diffuseColor.rgb * (2.0 + 2.0 * sin(uTime * 6.0 + vWPos.x)); else if (vEm < 3.5) { roughnessFactor = 0.05; totalEmissiveRadiance += vec3(0.1, 0.5, 0.4) * (0.3 + uNight); }`,
    key: 'saucer',
  });
  const g = new THREE.Group(), body = new THREE.Mesh(mb.build(), mat); body.castShadow = true; g.add(body);
  // tractor beam: an additive cone that brightens toward its axis
  const beamH = 300;
  const cone = new THREE.CylinderGeometry(2.2, 9, beamH, 28, 1, true); cone.translate(0, -beamH / 2 - 1.4, 0);
  const beam = new THREE.Mesh(cone, new THREE.ShaderMaterial({
    uniforms: { ...U, uOn: { value: 0 } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    vertexShader: `varying vec3 vP; varying vec3 vN; varying vec3 vW; void main(){ vP = position; vN = normalize(mat3(modelMatrix) * normal); vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: `varying vec3 vP; varying vec3 vN; varying vec3 vW; uniform float uOn, uTime;
      void main(){ vec3 v = normalize(cameraPosition - vW); float rim = pow(abs(dot(vN, v)), 1.6); float band = 0.7 + 0.3 * sin(vP.y * 0.35 + uTime * 9.0);
        // a faint glow in hazy night air: from across the city it dims into the murk instead of hanging as a sharp green line
        float haze = exp(-length(cameraPosition - vW) / 900.0);
        gl_FragColor = vec4(vec3(0.35, 1.0, 0.75) * rim * band * uOn * 0.55 * haze * smoothstep(-${beamH.toFixed(1)}, -20.0, vP.y + 0.0) , 1.0); }`,
  }));
  beam.renderOrder = 7; g.add(beam);
  const lights = makeGlows([{ p: [0, -1.6, 0], c: [2, 8, 5], s: 5, always: 1 }, { p: [0, 3.6, 0], c: [6, 2, 2], s: 1.6, blink: 4 }]);
  g.add(lights);
  return { group: g, beam, body };
}

function createDuck() {
  const mb = new MB({ color: 3, aEm: 1 });
  const sph = new THREE.SphereGeometry(1, 28, 20);
  mb.set('color', 0.92, 0.66, 0.03).set('aEm', 0);
  mb.geo(sph, new THREE.Matrix4().makeScale(8.5, 6.8, 11).setPosition(0, 4.2, 0));
  mb.geo(sph, new THREE.Matrix4().makeScale(4.6, 4.4, 4.6).setPosition(0, 12.2, 5.2));
  mb.geo(sph, new THREE.Matrix4().makeRotationX(-0.5).scale(new THREE.Vector3(5.2, 2.0, 6)).setPosition(0, 6.6, -8.6));        // tail
  for (const s of [-1, 1]) mb.geo(sph, new THREE.Matrix4().makeRotationZ(s * 0.25).scale(new THREE.Vector3(1.6, 3.6, 6.0)).setPosition(s * 8.0, 5.2, -0.6));   // wings
  mb.set('color', 0.85, 0.22, 0.03);
  mb.geo(sph, new THREE.Matrix4().makeScale(2.5, 0.75, 2.6).setPosition(0, 11.6, 9.8)); mb.geo(sph, new THREE.Matrix4().makeScale(2.2, 0.5, 2.2).setPosition(0, 10.9, 9.5));
  mb.set('color', 0.01, 0.01, 0.012).set('aEm', 3);
  for (const s of [-1, 1]) mb.geo(sph, new THREE.Matrix4().makeScale(0.62, 0.78, 0.5).setPosition(s * 2.2, 13.6, 8.7));
  const mat = patch(new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.06 }), { frag: `gEnvOcc = 1.0;`, key: 'duck' });
  const m = new THREE.Mesh(mb.build(), mat); m.castShadow = true;
  return m;
}

function createGulls() {
  const mb = new MB({ aW: 1 });
  const sph = new THREE.SphereGeometry(1, 8, 6);
  mb.set('aW', 0); mb.geo(sph, new THREE.Matrix4().makeScale(0.11, 0.1, 0.34)); mb.geo(sph, new THREE.Matrix4().makeScale(0.07, 0.07, 0.09).setPosition(0, 0.05, 0.3));
  for (const s of [-1, 1]) {
    mb.set('aW', 0); const a = mb.v(s * 0.08, 0.03, 0.14, 0, 1, 0), b = mb.v(s * 0.08, 0.03, -0.12, 0, 1, 0);
    mb.set('aW', 0.55); const c = mb.v(s * 0.55, 0.03, 0.10, 0, 1, 0), d = mb.v(s * 0.55, 0.03, -0.10, 0, 1, 0);
    mb.set('aW', 1); const e = mb.v(s * 1.1, 0.03, -0.06, 0, 1, 0);
    mb.i.push(a, c, b, b, c, d, c, e, d, a, b, c, b, d, c, c, d, e);
  }
  const geo = mb.build(), n = 90, R = rng(51);
  const orbit = new Float32Array(n * 4), ph = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    const hub = i % 3 === 0 ? [WHEEL.x, WHEEL.z] : i % 3 === 1 ? [-60 - R() * 80, lerp(-600, 1500, R())] : [-200 - R() * 300, lerp(200, 1300, R())];
    orbit.set([hub[0], hub[1], lerp(12, 60, R()), lerp(9, 55, R())], i * 4); ph.set([R() * 6.283, (R() < 0.5 ? 1 : -1) * lerp(0.12, 0.3, R())], i * 2);
  }
  geo.setAttribute('aOrbit', new THREE.InstancedBufferAttribute(orbit, 4)); geo.setAttribute('aPh', new THREE.InstancedBufferAttribute(ph, 2));
  const mat = patch(new THREE.MeshStandardMaterial({ color: 0xd9dadb, roughness: 0.7, side: THREE.DoubleSide }), {
    vertPars: `attribute float aW; attribute vec4 aOrbit; attribute vec2 aPh;`,
    vertBegin: /* glsl */ `
      float a = uTime * aPh.y + aPh.x, dirS = sign(aPh.y);
      float flap = sin(uTime * 7.0 + aPh.x * 9.0) * (0.55 + 0.45 * sin(uTime * 0.7 + aPh.x));
      transformed.y += aW * flap * 0.42 + abs(aW) * 0.1;
      float hd = a + dirS * 1.5708, bank = -dirS * 0.35;
      vec3 q = transformed * 1.25;
      q.xy = vec2(q.x * cos(bank) - q.y * sin(bank), q.x * sin(bank) + q.y * cos(bank));
      q = vec3(q.x * cos(hd) + q.z * sin(hd), q.y, -q.x * sin(hd) + q.z * cos(hd));
      transformed = q + vec3(aOrbit.x + cos(a) * aOrbit.z, aOrbit.w + sin(a * 2.3 + aPh.x) * 2.5, aOrbit.y - sin(a) * aOrbit.z * -1.0);`,
    frag: `diffuseColor.rgb *= 0.85 + 0.15 * step(0.0, normalize(vWNrm).y);`, key: 'gulls',
  });
  const m = new THREE.InstancedMesh(geo, mat, n); m.frustumCulled = false;
  return m;
}

export function createFun(scene, ferry) {
  const group = new THREE.Group();
  group.add(createRamps(), createGulls());
  const duck = createDuck(); duck.position.set(-470, 0, 1060); group.add(duck);
  const ufo = createSaucer(); group.add(ufo.group);
  scene.add(group);
  const dDuck = { x: -470, z: 1060, hx: 6, hz: 8, top: 10.5, name: 'the giant rubber duck' };
  const dUfo = { x: 0, z: 0, hx: 8, hz: 8, top: 0, name: 'a flying saucer' };
  const dFerry = { x: 0, z: 0, hx: 48, hz: 10, top: 12.7, name: 'the Bainbridge ferry' };
  dynamics.push(dDuck, dUfo, dFerry);
  const S = { pos: new THREE.Vector3(RAINIER.x + 500, 3300, RAINIER.z - 300), vel: new THREE.Vector3(), flee: 0, beam: 0, abduct: null, seen: {} };
  ufo.group.position.copy(S.pos);
  const _t = new THREE.Vector3();
  /** returns events: { abductStart, abductEnd, fled } */
  const update = (dt, t, ctx) => {
    const ev = {};
    duck.position.y = Math.sin(t * 0.9) * 0.35 - 0.4; duck.rotation.z = Math.sin(t * 0.7) * 0.04; duck.rotation.y = 0.8 + Math.sin(t * 0.13) * 0.5;
    dFerry.x = ferry.position.x; dFerry.z = ferry.position.z;
    // the saucer keeps to the mountain by day and inspects the Needle after dark
    const night = U.uNight.value > 0.55;
    const a = t * 0.11;
    if (night) _t.set(NEEDLE.x + Math.cos(a) * 95, H(NEEDLE.x, NEEDLE.z) + 245 + Math.sin(t * 0.5) * 6, NEEDLE.z + Math.sin(a) * 95);
    else _t.set(RAINIER.x + 700 + Math.cos(a) * 500, 3350 + Math.sin(t * 0.4) * 40, RAINIER.z - 200 + Math.sin(a) * 500);
    if (S.abduct) _t.set(S.abduct.x, S.pos.y, S.abduct.z);
    else if (S.flee <= 0 && S.pos.distanceTo(_t) > 2500) S.pos.copy(_t).setY(_t.y + 500);        // it does not commute; it arrives
    // bolt when an aircraft gets nosy
    if (ctx.plane && S.flee <= 0 && ctx.plane.distanceTo(S.pos) < 260) { S.flee = 5; ev.fled = true; }
    if (S.flee > 0) { S.flee -= dt; _t.set(S.pos.x, S.pos.y + 900, S.pos.z); }
    const k = S.flee > 0 ? 2.2 : 0.55;
    S.vel.x = damp(S.vel.x, (_t.x - S.pos.x) * k, 2, dt); S.vel.y = damp(S.vel.y, (_t.y - S.pos.y) * k, 2, dt); S.vel.z = damp(S.vel.z, (_t.z - S.pos.z) * k, 2, dt);
    const sp = S.vel.length(), lim = S.flee > 0 ? 420 : 70; if (sp > lim) S.vel.multiplyScalar(lim / sp);
    S.pos.addScaledVector(S.vel, dt);
    ufo.group.position.copy(S.pos); ufo.body.rotation.y = t * 1.4; ufo.group.rotation.z = clamp(-S.vel.x * 0.004, -0.3, 0.3); ufo.group.rotation.x = clamp(S.vel.z * 0.004, -0.3, 0.3);
    dUfo.x = S.pos.x; dUfo.z = S.pos.z; dUfo.top = S.pos.y + 1.4;
    S.beam = damp(S.beam, night && S.flee <= 0 ? 1 : 0, 2, dt); ufo.beam.material.uniforms.uOn.value = S.beam;
    // abduction: a car that parks in the beam goes for a ride
    if (ctx.car && night && !S.abduct && S.beam > 0.8) {
      const d = Math.hypot(ctx.car.pos.x - S.pos.x, ctx.car.pos.z - S.pos.z);
      if (d < 8.5 && S.pos.y - ctx.car.y > 60 && !ctx.car.air) { S.abduct = { t: 0, x: ctx.car.pos.x, z: ctx.car.pos.z, y0: ctx.car.y }; ev.abductStart = true; }
    }
    if (S.abduct) {
      const A = S.abduct; A.t += dt;
      ev.lift = { y: A.y0 + smoothstep(0, 6, A.t) * 70, spin: dt * (1.5 + A.t) };
      if (A.t > 7.5) { S.abduct = null; ev.abductEnd = true; S.flee = 3; }
    }
    ev.saucer = S.pos;
    return ev;
  };
  void groundHeight; void ATM_GLSL;
  return { update, duck, ufo, state: S };
}
