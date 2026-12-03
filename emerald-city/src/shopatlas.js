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

// colour helpers: hex -> lighter / darker css colour
const hexRGB = (h) => { const n = parseInt(h.slice(1, 7), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
const tone = (h, k) => { const [r, g, b] = hexRGB(h); const f = (v) => Math.max(0, Math.min(255, Math.round(k >= 1 ? v + (255 - v) * (k - 1) : v * k))); return `rgb(${f(r)},${f(g)},${f(b)})`; };
// what the back wall is made of, per shop
const WALLS = { COFFEE: 'brick', RAMEN: 'slats', BOOKS: 'panel', BIKES: 'whitebrick', FLOWERS: 'whitebrick', RECORDS: 'plain', BAKERY: 'tile', TAILOR: 'stripes' };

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
    // the wall's own material
    const wk = WALLS[S.name];
    if (wk === 'brick' || wk === 'whitebrick') {
      const bw = 34, bh = 13;
      for (let r = 0; top + r * bh < CH; r++) for (let c = -1; c * bw < CW; c++) {
        const x = c * bw + (r % 2) * bw / 2, y = top + r * bh;
        g.fillStyle = wk === 'brick' ? tone(['#8a4a32', '#7a3e2a', '#965238', '#6e3a28'][Math.floor(R() * 4)], 0.85 + R() * 0.3) : `rgba(255,255,255,${0.05 + R() * 0.08})`;
        g.fillRect(x + 1, y + 1, bw - 2, bh - 2);
      }
      g.fillStyle = wk === 'brick' ? 'rgba(40,30,25,0.10)' : 'rgba(0,0,0,0.04)'; g.fillRect(0, top, CW, h);
    } else if (wk === 'slats') {
      for (let x = 0; x < CW; x += 16) { g.fillStyle = tone('#8a6a48', 0.8 + R() * 0.35); g.fillRect(x, top, 13, h); g.fillStyle = 'rgba(0,0,0,0.35)'; g.fillRect(x + 13, top, 3, h); }
    } else if (wk === 'panel') {
      for (let x = 0; x < CW; x += 64) { g.fillStyle = 'rgba(60,40,20,0.18)'; g.fillRect(x, top, 2, h); g.fillStyle = 'rgba(255,240,210,0.08)'; g.fillRect(x + 2, top, 2, h); }
    } else if (wk === 'tile') {
      for (let r = 0; top + r * 12 < CH; r++) for (let c = -1; c * 26 < CW; c++) { const x = c * 26 + (r % 2) * 13, y = top + r * 12; g.fillStyle = 'rgba(120,110,95,0.25)'; g.fillRect(x, y, 26, 1); g.fillRect(x, y, 1, 12); g.fillStyle = 'rgba(255,255,255,0.12)'; g.fillRect(x + 2, y + 2, 20, 2); }
    } else if (wk === 'stripes') {
      for (let x = 0; x < CW; x += 22) { g.fillStyle = 'rgba(60,70,90,0.10)'; g.fillRect(x, top, 9, h); }
    }
    // wainscot / skirting along the bottom
    g.fillStyle = 'rgba(0,0,0,0.18)'; g.fillRect(0, CH - 70, CW, 70); g.fillStyle = 'rgba(255,255,255,0.10)'; g.fillRect(0, CH - 70, CW, 2);
    // everything in the room casts a soft shadow onto the wall behind it
    g.shadowColor = 'rgba(0,0,0,0.38)'; g.shadowBlur = 9; g.shadowOffsetX = 2; g.shadowOffsetY = 4;
    // a board or poster
    const bx = 30 + R() * 250, bw = 150 + R() * 60;
    g.fillStyle = '#1b1a18'; g.fillRect(bx, top + 22, bw, 70);
    g.fillStyle = 'rgba(240,232,210,0.85)'; for (let k = 0; k < 4; k++) g.fillRect(bx + 12, top + 34 + k * 14, bw * (0.35 + R() * 0.5), 4);
    g.fillStyle = S.stock[1]; g.fillRect(bx + bw + 24, top + 26, 54, 64); g.fillStyle = S.stock[0]; g.fillRect(bx + bw + 30, top + 32, 42, 38);
    // the stock, laid out the way that kind of shop would
    const kind = S.name;
    const shelves = (rows, y0, gap, minH, maxH) => {
      for (let s = 0; s < rows; s++) {
        const sy = y0 + s * gap;
        g.fillStyle = 'rgba(0,0,0,0.22)'; g.fillRect(16, sy - maxH - 4, CW - 32, maxH + 8);
        let x = 22;
        while (x < CW - 30) {
          const w = 8 + R() * 22, hh = minH + R() * (maxH - minH); if (R() < 0.12) { x += w; continue; }
          const sc = S.stock[Math.floor(R() * S.stock.length)], ig = g.createLinearGradient(x, 0, x + w - 2, 0);
          ig.addColorStop(0, tone(sc, 1.25)); ig.addColorStop(0.35, sc); ig.addColorStop(1, tone(sc, 0.55));
          g.fillStyle = ig; g.fillRect(x, sy - hh, w - 2, hh);
          g.save(); g.shadowColor = 'transparent';
          g.fillStyle = 'rgba(255,255,255,0.16)'; g.fillRect(x + 1, sy - hh, w - 4, 2);
          if (R() < 0.5) { g.fillStyle = 'rgba(255,255,255,0.35)'; g.fillRect(x + 2, sy - hh * 0.6, w - 6, 3); }      // a label
          g.restore();
          x += w;
        }
        g.fillStyle = '#3a2c20'; g.fillRect(12, sy, CW - 24, 7); g.fillStyle = 'rgba(0,0,0,0.35)'; g.fillRect(12, sy + 7, CW - 24, 5);
      }
    };
    const silhouette = (x, y, w, h, c) => { g.fillStyle = c; g.fillRect(x, y, w, h); };
    if (kind === 'BOOKS' || kind === 'RECORDS') shelves(3, top + 118, 62, 18, 44);
    else if (kind === 'COFFEE' || kind === 'RAMEN' || kind === 'BAKERY') {
      // a back bar: one shelf of jars and cups, a menu board, then tables and stools in front, darker
      shelves(1, top + 120, 0, 10, 26);
      g.fillStyle = '#141414'; g.fillRect(CW - 200, top + 20, 170, 80); g.fillStyle = 'rgba(255,250,235,0.8)';
      for (let k = 0; k < 6; k++) g.fillRect(CW - 188, top + 30 + k * 11, 60 + R() * 80, 3);
      if (kind === 'BAKERY') {      // a glass case of loaves and pastries
        g.fillStyle = 'rgba(210,225,225,0.35)'; g.fillRect(40, CH - 210, CW - 80, 90);
        for (let k = 0; k < 18; k++) { g.fillStyle = S.stock[Math.floor(R() * S.stock.length)]; g.beginPath(); g.ellipse(60 + k * 23, CH - 140 - (k % 2) * 36, 10, 7, 0, 0, 6.283); g.fill(); }
      }
      for (let k = 0; k < 3; k++) {
        const tx = 40 + k * 160 + R() * 30, fy = CH - 92;
        // floor contact shadows
        g.save(); g.shadowColor = 'transparent'; const fs = g.createRadialGradient(tx + 45, fy, 4, tx + 45, fy, 80); fs.addColorStop(0, 'rgba(0,0,0,0.35)'); fs.addColorStop(1, 'rgba(0,0,0,0)');
        g.fillStyle = fs; g.beginPath(); g.ellipse(tx + 45, fy, 80, 12, 0, 0, 6.283); g.fill(); g.restore();
        // a café table: round top seen a little from above, a pedestal, a cast foot
        g.fillStyle = '#1e1510'; g.fillRect(tx + 42, fy - 62, 6, 60); g.beginPath(); g.ellipse(tx + 45, fy - 2, 18, 4, 0, 0, 6.283); g.fill();
        const tg = g.createLinearGradient(0, fy - 74, 0, fy - 62); tg.addColorStop(0, '#7a5a3e'); tg.addColorStop(1, '#3a2818');
        g.fillStyle = tg; g.beginPath(); g.ellipse(tx + 45, fy - 68, 46, 8, 0, 0, 6.283); g.fill();
        g.fillStyle = '#2a1c12'; g.fillRect(tx - 1, fy - 68, 92, 5);
        // two bentwood chairs, backs toward the table's sides
        for (const [cxp, dir] of [[tx - 22, 1], [tx + 112, -1]]) {
          g.fillStyle = '#2b1e14';
          g.fillRect(cxp - 10, fy - 40, 3, 40); g.fillRect(cxp + 8, fy - 40, 3, 40);                         // legs
          g.beginPath(); g.ellipse(cxp, fy - 42, 15, 4, 0, 0, 6.283); g.fill();                                 // seat
          const bxp = cxp - dir * 13; g.fillRect(bxp - 2, fy - 86, 4, 44);                                      // back post
          g.lineWidth = 4; g.strokeStyle = '#2b1e14'; g.beginPath(); g.arc(bxp + dir * 9, fy - 80, 10, dir > 0 ? Math.PI : 0, dir > 0 ? 1.5 * Math.PI : -0.5 * Math.PI, dir < 0); g.stroke();
        }
        if (R() < 0.7) { g.fillStyle = '#f2ede4'; g.fillRect(tx + 24, fy - 82, 12, 12); g.fillStyle = S.stock[0]; g.fillRect(tx + 26, fy - 80, 8, 3); }   // a cup
        if (R() < 0.5) { g.fillStyle = '#e8e2d6'; g.fillRect(tx + 54, fy - 74, 22, 4); }                                                  // a plate
      }
      if (kind === 'RAMEN') {        // noren curtain and paper lanterns
        for (let k = 0; k < 5; k++) silhouette(150 + k * 44, top, 40, 70, k % 2 ? '#8f1d16' : '#a8261c');
        for (let k = 0; k < 4; k++) { g.fillStyle = '#f2d39a'; g.beginPath(); g.ellipse(70 + k * 120, top + 120, 14, 20, 0, 0, 6.283); g.fill(); }
      }
    } else if (kind === 'BIKES') {
      // bikes hung on the wall in two rows, a couple standing on the floor
      const bike = (x, y, r, c) => {
        g.strokeStyle = '#151515'; g.lineWidth = 4; g.beginPath(); g.arc(x, y, r, 0, 6.283); g.stroke(); g.beginPath(); g.arc(x + r * 2.6, y, r, 0, 6.283); g.stroke();
        g.strokeStyle = c; g.lineWidth = 5; g.beginPath(); g.moveTo(x, y); g.lineTo(x + r * 1.1, y - r * 0.9); g.lineTo(x + r * 2.3, y - r * 0.9); g.lineTo(x + r * 2.6, y); g.moveTo(x + r * 1.1, y - r * 0.9); g.lineTo(x + r * 1.3, y); g.lineTo(x + r * 2.6, y); g.stroke();
      };
      for (let k = 0; k < 4; k++) bike(40 + k * 120, top + 90, 16, S.stock[k % S.stock.length]);
      for (let k = 0; k < 3; k++) bike(60 + k * 150 + R() * 20, CH - 40, 26, S.stock[(k + 2) % S.stock.length]);
      g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(16, top + 170, CW - 32, 6);
      for (let k = 0; k < 14; k++) silhouette(30 + k * 33, top + 180, 18, 30, S.stock[Math.floor(R() * S.stock.length)]);   // helmets, bags
    } else if (kind === 'FLOWERS') {
      // tiered buckets of cut flowers, potted plants, a hanging basket or two
      for (let tier = 0; tier < 3; tier++) {
        const by = CH - 60 - tier * 70;
        silhouette(20 + tier * 30, by, CW - 40 - tier * 60, 10, '#5a4a3a');
        for (let x = 30 + tier * 30; x < CW - 40 - tier * 30; x += 26) {
          silhouette(x, by - 22, 20, 22, '#3c4a4c');
          for (let k = 0; k < 7; k++) { g.fillStyle = R() < 0.3 ? '#3f7a3a' : S.stock[Math.floor(R() * S.stock.length)]; g.beginPath(); g.arc(x + 4 + R() * 12, by - 26 - R() * 26, 4 + R() * 4, 0, 6.283); g.fill(); }
        }
      }
      for (let k = 0; k < 3; k++) { g.fillStyle = '#2f6a34'; g.beginPath(); g.arc(90 + k * 160, top + 60, 26, 0, 6.283); g.fill(); g.fillStyle = '#d6457a'; g.beginPath(); g.arc(80 + k * 160, top + 66, 6, 0, 6.283); g.fill(); }
    } else {
      // TAILOR: rails of jackets and shirts, a mannequin, folded stock on a table
      for (let r = 0; r < 2; r++) {
        const ry = top + 70 + r * 150; silhouette(20, ry, CW - 40, 4, '#8a8a88');
        let x = 26; while (x < CW - 40) { const w = 10 + R() * 8; g.fillStyle = S.stock[Math.floor(R() * S.stock.length)]; g.fillRect(x, ry + 4, w - 2, 70 + R() * 40); g.fillStyle = 'rgba(255,255,255,0.12)'; g.fillRect(x, ry + 4, 2, 60); x += w; }
      }
      g.fillStyle = '#c9c2b4'; g.beginPath(); g.ellipse(CW - 90, top + 120, 22, 40, 0, 0, 6.283); g.fill(); silhouette(CW - 92, top + 158, 4, 120, '#222');
    }
    // counter with a till, at one end
    const cx = R() < 0.5 ? 20 : CW - 250;
    const cg = g.createLinearGradient(0, CH - 118, 0, CH); cg.addColorStop(0, tone(S.counter, 1.15)); cg.addColorStop(1, tone(S.counter, 0.55));
    g.fillStyle = cg; g.fillRect(cx, CH - 118, 230, 118);
    g.save(); g.shadowColor = 'transparent';
    g.fillStyle = tone(S.counter, 1.45); g.fillRect(cx - 6, CH - 124, 242, 8);                       // the top, overhanging, catching the lamps
    g.fillStyle = 'rgba(0,0,0,0.3)'; g.fillRect(cx, CH - 116, 230, 4);
    for (let k = 0; k < 40; k++) { g.fillStyle = `rgba(0,0,0,${0.03 + R() * 0.05})`; g.fillRect(cx, CH - 112 + R() * 110, 230, 1); }   // grain
    g.restore();
    // a potted plant on the counter's far end
    const px = cx + (cx < 100 ? 20 : 190); g.fillStyle = '#b8754a'; g.fillRect(px - 9, CH - 146, 18, 22);
    for (let k = 0; k < 9; k++) { g.fillStyle = k % 3 ? '#3f7a3a' : '#2f5f2c'; g.beginPath(); g.ellipse(px + (R() - 0.5) * 26, CH - 152 - R() * 22, 5 + R() * 5, 9 + R() * 6, (R() - 0.5) * 1.6, 0, 6.283); g.fill(); }
    g.fillStyle = 'rgba(0,0,0,0.25)'; for (let k = 1; k < 4; k++) g.fillRect(cx + k * 57, CH - 106, 3, 106);
    g.fillStyle = '#1a1a1c'; g.fillRect(cx + 150, CH - 150, 44, 32); g.fillStyle = '#9fd0e0'; g.fillRect(cx + 155, CH - 146, 34, 18);
    // pendant lamps and their pools of light
    g.shadowColor = 'transparent'; g.shadowBlur = 0; g.shadowOffsetX = g.shadowOffsetY = 0;
    // the room's light: darker toward the corners and the floor, the ceiling line in shadow
    g.globalCompositeOperation = 'multiply';
    const vg = g.createRadialGradient(CW / 2, top + h * 0.4, 60, CW / 2, top + h * 0.45, CW * 0.75);
    vg.addColorStop(0, '#ffffff'); vg.addColorStop(1, '#8a8078'); g.fillStyle = vg; g.fillRect(0, top, CW, h);
    const cl = g.createLinearGradient(0, top, 0, top + 40); cl.addColorStop(0, '#6a625a'); cl.addColorStop(1, '#ffffff'); g.fillStyle = cl; g.fillRect(0, top, CW, 40);
    g.globalCompositeOperation = 'source-over';
    for (let k = 0; k < 3; k++) {
      const lx = 80 + k * 176 + (R() - 0.5) * 40, ly = top + 34;
      g.globalCompositeOperation = 'lighter';
      const rg = g.createRadialGradient(lx, ly + 10, 2, lx, ly + 40, 150); rg.addColorStop(0, 'rgba(255,214,150,0.45)'); rg.addColorStop(0.3, 'rgba(255,200,130,0.14)'); rg.addColorStop(1, 'rgba(255,200,130,0)');
      g.fillStyle = rg; g.fillRect(lx - 150, ly - 20, 300, 300);
      g.globalCompositeOperation = 'source-over';
      // cord, metal dome shade, the bulb glowing under its rim
      g.fillStyle = '#16140f'; g.fillRect(lx - 1, top, 2, 22);
      const sg = g.createLinearGradient(lx - 18, 0, lx + 18, 0); sg.addColorStop(0, '#1c1a17'); sg.addColorStop(0.4, '#4a463e'); sg.addColorStop(1, '#141210');
      g.fillStyle = sg; g.beginPath(); g.moveTo(lx - 5, ly - 12); g.lineTo(lx + 5, ly - 12); g.quadraticCurveTo(lx + 18, ly - 6, lx + 19, ly + 4); g.lineTo(lx - 19, ly + 4); g.quadraticCurveTo(lx - 18, ly - 6, lx - 5, ly - 12); g.fill();
      g.fillStyle = '#fff6dc'; g.beginPath(); g.ellipse(lx, ly + 4, 15, 3.5, 0, 0, 6.283); g.fill();
    }
    // film of grain so the flat fills read as surfaces
    const id = g.getImageData(x0, y0 + top, CW, h), dd = id.data;     // (image data ignores the transform)
    for (let k = 0; k < dd.length; k += 4) { const n = (R() - 0.5) * 14; dd[k] += n; dd[k + 1] += n; dd[k + 2] += n; }
    g.putImageData(id, x0, y0 + top);
    g.restore();
  });
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}
