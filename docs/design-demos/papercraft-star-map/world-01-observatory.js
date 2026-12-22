// Demo 01 · 星图观测台 / The Paper Observatory
// A night-time pop-up observatory on a printed celestial atlas: 22 projects stand as star lanterns on three
// printed orbit rings; the workspace is a paper observatory dome with a brass telescope and a printed planisphere.
// Paper spec: README.md · World 01.
import * as P2 from 'papercraft/lib/paperkit-2d.js';
import { createHarness, MOODS } from 'papercraft/harness.js';
import { createLife } from 'papercraft/lib/paper-life.js';
import {
  ringLayout, paintPlaque, printChartGround, mountUI, paintUITheme, legendHTML, stateColor, isActive,
  roundRectPts, ellipsePts, starPts, fillStar, buildTierPine, buildRock, buildBush, buildTuft,
  scatterDressing, foregroundCards, FONT,
} from './core.js';

const D = P2.draw2;

const C = {
  ground: '#3a4a72',
  wash: ['#465a86', '#33466e', '#514d82', '#2c3d63', '#3f5681'],
  chart: '#2a3960',
  chartFringe: 'rgba(251,243,222,0.58)',
  line: '#a8bddf',
  star: '#f4e6ba',
  ink: '#2a2336',
  core: '#fbf4e2',
  cream: '#f1e3c2',
  exec: '#1f8fa6', session: '#6d4fc4', recent: '#2f62c9', idle: '#7c89a8',
  execBright: '#63d0e2', sessionBright: '#c2acf6', recentBright: '#9dc0f5', idleBright: '#a7b4d1',
  pass: '#4f9e7d', fail: '#d05b6a',
  plaque: '#f4e6c8', plaqueShade: '#d8c19c',
  roof: '#b85a41', roofDark: '#8c3f30', roofLight: '#d88462',
  wood: '#a86f48', woodDark: '#6d452c', woodLight: '#d8a06c',
  stone: '#a7b0c9', stoneDark: '#5e6682', stoneLight: '#d3d9ea',
  pine: '#3f6b5c', pineDark: '#26453f', pineLight: '#84ad8d', trunk: '#70492f',
  bush: '#43705f', tuft: '#5c7f6b', accent: '#f0b654', accent2: '#e0705b',
  pane: '#ffd88a', paneDim: '#b48552',
  paperGold: '#e7b25a',
  surround: '#12101a',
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
      key: '#cbd8ff', ki: 1.78, dir: [-0.72, 0.82, 0.62],
      fill: '#7890d0', fi: 0.78, sky: '#3a56b0', skyG: '#22243a', si: 0.9,
      leak: '#26389a', wrap: 0.4, glow: 1.4, lamp: 4.9,
      post: { ...MOODS.night.post, exposure: 0.98, tint: [0.99, 0.985, 1.02], saturation: 1.05, greenDesat: 0.12,
        haze: '#111c40', hazeStart: 30, hazeEnd: 90, hazeAmount: 0.42, vignette: 0.12, vignetteColor: '#070c20', shadowTint: '#141c48' },
    },
  },
  lens: { focusBand: 0.3, ramp: 0.3, maxBlur: 13, nearGain: 1.15, aoTint: '#18245a', edgeLineColor: '#9aa6c8', exposure: 0.98, contrast: 1.14,
    saturation: 1.04, greenDesat: 0.12, haze: '#111c40', hazeStart: 30, hazeEnd: 90, hazeAmount: 0.42, shadowTint: '#141c48', shadowLift: 0.035,
    vignette: 0.13, vignetteColor: '#070c20' },
});
const { flags } = H;
document.body.style.background = C.surround;
if (new URLSearchParams(location.search).has('clean')) document.body.classList.add('clean');
paintUITheme(C);
document.getElementById('legend').innerHTML = legendHTML(C);
document.getElementById('summary').textContent = '2 个活跃 · 22 个项目星体';

const rnd = P2.rng(101);
const layout = ringLayout(H);

// ---------------------------------------------------------------- printed ground
H.printGround((T) => {
  printChartGround(T, layout, C, {
    cx: 0, cz: 0.9, rx: 18.4, rz: 12.2,
    plateWash: '#334a78',
    compassAt: [-16.4, 5.8],
    ringAlpha: 0.5, linkAlpha: 0.34,
    extra: ({ g, ppu, X, Z, line, torn }) => {
      // a printed title cartouche at the right edge of the chart plate
      const cx = 14.6, cz = 6.5;
      torn(ellipsePts(cx, cz, 2.3, 0.68, 26, T.rnd, 0.03), P2.rgba(C.ink, 0.35), P2.rgba(C.core, 0.35));
      g.save();
      g.fillStyle = P2.rgba(C.core, 0.9);
      g.font = `italic 600 ${Math.round(0.34 * ppu)}px ${FONT}`;
      g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText('夜空观测图 · ATLAS', X(cx), Z(cz) - 0.06 * ppu);
      g.font = `500 ${Math.round(0.2 * ppu)}px ${FONT}`;
      g.fillStyle = P2.rgba(C.line, 0.9);
      g.fillText('REINTEST OBSERVATORY · PLATE 01', X(cx), Z(cz) + 0.32 * ppu);
      g.restore();
    },
  });
}, { ppu: 24, seed: 21 });

// ---------------------------------------------------------------- helpers for this world's pieces
const circlePts = (cx, cy, r, n = 64) => Array.from({ length: n }, (_, i) => {
  const a = (i / n) * Math.PI * 2;
  return [cx + Math.cos(a) * r, cy + Math.sin(a) * r];
});

// ---------------------------------------------------------------- project pieces: star lanterns
const projectOutline = P2.roughen(P2.fromDrawing((g) => {
  D.rect(g, -1.52, 0, 3.04, 1.3, 0.2);
  D.rect(g, -1.12, 1.16, 2.24, 0.46, 0.1);
  D.rect(g, -0.82, 1.56, 1.64, 0.98, 0.16);
  D.poly(g, [[-1.1, 2.42], [0, 2.94], [1.1, 2.42]]);
  D.rect(g, -1.16, 2.4, 2.32, 0.14, 0.06);
  D.ell(g, 0, 2.96, 0.15, 0.15);
}, { w: 3.2, h: 3.2, res: 64, name: 'star lantern' }), P2.rng(17), { amp: 0.009, step: 0.06 })
  .map(([x, y]) => [x, y < 0.03 ? 0 : y]);

function paintStarLantern(P, p) {
  const accent = stateColor(p, C);
  const active = isActive(p);
  P.gradient(P2.shade(C.plaque, 0.12), P2.shade(C.plaque, -0.08), 0.45);
  P.felt(0.7);

  // shoulder + neck
  P.layer(roundRectPts(-1.1, 1.19, 2.2, 0.44, 0.1), C.wood, { depth: 0.9, rim: 0.45, shadow: 0.8, lip: 0.75 });
  P.marks('rivet', { color: C.paperGold, alpha: 0.9, size: 0.07, density: 1.4, region: { x0: -0.95, x1: 0.95, y0: 1.27, y1: 1.5 }, light: P2.rgba(C.core, 0.75) });

  // lantern body printed in the status colour
  P.layer(roundRectPts(-0.82, 1.58, 1.64, 0.94, 0.16), P2.mix(accent, C.core, 0.1), { depth: 1.1, rim: 0.45, shadow: 0.9, lip: 0.8 });
  P.marks('dot', { color: P2.rgba(C.core, 0.35), alpha: 0.5, size: 0.06, density: 0.6, region: { x0: -0.8, x1: 0.8, y0: 1.6, y1: 2.48 } });

  // lit pane
  const pane = roundRectPts(-0.58, 1.72, 1.16, 0.66, 0.12);
  P.layer(pane, active ? C.pane : P2.mix(accent, C.paneDim, 0.62), { depth: 0.8, rim: 0.35, shadow: 0.6, lip: 0.7 });
  if (active) {
    P.glow((gc) => {
      gc.beginPath();
      pane.forEach(([x, y], i) => (i ? gc.lineTo(x, y) : gc.moveTo(x, y)));
      gc.closePath(); gc.fill();
    });
    // warm glow halo printed just inside the pane edge
    P.draw((g) => {
      const gr = g.createLinearGradient(0, 1.72, 0, 2.38);
      gr.addColorStop(0, P2.rgba(C.core, 0.35)); gr.addColorStop(1, P2.rgba(C.core, 0));
      g.fillStyle = gr; g.fillRect(-0.52, 1.78, 1.04, 0.52);
    });
  }
  P.draw((g) => {
    g.strokeStyle = P2.rgba(C.woodDark, 0.85); g.lineWidth = 0.065;
    g.beginPath(); g.moveTo(0, 1.72); g.lineTo(0, 2.38); g.moveTo(-0.58, 2.05); g.lineTo(0.58, 2.05); g.stroke();
    g.fillStyle = P2.rgba(active ? C.roofDark : C.ink, 0.55);
    fillStar(g, 0, 2.05, 0.13, 4, 0.35);
  });

  // roof + eaves band + gold finial star
  P.layer([[-1.08, 2.42], [0, 2.94], [1.08, 2.42], [0.92, 2.36], [0, 2.78], [-0.92, 2.36]], C.roof, { depth: 1.0, rim: 0.45, shadow: 0.9, lip: 0.8 });
  P.marks('scallop', { color: C.roofDark, alpha: 0.6, size: 0.085, density: 0.9, region: { x0: -0.72, x1: 0.72, y0: 2.42, y1: 2.7 } });
  P.layer(roundRectPts(-1.16, 2.4, 2.32, 0.14, 0.06), C.roofDark, { depth: 0.65, lip: 0.5, shadow: 0.6 });
  P.layer(starPts(0, 3.0, 0.24, 4, 0.38), C.paperGold, { depth: 0.6, lip: 0.8, shadow: 0.6 });

  // nameplate
  paintPlaque(P, p, C, { x0: -1.4, y0: 0.05, x1: 1.4, y1: 1.23 });
  P.innerShade(P2.shade(C.ink, -0.1), { alpha: 0.16, blurPx: 8, dx: 0.012, dy: -0.018 });
}

function placeProject(it, override = {}) {
  const h = H.popup(projectOutline, (P) => paintStarLantern(P, it.p), {
    x: it.x, z: it.z, scale: it.scale * (override.scaleMul ?? 1), sway: 0.2,
    solid: 0.55 * it.scale, res: 1, ...override,
  });
  if (isActive(it.p)) {
    H.glowing(h.group);
    H.lamp(it.x, 2.3 * it.scale, it.z, 0.55, 7.5 * it.scale);
  }
  return h;
}

// ---------------------------------------------------------------- central landmark: planisphere + dome + telescope
const planispherePts = P2.roughen(P2.fromDrawing((g) => {
  D.ell(g, 0, 3.72, 3.25, 3.25);
  D.rect(g, -2.0, 0, 4.0, 0.55, 0.12);
  D.poly(g, [[-1.38, 0.45], [1.38, 0.45], [0.86, 1.18], [-0.86, 1.18]]);
}, { w: 6.9, h: 7.2, res: 64, name: 'planisphere' }), P2.rng(23), { amp: 0.007, step: 0.06 })
  .map(([x, y]) => [x, y < 0.03 ? 0 : y]);

function paintPlanisphere(P) {
  const cx = 0, cy = 3.72;
  P.gradient('#273a68', '#18284a', 0.42);
  P.felt(0.5);
  // outer gold ring (a cut layer) + printed rings
  P.layer((g) => {
    g.beginPath(); g.arc(cx, cy, 3.08, 0, Math.PI * 2); g.arc(cx, cy, 2.88, 0, Math.PI * 2, true); g.fill();
  }, C.paperGold, { depth: 0.8, rim: 0.35, shadow: 0.8, lip: 0.7 });
  P.draw((g) => {
    g.strokeStyle = P2.rgba(C.line, 0.55); g.lineWidth = 0.055;
    for (const r of [2.62, 1.98, 1.28]) { g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.stroke(); }
    g.setLineDash([0.16, 0.13]); g.strokeStyle = P2.rgba(C.core, 0.5);
    g.beginPath(); g.arc(cx, cy, 2.34, 0, Math.PI * 2); g.stroke(); g.setLineDash([]);
    // degree ticks
    for (let i = 0; i < 48; i += 1) {
      const a = (i / 48) * Math.PI * 2;
      const r1 = i % 4 === 0 ? 2.68 : 2.76;
      g.beginPath(); g.moveTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1); g.lineTo(cx + Math.cos(a) * 2.87, cy + Math.sin(a) * 2.87); g.stroke();
    }
    // constellation lines and star dots
    g.strokeStyle = P2.rgba(C.line, 0.55); g.lineWidth = 0.05;
    const stars = [[-1.55, 4.55], [-0.8, 5.05], [-0.15, 4.6], [0.55, 5.2], [1.35, 4.75], [1.85, 4.1], [1.3, 3.5], [0.55, 3.02], [-0.35, 2.95], [-1.15, 3.35], [-1.9, 3.95], [2.15, 2.95]];
    for (let i = 0; i < stars.length - 1; i += 1) { g.beginPath(); g.moveTo(cx + stars[i][0], cy + stars[i][1] - 3.72); g.lineTo(cx + stars[i + 1][0], cy + stars[i + 1][1] - 3.72); g.stroke(); }
    g.fillStyle = C.core;
    const rr = P2.rng(77);
    for (let i = 0; i < 70; i += 1) {
      const a = rr() * Math.PI * 2, r = Math.sqrt(rr()) * 2.55;
      const sx = cx + Math.cos(a) * r, sy = cy + Math.sin(a) * r;
      g.globalAlpha = 0.35 + (i % 5) * 0.12;
      g.beginPath(); g.arc(sx, sy, 0.03 + (i % 3) * 0.02, 0, Math.PI * 2); g.fill();
    }
    g.globalAlpha = 1;
    g.fillStyle = C.paperGold;
    for (const [sx, sy] of stars) fillStar(g, cx + sx, cy + sy - 3.72, 0.13, 4, 0.34);
  });
  // central star: layered paper
  P.layer(starPts(cx, cy, 0.86, 8, 0.36), C.paperGold, { depth: 0.9, rim: 0.35, lip: 0.8, shadow: 0.85 });
  P.layer(starPts(cx, cy, 0.52, 8, 0.4), C.core, { depth: 0.7, lip: 0.75, shadow: 0.6 });
  // plinth
  P.layer(roundRectPts(-1.86, 0.06, 3.72, 0.44, 0.12), C.wood, { depth: 0.9, rim: 0.45, shadow: 0.8, lip: 0.75 });
  P.layer(roundRectPts(-1.5, 0.13, 3.0, 0.28, 0.09), P2.shade(C.roofDark, 0.05), { depth: 0.55, lip: 0.5, shadow: 0.5 });
  P.text('REINTEST · 项目星图', 0, 0.27, { size: 0.21, color: C.core, weight: 600, font: FONT });
  P.innerShade(P2.shade(C.ink, -0.2), { alpha: 0.34, blurPx: 12, dx: 0.02, dy: -0.03 });
}

function paintDomeSlice(withDoor) {
  return (P) => {
    const { box } = P;
    P.gradient(P2.mix(C.stone, C.core, 0.28), P2.shade(C.stoneDark, -0.02), 0.42);
    P.felt(0.65);
    P.draw((g) => {
      g.strokeStyle = P2.rgba(C.stoneDark, 0.75); g.lineWidth = 0.06;
      for (const fx of [-0.56, -0.2, 0.2, 0.56]) {
        const x = fx * box.w * 0.5;
        g.beginPath(); g.moveTo(x, box.y0 + 0.05); g.quadraticCurveTo(x * 1.14, box.y0 + box.h * 0.55, x, box.y1 - 0.08); g.stroke();
      }
      g.beginPath(); g.moveTo(box.x0 + 0.12, box.y0 + box.h * 0.4); g.lineTo(box.x1 - 0.12, box.y0 + box.h * 0.4); g.stroke();
    });
    P.marks('dot', { color: P2.rgba(C.paperGold, 0.95), alpha: 0.85, size: 0.055, density: 0.8,
      region: { x0: box.x0 + 0.2, x1: box.x1 - 0.2, y0: box.y0 + box.h * 0.44, y1: box.y1 - 0.18 } });
    if (withDoor) {
      const dw = Math.min(1.12, box.w * 0.42), dh = Math.min(1.34, box.h * 0.66);
      const dx = -dw / 2, dy = box.y0 + 0.06;
      P.layer(roundRectPts(dx - 0.11, dy, dw + 0.22, dh + 0.14, 0.3), C.roof, { depth: 0.8, rim: 0.45, shadow: 0.8, lip: 0.7 });
      const pane = roundRectPts(dx, dy + 0.08, dw, dh - 0.08, 0.24);
      P.layer(pane, C.pane, { depth: 0.6, lip: 0.6, shadow: 0.55 });
      P.glow((gc) => {
        gc.beginPath();
        pane.forEach(([x, y], i) => (i ? gc.lineTo(x, y) : gc.moveTo(x, y)));
        gc.closePath(); gc.fill();
      });
      P.draw((g) => {
        g.strokeStyle = P2.rgba(C.roofDark, 0.9); g.lineWidth = 0.06;
        g.beginPath(); g.moveTo(0, dy + 0.08); g.lineTo(0, dy + dh - 0.05);
        g.moveTo(dx, dy + dh * 0.5); g.lineTo(-dx, dy + dh * 0.5); g.stroke();
      });
    }
    P.layer(starPts(0, box.y1 - Math.min(0.28, box.h * 0.12), Math.min(0.2, box.w * 0.075), 4, 0.38), C.paperGold, { depth: 0.5, lip: 0.8, shadow: 0.5 });
    P.innerShade(P2.shade(C.stoneDark, -0.5), { alpha: 0.28, blurPx: 8 });
  };
}

const telescopePts = P2.roughen(P2.fromDrawing((g) => {
  // pedestal + mount
  D.rect(g, -0.62, 0, 1.24, 1.15, 0.14);
  D.rect(g, -1.0, 1.02, 2.0, 0.4, 0.12);
  D.rect(g, -0.4, 1.32, 0.8, 1.72, 0.12);
  // tube: a fat diagonal barrel with objective ring and eyepiece
  const ax = -1.35, ay = 2.15, bx = 1.55, by = 4.72, dx = bx - ax, dy = by - ay, L = Math.hypot(dx, dy), nx = -dy / L, ny = dx / L, w = 0.43;
  D.poly(g, [[ax + nx * w, ay + ny * w], [bx + nx * w, by + ny * w], [bx - nx * w, by - ny * w], [ax - nx * w, ay - ny * w]]);
  D.ell(g, bx + (dx / L) * 0.1, by + (dy / L) * 0.1, 0.58, 0.58);
  D.ell(g, ax - (dx / L) * 0.28, ay - (dy / L) * 0.28, 0.42, 0.42);

}, { w: 4.8, h: 5.75, res: 64, name: 'telescope' }), P2.rng(29), { amp: 0.008, step: 0.055 })
  .map(([x, y]) => [x, y < 0.03 ? 0 : y]);

function paintTelescope(P) {
  P.gradient(P2.shade(C.wood, 0.1), P2.shade(C.woodDark, -0.05), 0.42);
  P.felt(0.65);
  // pedestal planks
  P.layer(roundRectPts(-0.5, 0.06, 1.0, 0.96, 0.1), C.woodLight, { depth: 0.8, rim: 0.4, shadow: 0.8, lip: 0.7 });
  P.marks('hatch', { color: P2.rgba(C.woodDark, 0.5), alpha: 0.5, size: 0.11, density: 0.7, region: { x0: -0.46, x1: 0.46, y0: 0.12, y1: 0.98 }, angle: 0.1 });
  P.layer(roundRectPts(-0.9, 1.08, 1.8, 0.28, 0.09), C.roof, { depth: 0.8, rim: 0.4, shadow: 0.7, lip: 0.7 });
  P.marks('rivet', { color: C.paperGold, alpha: 0.9, size: 0.06, density: 1.6, region: { x0: -0.8, x1: 0.8, y0: 1.15, y1: 1.32 } });
  P.layer(roundRectPts(-0.32, 1.4, 0.64, 1.62, 0.1), C.woodLight, { depth: 0.8, rim: 0.4, shadow: 0.7, lip: 0.65 });
  // brass tube: layer the polygon in brass with bands
  const ax = -1.35, ay = 2.15, bx = 1.55, by = 4.72, dx = bx - ax, dy = by - ay, L = Math.hypot(dx, dy), nx = -dy / L, ny = dx / L, w = 0.4;
  const tube = [[ax + nx * w, ay + ny * w], [bx + nx * w, by + ny * w], [bx - nx * w, by - ny * w], [ax - nx * w, ay - ny * w]];
  P.layer(tube, C.paperGold, { depth: 1.0, rim: 0.4, shadow: 0.9, lip: 0.8 });
  P.draw((g) => {
    g.strokeStyle = P2.rgba(C.woodDark, 0.8); g.lineWidth = 0.07;
    for (const t of [0.16, 0.42, 0.72, 0.9]) {
      const px = ax + dx * t, py = ay + dy * t;
      const hw = 0.3 + 0.08 * t;
      g.beginPath(); g.moveTo(px + nx * hw, py + ny * hw); g.lineTo(px - nx * hw, py - ny * hw); g.stroke();
    }
    g.fillStyle = P2.rgba(C.core, 0.35);
    g.beginPath(); g.moveTo(ax + nx * w * 0.5, ay + ny * w * 0.5); g.lineTo(bx + nx * w * 0.5, by + ny * w * 0.5); g.strokeStyle = P2.rgba(C.core, 0.45); g.lineWidth = 0.09; g.stroke();
  });
  // objective lens ring + eyepiece
  P.layer(circlePts(bx + (dx / L) * 0.1, by + (dy / L) * 0.1, 0.53, 36), C.roof, { depth: 0.9, rim: 0.4, shadow: 0.8, lip: 0.75 });
  P.layer(circlePts(bx + (dx / L) * 0.1, by + (dy / L) * 0.1, 0.4, 32), C.stoneLight, { depth: 0.65, lip: 0.7, shadow: 0.55 });
  P.layer(circlePts(ax - (dx / L) * 0.28, ay - (dy / L) * 0.28, 0.36, 28), C.woodDark, { depth: 0.6, lip: 0.55, shadow: 0.6 });
  // small paper star on the pedestal
  P.layer(starPts(0, 2.0, 0.18, 4, 0.38), C.paperGold, { depth: 0.5, lip: 0.8, shadow: 0.5 });
  P.innerShade(P2.shade(C.ink, -0.15), { alpha: 0.28, blurPx: 9 });
}

function buildLandmark() {
  H.popup(planispherePts, paintPlanisphere, { x: 0, z: -5.2, scale: 1.0, sway: 0.04 });
  const domeHandles = H.dome(0, -1.7, { r: 2.3, h: 1.95, n: 6, paint: [0, 1, 2, 3, 4].map(() => paintDomeSlice(false)).concat([paintDomeSlice(true)]), yaw: 0, sway: 0 });
  domeHandles.forEach((h) => H.glowing(h.group));
  H.lamp(0, 1.5, 1.0, 1.15, 12);
  H.lamp(0, 2.2, -1.4, 0.55, 9);
  H.popup(telescopePts, paintTelescope, { x: 3.8, z: -4.3, scale: 0.92, cross: true, sway: 0, solid: 0.9 });
}

// ---------------------------------------------------------------- dressing pieces
function buildLanternPost(x, z, r, o = {}) {
  const scale = o.scale ?? 1;
  const pts = P2.fromDrawing((g) => {
    D.rect(g, -0.1, 0, 0.2, 3.05, 0.05);
    D.rect(g, -0.26, 0, 0.52, 0.22, 0.08);
    D.rect(g, -0.6, 2.72, 1.05, 0.14, 0.05);
    D.rect(g, 0.16, 2.0, 0.52, 0.62, 0.1);
    D.poly(g, [[0.1, 2.6], [0.74, 2.6], [0.42, 2.9]]);
  }, { w: 1.7, h: 3.15, res: 56, name: 'lantern post' });
  const paint = (P) => {
    P.gradient(P2.shade(C.wood, 0.1), P2.shade(C.woodDark, -0.05), 0.4);
    P.felt(0.6);
    P.layer(roundRectPts(-0.08, 0.04, 0.16, 2.9, 0.04), C.woodLight, { depth: 0.7, lip: 0.65, shadow: 0.7 });
    P.layer(roundRectPts(-0.56, 2.74, 0.96, 0.1, 0.04), C.woodLight, { depth: 0.6, lip: 0.6, shadow: 0.6 });
    const pane = roundRectPts(0.22, 2.08, 0.4, 0.46, 0.08);
    P.layer(pane, C.pane, { depth: 0.7, rim: 0.4, shadow: 0.6, lip: 0.65 });
    P.glow((gc) => { gc.beginPath(); pane.forEach(([px, py], i) => (i ? gc.lineTo(px, py) : gc.moveTo(px, py))); gc.closePath(); gc.fill(); });
    P.draw((g) => { g.strokeStyle = P2.rgba(C.roofDark, 0.85); g.lineWidth = 0.05; g.beginPath(); g.moveTo(0.42, 2.08); g.lineTo(0.42, 2.54); g.moveTo(0.22, 2.31); g.lineTo(0.62, 2.31); g.stroke(); });
    P.layer([[-0.56, 2.6], [0.56, 2.6], [0.42, 2.86], [-0.42, 2.86]], C.roof, { depth: 0.7, rim: 0.4, shadow: 0.6, lip: 0.7 });
    P.layer(starPts(0.42, 2.72, 0.1, 4, 0.36), C.paperGold, { depth: 0.4, lip: 0.7 });
  };
  const h = H.popup(pts, paint, { x, z, scale, sway: 0.15, res: o.res ?? 1, solid: 0.35 * scale });
  H.glowing(h.group);
  H.lamp(x + 0.42 * scale, 2.3 * scale, z, 0.55, 7 * scale);
  return h;
}

function buildSignpost(x, z, r, o = {}) {
  const scale = o.scale ?? 1;
  const pts = P2.fromDrawing((g) => {
    D.rect(g, -0.1, 0, 0.2, 2.35, 0.05);
    D.poly(g, [[-0.85, 1.55], [0.6, 1.55], [0.95, 1.82], [0.6, 2.09], [-0.85, 2.09]]);
    D.poly(g, [[0.8, 1.02], [-0.65, 1.02], [-1.0, 1.29], [-0.65, 1.56], [0.8, 1.56]]);
  }, { w: 2.1, h: 2.35, res: 56, name: 'signpost' });
  const paint = (P) => {
    P.gradient(P2.shade(C.wood, 0.08), P2.shade(C.woodDark, -0.05), 0.4);
    P.felt(0.6);
    P.layer(roundRectPts(-0.08, 0.04, 0.16, 2.2, 0.04), C.woodLight, { depth: 0.7, lip: 0.65, shadow: 0.7 });
    const b1 = [[-0.8, 1.6], [0.56, 1.6], [0.86, 1.82], [0.56, 2.04], [-0.8, 2.04]];
    P.layer(b1, C.plaque, { depth: 0.75, rim: 0.4, shadow: 0.8, lip: 0.75 });
    P.text('观测台', 0.02, 1.83, { size: 0.25, color: C.ink, weight: 600, font: FONT });
    const b2 = [[0.74, 1.06], [-0.6, 1.06], [-0.9, 1.29], [-0.6, 1.52], [0.74, 1.52]];
    P.layer(b2, P2.mix(C.roof, C.core, 0.35), { depth: 0.75, rim: 0.4, shadow: 0.8, lip: 0.75 });
    P.text('星图', -0.02, 1.29, { size: 0.23, color: C.core, weight: 600, font: FONT });
  };
  return H.popup(pts, paint, { x, z, scale, yaw: (r() - 0.5) * 0.5, sway: 0.1, res: o.res ?? 1, solid: 0.3 * scale });
}

function buildTent(x, z, r, o = {}) {
  const scale = o.scale ?? 1;
  const w = 2.8, h = 2.35;
  const pts = P2.roughen(P2.fromDrawing((g) => {
    D.poly(g, [[-w * 0.5, 0], [w * 0.5, 0], [0.05, h]]);
    D.rect(g, -0.4, 0, 0.8, 0.16, 0.04);
  }, { w: w + 0.15, h: h + 0.1, res: 60, name: 'tent' }), r, { amp: 0.012 }).map(([px, py]) => [px, py < 0.03 ? 0 : py]);
  const paint = (P) => {
    const { box } = P;
    P.gradient(P2.shade(C.roof, 0.12), P2.shade(C.roofDark, -0.04), 0.4);
    P.felt(0.65);
    // cream stripes
    for (let i = 0; i < 3; i += 1) {
      const y = box.y0 + box.h * (0.1 + i * 0.24);
      P.layer((g) => { g.beginPath(); g.moveTo(-w * 0.5, y); g.lineTo(w * 0.5, y); g.lineTo(w * 0.42, y + box.h * 0.09); g.lineTo(-w * 0.42, y + box.h * 0.09); g.closePath(); g.fill(); }, P2.mix(C.cream, C.roof, 0.15), { depth: 0.6, lip: 0.6, shadow: 0.5 });
      P.marks('stripe', { color: P2.rgba(C.roof, 0.5), alpha: 0.55, size: 0.07, density: 0.9, region: { x0: -w * 0.4, x1: w * 0.4, y0: y + 0.02, y1: y + box.h * 0.07 } });
    }
    // door flap
    P.layer([[-0.46, 0.04], [0.46, 0.04], [0.05, 1.3]], P2.shade(C.ink, 0.1), { depth: 0.8, rim: 0.35, shadow: 0.8, lip: 0.5 });
    P.draw((g) => { g.strokeStyle = P2.rgba(C.paperGold, 0.75); g.lineWidth = 0.06; g.beginPath(); g.moveTo(0.05, 1.3); g.lineTo(0.05, 0.06); g.stroke(); });
    P.layer(starPts(0.05, 1.72, 0.14, 4, 0.36), C.paperGold, { depth: 0.5, lip: 0.8, shadow: 0.5 });
    P.innerShade(P2.shade(C.ink, 0.05), { alpha: 0.25, blurPx: 8 });
  };
  return H.popup(pts, paint, { x, z, scale, cross: true, sway: 0.25, res: o.res ?? 1, solid: 0.8 * scale });
}

function buildCrate(x, z, r, o = {}) {
  const scale = o.scale ?? 1;
  const w = 1.55, h = 1.35;
  const pts = P2.roughen(P2.roundedRect ? P2.shape.roundedRect(w, h, 0.12) : P2.shape.roundedRect(w, h, 0.12), r, { amp: 0.008 }).map(([px, py]) => [px, py < 0.03 ? 0 : py]);
  const paint = (P) => {
    P.gradient(P2.shade(C.woodLight, 0.05), P2.shade(C.wood, -0.12), 0.4);
    P.felt(0.6);
    P.marks('hatch', { color: P2.rgba(C.woodDark, 0.55), alpha: 0.5, size: 0.12, density: 0.8, angle: 0 });
    P.draw((g) => {
      g.strokeStyle = P2.rgba(C.woodDark, 0.7); g.lineWidth = 0.07;
      for (const y of [h * 0.32, h * 0.66]) { g.beginPath(); g.moveTo(-w / 2, y); g.lineTo(w / 2, y); g.stroke(); }
      g.strokeStyle = P2.rgba(C.paperGold, 0.85); g.lineWidth = 0.1;
      g.beginPath(); g.moveTo(-w / 2, h * 0.84); g.lineTo(w / 2, h * 0.84); g.stroke();
    });
    P.layer(starPts(0, h * 0.5, 0.2, 4, 0.36), C.paperGold, { depth: 0.5, lip: 0.8, shadow: 0.5 });
    P.marks('rivet', { color: C.paperGold, alpha: 0.85, size: 0.055, density: 1.4, region: { x0: -w * 0.42, x1: w * 0.42, y0: 0.12, y1: 0.3 } });
  };
  return H.popup(pts, paint, { x, z, scale, yaw: (r() - 0.5) * 0.5, sway: 0, res: o.res ?? 1, solid: 0.45 * scale });
}

// ---------------------------------------------------------------- build the world
function buildWorld() {
  buildLandmark();
  layout.items.forEach((it) => placeProject(it));

  const avoid = (x, z, m = 0) =>
    layout.items.some((it) => Math.hypot(x - it.x, z - it.z) < 2.15 + m) ||
    Math.hypot(x - 0, z + 1.7) < 3.45 + m ||
    Math.hypot(x - 3.8, z + 4.3) < 3.1 + m ||
    Math.hypot(x - 0, z + 5.2) < 3.6 + m;

  const kinds = [
    { name: 'pine', build: (x, z, r, o) => buildTierPine(H, C, x, z, r, { scale: (o.scale ?? 1) * (0.72 + r() * 0.5), h: 4.6 + r() * 2.4 }) },
    { name: 'pine2', build: (x, z, r, o) => buildTierPine(H, C, x, z, r, { scale: (o.scale ?? 1) * (0.6 + r() * 0.4), h: 4.0 + r() * 2.0, tiers: 3, pine: '#356055' }) },
    { name: 'rock', build: (x, z, r, o) => buildRock(H, C, x, z, r, { scale: (o.scale ?? 1) * (0.7 + r() * 0.35) }) },
    { name: 'bush', build: (x, z, r, o) => buildBush(H, C, x, z, r, { scale: (o.scale ?? 1) * (0.72 + r() * 0.3) }) },
    { name: 'tuft', build: (x, z, r, o) => buildTuft(H, C, x, z, r, { scale: (o.scale ?? 1) * (0.75 + r() * 0.35), accent: r() < 0.5 ? C.accent : C.core }) },
    { name: 'lantern', build: (x, z, r, o) => buildLanternPost(x, z, r, o) },
    { name: 'sign', build: (x, z, r, o) => buildSignpost(x, z, r, o) },
    { name: 'tent', build: (x, z, r, o) => buildTent(x, z, r, o) },
    { name: 'crate', build: (x, z, r, o) => buildCrate(x, z, r, o) },
  ];
  const rng = P2.rng(220);
  scatterDressing(H, { rng, avoid, kinds: [kinds[0], kinds[1], kinds[2], kinds[3], kinds[4], kinds[5], kinds[6], kinds[7], kinds[8]], spacing: 3.35, groupMin: 2, groupMax: 4 });
  // a few deliberate small scenes: camp beside a tent, telescope watch post, lantern pair at the ring entrances
  buildTent(-11.8, 5.6, rng, { scale: 1.0 });
  buildCrate(-13.3, 5.9, rng, { scale: 0.75 });
  buildLanternPost(-10.3, 4.3, rng, { scale: 0.85 });
  buildTent(12.6, 4.8, rng, { scale: 0.92 });
  buildSignpost(9.9, 6.6, rng, { scale: 1.0 });
  buildLanternPost(14.4, 3.4, rng, { scale: 0.8 });

  // big, blurred silhouette cards along the bottom edge
  foregroundCards(H, [
    { name: 'fpine', build: (x, z, r, o) => buildTierPine(H, C, x, z, r, { scale: (o.scale ?? 1) * 0.9, h: 5.2 + r() * 1.5 }) },
    { name: 'fbush', build: (x, z, r, o) => buildBush(H, C, x, z, r, { scale: (o.scale ?? 1) * 0.85 }) },
    { name: 'fpine2', build: (x, z, r, o) => buildTierPine(H, C, x, z, r, { scale: (o.scale ?? 1) * 0.8, h: 4.8, tiers: 3 }) },
  ], P2.rng(310));
}

if (flags.TEST) {
  // material test card: one star lantern, a pine, a rock and the dome under the final light and lens
  placeProject({ ...layout.items[20], x: -1.2, z: 0.4 });
  buildTierPine(H, C, 2.3, 0.4, P2.rng(5), { h: 4.2, scale: 0.8 });
  buildRock(H, C, 0.8, 1.6, P2.rng(6), { scale: 0.8 });
} else {
  buildWorld();
}

// ---------------------------------------------------------------- living world: fireflies, drifting star dust, falling paper stars
const life = createLife({ scene: H.scene, camera: H.camera, heroHeight: H.heroHeight, seed: 41, wind: [0.85, 0.35], box: { w: 30, d: 24, h: 7 } });
life.flyers({ count: 26, colors: [C.pane, '#fff0c2', '#ffd06e'], size: 0.115, roam: 2.0, height: [0.4, 1.5], glow: 1, day: 0.3, night: 1 });
life.motes({ count: 30, colors: [C.paperGold, '#bcd0ff'], size: [0.035, 0.06], speed: [0.12, 0.3], height: [0.4, 3.1], rise: 0.04, glow: 0.8, day: 0.35, night: 1 });
life.fallers({ count: 10, cut: 'flake', colors: ['#f2e2a6', '#c8d8ff'], size: [0.08, 0.14], fall: [0.14, 0.26], sway: 0.5, tumble: 0.8, land: 9, day: 0.25, night: 1 });
life.reset(H.target);
H.onStep((t, dt) => life.update(dt, H.target));
H.onRestart(() => life.reset(H.target));

H.start();
mountUI();
