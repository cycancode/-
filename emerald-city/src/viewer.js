// Model viewer: one asset on a studio floor under the game's own sky and post chain.
//   ?view=car&va=35&ve=12&vd=7&vy=0.7&time=17
import * as THREE from 'three';
import { Atmosphere, U, patch } from './atmosphere.js';
import { Post } from './post.js';
import { assembleCar, assembleCarGLB, hasCarAsset, instancedCarGLB } from './car.js';
import { createHouses, houseTypes } from './houses.js';
import { viewerTree } from './foliage.js';
import { createNeedle } from './needle.js';
import { H, NEEDLE } from './world.js';
import { viewerPeds } from './pedestrians.js';
import { createAircraftModel, KEEL, Aircraft } from './aircraft.js';
import { createSkydiver, createCanopy, CAN, Skydiver } from './skydiver.js';
import { createHero, Walker, seatDriver, createHeroJumper } from './hero.js';

export const VIEW_MODELS = {
  // ?view=hero&pose=idle|walk|run|jump|glide|sit|dance|swim|fall|canopy&ph=1.2
  hero: (params) => {
    const h = createHero(), pose = params.get('pose') || 'idle', ph = +(params.get('ph') || 1.1);
    const s = { speed: pose === 'walk' ? 2.4 : pose === 'run' ? 6.5 : 0, run: pose === 'run' ? 1 : 0, air: pose === 'jump' || pose === 'glide', glide: pose === 'glide', swim: pose === 'swim', sit: pose === 'sit' ? 1 : 0, dance: pose === 'dance', freefall: pose === 'fall' ? 1 : 0, canopy: pose === 'canopy' ? 1 : 0 };
    for (let i = 0; i < 90; i++) { h.pose(1 / 60, s); }
    h.anim.phase = ph; h.anim.t = ph * 0.35; h.pose(0.0001, s);
    return h.root;
  },
  car: (params) => {
    const car = hasCarAsset('car_coupe') ? assembleCarGLB('car_coupe') : assembleCar('coupe');
    if (params.has('driver')) { const d = seatDriver(car.body, (params.get('driver') || '').split(',').map(Number)); d.pose(0.016, { sit: 1 }); }
    return car.group;
  },
  carproc: () => assembleCar('coupe').group,
  lod: (p) => { const n = p.get('name') || 'car_coupe_lod', g = new THREE.Group(); if (!hasCarAsset(n)) return g; const I = instancedCarGLB(n, 1, { uBrake: { value: 0 }, uHead: { value: 1 } }); for (const m of I.parts) { m.setMatrixAt(0, new THREE.Matrix4()); g.add(m); } I.paint.setColorAt(0, new THREE.Color(0x23425e)); return g; },
  houses: () => createHouses(houseTypes().map((_, i) => ({ x: (i - 1) * 14, y: 0, z: 0, rot: 0, type: i, paint: i * 3 + 1 })), []),
  sedan: () => assembleCar('sedan', 0x2a3f5c).group,
  suv: () => assembleCar('suv', 0xc9c9c4).group,
  diver: (p) => { const m = createSkydiver(), pose = p.get('pose') || 'stand'; m.setPose({ [pose]: 1 }); m.uni.uFlut.value = 0; m.root.position.y = 1.0; if (/box|track|arch/.test(pose)) { m.root.rotation.x = Math.PI / 2; m.root.position.y = 1.3; } return m.root; },
  // the dragon as a jumper: ?view=jumper&pose=box|canopy
  jumper: (p) => { const m = createHeroJumper(), pose = p.get('pose') || 'box'; for (let i = 0; i < 60; i++) m.setPose({ [pose]: 1 }); m.root.position.y = 1.4; if (pose === 'box') m.root.rotation.x = Math.PI / 2; return m.root; },
  chute: (p) => { const g = new THREE.Group(), m = p.has('human') ? createSkydiver() : createHeroJumper(), c = createCanopy(); for (let i = 0; i < 60; i++) m.setPose({ canopy: 1 }); const b = +(p.get('brake') || 0); m.setPose({ canopy: 1 - b, brake: b + 0.001 }); m.root.position.y = 1.2; c.uni.uBrakeL.value = c.uni.uBrakeR.value = b; c.group.position.y = 1.2 + 0.52 + CAN.drop + 0.52; g.add(m.root, c.group); return g; },
  peds: () => viewerPeds(),
  needle: () => { const n = createNeedle(); n.group.position.set(0, 0, 0); n.update(3); return n.group; },
  tree: () => viewerTree('leaf'),
  fir: () => viewerTree('fir'),
  plane: (p) => { const m = createAircraftModel(); m.group.position.y = KEEL; m.discMat.opacity = +(p.get('spin') || 0); return m.group; },
};

export function bootViewer(params) {
  const canvas = document.getElementById('view');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false });
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(+(params.get('fov') || 32), 1, 0.1, 60000);
  const atm = new Atmosphere(scene, renderer);
  atm.setTime(parseFloat(params.get('time') || '16.6'));
  atm.setShadowQuality(4096, +(params.get('sr') || 14));
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(4000, 4000).rotateX(-Math.PI / 2), patch(new THREE.MeshStandardMaterial({ color: 0x3a3b3d, roughness: 0.55 }), {
    frag: `vec2 gq = abs(fract(vWPos.xz) - 0.5); float gl = smoothstep(0.49, 0.5, max(gq.x, gq.y)); diffuseColor.rgb *= 1.0 - 0.25 * gl * smoothstep(60.0, 5.0, length(vWPos - cameraPosition));`,
  }));
  floor.receiveShadow = true; scene.add(floor);
  const names = (params.get('view') || 'car').split(',');
  names.forEach((n, i) => { const o = VIEW_MODELS[n] ? VIEW_MODELS[n](params) : null; if (o) { o.position.x += (i - (names.length - 1) / 2) * +(params.get('gap') || 3); scene.add(o); } });
  const post = new Post(renderer, scene, camera);
  const w = innerWidth, h = innerHeight;
  renderer.setPixelRatio(1); renderer.setSize(w, h, false); post.setSize(w, h); camera.aspect = w / h; camera.updateProjectionMatrix();
  const va = +(params.get('va') || 35) * Math.PI / 180, ve = +(params.get('ve') || 12) * Math.PI / 180, vd = +(params.get('vd') || 7.5), vy = +(params.get('vy') || 0.6);
  camera.position.set(Math.sin(va) * Math.cos(ve) * vd, vy + Math.sin(ve) * vd, Math.cos(va) * Math.cos(ve) * vd);
  camera.lookAt(0, vy, 0);
  document.getElementById('loading')?.classList.add('gone'); document.getElementById('title')?.classList.add('gone');
  window.__sim = { THREE, scene, Aircraft, Skydiver, Walker };
  let frames = 0; const focus = new THREE.Vector3(0, 0, 0);
  const tick = (t) => {
    U.uTime.value = t / 1000; scene.traverse((o) => o.userData.tick && o.userData.tick(t / 1000));
    atm.updateEnv(); atm.update(camera, focus);
    post.u.uExposure.value = atm.exposure; post.u.uTime.value = t / 1000; post.u.uFade.value = 1;
    post.render(0.016); window.__frames = ++frames; requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}
