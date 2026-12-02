// HDR post chain: MSAA scene -> bloom -> light shafts, lens, filmic tone map, grade, grain.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';

const FinalShader = {
  uniforms: {
    tDiffuse: { value: null }, uExposure: { value: 1 }, uTime: { value: 0 },
    uSunScreen: { value: new THREE.Vector2(0.5, 0.5) }, uShafts: { value: 0 }, uShaftCol: { value: new THREE.Color(1, 0.8, 0.6) },
    uAspect: { value: 1.6 }, uRain: { value: 0 }, uSpeed: { value: 0 }, uFade: { value: 1 }, uGrain: { value: 1 },
    uTexel: { value: new THREE.Vector2(1 / 1920, 1 / 1080) }, uSharp: { value: 0.6 },
  },
  vertexShader: /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
  fragmentShader: /* glsl */ `
    precision highp float;
    uniform sampler2D tDiffuse; uniform float uExposure, uTime, uShafts, uAspect, uRain, uSpeed, uFade, uGrain;
    uniform vec2 uSunScreen, uTexel; uniform vec3 uShaftCol; uniform float uSharp;
    vec3 tm(vec3 c){ return c / (1.0 + max(max(c.r, c.g), c.b)); }
    varying vec2 vUv;
    float h21(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
    vec3 RRTAndODTFit(vec3 v){ vec3 a = v * (v + 0.0245786) - 0.000090537; vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081; return a / b; }
    vec3 aces(vec3 c){
      const mat3 inM = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777);
      const mat3 outM = mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602);
      c = inM * c; c = RRTAndODTFit(c); c = outM * c; return clamp(c, 0.0, 1.0);
    }
    void main(){
      vec2 uv = vUv;
      vec2 c = uv - 0.5; float r2 = dot(c, c);
      // rain beads on the lens
      if (uRain > 0.01) {
        vec2 g = uv * vec2(uAspect, 1.0) * 9.0; vec2 id = floor(g); vec2 f = fract(g) - 0.5;
        float hh = h21(id); vec2 o = (vec2(h21(id + 3.1), h21(id + 7.7)) - 0.5) * 0.6;
        float life = fract(uTime * 0.12 + hh);
        float drop = smoothstep(0.16 * hh + 0.03, 0.0, length(f - o)) * step(0.55, hh) * (1.0 - life);
        uv += (f - o) * drop * 0.35 * uRain;
      }
      // a trace of radial chromatic aberration, only toward the corners
      float ca = 0.0012 + uSpeed * 0.0035;
      vec3 cc = texture2D(tDiffuse, uv).rgb;
      vec3 col;
      col.r = texture2D(tDiffuse, uv + c * r2 * ca).r;
      col.g = cc.g;
      col.b = texture2D(tDiffuse, uv - c * r2 * ca).b;
      // contrast-adaptive sharpening, done in a tone-mapped space so highlights do not ring
      if (uSharp > 0.001) {
        vec3 m = tm(cc);
        vec3 a = tm(texture2D(tDiffuse, uv + vec2(0.0, -uTexel.y)).rgb), b = tm(texture2D(tDiffuse, uv + vec2(-uTexel.x, 0.0)).rgb);
        vec3 d = tm(texture2D(tDiffuse, uv + vec2(uTexel.x, 0.0)).rgb), e = tm(texture2D(tDiffuse, uv + vec2(0.0, uTexel.y)).rgb);
        vec3 mn = min(m, min(min(a, b), min(d, e))), mx = max(m, max(max(a, b), max(d, e)));
        vec3 amp = sqrt(clamp(min(mn, 1.0 - mx) / max(mx, vec3(1e-4)), 0.0, 1.0));
        vec3 wgt = amp * (-1.0 / mix(8.0, 5.0, uSharp));
        vec3 sh = clamp((m + (a + b + d + e) * wgt) / (1.0 + 4.0 * wgt), 0.0, 0.998);
        col = max(col + sh / (1.0 - max(max(sh.r, sh.g), sh.b)) - cc, 0.0);
      }
      // crepuscular light shafts: march toward the sun, gather unoccluded sky
      if (uShafts > 0.001) {
        const int N = 28;
        vec2 d = (uSunScreen - uv);
        float dl = length(d * vec2(uAspect, 1.0));
        vec2 stp = d / float(N) * min(1.0, 0.75 / max(dl, 1e-3));
        float j = h21(uv * 913.0 + fract(uTime) * 37.0);
        vec2 p = uv + stp * j; vec3 acc = vec3(0.0); float w = 1.0, ws = 0.0;
        for (int i = 0; i < N; i++) {
          vec3 s = texture2D(tDiffuse, clamp(p, 0.001, 0.999)).rgb;
          float l = max(max(s.r, s.g), s.b);
          acc += s * smoothstep(1.6, 5.0, l) * w; ws += w; w *= 0.965; p += stp;
        }
        col += min(acc / ws * uShaftCol * uShafts, vec3(0.9)) * smoothstep(1.0, 0.1, dl);
      }
      col *= uExposure;
      col = aces(col * 1.05);
      // grade: gentle S-curve, teal shadows / warm highlights, a touch more colour
      float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(l), col, 1.10);
      col = col * col * (3.0 - 2.0 * col) * 0.35 + col * 0.65;
      col += vec3(-0.012, 0.004, 0.018) * (1.0 - smoothstep(0.0, 0.45, l));
      col += vec3(0.016, 0.006, -0.014) * smoothstep(0.45, 1.0, l);
      // vignette
      col *= mix(1.0, 0.80, smoothstep(0.14, 0.66, r2 * (0.9 + 0.3 / uAspect)));
      // sRGB encode
      col = clamp(col, 0.0, 1.0);
      col = mix(col * 12.92, 1.055 * pow(col, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, col));
      // film grain (applied in display space, stronger in the shadows)
      float gr = h21(gl_FragCoord.xy + fract(uTime * 7.31) * 100.0) - 0.5;
      col += gr * 0.012 * uGrain * (1.0 - l * 0.6);
      gl_FragColor = vec4(col * uFade, 1.0);
    }`,
};

export class Post {
  constructor(renderer, scene, camera) {
    this.renderer = renderer;
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    const samples = renderer.capabilities.maxSamples >= 4 ? 4 : 0;
    const rt = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples });
    this.composer = new EffectComposer(renderer, rt);
    this.composer.setPixelRatio(1);
    this.composer.addPass(new RenderPass(scene, camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(size.x / 2, size.y / 2), 0.2, 0.55, 1.25);
    this.composer.addPass(this.bloom);
    this.final = new ShaderPass(FinalShader);
    this.composer.addPass(this.final);
    this.u = this.final.uniforms;
  }
  setSize(w, h) {
    this.composer.setSize(w, h);
    this.u.uAspect.value = w / h; this.u.uTexel.value.set(1 / w, 1 / h);
  }
  setSamples(n) {
    n = Math.min(n, this.renderer.capabilities.maxSamples);
    for (const rt of [this.composer.renderTarget1, this.composer.renderTarget2]) if (rt.samples !== n) { rt.samples = n; rt.dispose(); }
  }
  render(dt) { this.composer.render(dt); }
}
