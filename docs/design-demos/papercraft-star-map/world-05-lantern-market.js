// Demo 05 · 灯火夜市 / The Lantern Night Market
// A twilight paper bazaar on a deep indigo chart: 22 projects hang as glowing paper lanterns on stalls and posts,
// a paper moon and a winged night-gate watch over the printed market lane, string lights drift across the ground.
import * as P2 from 'papercraft/lib/paperkit-2d.js';
import { createHarness, MOODS } from 'papercraft/harness.js';
import { createLife } from 'papercraft/lib/paper-life.js';
import {
  ringLayout, paintPlaque, printChartGround, mountUI, paintUITheme, legendHTML, stateColor, isActive,
  roundRectPts, ellipsePts, starPts, fillStar, buildRock, buildBush, buildTuft, scatterDressing, FONT,
} from './core.js';

const D = P2.draw2;

const C = {
  ground: '#2c3158',
  wash: ['#373c68', '#2f3562', '#3d3a6a', '#29325c', '#343b64'],
  chart: '#424a7c',
  chartFringe: 'rgba(198,206,244,0.4)',
  line: '#bcc8e8',
  star: '#f6e8bd',
  ink: '#27223a',
  core: '#fbf4e2',
  cream: '#f1e3c2',
  exec: '#24a0b6', session: '#8364dd', recent: '#4d7edf', idle: '#7e8ab0',
  execBright: '#6cd4e4', sessionBright: '#c6b2f8', recentBright: '#a4c4f6', idleBright: '#aab6d3',
  pass: '#54a685', fail: '#d9667a',
  plaque: '#f6edd8', plaqueShade: '#d5c7aa',
  wood: '#9a7350', woodDark: '#5e4533', woodLight: '#caa478',
  roof: '#4a5594', roofDark: '#2e3768', roofLight: '#7c8cc4',
  stone: '#9ea5c2', stoneDark: '#585f80', stoneLight: '#cdd3e8',
  pine: '#35606e', pineDark: '#213f4c', pineLight: '#7aa8b4', trunk: '#6a4a34',
  bush: '#3f6e7a', tuft: '#4f8089',
  pane: '#ffe0a0', paneDim: '#8d7f78',
  paperGold: '#e6b86a',
  blossomViolet: '#9a7be6', blossomBlue: '#6f92ea', blossomCyan: '#3fb0c4',
  surround: '#171a2e',
  tagPaper: '#f2e5c6',
};

const H = createHarness({
  size: [1600, 900],
  ground: C.ground,
  stock: '#eef0f3',
  bounds: { x0: -42, x1: 42, z0: -36, z1: 28 },
  view: { pitch: 46, dist: 56, target: [0, 1.5, 1.45], fov: 26 },
  testView: { dist: 19, target: [0, 2.0, 0] },
  focus: [0, 1.7, 1.45],
  mood: 'night',
  moods: {
    ...MOODS,
    night: {
      ...MOODS.night,
      key: '#d8dcff', ki: 1.82, dir: [-0.72, 0.82, 0.62],
      fill: '#8a80d4', fi: 0.72, sky: '#3f488e', skyG: '#191b38', si: 0.88,
      leak: '#3a2f9e', wrap: 0.4, glow: 1.45, lamp: 5.2,
      post: { ...MOODS.night.post, exposure: 0.98, tint: [1.0, 0.985, 1.02], saturation: 1.03, greenDesat: 0.12,
        haze: '#141a3e', hazeStart: 30, hazeEnd: 90, hazeAmount: 0.4, vignette: 0.11, vignetteColor: '#070a20', shadowTint: '#15183e' },
    },
  },
  lens: { focusBand: 0.3, ramp: 0.3, maxBlur: 13, nearGain: 1.15, aoTint: '#1a2158', edgeLineColor: '#9aa6c8', exposure: 0.98, contrast: 1.14,
    saturation: 1.02, greenDesat: 0.12, haze: '#141a3e', hazeStart: 30, hazeEnd: 90, hazeAmount: 0.4, shadowTint: '#15183e', shadowLift: 0.035,
    vignette: 0.11, vignetteColor: '#070a20' },
});
const { flags } = H;
document.body.style.background = C.surround;
if (new URLSearchParams(location.search).has('clean')) document.body.classList.add('clean');
paintUITheme(C);
document.getElementById('legend').innerHTML = legendHTML(C);
document.getElementById('summary').textContent = '2 个活跃 · 22 个项目星体';
const layout = ringLayout(H);

// ---------------------------------------------------------------- printed night-market ground
H.printGround((T) => {
  const { g, ppu, X, Z, rnd: r, ribbon, line } = T;
  printChartGround(T, layout, C, {
    cx: 0, cz: 0.9, rx: 18.4, rz: 12.2, plateWash: '#4a5288',
    compassAt: [-16.3, 5.9], compassR: 1.45, ringAlpha: 0.48, linkAlpha: 0.32,
    extra: (TT, { cx, cz, rx, rz }) => {
      // a pale plum market lane winding from the front edge to the gate
      const lx = (z) => Math.sin(z * 0.26 + 0.4) * 3.6 + (z + 18) * 0.16;
      ribbon((z) => lx(z), 2.5, P2.rgba('#6a66a6', 0.42), -19, 15, 0.3);
      ribbon((z) => lx(z) + 1.22, 0.16, P2.rgba('#e9dcb8', 0.35), -19, 15, 0.18);
      ribbon((z) => lx(z) - 1.22, 0.16, P2.rgba('#e9dcb8', 0.35), -19, 15, 0.18);
      // printed string lights: three sagging catenary arcs dotted in warm cream + brand cyan/violet
      const arcs = [[[-15.5, 9.6], [-3.4, 11.2], 2.6], [[3.2, 11.4], [15.6, 9.4], 2.6], [[-12.6, 7.4], [12.8, 7.2], 3.8]];
      for (const [[ax, az], [bx, bz], sag] of arcs) {
        for (let i = 0; i <= 26; i += 1) {
          const f = i / 26;
          const x = ax + (bx - ax) * f, z = az + (bz - az) * f + Math.sin(f * Math.PI) * sag * 0.32;
          const yOff = Math.sin(f * Math.PI) * sag * 0.34;
          g.fillStyle = i % 3 === 0 ? P2.rgba(C.blossomCyan, 0.8) : i % 3 === 1 ? P2.rgba(C.pane, 0.85) : P2.rgba(C.blossomViolet, 0.8);
          g.beginPath(); g.arc(X(x), Z(z) - yOff * ppu, (0.075 + (i % 2) * 0.025) * ppu, 0, Math.PI * 2); g.fill();
          g.fillStyle = P2.rgba(C.pane, 0.18);
          g.beginPath(); g.arc(X(x), Z(z) - yOff * ppu, 0.17 * ppu, 0, Math.PI * 2); g.fill();
        }
      }
      // printed round lantern reflections scattered near the front stalls
      for (let k = 0; k < 36; k += 1) {
        const a = r() * Math.PI * 2, rr = Math.sqrt(r()) * 0.9;
        const x = cx + Math.cos(a) * rx * rr, z = cz + Math.sin(a) * rz * rr;
        g.strokeStyle = P2.rgba([C.blossomViolet, C.blossomCyan, C.pane][Math.floor(r() * 3)], 0.24);
        g.lineWidth = 0.05 * ppu;
        g.strokeRect((X(x) - 0.16 * ppu), (Z(z) - 0.08 * ppu), 0.32 * ppu, 0.16 * ppu);
      }
      line([[cx - rx * 0.94, cz + rz * 0.36], [cx + rx * 0.94, cz + rz * 0.36]], 0.045, P2.rgba(C.star, 0.16));
    },
  });
}, { ppu: 24, seed: 25 });

// ---------------------------------------------------------------- project pieces: star lanterns
const lanternOutline = P2.roughen(P2.fromDrawing((g) => {
  D.rect(g, -1.5, 0, 3.0, 1.28, 0.2);
  D.rect(g, -0.08, 1.2, 0.16, 2.24, 0.05);
  D.poly(g, [[-0.92, 3.26], [0, 3.76], [0.92, 3.26]]);
  D.rect(g, -0.72, 3.16, 1.44, 0.14, 0.06);
  D.ell(g, 0, 2.32, 0.72, 0.86);
  D.rect(g, -0.32, 3.08, 0.64, 0.16, 0.05);
  D.rect(g, -0.27, 1.4, 0.54, 0.15, 0.05);
}, { w: 3.42, h: 3.92, res: 64, name: 'star lantern' }), P2.rng(52), { amp: 0.008, step: 0.06 })
  .map(([x, y]) => [x, y < 0.03 ? 0 : y]);

function paintStarLantern(P, p) {
  const accent = stateColor(p, C);
  const active = isActive(p);
  const deep = P2.shade(accent, -0.26);
  const lite = P2.mix(accent, C.core, 0.42);
  P.gradient(P2.shade(C.plaque, 0.1), P2.shade(C.plaque, -0.1), 0.45);
  P.felt(0.7);
  // post + crossbar
  P.layer(roundRectPts(-0.07, 1.24, 0.14, 2.1, 0.04), C.woodDark, { depth: 0.75, rim: 0.3, shadow: 0.65, lip: 0.6 });
  P.layer(roundRectPts(-0.7, 3.18, 1.4, 0.13, 0.05), C.wood, { depth: 0.65, lip: 0.6, shadow: 0.6 });
  // little tiled roof cap over the lantern
  P.layer([[-0.9, 3.25], [0, 3.73], [0.9, 3.25]], C.roof, { depth: 0.95, rim: 0.4, shadow: 0.85, lip: 0.8 });
  P.marks('scallop', { color: P2.shade(C.roofDark, -0.1), alpha: 0.6, size: 0.085, density: 1.0, region: { x0: -0.6, x1: 0.6, y0: 3.28, y1: 3.52 } });
  P.draw((g) => { g.fillStyle = C.paperGold; fillStar(g, 0, 3.76, 0.12, 4, 0.36); });
  // lantern body: layered paper orb, bright brand colour with an inner glowing panel
  const orb = ellipsePts(0, 2.32, 0.68, 0.82, 40);
  P.layer(orb, accent, { depth: 1.05, rim: 0.45, shadow: 0.95, lip: 0.85 });
  const inner = ellipsePts(0, 2.32, 0.52, 0.66, 36);
  P.layer(inner, active ? lite : P2.mix(accent, C.plaque, 0.45), { depth: 0.6, rim: 0.25, shadow: 0.45, lip: 0.8 });
  if (active) P.glow((gc) => { gc.beginPath(); inner.forEach(([px, py], i) => (i ? gc.lineTo(px, py) : gc.moveTo(px, py))); gc.closePath(); gc.fill(); });
  P.draw((g) => {
    g.strokeStyle = P2.rgba(deep, 0.55); g.lineWidth = 0.05;
    for (const rx of [-0.36, -0.18, 0.18, 0.36]) {
      g.beginPath(); g.ellipse(0, 2.32, Math.abs(rx), 0.8, 0, 0, Math.PI * 2); g.stroke();
    }
    g.strokeStyle = P2.rgba(deep, 0.35); g.lineWidth = 0.04;
    g.beginPath(); g.ellipse(0, 2.32, 0.66, 0.3, 0, 0, Math.PI * 2); g.stroke();
    g.fillStyle = active ? C.core : P2.rgba(C.core, 0.85);
    fillStar(g, 0, 2.34, 0.27, 4, 0.4);
    g.fillStyle = P2.rgba(C.paperGold, 0.95);
    g.beginPath(); g.arc(0, 2.34, 0.075, 0, Math.PI * 2); g.fill();
  });
  // caps, tassel
  P.layer(roundRectPts(-0.32, 3.06, 0.64, 0.15, 0.05), C.woodDark, { depth: 0.6, lip: 0.6, shadow: 0.55 });
  P.layer(roundRectPts(-0.27, 1.4, 0.54, 0.14, 0.05), C.woodDark, { depth: 0.6, lip: 0.6, shadow: 0.55 });
  P.layer([[-0.09, 1.4], [0.09, 1.4], [0.05, 1.14], [-0.05, 1.14]], accent, { depth: 0.55, lip: 0.7, shadow: 0.5 });
  P.layer(starPts(0, 3.46, 0.1, 4, 0.36), C.paperGold, { depth: 0.45, lip: 0.75, shadow: 0.45 });
  // nameplate
  paintPlaque(P, p, C, { x0: -1.4, y0: 0.05, x1: 1.4, y1: 1.23 });
  P.innerShade(P2.shade(C.ink, -0.08), { alpha: 0.16, blurPx: 8, dx: 0.012, dy: -0.018 });
}

function placeProject(it, override = {}) {
  const h = H.popup(lanternOutline, (P) => paintStarLantern(P, it.p), {
    x: it.x, z: it.z, scale: it.scale * 0.84 * (override.scaleMul ?? 1), sway: 0.16, solid: 0.45 * it.scale, res: 1, ...override,
  });
  if (isActive(it.p)) {
    H.glowing(h.group);
    H.lamp(it.x, 2.2 * it.scale, it.z + 0.5, 0.7, 7.5 * it.scale);
  }
  return h;
}

// ---------------------------------------------------------------- landmark: moon + night gate
function buildMoon() {
  const pts = P2.fromDrawing((g) => {
    D.rect(g, -0.32, 0, 0.64, 0.86, 0.08);
    D.ell(g, 0, 2.84, 2.16, 2.16);
  }, { w: 4.5, h: 5.1, res: 72, name: 'paper moon' });
  const clean = P2.roughen(pts, P2.rng(72), { amp: 0.008, step: 0.06 }).map(([px, py]) => [px, py < 0.04 ? 0 : py]);
  const paint = (P) => {
    P.gradient(P2.mix(C.pane, C.core, 0.35), P2.mix(C.pane, C.paperGold, 0.4), 0.5);
    P.felt(0.65);
    P.layer(roundRectPts(-0.28, 0.04, 0.56, 0.8, 0.08), C.stoneDark, { depth: 0.65, lip: 0.55, shadow: 0.6 });
    const moon = ellipsePts(0, 2.84, 2.12, 2.12, 48);
    P.layer(moon, P2.mix(C.pane, C.core, 0.4), { depth: 0.85, rim: 0.4, shadow: 0.75, lip: 0.85 });
    P.glow((gc) => { gc.beginPath(); moon.forEach(([px, py], i) => (i ? gc.lineTo(px, py) : gc.moveTo(px, py))); gc.closePath(); gc.fill(); });
    // printed maria/craters
    const craters = [[-0.8, 3.3, 0.52], [0.65, 2.6, 0.64], [-0.25, 1.92, 0.4], [0.95, 3.55, 0.3], [-1.15, 2.35, 0.28]];
    for (const [cx2, cy2, cr] of craters) {
      P.draw((g) => {
        g.fillStyle = P2.rgba(C.paperGold, 0.26);
        g.beginPath(); g.arc(cx2, cy2, cr, 0, Math.PI * 2); g.fill();
        g.strokeStyle = P2.rgba(C.paperGold, 0.5); g.lineWidth = 0.045;
        g.beginPath(); g.arc(cx2, cy2, cr, 0, Math.PI * 2); g.stroke();
      });
    }
    // faint printed constellation on the moon
    P.draw((g) => {
      g.strokeStyle = P2.rgba(C.ink, 0.3); g.lineWidth = 0.04;
      g.beginPath(); g.moveTo(-1.2, 3.9); g.lineTo(-0.3, 4.25); g.lineTo(0.5, 4.05); g.lineTo(1.1, 4.4); g.stroke();
      g.fillStyle = P2.rgba(C.ink, 0.45);
      for (const [sx, sy] of [[-1.2, 3.9], [-0.3, 4.25], [0.5, 4.05], [1.1, 4.4]]) { g.beginPath(); g.arc(sx, sy, 0.07, 0, Math.PI * 2); g.fill(); }
    });
    P.innerShade(P2.shade(C.paperGold, -0.35), { alpha: 0.2, blurPx: 10 });
  };
  const h = H.popup(clean, paint, { x: -6.1, z: -5.6, scale: 1.06, sway: 0.02, solid: 0.8, cross: true });
  H.glowing(h.group);
  return h;
}

const gateOutline = P2.roughen(P2.fromDrawing((g) => {
  D.rect(g, -2.6, 0, 5.2, 0.36, 0.12);
  D.rect(g, -1.68, 0.3, 0.36, 3.52, 0.08);
  D.rect(g, 1.32, 0.3, 0.36, 3.52, 0.08);
  D.rect(g, -1.98, 2.54, 3.96, 0.28, 0.08);
  D.rect(g, -2.42, 3.36, 4.84, 0.22, 0.08);
  D.poly(g, [[-2.68, 3.56], [-2.2, 3.88], [0, 4.06], [2.2, 3.88], [2.68, 3.56], [2.3, 3.46], [0, 3.64], [-2.3, 3.46]]);
  D.rect(g, -0.86, 2.9, 1.72, 0.66, 0.1);
  D.rect(g, -1.2, 3.14, 0.06, 0.34, 0.02);
  D.ell(g, -1.17, 2.84, 0.28, 0.34);
  D.rect(g, 1.14, 3.14, 0.06, 0.34, 0.02);
  D.ell(g, 1.17, 2.84, 0.28, 0.34);
  D.rect(g, -0.08, 4.02, 0.16, 0.36, 0.05);
  D.ell(g, 0, 4.4, 0.19, 0.19);
}, { w: 5.6, h: 4.72, res: 76, name: 'night gate' }), P2.rng(73), { amp: 0.008, step: 0.06 })
  .map(([px, py]) => [px, py < 0.04 ? 0 : py]);

function paintGate(P) {
  P.gradient(P2.shade(C.plaque, 0.12), P2.shade(C.plaque, -0.1), 0.45);
  P.felt(0.7);
  // plinth
  P.layer(roundRectPts(-2.56, 0.04, 5.12, 0.34, 0.1), C.stone, { depth: 0.85, rim: 0.4, shadow: 0.8, lip: 0.75 });
  P.marks('brick', { color: P2.rgba(C.stoneDark, 0.55), alpha: 0.5, size: 0.09, density: 0.9, region: { x0: -2.4, x1: 2.4, y0: 0.08, y1: 0.34 } });
  // posts
  for (const px of [-1.5, 1.5]) {
    P.layer(roundRectPts(px - 0.17, 0.32, 0.34, 3.46, 0.07), C.wood, { depth: 0.95, rim: 0.4, shadow: 0.85, lip: 0.8 });
    P.marks('hatch', { color: P2.rgba(C.woodDark, 0.5), alpha: 0.45, size: 0.07, density: 0.8, region: { x0: px - 0.14, x1: px + 0.14, y0: 0.42, y1: 3.4 }, angle: 1.5 });
    P.layer(roundRectPts(px - 0.21, 1.4, 0.42, 0.16, 0.05), C.paperGold, { depth: 0.55, lip: 0.65, shadow: 0.5 });
    P.layer(roundRectPts(px - 0.21, 2.9, 0.42, 0.16, 0.05), C.paperGold, { depth: 0.55, lip: 0.65, shadow: 0.5 });
  }
  // lower beam
  P.layer(roundRectPts(-1.96, 2.55, 3.92, 0.26, 0.07), C.woodDark, { depth: 0.85, rim: 0.35, shadow: 0.75, lip: 0.75 });
  P.marks('stripe', { color: P2.rgba(C.paperGold, 0.35), alpha: 0.4, size: 0.08, density: 0.8, region: { x0: -1.8, x1: 1.8, y0: 2.58, y1: 2.78 } });
  // hanging lanterns (cool brand colours) with glow
  for (const [lx, col] of [[-1.17, C.blossomCyan], [1.17, C.blossomViolet]]) {
    P.layer(roundRectPts(lx - 0.03, 3.06, 0.06, 0.3, 0.02), C.woodDark, { depth: 0.5, lip: 0.5 });
    const orb = ellipsePts(lx, 2.84, 0.26, 0.32, 28);
    P.layer(orb, col, { depth: 0.75, rim: 0.35, shadow: 0.65, lip: 0.8 });
    P.glow((gc) => { gc.beginPath(); orb.forEach(([px, py], i) => (i ? gc.lineTo(px, py) : gc.moveTo(px, py))); gc.closePath(); gc.fill(); });
    P.draw((g) => { g.strokeStyle = P2.rgba(C.ink, 0.35); g.lineWidth = 0.04; g.beginPath(); g.moveTo(lx - 0.2, 2.84); g.lineTo(lx + 0.2, 2.84); g.moveTo(lx, 2.54); g.lineTo(lx, 3.14); g.stroke(); });
    P.layer(roundRectPts(lx - 0.13, 3.12, 0.26, 0.07, 0.03), C.woodDark, { depth: 0.45, lip: 0.5 });
    P.layer(roundRectPts(lx - 0.11, 2.48, 0.22, 0.07, 0.03), C.woodDark, { depth: 0.45, lip: 0.5 });
  }
  // sign board
  P.layer(roundRectPts(-0.84, 2.92, 1.68, 0.62, 0.1), C.plaque, { depth: 0.8, rim: 0.4, shadow: 0.75, lip: 0.8 });
  P.draw((g) => { g.strokeStyle = P2.rgba(C.paperGold, 0.9); g.lineWidth = 0.05; g.strokeRect(-0.74, 3.0, 1.48, 0.46); });
  P.text('灯火夜市', 0, 3.2, { size: 0.34, color: C.ink, weight: 700, font: FONT, maxWidth: 1.3 });
  // upper beam + sweeping roof
  P.layer(roundRectPts(-2.4, 3.36, 4.8, 0.2, 0.06), C.woodDark, { depth: 0.88, rim: 0.35, shadow: 0.78, lip: 0.75 });
  P.layer([[-2.66, 3.55], [-2.2, 3.86], [0, 4.04], [2.2, 3.86], [2.66, 3.55], [2.3, 3.46], [0, 3.64], [-2.3, 3.46]], C.roof, { depth: 1.05, rim: 0.45, shadow: 0.9, lip: 0.85 });
  P.marks('scale', { color: P2.shade(C.roofDark, -0.15), alpha: 0.6, size: 0.1, density: 0.95, region: { x0: -2.05, x1: 2.05, y0: 3.56, y1: 3.8 } });
  P.marks('dot', { color: P2.rgba(C.paperGold, 0.6), alpha: 0.55, size: 0.05, density: 0.6, region: { x0: -2.1, x1: 2.1, y0: 3.72, y1: 3.88 } });
  P.draw((g) => {
    g.fillStyle = C.paperGold;
    fillStar(g, -2.3, 3.62, 0.11, 4, 0.36);
    fillStar(g, 2.3, 3.62, 0.11, 4, 0.36);
    fillStar(g, 0, 4.43, 0.2, 4, 0.36);
  });
  P.innerShade(P2.shade(C.ink, -0.05), { alpha: 0.16, blurPx: 9 });
}

function buildLandmark() {
  buildMoon();
  const h = H.popup(gateOutline, paintGate, { x: 0, z: -4.8, scale: 1.0, sway: 0.03, solid: 0.9 });
  H.glowing(h.group);
  H.lamp(0, 2.8, -3.4, 1.05, 11);
  H.lamp(-1.17, 2.6, -4.5, 0.45, 5.5);
  H.lamp(1.17, 2.6, -4.5, 0.45, 5.5);
}

// ---------------------------------------------------------------- dressing
function buildLanternPole(x, z, r, o = {}) {
  const scale = o.scale ?? 1;
  const colA = r() < 0.5 ? C.blossomCyan : C.blossomViolet;
  const colB = colA === C.blossomCyan ? C.blossomViolet : C.pane;
  const pts = P2.fromDrawing((g) => {
    D.rect(g, -0.34, 0, 0.68, 0.26, 0.08);
    D.rect(g, -0.07, 0.22, 0.14, 3.5, 0.04);
    D.rect(g, -0.82, 3.56, 1.64, 0.12, 0.05);
    D.rect(g, -0.72, 3.42, 0.04, 0.18, 0.02);
    D.ell(g, -0.7, 3.24, 0.18, 0.22);
    D.rect(g, 0.68, 3.42, 0.04, 0.18, 0.02);
    D.ell(g, 0.7, 3.24, 0.18, 0.22);
  }, { w: 1.85, h: 3.85, res: 56, name: 'lantern pole' });
  const paint = (P) => {
    P.gradient(C.wood, C.woodDark, 0.45); P.felt(0.6);
    P.layer(roundRectPts(-0.32, 0.04, 0.64, 0.22, 0.07), C.stoneDark, { depth: 0.65, lip: 0.55, shadow: 0.65 });
    P.layer(roundRectPts(-0.06, 0.24, 0.12, 3.44, 0.04), C.wood, { depth: 0.7, lip: 0.65, shadow: 0.65 });
    P.layer(roundRectPts(-0.8, 3.56, 1.6, 0.11, 0.05), C.woodDark, { depth: 0.6, lip: 0.55 });
    for (const [lx, col] of [[-0.7, colA], [0.7, colB]]) {
      const orb = ellipsePts(lx, 3.24, 0.18, 0.22, 22);
      P.layer(orb, col, { depth: 0.65, rim: 0.35, shadow: 0.6, lip: 0.8 });
      P.glow((gc) => { gc.beginPath(); orb.forEach(([px, py], i) => (i ? gc.lineTo(px, py) : gc.moveTo(px, py))); gc.closePath(); gc.fill(); });
      P.layer(roundRectPts(lx - 0.09, 3.44, 0.18, 0.05, 0.02), C.woodDark, { depth: 0.4, lip: 0.45 });
    }
  };
  const h = H.popup(pts, paint, { x, z, scale, sway: 0.1, solid: 0.3 * scale });
  H.glowing(h.group);
  H.lamp(x, 3.2 * scale, z, 0.55, 7.5 * scale);
  return h;
}

function buildStall(x, z, r, o = {}) {
  const scale = o.scale ?? 1;
  const accent = o.accent || [C.roofLight, C.session, C.exec, C.recent][Math.floor(r() * 4)];
  const pts = P2.roughen(P2.fromDrawing((g) => {
    D.rect(g, -1.0, 0, 2.0, 1.05, 0.08);
    D.rect(g, -0.95, 1.0, 0.14, 1.65, 0.04);
    D.rect(g, 0.81, 1.0, 0.14, 1.65, 0.04);
    D.poly(g, [[-1.35, 2.66], [0, 3.22], [1.35, 2.66]]);
    D.rect(g, -1.28, 2.52, 2.56, 0.16, 0.06);
    D.rect(g, -0.16, 2.3, 0.32, 0.5, 0.06);
  }, { w: 2.8, h: 3.35, res: 58, name: 'market stall' }), r, { amp: 0.008, step: 0.06 }).map(([px, py]) => [px, py < 0.03 ? 0 : py]);
  const paint = (P) => {
    P.gradient(P2.shade(C.cream, 0.1), P2.shade(C.woodLight, -0.05), 0.45); P.felt(0.65);
    // posts
    for (const px of [-0.88, 0.88]) {
      P.layer(roundRectPts(px - 0.07, 1.02, 0.14, 1.6, 0.04), C.wood, { depth: 0.8, rim: 0.35, shadow: 0.7, lip: 0.7 });
    }
    // counter with a warm printed cloth
    P.layer(roundRectPts(-0.98, 0.04, 1.96, 1.02, 0.07), P2.mix(C.plaque, accent, 0.14), { depth: 0.9, rim: 0.4, shadow: 0.8, lip: 0.8 });
    P.marks('stripe', { color: P2.rgba(accent, 0.5), alpha: 0.5, size: 0.13, density: 0.85, region: { x0: -0.9, x1: 0.9, y0: 0.08, y1: 0.72 }, angle: Math.PI / 2 });
    P.layer(roundRectPts(-1.04, 0.92, 2.08, 0.16, 0.06), C.wood, { depth: 0.65, lip: 0.6, shadow: 0.6 });
    // glowing serving hatch
    const pane = roundRectPts(-0.58, 1.22, 1.16, 0.72, 0.1);
    P.layer(pane, C.pane, { depth: 0.6, rim: 0.3, shadow: 0.55, lip: 0.75 });
    P.glow((gc) => { gc.beginPath(); pane.forEach(([px, py], i) => (i ? gc.lineTo(px, py) : gc.moveTo(px, py))); gc.closePath(); gc.fill(); });
    P.draw((g) => { g.strokeStyle = P2.rgba(C.woodDark, 0.7); g.lineWidth = 0.045; g.beginPath(); g.moveTo(0, 1.22); g.lineTo(0, 1.94); g.moveTo(-0.58, 1.58); g.lineTo(0.58, 1.58); g.stroke(); });
    // scalloped striped awning roof
    P.layer([[-1.32, 2.64], [0, 3.18], [1.32, 2.64]], P2.mix(accent, C.roof, 0.4), { depth: 1.0, rim: 0.45, shadow: 0.85, lip: 0.85 });
    P.marks('scallop', { color: P2.rgba(C.core, 0.55), alpha: 0.55, size: 0.11, density: 0.95, region: { x0: -0.9, x1: 0.9, y0: 2.66, y1: 2.95 } });
    P.layer(roundRectPts(-1.26, 2.48, 2.52, 0.15, 0.05), C.woodDark, { depth: 0.65, lip: 0.6, shadow: 0.6 });
    // hanging sign lantern
    P.layer(roundRectPts(-0.1, 2.3, 0.2, 0.34, 0.06), C.paperGold, { depth: 0.55, lip: 0.7, shadow: 0.55 });
    P.draw((g) => { g.fillStyle = P2.rgba(C.ink, 0.65); fillStar(g, 0, 2.46, 0.07, 4, 0.36); });
    P.innerShade(P2.shade(C.ink, -0.05), { alpha: 0.16, blurPx: 8 });
  };
  const h = H.popup(pts, paint, { x, z, scale, yaw: (r() - 0.5) * 0.16, sway: 0.08, solid: 0.45 * scale });
  H.glowing(h.group);
  H.lamp(x, 1.7 * scale, z + 0.5, 0.5, 6.5 * scale);
  return h;
}

function buildNightBlossom(x, z, r, o = {}) {
  const scale = o.scale ?? 1;
  const w = 2.7 + r() * 0.8, h = 4.0 + r() * 1.0;
  const pts = P2.roughen(P2.fromDrawing((g) => {
    D.rect(g, -0.2, 0, 0.4, h * 0.55, 0.08);
    D.ell(g, -w * 0.22, h * 0.69, w * 0.28, h * 0.2);
    D.ell(g, w * 0.22, h * 0.7, w * 0.28, h * 0.2);
    D.ell(g, 0, h * 0.87, w * 0.32, h * 0.17);
    D.ell(g, 0, h * 0.64, w * 0.34, h * 0.21);
  }, { w: w + 0.6, h: h * 1.15, res: 56, name: 'night blossom tree' }), r, { amp: 0.01, step: 0.06 }).map(([px, py]) => [px, py < 0.03 ? 0 : py]);
  const leaf = r() < 0.5 ? C.bush : C.pine;
  const paint = (P) => {
    P.gradient(P2.mix(leaf, C.core, 0.08), P2.shade(leaf, -0.2), 0.45); P.felt(0.65);
    P.layer(roundRectPts(-0.18, 0.04, 0.36, h * 0.56, 0.07), C.trunk, { depth: 0.85, rim: 0.3, shadow: 0.75, lip: 0.7 });
    P.marks('hatch', { color: P2.rgba(C.woodDark, 0.5), alpha: 0.45, size: 0.08, density: 0.8, region: { x0: -0.16, x1: 0.16, y0: 0.1, y1: h * 0.48 }, angle: 1.45 });
    P.layer((g) => { g.beginPath(); g.ellipse(-w * 0.2, h * 0.68, w * 0.27, h * 0.19, 0, 0, Math.PI * 2); g.fill(); g.beginPath(); g.ellipse(w * 0.2, h * 0.69, w * 0.27, h * 0.19, 0, 0, Math.PI * 2); g.fill(); g.beginPath(); g.ellipse(0, h * 0.84, w * 0.3, h * 0.16, 0, 0, Math.PI * 2); g.fill(); }, P2.mix(leaf, C.core, 0.16), { depth: 0.9, rim: 0.35, shadow: 0.8, lip: 0.85 });
    P.marks('leaf', { color: P2.shade(leaf, -0.32), alpha: 0.5, size: 0.11, density: 0.7 });
    // hanging blossoms in cool brand tones, a few glowing
    for (let k = 0; k < 9; k += 1) {
      const bx = (r() - 0.5) * w * 0.62, by = h * (0.6 + r() * 0.32);
      const col = [C.blossomViolet, C.blossomBlue, C.blossomCyan, C.pane][Math.floor(r() * 4)];
      P.draw((g) => { g.fillStyle = col; for (let p2 = 0; p2 < 5; p2 += 1) { const a = (p2 / 5) * Math.PI * 2; g.beginPath(); g.ellipse(bx + Math.cos(a) * 0.09, by + Math.sin(a) * 0.09, 0.075, 0.045, a, 0, Math.PI * 2); g.fill(); } g.fillStyle = C.core; g.beginPath(); g.arc(bx, by, 0.04, 0, Math.PI * 2); g.fill(); });
    }
    P.innerShade(P2.shade(leaf, -0.55), { alpha: 0.24, blurPx: 7 });
  };
  return H.popup(pts, paint, { x, z, cross: true, scale, sway: 0.35, res: o.res ?? 1, solid: 0.45 * scale });
}

function buildCrate(x, z, r, o = {}) {
  const scale = o.scale ?? 1;
  const pts = P2.roughen([[0, 0], [1.15, 0], [1.15, 1.0], [0, 1.0]], r, { amp: 0.02, step: 0.08 });
  const paint = (P) => {
    P.gradient(C.woodLight, C.wood, 0.45); P.felt(0.6);
    P.draw((g) => { g.strokeStyle = P2.rgba(C.woodDark, 0.7); g.lineWidth = 0.07; g.strokeRect(0.12, 0.12, 0.91, 0.76); g.beginPath(); g.moveTo(0.14, 0.14); g.lineTo(1.0, 0.86); g.moveTo(1.0, 0.14); g.lineTo(0.14, 0.86); g.stroke(); });
    P.layer(roundRectPts(0.36, 0.62, 0.42, 0.26, 0.04), C.plaque, { depth: 0.45, lip: 0.6, shadow: 0.45 });
    P.draw((g) => { g.fillStyle = C.blossomViolet; fillStar(g, 0.57, 0.75, 0.085, 4, 0.36); });
  };
  return H.popup(pts, paint, { x, z, scale, yaw: (r() - 0.5) * 0.8, sway: 0, solid: 0.4 * scale });
}

// ---------------------------------------------------------------- build
function buildWorld() {
  buildLandmark();
  layout.items.forEach((it) => placeProject(it));
  const avoid = (x, z, m = 0) =>
    layout.items.some((it) => Math.hypot(x - it.x, z - it.z) < 2.0 + m) ||
    Math.hypot(x, z + 4.8) < 4.3 + m ||
    Math.hypot(x, z + 6.9) < 2.8 + m;
  const kinds = [
    { name: 'stall', build: (x, z, r, o) => buildStall(x, z, r, o) },
    { name: 'pole', build: (x, z, r, o) => buildLanternPole(x, z, r, o) },
    { name: 'tree', build: (x, z, r, o) => buildNightBlossom(x, z, r, o) },
    { name: 'bush', build: (x, z, r, o) => buildBush(H, C, x, z, r, { scale: (o.scale ?? 1) * (0.66 + r() * 0.24), col: r() < 0.5 ? C.bush : C.pine, accent: [C.blossomCyan, C.blossomViolet, C.paperGold][Math.floor(r() * 3)] }) },
    { name: 'rock', build: (x, z, r, o) => buildRock(H, C, x, z, r, { scale: (o.scale ?? 1) * (0.55 + r() * 0.25), col: C.stone }) },
    { name: 'tuft', build: (x, z, r, o) => buildTuft(H, C, x, z, r, { scale: (o.scale ?? 1) * (0.7 + r() * 0.26), col: C.tuft, accent: [C.blossomCyan, C.blossomViolet, C.paperGold][Math.floor(r() * 3)] }) },
    { name: 'crate', build: (x, z, r, o) => buildCrate(x, z, r, o) },
  ];
  const rng = P2.rng(255);
  scatterDressing(H, { rng, avoid, kinds, spacing: 3.5, groupMin: 2, groupMax: 4 });
  // deliberate market corners flanking the gate, clear of the three project rows
  buildStall(-10.8, -2.4, rng, { scale: 1.05, accent: C.exec });
  buildStall(10.8, -2.4, rng, { scale: 1.05, accent: C.session });
  buildLanternPole(-5.4, -2.4, rng, { scale: 0.95 });
  buildLanternPole(5.4, -2.4, rng, { scale: 0.95 });
  buildNightBlossom(-14.6, -1.0, rng, { scale: 0.85 });
  buildNightBlossom(14.6, -1.0, rng, { scale: 0.82 });
  // foreground: low blurred silhouettes at the bottom corners
  const fr = P2.rng(355);
  for (const sx of [-1.06, 1.06]) {
    const p = H.groundAt(sx, -1.03);
    if (p) buildBush(H, C, p.x, p.z + 4.2, fr, { scale: 1.5, col: C.bush, accent: C.blossomCyan, res: 0.75 });
  }
  for (const [sx, dz] of [[-0.65, 6.6], [-0.15, 5.9], [0.35, 6.4], [0.76, 6.7]]) {
    const p = H.groundAt(sx, -1.03);
    if (p) buildBush(H, C, p.x + (fr() - 0.5), p.z + dz, fr, { scale: 1.1, col: C.pine, accent: C.paperGold, res: 0.75 });
  }
}

if (flags.TEST) {
  placeProject({ ...layout.items[18], x: -1.3, z: 0.7 });
  buildStall(2.6, 0.9, P2.rng(8), { scale: 0.85 });
  buildLanternPole(0.7, 1.9, P2.rng(9), { scale: 0.8 });
} else {
  buildWorld();
}

// ---------------------------------------------------------------- life: fireflies, drifting petals, slow motes
const life = createLife({ scene: H.scene, camera: H.camera, heroHeight: H.heroHeight, seed: 55, wind: [0.5, 0.3], box: { w: 30, d: 24, h: 7 } });
life.flyers({ count: 26, colors: [C.pane, '#fff0c2', C.blossomCyan], size: 0.11, roam: 2.0, height: [0.4, 1.6], glow: 1, day: 0.25, night: 1 });
life.flyers({ count: 8, colors: [C.blossomViolet, C.blossomBlue], size: 0.17, roam: 1.8, height: [0.6, 1.4], flap: 10, day: 0.3, night: 0.8 });
life.fallers({ count: 16, cut: 'petal', colors: [C.blossomViolet, C.blossomBlue, C.blossomCyan, '#f2e3c6'], size: [0.11, 0.17], fall: [0.22, 0.38], sway: 0.7, tumble: 1.3, land: 9, day: 0.3, night: 1 });
life.motes({ count: 28, colors: [C.paperGold, '#c9d4ff'], size: [0.03, 0.055], speed: [0.12, 0.28], height: [0.4, 2.9], rise: 0.035, glow: 0.8, day: 0.3, night: 1 });
life.reset(H.target);
H.onStep((t, dt) => life.update(dt, H.target));
H.onRestart(() => life.reset(H.target));

H.start();
mountUI();
