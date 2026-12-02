// End-to-end playthrough of the story chain with real key input, at tiny resolution (software rendering is slow).
import { createRequire } from 'node:module';
const require = createRequire('/opt/');
const { chromium } = require('playwright');
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
const root = new URL('../dist', import.meta.url).pathname;
const srv = http.createServer((q, r) => { const f = path.join(root, q.url.split('?')[0] === '/' ? 'index.html' : q.url.split('?')[0]); fs.readFile(f, (e, d) => { if (e) { r.writeHead(404); r.end(); } else { r.writeHead(200, { 'content-type': f.endsWith('.js') ? 'text/javascript' : 'text/html' }); r.end(d); } }); }).listen(0);
const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const p = await b.newPage({ viewport: { width: 256, height: 144 } });
p.on('pageerror', (e) => console.log('PAGEERROR', e.message));
const t0 = Date.now(), log = (...a) => console.log(`[${((Date.now() - t0) / 60000).toFixed(1)}m]`, ...a);
await p.goto(`http://localhost:${srv.address().port}/?shot=walk&at=-1.75,556,0&q=Low&time=15&norender=1`, { timeout: 600000, waitUntil: 'commit' });
await p.waitForFunction(() => window.__frames >= 3, null, { timeout: 900000 });
await p.evaluate(() => { try { localStorage.clear(); } catch {} window.__g.story.restart(); });
const frames = async (n) => { const f = await p.evaluate(() => window.__frames); await p.waitForFunction((k) => window.__frames >= k, f + n, { timeout: 900000 }); };
const key = (code) => p.evaluate((c) => window.dispatchEvent(new KeyboardEvent('keydown', { code: c })), code);
const hold = (code, on) => p.evaluate(([c, o]) => { const k = window.__g.keys; if (o) k.add(c); else k.delete(c); }, [code, on]);
const st = () => p.evaluate(() => { const g = window.__g, m = g.state.mode, q = m === 'walk' ? g.walker.pos : m === 'drive' ? g.player.pos : m === 'fly' ? g.plane.pos : g.diver.pos; return { mode: m, step: g.story.i, x: +q.x.toFixed(1), y: +q.y.toFixed(1), z: +q.z.toFixed(1), dive: g.diver.state, f: window.__frames }; });
const walkTo = async (x, z, max, want) => {
  await hold('KeyW', true);
  for (let i = 0; i < max; i += 6) {
    await p.evaluate(([tx, tz]) => { const g = window.__g, w = g.walker.pos; g.walkCam.yaw = Math.atan2(-(tx - w.x), -(tz - w.z)); g.walkCam.idle = 0; }, [x, z]);
    await frames(6); const s = await st(); if (s.step >= want) break;
  }
  await hold('KeyW', false);
};
log('start', JSON.stringify(await st()));
// 1: walk into the café
await walkTo(-0.5, 562.5, 54, 1); await walkTo(-7, 562, 54, 1); await walkTo(-19.5, 556, 110, 1); await walkTo(-25, 556, 90, 1); let s = await st(); log('1 café', JSON.stringify(s));
// 2: fast travel to Kerry Park (key 1), get in the car (E)
await key('Digit1'); await frames(2); await key('KeyE'); await frames(3); s = await st(); log('2 Kerry Park', JSON.stringify(s));
// 3: floatplane, Kerry Park fly-by start (G, then 3), hands off until over the Needle
await key('KeyG'); await frames(2); await key('Digit3');
for (let i = 0; i < 1100; i += 25) { await frames(25); s = await st(); if (s.step >= 3) break; }
log('3 over the Needle', JSON.stringify(s));
// 4: jump, open at once, spiral down
await key('KeyJ'); await frames(12); await key('Space'); await hold('KeyA', true);
for (let i = 0; i < 2600; i += 40) { await frames(40); s = await st(); if (s.dive === 'landed') break; }
await hold('KeyA', false); await frames(3); s = await st(); log('4 landed', JSON.stringify(s));
// 5: walk on from the landing spot to the bullseye
await key('Space'); await frames(3); await hold('ShiftLeft', true);
await walkTo(285, 30, 2400, 5); await hold('ShiftLeft', false); s = await st(); log('5 bullseye', JSON.stringify(s));
// 6: skydive, summit jump (J, then 5), let the automatic opener do its job
await key('KeyJ'); await frames(2); await key('Digit5');
for (let i = 0; i < 3200; i += 50) { await frames(50); s = await st(); if (s.dive === 'landed') break; }
await frames(3); s = await st(); log('6 Rainier', JSON.stringify(s));
log('finished:', await p.evaluate(() => window.__g.story.finished));
await b.close(); srv.close();
