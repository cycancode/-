// World layout. The street grid is aligned with downtown Seattle's own grid:
// avenues run along Z ("down the avenues" = south-east, toward Rainier),
// the waterfront is the -X edge, the hills climb toward +X, Queen Anne is at -Z.
import { smoothstep, lerp, fbm } from './util.js';

export const AVE_PITCH = 100, ST_PITCH = 120, ST_Z0 = -960;
export const N_AVE = 9, N_ST = 23;            // avenues x = 0..800, streets z = -960..1680
export const ROAD_HALF = 8, WALK = 3.5, BLOCK_INSET = ROAD_HALF + WALK;
export const SEA_X = -34;
export const PARK = { x0: 200, x1: 500, z0: -240, z1: 120 };       // Seattle Center superblock
export const NEEDLE = { x: 350, z: -70 };
export const KERRY = { x: 150, z: -690 };
export const WHEEL = { x: -118, z: 905 };
export const RAINIER = { x: -900, z: 14500, r: 9000, h: 2800 };
export const BOUNDS = { x0: -24, x1: 872, z0: -1012, z1: 1732 };
export const LAMP_OFF = 8.7, LAMP_H = 8.6;

export const aveX = (k) => k * AVE_PITCH;
export const stZ = (j) => ST_Z0 + j * ST_PITCH;
export const AVE_NAMES = ['Alaskan Way', '1st Ave', '2nd Ave', '3rd Ave', '4th Ave', '5th Ave', '6th Ave', '7th Ave', '8th Ave'];

export const inPark = (x, z) => x > PARK.x0 + BLOCK_INSET && x < PARK.x1 - BLOCK_INSET && z > PARK.z0 + BLOCK_INSET && z < PARK.z1 - BLOCK_INSET;
export const inGrid = (x, z) => x > -BLOCK_INSET && x < 800 + BLOCK_INSET && z > ST_Z0 - BLOCK_INSET && z < stZ(N_ST - 1) + BLOCK_INSET;

/** Terrain height in metres. Sea level = 0. */
export function H(x, z) {
  let h = 3 + 46 * smoothstep(60, 760, x) + 80 * smoothstep(900, 2600, x);
  h += 5 * Math.sin(z * 0.0021 + 1.3) * smoothstep(150, 700, x);
  // Seattle Center plateau
  const pk = smoothstep(110, 215, x) * (1 - smoothstep(520, 660, x)) * smoothstep(-430, -290, z) * (1 - smoothstep(170, 330, z));
  h = lerp(h, 20, pk);
  // Queen Anne hill
  const dx = x - 230, dz = z + 930;
  h += 92 * Math.exp(-(dx * dx / (2 * 380 * 380) + dz * dz / (2 * 300 * 300)));
  // rolling country beyond the city
  const far = Math.min(1, smoothstep(1100, 2600, x) + 0.7 * smoothstep(2300, 4500, z) + 0.7 * smoothstep(-1700, -3400, z));
  if (far > 0) h += far * 160 * fbm(x * 0.0005 + 3, z * 0.0005 + 7, 4);
  // Elliott Bay
  const sea = 1 - smoothstep(-40, -31, x);
  if (sea > 0) {
    h = lerp(h, -22, sea);
    const west = smoothstep(-4600, -6800, x);
    if (west > 0) h = lerp(h, 12 + 300 * fbm(x * 0.0004, z * 0.0004 + 11, 4) * smoothstep(-5200, -9000, x), west);
  }
  return h;
}

export function district(x, z) {
  if (z < -360) return 'Queen Anne';
  if (x > PARK.x0 && x < PARK.x1 && z > PARK.z0 && z < PARK.z1) return 'Seattle Center';
  if (x < 60) return 'Waterfront';
  if (z < 480) return 'Belltown';
  if (z < 1440) return 'Downtown';
  return 'Pioneer Square';
}

// ---- static colliders (AABB in XZ) with a coarse spatial hash ----
const CELL = 60;
const cells = new Map();
export const colliders = [];
export function addCollider(x0, z0, x1, z1) {
  const c = { x0, z0, x1, z1 };
  colliders.push(c);
  for (let cx = Math.floor(x0 / CELL); cx <= Math.floor(x1 / CELL); cx++)
    for (let cz = Math.floor(z0 / CELL); cz <= Math.floor(z1 / CELL); cz++) {
      const k = cx * 4096 + cz;
      let a = cells.get(k); if (!a) cells.set(k, (a = []));
      a.push(c);
    }
}
export function collidersNear(x, z) { return cells.get(Math.floor(x / CELL) * 4096 + Math.floor(z / CELL)) || EMPTY; }
const EMPTY = [];
export function insideCollider(x, z, pad = 0) {
  const a = collidersNear(x, z);
  for (let i = 0; i < a.length; i++) { const c = a[i]; if (x > c.x0 - pad && x < c.x1 + pad && z > c.z0 - pad && z < c.z1 + pad) return true; }
  return false;
}

// Shared GLSL for layout constants
export const WORLD_GLSL = /* glsl */ `
const float ST_Z0 = -960.0;
const vec2 LAMP = vec2(${LAMP_OFF.toFixed(1)}, ${LAMP_H.toFixed(1)});
bool inParkW(vec2 p){ return p.x > 211.5 && p.x < 488.5 && p.y > -228.5 && p.y < 108.5; }
bool inGridW(vec2 p){ return p.x > -11.5 && p.x < 811.5 && p.y > -971.5 && p.y < 1691.5; }
`;
