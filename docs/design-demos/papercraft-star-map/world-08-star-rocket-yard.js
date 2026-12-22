// Demo 08 · 星箭发射场 / The Star Rocket Yard
// A cool pale-blue paper launch yard: 22 projects stand as cream rockets on printed pads with brand-coloured fins and
// noses, a tall launch vehicle and gantry command tower rise at the back, tanks, dishes, masts and rovers fill the yard.
import * as P2 from 'papercraft/lib/paperkit-2d.js';
import { createHarness } from 'papercraft/harness.js';
import { createLife } from 'papercraft/lib/paper-life.js';
import {
  ringLayout, paintPlaque, printChartGround, mountUI, paintUITheme, legendHTML, stateColor, isActive,
  roundRectPts, ellipsePts, starPts, fillStar, buildRock, scatterDressing, FONT,
} from './core.js';

const D = P2.draw2;

const C = {
  ground: '#b7c2d2',
  wash: ['#c4cedb', '#b0bccd', '#c6c8da', '#acb9cb', '#c1cad7'],
  chart: '#eef0ea',
  chartFringe: 'rgba(252,252,246,0.82)',
  line: '#6c7c99',
  star: '#3f6ec0',
  ink: '#2b3550',
  core: '#fdfaf0',
  cream: '#f1ead9',
  exec: '#0f8fa3', session: '#6d4fc4', recent: '#2f62c9', idle: '#7887a5',
  pass: '#3f9275', fail: '#c85a6e',
  plaque: '#f7f3e6', plaqueShade: '#dbd5c4',
  steel: '#8c97ab', steelDark: '#525d75', steelLight: '#ccd3df',
  pad: '#7f8aa1', padDark: '#566178',
  rocketWhite: '#f5f1e6', rocketShade: '#d9d4c6',
  bandCyan: '#26a0b6', bandViolet: '#6d59c9', bandBlue: '#3b6fc9', bandDeep: '#2c3f6b',
  pane: '#ffd88a', paneDim: '#b6a782',
  paperGold: '#d9ab5e',
  smoke: '#eef0f2', smokeShade: '#cbd2dc',
  rock: '#9aa4b6', rockDark: '#69758c',
  surround: '#a9b4c5',
  tagPaper: '#f4f0e3',
};

const H = createHarness({
  size: [1600, 900],
  ground: C.ground,
  stock: '#eef0f3',
  bounds: { x0: -42, x1: 42, z0: -36, z1: 28 },
  view: { pitch: 46, dist: 56, target: [0, 1.5, 1.45], fov: 26 },
  testView: { dist: 19, target: [0, 2.0, 0] },
  focus: [0, 1.9, 1.45],
  light: { key: '#ffe4c4', keyIntensity: 2.7, keyDir: [-0.8, 0.95, 0.55], fill: '#d2dbec', fillIntensity: 0.72, sky: '#fff1de', ground: '#8695aa', skyIntensity: 0.36, leak: '#ad7c4a', softness: 0.26, maxPenumbra: 1.4 },
  lens: { focusBand: 0.3, ramp: 0.3, maxBlur: 13, nearGain: 1.15, exposure: 0.8, tint: [1.01, 0.995, 0.995], contrast: 1.15, saturation: 1.04, greenDesat: 0.12,
    aoTint: '#2a364c', edgeLineColor: '#9aa6b6', haze: '#cdd5da', hazeStart: 38, hazeEnd: 95, hazeAmount: 0.16, vignette: 0.045, vignetteColor: '#1c2636', shadowTint: '#223048', shadowLift: 0.03 },
});
const { flags } = H;
document.body.style.background = C.surround;
if (new URLSearchParams(location.search).has('clean')) document.body.classList.add('clean');
paintUITheme(C);
document.getElementById('legend').innerHTML = legendHTML(C);
document.getElementById('summary').textContent = '2 个活跃 · 22 个项目星体';
const layout = ringLayout(H);

// ---------------------------------------------------------------- printed launch-chart ground
H.printGround((T) => {
  const { g, ppu, X, Z, rnd: r, torn, ribbon, line } = T;
  printChartGround(T, layout, C, {
    cx: 0, cz: 0.9, rx: 18.4, rz: 12.2, plateWash: '#f8f8f2',
    compassAt: [-16.3, 5.9], compassR: 1.45, ringAlpha: 0.32, linkAlpha: 0.22,
    extra: (TT, { cx, cz, rx, rz }) => {
      // launch pad rings printed around the great rocket at the back
      for (const [rr, dash, alpha] of [[3.1, [0.4, 0.24], 0.6], [3.7, null, 0.4], [4.5, [0.18, 0.3], 0.3]]) {
        g.save();
        if (dash) g.setLineDash(dash.map((d) => d * ppu));
        g.strokeStyle = P2.rgba(C.bandDeep, alpha); g.lineWidth = 0.07 * ppu;
        g.beginPath(); g.ellipse(X(0), Z(-4.6), rr * ppu, rr * 0.86 * ppu, 0, 0, Math.PI * 2); g.stroke();
        g.restore();
      }
      // printed launch-pad chevrons facing inward at the ring's sides
      for (let i = 0; i < 20; i += 1) {
        const a = (i / 20) * Math.PI * 2;
        const px = X(Math.cos(a) * 4.1), pz = Z(-4.6 + Math.sin(a) * 4.1 * 0.86);
        g.save(); g.translate(px, pz); g.rotate(a);
        g.fillStyle = P2.rgba([C.bandCyan, C.bandBlue, C.bandViolet][i % 3], 0.42);
        g.beginPath(); g.moveTo(0, -0.12 * ppu); g.lineTo(0.22 * ppu, 0); g.lineTo(0, 0.12 * ppu); g.closePath(); g.fill();
        g.restore();
      }
      // dotted transfer orbits over the chart plate
      for (const [ex, ez, erx, erz, col] of [[0, 0.9, 16.6, 10.8, C.bandBlue], [0, 0.9, 13.4, 8.8, C.bandViolet]]) {
        g.save();
        g.setLineDash([0.16 * ppu, 0.34 * ppu]);
        g.strokeStyle = P2.rgba(col, 0.34); g.lineWidth = 0.065 * ppu;
        g.beginPath(); g.ellipse(X(ex), Z(ez), erx * ppu, erz * ppu, -0.12, 0, Math.PI * 2); g.stroke();
        g.restore();
      }
      // small printed mission stars and crosshair marks
      for (let k = 0; k < 22; k += 1) {
        const a = r() * Math.PI * 2, rr = Math.sqrt(r()) * 0.9;
        const x = cx + Math.cos(a) * rx * rr, z = cz + Math.sin(a) * rz * rr;
        g.fillStyle = P2.rgba([C.bandBlue, C.bandViolet, C.bandCyan, C.paperGold][Math.floor(r() * 4)], 0.5);
        fillStar(g, X(x), Z(z), (0.08 + r() * 0.09) * ppu, 4, 0.38);
      }
      // cartouche at back right
      torn(ellipsePts(14.8, -4.2, 2.3, 0.62, 26, r, 0.03), P2.rgba(C.ink, 0.26), P2.rgba(C.core, 0.5));
      g.save();
      g.fillStyle = P2.rgba(C.ink, 0.85);
      g.font = `italic 600 ${Math.round(0.31 * ppu)}px ${FONT}`;
      g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText('星箭发射场 · LAUNCH YARD', X(14.8), Z(-4.2) - 0.04 * ppu);
      g.font = `500 ${Math.round(0.18 * ppu)}px ${FONT}`;
      g.fillStyle = P2.rgba(C.line, 0.95);
      g.fillText('REINTEST ORBITAL · PLATE 08', X(14.8), Z(-4.2) + 0.28 * ppu);
      g.restore();
    },
  });
}, { ppu: 24, seed: 28 });

// ---------------------------------------------------------------- project pieces: pad rockets
const rocketOutline = P2.roughen(P2.fromDrawing((g) => {
  D.rect(g, -1.5, 0, 3.0, 1.28, 0.2);
  D.rect(g, -0.28, 1.14, 0.56, 0.14, 0.04);
  D.rect(g, -0.43, 1.2, 0.86, 1.62, 0.1);
  D.poly(g, [[-0.43, 2.78], [-0.4, 3.0], [-0.26, 3.2], [0, 3.42], [0.26, 3.2], [0.4, 3.0], [0.43, 2.78]]);
  D.poly(g, [[-0.34, 1.74], [-0.95, 1.24], [-0.34, 1.24]]);
  D.poly(g, [[0.34, 1.74], [0.95, 1.24], [0.34, 1.24]]);
}, { w: 3.2, h: 3.46, res: 64, name: 'star rocket' }), P2.rng(88), { amp: 0.006, step: 0.06 })
  .map(([x, y]) => [x, y < 0.02 ? 0.02 : y]);

function paintPadRocket(P, p) {
  const accent = stateColor(p, C);
  const active = isActive(p);
  const deep = P2.shade(accent, -0.28);
  const lite = P2.mix(accent, C.core, 0.45);
  P.gradient(P2.shade(C.plaque, 0.1), P2.shade(C.plaque, -0.09), 0.45);
  P.felt(0.7);
  // fins behind the body, in the project's status colour
  P.layer([[-0.36, 1.72], [-0.94, 1.25], [-0.36, 1.25]], deep, { depth: 0.75, rim: 0.42, shadow: 0.7, lip: 0.78 });
  P.layer([[0.36, 1.72], [0.94, 1.25], [0.36, 1.25]], deep, { depth: 0.75, rim: 0.42, shadow: 0.7, lip: 0.78 });
  P.draw((g) => {
    g.fillStyle = P2.rgba(C.core, 0.4);
    for (const sx of [-1, 1]) { g.beginPath(); g.moveTo(sx * 0.44, 1.56); g.lineTo(sx * 0.8, 1.32); g.lineTo(sx * 0.68, 1.32); g.lineTo(sx * 0.44, 1.44); g.closePath(); g.fill(); }
  });
  // nozzle
  P.layer(roundRectPts(-0.27, 1.15, 0.54, 0.14, 0.04), C.steelDark, { depth: 0.6, lip: 0.55, shadow: 0.55 });
  // body
  const body = roundRectPts(-0.42, 1.2, 0.84, 1.64, 0.1);
  P.layer(body, C.rocketWhite, { depth: 1.05, rim: 0.45, shadow: 0.92, lip: 0.85 });
  P.draw((g) => {
    g.fillStyle = P2.rgba(deep, 0.16);
    g.fillRect(-0.38, 1.22, 0.11, 1.6);
    g.fillStyle = P2.rgba(C.steelDark, 0.14);
    g.fillRect(0.28, 1.22, 0.1, 1.6);
  });
  // pointed nose cone in the status colour
  const nose = [[-0.42, 2.76], [-0.38, 3.0], [-0.25, 3.19], [0, 3.4], [0.25, 3.19], [0.38, 3.0], [0.42, 2.76]];
  P.layer(nose, active ? lite : accent, { depth: 0.82, rim: 0.42, shadow: 0.75, lip: 0.84 });
  if (active) P.glow((gc) => { gc.beginPath(); gc.arc(0, 2.4, 0.55, 0, Math.PI * 2); gc.fill(); });
  P.draw((g) => {
    g.fillStyle = P2.rgba(C.core, 0.38);
    g.beginPath(); g.moveTo(-0.22, 2.8); g.lineTo(-0.06, 3.2); g.lineTo(0.02, 3.2); g.lineTo(-0.14, 2.8); g.closePath(); g.fill();
  });
  // twin status stripes + rivets
  P.layer(roundRectPts(-0.42, 2.56, 0.84, 0.13, 0.04), deep, { depth: 0.6, lip: 0.65, shadow: 0.55 });
  P.layer(roundRectPts(-0.42, 1.44, 0.84, 0.12, 0.04), accent, { depth: 0.6, lip: 0.65, shadow: 0.55 });
  P.draw((g) => {
    g.fillStyle = P2.rgba(deep, 0.4);
    for (const rx of [-0.3, 0.3]) { g.beginPath(); g.arc(rx, 1.34, 0.035, 0, Math.PI * 2); g.fill(); }
  });
  // porthole + star emblem, in the project's colour
  P.layer(ellipsePts(0, 2.14, 0.2, 0.2, 24), deep, { depth: 0.62, lip: 0.65, shadow: 0.55 });
  const port = ellipsePts(0, 2.14, 0.13, 0.13, 22);
  P.layer(port, active ? C.pane : P2.mix(accent, C.core, 0.78), { depth: 0.65, rim: 0.3, shadow: 0.5, lip: 0.78 });
  if (active) P.glow((gc) => { gc.beginPath(); gc.arc(0, 2.14, 0.32, 0, Math.PI * 2); gc.fill(); });
  P.draw((g) => {
    g.fillStyle = active ? C.core : accent;
    fillStar(g, 0, 2.14, 0.075, 4, 0.4);
    g.fillStyle = C.paperGold;
    fillStar(g, 0, 1.76, 0.1, 4, 0.38);
  });
  // nameplate
  paintPlaque(P, p, C, { x0: -1.4, y0: 0.05, x1: 1.4, y1: 1.23 });
  P.innerShade(P2.shade(C.ink, -0.07), { alpha: 0.14, blurPx: 8 });
}

function placeProject(it, override = {}) {
  const h = H.popup(rocketOutline, (P) => paintPadRocket(P, it.p), {
    x: it.x, z: it.z, scale: it.scale * 0.86 * (override.scaleMul ?? 1), sway: 0.04, solid: 0.45 * it.scale, res: 1, ...override,
  });
  if (isActive(it.p)) {
    H.glowing(h.group);
    H.lamp(it.x, 2.0 * it.scale, it.z + 0.6, 0.55, 7 * it.scale);
  }
  return h;
}

// ---------------------------------------------------------------- landmark: great launch vehicle + gantry
const bigRocketOutline = P2.roughen(P2.fromDrawing((g) => {
  D.rect(g, -1.55, 0, 3.1, 0.34, 0.1);
  D.poly(g, [[-0.62, 0.3], [0.62, 0.3], [0.56, 4.85], [0, 6.05], [-0.56, 4.85]]);
  D.poly(g, [[-0.45, 1.12], [-1.45, 0.32], [-0.45, 0.32]]);
  D.poly(g, [[0.45, 1.12], [1.45, 0.32], [0.45, 0.32]]);
  D.rect(g, -0.08, 5.85, 0.16, 0.6, 0.05);
  D.ell(g, 0, 6.6, 0.16, 0.16);
}, { w: 3.1, h: 6.82, res: 84, name: 'great launch vehicle' }), P2.rng(89), { amp: 0.007, step: 0.06 })
  .map(([x, y]) => [x, y < 0.03 ? 0 : y]);

function paintBigRocket(P) {
  P.gradient(P2.shade(C.plaque, 0.1), P2.shade(C.plaque, -0.1), 0.45);
  P.felt(0.7);
  // pad base with brand chevrons
  P.layer(roundRectPts(-1.52, 0.03, 3.04, 0.32, 0.09), C.pad, { depth: 0.85, rim: 0.4, shadow: 0.8, lip: 0.75 });
  P.marks('stripe', { color: P2.rgba(C.cream, 0.55), alpha: 0.5, size: 0.13, density: 0.9, region: { x0: -1.4, x1: 1.4, y0: 0.06, y1: 0.3 }, angle: Math.PI / 2 });
  // exhaust clouds as layered paper puffs at the base
  for (const [px, py, pr] of [[-1.05, 0.42, 0.44], [1.05, 0.42, 0.44], [-0.62, 0.3, 0.36], [0.62, 0.3, 0.36]]) {
    P.layer(ellipsePts(px, py, pr, pr * 0.72, 22), C.smoke, { depth: 0.7, rim: 0.35, shadow: 0.65, lip: 0.8 });
  }
  // fins
  P.layer([[-0.46, 1.14], [-1.44, 0.34], [-0.46, 0.34]], C.bandBlue, { depth: 0.8, rim: 0.42, shadow: 0.75, lip: 0.78 });
  P.layer([[0.46, 1.14], [1.44, 0.34], [0.46, 0.34]], C.bandBlue, { depth: 0.8, rim: 0.42, shadow: 0.75, lip: 0.78 });
  P.draw((g) => { g.fillStyle = P2.rgba(C.core, 0.5); for (const sx of [-1, 1]) { g.beginPath(); g.moveTo(sx * 0.56, 0.95); g.lineTo(sx * 1.12, 0.42); g.lineTo(sx * 0.98, 0.42); g.lineTo(sx * 0.56, 0.78); g.closePath(); g.fill(); } });
  // body
  const bodyPts = [[-0.62, 0.3], [0.62, 0.3], [0.56, 4.85], [0, 6.05], [-0.56, 4.85]];
  P.layer(bodyPts, C.rocketWhite, { depth: 1.05, rim: 0.45, shadow: 0.9, lip: 0.85 });
  P.draw((g) => {
    g.save(); g.beginPath(); bodyPts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.closePath(); g.clip();
    // nose cone blue
    g.fillStyle = C.bandBlue;
    g.beginPath(); g.moveTo(-0.6, 4.55); g.lineTo(0.6, 4.55); g.lineTo(0, 6.1); g.closePath(); g.fill();
    // bands: cyan + violet
    g.fillStyle = P2.rgba(C.bandCyan, 0.95); g.fillRect(-0.7, 3.95, 1.4, 0.34);
    g.fillStyle = P2.rgba(C.bandViolet, 0.95); g.fillRect(-0.7, 1.64, 1.4, 0.26);
    g.fillStyle = P2.rgba(C.bandDeep, 0.18); g.fillRect(-0.62, 0.3, 0.2, 5.8);
    g.fillStyle = P2.rgba(C.steelDark, 0.16); g.fillRect(0.34, 0.3, 0.08, 5.8);
    g.restore();
    // circumference seams
    g.strokeStyle = P2.rgba(C.steelDark, 0.35); g.lineWidth = 0.045;
    for (const sy of [1.1, 2.9, 4.55]) { g.beginPath(); g.moveTo(-0.56, sy); g.lineTo(0.56, sy); g.stroke(); }
    // portholes
    for (const py of [3.36, 2.36]) {
      g.fillStyle = C.steelDark; g.beginPath(); g.arc(0, py, 0.27, 0, Math.PI * 2); g.fill();
      g.fillStyle = C.pane; g.beginPath(); g.arc(0, py, 0.2, 0, Math.PI * 2); g.fill();
      g.fillStyle = C.core; fillStar(g, 0, py, 0.1, 4, 0.4);
    }
    g.fillStyle = C.paperGold; fillStar(g, 0, 4.86, 0.26, 4, 0.38);
    g.fillStyle = C.paperGold; fillStar(g, 0, 0.92, 0.24, 4, 0.38);
  });
  P.glow((gc) => { gc.beginPath(); gc.arc(0, 2.86, 1.0, 0, Math.PI * 2); gc.fill(); });
  P.glow((gc) => { gc.beginPath(); gc.arc(0, 0.55, 1.15, 0, Math.PI * 2); gc.fill(); });
  // antenna + tip star
  P.layer(roundRectPts(-0.07, 5.86, 0.14, 0.58, 0.04), C.steelDark, { depth: 0.6, lip: 0.55, shadow: 0.55 });
  P.layer(starPts(0, 6.6, 0.17, 4, 0.36), C.paperGold, { depth: 0.6, lip: 0.85, shadow: 0.55 });
  P.text('REINTEST', 0, 1.26, { size: 0.26, color: C.bandDeep, weight: 700, font: FONT, maxWidth: 1.0 });
  P.innerShade(P2.shade(C.ink, -0.07), { alpha: 0.15, blurPx: 9 });
}

const gantryOutline = P2.roughen(P2.fromDrawing((g) => {
  D.rect(g, -0.95, 0, 1.9, 0.28, 0.06);
  D.rect(g, -0.62, 0.25, 0.16, 4.45, 0.04);
  D.rect(g, 0.46, 0.25, 0.16, 4.45, 0.04);
  for (let k = 0; k < 4; k += 1) D.rect(g, -0.5, 0.65 + k * 0.95, 1.0, 0.1, 0.03);
  D.rect(g, -1.55, 4.62, 2.7, 0.16, 0.05);
  D.rect(g, -1.55, 4.42, 0.12, 0.42, 0.04);
  D.rect(g, -0.08, 4.7, 0.16, 1.3, 0.04);
  D.rect(g, -0.6, 5.1, 1.2, 0.08, 0.03);
}, { w: 3.4, h: 6.05, res: 72, name: 'gantry tower' }), P2.rng(90), { amp: 0.007, step: 0.06 })
  .map(([x, y]) => [x, y < 0.03 ? 0 : y]);

function paintGantry(P) {
  P.gradient(P2.shade(C.steelLight, 0.1), C.steel, 0.45);
  P.felt(0.65);
  P.layer(roundRectPts(-0.92, 0.04, 1.84, 0.26, 0.07), C.padDark, { depth: 0.75, rim: 0.35, shadow: 0.7, lip: 0.7 });
  // legs + braces
  for (const px of [-0.54, 0.54]) {
    P.layer(roundRectPts(px - 0.08, 0.26, 0.16, 4.42, 0.04), C.steelLight, { depth: 0.85, rim: 0.4, shadow: 0.75, lip: 0.78 });
  }
  P.draw((g) => {
    g.strokeStyle = P2.rgba(C.steelDark, 0.75); g.lineWidth = 0.075;
    for (let k = 0; k < 4; k += 1) {
      const y0 = 0.66 + k * 0.95;
      g.beginPath(); g.moveTo(-0.5, y0); g.lineTo(0.5, y0 + 0.86); g.stroke();
      g.beginPath(); g.moveTo(0.5, y0); g.lineTo(-0.5, y0 + 0.86); g.stroke();
    }
    g.strokeStyle = P2.rgba(C.bandCyan, 0.85); g.lineWidth = 0.06;
    g.beginPath(); g.moveTo(-0.62, 2.42); g.lineTo(0.62, 2.42); g.stroke();
    g.beginPath(); g.moveTo(-0.62, 3.86); g.lineTo(0.62, 3.86); g.stroke();
  });
  // crane arm, hook, mast
  P.layer(roundRectPts(-1.53, 4.62, 2.66, 0.15, 0.05), C.steelDark, { depth: 0.85, rim: 0.4, shadow: 0.75, lip: 0.75 });
  P.layer(roundRectPts(-1.53, 4.42, 0.12, 0.4, 0.04), C.bandViolet, { depth: 0.6, lip: 0.7, shadow: 0.55 });
  P.layer(roundRectPts(-0.07, 4.72, 0.14, 1.28, 0.04), C.steelLight, { depth: 0.7, lip: 0.65, shadow: 0.65 });
  P.layer(roundRectPts(-0.58, 5.1, 1.16, 0.09, 0.03), C.steelDark, { depth: 0.55, lip: 0.55 });
  // glowing control panel + beacon
  const panel = roundRectPts(-0.3, 3.02, 0.6, 0.42, 0.07);
  P.layer(panel, C.pane, { depth: 0.65, rim: 0.3, shadow: 0.55, lip: 0.75 });
  P.glow((gc) => { gc.beginPath(); gc.arc(0, 3.23, 0.55, 0, Math.PI * 2); gc.fill(); });
  P.draw((g) => { g.fillStyle = C.bandCyan; g.fillRect(-0.2, 3.26, 0.14, 0.1); g.fillStyle = C.bandViolet; g.fillRect(-0.02, 3.26, 0.14, 0.1); g.fillStyle = C.bandBlue; g.fillRect(0.16, 3.26, 0.08, 0.1); });
  const beacon = starPts(0, 6.02, 0.17, 4, 0.36);
  P.layer(beacon, C.paperGold, { depth: 0.6, lip: 0.85, shadow: 0.55 });
  P.glow((gc) => { gc.beginPath(); gc.arc(0, 6.02, 0.42, 0, Math.PI * 2); gc.fill(); });
  P.innerShade(P2.shade(C.steelDark, -0.4), { alpha: 0.2, blurPx: 8 });
}

function buildLandmark() {
  const rocket = H.popup(bigRocketOutline, paintBigRocket, { x: 0, z: -4.9, scale: 0.93, sway: 0.02, solid: 1.0, cross: true });
  H.glowing(rocket.group);
  const gantry = H.popup(gantryOutline, paintGantry, { x: 2.95, z: -4.4, scale: 0.95, sway: 0.02, solid: 0.8, cross: true });
  H.glowing(gantry.group);
  H.lamp(0, 2.6, -3.4, 1.0, 12);
  H.lamp(2.95, 3.4, -3.6, 0.5, 7);
}

// ---------------------------------------------------------------- dressing
function buildFuelTank(x, z, r, o = {}) {
  const scale = o.scale ?? 1;
  const accent = o.accent || [C.bandCyan, C.bandViolet, C.bandBlue][Math.floor(r() * 3)];
  const pts = P2.fromDrawing((g) => {
    D.rect(g, -0.74, 0.3, 0.18, 1.5, 0.04);
    D.rect(g, 0.56, 0.3, 0.18, 1.5, 0.04);
    D.rect(g, -0.62, 0.94, 1.24, 1.72, 0.5);
    D.rect(g, -0.22, 2.62, 0.44, 0.2, 0.06);
  }, { w: 1.65, h: 2.9, res: 58, name: 'fuel tank' });
  const paint = (P) => {
    P.gradient(P2.shade(C.plaque, 0.08), P2.shade(C.steelLight, -0.05), 0.45); P.felt(0.65);
    P.layer(roundRectPts(-0.73, 0.04, 0.16, 1.76, 0.04), C.steelDark, { depth: 0.65, lip: 0.55, shadow: 0.6 });
    P.layer(roundRectPts(0.57, 0.04, 0.16, 1.76, 0.04), C.steelDark, { depth: 0.65, lip: 0.55, shadow: 0.6 });
    P.layer(roundRectPts(-0.9, 0.3, 1.8, 0.14, 0.05), C.steel, { depth: 0.55, lip: 0.55, shadow: 0.55 });
    const tank = roundRectPts(-0.58, 0.96, 1.16, 1.68, 0.46);
    P.layer(tank, C.rocketWhite, { depth: 0.95, rim: 0.45, shadow: 0.85, lip: 0.82 });
    P.draw((g) => {
      g.save(); g.beginPath(); g.roundRect(-0.58, 0.96, 1.16, 1.68, 0.46); g.clip();
      g.fillStyle = accent; g.fillRect(-0.6, 1.7, 1.2, 0.26);
      g.fillStyle = P2.rgba(accent, 0.5); g.fillRect(-0.6, 2.16, 1.2, 0.1);
      g.fillStyle = P2.rgba(C.steelDark, 0.16); g.fillRect(0.28, 0.9, 0.12, 1.8);
      g.restore();
      g.fillStyle = C.paperGold; fillStar(g, 0, 1.36, 0.15, 4, 0.38);
      for (const sx of [-0.25, 0.25]) { g.fillStyle = P2.rgba(C.steelDark, 0.45); g.beginPath(); g.arc(sx, 1.1, 0.045, 0, Math.PI * 2); g.fill(); }
    });
    P.layer(roundRectPts(-0.24, 2.62, 0.48, 0.18, 0.06), C.steelDark, { depth: 0.6, lip: 0.55, shadow: 0.55 });
    P.innerShade(P2.shade(C.ink, -0.05), { alpha: 0.14, blurPx: 7 });
  };
  return H.popup(pts, paint, { x, z, scale, yaw: (r() - 0.5) * 0.4, sway: 0, solid: 0.45 * scale });
}

function buildDish(x, z, r, o = {}) {
  const scale = o.scale ?? 1;
  const pts = P2.fromDrawing((g) => {
    D.rect(g, -0.48, 0, 0.96, 0.2, 0.06);
    D.rect(g, -0.08, 0.18, 0.16, 1.0, 0.04);
    D.ell(g, 0.05, 1.72, 0.74, 0.56);
    D.rect(g, -0.52, 1.52, 0.24, 0.3, 0.06);
  }, { w: 1.9, h: 2.4, res: 56, name: 'relay dish' });
  const paint = (P) => {
    P.gradient(P2.shade(C.plaque, 0.08), C.steelLight, 0.45); P.felt(0.65);
    P.layer(roundRectPts(-0.46, 0.04, 0.92, 0.18, 0.06), C.steelDark, { depth: 0.65, lip: 0.55, shadow: 0.65 });
    P.layer(roundRectPts(-0.07, 0.2, 0.14, 0.96, 0.04), C.steelLight, { depth: 0.65, lip: 0.6, shadow: 0.6 });
    const dish = ellipsePts(0.05, 1.72, 0.72, 0.54, 30);
    P.layer(dish, C.rocketWhite, { depth: 0.9, rim: 0.42, shadow: 0.8, lip: 0.82 });
    P.draw((g) => {
      g.strokeStyle = P2.rgba(C.steelDark, 0.5); g.lineWidth = 0.05;
      g.beginPath(); g.ellipse(0.05, 1.72, 0.44, 0.32, 0, 0, Math.PI * 2); g.stroke();
      g.beginPath(); g.moveTo(-0.5, 1.5); g.lineTo(0.6, 1.94); g.stroke();
      g.fillStyle = C.bandCyan; g.beginPath(); g.arc(0.05, 1.72, 0.1, 0, Math.PI * 2); g.fill();
    });
    P.layer(roundRectPts(-0.5, 1.52, 0.22, 0.28, 0.06), C.bandViolet, { depth: 0.55, lip: 0.7, shadow: 0.5 });
    P.draw((g) => { g.strokeStyle = C.steelDark; g.lineWidth = 0.055; g.beginPath(); g.moveTo(0.05, 1.8); g.lineTo(0.05, 2.3); g.stroke(); g.fillStyle = C.paperGold; g.beginPath(); g.arc(0.05, 2.32, 0.1, 0, Math.PI * 2); g.fill(); });
  };
  return H.popup(pts, paint, { x, z, scale, yaw: (r() - 0.5) * 0.5, sway: 0, solid: 0.35 * scale });
}

function buildMast(x, z, r, o = {}) {
  const scale = o.scale ?? 1;
  const pts = P2.fromDrawing((g) => {
    D.rect(g, -0.32, 0, 0.64, 0.22, 0.06);
    D.rect(g, -0.06, 0.2, 0.12, 3.2, 0.04);
    D.rect(g, -0.56, 2.1, 1.12, 0.07, 0.03);
    D.rect(g, -0.4, 2.62, 0.8, 0.07, 0.03);
    D.ell(g, 0, 3.52, 0.15, 0.15);
  }, { w: 1.35, h: 3.7, res: 52, name: 'signal mast' });
  const paint = (P) => {
    P.gradient(C.steelLight, C.steel, 0.45); P.felt(0.6);
    P.layer(roundRectPts(-0.3, 0.04, 0.6, 0.2, 0.06), C.steelDark, { depth: 0.6, lip: 0.55, shadow: 0.6 });
    P.layer(roundRectPts(-0.055, 0.22, 0.11, 3.16, 0.04), C.steelLight, { depth: 0.65, lip: 0.6, shadow: 0.6 });
    P.layer(roundRectPts(-0.54, 2.1, 1.08, 0.07, 0.03), C.steelDark, { depth: 0.5, lip: 0.5 });
    P.layer(roundRectPts(-0.38, 2.62, 0.76, 0.07, 0.03), C.steelDark, { depth: 0.5, lip: 0.5 });
    const orb = ellipsePts(0, 3.52, 0.14, 0.14, 18);
    P.layer(orb, C.pane, { depth: 0.6, rim: 0.35, shadow: 0.55, lip: 0.8 });
    P.glow((gc) => { gc.beginPath(); gc.arc(0, 3.52, 0.42, 0, Math.PI * 2); gc.fill(); });
  };
  const h = H.popup(pts, paint, { x, z, scale, sway: 0.1, solid: 0.3 * scale });
  H.glowing(h.group);
  H.lamp(x, 3.5 * scale, z, 0.45, 6 * scale);
  return h;
}

function buildRover(x, z, r, o = {}) {
  const scale = o.scale ?? 1;
  const pts = P2.fromDrawing((g) => {
    D.ell(g, -0.5, 0.26, 0.26, 0.26);
    D.ell(g, 0.5, 0.26, 0.26, 0.26);
    D.rect(g, -0.82, 0.42, 1.64, 0.62, 0.16);
    D.rect(g, -0.3, 1.0, 0.2, 0.5, 0.04);
    D.rect(g, 0.18, 1.0, 0.36, 0.34, 0.08);
    D.rect(g, -0.72, 1.02, 0.42, 0.1, 0.04);
  }, { w: 1.85, h: 1.6, res: 58, name: 'paper rover' });
  const paint = (P) => {
    P.gradient(P2.shade(C.plaque, 0.1), C.steelLight, 0.45); P.felt(0.65);
    for (const sx of [-0.5, 0.5]) {
      P.layer(ellipsePts(sx, 0.26, 0.25, 0.25, 22), C.steelDark, { depth: 0.75, rim: 0.4, shadow: 0.65, lip: 0.75 });
      P.draw((g) => { g.fillStyle = C.steelLight; g.beginPath(); g.arc(sx, 0.26, 0.09, 0, Math.PI * 2); g.fill(); });
    }
    P.layer(roundRectPts(-0.8, 0.44, 1.6, 0.6, 0.15), C.rocketWhite, { depth: 0.9, rim: 0.42, shadow: 0.8, lip: 0.82 });
    P.marks('stripe', { color: P2.rgba(C.bandCyan, 0.7), alpha: 0.55, size: 0.1, density: 0.85, region: { x0: -0.74, x1: 0.74, y0: 0.68, y1: 0.94 }, angle: Math.PI / 2 });
    P.layer(roundRectPts(-0.7, 1.04, 0.4, 0.09, 0.04), C.bandViolet, { depth: 0.5, lip: 0.65, shadow: 0.5 });
    P.layer(roundRectPts(-0.28, 1.0, 0.18, 0.48, 0.05), C.steelLight, { depth: 0.6, lip: 0.6, shadow: 0.55 });
    const cam = roundRectPts(0.2, 1.04, 0.34, 0.32, 0.08);
    P.layer(cam, C.pane, { depth: 0.65, rim: 0.35, shadow: 0.55, lip: 0.78 });
    P.glow((gc) => { gc.beginPath(); gc.moveTo(0.55, 1.2); gc.lineTo(1.1, 1.02); gc.lineTo(1.1, 1.38); gc.closePath(); gc.fill(); });
    P.draw((g) => { g.fillStyle = C.steelDark; g.beginPath(); g.arc(0.37, 1.2, 0.09, 0, Math.PI * 2); g.fill(); });
  };
  return H.popup(pts, paint, { x, z, scale, yaw: (r() - 0.5) * 0.6, sway: 0, solid: 0.35 * scale });
}

function buildCrate(x, z, r, o = {}) {
  const scale = o.scale ?? 1;
  const pts = P2.roughen([[0, 0], [1.1, 0], [1.1, 0.95], [0, 0.95]], r, { amp: 0.02, step: 0.08 });
  const paint = (P) => {
    P.gradient(C.rocketWhite, C.steelLight, 0.45); P.felt(0.6);
    P.draw((g) => { g.strokeStyle = P2.rgba(C.steelDark, 0.7); g.lineWidth = 0.07; g.strokeRect(0.12, 0.12, 0.86, 0.71); g.beginPath(); g.moveTo(0.14, 0.14); g.lineTo(0.96, 0.81); g.moveTo(0.96, 0.14); g.lineTo(0.14, 0.81); g.stroke(); });
    P.layer(roundRectPts(0.34, 0.58, 0.42, 0.24, 0.04), C.plaque, { depth: 0.45, lip: 0.6, shadow: 0.45 });
    P.draw((g) => { g.fillStyle = C.bandViolet; fillStar(g, 0.55, 0.7, 0.08, 4, 0.36); });
  };
  return H.popup(pts, paint, { x, z, scale, yaw: (r() - 0.5) * 0.8, sway: 0, solid: 0.4 * scale });
}

// ---------------------------------------------------------------- build
function buildWorld() {
  buildLandmark();
  layout.items.forEach((it) => placeProject(it));
  const avoid = (x, z, m = 0) =>
    layout.items.some((it) => Math.hypot(x - it.x, z - it.z) < 2.0 + m) ||
    Math.hypot(x, z + 4.9) < 3.8 + m ||
    Math.hypot(x - 2.95, z + 4.4) < 2.2 + m;
  const kinds = [
    { name: 'tank', build: (x, z, r, o) => buildFuelTank(x, z, r, o) },
    { name: 'dish', build: (x, z, r, o) => buildDish(x, z, r, o) },
    { name: 'mast', build: (x, z, r, o) => buildMast(x, z, r, o) },
    { name: 'rover', build: (x, z, r, o) => buildRover(x, z, r, o) },
    { name: 'crate', build: (x, z, r, o) => buildCrate(x, z, r, o) },
    { name: 'rock', build: (x, z, r, o) => buildRock(H, C, x, z, r, { scale: (o.scale ?? 1) * (0.55 + r() * 0.25), col: r() < 0.5 ? C.rock : C.steelLight }) },
  ];
  const rng = P2.rng(288);
  scatterDressing(H, { rng, avoid, kinds, spacing: 3.5, groupMin: 2, groupMax: 4 });
  // deliberate mission pieces flanking the launch vehicle, clear of the project rows
  buildFuelTank(-9.6, -2.5, rng, { scale: 1.25, accent: C.bandCyan });
  buildFuelTank(9.2, -2.6, rng, { scale: 1.2, accent: C.bandViolet });
  buildDish(-6.0, -2.5, rng, { scale: 1.05 });
  buildDish(6.1, -2.5, rng, { scale: 1.05 });
  buildRover(-12.6, -1.8, rng, { scale: 1.1 });
  buildMast(12.4, -1.8, rng, { scale: 1.0 });
  buildMast(-14.6, -1.4, rng, { scale: 0.85 });
  // foreground: blurred crates + rocks at the bottom corners
  const fr = P2.rng(388);
  for (const sx of [-1.06, 1.06]) {
    const p = H.groundAt(sx, -1.03);
    if (p) buildCrate(p.x, p.z + 4.0, fr, { scale: 1.7, res: 0.75 });
  }
  for (const [sx, dz] of [[-0.64, 6.5], [-0.1, 5.9], [0.42, 6.4], [0.76, 6.6]]) {
    const p = H.groundAt(sx, -1.03);
    if (p) buildRock(H, C, p.x + (fr() - 0.5), p.z + dz, fr, { scale: 1.05, col: C.rock, res: 0.75 });
  }
}

if (flags.TEST) {
  placeProject({ ...layout.items[18], x: -1.3, z: 0.7 });
  buildFuelTank(2.5, 0.9, P2.rng(8), { scale: 0.85 });
  buildRover(0.5, 1.9, P2.rng(9), { scale: 0.85 });
} else {
  buildWorld();
}

// ---------------------------------------------------------------- life: exhaust puffs, sparks, drifting motes
const life = createLife({ scene: H.scene, camera: H.camera, heroHeight: H.heroHeight, seed: 88, wind: [0.8, 0.4], box: { w: 30, d: 24, h: 8 } });
life.puffs({ at: [[-1.1, 0.9, -4.4], [1.2, 0.9, -4.4]], perEmitter: 2, life: 5, rise: 0.3, size: [0.13, 0.24], colors: [C.smoke, C.smokeShade], day: 0.85, night: 0.2 });
life.flyers({ count: 12, colors: [C.pane, C.paperGold, C.bandCyan], size: 0.08, roam: 2.0, height: [0.5, 2.2], glow: 0.9, day: 0.75, night: 0.6 });
life.motes({ count: 26, colors: ['#fff7e0', C.bandBlue, C.bandViolet], size: [0.03, 0.055], speed: [0.14, 0.34], height: [0.4, 3.2], rise: 0.035, glow: 0.25, day: 1, night: 0.5 });
life.reset(H.target);
H.onStep((t, dt) => life.update(dt, H.target));
H.onRestart(() => life.reset(H.target));

H.start();
mountUI();
