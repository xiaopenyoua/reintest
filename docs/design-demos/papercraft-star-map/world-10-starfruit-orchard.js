// Demo 10 · 星光果园 / The Starfruit Orchard
// A cream-and-sage paper orchard: 22 projects grow as little fruit trees bearing glowing star-shaped fruit in the
// status colours; a blue windmill and a star-window barn anchor the back, with fences, baskets, a scarecrow and petals.
import * as P2 from 'papercraft/lib/paperkit-2d.js';
import { createHarness } from 'papercraft/harness.js';
import { createLife } from 'papercraft/lib/paper-life.js';
import {
  ringLayout, paintPlaque, printChartGround, mountUI, paintUITheme, legendHTML, stateColor, isActive,
  roundRectPts, ellipsePts, starPts, fillStar, buildRock, buildBush, buildTuft, scatterDressing, FONT,
} from './core.js';

const D = P2.draw2;

const C = {
  ground: '#e4e3da',
  wash: ['#ecebe2', '#dfe3e2', '#e7e3e0', '#dce3e6', '#eae8de'],
  chart: '#f4f1e7',
  chartFringe: 'rgba(255,253,245,0.88)',
  line: '#6e809c',
  star: '#3f6ec0',
  ink: '#2e3a52',
  core: '#fcf9ef',
  cream: '#f3ecd9',
  exec: '#0f8fa3', session: '#6d4fc4', recent: '#2f62c9', idle: '#7e8dac',
  pass: '#3f9275', fail: '#c85a6e',
  plaque: '#f8f3e5', plaqueShade: '#ded5c1',
  wood: '#a8835c', woodDark: '#705436', woodLight: '#d8bb90',
  stone: '#a8afbd', stoneDark: '#606a7e', stoneLight: '#d8dce5',
  leaf: '#5d8a7c', leafDark: '#3c655c', leafLight: '#98b9ab', leafBlue: '#5f8497',
  barn: '#f1e7d1', barnShade: '#dccfb4', roof: '#5b6fa3', roofDark: '#3f517f', roofLight: '#8b9dc7',
  fruitCyan: '#2aa3b6', fruitViolet: '#7a5fd6', fruitBlue: '#4478d6', fruitCream: '#f2e3b8',
  pane: '#ffdc96', paneDim: '#bda678',
  paperGold: '#d9ab5e',
  surround: '#d4d2c8',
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
  light: { key: '#ffe0b8', keyIntensity: 2.95, keyDir: [-0.8, 0.95, 0.55], fill: '#dfe4e6', fillIntensity: 0.82, sky: '#fff0da', ground: '#a8ada8', skyIntensity: 0.42, leak: '#a0703e', softness: 0.26, maxPenumbra: 1.4 },
  lens: { focusBand: 0.3, ramp: 0.3, maxBlur: 13, nearGain: 1.15, exposure: 0.85, tint: [1.01, 0.995, 0.985], contrast: 1.13, saturation: 0.99, greenDesat: 0.12,
    aoTint: '#3a4238', edgeLineColor: '#b0b4ae', haze: '#d5d6cd', hazeStart: 34, hazeEnd: 95, hazeAmount: 0.23, vignette: 0.035, vignetteColor: '#242a26', shadowTint: '#333c36', shadowLift: 0.025 },
});
const { flags } = H;
document.body.style.background = C.surround;
if (new URLSearchParams(location.search).has('clean')) document.body.classList.add('clean');
paintUITheme(C);
document.getElementById('legend').innerHTML = legendHTML(C);
document.getElementById('summary').textContent = '2 个活跃 · 22 个项目星体';
const layout = ringLayout(H);

// ---------------------------------------------------------------- printed orchard atlas
H.printGround((T) => {
  const { g, ppu, X, Z, rnd: r, torn, ribbon, line } = T;
  printChartGround(T, layout, C, {
    cx: 0, cz: 0.9, rx: 18.4, rz: 12.2, plateWash: '#faf8ef',
    compassAt: [-16.3, 5.9], compassR: 1.45, ringAlpha: 0.34, linkAlpha: 0.22,
    extra: (TT, { cx, cz, rx, rz }) => {
      // winding cream footpath through the orchard
      const lx = (z) => Math.sin(z * 0.25 + 0.6) * 3.2 + (z + 18) * 0.1;
      ribbon((z) => lx(z), 1.9, P2.rgba('#fdfaf0', 0.85), -19, 15, 0.25);
      ribbon((z) => lx(z) + 0.94, 0.15, P2.rgba(C.wood, 0.45), -19, 15, 0.18);
      ribbon((z) => lx(z) - 0.94, 0.15, P2.rgba(C.wood, 0.45), -19, 15, 0.18);
      // printed orchard planting rows (dotted lines with tiny leaf sprigs)
      g.save();
      g.setLineDash([0.1 * ppu, 0.34 * ppu]);
      for (let k = -3; k <= 3; k += 1) {
        g.strokeStyle = P2.rgba(C.leaf, 0.3); g.lineWidth = 0.07 * ppu;
        g.beginPath(); g.ellipse(X(cx), Z(cz + k * 2.6), 12.6 * ppu - Math.abs(k) * 0.7 * ppu, 5.4 * ppu, 0, 0.1, Math.PI - 0.1); g.stroke();
      }
      g.restore();
      for (let k = 0; k < 46; k += 1) {
        const a = r() * Math.PI * 2, rr = Math.sqrt(r()) * 0.92;
        const x = cx + Math.cos(a) * rx * rr, z = cz + Math.sin(a) * rz * rr;
        g.fillStyle = P2.rgba([C.leafLight, C.leaf, C.fruitCream, C.fruitBlue][Math.floor(r() * 4)], 0.42);
        if (r() < 0.5) { g.beginPath(); g.ellipse(X(x), Z(z), 0.15 * ppu, 0.075 * ppu, r() * 3, 0, Math.PI * 2); g.fill(); }
        else { fillStar(g, X(x), Z(z), (0.1 + r() * 0.08) * ppu, 5, 0.5); }
      }
      // tiny printed leaves & fallen fruit around the terrace edge
      for (let k = 0; k < 30; k += 1) {
        const a = r() * Math.PI * 2;
        const x = cx + Math.cos(a) * rx * (1.02 + r() * 0.08), z = cz + Math.sin(a) * rz * (1.02 + r() * 0.08);
        g.fillStyle = P2.rgba(C.leaf, 0.3 + r() * 0.2);
        g.beginPath(); g.ellipse(X(x), Z(z), 0.22 * ppu, 0.1 * ppu, r() * 3, 0, Math.PI * 2); g.fill();
      }
      // cartouche at back right
      torn(ellipsePts(14.6, -3.2, 2.3, 0.62, 26, r, 0.03), P2.rgba(C.ink, 0.24), P2.rgba(C.core, 0.5));
      g.save();
      g.fillStyle = P2.rgba(C.ink, 0.84);
      g.font = `italic 600 ${Math.round(0.31 * ppu)}px ${FONT}`;
      g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText('星光果园图 · ORCHARD ATLAS', X(14.6), Z(-3.2) - 0.04 * ppu);
      g.font = `500 ${Math.round(0.18 * ppu)}px ${FONT}`;
      g.fillStyle = P2.rgba(C.line, 0.95);
      g.fillText('REINTEST ORCHARD · PLATE 10', X(14.6), Z(-3.2) + 0.28 * ppu);
      g.restore();
    },
  });
}, { ppu: 24, seed: 30 });

// ---------------------------------------------------------------- project pieces: starfruit trees
const treeOutline = P2.roughen(P2.fromDrawing((g) => {
  D.rect(g, -1.5, 0, 3.0, 1.28, 0.2);
  D.rect(g, -0.22, 1.2, 0.44, 1.05, 0.06);
  D.ell(g, -0.55, 2.55, 0.62, 0.56);
  D.ell(g, 0.55, 2.55, 0.6, 0.54);
  D.ell(g, 0, 2.95, 0.68, 0.6);
  D.ell(g, 0, 2.35, 0.72, 0.55);
}, { w: 3.2, h: 3.72, res: 64, name: 'starfruit tree' }), P2.rng(110), { amp: 0.008, step: 0.06 })
  .map(([x, y]) => [x, y < 0.02 ? 0.02 : y]);

function paintStarTree(P, p) {
  const accent = stateColor(p, C);
  const active = isActive(p);
  const deep = P2.shade(accent, -0.26);
  const lite = P2.mix(accent, C.core, 0.5);
  P.gradient(P2.shade(C.plaque, 0.1), P2.shade(C.plaque, -0.09), 0.45);
  P.felt(0.7);
  // trunk + branches
  P.layer(roundRectPts(-0.2, 1.22, 0.4, 1.08, 0.08), C.wood, { depth: 0.9, rim: 0.35, shadow: 0.8, lip: 0.75 });
  P.marks('hatch', { color: P2.rgba(C.woodDark, 0.5), alpha: 0.45, size: 0.08, density: 0.85, region: { x0: -0.17, x1: 0.17, y0: 1.26, y1: 2.06 }, angle: 1.5 });
  P.draw((g) => { g.strokeStyle = C.woodDark; g.lineWidth = 0.08; g.lineCap = 'round'; g.beginPath(); g.moveTo(-0.06, 2.0); g.lineTo(-0.42, 2.42); g.moveTo(0.06, 2.02); g.lineTo(0.44, 2.46); g.stroke(); });
  // canopy lobes in sage leaf tones
  P.layer(ellipsePts(-0.54, 2.55, 0.58, 0.52, 28), P2.mix(C.leaf, C.leafLight, 0.22), { depth: 0.88, rim: 0.4, shadow: 0.8, lip: 0.84 });
  P.layer(ellipsePts(0.54, 2.55, 0.56, 0.5, 28), P2.mix(C.leaf, C.leafLight, 0.12), { depth: 0.88, rim: 0.4, shadow: 0.8, lip: 0.84 });
  P.layer(ellipsePts(0, 2.3, 0.68, 0.5, 28), C.leaf, { depth: 0.9, rim: 0.4, shadow: 0.8, lip: 0.84 });
  P.layer(ellipsePts(0, 2.92, 0.64, 0.56, 28), P2.mix(C.leaf, C.leafLight, 0.34), { depth: 0.92, rim: 0.42, shadow: 0.82, lip: 0.85 });
  P.marks('leaf', { color: P2.rgba(C.leafDark, 0.5), alpha: 0.5, size: 0.1, density: 0.7 });
  P.marks('leaf', { color: P2.rgba(C.core, 0.45), alpha: 0.42, size: 0.08, density: 0.5, angle: 0.6 });
  // glowing starfruit in the status colour
  const fruits = [[-0.52, 2.44, 0.26, 0.1], [0.46, 2.66, 0.28, 0.155], [-0.06, 2.14, 0.23, -0.1], [0.12, 3.01, 0.27, 0.2], [-0.62, 2.86, 0.19, 0.3]];
  fruits.forEach(([fx, fy, fr, rot], i) => {
    const pts = starPts(0, 0, fr, 5, 0.52).map(([x, y]) => [fx + x * Math.cos(rot) - y * Math.sin(rot), fy + x * Math.sin(rot) + y * Math.cos(rot)]);
    P.layer(pts, active ? lite : accent, { depth: 0.72, rim: 0.42, shadow: 0.65, lip: 0.84 });
    if (active && i < 4) P.glow((gc) => { gc.beginPath(); gc.arc(fx, fy, fr * 1.25, 0, Math.PI * 2); gc.fill(); });
    P.draw((g) => {
      g.fillStyle = P2.rgba(C.core, 0.9); fillStar(g, fx, fy, fr * 0.34, 4, 0.4);
      g.fillStyle = P2.rgba(C.paperGold, 0.95); g.beginPath(); g.arc(fx, fy, fr * 0.11, 0, Math.PI * 2); g.fill();
    });
  });
  // nameplate
  paintPlaque(P, p, C, { x0: -1.4, y0: 0.05, x1: 1.4, y1: 1.23 });
  P.innerShade(P2.shade(C.ink, -0.07), { alpha: 0.14, blurPx: 8 });
}

function placeProject(it, override = {}) {
  const h = H.popup(treeOutline, (P) => paintStarTree(P, it.p), {
    x: it.x, z: it.z, scale: it.scale * 0.86 * (override.scaleMul ?? 1), sway: 0.22, solid: 0.45 * it.scale, res: 1, ...override,
  });
  if (isActive(it.p)) {
    H.glowing(h.group);
    H.lamp(it.x, 2.6 * it.scale, it.z + 0.5, 0.55, 7 * it.scale);
  }
  return h;
}

// ---------------------------------------------------------------- landmark: star-window barn + patchwork windmill
const barnOutline = P2.roughen(P2.fromDrawing((g) => {
  D.rect(g, -2.1, 0, 4.2, 1.92, 0.08);
  D.poly(g, [[-2.35, 1.86], [-1.6, 2.62], [-0.9, 3.06], [0, 3.2], [0.9, 3.06], [1.6, 2.62], [2.35, 1.86]]);
  D.rect(g, -0.08, 3.16, 0.16, 0.34, 0.04);
  D.ell(g, 0, 3.64, 0.17, 0.17);
}, { w: 4.78, h: 3.86, res: 76, name: 'orchard barn' }), P2.rng(111), { amp: 0.007, step: 0.06 })
  .map(([x, y]) => [x, y < 0.03 ? 0 : y]);

function paintBarn(P) {
  P.gradient(P2.shade(C.plaque, 0.12), P2.shade(C.plaque, -0.09), 0.45);
  P.felt(0.7);
  // plank walls
  P.layer(roundRectPts(-2.06, 0.04, 4.12, 1.86, 0.08), C.barn, { depth: 0.95, rim: 0.42, shadow: 0.85, lip: 0.82 });
  P.marks('hatch', { color: P2.rgba(C.barnShade, 0.9), alpha: 0.42, size: 0.1, density: 0.85, region: { x0: -2.0, x1: 2.0, y0: 0.08, y1: 1.86 }, angle: Math.PI / 2 });
  P.draw((g) => {
    // stone footing
    g.fillStyle = P2.rgba(C.stone, 0.85); g.fillRect(-2.04, 0.06, 4.08, 0.2);
  });
  P.marks('brick', { color: P2.rgba(C.stoneDark, 0.5), alpha: 0.45, size: 0.08, density: 0.85, region: { x0: -1.96, x1: 1.96, y0: 0.08, y1: 0.24 } });
  // blue gambrel roof
  P.layer([[-2.32, 1.9], [-1.58, 2.64], [-0.9, 3.06], [0, 3.2], [0.9, 3.06], [1.58, 2.64], [2.32, 1.9]], C.roof, { depth: 1.02, rim: 0.45, shadow: 0.88, lip: 0.85 });
  P.marks('scallop', { color: P2.shade(C.roofDark, -0.1), alpha: 0.62, size: 0.12, density: 0.95, region: { x0: -1.65, x1: 1.65, y0: 1.96, y1: 2.46 } });
  P.marks('scale', { color: P2.rgba(C.core, 0.45), alpha: 0.45, size: 0.1, density: 0.8, region: { x0: -1.2, x1: 1.2, y0: 2.52, y1: 2.86 } });
  // big double door with X bracing + glowing star window
  P.layer(roundRectPts(-0.86, 0.24, 1.72, 1.46, 0.12), C.roofLight, { depth: 0.85, rim: 0.42, shadow: 0.78, lip: 0.8 });
  P.draw((g) => {
    g.strokeStyle = P2.rgba(C.roofDark, 0.75); g.lineWidth = 0.075;
    g.beginPath(); g.moveTo(-0.8, 0.32); g.lineTo(0.8, 1.62); g.moveTo(0.8, 0.32); g.lineTo(-0.8, 1.62); g.moveTo(0, 0.26); g.lineTo(0, 1.68); g.stroke();
  });
  const win = starPts(0, 1.34, 0.3, 4, 0.42);
  P.layer(win, C.pane, { depth: 0.65, rim: 0.35, shadow: 0.55, lip: 0.8 });
  P.glow((gc) => { gc.beginPath(); gc.arc(0, 1.3, 0.75, 0, Math.PI * 2); gc.fill(); });
  // side windows
  for (const wx of [-1.55, 1.55]) {
    P.layer(roundRectPts(wx - 0.24, 0.86, 0.48, 0.56, 0.08), C.barnShade, { depth: 0.65, rim: 0.3, shadow: 0.6, lip: 0.7 });
    P.layer(roundRectPts(wx - 0.17, 0.93, 0.34, 0.42, 0.05), C.pane, { depth: 0.6, rim: 0.25, shadow: 0.5, lip: 0.75 });
    P.draw((g) => { g.strokeStyle = P2.rgba(C.roofDark, 0.85); g.lineWidth = 0.05; g.beginPath(); g.moveTo(wx, 0.93); g.lineTo(wx, 1.35); g.moveTo(wx - 0.17, 1.14); g.lineTo(wx + 0.17, 1.14); g.stroke(); });
  }
  // gable star emblem + finial
  P.draw((g) => { g.fillStyle = C.paperGold; fillStar(g, 0, 2.68, 0.2, 4, 0.38); });
  P.layer(roundRectPts(-0.07, 3.18, 0.14, 0.36, 0.04), C.woodDark, { depth: 0.6, lip: 0.55, shadow: 0.55 });
  P.layer(starPts(0, 3.64, 0.2, 4, 0.38), C.paperGold, { depth: 0.6, lip: 0.85, shadow: 0.55 });
  // beam lettering
  P.text('REINTEST · 星光果园', 0, 1.88, { size: 0.26, color: C.cream, weight: 700, font: FONT, maxWidth: 2.2 });
  P.innerShade(P2.shade(C.ink, -0.06), { alpha: 0.15, blurPx: 9 });
}

function bladePts(cx, cy, ang, len = 2.25, w0 = 0.44) {
  const rot = ([px, py]) => [cx + px * Math.cos(ang) - py * Math.sin(ang), cy + px * Math.sin(ang) + py * Math.cos(ang)];
  return [rot([0.26, -w0 / 2]), rot([len, -w0 / 2]), rot([len, w0 / 2]), rot([0.26, w0 / 2])];
}
const millHub = [0, 4.24];
const millAngles = [0.42, 0.42 + Math.PI / 2, 0.42 + Math.PI, 0.42 + Math.PI * 1.5];

const millOutline = P2.roughen(P2.fromDrawing((g) => {
  D.rect(g, -1.05, 0, 2.1, 0.34, 0.08);
  D.poly(g, [[-0.86, 0.3], [0.86, 0.3], [0.56, 3.62], [-0.56, 3.62]]);
  D.rect(g, -0.84, 3.58, 1.68, 0.24, 0.08);
  D.poly(g, [[-0.72, 3.78], [0, 4.72], [0.72, 3.78]]);
  for (const a of millAngles) D.poly(g, bladePts(millHub[0], millHub[1], a));
  D.ell(g, millHub[0], millHub[1], 0.3, 0.3);
}, { w: 5.1, h: 6.85, res: 84, name: 'orchard windmill' }), P2.rng(112), { amp: 0.007, step: 0.06 })
  .map(([x, y]) => [x, y < 0.03 ? 0 : y]);

function paintMill(P) {
  P.gradient(P2.shade(C.plaque, 0.12), P2.shade(C.plaque, -0.1), 0.45);
  P.felt(0.7);
  // base
  P.layer(roundRectPts(-1.02, 0.04, 2.04, 0.32, 0.08), C.stone, { depth: 0.85, rim: 0.4, shadow: 0.8, lip: 0.75 });
  P.marks('brick', { color: P2.rgba(C.stoneDark, 0.55), alpha: 0.5, size: 0.09, density: 0.9, region: { x0: -0.92, x1: 0.92, y0: 0.08, y1: 0.32 } });
  // tower
  const tower = [[-0.86, 0.32], [0.86, 0.32], [0.56, 3.6], [-0.56, 3.6]];
  P.layer(tower, C.barn, { depth: 0.95, rim: 0.45, shadow: 0.85, lip: 0.82 });
  P.draw((g) => {
    g.save(); g.beginPath(); tower.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.closePath(); g.clip();
    g.fillStyle = P2.rgba(C.roof, 0.9); g.fillRect(-1.0, 2.52, 2.0, 0.26);
    g.fillStyle = P2.rgba(C.barnShade, 0.7); g.fillRect(-1.0, 0.7, 2.0, 0.16);
    g.restore();
    // door + glowing windows
    g.fillStyle = C.roofDark; g.beginPath(); g.roundRect(-0.28, 0.3, 0.56, 0.92, 0.24); g.fill();
    for (const [wx, wy] of [[0, 1.72], [0, 2.98]]) {
      g.fillStyle = C.roof; g.beginPath(); g.roundRect(wx - 0.19, wy - 0.26, 0.38, 0.52, 0.16); g.fill();
      g.fillStyle = C.pane; g.beginPath(); g.roundRect(wx - 0.13, wy - 0.2, 0.26, 0.4, 0.12); g.fill();
      g.strokeStyle = P2.rgba(C.roofDark, 0.8); g.lineWidth = 0.045;
      g.beginPath(); g.moveTo(wx, wy - 0.2); g.lineTo(wx, wy + 0.2); g.moveTo(wx - 0.13, wy); g.lineTo(wx + 0.13, wy); g.stroke();
    }
    g.fillStyle = C.paperGold; g.beginPath(); g.arc(0.16, 0.72, 0.05, 0, Math.PI * 2); g.fill();
  });
  // gallery + cap
  P.layer(roundRectPts(-0.82, 3.58, 1.64, 0.22, 0.08), C.woodDark, { depth: 0.85, rim: 0.4, shadow: 0.78, lip: 0.78 });
  P.layer([[-0.7, 3.78], [0, 4.7], [0.7, 3.78]], C.roof, { depth: 1.0, rim: 0.45, shadow: 0.85, lip: 0.85 });
  P.marks('scallop', { color: P2.shade(C.roofDark, -0.1), alpha: 0.62, size: 0.1, density: 0.95, region: { x0: -0.5, x1: 0.5, y0: 3.82, y1: 4.16 } });
  // sails: four lattice frames in brand colours
  const sailCols = [C.roofLight, C.exec, C.violet || C.session, C.recent];
  millAngles.forEach((a, i) => {
    const pts = bladePts(millHub[0], millHub[1], a);
    P.layer(pts, C.cream, { depth: 0.9, rim: 0.45, shadow: 0.8, lip: 0.84 });
    // inner lattice panel in colour
    const rot = ([px, py]) => [millHub[0] + px * Math.cos(a) - py * Math.sin(a), millHub[1] + px * Math.sin(a) + py * Math.cos(a)];
    const inner = [rot([0.52, -0.15]), rot([2.02, -0.15]), rot([2.02, 0.15]), rot([0.52, 0.15])];
    P.layer(inner, [C.roofLight, C.brandCyan || C.exec, C.session, C.recent][i], { depth: 0.6, rim: 0.35, shadow: 0.55, lip: 0.75 });
    P.draw((g) => {
      g.strokeStyle = P2.rgba(C.woodDark, 0.65); g.lineWidth = 0.06;
      g.beginPath();
      for (let k = 1; k <= 4; k += 1) { const p1 = rot([0.26 + k * 0.48, -0.26]), p2 = rot([0.26 + k * 0.48, 0.26]); g.moveTo(p1[0], p1[1]); g.lineTo(p2[0], p2[1]); }
      const c1 = rot([0.26, 0]), c2 = rot([2.25, 0]); g.moveTo(c1[0], c1[1]); g.lineTo(c2[0], c2[1]);
      g.stroke();
    });
  });
  // hub with glowing star
  P.layer(ellipsePts(millHub[0], millHub[1], 0.3, 0.3, 24), C.paperGold, { depth: 0.8, rim: 0.42, shadow: 0.72, lip: 0.84 });
  P.glow((gc) => { gc.beginPath(); gc.arc(millHub[0], millHub[1], 0.62, 0, Math.PI * 2); gc.fill(); });
  P.draw((g) => { g.fillStyle = C.core; fillStar(g, millHub[0], millHub[1], 0.16, 4, 0.4); });
  P.text('星光果园', 0, 1.34, { size: 0.32, color: C.roofDark, weight: 700, font: FONT, maxWidth: 0.95 });
  P.innerShade(P2.shade(C.ink, -0.06), { alpha: 0.15, blurPx: 9 });
}

function buildLandmark() {
  const barn = H.popup(barnOutline, paintBarn, { x: -3.3, z: -4.5, scale: 0.95, sway: 0.02, solid: 0.9, cross: true });
  H.glowing(barn.group);
  const mill = H.popup(millOutline, paintMill, { x: 3.0, z: -4.3, scale: 0.95, sway: 0.06, solid: 0.9, cross: true });
  H.glowing(mill.group);
  H.lamp(-3.3, 2.0, -3.5, 0.8, 10);
  H.lamp(3.0, 4.2, -3.6, 0.9, 11);
}

// ---------------------------------------------------------------- dressing
function buildFruitTree(x, z, r, o = {}) {
  const scale = o.scale ?? 1;
  const w = 2.5 + r() * 0.8, h = 3.6 + r() * 0.9;
  const fruitCols = [C.fruitCyan, C.fruitViolet, C.fruitBlue, C.fruitCream];
  const fcol = o.col || fruitCols[Math.floor(r() * fruitCols.length)];
  const leafCols = [C.leaf, C.leafBlue, C.leafDark];
  const lcol = leafCols[Math.floor(r() * leafCols.length)];
  const pts = P2.roughen(P2.fromDrawing((g) => {
    D.rect(g, -0.18, 0, 0.36, h * 0.56, 0.06);
    D.ell(g, -w * 0.22, h * 0.68, w * 0.28, h * 0.2);
    D.ell(g, w * 0.22, h * 0.7, w * 0.28, h * 0.2);
    D.ell(g, 0, h * 0.86, w * 0.32, h * 0.17);
    D.ell(g, 0, h * 0.63, w * 0.34, h * 0.21);
  }, { w: w + 0.6, h: h * 1.14, res: 54, name: 'orchard fruit tree' }), r, { amp: 0.01, step: 0.06 }).map(([px, py]) => [px, py < 0.03 ? 0 : py]);
  const paint = (P) => {
    P.gradient(P2.mix(lcol, C.core, 0.12), P2.shade(lcol, -0.16), 0.45); P.felt(0.65);
    P.layer(roundRectPts(-0.16, 0.04, 0.32, h * 0.58, 0.06), C.wood, { depth: 0.85, rim: 0.3, shadow: 0.75, lip: 0.7 });
    P.marks('hatch', { color: P2.rgba(C.woodDark, 0.5), alpha: 0.45, size: 0.08, density: 0.8, region: { x0: -0.14, x1: 0.14, y0: 0.08, y1: h * 0.5 }, angle: 1.45 });
    P.layer((g) => { g.beginPath(); g.ellipse(-w * 0.2, h * 0.67, w * 0.27, h * 0.19, 0, 0, Math.PI * 2); g.fill(); g.beginPath(); g.ellipse(w * 0.2, h * 0.68, w * 0.27, h * 0.19, 0, 0, Math.PI * 2); g.fill(); g.beginPath(); g.ellipse(0, h * 0.83, w * 0.3, h * 0.16, 0, 0, Math.PI * 2); g.fill(); }, P2.mix(lcol, C.core, 0.22), { depth: 0.9, rim: 0.38, shadow: 0.8, lip: 0.84 });
    P.marks('leaf', { color: P2.shade(lcol, -0.32), alpha: 0.52, size: 0.11, density: 0.7 });
    P.marks('leaf', { color: P2.rgba(C.core, 0.45), alpha: 0.42, size: 0.085, density: 0.5, angle: 0.7 });
    for (let k = 0; k < 5; k += 1) {
      const fx = (r() - 0.5) * w * 0.56, fy = h * (0.55 + r() * 0.3), fr = 0.17 + r() * 0.06;
      const col = k === 0 ? fcol : [C.fruitCyan, C.fruitViolet, C.fruitBlue, C.fruitCream][Math.floor(r() * 4)];
      P.layer(starPts(fx, fy, fr, 5, 0.52), col, { depth: 0.65, rim: 0.4, shadow: 0.58, lip: 0.82 });
      P.draw((g) => { g.fillStyle = P2.rgba(C.core, 0.85); g.beginPath(); g.arc(fx, fy, fr * 0.16, 0, Math.PI * 2); g.fill(); });
    }
    P.innerShade(P2.shade(lcol, -0.55), { alpha: 0.24, blurPx: 7 });
  };
  return H.popup(pts, paint, { x, z, cross: true, scale, sway: 0.3, res: o.res ?? 1, solid: 0.45 * scale });
}

function buildFence(x, z, r, o = {}) {
  const scale = o.scale ?? 1;
  const w = 3.5, h = 1.25;
  const pts = P2.roughen(P2.fromDrawing((g) => {
    D.rect(g, -w / 2, 0.28, w, 0.17, 0.05);
    D.rect(g, -w / 2, 0.66, w, 0.17, 0.05);
    for (let i = 0; i <= 4; i += 1) D.rect(g, -w / 2 + i * (w - 0.22) / 4, 0, 0.22, h, 0.05);
  }, { w: w + 0.25, h: h + 0.1, res: 54, name: 'orchard fence' }), r, { amp: 0.008 }).map(([px, py]) => [px, py < 0.03 ? 0 : py]);
  const paint = (P) => {
    P.gradient(P2.shade(C.plaque, 0.05), C.woodLight, 0.4); P.felt(0.6);
    P.marks('hatch', { color: P2.rgba(C.woodDark, 0.4), alpha: 0.4, size: 0.06, density: 0.7, angle: 1.5 });
    P.draw((g) => { g.fillStyle = P2.rgba(C.woodDark, 0.5); for (let k = 0; k < 5; k += 1) { g.beginPath(); g.arc(-w / 2 + 0.28 + k * 0.74, 1.08, 0.065, 0, Math.PI * 2); g.fill(); } });
  };
  return H.popup(pts, paint, { x, z, scale, yaw: (r() - 0.5) * 0.3, sway: 0, res: o.res ?? 1, solid: 0.4 * scale });
}

function buildBasket(x, z, r, o = {}) {
  const scale = o.scale ?? 1;
  const pts = P2.fromDrawing((g) => {
    D.rect(g, -0.62, 0, 1.24, 0.72, 0.14);
    D.ell(g, -0.36, 0.78, 0.3, 0.18);
    D.ell(g, 0.12, 0.84, 0.34, 0.2);
    D.ell(g, 0.46, 0.76, 0.22, 0.15);
  }, { w: 1.5, h: 1.15, res: 52, name: 'fruit basket' });
  const paint = (P) => {
    P.gradient(C.woodLight, C.wood, 0.45); P.felt(0.6);
    P.layer(roundRectPts(-0.6, 0.04, 1.2, 0.7, 0.13), C.woodLight, { depth: 0.85, rim: 0.4, shadow: 0.75, lip: 0.8 });
    P.marks('hatch', { color: P2.rgba(C.woodDark, 0.5), alpha: 0.5, size: 0.08, density: 0.9, region: { x0: -0.54, x1: 0.54, y0: 0.08, y1: 0.68 }, angle: 1.57 });
    P.marks('hatch', { color: P2.rgba(C.woodDark, 0.4), alpha: 0.45, size: 0.08, density: 0.85, region: { x0: -0.54, x1: 0.54, y0: 0.08, y1: 0.68 }, angle: 0.2 });
    P.layer(roundRectPts(-0.66, 0.62, 1.32, 0.14, 0.06), C.wood, { depth: 0.6, lip: 0.6, shadow: 0.55 });
    for (const [fx, fy, fc] of [[-0.34, 0.82, C.fruitCyan], [0.1, 0.88, C.fruitViolet], [0.44, 0.8, C.fruitBlue]]) {
      P.layer(starPts(fx, fy, 0.2, 5, 0.52), fc, { depth: 0.65, rim: 0.4, shadow: 0.58, lip: 0.82 });
      P.draw((g) => { g.fillStyle = P2.rgba(C.core, 0.85); g.beginPath(); g.arc(fx, fy, 0.035, 0, Math.PI * 2); g.fill(); });
    }
  };
  return H.popup(pts, paint, { x, z, scale, yaw: (r() - 0.5) * 0.7, sway: 0, solid: 0.4 * scale });
}

function buildScarecrow(x, z, r, o = {}) {
  const scale = o.scale ?? 1;
  const hatCol = o.hat || C.roof;
  const pts = P2.roughen(P2.fromDrawing((g) => {
    D.rect(g, -0.3, 0, 0.6, 0.2, 0.06);
    D.rect(g, -0.06, 0.18, 0.12, 2.25, 0.04);
    D.rect(g, -0.85, 1.74, 1.7, 0.12, 0.05);
    D.rect(g, -0.32, 1.52, 0.64, 0.68, 0.1);
    D.ell(g, 0, 2.4, 0.32, 0.32);
    D.poly(g, [[-0.52, 2.56], [0, 2.98], [0.52, 2.56]]);
    D.rect(g, -0.62, 2.5, 1.24, 0.12, 0.05);
  }, { w: 1.9, h: 3.12, res: 56, name: 'scarecrow' }), r, { amp: 0.008, step: 0.06 }).map(([px, py]) => [px, py < 0.03 ? 0 : py]);
  const paint = (P) => {
    P.gradient(P2.shade(C.plaque, 0.08), P2.shade(C.woodLight, -0.05), 0.45); P.felt(0.65);
    P.layer(roundRectPts(-0.28, 0.04, 0.56, 0.18, 0.06), C.woodDark, { depth: 0.6, lip: 0.55, shadow: 0.6 });
    P.layer(roundRectPts(-0.055, 0.2, 0.11, 2.2, 0.04), C.wood, { depth: 0.7, lip: 0.65, shadow: 0.65 });
    P.layer(roundRectPts(-0.82, 1.74, 1.64, 0.11, 0.05), C.wood, { depth: 0.65, lip: 0.6, shadow: 0.6 });
    // patched shirt
    P.layer(roundRectPts(-0.31, 1.52, 0.62, 0.66, 0.1), C.cream, { depth: 0.82, rim: 0.4, shadow: 0.75, lip: 0.8 });
    P.draw((g) => { g.fillStyle = P2.rgba(C.fruitBlue, 0.55); g.fillRect(-0.22, 1.86, 0.2, 0.18); g.fillStyle = P2.rgba(C.fruitViolet, 0.5); g.fillRect(0.04, 1.64, 0.18, 0.16); g.fillStyle = P2.paperGold; g.beginPath(); g.arc(0, 1.78, 0.06, 0, Math.PI * 2); g.fill(); g.beginPath(); g.arc(0, 1.98, 0.06, 0, Math.PI * 2); g.fill(); });
    for (const sx of [-0.74, 0.74]) {
      P.layer(ellipsePts(sx, 1.74, 0.1, 0.14, 16), C.paperGold, { depth: 0.55, lip: 0.7, shadow: 0.5 });
    }
    // head + hat
    P.layer(ellipsePts(0, 2.4, 0.3, 0.3, 24), C.woodLight, { depth: 0.78, rim: 0.4, shadow: 0.7, lip: 0.82 });
    P.draw((g) => { g.fillStyle = C.ink; g.beginPath(); g.arc(-0.1, 2.44, 0.04, 0, Math.PI * 2); g.fill(); g.beginPath(); g.arc(0.1, 2.44, 0.04, 0, Math.PI * 2); g.fill(); g.strokeStyle = C.ink; g.lineWidth = 0.035; g.beginPath(); g.arc(0, 2.37, 0.1, 0.15, Math.PI - 0.15); g.stroke(); });
    P.layer([[-0.5, 2.56], [0, 2.96], [0.5, 2.56]], hatCol, { depth: 0.85, rim: 0.42, shadow: 0.76, lip: 0.82 });
    P.layer(roundRectPts(-0.6, 2.5, 1.2, 0.12, 0.05), P2.shade(hatCol, -0.14), { depth: 0.6, lip: 0.6, shadow: 0.55 });
  };
  return H.popup(pts, paint, { x, z, scale, sway: 0.18, solid: 0.35 * scale });
}

// ---------------------------------------------------------------- build
function buildWorld() {
  buildLandmark();
  layout.items.forEach((it) => placeProject(it));
  const avoid = (x, z, m = 0) =>
    layout.items.some((it) => Math.hypot(x - it.x, z - it.z) < 2.0 + m) ||
    Math.hypot(x + 3.3, z + 4.5) < 3.3 + m ||
    Math.hypot(x - 3.0, z + 4.3) < 3.0 + m;
  const kinds = [
    { name: 'tree', build: (x, z, r, o) => buildFruitTree(x, z, r, o) },
    { name: 'fence', build: (x, z, r, o) => buildFence(x, z, r, o) },
    { name: 'basket', build: (x, z, r, o) => buildBasket(x, z, r, o) },
    { name: 'scarecrow', build: (x, z, r, o) => buildScarecrow(x, z, r, o) },
    { name: 'bush', build: (x, z, r, o) => buildBush(H, C, x, z, r, { scale: (o.scale ?? 1) * (0.64 + r() * 0.22), col: r() < 0.5 ? C.leaf : C.leafBlue, accent: [C.fruitCream, C.paperGold, C.fruitCyan][Math.floor(r() * 3)] }) },
    { name: 'rock', build: (x, z, r, o) => buildRock(H, C, x, z, r, { scale: (o.scale ?? 1) * (0.52 + r() * 0.22), col: C.stone }) },
    { name: 'tuft', build: (x, z, r, o) => buildTuft(H, C, x, z, r, { scale: (o.scale ?? 1) * (0.68 + r() * 0.24), col: C.leaf, accent: [C.fruitBlue, C.fruitViolet, C.fruitCream][Math.floor(r() * 3)] }) },
  ];
  const rng = P2.rng(3100);
  scatterDressing(H, { rng, avoid, kinds, spacing: 3.5, groupMin: 2, groupMax: 4 });
  // deliberate orchard corners flanking the barn and mill, clear of the rows
  buildFruitTree(-9.8, -2.5, rng, { scale: 1.05, col: C.fruitCyan });
  buildFruitTree(9.8, -2.6, rng, { scale: 1.05, col: C.fruitViolet });
  buildScarecrow(-6.4, -2.4, rng, { scale: 1.05, hat: C.roof });
  buildBasket(6.4, -2.2, rng, { scale: 1.15 });
  buildFence(-12.8, -1.9, rng, { scale: 0.95 });
  buildScarecrow(12.6, -1.9, rng, { scale: 0.95, hat: C.session });
  // foreground: blurred fruit trees + bushes along the bottom edge
  const fr = P2.rng(3200);
  for (const sx of [-1.06, 1.06]) {
    const p = H.groundAt(sx, -1.03);
    if (p) buildFruitTree(p.x, p.z + 4.0, fr, { scale: 1.55, col: C.fruitCream, res: 0.75 });
  }
  for (const [sx, dz] of [[-0.64, 6.5], [-0.1, 5.9], [0.42, 6.4], [0.76, 6.6]]) {
    const p = H.groundAt(sx, -1.03);
    if (p) buildBush(H, C, p.x + (fr() - 0.5), p.z + dz, fr, { scale: 1.05, col: C.leaf, accent: C.paperGold, res: 0.75 });
  }
}

if (flags.TEST) {
  placeProject({ ...layout.items[18], x: -1.3, z: 0.7 });
  buildFruitTree(2.4, 0.9, P2.rng(8), { scale: 0.85 });
  buildBasket(0.5, 1.9, P2.rng(9), { scale: 0.85 });
} else {
  buildWorld();
}

// ---------------------------------------------------------------- life: petals, butterflies, birds, motes
const life = createLife({ scene: H.scene, camera: H.camera, heroHeight: H.heroHeight, seed: 100, wind: [0.8, 0.35], box: { w: 30, d: 24, h: 7 } });
life.fallers({ count: 20, cut: 'petal', colors: [C.leafLight, C.fruitCream, C.fruitBlue, C.fruitViolet, C.core], size: [0.12, 0.18], fall: [0.3, 0.55], sway: 0.8, tumble: 1.4, land: 9, day: 1, night: 0.22 });
life.flyers({ count: 10, colors: [C.fruitCyan, C.fruitViolet, C.fruitBlue, C.paperGold], size: 0.18, roam: 1.9, height: [0.5, 1.4], flap: 10, day: 1, night: 0.15 });
life.flyers({ count: 8, colors: [C.pane, C.core], size: 0.08, roam: 2.0, height: [0.5, 2.2], glow: 0.85, day: 0.7, night: 0.65 });
life.flock({ size: 5, every: 32, cross: 14, height: 3.4, span: 46, wing: 0.3, colors: ['#fbf8ee', '#e3e8ef'], day: 1, night: 0.2 });
life.motes({ count: 22, colors: ['#fff8e0', C.fruitBlue], size: [0.03, 0.055], speed: [0.12, 0.28], height: [0.4, 2.8], rise: 0.035, glow: 0.45, day: 1, night: 0.6 });
life.reset(H.target);
H.onStep((t, dt) => life.update(dt, H.target));
H.onRestart(() => life.reset(H.target));

H.start();
mountUI();
