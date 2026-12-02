// "Pudding's Big Day": a short chain of objectives that walks a new player through everything the city can do —
// on foot, by car, by floatplane, by parachute. Progress is kept on this device.
import { CAFE, KERRY, NEEDLE, PARK } from './world.js';

const KEY = 'ec-story';
const near = (p, x, z, r) => Math.hypot(p.x - x, p.z - z) < r;

export class Story {
  constructor(target, summit) {
    this.steps = [
      { text: "Walk into Pudding's Boba on the waterfront", hint: 'E gets you out of the car', at: [CAFE.x, CAFE.z],
        done: (c) => c.mode === 'walk' && near(c.walker.pos, CAFE.x, CAFE.z, 5.5), say: 'One brown-sugar boba, on the house. Dragons drink free.' },
      { text: 'Drive the order up to Kerry Park', hint: 'E by the car to get in', at: [KERRY.x - 50, KERRY.z + 22],
        done: (c) => (c.mode === 'drive' && near(c.player.pos, KERRY.x - 50, KERRY.z + 22, 26)) || (c.mode === 'walk' && near(c.walker.pos, KERRY.x, KERRY.z + 9, 30)), say: 'Delivered. The view is the tip.' },
      { text: 'Take the floatplane and fly over the Space Needle', hint: 'G for the plane · W throttle · hold ↓ to lift off', at: [NEEDLE.x, NEEDLE.z],
        done: (c) => c.mode === 'fly' && near(c.plane.pos, NEEDLE.x, NEEDLE.z, 160) && c.plane.pos.y > 150, say: 'Hello down there.' },
      { text: 'Jump, and come down inside Seattle Center', hint: 'J to jump · SPACE opens the canopy · land on the Needle for style', at: [NEEDLE.x, NEEDLE.z],
        done: (c) => c.mode === 'dive' && c.diver.state === 'landed' && c.diver.landing && c.diver.landing.x > PARK.x0 && c.diver.landing.x < PARK.x1 && c.diver.landing.z > PARK.z0 && c.diver.landing.z < PARK.z1,
        say: (c) => (near(c.diver.landing, NEEDLE.x, NEEDLE.z, 24) && c.diver.landing.y > c.needleBase + 100 ? 'On the roof of the Space Needle. Show-off.' : 'Down in one piece.') },
      { text: 'Reach the bullseye on the plaza on foot', hint: 'SPACE after landing to walk · jump and hold SPACE to glide', at: target,
        done: (c) => c.mode === 'walk' && near(c.walker.pos, target[0], target[1], 5), say: 'Dead centre.' },
      { text: 'Last one: set a small dragon down on top of Mount Rainier', hint: 'J to skydive, then 5 for the jump over the summit', at: [summit[0], summit[2]],
        done: (c) => c.mode === 'dive' && c.diver.state === 'landed' && c.diver.landing && near(c.diver.landing, summit[0], summit[2], 700), say: '14,410 feet. Not bad for wings that size.' },
    ];
    this.i = 0; try { this.i = Math.min(this.steps.length, parseInt(localStorage.getItem(KEY)) || 0); } catch { /* no storage: start from the top */ }
    this.el = document.createElement('div');
    this.el.style.cssText = 'position:absolute;left:22px;top:112px;max-width:min(430px,70vw);font:600 15px/1.35 "Barlow Semi Condensed","Arial Narrow",Arial,sans-serif;color:#f3efe6;text-shadow:0 1px 3px rgba(0,0,0,.75);letter-spacing:.02em;pointer-events:none';
    (document.getElementById('hud') || document.body).appendChild(this.el);
    this.shown = -1;
  }
  get finished() { return this.i >= this.steps.length; }
  target() { return this.finished ? null : this.steps[this.i].at; }
  restart() { this.i = 0; this.shown = -1; try { localStorage.removeItem(KEY); } catch { /* fine */ } }
  /** Returns a line for the HUD toast when a step completes. */
  update(c) {
    if (this.shown !== this.i) {
      this.shown = this.i;
      this.el.innerHTML = this.finished ? '<span style="color:#ffb454">BIG DAY COMPLETE</span> · the city is yours'
        : `<span style="color:#ffb454">BIG DAY ${this.i + 1}/${this.steps.length}</span> · ${this.steps[this.i].text}<br><span style="font-weight:500;opacity:.72;font-size:13px">${this.steps[this.i].hint}</span>`;
    }
    if (this.finished) return null;
    const s = this.steps[this.i];
    if (!s.done(c)) return null;
    const line = typeof s.say === 'function' ? s.say(c) : s.say;
    this.i++; try { localStorage.setItem(KEY, String(this.i)); } catch { /* fine */ }
    return this.finished ? `${line} · That was the whole Big Day. Everything from here is yours to find.` : `${line} · Next: ${this.steps[this.i].text}`;
  }
}
