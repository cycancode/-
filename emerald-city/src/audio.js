// Tiny synthesized soundscape: engine, wind, rain, impacts. No samples.
export class Sound {
  constructor() { this.ctx = null; this.muted = false; }
  start() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
    const c = (this.ctx = new AC());
    this.master = c.createGain(); this.master.gain.value = 0.5; this.master.connect(c.destination);
    // engine: two detuned saws + sub square through a moving low-pass
    this.engGain = c.createGain(); this.engGain.gain.value = 0;
    this.engLP = c.createBiquadFilter(); this.engLP.type = 'lowpass'; this.engLP.frequency.value = 400; this.engLP.Q.value = 2.5;
    this.osc = [['sawtooth', 1, 0.5], ['sawtooth', 1.506, 0.22], ['square', 0.5, 0.35]].map(([type, ratio, g]) => {
      const o = c.createOscillator(); o.type = type; const gg = c.createGain(); gg.gain.value = g; o.connect(gg); gg.connect(this.engLP); o.start(); return { o, ratio };
    });
    this.engLP.connect(this.engGain); this.engGain.connect(this.master);
    // noise bed
    const len = c.sampleRate * 2, buf = c.createBuffer(1, len, c.sampleRate), d = buf.getChannelData(0);
    this.noiseBuf = buf;
    let b0 = 0; for (let i = 0; i < len; i++) { const w = Math.random() * 2 - 1; b0 = 0.98 * b0 + 0.02 * w; d[i] = w * 0.35 + b0 * 4; }
    const mk = (type, f, q) => { const s = c.createBufferSource(); s.buffer = buf; s.loop = true; const fl = c.createBiquadFilter(); fl.type = type; fl.frequency.value = f; fl.Q.value = q; const g = c.createGain(); g.gain.value = 0; s.connect(fl); fl.connect(g); g.connect(this.master); s.start(); return { g, fl }; };
    this.wind = mk('bandpass', 500, 0.6); this.rain = mk('highpass', 2600, 0.3); this.city = mk('lowpass', 160, 0.4); this.skid = mk('bandpass', 1500, 5);
    this.noiseBuf = buf;
  }
  /** Two-tone horn; every so often it plays a tune instead. */
  horn() {
    const c = this.ctx; if (!c || this.muted) return;
    this.honks = (this.honks || 0) + 1;
    const t0 = c.currentTime, tune = this.honks % 5 === 0;
    const notes = tune ? [[392, 0.12], [392, 0.12], [392, 0.12], [523, 0.3], [659, 0.3], [523, 0.12], [523, 0.12], [523, 0.12], [659, 0.3], [784, 0.4]] : [[415, 0.42]];
    let t = t0;
    for (const [f, d] of notes) {
      for (const k of [1, 1.26]) { const o = c.createOscillator(), g = c.createGain(); o.type = 'square'; o.frequency.value = f * k; g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.11, t + 0.015); g.gain.setValueAtTime(0.11, t + d * 0.8); g.gain.exponentialRampToValueAtTime(0.0001, t + d); o.connect(g); g.connect(this.master); o.start(t); o.stop(t + d + 0.02); }
      t += d + 0.03;
    }
  }
  // soft pat of a small foot
  step(speed = 3) {
    const c = this.ctx; if (!c || this.muted || !this.noiseBuf) return;
    const t = c.currentTime, s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
    s.buffer = this.noiseBuf; f.type = 'bandpass'; f.frequency.value = 420 + Math.random() * 160; f.Q.value = 1.1;
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.05 + Math.min(speed, 8) * 0.008, t + 0.006); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.09);
    s.connect(f); f.connect(g); g.connect(this.master); s.start(t, Math.random() * 0.5, 0.12);
  }
  // cash-register chime for a finished errand
  chime() {
    const c = this.ctx; if (!c || this.muted) return;
    let t = c.currentTime;
    for (const f of [1318, 1760, 2637]) { const o = c.createOscillator(), g = c.createGain(); o.type = 'sine'; o.frequency.value = f; g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.12, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.35); o.connect(g); g.connect(this.master); o.start(t); o.stop(t + 0.4); t += 0.07; }
  }
  // a very small dragon's very small roar: a squeaky rising growl with a wobble
  roar() {
    const c = this.ctx; if (!c || this.muted) return;
    const t = c.currentTime, o = c.createOscillator(), o2 = c.createOscillator(), l = c.createOscillator(), lg = c.createGain(), g = c.createGain(), f = c.createBiquadFilter();
    o.type = 'sawtooth'; o2.type = 'square'; l.frequency.value = 38; lg.gain.value = 60;
    o.frequency.setValueAtTime(300, t); o.frequency.exponentialRampToValueAtTime(760, t + 0.16); o.frequency.exponentialRampToValueAtTime(420, t + 0.55);
    o2.frequency.setValueAtTime(452, t); o2.frequency.exponentialRampToValueAtTime(1150, t + 0.16); o2.frequency.exponentialRampToValueAtTime(640, t + 0.55);
    f.type = 'bandpass'; f.frequency.value = 1400; f.Q.value = 1.2;
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.16, t + 0.04); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.6);
    l.connect(lg); lg.connect(o.frequency); lg.connect(o2.frequency); o.connect(f); o2.connect(f); f.connect(g); g.connect(this.master || c.destination);
    for (const n of [o, o2, l]) { n.start(t); n.stop(t + 0.65); }
  }
  siren(on) {
    const c = this.ctx; if (!c) return;
    if (!this.sir) { const o = c.createOscillator(), l = c.createOscillator(), lg = c.createGain(), g = c.createGain(); o.type = 'sawtooth'; o.frequency.value = 780; l.frequency.value = 0.45; lg.gain.value = 260; l.connect(lg); lg.connect(o.frequency); g.gain.value = 0; const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 1100; f.Q.value = 1.2; o.connect(f); f.connect(g); g.connect(this.master); o.start(); l.start(); this.sir = g; }
    this.sir.gain.setTargetAtTime(on && !this.muted ? 0.035 : 0, c.currentTime, 0.3);
  }
  setMuted(m) { this.muted = m; if (this.master) this.master.gain.value = m ? 0 : 0.5; }
  thud(strength) {
    const c = this.ctx; if (!c || this.muted) return;
    const s = c.createBufferSource(); s.buffer = this.noiseBuf; const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 240;
    const g = c.createGain(); g.gain.setValueAtTime(Math.min(1, strength) * 1.6, c.currentTime); g.gain.exponentialRampToValueAtTime(0.001, c.currentTime + 0.35);
    s.connect(f); f.connect(g); g.connect(this.master); s.start(0, Math.random()); s.stop(c.currentTime + 0.4);
  }
  update(p, rain, active, wind = null) {
    const c = this.ctx; if (!c) return;
    const t = c.currentTime, v = Math.abs(p.vf);
    const gears = [0, 15, 27, 39, 52, 70];
    let gi = 0; while (gi < gears.length - 2 && v > gears[gi + 1]) gi++;
    const rpm = 0.22 + 0.78 * Math.min(1, (v - gears[gi]) / (gears[gi + 1] - gears[gi]) * 0.85 + 0.15 * (gi > 0 ? 1 : v / 15));
    const f = 42 + rpm * 118 + p.throttle * 8;
    for (const { o, ratio } of this.osc) o.frequency.setTargetAtTime(f * ratio, t, 0.05);
    this.engLP.frequency.setTargetAtTime(260 + rpm * 900 + p.throttle * 900, t, 0.08);
    this.engGain.gain.setTargetAtTime(active ? 0.05 + p.throttle * 0.11 + rpm * 0.03 : 0, t, 0.1);
    const wv = wind === null ? (active ? v : 2) : wind;
    this.wind.g.gain.setTargetAtTime(Math.min(0.6, 0.02 + wv / 60 * 0.42), t, 0.2);
    this.wind.fl.frequency.setTargetAtTime(350 + wv * 14, t, 0.2);
    this.rain.g.gain.setTargetAtTime(rain * 0.16, t, 0.5);
    this.city.g.gain.setTargetAtTime(0.5, t, 1);
    this.skid.g.gain.setTargetAtTime(active ? Math.min(0.25, Math.max(0, p.slip - 2.5) * 0.05) : 0, t, 0.06);
  }
}
