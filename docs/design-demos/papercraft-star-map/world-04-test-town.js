// Demo 04 · 测试小镇 / The Miniature Test Town
// A daylight paper town on a printed star-atlas plaza: 22 projects are little gabled houses with lit windows,
// a clock-tower town hall rises at the back, and lanes, fences, trees and lamps fill the neighbourhood.
import * as P2 from 'papercraft/lib/paperkit-2d.js';
import { createHarness } from 'papercraft/harness.js';
import { prismFold } from 'papercraft/lib/paperkit-3d.js';
import { createLife } from 'papercraft/lib/paper-life.js';
import {
  ringLayout, paintPlaque, printChartGround, mountUI, paintUITheme, legendHTML, stateColor, isActive,
  roundRectPts, starPts, fillStar, buildRock, buildBush, buildTuft, scatterDressing, FONT,
} from './core.js';

const D = P2.draw2;

const C = {
  ground: '#e5e2d9',
  wash: ['#eeede6', '#e1e5eb', '#eae6ec', '#dde2e8', '#e9e7de'],
  chart: '#f2efe7',
  chartFringe: 'rgba(255,252,240,0.82)',
  line: '#6b7d9c',
  star: '#4472c0',
  ink: '#2f3a52',
  core: '#fbf8ee',
  cream: '#f3ead6',
  exec: '#0f8fa3', session: '#6d4fc4', recent: '#2f62c9', idle: '#7d8aa3',
  pass: '#3f9275', fail: '#c85a6e',
  plaque: '#f7f2e5', plaqueShade: '#ddd3bf',
  wall: '#f4e9d3', wallShade: '#dfd0b4', brick: '#cdbfa6', brickDark: '#9a8b73',
  roof: '#5f73a6', roofDark: '#42527a', roofLight: '#8d9ec8',
  wood: '#a67c52', woodDark: '#75563a', woodLight: '#d6b488',
  stone: '#aaadba', stoneDark: '#666d7f', stoneLight: '#d7dae3',
  pine: '#4f7d70', pineDark: '#345a50', pineLight: '#8eb3a2', bush: '#5a8a76', tuft: '#6b947a', trunk: '#7a5638',
  pane: '#ffd27a', paneDim: '#b99562',
  paperGold: '#d8aa5e',
  surround: '#d8d5cd',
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
  lens: { focusBand: 0.3, ramp: 0.3, maxBlur: 13, nearGain: 1.15, exposure: 0.84, tint: [1.02, 0.99, 0.98], contrast: 1.13, saturation: 0.98, greenDesat: 0.12,
    aoTint: '#5a3a22', edgeLineColor: '#b7aa98', haze: '#d6d0c4', hazeStart: 34, hazeEnd: 95, hazeAmount: 0.24, vignette: 0.035, vignetteColor: '#2a2018', shadowTint: '#3a2c22', shadowLift: 0.025 },
});
const { flags } = H;
document.body.style.background = C.surround;
if (new URLSearchParams(location.search).has('clean')) document.body.classList.add('clean');
paintUITheme(C);
document.getElementById('legend').innerHTML = legendHTML(C);
document.getElementById('summary').textContent = '2 个活跃 · 22 个项目星体';
const rnd = P2.rng(141);
const layout = ringLayout(H);

const circlePts = (cx, cy, r, n = 48) => Array.from({ length: n }, (_, i) => { const a = (i / n) * Math.PI * 2; return [cx + Math.cos(a) * r, cy + Math.sin(a) * r]; });

// ---------------------------------------------------------------- printed town plaza
H.printGround((T) => {
  const { g, ppu, X, Z, rnd: r, torn, ribbon, line } = T;
  printChartGround(T, layout, C, {
    cx: 0, cz: 0.9, rx: 18.4, rz: 12.2, plateWash: '#f6f3e9',
    compassAt: [-16.3, 5.9], compassR: 1.45, ringAlpha: 0.4, linkAlpha: 0.26,
    extra: (TT, { cx, cz, rx, rz }) => {
      // a curving cream lane from the bottom-left corner to the town hall
      const lx = (z) => -8.2 + Math.sin(z * 0.28 + 0.6) * 4.0 + Math.sin(z * 0.17) * 1.8 + (z + 18) * 0.34;
      ribbon((z) => lx(z), 2.3, P2.rgba('#fbf6e8', 0.9), -19, 15, 0.3);
      ribbon((z) => lx(z) + 1.12, 0.34, P2.rgba(C.brickDark, 0.35), -19, 15, 0.22);
      ribbon((z) => lx(z) - 1.12, 0.34, P2.rgba(C.brickDark, 0.35), -19, 15, 0.22);
      // a cross lane to the right
      const lx2 = (z) => 7.8 + Math.sin(z * 0.3 + 2.2) * 3.0 + (z + 18) * 0.22;
      ribbon((z) => lx2(z), 1.8, P2.rgba('#fbf6e8', 0.8), -19, 15, 0.25);
      // printed cobbles gathered inside the plaza plate
      for (let k = 0; k < 260; k += 1) {
        const a = r() * Math.PI * 2, rr = Math.sqrt(r()) * 0.94;
        const x = cx + Math.cos(a) * rx * rr, z = cz + Math.sin(a) * rz * rr;
        g.save();
        g.translate(X(x), Z(z)); g.rotate((r() - 0.5) * 0.2);
        g.fillStyle = P2.rgba([C.brick, C.stone, C.plaque][Math.floor(r() * 3)], 0.32 + r() * 0.25);
        const cw2 = (0.28 + r() * 0.2) * ppu, ch2 = (0.14 + r() * 0.08) * ppu;
        g.beginPath(); g.roundRect(-cw2 / 2, -ch2 / 2, cw2, ch2, ch2 * 0.35); g.fill();
        g.restore();
      }
      // little printed flower beds near the plaza edges
      for (const [bx, bz] of [[-13.6, 7.2], [13.4, 6.8], [-6.9, 9.6], [9.8, 9.4]]) {
        for (let k = 0; k < 14; k += 1) {
          const fx = bx + (r() - 0.5) * 2.2, fz = bz + (r() - 0.5) * 1.1;
          g.fillStyle = P2.rgba([C.bush, C.pineLight, C.star][Math.floor(r() * 3)], 0.6);
          g.beginPath(); g.arc(X(fx), Z(fz), (0.06 + r() * 0.05) * ppu, 0, Math.PI * 2); g.fill();
        }
      }
    },
  });
}, { ppu: 24, seed: 24 });

// ---------------------------------------------------------------- project pieces: little houses
const houseOutline = P2.roughen(P2.fromDrawing((g) => {
  D.rect(g, -1.5, 0, 3.0, 1.28, 0.2);
  D.rect(g, -0.98, 1.2, 1.96, 0.98, 0.06);
  D.poly(g, [[-1.28, 2.06], [0, 2.94], [1.28, 2.06]]);
  D.rect(g, 0.5, 2.34, 0.34, 0.62, 0.06);
}, { w: 3.35, h: 3.35, res: 64, name: 'little house' }), P2.rng(61), { amp: 0.008, step: 0.06 })
  .map(([x, y]) => [x, y < 0.03 ? 0 : y]);

function paintHouse(P, p) {
  const accent = stateColor(p, C);
  const active = isActive(p);
  const roofCol = p.state === 'idle' ? C.roof : accent;
  P.gradient(P2.shade(C.plaque, 0.12), P2.shade(C.plaque, -0.07), 0.45);
  P.felt(0.7);
  // chimney behind roof: painted early
  P.layer(roundRectPts(0.48, 2.3, 0.38, 0.62, 0.06), C.brick, { depth: 0.85, rim: 0.35, shadow: 0.75, lip: 0.7 });
  P.marks('brick', { color: P2.rgba(C.brickDark, 0.65), alpha: 0.65, size: 0.055, density: 1.1, region: { x0: 0.5, x1: 0.84, y0: 2.36, y1: 2.86 } });
  P.layer(roundRectPts(0.43, 2.84, 0.48, 0.14, 0.05), C.stoneDark, { depth: 0.55, lip: 0.55, shadow: 0.5 });
  // walls
  P.layer(roundRectPts(-0.96, 1.22, 1.92, 0.96, 0.06), C.wall, { depth: 1.0, rim: 0.35, shadow: 0.85, lip: 0.8 });
  P.marks('brick', { color: P2.rgba(C.brick, 0.7), alpha: 0.45, size: 0.07, density: 0.9, region: { x0: -0.94, x1: 0.94, y0: 1.24, y1: 1.72 } });
  // door + two windows
  P.layer(roundRectPts(-0.2, 1.24, 0.4, 0.66, 0.14), C.recent, { depth: 0.65, rim: 0.3, shadow: 0.65, lip: 0.65 });
  P.draw((g) => { g.fillStyle = P2.rgba(C.plaque, 0.85); g.beginPath(); g.arc(0.1, 1.54, 0.035, 0, Math.PI * 2); g.fill(); g.strokeStyle = P2.rgba(C.ink, 0.4); g.lineWidth = 0.04; g.beginPath(); g.moveTo(-0.2, 1.24); g.lineTo(-0.2, 1.9); g.lineTo(0.2, 1.9); g.lineTo(0.2, 1.24); g.stroke(); });
  const winPts = [[-0.76, 1.62], [0.46, 1.62]];
  for (const [wx, wy] of winPts) {
    P.layer(roundRectPts(wx - 0.05, wy - 0.05, 0.4, 0.44, 0.06), C.wallShade, { depth: 0.55, lip: 0.5, shadow: 0.55 });
    const pane = roundRectPts(wx, wy, 0.3, 0.34, 0.04);
    P.layer(pane, active ? C.pane : C.paneDim, { depth: 0.55, rim: 0.25, shadow: 0.5, lip: 0.65 });
    if (active) P.glow((gc) => { gc.beginPath(); pane.forEach(([px, py], i) => (i ? gc.lineTo(px, py) : gc.moveTo(px, py))); gc.closePath(); gc.fill(); });
    P.draw((g) => { g.strokeStyle = P2.rgba(C.woodDark, 0.85); g.lineWidth = 0.04; g.beginPath(); g.moveTo(wx + 0.15, wy); g.lineTo(wx + 0.15, wy + 0.34); g.moveTo(wx, wy + 0.17); g.lineTo(wx + 0.3, wy + 0.17); g.stroke(); });
  }
  // roof: shingled cut layer in the status colour (idle keeps the slate roof)
  P.layer([[-1.26, 2.05], [0, 2.92], [1.26, 2.05]], roofCol, { depth: 1.1, rim: 0.45, shadow: 0.9, lip: 0.85 });
  P.marks('scallop', { color: P2.shade(roofCol, -0.35), alpha: 0.65, size: 0.1, density: 1.0, region: { x0: -0.85, x1: 0.85, y0: 2.1, y1: 2.56 } });
  P.marks('scale', { color: P2.rgba(C.core, 0.55), alpha: 0.5, size: 0.09, density: 0.8, region: { x0: -0.65, x1: 0.65, y0: 2.35, y1: 2.78 } });
  P.layer(roundRectPts(-1.32, 2.0, 2.64, 0.14, 0.05), P2.shade(roofCol, -0.28), { depth: 0.65, lip: 0.55, shadow: 0.6 });
  // star emblem on the gable
  P.layer(starPts(0, 2.42, 0.17, 4, 0.36), C.paperGold, { depth: 0.55, lip: 0.8, shadow: 0.55 });
  // nameplate
  paintPlaque(P, p, C, { x0: -1.4, y0: 0.05, x1: 1.4, y1: 1.23 });
  P.innerShade(P2.shade(C.ink, -0.08), { alpha: 0.15, blurPx: 8, dx: 0.012, dy: -0.018 });
}

function placeProject(it, override = {}) {
  const h = H.popup(houseOutline, (P) => paintHouse(P, it.p), {
    x: it.x, z: it.z, scale: it.scale * 0.86 * (override.scaleMul ?? 1), sway: 0.08, solid: 0.45 * it.scale, res: 1, ...override,
  });
  if (isActive(it.p)) {
    H.glowing(h.group);
    H.lamp(it.x, 1.9 * it.scale, it.z + 0.6, 0.55, 7 * it.scale);
  }
  return h;
}

// ---------------------------------------------------------------- landmark: clock-tower town hall (prism fold) + flagpole
function paintTowerWall(P) {
  const { box } = P;
  const cx = (box.x0 + box.x1) / 2;
  P.gradient(P2.shade(C.wall, 0.08), P2.shade(C.wallShade, -0.04), 0.42);
  P.felt(0.65);
  P.marks('brick', { color: P2.rgba(C.brickDark, 0.55), alpha: 0.5, size: 0.085, density: 0.85, region: { x0: box.x0, x1: box.x1, y0: box.y0, y1: box.y0 + box.h * 0.3 } });
  // plinth band
  P.layer(roundRectPts(box.x0 + 0.04, box.y0 + 0.02, box.w - 0.08, box.h * 0.14, 0.05), C.stone, { depth: 0.8, rim: 0.35, shadow: 0.75, lip: 0.7 });
  // arch door
  const door = roundRectPts(cx - 0.26, box.y0 + 0.12, 0.52, box.h * 0.22, 0.2);
  P.layer(door, C.recent, { depth: 0.7, rim: 0.3, shadow: 0.7, lip: 0.65 });
  P.draw((g) => { g.strokeStyle = P2.rgba(C.core, 0.6); g.lineWidth = 0.04; g.beginPath(); g.moveTo(cx, box.y0 + 0.14); g.lineTo(cx, box.y0 + 0.12 + box.h * 0.2); g.stroke(); });
  // clock dial
  const cy = box.y0 + box.h * 0.63, rr = Math.min(box.w * 0.36, box.h * 0.27);
  P.layer(circlePts(cx, cy, rr, 32), C.plaque, { depth: 0.85, rim: 0.4, shadow: 0.8, lip: 0.8 });
  P.draw((g) => {
    g.strokeStyle = P2.rgba(C.ink, 0.8); g.lineWidth = 0.055;
    g.beginPath(); g.arc(cx, cy, rr * 0.84, 0, Math.PI * 2); g.stroke();
    for (let i = 0; i < 12; i += 1) { const a = (i / 12) * Math.PI * 2; g.beginPath(); g.moveTo(cx + Math.cos(a) * rr * 0.66, cy + Math.sin(a) * rr * 0.66); g.lineTo(cx + Math.cos(a) * rr * 0.82, cy + Math.sin(a) * rr * 0.82); g.stroke(); }
    g.lineWidth = 0.07; g.beginPath(); g.moveTo(cx, cy); g.lineTo(cx + rr * 0.42, cy + rr * 0.28); g.moveTo(cx, cy); g.lineTo(cx - rr * 0.2, cy + rr * 0.5); g.stroke();
    g.fillStyle = C.paperGold; fillStar(g, cx, cy, rr * 0.28, 4, 0.36);
  });
  // a glowing transom window over the door
  const pane = roundRectPts(cx - 0.3, box.y0 + box.h * 0.34, 0.6, 0.42, 0.12);
  P.layer(pane, C.pane, { depth: 0.65, rim: 0.3, shadow: 0.6, lip: 0.7 });
  P.glow((gc) => { gc.beginPath(); pane.forEach(([px, py], i) => (i ? gc.lineTo(px, py) : gc.moveTo(px, py))); gc.closePath(); gc.fill(); });
  P.draw((g) => { g.strokeStyle = P2.rgba(C.stoneDark, 0.8); g.lineWidth = 0.045; g.beginPath(); g.moveTo(cx, box.y0 + box.h * 0.34); g.lineTo(cx, box.y0 + box.h * 0.34 + 0.42); g.moveTo(cx - 0.3, box.y0 + box.h * 0.34 + 0.2); g.lineTo(cx + 0.3, box.y0 + box.h * 0.34 + 0.2); g.stroke(); });
  P.text('项目星图', cx, box.y0 + box.h * 0.18, { size: 0.3, color: C.core, weight: 700, font: FONT, maxWidth: box.w * 0.72 });
  P.innerShade(P2.shade(C.ink, -0.08), { alpha: 0.18, blurPx: 8 });
}

function paintTowerRoof(P) {
  const { box } = P;
  P.gradient(P2.shade(C.roof, 0.18), P2.shade(C.roofDark, -0.04), 0.4);
  P.felt(0.6);
  P.marks('scale', { color: P2.shade(C.roofDark, -0.15), alpha: 0.6, size: 0.13, density: 0.9 });
  P.marks('scale', { color: P2.rgba(C.core, 0.5), alpha: 0.45, size: 0.1, density: 0.7 });
  P.draw((g) => { const cx = box.x0 + box.w * 0.5; g.fillStyle = C.paperGold; fillStar(g, cx, box.y0 + box.h * 0.52, 0.24, 4, 0.36); });
  P.innerShade(P2.shade(C.roofDark, -0.45), { alpha: 0.28, blurPx: 7 });
}

function buildLandmark() {
  const tower = prismFold(P2.shape.ngon(8, 2.05), {
    h: 4.9, roof: 'pyramid', roofH: 2.0, center: true, paper: H.paper, seed: 71,
    paints: { wall: paintTowerWall, roof: paintTowerRoof }, print: H.cardOpts(0, -4.7, 1.2),
  });
  const h = H.popup(null, null, { node: tower, height: 6.9, x: 0, z: -4.7, yaw: 0, sway: 0.02, solid: 1.2 });
  H.glowing(h.group);
  H.lamp(0, 2.4, -2.7, 1.0, 11);
  // a small flagpole with a paper pennant beside the tower
  const flagPts = P2.fromDrawing((g) => {
    D.rect(g, -0.09, 0, 0.18, 5.3, 0.05);
    D.rect(g, -0.3, 0, 0.6, 0.28, 0.08);
    D.poly(g, [[0.06, 4.3], [1.7, 4.75], [0.06, 5.2]]);
  }, { w: 1.9, h: 5.35, res: 56, name: 'flagpole' });
  const flagPaint = (P) => {
    P.gradient(C.stoneLight, C.stone, 0.4); P.felt(0.6);
    P.layer(roundRectPts(-0.07, 0.04, 0.14, 5.2, 0.04), C.stoneLight, { depth: 0.7, lip: 0.7, shadow: 0.7 });
    P.layer([[0.06, 4.3], [1.66, 4.75], [0.06, 5.2]], C.recent, { depth: 0.85, rim: 0.35, shadow: 0.8, lip: 0.8 });
    P.draw((g) => { g.fillStyle = C.core; fillStar(g, 0.62, 4.75, 0.16, 4, 0.38); });
  };
  H.popup(flagPts, flagPaint, { x: -3.4, z: -4.3, scale: 0.95, sway: 0.2, solid: 0.4 });
}

// ---------------------------------------------------------------- dressing
function buildRoundTree(x, z, r, o = {}) {
  const scale = o.scale ?? 1;
  const w = 2.8 + r() * 0.9, h = 4.0 + r() * 1.1;
  const leaf = r() < 0.5 ? C.bush : C.pine;
  const pts = P2.roughen(P2.fromDrawing((g) => {
    D.rect(g, -0.2, 0, 0.4, h * 0.52, 0.08);
    D.ell(g, -w * 0.22, h * 0.69, w * 0.28, h * 0.2);
    D.ell(g, w * 0.22, h * 0.7, w * 0.28, h * 0.2);
    D.ell(g, 0, h * 0.87, w * 0.32, h * 0.17);
    D.ell(g, 0, h * 0.64, w * 0.34, h * 0.21);
  }, { w: w + 0.6, h: h * 1.15, res: 56, name: 'round tree' }), r, { amp: 0.01, step: 0.06 }).map(([px, py]) => [px, py < 0.03 ? 0 : py]);
  const paint = (P) => {
    P.gradient(P2.mix(leaf, C.core, 0.12), P2.shade(leaf, -0.16), 0.45); P.felt(0.65);
    P.layer(roundRectPts(-0.18, 0.04, 0.36, h * 0.55, 0.07), C.trunk, { depth: 0.85, rim: 0.3, shadow: 0.75, lip: 0.7 });
    P.marks('hatch', { color: P2.rgba(C.woodDark, 0.5), alpha: 0.45, size: 0.08, density: 0.8, region: { x0: -0.16, x1: 0.16, y0: 0.1, y1: h * 0.48 }, angle: 1.45 });
    P.layer((g) => { g.beginPath(); g.ellipse(-w * 0.2, h * 0.68, w * 0.27, h * 0.19, 0, 0, Math.PI * 2); g.fill(); g.beginPath(); g.ellipse(w * 0.2, h * 0.69, w * 0.27, h * 0.19, 0, 0, Math.PI * 2); g.fill(); g.beginPath(); g.ellipse(0, h * 0.84, w * 0.3, h * 0.16, 0, 0, Math.PI * 2); g.fill(); }, P2.mix(leaf, C.core, 0.25), { depth: 0.9, rim: 0.35, shadow: 0.8, lip: 0.85 });
    P.marks('leaf', { color: P2.shade(leaf, -0.32), alpha: 0.55, size: 0.11, density: 0.7 });
    P.marks('leaf', { color: P2.rgba(C.core, 0.5), alpha: 0.45, size: 0.085, density: 0.5, angle: 0.7 });
    P.innerShade(P2.shade(leaf, -0.5), { alpha: 0.22, blurPx: 7 });
  };
  return H.popup(pts, paint, { x, z, cross: true, scale, sway: 0.35, res: o.res ?? 1, solid: 0.45 * scale });
}

function buildLampPost(x, z, r, o = {}) {
  const scale = o.scale ?? 1;
  const pts = P2.fromDrawing((g) => {
    D.rect(g, -0.36, 0, 0.72, 0.3, 0.08);
    D.rect(g, -0.09, 0.25, 0.18, 2.55, 0.05);
    D.poly(g, [[-0.42, 2.76], [0.42, 2.76], [0.26, 3.22], [-0.26, 3.22]]);
    D.rect(g, -0.34, 3.18, 0.68, 0.16, 0.07);
  }, { w: 1.15, h: 3.35, res: 56, name: 'lamp post' });
  const paint = (P) => {
    P.gradient(C.stoneLight, C.stone, 0.4); P.felt(0.6);
    P.layer(roundRectPts(-0.32, 0.05, 0.64, 0.24, 0.07), C.stoneDark, { depth: 0.65, lip: 0.55, shadow: 0.65 });
    P.layer(roundRectPts(-0.08, 0.3, 0.16, 2.4, 0.05), C.stoneLight, { depth: 0.7, lip: 0.7, shadow: 0.7 });
    const pane = [[-0.32, 2.78], [0.32, 2.78], [0.22, 3.16], [-0.22, 3.16]];
    P.layer(pane, C.pane, { depth: 0.7, rim: 0.35, shadow: 0.65, lip: 0.7 });
    P.glow((gc) => { gc.beginPath(); pane.forEach(([px, py], i) => (i ? gc.lineTo(px, py) : gc.moveTo(px, py))); gc.closePath(); gc.fill(); });
    P.draw((g) => { g.strokeStyle = P2.rgba(C.woodDark, 0.8); g.lineWidth = 0.05; g.beginPath(); g.moveTo(0, 2.78); g.lineTo(0, 3.16); g.stroke(); });
    P.layer(roundRectPts(-0.36, 3.16, 0.72, 0.1, 0.04), C.stoneDark, { depth: 0.5, lip: 0.5, shadow: 0.5 });
  };
  const h = H.popup(pts, paint, { x, z, scale, sway: 0.08, res: o.res ?? 1, solid: 0.3 * scale });
  H.glowing(h.group);
  H.lamp(x, 2.8 * scale, z, 0.5, 7 * scale);
  return h;
}

function buildFence(x, z, r, o = {}) {
  const scale = o.scale ?? 1;
  const w = 3.6, h = 1.3;
  const pts = P2.roughen(P2.fromDrawing((g) => {
    D.rect(g, -w / 2, 0.28, w, 0.18, 0.05);
    D.rect(g, -w / 2, 0.68, w, 0.18, 0.05);
    for (let i = 0; i <= 4; i += 1) D.rect(g, -w / 2 + i * (w - 0.22) / 4, 0, 0.22, h, 0.05);
  }, { w: w + 0.2, h: h + 0.1, res: 54, name: 'fence' }), r, { amp: 0.008 }).map(([px, py]) => [px, py < 0.03 ? 0 : py]);
  const paint = (P) => {
    P.gradient(P2.shade(C.plaque, 0.05), C.woodLight, 0.4); P.felt(0.6);
    P.marks('hatch', { color: P2.rgba(C.woodDark, 0.4), alpha: 0.4, size: 0.06, density: 0.7, angle: 1.5 });
    P.draw((g) => { g.fillStyle = P2.rgba(C.woodDark, 0.5); for (let k = 0; k < 5; k += 1) { g.beginPath(); g.arc(-w / 2 + 0.28 + k * 0.76, 1.12, 0.07, 0, Math.PI * 2); g.fill(); } });
  };
  return H.popup(pts, paint, { x, z, scale, yaw: (r() - 0.5) * 0.3, sway: 0, res: o.res ?? 1, solid: 0.4 * scale });
}

// ---------------------------------------------------------------- build
function buildWorld() {
  buildLandmark();
  layout.items.forEach((it) => placeProject(it));
  const avoid = (x, z, m = 0) =>
    layout.items.some((it) => Math.hypot(x - it.x, z - it.z) < 2.0 + m) ||
    Math.hypot(x, z + 4.7) < 4.2 + m ||
    Math.hypot(x + 3.4, z + 4.3) < 1.6 + m;
  const kinds = [
    { name: 'tree', build: (x, z, r, o) => buildRoundTree(x, z, r, o) },
    { name: 'tree2', build: (x, z, r, o) => buildRoundTree(x, z, r, { ...o, scale: (o.scale ?? 1) * 0.72 }) },
    { name: 'bush', build: (x, z, r, o) => buildBush(H, C, x, z, r, { scale: (o.scale ?? 1) * (0.66 + r() * 0.26), col: r() < 0.5 ? C.bush : C.pine, accent: [C.star, C.paperGold][Math.floor(r() * 2)] }) },
    { name: 'rock', build: (x, z, r, o) => buildRock(H, C, x, z, r, { scale: (o.scale ?? 1) * (0.6 + r() * 0.25), col: C.stone }) },
    { name: 'tuft', build: (x, z, r, o) => buildTuft(H, C, x, z, r, { scale: (o.scale ?? 1) * (0.72 + r() * 0.28), col: C.tuft, accent: [C.star, C.paperGold, C.core][Math.floor(r() * 3)] }) },
    { name: 'lamp', build: (x, z, r, o) => buildLampPost(x, z, r, o) },
    { name: 'fence', build: (x, z, r, o) => buildFence(x, z, r, o) },
  ];
  const rng = P2.rng(250);
  scatterDressing(H, { rng, avoid, kinds, spacing: 3.45, groupMin: 2, groupMax: 4 });
  buildFence(-11.8, 7.6, rng, { scale: 0.95 });
  buildLampPost(-9.4, 5.3, rng, { scale: 0.95 });
  buildLampPost(10.4, 5.2, rng, { scale: 0.95 });
  buildRoundTree(13.2, 6.8, rng, { scale: 0.85 });
  buildRoundTree(-14.0, 5.8, rng, { scale: 0.8 });
  // foreground: tall blurred trees only in the two bottom corners, low bushes along the front edge
  const fr = P2.rng(350);
  for (const sx of [-1.06, 1.06]) {
    const p = H.groundAt(sx, -1.03);
    if (p) buildRoundTree(p.x, p.z + 3.6, fr, { scale: 1.05, res: 0.75 });
  }
  for (const [sx, dz] of [[-0.7, 6.4], [-0.22, 5.6], [0.26, 6.1], [0.72, 6.6]]) {
    const p = H.groundAt(sx, -1.03);
    if (p) buildBush(H, C, p.x + (fr() - 0.5), p.z + dz, fr, { scale: 1.25, col: C.bush, accent: C.paperGold, res: 0.75 });
  }
}

if (flags.TEST) {
  placeProject({ ...layout.items[18], x: -1.3, z: 0.7 });
  buildRoundTree(2.4, 0.8, P2.rng(8), { scale: 0.8 });
  buildLampPost(0.8, 1.8, P2.rng(9), { scale: 0.8 });
} else {
  buildWorld();
}

// ---------------------------------------------------------------- life: birds, butterflies, petals, chimney smoke
const life = createLife({ scene: H.scene, camera: H.camera, heroHeight: H.heroHeight, seed: 44, wind: [0.8, 0.4], box: { w: 30, d: 24, h: 7 } });
life.fallers({ count: 14, cut: 'leaf', colors: [C.bush, C.pineLight, C.paperGold, C.star], size: [0.14, 0.2], fall: [0.4, 0.7], sway: 0.7, tumble: 1.4, land: 9, day: 1, night: 0.25 });
life.flyers({ count: 10, colors: [C.star, C.paperGold, C.core, C.session], size: 0.19, roam: 1.8, height: [0.5, 1.3], flap: 10, day: 1, night: 0.12 });
life.flock({ size: 5, every: 32, cross: 14, height: 3.3, span: 44, wing: 0.3, colors: ['#f8f5ec', '#dde5f2'], day: 1, night: 0.2 });
life.puffs({ at: [[0, 6.9, -4.7]], perEmitter: 3, life: 5, rise: 0.45, size: [0.22, 0.42], colors: ['#f1ebe0', '#e4dfd4'], day: 0.8, night: 0.15 });
life.reset(H.target);
H.onStep((t, dt) => life.update(dt, H.target));
H.onRestart(() => life.reset(H.target));

H.start();
mountUI();
