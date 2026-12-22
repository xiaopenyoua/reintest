// Demo 06 · 星夜图书馆 / The Starlight Library
// A parchment-and-ink paper library: 22 projects sit as little stacks of books topped with an open pages-and-star,
// a great ledger and a glowing rose window stand at the back, lamps, ladders, globes and book carts fill the room.
import * as P2 from 'papercraft/lib/paperkit-2d.js';
import { createHarness } from 'papercraft/harness.js';
import { createLife } from 'papercraft/lib/paper-life.js';
import {
  ringLayout, paintPlaque, printChartGround, mountUI, paintUITheme, legendHTML, stateColor, isActive,
  roundRectPts, ellipsePts, starPts, fillStar, buildRock, buildBush, buildTuft, scatterDressing, FONT,
} from './core.js';

const D = P2.draw2;

const C = {
  ground: '#e6e2d8',
  wash: ['#edeae1', '#e2e0dc', '#e9e3da', '#dfe2e8', '#ece6dc'],
  chart: '#f4f0e6',
  chartFringe: 'rgba(255,252,240,0.85)',
  line: '#6b7c9b',
  star: '#3f6ec0',
  ink: '#2c3550',
  core: '#fcf8ee',
  cream: '#f2e8d4',
  exec: '#0f8fa3', session: '#6d4fc4', recent: '#2f62c9', idle: '#7a87a3',
  pass: '#3f9275', fail: '#c85a6e',
  plaque: '#f8f2e4', plaqueShade: '#ddd2bd',
  inkBlue: '#2e4266', inkTeal: '#1f6d80', inkViolet: '#5a48a8', inkDeep: '#232c48',
  wood: '#a47c55', woodDark: '#6f5238', woodLight: '#d4b088',
  stone: '#aab0bf', stoneDark: '#626b80', stoneLight: '#d9dce6',
  pane: '#ffd88c', paneDim: '#c2a676',
  paperGold: '#d9ab5e',
  glassBlue: '#4f7bd6', glassViolet: '#7b5ed6', glassTeal: '#2f9db0', glassCream: '#f3e3bd',
  plant: '#4f7d70', plantDark: '#345a50', plantLight: '#8eb3a2',
  surround: '#d6d2c8',
  tagPaper: '#f5efe0',
};

const H = createHarness({
  size: [1600, 900],
  ground: C.ground,
  stock: '#f3f0e6',
  bounds: { x0: -42, x1: 42, z0: -36, z1: 28 },
  view: { pitch: 46, dist: 56, target: [0, 1.5, 1.45], fov: 26 },
  testView: { dist: 19, target: [0, 2.0, 0] },
  focus: [0, 1.9, 1.45],
  light: { key: '#ffe0b8', keyIntensity: 2.95, keyDir: [-0.8, 0.95, 0.55], fill: '#e7d8d4', fillIntensity: 0.78, sky: '#fff0da', ground: '#b5aa9c', skyIntensity: 0.42, leak: '#9c6a3a', softness: 0.26, maxPenumbra: 1.4 },
  lens: { focusBand: 0.3, ramp: 0.3, maxBlur: 13, nearGain: 1.15, exposure: 0.85, tint: [1.02, 0.99, 0.98], contrast: 1.13, saturation: 0.98, greenDesat: 0.12,
    aoTint: '#4a3a2a', edgeLineColor: '#b8ad9c', haze: '#d8d1c4', hazeStart: 34, hazeEnd: 95, hazeAmount: 0.22, vignette: 0.035, vignetteColor: '#2a2018', shadowTint: '#3a2c22', shadowLift: 0.025 },
});
const { flags } = H;
document.body.style.background = C.surround;
if (new URLSearchParams(location.search).has('clean')) document.body.classList.add('clean');
paintUITheme(C);
document.getElementById('legend').innerHTML = legendHTML(C);
document.getElementById('summary').textContent = '2 个活跃 · 22 个项目星体';
const layout = ringLayout(H);

// ---------------------------------------------------------------- printed library floor
H.printGround((T) => {
  const { g, ppu, X, Z, rnd: r, torn, ribbon, line } = T;
  printChartGround(T, layout, C, {
    cx: 0, cz: 0.9, rx: 18.4, rz: 12.2, plateWash: '#faf6ec',
    compassAt: [-16.3, 5.9], compassR: 1.45, ringAlpha: 0.36, linkAlpha: 0.24,
    extra: (TT, { cx, cz, rx, rz }) => {
      // printed parquet floorboards clipped to the chart plate
      g.save();
      g.beginPath(); g.ellipse(X(cx), Z(cz), rx * 0.9 * ppu, rz * 0.9 * ppu, 0, 0, Math.PI * 2); g.clip();
      for (let i = 0; i < 170; i += 1) {
        const bx = cx + (r() - 0.5) * rx * 1.8, bz = cz + (r() - 0.5) * rz * 1.8;
        const bw = 1.0 + r() * 1.5, bh = 0.26;
        g.save();
        g.translate(X(bx), Z(bz));
        g.fillStyle = P2.rgba([C.woodLight, C.cream, C.wood][Math.floor(r() * 3)], 0.26);
        g.strokeStyle = P2.rgba(C.woodDark, 0.16); g.lineWidth = 0.035 * ppu;
        g.beginPath(); g.rect(-bw * 0.5 * ppu, -bh * 0.5 * ppu, bw * ppu, bh * ppu); g.fill(); g.stroke();
        g.restore();
      }
      g.restore();
      // an inked reading runner running from the front to the ledger
      const lx = (z) => Math.sin(z * 0.22 + 0.5) * 2.0;
      ribbon((z) => lx(z), 2.4, P2.rgba(C.glassBlue, 0.2), -19, 15, 0.22);
      ribbon((z) => lx(z) + 1.08, 0.14, P2.rgba(C.glassViolet, 0.4), -19, 15, 0.16);
      ribbon((z) => lx(z) - 1.08, 0.14, P2.rgba(C.glassViolet, 0.4), -19, 15, 0.16);
      for (let z = -17; z < 15; z += 1.2) {
        const x = lx(z);
        g.fillStyle = P2.rgba(C.paperGold, 0.5);
        g.beginPath(); g.arc(X(x), Z(z), 0.075 * ppu, 0, Math.PI * 2); g.fill();
      }
      // printed loose pages scattered over the floor
      for (let k = 0; k < 26; k += 1) {
        const a = r() * Math.PI * 2, rr = Math.sqrt(r()) * 0.9;
        const x = cx + Math.cos(a) * rx * rr, z = cz + Math.sin(a) * rz * rr;
        g.save();
        g.translate(X(x), Z(z)); g.rotate((r() - 0.5) * 1.4);
        g.fillStyle = P2.rgba(C.core, 0.86);
        g.strokeStyle = P2.rgba(C.line, 0.45); g.lineWidth = 0.035 * ppu;
        g.beginPath(); g.rect(-0.26 * ppu, -0.16 * ppu, 0.52 * ppu, 0.32 * ppu); g.fill(); g.stroke();
        g.strokeStyle = P2.rgba(C.ink, 0.25);
        for (let l = 0; l < 3; l += 1) { g.beginPath(); g.moveTo(-0.17 * ppu, (-0.08 + l * 0.07) * ppu); g.lineTo(0.17 * ppu, (-0.08 + l * 0.07) * ppu); g.stroke(); }
        g.restore();
      }
      // title cartouche at the back right, clear of the project rows
      torn(ellipsePts(14.6, -2.4, 2.3, 0.64, 26, r, 0.03), P2.rgba(C.ink, 0.32), P2.rgba(C.core, 0.4));
      g.save();
      g.fillStyle = P2.rgba(C.ink, 0.86);
      g.font = `italic 600 ${Math.round(0.32 * ppu)}px ${FONT}`;
      g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText('星夜典籍图 · STARLIGHT ATLAS', X(14.6), Z(-2.4) - 0.04 * ppu);
      g.font = `500 ${Math.round(0.18 * ppu)}px ${FONT}`;
      g.fillStyle = P2.rgba(C.line, 0.95);
      g.fillText('REINTEST LIBRARY · PLATE 06', X(14.6), Z(-2.4) + 0.29 * ppu);
      g.restore();
    },
  });
}, { ppu: 24, seed: 26 });

// ---------------------------------------------------------------- project pieces: book lanterns
const bookOutline = P2.roughen(P2.fromDrawing((g) => {
  D.rect(g, -1.5, 0, 3.0, 1.28, 0.2);
  D.rect(g, -0.98, 1.2, 1.96, 0.4, 0.07);
  D.rect(g, -0.86, 1.56, 1.72, 0.36, 0.06);
  D.rect(g, -0.74, 1.88, 1.48, 0.34, 0.06);
  D.poly(g, [[-0.95, 2.2], [0, 2.34], [0, 3.0], [-0.98, 2.82]]);
  D.poly(g, [[0.95, 2.2], [0, 2.34], [0, 3.0], [0.98, 2.82]]);
  D.rect(g, -0.07, 2.2, 0.14, 0.92, 0.03);
  D.rect(g, -0.04, 2.96, 0.08, 0.26, 0.02);
  D.ell(g, 0, 3.34, 0.17, 0.17);
}, { w: 3.44, h: 3.68, res: 64, name: 'book lantern' }), P2.rng(66), { amp: 0.008, step: 0.06 })
  .map(([x, y]) => [x, y < 0.03 ? 0 : y]);

function paintBookLantern(P, p) {
  const accent = stateColor(p, C);
  const active = isActive(p);
  const deep = P2.shade(accent, -0.24);
  P.gradient(P2.shade(C.plaque, 0.12), P2.shade(C.plaque, -0.08), 0.45);
  P.felt(0.7);
  // three books: spine bands, page block edges, tiny gilt titles
  const books = [
    { x: -0.96, y: 1.22, w: 1.92, h: 0.38, col: deep },
    { x: -0.84, y: 1.57, w: 1.68, h: 0.34, col: P2.mix(accent, C.inkBlue, 0.35) },
    { x: -0.72, y: 1.89, w: 1.46, h: 0.32, col: accent },
  ];
  books.forEach((b, i) => {
    P.layer(roundRectPts(b.x, b.y, b.w, b.h, 0.06), b.col, { depth: 0.9, rim: 0.4, shadow: 0.8, lip: 0.8 });
    P.layer(roundRectPts(b.x + b.w - 0.15, b.y + 0.05, 0.14, b.h - 0.1, 0.03), C.core, { depth: 0.45, lip: 0.55, shadow: 0.4 });
    P.draw((g) => {
      g.strokeStyle = P2.rgba(C.core, 0.45); g.lineWidth = 0.035;
      for (let l = 0; l < 2; l += 1) { g.beginPath(); g.moveTo(b.x + b.w - 0.12, b.y + 0.12 + l * 0.07); g.lineTo(b.x + b.w - 0.03, b.y + 0.12 + l * 0.07); g.stroke(); }
      g.fillStyle = C.paperGold;
      g.fillRect(b.x + 0.12, b.y + 0.1, 0.32, 0.055);
      g.fillRect(b.x + 0.12, b.y + b.h - 0.15, 0.32, 0.055);
    });
  });
  // open pages
  const pageL = [[-0.92, 2.23], [-0.04, 2.36], [-0.04, 2.96], [-0.95, 2.8]];
  const pageR = [[0.92, 2.23], [0.04, 2.36], [0.04, 2.96], [0.95, 2.8]];
  P.layer(pageL, P2.shade(C.core, -0.02), { depth: 0.95, rim: 0.4, shadow: 0.8, lip: 0.8 });
  P.layer(pageR, C.core, { depth: 0.95, rim: 0.4, shadow: 0.8, lip: 0.8 });
  P.draw((g) => {
    g.strokeStyle = P2.rgba(C.ink, 0.34); g.lineWidth = 0.035;
    for (let l = 0; l < 4; l += 1) {
      g.beginPath(); g.moveTo(-0.82, 2.36 + l * 0.11); g.lineTo(-0.12, 2.44 + l * 0.11); g.stroke();
      g.beginPath(); g.moveTo(0.82, 2.36 + l * 0.11); g.lineTo(0.12, 2.44 + l * 0.11); g.stroke();
    }
    g.fillStyle = P2.rgba(accent, 0.85);
    fillStar(g, -0.47, 2.72, 0.1, 4, 0.38);
    g.fillStyle = P2.rgba(C.paperGold, 0.9);
    fillStar(g, 0.47, 2.72, 0.1, 4, 0.38);
  });
  P.layer(roundRectPts(-0.06, 2.22, 0.12, 0.88, 0.04), deep, { depth: 0.6, lip: 0.65, shadow: 0.5 });
  // bookmark ribbon
  P.layer([[-0.12, 2.3], [0.0, 2.3], [-0.02, 1.96], [-0.08, 2.02]], C.paperGold, { depth: 0.5, lip: 0.7, shadow: 0.45 });
  // star finial
  const starShape = starPts(0, 3.34, 0.2, 4, 0.4);
  P.layer(starShape, active ? C.paperGold : P2.mix(C.paperGold, C.plaqueShade, 0.35), { depth: 0.7, rim: 0.4, shadow: 0.65, lip: 0.85 });
  if (active) P.glow((gc) => { gc.beginPath(); starShape.forEach(([px, py], i) => (i ? gc.lineTo(px, py) : gc.moveTo(px, py))); gc.closePath(); gc.fill(); });
  P.draw((g) => { g.fillStyle = P2.rgba(C.core, 0.9); fillStar(g, 0, 3.34, 0.08, 4, 0.4); });
  // nameplate
  paintPlaque(P, p, C, { x0: -1.4, y0: 0.05, x1: 1.4, y1: 1.23 });
  P.innerShade(P2.shade(C.ink, -0.08), { alpha: 0.15, blurPx: 8, dx: 0.012, dy: -0.018 });
}

function placeProject(it, override = {}) {
  const h = H.popup(bookOutline, (P) => paintBookLantern(P, it.p), {
    x: it.x, z: it.z, scale: it.scale * 0.86 * (override.scaleMul ?? 1), sway: 0.08, solid: 0.45 * it.scale, res: 1, ...override,
  });
  if (isActive(it.p)) {
    H.glowing(h.group);
    H.lamp(it.x, 2.8 * it.scale, it.z + 0.5, 0.6, 7 * it.scale);
  }
  return h;
}

// ---------------------------------------------------------------- landmark: rose window + great ledger
const windowOutline = P2.roughen(P2.fromDrawing((g) => {
  D.rect(g, -2.85, 0, 5.7, 0.4, 0.12);
  D.rect(g, -2.45, 0.34, 4.9, 3.2, 0.1);
  D.ell(g, 0, 3.54, 2.45, 2.45);
}, { w: 5.9, h: 6.15, res: 76, name: 'rose window' }), P2.rng(67), { amp: 0.008, step: 0.06 })
  .map(([x, y]) => [x, y < 0.03 ? 0 : y]);

function paintWindow(P) {
  P.gradient(C.inkBlue, C.inkDeep, 0.5);
  P.felt(0.65);
  // stone base
  P.layer(roundRectPts(-2.8, 0.04, 5.6, 0.36, 0.1), C.stone, { depth: 0.8, rim: 0.4, shadow: 0.75, lip: 0.7 });
  P.marks('brick', { color: P2.rgba(C.stoneDark, 0.5), alpha: 0.5, size: 0.09, density: 0.85, region: { x0: -2.6, x1: 2.6, y0: 0.07, y1: 0.36 } });
  // stone frame + night glass field
  const arch = [...roundRectPts(-2.45, 0.34, 4.9, 3.4, 0.12), ...ellipsePts(0, 3.6, 2.45, 2.45, 40)];
  P.layer(arch, C.stoneLight, { depth: 0.9, rim: 0.45, shadow: 0.8, lip: 0.8 });
  const glass = [...roundRectPts(-2.1, 0.58, 4.2, 3.15, 0.1), ...ellipsePts(0, 3.6, 2.1, 2.1, 40)];
  P.layer(glass, C.inkBlue, { depth: 0.8, rim: 0.3, shadow: 0.6, lip: 0.8 });
  P.draw((g) => {
    // glowing night sky inside the window
    const sky = g.createLinearGradient(0, 0.7, 0, 5.6);
    sky.addColorStop(0, P2.rgba(C.glassViolet, 0.85));
    sky.addColorStop(0.55, P2.rgba(C.inkBlue, 0.9));
    sky.addColorStop(1, P2.rgba(C.glassTeal, 0.8));
    g.fillStyle = sky;
    g.beginPath(); g.rect(-2.06, 0.62, 4.12, 3.12); g.fill();
    g.beginPath(); g.arc(0, 3.6, 2.06, 0, Math.PI * 2); g.fill();
    // radial tracery in the rose
    g.strokeStyle = P2.rgba(C.stoneLight, 0.85); g.lineWidth = 0.075;
    g.beginPath(); g.arc(0, 3.6, 2.06, 0, Math.PI * 2); g.stroke();
    for (let i = 0; i < 12; i += 1) {
      const a = (i / 12) * Math.PI * 2;
      g.beginPath(); g.moveTo(Math.cos(a) * 0.86, 3.6 + Math.sin(a) * 0.86); g.lineTo(Math.cos(a) * 2.02, 3.6 + Math.sin(a) * 2.02); g.stroke();
    }
    g.beginPath(); g.arc(0, 3.6, 0.86, 0, Math.PI * 2); g.stroke();
    // coloured glass petals between tracery
    const cols = [C.glassBlue, C.glassViolet, C.glassTeal, C.glassCream];
    for (let i = 0; i < 12; i += 1) {
      const a = (i / 12) * Math.PI * 2 + 0.13;
      g.fillStyle = P2.rgba(cols[i % cols.length], 0.66);
      g.beginPath(); g.moveTo(Math.cos(a) * 1.0, 3.6 + Math.sin(a) * 1.0);
      g.lineTo(Math.cos(a + 0.44) * 1.95, 3.6 + Math.sin(a + 0.44) * 1.95);
      g.lineTo(Math.cos(a + 0.5) * 0.9, 3.6 + Math.sin(a + 0.5) * 0.9);
      g.closePath(); g.fill();
    }
    // lower lancet panes
    for (const [lx, col] of [[-1.55, C.glassBlue], [-0.55, C.glassTeal], [0.55, C.glassBlue], [1.55, C.glassViolet]]) {
      g.fillStyle = P2.rgba(col, 0.5);
      g.beginPath(); g.rect(lx - 0.4, 2.62, 0.8, 0.86); g.fill();
      g.strokeStyle = P2.rgba(C.stoneLight, 0.75); g.lineWidth = 0.065;
      g.strokeRect(lx - 0.4, 2.62, 0.8, 0.86);
    }
    // mullions
    g.strokeStyle = P2.rgba(C.stoneLight, 0.85); g.lineWidth = 0.08;
    for (const lx of [-1.06, 0, 1.06]) { g.beginPath(); g.moveTo(lx, 0.62); g.lineTo(lx, 2.5); g.stroke(); }
    g.beginPath(); g.moveTo(-2.06, 2.52); g.lineTo(2.06, 2.52); g.stroke();
    // central star
    g.fillStyle = C.paperGold; fillStar(g, 0, 3.6, 0.6, 4, 0.4);
    g.fillStyle = C.core; fillStar(g, 0, 3.6, 0.26, 4, 0.4);
    g.fillStyle = P2.rgba(C.core, 0.85);
    const rr = P2.rng(611);
    for (let s = 0; s < 26; s += 1) {
      const sx = -2.0 + rr() * 4.0, sy = 0.75 + rr() * 4.6;
      if (sy > 2.55 && Math.hypot(sx, sy - 3.6) > 1.95) continue;
      g.beginPath(); g.arc(sx, sy, 0.04 + rr() * 0.04, 0, Math.PI * 2); g.fill();
    }
  });
  P.glow((gc) => { gc.beginPath(); gc.arc(0, 3.6, 1.1, 0, Math.PI * 2); gc.fill(); });
  P.text('REINTEST · 星夜图书馆', 0, 1.66, { size: 0.3, color: P2.rgba(C.core, 0.94), weight: 600, font: FONT, maxWidth: 3.4 });
  P.innerShade(P2.shade(C.inkDeep, -0.4), { alpha: 0.25, blurPx: 9 });
}

const ledgerOutline = P2.roughen(P2.fromDrawing((g) => {
  D.rect(g, -1.75, 0, 3.5, 0.5, 0.12);
  D.rect(g, -0.5, 0.45, 1.0, 1.15, 0.08);
  D.poly(g, [[0, 1.62], [-3.3, 1.98], [-3.05, 3.75], [0, 3.28]]);
  D.poly(g, [[0, 1.62], [3.3, 1.98], [3.05, 3.75], [0, 3.28]]);
  D.rect(g, -0.13, 1.6, 0.26, 1.74, 0.05);
  D.rect(g, -0.05, 3.26, 0.1, 0.58, 0.04);
  D.ell(g, 0, 4.08, 0.3, 0.3);
}, { w: 7.05, h: 4.65, res: 84, name: 'great ledger' }), P2.rng(68), { amp: 0.008, step: 0.06 })
  .map(([x, y]) => [x, y < 0.03 ? 0 : y]);

function paintLedger(P) {
  P.gradient(P2.shade(C.plaque, 0.12), P2.shade(C.plaque, -0.09), 0.45);
  P.felt(0.7);
  // stone plinth + pedestal
  P.layer(roundRectPts(-1.72, 0.04, 3.44, 0.46, 0.1), C.stone, { depth: 0.85, rim: 0.4, shadow: 0.8, lip: 0.75 });
  P.marks('brick', { color: P2.rgba(C.stoneDark, 0.55), alpha: 0.5, size: 0.09, density: 0.9, region: { x0: -1.55, x1: 1.55, y0: 0.08, y1: 0.46 } });
  P.layer(roundRectPts(-0.48, 0.46, 0.96, 1.15, 0.08), C.inkBlue, { depth: 0.9, rim: 0.4, shadow: 0.8, lip: 0.8 });
  P.marks('stripe', { color: P2.rgba(C.paperGold, 0.5), alpha: 0.45, size: 0.1, density: 0.8, region: { x0: -0.42, x1: 0.42, y0: 0.6, y1: 1.5 }, angle: Math.PI / 2 });
  P.text('星图典籍', 0, 0.95, { size: 0.34, color: C.paperGold, weight: 700, font: FONT, maxWidth: 0.9 });
  // page block edges (stacked paper sheets peeking under the open pages)
  P.layer([[-3.32, 1.94], [0, 1.58], [3.32, 1.94], [3.15, 2.12], [0, 1.8], [-3.15, 2.12]], C.plaqueShade, { depth: 0.65, lip: 0.5, shadow: 0.6 });
  // left and right pages
  P.layer([[0, 1.62], [-3.3, 1.98], [-3.05, 3.75], [0, 3.28]], P2.shade(C.core, -0.02), { depth: 1.0, rim: 0.45, shadow: 0.9, lip: 0.85 });
  P.layer([[0, 1.62], [3.3, 1.98], [3.05, 3.75], [0, 3.28]], C.core, { depth: 1.0, rim: 0.45, shadow: 0.9, lip: 0.85 });
  P.draw((g) => {
    g.strokeStyle = P2.rgba(C.ink, 0.32); g.lineWidth = 0.05;
    // ruled lines + constellation diagram on the left page
    for (let l = 0; l < 5; l += 1) { g.beginPath(); g.moveTo(-2.86 + l * 0.05, 2.3 + l * 0.24); g.lineTo(-0.4, 2.18 + l * 0.24); g.stroke(); }
    g.strokeStyle = P2.rgba(C.inkBlue, 0.6); g.lineWidth = 0.06;
    const pts = [[0.55, 2.5], [1.25, 2.84], [1.9, 2.62], [2.45, 3.14], [1.7, 3.36], [1.05, 3.2]];
    g.beginPath(); pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.closePath(); g.stroke();
    g.fillStyle = C.glassViolet; for (const [x, y] of pts) { g.beginPath(); g.arc(x, y, 0.095, 0, Math.PI * 2); g.fill(); }
    g.fillStyle = P2.rgba(C.ink, 0.34);
    for (let l = 0; l < 4; l += 1) { g.beginPath(); g.moveTo(0.42, 2.22 + l * 0.3); g.lineTo(2.8, 2.42 + l * 0.3); g.stroke(); }
    // page corner curls
    g.strokeStyle = P2.rgba(C.line, 0.5); g.lineWidth = 0.045;
    g.beginPath(); g.moveTo(-2.98, 3.64); g.quadraticCurveTo(-2.8, 3.3, -2.52, 3.42); g.stroke();
    g.beginPath(); g.moveTo(2.98, 3.64); g.quadraticCurveTo(2.8, 3.3, 2.52, 3.42); g.stroke();
  });
  // spine
  P.layer(roundRectPts(-0.14, 1.6, 0.28, 1.74, 0.06), C.inkBlue, { depth: 0.75, rim: 0.35, shadow: 0.65, lip: 0.7 });
  P.draw((g) => { g.fillStyle = C.paperGold; for (let l = 0; l < 3; l += 1) g.fillRect(-0.1, 1.85 + l * 0.45, 0.2, 0.07); });
  // glowing star finial
  const starShape = starPts(0, 4.08, 0.34, 4, 0.4);
  P.layer(starShape, C.paperGold, { depth: 0.75, rim: 0.4, shadow: 0.7, lip: 0.85 });
  P.glow((gc) => { gc.beginPath(); gc.arc(0, 4.08, 0.75, 0, Math.PI * 2); gc.fill(); });
  P.draw((g) => { g.fillStyle = C.core; fillStar(g, 0, 4.08, 0.14, 4, 0.4); });
  P.innerShade(P2.shade(C.ink, -0.05), { alpha: 0.15, blurPx: 9 });
}

function buildLandmark() {
  const win = H.popup(windowOutline, paintWindow, { x: -4.4, z: -5.8, scale: 0.94, sway: 0.02, solid: 0.8, cross: true });
  H.glowing(win.group);
  const book = H.popup(ledgerOutline, paintLedger, { x: 0, z: -3.9, scale: 0.92, sway: 0.02, solid: 0.9, cross: true });
  H.glowing(book.group);
  H.lamp(0, 3.0, -2.8, 1.0, 11);
  H.lamp(-4.4, 3.8, -5.2, 0.5, 8);
}

// ---------------------------------------------------------------- dressing
function buildBookStack(x, z, r, o = {}) {
  const scale = o.scale ?? 1;
  const cols = [C.inkBlue, C.inkTeal, C.inkViolet, C.glassBlue, C.glassTeal];
  const c1 = cols[Math.floor(r() * cols.length)], c2 = cols[Math.floor(r() * cols.length)];
  const pts = P2.roughen(P2.fromDrawing((g) => {
    D.rect(g, -0.9, 0, 1.8, 0.36, 0.06);
    D.rect(g, -0.78, 0.34, 1.6, 0.34, 0.06);
    D.rect(g, -0.66, 0.66, 1.32, 0.32, 0.06);
    D.rect(g, -0.48, 0.96, 0.96, 0.86, 0.05);
  }, { w: 2.0, h: 1.9, res: 54, name: 'book stack' }), r, { amp: 0.008, step: 0.06 }).map(([px, py]) => [px, py < 0.03 ? 0 : py]);
  const paint = (P) => {
    P.gradient(P2.shade(C.plaque, 0.1), C.woodLight, 0.45); P.felt(0.65);
    P.layer(roundRectPts(-0.88, 0.04, 1.76, 0.34, 0.06), c1, { depth: 0.85, rim: 0.4, shadow: 0.75, lip: 0.8 });
    P.layer(roundRectPts(-0.76, 0.36, 1.56, 0.32, 0.06), P2.mix(c2, C.inkBlue, 0.3), { depth: 0.85, rim: 0.4, shadow: 0.75, lip: 0.8 });
    P.layer(roundRectPts(-0.64, 0.66, 1.28, 0.3, 0.06), c2, { depth: 0.85, rim: 0.4, shadow: 0.75, lip: 0.8 });
    P.draw((g) => {
      for (const [by, bw] of [[0.17, 0.8], [0.48, 0.78], [0.77, 0.74]]) {
        g.fillStyle = P2.rgba(C.core, 0.75);
        g.fillRect(-bw * 0.5, by - 0.05, bw, 0.1);
        g.strokeStyle = P2.rgba(C.line, 0.6); g.lineWidth = 0.03;
        g.beginPath(); g.moveTo(-bw * 0.5, by - 0.02); g.lineTo(bw * 0.5, by - 0.02); g.stroke();
      }
    });
    // upright book with star on the cover
    P.layer(roundRectPts(-0.46, 0.98, 0.92, 0.82, 0.05), C.plaque, { depth: 0.9, rim: 0.4, shadow: 0.8, lip: 0.8 });
    P.layer(roundRectPts(-0.46, 0.98, 0.2, 0.82, 0.05), c1, { depth: 0.55, lip: 0.6, shadow: 0.5 });
    P.draw((g) => { g.fillStyle = C.paperGold; fillStar(g, 0.14, 1.4, 0.18, 4, 0.4); });
    P.innerShade(P2.shade(C.ink, -0.05), { alpha: 0.16, blurPx: 7 });
  };
  return H.popup(pts, paint, { x, z, scale, yaw: (r() - 0.5) * 0.5, sway: 0, solid: 0.4 * scale });
}

function buildReadingLamp(x, z, r, o = {}) {
  const scale = o.scale ?? 1;
  const pts = P2.fromDrawing((g) => {
    D.rect(g, -0.42, 0, 0.84, 0.26, 0.08);
    D.rect(g, -0.07, 0.22, 0.14, 2.3, 0.04);
    D.poly(g, [[-0.52, 2.52], [0.52, 2.52], [0.34, 3.12], [-0.34, 3.12]]);
    D.rect(g, -0.4, 3.08, 0.8, 0.14, 0.06);
  }, { w: 1.25, h: 3.35, res: 56, name: 'reading lamp' });
  const paint = (P) => {
    P.gradient(C.paperGold, P2.shade(C.woodDark, 0.1), 0.45); P.felt(0.6);
    P.layer(roundRectPts(-0.4, 0.04, 0.8, 0.22, 0.07), C.inkBlue, { depth: 0.65, lip: 0.55, shadow: 0.65 });
    P.layer(roundRectPts(-0.06, 0.26, 0.12, 2.26, 0.04), C.paperGold, { depth: 0.7, lip: 0.7, shadow: 0.65 });
    const shade = [[-0.5, 2.52], [0.5, 2.52], [0.32, 3.1], [-0.32, 3.1]];
    P.layer(shade, C.pane, { depth: 0.8, rim: 0.4, shadow: 0.75, lip: 0.8 });
    P.glow((gc) => { gc.beginPath(); shade.forEach(([px, py], i) => (i ? gc.lineTo(px, py) : gc.moveTo(px, py))); gc.closePath(); gc.fill(); });
    P.marks('tick', { color: P2.rgba(C.paperGold, 0.55), alpha: 0.45, size: 0.09, density: 0.8, region: { x0: -0.32, x1: 0.32, y0: 2.56, y1: 3.06 }, angle: Math.PI / 2 });
    P.layer(roundRectPts(-0.38, 3.06, 0.76, 0.12, 0.05), C.woodDark, { depth: 0.5, lip: 0.5, shadow: 0.5 });
  };
  const h = H.popup(pts, paint, { x, z, scale, sway: 0.05, solid: 0.3 * scale });
  H.glowing(h.group);
  H.lamp(x, 2.75 * scale, z, 0.6, 7.5 * scale);
  return h;
}

function buildLadder(x, z, r, o = {}) {
  const scale = o.scale ?? 1;
  const pts = P2.fromDrawing((g) => {
    D.rect(g, -0.7, 0, 0.16, 3.3, 0.05);
    D.rect(g, 0.54, 0, 0.16, 3.3, 0.05);
    for (let k = 0; k < 5; k += 1) D.rect(g, -0.56, 0.5 + k * 0.56, 1.1, 0.12, 0.05);
  }, { w: 1.6, h: 3.4, res: 52, name: 'library ladder' });
  const paint = (P) => {
    P.gradient(C.woodLight, C.wood, 0.45); P.felt(0.6);
    P.marks('hatch', { color: P2.rgba(C.woodDark, 0.45), alpha: 0.4, size: 0.07, density: 0.7, angle: 1.5 });
    P.layer(roundRectPts(-0.62, 2.94, 1.24, 0.14, 0.05), C.inkBlue, { depth: 0.5, lip: 0.6, shadow: 0.5 });
  };
  return H.popup(pts, paint, { x, z, scale, yaw: (r() - 0.5) * 0.3, sway: 0, solid: 0.35 * scale });
}

function buildGlobe(x, z, r, o = {}) {
  const scale = o.scale ?? 1;
  const pts = P2.fromDrawing((g) => {
    D.rect(g, -0.56, 0, 1.12, 0.24, 0.07);
    D.rect(g, -0.1, 0.22, 0.2, 0.5, 0.04);
    D.ell(g, 0, 1.52, 0.86, 0.86);
  }, { w: 1.9, h: 2.5, res: 56, name: 'star globe' });
  const paint = (P) => {
    P.gradient(P2.shade(C.plaque, 0.1), C.woodLight, 0.4); P.felt(0.6);
    P.layer(roundRectPts(-0.54, 0.04, 1.08, 0.22, 0.07), C.inkBlue, { depth: 0.65, lip: 0.55, shadow: 0.65 });
    P.layer(roundRectPts(-0.09, 0.24, 0.18, 0.48, 0.04), C.paperGold, { depth: 0.6, lip: 0.6, shadow: 0.55 });
    const orb = ellipsePts(0, 1.52, 0.84, 0.84, 36);
    P.layer(orb, C.glassBlue, { depth: 0.9, rim: 0.4, shadow: 0.8, lip: 0.85 });
    P.draw((g) => {
      g.strokeStyle = P2.rgba(C.core, 0.55); g.lineWidth = 0.04;
      g.beginPath(); g.ellipse(0, 1.52, 0.84, 0.32, 0, 0, Math.PI * 2); g.stroke();
      g.beginPath(); g.ellipse(0, 1.52, 0.36, 0.84, 0, 0, Math.PI * 2); g.stroke();
      g.beginPath(); g.moveTo(-0.84, 1.52); g.lineTo(0.84, 1.52); g.stroke();
      g.fillStyle = P2.rgba(C.core, 0.8);
      const rr = P2.rng(612);
      for (let s = 0; s < 12; s += 1) { const a = rr() * Math.PI * 2, d = Math.sqrt(rr()) * 0.72; g.beginPath(); g.arc(Math.cos(a) * d, 1.52 + Math.sin(a) * d, 0.045, 0, Math.PI * 2); g.fill(); }
      g.fillStyle = C.paperGold; fillStar(g, 0.32, 1.82, 0.15, 4, 0.4);
    });
    // brass meridian ring
    P.draw((g) => { g.strokeStyle = C.paperGold; g.lineWidth = 0.07; g.beginPath(); g.arc(0, 1.52, 0.94, -1.2, 1.2); g.stroke(); });
    P.innerShade(P2.shade(C.inkBlue, -0.5), { alpha: 0.22, blurPx: 7 });
  };
  return H.popup(pts, paint, { x, z, scale, yaw: (r() - 0.5) * 0.5, sway: 0, solid: 0.35 * scale });
}

function buildPottedPlant(x, z, r, o = {}) {
  const scale = o.scale ?? 1;
  const pts = P2.roughen(P2.fromDrawing((g) => {
    D.rect(g, -0.42, 0, 0.84, 0.74, 0.09);
    D.ell(g, -0.26, 1.12, 0.32, 0.48);
    D.ell(g, 0.24, 1.2, 0.34, 0.52);
    D.ell(g, 0, 1.56, 0.3, 0.46);
  }, { w: 1.15, h: 2.15, res: 54, name: 'potted plant' }), r, { amp: 0.01, step: 0.06 }).map(([px, py]) => [px, py < 0.03 ? 0 : py]);
  const paint = (P) => {
    P.gradient(P2.shade(C.plaque, 0.1), C.woodLight, 0.45); P.felt(0.65);
    P.layer(roundRectPts(-0.4, 0.04, 0.8, 0.68, 0.08), C.inkTeal, { depth: 0.75, rim: 0.35, shadow: 0.7, lip: 0.75 });
    P.marks('stripe', { color: P2.rgba(C.paperGold, 0.5), alpha: 0.45, size: 0.1, density: 0.8, region: { x0: -0.34, x1: 0.34, y0: 0.12, y1: 0.62 }, angle: Math.PI / 2 });
    P.layer((g) => { g.beginPath(); g.ellipse(-0.22, 1.24, 0.28, 0.4, -0.25, 0, Math.PI * 2); g.fill(); g.beginPath(); g.ellipse(0.22, 1.32, 0.3, 0.44, 0.25, 0, Math.PI * 2); g.fill(); g.beginPath(); g.ellipse(0, 1.64, 0.26, 0.38, 0, 0, Math.PI * 2); g.fill(); }, C.plant, { depth: 0.85, rim: 0.4, shadow: 0.75, lip: 0.8 });
    P.marks('leaf', { color: P2.rgba(C.plantDark, 0.55), alpha: 0.5, size: 0.09, density: 0.8 });
    P.marks('leaf', { color: P2.rgba(C.plantLight, 0.7), alpha: 0.45, size: 0.075, density: 0.6, angle: 0.7 });
  };
  return H.popup(pts, paint, { x, z, scale, sway: 0.2, solid: 0.35 * scale });
}

// ---------------------------------------------------------------- build
function buildWorld() {
  buildLandmark();
  layout.items.forEach((it) => placeProject(it));
  const avoid = (x, z, m = 0) =>
    layout.items.some((it) => Math.hypot(x - it.x, z - it.z) < 2.0 + m) ||
    Math.hypot(x, z + 3.9) < 4.6 + m ||
    Math.hypot(x, z + 6.6) < 3.4 + m;
  const kinds = [
    { name: 'stack', build: (x, z, r, o) => buildBookStack(x, z, r, o) },
    { name: 'lamp', build: (x, z, r, o) => buildReadingLamp(x, z, r, o) },
    { name: 'ladder', build: (x, z, r, o) => buildLadder(x, z, r, o) },
    { name: 'globe', build: (x, z, r, o) => buildGlobe(x, z, r, o) },
    { name: 'plant', build: (x, z, r, o) => buildPottedPlant(x, z, r, o) },
    { name: 'tuft', build: (x, z, r, o) => buildTuft(H, C, x, z, r, { scale: (o.scale ?? 1) * (0.66 + r() * 0.24), col: C.plant, accent: [C.glassViolet, C.glassBlue, C.paperGold][Math.floor(r() * 3)] }) },
    { name: 'rock', build: (x, z, r, o) => buildRock(H, C, x, z, r, { scale: (o.scale ?? 1) * (0.5 + r() * 0.22), col: C.stone }) },
  ];
  const rng = P2.rng(266);
  scatterDressing(H, { rng, avoid, kinds, spacing: 3.45, groupMin: 2, groupMax: 4 });
  // deliberate pieces flanking the ledger, clear of the three rows
  buildBookStack(-8.2, -2.6, rng, { scale: 1.35 });
  buildBookStack(8.4, -2.6, rng, { scale: 1.25 });
  buildReadingLamp(-4.6, -2.5, rng, { scale: 0.95 });
  buildReadingLamp(4.6, -2.5, rng, { scale: 0.95 });
  buildLadder(-11.6, -2.3, rng, { scale: 0.92 });
  buildGlobe(11.4, -2.3, rng, { scale: 0.95 });
  // foreground: low blurred book stacks + plants along the bottom corners
  const fr = P2.rng(366);
  for (const sx of [-1.06, 1.06]) {
    const p = H.groundAt(sx, -1.03);
    if (p) buildBookStack(p.x, p.z + 4.0, fr, { scale: 1.7, res: 0.75 });
  }
  for (const [sx, dz] of [[-0.62, 6.5], [0.0, 5.9], [0.62, 6.5]]) {
    const p = H.groundAt(sx, -1.03);
    if (p) buildPottedPlant(p.x + (fr() - 0.5), p.z + dz, fr, { scale: 1.4, res: 0.75 });
  }
}

if (flags.TEST) {
  placeProject({ ...layout.items[18], x: -1.3, z: 0.7 });
  buildBookStack(2.5, 0.9, P2.rng(8), { scale: 0.9 });
  buildReadingLamp(0.6, 1.9, P2.rng(9), { scale: 0.8 });
} else {
  buildWorld();
}

// ---------------------------------------------------------------- life: dust motes, drifting pages, lamp sparks
const life = createLife({ scene: H.scene, camera: H.camera, heroHeight: H.heroHeight, seed: 66, wind: [0.5, 0.25], box: { w: 30, d: 24, h: 7 } });
life.fallers({ count: 14, cut: 'flake', colors: [C.core, C.plaque, C.glassCream, C.glassViolet], size: [0.14, 0.2], fall: [0.2, 0.38], sway: 0.7, tumble: 1.2, land: 9, day: 1, night: 0.4 });
life.flyers({ count: 14, colors: [C.pane, C.paperGold, C.core], size: 0.08, roam: 1.9, height: [0.5, 1.6], glow: 0.9, day: 0.8, night: 0.6 });
life.motes({ count: 26, colors: ['#fff3d0', C.glassBlue], size: [0.03, 0.055], speed: [0.1, 0.26], height: [0.4, 3.2], rise: 0.04, glow: 0.5, day: 1, night: 0.6 });
life.reset(H.target);
H.onStep((t, dt) => life.update(dt, H.target));
H.onRestart(() => life.reset(H.target));

H.start();
mountUI();
