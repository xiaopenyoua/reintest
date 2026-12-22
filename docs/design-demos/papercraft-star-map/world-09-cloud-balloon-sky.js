// Demo 09 · 云上热气球 / Cloud Balloon Sky
// A pale sky-blue paper terrace above the clouds: 22 projects drift as patchwork hot-air balloons tied to their
// nameplates, a great observatory balloon rises at the back, with pinwheels, kites, cloud puffs and tiny flowers.
import * as P2 from 'papercraft/lib/paperkit-2d.js';
import { createHarness } from 'papercraft/harness.js';
import { createLife } from 'papercraft/lib/paper-life.js';
import {
  ringLayout, paintPlaque, printChartGround, mountUI, paintUITheme, legendHTML, stateColor, isActive,
  roundRectPts, ellipsePts, starPts, fillStar, buildTuft, scatterDressing, FONT,
} from './core.js';

const D = P2.draw2;

const C = {
  ground: '#c7dcec',
  wash: ['#d6e4f0', '#bfd4e8', '#ded9ee', '#c9d9e9', '#e3e7ee'],
  chart: '#f5f3ea',
  chartFringe: 'rgba(255,253,246,0.9)',
  line: '#7d92b2',
  star: '#3f6ec0',
  ink: '#2f3a54',
  core: '#fdfbf3',
  cream: '#f5eedc',
  exec: '#0f8fa3', session: '#6d4fc4', recent: '#2f62c9', idle: '#7d8db0',
  pass: '#3f9275', fail: '#c85a6e',
  plaque: '#f8f3e6', plaqueShade: '#ded6c4',
  skyBlue: '#86aede', skyDeep: '#5478b6', lilac: '#b9ade4', violet: '#7a63cf', cyan: '#35a5bb', blue: '#4a7ad0',
  cloud: '#f7f6f0', cloudShade: '#d4dfea', cloudBlue: '#e3edf5',
  wood: '#b68d62', woodDark: '#7c5d3d', woodLight: '#e0c39c',
  pane: '#ffe0a0', paneDim: '#b9aa8a',
  paperGold: '#d9ab5e',
  grass: '#7aa79a', grassDark: '#567f77', grassLight: '#b2d2c4',
  flowerLilac: '#b9ade4', flowerBlue: '#86a8e0', flowerCyan: '#6ac0cf',
  surround: '#b3cadd',
  tagPaper: '#f5f0e2',
};

const H = createHarness({
  size: [1600, 900],
  ground: C.ground,
  stock: '#f2f6fa',
  bounds: { x0: -42, x1: 42, z0: -36, z1: 28 },
  view: { pitch: 46, dist: 56, target: [0, 1.5, 1.45], fov: 26 },
  testView: { dist: 19, target: [0, 2.0, 0] },
  focus: [0, 2.0, 1.45],
  light: { key: '#fff0d8', keyIntensity: 2.8, keyDir: [-0.78, 0.92, 0.58], fill: '#dce6f4', fillIntensity: 0.9, sky: '#f4f8ff', ground: '#a3b0bf', skyIntensity: 0.48, leak: '#c39a6a', softness: 0.28, maxPenumbra: 1.5 },
  lens: { focusBand: 0.3, ramp: 0.3, maxBlur: 13, nearGain: 1.15, exposure: 0.87, tint: [1.0, 1.0, 1.01], contrast: 1.12, saturation: 1.02, greenDesat: 0.1,
    aoTint: '#4a5a78', edgeLineColor: '#adbacb', haze: '#dfe8ee', hazeStart: 34, hazeEnd: 95, hazeAmount: 0.26, vignette: 0.03, vignetteColor: '#28384a', shadowTint: '#33435c', shadowLift: 0.03 },
});
const { flags } = H;
document.body.style.background = C.surround;
if (new URLSearchParams(location.search).has('clean')) document.body.classList.add('clean');
paintUITheme(C);
document.getElementById('legend').innerHTML = legendHTML(C);
document.getElementById('summary').textContent = '2 个活跃 · 22 个项目星体';
const layout = ringLayout(H);

// balloon envelope silhouette: rounded top, tapering to a tip at (cx, tipY)
function balloonShape(cx, cy, rx, ry, tipY) {
  const pts = [];
  for (let i = 0; i <= 20; i += 1) {
    const a = Math.PI * 0.96 - (i / 20) * Math.PI * 0.92;
    pts.push([cx + Math.cos(a) * rx, cy + Math.sin(a) * ry]);
  }
  const p0 = pts[pts.length - 1];
  const cR = [cx + rx * 0.72, cy + ry * 1.3];
  for (let i = 1; i <= 8; i += 1) {
    const t = i / 8;
    pts.push([(1 - t) ** 2 * p0[0] + 2 * (1 - t) * t * cR[0] + t * t * cx,
      (1 - t) ** 2 * p0[1] + 2 * (1 - t) * t * cR[1] + t * t * tipY]);
  }
  const p1 = pts[0];
  const cL = [cx - rx * 0.72, cy + ry * 1.3];
  for (let i = 1; i < 8; i += 1) {
    const t = i / 8;
    pts.push([(1 - t) ** 2 * cx + 2 * (1 - t) * t * cL[0] + t * t * p1[0],
      (1 - t) ** 2 * tipY + 2 * (1 - t) * t * cL[1] + t * t * p1[1]]);
  }
  return pts;
}

// ---------------------------------------------------------------- printed cloud-sky chart
H.printGround((T) => {
  const { g, ppu, X, Z, rnd: r, torn, ribbon, line } = T;
  printChartGround(T, layout, C, {
    cx: 0, cz: 0.9, rx: 18.4, rz: 12.2, plateWash: '#fbf9f2',
    compassAt: [-16.3, 5.9], compassR: 1.45, ringAlpha: 0.36, linkAlpha: 0.24,
    extra: (TT, { cx, cz, rx, rz }) => {
      // printed paper clouds drifting outside the terrace
      for (let k = 0; k < 26; k += 1) {
        const ex = (r() - 0.5) * 56, ez = -20 + r() * 36;
        if ((ex / (rx * 1.05)) ** 2 + ((ez - cz) / (rz * 1.06)) ** 2 < 1) continue;
        const cw = 1.6 + r() * 2.4, ch = cw * 0.42;
        g.fillStyle = P2.rgba(C.cloud, 0.35 + r() * 0.35);
        for (const [ox, oy, s] of [[-cw * 0.32, 0, 0.72], [0, -ch * 0.24, 1], [cw * 0.32, 0, 0.78], [cw * 0.08, ch * 0.14, 0.8]]) {
          g.beginPath(); g.ellipse(X(ex + ox), Z(ez + oy), cw * 0.42 * s * ppu, ch * s * ppu, 0, 0, Math.PI * 2); g.fill();
        }
        g.strokeStyle = P2.rgba(C.line, 0.22); g.lineWidth = 0.05 * ppu;
        g.beginPath(); g.ellipse(X(ex), Z(ez + ch * 0.2), cw * 0.7 * ppu, ch * 0.5 * ppu, 0, 0.15, Math.PI - 0.15); g.stroke();
      }
      // printed wind curls across the terrace
      for (let k = 0; k < 18; k += 1) {
        const wx = cx + (r() - 0.5) * rx * 1.5, wz = cz + (r() - 0.5) * rz * 1.4;
        g.strokeStyle = P2.rgba(C.line, 0.26 + r() * 0.18); g.lineWidth = 0.055 * ppu; g.lineCap = 'round';
        g.beginPath();
        g.moveTo(X(wx - 1.5), Z(wz));
        g.bezierCurveTo(X(wx - 0.8), Z(wz - 0.4), X(wx - 0.3), Z(wz + 0.4), X(wx + 0.2), Z(wz));
        g.bezierCurveTo(X(wx + 0.5), Z(wz - 0.26), X(wx + 0.85), Z(wz), X(wx + 0.62), Z(wz + 0.2));
        g.bezierCurveTo(X(wx + 0.46), Z(wz + 0.32), X(wx + 0.26), Z(wz + 0.14), X(wx + 0.38), Z(wz));
        g.stroke();
      }
      // dotted balloon flight paths with tiny printed balloons
      for (let i = 0; i < 3; i += 1) {
        g.save(); g.setLineDash([0.12 * ppu, 0.28 * ppu]);
        g.strokeStyle = P2.rgba([C.blue, C.violet, C.cyan][i], 0.34); g.lineWidth = 0.06 * ppu;
        g.beginPath(); g.ellipse(X(cx), Z(cz), (14.6 - i * 1.7) * ppu, (9.6 - i * 1.3) * ppu, 0.15 + i * 0.4, 0.2, Math.PI * 1.8); g.stroke();
        g.restore();
      }
      for (let k = 0; k < 14; k += 1) {
        const a = r() * Math.PI * 2, rr = 0.35 + r() * 0.55;
        const px = X(cx + Math.cos(a) * rx * rr), pz = Z(cz + Math.sin(a) * rz * rr);
        g.fillStyle = P2.rgba([C.blue, C.violet, C.cyan, C.paperGold][Math.floor(r() * 4)], 0.34);
        g.beginPath(); g.ellipse(px, pz - 0.12 * ppu, 0.13 * ppu, 0.17 * ppu, 0, 0, Math.PI * 2); g.fill();
        g.fillRect(px - 0.04 * ppu, pz + 0.03 * ppu, 0.08 * ppu, 0.07 * ppu);
      }
      // cartouche at back right
      torn(ellipsePts(14.6, -3.2, 2.3, 0.62, 26, r, 0.03), P2.rgba(C.ink, 0.24), P2.rgba(C.core, 0.5));
      g.save();
      g.fillStyle = P2.rgba(C.ink, 0.82);
      g.font = `italic 600 ${Math.round(0.31 * ppu)}px ${FONT}`;
      g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText('云上星图 · CLOUD ATLAS', X(14.6), Z(-3.2) - 0.04 * ppu);
      g.font = `500 ${Math.round(0.18 * ppu)}px ${FONT}`;
      g.fillStyle = P2.rgba(C.line, 0.95);
      g.fillText('REINTEST SKY BALLOON · PLATE 09', X(14.6), Z(-3.2) + 0.28 * ppu);
      g.restore();
    },
  });
}, { ppu: 24, seed: 29 });

// ---------------------------------------------------------------- project pieces: patchwork sky balloons
const envSmall = balloonShape(0, 2.68, 0.86, 0.84, 1.5);
const balloonOutline = P2.roughen(P2.fromDrawing((g) => {
  D.rect(g, -1.5, 0, 3.0, 1.28, 0.2);
  D.rect(g, -0.36, 1.2, 0.72, 0.38, 0.08);
  D.poly(g, envSmall);
}, { w: 3.2, h: 3.62, res: 64, name: 'sky balloon' }), P2.rng(99), { amp: 0.007, step: 0.06 })
  .map(([x, y]) => [x, y < 0.02 ? 0.02 : y]);

function paintSkyBalloon(P, p) {
  const accent = stateColor(p, C);
  const active = isActive(p);
  const deep = P2.shade(accent, -0.22);
  const lite = P2.mix(accent, C.core, 0.55);
  P.gradient(P2.shade(C.plaque, 0.1), P2.shade(C.plaque, -0.09), 0.45);
  P.felt(0.7);
  // ropes from basket to envelope
  P.draw((g) => {
    g.strokeStyle = P2.rgba(C.woodDark, 0.7); g.lineWidth = 0.04;
    for (const [x0, x1] of [[-0.3, -0.48], [-0.15, -0.24], [0.15, 0.24], [0.3, 0.48]]) {
      g.beginPath(); g.moveTo(x0, 1.56); g.lineTo(x1, 1.98); g.stroke();
    }
  });
  // envelope: outer paper layer + inner cut panels
  P.layer(envSmall, deep, { depth: 1.0, rim: 0.45, shadow: 0.9, lip: 0.85 });
  P.draw((g) => {
    g.save(); g.beginPath(); envSmall.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.closePath(); g.clip();
    // centre gores + side gores in the status colour and cream
    g.fillStyle = active ? lite : P2.mix(accent, C.core, 0.36);
    g.beginPath(); g.ellipse(0, 2.66, 0.38, 1.05, 0, 0, Math.PI * 2); g.fill();
    g.fillStyle = P2.rgba(C.cream, 0.9);
    g.beginPath(); g.ellipse(-0.72, 2.66, 0.2, 1.05, 0, 0, Math.PI * 2); g.fill();
    g.beginPath(); g.ellipse(0.72, 2.66, 0.2, 1.05, 0, 0, Math.PI * 2); g.fill();
    // horizontal cream band across the equator
    g.fillStyle = P2.rgba(C.core, 0.82);
    g.beginPath(); g.moveTo(-1.05, 2.56); g.quadraticCurveTo(0, 2.76, 1.05, 2.56); g.lineTo(1.05, 2.72); g.quadraticCurveTo(0, 2.92, -1.05, 2.72); g.closePath(); g.fill();
    g.strokeStyle = P2.rgba(deep, 0.5); g.lineWidth = 0.035;
    for (const gx of [-0.42, 0.42]) {
      g.beginPath(); g.moveTo(gx, 1.85); g.quadraticCurveTo(gx * 1.25, 2.68, gx, 3.5); g.stroke();
    }
    g.restore();
    // star emblem
    g.fillStyle = P2.rgba(deep, 0.75); fillStar(g, 0, 2.95, 0.19, 4, 0.4);
    g.fillStyle = C.paperGold; fillStar(g, 0, 2.95, 0.12, 4, 0.4);
    g.fillStyle = P2.rgba(C.core, 0.85); fillStar(g, -0.52, 2.12, 0.08, 4, 0.4); fillStar(g, 0.52, 2.12, 0.08, 4, 0.4);
  });
  if (active) P.glow((gc) => { gc.beginPath(); gc.arc(0, 2.68, 0.78, 0, Math.PI * 2); gc.fill(); });
  // skirt collar + basket
  P.layer(roundRectPts(-0.26, 1.46, 0.52, 0.13, 0.05), C.woodDark, { depth: 0.6, lip: 0.55, shadow: 0.55 });
  P.layer(roundRectPts(-0.36, 1.2, 0.72, 0.38, 0.08), C.woodLight, { depth: 0.85, rim: 0.4, shadow: 0.75, lip: 0.8 });
  P.marks('hatch', { color: P2.rgba(C.woodDark, 0.55), alpha: 0.5, size: 0.065, density: 0.9, region: { x0: -0.32, x1: 0.32, y0: 1.24, y1: 1.5 }, angle: 1.57 });
  P.marks('hatch', { color: P2.rgba(C.woodDark, 0.45), alpha: 0.45, size: 0.065, density: 0.85, region: { x0: -0.32, x1: 0.32, y0: 1.24, y1: 1.5 }, angle: 0.2 });
  P.layer(roundRectPts(-0.39, 1.48, 0.78, 0.1, 0.04), C.wood, { depth: 0.55, lip: 0.6, shadow: 0.5 });
  // nameplate
  paintPlaque(P, p, C, { x0: -1.4, y0: 0.05, x1: 1.4, y1: 1.23 });
  P.innerShade(P2.shade(C.ink, -0.07), { alpha: 0.13, blurPx: 8 });
}

function placeProject(it, override = {}) {
  const h = H.popup(balloonOutline, (P) => paintSkyBalloon(P, it.p), {
    x: it.x, z: it.z, scale: it.scale * 0.86 * (override.scaleMul ?? 1), sway: 0.32, solid: 0.4 * it.scale, res: 1, ...override,
  });
  if (isActive(it.p)) {
    H.glowing(h.group);
    H.lamp(it.x, 2.5 * it.scale, it.z + 0.5, 0.55, 7 * it.scale);
  }
  return h;
}

// ---------------------------------------------------------------- landmark: great observatory balloon
const envBig = balloonShape(0, 3.38, 1.92, 1.86, 1.34);
const greatOutline = P2.roughen(P2.fromDrawing((g) => {
  D.ell(g, -2.0, 0.5, 0.86, 0.44);
  D.ell(g, -1.25, 0.56, 0.92, 0.5);
  D.ell(g, 0, 0.62, 1.1, 0.58);
  D.ell(g, 1.25, 0.56, 0.92, 0.5);
  D.ell(g, 2.0, 0.5, 0.86, 0.44);
  D.rect(g, -0.85, 0.72, 1.7, 0.68, 0.12);
  D.poly(g, envBig);
}, { w: 6.75, h: 5.42, res: 88, name: 'observatory balloon' }), P2.rng(100), { amp: 0.007, step: 0.06 })
  .map(([x, y]) => [x, y < 0.03 ? 0 : y]);

function paintGreatBalloon(P) {
  P.gradient(P2.shade(C.plaque, 0.1), P2.shade(C.plaque, -0.1), 0.45);
  P.felt(0.7);
  // cloud bank base: a row of paper cloud lumps in two blue-white tones
  for (const [cx, cy, rx, ry, col] of [[-2.0, 0.48, 0.84, 0.42, C.cloudBlue], [2.0, 0.48, 0.84, 0.42, C.cloudBlue], [-1.25, 0.54, 0.9, 0.48, C.cloud], [1.25, 0.54, 0.9, 0.48, C.cloud], [0, 0.6, 1.08, 0.56, C.cloud]]) {
    P.layer(ellipsePts(cx, cy, rx, ry, 26), col, { depth: 0.85, rim: 0.42, shadow: 0.78, lip: 0.82 });
  }
  P.draw((g) => { g.strokeStyle = P2.rgba(C.line, 0.32); g.lineWidth = 0.05; for (const [cx, cy] of [[-1.25, 0.5], [0, 0.54], [1.25, 0.5]]) { g.beginPath(); g.ellipse(cx, cy, 0.56, 0.22, 0, 0.15, Math.PI - 0.15); g.stroke(); } });
  // ropes
  P.draw((g) => {
    g.strokeStyle = P2.rgba(C.woodDark, 0.75); g.lineWidth = 0.07;
    for (const [x0, x1] of [[-0.74, -0.98], [-0.36, -0.5], [0.36, 0.5], [0.74, 0.98]]) {
      g.beginPath(); g.moveTo(x0, 1.36); g.lineTo(x1, 2.05); g.stroke();
    }
  });
  // basket
  P.layer(roundRectPts(-0.85, 0.74, 1.7, 0.66, 0.12), C.woodLight, { depth: 0.9, rim: 0.42, shadow: 0.8, lip: 0.82 });
  P.marks('hatch', { color: P2.rgba(C.woodDark, 0.55), alpha: 0.5, size: 0.11, density: 0.9, region: { x0: -0.78, x1: 0.78, y0: 0.8, y1: 1.34 }, angle: 1.57 });
  P.marks('hatch', { color: P2.rgba(C.woodDark, 0.42), alpha: 0.45, size: 0.11, density: 0.85, region: { x0: -0.78, x1: 0.78, y0: 0.8, y1: 1.34 }, angle: 0.18 });
  P.layer(roundRectPts(-0.92, 1.3, 1.84, 0.17, 0.06), C.wood, { depth: 0.65, lip: 0.65, shadow: 0.6 });
  // envelope
  P.layer(envBig, C.skyDeep, { depth: 1.05, rim: 0.45, shadow: 0.92, lip: 0.86 });
  P.draw((g) => {
    g.save(); g.beginPath(); envBig.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.closePath(); g.clip();
    // gores: brand blue / violet / cyan / cream
    g.fillStyle = C.blue; g.beginPath(); g.ellipse(-1.22, 3.36, 0.62, 2.5, 0, 0, Math.PI * 2); g.fill();
    g.fillStyle = C.violet; g.beginPath(); g.ellipse(1.22, 3.36, 0.62, 2.5, 0, 0, Math.PI * 2); g.fill();
    g.fillStyle = P2.mix(C.skyBlue, C.core, 0.4); g.beginPath(); g.ellipse(0, 3.36, 0.72, 2.5, 0, 0, Math.PI * 2); g.fill();
    g.fillStyle = P2.rgba(C.cream, 0.92);
    g.beginPath(); g.ellipse(-1.95, 3.36, 0.16, 2.5, 0, 0, Math.PI * 2); g.fill();
    g.beginPath(); g.ellipse(1.95, 3.36, 0.16, 2.5, 0, 0, Math.PI * 2); g.fill();
    // printed constellation map band across the middle
    g.fillStyle = P2.rgba(C.ink, 0.8);
    g.beginPath(); g.moveTo(-2.1, 2.86); g.quadraticCurveTo(0, 3.24, 2.1, 2.86); g.lineTo(2.1, 3.5); g.quadraticCurveTo(0, 3.88, -2.1, 3.5); g.closePath(); g.fill();
    g.fillStyle = P2.rgba(C.core, 0.92);
    const stars = [[-1.35, 3.26], [-0.82, 3.5], [-0.18, 3.34], [0.45, 3.58], [1.0, 3.3], [1.5, 3.46]];
    g.strokeStyle = P2.rgba(C.core, 0.62); g.lineWidth = 0.045;
    g.beginPath(); stars.forEach(([sx, sy], i) => (i ? g.lineTo(sx, sy) : g.moveTo(sx, sy))); g.stroke();
    for (const [sx, sy] of stars) { fillStar(g, sx, sy, 0.1, 4, 0.38); }
    g.fillStyle = C.paperGold; fillStar(g, -1.35, 3.26, 0.15, 4, 0.4); fillStar(g, 1.0, 3.3, 0.15, 4, 0.4);
    g.restore();
    // seams and highlights
    g.strokeStyle = P2.rgba(C.ink, 0.24); g.lineWidth = 0.055;
    for (const gx of [-0.6, 0.6]) {
      g.beginPath(); g.moveTo(gx, 1.5); g.quadraticCurveTo(gx * 1.7, 3.36, gx, 5.2); g.stroke();
    }
    g.fillStyle = P2.rgba(C.core, 0.34);
    g.beginPath(); g.ellipse(-1.1, 4.2, 0.22, 0.6, -0.35, 0, Math.PI * 2); g.fill();
  });
  // central star medallion
  P.glow((gc) => { gc.beginPath(); gc.arc(0, 3.35, 1.05, 0, Math.PI * 2); gc.fill(); });
  P.layer(ellipsePts(0, 3.35, 0.52, 0.52, 28), C.plaque, { depth: 0.75, rim: 0.4, shadow: 0.7, lip: 0.82 });
  P.draw((g) => {
    g.strokeStyle = P2.rgba(C.ink, 0.6); g.lineWidth = 0.05;
    g.beginPath(); g.arc(0, 3.35, 0.42, 0, Math.PI * 2); g.stroke();
    g.fillStyle = C.paperGold; fillStar(g, 0, 3.35, 0.3, 4, 0.4);
    g.fillStyle = C.core; fillStar(g, 0, 3.35, 0.12, 4, 0.4);
  });
  // collar + burner ring
  P.layer(roundRectPts(-0.54, 1.3, 1.08, 0.2, 0.07), C.woodDark, { depth: 0.7, lip: 0.65, shadow: 0.62 });
  P.draw((g) => { g.fillStyle = C.pane; g.beginPath(); g.ellipse(0, 1.42, 0.24, 0.08, 0, 0, Math.PI * 2); g.fill(); });
  P.text('REINTEST · 云上星图', 0, 1.06, { size: 0.3, color: C.ink, weight: 700, font: FONT, maxWidth: 1.6 });
  P.innerShade(P2.shade(C.ink, -0.07), { alpha: 0.14, blurPx: 10 });
}

function buildLandmark() {
  const h = H.popup(greatOutline, paintGreatBalloon, { x: 0, z: -4.9, scale: 1.12, sway: 0.04, solid: 1.0, cross: true });
  H.glowing(h.group);
  H.lamp(0, 3.4, -3.7, 1.0, 12);
  // tether post with two pennants beside the basket
  const postPts = P2.fromDrawing((g) => {
    D.rect(g, -0.32, 0, 0.64, 0.22, 0.06);
    D.rect(g, -0.06, 0.2, 0.12, 2.9, 0.04);
    D.rect(g, -0.6, 2.86, 1.2, 0.1, 0.04);
    D.poly(g, [[0.04, 2.62], [0.78, 2.75], [0.04, 2.9]]);
  }, { w: 1.45, h: 3.12, res: 54, name: 'pennant post' });
  const postPaint = (P) => {
    P.gradient(C.woodLight, C.wood, 0.4); P.felt(0.6);
    P.layer(roundRectPts(-0.3, 0.04, 0.6, 0.2, 0.06), C.woodDark, { depth: 0.6, lip: 0.55, shadow: 0.6 });
    P.layer(roundRectPts(-0.055, 0.22, 0.11, 2.86, 0.04), C.woodLight, { depth: 0.65, lip: 0.6, shadow: 0.6 });
    P.layer(roundRectPts(-0.58, 2.86, 1.16, 0.09, 0.04), C.woodDark, { depth: 0.5, lip: 0.5 });
    P.layer([[0.04, 2.62], [0.76, 2.75], [0.04, 2.9]], C.violet, { depth: 0.55, lip: 0.75, shadow: 0.5 });
    P.draw((g) => { g.fillStyle = C.core; fillStar(g, 0.32, 2.75, 0.075, 4, 0.38); });
  };
  H.popup(postPts, postPaint, { x: -3.75, z: -3.9, scale: 0.95, sway: 0.18, solid: 0.35 });
}

// ---------------------------------------------------------------- dressing
function buildCloudPuff(x, z, r, o = {}) {
  const scale = o.scale ?? 1;
  const w = 2.6 + r() * 1.4;
  const pts = P2.roughen(P2.fromDrawing((g) => {
    D.ell(g, -w * 0.28, w * 0.22, w * 0.26, w * 0.22);
    D.ell(g, 0.02, w * 0.34, w * 0.36, w * 0.32);
    D.ell(g, w * 0.3, w * 0.2, w * 0.24, w * 0.2);
    D.rect(g, -w * 0.48, 0, w * 0.96, w * 0.2, w * 0.08);
  }, { w: w * 1.12 + 0.12, h: w * 0.74, res: 56, name: 'cloud puff' }), r, { amp: 0.007, step: 0.06 }).map(([px, py]) => [px, py < 0.03 ? 0 : py]);
  const paint = (P) => {
    P.gradient(C.cloud, C.cloudShade, 0.5); P.felt(0.75);
    P.draw((g) => {
      g.strokeStyle = P2.rgba(C.line, 0.35); g.lineWidth = 0.055;
      g.beginPath(); g.ellipse(-w * 0.24, w * 0.18, w * 0.15, w * 0.12, 0, 0.1, Math.PI - 0.1); g.stroke();
      g.beginPath(); g.ellipse(w * 0.08, w * 0.28, w * 0.2, w * 0.16, 0, 0.1, Math.PI - 0.1); g.stroke();
      g.fillStyle = P2.rgba(C.paperGold, 0.75); fillStar(g, w * 0.14, w * 0.44, 0.1, 4, 0.38);
    });
    P.innerShade(P2.shade(C.line, -0.12), { alpha: 0.24, blurPx: 8 });
  };
  return H.popup(pts, paint, { x, z, scale, sway: 0.05, solid: 0.3 * scale });
}

function buildMiniBalloon(x, z, r, o = {}) {
  const scale = o.scale ?? 1;
  const cols = o.cols || [C.blue, C.violet, C.cyan];
  const env = balloonShape(0, 2.42, 0.66, 0.64, 1.42);
  const pts = P2.fromDrawing((g) => {
    D.rect(g, -0.28, 0, 0.56, 0.2, 0.06);
    D.rect(g, -0.055, 0.18, 0.11, 1.3, 0.04);
    D.poly(g, env);
  }, { w: 1.5, h: 3.14, res: 52, name: 'mini balloon' });
  const paint = (P) => {
    P.gradient(C.cloud, P2.shade(C.cloudShade, -0.04), 0.45); P.felt(0.65);
    P.layer(roundRectPts(-0.26, 0.04, 0.52, 0.18, 0.06), C.woodDark, { depth: 0.6, lip: 0.55, shadow: 0.6 });
    P.layer(roundRectPts(-0.05, 0.2, 0.1, 1.28, 0.04), C.woodLight, { depth: 0.65, lip: 0.6, shadow: 0.6 });
    P.layer(env, cols[0], { depth: 0.9, rim: 0.42, shadow: 0.8, lip: 0.84 });
    P.draw((g) => {
      g.save(); g.beginPath(); env.forEach(([px, py], i) => (i ? g.lineTo(px, py) : g.moveTo(px, py))); g.closePath(); g.clip();
      g.fillStyle = cols[1]; g.beginPath(); g.ellipse(-0.4, 2.4, 0.2, 0.9, 0, 0, Math.PI * 2); g.fill();
      g.fillStyle = cols[2]; g.beginPath(); g.ellipse(0.4, 2.4, 0.2, 0.9, 0, 0, Math.PI * 2); g.fill();
      g.fillStyle = P2.rgba(C.cream, 0.9); g.beginPath(); g.ellipse(0, 2.4, 0.2, 0.9, 0, 0, Math.PI * 2); g.fill();
      g.restore();
      g.fillStyle = C.paperGold; fillStar(g, 0, 2.5, 0.12, 4, 0.4);
    });
    P.layer(roundRectPts(-0.18, 1.38, 0.36, 0.1, 0.04), C.woodDark, { depth: 0.5, lip: 0.5 });
  };
  return H.popup(pts, paint, { x, z, scale, sway: 0.25, solid: 0.3 * scale });
}

function buildPinwheel(x, z, r, o = {}) {
  const scale = o.scale ?? 1;
  const cols = [C.blue, C.violet, C.cyan, C.cream];
  const hub = [0, 2.62];
  const blade = (i) => {
    const a = (i / 4) * Math.PI * 2;
    const rot = ([px, py]) => [hub[0] + px * Math.cos(a) - py * Math.sin(a), hub[1] + px * Math.sin(a) + py * Math.cos(a)];
    return [rot([0, 0]), rot([0.88, 0.2]), rot([0.68, 0.66]), rot([0.1, 0.24])];
  };
  const pts = P2.fromDrawing((g) => {
    D.rect(g, -0.28, 0, 0.56, 0.2, 0.06);
    D.rect(g, -0.055, 0.18, 0.11, 2.5, 0.04);
    for (let i = 0; i < 4; i += 1) D.poly(g, blade(i));
    D.ell(g, 0, 2.62, 0.16, 0.16);
  }, { w: 2.45, h: 3.75, res: 56, name: 'pinwheel' });
  const paint = (P) => {
    P.gradient(C.cloud, C.cloudShade, 0.45); P.felt(0.6);
    P.layer(roundRectPts(-0.26, 0.04, 0.52, 0.18, 0.06), C.woodDark, { depth: 0.6, lip: 0.55, shadow: 0.6 });
    P.layer(roundRectPts(-0.05, 0.2, 0.1, 2.46, 0.04), C.woodLight, { depth: 0.65, lip: 0.6, shadow: 0.6 });
    for (let i = 0; i < 4; i += 1) {
      P.layer(blade(i), cols[i], { depth: 0.8, rim: 0.42, shadow: 0.72, lip: 0.82 });
    }
    P.layer(ellipsePts(0, 2.62, 0.15, 0.15, 20), C.paperGold, { depth: 0.6, lip: 0.8, shadow: 0.55 });
    P.draw((g) => { g.fillStyle = C.core; fillStar(g, 0, 2.62, 0.07, 4, 0.38); });
  };
  return H.popup(pts, paint, { x, z, scale, sway: 0.08, solid: 0.3 * scale });
}

function buildKite(x, z, r, o = {}) {
  const scale = o.scale ?? 1;
  const kite = [[0, 3.66], [0.74, 2.62], [0, 1.66], [-0.74, 2.62]];
  const pts = P2.fromDrawing((g) => {
    D.rect(g, -0.26, 0, 0.52, 0.2, 0.06);
    D.rect(g, -0.05, 0.18, 0.1, 1.92, 0.04);
    D.poly(g, [[0, 3.66], [0.74, 2.62], [0, 1.66], [0, 3.66]]);
    D.poly(g, [[0, 3.66], [-0.74, 2.62], [0, 1.66], [0, 3.66]]);
  }, { w: 1.65, h: 3.75, res: 56, name: 'kite' });
  const paint = (P) => {
    P.gradient(C.cloud, C.cloudShade, 0.45); P.felt(0.6);
    P.layer(roundRectPts(-0.24, 0.04, 0.48, 0.18, 0.06), C.woodDark, { depth: 0.6, lip: 0.55, shadow: 0.6 });
    P.layer(roundRectPts(-0.045, 0.2, 0.09, 1.9, 0.04), C.woodLight, { depth: 0.65, lip: 0.6, shadow: 0.6 });
    const wind = (g) => { g.strokeStyle = P2.rgba(C.violet, 0.8); g.lineWidth = 0.055; g.beginPath(); g.moveTo(0, 1.68); g.quadraticCurveTo(0.5, 1.35, 0.18, 1.02); g.quadraticCurveTo(-0.2, 0.76, 0.3, 0.46); g.stroke(); for (const [bx, by] of [[0.3, 1.2], [0.1, 0.8], [0.2, 0.56]]) { g.fillStyle = C.cyan; g.beginPath(); g.moveTo(bx - 0.12, by - 0.06); g.lineTo(bx + 0.12, by); g.lineTo(bx - 0.12, by + 0.06); g.closePath(); g.fill(); } };
    P.draw(wind);
    P.layer([[0, 3.64], [0.72, 2.62], [0, 2.62]], C.cyan, { depth: 0.8, rim: 0.42, shadow: 0.72, lip: 0.82 });
    P.layer([[0, 3.64], [-0.72, 2.62], [0, 2.62]], C.blue, { depth: 0.8, rim: 0.42, shadow: 0.72, lip: 0.82 });
    P.layer([[0, 2.62], [0.72, 2.62], [0, 1.68]], C.violet, { depth: 0.8, rim: 0.42, shadow: 0.72, lip: 0.82 });
    P.layer([[0, 2.62], [-0.72, 2.62], [0, 1.68]], C.cream, { depth: 0.8, rim: 0.42, shadow: 0.72, lip: 0.82 });
    P.draw((g) => { g.strokeStyle = P2.rgba(C.woodDark, 0.7); g.lineWidth = 0.055; g.beginPath(); g.moveTo(0, 3.62); g.lineTo(0, 1.7); g.moveTo(-0.7, 2.62); g.lineTo(0.7, 2.62); g.stroke(); g.fillStyle = C.paperGold; fillStar(g, 0, 2.62, 0.15, 4, 0.4); });
  };
  return H.popup(pts, paint, { x, z, scale, sway: 0.2, solid: 0.3 * scale });
}

// ---------------------------------------------------------------- build
function buildWorld() {
  // tether post sits behind the great balloon
  buildLandmark();
  layout.items.forEach((it) => placeProject(it));
  const avoid = (x, z, m = 0) =>
    layout.items.some((it) => Math.hypot(x - it.x, z - it.z) < 2.0 + m) ||
    Math.hypot(x, z + 4.7) < 4.3 + m;
  const kinds = [
    { name: 'cloud', build: (x, z, r, o) => buildCloudPuff(x, z, r, o) },
    { name: 'mini', build: (x, z, r, o) => buildMiniBalloon(x, z, r, o) },
    { name: 'pinwheel', build: (x, z, r, o) => buildPinwheel(x, z, r, o) },
    { name: 'kite', build: (x, z, r, o) => buildKite(x, z, r, o) },
    { name: 'tuft', build: (x, z, r, o) => buildTuft(H, C, x, z, r, { scale: (o.scale ?? 1) * (0.64 + r() * 0.24), col: C.grass, accent: [C.flowerLilac, C.flowerBlue, C.flowerCyan, C.core][Math.floor(r() * 4)] }) },
  ];
  const rng = P2.rng(299);
  scatterDressing(H, { rng, avoid, kinds, spacing: 3.5, groupMin: 2, groupMax: 4 });
  // deliberate pieces flanking the great balloon, clear of the three rows
  buildMiniBalloon(-10.2, -2.4, rng, { scale: 1.25, cols: [C.violet, C.cyan, C.blue] });
  buildPinwheel(10.2, -2.4, rng, { scale: 1.2 });
  buildKite(-6.2, -2.3, rng, { scale: 1.05 });
  buildCloudPuff(6.2, -2.4, rng, { scale: 1.15 });
  buildCloudPuff(-13.6, -1.6, rng, { scale: 1.0 });
  // foreground: big soft clouds in the bottom corners + tiny flowers along the front edge
  const fr = P2.rng(399);
  for (const sx of [-1.06, 1.06]) {
    const p = H.groundAt(sx, -1.03);
    if (p) buildCloudPuff(p.x, p.z + 4.2, fr, { scale: 1.85, res: 0.75 });
  }
  for (const [sx, dz] of [[-0.62, 6.5], [-0.1, 5.9], [0.42, 6.4], [0.76, 6.6]]) {
    const p = H.groundAt(sx, -1.03);
    if (p) buildTuft(H, C, p.x + (fr() - 0.5), p.z + dz, fr, { scale: 1.05, col: C.grass, accent: [C.flowerLilac, C.flowerBlue, C.flowerCyan][Math.floor(fr() * 3)], res: 0.75 });
  }
}

if (flags.TEST) {
  placeProject({ ...layout.items[18], x: -1.3, z: 0.7 });
  buildMiniBalloon(2.4, 0.9, P2.rng(8), { scale: 0.85 });
  buildPinwheel(0.5, 1.9, P2.rng(9), { scale: 0.8 });
} else {
  buildWorld();
}

// ---------------------------------------------------------------- life: petals, birds, butterflies, cloud wisps
const life = createLife({ scene: H.scene, camera: H.camera, heroHeight: H.heroHeight, seed: 99, wind: [0.9, 0.35], box: { w: 30, d: 24, h: 8 } });
life.fallers({ count: 22, cut: 'petal', colors: [C.flowerLilac, C.flowerBlue, C.flowerCyan, C.core], size: [0.11, 0.17], fall: [0.25, 0.45], sway: 0.9, tumble: 1.4, land: 9, day: 1, night: 0.25 });
life.flyers({ count: 10, colors: [C.flowerLilac, C.flowerBlue, C.cyan, C.paperGold], size: 0.18, roam: 1.9, height: [0.5, 1.5], flap: 10, day: 1, night: 0.15 });
life.flyers({ count: 8, colors: [C.pane, C.core], size: 0.08, roam: 2.0, height: [0.5, 2.0], glow: 0.8, day: 0.75, night: 0.6 });
life.flock({ size: 5, every: 33, cross: 14, height: 3.4, span: 46, wing: 0.3, colors: ['#fcfaf3', '#dde8f4'], day: 1, night: 0.2 });
life.mist({ count: 6, size: [6.0, 8.5], y: 0.8, alpha: 0.12, drift: 0.3, color: '#f4f7fb', day: 1, night: 0.7 });
life.motes({ count: 20, colors: ['#fff8e2', C.flowerBlue], size: [0.03, 0.055], speed: [0.12, 0.28], height: [0.4, 3.0], rise: 0.03, glow: 0.3, day: 1, night: 0.5 });
life.reset(H.target);
H.onStep((t, dt) => life.update(dt, H.target));
H.onRestart(() => life.reset(H.target));

H.start();
mountUI();
