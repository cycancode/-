// 「布丁的大日子」 ("Pudding's Big Day"): a short chain of objectives that walks a new player through everything the city can do —
// on foot, by car, by floatplane, by parachute. Progress is kept on this device.
import { CAFE, KERRY, NEEDLE, PARK } from './world.js';

const KEY = 'ec-story';
// the hints are written for the keyboard; on a gamepad or a phone the same advice names their buttons
const SAY_AS = {
  pad: [['F 下车', 'Y 下车'], ['按 F 上车', '按 Y 上车'], ['R 把车叫过来', '十字键↓ 把车叫过来'], ['M 打开地图', 'View 打开地图'], ['按 G 开水上飞机（或者 Esc 菜单里选）', 'Menu 菜单里选「开水上飞机」'],
    ['Esc 菜单', 'Menu 菜单'], ['按 J 跳伞', '按 RB 跳伞'], ['空格 开伞', 'A 开伞'], ['A/D 转向', '左摇杆转向'], ['按住 S 拉平', '左摇杆往后拉平'], ['按空格从这里步行', '按 A 从这里步行'],
    ['按住空格可以滑翔', '按住 A 可以滑翔'], ['按 G 开飞机，再按 J 跳伞', 'Menu 菜单里选「跳伞」'], ['按 5 从山顶上空重新跳', 'Menu 菜单里选「跳伞」'], ['按 J 跳伞，再按 5 选山顶', 'Menu 菜单里选「跳伞」，再到山顶上空']],
  touch: [['F 下车', '点「下车」'], ['按 F 上车', '点「上车」'], [' · R 把车叫过来', ''], ['M 打开地图', '点「地图」'], ['按 G 开水上飞机（或者 Esc 菜单里选）', '「菜单」里选「开水上飞机」'],
    ['Esc 菜单里选', '「菜单」里选'], ['按 J 跳伞', '点「跳伞」'], ['空格 开伞', '点「开伞」'], ['A/D 转向', '摇杆转向'], ['按住 S 拉平', '摇杆往下拉平'], ['按空格从这里步行', '点「步行」'],
    ['按住空格可以滑翔', '按住「跳」可以滑翔'], ['按 G 开飞机，再按 J 跳伞', '「菜单」里选「跳伞」'], ['按 5 从山顶上空重新跳', '「菜单」里选「跳伞」'], ['按 J 跳伞，再按 5 选山顶', '「菜单」里选「跳伞」']],
};
const asDevice = (t, dev) => { for (const [a, b] of SAY_AS[dev] || []) t = t.split(a).join(b); return t; };
const near = (p, x, z, r) => Math.hypot(p.x - x, p.z - z) < r;

export class Story {
  constructor(target, summit) {
    this.steps = [
      { text: "走进海滨的 Pudding's Boba 奶茶店", hint: (m) => (m === 'drive' ? '跟着雷达上的标记走 · F 下车' : m === 'walk' ? '就在你身后的步道上，跟着雷达标记走' : '先回到街上：Esc 菜单里选「步行」'), at: [CAFE.x, CAFE.z],
        done: (c) => c.mode === 'walk' && near(c.walker.pos, CAFE.x, CAFE.z, 5.5), say: '一杯黑糖珍珠，店家请客。龙免费喝。' },
      { text: '开车把订单送到 Kerry Park 观景台', hint: (m) => (m === 'walk' ? '走到车旁按 F 上车 · R 把车叫过来' : '跟着雷达往北开 · M 打开地图'), at: [KERRY.x - 50, KERRY.z + 22],
        done: (c) => (c.mode === 'drive' && near(c.player.pos, KERRY.x - 50, KERRY.z + 22, 26)) || (c.mode === 'walk' && near(c.walker.pos, KERRY.x, KERRY.z + 9, 30)), say: '送到了。风景就是小费。' },
      { text: '开水上飞机，飞过太空针塔', hint: (m) => (m === 'fly' ? '推满油门，起速后拉起 · 跟着雷达标记飞' : '按 G 开水上飞机（或者 Esc 菜单里选）'), at: [NEEDLE.x, NEEDLE.z],
        done: (c) => c.mode === 'fly' && near(c.plane.pos, NEEDLE.x, NEEDLE.z, 160) && c.plane.pos.y > 150, say: '下面的人，你们好！' },
      { text: '跳伞，落在西雅图中心公园里', hint: (m) => (m === 'dive' ? '空格 开伞 · A/D 转向 · 快落地时按住 S 拉平' : m === 'fly' ? '飞到公园上空按 J 跳伞' : '按 G 开飞机，再按 J 跳伞'), at: [NEEDLE.x, NEEDLE.z],
        done: (c) => c.mode === 'dive' && c.diver.state === 'landed' && c.diver.landing && c.diver.landing.x > PARK.x0 && c.diver.landing.x < PARK.x1 && c.diver.landing.z > PARK.z0 && c.diver.landing.z < PARK.z1,
        say: (c) => (near(c.diver.landing, NEEDLE.x, NEEDLE.z, 24) && c.diver.landing.y > c.needleBase + 100 ? '落在了太空针塔顶上。真会炫。' : '平安落地。') },
      { text: '走到广场上的靶心', hint: (m) => (m === 'dive' ? '着陆后按空格从这里步行' : '跟着雷达标记走 · 跳起来按住空格可以滑翔'), at: target,
        done: (c) => c.mode === 'walk' && near(c.walker.pos, target[0], target[1], 5), say: '正中靶心。' },
      { text: '最后一个：让小龙降落在雷尼尔山顶', hint: (m) => (m === 'dive' ? '按 5 从山顶上空重新跳' : '按 J 跳伞，再按 5 选山顶'), at: [summit[0], summit[2]],
        done: (c) => c.mode === 'dive' && c.diver.state === 'landed' && c.diver.landing && near(c.diver.landing, summit[0], summit[2], 700), say: '海拔 4392 米。这么小的翅膀，不错了。' },
    ];
    this.i = 0; try { this.i = Math.min(this.steps.length, parseInt(localStorage.getItem(KEY)) || 0); } catch { /* no storage: start from the top */ }
    this.el = document.getElementById('obj') || document.createElement('div');
    this.shown = '';
  }
  get finished() { return this.i >= this.steps.length; }
  target() { return this.finished ? null : this.steps[this.i].at; }
  restart() { this.i = 0; this.shown = ''; try { localStorage.removeItem(KEY); } catch { /* fine */ } }
  /** Returns a line for the HUD toast when a step completes. */
  update(c) {
    const key = this.i + c.mode + (c.dev || '');
    if (this.shown !== key) {
      this.shown = key;
      this.el.innerHTML = this.finished ? '<span class="lab">主线完成</span>这座城是你的了，随便逛'
        : `<span class="lab">主线 ${this.i + 1}/${this.steps.length}</span>${this.steps[this.i].text}<span class="sub">${asDevice(this.steps[this.i].hint(c.mode), c.dev)}</span>`;
    }
    if (this.finished) return null;
    const s = this.steps[this.i];
    if (!s.done(c)) return null;
    const line = typeof s.say === 'function' ? s.say(c) : s.say;
    this.i++; try { localStorage.setItem(KEY, String(this.i)); } catch { /* fine */ }
    return this.finished ? `${line} · 主线全部完成。接下来想去哪就去哪。` : `${line} · 下一步：${this.steps[this.i].text}`;
  }
}
