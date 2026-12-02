// "Pudding's Big Day": a short chain of objectives that walks a new player through everything the city can do —
// on foot, by car, by floatplane, by parachute. Progress is kept on this device.
import { CAFE, KERRY, NEEDLE, PARK } from './world.js';

const KEY = 'ec-story';
const near = (p, x, z, r) => Math.hypot(p.x - x, p.z - z) < r;

export class Story {
  constructor(target, summit) {
    this.steps = [
      { text: "Walk into Pudding's Boba on the waterfront", hint: (m) => (m === 'drive' ? 'Follow the radar marker · E gets you out of the car' : m === 'walk' ? 'Follow the radar marker to the promenade' : 'Get back to the street first: G or ENTER'), at: [CAFE.x, CAFE.z],
        done: (c) => c.mode === 'walk' && near(c.walker.pos, CAFE.x, CAFE.z, 5.5), say: 'One brown-sugar boba, on the house. Dragons drink free.' },
      { text: 'Drive the order up to Kerry Park', hint: (m) => (m === 'walk' ? 'E beside the car to get in · R brings it round · 1 fast-travels' : 'Follow the radar marker north · 1 fast-travels'), at: [KERRY.x - 50, KERRY.z + 22],
        done: (c) => (c.mode === 'drive' && near(c.player.pos, KERRY.x - 50, KERRY.z + 22, 26)) || (c.mode === 'walk' && near(c.walker.pos, KERRY.x, KERRY.z + 9, 30)), say: 'Delivered. The view is the tip.' },
      { text: 'Take the floatplane and fly over the Space Needle', hint: (m) => (m === 'fly' ? 'W throttle · hold ↓ to lift off · follow the radar marker' : 'G for the floatplane'), at: [NEEDLE.x, NEEDLE.z],
        done: (c) => c.mode === 'fly' && near(c.plane.pos, NEEDLE.x, NEEDLE.z, 160) && c.plane.pos.y > 150, say: 'Hello down there.' },
      { text: 'Jump, and come down inside Seattle Center', hint: (m) => (m === 'dive' ? 'SPACE opens the canopy · A D steer · S flare' : m === 'fly' ? 'J to jump when you are over the park' : 'G for the plane, then J to jump'), at: [NEEDLE.x, NEEDLE.z],
        done: (c) => c.mode === 'dive' && c.diver.state === 'landed' && c.diver.landing && c.diver.landing.x > PARK.x0 && c.diver.landing.x < PARK.x1 && c.diver.landing.z > PARK.z0 && c.diver.landing.z < PARK.z1,
        say: (c) => (near(c.diver.landing, NEEDLE.x, NEEDLE.z, 24) && c.diver.landing.y > c.needleBase + 100 ? 'On the roof of the Space Needle. Show-off.' : 'Down in one piece.') },
      { text: 'Reach the bullseye on the plaza on foot', hint: (m) => (m === 'dive' ? 'SPACE after landing to walk on from there' : 'Follow the radar marker · jump and hold SPACE to glide'), at: target,
        done: (c) => c.mode === 'walk' && near(c.walker.pos, target[0], target[1], 5), say: 'Dead centre.' },
      { text: 'Last one: set a small dragon down on top of Mount Rainier', hint: (m) => (m === 'dive' ? '5 starts the jump over the summit' : 'J to skydive, then 5 for the summit'), at: [summit[0], summit[2]],
        done: (c) => c.mode === 'dive' && c.diver.state === 'landed' && c.diver.landing && near(c.diver.landing, summit[0], summit[2], 700), say: '14,410 feet. Not bad for wings that size.' },
    ];
    this.i = 0; try { this.i = Math.min(this.steps.length, parseInt(localStorage.getItem(KEY)) || 0); } catch { /* no storage: start from the top */ }
    this.el = document.createElement('div');
    this.el.style.cssText = 'position:absolute;left:22px;top:112px;max-width:min(430px,70vw);font:600 15px/1.35 "Barlow Semi Condensed","Arial Narrow",Arial,sans-serif;color:#f3efe6;letter-spacing:.02em;pointer-events:none;background:rgba(9,13,17,.56);padding:7px 11px;border-radius:8px';
    (document.getElementById('hud') || document.body).appendChild(this.el);
    this.shown = '';
  }
  get finished() { return this.i >= this.steps.length; }
  target() { return this.finished ? null : this.steps[this.i].at; }
  restart() { this.i = 0; this.shown = ''; try { localStorage.removeItem(KEY); } catch { /* fine */ } }
  /** Returns a line for the HUD toast when a step completes. */
  update(c) {
    const key = this.i + c.mode;
    if (this.shown !== key) {
      this.shown = key;
      this.el.innerHTML = this.finished ? '<span style="color:#ffb454">BIG DAY COMPLETE</span> · the city is yours'
        : `<span style="color:#ffb454">BIG DAY ${this.i + 1}/${this.steps.length}</span> · ${this.steps[this.i].text}<br><span style="font-weight:500;opacity:.72;font-size:13px">${this.steps[this.i].hint(c.mode)}</span>`;
    }
    if (this.finished) return null;
    const s = this.steps[this.i];
    if (!s.done(c)) return null;
    const line = typeof s.say === 'function' ? s.say(c) : s.say;
    this.i++; try { localStorage.setItem(KEY, String(this.i)); } catch { /* fine */ }
    return this.finished ? `${line} · That was the whole Big Day. Everything from here is yours to find.` : `${line} · Next: ${this.steps[this.i].text}`;
  }
}
