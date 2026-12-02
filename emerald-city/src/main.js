import * as THREE from 'three';
import { Atmosphere, U } from './atmosphere.js';
import { createGround } from './ground.js';
import { createMountains } from './mountains.js';
import { createWater } from './water.js';
import { createCity } from './buildings.js';
import { createNeedle } from './needle.js';
import { createProps, createRain, glowU } from './props.js';
import { Player, CameraRig } from './vehicle.js';
import { Aircraft, FlightCam, KEEL } from './aircraft.js';
import { Skydiver, DiveCam } from './skydiver.js';
import { Walker, WalkCam } from './hero.js';
import { Errands } from './errands.js';
import { ReflectionProbe } from './probe.js';
import { Pearls } from './collect.js';
import { Races } from './race.js';
import { Particles } from './particles.js';
import { Story } from './story.js';
import { buildCityHeights } from './skyvis.js';
import { updateShopLight } from './cafe.js';
import { Traffic } from './traffic.js';
import { Pedestrians } from './pedestrians.js';
import { Police } from './police.js';
import { createFun } from './fun.js';
import { Post } from './post.js';
import { Hud } from './hud.js';
import { Sound } from './audio.js';
import { H, groundHeight, KERRY, NEEDLE, WHEEL, RAINIER } from './world.js';
import { clamp, damp, lerp, smoothstep } from './util.js';
import { bootViewer } from './viewer.js';
import { loadAssets } from './assets.gen.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const SHOT = params.has('shot');
const NORENDER = params.has('norender');      // automated playthroughs: run the game, skip the drawing

const PRESETS = [
  { name: 'Golden hour', hour: 18.62 }, { name: 'Dusk', hour: 19.42 }, { name: 'Night', hour: 22.0 },
  { name: 'Midday', hour: 12.6 }, { name: 'Morning', hour: 7.15 },
];
// Detail levels trade shadows and anti-aliasing, not sharpness: every level renders at least one buffer pixel per
// CSS pixel, and as many device pixels as its budget allows (up to 2x).
const QUALITY = {
  Ultra: { px: 8.4e6, min: 1, probe: true, ssr: true, shadow: 4096, range: 230, near: 4096, nearRange: 60, treeShadows: true, samples: 4 },
  High: { px: 4.4e6, min: 1, probe: true, ssr: true, shadow: 2048, range: 210, near: 4096, nearRange: 56, treeShadows: true, samples: 4 },
  Medium: { px: 2.6e6, min: 1, shadow: 2048, range: 190, near: 2048, nearRange: 44, treeShadows: true, samples: 4 },
  Low: { px: 1.6e6, min: 0.85, shadow: 2048, range: 110, near: 0, nearRange: 44, treeShadows: false, samples: 2 },
};
const SPOTS = [
  { name: 'Kerry Park', x: 98.25, z: -668, h: 0 }, { name: 'Seattle Center', x: 198.25, z: -210, h: 0 },
  { name: 'Downtown', x: 398.25, z: 700, h: 0 }, { name: 'Waterfront', x: -1.75, z: 560, h: 0 }, { name: 'Pioneer Square', x: 201.75, z: 1600, h: Math.PI },
];
const FLY_SPOTS = [
  { name: 'Elliott Bay · water take-off', kind: 'water' },
  { name: 'Over downtown', kind: 'air', o: { x: -520, y: 430, z: -700, heading: 0.62, speed: 58 } },
  { name: 'Kerry Park fly-by', kind: 'air', o: { x: 60, y: 210, z: -1500, heading: 0.22, speed: 55 } },
  { name: 'Rainier approach', kind: 'air', o: { x: RAINIER.x + 300, y: 2300, z: 7800, heading: -0.03, speed: 62, throttle: 0.9 } },
  { name: 'Rainier summit', kind: 'air', o: { x: RAINIER.x - 2600, y: 3250, z: RAINIER.z - 2200, heading: 0.9, speed: 60, throttle: 0.9 } },
];
const TARGET = [285, 30];        // the bullseye painted on the Seattle Center plaza
const DIVE_SPOTS = [
  { name: 'Seattle Center', x: TARGET[0] - 380, y: 2500, z: TARGET[1] - 520, heading: 0.63 },
  { name: 'Space Needle', x: NEEDLE.x - 60, y: 1500, z: NEEDLE.z - 260, heading: 0.2 },
  { name: 'Downtown towers', x: 300, y: 1900, z: 760, heading: 0.4 },
  { name: 'Elliott Bay', x: -420, y: 1600, z: 300, heading: 1.2 },
  { name: 'Rainier summit', x: RAINIER.x - 250, y: 4450, z: RAINIER.z - 500, heading: 0.4 },
];

function boot() {
  const canvas = $('view');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false });
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.NoToneMapping;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, 1, 0.5, 60000);
  const atm = new Atmosphere(scene, renderer);
  const mtn = createMountains();
  scene.add(createGround(), mtn.group, createWater());
  const city = createCity(); scene.add(city.group);
  const needle = createNeedle(); scene.add(needle.group);
  const props = createProps(city, needle); scene.add(props.group);
  const rain = createRain(); scene.add(rain);
  buildCityHeights();
  const player = new Player(scene);
  const plane = new Aircraft(scene);
  const diver = new Skydiver(scene);
  const walker = new Walker(scene), walkCam = new WalkCam(camera);
  const traffic = new Traffic(scene, 3.4);
  const peds = new Pedestrians(scene, 760);
  const police = new Police(scene);
  const fun = createFun(scene, props.ferry);
  const errands = new Errands(scene);
  const pearls = new Pearls(scene, mtn.summit);
  const races = new Races(scene);
  const fx = new Particles(scene);
  const story = new Story(TARGET, mtn.summit);
  const probe = new ReflectionProbe(renderer, scene); probe.attach(player.root);
  const rig = new CameraRig(camera), flyCam = new FlightCam(camera), diveCam = new DiveCam(camera);
  const post = new Post(renderer, scene, camera);
  renderer.info.autoReset = false;
  const hud = new Hud();
  const sound = new Sound();

  const state = {
    mode: 'title', prev: 'drive', preset: 0, hour: PRESETS[0].hour, hourTarget: PRESETS[0].hour, rain: 0, rainTarget: 0,
    quality: 'High', hudOn: true, fade: 0, shotT: 0, shot: 0, time: 0, sim: 0, slow: false, heatT: 0, fpsAcc: 0, fpsN: 0, landedShown: false, flash: 0,
  };
  if (params.has('time')) state.hour = state.hourTarget = parseFloat(params.get('time'));
  if (params.has('rain')) state.rain = state.rainTarget = parseFloat(params.get('rain'));
    if (matchMedia('(pointer: coarse)').matches || innerWidth < 720) state.quality = 'Medium';      // phones: lighter shadows, same sharpness
  if (params.has('q')) state.quality = params.get('q');
  atm.setTime(state.hour); atm.setWeather(state.rain);

  function resize() {
    const q = QUALITY[state.quality], w = Math.max(innerWidth, 2), h = Math.max(innerHeight, 2), dpr = Math.min(devicePixelRatio || 1, 2, Math.max(Math.sqrt(q.px / (w * h)), q.min));
    const W = Math.round(w * dpr), Hh = Math.round(h * dpr);
    renderer.setPixelRatio(1); renderer.setSize(W, Hh, false);
    post.setScreenSpace(q.ssr ? 2 : state.quality === 'Medium' ? 1 : 0);
    U.uGI.value = q.ssr ? 1 : 0;
    post.setSamples(dpr >= 1.7 ? Math.min(q.samples, 2) : q.samples);      // supersampled already: fewer MSAA samples needed
    post.setSize(W, Hh); camera.aspect = w / h; camera.updateProjectionMatrix();
    state.bufH = Hh;
  }
  function setQuality(name) {
    state.quality = name; const q = QUALITY[name];
    atm.setShadowQuality(q.shadow, q.range, q.near, q.nearRange); props.setTreeShadows(q.treeShadows); resize(); syncChips();
  }
  addEventListener('resize', resize);

  // ---------- UI ----------
  const chips = { time: $('c-time'), weather: $('c-weather'), quality: $('c-quality') };
  const mkChip = (parent, label, fn) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'chip'; b.textContent = label; b.addEventListener('click', () => { fn(); canvas.focus(); }); parent.appendChild(b); return b; };
  const chipEls = { time: PRESETS.map((p, i) => mkChip(chips.time, p.name, () => setPreset(i))), weather: [mkChip(chips.weather, 'Clear', () => setRain(0)), mkChip(chips.weather, 'Rain', () => setRain(1))], quality: Object.keys(QUALITY).map((k) => mkChip(chips.quality, k, () => { state.userQ = true; setQuality(k); })) };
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
  const touchDevice = matchMedia('(pointer: coarse)').matches;
  const playing = (m) => m === 'drive' || m === 'fly' || m === 'dive' || m === 'walk';
  const fly = { pos: new THREE.Vector3(), yaw: 0, pitch: 0, fov: 50 };
  function setMode(m) {
    if (playing(state.mode)) state.prev = state.mode;
    state.mode = m;
    $('title').classList.toggle('gone', m !== 'title');
    $('hud').hidden = false; $('hud').classList.toggle('off', !playing(m) || !state.hudOn);
    $('photo').hidden = m !== 'photo';
    $('touch').hidden = !(playing(m) && touchDevice);
    $('t-act').textContent = m === 'dive' ? 'OPEN' : m === 'drive' ? 'EXIT' : 'JUMP'; $('t-act').hidden = false;
    if (m !== 'walk' && m !== 'photo' && m !== 'title') walker.root.visible = false;
    if (playing(m)) { sound.start(); canvas.focus(); hud.lastDistrict = ''; }
    if (m === 'drive') rig.snap();
    if (m === 'photo') { fly.pos.copy(camera.position); const e = new THREE.Euler().setFromQuaternion(camera.quaternion, 'YXZ'); fly.yaw = e.y; fly.pitch = e.x; fly.fov = camera.fov; sound.start(); }
  }
  function startDrive() { diver.root.visible = false; diver.state = 'idle'; walker.root.visible = false; state.inCar = true; setMode('drive'); if (!state.tipped) { state.tipped = true; hud.say('SHIFT nitro · B horn · Z slow-mo · look for the orange ramps', 7); } }
  function startFly(i = 0) {
    const s = FLY_SPOTS[i]; plane.spawn(s.kind, s.o); flyCam.snap(); diver.root.visible = false; diver.state = 'idle'; state.inCar = false;
    setMode('fly');
    hud.say(s.kind === 'water' ? 'W throttle up · hold ↓ to lift off at 70 kt · ← → bank · J to jump' : s.name + ' · ↑ ↓ pitch · ← → bank · W S throttle · J to jump', 7);
  }
  const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _focus = new THREE.Vector3(), _sun = new THREE.Vector3(), _v2 = new THREE.Vector2();
  function startDive(i = -1) {
    if (i < 0 && state.mode === 'fly' && plane.root.visible && !plane.onWater && plane.pos.y - Math.max(groundHeight(plane.pos.x, plane.pos.z), 0) > 60) {
      _a.set(0, -1.9, -0.6).applyQuaternion(plane.quat).add(plane.pos);
      diver.start(_a, plane.vel, plane.heading);
    } else {
      const s = DIVE_SPOTS[Math.max(i, 0)];
      plane.spawn('air', { x: s.x, y: s.y, z: s.z, heading: s.heading, speed: 56, throttle: 0.7 });
      _a.set(s.x, s.y - 2.2, s.z); diver.start(_a, plane.vel, s.heading);
    }
    plane.auto = true; diveCam.snap(); state.landedShown = false; state.inCar = false;
    setMode('dive');
    hud.say('W track forward · S slow down · A D turn · SPACE opens the parachute', 7);
  }
  // ---- on foot ----
  function startWalk(x, z, heading, y = null) {
    diver.root.visible = false; diver.state = 'idle';
    if (x === undefined) {
      // step out of the driver's door
      const h = player.heading; x = player.pos.x + Math.cos(h) * 1.75; z = player.pos.z - Math.sin(h) * 1.75; heading = h;
    }
    walker.place(x, z, heading, y); walkCam.snap(walker); state.inCar = false; setMode('walk');
    if (!state.tippedWalk) { state.tippedWalk = true; hud.say('WASD move · SHIFT sprint · SPACE jump, again to flap, hold to glide · B roar · X dance · E drive', 9); }
  }
  function nearCar() { return Math.hypot(walker.pos.x - player.pos.x, walker.pos.z - player.pos.z) < 3.6 && Math.abs(walker.pos.y - player.y) < 2.5; }
  function callCar() {
    const x = clamp(Math.round(walker.pos.x / 100) * 100, 0, 800) - 1.75, z = clamp(walker.pos.z, -940, 1660);
    player.place(x, z, 0); hud.say(`Your car is waiting on ${Math.hypot(x - walker.pos.x, z - walker.pos.z) < 60 ? 'the avenue beside you' : 'the nearest avenue'}`, 4);
  }
  function useKey() {
    const m = state.mode;
    if (m === 'drive') { if (Math.abs(player.vf) > 3.5 || player.air) hud.say('Stop the car first', 2); else startWalk(); }
    else if (m === 'walk') { if (nearCar()) startDrive(); else hud.say(`Your car is ${fmt(Math.hypot(walker.pos.x - player.pos.x, walker.pos.z - player.pos.z))} m away · R brings it round`, 4); }
    else if (m === 'dive' && diver.state === 'landed') walkFromLanding();
  }
  function walkFromLanding() { const L = diver.landing; startWalk(L.x, L.z, diver.heading, L.kind === 'water' ? null : L.y); }
  function roar() {
    walker.roar = 1; walker.dance = false; sound.roar?.();
    const n = peds.startle(walker.pos.x, walker.pos.z, 16);
    hud.say(n > 3 ? `${n} people were startled by a very small dragon` : n ? 'Rawr.' : 'Rawr. (Nobody heard.)', 2.6);
  }
  function backToCar() {
    const x = clamp(Math.round(diver.pos.x / 100) * 100, 0, 800) - 1.75, z = clamp(diver.pos.z, -940, 1660);
    if (diver.state === 'landed') player.place(x, z, 0);
    startDrive();
  }
  $('b-drive').addEventListener('click', startDrive);
  $('b-fly').addEventListener('click', () => startFly(0));
  $('b-dive').addEventListener('click', () => startDive(0));
  $('b-photo').addEventListener('click', () => setMode('photo'));
  $('b-walk').addEventListener('click', () => startWalk());

  // ---------- input ----------
  const keys = new Set();
  const touch = { l: 0, r: 0, gas: 0, brk: 0 };
  let deployEdge = false;
  function teleport(i) { const s = SPOTS[i]; player.place(s.x, s.z, s.h); rig.snap(); hud.say('Fast travel · ' + s.name); }
  function action() { if (state.mode === 'fly') startDive(-1); else if (state.mode === 'dive') { if (diver.state === 'landed') walkFromLanding(); else deployEdge = true; } else if (state.mode === 'walk') { if (nearCar() && walker.onGround) useKey(); else walker.input.jump = true; } else if (state.mode === 'drive') useKey(); }
  addEventListener('keydown', (e) => {
    if (e.target && /INPUT|TEXTAREA/.test(e.target.tagName)) return;
    if (e.target && e.target.tagName === 'BUTTON' && (e.code === 'Enter' || e.code === 'Space')) return;   // let the button act
    const k = e.code;
    if (/^Arrow|Space/.test(k)) e.preventDefault();
    if (e.repeat) { keys.add(k); return; }
    keys.add(k);
    const m = state.mode;
    if (m === 'title') { if (k === 'Enter' || k === 'Space') startDrive(); if (k === 'KeyG') startFly(0); if (k === 'KeyJ') startDive(0); if (k === 'KeyE') startWalk(); if (k === 'KeyP') setMode('photo'); if (k === 'KeyT') setPreset(state.preset + 1); if (k === 'KeyN') setRain(state.rainTarget > 0.5 ? 0 : 1); return; }
    if (k === 'Escape') setMode('title');
    else if (k === 'KeyT') setPreset(state.preset + 1);
    else if (k === 'KeyN') setRain(state.rainTarget > 0.5 ? 0 : 1);
    else if (k === 'KeyP') setMode(m === 'photo' ? state.prev : 'photo');
    else if (k === 'KeyH') { state.hudOn = !state.hudOn; $('hud').classList.toggle('off', !state.hudOn || !playing(state.mode)); }
    else if (k === 'KeyM') { sound.setMuted(!sound.muted); hud.say(sound.muted ? 'Sound off' : 'Sound on'); }
    else if (k === 'KeyO') { state.perf = !state.perf; $('perf').hidden = !state.perf; }
    else if (k === 'KeyZ') { state.slow = !state.slow; hud.say(state.slow ? 'Slow motion' : 'Real time'); }
    else if (k === 'KeyF') { (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.())?.catch?.(() => {}); }
    else if (k === 'KeyE' && m !== 'photo') useKey();
    else if (k === 'KeyG') { if (m === 'fly') startDrive(); else startFly(0); }
    else if (k === 'KeyJ') { if (m === 'fly') startDive(-1); else startDive(0); }
    else if (m === 'drive') {
      if (k === 'KeyC') { rig.mode = (rig.mode + 1) % 3; rig.snap(); hud.say(['Chase camera', 'Hood camera', 'Wide camera'][rig.mode]); }
      else if (k === 'KeyR') { const x = Math.round(player.pos.x / 100) * 100 - 1.75; player.place(clamp(x, -1.75, 798.25), player.pos.z, 0); rig.snap(); }
      else if (/^Digit[1-5]$/.test(k)) teleport(+k.slice(5) - 1);
      else if (k === 'KeyB') { sound.horn(); const n = peds.startle(player.pos.x, player.pos.z, 28); if (n > 5) hud.say(`${n} people just jumped`, 2.5); }
    } else if (m === 'walk') {
      if (k === 'Space') walker.input.jump = true;
      else if (k === 'KeyB') roar();
      else if (k === 'KeyX') { walker.dance = !walker.dance; if (walker.dance) hud.say('Dance break', 2); }
      else if (k === 'KeyR') callCar();
      else if (k === 'KeyC') { walkCam.dist = walkCam.dist > 7 ? 3.0 : walkCam.dist > 4 ? 8.5 : 4.4; }
      else if (/^Digit[1-5]$/.test(k)) { const s = SPOTS[+k.slice(5) - 1]; player.place(s.x, s.z, s.h); startWalk(); hud.say('Fast travel · ' + s.name); }
    } else if (m === 'fly') {
      if (k === 'KeyC') { flyCam.mode = (flyCam.mode + 1) % 3; flyCam.snap(); hud.say(['Chase camera', 'Nose camera', 'Wide camera'][flyCam.mode]); }
      else if (k === 'KeyR') startFly(1);
      else if (/^Digit[1-5]$/.test(k)) startFly(+k.slice(5) - 1);
    } else if (m === 'dive') {
      if (k === 'Space') { if (diver.state === 'landed') walkFromLanding(); else deployEdge = true; }
      else if (k === 'Enter' && diver.state === 'landed') backToCar();
      else if (k === 'KeyR') startDive(0);
      else if (/^Digit[1-5]$/.test(k)) startDive(+k.slice(5) - 1);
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
    else if (state.mode === 'fly') flyCam.orbit(dx, dy);
    else if (state.mode === 'dive') diveCam.orbit(dx, dy);
    else if (state.mode === 'walk') walkCam.orbit(dx, dy);
  });
  const endDrag = (e) => { if (drag && drag.id === e.pointerId) drag = null; };
  canvas.addEventListener('pointerup', endDrag); canvas.addEventListener('pointercancel', endDrag);
  canvas.addEventListener('wheel', (e) => { if (state.mode === 'walk') { walkCam.zoom(e.deltaY > 0 ? 1.1 : 0.91); e.preventDefault(); } else if (state.mode === 'photo') { fly.fov = clamp(fly.fov * (e.deltaY > 0 ? 1.08 : 0.926), 12, 95); e.preventDefault(); } }, { passive: false });
  for (const [id, key] of [['t-l', 'l'], ['t-r', 'r'], ['t-gas', 'gas'], ['t-brk', 'brk']]) {
    const el = $(id);
    const set = (v) => (e) => { e.preventDefault(); touch[key] = v; el.classList.toggle('dn', !!v); };
    el.addEventListener('pointerdown', set(1)); el.addEventListener('pointerup', set(0)); el.addEventListener('pointercancel', set(0)); el.addEventListener('pointerleave', set(0));
  }
  $('t-menu').addEventListener('click', () => setMode('title'));
  $('t-act').addEventListener('click', action);

  // ---------- title cinematography ----------
  const kh = H(KERRY.x, KERRY.z), nb = needle.base;
  const SHOTS = [
    { dur: 11, fov: 34, a: [KERRY.x - 14, kh + 5.5, KERRY.z - 4], b: [KERRY.x + 12, kh + 5.0, KERRY.z + 2], la: [300, 118, 420], lb: [286, 112, 420] },
    { dur: 10, fov: 42, orbit: { c: [NEEDLE.x, nb + 150, NEEDLE.z], r: 135, a0: -2.5, a1: -1.85, y0: nb + 122, y1: nb + 168 } },
    { dur: 10, fov: 40, a: [-300, 9, 520], b: [-250, 13, 700], la: [330, 95, 1010], lb: [330, 100, 1040] },
    { dur: 9, fov: 52, a: [396.5, H(396.5, 610) + 1.6, 610], b: [396.5, H(396.5, 720) + 2.4, 720], la: [402, 62, 1300], lb: [402, 70, 1300] },
    { dur: 10, fov: 30, a: [WHEEL.x - 260, 30, WHEEL.z - 420], b: [WHEEL.x - 300, 34, WHEEL.z - 330], la: [NEEDLE.x, 150, NEEDLE.z + 200], lb: [NEEDLE.x, 150, NEEDLE.z + 160] },
  ];
  function titleCamera(dt) {
    state.shotT += dt;
    let s = SHOTS[state.shot];
    if (state.shotT > s.dur) { state.shotT = 0; state.shot = (state.shot + 1) % SHOTS.length; s = SHOTS[state.shot]; }
    const e = state.shotT / s.dur;
    camera.up.set(0, 1, 0);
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
    const sp = (keys.has('ShiftLeft') || keys.has('ShiftRight') ? 160 : 22) * dt;
    const fx = -Math.sin(fly.yaw) * Math.cos(fly.pitch), fy = Math.sin(fly.pitch), fz = -Math.cos(fly.yaw) * Math.cos(fly.pitch);
    const rx = Math.cos(fly.yaw), rz = -Math.sin(fly.yaw);
    const f = (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) - (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0);
    const r = (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0) - (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0);
    const u = (keys.has('KeyE') ? 1 : 0) - (keys.has('KeyQ') ? 1 : 0);
    fly.pos.x += (fx * f + rx * r) * sp; fly.pos.y += (fy * f + u) * sp; fly.pos.z += (fz * f + rz * r) * sp;
    fly.pos.y = Math.max(fly.pos.y, Math.max(groundHeight(fly.pos.x, fly.pos.z), 0) + 0.6);
    camera.up.set(0, 1, 0);
    camera.position.copy(fly.pos); camera.rotation.set(fly.pitch, fly.yaw, 0, 'YXZ');
    camera.fov = damp(camera.fov, fly.fov, 8, dt); camera.updateProjectionMatrix();
  }
  function skyName() {
    const el = atm.sunEl, h = atm.hour;
    if (el < -7) return 'Night'; if (el < -1) return h > 12 ? 'Dusk' : 'Dawn'; if (el < 10) return h > 12 ? 'Golden hour' : 'Sunrise';
    return h < 11 ? 'Morning' : h < 15 ? 'Midday' : 'Afternoon';
  }
  const fmt = (n) => Math.round(n).toLocaleString('en-US');
  function landingReport() {
    const L = diver.landing, dT = Math.hypot(L.x - TARGET[0], L.z - TARGET[1]), dN = Math.hypot(L.x - NEEDLE.x, L.z - NEEDLE.z);
    let where;
    if (L.kind === 'water') where = 'Splashdown in Elliott Bay';
    else if (L.kind === 'dyn') where = `You landed on ${L.name}`;
    else if (L.kind === 'roof' && dN < 24 && L.y > needle.base + 100) where = 'You landed on the Space Needle';
    else if (Math.hypot(L.x - mtn.summit[0], L.z - mtn.summit[2]) < 45) where = 'Summit of Mount Rainier · Columbia Crest, 14,410 ft';
    else if (Math.hypot(L.x - peds.squatch.x, L.z - peds.squatch.z) < 70) where = 'You found Sasquatch. He is not impressed';
    else if (L.kind === 'roof') where = `Rooftop landing, ${fmt(L.y - H(L.x, L.z))} m above the street`;
    else if (Math.hypot(L.x - RAINIER.x, L.z - RAINIER.z) < RAINIER.r * 0.6) where = `Down on Mount Rainier at ${fmt((L.y + 30) / RAINIER.h * 14410)} ft`;
    else if (dT < 8) where = 'Bullseye';
    else if (dT < 400) where = `${fmt(dT)} m from the bullseye`;
    else where = 'Down safe';
    const how = L.freefall ? 'no canopy' : L.sink > 6.5 ? `hard, ${L.sink.toFixed(1)} m/s` : L.sink < 2.6 ? `feather-soft, ${L.sink.toFixed(1)} m/s` : `${L.sink.toFixed(1)} m/s`;
    hud.say(`${where} · ${how} · SPACE walk from here · ENTER back to the car · J jump again`, 12);
  }

  // ---------- main loop ----------
  player.place(SPOTS[0].x, SPOTS[0].z, 0);
  if (params.has('at')) { const a = params.get('at').split(',').map(Number); player.place(a[0], a[1], a[2] || 0); }
  setQuality(state.quality);
  let last = performance.now(), frames = 0, lastImpact = 0;
  const hudO = { x: 0, z: 0, heading: 0, big: 0, unit: 'MPH', chip: 'N', sub: '', air: false, range: 420, target: null, label: '' };
  function frame(now) {
    requestAnimationFrame(frame);
    renderer.info.reset();
    let dt = Math.min((now - last) / 1000, 0.05); last = now;
    if (SHOT) dt = 1 / 30;
    state.time += dt; const mode = state.mode;
    const sdt = dt * (state.slow ? 0.22 : 1);
    state.sim += sdt; const t = state.sim;
    U.uTime.value = t;

    // time of day + weather glide toward their targets
    if (Math.abs(state.hourTarget - state.hour) > 0.002) {
      const step = Math.max(0.35, Math.abs(state.hourTarget - state.hour) * 1.6) * dt;
      state.hour = state.hour < state.hourTarget ? Math.min(state.hourTarget, state.hour + step) : Math.max(state.hourTarget, state.hour - step);
      atm.setTime(state.hour);
      if (Math.abs(state.hourTarget - state.hour) <= 0.002) { state.hour = state.hourTarget = ((state.hour % 24) + 24) % 24; }
    }
    if (Math.abs(state.rainTarget - state.rain) > 0.001) { state.rain = damp(state.rain, state.rainTarget, 0.9, dt); if (Math.abs(state.rainTarget - state.rain) < 0.01) state.rain = state.rainTarget; atm.setWeather(state.rain); }

    // ---------- input ----------
    const kb = (a, b) => (keys.has(a) || (b && keys.has(b)) ? 1 : 0);
    const inp = player.input;
    if (mode === 'drive') {
      inp.steer = clamp(kb('KeyA', 'ArrowLeft') - kb('KeyD', 'ArrowRight') + touch.l - touch.r, -1, 1);
      inp.gas = Math.max(kb('KeyW', 'ArrowUp'), touch.gas); inp.brake = Math.max(kb('KeyS', 'ArrowDown'), touch.brk); inp.hand = keys.has('Space') ? 1 : 0;
      inp.boost = kb('ShiftLeft', 'ShiftRight');
    } else { inp.steer = 0; inp.gas = 0; inp.brake = 1; inp.hand = 1; inp.boost = 0; }
    player.active = mode === 'drive';
    const pi = plane.input;
    if (mode === 'fly' && !plane.auto) {
      const rud = kb('KeyD') - kb('KeyA');
      pi.pitch = clamp(kb('ArrowDown') - kb('ArrowUp') + touch.brk, -1, 1);
      pi.roll = clamp(kb('ArrowRight') - kb('ArrowLeft') + rud * 0.55 + touch.r - touch.l, -1, 1);
      pi.yaw = rud; pi.thr = kb('KeyW') - kb('KeyS') + touch.gas - (touchDevice && !touch.gas ? 0.25 : 0);
    } else if (!plane.auto) { pi.pitch = pi.roll = pi.yaw = 0; pi.thr = -1; }
    if (mode === 'walk') {
      const f = kb('KeyW', 'ArrowUp') - kb('KeyS', 'ArrowDown') + touch.gas - touch.brk, r = kb('KeyD', 'ArrowRight') - kb('KeyA', 'ArrowLeft') + touch.r - touch.l;
      walkCam.forward(_a);
      walker.input.mx = _a.x * f - _a.z * r; walker.input.mz = _a.z * f + _a.x * r;
      walker.input.run = kb('ShiftLeft', 'ShiftRight') ? 1 : 0.52; walker.input.hold = keys.has('Space') || touch.gas > 0 && !walker.onGround;
    }
    walker.active = mode === 'walk';
    if (mode !== 'walk' || !walker.root.visible) walker.blob.visible = false;
    if (touchDevice && mode === 'walk') { const lab = nearCar() && walker.onGround ? 'DRIVE' : 'JUMP'; if (state.actLab !== lab) { state.actLab = lab; $('t-act').textContent = lab; } }
    if (mode === 'dive') {
      diver.input.fwd = clamp(kb('KeyW', 'ArrowUp') - kb('KeyS', 'ArrowDown') + touch.gas - touch.brk, -1, 1);
      diver.input.turn = clamp(kb('KeyA', 'ArrowLeft') - kb('KeyD', 'ArrowRight') + touch.l - touch.r, -1, 1);
      diver.input.deploy = deployEdge; deployEdge = false;
    }

    // ---------- simulation ----------
    for (let i = 0; i < 2; i++) player.update(sdt / 2, traffic);
    traffic.update(sdt, player, camera);
    peds.update(sdt, t, player, traffic, camera);
    for (let i = 0; i < 2; i++) plane.update(sdt / 2);
    if (mode === 'walk') {
      for (let i = 0; i < 2; i++) walker.update(sdt / 2, traffic, player);
      const ev = walker.event; walker.event = null;
      if (ev === 'hit') { hud.say(walker.ouch(), 3.5); sound.thud(0.9); }
      else if (ev === 'bounce') { sound.thud(0.5); fx.burst(8, walker.pos.x, walker.pos.y + 0.1, walker.pos.z, 2.2, 0.8, { size: 0.4, grow: 1.6, alpha: 0.22, shade: 0.4, life: 0.9 }); }
      else if (ev === 'thud') { fx.burst(16, walker.pos.x, walker.pos.y + 0.1, walker.pos.z, 3.2, 1.0, { size: 0.5, grow: 2.0, alpha: 0.26, shade: 0.4, life: 1.2 }); sound.thud(0.7); hud.say('Landed on the belly. It is built for that.', 3); }
      else if (ev === 'splash') { fx.burst(22, walker.pos.x, 0.1, walker.pos.z, 2.6, 5.5, { size: 0.3, grow: 0.9, alpha: 0.5, shade: 0.95, life: 0.9 }); sound.thud(0.5); hud.say('Dragons float. Good to know.', 3); }
      else if (ev === 'land') { sound.thud(0.18); if (walker.surface !== 'water') fx.burst(5, walker.pos.x, walker.pos.y + 0.05, walker.pos.z, 1.4, 0.4, { size: 0.3, grow: 1.2, alpha: 0.16, shade: 0.45, life: 0.7 }); }
      if (walker.stepped) { walker.stepped = false; sound.step?.(walker.speed); }
      if (walker.speed > 4.5 && walker.onGround && (state.bumpT = (state.bumpT || 0) - sdt) < 0) { state.bumpT = 0.5; peds.startle(walker.pos.x, walker.pos.z, 1.6); }
    }
    // ---- saucer, stunts, splashes, the law ----
    const fe = fun.update(sdt, t, { car: mode === 'drive' ? player : null, plane: mode === 'fly' ? plane.pos : null });
    player.lift = fe.lift || null;
    if (fe.abductStart) hud.say('Uh oh.', 4); if (fe.abductEnd) { hud.say('Returned. Warranty void.', 5); player.lift = null; }
    if (fe.fled && mode === 'fly') hud.say('It saw you. It left.', 4);
    if (player.stunt) { const s = player.stunt; player.stunt = null; if (s.t > 1.05 && mode === 'drive' && !s.wet) hud.say(`${s.t > 2.6 ? 'HUGE AIR' : 'AIR'} ${s.t.toFixed(1)} s · ${Math.round(s.dist)} m${s.flips ? ` · ${s.flips} flip${s.flips > 1 ? 's' : ''}` : ''}${s.spins ? ` · ${s.spins * 360}° spin` : ''}${s.clean ? '' : ' · landed on the roof, mostly'}`, 5); }
    if (player.splash) { fx.burst(40, player.pos.x, 0.2, player.pos.z, 5, 8, { size: 0.5, grow: 1.4, alpha: 0.55, shade: 0.95, life: 1.2 }); player.splash = false; if (mode === 'drive') { hud.say('Not a boat.', 3.5); sound.thud(0.8); } }
    if (player.inWater > 3.4 && mode === 'drive') { player.place(-1.75, clamp(player.pos.z, -900, 1600), 0); rig.snap(); state.flash = 1; hud.say('Towed out of Elliott Bay · $127 fee', 5); }
    if (player.pedHit) { police.addHeat(0.45 * player.pedHit); player.pedHit = 0; }
    state.heatT -= dt; if (player.hitCar) { player.hitCar = false; if (state.heatT <= 0) { police.addHeat(0.3); state.heatT = 1.2; } }
    const law = police.update(sdt, player, mode === 'drive');
    sound.siren(police.sirenOn && mode === 'drive');
    if (law === 'busted') { state.flash = 1; player.place(SPOTS[1].x, SPOTS[1].z, 0); rig.snap(); hud.say('BUSTED · cited for reckless latte spillage · $50', 7); }
    if (plane.crashed) {
      const why = plane.why; plane.crashed = 0;
      if (mode === 'fly') { state.flash = 1; hud.say(`${why} · back in the air over the bay`, 5); plane.spawn('air', FLY_SPOTS[1].o); flyCam.snap(); sound.thud(1); }
      else plane.root.visible = false;
    }
    if (mode === 'dive' || diver.state === 'landed') diver.update(sdt);
    if (mode === 'dive' && diver.state === 'landed' && !state.landedShown) { state.landedShown = true; landingReport(); sound.thud(clamp(diver.landing.sink / 8, 0.3, 1)); }
    if (mode === 'dive' && diver.aad) { diver.aad = false; hud.say('Automatic activation device fired · steer with A D, flare with S', 6); }
    props.update(t); needle.update(t);
    {
      const who = mode === 'drive' ? player : mode === 'walk' ? walker : null;
      const ev = errands.update(sdt, t, who ? who.pos : null, who ? who.speed : 0);
      if (ev) { hud.say(ev.say, ev.secs); if (ev.paid) sound.chime?.(); else if (ev.failed) sound.thud(0.4); }
      if (playing(mode)) { const sl = story.update({ mode, walker, player, plane, diver, needleBase: needle.base }); if (sl) { hud.say(sl, 9); sound.chime?.(); } }
      const rv = races.update(sdt, mode === 'drive' ? player : null);
      if (rv) { if (rv.say) hud.say(rv.say, rv.secs); if (rv.good) sound.chime?.(); }
      const whoP = mode === 'walk' ? walker.pos : mode === 'drive' ? _a.copy(player.pos).setY(player.y + 0.6) : mode === 'dive' ? diver.pos : mode === 'fly' ? plane.pos : null;
      const got = pearls.update(t, whoP, mode === 'fly' ? 14 : mode === 'drive' ? 3 : 2.2);
      if (got) { sound.chime?.(); hud.say(pearls.found === pearls.total ? `Golden pearl from ${got.name} · that is all ${pearls.total}. The city is yours.` : `Golden pearl from ${got.name} · ${pearls.found} of ${pearls.total}`, 6); }
    }
    player.driver.root.visible = state.inCar !== false; if (player.driver.root.visible) player.driver.pose(sdt, { sit: 1, turn: player.input.steer * 2.2 });
    if (player.impact > 0.25 && t - lastImpact > 0.25) { sound.thud(player.impact); lastImpact = t; }
    player.spot.intensity = 260 * smoothstep(0.25, 0.7, U.uNight.value);
    if (mode === 'fly') sound.update({ vf: 14 + plane.rpm * 40, throttle: plane.throttle, slip: plane.spray * 6 }, state.rain, true, plane.speed * 0.8);
    else if (mode === 'dive') sound.update({ vf: 0, throttle: 0, slip: 0 }, state.rain, false, diver.state === 'landed' ? 2 : diver.speed * (diver.state === 'freefall' ? 1.5 : 0.9));
    else if (mode === 'walk') sound.update({ vf: 0, throttle: 0, slip: 0 }, state.rain, false, 2 + (walker.onGround ? 0 : Math.abs(walker.vel.y) + walker.speed));
    else sound.update(player, state.rain, mode === 'drive');

    // ---------- camera ----------
    let fade = 1;
    if (params.has('cam')) { const c = params.get('cam').split(',').map(Number); camera.position.set(c[0], c[1], c[2]); camera.up.set(0, 1, 0); camera.lookAt(c[3], c[4], c[5]); camera.fov = c[6] || 50; camera.updateProjectionMatrix(); }
    else if (params.has('carcam')) { const c = params.get('carcam').split(',').map(Number); const tp = mode === 'fly' ? plane.pos : mode === 'dive' ? diver.pos : mode === 'walk' ? walker.pos : _b.copy(player.pos).setY(player.y); camera.up.set(0, 1, 0); camera.position.set(tp.x + c[0], tp.y + c[1], tp.z + c[2]); camera.lookAt(tp.x, tp.y + (c[4] || 0.7), tp.z); camera.fov = c[3] || 40; camera.updateProjectionMatrix(); }
    else if (mode === 'title') fade = titleCamera(dt);
    else if (mode === 'photo') photoCamera(dt);
    else if (mode === 'fly') flyCam.update(dt, plane);
    else if (mode === 'dive') diveCam.update(dt, diver);
    else if (mode === 'walk') walkCam.update(dt, walker);
    else rig.update(dt, player);
    state.fade = damp(state.fade, fade, 6, dt);
    state.flash = Math.max(0, state.flash - dt * 1.6);
    const near = mode === 'drive' ? (rig.mode === 1 ? 0.3 : 0.9) : mode === 'fly' ? (flyCam.mode === 1 ? 0.25 : 1.2) : mode === 'dive' ? 0.3 : mode === 'walk' ? 0.25 : 1.5;
    if (camera.near !== near) { camera.near = near; camera.updateProjectionMatrix(); }

    // lighting follows whatever the camera is studying
    if (mode === 'drive') _focus.copy(player.pos).setY(player.y);
    else if (mode === 'fly') _focus.copy(plane.pos);
    else if (mode === 'dive') _focus.copy(diver.pos);
    else if (mode === 'walk') _focus.copy(walker.pos);
    else { camera.getWorldDirection(_a); _focus.copy(camera.position).addScaledVector(_a, 90); _focus.y = Math.max(H(_focus.x, _focus.z), 0); }
    updateShopLight(_focus);
    atm.updateEnv(); atm.update(camera, _focus);
    // the car's own view of the street, for its paint, glass and chrome
    if (!NORENDER && U.uNight.value < 0.25 && QUALITY[state.quality].probe && (mode === 'drive' || mode === 'walk' || mode === 'photo' || mode === 'title')) { if (mode === 'drive' || !probe.on || frames % 4 === 0) probe.update(_b.copy(player.pos).setY(player.y + 0.9), [player.root]); }
    else probe.clear();
    glowU.uPx.value = state.bufH / (2 * Math.tan(camera.fov * Math.PI / 360));
    // ---- smoke, spray, dust ----
    if (mode === 'drive' && !player.air && player.inWater <= 0) {
      const fxs = Math.sin(player.heading), fzs = Math.cos(player.heading), sp = player.speed;
      const smoke = clamp((player.slip - 3.5) / 6, 0, 1) * clamp(sp / 8, 0, 1) + (player.input.hand && sp > 6 ? 0.5 : 0) + (player.input.boost && player.input.gas ? 0.25 : 0);
      state.fxA = (state.fxA || 0) + sdt * (smoke * 70 + state.rain * clamp(sp / 20, 0, 1) * 60);
      while (state.fxA > 1) {
        state.fxA -= 1; const side = Math.random() < 0.5 ? 0.8 : -0.8, wx = player.pos.x - fxs * 1.35 + fzs * side, wz = player.pos.z - fzs * 1.35 - fxs * side;
        if (Math.random() * (smoke * 70 + state.rain * 60 + 1e-3) < smoke * 70) fx.emit(wx, player.y + 0.15, wz, player.vel.x * 0.25 + (Math.random() - 0.5), 0.6 + Math.random() * 0.8, player.vel.z * 0.25 + (Math.random() - 0.5), { size: 0.5, grow: 2.8, alpha: 0.30, shade: 0.35, life: 1.3 + Math.random() * 0.8 });
        else fx.emit(wx, player.y + 0.1, wz, player.vel.x * 0.55 + (Math.random() - 0.5) * 2, 1.2 + Math.random() * 1.6, player.vel.z * 0.55 + (Math.random() - 0.5) * 2, { size: 0.35, grow: 1.6, alpha: 0.22, shade: 0.75, life: 0.7 + Math.random() * 0.4 });
      }
    }
    if (mode === 'fly' && plane.spray > 0.15) for (let k = 0; k < 3; k++) fx.emit(plane.pos.x + (Math.random() - 0.5) * 3, 0.3, plane.pos.z + (Math.random() - 0.5) * 3, plane.vel.x * 0.4 + (Math.random() - 0.5) * 4, 2 + Math.random() * 3 * plane.spray, plane.vel.z * 0.4 + (Math.random() - 0.5) * 4, { size: 0.8, grow: 3, alpha: 0.35, shade: 0.9, life: 1.1 });
    fx.update(sdt, glowU.uPx.value);
    rain.visible = state.rain > 0.02;

    // ---------- post ----------
    const u = post.u;
    u.uExposure.value = atm.exposure; u.uTime.value = t; u.uRain.value = state.rain * (playing(mode) ? 0.55 : 0.25);
    u.uSpeed.value = mode === 'drive' ? clamp(player.speed / 60, 0, 1) : mode === 'fly' ? clamp(plane.speed / 110, 0, 1) * 0.6 : mode === 'dive' && diver.state === 'freefall' ? clamp(diver.speed / 60, 0, 1.2) : 0;
    u.uFade.value = SHOT ? 1 : state.fade * (1 - state.flash * 0.85);
    _sun.copy(U.uSunDir.value).multiplyScalar(5000).add(camera.position).project(camera);
    camera.getWorldDirection(_a);
    const facing = _a.dot(U.uSunDir.value);
    u.uSunScreen.value.set(_sun.x * 0.5 + 0.5, _sun.y * 0.5 + 0.5);
    u.uShafts.value = facing > 0.2 ? smoothstep(0.2, 0.6, facing) * smoothstep(-3, 2, atm.sunEl) * smoothstep(40, 12, atm.sunEl) * 0.42 * (1 - state.rain) : 0;
    u.uShaftCol.value.copy(U.uGlow.value).multiplyScalar(0.6).addScalar(0.25);
    post.bloom.strength = lerp(0.16, 0.42, U.uNight.value) + state.rain * 0.08;
    u.uSharp.value = mode === 'fly' || mode === 'dive' ? 0.32 : 0.6;        // from the air the city is all fine detail: sharpen less
    if (!NORENDER) post.render(dt);

    // ---------- HUD ----------
    if (mode === 'drive') {
      hudO.x = player.pos.x; hudO.z = player.pos.z; hudO.heading = player.heading; hudO.big = Math.round(Math.abs(player.vf) * 2.237); hudO.unit = 'MPH';
      hudO.chip = player.vf < -0.5 ? 'R' : Math.abs(player.vf) < 0.3 ? 'N' : 'D'; hudO.air = false; hudO.range = 420; hudO.target = races.target() || story.target() || errands.target();
      const nb2 = Math.round(player.nitro * 6);
      hudO.sub = `${races.active >= 0 ? races.status() : errands.status()}   ${police.stars ? '★'.repeat(police.stars) + '☆'.repeat(3 - police.stars) + '   ' : ''}${peds.hits ? `BOWLED ${peds.hits}   ` : ''}NITRO ${'▮'.repeat(nb2)}${'▯'.repeat(6 - nb2)}`;
      hud.update(dt, hudO, atm, skyName());
    } else if (mode === 'fly') {
      const agl = plane.pos.y - KEEL - Math.max(groundHeight(plane.pos.x, plane.pos.z), 0);
      hudO.x = plane.pos.x; hudO.z = plane.pos.z; hudO.heading = plane.heading; hudO.big = Math.round(plane.speed * 1.944); hudO.unit = 'KT';
      hudO.chip = plane.onWater ? 'WATER' : plane.stall > 0.4 ? 'STALL' : `THR ${Math.round(plane.throttle * 100)}`;
      hudO.sub = `ALT ${fmt(Math.max(0, plane.pos.y - KEEL) * 3.281)} FT   VS ${plane.vs >= 0 ? '+' : '−'}${fmt(Math.round(Math.abs(plane.vs) * 19.685) * 10)}`;
      hudO.air = true; hudO.label = `HDG ${String(Math.round(((Math.atan2(-Math.sin(plane.heading), -Math.cos(plane.heading)) * 180 / Math.PI) + 360) % 360)).padStart(3, '0')}°`;
      hudO.range = clamp(420 + agl * 3.2, 420, 9000); hudO.target = story.target();
      hud.update(dt, hudO, atm, skyName());
    } else if (mode === 'walk') {
      hudO.x = walker.pos.x; hudO.z = walker.pos.z; hudO.heading = walker.heading; hudO.big = Math.round(walker.speed * 2.237); hudO.unit = 'MPH';
      hudO.chip = walker.tumble > 0 ? 'OOF' : walker.swimming ? 'SWIM' : walker.gliding ? 'GLIDE' : walker.onGround ? 'FOOT' : 'AIR';
      const up = walker.pos.y - Math.max(H(walker.pos.x, walker.pos.z), 0);
      hudO.sub = `${errands.status()}   PEARLS ${pearls.found}/${pearls.total}   ${up > 6 ? `${fmt(up)} M UP   ` : ''}${nearCar() ? 'E DRIVE' : 'R CALL CAR'}`;
      hudO.air = up > 30; hudO.label = ''; hudO.range = clamp(260 + up * 2.2, 260, 3000); hudO.target = story.target() || errands.target();
      hud.update(dt, hudO, atm, skyName());
    } else if (mode === 'dive') {
      const dT = Math.hypot(diver.pos.x - TARGET[0], diver.pos.z - TARGET[1]);
      hudO.x = diver.pos.x; hudO.z = diver.pos.z; hudO.heading = diver.heading; hudO.big = fmt(Math.max(0, diver.agl - 1) * 3.281); hudO.unit = 'FT';
      hudO.chip = diver.state === 'freefall' ? (diver.agl < 700 ? 'PULL' : 'FREEFALL') : diver.state === 'landed' ? 'LANDED' : diver.state === 'opening' ? 'OPENING' : 'CANOPY';
      hudO.sub = diver.state === 'landed' ? '' : `↓ ${Math.round(-diver.vel.y * 2.237)} MPH   → ${Math.round(Math.hypot(diver.vel.x, diver.vel.z) * 2.237)} MPH${dT < 3000 ? `   TARGET ${fmt(dT)} M` : ''}`;
      hudO.air = true; hudO.label = diver.state === 'freefall' ? `${diver.freefallTime.toFixed(0)} s freefall` : '';
      hudO.range = clamp(420 + diver.agl * 2.2, 420, 6000); hudO.target = TARGET;
      hud.update(dt, hudO, atm, skyName());
    }
    // adaptive detail: step down if the machine is struggling
    if (!SHOT && state.time > 4) {
      state.fpsAcc += dt; state.fpsN++;
      if (state.fpsAcc > 4) {
        const fps = state.fpsN / state.fpsAcc; state.fpsAcc = 0; state.fpsN = 0;
        const order = ['Ultra', 'High', 'Medium', 'Low'], qi = order.indexOf(state.quality);
        if (fps < 24 && qi < order.length - 1 && !state.userQ) { setQuality(order[qi + 1]); if (playing(mode)) hud.say('Detail lowered to ' + order[qi + 1] + ' to keep it smooth'); }
      }
    }
    // frame-rate readout (O): what this machine is actually doing
    state.pfT = (state.pfT || 0) + dt; state.pfN = (state.pfN || 0) + 1;
    if (state.pfT > 0.5) {
      if (state.perf) { const i = renderer.info.render, sz = renderer.getDrawingBufferSize(_v2); $('perf').textContent = `${Math.round(state.pfN / state.pfT)} fps · ${sz.x}×${sz.y} · ${state.quality} · ${(i.triangles / 1e6).toFixed(1)}M triangles · ${i.calls} draws`; }
      state.pfT = 0; state.pfN = 0;
    }
    frames++; window.__frames = frames;
  }
  syncChips();
  if (SHOT) {
    const s = params.get('shot') || 'drive', n = +(params.get('spot') || 0);
    if (s === 'fly') startFly(n); else if (s === 'dive') startDive(n); else if (s === 'photo') setMode('photo'); else if (s === 'walk') startWalk(); else startDrive();
    $('hud').classList.toggle('off', !playing(state.mode) || params.has('nohud')); $('title').classList.add('gone');
  } else setMode('title');
  window.__g = { camera, atm, scene, player, plane, diver, errands, pearls, races, fx, story, walker, walkCam, startWalk, diveCam, flyCam, hud, peds, police, fun, state, renderer, rig, setPreset, setRain, setMode, startFly, startDive, traffic, keys };
  requestAnimationFrame((n) => { last = n; frame(n); });
  setTimeout(() => $('loading').classList.add('gone'), SHOT ? 0 : 350);
}

// let the loading card paint before the heavy world build
requestAnimationFrame(() => setTimeout(async () => {
  try { await loadAssets(); if (params.has('view')) bootViewer(params); else boot(); } catch (e) {
    console.error(e);
    const m = $('load-msg'); if (m) m.textContent = 'This device could not start the 3D renderer (WebGL2 is required). ' + (e && e.message ? e.message : '');
  }
}, 30));
