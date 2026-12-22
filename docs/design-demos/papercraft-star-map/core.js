// Shared papercraft helpers for the Reintest 项目星图 demos.
// Built on the papercraft skill kit (papercraft/lib/*, papercraft/harness.js).
import * as THREE from 'three';
import * as P2 from 'papercraft/lib/paperkit-2d.js';

export const PROJECTS = [
  { id: 'moodle', name: 'Moodle Sandbox', full: 'Moodle Sandbox 核心流程测试', state: 'exec', cases: 24, pass: 18, fail: 6, code: '01' },
  { id: 'invoice', name: 'Invoice Ninja', full: 'Invoice Ninja React Demo', state: 'session', cases: 21, pass: 16, fail: 5, code: '02' },
  { id: 'petstore', name: 'Petstore', full: 'Petstore Swagger UI', state: 'recent', cases: 9, pass: 2, fail: 7, code: '03' },
  { id: 'xyzbank', name: 'XYZ Bank', full: 'XYZ Bank 演示站', state: 'recent', cases: 8, pass: 0, fail: 8, code: '04' },
  { id: 'openlib', name: 'Open Library', full: 'Open Library 核心流程测试', state: 'recent', cases: 20, pass: 14, fail: 6, code: '05' },
  { id: 'openemr', name: 'OpenEMR', full: 'OpenEMR Demo 核心流程', state: 'recent', cases: 19, pass: 15, fail: 4, code: '06' },
  { id: 'autoex', name: 'AutomationEx', full: 'AutomationExercise 核心流程', state: 'recent', cases: 18, pass: 12, fail: 6, code: '07' },
  { id: 'ghost', name: 'Ghost Demo', full: 'Ghost Demo 站点', state: 'idle', cases: 13, pass: 9, fail: 4, code: '08' },
  { id: 'dolibarr', name: 'Dolibarr', full: 'Dolibarr 演示站', state: 'idle', cases: 12, pass: 0, fail: 12, code: '09' },
  { id: 'saleor', name: 'Saleor Store', full: 'Saleor Demo Store', state: 'idle', cases: 10, pass: 3, fail: 7, code: '10' },
  { id: 'presta', name: 'PrestaShop', full: 'PrestaShop Demo 商店', state: 'idle', cases: 22, pass: 1, fail: 21, code: '11' },
  { id: 'demoblaze', name: 'DemoBlaze', full: 'DemoBlaze 核心流程测试', state: 'idle', cases: 16, pass: 11, fail: 5, code: '12' },
  { id: 'discourse', name: 'Discourse', full: 'Discourse Demo 核心流程测试', state: 'idle', cases: 14, pass: 8, fail: 6, code: '13' },
  { id: 'grafana', name: 'Grafana Play', full: 'Grafana Play 核心流程测试', state: 'idle', cases: 12, pass: 9, fail: 3, code: '14' },
  { id: 'blazedemo', name: 'BlazeDemo', full: 'BlazeDemo 机票预订', state: 'idle', cases: 7, pass: 5, fail: 2, code: '15' },
  { id: 'altoro', name: 'Altoro Mutual', full: 'Altoro Mutual 演示银行', state: 'idle', cases: 11, pass: 7, fail: 4, code: '16' },
  { id: 'internet', name: 'the-internet', full: 'the-internet 核心流程', state: 'idle', cases: 15, pass: 11, fail: 4, code: '17' },
  { id: 'practice', name: 'Practice', full: 'Practice Software Testing', state: 'idle', cases: 10, pass: 6, fail: 4, code: '18' },
  { id: 'orangehrm', name: 'OrangeHRM', full: 'OrangeHRM 开源版核心流程', state: 'idle', cases: 17, pass: 13, fail: 4, code: '19' },
  { id: 'reinplan', name: 'ReinPlan', full: 'ReinPlan 测试平台', state: 'idle', cases: 9, pass: 7, fail: 2, code: '20' },
  { id: 'saucedemo', name: 'SauceDemo', full: 'SauceDemo 核心流程测试', state: 'idle', cases: 8, pass: 6, fail: 2, code: '21' },
  { id: 'bookstack', name: 'BookStack', full: 'BookStack 核心流程测试', state: 'idle', cases: 13, pass: 10, fail: 3, code: '22' },
];

export const FONT = `Georgia, "Songti SC", "STSong", "Noto Serif CJK SC", "Times New Roman", serif`;
export const FONT_SANS = `"Avenir Next", "PingFang SC", "Hiragino Sans GB", "Helvetica Neue", sans-serif`;

export const STATUS_LABEL = { exec: '运行测试', session: '对话中', recent: '24h 活跃', idle: '空闲' };
export const STATUS_LABEL_EN = { exec: 'RUNNING', session: 'IN CHAT', recent: '24H ACTIVE', idle: 'IDLE' };
export const stateLabel = (p) => STATUS_LABEL[p.state] || p.state;
export const stateColor = (p, C) => C[p.state] || C.idle;
export const stateLabelEn = (p) => STATUS_LABEL_EN[p.state] || String(p.state || '').toUpperCase();
export const isActive = (p) => p.state === 'exec' || p.state === 'session';

/** Deterministic layout: three bowed rows across the front of the landmark (5 + 8 + 9 = 22 projects). */
export function ringLayout(H, opts = {}) {
   const rows = opts.rows || [
    { n: 5, xmax: 8.2, baseZ: 0.1, bow: 1.0 },
    { n: 8, xmax: 12.2, baseZ: 2.9, bow: 1.35 },
    { n: 9, xmax: 15.4, baseZ: 5.8, bow: 1.75 },
  ];
  const order = [...PROJECTS].sort((a, b) => a.cases - b.cases || a.id.localeCompare(b.id));
  const maxCases = Math.max(...PROJECTS.map((p) => p.cases));
  const rnd = P2.rng(opts.seed ?? 33);
  const items = [];
  let idx = 0;
  rows.forEach((row, ri) => {
    for (let k = 0; k < row.n; k += 1) {
      const p = order[idx++];
      if (!p) break;
      const f = row.n > 1 ? k / (row.n - 1) : 0.5;
      const x = -row.xmax + f * row.xmax * 2 + (rnd() - 0.5) * 0.5;
      const xn = Math.min(1, Math.abs(x) / row.xmax);
      const z = row.baseZ + row.bow * (1 - xn * xn) + (rnd() - 0.5) * 0.45;
      const ratio = Math.pow(p.cases / maxCases, 0.86);
      items.push({ p, x, z, ring: ri, angle: x, order: idx, ratio, scale: 0.82 + 0.36 * ratio });
    }
  });
  return { items, rings: rows, cz: 1.2, rowZ: (row, x) => row.baseZ + row.bow * (1 - Math.min(1, Math.abs(x) / row.xmax) ** 2), maxCases, byId: new Map(items.map((it) => [it.p.id, it])) };
}

/** Points helpers (y up, shape units). */
export function roundRectPts(x, y, w, h, r = 0.15, seg = 5) {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  const pts = [];
  const corners = [
    [x + w - rr, y + rr, -Math.PI / 2, 0],
    [x + w - rr, y + h - rr, 0, Math.PI / 2],
    [x + rr, y + h - rr, Math.PI / 2, Math.PI],
    [x + rr, y + rr, Math.PI, Math.PI * 1.5],
  ];
  for (const [cx, cy, a0, a1] of corners) {
    for (let i = 0; i <= seg; i += 1) {
      const a = a0 + ((a1 - a0) * i) / seg;
      pts.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr]);
    }
  }
  return pts;
}
export function ellipsePts(cx, cz, rx, rz, n = 48, rnd = Math.random, wobble = 0) {
  const ph = rnd() * 6.28;
  const out = [];
  for (let i = 0; i < n; i += 1) {
    const a = (i / n) * Math.PI * 2;
    const k = 1 + wobble * (Math.sin(a * 3 + ph) * 0.6 + Math.sin(a * 5 + ph * 2) * 0.4);
    out.push([cx + Math.cos(a) * rx * k, cz + Math.sin(a) * rz * k]);
  }
  return out;
}
export function starPts(cx, cy, r, points = 4, inner = 0.38) {
  const pts = [];
  for (let i = 0; i < points * 2; i += 1) {
    const a = (i / (points * 2)) * Math.PI * 2 + Math.PI / 2;
    const rr = i % 2 === 0 ? r : r * inner;
    pts.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr]);
  }
  return pts;
}

/** Grow a small 4-point star as a function filling on g. */
export function fillStar(g, cx, cy, r, points = 4, inner = 0.38) {
  g.beginPath();
  starPts(cx, cy, r, points, inner).forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
  g.closePath();
  g.fill();
}

/**
 * Print the project nameplate inside rect { x0, y0, x1, y1 } on a card whose base fill has already been laid.
 * 3-5 inks: card stock base, a status ribbon, ink lettering, a pass/fail gauge and cut-paper ribbon layers.
 */
export function paintPlaque(P, p, C, rect, opts = {}) {
  const { x0, y0, x1, y1 } = rect;
  const w = x1 - x0, h = y1 - y0, cx = (x0 + x1) / 2;
  const accent = opts.accent ?? stateColor(p, C);
  const core = opts.core ?? C.core;
  const ink = opts.ink ?? C.ink;
  const accentDeep = P2.shade(accent, -0.28);
  const accentLt = P2.mix(accent, core, 0.55);
  const ribbonH = h * 0.235;
  const padX = Math.max(0.1, w * 0.055);

  // status ribbon: a cut-paper strip across the top with the status word and the project code
  P.layer(roundRectPts(x0 + padX * 0.6, y1 - ribbonH - 0.05, w - padX * 1.2, ribbonH, ribbonH * 0.32),
    accent, { depth: 0.55, shadow: 0.8, lip: 0.8, shade: 0.7 });
  P.text(opts.statusText ?? stateLabel(p), x0 + padX + 0.02, y1 - 0.05 - ribbonH * 0.46, {
    size: ribbonH * 0.54, color: core, weight: 600, align: 'start', font: FONT, maxWidth: w * 0.6,
  });
  P.text(p.code, x1 - padX, y1 - 0.05 - ribbonH * 0.46, {
    size: ribbonH * 0.46, color: P2.rgba(core, 0.92), weight: 500, align: 'end', font: FONT,
  });

  // project name: one serif line, size fitted to the length
  const len = [...p.name].length;
  const nameSize = Math.min(h * 0.285, (w - padX * 2) / (len * 0.58 + 0.7));
  P.text(p.name, cx, y0 + h * 0.585, {
    size: nameSize, maxWidth: w - padX * 2, color: ink, weight: 700, font: FONT,
  });

  // left: cases, the data that sizes the piece
  const numY = y0 + h * 0.205;
  const numSize = h * 0.25;
  P.text(String(p.cases), x0 + padX, numY, { size: numSize, color: ink, weight: 700, italic: true, align: 'start', font: FONT });
  const numW = String(p.cases).length * numSize * 0.52;
  P.text('用例', x0 + padX + numW + 0.05, numY - h * 0.025, { size: h * 0.105, color: P2.rgba(ink, 0.8), weight: 600, align: 'start', font: FONT });

  // right: pass / fail gauge (track + pass arc + fail arc as cut-paper strips)
  const gx0 = x0 + w * 0.47;
  const gx1 = x1 - padX;
  const gw = gx1 - gx0;
  const barY = y0 + h * 0.135;
  const barH = Math.max(0.07, h * 0.085);
  P.layer(roundRectPts(gx0, barY, gw, barH, barH * 0.5), P2.mix(C.plaqueShade || C.plaque, ink, 0.2), { depth: 0.35, shadow: 0.45, lip: 0.35, shade: 0.4 });
  const total = Math.max(1, p.pass + p.fail);
  const pw = Math.max(0, Math.min(1, p.pass / total)) * gw;
  const fw = Math.max(0, Math.min(1, p.fail / total)) * gw;
  if (pw > 0.04) P.layer(roundRectPts(gx0, barY, pw, barH, barH * 0.5), C.pass, { depth: 0.35, shadow: 0.5, lip: 0.55, shade: 0.4 });
  if (fw > 0.04) P.layer(roundRectPts(gx0 + pw, barY, fw, barH, barH * 0.5), C.fail, { depth: 0.35, shadow: 0.5, lip: 0.55, shade: 0.4 });
  P.text(`通过 ${p.pass}  失败 ${p.fail}`, gx1, y0 + h * 0.305, {
    size: h * 0.098, color: P2.rgba(ink, 0.82), weight: 600, align: 'end', font: FONT,
  });

  // small printed star ornament in the bottom-right corner of the card's name row
  P.draw((g) => {
    g.fillStyle = P2.rgba(accentDeep, 0.5);
    fillStar(g, x0 + w * 0.29, y0 + h * 0.77, h * 0.035, 4, 0.35);
  });
}

/**
 * Printed celestial-chart ground, shared skeleton: washes -> torn chart plate -> degree ticks -> printed orbit rings
 * -> constellation lines between ring neighbours -> star drifts -> compass rose. World `extra` adds its own marks.
 */
export function printChartGround(T, layout, C, opts = {}) {
  const { g, ppu, X, Z, rnd, washes, torn, line, drifts } = T;
  const cx = opts.cx ?? 0, cz = opts.cz ?? layout.cz;
  const rx = opts.rx ?? 18.4, rz = opts.rz ?? 12.2;
  washes(opts.washes || C.wash);
  // chart plate: a large torn sheet with a pale fibrous fringe
  torn(ellipsePts(cx, cz, rx, rz, 96, rnd, 0.018), C.chart, C.chartFringe || P2.rgba(C.core, 0.55));
  // faint inner wash inside the plate
  if (opts.plateWash) torn(ellipsePts(cx, cz, rx * 0.93, rz * 0.92, 80, rnd, 0.03), P2.rgba(opts.plateWash, 0.5), 'rgba(0,0,0,0)');

  // printed orbit arcs (dashed) across the front rows + a big decorative orbit ring around the chart
  g.save();
  g.setLineDash([0.55 * ppu, 0.38 * ppu]);
  for (const row of layout.rings) {
    if (row.xmax == null) continue;
    g.strokeStyle = P2.rgba(C.line, opts.ringAlpha ?? 0.5);
    g.lineWidth = 0.065 * ppu;
    g.beginPath();
    for (let i = 0; i <= 60; i += 1) {
      const x = (-1.08 + 2.16 * (i / 60)) * row.xmax;
      const xn = Math.min(1.02, Math.abs(x) / row.xmax);
      const z = row.baseZ + row.bow * (1 - xn * xn);
      if (i === 0) g.moveTo(X(x), Z(z)); else g.lineTo(X(x), Z(z));
    }
    g.stroke();
  }
  if (opts.outerRing !== false) {
    g.strokeStyle = P2.rgba(C.line, 0.35);
    g.lineWidth = 0.06 * ppu;
    g.beginPath();
    g.ellipse(X(cx), Z(cz + 1.6), 17.2 * ppu, 11.4 * ppu, 0, 0.12, Math.PI - 0.12);
    g.stroke();
  }
  g.restore();
  for (let i = 0; i < 96; i += 1) {
    const a = (i / 96) * Math.PI * 2;
    const r1 = i % 8 === 0 ? 0.955 : i % 4 === 0 ? 0.972 : 0.985;
    line([[cx + Math.cos(a) * rx * r1, cz + Math.sin(a) * rz * r1], [cx + Math.cos(a) * rx * 0.998, cz + Math.sin(a) * rz * 0.998]], 0.055, P2.rgba(C.line, 0.72));
  }
  // cross axes
  line([[cx - rx, cz], [cx + rx, cz]], 0.045, P2.rgba(C.line, 0.34));
  line([[cx, cz - rz], [cx, cz + rz]], 0.045, P2.rgba(C.line, 0.34));
  // faint outer degree ring
  g.save();
  g.strokeStyle = P2.rgba(C.line, 0.4);
  g.lineWidth = 0.055 * ppu;
  g.beginPath();
  g.ellipse(X(cx), Z(cz), rx * 0.955 * ppu, rz * 0.955 * ppu, 0, 0, Math.PI * 2);
  g.stroke();
  g.restore();

  // constellation lines: neighbouring projects on the same printed ring
  const rings = layout.items.reduce((m, it) => { (m[it.ring] = m[it.ring] || []).push(it); return m; }, {});
  for (const list of Object.values(rings)) {
    list.sort((a, b) => a.angle - b.angle);
    for (let i = 0; i < list.length; i += 1) {
      if (i === list.length - 1) break;
      const a = list[i], b = list[i + 1];
      line([[a.x, a.z], [b.x, b.z]], 0.06, P2.rgba(C.line, opts.linkAlpha ?? 0.34));
    }
  }
  // small printed stars gathered in drifts over the chart plate
  const starArea = rx * rz * 2.6;
  for (let i = 0; i < starArea * 0.55; i += 1) {
    const a = rnd() * Math.PI * 2, r = Math.sqrt(rnd()) * 0.93;
    const x = cx + Math.cos(a) * rx * r, z = cz + Math.sin(a) * rz * r;
    const px = X(x), pz = Z(z);
    const big = rnd() < 0.07;
    g.save();
    g.globalAlpha = 0.25 + rnd() * 0.55;
    g.fillStyle = C.star;
    if (big) {
      const s = (0.18 + rnd() * 0.2) * ppu;
      g.beginPath();
      g.moveTo(px, pz - s); g.quadraticCurveTo(px, pz, px + s, pz); g.quadraticCurveTo(px, pz, px, pz + s);
      g.quadraticCurveTo(px, pz, px - s, pz); g.quadraticCurveTo(px, pz, px, pz - s); g.fill();
    } else {
      g.beginPath(); g.arc(px, pz, (0.03 + rnd() * 0.05) * ppu, 0, Math.PI * 2); g.fill();
    }
    g.restore();
  }
  // compass rose
  if (opts.compass !== false) {
    const [ox, oz] = opts.compassAt || [cx - rx * 0.8, cz + rz * 0.62];
    const R = opts.compassR || 1.55;
    g.save();
    g.strokeStyle = P2.rgba(C.line, 0.7); g.lineWidth = 0.055 * ppu;
    g.beginPath(); g.ellipse(X(ox), Z(oz), R * ppu, R * 0.92 * ppu, 0, 0, Math.PI * 2); g.stroke();
    g.beginPath(); g.ellipse(X(ox), Z(oz), R * 0.86 * ppu, R * 0.79 * ppu, 0, 0, Math.PI * 2); g.stroke();
    for (let i = 0; i < 8; i += 1) {
      const a = (i / 8) * Math.PI * 2;
      const len = i % 2 === 0 ? R * 0.78 : R * 0.4;
      const w = i % 2 === 0 ? 0.16 : 0.11;
      const tip = [ox + Math.cos(a) * len, oz + Math.sin(a) * len * 0.92];
      const s1 = [ox + Math.cos(a + Math.PI / 2) * w, oz + Math.sin(a + Math.PI / 2) * w * 0.92];
      const s2 = [ox + Math.cos(a - Math.PI / 2) * w, oz + Math.sin(a - Math.PI / 2) * w * 0.92];
      g.fillStyle = i % 2 === 0 ? C.line : P2.rgba(C.line, 0.55);
      g.beginPath(); g.moveTo(X(tip[0]), Z(tip[1])); g.lineTo(X(s1[0]), Z(s1[1])); g.lineTo(X(ox), Z(oz)); g.lineTo(X(s2[0]), Z(s2[1])); g.closePath(); g.fill();
    }
    g.fillStyle = C.core;
    g.beginPath(); g.arc(X(ox), Z(oz), 0.12 * ppu, 0, Math.PI * 2); g.fill();
    g.fillStyle = P2.rgba(C.core, 0.9);
    g.font = `600 ${Math.round(0.42 * ppu)}px ${FONT}`;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('N', X(ox), Z(oz - R * 1.08));
    g.restore();
  }
  if (opts.extra) opts.extra(T, { cx, cz, rx, rz });
}

/** Scatter small printed marks in drifts (helper for world extra ground art). */
export function scatterMarks(T, count, area, fn) {
  const { rnd } = T;
  for (let i = 0; i < count; i += 1) {
    const x = area.x0 + rnd() * (area.x1 - area.x0);
    const z = area.z0 + rnd() * (area.z1 - area.z0);
    fn(x, z, rnd, i);
  }
}

/** Tiny paper tag overlay: keep each demo's print tag aligned with the letterboxed canvas frame. */
export function mountUI() {
  const ui = document.getElementById('paper-ui');
  const canvas = document.querySelector('body > canvas');
  if (!ui || !canvas) return;
  const align = () => {
    const r = canvas.getBoundingClientRect();
    if (!r.width) return;
    Object.assign(ui.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
  };
  new ResizeObserver(align).observe(canvas);
  addEventListener('resize', align);
  align();
  requestAnimationFrame(align);
  setTimeout(align, 300);
}

/** Apply palette to the HTML tag legend + paper sheet colours. */
export function paintUITheme(C) {
  const s = document.documentElement.style;
  for (const k of ['exec', 'session', 'recent', 'idle', 'pass', 'fail', 'ink', 'core', 'cream']) {
    if (C[k]) s.setProperty(`--c-${k}`, C[k]);
  }
  if (C.ink) s.setProperty('--tag-ink', C.ink);
  if (C.core) s.setProperty('--tag-core', C.core);
  if (C.tagPaper) s.setProperty('--tag-paper', C.tagPaper);
}

/**
 * Shared helper: a printed "star point" card top? No: worlds draw their own subject silhouettes.
 * A soft round shadow printed under a big piece helps anchor it; call inside a ground print when needed.
 */

/** A generic slotted pine cross for night/day forests; palette colours from C, height in units. */
export function buildTierPine(H, C, x, z, rng, opts = {}) {
  const D = P2.draw2;
  const h = opts.h ?? (5.2 + rng() * 2.6);
  const w = h * (0.56 + rng() * 0.08);
  const tiers = opts.tiers ?? 4;
  const dark = opts.dark ?? C.pineDark ?? '#263f3a';
  const mid = opts.mid ?? C.pine ?? '#3f6b5c';
  const light = opts.light ?? C.pineLight ?? '#7ea98a';
  const trunkC = opts.trunk ?? C.trunk ?? '#7a5236';
  // stacked scalloped tiers via drawing, largest at bottom
  const pts = P2.fromDrawing((g) => {
    D.rect(g, -w * 0.075, 0, w * 0.15, h * 0.25, 0.03);
    for (let k = 0; k < tiers; k += 1) {
      const f = 1 - k / (tiers + 0.35);
      const y0 = h * (0.16 + k * 0.19);
      const tw = w * f * 0.55;
      const th = h * (0.34 - k * 0.025);
      // a chunky tier: three rounded lobes each side and a pointed tip
      D.poly(g, [[-tw, y0], [-tw * 0.62, y0 + th * 0.42], [-tw * 0.3, y0 + th * 0.38], [-tw * 0.12, y0 + th * 0.8], [0, y0 + th], [tw * 0.12, y0 + th * 0.8], [tw * 0.3, y0 + th * 0.38], [tw * 0.62, y0 + th * 0.42], [tw, y0]]);
      D.rect(g, -tw * 0.62, y0 + th * 0.1, tw * 1.24, th * 0.25, 0.08);
    }
  }, { w: w + 0.2, h: h + 0.1, res: 60, name: 'pine' });
  const clean = P2.roughen(pts, rng, { amp: 0.01, step: 0.05 }).map(([px, py]) => [px, py < 0.04 ? 0 : py]);
  const paint = (P) => {
    const { box } = P;
    P.gradient(P2.shade(mid, 0.06), P2.shade(dark, -0.08), 0.35);
    P.felt(0.6);
    // tiers: overlapping layered bands printed bottom up; each has a pale lower edge, then needle marks
    for (let k = 0; k < tiers; k += 1) {
      const y0 = box.y0 + h * (0.16 + k * 0.19);
      const th = h * (0.34 - k * 0.025);
      const tw = w * (1 - k / (tiers + 0.35)) * 0.55;
      const tierPts = [[-tw, y0], [-tw * 0.62, y0 + th * 0.42], [-tw * 0.3, y0 + th * 0.38], [-tw * 0.12, y0 + th * 0.8], [0, y0 + th], [tw * 0.12, y0 + th * 0.8], [tw * 0.3, y0 + th * 0.38], [tw * 0.62, y0 + th * 0.42], [tw, y0]];
      const tone = k % 2 === 0 ? mid : P2.mix(mid, light, 0.22);
      P.layer(tierPts, tone, { rim: 0.55, shadow: 0.7, lip: 0.45, depth: 0.8 });
      P.marks('tick', { color: P2.shade(dark, -0.25), alpha: 0.45, size: 0.09, density: 0.8, region: { x0: -tw * 0.8, x1: tw * 0.8, y0: y0 + th * 0.15, y1: y0 + th * 0.7 }, angle: 0.35 });
      P.marks('tick', { color: P2.rgba(light, 0.6), alpha: 0.45, size: 0.08, density: 0.6, region: { x0: -tw * 0.7, x1: tw * 0.7, y0: y0 + th * 0.2, y1: y0 + th * 0.72 }, angle: -0.35 });
    }
    // trunk tab over the bottom
    P.layer(P2.roughen([[ -w * 0.07, 0], [w * 0.07, 0], [w * 0.05, h * 0.2], [-w * 0.05, h * 0.2]], rng, { amp: 0.004, step: 0.04 }), trunkC, { depth: 0.7, lip: 0.5 });
  };
  return H.popup(clean, paint, { x, z, cross: true, sway: opts.sway ?? 0.4, scale: opts.scale ?? 1, solid: 0.6 * (opts.scale ?? 1) });
}

/** A chunky layered rock card (mound) for dressing. */
export function buildRock(H, C, x, z, rng, opts = {}) {
  const w = opts.w ?? 2.4 + rng() * 1.8;
  const h = w * (0.5 + rng() * 0.12);
  const col = opts.col ?? C.stone ?? '#93a0bb';
  const pts = P2.roughen(P2.shape.mound(rng, { w, h, lobes: 4, depth: 0.1 }), rng, { amp: 0.012 });
  const paint = (P) => {
    P.gradient(P2.shade(col, 0.12), P2.shade(col, -0.18), 0.5);
    P.felt(0.6);
    P.layer((g) => { g.fillStyle = P2.shade(col, -0.26); g.beginPath(); g.moveTo(-w * 0.42, 0); g.lineTo(-w * 0.16, h * 0.78); g.lineTo(w * 0.12, h * 0.55); g.lineTo(w * 0.05, 0); g.closePath(); g.fill(); }, P2.shade(col, -0.26), { lip: 0.5, depth: 0.8 });
    P.layer((g) => { g.fillStyle = P2.shade(col, 0.2); g.beginPath(); g.moveTo(-w * 0.12, h * 0.86); g.lineTo(w * 0.34, h * 0.62); g.lineTo(w * 0.42, 0); g.lineTo(w * 0.1, 0); g.closePath(); g.fill(); }, P2.shade(col, 0.2), { lip: 0.6, depth: 0.8 });
    P.marks('tick', { color: P2.shade(col, -0.45), alpha: 0.32, size: 0.06, density: 0.5 });
    P.innerShade(P2.shade(col, -0.6), { alpha: 0.32, blurPx: 7 });
  };
  return H.popup(pts, paint, { x, z, yaw: (rng() - 0.5) * 0.5, scale: opts.scale ?? 1, solid: 0.6 * (opts.scale ?? 1), sway: 0 });
}

/** A low paper bush / mound. */
export function buildBush(H, C, x, z, rng, opts = {}) {
  const w = opts.w ?? 2.6 + rng() * 1.6;
  const h = w * (0.42 + rng() * 0.08);
  const col = opts.col ?? C.bush ?? '#4b7a62';
  const accent = opts.accent ?? C.accent ?? '#e0a84a';
  const pts = P2.roughen(P2.shape.mound(rng, { w, h, lobes: 6 + Math.floor(rng() * 3), depth: 0.2 }), rng, { amp: 0.011 });
  const paint = (P) => {
    P.gradient(P2.shade(col, 0.1), P2.shade(col, -0.16), 0.4);
    P.felt(0.65);
    P.layer(P2.roughen(P2.shape.mound(rng, { w: w * 0.68, h: h * 0.68, lobes: 5, depth: 0.14 }), rng, { amp: 0.008 }).map(([px, py]) => [px, py + h * 0.06]), P2.mix(col, C.core || '#fff3d8', 0.22), { lip: 0.8, shadow: 0.9, depth: 0.8 });
    // leaf marks + berries in the accent colour
    P.marks('leaf', { color: P2.shade(col, -0.3), alpha: 0.55, size: 0.11, density: 0.7 });
    P.marks('leaf', { color: P2.mix(col, C.core || '#fff3d8', 0.5), alpha: 0.5, size: 0.085, density: 0.5, angle: 0.6 });
    for (let i = 0; i < 6; i += 1) {
      const bx = (rng() - 0.5) * w * 0.62, by = h * (0.22 + rng() * 0.45), r = h * 0.06;
      P.layer((g) => { g.beginPath(); g.arc(bx, by, r, 0, Math.PI * 2); g.fill(); }, accent, { depth: 0.45, lip: 0.7, shadow: 0.6 });
    }
    P.innerShade(P2.shade(col, -0.55), { alpha: 0.3, blurPx: 7 });
  };
  return H.popup(pts, paint, { x, z, yaw: (rng() - 0.5) * 0.4, scale: opts.scale ?? 1, solid: 0.5 * (opts.scale ?? 1), sway: 0.3 });
}

/** A low cut-paper tuft of grass / flowers. */
export function buildTuft(H, C, x, z, rng, opts = {}) {
  const w = opts.w ?? 1.5 + rng() * 0.8;
  const h = opts.h ?? 1.0 + rng() * 0.4;
  const col = opts.col ?? C.tuft ?? '#587c68';
  const accent = opts.accent ?? C.accent ?? '#e0a84a';
  const pts = P2.roughen(P2.shape.mound(rng, { w, h, lobes: 6 + Math.floor(rng() * 3), depth: 0.42 }), rng, { amp: 0.01 });
  const paint = (P) => {
    P.gradient(P2.shade(col, 0.12), P2.shade(col, -0.15), 0.4);
    P.felt(0.6);
    P.marks('tick', { color: P2.shade(col, -0.35), alpha: 0.5, size: 0.12, density: 0.9 });
    if (opts.flowers !== false) {
      for (let i = 0; i < 3; i += 1) {
        const bx = (rng() - 0.5) * w * 0.55, by = h * (0.55 + rng() * 0.3), r = h * 0.075;
        P.layer((g) => { for (let k = 0; k < 5; k += 1) { const a = (k / 5) * Math.PI * 2; g.beginPath(); g.ellipse(bx + Math.cos(a) * r, by + Math.sin(a) * r, r * 0.75, r * 0.45, a, 0, Math.PI * 2); g.fill(); } }, accent, { depth: 0.4, lip: 0.7, shadow: 0.6 });
      }
    }
    P.innerShade(P2.shade(col, -0.55), { alpha: 0.3, blurPx: 6 });
  };
  return H.popup(pts, paint, { x, z, yaw: (rng() - 0.5) * 0.6, scale: opts.scale ?? 1, sway: 0.45 });
}

/** Scatter clusters of themed pieces into the frame, keeping clear of project bases and a keepOut callback. */
export function scatterDressing(H, { rng, avoid, kinds, spacing = 3.4, groupMin = 2, groupMax = 4, res = 1, zone = null }) {
  const used = new Map();
  const x0 = -24, x1 = 24, z0 = -20, z1 = 14;
  const placed = [];
  for (let gz = z0; gz <= z1; gz += spacing) {
    for (let gx = x0; gx <= x1; gx += spacing) {
      const x = gx + (rng() - 0.5) * spacing * 0.7;
      const z = gz + (rng() - 0.5) * spacing * 0.7;
      if (!H.inFrame(x, z, 0.04, 1)) continue;
      if (zone && !zone(x, z)) continue;
      if (avoid(x, z, 2.1)) continue;
      if (placed.some(([px, pz]) => Math.hypot(x - px, z - pz) < spacing * 0.92)) continue;
      placed.push([x, z]);
      const n = groupMin + Math.floor(rng() * (groupMax - groupMin + 1));
      const picks = [];
      for (let k = 0; k < n; k += 1) {
        const cand = kinds[Math.floor(rng() * kinds.length)];
        if (!cand) continue;
        // at most 2 of the same kind in a group, and prefer not to repeat globally more than a few times
        if (picks.filter((p) => p.name === cand.name).length >= 1) continue;
        if ((used.get(cand.name) || 0) > 5 && rng() < 0.65) continue;
        picks.push(cand);
      }
      const cx = x + (rng() - 0.5) * 1.4;
      const cz = z + (rng() - 0.35) * 1.2;
      picks.forEach((kind, i) => {
        const a = (i / Math.max(1, picks.length)) * Math.PI * 2 + rng();
        const rr = i === 0 ? 0 : 0.7 + rng() * 1.1;
        const px = cx + Math.cos(a) * rr, pz = cz + Math.sin(a) * rr * 0.7;
        if (avoid(px, pz, 1.3)) return;
        if (!H.inFrame(px, pz, 0.02, 1)) return;
        used.set(kind.name, (used.get(kind.name) || 0) + 1);
        kind.build(px, pz, rng, { res });
      });
    }
  }
}

/** Big, blurred silhouette cards overlapping the bottom edge of the frame (miniature scale cue). */
export function foregroundCards(H, kinds, rng) {
  const slots = [[-1.02, 4.6, 1.9], [-0.45, 6.2, 1.75], [0.18, 5.4, 1.85], [0.7, 6.8, 2.0], [1.06, 4.8, 1.75]];
  slots.forEach(([sx, dz, s], i) => {
    const p = H.groundAt(sx, -1.03);
    if (!p) return;
    const kind = kinds[i % kinds.length];
    kind.build(p.x + (rng() - 0.5) * 1.2, p.z + dz, rng, { res: 0.75, scale: s });
  });
}

/** Standard paper-tag legend data (labels in HTML, colors from palette C). */
export function legendHTML(C) {
  return [
    ['exec', '运行测试'], ['session', '对话中'], ['recent', '24h 活跃'], ['idle', '空闲'],
  ].map(([k, label]) => `<span><i style="background:${C[k]}"></i>${label}</span>`).join('');
}
