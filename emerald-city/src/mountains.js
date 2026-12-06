// Mount Rainier (a dense displaced mesh with glaciers, cliff bands, crevasses and a lenticular cap)
// plus the Olympic and Cascade ranges on the horizon.
import * as THREE from 'three';
import { RAINIER, rainierHeight, rainierSurface, groundHeight } from './world.js';
import { U, ATM_GLSL, patch } from './atmosphere.js';
import { fbm, ridged, smoothstep, rng, lerp, MB } from './util.js';
import { firInstances } from './foliage.js';
import { rainierMesh } from './wildwood.js';
import { cliffDisp } from './cliffs.js';

// the cliff patch's square (centre x, z, half size, on): the mountain mesh is cut away inside it
const PATCH = { value: new THREE.Vector4(0, 0, 0, 0) };
let BASE = null;           // the mountain mesh's smoothed normals and convexity, for the patch to carry on

const mountainMat = () => new THREE.ShaderMaterial({
  uniforms: { ...U, uPeak: { value: RAINIER.h }, uHazeK: { value: 1 }, uPatch: { value: new THREE.Vector4(0, 0, 0, 0) } },
  vertexShader: /* glsl */ `
    varying vec3 vW; varying vec3 vN; varying float vH; varying float vCv; varying float vZoom;
    attribute float aH; attribute float aCv;
    void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; vN = normalize(mat3(modelMatrix) * normal); vH = aH; vCv = aCv; vZoom = projectionMatrix[1][1] / 1.8;
      gl_Position = projectionMatrix * viewMatrix * w; }`,
  fragmentShader: /* glsl */ `
    varying vec3 vW; varying vec3 vN; varying float vH; varying float vCv; varying float vZoom;
    uniform float uPeak, uHazeK, uWildR; uniform sampler2D tDetail; uniform vec4 uPatch;
    ${ATM_GLSL}
    // quintic value noise: smooth second derivative, so close-up shading has no lattice creases
    float qn(vec2 p){ vec2 i = floor(p), f = fract(p); vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
      return mix(mix(hash21(i), hash21(i + vec2(1, 0)), u.x), mix(hash21(i + vec2(0, 1)), hash21(i + vec2(1, 1)), u.x), u.y); }
    float qf(vec2 p){ return qn(p) * 0.6 + qn(p * 2.13 + 7.7) * 0.28 + qn(p * 4.31 + 3.1) * 0.12; }
    vec2 qg(vec2 p, float e){ float c = qf(p); return vec2(qf(p + vec2(e, 0.0)) - c, qf(p + vec2(0.0, e)) - c) / e; }
    // a crevasse field's line q (one crevasse per unit) cut into slots along it (sq: position along, in slot lengths):
    // x = this slot is open, y = its opening (0 at the ends, 1 mid-way), z = its offset across, so neighbours stand en echelon
    // the head of one of world.js's cirques (along direction u from the summit, headwall at a0, half-width w0): 1 on its
    // back wall and the first stretch of its sides, 0 elsewhere
    float cirqueHead(vec2 rq, vec2 u, float a0, float w0){ u = normalize(u); float a = dot(rq, u), c = abs(rq.x * u.y - rq.y * u.x);
      return smoothstep(a0 - 400.0, a0 - 150.0, a) * smoothstep(a0 + 800.0, a0 + 400.0, a) * smoothstep(w0 * 1.15 + 150.0, w0 * 0.8, c); }
    vec3 crevSeg(float q, float sq){ float lid = floor(q); sq += hash21(vec2(lid, 1.7)) * 13.0; float sid = floor(sq), t = fract(sq);
      float lens = pow(max(sin(3.14159 * t), 0.0), 0.6);
      return vec3(step(0.4, hash21(vec2(lid, sid) + 5.3)) * smoothstep(0.0, 0.25, lens), lens, (hash21(vec2(sid, lid) + 9.1) - 0.5) * 0.24); }
    const float SNOW_RELIEF = 1.8;
    // a cliff wall's layering at (u along the face, v up): x tone, y bedding line, z rust layer, w pale layer
    vec4 wallStrata(float u, float v0) {
      float v = v0 + 4.0 * (qn(vec2(u * 0.015, 3.0)) - 0.5) + 1.2 * (qn(vec2(u * 0.08, 9.0)) - 0.5);
      float s1 = qn(vec2(u * 0.012, v * 0.3)), s2 = qn(vec2(u * 0.06 + 7.0, v * 1.1));
      float bed = abs(fract(v * 0.3 + s1 * 0.6) - 0.5) * 2.0, bw = fwidth(v * 0.3) * 2.0 + 1e-4;
      float bedL = smoothstep(0.1 + bw, 0.02, 1.0 - bed) * (1.0 - smoothstep(0.08, 0.3, bw)) * smoothstep(0.35, 0.6, qn(vec2(u * 0.03 + 2.0, v * 0.3)));
      // (each faded out once it is finer than a pixel or two: a mountainside of hairline stripes shimmers)
      float aa1 = 1.0 - smoothstep(0.15, 0.5, bw * 0.5), aa2 = 1.0 - smoothstep(0.15, 0.5, bw * 1.8), aa3 = 1.0 - smoothstep(0.15, 0.5, bw * 0.25);
      return vec4(mix(0.97, 0.72 + 0.5 * s1, aa1) + 0.25 * (s2 - 0.5) * aa2, bedL,
        smoothstep(0.62, 0.72, qn(vec2(u * 0.004 + 3.0, v * 0.14))) * aa3, smoothstep(0.66, 0.76, qn(vec2(u * 0.005 + 11.0, v * 0.17 + 5.0))) * aa3);
    }
    void main(){
      if (uPatch.w > 0.5 && max(abs(vW.x - uPatch.x), abs(vW.z - uPatch.y)) < uPatch.z) discard;     // the cliff patch draws here
      vec3 n = normalize(vN);
      vec2 p = vW.xz;
      float h = vH;                       // 0..1 of summit height
      float slope = 1.0 - n.y;
      vec3 toCam = cameraPosition - vW; float cd = length(toCam); vec3 vdir = toCam / cd;
      // detail is chosen by how large the mountain is on screen, not by how far away it is: through a long lens from
      // across the Sound the glaciers, cleavers and crevasse fields are as big in frame as they are from a few km off
      cd /= max(vZoom, 1.0);
      float macro = smoothstep(9000.0, 1500.0, cd), nearK = smoothstep(3500.0, 250.0, cd), closeK = smoothstep(500.0, 40.0, cd);
      float dn = fbm(p * 0.0022);
      float fine = vnoise(p * 0.02);
      float d1 = qf(p * 0.02), d2 = qf(p * 0.09), d3 = qf(p * 0.55);
      // layered detail gradient: only as fine as the camera is close
      vec2 gr = qg(p * 0.02, 0.35) * 0.55 * macro;
      if (nearK > 0.01) gr += qg(p * 0.09, 0.35) * 0.32 * nearK;
      if (closeK > 0.01) gr += qg(p * 0.55, 0.35) * 0.16 * closeK;
      vec3 nn = normalize(n + vec3(qn(p * 0.006) - 0.5, 0.0, qn(p * 0.006 + 40.0) - 0.5) * 0.55 - vec3(gr.x, 0.0, gr.y));
      // Rainier's anatomy: glaciers pour off the summit dome in every direction, split by dark rock cleavers that run
      // down the fall line; each ice stream carries a medial moraine and breaks into crevasses where it steepens
      vec2 rq = p - vec2(${RAINIER.x.toFixed(1)}, ${RAINIER.z.toFixed(1)});
      float rr = length(rq) / ${RAINIER.r.toFixed(1)}, onR = step(rr, 1.0);
      float ang = atan(rq.y, rq.x) / 6.28318;
      float wob = (qn(vec2(rr * 9.0, ang * 3.0)) - 0.5) * 0.09 + (qn(vec2(rr * 30.0, ang * 11.0 + 4.0)) - 0.5) * 0.025;
      float ribs = fract(ang * 13.0 + wob * 13.0 + 0.37 * qn(vec2(ang * 5.0, 2.0)));
      // the fall-line streaks (ice combing, snow tongues in the gullies, rock bands) were dead straight rays of one
      // length all round the cone, which from a few km off read as a stretched texture, like melted wax. Real gullies
      // wander: bend the angle they are laid along by two scales of noise, and break them into shorter runs
      float angW = ang + (qn(vec2(rr * 5.0, ang * 18.0)) - 0.5) * 0.014 + (qn(vec2(rr * 19.0, ang * 70.0 + 3.0)) - 0.5) * 0.005;
      // the fall-line textures (gullies, ice combing, crag bands, drift breaks) laid by arc length: by angle they ran
      // the same count round the cone at every height, so up near the summit, where the circle is small, they were a few
      // metres apart and smeared into fine brown streaks like a stretched texture (angA matches angW at mid-flank, rr 0.4)
      float angA = angW * rr / 0.4;
      float ribW = 0.14 + 0.12 * qn(vec2(floor(ang * 13.0 + wob * 13.0), 9.0));
      float ribD = abs(ribs - 0.5) * 2.0;                                                // 1 at the cleaver crest
      float cleaver = smoothstep(1.0 - ribW, 1.0 - ribW * 0.35, ribD) * smoothstep(0.05, 0.14, rr) * smoothstep(0.78, 0.5, rr) * onR * smoothstep(0.25, 0.6, qn(vec2(rr * 7.0, ang * 13.0 + 3.0)) + 0.3);
      // the cleaver stands proud: tilt the normal toward its flanks
      vec2 tang = normalize(vec2(-rq.y, rq.x) + 1e-3);
      float side = sign(ribs - 0.5);
      // on the mountain the ice is combed downhill: swap most of the blotchy relief for ridges along the fall line
      vec3 iso = nn - n;
      float comb = (qn(vec2(rr * 55.0, angA * 240.0)) - 0.5) * 0.08 + (qn(vec2(rr * 150.0, angA * 900.0)) - 0.5) * 0.08 * nearK;
      // the summit dome too is wind-planed snow, not a field of lumps: calm the relief there as well (only the combing,
      // whose directions all converge on the top, is left out near it)
      nn = normalize(mix(nn, n + iso * 0.2 + vec3(tang.x, 0.0, tang.y) * comb * smoothstep(0.04, 0.1, rr), onR));
      // the summit's twin craters: two overlapping snow-filled bowls a few hundred metres across, their rims tilted in
      // toward the hollow (the rims stand, the floors sag), and the geothermal heat keeps arcs of the rim bare rock
      vec2 c1 = rq - vec2(-60.0, 40.0), c2 = rq - vec2(230.0, -150.0);
      float d1c = length(c1) / 230.0, d2c = length(c2) / 150.0;
      float bowl1 = smoothstep(1.15, 0.6, d1c), bowl2 = smoothstep(1.15, 0.6, d2c) * (1.0 - bowl1);
      vec2 inw = -normalize(c1 + 1e-3) * bowl1 * smoothstep(0.0, 0.9, d1c) - normalize(c2 + 1e-3) * bowl2 * smoothstep(0.0, 0.9, d2c);
      nn = normalize(nn + vec3(inw.x, 0.0, inw.y) * 0.45 * onR);
      float rimA = atan(c1.y, c1.x), rimB = atan(c2.y, c2.x);
      // the bare arcs are tens of metres wide, ragged on their inner (snow-filled) side, broken into a few long runs
      float rw1 = 0.16 + 0.10 * qn(vec2(rimA * 4.0, 11.0)), rw2 = 0.18 + 0.10 * qn(vec2(rimB * 4.0, 13.0));
      float rimRock = smoothstep(rw1, rw1 * 0.4, abs(d1c - 1.02 + (qn(vec2(rimA * 3.0, 1.0)) - 0.5) * 0.14 + (qn(p * 0.05) - 0.5) * 0.08)) * smoothstep(0.42, 0.62, qn(vec2(rimA * 1.3 + 4.0, 3.0)))
                    + smoothstep(rw2, rw2 * 0.4, abs(d2c - 1.02 + (qn(vec2(rimB * 3.0, 5.0)) - 0.5) * 0.14 + (qn(p * 0.05 + 3.0) - 0.5) * 0.08)) * smoothstep(0.40, 0.60, qn(vec2(rimB * 1.3 + 9.0, 7.0)));
      // snow drifts over the rim in patches, so the bare rock is a broken chain of outcrops, not a drawn circle
      rimRock *= smoothstep(0.30, 0.62, qn(p * 0.022 + 5.0) * 0.65 + qn(p * 0.07 + 2.0) * 0.35);
      rimRock = clamp(rimRock * 1.4, 0.0, 1.0) * onR;
      nn = normalize(nn + vec3(tang.x, 0.0, tang.y) * side * cleaver * 0.45 * macro);
      // wind-packed snow up close: drifts tens of metres across and sastrugi (sharp wind-carved ridges a few metres
      // apart, lying across the prevailing wind), so a snowfield in sun has form, not a flat white glare
      float leeSh = 0.0, cavSh = 0.0, grainSh = 0.0;
      vec3 covN = nn;
      if (nearK > 0.01) {
        // drifts tens of metres across: only within a kilometre or so; from further they merge into a blue camouflage
        // (at full strength, 30 m across, they lit the sunny slopes as a field of soft blue blotches: drifts are broad,
        // low swells, so the relief is mostly the larger scale and a third as steep)
        vec2 dr = (qg(p * 0.011 + 11.0, 0.3) * 0.06 + qg(p * 0.03 + 11.0, 0.3) * 0.025) * smoothstep(1800.0, 450.0, cd);
        // one prevailing wind; the ridges bend through the noise warp (a position-dependent wind vector dotted with
        // world coordinates kilometres from the origin would spin the phase tens of radians per metre)
        vec2 wdir = vec2(0.80, 0.60), lp = p - vec2(${RAINIER.x.toFixed(1)}, ${RAINIER.z.toFixed(1)});
        float ph = dot(lp, wdir) * 1.1 + qf(lp * 0.05) * 6.0;
        float amp = smoothstep(0.35, 0.75, qn(p * 0.045 + 3.0));
        // real sastrugi are not continuous ruled lines (those read as tyre tracks across the dome): each ridge stands
        // its own height and breaks into scalloped runs a few metres long, staggered from its neighbours
        float rid = floor(ph / 6.28318), alongR = dot(lp, vec2(-wdir.y, wdir.x));
        float rh = fract(sin(rid * 12.9898) * 43758.5453);
        amp *= smoothstep(0.38, 0.62, qn(vec2(alongR * 0.11 + rid * 7.3, rid * 1.7))) * (0.45 + 0.8 * rh);
        // asymmetric profile: a long windward ramp and a short steep lee face
        float sr = fract(ph / 6.28318);
        float lee = mix(1.25, -4.0, smoothstep(0.74, 0.84, sr) * (1.0 - smoothstep(0.93, 1.0, sr)));
        // only where a ridge spans several pixels: finer than that it would alias into contour-line moire
        float alias = 1.0 - smoothstep(0.12, 0.3, fwidth(ph));
        // sastrugi fields read from a kilometre or more off (from a plane, the summit is combed with them); the alias
        // guard drops them wherever a ridge would be under a few pixels
        float sasK = smoothstep(1700.0, 300.0, cd) * smoothstep(40.0, 160.0, cd);   // underfoot they read as dug tracks
        vec2 sg = wdir * lee * 0.24 * amp * sasK * alias;
        leeSh = smoothstep(0.79, 0.82, sr) * (1.0 - smoothstep(0.86, 0.95, sr)) * amp * sasK * alias;
        // and the big wind dunes the sastrugi ride on, tens of metres apart: these are what a plane sees combing the dome
        float ph2 = dot(lp, vec2(0.74, 0.67)) * 0.15 + qf(lp * 0.008 + 2.0) * 7.0 + qf(lp * 0.03 + 9.0) * 3.0;
        float sr2 = fract(ph2 / 6.28318);
        float amp2 = smoothstep(0.30, 0.70, qn(lp * 0.006 + 8.0));
        float alias2 = 1.0 - smoothstep(0.12, 0.3, fwidth(ph2));
        float dK = smoothstep(3200.0, 600.0, cd) * amp2 * alias2 * smoothstep(0.35, 0.12, slope) * smoothstep(0.35, 0.6, qn(lp * 0.02 + 4.0));   // dunes lie on the gentle dome and benches, in patches
        float lee2 = mix(0.9, -3.0, smoothstep(0.72, 0.84, sr2) * (1.0 - smoothstep(0.92, 1.0, sr2)));
        sg += vec2(0.74, 0.67) * lee2 * 0.07 * dK;
        leeSh = max(leeSh, smoothstep(0.76, 0.82, sr2) * (1.0 - smoothstep(0.86, 0.96, sr2)) * dK * 0.5);   // a crisp shadowed lip, not a band
        // and the surface itself: wind-crust lumps about a metre across and a finer scale of crust and old tracks,
        // each kept only while it spans a few pixels, with snow filling the hollows a shade bluer
        float pxs = length(fwidth(lp));
        float f1 = (1.0 - smoothstep(0.35, 0.7, pxs * 0.8)) * closeK, f2 = (1.0 - smoothstep(0.35, 0.7, pxs * 3.1)) * closeK;
        vec2 g1 = qg(lp * 0.8 + 17.0, 0.3) * 0.8 * 0.085 * f1, g2 = qg(lp * 3.1 + 5.0, 0.3) * 3.1 * 0.014 * f2;
        // (low swells, a few centimetres: at a quarter of a metre per metre, under a low sun every lump lit or fell
        // dark and with its blue hollow the snow underfoot was a camouflage of blotches)
        cavSh = (0.5 - qf(lp * 0.8 + 17.0)) * 0.4 * f1 + (0.5 - qf(lp * 3.1 + 5.0)) * 0.5 * f2;
        // grain: the crust's own few-centimetre texture, only right at the feet
        float f3 = (1.0 - smoothstep(0.35, 0.7, pxs * 14.0)) * closeK;
        vec2 g3 = qg(lp * 14.0 + 3.0, 0.3) * 14.0 * 0.0045 * f3;
        grainSh = (hash21(floor(lp * 55.0)) - 0.5) * (1.0 - smoothstep(0.3, 0.6, pxs * 55.0)) * closeK + (qf(lp * 14.0 + 3.0) - 0.5) * 0.6 * f3;
        sg += g1 + g2 + g3;
        // the light sees the relief exaggerated (in a white field shading is all the form there is); where snow can
        // lie is still decided by the true slope, or every crest would strip to rock
        covN = normalize(nn - vec3(dr.x + sg.x, 0.0, dr.y + sg.y) * nearK);
        nn = normalize(nn - vec3(dr.x + sg.x, 0.0, dr.y + sg.y) * nearK * SNOW_RELIEF);
      }
      float slopeD = 1.0 - covN.y;
      // (one band down each ice stream, wandering off its centre line, ragged, and thinning out and back in along its
      // length: measured as the unsigned distance from the centre it came out as a pair of ruled lines, like tram tracks)
      float morC = (ribs - 0.5) * 2.0 - 0.06 * (qn(vec2(rr * 6.0, floor(ang * 13.0 + wob * 13.0) * 3.1)) - 0.5) - 0.012 * (qn(vec2(rr * 45.0, ang * 90.0)) - 0.5);
      float morW = 1e-3 + 0.03 * smoothstep(0.25, 0.65, qn(vec2(rr * 11.0, floor(ang * 13.0 + wob * 13.0) * 1.9 + 5.0)));
      float moraine = smoothstep(morW, morW * 0.2, abs(morC)) * (0.55 + 0.45 * qn(vec2(rr * 120.0, ang * 400.0))) * smoothstep(0.08, 0.2, rr) * smoothstep(0.7, 0.45, rr) * onR;
      float icefall = smoothstep(0.5, 0.0, abs(fract(rr * 18.0 + wob * 6.0) - 0.5)) * smoothstep(0.55, 0.8, qn(vec2(ang * 40.0, rr * 6.0)));
      // crevasse lines are drawn at least a pixel wide and dimmed as they widen, then dropped where several would
      // share a pixel: thinner than that they broke up into blue speckle and dashes across the glaciers
      float crq = rr * 260.0 + qn(vec2(ang * 40.0, rr * 8.0)) * 1.5 + qn(vec2(ang * 400.0, rr * 60.0)) * 0.12, crw = fwidth(crq);   // (a 2.5-line wobble at 300 drew squiggles)
      // (each a slot of its own, ~90 m long, widest in the middle and pinched shut at the ends, a little out of line with
      // its neighbours: unbroken lines round the mountain read as contour lines inked on the snow)
      float arcM = ang * 6.28318 * rr * ${RAINIER.r.toFixed(1)};
      vec3 sR = crevSeg(crq, arcM / 90.0);
      float crevR = smoothstep(0.08 * sR.y + crw, 0.0, abs(fract(crq) - 0.5 - sR.z)) * (0.08 / (0.08 + crw)) * sR.x * (1.0 - smoothstep(0.3, 0.6, crw)) * icefall * onR * smoothstep(5000.0, 600.0, cd) * (1.0 - cleaver) * smoothstep(0.06, 0.12, rr);
      float snowLine = 0.31 + (dn - 0.5) * 0.22;
      // snow holds by altitude and lets go on steep ground; the edge is ragged, not a contour line
      // high on the cone the glaciers are ice, not lying snow: they flow down slopes that would shed a snowfield, so
      // up there only the cleavers and headwalls break the white (lower down, steep ground still sheds it)
      float glacK = smoothstep(0.42, 0.66, h);
      // on the mountain the lingering snow below the ice lies in the gullies: long tongues down the fall line, held in
      // the hollows (isotropic noise thresholded here left round white spots, a polka-dot hillside)
      float gully = qn(vec2(angA * 900.0, rr * 80.0)) * 0.65 + qn(vec2(angA * 2300.0, rr * 160.0)) * 0.35;
      // (up on the ice there are no gully tongues: a glacier is one broad white stream between its cleavers)
      float patchN = mix((fine - 0.5) * 0.05 + (d2 - 0.5) * 0.05, (gully - 0.5) * 0.12 * (1.0 - 0.8 * glacK) + (d2 - 0.5) * 0.03 - vCv * 0.025, onR);
      float snow = smoothstep(snowLine - 0.05, snowLine + 0.08, h - slope * mix(0.42, 0.22, glacK) + patchN + (d3 - 0.5) * 0.025 * nearK);
      // dark cleavers and rock bands breaking through the ice
      // (on the cone the rock bands run down the fall line too; round noise here left round islands of snow on the rock)
      float cragN = mix(qn(p * 0.0042 + 2.0) * qn(p * 0.0125 + 7.0), qn(vec2(angA * 260.0 + 2.0, rr * 30.0)) * qn(vec2(angA * 520.0 + 7.0, rr * 90.0)), onR);
      float crag = smoothstep(0.46, 0.66, cragN * 2.4 + slope * 0.95) * (1.0 - smoothstep(0.52, 0.86, h));
      // (on Rainier's own cone the noise bands were what striped the ice top to bottom like wax down a candle: there
      // the rock that breaks the glaciers is the mountain's real ridges, ridgeRock below, and the bands only fleck it)
      snow *= 1.0 - crag * 0.66 * mix(1.0, 0.12, onR * smoothstep(0.3, 0.42, h));
      snow *= 1.0 - cleaver * 0.85;
      // the real cleavers: wherever the mountain's own surface crests into a ridge (convex across, from the mesh) or
      // drops into a headwall, the ice cannot hold and dark rock stands out between the glaciers; the summit dome
      // and the gentle snowfields stay white
      float ridgeRock = smoothstep(0.2, 0.44, vCv + (d2 - 0.5) * 0.12 + (fine - 0.5) * 0.08 + smoothstep(0.3, 0.6, slope) * 0.3) * onR * smoothstep(0.95, 0.82, h);
      snow *= 1.0 - ridgeRock * 0.92 * mix(0.5, 1.0, nearK);
      // headwalls: past ~45 degrees neither snow nor glacier ice holds, so a cirque's back wall stands as a dark cliff
      // hundreds of metres high, streaked with ice only down its couloirs and hung with a few ice cliffs (Willis Wall)
      // (couloirs some tens of metres apart, laid by arc length: by angle, so near the summit, they were a metre apart
      // and the wall shimmered with hairlines)
      float couloir = smoothstep(0.55, 0.8, qn(vec2(arcM / 70.0, rr * 30.0)) * 0.7 + qn(vec2(arcM / 22.0, rr * 90.0)) * 0.3);
      // (only in the cirques' heads: the upper cone is that steep in places too, and bared all over it read as striped rock)
      float wallRock = smoothstep(0.26, 0.36, slope + (d2 - 0.5) * 0.08) * onR * (1.0 - 0.7 * couloir) * max(cirqueHead(rq, vec2(0.08, -1.0), 820.0, 560.0), cirqueHead(rq, vec2(-0.93, 0.37), 1100.0, 430.0));
      // and hanging glaciers: shelves of ice clinging to the wall in patches, ending in ice cliffs (Willis Wall is as
      // much ice as rock seen from the city; bared whole it read as a dark hole in the mountain)
      // (shelves lie along the contours, long across the wall and short down it, and their lower edges are ice cliffs cut
      // straight across: noise as round across as down left the wall in round rock and ice blotches, like camouflage)
      // (the bands warped and broken: laid on plain circles round the summit they draped across the wall in even
      // scallops, like curtains)
      vec2 hw = vec2(arcM / 520.0, rr * 170.0 + (qn(vec2(arcM / 180.0, rr * 60.0) + 3.0) - 0.5) * 2.2 + (qn(vec2(arcM / 60.0, rr * 200.0)) - 0.5) * 0.6);
      float hq = qn(hw) * 0.6 + qn(hw * vec2(4.3, 2.5) + 7.0) * 0.25 + qn(vec2(arcM / 40.0, rr * 600.0)) * 0.15;
      float hang = smoothstep(0.44, 0.54, hq) * smoothstep(0.25, 0.5, qn(vec2(arcM / 900.0, rr * 40.0) + 17.0));
      snow *= 1.0 - wallRock * 0.9 * (1.0 - hang);
      // up close, snow only holds on the gentler micro-facets
      snow *= mix(1.0, smoothstep(0.66, 0.34, slopeD + (d2 - 0.5) * 0.22), nearK * 0.85 * (1.0 - 0.6 * glacK));
      // a real snow edge is sharp: drifted snow ends in a crisp, ragged line against the rock rather than thinning out.
      // Close in, the soft cover is snapped to an edge broken up by the metre-scale noise (kept a pixel or two wide)
      float sEdgeW = clamp(length(fwidth(p)) * 0.02, 0.012, 0.25);
      float sJag = (d3 - 0.5) * 0.35 + (qn(p * 0.21 + 5.0) - 0.5) * 0.25;
      snow = mix(snow, smoothstep(0.5 - sEdgeW, 0.5 + sEdgeW, snow + sJag * (1.0 - snow) * snow * 4.0), nearK * 0.9);
      snow *= 1.0 - rimRock * 0.9;
      // the forest climbs the flanks to about a third of the summit height (Rainier's own tree line is near 1,800 m of
      // 4,400), thinning out in fingers up the gentler ridges and stopping short on steep ground
      float tree = smoothstep(0.31, 0.19, h + (dn - 0.5) * 0.12 + (d1 - 0.5) * 0.06 + slope * 0.10);
      // above it, the subalpine parkland: heather and meadow on the benches, broken by talus, up to the snow
      float park = smoothstep(0.40, 0.31, h + (dn - 0.5) * 0.10 + (d2 - 0.5) * 0.05) * smoothstep(0.55, 0.28, slope) * (1.0 - tree);
      // rock: andesite strata, rusty bands, talus
      vec3 rock = mix(vec3(0.10, 0.095, 0.105), vec3(0.17, 0.15, 0.14), fine);
      float strata = vnoise(vec2(vW.y * 0.05 + d1 * 3.0, 3.0));
      vec3 rockN = mix(vec3(0.12, 0.11, 0.105), vec3(0.23, 0.195, 0.165), d2);
      // (the rusty flows come and go along their strike: unbroken, every one ran right round the cone as a tan contour
      // band, and between the snowfields they read as brown smears)
      float strike = smoothstep(0.45, 0.7, qn(p * 0.004 + vec2(vW.y * 0.01, 23.0)));
      rockN = mix(rockN, vec3(0.30, 0.20, 0.14), smoothstep(0.58, 0.78, strata) * mix(0.55, 0.3 * strike, onR));
      rockN = mix(rockN, vec3(0.07, 0.07, 0.075), smoothstep(0.30, 0.18, strata) * 0.5);
      rockN *= 0.72 + 0.56 * d3;
      rock = mix(rock, rockN, nearK);
      // alpine rock up close: the lava flows stack into ledges. Each ledge is a crisp lip with a strip of snow lodged on
      // it and a shadowed overhang beneath, so a cliff reads as layered rock instead of a smeared dark mass (the lines
      // wander with the noise, break into runs, and fade out where several would share a pixel)
      // the flows dip gently and unevenly: a slow tilt, not a wiggle, and the spacing varies flow to flow
      float ly = vW.y * 0.075 + qn(p * 0.0025) * 6.0 + qn(p * 0.012 + 2.0) * 1.2;
      ly += 0.35 * sin(ly * 1.7 + 1.3);
      float lfw = fwidth(ly);
      // (only while a flow is tens of pixels tall: further off its lip and overhang are a pixel or two, and the face
      // looked pencilled over with a wire net and white scratches)
      float lAA = 1.0 - smoothstep(0.015, 0.045, lfw);
      float lf = fract(ly), lid = floor(ly);
      // each ledge runs only so far before the face breaks it, and is thicker where more snow found a hold
      // and only some flows end in a ledge at all: a face of evenly stacked lines reads as ruled paper
      float runs = smoothstep(0.58, 0.72, qn(vec2(p.x * 0.11 + p.y * 0.08, lid * 3.7) + 6.0)) * step(0.5, fract(sin(lid * 12.9898) * 43758.5453));
      float lw = 0.04 + 0.22 * qn(vec2(p.x * 0.17 - p.y * 0.13, lid * 1.3) + 1.0) * qn(p * 0.4 + lid);
      float lrag = (qn(p * 0.9 + lid * 5.0) - 0.5) * 0.08;
      float ledge = smoothstep(0.0, 0.02 + lfw, lf + lrag) * (1.0 - smoothstep(lw, lw + 0.03 + lfw, lf + lrag)) * lAA * runs;
      float under = smoothstep(0.72 - lfw, 0.98, lf) * lAA * runs;
      float rkK = nearK * smoothstep(0.15, 0.35, slope) * (1.0 - tree);
      rock *= 1.0 - 0.35 * under * rkK;
      rock *= 1.0 + 0.25 * ledge * rkK;
      float ledgeSnow = ledge * rkK * smoothstep(0.24, 0.40, h) * smoothstep(0.75, 0.45, slope);
      vec3 forest = mix(vec3(0.022, 0.05, 0.028), vec3(0.042, 0.08, 0.034), dn) * (0.8 + 0.4 * vnoise(p * 0.11));
      vec3 meadow = mix(vec3(0.06, 0.09, 0.035), vec3(0.11, 0.11, 0.05), d2);
      forest = mix(forest, meadow, nearK * smoothstep(0.45, 0.65, vnoise(p * 0.004 + 3.0)));
      // this shader's lighting runs darker than the standard-material ground, so the forest albedo is lifted to meet it
      // and the range foothills don't stand off the valley floor as a grey slab
      forest *= 1.4;
      // up the mountain's own flanks the stands are dense old fir and hemlock: darker and bluer than the valley's mix,
      // mottled by crowns and the shadows between them (still lifted at the foot, where it meets the valley floor)
      forest *= mix(vec3(1.0), vec3(0.62, 0.70, 0.78), smoothstep(0.04, 0.14, h)) * (0.82 + 0.36 * vnoise(p * 0.05 + 2.0));
      // a conifer canopy seen from afar is a mosaic of stands, not a felt: older dark stands, younger lighter regrowth,
      // the odd grey snag patch, and up close each crown is a lit cone with a black gap of shadow beside it
      float fpw = length(fwidth(p));
      float stand = qn(p * 0.0045 + 17.0) * 0.6 + qn(p * 0.017 + 3.0) * 0.4;
      forest *= mix(vec3(0.58, 0.64, 0.72), vec3(1.30, 1.26, 1.0), smoothstep(0.3, 0.75, stand));
      forest = mix(forest, vec3(0.075, 0.075, 0.068), smoothstep(0.80, 0.90, qn(p * 0.011 + 41.0)) * 0.45);
      vec2 cg = p * 0.11 + vec2(qn(p * 0.03), qn(p * 0.03 + 7.0)) * 1.5;
      vec2 cc = fract(cg) - 0.5;
      float crown = 1.0 - smoothstep(0.12, 0.42, length(cc + (vec2(fract(sin(dot(floor(cg), vec2(12.99, 78.23))) * 437.5), fract(sin(dot(floor(cg), vec2(39.3, 11.1))) * 917.3)) - 0.5) * 0.35));
      float cK = 1.0 - smoothstep(2.0, 6.0, fpw);
      // where the wild forest stands as real trees (wildwood.js streams them round the camera) the painted crowns would
      // be a second canopy drawn on the ground between the trunks, a polka-dot hillside: there the floor shows instead,
      // the dark of the understory in the trees' shade
      float wildK = (1.0 - smoothstep(uWildR * 0.78, uWildR * 0.92, length(vW.xz - cameraPosition.xz))) * step(1.0, uWildR) * onR;
      forest *= mix(1.0, 0.45 + 0.85 * crown, cK * (1.0 - wildK));
      forest *= mix(1.0, 0.72 + 0.2 * vnoise(p * 0.3 + 5.0), wildK);
      vec3 alpine = mix(vec3(0.075, 0.095, 0.04), vec3(0.13, 0.115, 0.06), smoothstep(0.35, 0.7, vnoise(p * 0.006 + 11.0))) * (0.8 + 0.4 * d2) * 1.1;
      alpine = mix(alpine, rock * 1.1, smoothstep(0.55, 0.8, vnoise(p * 0.02 + 4.0)) * 0.6);      // talus fans across it
      // subalpine parkland is meadow dotted with tree islands: clumps of fir and hemlock that thin out uphill
      float isl = qn(p * 0.028 + 23.0) * 0.65 + qn(p * 0.09 + 5.0) * 0.35;
      float islK = smoothstep(0.62 - 0.25 * (1.0 - smoothstep(0.31, 0.40, h)), 0.70, isl) * smoothstep(0.6, 0.3, slope);
      alpine = mix(alpine, forest * 0.8, islK * 0.85);
      vec3 alb = mix(mix(rock, alpine, park), forest, tree);
      // glaciers: blue ice, wind-carved sastrugi, crevasse fields where the slope breaks
      // bare blue ice shows in streaks along the glacier, not in round blotches
      float blueIce = mix(smoothstep(0.55, 0.8, vnoise(p * 0.004 + 9.0)), smoothstep(0.6, 0.85, qn(vec2(rr * 14.0, ang * 60.0))) * (1.0 - cleaver), onR);
      vec3 snowC = mix(vec3(0.80, 0.84, 0.90), vec3(0.58, 0.70, 0.86), blueIce * mix(0.5, 0.3, onR));
      float sast = sin(dot(p, vec2(0.80, 0.60)) * 0.55 + d2 * 9.0) * 0.5 + 0.5;
      snowC *= 0.93 + 0.07 * mix(1.0, sast, nearK);
      vec2 fl = normalize(n.xz + vec2(1e-3));
      float flow = vnoise(vec2(dot(p, fl) * 0.022, dot(p, vec2(-fl.y, fl.x)) * 0.0035) + 5.0);
      float flw = fwidth(flow);
      float crev = smoothstep(0.06 + flw, 0.0, abs(flow - 0.5)) * (0.06 / (0.06 + flw)) * smoothstep(0.10, 0.24, slope) * (1.0 - smoothstep(0.46, 0.62, slope)) * smoothstep(6000.0, 900.0, cd) * mix(1.0, smoothstep(0.06, 0.12, rr), onR);
      // (the flow-aligned set follows the mesh's facet normals, so up close it zigzagged into hairline netting: only a
      // faint trace of it is kept off Rainier's own glaciers, where the transverse fields below take over)
      snowC = mix(snowC, vec3(0.08, 0.26, 0.42), crev * 0.85 * (1.0 - onR));
      snowC = mix(snowC, vec3(0.10, 0.28, 0.44), crevR * 0.8);
      // the big transverse crevasse fields seen from the valleys: where a glacier steepens over a bulge it splits into
      // ranks of wide crevasses tens of metres apart, curving round the mountain and breaking off in runs. Drawn while
      // a line spans a pixel; past that their shadowed blue survives as a tone, so the fields still read from far off
      float zone = smoothstep(0.42, 0.62, qn(vec2(ang * 22.0, rr * 3.5) + 13.0)) * smoothstep(0.12, 0.2, slope) * (1.0 - smoothstep(0.5, 0.65, slope));
      zone *= onR * smoothstep(0.08, 0.16, rr) * smoothstep(0.8, 0.6, rr) * (1.0 - cleaver) * (1.0 - moraine);
      float cq2 = rr * 115.0 + qn(vec2(ang * 30.0, rr * 6.0)) * 1.2 + qn(vec2(ang * 300.0, rr * 40.0)) * 0.12 + (d2 - 0.5) * 0.08, cw2 = fwidth(cq2);   // gently curving arcs: the old wobble drew them as squiggles
      // each crevasse a lens-shaped slot 150-300 m long, en echelon with the next: open at the middle, closing at the ends
      vec3 sg2 = crevSeg(cq2, arcM / (150.0 + 150.0 * hash21(vec2(floor(cq2), 4.0))));
      float runs2 = sg2.x;
      float line2 = smoothstep(0.07 * sg2.y + cw2, 0.0, abs(fract(cq2) - 0.5 - sg2.z)) * (0.07 / (0.07 + cw2)) * (1.0 - smoothstep(0.35, 0.7, cw2)) * runs2;
      float tone2 = 0.11 * smoothstep(0.25, 0.7, cw2);
      float crevF = zone * max(line2, tone2) * smoothstep(14000.0, 1500.0, cd);
      snowC = mix(snowC, vec3(0.12, 0.27, 0.42), crevF * 0.85);
      // and the lip on the downhill side of each catches the sun: a thin bright rim
      snowC *= 1.0 + 0.12 * zone * smoothstep(0.07 * sg2.y + cw2, 0.0, abs(fract(cq2 + 0.12) - 0.5 - sg2.z)) * (1.0 - smoothstep(0.2, 0.5, cw2)) * runs2;
      snowC = mix(snowC, vec3(0.22, 0.20, 0.19), moraine * 0.55);                         // medial moraine: a grey stripe down the ice
      snowC *= 1.0 - 0.10 * icefall * onR;                                                // broken, shadowed ice in the icefalls
      snowC *= mix(vec3(1.0), vec3(0.76, 0.84, 1.0), leeSh);
      snowC *= mix(vec3(1.0), vec3(0.80, 0.87, 1.0), clamp(cavSh * 0.9, 0.0, 1.0));
      snowC *= 1.0 + grainSh * 0.10;                       // blue-grey hollow in each ridge's lee
      snow = max(snow, ledgeSnow * 0.55);
      // no snow lies in the forest, and what tongues of ice reach down below the snowline are grey with rock debris,
      // not clean white ribbons laid across the green
      snow *= 1.0 - tree * 0.9;
      snowC = mix(snowC, vec3(0.40, 0.38, 0.36) * (0.8 + 0.4 * d2), smoothstep(snowLine + 0.13, snowLine - 0.02, h) * 0.6 * onR);
      // near the snowline the tongues break up along their length into separate drifts, not unbroken ribbons
      float brk = qn(vec2(angA * 300.0 + 11.0, rr * 70.0)) * 0.7 + qn(vec2(angA * 900.0, rr * 160.0)) * 0.3;
      snow *= mix(1.0, smoothstep(0.32, 0.56, brk), smoothstep(snowLine + 0.16, snowLine + 0.03, h) * onR);
      alb = mix(alb, snowC, snow);
      // bare rock up close: blocky, fractured andesite, not a smooth brown strip. Facets a few metres to tens of metres
      // across tilt the light (so each buttress has a sunlit and a shadowed side), and dark joints split it into blocks
      {
        float rockK = (1.0 - snow) * nearK * onR * (1.0 - tree);
        if (rockK > 0.01) {
          vec2 rg = qg(p * 0.045 + 21.0, 0.25) * 0.55 + qg(p * 0.16 + 4.0, 0.25) * 0.30 * nearK;
          nn = normalize(nn - vec3(rg.x, 0.0, rg.y) * rockK);
          // joints: the edges of a Voronoi tiling (blocks ~10 m across, squashed so the cracks run more down the
          // face than across it) are straight, polygonal fractures, where value-noise isolines drew squiggles
          vec2 jp = vec2(p.x * 0.09 + p.y * 0.03, vW.y * 0.12 + p.y * 0.02);
          vec2 jc = floor(jp), jf = fract(jp), bid = jc; float f1 = 9.0, f2 = 9.0;
          for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
            vec2 o = vec2(float(i), float(j)); vec2 dd = o + hash22(jc + o) * 0.85 + 0.075 - jf; float dq = dot(dd, dd);
            if (dq < f1) { f2 = f1; f1 = dq; bid = jc + o; } else if (dq < f2) f2 = dq;
          }
          float edge = sqrt(f2) - sqrt(f1), ew = fwidth(edge) + 1e-4;
          // only some of the edges are open cracks (drawn whole, every one reads as a tortoise shell); each block
          // weathered to its own shade does the rest
          // (only once a crack is a few pixels wide: thinner, a face seen from a few hundred metres looked netted in ink)
          float joint = smoothstep(0.06 + ew, 0.0, edge) * (1.0 - smoothstep(0.012, 0.04, ew)) * smoothstep(0.5, 0.68, qn(p * 0.09 + 41.0)) * 0.7;
          alb *= mix(1.0, 0.8 + 0.4 * hash21(bid + 7.0), rockK);
          alb *= 1.0 - 0.45 * joint * rockK;
          // lichen-pale and iron-stained blocks among the dark
          alb *= mix(vec3(1.0), mix(vec3(1.25, 1.18, 1.08), vec3(1.15, 0.92, 0.75), step(0.5, qn(p * 0.05 + 8.0))), smoothstep(0.55, 0.75, qn(p * 0.09 + 2.0)) * rockK);
        }
      }
      // the cliff walls: every colour pattern above is laid on the ground plane, so on a wall it ran straight down as
      // streaks. A wall is coloured in its own plane instead: the stack of lava flows it cuts, layers a few metres
      // thick (some rust-red, some ash-pale) with a bedding line under some, wavering along the face
      {
        float wallK = (1.0 - smoothstep(0.42, 0.75, n.y)) * (1.0 - snow) * (1.0 - tree) * (1.0 - park) * onR;
        if (wallK > 0.01) {
          // (laid on the two vertical world planes and blended by the facing, as the detail texture is: a coordinate
          // taken along the wall's own facing jumped from triangle to triangle and zig-zagged)
          vec2 wq = n.xz * n.xz; wq /= wq.x + wq.y + 1e-5;
          vec4 wA = wallStrata(vW.z, vW.y), wB = wallStrata(vW.x + 517.0, vW.y);
          vec4 wS = wA * wq.x + wB * wq.y;
          vec3 lay = mix(mix(vec3(1.0), vec3(1.28, 0.98, 0.78), wS.z), vec3(1.25, 1.2, 1.12), wS.w);
          float tone = wS.x, bedL = wS.y, jnt = 0.0;
          float lum = dot(alb, vec3(0.299, 0.587, 0.114));
          vec3 wal = lum * vec3(1.1, 1.0, 0.9) * lay * tone * (1.0 - 0.3 * bedL);
          alb = mix(alb, wal, wallK);
        }
      }
      // underfoot: the finest noise here is a couple of metres across, so within a few dozen metres the ground was a
      // smear. The shared micro-detail texture (grain and crushed stone) is projected on the three world axes and
      // brought in up close, in both the albedo and the bump, at two scales
      {
        float mK = 1.0 - smoothstep(25.0, 90.0, length(cameraPosition - vW));
        if (mK > 0.01) {
          vec3 wN = n * n; wN /= (wN.x + wN.y + wN.z);
          vec4 t1 = texture2D(tDetail, vW.zy / 1.7) * wN.x + texture2D(tDetail, vW.xz / 1.7) * wN.y + texture2D(tDetail, vW.xy / 1.7) * wN.z;
          vec4 t2 = texture2D(tDetail, vW.zy / 0.45 + 0.3) * wN.x + texture2D(tDetail, vW.xz / 0.45 + 0.3) * wN.y + texture2D(tDetail, vW.xy / 0.45 + 0.3) * wN.z;
          // patches: gravel spills and finer, darker soil between them (a uniform grain read as sandpaper)
          float mid = vnoise(vW.xz * 1.3 + 4.0) * 0.6 + vnoise(vW.xz * 4.1 + 9.0) * 0.4;
          float gk = smoothstep(0.42, 0.62, mid);
          float mg = (t1.a - 0.5) * mix(0.6, 1.0, gk) + (t2.r - 0.5) * mix(0.25, 1.0, gk);
          // and pebbles: one in most quarter-metre cells of a gravel patch, each its own size and shade, a domed bump
          vec2 pq = vW.xz * 4.0, pc = floor(pq), pf = fract(pq) - 0.5 - (hash22(pc + 17.0) - 0.5) * 0.45;
          float prr = 0.16 + 0.22 * hash21(pc + 3.0), pd = length(pf) / prr;
          // (only on bare ground: not through the meadow or under the trees)
          float bare = (1.0 - park) * (1.0 - tree) * (1.0 - snow);
          float peb = (1.0 - smoothstep(0.75, 1.0, pd)) * step(0.62, hash21(pc + 7.0)) * gk * smoothstep(0.5, 0.75, n.y) * bare;
          alb *= mix(1.0, (0.72 + 0.4 * hash21(pc + 11.0)) * (1.0 - 0.3 * smoothstep(0.6, 1.0, pd)), peb * mK);
          alb *= mix(1.0, mix(0.82, 1.06, gk), mK * (1.0 - snow));
          alb *= 1.0 + mg * 0.9 * mK * (1.0 - 0.7 * snow);
          // (the grain in the bump only while a pixel is finer than it: a few-centimetre relief on a millimetre texture,
          // once the pixel was coarser than the grain, turned every pixel's normal its own way, a gold-and-black speckle)
          vec3 dpx = dFdx(vW), dpy = dFdy(vW);
          float fwm = max(length(dpx), length(dpy));
          mg *= 0.35 * (1.0 - smoothstep(0.0006, 0.002, fwm));
          float dm = max(0.0, 1.0 - pd * pd);
          mg += step(0.62, hash21(pc + 7.0)) * gk * bare * smoothstep(0.5, 0.75, n.y) * dm * dm * 0.45;   // the pebble's dome, in the bump only (flat at its rim: a dome steep at the edge drew each pebble as a ring)
          float hx = dFdx(mg), hy = dFdy(mg);
          vec3 r1 = cross(dpy, nn), r2 = cross(nn, dpx); float det = dot(dpx, r1);
          nn = normalize(mix(nn, normalize(abs(det) * nn - 0.07 * sign(det) * (hx * r1 + hy * r2)), mK));
        }
      }
      float ndl = max(dot(nn, uLightDir), 0.0);
      float wrap = max(dot(nn, uLightDir) * 0.5 + 0.5, 0.0);
      // snow in shade is lit by the blue sky alone, and a little less of it than rock gets: that is what gives a
      // snowfield its modelling, the sunlit faces white and every hollow and lee a cool blue-grey
      vec3 ambS = uAmb * mix(vec3(0.55 + 0.45 * nn.y), vec3(0.88, 0.97, 1.14) * (0.42 + 0.48 * nn.y), snow);
      vec3 col = alb * (uLightCol * (ndl * 0.85 + wrap * wrap * 0.10 * snow) / 3.14159 * 2.6 + ambS);
      // forward-scattering sheen: low over a snowfield the surface turns glossy toward the sun, and every ripple and
      // drift shows in it as a change of brightness (the reason real snow never looks flat at a grazing angle)
      float nv = max(dot(nn, vdir), 0.0);
      float sheen = pow(max(dot(reflect(-uLightDir, nn), vdir), 0.0), 6.0) * (0.06 + 0.94 * pow(1.0 - nv, 4.0));
      col += uLightCol * sheen * snow * 0.32 * (1.0 - uNight);
      // sun glitter on fresh snow
      float glint = step(0.992, hash21(floor(p * 7.0))) * smoothstep(0.16, 0.06, length(fract(p * 7.0) - 0.5)) * pow(max(dot(reflect(-uLightDir, nn), vdir), 0.0), 10.0);   // a pin-point crystal, not a tile
      col += uLightCol * glint * snow * closeK * 0.5;
      // alpenglow: for a while after the sun has left the city the summit is still in its last, reddened light, and
      // then lit by the afterglow of the sky behind it. The upper snowfields turn rose-pink, strongest on the faces
      // toward the sunset, while everything below the glaciers has already gone to blue dusk
      {
        // (keyed to the true sun, which keeps setting after the night factor has saturated: from about two degrees
        // above the horizon to nine below)
        float sEl = degrees(asin(clamp(uSunDir.y, -1.0, 1.0)));
        float dusk = smoothstep(2.5, -1.0, sEl) * smoothstep(-9.0, -5.0, sEl);
        vec2 sxz = normalize(uSunDir.xz + 1e-4);
        float face = 0.35 + 0.65 * clamp(dot(nn.xz, sxz) * 1.6 + 0.3, 0.0, 1.0);
        float hk = smoothstep(0.35, 0.8, h);
        vec3 glowA = alb * vec3(1.0, 0.38, 0.40) * dusk * hk * face * snow;
        col += glowA * 0.6;
        col = applyFogK(col, vW, uHazeK);
        // seen from the city through sixty kilometres of evening air the summit still reads pink: the haze in front
        // of it is lit by the same afterglow, so let some of the glow through the fog
        col += glowA * 0.35;
      }
      gl_FragColor = vec4(col, 1.0);
    }`,
});

function buildRainier() {
  // warped grid: cells shrink toward the summit, so the part you fly around and land on is dense
  const N = 520, R = RAINIER.r;
  const pos = new Float32Array(N * N * 3), aH = new Float32Array(N * N);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const u = i / (N - 1) * 2 - 1, v = j / (N - 1) * 2 - 1, s = Math.max(Math.abs(u), Math.abs(v)), k = Math.pow(s, 0.72);
    const x = u * k * R, z = v * k * R, kk = j * N + i, h = rainierHeight(x, z);
    pos[kk * 3] = x; pos[kk * 3 + 1] = rainierSurface(x, z); pos[kk * 3 + 2] = z; aH[kk] = h / RAINIER.h;
  }
  const idx = new Uint32Array((N - 1) * (N - 1) * 6);
  let k = 0;
  for (let j = 0; j < N - 1; j++) for (let i = 0; i < N - 1; i++) {
    const a = j * N + i, b = a + 1, c = a + N, d = c + 1;
    idx[k++] = a; idx[k++] = c; idx[k++] = b; idx[k++] = b; idx[k++] = c; idx[k++] = d;
  }
  // convexity across the surface (height above the mean of its neighbours, per metre of cell), at two scales: positive
  // on ridge crests, where the shader bares rock between the glaciers
  const aCv = new Float32Array(N * N);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const kk = j * N + i; let c = 0;
    for (const st of [1, 3]) {
      const nb = [j * N + Math.max(0, i - st), j * N + Math.min(N - 1, i + st), Math.max(0, j - st) * N + i, Math.min(N - 1, j + st) * N + i];
      let avg = 0, sp = 0; for (const q of nb) { avg += pos[q * 3 + 1]; sp += Math.hypot(pos[q * 3] - pos[kk * 3], pos[q * 3 + 2] - pos[kk * 3 + 2]); }
      c += (pos[kk * 3 + 1] - avg / 4) / Math.max(sp / 4, 1e-3) * 0.5;
    }
    aCv[kk] = c;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aH', new THREE.BufferAttribute(aH, 1));
  g.setAttribute('aCv', new THREE.BufferAttribute(aCv, 1));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.computeVertexNormals();
  // The ridged terrain is finer than the mesh, so raw vertex normals flicker from triangle to triangle and the
  // mountain reads as facets. Two passes of neighbour averaging leave the big forms and drop that noise;
  // the shader puts the fine relief back per pixel.
  {
    const na = g.attributes.normal.array, tmp = new Float32Array(na.length);
    for (let pass = 0; pass < 2; pass++) {
      for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
        let x = 0, y = 0, z = 0;
        for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) { const q = (Math.min(N - 1, Math.max(0, j + dj)) * N + Math.min(N - 1, Math.max(0, i + di))) * 3, w = di === 0 && dj === 0 ? 2 : 1; x += na[q] * w; y += na[q + 1] * w; z += na[q + 2] * w; }
        const l = Math.hypot(x, y, z) || 1, o = (j * N + i) * 3; tmp[o] = x / l; tmp[o + 1] = y / l; tmp[o + 2] = z / l;
      }
      na.set(tmp);
    }
  }
  BASE = { N, nrm: g.attributes.normal.array, aCv };
  const mat = mountainMat(); mat.uniforms.uPatch = PATCH;
  const m = new THREE.Mesh(g, mat);
  m.position.set(RAINIER.x, 0, RAINIER.z);
  m.frustumCulled = false;
  return m;
}

// The cliff patch: a 600 m square of 3 m cells round the camera on Rainier's flanks, on the mountain mesh's own
// surface (rainierMesh) carved by cliffs.js, shaded by the same material with the mesh's smoothed normals and
// convexity carried over (so its edge doesn't show) and the carving's own slope added. It fades back to the mesh
// over its outer 60 m, and the mesh is cut away under it.
function buildCliffPatch() {
  const G = 200, S = 600, CS = S / G, NV = (G + 1) * (G + 1), R = RAINIER.r;
  const pos = new Float32Array(NV * 3), nrm = new Float32Array(NV * 3), aH = new Float32Array(NV), aCv = new Float32Array(NV);
  const Y = new Float32Array(NV), D = new Float32Array(NV);
  const idx = new Uint32Array(G * G * 6); let k = 0;
  for (let j = 0; j < G; j++) for (let i = 0; i < G; i++) { const a = j * (G + 1) + i, b = a + 1, c = a + G + 1, d = c + 1; idx[k++] = a; idx[k++] = c; idx[k++] = b; idx[k++] = b; idx[k++] = c; idx[k++] = d; }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  g.setAttribute('aH', new THREE.BufferAttribute(aH, 1)); g.setAttribute('aCv', new THREE.BufferAttribute(aCv, 1));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  const mesh = new THREE.Mesh(g, mountainMat()); mesh.frustumCulled = false; mesh.visible = false;
  // the mesh's normal and convexity at a point, bilinear on its warped grid (as rainierMesh finds the cell)
  const base = (x, z, out) => {
    const N = BASE.N, px = (x - RAINIER.x) / R, pz = (z - RAINIER.z) / R, m = Math.max(Math.abs(px), Math.abs(pz));
    const kk = Math.pow(Math.pow(m, 1 / 1.72), 0.72) || 1e-6;
    const fi = (px / kk + 1) / 2 * (N - 1), fj = (pz / kk + 1) / 2 * (N - 1);
    const i = Math.max(0, Math.min(N - 2, Math.floor(fi))), j = Math.max(0, Math.min(N - 2, Math.floor(fj))), fx = fi - i, fz = fj - j;
    const w = [(1 - fx) * (1 - fz), fx * (1 - fz), (1 - fx) * fz, fx * fz], q = [j * N + i, j * N + i + 1, (j + 1) * N + i, (j + 1) * N + i + 1];
    out[0] = out[1] = out[2] = out[3] = 0;
    for (let t = 0; t < 4; t++) { out[0] += BASE.nrm[q[t] * 3] * w[t]; out[1] += BASE.nrm[q[t] * 3 + 1] * w[t]; out[2] += BASE.nrm[q[t] * 3 + 2] * w[t]; out[3] += BASE.aCv[q[t]] * w[t]; }
  };
  const bo = [0, 0, 0, 0];
  let cx = 1e9, cz = 1e9, job = null;
  // built a slice at a time (the whole patch is ~25 ms of work, a hitch every 90 m when it was done at once) into
  // its own arrays, which are copied in only once it is complete: the old patch stays up meanwhile
  const P2 = new Float32Array(NV * 3), N2 = new Float32Array(NV * 3), H2 = new Float32Array(NV), C2 = new Float32Array(NV);
  function* rebuild(x0, z0) {
    for (let j = 0; j <= G; j++) {
      for (let i = 0; i <= G; i++) {
        const v = j * (G + 1) + i, rm = rainierMesh(x0 - S / 2 + i * CS, z0 - S / 2 + j * CS);
        if (!rm) return false;
        Y[v] = rm[0]; H2[v] = rm[1];
      }
      if (j % 50 === 49) yield;
    }
    for (let j = 0; j <= G; j++) {
      for (let i = 0; i <= G; i++) {
        const v = j * (G + 1) + i, x = x0 - S / 2 + i * CS, z = z0 - S / 2 + j * CS;
        const i0 = Math.max(0, i - 1), i1 = Math.min(G, i + 1), j0 = Math.max(0, j - 1), j1 = Math.min(G, j + 1);
        const gx = (Y[j * (G + 1) + i1] - Y[j * (G + 1) + i0]) / ((i1 - i0) * CS), gz = (Y[j1 * (G + 1) + i] - Y[j0 * (G + 1) + i]) / ((j1 - j0) * CS);
        const edge = smoothstep(S / 2, S / 2 - 60, Math.max(Math.abs(x - x0), Math.abs(z - z0)));
        D[v] = edge > 0 ? cliffDisp(x, z, Y[v], Math.hypot(gx, gz), H2[v]) * edge : 0;
      }
      if (j % 50 === 49) yield;
    }
    for (let j = 0; j <= G; j++) {
      for (let i = 0; i <= G; i++) {
        const v = j * (G + 1) + i, x = x0 - S / 2 + i * CS, z = z0 - S / 2 + j * CS;
        P2[v * 3] = x - x0; P2[v * 3 + 1] = Y[v] + D[v]; P2[v * 3 + 2] = z - z0;
        const i0 = Math.max(0, i - 1), i1 = Math.min(G, i + 1), j0 = Math.max(0, j - 1), j1 = Math.min(G, j + 1);
        const dx = (D[j * (G + 1) + i1] - D[j * (G + 1) + i0]) / ((i1 - i0) * CS), dz = (D[j1 * (G + 1) + i] - D[j0 * (G + 1) + i]) / ((j1 - j0) * CS);
        base(x, z, bo);
        const ny = Math.max(bo[1], 0.05), nx = bo[0] / ny - dx, nz = bo[2] / ny - dz, l = Math.hypot(nx, 1, nz);
        N2[v * 3] = nx / l; N2[v * 3 + 1] = 1 / l; N2[v * 3 + 2] = nz / l;
        C2[v] = bo[3];
      }
      if (j % 50 === 49) yield;
    }
    pos.set(P2); nrm.set(N2); aH.set(H2); aCv.set(C2);
    for (const a of ['position', 'normal', 'aH', 'aCv']) g.attributes[a].needsUpdate = true;
    mesh.position.set(x0, 0, z0);
    cx = x0; cz = z0;
    return true;
  }
  const off = () => { mesh.visible = false; PATCH.value.w = 0; job = null; };
  mesh.userData.update = (cam) => {
    const rm = BASE && rainierMesh(cam.x, cam.z);
    if (!rm || rm[1] < 0.15 || cam.y - rm[0] > 600) { off(); return; }
    const far = Math.max(Math.abs(cam.x - cx), Math.abs(cam.z - cz));
    if (!job && (!mesh.visible || far > 90)) job = rebuild(Math.round(cam.x / 30) * 30, Math.round(cam.z / 30) * 30);
    // a jump (a teleport, the first frame) can't wait on the old patch: it is finished at once
    if (job) {
      let r;
      do r = job.next(); while (!r.done && (!mesh.visible || far > 240));
      if (r.done) { job = null; if (r.value) { mesh.visible = true; PATCH.value.set(cx, cz, S / 2 - 1.5, 1); } else off(); }
    }
  };
  return mesh;
}

// the cap cloud Rainier makes for itself
function buildLenticular(summitY) {
  const mat = new THREE.ShaderMaterial({
    uniforms: U, transparent: true, depthWrite: false,
    vertexShader: `varying vec3 vN; varying vec3 vW; varying vec3 vP; void main(){ vP = position; vN = normalize(mat3(modelMatrix) * normal); vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: `varying vec3 vN; varying vec3 vW; varying vec3 vP;\n${ATM_GLSL}
      void main(){ vec3 v = normalize(cameraPosition - vW); vec3 n = normalize(vN);
        // a soft lens: densest in the middle, feathered to nothing at the rim and when seen edge-on
        float rr = length(vP.xz);
        float body = 1.0 - smoothstep(0.15, 0.92, rr);
        float wisps = 0.55 + 0.45 * fbm3(vP.xz * 2.4 + uTime * 0.01);
        float a = body * body * pow(abs(dot(n, v)), 0.8) * wisps * 0.62 * (1.0 - uRain);
        float lit = max(dot(n, uLightDir), 0.0) * 0.6 + 0.4;
        vec3 col = uLightCol * 0.26 * lit + uZenith * 0.5 + uHorizon * 0.55;
        col = applyFogK(col, vW, 0.6);
        gl_FragColor = vec4(col, a); }`,
  });
  const g = new THREE.Group(), sph = new THREE.SphereGeometry(1, 40, 20);
  for (const [r, t, y, ox] of [[2500, 150, 430, 200], [1650, 100, 690, 420], [900, 60, 880, 560]]) { const m = new THREE.Mesh(sph, mat); m.scale.set(r, t, r * 0.82); m.position.set(RAINIER.x + ox, summitY + y, RAINIER.z); m.renderOrder = 3; g.add(m); }
  return g;
}

// A jagged range drawn as a displaced band of terrain along an arc around the city.
function buildRange({ cx, cz, radius, a0, a1, height, depth, seed, snow }) {
  const NA = 900, ND = 44;
  const pos = [], aH = [], idx = [];
  for (let i = 0; i <= NA; i++) {
    const t = i / NA, a = a0 + (a1 - a0) * t;
    const ends = smoothstep(0, 0.07, t) * (1 - smoothstep(0.93, 1, t));
    const crest = (0.35 + 0.65 * ridged(t * 9 + seed, seed * 1.7, 5)) * (0.55 + 0.6 * fbm(t * 2.2 + seed * 3, 1.5, 3)) * ends;
    for (let j = 0; j <= ND; j++) {
      const s = j / ND;
      const r = radius + (s - 0.45) * depth;
      const x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r;
      // the crest wanders, so the band does not read as a regular ridge line
      const sc = 0.45 + 0.12 * (fbm(t * 6 + seed * 5, 0.3, 3) - 0.5);
      const off = Math.abs(s - sc) / Math.max(sc, 1 - sc);
      // peaked cross-section: steep near the crest, long shoulders out to the foothills
      const prof = Math.pow(1 - off, 1.7) * (0.7 + 0.3 * (1 - off));
      // spurs and valleys running down from the crest, which break up the flat shoulders
      const spur = ridged(t * 70 + seed, off * 1.6 + seed, 3);
      const rough = (0.72 + 0.5 * ridged(x * 0.0005 + seed, z * 0.0005, 4)) * lerp(1, 0.45 + 0.75 * spur, Math.min(1, off * 1.6));
      const h = height * crest * prof * rough;
      pos.push(x, h - 20, z); aH.push((h / height) * snow);
    }
  }
  for (let i = 0; i < NA; i++) for (let j = 0; j < ND; j++) {
    const a = i * (ND + 1) + j, b = a + 1, c = a + ND + 1, d = c + 1;
    idx.push(a, c, b, b, c, d);          // wound so the normals face up: the ranges were being lit from below
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aH', new THREE.Float32BufferAttribute(aH, 1));
  g.setIndex(idx);
  g.computeVertexNormals();
  const mat = mountainMat();
  mat.side = THREE.DoubleSide;
  const m = new THREE.Mesh(g, mat);
  m.frustumCulled = false;
  return m;
}

export function createMountains() {
  const grp = new THREE.Group();
  grp.add(buildRainier());
  const cliffPatch = buildCliffPatch(); grp.add(cliffPatch); grp.userData.cliffPatch = cliffPatch;
  // summit: find the true high point, plant a cairn and a flag there
  let best = [0, 0, 0];
  for (let x = -400; x <= 400; x += 20) for (let z = -400; z <= 400; z += 20) { const h = rainierHeight(x, z); if (h > best[2]) best = [x, z, h]; }
  const sx = RAINIER.x + best[0], sz = RAINIER.z + best[1], sy = best[2] - 30;
  const mb = new MB({ color: 3 });
  mb.set('color', 0.16, 0.15, 0.15); const R = rng(6);
  for (let i = 0; i < 14; i++) mb.box(sx + (R() - 0.5) * 1.6, sy + 0.2 + i * 0.11, sz + (R() - 0.5) * 1.6, 0.9 - i * 0.05, 0.3, 0.8 - i * 0.04);
  mb.set('color', 0.7, 0.7, 0.72); mb.tube([sx, sy + 1.4, sz], [sx, sy + 5.2, sz], 0.035, 6);
  mb.set('color', 0.02, 0.30, 0.22); mb.quadN([sx, sy + 5.1, sz], [sx + 1.5, sy + 4.95, sz + 0.2], [sx + 1.5, sy + 4.2, sz + 0.2], [sx, sy + 4.3, sz], null);
  const cairn = new THREE.Mesh(mb.build(), patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, side: THREE.DoubleSide })));
  grp.add(cairn, buildLenticular(sy));
  // subalpine firs up to the tree line
  const list = [], Rt = rng(77);
  for (let i = 0; i < 26000 && list.length < 3400; i++) {
    const a = Rt() * 6.283, r = lerp(0.36, 0.82, Math.sqrt(Rt())) * RAINIER.r, x = Math.cos(a) * r, z = Math.sin(a) * r, h = rainierHeight(x, z) / RAINIER.h;
    if (h < 0.03 || h > 0.27 || fbm(x * 0.0016, z * 0.0016, 3) < 0.46) continue;
    list.push({ x: RAINIER.x + x, y: groundHeight(RAINIER.x + x, RAINIER.z + z) - 0.5, z: RAINIER.z + z, s: lerp(1.6, 3.4, Rt()) * (1 - h * 1.8) });
  }
  grp.add(firInstances(list));
  const P = Math.PI;
  grp.add(buildRange({ cx: 400, cz: 400, radius: 17500, a0: P * 0.62, a1: P * 1.42, height: 1900, depth: 7000, seed: 3.1, snow: 0.78 }));
  grp.add(buildRange({ cx: 400, cz: 400, radius: 18500, a0: -P * 0.47, a1: P * 0.40, height: 1500, depth: 8000, seed: 8.4, snow: 0.62 }));
  // and the Cascades behind Rainier, closing the gap the two ranges left due south: from the air, flying toward the
  // mountain showed open sea on the horizon past its flanks. Kept low and far (26 km), so from the city they only
  // show as a darker ridge behind its lower slopes and never compete with its silhouette
  grp.add(buildRange({ cx: 400, cz: 400, radius: 27000, a0: P * 0.30, a1: P * 0.72, height: 1400, depth: 9000, seed: 5.7, snow: 0.55 }));
  // past them, the far Cascade crest fading into haze, broad enough that from high up the horizon is land, not sea
  grp.add(buildRange({ cx: 400, cz: 400, radius: 46000, a0: P * 0.18, a1: P * 0.86, height: 1800, depth: 24000, seed: 2.3, snow: 0.6 }));
  // (the near foothills are the ground terrain's own rolling country now; separate meshes there poked through it as dark blobs)
  return { group: grp, summit: [sx, sy, sz] };
}
