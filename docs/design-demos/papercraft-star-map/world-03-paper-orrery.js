// Demo 03 · 纸艺太阳系 / The Paper Orrery
// A daylight paper orrery on a printed celestial plate: 22 projects are ringed paper planets on pedestals,
// with a raised sun, a launched paper rocket and a field of craters, crystals and antenna posts.
import * as P2 from 'papercraft/lib/paperkit-2d.js';
import { createHarness } from 'papercraft/harness.js';
import { createLife } from 'papercraft/lib/paper-life.js';
import {
  ringLayout, paintPlaque, printChartGround, mountUI, paintUITheme, legendHTML, stateColor, isActive,
  roundRectPts, starPts, fillStar, buildRock, buildBush, buildTuft, scatterDressing, foregroundCards, FONT,
} from './core.js';

const D = P2.draw2;

const C = {
  ground: '#e6e3da',
  wash: ['#eeece5', '#e1e6ee', '#ebe6f0', '#dfe5ec', '#eae8e0'],
  chart: '#f2efe7',
  chartFringe: 'rgba(255,251,238,0.82)',
  line: '#6c7fa2',
  star: '#4472c0',
  ink: '#2e3a52',
  core: '#fbf8ee',
  cream: '#f4eedc',
  exec: '#0f8fa3', session: '#6d4fc4', recent: '#2f62c9', idle: '#7d8aa3',
  pass: '#3f9275', fail: '#c85a6e',
  plaque: '#f7f1e3', plaqueShade: '#dcd0b8',
  stone: '#aab2c4', stoneDark: '#67718a', stoneLight: '#d6dbe7',
  gold: '#dcb26c', goldLight: '#f0d9a8', goldDark: '#a97e3f',
  wood: '#b08a60', woodDark: '#7c5c3c', woodLight: '#d8b486',
  teal: '#4f928c', tealDark: '#346965',
  violet: '#7a69b0', blue: '#5f88c7', sky: '#a9c2e6',
  pane: '#ffd98c', paneDim: '#c2a06c',
  roof: '#6f7fb5', roofDark: '#4c5a86', roofLight: '#9aa8d2',
  surround: '#d8d5cc',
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
  light: { key: '#ffdcb2', keyIntensity: 3.0, keyDir: [-0.8, 0.95, 0.55], fill: '#f2dcc2', fillIntensity: 0.8, sky: '#fff0da', ground: '#b3a898', skyIntensity: 0.42, leak: '#a0602c', softness: 0.26, maxPenumbra: 1.4 },
  lens: { focusBand: 0.3, ramp: 0.3, maxBlur: 13, nearGain: 1.15, exposure: 0.84, tint: [1.02, 0.99, 0.98], contrast: 1.13, saturation: 0.98, greenDesat: 0.08,
    aoTint: '#5a3a22', edgeLineColor: '#b7aa98', haze: '#d6d0c4', hazeStart: 34, hazeEnd: 95, hazeAmount: 0.24, vignette: 0.035, vignetteColor: '#2a2018', shadowTint: '#3a2c22', shadowLift: 0.025 },
});
const { flags } = H;
document.body.style.background = C.surround;
if (new URLSearchParams(location.search).has('clean')) document.body.classList.add('clean');
paintUITheme(C);
document.getElementById('legend').innerHTML = legendHTML(C);
document.getElementById('summary').textContent = '2 个活跃 · 22 个项目星体';
const rnd = P2.rng(131);
const layout = ringLayout(H);

const circlePts = (cx, cy, r, n = 48) => Array.from({ length: n }, (_, i) => { const a = (i / n) * Math.PI * 2; return [cx + Math.cos(a) * r, cy + Math.sin(a) * r]; });

// ---------------------------------------------------------------- printed celestial plate
H.printGround((T) => {
  const { g, ppu, X, Z, rnd: r, torn } = T;
  printChartGround(T, layout, C, {
    cx: 0, cz: 0.9, rx: 18.4, rz: 12.2, plateWash: '#f6f3e9',
    compassAt: [-16.3, 5.9], compassR: 1.45, ringAlpha: 0.42, linkAlpha: 0.28,
    extra: (TT, { cx, cz, rx, rz }) => {
      // printed craters scattered over the plate
      const craters = [[-13.2, 6.8, 0.9], [12.8, 6.4, 1.1], [-7.8, 9.6, 0.6], [8.8, 9.4, 0.75], [14.6, 2.0, 0.65], [-15.2, 1.8, 0.8], [3.6, 10.4, 0.55]];
      for (const [x, z, rr] of craters) {
        g.save();
        g.strokeStyle = P2.rgba(C.line, 0.45); g.lineWidth = 0.06 * ppu;
        g.fillStyle = P2.rgba(C.stone, 0.22);
        g.beginPath(); g.ellipse(X(x), Z(z), rr * ppu, rr * 0.72 * ppu, 0.2, 0, Math.PI * 2); g.fill(); g.stroke();
        g.strokeStyle = P2.rgba(C.core, 0.55);
        g.beginPath(); g.ellipse(X(x) - 0.1 * ppu, Z(z) - 0.08 * ppu, rr * 0.7 * ppu, rr * 0.48 * ppu, 0.2, Math.PI * 0.9, Math.PI * 1.7); g.stroke();
        g.restore();
      }
      // printed comet trails: dotted arcs across the plate
      for (const [x0, z0, x1, z1, col] of [[-16, 8.6, -8.2, 10.6, C.blue], [10.5, -5.8, 16.8, -1.2, C.violet], [5.2, 11.2, 12.6, 9.6, C.teal]]) {
        g.save(); g.strokeStyle = P2.rgba(col, 0.4); g.lineWidth = 0.06 * ppu; g.setLineDash([0.16 * ppu, 0.3 * ppu]);
        g.beginPath(); g.moveTo(X(x0), Z(z0)); g.quadraticCurveTo(X((x0 + x1) / 2 + 1.5), Z((z0 + z1) / 2 - 1.4), X(x1), Z(z1)); g.stroke(); g.restore();
      }
      // small printed stars in drifts / specks
      for (let k = 0; k < 120; k += 1) {
        const a = r() * Math.PI * 2, rr = Math.sqrt(r()) * 0.94;
        const x = cx + Math.cos(a) * rx * rr, z = cz + Math.sin(a) * rz * rr;
        g.fillStyle = P2.rgba([C.star, C.blue, C.violet, C.teal][Math.floor(r() * 4)], 0.45 + r() * 0.35);
        g.beginPath(); g.arc(X(x), Z(z), (0.035 + r() * 0.05) * ppu, 0, Math.PI * 2); g.fill();
      }
    },
  });
}, { ppu: 24, seed: 23 });

// ---------------------------------------------------------------- project pieces: ringed planet on a pedestal
const planetOutline = P2.roughen(P2.fromDrawing((g) => {
  D.rect(g, -1.5, 0, 3.0, 1.28, 0.2);
  D.rect(g, -0.85, 1.2, 1.7, 0.2, 0.08);
  D.rect(g, -0.2, 1.25, 0.4, 0.82, 0.08);
  D.ell(g, 0, 2.84, 1.52, 0.34, -0.2);  // the planet's ring silhouette
  D.ell(g, 0, 2.86, 0.95, 0.95);
}, { w: 3.4, h: 3.9, res: 64, name: 'ringed planet' }), P2.rng(47), { amp: 0.008, step: 0.06 })
  .map(([x, y]) => [x, y < 0.03 ? 0 : y]);

function paintPlanet(P, p) {
  const accent = stateColor(p, C);
  const active = isActive(p);
  P.gradient(P2.shade(C.plaque, 0.12), P2.shade(C.plaque, -0.07), 0.45);
  P.felt(0.7);
  // pedestal
  P.layer(roundRectPts(-0.82, 1.22, 1.64, 0.16, 0.06), C.stoneDark, { depth: 0.8, rim: 0.35, shadow: 0.75, lip: 0.7 });
  P.layer(roundRectPts(-0.19, 1.28, 0.38, 0.78, 0.07), C.stoneLight, { depth: 0.8, rim: 0.35, shadow: 0.75, lip: 0.75 });
  P.marks('stripe', { color: P2.rgba(C.stoneDark, 0.6), alpha: 0.6, size: 0.06, density: 0.9, region: { x0: -0.16, x1: 0.16, y0: 1.36, y1: 1.96 } });
  // ring behind the planet
  P.layer((g) => { g.beginPath(); g.ellipse(0, 2.84, 1.46, 0.3, -0.2, 0, Math.PI * 2); g.fill(); }, P2.mix(accent, C.core, 0.42), { depth: 0.95, rim: 0.4, shadow: 0.85, lip: 0.8 });
  P.draw((g) => {
    g.save();
    g.strokeStyle = P2.rgba(P2.shade(accent, -0.35), 0.55); g.lineWidth = 0.045;
    g.beginPath(); g.ellipse(0, 2.84, 1.28, 0.24, -0.2, 0, Math.PI * 2); g.stroke();
    g.restore();
  });
  // planet body
  P.layer(circlePts(0, 2.86, 0.94, 52), accent, { depth: 1.15, rim: 0.4, shadow: 0.9, lip: 0.85 });
  // printed cloud bands clipped to the planet
  P.draw((g) => {
    g.save();
    g.beginPath(); g.arc(0, 2.86, 0.92, 0, Math.PI * 2); g.clip();
    const bands = [[2.2, 0.2, 0.12], [2.48, 0.17, 0.1], [3.08, 0.2, 0.12], [3.36, 0.15, 0.09], [2.78, 0.14, 0.07]];
    for (const [y, hh, al] of bands) {
      g.fillStyle = P2.rgba(C.core, al + 0.35);
      g.beginPath(); g.ellipse(0, y, 1.25, hh, -0.05, 0, Math.PI * 2); g.fill();
    }
    // craters / land marks
    g.fillStyle = P2.rgba(P2.shade(accent, -0.35), 0.45);
    for (const [cx, cy, rx, ry] of [[-0.35, 3.12, 0.2, 0.13], [0.28, 2.56, 0.26, 0.15], [-0.1, 3.34, 0.12, 0.08], [0.42, 3.2, 0.09, 0.06]]) {
      g.beginPath(); g.ellipse(cx, cy, rx, ry, 0.2, 0, Math.PI * 2); g.fill();
    }
    g.restore();
  });
  // highlight crescent
  P.layer((g) => { g.beginPath(); g.ellipse(-0.32, 3.12, 0.42, 0.56, -0.5, 0, Math.PI * 2); g.fill(); }, P2.mix(accent, C.core, 0.55), { depth: 0.85, alpha: 0.75, lip: 0.7, shadow: 0 });
  // star emblem / beacon
  if (active) {
    const starPtsLocal = starPts(0.34, 3.28, 0.17, 4, 0.36);
    P.layer(starPtsLocal, C.pane, { depth: 0.5, lip: 0.8, shadow: 0.55 });
    P.glow((gc) => { fillStar(gc, 0.34, 3.28, 0.16, 4, 0.36); });
  } else {
    P.draw((g) => { g.fillStyle = P2.rgba(C.core, 0.65); fillStar(g, 0.34, 3.28, 0.1, 4, 0.36); });
  }
  paintPlaque(P, p, C, { x0: -1.4, y0: 0.05, x1: 1.4, y1: 1.23 });
  P.innerShade(P2.shade(C.ink, -0.08), { alpha: 0.15, blurPx: 8, dx: 0.012, dy: -0.018 });
}

function placeProject(it, override = {}) {
  const h = H.popup(planetOutline, (P) => paintPlanet(P, it.p), {
    x: it.x, z: it.z, scale: it.scale * 0.86 * (override.scaleMul ?? 1), sway: 0.12, solid: 0.45 * it.scale, res: 1, ...override,
  });
  if (isActive(it.p)) H.glowing(h.group);
  return h;
}

// ---------------------------------------------------------------- landmark: sun disc + rocket
const sunOutline = P2.roughen(P2.fromDrawing((g) => {
  D.rect(g, -2.1, 0, 4.2, 0.52, 0.14);
  D.rect(g, -1.25, 0.4, 2.5, 0.42, 0.1);
  D.poly(g, [[-0.7, 0.75], [0.7, 0.75], [0.4, 1.35], [-0.4, 1.35]]);
  // rays: 16 chunky tapered triangles around a disc at (0, 4.4)
  for (let k = 0; k < 16; k += 1) {
    const a = (k / 16) * Math.PI * 2;
    const rIn = 2.35, rOut = k % 2 === 0 ? 3.5 : 3.05, spread = k % 2 === 0 ? 0.16 : 0.13;
    D.poly(g, [
      [Math.cos(a - spread) * rIn, 4.4 + Math.sin(a - spread) * rIn],
      [Math.cos(a) * rOut, 4.4 + Math.sin(a) * rOut],
      [Math.cos(a + spread) * rIn, 4.4 + Math.sin(a + spread) * rIn],
    ]);
  }
  D.ell(g, 0, 4.4, 2.5, 2.5);
}, { w: 7.2, h: 8.05, res: 58, name: 'paper sun' }), P2.rng(53), { amp: 0.007, step: 0.07 })
  .map(([x, y]) => [x, y < 0.03 ? 0 : y]);

function paintSun(P) {
  P.gradient('#f4e4bd', '#e2c58a', 0.42);
  P.felt(0.6);
  // base + stand
  P.layer(roundRectPts(-2.02, 0.06, 4.04, 0.38, 0.1), C.stoneDark, { depth: 0.9, rim: 0.4, shadow: 0.85, lip: 0.75 });
  P.layer(roundRectPts(-1.16, 0.44, 2.32, 0.34, 0.09), C.plaque, { depth: 0.8, rim: 0.35, shadow: 0.8, lip: 0.75 });
  P.layer([[-0.64, 0.8], [0.64, 0.8], [0.36, 1.32], [-0.36, 1.32]], C.stoneLight, { depth: 0.85, rim: 0.35, shadow: 0.8, lip: 0.75 });
  // rays printed two-tone
  P.draw((g) => {
    for (let k = 0; k < 16; k += 1) {
      const a = (k / 16) * Math.PI * 2;
      const rIn = 2.28, rOut = k % 2 === 0 ? 3.42 : 2.96, spread = k % 2 === 0 ? 0.18 : 0.15;
      g.fillStyle = k % 2 === 0 ? P2.rgba(C.gold, 0.85) : P2.rgba('#f6e7c3', 0.95);
      g.beginPath();
      g.moveTo(Math.cos(a - spread) * rIn, 4.4 + Math.sin(a - spread) * rIn);
      g.lineTo(Math.cos(a) * rOut, 4.4 + Math.sin(a) * rOut);
      g.lineTo(Math.cos(a + spread) * rIn, 4.4 + Math.sin(a + spread) * rIn);
      g.closePath(); g.fill();
    }
  });
  // concentric corona layers
  P.layer(circlePts(0, 4.4, 2.36, 56), C.gold, { depth: 1.2, rim: 0.4, shadow: 0.9, lip: 0.85 });
  P.layer(circlePts(0, 4.4, 1.92, 52), P2.mix(C.goldLight, C.plaque, 0.35), { depth: 1.0, rim: 0.4, shadow: 0.8, lip: 0.8 });
  P.layer(circlePts(0, 4.4, 1.48, 48), C.cream, { depth: 0.9, rim: 0.35, shadow: 0.75, lip: 0.8 });
  // printed celestial dial inside the sun
  P.draw((g) => {
    g.strokeStyle = P2.rgba(C.blue, 0.55); g.lineWidth = 0.055;
    for (const rr of [1.2, 0.9]) { g.beginPath(); g.arc(0, 4.4, rr, 0, Math.PI * 2); g.stroke(); }
    for (let i = 0; i < 24; i += 1) { const a = (i / 24) * Math.PI * 2; const r1 = i % 3 === 0 ? 0.98 : 1.08; g.beginPath(); g.moveTo(Math.cos(a) * r1, 4.4 + Math.sin(a) * r1); g.lineTo(Math.cos(a) * 1.19, 4.4 + Math.sin(a) * 1.19); g.stroke(); }
    g.setLineDash([0.14, 0.12]); g.strokeStyle = P2.rgba(C.violet, 0.45);
    g.beginPath(); g.arc(0, 4.4, 1.05, 0, Math.PI * 2); g.stroke(); g.setLineDash([]);
    // constellation lines
    g.strokeStyle = P2.rgba(C.violet, 0.5); g.lineWidth = 0.045;
    for (let i = 0; i < 8; i += 1) { const a = (i / 8) * Math.PI * 2 + 0.3; const b = ((i + 1) / 8) * Math.PI * 2 + 0.3; g.beginPath(); g.moveTo(Math.cos(a) * 0.62, 4.4 + Math.sin(a) * 0.62); g.lineTo(Math.cos(b) * 0.62, 4.4 + Math.sin(b) * 0.62); g.stroke(); }
  });
  // central star: layered paper star
  P.layer(starPts(0, 4.4, 0.72, 8, 0.36), C.blue, { depth: 1.0, rim: 0.4, shadow: 0.85, lip: 0.8 });
  P.layer(starPts(0, 4.4, 0.45, 8, 0.4), C.core, { depth: 0.7, lip: 0.8, shadow: 0.6 });
  // name plaque on the base
  P.text('REINTEST · 纸艺太阳系', 0, 0.61, { size: 0.25, color: C.ink, weight: 700, font: FONT, maxWidth: 2.1 });
  P.innerShade(P2.shade(C.ink, -0.1), { alpha: 0.2, blurPx: 10 });
}

const rocketOutline = P2.roughen(P2.fromDrawing((g) => {
  D.rect(g, -1.15, 0, 2.3, 0.45, 0.12);
  D.rect(g, -0.72, 0.36, 1.44, 0.36, 0.1);
  // fins
  D.poly(g, [[-0.52, 0.78], [-1.15, 0.78], [-1.15, 2.25], [-0.52, 1.75]]);
  D.poly(g, [[0.52, 0.78], [1.15, 0.78], [1.15, 2.25], [0.52, 1.75]]);
  // body + nose
  D.rect(g, -0.52, 0.72, 1.04, 3.55, 0.28);
  D.poly(g, [[-0.52, 4.05], [0, 5.42], [0.52, 4.05]]);
  D.ell(g, 0, 5.3, 0.2, 0.2);
}, { w: 2.55, h: 5.65, res: 60, name: 'paper rocket' }), P2.rng(59), { amp: 0.008, step: 0.06 })
  .map(([x, y]) => [x, y < 0.03 ? 0 : y]);

function paintRocket(P) {
  P.gradient(C.cream, P2.shade(C.stoneLight, 0.05), 0.4);
  P.felt(0.65);
  P.layer(roundRectPts(-1.1, 0.06, 2.2, 0.34, 0.09), C.stoneDark, { depth: 0.8, rim: 0.35, shadow: 0.8, lip: 0.7 });
  P.layer(roundRectPts(-0.7, 0.38, 1.4, 0.3, 0.08), C.plaque, { depth: 0.75, rim: 0.35, shadow: 0.75, lip: 0.7 });
  P.layer([[-0.5, 0.78], [-1.1, 0.82], [-1.1, 2.18], [-0.5, 1.72]], C.teal, { depth: 0.95, rim: 0.4, shadow: 0.85, lip: 0.8 });
  P.layer([[0.5, 0.78], [1.1, 0.82], [1.1, 2.18], [0.5, 1.72]], C.tealDark, { depth: 0.95, rim: 0.4, shadow: 0.85, lip: 0.8 });
  P.layer(roundRectPts(-0.5, 0.74, 1.0, 3.5, 0.26), C.plaque, { depth: 1.1, rim: 0.4, shadow: 0.9, lip: 0.85 });
  P.layer([[-0.5, 4.02], [0, 5.34], [0.5, 4.02]], C.violet, { depth: 1.0, rim: 0.4, shadow: 0.9, lip: 0.8 });
  // stripes + bands on the body
  P.layer(roundRectPts(-0.5, 3.45, 1.0, 0.32, 0.05), C.blue, { depth: 0.7, rim: 0.3, shadow: 0.65, lip: 0.7 });
  P.layer(roundRectPts(-0.5, 1.25, 1.0, 0.3, 0.05), C.violet, { depth: 0.7, rim: 0.3, shadow: 0.65, lip: 0.7 });
  P.marks('rivet', { color: C.gold, alpha: 0.9, size: 0.07, density: 1.4, region: { x0: -0.42, x1: 0.42, y0: 3.86, y1: 3.98 } });
  // porthole
  const porthole = circlePts(0, 2.62, 0.34, 28);
  P.layer(porthole, C.gold, { depth: 0.8, rim: 0.35, shadow: 0.75, lip: 0.8 });
  const glass = circlePts(0, 2.62, 0.24, 24);
  P.layer(glass, C.pane, { depth: 0.6, rim: 0.3, shadow: 0.55, lip: 0.7 });
  P.glow((gc) => { gc.beginPath(); glass.forEach(([x, y], i) => (i ? gc.lineTo(x, y) : gc.moveTo(x, y))); gc.closePath(); gc.fill(); });
  P.draw((g) => { g.strokeStyle = P2.rgba(C.roofDark, 0.85); g.lineWidth = 0.045; g.beginPath(); g.moveTo(-0.24, 2.62); g.lineTo(0.24, 2.62); g.moveTo(0, 2.38); g.lineTo(0, 2.86); g.stroke(); });
  P.layer(starPts(0, 1.78, 0.2, 4, 0.38), C.gold, { depth: 0.6, lip: 0.8, shadow: 0.6 });
  P.innerShade(P2.shade(C.ink, -0.1), { alpha: 0.18, blurPx: 9 });
}

function buildLandmark() {
  H.popup(sunOutline, paintSun, { x: 0, z: -4.8, scale: 0.92, sway: 0.03, solid: 1.1 });
  const rocket = H.popup(rocketOutline, paintRocket, { x: -4.2, z: -3.8, scale: 0.92, cross: true, sway: 0.05, solid: 0.7 });
  H.glowing(rocket.group);
  H.lamp(-4.2, 2.6, -3.2, 0.5, 8);
}

// ---------------------------------------------------------------- dressing
function buildCrystal(x, z, r, o = {}) {
  const scale = o.scale ?? 1;
  const cols = [C.blue, C.violet, C.teal];
  const col = cols[Math.floor(r() * cols.length)];
  const w = 1.6 + r() * 0.6, h = 1.8 + r() * 0.9;
  const pts = P2.roughen(P2.fromDrawing((g) => {
    D.poly(g, [[-w * 0.45, 0], [w * 0.45, 0], [w * 0.3, h * 0.55], [0, h], [-w * 0.3, h * 0.55]]);
    D.poly(g, [[-w * 0.55, 0], [-w * 0.18, 0], [-w * 0.3, h * 0.52], [-w * 0.6, h * 0.36]]);
    D.poly(g, [[w * 0.14, 0], [w * 0.5, 0], [w * 0.62, h * 0.4], [w * 0.34, h * 0.56]]);
  }, { w: w * 1.35, h: h + 0.1, res: 56, name: 'crystal' }), r, { amp: 0.007, step: 0.04 }).map(([px, py]) => [px, py < 0.03 ? 0 : py]);
  const paint = (P) => {
    P.gradient(P2.mix(col, C.core, 0.45), P2.shade(col, -0.12), 0.45); P.felt(0.5);
    P.layer((g) => { g.fillStyle = P2.mix(col, C.core, 0.65); g.beginPath(); g.moveTo(0, 0); g.lineTo(w * 0.2, 0); g.lineTo(w * 0.05, h * 0.86); g.closePath(); g.fill(); }, P2.mix(col, C.core, 0.6), { depth: 0.8, lip: 0.8 });
    P.layer((g) => { g.fillStyle = P2.shade(col, -0.25); g.beginPath(); g.moveTo(-w * 0.22, 0); g.lineTo(-w * 0.05, 0); g.lineTo(-w * 0.1, h * 0.84); g.closePath(); g.fill(); }, P2.shade(col, -0.22), { depth: 0.7, shade: 0.6 });
    P.draw((g) => { g.strokeStyle = P2.rgba(C.core, 0.5); g.lineWidth = 0.045; g.beginPath(); g.moveTo(-w * 0.02, h * 0.16); g.lineTo(-w * 0.02, h * 0.72); g.stroke(); });
    P.innerShade(P2.shade(col, -0.5), { alpha: 0.22, blurPx: 7 });
  };
  return H.popup(pts, paint, { x, z, yaw: (r() - 0.5) * 0.5, scale, sway: 0, res: o.res ?? 1, solid: 0.4 * scale });
}

function buildAntenna(x, z, r, o = {}) {
  const scale = o.scale ?? 1;
  const pts = P2.fromDrawing((g) => {
    D.rect(g, -0.72, 0, 1.44, 0.28, 0.08);
    D.rect(g, -0.14, 0.24, 0.28, 1.5, 0.06);
    D.ell(g, 0.12, 2.0, 0.92, 0.56, -0.42);
    D.ell(g, 0.32, 2.18, 0.22, 0.15, -0.42);
  }, { w: 2.3, h: 2.75, res: 56, name: 'antenna' });
  const paint = (P) => {
    P.gradient(C.stoneLight, C.stone, 0.4); P.felt(0.6);
    P.layer(roundRectPts(-0.68, 0.05, 1.36, 0.22, 0.07), C.stoneDark, { depth: 0.7, rim: 0.3, shadow: 0.65, lip: 0.65 });
    P.layer(roundRectPts(-0.12, 0.3, 0.24, 1.4, 0.06), C.stoneLight, { depth: 0.7, lip: 0.7, shadow: 0.7 });
    P.layer((g) => { g.beginPath(); g.ellipse(0.12, 2.0, 0.88, 0.52, -0.42, 0, Math.PI * 2); g.fill(); }, C.blue, { depth: 0.85, rim: 0.35, shadow: 0.8, lip: 0.8 });
    P.draw((g) => { g.strokeStyle = P2.rgba(C.core, 0.65); g.lineWidth = 0.055; g.beginPath(); g.ellipse(0.12, 2.0, 0.62, 0.34, -0.42, 0, Math.PI * 2); g.stroke(); g.beginPath(); g.moveTo(0.12, 2.0); g.lineTo(0.55, 2.48); g.stroke(); });
    P.layer(circlePts(0.32, 2.18, 0.16, 18), C.gold, { depth: 0.5, lip: 0.75, shadow: 0.5 });
  };
  return H.popup(pts, paint, { x, z, scale, yaw: (r() - 0.5) * 0.5, sway: 0, res: o.res ?? 1, solid: 0.35 * scale });
}

function buildCrate(x, z, r, o = {}) {
  const scale = o.scale ?? 1;
  const w = 1.7, h = 1.4;
  const pts = P2.roughen(P2.shape.roundedRect(w, h, 0.12), r, { amp: 0.008 }).map(([px, py]) => [px, py < 0.03 ? 0 : py]);
  const paint = (P) => {
    P.gradient(P2.shade(C.plaque, 0.05), P2.shade(C.stoneLight, 0.0), 0.4); P.felt(0.6);
    P.marks('stripe', { color: P2.rgba(C.blue, 0.45), alpha: 0.5, size: 0.12, density: 0.8, region: { x0: -w / 2, x1: w / 2, y0: h * 0.1, y1: h * 0.9 } });
    P.draw((g) => { g.strokeStyle = P2.rgba(C.stoneDark, 0.75); g.lineWidth = 0.07; g.strokeRect(-w / 2 + 0.1, 0.1, w - 0.2, h - 0.2); });
    P.layer(roundRectPts(-0.35, h * 0.64, 0.7, 0.28, 0.06), C.plaque, { depth: 0.6, rim: 0.3, shadow: 0.6, lip: 0.65 });
    P.layer(starPts(0, h * 0.45, 0.19, 4, 0.36), C.gold, { depth: 0.5, lip: 0.8, shadow: 0.5 });
  };
  return H.popup(pts, paint, { x, z, scale, yaw: (r() - 0.5) * 0.5, sway: 0, res: o.res ?? 1, solid: 0.45 * scale });
}

// ---------------------------------------------------------------- build
function buildWorld() {
  buildLandmark();
  layout.items.forEach((it) => placeProject(it));
  const avoid = (x, z, m = 0) =>
    layout.items.some((it) => Math.hypot(x - it.x, z - it.z) < 2.0 + m) ||
    Math.hypot(x, z + 4.8) < 4.2 + m ||
    Math.hypot(x + 4.2, z + 3.8) < 2.6 + m;
  const kinds = [
    { name: 'rock', build: (x, z, r, o) => buildRock(H, C, x, z, r, { scale: (o.scale ?? 1) * (0.68 + r() * 0.3), col: C.stone }) },
    { name: 'crystal', build: (x, z, r, o) => buildCrystal(x, z, r, o) },
    { name: 'antenna', build: (x, z, r, o) => buildAntenna(x, z, r, o) },
    { name: 'crate', build: (x, z, r, o) => buildCrate(x, z, r, o) },
    { name: 'tuft', build: (x, z, r, o) => buildTuft(H, C, x, z, r, { scale: (o.scale ?? 1) * (0.7 + r() * 0.3), col: C.teal, accent: [C.gold, C.sky][Math.floor(r() * 2)] }) },
    { name: 'bush', build: (x, z, r, o) => buildBush(H, C, x, z, r, { scale: (o.scale ?? 1) * (0.62 + r() * 0.25), col: C.teal, accent: C.sky }) },
  ];
  const rng = P2.rng(240);
  scatterDressing(H, { rng, avoid, kinds, spacing: 3.45, groupMin: 2, groupMax: 4 });
  buildCrystal(-12.6, 6.4, rng, { scale: 1.0 });
  buildAntenna(12.8, 6.2, rng, { scale: 1.0 });
  buildCrate(10.9, 7.6, rng, { scale: 0.8 });
  buildCrate(-11.2, 7.6, rng, { scale: 0.75 });
  foregroundCards(H, [
    { name: 'frock', build: (x, z, r, o) => buildRock(H, C, x, z, r, { scale: (o.scale ?? 1) * 0.9, col: C.stone }) },
    { name: 'fcrystal', build: (x, z, r, o) => buildCrystal(x, z, r, { ...o, scale: (o.scale ?? 1) * 0.85 }) },
    { name: 'ftuft', build: (x, z, r, o) => buildTuft(H, C, x, z, r, { scale: (o.scale ?? 1) * 0.9, col: C.teal, accent: C.gold }) },
  ], P2.rng(340));
}

if (flags.TEST) {
  placeProject({ ...layout.items[18], x: -1.3, z: 0.7 });
  buildCrystal(2.3, 0.7, P2.rng(8), { scale: 0.9 });
} else {
  buildWorld();
}

// ---------------------------------------------------------------- life: star dust, falling paper stars
const life = createLife({ scene: H.scene, camera: H.camera, heroHeight: H.heroHeight, seed: 43, wind: [0.85, 0.35], box: { w: 30, d: 24, h: 7 } });
life.motes({ count: 30, colors: [C.goldLight, C.sky, C.core], size: [0.035, 0.06], speed: [0.14, 0.32], height: [0.4, 3.0], rise: 0.05, glow: 0.5, day: 1, night: 0.7 });
life.fallers({ count: 14, cut: 'flake', colors: [C.gold, C.sky, C.violet], size: [0.08, 0.14], fall: [0.16, 0.3], sway: 0.45, tumble: 0.9, land: 9, day: 1, night: 0.4 });
life.reset(H.target);
H.onStep((t, dt) => life.update(dt, H.target));
H.onRestart(() => life.reset(H.target));

H.start();
mountUI();
