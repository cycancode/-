import * as THREE from 'three';
import { Atmosphere, U } from './atmosphere.js';
import { createGround } from './ground.js';
import { createMountains } from './mountains.js';
import { createWater } from './water.js';
import { createCity } from './buildings.js';
import { createNeedle } from './needle.js';
import { createProps, createRain, glowU } from './props.js';
import { Player, CameraRig } from './vehicle.js';
import { Traffic } from './traffic.js';
import { Post } from './post.js';
import { Hud } from './hud.js';
import { Sound } from './audio.js';
import { H, KERRY, NEEDLE, WHEEL } from './world.js';
import { clamp, damp, lerp, smoothstep } from './util.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const SHOT = params.has('shot');

const PRESETS = [
  { name: 'Golden hour', hour: 18.62 }, { name: 'Dusk', hour: 19.42 }, { name: 'Night', hour: 22.0 },
  { name: 'Midday', hour: 12.6 }, { name: 'Morning', hour: 7.15 },
];
const QUALITY = {
  Ultra: { dpr: 2, shadow: 4096, range: 210, treeShadows: true },
  High: { dpr: 1.5, shadow: 4096, range: 210, treeShadows: true },
  Medium: { dpr: 1, shadow: 2048, range: 170, treeShadows: true },
  Low: { dpr: 0.72, shadow: 1024, range: 130, treeShadows: false },
};
const SPOTS = [
  { name: 'Kerry Park', x: 98.25, z: -668, h: 0 }, { name: 'Seattle Center', x: 198.25, z: -210, h: 0 },
  { name: 'Downtown', x: 398.25, z: 700, h: 0 }, { name: 'Waterfront', x: -1.75, z: 560, h: 0 }, { name: 'Pioneer Square', x: 201.75, z: 1600, h: Math.PI },
];

function boot() {
  const canvas = $('view');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false });
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.info.autoReset = true;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, 1, 0.5, 60000);
  const atm = new Atmosphere(scene, renderer);
  scene.add(createGround(), createMountains(), createWater());
  const city = createCity(); scene.add(city.group);
  const needle = createNeedle(); scene.add(needle.group);
  const props = createProps(city, needle); scene.add(props.group);
  const rain = createRain(); scene.add(rain);
  const player = new Player(scene);
  const traffic = new Traffic(scene, 1);
  const rig = new CameraRig(camera);
  const post = new Post(renderer, scene, camera);
  const hud = new Hud();
  const sound = new Sound();

  const state = {
    mode: 'title', preset: 0, hour: PRESETS[0].hour, hourTarget: PRESETS[0].hour, rain: 0, rainTarget: 0,
    quality: 'High', hudOn: true, fade: 0, shotT: 0, shot: 0, time: 0, slow: 0, fpsAcc: 0, fpsN: 0,
  };
  if (params.has('time')) state.hour = state.hourTarget = parseFloat(params.get('time'));
  if (params.has('rain')) state.rain = state.rainTarget = parseFloat(params.get('rain'));
  if (matchMedia('(pointer: coarse)').matches || innerWidth < 720) state.quality = 'Medium';
  if (params.has('q')) state.quality = params.get('q');
  atm.setTime(state.hour); atm.setWeather(state.rain);

  function resize() {
    const q = QUALITY[state.quality], w = Math.max(innerWidth, 2), h = Math.max(innerHeight, 2), dpr = q.dpr < 1 ? q.dpr : Math.min(devicePixelRatio || 1, q.dpr);
    const W = Math.round(w * dpr), Hh = Math.round(h * dpr);
    renderer.setPixelRatio(1); renderer.setSize(W, Hh, false);
    post.setSize(W, Hh); camera.aspect = w / h; camera.updateProjectionMatrix();
    state.bufH = Hh;
  }
  function setQuality(name) {
    state.quality = name; const q = QUALITY[name];
    atm.setShadowQuality(q.shadow, q.range); props.trees.children.forEach((m) => { m.castShadow = q.treeShadows; }); resize(); syncChips();
  }
  addEventListener('resize', resize);

  // ---------- UI ----------
  const chips = { time: $('c-time'), weather: $('c-weather'), quality: $('c-quality') };
  const mkChip = (parent, label, fn) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'chip'; b.textContent = label; b.addEventListener('click', () => { fn(); canvas.focus(); }); parent.appendChild(b); return b; };
  const chipEls = { time: PRESETS.map((p, i) => mkChip(chips.time, p.name, () => setPreset(i))), weather: [mkChip(chips.weather, 'Clear', () => setRain(0)), mkChip(chips.weather, 'Rain', () => setRain(1))], quality: Object.keys(QUALITY).map((k) => mkChip(chips.quality, k, () => setQuality(k))) };
  function syncChips() {
    chipEls.time.forEach((b, i) => b.setAttribute('aria-pressed', i === state.preset));
    chipEls.weather.forEach((b, i) => b.setAttribute('aria-pressed', i === (state.rainTarget > 0.5 ? 1 : 0)));
    chipEls.quality.forEach((b) => b.setAttribute('aria-pressed', b.textContent === state.quality));
  }
  function setPreset(i) {
    state.preset = (i + PRESETS.length) % PRESETS.length;
    let t = PRESETS[state.preset].hour; while (t < state.hour) t += 24;     // always run the clock forward
    state.hourTarget = t; syncChips();
    if (state.mode !== 'title') hud.say(PRESETS[state.preset].name);
  }
  function setRain(v) { state.rainTarget = v; syncChips(); if (state.mode !== 'title') hud.say(v ? 'Rain rolling in off the Sound' : 'Clearing up'); }
  function setMode(m) {
    state.mode = m;
    $('title').classList.toggle('gone', m !== 'title');
    $('hud').hidden = false; $('hud').classList.toggle('off', m !== 'drive' || !state.hudOn);
    $('photo').hidden = m !== 'photo';
    $('touch').hidden = !(m === 'drive' && touchDevice);
    if (m === 'drive') { rig.snap(); sound.start(); canvas.focus(); hud.lastDistrict = ''; }
    if (m === 'photo') { fly.pos.copy(camera.position); const e = new THREE.Euler().setFromQuaternion(camera.quaternion, 'YXZ'); fly.yaw = e.y; fly.pitch = e.x; fly.fov = camera.fov; sound.start(); }
  }
  $('b-drive').addEventListener('click', () => setMode('drive'));
  $('b-photo').addEventListener('click', () => setMode('photo'));

  // ---------- input ----------
  const keys = new Set();
  const touchDevice = matchMedia('(pointer: coarse)').matches;
  const touch = { l: 0, r: 0, gas: 0, brk: 0 };
  const fly = { pos: new THREE.Vector3(), yaw: 0, pitch: 0, fov: 50 };
  function teleport(i) { const s = SPOTS[i]; player.place(s.x, s.z, s.h); rig.snap(); hud.say('Fast travel · ' + s.name); }
  addEventListener('keydown', (e) => {
    if (e.target && /INPUT|TEXTAREA/.test(e.target.tagName)) return;
    if (e.target && e.target.tagName === 'BUTTON' && (e.code === 'Enter' || e.code === 'Space')) return;   // let the button act
    const k = e.code;
    if (/^Arrow|Space/.test(k)) e.preventDefault();
    if (e.repeat) { keys.add(k); return; }
    keys.add(k);
    if (state.mode === 'title') { if (k === 'Enter' || k === 'Space') setMode('drive'); if (k === 'KeyP') setMode('photo'); if (k === 'KeyT') setPreset(state.preset + 1); if (k === 'KeyN') setRain(state.rainTarget > 0.5 ? 0 : 1); return; }
    if (k === 'Escape') setMode('title');
    else if (k === 'KeyT') setPreset(state.preset + 1);
    else if (k === 'KeyN') setRain(state.rainTarget > 0.5 ? 0 : 1);
    else if (k === 'KeyP') setMode(state.mode === 'photo' ? 'drive' : 'photo');
    else if (k === 'KeyH') { state.hudOn = !state.hudOn; $('hud').classList.toggle('off', !state.hudOn || state.mode !== 'drive'); }
    else if (k === 'KeyM') { sound.setMuted(!sound.muted); hud.say(sound.muted ? 'Sound off' : 'Sound on'); }
    else if (k === 'KeyF') { (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.())?.catch?.(() => {}); }
    else if (state.mode === 'drive') {
      if (k === 'KeyC') { rig.mode = (rig.mode + 1) % 3; rig.snap(); hud.say(['Chase camera', 'Hood camera', 'Wide camera'][rig.mode]); }
      else if (k === 'KeyR') { const x = Math.round(player.pos.x / 100) * 100 - 1.75; player.place(clamp(x, -1.75, 798.25), player.pos.z, 0); rig.snap(); }
      else if (/^Digit[1-5]$/.test(k)) teleport(+k.slice(5) - 1);
    }
  });
  addEventListener('keyup', (e) => keys.delete(e.code));
  addEventListener('blur', () => keys.clear());
  let drag = null;
  canvas.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY, id: e.pointerId }; canvas.setPointerCapture?.(e.pointerId); canvas.focus(); });
  canvas.addEventListener('pointermove', (e) => {
    if (!drag || drag.id !== e.pointerId) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y; drag.x = e.clientX; drag.y = e.clientY;
    if (state.mode === 'photo') { fly.yaw -= dx * 0.0032 * (fly.fov / 50); fly.pitch = clamp(fly.pitch - dy * 0.0032 * (fly.fov / 50), -1.5, 1.5); }
    else if (state.mode === 'drive') rig.orbit(dx, dy);
  });
  const endDrag = (e) => { if (drag && drag.id === e.pointerId) drag = null; };
  canvas.addEventListener('pointerup', endDrag); canvas.addEventListener('pointercancel', endDrag);
  canvas.addEventListener('wheel', (e) => { if (state.mode === 'photo') { fly.fov = clamp(fly.fov * (e.deltaY > 0 ? 1.08 : 0.926), 12, 95); e.preventDefault(); } }, { passive: false });
  for (const [id, key] of [['t-l', 'l'], ['t-r', 'r'], ['t-gas', 'gas'], ['t-brk', 'brk']]) {
    const el = $(id);
    const set = (v) => (e) => { e.preventDefault(); touch[key] = v; el.classList.toggle('dn', !!v); };
    el.addEventListener('pointerdown', set(1)); el.addEventListener('pointerup', set(0)); el.addEventListener('pointercancel', set(0)); el.addEventListener('pointerleave', set(0));
  }
  $('t-menu').addEventListener('click', () => setMode('title'));

  // ---------- title cinematography ----------
  const kh = H(KERRY.x, KERRY.z), nb = needle.base;
  const SHOTS = [
    { dur: 11, fov: 34, a: [KERRY.x - 14, kh + 5.5, KERRY.z - 4], b: [KERRY.x + 12, kh + 5.0, KERRY.z + 2], la: [300, 118, 420], lb: [286, 112, 420] },
    { dur: 10, fov: 42, orbit: { c: [NEEDLE.x, nb + 150, NEEDLE.z], r: 135, a0: -2.5, a1: -1.85, y0: nb + 122, y1: nb + 168 } },
    { dur: 10, fov: 40, a: [-300, 9, 520], b: [-250, 13, 700], la: [330, 95, 1010], lb: [330, 100, 1040] },
    { dur: 9, fov: 52, a: [396.5, H(396.5, 610) + 1.6, 610], b: [396.5, H(396.5, 720) + 2.4, 720], la: [402, 62, 1300], lb: [402, 70, 1300] },
    { dur: 10, fov: 30, a: [WHEEL.x - 260, 30, WHEEL.z - 420], b: [WHEEL.x - 300, 34, WHEEL.z - 330], la: [NEEDLE.x, 150, NEEDLE.z + 200], lb: [NEEDLE.x, 150, NEEDLE.z + 160] },
  ];
  const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _focus = new THREE.Vector3(), _sun = new THREE.Vector3();
  function titleCamera(dt) {
    state.shotT += dt;
    let s = SHOTS[state.shot];
    if (state.shotT > s.dur) { state.shotT = 0; state.shot = (state.shot + 1) % SHOTS.length; s = SHOTS[state.shot]; }
    const t = state.shotT / s.dur, e = t;
    if (s.orbit) {
      const o = s.orbit, a = lerp(o.a0, o.a1, e);
      camera.position.set(o.c[0] + Math.cos(a) * o.r, lerp(o.y0, o.y1, e), o.c[2] + Math.sin(a) * o.r);
      camera.lookAt(o.c[0], o.c[1], o.c[2]);
    } else {
      camera.position.set(lerp(s.a[0], s.b[0], e), lerp(s.a[1], s.b[1], e), lerp(s.a[2], s.b[2], e));
      camera.lookAt(lerp(s.la[0], s.lb[0], e), lerp(s.la[1], s.lb[1], e), lerp(s.la[2], s.lb[2], e));
    }
    camera.fov = s.fov; camera.updateProjectionMatrix();
    return Math.min(1, state.shotT / 1.2, (s.dur - state.shotT) / 0.9);
  }
  function photoCamera(dt) {
    const sp = (keys.has('ShiftLeft') || keys.has('ShiftRight') ? 90 : 22) * dt;
    const fx = -Math.sin(fly.yaw) * Math.cos(fly.pitch), fy = Math.sin(fly.pitch), fz = -Math.cos(fly.yaw) * Math.cos(fly.pitch);
    const rx = Math.cos(fly.yaw), rz = -Math.sin(fly.yaw);
    const f = (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) - (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0);
    const r = (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0) - (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0);
    const u = (keys.has('KeyE') ? 1 : 0) - (keys.has('KeyQ') ? 1 : 0);
    fly.pos.x += (fx * f + rx * r) * sp; fly.pos.y += (fy * f + u) * sp; fly.pos.z += (fz * f + rz * r) * sp;
    fly.pos.y = Math.max(fly.pos.y, Math.max(H(fly.pos.x, fly.pos.z), 0) + 0.6);
    camera.position.copy(fly.pos); camera.rotation.set(fly.pitch, fly.yaw, 0, 'YXZ');
    camera.fov = damp(camera.fov, fly.fov, 8, dt); camera.updateProjectionMatrix();
  }

  function skyName() {
    const el = atm.sunEl, h = atm.hour;
    if (el < -7) return 'Night'; if (el < -1) return h > 12 ? 'Dusk' : 'Dawn'; if (el < 10) return h > 12 ? 'Golden hour' : 'Sunrise';
    return h < 11 ? 'Morning' : h < 15 ? 'Midday' : 'Afternoon';
  }
  // ---------- main loop ----------
  player.place(SPOTS[0].x, SPOTS[0].z, 0);
  if (params.has('at')) { const a = params.get('at').split(',').map(Number); player.place(a[0], a[1], a[2] || 0); }
  setQuality(state.quality);
  let last = performance.now(), frames = 0, lastImpact = 0;
  function frame(now) {
    requestAnimationFrame(frame);
    let dt = Math.min((now - last) / 1000, 0.05); last = now;
    if (SHOT) dt = 1 / 30;
    state.time += dt; const t = state.time;
    U.uTime.value = t;

    // time of day + weather glide toward their targets
    if (Math.abs(state.hourTarget - state.hour) > 0.002) {
      const step = Math.max(0.35, Math.abs(state.hourTarget - state.hour) * 1.6) * dt;
      state.hour = state.hour < state.hourTarget ? Math.min(state.hourTarget, state.hour + step) : Math.max(state.hourTarget, state.hour - step);
      atm.setTime(state.hour);
      if (Math.abs(state.hourTarget - state.hour) <= 0.002) { state.hour = state.hourTarget = ((state.hour % 24) + 24) % 24; }
    }
    if (Math.abs(state.rainTarget - state.rain) > 0.001) { state.rain = damp(state.rain, state.rainTarget, 0.9, dt); if (Math.abs(state.rainTarget - state.rain) < 0.01) state.rain = state.rainTarget; atm.setWeather(state.rain); }

    // input -> car
    const inp = player.input;
    if (state.mode === 'drive') {
      const kb = (a, b) => (keys.has(a) || keys.has(b) ? 1 : 0);
      inp.steer = clamp(kb('KeyA', 'ArrowLeft') - kb('KeyD', 'ArrowRight') + touch.l - touch.r, -1, 1);
      inp.gas = Math.max(kb('KeyW', 'ArrowUp'), touch.gas); inp.brake = Math.max(kb('KeyS', 'ArrowDown'), touch.brk); inp.hand = keys.has('Space') ? 1 : 0;
    } else { inp.steer = 0; inp.gas = 0; inp.brake = state.mode === 'title' ? 1 : 0; inp.hand = state.mode === 'title' ? 1 : 0; }
    const sub = 2;
    for (let i = 0; i < sub; i++) player.update(dt / sub, traffic);
    traffic.update(dt, player);
    props.update(t); needle.update(t);
    if (player.impact > 0.25 && t - lastImpact > 0.25) { sound.thud(player.impact); lastImpact = t; }
    player.spot.intensity = 260 * smoothstep(0.25, 0.7, U.uNight.value);
    sound.update(player, state.rain, state.mode === 'drive');

    // camera
    let fade = 1;
    if (params.has('cam')) { const c = params.get('cam').split(',').map(Number); camera.position.set(c[0], c[1], c[2]); camera.lookAt(c[3], c[4], c[5]); camera.fov = c[6] || 50; camera.updateProjectionMatrix(); }
    else if (params.has('carcam')) { const c = params.get('carcam').split(',').map(Number); camera.position.set(player.pos.x + c[0], player.y + c[1], player.pos.z + c[2]); camera.lookAt(player.pos.x, player.y + 0.7, player.pos.z); camera.fov = c[3] || 40; camera.updateProjectionMatrix(); }
    else if (state.mode === 'title') fade = titleCamera(dt);
    else if (state.mode === 'photo') photoCamera(dt);
    else rig.update(dt, player);
    state.fade = damp(state.fade, fade, 6, dt);
    // push the near plane out whenever the car is not right under the lens: far skyline stays crisp
    const near = state.mode !== 'drive' ? 1.5 : rig.mode === 1 ? 0.3 : 0.9;
    if (camera.near !== near) { camera.near = near; camera.updateProjectionMatrix(); }

    // lighting follows whatever the camera is studying
    if (state.mode === 'drive') _focus.copy(player.pos).setY(player.y);
    else { camera.getWorldDirection(_a); _focus.copy(camera.position).addScaledVector(_a, 90); _focus.y = Math.max(H(_focus.x, _focus.z), 0); }
    atm.updateEnv(); atm.update(camera, _focus);
    glowU.uPx.value = state.bufH / (2 * Math.tan(camera.fov * Math.PI / 360));
    rain.visible = state.rain > 0.02;

    // post
    const u = post.u;
    u.uExposure.value = atm.exposure; u.uTime.value = t; u.uRain.value = state.rain * (state.mode === 'drive' && rig.mode !== 1 ? 0.55 : 0.25);
    u.uSpeed.value = state.mode === 'drive' ? clamp(player.speed / 60, 0, 1) : 0; u.uFade.value = SHOT ? 1 : state.fade;
    _sun.copy(U.uSunDir.value).multiplyScalar(5000).add(camera.position).project(camera);
    camera.getWorldDirection(_a);
    const facing = _a.dot(U.uSunDir.value);
    u.uSunScreen.value.set(_sun.x * 0.5 + 0.5, _sun.y * 0.5 + 0.5);
    u.uShafts.value = facing > 0.2 ? smoothstep(0.2, 0.6, facing) * smoothstep(-3, 2, atm.sunEl) * smoothstep(40, 12, atm.sunEl) * 0.9 * (1 - state.rain) : 0;
    u.uShaftCol.value.copy(U.uGlow.value).multiplyScalar(0.6).addScalar(0.25);
    post.bloom.strength = lerp(0.30, 0.52, U.uNight.value) + state.rain * 0.1;
    post.render(dt);

    if (state.mode === 'drive') hud.update(dt, player, atm, skyName());
    // adaptive detail: step down if the machine is struggling
    if (!SHOT && state.time > 4) {
      state.fpsAcc += dt; state.fpsN++;
      if (state.fpsAcc > 3) {
        const fps = state.fpsN / state.fpsAcc; state.fpsAcc = 0; state.fpsN = 0;
        const order = ['Ultra', 'High', 'Medium', 'Low'], qi = order.indexOf(state.quality);
        if (fps < 27 && qi < order.length - 1 && !state.userQ) { setQuality(order[qi + 1]); if (state.mode === 'drive') hud.say('Detail lowered to ' + order[qi + 1] + ' to keep it smooth'); }
      }
    }
    frames++; window.__frames = frames;
  }
  chipEls.quality.forEach((b) => b.addEventListener('click', () => { state.userQ = true; }));
  syncChips();
  setMode(SHOT ? (params.get('shot') || 'drive') : 'title');
  if (SHOT) { $('hud').classList.toggle('off', params.get('shot') !== 'drive' || params.has('nohud')); $('title').classList.add('gone'); }
  window.__g = { camera, atm, scene, player, state, renderer, rig, setPreset, setRain, setMode, traffic };
  requestAnimationFrame((n) => { last = n; frame(n); });
  setTimeout(() => $('loading').classList.add('gone'), SHOT ? 0 : 350);
}

// let the loading card paint before the heavy world build
requestAnimationFrame(() => setTimeout(() => {
  try { boot(); } catch (e) {
    console.error(e);
    const m = $('load-msg'); if (m) m.textContent = 'This device could not start the 3D renderer (WebGL2 is required). ' + (e && e.message ? e.message : '');
  }
}, 30));
