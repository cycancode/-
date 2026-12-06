// World layout. The street grid is aligned with downtown Seattle's own grid:
// avenues run along Z ("down the avenues" = south-east, toward Rainier),
// the waterfront is the -X edge, the hills climb toward +X, Queen Anne is at -Z.
import { smoothstep, lerp, fbm, ridged } from './util.js';

export const AVE_PITCH = 100, ST_PITCH = 120, ST_Z0 = -960;
export const N_AVE = 9, N_ST = 23;            // avenues x = 0..800, streets z = -960..1680
export const ROAD_HALF = 8, WALK = 3.5, BLOCK_INSET = ROAD_HALF + WALK;
export const SEA_X = -34;
export const PARK = { x0: 200, x1: 500, z0: -240, z1: 120 };       // Seattle Center superblock
export const NEEDLE = { x: 350, z: -70 };
export const KERRY = { x: 150, z: -690 };
export const WHEEL = { x: -118, z: 905 };
export const CAFE = { x: -25, z: 556 };        // Pudding's Boba, on the waterfront promenade
export const SHOPS = [CAFE, { x: -25, z: 1090 }, { x: -25, z: 100 }];      // walk-in shops along the promenade
export const RAINIER = { x: -900, z: 14500, r: 9000, h: 2800 };
export const BOUNDS = { x0: -29.5, x1: 872, z0: -1012, z1: 1732 };
export const LAMP_OFF = 8.7, LAMP_H = 8.6;

export const aveX = (k) => k * AVE_PITCH;
export const stZ = (j) => ST_Z0 + j * ST_PITCH;
export const AVE_NAMES = ['Alaskan Way', '1st Ave', '2nd Ave', '3rd Ave', '4th Ave', '5th Ave', '6th Ave', '7th Ave', '8th Ave'];

export const inPark = (x, z) => x > PARK.x0 + BLOCK_INSET && x < PARK.x1 - BLOCK_INSET && z > PARK.z0 + BLOCK_INSET && z < PARK.z1 - BLOCK_INSET;
export const inGrid = (x, z) => x > -BLOCK_INSET && x < 800 + BLOCK_INSET && z > ST_Z0 - BLOCK_INSET && z < stZ(N_ST - 1) + BLOCK_INSET;

export const LAKE = { x: 4300, z0: -7600, z1: 7000 };
/** Lake Washington: water (1 on the lake) and shoulder (how far the hills have eased down toward it). */
export function lakeAt(x, z) {
  if (x < 2400 || x > 6800) return { water: 0, shoulder: 0 };
  const xc = LAKE.x + 380 * Math.sin(z * 0.00045 + 1.0) + 160 * Math.sin(z * 0.0013 + 4.0);
  const w = 720 + 260 * Math.sin(z * 0.0009 + 2.0) + 120 * Math.sin(z * 0.0023);
  const ends = smoothstep(LAKE.z0, LAKE.z0 + 1400, z) * (1 - smoothstep(LAKE.z1 - 1400, LAKE.z1, z));
  const d = Math.abs(x - xc);
  // the island: a ridge of land in the southern half
  const ix = x - (xc + 60), iz = (z - 2300) / 2.6;
  const island = 1 - smoothstep(260, 380, Math.hypot(ix, iz));
  const water = (1 - smoothstep(w - 110, w + 110, d)) * smoothstep(0.35, 0.6, ends) * (1 - island);
  const shoulder = (1 - smoothstep(w - 60, w + 1900, d)) * smoothstep(0.0, 0.5, ends);
  return { water, shoulder };
}

/** How far west of the seawall line the shore lies north of downtown (0 along the seawall itself). */
export function northShore(z) {
  const k = smoothstep(-1150, -2900, z);
  return k * (2400 + 260 * (fbm(z * 0.0012 + 5, 1.7, 3) - 0.5));
}

let KERRY_Y, kerryBusy = false;
// how far east the hill's west face is spread (m), and how much of a street's grade each avenue crossing levels out:
// together they keep the cross streets to about 40% at worst, with no lip where they meet an avenue
const HILL_W = 380, LVL = 0.25;
/** Level of the Kerry Park terrace: the hillside's height at its middle, before it is levelled. */
export function kerryY() {
  if (KERRY_Y === undefined) { kerryBusy = true; KERRY_Y = H(150, -686); kerryBusy = false; }
  return KERRY_Y;
}

/** Terrain height in metres. Sea level = 0. */
export function H(x, z) {
  let h = 3 + 46 * smoothstep(60, 760, x) + 80 * smoothstep(900, 2600, x);
  h += 5 * Math.sin(z * 0.0021 + 1.3) * smoothstep(150, 700, x);
  // Seattle Center plateau
  const pk = smoothstep(110, 215, x) * (1 - smoothstep(520, 660, x)) * smoothstep(-430, -290, z) * (1 - smoothstep(170, 330, z));
  h = lerp(h, 20, pk);
  // Queen Anne hill
  // ...whose west face comes down to the bay as a steep slope, not a 70 m sea cliff: the waterfront (Alaskan Way,
  // the seawall promenade, the piers) stays near sea level and the hill climbs inland from it. Across each avenue
  // the hill is taken at the road's centre line, so the carriageway is level side to side and the kerbs, sidewalks
  // and yards take up the slope, the way a street is cut into a real hillside.
  let xq = x;
  if (z > -975 && x > -12 && x < 812) {
    // mid-block the sidewalk stays level too and the yard is held up (or down) by a steep rockery just behind it;
    // where a cross street meets the avenue the slope stays a gentle ramp the cars can drive
    const c = Math.round(x / AVE_PITCH) * AVE_PITCH, d = x - c;
    const sd = Math.abs(((z - ST_Z0 + 60) % ST_PITCH + ST_PITCH) % ST_PITCH - 60), k = smoothstep(13, 22, sd);
    // (at a crossing the avenue keeps half the hill's cross-fall and the street eases the rest in over the block)
    const ad = Math.abs(d);
    xq = c + d * lerp(1 - LVL + LVL * smoothstep(0, 45, ad), smoothstep(11.8, 14.6, ad), k);
  }
  const dx = xq - 230, dz = z + 930;
  h += 92 * Math.exp(-(dx * dx / (2 * 380 * 380) + dz * dz / (2 * 300 * 300))) * smoothstep(-70, HILL_W, xq);
  // Kerry Park: a level terrace cut into the hillside (the fill and the cut either end are held by rockeries)
  const kw = (1 - smoothstep(0, 8, Math.max(124 - x, x - 176, 0))) * (1 - smoothstep(0, 8, Math.max(-696 - z, z + 676, 0)));
  if (kw > 0 && !kerryBusy) h = lerp(h, kerryY(), kw);
  // Magnolia: a bluff rising out of the bay west of Interbay
  const mx = x + 1500, mz = z + 2700;
  h += 95 * Math.exp(-(mx * mx / (2 * 650 * 650) + mz * mz / (2 * 900 * 900)));
  // rolling country beyond the city
  const far = Math.min(1, smoothstep(1100, 2600, x) + 0.7 * smoothstep(2300, 4500, z) + 0.7 * smoothstep(-1700, -3400, z));
  if (far > 0) h += far * 160 * fbm(x * 0.0005 + 3, z * 0.0005 + 7, 4);
  // a long lake east of the hills (Lake Washington): the land eases down to it over a kilometre or so,
  // with a wooded island in the middle
  const lk = lakeAt(x, z);
  if (lk.shoulder > 0) {
    h = lerp(h, 5, lk.shoulder);
    h = lerp(h, -14, lk.water);
  }
  // Elliott Bay
  // Elliott Bay; south of the port the shore swings away west, so the road to Rainier is dry land
  // ...and north of the seawall it bends west round Interbay to the Magnolia bluff, with a ragged natural shore
  // where the land behind the shore stands high (Magnolia, the bluffs past Interbay) it comes down to the water as a
  // bluff a few tens of metres deep, steep here, slumped gentler there, not as one sheer wall the length of the coast
  const sx = x + smoothstep(2500, 5600, z) * 11000 + northShore(z);
  const bluffW = Math.max(0, h - 10) * (1.1 + 2.2 * fbm(z * 0.0035 + 3, x * 0.0005 + 9.1, 3));
  const sea = 1 - smoothstep(-40 - bluffW, -31, sx);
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

// ---- stunt ramps: curved kickers laid on the terrain ----
export const RAMPS = [
  { x: -14, z: 720, heading: -Math.PI / 2, len: 13, wid: 7, hgt: 3.4, name: 'Bay launcher' },
  { x: 100, z: -470, heading: 0, len: 14, wid: 5.2, hgt: 3.6, name: 'Counterbalance' },
  { x: 400, z: 1010, heading: 0, len: 12, wid: 5.2, hgt: 2.8, name: '4th Avenue' },
  { x: 350, z: -196, heading: 0, len: 12, wid: 6, hgt: 3.5, name: 'Needle threader' },
  { x: 600, z: 250, heading: -Math.PI / 2, len: 12, wid: 5.2, hgt: 3.0, name: 'Denny drop' },
];
for (const r of RAMPS) { r.fx = Math.sin(r.heading); r.fz = Math.cos(r.heading); }
export function rampH(x, z) {
  let h = 0;
  for (let i = 0; i < RAMPS.length; i++) {
    const r = RAMPS[i], dx = x - r.x, dz = z - r.z;
    if (dx * dx + dz * dz > 400) continue;
    const along = dx * r.fx + dz * r.fz, side = dx * r.fz - dz * r.fx;
    if (along >= 0 && along <= r.len && Math.abs(side) <= r.wid / 2) h = Math.max(h, r.hgt * Math.pow(along / r.len, 1.7));
  }
  return h;
}
/** What wheels roll on: terrain plus ramps. */
// The ground as drawn (ground.js registers its mesh's own interpolation): out in the country the terrain mesh is
// coarse and lies up to a metre off H, so cars and the walker stood on H sank into it or hovered over it
let meshH = null;
export function setGroundMeshH(f) { meshH = f; }
export const surfaceH = (x, z) => (meshH ? meshH(x, z) : H(x, z)) + rampH(x, z);

// things that move but can be landed on (ferry, saucer, duck): { x, z, hx, hz, top, name }
export const dynamics = [];
export function dynamicAt(x, z) { for (const d of dynamics) if (Math.abs(x - d.x) < d.hx && Math.abs(z - d.z) < d.hz) return d; return null; }

// ---- static colliders (AABB in XZ) with a coarse spatial hash ----
const CELL = 60;
const cells = new Map();
export const colliders = [];
export function addCollider(x0, z0, x1, z1, top = 1e9) {
  const c = { x0, z0, x1, z1, top };
  colliders.push(c);
  for (let cx = Math.floor(x0 / CELL); cx <= Math.floor(x1 / CELL); cx++)
    for (let cz = Math.floor(z0 / CELL); cz <= Math.floor(z1 / CELL); cz++) {
      const k = cx * 4096 + cz;
      let a = cells.get(k); if (!a) cells.set(k, (a = []));
      a.push(c);
    }
  return c;
}
/** A tree trunk: solid to walkers, cars and the follow cameras, but never a roof to stand on or land on. */
export function addTrunk(x, z, r, top) { const c = addCollider(x - r, z - r, x + r, z + r, top); c.trunk = true; return c; }
export function collidersNear(x, z) { return cells.get(Math.floor(x / CELL) * 4096 + Math.floor(z / CELL)) || EMPTY; }
const EMPTY = [];
export function insideCollider(x, z, pad = 0) {
  const a = collidersNear(x, z);
  for (let i = 0; i < a.length; i++) { const c = a[i]; if (x > c.x0 - pad && x < c.x1 + pad && z > c.z0 - pad && z < c.z1 + pad) return true; }
  return false;
}

/** Tallest collider containing the point (or null). */
export function colliderAt(x, z) {
  const a = collidersNear(x, z); let best = null;
  for (let i = 0; i < a.length; i++) { const c = a[i]; if (!c.trunk && x > c.x0 && x < c.x1 && z > c.z0 && z < c.z1 && (!best || c.top > best.top)) best = c; }
  return best;
}

/** Mount Rainier's surface, relative to its own centre (metres). */
function cirque(px, pz, ux, uz, a0, a1, w0, D) {
  const l = Math.hypot(ux, uz); ux /= l; uz /= l;
  const a = px * ux + pz * uz;
  if (a < a0 - 200 || a > a1) return 0;
  const c = -px * uz + pz * ux + (ridged(px * 0.0016 + 31, pz * 0.0016 + 7, 3) - 0.5) * 260;
  const prof = smoothstep(a0 - 90, a0 + 230, a) * (1 - smoothstep(a1 - 1100, a1, a)) * (0.85 + 0.3 * ridged(px * 0.002 + 3, pz * 0.002 + 61, 2));
  const q = c / (w0 + 0.2 * Math.max(a - a0, 0));
  return D * prof * Math.exp(-q * q * q * q);
}
export function rainierHeight(px, pz) {
  const R = RAINIER.r, r = Math.hypot(px, pz) / R;
  if (r >= 1) return 0;
  const th = Math.atan2(pz, px);
  let h = 0.60 * Math.exp(-Math.pow(r / 0.19, 1.65)) + 0.40 * Math.exp(-Math.pow(r / 0.5, 2.0));
  h = h > 0.93 ? 0.93 + (h - 0.93) * 0.35 : h;
  h += 0.035 * Math.exp(-((px - 500) ** 2 + (pz + 300) ** 2) / (420 * 420));
  h += 0.028 * Math.exp(-((px + 620) ** 2 + (pz - 250) ** 2) / (380 * 380));
  const flank = smoothstep(0.03, 0.14, r) * (1 - smoothstep(0.45, 0.95, r));
  // (laid in polar coordinates its ridges were 2.3 times longer down the slope than across, at every octave, so
  // the cone read as wax run down a candle: about as long as wide now, the larger ridges still radiate from the top)
  // (on the ice cap only its two broad octaves: the fine ones, laid in polar coordinates, ring the summit with
  // wandering crests a couple of hundred metres apart that light up as ripples across the glaciers)
  const iceK = smoothstep(0.40, 0.62, h);
  const rad = (iceK > 0 ? ridged(th * 2.6 + 5, r * 4.2 + 1, 2) + 0.0625 : 0) * iceK + (iceK < 1 ? ridged(th * 2.6 + 5, r * 4.2 + 1, 4) : 0) * (1 - iceK) - 0.45;
  h += rad * 0.17 * flank;
  h += (ridged(px * 0.00055 + 9, pz * 0.00055 + 3, 5) - 0.5) * 0.085 * flank;
  // cleavers: sharp rock ridges radiating from the summit, with glacier troughs between them
  const wob = (ridged(px * 0.0004 + 70, pz * 0.0004 + 30, 3) - 0.5) * 2.4;
  const spoke = Math.pow(1 - Math.abs(Math.sin(th * 5.5 + wob + r * 3.0)), 2.4), spoke2 = Math.pow(1 - Math.abs(Math.sin(th * 13 + wob * 2.3 + 1.7 + wob * r * 7.0)), 2.0);
  // the minor ribs come and go down the slope instead of running as evenly spaced grooves from summit to foot
  const s2k = 0.25 + 1.5 * smoothstep(0.3, 0.7, ridged(th * 3.1 + 11, r * 7 + 2, 2));
  h += ((spoke - 0.33) * 0.085 + (spoke2 - 0.3) * 0.028 * s2k) * flank * smoothstep(0.04, 0.2, r);
  h += 0.15 * Math.exp(-((px - 1900) ** 2 + (pz + 400) ** 2) / (520 * 520));
  // crags and cliff bands, then the twin summit craters
  // (up on the ice cap they're gone: a glacier flows over its bed and smooths it, and their crests, a hundred metres
  // apart and wandering, lit as sinuous ripples across every snowfield, like melted wax)
  const iceCap = 1 - 0.85 * iceK;
  h += (ridged(px * 0.0034 + 3, pz * 0.0034 + 8, 3) - 0.5) * 0.034 * flank * iceCap;
  h += (ridged(px * 0.011 + 1, pz * 0.011 + 5, 2) - 0.5) * 0.014 * flank * iceCap;
  // the twin summit craters, where the mountain shader draws them (mountains.js c1, c2): snow-filled bowls a few tens of
  // metres deep inside raised rims. (They were 20-35 m dips, half of them off to one side of the drawn rims, and the
  // summit read as a smooth dome)
  const c1 = Math.hypot(px + 60, pz - 40), c2 = Math.hypot(px - 230, pz + 150);
  h += -0.020 * Math.exp(-((c1 / 170) ** 2)) + 0.012 * Math.exp(-(((c1 - 235) / 60) ** 2));
  h += -0.015 * Math.exp(-((c2 / 110) ** 2)) + 0.009 * Math.exp(-(((c2 - 155) / 45) ** 2)) * (1 - Math.exp(-((c1 / 200) ** 2)));
  // cirques: the cone is not turned on a lathe. Glaciers have bitten great amphitheatres out of its flanks, each walled
  // at its head by a cliff hundreds of metres high (Willis Wall on the north face, toward the city; Sunset Amphitheater
  // on the west), floored with ice that pours out through the gap. Each is a trough along a direction from the summit:
  // a steep headwall where it begins, a broad floor widening downhill, steep sides, a ragged rim
  h -= cirque(px, pz, 0.08, -1, 820, 3600, 560, 0.17) + cirque(px, pz, -0.93, 0.37, 1100, 3300, 430, 0.12);
  const foot = smoothstep(0.22, 0.6, r);
  h += foot * 0.17 * ridged(px * 0.00042 + 50, pz * 0.00042 + 20, 5);
  h *= 1 - smoothstep(0.82, 1.0, r);
  return Math.max(h, 0) * RAINIER.h;
}
/** The mountain mesh's surface, relative to its centre. Its outer foothills sink below the rolling country, so the
 *  mountain rises out of the ground instead of the two terrains poking through each other. */
export function rainierSurface(px, pz) {
  const r = Math.hypot(px, pz) / RAINIER.r;
  return rainierHeight(px, pz) - 30 - 300 * smoothstep(0.38, 0.86, r);
}
/** Everything solid under a flyer: city terrain or the mountain. Sea level is 0. */
export function groundHeight(x, z) {
  const h = H(x, z);
  const dx = x - RAINIER.x, dz = z - RAINIER.z;
  if (dx * dx + dz * dz < RAINIER.r * RAINIER.r) return Math.max(h, rainierSurface(dx, dz));
  return h;
}

// Shared GLSL for layout constants
export const WORLD_GLSL = /* glsl */ `
const float ST_Z0 = -960.0;
const vec2 LAMP = vec2(${LAMP_OFF.toFixed(1)}, ${LAMP_H.toFixed(1)});
bool inParkW(vec2 p){ return p.x > 211.5 && p.x < 488.5 && p.y > -228.5 && p.y < 108.5; }
bool inGridW(vec2 p){ return p.x > -11.5 && p.x < 811.5 && p.y > -971.5 && p.y < 1691.5; }
`;
