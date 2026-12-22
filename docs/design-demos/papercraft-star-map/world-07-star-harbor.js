// Demo 07 · 星港灯塔 / The Star Harbor Lighthouse
// A paper sea-chart harbor: 22 projects sail as little paper boats with brand-coloured sails, a cream-and-blue
// lighthouse glows over the water, and a pier, buoys, gulls and printed waves dress the chart.
import * as P2 from 'papercraft/lib/paperkit-2d.js';
import { createHarness } from 'papercraft/harness.js';
import { createLife } from 'papercraft/lib/paper-life.js';
import {
  ringLayout, paintPlaque, printChartGround, mountUI, paintUITheme, legendHTML, stateColor, isActive,
  roundRectPts, ellipsePts, starPts, fillStar, buildRock, buildBush, buildTuft, scatterDressing, FONT,
} from './core.js';

const D = P2.draw2;

const C = {
  ground: '#34536f',
  wash: ['#3f607e', '#304d6b', '#3c5b7c', '#2d4865', '#426685'],
  chart: '#f1efe4',
  chartFringe: 'rgba(255,252,242,0.85)',
  line: '#6d86a6',
  star: '#3f6ec0',
  ink: '#2b3750',
  core: '#fbf8ee',
  cream: '#f4ecd8',
  exec: '#1194aa', session: '#6d4fc4', recent: '#2f62c9', idle: '#7587a4',
  pass: '#3f9275', fail: '#c85a6e',
  plaque: '#f7f0dc', plaqueShade: '#dcd0b8',
  wood: '#a67c55', woodDark: '#6b4e36', woodLight: '#d6b48a',
  stone: '#8f9db2', stoneDark: '#5a687f', stoneLight: '#cfd7e4',
  creamWhite: '#f3ead6', stripe: '#3f5f9c', stripeDark: '#2e4676', roof: '#2f4270', roofDark: '#202f55', roofLight: '#5f77ac',
  pane: '#ffd98a', paneDim: '#b99c6a',
  paperGold: '#d9ab5e',
  seaGrass: '#5d8578', seaGrassDark: '#3c6157', seaGrassLight: '#96b6a5',
  foam: '#e9eeeb', hull: '#e9dfc6',
  surround: '#152230',
  tagPaper: '#f2eccf',
};

const H = createHarness({
  size: [1600, 900],
  ground: C.ground,
  stock: '#eef0f3',
  bounds: { x0: -42, x1: 42, z0: -36, z1: 28 },
  view: { pitch: 46, dist: 56, target: [0, 1.5, 1.45], fov: 26 },
  testView: { dist: 19, target: [0, 2.0, 0] },
  focus: [0, 1.9, 1.45],
  light: { key: '#ffe2c0', keyIntensity: 2.95, keyDir: [-0.8, 0.95, 0.55], fill: '#cfd8ec', fillIntensity: 0.86, sky: '#fff0dc', ground: '#8fa0b4', skyIntensity: 0.45, leak: '#b57a40', softness: 0.26, maxPenumbra: 1.4 },
  lens: { focusBand: 0.3, ramp: 0.3, maxBlur: 13, nearGain: 1.15, exposure: 0.86, tint: [1.01, 0.99, 0.99], contrast: 1.13, saturation: 0.98, greenDesat: 0.12,
    aoTint: '#26384e', edgeLineColor: '#a9b6c4', haze: '#c9d4d6', hazeStart: 34, hazeEnd: 95, hazeAmount: 0.24, vignette: 0.035, vignetteColor: '#10202e', shadowTint: '#1e2e44', shadowLift: 0.025 },
});
const { flags } = H;
document.body.style.background = C.surround;
if (new URLSearchParams(location.search).has('clean')) document.body.classList.add('clean');
paintUITheme(C);
document.getElementById('legend').innerHTML = legendHTML(C);
document.getElementById('summary').textContent = '2 个活跃 · 22 个项目星体';
const layout = ringLayout(H);

// ---------------------------------------------------------------- printed harbor chart
H.printGround((T) => {
  const { g, ppu, X, Z, rnd: r, torn, ribbon, line } = T;
  printChartGround(T, layout, C, {
    cx: 0, cz: 0.9, rx: 18.4, rz: 12.2, plateWash: '#faf7ee',
    compassAt: [-16.3, 5.9], compassR: 1.45, ringAlpha: 0.34, linkAlpha: 0.22,
    extra: (TT, { cx, cz, rx, rz }) => {
      // lat/long grid printed on the chart plate
      g.save();
      g.beginPath(); g.ellipse(X(cx), Z(cz), rx * 0.96 * ppu, rz * 0.96 * ppu, 0, 0, Math.PI * 2); g.clip();
      g.strokeStyle = P2.rgba(C.line, 0.22); g.lineWidth = 0.045 * ppu;
      for (let gx = -18; gx <= 18; gx += 3) { g.beginPath(); g.moveTo(X(gx), Z(-12)); g.lineTo(X(gx), Z(14)); g.stroke(); }
      for (let gz = -10; gz <= 14; gz += 3) { g.beginPath(); g.moveTo(X(-19), Z(gz)); g.lineTo(X(19), Z(gz)); g.stroke(); }
      g.restore();
      // printed waves over the sea washes outside the chart plate
      for (let gx = -27; gx <= 27; gx += 2.1) {
        for (let gz = -22; gz <= 16; gz += 1.55) {
          const ex = (gx / (rx * 1.045)) ** 2 + ((gz - cz) / (rz * 1.05)) ** 2;
          if (ex < 1) continue;
          const px = X(gx + (r() - 0.5) * 0.6), pz = Z(gz + (r() - 0.5) * 0.4);
          g.strokeStyle = P2.rgba(C.foam, 0.2 + r() * 0.22);
          g.lineWidth = 0.06 * ppu;
          g.lineCap = 'round';
          g.beginPath();
          g.moveTo(px - 0.42 * ppu, pz);
          g.quadraticCurveTo(px - 0.2 * ppu, pz - 0.18 * ppu, px, pz);
          g.quadraticCurveTo(px + 0.2 * ppu, pz + 0.18 * ppu, px + 0.42 * ppu, pz - 0.03 * ppu);
          g.stroke();
        }
      }
      // foam scallops along the torn chart's shoreline
      for (let i = 0; i < 84; i += 1) {
        const a = (i / 84) * Math.PI * 2;
        if (r() < 0.4) continue;
        const px = X(cx + Math.cos(a) * rx * 1.012), pz = Z(cz + Math.sin(a) * rz * 1.012);
        g.strokeStyle = P2.rgba(C.foam, 0.45 + r() * 0.25);
        g.lineWidth = 0.07 * ppu;
        g.beginPath(); g.arc(px, pz, (0.16 + r() * 0.12) * ppu, Math.PI * 0.15, Math.PI * 0.85); g.stroke();
      }
      // tiny printed fish & starfish on the chart
      for (let k = 0; k < 14; k += 1) {
        const a = r() * Math.PI * 2, rr = 0.25 + Math.sqrt(r()) * 0.7;
        const x = cx + Math.cos(a) * rx * rr, z = cz + Math.sin(a) * rz * rr;
        g.save(); g.translate(X(x), Z(z)); g.rotate((r() - 0.5) * 1.2);
        g.fillStyle = P2.rgba([C.stripe, C.exec, C.session][Math.floor(r() * 3)], 0.35);
        g.beginPath(); g.ellipse(0, 0, 0.24 * ppu, 0.1 * ppu, 0, 0, Math.PI * 2); g.fill();
        g.beginPath(); g.moveTo(-0.22 * ppu, 0); g.lineTo(-0.4 * ppu, -0.12 * ppu); g.lineTo(-0.4 * ppu, 0.12 * ppu); g.closePath(); g.fill();
        g.restore();
      }
      // small printed island
      torn(ellipsePts(-12.8, -2.2, 2.0, 1.05, 22, r, 0.16), P2.rgba(C.seaGrassLight, 0.55), P2.rgba(C.foam, 0.6));
      torn(ellipsePts(-12.6, -2.3, 1.2, 0.55, 18, r, 0.14), P2.rgba(C.seaGrass, 0.5), 'rgba(0,0,0,0)');
      // cartouche at back right
      torn(ellipsePts(14.4, -2.6, 2.3, 0.62, 26, r, 0.03), P2.rgba(C.ink, 0.28), P2.rgba(C.core, 0.5));
      g.save();
      g.fillStyle = P2.rgba(C.ink, 0.85);
      g.font = `italic 600 ${Math.round(0.31 * ppu)}px ${FONT}`;
      g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText('星港航海图 · HARBOR CHART', X(14.4), Z(-2.6) - 0.04 * ppu);
      g.font = `500 ${Math.round(0.18 * ppu)}px ${FONT}`;
      g.fillStyle = P2.rgba(C.line, 0.95);
      g.fillText('REINTEST HARBOR · PLATE 07', X(14.4), Z(-2.6) + 0.28 * ppu);
      g.restore();
    },
  });
}, { ppu: 24, seed: 27 });

// ---------------------------------------------------------------- project pieces: paper sailboats
const boatOutline = P2.roughen(P2.fromDrawing((g) => {
  D.rect(g, -1.5, 0.02, 3.0, 1.24, 0.24);
  D.rect(g, -0.07, 1.2, 0.14, 2.32, 0.04);
  D.poly(g, [[0.02, 1.48], [1.62, 1.5], [0.02, 3.28]]);
  D.poly(g, [[-0.02, 1.48], [-1.32, 1.52], [-0.02, 2.95]]);
  D.poly(g, [[0, 3.42], [0.52, 3.52], [0, 3.64]]);
}, { w: 3.42, h: 3.72, res: 64, name: 'paper sailboat' }), P2.rng(77), { amp: 0.007, step: 0.06 })
  .map(([x, y]) => [x, y < 0.02 ? 0.02 : y]);

function paintSailboat(P, p) {
  const accent = stateColor(p, C);
  const active = isActive(p);
  const deep = P2.shade(accent, -0.26);
  P.gradient(P2.shade(C.hull, 0.1), P2.shade(C.plaque, -0.08), 0.45);
  P.felt(0.7);
  // mast + pennant
  P.layer(roundRectPts(-0.065, 1.24, 0.13, 2.24, 0.04), C.woodDark, { depth: 0.85, rim: 0.3, shadow: 0.75, lip: 0.65 });
  P.layer([[0, 3.44], [0.5, 3.53], [0, 3.63]], accent, { depth: 0.6, lip: 0.8, shadow: 0.55 });
  // jib (left sail)
  const jib = [[-0.02, 1.5], [-1.32, 1.54], [-0.02, 2.95]];
  P.layer(jib, P2.shade(C.core, -0.03), { depth: 0.9, rim: 0.4, shadow: 0.8, lip: 0.8 });
  P.draw((g) => {
    g.save(); g.beginPath(); jib.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.closePath(); g.clip();
    g.fillStyle = P2.rgba(accent, 0.45);
    for (let k = 0; k < 4; k += 1) { g.beginPath(); g.moveTo(-1.4 + k * 0.34, 1.44); g.lineTo(-1.15 + k * 0.34, 1.44); g.lineTo(-0.5 + k * 0.34, 3.1); g.lineTo(-0.75 + k * 0.34, 3.1); g.closePath(); g.fill(); }
    g.restore();
    g.strokeStyle = P2.rgba(C.ink, 0.35); g.lineWidth = 0.045;
    g.beginPath(); g.moveTo(-1.22, 1.6); g.lineTo(-0.14, 1.6); g.stroke();
  });
  // main sail (right)
  const main = [[0.02, 1.5], [1.62, 1.52], [0.02, 3.28]];
  P.layer(main, active ? P2.mix(accent, C.core, 0.62) : P2.mix(accent, C.core, 0.2), { depth: 1.0, rim: 0.45, shadow: 0.9, lip: 0.85 });
  if (active) P.glow((gc) => { gc.beginPath(); main.forEach(([x, y], i) => (i ? gc.lineTo(x, y) : gc.moveTo(x, y))); gc.closePath(); gc.fill(); });
  P.draw((g) => {
    g.save(); g.beginPath(); main.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.closePath(); g.clip();
    g.fillStyle = P2.rgba(deep, 0.42);
    g.beginPath(); g.moveTo(0.0, 2.18); g.lineTo(1.7, 1.9); g.lineTo(1.7, 2.04); g.lineTo(0.0, 2.34); g.closePath(); g.fill();
    g.beginPath(); g.moveTo(0.0, 2.62); g.lineTo(1.2, 2.42); g.lineTo(1.2, 2.52); g.lineTo(0.0, 2.74); g.closePath(); g.fill();
    g.restore();
    g.fillStyle = active ? C.core : P2.rgba(C.core, 0.9);
    fillStar(g, 0.56, 2.16, 0.24, 4, 0.4);
    g.fillStyle = P2.rgba(C.plaque, 0.98);
    g.beginPath(); g.arc(0.56, 2.16, 0.07, 0, Math.PI * 2); g.fill();
    g.strokeStyle = P2.rgba(C.ink, 0.32); g.lineWidth = 0.045;
    g.beginPath(); g.moveTo(0.08, 1.62); g.lineTo(1.5, 1.63); g.stroke();
  });
  // hull with plank seams, carrying the project nameplate
  P.layer(roundRectPts(-1.5, 0.02, 3.0, 1.24, 0.24), C.hull, { depth: 0.95, rim: 0.4, shadow: 0.85, lip: 0.8 });
  P.draw((g) => {
    g.strokeStyle = P2.rgba(C.woodDark, 0.35); g.lineWidth = 0.045;
    g.beginPath(); g.moveTo(-1.38, 1.16); g.lineTo(1.38, 1.16); g.stroke();
    g.beginPath(); g.moveTo(-1.34, 0.13); g.lineTo(1.34, 0.13); g.stroke();
  });
  paintPlaque(P, p, C, { x0: -1.42, y0: 0.06, x1: 1.42, y1: 1.22 });
  P.layer(roundRectPts(-1.5, 1.19, 3.0, 0.14, 0.07), C.stripeDark, { depth: 0.65, lip: 0.65, shadow: 0.6 });
  P.draw((g) => {
    g.fillStyle = C.paperGold;
    fillStar(g, -1.28, 0.3, 0.075, 4, 0.36);
    fillStar(g, 1.28, 0.3, 0.075, 4, 0.36);
  });
  P.innerShade(P2.shade(C.ink, -0.08), { alpha: 0.14, blurPx: 8 });
}

function placeProject(it, override = {}) {
  const h = H.popup(boatOutline, (P) => paintSailboat(P, it.p), {
    x: it.x, z: it.z, scale: it.scale * 0.86 * (override.scaleMul ?? 1), sway: 0.3, solid: 0.4 * it.scale, res: 1, ...override,
  });
  if (isActive(it.p)) {
    H.glowing(h.group);
    H.lamp(it.x, 2.2 * it.scale, it.z + 0.6, 0.55, 7 * it.scale);
  }
  return h;
}

// ---------------------------------------------------------------- landmark: star harbor lighthouse
const lighthouseOutline = P2.roughen(P2.fromDrawing((g) => {
  D.ell(g, 0, 0.6, 2.35, 0.58);
  D.poly(g, [[-1.3, 0.5], [1.3, 0.5], [0.84, 5.3], [-0.84, 5.3]]);
  D.rect(g, -1.18, 5.24, 2.36, 0.26, 0.08);
  D.rect(g, -0.74, 5.48, 1.48, 1.0, 0.1);
  D.poly(g, [[-1.08, 6.46], [0, 7.34], [1.08, 6.46]]);
  D.rect(g, -0.07, 7.28, 0.14, 0.42, 0.05);
  D.ell(g, 0, 7.78, 0.17, 0.17);
}, { w: 4.8, h: 8.0, res: 80, name: 'harbor lighthouse' }), P2.rng(78), { amp: 0.008, step: 0.06 })
  .map(([x, y]) => [x, y < 0.04 ? 0 : y]);

function paintLighthouse(P) {
  P.gradient(P2.shade(C.cream, 0.1), P2.shade(C.plaque, -0.1), 0.45);
  P.felt(0.7);
  // base rock mound
  P.layer((g) => { g.beginPath(); g.ellipse(-0.6, 0.48, 1.7, 0.56, 0.05, 0, Math.PI * 2); g.fill(); g.beginPath(); g.ellipse(0.9, 0.42, 1.4, 0.48, -0.05, 0, Math.PI * 2); g.fill(); }, C.stone, { depth: 0.85, rim: 0.4, shadow: 0.8, lip: 0.75 });
  P.marks('tick', { color: P2.rgba(C.stoneDark, 0.5), alpha: 0.45, size: 0.09, density: 0.7 });
  // tower: cream paper with two blue bands (clipped to the tower shape)
  const tower = [[-1.3, 0.5], [1.3, 0.5], [0.84, 5.3], [-0.84, 5.3]];
  P.layer(tower, C.creamWhite, { depth: 1.0, rim: 0.45, shadow: 0.9, lip: 0.85 });
  P.draw((g) => {
    g.save(); g.beginPath(); tower.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.closePath(); g.clip();
    g.fillStyle = P2.rgba(C.stripe, 0.95);
    g.beginPath(); g.moveTo(-1.4, 1.5); g.lineTo(1.4, 1.5); g.lineTo(1.3, 2.26); g.lineTo(-1.3, 2.26); g.closePath(); g.fill();
    g.beginPath(); g.moveTo(-1.1, 3.36); g.lineTo(1.1, 3.36); g.lineTo(1.0, 4.02); g.lineTo(-1.0, 4.02); g.closePath(); g.fill();
    g.fillStyle = P2.rgba(C.core, 0.2);
    g.beginPath(); g.moveTo(-1.4, 1.5); g.lineTo(-0.6, 1.5); g.lineTo(-0.5, 2.26); g.lineTo(-1.3, 2.26); g.closePath(); g.fill();
    g.restore();
    // stone courses at the foot
    g.strokeStyle = P2.rgba(C.ink, 0.22); g.lineWidth = 0.045;
    for (let l = 0; l < 3; l += 1) { g.beginPath(); g.moveTo(-1.25 + l * 0.04, 0.72 + l * 0.2); g.lineTo(1.25 - l * 0.04, 0.72 + l * 0.2); g.stroke(); }
    // door + windows
    g.fillStyle = C.stripeDark;
    g.beginPath(); g.roundRect(-0.34, 0.5, 0.68, 0.98, 0.28); g.fill();
    g.fillStyle = C.paperGold; g.beginPath(); g.arc(0.16, 1.0, 0.055, 0, Math.PI * 2); g.fill();
    g.strokeStyle = P2.rgba(C.stripeDark, 0.9); g.lineWidth = 0.06;
    for (const wy of [2.7, 3.0, 4.55]) { g.beginPath(); g.roundRect(-0.17, wy, 0.34, 0.5, 0.16); g.stroke(); g.fillStyle = P2.rgba(C.pane, 0.75); g.fill(); }
    g.strokeStyle = P2.rgba(C.core, 0.6); g.lineWidth = 0.035;
    for (const wy of [2.7, 3.0, 4.55]) { g.beginPath(); g.moveTo(0, wy + 0.05); g.lineTo(0, wy + 0.45); g.stroke(); }
  });
  // gallery deck + railing
  P.layer(roundRectPts(-1.16, 5.24, 2.32, 0.24, 0.08), C.stripeDark, { depth: 0.9, rim: 0.4, shadow: 0.8, lip: 0.8 });
  P.draw((g) => {
    g.strokeStyle = C.creamWhite; g.lineWidth = 0.055;
    g.beginPath(); g.moveTo(-1.08, 5.62); g.lineTo(1.08, 5.62); g.stroke();
    for (let k = -4; k <= 4; k += 1) { g.beginPath(); g.moveTo(k * 0.26, 5.46); g.lineTo(k * 0.26, 5.66); g.stroke(); }
  });
  // glowing lamp room
  const lampRoom = roundRectPts(-0.74, 5.48, 1.48, 1.0, 0.1);
  P.layer(lampRoom, C.pane, { depth: 0.85, rim: 0.4, shadow: 0.75, lip: 0.8 });
  P.glow((gc) => { gc.beginPath(); gc.arc(0, 5.98, 1.25, 0, Math.PI * 2); gc.fill(); });
  P.draw((g) => {
    g.strokeStyle = P2.rgba(C.stripeDark, 0.85); g.lineWidth = 0.07;
    for (const lx of [-0.36, 0, 0.36]) { g.beginPath(); g.moveTo(lx, 5.5); g.lineTo(lx, 6.46); g.stroke(); }
    g.beginPath(); g.moveTo(-0.72, 5.98); g.lineTo(0.72, 5.98); g.stroke();
    g.fillStyle = C.core; g.beginPath(); g.arc(0, 6.02, 0.2, 0, Math.PI * 2); g.fill();
    g.fillStyle = C.paperGold; fillStar(g, 0, 6.02, 0.17, 4, 0.4);
  });
  // roof + finial
  P.layer([[-1.08, 6.46], [0, 7.32], [1.08, 6.46]], C.roof, { depth: 1.0, rim: 0.45, shadow: 0.85, lip: 0.85 });
  P.marks('scallop', { color: P2.shade(C.roofDark, -0.1), alpha: 0.65, size: 0.11, density: 0.95, region: { x0: -0.72, x1: 0.72, y0: 6.5, y1: 6.82 } });
  P.marks('dot', { color: P2.rgba(C.paperGold, 0.6), alpha: 0.55, size: 0.05, density: 0.6, region: { x0: -0.6, x1: 0.6, y0: 6.84, y1: 7.14 } });
  P.layer(roundRectPts(-0.07, 7.26, 0.14, 0.42, 0.05), C.woodDark, { depth: 0.6, lip: 0.6, shadow: 0.55 });
  P.layer(starPts(0, 7.78, 0.2, 4, 0.36), C.paperGold, { depth: 0.6, lip: 0.85, shadow: 0.6 });
  // painted name on the tower foot
  P.text('星港灯塔', 0, 5.06, { size: 0.34, color: C.stripeDark, weight: 700, font: FONT, maxWidth: 1.6 });
  P.innerShade(P2.shade(C.ink, -0.06), { alpha: 0.16, blurPx: 9 });
}

function buildLandmark() {
  const lh = H.popup(lighthouseOutline, paintLighthouse, { x: 0, z: -4.9, scale: 1.0, sway: 0.02, solid: 1.0, cross: true });
  H.glowing(lh.group);
  H.lamp(0, 5.9, -4.4, 1.25, 14);
  H.lamp(0, 2.4, -3.4, 0.55, 8);
}

// ---------------------------------------------------------------- dressing
function buildPier(x, z, r, o = {}) {
  const scale = o.scale ?? 1;
  const pts = P2.roughen(P2.fromDrawing((g) => {
    D.rect(g, -2.1, 0.86, 4.2, 0.26, 0.06);
    for (let k = 0; k < 4; k += 1) D.rect(g, -1.92 + k * 1.22, 0, 0.22, 2.1, 0.05);
    D.rect(g, -2.1, 1.32, 4.2, 0.12, 0.05);
  }, { w: 4.32, h: 2.2, res: 56, name: 'harbor pier' }), r, { amp: 0.008 }).map(([px, py]) => [px, py < 0.03 ? 0 : py]);
  const paint = (P) => {
    P.gradient(C.woodLight, C.wood, 0.45); P.felt(0.6);
    P.marks('stripe', { color: P2.rgba(C.woodDark, 0.45), alpha: 0.4, size: 0.09, density: 0.85, region: { x0: -2.0, x1: 2.0, y0: 0.88, y1: 1.1 }, angle: Math.PI / 2 });
    P.draw((g) => { g.fillStyle = P2.rgba(C.woodDark, 0.55); for (let k = 0; k < 4; k += 1) { g.beginPath(); g.arc(-1.81 + k * 1.22, 1.9, 0.07, 0, Math.PI * 2); g.fill(); } });
  };
  return H.popup(pts, paint, { x, z, scale, yaw: (r() - 0.5) * 0.2, sway: 0, solid: 0.5 * scale });
}

function buildBuoy(x, z, r, o = {}) {
  const scale = o.scale ?? 1;
  const col = o.col || (r() < 0.5 ? C.exec : C.session);
  const pts = P2.fromDrawing((g) => {
    D.ell(g, -0.26, 0.46, 0.46, 0.46);
    D.ell(g, 0.26, 0.46, 0.46, 0.46);
    D.rect(g, -0.07, 0.9, 0.14, 1.6, 0.04);
    D.poly(g, [[0, 2.4], [0.5, 2.54], [0, 2.68]]);
    D.ell(g, 0, 1.66, 0.24, 0.28);
  }, { w: 1.55, h: 2.75, res: 52, name: 'harbor buoy' });
  const paint = (P) => {
    P.gradient(C.creamWhite, P2.shade(C.plaque, -0.05), 0.45); P.felt(0.65);
    const body = ellipsePts(0, 0.46, 0.72, 0.46, 28);
    P.layer(body, col, { depth: 0.85, rim: 0.4, shadow: 0.75, lip: 0.8 });
    P.marks('stripe', { color: P2.rgba(C.core, 0.6), alpha: 0.55, size: 0.11, density: 0.9, region: { x0: -0.6, x1: 0.6, y0: 0.12, y1: 0.8 }, angle: Math.PI / 2 });
    P.layer(roundRectPts(-0.06, 0.9, 0.12, 1.58, 0.04), C.woodDark, { depth: 0.65, lip: 0.6, shadow: 0.6 });
    const orb = ellipsePts(0, 1.66, 0.23, 0.27, 22);
    P.layer(orb, C.pane, { depth: 0.65, rim: 0.35, shadow: 0.6, lip: 0.8 });
    P.glow((gc) => { gc.beginPath(); gc.arc(0, 1.66, 0.5, 0, Math.PI * 2); gc.fill(); });
    P.draw((g) => { g.fillStyle = C.paperGold; fillStar(g, 0, 1.66, 0.11, 4, 0.4); });
    P.layer(roundRectPts(-0.12, 1.94, 0.24, 0.1, 0.04), C.woodDark, { depth: 0.5, lip: 0.5 });
    P.layer([[0, 2.4], [0.48, 2.54], [0, 2.66]], col, { depth: 0.55, lip: 0.8, shadow: 0.5 });
  };
  const h = H.popup(pts, paint, { x, z, scale, sway: 0.35, solid: 0.3 * scale });
  H.glowing(h.group);
  H.lamp(x, 1.66 * scale, z, 0.5, 6.5 * scale);
  return h;
}

function buildHarborHut(x, z, r, o = {}) {
  const scale = o.scale ?? 1;
  const pts = P2.roughen(P2.fromDrawing((g) => {
    D.rect(g, -1.05, 0, 2.1, 1.45, 0.08);
    D.poly(g, [[-1.35, 1.4], [0, 2.4], [1.35, 1.4]]);
    D.rect(g, 0.42, 2.0, 0.3, 0.56, 0.05);
  }, { w: 2.8, h: 2.65, res: 56, name: 'harbor hut' }), r, { amp: 0.008, step: 0.06 }).map(([px, py]) => [px, py < 0.03 ? 0 : py]);
  const paint = (P) => {
    P.gradient(P2.shade(C.creamWhite, 0.08), P2.shade(C.plaque, -0.08), 0.45); P.felt(0.65);
    P.layer(roundRectPts(0.4, 1.98, 0.34, 0.58, 0.06), C.stone, { depth: 0.75, lip: 0.65, shadow: 0.65 });
    P.layer(roundRectPts(-1.03, 0.02, 2.06, 1.4, 0.06), C.creamWhite, { depth: 0.9, rim: 0.4, shadow: 0.8, lip: 0.8 });
    P.marks('hatch', { color: P2.rgba(C.wood, 0.65), alpha: 0.45, size: 0.09, density: 0.8, region: { x0: -1.0, x1: 1.0, y0: 0.04, y1: 1.38 }, angle: Math.PI / 2 });
    // big glowing door/window
    const pane = roundRectPts(-0.42, 0.3, 0.84, 0.86, 0.12);
    P.layer(pane, C.paneDim, { depth: 0.65, rim: 0.3, shadow: 0.6, lip: 0.7 });
    P.draw((g) => { g.strokeStyle = P2.rgba(C.woodDark, 0.8); g.lineWidth = 0.05; g.beginPath(); g.moveTo(0, 0.3); g.lineTo(0, 1.16); g.moveTo(-0.42, 0.74); g.lineTo(0.42, 0.74); g.stroke(); });
    // blue roof with scallops and a little star
    P.layer([[-1.32, 1.42], [0, 2.4], [1.32, 1.42]], C.roof, { depth: 1.0, rim: 0.45, shadow: 0.85, lip: 0.85 });
    P.marks('scallop', { color: P2.shade(C.roofDark, -0.1), alpha: 0.6, size: 0.1, density: 0.95, region: { x0: -0.8, x1: 0.8, y0: 1.46, y1: 1.86 } });
    P.draw((g) => { g.fillStyle = C.paperGold; fillStar(g, 0, 1.96, 0.12, 4, 0.36); });
    P.innerShade(P2.shade(C.ink, -0.05), { alpha: 0.16, blurPx: 8 });
  };
  return H.popup(pts, paint, { x, z, scale, yaw: (r() - 0.5) * 0.25, sway: 0, solid: 0.45 * scale });
}

function buildGullPost(x, z, r, o = {}) {
  const scale = o.scale ?? 1;
  const pts = P2.fromDrawing((g) => {
    D.rect(g, -0.3, 0, 0.6, 0.22, 0.06);
    D.rect(g, -0.065, 0.2, 0.13, 1.72, 0.04);
    D.ell(g, 0, 2.06, 0.36, 0.22);
    D.ell(g, 0.28, 2.26, 0.2, 0.18);
    D.poly(g, [[-0.28, 2.12], [-0.7, 2.36], [-0.3, 2.26]]);
  }, { w: 1.5, h: 2.56, res: 52, name: 'gull post' });
  const paint = (P) => {
    P.gradient(C.woodLight, C.wood, 0.45); P.felt(0.6);
    P.layer(roundRectPts(-0.28, 0.04, 0.56, 0.2, 0.06), C.stoneDark, { depth: 0.6, lip: 0.55, shadow: 0.6 });
    P.layer(roundRectPts(-0.06, 0.22, 0.12, 1.7, 0.04), C.wood, { depth: 0.65, lip: 0.6, shadow: 0.6 });
    P.layer(ellipsePts(0, 2.06, 0.34, 0.21, 24), C.creamWhite, { depth: 0.75, rim: 0.4, shadow: 0.65, lip: 0.8 });
    P.layer([[0.04, 2.14], [0.62, 2.34], [0.42, 2.12]], C.stripe, { depth: 0.55, lip: 0.75, shadow: 0.5 });
    P.layer(ellipsePts(0.27, 2.25, 0.18, 0.16, 20), C.creamWhite, { depth: 0.7, rim: 0.35, shadow: 0.6, lip: 0.8 });
    P.draw((g) => { g.fillStyle = C.paperGold; g.beginPath(); g.moveTo(0.43, 2.27); g.lineTo(0.6, 2.22); g.lineTo(0.43, 2.18); g.closePath(); g.fill(); g.fillStyle = C.ink; g.beginPath(); g.arc(0.32, 2.3, 0.03, 0, Math.PI * 2); g.fill(); });
  };
  return H.popup(pts, paint, { x, z, scale, sway: 0.12, solid: 0.3 * scale });
}

function buildCrate(x, z, r, o = {}) {
  const scale = o.scale ?? 1;
  const pts = P2.roughen([[0, 0], [1.1, 0], [1.1, 0.95], [0, 0.95]], r, { amp: 0.02, step: 0.08 });
  const paint = (P) => {
    P.gradient(C.woodLight, C.wood, 0.45); P.felt(0.6);
    P.draw((g) => { g.strokeStyle = P2.rgba(C.woodDark, 0.7); g.lineWidth = 0.07; g.strokeRect(0.12, 0.12, 0.86, 0.71); g.beginPath(); g.moveTo(0.14, 0.14); g.lineTo(0.96, 0.81); g.moveTo(0.96, 0.14); g.lineTo(0.14, 0.81); g.stroke(); });
    P.layer(roundRectPts(0.34, 0.58, 0.42, 0.24, 0.04), C.plaque, { depth: 0.45, lip: 0.6, shadow: 0.45 });
    P.draw((g) => { g.fillStyle = C.exec; fillStar(g, 0.55, 0.7, 0.08, 4, 0.36); });
  };
  return H.popup(pts, paint, { x, z, scale, yaw: (r() - 0.5) * 0.8, sway: 0, solid: 0.4 * scale });
}

// ---------------------------------------------------------------- build
function buildWorld() {
  buildLandmark();
  layout.items.forEach((it) => placeProject(it));
  const avoid = (x, z, m = 0) =>
    layout.items.some((it) => Math.hypot(x - it.x, z - it.z) < 2.0 + m) ||
    Math.hypot(x, z + 4.9) < 4.0 + m;
  const kinds = [
    { name: 'hut', build: (x, z, r, o) => buildHarborHut(x, z, r, o) },
    { name: 'buoy', build: (x, z, r, o) => buildBuoy(x, z, r, o) },
    { name: 'gull', build: (x, z, r, o) => buildGullPost(x, z, r, o) },
    { name: 'crate', build: (x, z, r, o) => buildCrate(x, z, r, o) },
    { name: 'rock', build: (x, z, r, o) => buildRock(H, C, x, z, r, { scale: (o.scale ?? 1) * (0.6 + r() * 0.28), col: r() < 0.5 ? C.stone : C.stoneLight }) },
    { name: 'bush', build: (x, z, r, o) => buildBush(H, C, x, z, r, { scale: (o.scale ?? 1) * (0.62 + r() * 0.22), col: r() < 0.5 ? C.seaGrass : C.seaGrassDark, accent: [C.foam, C.paperGold][Math.floor(r() * 2)] }) },
    { name: 'tuft', build: (x, z, r, o) => buildTuft(H, C, x, z, r, { scale: (o.scale ?? 1) * (0.68 + r() * 0.24), col: C.seaGrass, accent: [C.foam, C.stripe][Math.floor(r() * 2)] }) },
  ];
  const rng = P2.rng(277);
  scatterDressing(H, { rng, avoid, kinds, spacing: 3.5, groupMin: 2, groupMax: 4,
    zone: (x, z) => ((x / 17.9) ** 2 + ((z - 0.9) / 11.9) ** 2) < 1 });
  // deliberate harbor pieces flanking the lighthouse, clear of the three rows
  buildPier(-8.6, -2.2, rng, { scale: 1.2 });
  buildHarborHut(8.6, -2.3, rng, { scale: 1.25 });
  buildBuoy(-4.8, -2.0, rng, { scale: 1.0, col: C.exec });
  buildBuoy(4.8, -2.0, rng, { scale: 1.0, col: C.session });
  buildGullPost(-11.8, -1.8, rng, { scale: 1.0 });
  buildGullPost(11.8, -1.8, rng, { scale: 1.0 });
  // foreground: blurred rocks and grass at the bottom corners
  const fr = P2.rng(377);
  for (const sx of [-1.06, 1.06]) {
    const p = H.groundAt(sx, -1.03);
    if (p) buildRock(H, C, p.x, p.z + 4.2, fr, { scale: 1.7, col: C.stone, res: 0.75 });
  }
  for (const [sx, dz] of [[-0.66, 6.5], [-0.1, 5.9], [0.4, 6.4], [0.76, 6.6]]) {
    const p = H.groundAt(sx, -1.03);
    if (p) buildBush(H, C, p.x + (fr() - 0.5), p.z + dz, fr, { scale: 1.15, col: C.seaGrass, accent: C.foam, res: 0.75 });
  }
}

if (flags.TEST) {
  placeProject({ ...layout.items[18], x: -1.3, z: 0.7 });
  buildHarborHut(2.5, 0.9, P2.rng(8), { scale: 0.9 });
  buildBuoy(0.6, 1.9, P2.rng(9), { scale: 0.8 });
} else {
  buildWorld();
}

// ---------------------------------------------------------------- life: gulls, sea mist, drifting spray
const life = createLife({ scene: H.scene, camera: H.camera, heroHeight: H.heroHeight, seed: 77, wind: [1.1, 0.3], box: { w: 30, d: 24, h: 7 } });
life.flock({ size: 6, every: 30, cross: 14, height: 3.6, span: 46, wing: 0.32, colors: ['#fbf8ee', '#dfe8f0'], day: 1, night: 0.25 });
life.mist({ count: 6, size: [6.5, 9.0], y: 0.7, alpha: 0.1, drift: 0.3, color: '#e9efee', day: 1, night: 0.8 });
life.motes({ count: 26, colors: ['#fff7e0', C.foam, '#c9dcf2'], size: [0.035, 0.06], speed: [0.14, 0.34], height: [0.4, 2.8], rise: 0.03, glow: 0.25, day: 1, night: 0.5 });
life.flyers({ count: 8, colors: [C.creamWhite, C.foam], size: 0.12, roam: 2.2, height: [0.8, 2.2], flap: 8, day: 1, night: 0.15 });
life.reset(H.target);
H.onStep((t, dt) => life.update(dt, H.target));
H.onRestart(() => life.reset(H.target));

H.start();
mountUI();
