import * as THREE from 'three';
import { carU } from './car.js';
import { Atmosphere, U, HERO_LAYER } from './atmosphere.js';
import { setNearShadowLight, updateNearShadowPools } from './shadowpool.js';
import { createGround, setStorefrontSpill } from './ground.js';
import { createMountains } from './mountains.js';
import { createWater } from './water.js';
import { createCity } from './buildings.js';
import { createParkedCars } from './parked.js';
import { createGrass } from './grass.js';
import { createFootprints } from './footprints.js';
import { createSuburbs } from './suburbs.js';
import { createSubLamps } from './sublamps.js';
import { createBridges, createBridgeTraffic } from './bridges.js';
import { createNeedle } from './needle.js';
import { createProps, createRain, createSplashes, glowU } from './props.js';
import { Player, CameraRig } from './vehicle.js';
import { Aircraft, FlightCam, KEEL } from './aircraft.js';
import { Skydiver, DiveCam } from './skydiver.js';
import { Walker, WalkCam } from './hero.js';
import { Errands, beam } from './errands.js';
import { ReflectionProbe } from './probe.js';
import { Pearls } from './collect.js';
import { Races } from './race.js';
import { Particles } from './particles.js';
import { Story } from './story.js';
import { buildCityHeights } from './skyvis.js';
import { updateShopLight } from './cafe.js';
import { Pad, TouchStick, MapView, PLACES, promptsHTML, showControls, keysHTML, KEYTIPS } from './ui.js';
import { Traffic } from './traffic.js';
import { Police } from './police.js';
import { createFun } from './fun.js';
import { Post } from './post.js';
import { Hud } from './hud.js';
import { Sound } from './audio.js';
import { H, groundHeight, KERRY, NEEDLE, WHEEL, RAINIER } from './world.js';
import { clamp, damp, lerp, smoothstep } from './util.js';
import { bootViewer } from './viewer.js';
import { createFlyover } from './flyover.js';
import { loadAssets } from './assets.gen.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const SHOT = params.has('shot');
const CAPTURE = +(params.get('flycap') || 0);      // frames per second of a recorded drone flight (fixed time step)
const NORENDER = params.has('norender');      // automated playthroughs: run the game, skip the drawing

const PRESETS = [
  { name: '黄金时刻', hour: 18.62 }, { name: '黄昏', hour: 19.42 }, { name: '夜晚', hour: 22.0 },
  { name: '正午', hour: 12.6 }, { name: '清晨', hour: 7.15 },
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
  { name: 'Kerry Park', x: 98.25, z: -668, h: 0 }, { name: '西雅图中心', x: 198.25, z: -210, h: 0 },
  { name: '市中心', x: 398.25, z: 700, h: 0 }, { name: '海滨', x: -1.75, z: 560, h: 0 }, { name: '先锋广场', x: 201.75, z: 1600, h: Math.PI },
];
const FLY_SPOTS = [
  { name: '艾略特湾 · 水面起飞', kind: 'water' },
  { name: '市中心上空', kind: 'air', o: { x: -520, y: 430, z: -700, heading: 0.62, speed: 58 } },
  { name: '飞越 Kerry Park', kind: 'air', o: { x: 60, y: 210, z: -1500, heading: 0.22, speed: 55 } },
  { name: '飞向雷尼尔山', kind: 'air', o: { x: RAINIER.x + 300, y: 2300, z: 7800, heading: -0.03, speed: 62, throttle: 0.9 } },
  { name: '雷尼尔山顶', kind: 'air', o: { x: RAINIER.x - 2600, y: 3250, z: RAINIER.z - 2200, heading: 0.9, speed: 60, throttle: 0.9 } },
];
const TARGET = [285, 30];        // the bullseye painted on the Seattle Center plaza
const DIVE_SPOTS = [
  { name: '西雅图中心', x: TARGET[0] - 380, y: 2500, z: TARGET[1] - 520, heading: 0.63 },
  { name: '太空针塔', x: NEEDLE.x - 60, y: 1500, z: NEEDLE.z - 260, heading: 0.2 },
  { name: '市中心高楼', x: 300, y: 1900, z: 760, heading: 0.4 },
  { name: '艾略特湾', x: -420, y: 1600, z: 300, heading: 1.2 },
  { name: '雷尼尔山顶', x: RAINIER.x - 250, y: 4450, z: RAINIER.z - 500, heading: 0.4 },
];

function boot() {
  const canvas = $('view');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false });
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.NoToneMapping;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, 1, 0.5, 60000);
  const atm = new Atmosphere(scene, renderer);
  setNearShadowLight(atm.sunNear);
  const mtn = createMountains();
  scene.add(createGround(), mtn.group, createWater());
  const city = createCity(); scene.add(city.group);
  setStorefrontSpill(city.basePlacements);
  const suburbs = createSuburbs(); const bridgeTraffic = createBridgeTraffic(); const parked = createParkedCars(); const grass = createGrass(); scene.add(suburbs, createSubLamps(), createBridges(), bridgeTraffic.group, parked.group, grass.mesh);
  const needle = createNeedle(); scene.add(needle.group);
  const props = createProps(city, needle); scene.add(props.group);
  const rain = createRain(); scene.add(rain);
  const splashes = createSplashes(); scene.add(splashes.mesh);
  buildCityHeights();
  const nightFill = new THREE.PointLight(0xffd2a0, 0, 11, 1.4); scene.add(nightFill);
  // groups of small-scale dressing that are hidden chunk by chunk beyond their useful distance
  const cullGroups = []; scene.traverse((o) => { if (o.userData.cullDist) cullGroups.push(o); });
  const player = new Player(scene);
  const plane = new Aircraft(scene);
  const diver = new Skydiver(scene);
  const walker = new Walker(scene), walkCam = new WalkCam(camera);
  const footprints = createFootprints(); scene.add(footprints);
  const traffic = new Traffic(scene, 3.4);
  const police = new Police(scene);
  const fun = createFun(scene, props.ferry);
  const errands = new Errands(scene);
  const pearls = new Pearls(scene, mtn.summit);
  const races = new Races(scene);
  // game markers (job beams, race beacons and rings, pearls) live on layer 2, so a film can leave them out (the saucer too: in the film its tractor beam reads as a stray line in the sky)
  for (const o of [errands.pick, errands.drop, ...races.starts, races.ring, races.next, pearls.group, fun.ufo.group]) o.traverse((c) => c.layers.set(2));
  camera.layers.enable(2); camera.layers.enable(HERO_LAYER);
  const fx = new Particles(scene);
  const story = new Story(TARGET, mtn.summit);
  // the main objective stands in the world as an orange beam, so it can be found without the radar
  const storyBeam = beam(0xff6a3d); storyBeam.scale.set(1.2, 2.2, 1.2); scene.add(storyBeam);
  const probe = new ReflectionProbe(renderer, scene); probe.attach(player.root);
  const rig = new CameraRig(camera), flyCam = new FlightCam(camera), diveCam = new DiveCam(camera);
  const post = new Post(renderer, scene, camera);
  post.setRainRefract(rain.userData.refract);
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
  if (params.has('q')) { const qn = params.get('q'); const k = Object.keys(QUALITY).find((n) => n.toLowerCase() === qn.toLowerCase()); if (k) state.quality = k; }
  if (!QUALITY[state.quality]) state.quality = 'High';      // a stale or mistyped setting must never break the renderer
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
    // with the hero map on, the dragon (on foot or at the wheel) lives on its own layer: out of the coarse cascades
    grass.setEnabled(!!q.ssr);
    const hl = q.near > 0 ? HERO_LAYER : 0;
    for (const r of [walker.root, player.driver && player.driver.root]) if (r) r.traverse((o) => o.layers.set(hl));
  }
  addEventListener('resize', resize);

  // ---------- UI ----------
  const QCN = { Ultra: '极致', High: '高', Medium: '中', Low: '低' }, chipSets = [];
  const mkChip = (parent, label, fn, v) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'chip'; b.textContent = label; b.dataset.v = v; b.addEventListener('click', fn); parent.appendChild(b); return b; };
  for (const [t, w, q] of [['c-time', 'c-weather', 'c-quality'], ['pc-time', 'pc-weather', 'pc-quality']]) chipSets.push({
    time: PRESETS.map((p, i) => mkChip($(t), p.name, () => setPreset(i), i)),
    weather: [mkChip($(w), '晴', () => setRain(0), 0), mkChip($(w), '雨', () => setRain(1), 1)],
    quality: Object.keys(QUALITY).map((k) => mkChip($(q), QCN[k], () => { state.userQ = true; setQuality(k); }, k)),
  });
  function syncChips() {
    for (const cs of chipSets) {
      cs.time.forEach((b, i) => b.setAttribute('aria-pressed', i === state.preset));
      cs.weather.forEach((b, i) => b.setAttribute('aria-pressed', i === (state.rainTarget > 0.5 ? 1 : 0)));
      cs.quality.forEach((b) => b.setAttribute('aria-pressed', b.dataset.v === state.quality));
    }
  }
  function setPreset(i) {
    state.preset = (i + PRESETS.length) % PRESETS.length;
    let t = PRESETS[state.preset].hour; while (t < state.hour) t += 24;     // always run the clock forward
    state.hourTarget = t; syncChips();
    if (state.mode !== 'title') hud.say(PRESETS[state.preset].name);
  }
  function setRain(v) { state.rainTarget = v; syncChips(); if (state.mode !== 'title') hud.say(v ? '海湾上飘来了雨' : '雨停了'); }
  const touchDevice = matchMedia('(pointer: coarse)').matches;
  const playing = (m) => m === 'drive' || m === 'fly' || m === 'dive' || m === 'walk';
  const fly = { pos: new THREE.Vector3(), yaw: 0, pitch: 0, fov: 50 };
  function setMode(m) {
    if (playing(state.mode)) state.prev = state.mode;
    state.mode = m;
    $('title').classList.toggle('gone', m !== 'title');
    $('hud').hidden = false; $('hud').classList.toggle('off', !playing(m) || !state.hudOn);
    $('photo').hidden = m !== 'photo' || !state.hudOn;
    $('fly').hidden = m !== 'flyover';
    if (m === 'flyover') camera.layers.disable(2); else camera.layers.enable(2);
    if (m === 'photo') { $('photo').textContent = touchDevice ? '拍照模式 · 拖动看 · 摇杆移动 · 升 / 降 · 退出' : '拍照模式 · 拖动或移动鼠标看 · WASD 移动 · Q/E 升降 · 滚轮缩放 · P 退出'; $('photo').style.opacity = '1'; state.photoHintT = 6; }
    // photo mode on a phone keeps the stick and buttons: they move the camera and lead back out
    $('touch').hidden = !((playing(m) || m === 'photo') && touchDevice); state.touchKey = '';
    if (m !== 'walk' && m !== 'photo' && m !== 'title') walker.root.visible = false;
    if (playing(m)) { sound.start(); canvas.focus(); hud.lastDistrict = ''; hud.tick = 0; hud.quiet = true; }
    if (m === 'drive') rig.snap();
    if (m === 'photo') { fly.pos.copy(camera.position); const e = new THREE.Euler().setFromQuaternion(camera.quaternion, 'YXZ'); fly.yaw = e.y; fly.pitch = e.x; fly.fov = camera.fov; sound.start(); }
  }
  const TITLE_HINT = {
    kb: '<span class="key">WASD</span>走路　点一下画面后移动鼠标看四周（或按住拖动）　<span class="key">Esc</span>菜单　<span class="key">H</span>操作卡　· 也支持手柄',
    pad: '<span class="key pad a">A</span>开始　十字键选择　<span class="key padw">Menu</span>随时打开菜单',
    touch: '左下角摇杆走路，右半边屏幕拖动看四周 · 右上角是地图和菜单',
  };
  // first time in each mode: the controls card (keyboard / gamepad) or labels by the stick and look area (touch)
  const keyMode = (m = state.mode) => (m === 'fly' ? (plane.onWater ? 'fly' : 'flyAir') : m);
  function coach(m, secs) {
    const t = KEYTIPS[m] && KEYTIPS[m].touch; if (!t) return;
    $('coach-stick').textContent = t.stick; $('coach-look').textContent = t.look;
    $('coach-stick').classList.add('on'); $('coach-look').classList.add('on'); state.coachT = secs;
  }
  function showKeys(m, secs) {
    if (!KEYTIPS[m]) return;
    if (state.dev === 'touch') { coach(m, secs); return; }
    hud.keys(keysHTML(m, state.dev), secs); state.keysFor = m + state.dev;
  }
  function tipOnce(m) { state.tips = state.tips || {}; if (state.tips[m]) { if (hud.keysPinned) showKeys(m, 0); return; } state.tips[m] = true; showKeys(m, 14); }
  function startDrive() { diver.root.visible = false; diver.state = 'idle'; walker.root.visible = false; state.inCar = true; setMode('drive'); tipOnce('drive'); }
  function startFly(i = 0) {
    const s = FLY_SPOTS[i]; plane.spawn(s.kind, s.o); flyCam.snap(); diver.root.visible = false; diver.state = 'idle'; state.inCar = false;
    setMode('fly');
    const tk = s.kind === 'water' ? 'fly' : 'flyAir'; if (state.tips && state.tips[tk]) hud.say(s.name, 3); else tipOnce(tk);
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
    tipOnce('dive');
  }
  // ---- on foot ----
  function startWalk(x, z, heading, y = null) {
    diver.root.visible = false; diver.state = 'idle';
    if (x === undefined) {
      // step out of the driver's door
      const h = player.heading; x = player.pos.x + Math.cos(h) * 1.75; z = player.pos.z - Math.sin(h) * 1.75; heading = h;
    }
    walker.place(x, z, heading, y); walkCam.snap(walker); state.inCar = false; setMode('walk');
    tipOnce('walk');
  }
  function nearCar() { return Math.hypot(walker.pos.x - player.pos.x, walker.pos.z - player.pos.z) < 3.6 && Math.abs(walker.pos.y - player.y) < 2.5; }
  function callCar() {
    const x = clamp(Math.round(walker.pos.x / 100) * 100, 0, 800) - 1.75, z = clamp(walker.pos.z, -940, 1660);
    player.place(x, z, 0); hud.say(Math.hypot(x - walker.pos.x, z - walker.pos.z) < 60 ? '车已经停在旁边的大道上' : '车停在最近的大道上，看雷达', 4);
  }
  function useKey() {
    const m = state.mode;
    if (m === 'drive') { if (Math.abs(player.vf) > 3.5 || player.air) hud.say('先把车停下', 2); else startWalk(); }
    else if (m === 'walk') { if (nearCar()) startDrive(); else hud.say(`你的车在 ${fmt(Math.hypot(walker.pos.x - player.pos.x, walker.pos.z - player.pos.z))} 米外 · 按 R 把车叫过来`, 4); }
    else if (m === 'dive' && diver.state === 'landed') walkFromLanding();
  }
  function walkFromLanding() { const L = diver.landing; startWalk(L.x, L.z, diver.heading, L.kind === 'water' ? null : L.y); }
  function roar() {
    walker.roar = 1; walker.dance = false; sound.roar?.();
    hud.say('嗷呜！', 2);
  }
  function backToCar() {
    const x = clamp(Math.round(diver.pos.x / 100) * 100, 0, 800) - 1.75, z = clamp(diver.pos.z, -940, 1660);
    if (diver.state === 'landed') player.place(x, z, 0);
    startDrive();
  }
  // the main way in: on foot on the waterfront, car parked beside you, first objective a few steps away
  // ---- "fly over Seattle": the scripted drone flight ----
  const flyover = createFlyover();
  function startFlyover(at = 0) {
    state.flySaved = { hour: state.hour, hourTarget: state.hourTarget, rain: state.rainTarget };
    state.flyT = at; flyover.reset(); setRain(0); state.rain = 0; atm.setWeather(0);
    walker.root.visible = false; diver.root.visible = false;
    setMode('flyover'); sound.start(); state.flyStartAt = performance.now();
    $('fly-skip').textContent = touchDevice ? '轻点屏幕跳过' : state.dev === 'pad' ? '按任意键跳过' : '按任意键或点击跳过';
  }
  function endFlyover() {
    const s = state.flySaved; state.flySaved = null;
    if (s) { state.hour = state.hourTarget = s.hour; atm.setTime(state.hour); if (s.rain > 0.5) setRain(1); }
    setMode('title');
  }
  function flyoverCamera(dt) {
    state.flyT += CAPTURE ? 1 / CAPTURE : dt;
    const T = state.flyT;
    if (T >= flyover.END && !SHOT) { endFlyover(); return 0; }
    const f = flyover.sample(Math.min(T, flyover.END), CAPTURE ? 1 / CAPTURE : dt);
    state.hour = state.hourTarget = f.hour; atm.setTime(f.hour);
    camera.position.copy(f.pos); camera.up.set(0, 1, 0);
    _a.copy(f.pos).add(f.look); camera.lookAt(_a); camera.rotateZ(f.roll);
    camera.fov = f.fov; camera.updateProjectionMatrix();
    state.flySpeed = f.speed;
    const cap = $('fly-cap');
    if (f.cap) { if (cap.dataset.a !== f.cap.a) { cap.dataset.a = f.cap.a; $('fly-a').textContent = f.cap.a; $('fly-b').textContent = f.cap.b; } cap.style.opacity = f.cap.o.toFixed(3); } else cap.style.opacity = '0';
    return Math.min(1, T / 0.7, (flyover.END - T) / 1.2 + (SHOT ? 1 : 0));
  }
  function startGame() { const s = SPOTS[3]; player.place(s.x, s.z, 0); startWalk(-14.5, 558.5, -1.75); lockPointer(); }
  const syncStart = () => { $('b-start').firstChild.textContent = story.i > 0 && !story.finished ? '继续游戏' : '开始游戏'; $('b-start-sub').textContent = story.finished ? '主线已完成 · 城市随便逛' : story.i > 0 ? `主线第 ${story.i + 1}/${story.steps.length} 步 · 从海滨出发` : '从海滨出发 · 跟着雷达走'; };
  syncStart();
  $('b-start').addEventListener('click', startGame);
  $('b-drive').addEventListener('click', () => { startDrive(); lockPointer(); });
  $('b-fly').addEventListener('click', () => { startFly(0); lockPointer(); });
  $('b-dive').addEventListener('click', () => { startDive(0); lockPointer(); });
  $('b-photo').addEventListener('click', () => { setMode('photo'); lockPointer(); });
  $('b-flyover').addEventListener('click', () => startFlyover());
  $('b-help').addEventListener('click', () => openControls());

  // ---------- input ----------
  // One scheme in every mode: WASD / left stick to move, mouse / right stick to look, F / Y to get in or out,
  // Space / A for the main action, Esc / Menu to pause, M / View for the map. Keyboard, gamepad and touch all
  // end up in press() for actions and in the per-frame block in frame() for held controls.
  const keys = new Set();
  const touch = { a: 0, boost: 0, brk: 0 };
  let deployEdge = false;
  state.dev = touchDevice ? 'touch' : 'kb';
  document.body.classList.toggle('touch', touchDevice);
  const overlay = () => (!$('map').hidden ? 'map' : !$('controls').hidden ? 'controls' : !$('pause').hidden ? 'pause' : null);
  function teleport(i) { const s = SPOTS[i]; player.place(s.x, s.z, s.h); rig.snap(); hud.say('快速旅行 · ' + s.name); }

  // ---- mouse-look: click the game to capture the cursor; losing it (Esc, alt-tab) pauses ----
  function lockPointer() {
    if (touchDevice || SHOT || !(playing(state.mode) || state.mode === 'photo') || document.pointerLockElement === canvas) return;
    try { const r = canvas.requestPointerLock?.(); if (r && r.catch) r.catch(() => {}); } catch { /* not allowed here: drag to look instead */ }
  }
  document.addEventListener('pointerlockchange', () => {
    if (document.pointerLockElement === canvas) return;
    state.lockLostAt = performance.now();
    if ((playing(state.mode) || state.mode === 'photo') && !overlay()) openPause();
  });
  function look(dx, dy) {
    const m = state.mode;
    if (m === 'photo') { fly.yaw -= dx * 0.0032 * (fly.fov / 50); fly.pitch = clamp(fly.pitch - dy * 0.0032 * (fly.fov / 50), -1.5, 1.5); }
    else if (m === 'drive') rig.orbit(dx, dy); else if (m === 'fly') flyCam.orbit(dx, dy); else if (m === 'dive') diveCam.orbit(dx, dy); else if (m === 'walk') walkCam.orbit(dx, dy);
  }
  addEventListener('mousemove', (e) => { if (document.pointerLockElement !== canvas || state.paused) return; state.dev = 'kb'; look(e.movementX * 0.75, e.movementY * 0.75); });

  // ---- pause menu, map, controls ----
  const focusables = (root) => [...root.querySelectorAll('button')].filter((b) => !b.hidden && b.offsetParent !== null);
  function focusFirst(root) { const f = focusables(root)[0]; if (f) f.focus(); }
  function moveFocus(d) {
    const ov = overlay(), root = ov ? $(ov) : $('title'), list = focusables(root); if (!list.length) return;
    const i = list.indexOf(document.activeElement); list[(i < 0 ? 0 : (i + d + list.length) % list.length)].focus();
  }
  function syncPauseMenu() {
    const m = state.mode;
    $('p-walk').hidden = m === 'walk'; $('p-drive').hidden = m === 'drive'; $('p-fly').hidden = m === 'fly'; $('p-dive').hidden = m === 'dive'; $('p-photo').hidden = m === 'photo';
    $('p-walk').textContent = m === 'drive' ? '下车步行' : '步行';
    $('p-drive').textContent = m === 'walk' ? '开车（把车叫过来）' : '开车';
    $('p-sound').textContent = `声音：${sound.muted ? '关' : '开'}`;
    $('p-full').textContent = document.fullscreenElement ? '退出全屏' : '全屏';
  }
  function openPause() {
    if (!(playing(state.mode) || state.mode === 'photo')) return;
    state.paused = true; keys.clear(); $('pause').hidden = false; $('map').hidden = true; syncPauseMenu();
    if (document.pointerLockElement) document.exitPointerLock?.();
    if (state.dev !== 'touch') $('p-resume').focus();
  }
  function closeOverlays() { for (const id of ['pause', 'map', 'controls']) $(id).hidden = true; state.paused = false; keys.clear(); canvas.focus(); }
  function resume() { closeOverlays(); if (state.dev === 'kb') lockPointer(); }
  function openControls() { showControls(state.mode); $('controls').hidden = false; if (state.dev !== 'touch') focusFirst($('controls')); }
  function closeTop() {
    const ov = overlay();
    if (ov === 'controls') { $('controls').hidden = true; if (!$('pause').hidden) $('p-resume').focus(); }
    else if (ov) resume();
  }
  const choose = (fn) => () => { closeOverlays(); fn(); if (state.dev === 'kb') lockPointer(); };
  $('p-resume').onclick = resume;
  $('p-map').onclick = () => openMap();
  $('p-walk').onclick = choose(() => (state.mode === 'dive' && diver.state === 'landed' ? walkFromLanding() : startWalk()));
  $('p-drive').onclick = choose(() => { if (state.mode === 'walk' && !nearCar()) callCar(); startDrive(); });
  $('p-fly').onclick = choose(() => startFly(0));
  $('p-dive').onclick = choose(() => startDive(state.mode === 'fly' ? -1 : 0));
  $('p-photo').onclick = choose(() => setMode('photo'));
  $('p-sound').onclick = () => { sound.setMuted(!sound.muted); syncPauseMenu(); };
  $('p-full').onclick = () => { (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.())?.catch?.(() => {}); setTimeout(syncPauseMenu, 400); };
  $('p-help').onclick = () => openControls();
  $('p-title').onclick = () => { closeOverlays(); setMode('title'); syncStart(); };
  $('ctl-close').onclick = closeTop;
  $('p-close').onclick = resume;

  // ---- map and fast travel ----
  const mapView = new MapView($('map-cv'), (pl) => { closeOverlays(); travel(pl); });
  for (const pl of PLACES) { const b = document.createElement('button'); b.type = 'button'; b.className = 'mi'; b.textContent = pl.name; b.onclick = () => { closeOverlays(); travel(pl); }; $('map-places').appendChild(b); }
  function drawMap() {
    const m = state.mode, me = m === 'walk' ? [walker.pos.x, walker.pos.z, walker.heading] : m === 'drive' ? [player.pos.x, player.pos.z, player.heading] : m === 'fly' ? [plane.pos.x, plane.pos.z, plane.heading] : m === 'dive' ? [diver.pos.x, diver.pos.z, diver.heading] : [camera.position.x, camera.position.z, fly.yaw + Math.PI];
    mapView.draw({ me, car: m === 'drive' ? null : [player.pos.x, player.pos.z], target: races.target() || story.target(), errand: errands.target(), races: races.starts.map((r) => [r.position.x, r.position.z]) });
  }
  function openMap() {
    if (!(playing(state.mode) || state.mode === 'photo')) return;
    state.paused = true; keys.clear(); $('pause').hidden = true; $('map').hidden = false;
    if (document.pointerLockElement) document.exitPointerLock?.();
    $('map-note').innerHTML = '点一个地点，或直接点地图上的街道，就会快速前往那里。' + (state.dev === 'kb' ? '<br>滚轮缩放 · 拖动平移 · <span class="key">M</span> 或 <span class="key">Esc</span> 关闭' : state.dev === 'pad' ? '<br>十字键选地点 · A 前往 · B 关闭' : '<br>拖动平移 · 右上角 ✕ 关闭');
    mapView.reset = true; drawMap(); if (state.dev !== 'touch') focusFirst($('map-places'));
  }
  addEventListener('resize', () => { if (!$('map').hidden) drawMap(); });
  $('map-close').onclick = () => closeTop();
  $('map-zin').onclick = () => mapView.zoomBy(1.3); $('map-zout').onclick = () => mapView.zoomBy(1 / 1.3); $('map-me').onclick = () => mapView.centerMe();
  function travel(pl) {
    let x = pl.x, z = pl.z, h = pl.h || 0;
    const k = clamp(Math.round(x / 100), 0, 8);
    if (pl.street) { x = k * 100 + (x >= k * 100 ? 9.7 : -9.7); z = clamp(z, -950, 1670); h = 0; }      // onto the nearest avenue pavement
    if (state.mode === 'drive') { player.place(k * 100 - 1.75, clamp(z, -940, 1660), 0); rig.snap(); }
    else { player.place(k * 100 - 1.75, clamp(z + 9, -940, 1660), 0); startWalk(x, z, h); }
    hud.say('快速旅行 · ' + pl.name, 3);
  }

  // ---- every action, from any device ----
  function press(k) {
    const m = state.mode, ov = overlay();
    if (m === 'flyover' && !ov) { endFlyover(); return; }
    if (ov) {
      const recent = performance.now() - (state.lockLostAt || 0) < 300;      // the Esc that released the cursor is not also a "close"
      if ((k === 'Escape' && !recent) || ((k === 'KeyM' || k === 'Tab') && ov === 'map')) closeTop();
      return;
    }
    if (m === 'title') {
      if (k === 'Enter' || k === 'Space') startGame(); else if (k === 'KeyV') startFlyover(); else if (k === 'KeyG') { startFly(0); lockPointer(); } else if (k === 'KeyJ') { startDive(0); lockPointer(); }
      else if (k === 'KeyF' || k === 'KeyE') { startWalk(); lockPointer(); } else if (k === 'KeyP') setMode('photo'); else if (k === 'KeyT') setPreset(state.preset + 1); else if (k === 'KeyN') setRain(state.rainTarget > 0.5 ? 0 : 1);
      return;
    }
    if (k === 'Escape') { if (performance.now() - (state.lockLostAt || 0) > 300) openPause(); }
    else if (k === 'KeyM' || k === 'Tab') openMap();
    else if (k === 'KeyT') setPreset(state.preset + 1);
    else if (k === 'KeyN') setRain(state.rainTarget > 0.5 ? 0 : 1);
    else if (k === 'KeyP') setMode(m === 'photo' ? state.prev : 'photo');
    else if (k === 'KeyH') { if (hud.keysOn) hud.hideKeys(); else if (playing(m)) showKeys(keyMode(), 0); }
    else if (k === 'KeyU') { state.hudOn = !state.hudOn; $('hud').classList.toggle('off', !state.hudOn || !playing(state.mode)); $('photo').hidden = state.mode !== 'photo' || !state.hudOn; }
    else if (k === 'KeyO') { state.perf = !state.perf; $('perf').hidden = !state.perf; }
    else if (k === 'KeyZ') { state.slow = !state.slow; hud.say(state.slow ? '慢动作' : '正常速度'); }
    else if ((k === 'KeyF' || k === 'KeyE') && m !== 'photo') { if (m === 'dive' && diver.state === 'landed') backToCar(); else useKey(); }
    else if (k === 'KeyG') { if (m === 'fly') startDrive(); else startFly(0); }
    else if (k === 'KeyJ') { if (m === 'fly') startDive(-1); else startDive(0); }
    else if (m === 'drive') {
      if (k === 'KeyC') { rig.mode = (rig.mode + 1) % 3; rig.snap(); hud.say(['追尾镜头', '车头镜头', '远景镜头'][rig.mode], 2); }
      else if (k === 'KeyR') { const x = Math.round(player.pos.x / 100) * 100 - 1.75; player.place(clamp(x, -1.75, 798.25), player.pos.z, 0); rig.snap(); }
      else if (/^Digit[1-5]$/.test(k)) teleport(+k.slice(5) - 1);
      else if (k === 'KeyB') sound.horn();
    } else if (m === 'walk') {
      if (k === 'Space') walker.input.jump = true;
      else if (k === 'KeyB') roar();
      else if (k === 'KeyX') { walker.dance = !walker.dance; if (walker.dance) hud.say('跳个舞', 2); }
      else if (k === 'KeyR') callCar();
      else if (k === 'KeyC') { walkCam.dist = walkCam.dist > 7 ? 3.0 : walkCam.dist > 4 ? 8.5 : 4.4; }
      else if (/^Digit[1-5]$/.test(k)) { const s = SPOTS[+k.slice(5) - 1]; player.place(s.x, s.z, s.h); startWalk(); hud.say('快速旅行 · ' + s.name); }
    } else if (m === 'fly') {
      if (k === 'KeyC') { flyCam.mode = (flyCam.mode + 1) % 3; flyCam.snap(); hud.say(['追尾镜头', '机头镜头', '远景镜头'][flyCam.mode], 2); }
      else if (k === 'KeyR') startFly(1);
      else if (/^Digit[1-5]$/.test(k)) startFly(+k.slice(5) - 1);
    } else if (m === 'dive') {
      if (k === 'Space') { if (diver.state === 'landed') walkFromLanding(); else deployEdge = true; }
      else if (k === 'Enter' && diver.state === 'landed') backToCar();
      else if (k === 'KeyR') startDive(0);
      else if (/^Digit[1-5]$/.test(k)) startDive(+k.slice(5) - 1);
    }
  }
  addEventListener('keydown', (e) => {
    if (e.target && /INPUT|TEXTAREA/.test(e.target.tagName)) return;
    const k = e.code;
    if (e.target && e.target.tagName === 'BUTTON' && (k === 'Enter' || k === 'Space')) return;   // let the button act
    if (/^Arrow|Space|Tab/.test(k)) e.preventDefault();
    state.dev = 'kb';
    if (overlay() && (k === 'ArrowDown' || k === 'ArrowUp')) { moveFocus(k === 'ArrowDown' ? 1 : -1); return; }
    if (e.repeat) { keys.add(k); return; }
    keys.add(k); press(k);
  });
  addEventListener('keyup', (e) => keys.delete(e.code));
  addEventListener('blur', () => keys.clear());

  // ---- gamepad ----
  const PADMAP = { 0: 'Space', 1: 'KeyB', 3: 'KeyF', 4: 'KeyC', 5: 'KeyJ', 8: 'KeyM', 9: 'Escape', 12: 'KeyT', 13: 'KeyR', 14: 'KeyX', 15: 'KeyN' };
  const pad = new Pad((i) => {
    state.dev = 'pad';
    const ov = overlay() || (state.mode === 'title' ? 'title' : null);
    if (ov) {
      const root = ov === 'title' ? $('title') : $(ov);
      if (i === 0) { const f = document.activeElement; if (f && f.tagName === 'BUTTON' && root.contains(f)) f.click(); else focusFirst(root); }
      else if ((i === 1 || i === 9) && ov !== 'title') closeTop();
      else if (i === 8 && ov === 'map') closeTop();
      else if (i === 12 || i === 14) moveFocus(-1); else if (i === 13 || i === 15) moveFocus(1);
      return;
    }
    if (PADMAP[i]) press(PADMAP[i]);
  });

  // ---- touch: a stick on the left, buttons on the right, drag the rest of the screen to look ----
  const stick = new TouchStick($('stickzone'), $('stick').firstElementChild);
  const tbtn = (id, down, up) => {
    const el = $(id);
    el.addEventListener('pointerdown', (e) => { e.preventDefault(); state.dev = 'touch'; el.classList.add('dn'); down(); });
    const off = () => { el.classList.remove('dn'); if (up) up(); };
    el.addEventListener('pointerup', off); el.addEventListener('pointercancel', off); el.addEventListener('pointerleave', off);
  };
  tbtn('t-a', () => { touch.a = 1; const m = state.mode; if (m === 'walk') walker.input.jump = true; else if (m === 'fly') startDive(-1); else if (m === 'dive') { if (diver.state === 'landed') walkFromLanding(); else deployEdge = true; } }, () => { touch.a = 0; });
  tbtn('t-boost', () => { touch.boost = 1; }, () => { touch.boost = 0; });
  tbtn('t-brk', () => { touch.brk = 1; }, () => { touch.brk = 0; });
  tbtn('t-use', () => press(state.mode === 'photo' ? 'KeyP' : 'KeyF'));
  tbtn('t-menu', () => openPause());
  tbtn('t-map', () => openMap());
  function syncTouch() {
    const m = state.mode, landed = m === 'dive' && diver.state === 'landed';
    const ph = m === 'photo';
    const a = ph ? '升' : m === 'walk' ? '跳' : m === 'drive' ? '手刹' : m === 'fly' ? '跳伞' : landed ? '步行' : diver.state === 'freefall' ? '开伞' : '';
    const boost = ph ? '快移' : m === 'walk' ? '冲刺' : m === 'drive' ? '氮气' : m === 'fly' ? '油门+' : '';
    const brk = ph ? '降' : m === 'drive' ? '刹车' : m === 'fly' ? '油门−' : '';
    const use = ph ? '退出' : m === 'walk' && nearCar() && walker.onGround ? '上车' : m === 'drive' && Math.abs(player.vf) < 3.5 ? '下车' : landed ? '回到车上' : '';
    const key = [a, boost, brk, use].join('|'); if (key === state.touchKey) return; state.touchKey = key;
    for (const [id, t] of [['t-a', a], ['t-boost', boost], ['t-brk', brk], ['t-use', use]]) { $(id).hidden = !t; $(id).textContent = t; }
  }

  // ---- drag to look (touch, or a mouse when the cursor cannot be captured) ----
  let drag = null;
  canvas.addEventListener('pointerdown', (e) => {
    canvas.focus();
    if (state.mode === 'flyover') { if (performance.now() - (state.flyStartAt || 0) > 600) endFlyover(); return; }
    if (e.pointerType === 'mouse') { state.dev = 'kb'; if (playing(state.mode) || state.mode === 'photo') lockPointer(); if (document.pointerLockElement === canvas) return; }
    else state.dev = 'touch';
    drag = { x: e.clientX, y: e.clientY, id: e.pointerId }; canvas.setPointerCapture?.(e.pointerId);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!drag || drag.id !== e.pointerId || document.pointerLockElement === canvas) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y; drag.x = e.clientX; drag.y = e.clientY;
    look(dx, dy);
  });
  const endDrag = (e) => { if (drag && drag.id === e.pointerId) drag = null; };
  canvas.addEventListener('pointerup', endDrag); canvas.addEventListener('pointercancel', endDrag);
  canvas.addEventListener('wheel', (e) => { if (state.mode === 'walk') { walkCam.zoom(e.deltaY > 0 ? 1.1 : 0.91); e.preventDefault(); } else if (state.mode === 'photo') { fly.fov = clamp(fly.fov * (e.deltaY > 0 ? 1.08 : 0.926), 12, 95); e.preventDefault(); } }, { passive: false });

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
    const sp = (keys.has('ShiftLeft') || keys.has('ShiftRight') || touch.boost ? 160 : 22) * dt;
    const fx = -Math.sin(fly.yaw) * Math.cos(fly.pitch), fy = Math.sin(fly.pitch), fz = -Math.cos(fly.yaw) * Math.cos(fly.pitch);
    const rx = Math.cos(fly.yaw), rz = -Math.sin(fly.yaw);
    const sx = state.paused ? 0 : stick.x, sy = state.paused ? 0 : stick.y;
    const f = clamp((keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) - (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0) + sy, -1, 1);
    const r = clamp((keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0) - (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0) + sx, -1, 1);
    const u = clamp((keys.has('KeyE') ? 1 : 0) - (keys.has('KeyQ') ? 1 : 0) + touch.a - touch.brk, -1, 1);
    fly.pos.x += (fx * f + rx * r) * sp; fly.pos.y += (fy * f + u) * sp; fly.pos.z += (fz * f + rz * r) * sp;
    fly.pos.y = Math.max(fly.pos.y, Math.max(groundHeight(fly.pos.x, fly.pos.z), 0) + 0.6);
    camera.up.set(0, 1, 0);
    camera.position.copy(fly.pos); camera.rotation.set(fly.pitch, fly.yaw, 0, 'YXZ');
    camera.fov = damp(camera.fov, fly.fov, 8, dt); camera.updateProjectionMatrix();
  }
  function skyName() {
    const el = atm.sunEl, h = atm.hour;
    if (el < -7) return '夜晚'; if (el < -1) return h > 12 ? '黄昏' : '黎明'; if (el < 10) return h > 12 ? '黄金时刻' : '日出';
    return h < 11 ? '上午' : h < 15 ? '正午' : '下午';
  }
  const fmt = (n) => Math.round(n).toLocaleString('en-US');
  function landingReport() {
    const L = diver.landing, dT = Math.hypot(L.x - TARGET[0], L.z - TARGET[1]), dN = Math.hypot(L.x - NEEDLE.x, L.z - NEEDLE.z);
    let where;
    if (L.kind === 'water') where = '溅落在艾略特湾';
    else if (L.kind === 'dyn') where = `落在了${L.name}上`;
    else if (L.kind === 'roof' && dN < 24 && L.y > needle.base + 100) where = '落在了太空针塔顶上！';
    else if (Math.hypot(L.x - mtn.summit[0], L.z - mtn.summit[2]) < 45) where = '雷尼尔山顶 · 海拔 4392 米';
    else if (L.kind === 'roof') where = `落在楼顶，离街面 ${fmt(L.y - H(L.x, L.z))} 米`;
    else if (Math.hypot(L.x - RAINIER.x, L.z - RAINIER.z) < RAINIER.r * 0.6) where = `落在雷尼尔山上，海拔约 ${fmt((L.y + 30) / RAINIER.h * 4392)} 米`;
    else if (dT < 8) where = '正中靶心！';
    else if (dT < 400) where = `离靶心 ${fmt(dT)} 米`;
    else where = '安全着陆';
    const how = L.freefall ? '没开伞' : L.sink > 6.5 ? `落地很重，${L.sink.toFixed(1)} 米/秒` : L.sink < 2.6 ? `轻如羽毛，${L.sink.toFixed(1)} 米/秒` : `${L.sink.toFixed(1)} 米/秒`;
    hud.say(`${where} · ${how}`, 8);
  }

  // ---------- main loop ----------
  player.place(SPOTS[0].x, SPOTS[0].z, 0);
  if (params.has('at')) { const a = params.get('at').split(',').map(Number); player.place(a[0], a[1], a[2] || 0); }
  setQuality(state.quality);
  let last = performance.now(), frames = 0, lastImpact = 0;
  const hudO = { x: 0, z: 0, heading: 0, big: 0, unit: 'MPH', chip: 'N', sub: '', air: false, range: 420, target: null, label: '' };
  function frame(now) {
    requestAnimationFrame(frame);
    // recording a flight: advance exactly one film frame per request, however long the drawing takes
    if (CAPTURE) { if (!(window.__capReq > 0)) return; window.__capReq--; }
    renderer.info.reset();
    const t0 = performance.now();
    let dt = Math.min((now - last) / 1000, 0.05); last = now;
    if (SHOT) dt = 1 / 30;
    if (CAPTURE) dt = 1 / CAPTURE;
    state.time += dt; const mode = state.mode;
    if (!SHOT && !NORENDER && pad.poll()) state.dev = 'pad';
    const sdt = state.paused ? 0 : dt * (state.slow ? 0.22 : 1);
    state.sim += sdt; const t = state.sim;
    U.uTime.value = t;
    U.uCar.value.set(player.pos.x, player.y, player.pos.z, player.heading);

    // time of day + weather glide toward their targets
    if (Math.abs(state.hourTarget - state.hour) > 0.002) {
      const step = Math.max(0.35, Math.abs(state.hourTarget - state.hour) * 1.6) * dt;
      state.hour = state.hour < state.hourTarget ? Math.min(state.hourTarget, state.hour + step) : Math.max(state.hourTarget, state.hour - step);
      atm.setTime(state.hour);
      if (Math.abs(state.hourTarget - state.hour) <= 0.002) { state.hour = state.hourTarget = ((state.hour % 24) + 24) % 24; }
    }
    if (Math.abs(state.rainTarget - state.rain) > 0.001) { state.rain = damp(state.rain, state.rainTarget, 0.9, dt); if (Math.abs(state.rainTarget - state.rain) < 0.01) state.rain = state.rainTarget; atm.setWeather(state.rain); }

    // ---------- input: keyboard, gamepad and touch stick, summed ----------
    const kb = (a, b) => (!state.paused && (keys.has(a) || (b && keys.has(b))) ? 1 : 0);
    const P = state.paused ? { lx: 0, ly: 0, rx: 0, ry: 0, rt: 0, lt: 0, a: false, x: false } : pad;
    const sx = state.paused ? 0 : stick.x, sy = state.paused ? 0 : stick.y;
    const held = !state.paused && (keys.has('Space') || P.a || touch.a > 0);
    const fast = !state.paused && (keys.has('ShiftLeft') || keys.has('ShiftRight') || P.x || touch.boost > 0);
    const inp = player.input;
    if (mode === 'drive') {
      inp.steer = clamp(kb('KeyA', 'ArrowLeft') - kb('KeyD', 'ArrowRight') - P.lx - sx, -1, 1);
      inp.gas = clamp(Math.max(kb('KeyW', 'ArrowUp'), P.rt, sy > 0.2 ? sy : 0), 0, 1);
      inp.brake = clamp(Math.max(kb('KeyS', 'ArrowDown'), P.lt, sy < -0.2 ? -sy : 0, touch.brk), 0, 1);
      inp.hand = held ? 1 : 0; inp.boost = fast ? 1 : 0;
    } else { inp.steer = 0; inp.gas = 0; inp.brake = 1; inp.hand = 1; inp.boost = 0; }
    player.active = mode === 'drive';
    const pi = plane.input;
    if (mode === 'fly' && !plane.auto) {
      const rud = kb('KeyD') - kb('KeyA');
      pi.pitch = clamp(kb('ArrowDown') - kb('ArrowUp') + P.ly - sy, -1, 1);
      pi.roll = clamp(kb('ArrowRight') - kb('ArrowLeft') + rud * 0.55 + P.lx + sx, -1, 1);
      pi.yaw = rud; pi.thr = clamp(kb('KeyW') - kb('KeyS') + P.rt - P.lt + touch.boost - touch.brk, -1, 1);
    } else if (!plane.auto) { pi.pitch = pi.roll = pi.yaw = 0; pi.thr = -1; }
    if (mode === 'walk') {
      const f = clamp(kb('KeyW', 'ArrowUp') - kb('KeyS', 'ArrowDown') - P.ly + sy, -1, 1), r = clamp(kb('KeyD', 'ArrowRight') - kb('KeyA', 'ArrowLeft') + P.lx + sx, -1, 1);
      walkCam.forward(_a);
      walker.input.mx = _a.x * f - _a.z * r; walker.input.mz = _a.z * f + _a.x * r;
      walker.input.run = fast ? 1 : 0.52; walker.input.hold = held;
    }
    walker.active = mode === 'walk';
    if (mode !== 'walk' || !walker.root.visible) walker.blob.visible = false;
    if (mode === 'dive') {
      diver.input.fwd = clamp(kb('KeyW', 'ArrowUp') - kb('KeyS', 'ArrowDown') - P.ly + sy, -1, 1);
      diver.input.turn = clamp(kb('KeyA', 'ArrowLeft') - kb('KeyD', 'ArrowRight') - P.lx - sx, -1, 1);
      diver.input.deploy = deployEdge; deployEdge = false;
    }
    // right stick looks around, like the mouse
    if (P.rx || P.ry) look(P.rx * 820 * dt, P.ry * 620 * dt);
    if (touchDevice && frames % 6 === 0) syncTouch();
    if (state.photoHintT > 0) { state.photoHintT -= dt; if (state.photoHintT <= 0) $('photo').style.opacity = '0'; }
    if (state.coachT > 0) { state.coachT -= dt; if (state.coachT <= 0 || !playing(mode)) { state.coachT = 0; $('coach-stick').classList.remove('on'); $('coach-look').classList.remove('on'); } }
    if (frames % 20 === 0) {
      // the card and the title hint speak for whatever device was used last
      if (hud.keysOn && state.keysFor !== keyMode() + state.dev && state.dev !== 'touch') showKeys(keyMode(), hud.keysPinned ? 0 : Math.max(hud.keysT, 6));
      if (state.hintDev !== state.dev) { state.hintDev = state.dev; $('titlehint').innerHTML = TITLE_HINT[state.dev] || TITLE_HINT.kb; }
    }

    // ---------- simulation ----------
    for (let i = 0; i < 2; i++) player.update(sdt / 2, traffic);
    traffic.update(sdt, player, camera);
    for (let i = 0; i < 2; i++) plane.update(sdt / 2);
    {
      // the floats' waterline foam and wake (water.js): only while the plane sits in the water, easing in and out
      const fw = U.uFloat.value, on = mode === 'fly' && plane.root.visible && plane.pos.y - KEEL < 0.5 ? 1 : 0;
      fw.set(plane.pos.x, plane.pos.z, plane.heading, lerp(fw.w, on, 1 - Math.exp(-4 * sdt))); U.uFloatS.value = plane.speed;
    }
    if (mode === 'walk') {
      for (let i = 0; i < 2; i++) walker.update(sdt / 2, traffic, player);
      const ev = walker.event; walker.event = null;
      if (ev === 'hit') { hud.say(walker.ouch(), 3.5); sound.thud(0.9); }
      else if (ev === 'bounce') { sound.thud(0.5); fx.burst(8, walker.pos.x, walker.pos.y + 0.1, walker.pos.z, 2.2, 0.8, { size: 0.4, grow: 1.6, alpha: 0.22, shade: 0.4, life: 0.9 }); }
      else if (ev === 'thud') { fx.burst(16, walker.pos.x, walker.pos.y + 0.1, walker.pos.z, 3.2, 1.0, { size: 0.5, grow: 2.0, alpha: 0.26, shade: 0.4, life: 1.2 }); sound.thud(0.7); hud.say('肚子先着地。它就是为这个长的。', 3); }
      else if (ev === 'splash') { fx.burst(22, walker.pos.x, 0.1, walker.pos.z, 2.6, 5.5, { size: 0.3, grow: 0.9, alpha: 0.5, shade: 0.95, life: 0.9 }); sound.thud(0.5); hud.say('原来龙会浮在水上。', 3); }
      else if (ev === 'land') { sound.thud(0.18); if (walker.surface !== 'water') fx.burst(5, walker.pos.x, walker.pos.y + 0.05, walker.pos.z, 1.4, 0.4, { size: 0.3, grow: 1.2, alpha: 0.16, shade: 0.45, life: 0.7 }); }
      if (walker.stepped) { walker.stepped = false; sound.step?.(walker.speed); footprints.userData.step(walker.pos, walker.heading); }
    }
    // ---- saucer, stunts, splashes, the law ----
    bridgeTraffic.update(t); parked.update(dt, camera.position); grass.update(camera.position); mtn.group.userData.cliffPatch.userData.update(camera.position);
    const fe = fun.update(sdt, t, { car: mode === 'drive' ? player : null, plane: mode === 'fly' ? plane.pos : null });
    player.lift = fe.lift || null;
    if (fe.abductStart) hud.say('糟了……', 4); if (fe.abductEnd) { hud.say('被送回来了。保修作废。', 5); player.lift = null; }
    if (fe.fled && mode === 'fly') hud.say('它看见你了。它溜了。', 4);
    if (player.stunt) { const s = player.stunt; player.stunt = null; if (s.t > 1.05 && mode === 'drive' && !s.wet) hud.say(`${s.t > 2.6 ? '超级飞跃' : '飞跃'} ${s.t.toFixed(1)} 秒 · ${Math.round(s.dist)} 米${s.flips ? ` · 空翻 ${s.flips} 周` : ''}${s.spins ? ` · 转了 ${s.spins * 360}°` : ''}${s.clean ? '' : ' · 基本上是车顶着地'}`, 5); }
    if (player.splash) { fx.burst(40, player.pos.x, 0.2, player.pos.z, 5, 8, { size: 0.5, grow: 1.4, alpha: 0.55, shade: 0.95, life: 1.2 }); player.splash = false; if (mode === 'drive') { hud.say('这不是船。', 3.5); sound.thud(0.8); } }
    if (player.inWater > 3.4 && mode === 'drive') { player.place(-1.75, clamp(player.pos.z, -900, 1600), 0); rig.snap(); state.flash = 1; hud.say('从艾略特湾里拖出来了 · 拖车费 $127', 5); }
    state.heatT -= dt; if (player.hitCar) { player.hitCar = false; if (state.heatT <= 0) { police.addHeat(0.3); state.heatT = 1.2; } }
    const law = police.update(sdt, player, mode === 'drive');
    sound.siren(police.sirenOn && mode === 'drive');
    if (law === 'busted') { state.flash = 1; player.place(SPOTS[1].x, SPOTS[1].z, 0); rig.snap(); hud.say('被抓住了 · 罚款 $50：危险驾驶，洒了别人的拿铁', 7); }
    if (plane.crashed) {
      const why = plane.why; plane.crashed = 0;
      if (mode === 'fly') { state.flash = 1; hud.say(`${why} · 重新回到海湾上空`, 5); plane.spawn('air', FLY_SPOTS[1].o); flyCam.snap(); sound.thud(1); }
      else plane.root.visible = false;
    }
    if (mode === 'dive' || diver.state === 'landed') diver.update(sdt);
    if (mode === 'dive' && diver.state === 'landed' && !state.landedShown) { state.landedShown = true; landingReport(); sound.thud(clamp(diver.landing.sink / 8, 0.3, 1)); }
    if (mode === 'dive' && diver.aad) { diver.aad = false; hud.say('自动开伞器替你开伞了 · A/D 转向，S 拉平着陆', 6); }
    props.update(t); needle.update(t);
    if (props.canopy.userData.near) props.canopy.userData.near(camera.position, dt);
    {
      const who = mode === 'drive' ? player : mode === 'walk' ? walker : null;
      const ev = errands.update(sdt, t, who ? who.pos : null, who ? who.speed : 0);
      if (ev) { hud.say(ev.say, ev.secs); if (ev.paid) sound.chime?.(); else if (ev.failed) sound.thud(0.4); }
      { const st = story.target(); storyBeam.visible = !!st && playing(mode); if (st) { storyBeam.position.set(st[0], Math.max(groundHeight(st[0], st[1]), 0), st[1]); storyBeam.userData.mat.uniforms.uTime.value = t; } }
      if (playing(mode)) {
        const sl = story.update({ mode, walker, player, plane, diver, needleBase: needle.base, dev: state.dev });
        if (sl) {
          const [line, ...rest] = sl.split(' · ');
          $('ban-top').textContent = `主线 ${story.i}/${story.steps.length}`; $('ban-main').textContent = story.finished ? '全部完成' : '目标完成'; $('ban-sub').textContent = line;
          $('banner').classList.add('on'); state.bannerT = 3.6; hud.say(rest.join(' · ') || line, 8); sound.chime?.(); setTimeout(() => sound.chime?.(), 260);
        }
      }
      if (state.bannerT > 0 && (state.bannerT -= dt) <= 0) $('banner').classList.remove('on');
      const rv = races.update(sdt, mode === 'drive' ? player : null);
      if (rv) { if (rv.say) hud.say(rv.say, rv.secs); if (rv.good) sound.chime?.(); }
      const whoP = mode === 'walk' ? walker.pos : mode === 'drive' ? _a.copy(player.pos).setY(player.y + 0.6) : mode === 'dive' ? diver.pos : mode === 'fly' ? plane.pos : null;
      const got = pearls.update(t, whoP, mode === 'fly' ? 14 : mode === 'drive' ? 3 : 2.2);
      if (got) { sound.chime?.(); hud.say(pearls.found === pearls.total ? `在${got.name}找到金珍珠 · ${pearls.total} 颗全部集齐，这座城是你的了` : `在${got.name}找到金珍珠 · ${pearls.found}/${pearls.total}`, 6); }
    }
    player.driver.root.visible = state.inCar !== false; if (player.driver.root.visible) player.driver.pose(sdt, { sit: 1, turn: player.input.steer * 2.2 });
    if (player.impact > 0.25 && t - lastImpact > 0.25) { sound.thud(player.impact); lastImpact = t; }
    player.spot.intensity = (window.__headI || 3200) * smoothstep(0.25, 0.7, U.uNight.value);
    if (mode === 'fly') sound.update({ vf: 14 + plane.rpm * 40, throttle: plane.throttle, slip: plane.spray * 6 }, state.rain, true, plane.speed * 0.8);
    else if (mode === 'dive') sound.update({ vf: 0, throttle: 0, slip: 0 }, state.rain, false, diver.state === 'landed' ? 2 : diver.speed * (diver.state === 'freefall' ? 1.5 : 0.9));
    else if (mode === 'flyover') sound.update({ vf: 0, throttle: 0, slip: 0 }, 0, false, (state.flySpeed || 0) * 0.6);
    else if (mode === 'walk') sound.update({ vf: 0, throttle: 0, slip: 0 }, state.rain, false, 2 + (walker.onGround ? 0 : Math.abs(walker.vel.y) + walker.speed));
    else sound.update(player, state.rain, mode === 'drive');

    // ---------- camera ----------
    let fade = 1;
    if (params.has('cam')) { const c = params.get('cam').split(',').map(Number); camera.position.set(c[0], c[1], c[2]); camera.up.set(0, 1, 0); camera.lookAt(c[3], c[4], c[5]); camera.fov = c[6] || 50; camera.updateProjectionMatrix(); }
    else if (params.has('carcam')) { const c = params.get('carcam').split(',').map(Number); const tp = mode === 'fly' ? plane.pos : mode === 'dive' ? diver.pos : mode === 'walk' ? walker.pos : _b.copy(player.pos).setY(player.y); camera.up.set(0, 1, 0); camera.position.set(tp.x + c[0], tp.y + c[1], tp.z + c[2]); camera.lookAt(tp.x, tp.y + (c[4] || 0.7), tp.z); camera.fov = c[3] || 40; camera.updateProjectionMatrix(); }
    else if (mode === 'title') fade = titleCamera(dt);
    else if (mode === 'flyover') fade = flyoverCamera(dt);
    else if (mode === 'photo') photoCamera(dt);
    else if (mode === 'fly') flyCam.update(dt, plane);
    else if (mode === 'dive') diveCam.update(dt, diver);
    else if (mode === 'walk') walkCam.update(dt, walker);
    else rig.update(dt, player);
    // trunks and poles standing between the follow camera and the dragon / car are screened open, not dodged
    if (mode === 'walk' && !params.has('cam')) U.uSeeT.value.set(walkCam.target.x, walkCam.target.y, walkCam.target.z, 1);
    else if (mode === 'drive' && !params.has('cam') && rig.mode !== 1) U.uSeeT.value.set(player.pos.x, player.y + 0.8, player.pos.z, 1);
    else U.uSeeT.value.w = 0;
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
    if (frames % 6 === 0) for (const G of cullGroups) { const D = G.userData.cullDist; for (const m of G.children) { const bs = m.boundingSphere || (m.geometry && m.geometry.boundingSphere); if (!bs) continue; m.visible = camera.position.distanceTo(bs.center) < D + bs.radius; } }
    nightFill.intensity = 6 * smoothstep(0.2, 0.8, U.uNight.value) * (mode === 'walk' || mode === 'drive' ? 1 : 0);
    if (nightFill.intensity > 0) { camera.getWorldDirection(_b); nightFill.position.copy(_focus).addScaledVector(_b, -2.5); nightFill.position.y += 2.6; }
    updateShopLight(_focus);
    atm.updateEnv(); atm.update(camera, _focus); updateNearShadowPools();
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
    // spray thrown off each float's step and sides (not one big puff between the floats, where a sprite the size of a
    // car cut flat into the water and read as a soft grey box)
    if (mode === 'fly' && plane.spray > 0.15) {
      const h = plane.heading, fx0 = Math.sin(h), fz0 = Math.cos(h), rx = Math.cos(h), rz = -Math.sin(h);
      for (let k = 0; k < 4; k++) {
        const side = k & 1 ? 1 : -1, out = side * (1.42 + 0.3 * (Math.random() < 0.5 ? -1 : 1)), along = -0.5 - Math.random() * 3;
        const sx = plane.pos.x + rx * out + fx0 * along, sz = plane.pos.z + rz * out + fz0 * along, kick = 1.5 + Math.random() * 2.5 * plane.spray;
        fx.emit(sx, 0.45, sz, plane.vel.x * 0.5 + rx * side * kick, 1.5 + Math.random() * 3 * plane.spray, plane.vel.z * 0.5 + rz * side * kick, { size: 0.3, grow: 1.4, alpha: 0.28, shade: 0.9, life: 0.7 + Math.random() * 0.4 });
      }
    }
    fx.update(sdt, glowU.uPx.value);
    rain.visible = state.rain > 0.02;
    splashes.mesh.visible = rain.visible; splashes.update(camera.position, t);
    post.rainPass.enabled = rain.visible;

    // ---------- post ----------
    const u = post.u;
    // eyes adapt to snow: high on Rainier the glacier fills the view and would burn to white, so exposure steps down
    // (smoothly, over a second or two) and the drifts and wind ridges keep their shading
    {
      const cp = camera.position, rd = Math.hypot(cp.x - RAINIER.x, cp.z - RAINIER.z);
      const want = smoothstep(4200, 1600, rd) * smoothstep(900, 1900, cp.y) * (1 - U.uNight.value);
      state.snowAd = SHOT ? want : damp(state.snowAd || 0, want, 1.6, dt);
    }
    u.uExposure.value = atm.exposure * (1 - 0.48 * state.snowAd); u.uTime.value = t; u.uRain.value = state.rain * (playing(mode) ? 0.55 : 0.25);
    u.uSpeed.value = mode === 'drive' ? clamp(player.speed / 60, 0, 1) : mode === 'fly' ? clamp(plane.speed / 110, 0, 1) * 0.6 : mode === 'dive' && diver.state === 'freefall' ? clamp(diver.speed / 60, 0, 1.2) : 0;
    u.uFade.value = SHOT ? 1 : state.fade * (1 - state.flash * 0.85);
    // the drone flight is shot like an FPV film: a wide-open shutter that smears the city past the lens
    u.uMB.value = mode === 'flyover' ? (CAPTURE ? 0.4 : 0.5) : 0;      // a light touch: enough to sell the speed, never enough to smear the city
    if (mode === 'flyover') u.uSpeed.value = clamp((state.flySpeed || 0) / 120, 0, 0.8);
    _sun.copy(U.uSunDir.value).multiplyScalar(5000).add(camera.position).project(camera);
    camera.getWorldDirection(_a);
    const facing = _a.dot(U.uSunDir.value);
    u.uSunScreen.value.set(_sun.x * 0.5 + 0.5, _sun.y * 0.5 + 0.5);
    u.uShafts.value = facing > 0.2 ? smoothstep(0.2, 0.6, facing) * smoothstep(-3, 2, atm.sunEl) * smoothstep(40, 12, atm.sunEl) * 0.42 * (1 - state.rain) : 0;
    u.uShaftCol.value.copy(U.uGlow.value).multiplyScalar(0.6).addScalar(0.25);
    post.bloom.strength = lerp(0.16, 0.42, U.uNight.value) + state.rain * 0.08;
    u.uSharp.value = mode === 'fly' || mode === 'dive' ? 0.32 : 0.6;        // from the air the city is all fine detail: sharpen less
    // the frame's own script time, before any drawing (a moving average and the worst of the last second): a test hook,
    // and what the O overlay's frame time can't separate from the GPU's
    { const ms = performance.now() - t0; window.__cpuMs = (window.__cpuMs || ms) * 0.95 + ms * 0.05; window.__cpuMax = Math.max((window.__cpuMax || 0) * 0.98, ms); }
    if (!NORENDER) post.render(dt);

    // ---------- what you can do right now ----------
    if (frames % 5 === 0) {
      const pr = [];
      if (!state.paused && state.hudOn) {
        if (mode === 'walk') {
          if (nearCar() && walker.onGround) pr.push(['use', '上车']);
          else if (!walker.onGround && walker.jumps >= 1 && !walker.gliding && walker.tumble <= 0) pr.push(['glide', '滑翔']);
        } else if (mode === 'drive') {
          if (Math.abs(player.vf) < 3.5 && !player.air) pr.push(['use', '下车']);
        } else if (mode === 'fly') {
          const agl = plane.pos.y - KEEL - Math.max(groundHeight(plane.pos.x, plane.pos.z), 0);
          if (plane.onWater) pr.push(['throttle', '加油门'], ['pitchUp', plane.speed > 30 ? '拉起起飞' : '速度够了再拉起']);
          else if (agl > 60) pr.push(['dive', '跳伞']);
        } else if (mode === 'dive') {
          if (diver.state === 'freefall') pr.push(['chute', diver.agl < 700 ? '快开伞！' : '开伞']);
          else if (diver.state === 'landed') pr.push(['walkOn', '从这里步行'], ['toCar', '回到车上']);
        }
      }
      const key = pr.map((x) => x.join(':')).join('|') + state.dev;
      if (key !== state.promptKey) { state.promptKey = key; $('prompt').innerHTML = promptsHTML(pr, state.dev); }
    }

    // ---------- HUD ----------
    hudO.car = mode !== 'drive' && state.inCar === false ? [player.pos.x, player.pos.z] : null;
    if (playing(mode)) {
      const stats = [['cash', `$${errands.cash}`]];
      if (police.stars && mode === 'drive') stats.push(['stars', '★'.repeat(police.stars) + '☆'.repeat(3 - police.stars)]);
      if (races.active >= 0) stats.push(['race', races.status()]); else if (errands.state === 'carry') stats.push(['', errands.status()]);
      stats.push(['', `金珍珠 ${pearls.found}/${pearls.total}`]);
      hudO.stats = stats; hudO.label = '';
    }
    if (mode === 'drive') {
      hudO.x = player.pos.x; hudO.z = player.pos.z; hudO.heading = player.heading; hudO.big = Math.round(Math.abs(player.vf) * 3.6); hudO.unit = '公里/时';
      hudO.chip = player.vf < -0.5 ? 'R' : Math.abs(player.vf) < 0.3 ? 'N' : 'D'; hudO.air = false; hudO.range = 420; hudO.target = races.target() || story.target() || errands.target();
      const nb2 = Math.round(player.nitro * 8);
      hudO.sub = `氮气 ${'▮'.repeat(nb2)}${'▯'.repeat(8 - nb2)}`;
      hud.update(dt, hudO, atm, skyName());
    } else if (mode === 'fly') {
      const agl = plane.pos.y - KEEL - Math.max(groundHeight(plane.pos.x, plane.pos.z), 0);
      hudO.x = plane.pos.x; hudO.z = plane.pos.z; hudO.heading = plane.heading; hudO.big = Math.round(plane.speed * 3.6); hudO.unit = '公里/时';
      hudO.chip = plane.onWater ? '水面' : plane.stall > 0.4 ? '失速！' : `油门 ${Math.round(plane.throttle * 100)}%`;
      hudO.sub = `高度 ${fmt(Math.max(0, plane.pos.y - KEEL))} 米   升降 ${plane.vs >= 0 ? '+' : '−'}${Math.abs(plane.vs).toFixed(1)} 米/秒`;
      hudO.air = true; hudO.label = `航向 ${String(Math.round(((Math.atan2(-Math.sin(plane.heading), -Math.cos(plane.heading)) * 180 / Math.PI) + 360) % 360)).padStart(3, '0')}°`;
      hudO.range = clamp(420 + agl * 3.2, 420, 9000); hudO.target = story.target();
      hud.update(dt, hudO, atm, skyName());
    } else if (mode === 'walk') {
      hudO.x = walker.pos.x; hudO.z = walker.pos.z; hudO.heading = walker.heading; hudO.big = null;
      const up = walker.pos.y - Math.max(H(walker.pos.x, walker.pos.z), 0);
      hudO.air = up > 30; hudO.range = clamp(260 + up * 2.2, 260, 3000); hudO.target = story.target() || errands.target();
      hud.update(dt, hudO, atm, skyName());
    } else if (mode === 'dive') {
      const dT = Math.hypot(diver.pos.x - TARGET[0], diver.pos.z - TARGET[1]);
      hudO.x = diver.pos.x; hudO.z = diver.pos.z; hudO.heading = diver.heading; hudO.big = diver.state === 'landed' ? null : fmt(Math.max(0, diver.agl - 1)); hudO.unit = '米';
      hudO.chip = diver.state === 'freefall' ? (diver.agl < 700 ? '快开伞' : '自由落体') : diver.state === 'opening' ? '开伞中' : '伞降';
      hudO.sub = diver.state === 'landed' ? '' : `下降 ${Math.round(-diver.vel.y * 3.6)} 公里/时${dT < 3000 ? `   离靶心 ${fmt(dT)} 米` : ''}`;
      hudO.air = true; hudO.label = diver.state === 'freefall' ? `自由落体 ${diver.freefallTime.toFixed(0)} 秒` : '';
      hudO.range = clamp(420 + diver.agl * 2.2, 420, 6000); hudO.target = story.target() || TARGET;
      hud.update(dt, hudO, atm, skyName());
    }
    // adaptive detail: step down if the machine is struggling
    if (!SHOT && state.time > 4) {
      state.fpsAcc += dt; state.fpsN++;
      if (state.fpsAcc > 4) {
        const fps = state.fpsN / state.fpsAcc; state.fpsAcc = 0; state.fpsN = 0;
        const order = ['Ultra', 'High', 'Medium', 'Low'], qi = order.indexOf(state.quality);
        if (fps < 24 && qi < order.length - 1 && !state.userQ && !state.paused) { setQuality(order[qi + 1]); if (playing(mode)) hud.say('为了流畅，画质自动调到「' + QCN[order[qi + 1]] + '」 · Esc 菜单里可以改'); }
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
    if (params.has('nohud')) state.hudOn = false;
    if (s === 'flyover') startFlyover(+(params.get('flyT') || 0)); else if (s === 'fly') startFly(n); else if (s === 'dive') startDive(n); else if (s === 'photo') setMode('photo'); else if (s === 'walk') startWalk(); else startDrive();
    $('hud').classList.toggle('off', !playing(state.mode) || params.has('nohud')); $('title').classList.add('gone');
  } else setMode('title');
  // test hook: does the drone's line clip anything? (rays along the path, plus a margin around it)
  const flyCheck = (step = 0.1) => {
    const list = []; scene.traverse((o) => { if ((o.isMesh || o.isInstancedMesh) && o.visible && o.geometry) { if (!o.geometry.boundingSphere) o.geometry.computeBoundingSphere(); if (o.geometry.boundingSphere.radius < 4000 || o.isInstancedMesh) list.push(o); } });
    const rc = new THREE.Raycaster(), a = new THREE.Vector3(), b = new THREE.Vector3(), d = new THREE.Vector3(), r = new THREE.Vector3(), o = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
    const hits = []; let minG = 1e9, minGt = 0;
    for (let t = 0; t < flyover.END; t += step) {
      flyover.pos(t, a); flyover.pos(t + step, b); d.copy(b).sub(a); const L = d.length(); d.normalize(); r.crossVectors(d, up).normalize();
      const g = a.y - Math.max(groundHeight(a.x, a.z), 0); if (g < minG) { minG = g; minGt = t; }
      for (const [ox, oy] of [[0, 0], [3, 0], [-3, 0], [0, 3], [0, -3]]) {
        o.copy(a).addScaledVector(r, ox).addScaledVector(up, oy); rc.set(o, d); rc.far = L;
        const h = rc.intersectObjects(list, false);
        if (h.length) { hits.push({ t: +t.toFixed(2), what: h[0].object.name || h[0].object.type, at: h[0].point.toArray().map((v) => Math.round(v)) }); break; }
      }
    }
    return { hits: hits.slice(0, 40), n: hits.length, objects: list.length, minGround: +minG.toFixed(1), minGroundT: +minGt.toFixed(2) };
  };
  window.__g = { THREE, U, carU, grass, parked, post, flyover, flyCheck, camera, atm, scene, player, plane, diver, errands, pearls, races, fx, story, walker, walkCam, startWalk, diveCam, flyCam, hud, police, fun, state, renderer, rig, setPreset, setRain, setMode, startFly, startDive, traffic, keys };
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
