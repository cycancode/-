// A painted atlas of eight shopfronts, drawn once at start-up: for each, the room you see through the glass
// (shelves, stock, a counter, lamps, a board on the wall) and the fascia sign with the shop's name on it.
// The facade shader picks one per storefront, so a street reads as coffee, ramen, bikes, books... not test cards.
import * as THREE from 'three';
import { rng } from './util.js';

const SHOPS = [
  { name: 'COFFEE', sign: '#1d1410', ink: '#f3e2c0', wall: '#c9b79c', stock: ['#5a3a22', '#d9c7a4', '#8a5a34', '#2f2a26', '#b98a52'], counter: '#5b3d26' },
  { name: 'RAMEN', sign: '#8f1d16', ink: '#fff3dc', wall: '#d8c9a8', stock: ['#b3221a', '#f0e0b8', '#2b2b2b', '#d98a2b', '#6b4a2a'], counter: '#3a2a1e' },
  { name: 'BOOKS', sign: '#17352c', ink: '#eadfc6', wall: '#bfae90', stock: ['#7a2a22', '#1f4a66', '#c9a24a', '#2e5a3a', '#5a3a5e', '#d8cfb8'], counter: '#4a3424' },
  { name: 'BIKES', sign: '#f2c230', ink: '#191919', wall: '#d6d6d2', stock: ['#d23a2a', '#2a6fb0', '#1c1c1c', '#e8e8e4', '#2f9a62'], counter: '#6a6a6a' },
  { name: 'FLOWERS', sign: '#f1e6ee', ink: '#5a2346', wall: '#e4dccb', stock: ['#d6457a', '#f0b83a', '#7ab04a', '#e9e2f2', '#b85ad0', '#2f7a44'], counter: '#7a8a6a' },
  { name: 'RECORDS', sign: '#101522', ink: '#ff8a5c', wall: '#b8b2aa', stock: ['#e04a32', '#22a0a8', '#f0c63a', '#8a3a8e', '#16181d', '#efece4'], counter: '#2a2c33' },
  { name: 'BAKERY', sign: '#f4ead2', ink: '#6a3a16', wall: '#e9dcc0', stock: ['#c98a3e', '#e8c98a', '#a8642a', '#f3e6c8', '#7a4a22'], counter: '#b98f5e' },
  { name: 'TAILOR', sign: '#22262e', ink: '#d8c08a', wall: '#c4c0ba', stock: ['#2a3550', '#6a6f7a', '#8a2a34', '#d9d4c8', '#3a4a3a', '#1c1c20'], counter: '#3a3026' },
];
export const SHOP_COLS = 4, SHOP_ROWS = 2;

let ATLAS = null;
/** The one shared atlas. */
export const shopAtlas = () => ATLAS || (ATLAS = makeShopAtlas());
export function makeShopAtlas() {
  const CW = 512, CH = 512, SH = 112, c = document.createElement('canvas'); c.width = CW * SHOP_COLS; c.height = CH * SHOP_ROWS;
  const g = c.getContext('2d'), R = rng(7713);
  SHOPS.forEach((S, i) => {
    const x0 = (i % SHOP_COLS) * CW, y0 = Math.floor(i / SHOP_COLS) * CH;
    g.save(); g.beginPath(); g.rect(x0, y0, CW, CH); g.clip(); g.translate(x0, y0);
    // ---- fascia sign (top strip) ----
    g.fillStyle = S.sign; g.fillRect(0, 0, CW, SH);
    g.fillStyle = S.ink; g.globalAlpha = 0.5; g.fillRect(14, 12, CW - 28, 3); g.fillRect(14, SH - 15, CW - 28, 3); g.globalAlpha = 1;
    g.font = '900 78px "Big Shoulders Display","Arial Narrow","Helvetica Neue",Arial,sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.save(); g.translate(CW / 2, SH / 2 + 3); g.scale(0.62, 1); g.fillText(S.name.split('').join(' '), 0, 0); g.restore();       // drawn narrow: the fascia is far wider than this strip
    // ---- the room (below): back wall lit from above ----
    const top = SH, h = CH - SH;
    const wg = g.createLinearGradient(0, top, 0, CH); wg.addColorStop(0, S.wall); wg.addColorStop(1, '#00000000');
    g.fillStyle = S.wall; g.fillRect(0, top, CW, h);
    const sh = g.createLinearGradient(0, top, 0, CH); sh.addColorStop(0, 'rgba(255,240,210,0.25)'); sh.addColorStop(0.5, 'rgba(0,0,0,0)'); sh.addColorStop(1, 'rgba(0,0,0,0.38)');
    g.fillStyle = sh; g.fillRect(0, top, CW, h);
    // a board or poster
    const bx = 30 + R() * 250, bw = 150 + R() * 60;
    g.fillStyle = '#1b1a18'; g.fillRect(bx, top + 22, bw, 70);
    g.fillStyle = 'rgba(240,232,210,0.85)'; for (let k = 0; k < 4; k++) g.fillRect(bx + 12, top + 34 + k * 14, bw * (0.35 + R() * 0.5), 4);
    g.fillStyle = S.stock[1]; g.fillRect(bx + bw + 24, top + 26, 54, 64); g.fillStyle = S.stock[0]; g.fillRect(bx + bw + 30, top + 32, 42, 38);
    // shelves of stock
    for (let s = 0; s < 3; s++) {
      const sy = top + 118 + s * 62;
      g.fillStyle = 'rgba(0,0,0,0.22)'; g.fillRect(16, sy - 44, CW - 32, 50);                    // shadowed recess
      let x = 22;
      while (x < CW - 30) {
        const w = 8 + R() * 22, hh = 18 + R() * 26; if (R() < 0.12) { x += w; continue; }
        g.fillStyle = S.stock[Math.floor(R() * S.stock.length)]; g.fillRect(x, sy - hh, w - 2, hh);
        g.fillStyle = 'rgba(255,255,255,0.14)'; g.fillRect(x, sy - hh, 2, hh);
        x += w;
      }
      g.fillStyle = '#3a2c20'; g.fillRect(12, sy, CW - 24, 7); g.fillStyle = 'rgba(0,0,0,0.35)'; g.fillRect(12, sy + 7, CW - 24, 5);
    }
    // counter with a till, at one end
    const cx = R() < 0.5 ? 20 : CW - 250;
    g.fillStyle = S.counter; g.fillRect(cx, CH - 118, 230, 118);
    g.fillStyle = 'rgba(255,255,255,0.10)'; g.fillRect(cx, CH - 118, 230, 9);
    g.fillStyle = 'rgba(0,0,0,0.25)'; for (let k = 1; k < 4; k++) g.fillRect(cx + k * 57, CH - 106, 3, 106);
    g.fillStyle = '#1a1a1c'; g.fillRect(cx + 150, CH - 150, 44, 32); g.fillStyle = '#9fd0e0'; g.fillRect(cx + 155, CH - 146, 34, 18);
    // pendant lamps and their pools of light
    for (let k = 0; k < 3; k++) {
      const lx = 80 + k * 176 + (R() - 0.5) * 40, ly = top + 30;
      const rg = g.createRadialGradient(lx, ly, 2, lx, ly, 120); rg.addColorStop(0, 'rgba(255,232,180,0.75)'); rg.addColorStop(0.25, 'rgba(255,220,160,0.22)'); rg.addColorStop(1, 'rgba(255,220,160,0)');
      g.fillStyle = rg; g.fillRect(lx - 120, ly - 30, 240, 240);
      g.fillStyle = '#16140f'; g.fillRect(lx - 1, top, 2, 24); g.fillStyle = '#fff2d0'; g.beginPath(); g.arc(lx, ly, 8, 0, 6.283); g.fill();
    }
    g.restore();
  });
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}
