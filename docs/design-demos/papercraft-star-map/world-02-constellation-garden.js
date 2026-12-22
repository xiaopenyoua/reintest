// Demo 02 · 星图花园 / The Constellation Garden
// A daylight paper garden on a printed star atlas: 22 projects bloom as paper star-flowers on three garden rows,
// under a great blossom tree whose lanterns and blossoms carry the platform's blue / cyan / violet inks.
import * as P2 from 'papercraft/lib/paperkit-2d.js';
import { createHarness } from 'papercraft/harness.js';
import { createLife } from 'papercraft/lib/paper-life.js';
import {
  ringLayout, paintPlaque, printChartGround, mountUI, paintUITheme, legendHTML, stateColor, isActive,
  roundRectPts, starPts, fillStar, buildRock, buildBush, buildTuft, scatterDressing, foregroundCards, FONT,
} from './core.js';

const D = P2.draw2;

const C = {
  ground: '#e6e3d8',
  wash: ['#eff0e7', '#e2e8e4', '#ece6f0', '#dee6ee', '#e9e8df'],
  chart: '#f2efe4',
  chartFringe: 'rgba(255,250,236,0.8)',
  line: '#6f84a8',
  star: '#4472c0',
  ink: '#2f3a52',
  core: '#fbf7ea',
  cream: '#f4eedc',
  exec: '#0f8fa3', session: '#6d4fc4', recent: '#2f62c9', idle: '#7d8aa3',
  pass: '#3f9275', fail: '#c85a6e',
  plaque: '#f7f0df', plaqueShade: '#dfd3b6',
  leafA: '#7da286', leafB: '#557f6b', leafC: '#a9c3a3', leafDark: '#3d5e54',
  stem: '#5f8a72', wood: '#a87c54', woodDark: '#775638',
  stone: '#a8b2c5', stoneDark: '#67738c', stoneLight: '#d6dbe8',
  roof: '#7a69b0', roofDark: '#594a88', roofLight: '#a897d6',
  pane: '#ffd98c', paneDim: '#c2a06c',
  paperGold: '#d9aa5c',
  blossomBlue: '#6f9be0', blossomViolet: '#9d8be0', blossomCyan: '#62c3d2',
  surround: '#d8d3c5',
  tagPaper: '#f5eedc',
};

const H = createHarness({
  size: [1600, 900],
  ground: C.ground,
  stock: '#f3efe4',
  bounds: { x0: -42, x1: 42, z0: -36, z1: 28 },
  view: { pitch: 46, dist: 56, target: [0, 1.5, 1.45], fov: 26 },
  testView: { dist: 19, target: [0, 2.0, 0] },
  focus: [0, 1.9, 1.45],
  light: { key: '#ffe6cc', keyIntensity: 2.95, keyDir: [-0.78, 0.9, 0.58], fill: '#d8cbe0', fillIntensity: 0.82, sky: '#fff0da', ground: '#b7ad9e', skyIntensity: 0.45, leak: '#8c6c88', softness: 0.26, maxPenumbra: 1.4 },
  lens: { focusBand: 0.3, ramp: 0.3, maxBlur: 13, nearGain: 1.15, exposure: 0.86, tint: [1.02, 0.99, 0.985], contrast: 1.12, saturation: 0.98, greenDesat: 0.1,
    aoTint: '#5a3c48', edgeLineColor: '#b5a79a', haze: '#cfd5cc', hazeStart: 32, hazeEnd: 95, hazeAmount: 0.22, vignette: 0.04, vignetteColor: '#2a2433', shadowTint: '#3c3346', shadowLift: 0.02 },
});
const { flags } = H;
document.body.style.background = C.surround;
if (new URLSearchParams(location.search).has('clean')) document.body.classList.add('clean');
paintUITheme(C);
document.getElementById('legend').innerHTML = legendHTML(C);
document.getElementById('summary').textContent = '2 个活跃 · 22 个项目星体';
const rnd = P2.rng(121);
const layout = ringLayout(H);

// ---------------------------------------------------------------- printed garden star chart
H.printGround((T) => {
  const { g, ppu, X, Z, rnd: r, torn, ribbon, line } = T;
  printChartGround(T, layout, C, {
    cx: 0, cz: 0.9, rx: 18.4, rz: 12.2, plateWash: '#f5f1e4',
    compassAt: [-16.3, 5.9], compassR: 1.45, ringAlpha: 0.42, linkAlpha: 0.28,
    extra: (TT, { cx, cz, rx, rz }) => {
      // a winding pale garden path bending twice across the front
      const px = (z) => -6.5 + Math.sin(z * 0.34 + 0.4) * 3.4 + Math.sin(z * 0.2) * 1.8;
      ribbon((z) => px(z), 2.1, P2.rgba('#fbf5e4', 0.85), -19, 15, 0.3);
      ribbon((z) => px(z) + 0.95, 0.32, P2.rgba(C.leafB, 0.35), -19, 15, 0.25);
      ribbon((z) => px(z) - 0.95, 0.32, P2.rgba(C.leafB, 0.35), -19, 15, 0.25);
      // three torn flower beds tucked between the printed rows
      const beds = [[-12.8, 4.4, 3.2, 1.5], [12.4, 4.1, 3.4, 1.6], [-6.2, 8.2, 2.8, 1.2], [6.9, 8.0, 3.0, 1.2]];
      for (const [bx, bz, bw, bd] of beds) {
        const pts = Array.from({ length: 28 }, (_, i) => {
          const a = (i / 28) * Math.PI * 2;
          return [bx + Math.cos(a) * bw * (1 + 0.08 * Math.sin(a * 3 + bx)), bz + Math.sin(a) * bd * (1 + 0.08 * Math.sin(a * 4 + bz))];
        });
        torn(pts, P2.rgba('#efe6cf', 0.9), P2.rgba('#fffaf0', 0.75));
        for (let k = 0; k < 26; k += 1) {
          const a = r() * Math.PI * 2, rr = Math.sqrt(r()) * 0.82;
          const fx = bx + Math.cos(a) * bw * rr, fz = bz + Math.sin(a) * bd * rr;
          const col = [C.blossomBlue, C.blossomViolet, C.blossomCyan, C.star][Math.floor(r() * 4)];
          g.fillStyle = P2.rgba(col, 0.85);
          g.beginPath(); g.arc(X(fx), Z(fz), (0.07 + r() * 0.06) * ppu, 0, Math.PI * 2); g.fill();
          g.strokeStyle = P2.rgba(C.leafB, 0.55); g.lineWidth = 0.035 * ppu;
          g.beginPath(); g.moveTo(X(fx), Z(fz)); g.lineTo(X(fx + 0.1), Z(fz + 0.12)); g.stroke();
        }
      }
      // scattered printed petals in drifts across the page
      for (let k = 0; k < 150; k += 1) {
        const x = -16 + r() * 32, z = -8 + r() * 20;
        if (r() < 0.45) continue;
        const col = [C.blossomBlue, C.blossomViolet, C.blossomCyan, '#e9c9d8', C.star][Math.floor(r() * 5)];
        g.save();
        g.translate(X(x), Z(z)); g.rotate(r() * 6.28);
        g.fillStyle = P2.rgba(col, 0.55 + r() * 0.3);
        g.beginPath(); g.ellipse(0, 0, 0.12 * ppu, 0.06 * ppu, 0, 0, Math.PI * 2); g.fill();
        g.restore();
      }
      // small printed sprigs at page corners
      for (let k = 0; k < 40; k += 1) {
        const x = -19 + r() * 38, z = -11 + r() * 23;
        const a = -0.5 + r() * 1.0;
        line([[x, z], [x + Math.cos(a) * 0.4, z - Math.sin(a) * 0.4]], 0.05, P2.rgba(C.leafB, 0.4));
      }
    },
  });
}, { ppu: 24, seed: 22 });

// ---------------------------------------------------------------- project pieces: star flowers
const flowerOutline = P2.roughen(P2.fromDrawing((g) => {
  D.rect(g, -1.5, 0, 3.0, 1.28, 0.2);
  D.rect(g, -0.1, 1.15, 0.2, 1.35, 0.08);
  D.ell(g, -0.44, 1.5, 0.62, 0.25, -0.55);
  D.ell(g, 0.46, 1.82, 0.6, 0.24, 0.5);
  for (let k = 0; k < 6; k += 1) {
    const a = (k / 6) * Math.PI * 2 + 0.3;
    D.ell(g, Math.cos(a) * 0.58, 3.0 + Math.sin(a) * 0.58, 0.5, 0.4, a);
  }
  D.ell(g, 0, 3.0, 0.5, 0.5);
}, { w: 3.35, h: 4.25, res: 64, name: 'star flower' }), P2.rng(37), { amp: 0.009, step: 0.06 })
  .map(([x, y]) => [x, y < 0.03 ? 0 : y]);

function drawFlowerPetals(g, cx, cy, R, rx, ry, n, rot) {
  g.beginPath();
  for (let k = 0; k < n; k += 1) {
    const a = (k / n) * Math.PI * 2 + rot;
    g.moveTo(cx + Math.cos(a) * (R + rx), cy + Math.sin(a) * (R + rx));
    g.ellipse(cx + Math.cos(a) * R, cy + Math.sin(a) * R, rx, ry, a, 0, Math.PI * 2);
  }
  g.fill();
}

function paintStarFlower(P, p) {
  const accent = stateColor(p, C);
  const active = isActive(p);
  P.gradient(P2.shade(C.plaque, 0.12), P2.shade(C.plaque, -0.07), 0.45);
  P.felt(0.7);
  // stem + two leaves
  P.layer(roundRectPts(-0.1, 1.2, 0.2, 1.35, 0.08), C.stem, { depth: 0.8, rim: 0.35, shadow: 0.7, lip: 0.65 });
  P.layer((g) => { g.beginPath(); g.ellipse(-0.42, 1.52, 0.62, 0.25, -0.55, 0, Math.PI * 2); g.fill(); }, P2.mix(C.leafA, C.leafC, 0.35), { depth: 0.85, rim: 0.35, shadow: 0.8, lip: 0.75 });
  P.layer((g) => { g.beginPath(); g.ellipse(0.44, 1.84, 0.6, 0.24, 0.5, 0, Math.PI * 2); g.fill(); }, C.leafB, { depth: 0.85, rim: 0.35, shadow: 0.8, lip: 0.75 });
  P.draw((g) => {
    g.strokeStyle = P2.rgba(C.leafDark, 0.55); g.lineWidth = 0.045;
    for (const [lx, ly, rot] of [[-0.42, 1.52, -0.55], [0.44, 1.84, 0.5]]) {
      const dx = Math.cos(rot) * 0.42, dy = Math.sin(rot) * 0.42;
      g.beginPath(); g.moveTo(lx - dx, ly - dy); g.lineTo(lx + dx, ly + dy); g.stroke();
    }
  });
  // layered petals: darker behind, lighter front, gold heart
  P.layer((g) => drawFlowerPetals(g, 0, 3.0, 0.56, 0.5, 0.4, 6, 0.3), P2.shade(accent, -0.16), { depth: 1.0, rim: 0.4, shadow: 0.85, lip: 0.8 });
  P.layer((g) => drawFlowerPetals(g, 0, 3.0, 0.5, 0.42, 0.32, 6, 0.82), P2.mix(accent, C.core, 0.32), { depth: 0.9, rim: 0.35, shadow: 0.8, lip: 0.8 });
  P.layer((g) => { for (let k = 0; k < 6; k += 1) { const a = (k / 6) * Math.PI * 2 + 0.82; g.beginPath(); g.ellipse(Math.cos(a) * 0.24, 3.0 + Math.sin(a) * 0.24, 0.12, 0.07, a, 0, Math.PI * 2); g.fill(); } }, P2.mix(accent, C.core, 0.55), { depth: 0.55, lip: 0.7, shadow: 0.5 });
  P.layer(circlePts(0, 3.0, 0.28, 24), C.paperGold, { depth: 0.8, rim: 0.35, shadow: 0.75, lip: 0.8 });
  P.marks('dot', { color: P2.shade(C.paperGold, -0.35), alpha: 0.7, size: 0.055, density: 1.6, region: { x0: -0.2, x1: 0.2, y0: 2.8, y1: 3.2 } });
  if (active) {
    P.glow((gc) => { fillStar(gc, 0, 3.0, 0.2, 4, 0.38); });
    P.draw((g) => { g.fillStyle = P2.rgba(C.core, 0.55); fillStar(g, 0, 3.0, 0.13, 4, 0.36); });
  } else {
    P.draw((g) => { g.fillStyle = P2.rgba(C.core, 0.6); fillStar(g, 0, 3.0, 0.1, 4, 0.36); });
  }
  paintPlaque(P, p, C, { x0: -1.4, y0: 0.05, x1: 1.4, y1: 1.23 });
  P.innerShade(P2.shade(C.ink, -0.08), { alpha: 0.14, blurPx: 8, dx: 0.012, dy: -0.018 });
}

function circlePts(cx, cy, r, n = 48) {
  return Array.from({ length: n }, (_, i) => { const a = (i / n) * Math.PI * 2; return [cx + Math.cos(a) * r, cy + Math.sin(a) * r]; });
}

function placeProject(it, override = {}) {
  const h = H.popup(flowerOutline, (P) => paintStarFlower(P, it.p), {
    x: it.x, z: it.z, scale: it.scale * 0.84 * (override.scaleMul ?? 1), sway: 0.32, solid: 0.45 * it.scale, res: 1, ...override,
  });
  if (isActive(it.p)) H.glowing(h.group);
  return h;
}

// ---------------------------------------------------------------- landmark: the great blossom tree
const treeOutline = P2.roughen(P2.fromDrawing((g) => {
  // fat tapered trunk on a small mound
  D.poly(g, [[-0.95, 0], [0.95, 0], [0.6, 2.7], [0.35, 4.1], [-0.35, 4.1], [-0.6, 2.7]]);
  // two chunky side boughs
  D.ell(g, -1.5, 3.6, 1.3, 0.5, 0.45);
  D.ell(g, 1.45, 3.9, 1.3, 0.5, -0.45);
  // canopy: chunky overlapping lobes
  D.ell(g, -2.3, 5.2, 1.7, 1.55);
  D.ell(g, 2.2, 5.3, 1.75, 1.55);
  D.ell(g, -1.1, 6.55, 1.9, 1.75);
  D.ell(g, 1.2, 6.6, 1.85, 1.7);
  D.ell(g, 0, 7.55, 1.8, 1.5);
  D.ell(g, 0, 5.5, 2.0, 1.35);
  D.rect(g, -2.1, 0, 4.2, 0.5, 0.16);
}, { w: 8.0, h: 9.1, res: 60, name: 'blossom tree' }), P2.rng(43), { amp: 0.008, step: 0.07 })
  .map(([x, y]) => [x, y < 0.03 ? 0 : y]);

function paintBlossomTree(P) {
  const r = P2.rng(91);
  P.gradient('#6d8ea8', '#4c7086', 0.45);
  P.felt(0.5);
  // trunk + boughs
  P.layer([[ -0.92, 0.05], [0.92, 0.05], [0.62, 2.6], [0.36, 4.1], [-0.36, 4.1], [-0.62, 2.6]], C.wood, { depth: 1.2, rim: 0.4, shadow: 0.9, lip: 0.8 });
  P.marks('hatch', { color: P2.rgba(C.woodDark, 0.55), alpha: 0.5, size: 0.14, density: 0.8, region: { x0: -0.55, x1: 0.55, y0: 0.1, y1: 3.9 }, angle: 1.45 });
  P.layer((g) => { g.beginPath(); g.ellipse(-1.45, 3.65, 1.25, 0.48, 0.45, 0, Math.PI * 2); g.fill(); }, C.woodDark, { depth: 1.0, rim: 0.35, shadow: 0.8, lip: 0.7 });
  P.layer((g) => { g.beginPath(); g.ellipse(1.4, 3.95, 1.25, 0.48, -0.45, 0, Math.PI * 2); g.fill(); }, C.woodDark, { depth: 1.0, rim: 0.35, shadow: 0.8, lip: 0.7 });
  // canopy silhouette layers (blue-green base, lighter front lobes)
  const lobe = (g, lx, ly, rx, ry) => { g.beginPath(); g.ellipse(lx, ly, rx, ry, 0, 0, Math.PI * 2); g.fill(); };
  P.layer((g) => { lobe(g, -2.28, 5.25, 1.58, 1.45); lobe(g, 2.18, 5.35, 1.62, 1.45); lobe(g, -1.05, 6.55, 1.76, 1.62); lobe(g, 1.15, 6.6, 1.72, 1.58); lobe(g, 0, 7.5, 1.68, 1.4); lobe(g, 0, 5.55, 1.85, 1.24); }, '#7f9f93', { depth: 1.3, rim: 0.45, shadow: 1.0, lip: 0.85 });
  P.layer((g) => { lobe(g, -1.3, 6.2, 1.0, 0.9); lobe(g, 0.95, 6.2, 0.95, 0.85); lobe(g, 0, 7.0, 0.95, 0.78); }, '#a6c0aa', { depth: 1.0, rim: 0.35, shadow: 0.85, lip: 0.85 });
  // big blossoms in the platform colours + cream stars
  const bloomDefs = [
    [-2.5, 5.5, 0.56, C.blossomBlue], [2.45, 5.7, 0.58, C.blossomViolet], [-1.25, 7.15, 0.55, C.blossomCyan],
    [1.35, 7.2, 0.55, C.blossomBlue], [0.05, 8.0, 0.5, C.blossomViolet], [0.05, 5.95, 0.6, C.blossomCyan],
    [-0.55, 6.6, 0.38, C.core], [1.7, 6.45, 0.4, C.core], [-2.75, 4.75, 0.36, C.core], [2.7, 5.0, 0.36, C.core],
    [-1.9, 6.35, 0.34, C.blossomViolet], [0.9, 5.75, 0.34, C.core],
    [-0.25, 4.95, 0.4, C.blossomBlue], [2.0, 4.55, 0.32, C.blossomCyan], [-2.15, 4.55, 0.32, C.blossomViolet],
  ];
  bloomDefs.forEach(([bx, by, br, col], i) => {
    P.layer((g) => {
      g.beginPath();
      for (let k = 0; k < 5; k += 1) { const a = (k / 5) * Math.PI * 2 + i; g.moveTo(bx + Math.cos(a) * br * 1.4, by + Math.sin(a) * br * 1.4); g.ellipse(bx + Math.cos(a) * br * 0.62, by + Math.sin(a) * br * 0.62, br * 0.62, br * 0.46, a, 0, Math.PI * 2); }
      g.fill();
    }, col, { depth: 0.95, rim: 0.3, shadow: 0.85, lip: 0.8 });
    P.layer(circlePts(bx, by, br * 0.3, 18), C.paperGold, { depth: 0.5, lip: 0.8, shadow: 0.5 });
  });
  // printed small blossom dots & leaf dashes
  for (let i = 0; i < 46; i += 1) {
    const bx = (r() - 0.5) * 4.7, by = 5.0 + r() * 2.8;
    const col = [C.blossomBlue, C.blossomViolet, C.blossomCyan, C.core, '#ffffff'][Math.floor(r() * 5)];
    P.draw((g) => { g.fillStyle = P2.rgba(col, 0.85); g.beginPath(); g.arc(bx, by, 0.07 + r() * 0.05, 0, Math.PI * 2); g.fill(); });
  }
  // hanging lanterns: warm paper lamps among the branches
  const lamps = [[-1.9, 4.35], [-0.85, 4.55], [0.8, 4.4], [1.95, 4.62]];
  for (const [lx, ly] of lamps) {
    P.draw((g) => { g.strokeStyle = P2.rgba(C.ink, 0.7); g.lineWidth = 0.035; g.beginPath(); g.moveTo(lx, ly + 0.45); g.lineTo(lx, ly + 0.75); g.stroke(); });
    P.layer(roundRectPts(lx - 0.16, ly - 0.2, 0.32, 0.5, 0.12), C.pane, { depth: 0.65, rim: 0.35, shadow: 0.65, lip: 0.7 });
    P.glow((gc) => { gc.beginPath(); gc.rect(lx - 0.16, ly - 0.2, 0.32, 0.5); gc.fill(); });
    P.layer(roundRectPts(lx - 0.2, ly + 0.28, 0.4, 0.1, 0.04), C.roofDark, { depth: 0.45, lip: 0.5, shadow: 0.45 });
  }
  // sign at the foot of the tree
  P.layer(roundRectPts(-1.25, 0.65, 2.5, 0.8, 0.12), C.plaque, { depth: 0.85, rim: 0.4, shadow: 0.85, lip: 0.75 });
  P.text('REINTEST · 星图花园', 0, 1.05, { size: 0.33, color: C.ink, weight: 700, font: FONT, maxWidth: 2.25 });
  P.draw((g) => { g.fillStyle = P2.rgba(C.paperGold, 0.85); fillStar(g, 0, 0.82, 0.1, 4, 0.36); });
  P.innerShade(P2.shade(C.ink, -0.1), { alpha: 0.2, blurPx: 10 });
}

function buildLandmark() {
  const h = H.popup(treeOutline, paintBlossomTree, { x: 0, z: -4.6, scale: 0.92, cross: true, sway: 0.18, solid: 1.2 });
  H.glowing(h.group);
  // two warm pools under the tree
  H.lamp(-1.8, 3.8, -3.6, 0.6, 9);
  H.lamp(1.7, 3.8, -3.6, 0.6, 9);
  // a small paper sundial sidewalk in front of the tree
  const dialPts = P2.fromDrawing((g) => {
    D.rect(g, -1.5, 0, 3.0, 0.5, 0.12);
    D.rect(g, -0.45, 0.4, 0.9, 1.0, 0.12);
    D.ell(g, 0, 1.5, 1.05, 0.42);
  }, { w: 3.2, h: 2.05, res: 56, name: 'sundial' });
  const dialPaint = (P) => {
    P.gradient(P2.shade(C.stoneLight, 0.04), C.stone, 0.45); P.felt(0.6);
    P.layer(roundRectPts(-1.4, 0.06, 2.8, 0.34, 0.08), P2.shade(C.stoneDark, 0.05), { depth: 0.6, lip: 0.55, shadow: 0.6 });
    P.layer(roundRectPts(-0.34, 0.42, 0.68, 0.82, 0.08), P2.shade(C.stoneLight, -0.05), { depth: 0.7, lip: 0.65, shadow: 0.7 });
    P.layer(circlePts(0, 1.5, 0.96, 36).map(([x, y]) => [x, y * 0.42 + 0.92]), C.plaque, { depth: 0.7, rim: 0.35, lip: 0.75, shadow: 0.75 });
    P.draw((g) => {
      g.strokeStyle = P2.rgba(C.line, 0.8); g.lineWidth = 0.05;
      for (let i = 0; i < 12; i += 1) { const a = (i / 12) * Math.PI * 2; g.beginPath(); g.moveTo(Math.cos(a) * 0.18, 1.55 + Math.sin(a) * 0.08); g.lineTo(Math.cos(a) * 0.62, 1.55 + Math.sin(a) * 0.26); g.stroke(); }
      g.fillStyle = P2.rgba(C.paperGold, 0.95); fillStar(g, 0, 1.55, 0.14, 4, 0.36);
    });
  };
  H.popup(dialPts, dialPaint, { x: 0, z: 0.4, scale: 0.95, yaw: 0, sway: 0, solid: 0.6 });
}

// ---------------------------------------------------------------- garden dressing
function buildBlossomTree(x, z, r, o = {}) {
  const scale = o.scale ?? 1;
  const w = 3.0 + r() * 0.8, h = 4.0 + r() * 1.3;
  const col = [C.blossomBlue, C.blossomViolet, C.blossomCyan][Math.floor(r() * 3)];
  const leaf = r() < 0.5 ? C.leafA : C.leafC;
  const pts = P2.roughen(P2.fromDrawing((g) => {
    D.poly(g, [[-0.22, 0], [0.22, 0], [0.14, h * 0.52], [-0.14, h * 0.52]]);
    D.ell(g, -w * 0.2, h * 0.66, w * 0.3, h * 0.2);
    D.ell(g, w * 0.22, h * 0.68, w * 0.3, h * 0.2);
    D.ell(g, 0, h * 0.8, w * 0.32, h * 0.19);
    D.ell(g, 0, h * 0.62, w * 0.34, h * 0.2);
  }, { w: w + 0.2, h: h + 0.1, res: 56, name: 'blossom tree' }), r, { amp: 0.01, step: 0.06 }).map(([px, py]) => [px, py < 0.03 ? 0 : py]);
  const paint = (P) => {
    P.gradient(P2.mix(leaf, '#ffffff', 0.08), P2.shade(leaf, -0.16), 0.45); P.felt(0.65);
    P.layer(roundRectPts(-0.2, 0.04, 0.4, h * 0.55, 0.08), C.wood, { depth: 0.85, rim: 0.35, shadow: 0.75, lip: 0.7 });
    P.marks('hatch', { color: P2.rgba(C.woodDark, 0.5), alpha: 0.45, size: 0.09, density: 0.8, region: { x0: -0.18, x1: 0.18, y0: 0.1, y1: h * 0.48 }, angle: 1.45 });
    P.layer((g) => { g.beginPath(); g.ellipse(-w * 0.2, h * 0.66, w * 0.28, h * 0.18, 0, 0, Math.PI * 2); g.fill(); g.beginPath(); g.ellipse(w * 0.22, h * 0.68, w * 0.28, h * 0.18, 0, 0, Math.PI * 2); g.fill(); g.beginPath(); g.ellipse(0, h * 0.8, w * 0.3, h * 0.17, 0, 0, Math.PI * 2); g.fill(); }, P2.mix(leaf, '#ffffff', 0.18), { depth: 0.9, rim: 0.35, shadow: 0.8, lip: 0.85 });
    for (let i = 0; i < 8; i += 1) {
      const bx = (r() - 0.5) * w * 0.62, by = h * (0.58 + r() * 0.36), br = 0.18 + r() * 0.12;
      P.layer((g) => { g.beginPath(); for (let k = 0; k < 5; k += 1) { const a = (k / 5) * Math.PI * 2 + i; g.moveTo(bx + Math.cos(a) * br * 1.4, by + Math.sin(a) * br * 1.4); g.ellipse(bx + Math.cos(a) * br * 0.62, by + Math.sin(a) * br * 0.62, br * 0.62, br * 0.46, a, 0, Math.PI * 2); } g.fill(); }, i % 3 === 0 ? col : P2.mix(col, C.core, 0.3), { depth: 0.7, rim: 0.3, lip: 0.8, shadow: 0.7 });
      P.layer(circlePts(bx, by, br * 0.28, 12), C.paperGold, { depth: 0.4, lip: 0.7, shadow: 0.4 });
    }
    P.innerShade(P2.shade(leaf, -0.5), { alpha: 0.22, blurPx: 7 });
  };
  return H.popup(pts, paint, { x, z, cross: true, scale, sway: 0.35, res: o.res ?? 1, solid: 0.5 * scale });
}

function buildGardenLantern(x, z, r, o = {}) {
  const scale = o.scale ?? 1;
  const pts = P2.fromDrawing((g) => {
    D.rect(g, -0.36, 0, 0.72, 0.34, 0.08);
    D.rect(g, -0.16, 0.28, 0.32, 1.5, 0.06);
    D.rect(g, -0.56, 1.72, 1.12, 0.14, 0.06);
    D.rect(g, -0.4, 1.84, 0.8, 0.74, 0.1);
    D.poly(g, [[-0.64, 2.54], [0.64, 2.54], [0, 3.08]]);
  }, { w: 1.45, h: 3.1, res: 56, name: 'garden lantern' });
  const paint = (P) => {
    P.gradient(P2.shade(C.stoneLight, 0.04), C.stone, 0.42); P.felt(0.6);
    P.layer(roundRectPts(-0.33, 0.05, 0.66, 0.28, 0.07), C.stoneDark, { depth: 0.7, lip: 0.55, shadow: 0.7 });
    P.layer(roundRectPts(-0.14, 0.32, 0.28, 1.38, 0.06), C.stoneLight, { depth: 0.7, lip: 0.7, shadow: 0.7 });
    P.layer(roundRectPts(-0.52, 1.75, 1.04, 0.12, 0.05), C.roof, { depth: 0.6, lip: 0.65, shadow: 0.6 });
    const pane = roundRectPts(-0.34, 1.9, 0.68, 0.6, 0.1);
    P.layer(pane, C.pane, { depth: 0.7, rim: 0.35, shadow: 0.65, lip: 0.7 });
    P.glow((gc) => { gc.beginPath(); pane.forEach(([px, py], i) => (i ? gc.lineTo(px, py) : gc.moveTo(px, py))); gc.closePath(); gc.fill(); });
    P.draw((g) => { g.strokeStyle = P2.rgba(C.roofDark, 0.85); g.lineWidth = 0.055; g.beginPath(); g.moveTo(0, 1.9); g.lineTo(0, 2.5); g.moveTo(-0.34, 2.2); g.lineTo(0.34, 2.2); g.stroke(); });
    P.layer([[-0.6, 2.52], [0.6, 2.52], [0, 3.04]], C.roof, { depth: 0.75, rim: 0.4, lip: 0.75, shadow: 0.75 });
    P.layer(starPts(0, 2.92, 0.1, 4, 0.36), C.paperGold, { depth: 0.4, lip: 0.7 });
  };
  const h = H.popup(pts, paint, { x, z, scale, sway: 0.1, res: o.res ?? 1, solid: 0.35 * scale });
  H.glowing(h.group);
  H.lamp(x, 2.2 * scale, z, 0.5, 7 * scale);
  return h;
}

function buildFence(x, z, r, o = {}) {
  const scale = o.scale ?? 1;
  const w = 3.8, h = 1.4;
  const pts = P2.roughen(P2.fromDrawing((g) => {
    D.rect(g, -w / 2, 0.3, w, 0.2, 0.05);
    D.rect(g, -w / 2, 0.72, w, 0.2, 0.05);
    for (let i = 0; i <= 4; i += 1) D.rect(g, -w / 2 + i * (w - 0.24) / 4, 0, 0.24, h, 0.06);
  }, { w: w + 0.2, h: h + 0.1, res: 54, name: 'fence' }), r, { amp: 0.008 }).map(([px, py]) => [px, py < 0.03 ? 0 : py]);
  const paint = (P) => {
    P.gradient(P2.shade(C.plaque, 0.06), P2.shade(C.stone, 0.0), 0.4); P.felt(0.6);
    P.marks('hatch', { color: P2.rgba(C.woodDark, 0.4), alpha: 0.4, size: 0.06, density: 0.7, angle: 1.5 });
    P.draw((g) => { g.fillStyle = P2.rgba(C.leafA, 0.5); for (let k = 0; k < 7; k += 1) fillStar(g, -w / 2 + 0.3 + k * 0.52, 0.98 + (k % 2) * 0.14, 0.1, 5, 0.45); });
  };
  return H.popup(pts, paint, { x, z, scale, yaw: (r() - 0.5) * 0.35, sway: 0, res: o.res ?? 1, solid: 0.4 * scale });
}

// ---------------------------------------------------------------- build
function buildWorld() {
  buildLandmark();
  layout.items.forEach((it) => placeProject(it));
  const avoid = (x, z, m = 0) =>
    layout.items.some((it) => Math.hypot(x - it.x, z - it.z) < 2.0 + m) ||
    Math.hypot(x, z + 4.6) < 4.2 + m ||
    Math.hypot(x, z - 0.4) < 2.1 + m;
  const kinds = [
    { name: 'btree', build: (x, z, r, o) => buildBlossomTree(x, z, r, o) },
    { name: 'btree2', build: (x, z, r, o) => buildBlossomTree(x, z, r, { ...o, scale: (o.scale ?? 1) * 0.72 }) },
    { name: 'bush', build: (x, z, r, o) => buildBush(H, C, x, z, r, { scale: (o.scale ?? 1) * (0.68 + r() * 0.28), col: r() < 0.5 ? C.leafA : C.leafB, accent: [C.blossomBlue, C.blossomViolet, C.paperGold][Math.floor(r() * 3)] }) },
    { name: 'rock', build: (x, z, r, o) => buildRock(H, C, x, z, r, { scale: (o.scale ?? 1) * (0.65 + r() * 0.3), col: C.stone }) },
    { name: 'tuft', build: (x, z, r, o) => buildTuft(H, C, x, z, r, { scale: (o.scale ?? 1) * (0.75 + r() * 0.3), col: r() < 0.5 ? C.leafA : C.leafC, accent: [C.blossomBlue, C.blossomViolet, C.blossomCyan][Math.floor(r() * 3)] }) },
    { name: 'lantern', build: (x, z, r, o) => buildGardenLantern(x, z, r, o) },
    { name: 'fence', build: (x, z, r, o) => buildFence(x, z, r, o) },
  ];
  const rng = P2.rng(230);
  scatterDressing(H, { rng, avoid, kinds, spacing: 3.45, groupMin: 2, groupMax: 4 });
  // deliberate scenes
  buildFence(-11.6, 7.8, rng, { scale: 0.95 });
  buildGardenLantern(-12.2, 6.2, rng, { scale: 0.9 });
  buildGardenLantern(12.4, 6.1, rng, { scale: 0.9 });
  buildBlossomTree(13.6, 6.6, rng, { scale: 0.85 });
  buildBlossomTree(-14.2, 5.2, rng, { scale: 0.78 });
  foregroundCards(H, [
    { name: 'fbtree', build: (x, z, r, o) => buildBlossomTree(x, z, r, { ...o, scale: (o.scale ?? 1) * 0.85 }) },
    { name: 'fbush', build: (x, z, r, o) => buildBush(H, C, x, z, r, { scale: (o.scale ?? 1) * 0.9, col: C.leafB, accent: C.blossomViolet }) },
    { name: 'ftuft', build: (x, z, r, o) => buildTuft(H, C, x, z, r, { scale: (o.scale ?? 1) * 0.9, col: C.leafA, accent: C.blossomBlue }) },
  ], P2.rng(330));
}

if (flags.TEST) {
  placeProject({ ...layout.items[18], x: -1.3, z: 0.7 });
  buildBlossomTree(2.4, 0.6, P2.rng(8), { scale: 0.8 });
  buildGardenLantern(0.6, 1.8, P2.rng(9), { scale: 0.8 });
} else {
  buildWorld();
}

// ---------------------------------------------------------------- life: butterflies, drifting petals, birds
const life = createLife({ scene: H.scene, camera: H.camera, heroHeight: H.heroHeight, seed: 42, wind: [0.8, 0.4], box: { w: 30, d: 24, h: 7 } });
life.fallers({ count: 26, cut: 'petal', colors: [C.blossomBlue, C.blossomViolet, C.blossomCyan, '#f4e9ef', C.core], size: [0.13, 0.2], fall: [0.4, 0.75], sway: 0.8, tumble: 1.6, land: 9, day: 1, night: 0.2 });
life.flyers({ count: 12, colors: [C.blossomBlue, C.blossomViolet, C.paperGold, C.core], size: 0.2, roam: 1.9, height: [0.5, 1.35], flap: 10, day: 1, night: 0.15 });
life.flyers({ count: 10, colors: [C.pane, '#fff3c4'], size: 0.085, roam: 1.7, height: [0.4, 1.4], glow: 1, day: 0.2, night: 1 });
life.flock({ size: 5, every: 34, cross: 14, height: 3.4, span: 46, wing: 0.3, colors: ['#f7f4ea', '#dde6f2'], day: 1, night: 0.2 });
life.motes({ count: 24, colors: ['#fff7d6', C.blossomCyan], size: [0.03, 0.055], speed: [0.12, 0.28], height: [0.4, 2.8], rise: 0.03, glow: 0.4, day: 1, night: 0.7 });
life.reset(H.target);
H.onStep((t, dt) => life.update(dt, H.target));
H.onRestart(() => life.reset(H.target));

H.start();
mountUI();
