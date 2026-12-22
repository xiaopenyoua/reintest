// 星光果园 · Papercraft orchard scene for the dashboard project constellation.
// Ported from docs/design-demos/papercraft-star-map/world-10-starfruit-orchard.js and driven by real DashboardProject data.
import * as THREE from "three";
import * as P2 from "./papercraft/lib/paperkit-2d.js";
import { createHarness, MOODS } from "./papercraft/harness.js";
import { createLife } from "./papercraft/lib/paper-life.js";

const D = P2.draw2;

export const ORCHARD_FONT = `Georgia, "Songti SC", "STSong", "Noto Serif CJK SC", "Times New Roman", serif`;

const STATUS_LABEL = { exec: "运行测试", session: "对话中", recent: "24h 活跃", idle: "空闲" };
const isActiveState = (state) => state === "exec" || state === "session";

const LIGHT = {
  ground: "#e4e3da",
  wash: ["#ecebe2", "#dfe3e2", "#e7e3e0", "#dce3e6", "#eae8de"],
  chart: "#f4f1e7",
  chartFringe: "rgba(255,253,245,0.88)",
  line: "#6e809c",
  star: "#3f6ec0",
  ink: "#2e3a52",
  core: "#fcf9ef",
  cream: "#f3ecd9",
  exec: "#0f8fa3", session: "#6d4fc4", recent: "#2f62c9", idle: "#7e8dac",
  pass: "#3f9275", fail: "#c85a6e",
  plaque: "#f8f3e5", plaqueShade: "#ded5c1",
  wood: "#a8835c", woodDark: "#705436", woodLight: "#d8bb90",
  stone: "#a8afbd", stoneDark: "#606a7e", stoneLight: "#d8dce5",
  leaf: "#5d8a7c", leafDark: "#3c655c", leafLight: "#98b9ab", leafBlue: "#5f8497",
  barn: "#f1e7d1", barnShade: "#dccfb4", roof: "#5b6fa3", roofDark: "#3f517f", roofLight: "#8b9dc7",
  fruitCyan: "#2aa3b6", fruitViolet: "#7a5fd6", fruitBlue: "#4478d6", fruitCream: "#f2e3b8",
  pane: "#ffdc96", paneDim: "#bda678",
  paperGold: "#d9ab5e",
  surround: "#d4d2c8",
  tagPaper: "#f5efe0",
};

const DARK = {
  ground: "#2b3154",
  wash: ["#363c66", "#2f3560", "#3c396a", "#293158", "#343a62"],
  chart: "#3f4776",
  chartFringe: "rgba(198,206,244,0.4)",
  line: "#bcc8e8",
  star: "#f6e8bd",
  ink: "#27223a",
  core: "#fbf4e2",
  cream: "#f1e3c2",
  exec: "#24a0b6", session: "#8364dd", recent: "#4d7edf", idle: "#7e8ab0",
  pass: "#54a685", fail: "#d9667a",
  plaque: "#f6edd8", plaqueShade: "#d5c7aa",
  wood: "#9a7350", woodDark: "#5e4533", woodLight: "#caa478",
  stone: "#9ea5c2", stoneDark: "#585f80", stoneLight: "#cdd3e8",
  leaf: "#3f6c78", leafDark: "#274d58", leafLight: "#7aa8b2", leafBlue: "#4f7888",
  barn: "#efe2cb", barnShade: "#d6c6a8", roof: "#5668a8", roofDark: "#39477c", roofLight: "#8294cc",
  fruitCyan: "#4fc4d6", fruitViolet: "#a98ef5", fruitBlue: "#79a4f2", fruitCream: "#f2e3b8",
  pane: "#ffe0a0", paneDim: "#8d7f78",
  paperGold: "#e6b86a",
  surround: "#171a2e",
  tagPaper: "#f2e5c6",
};

// ---------------------------------------------------------------- data mapping + layout
export function mapProjects(projects) {
  return (projects || []).map((project, index) => {
    const reasons = Array.isArray(project.activeReasons) ? project.activeReasons : [];
    const hasExecution = reasons.includes("execution") || Boolean(project.activeExecution);
    const hasSession = reasons.includes("session") || Number(project.activeSessionCount || 0) > 0;
    const state = hasExecution
      ? "exec"
      : hasSession
        ? "session"
        : project.activityState === "recent"
          ? "recent"
          : "idle";
    const latest = project.latestRun && project.latestRun.progress ? project.latestRun.progress : null;
    const pass = Math.max(0, Math.round(Number(latest && latest.passed) || 0));
    const fail = Math.max(0, Math.round(Number(latest && latest.failed) || 0));
    const total = Math.max(0, Math.round(Number(latest && latest.total) || pass + fail));
    return {
      id: project.id,
      name: String(project.name || "未命名项目"),
      state,
      cases: Math.max(0, Math.round(Number(project.caseCount) || 0)),
      pass,
      fail,
      hasRun: total > 0,
      code: String(index + 1).padStart(2, "0"),
      project,
    };
  });
}

function rowSpecs(n) {
  if (n <= 0) return [];
  if (n <= 5) return [{ n, baseZ: 0.1, bow: 1.0, xmax: Math.max(3.6, (n - 1) * 2.05 + 2.1) }];
  if (n <= 12) {
    const n0 = Math.max(1, Math.round(n * 0.42));
    const n1 = n - n0;
    return [
      { n: n0, baseZ: 0.2, bow: 1.0, xmax: Math.min(11.0, Math.max(3.4, (n0 - 1) * 2.0 + 2.2)) },
      { n: n1, baseZ: 2.9, bow: 1.4, xmax: Math.min(14.0, Math.max(3.8, (n1 - 1) * 2.0 + 2.4)) },
    ];
  }
  const n0 = Math.max(1, Math.round((n * 5) / 22));
  let n1 = Math.max(1, Math.round((n * 8) / 22));
  let n2 = n - n0 - n1;
  if (n2 < 1) {
    n2 = 1;
    n1 = Math.max(1, n - n0 - n2);
  }
  return [
    { n: n0, baseZ: 0.1, bow: 1.0, xmax: Math.min(8.2, Math.max(4.0, (n0 - 1) * 1.95 + 2.2)) },
    { n: n1, baseZ: 2.9, bow: 1.35, xmax: Math.min(12.2, Math.max(4.5, (n1 - 1) * 1.9 + 2.2)) },
    { n: n2, baseZ: 5.8, bow: 1.75, xmax: Math.min(15.4, Math.max(5.0, (n2 - 1) * 1.85 + 2.2)) },
  ];
}

export function orchardLayout(items) {
  const rows = rowSpecs(items.length);
  const order = [...items].sort((a, b) => a.cases - b.cases || a.id.localeCompare(b.id));
  const maxCases = Math.max(1, ...items.map((it) => it.cases));
  const rnd = P2.rng(33);
  const placed = [];
  let idx = 0;
  rows.forEach((row, ri) => {
    for (let k = 0; k < row.n; k += 1) {
      const item = order[idx];
      idx += 1;
      if (!item) break;
      const f = row.n > 1 ? k / (row.n - 1) : 0.5;
      const jitterX = row.n > 1 ? (rnd() - 0.5) * 0.42 : 0;
      const x = -row.xmax + f * row.xmax * 2 + jitterX;
      const xn = Math.min(1, Math.abs(x) / row.xmax);
      const z = row.baseZ + row.bow * (1 - xn * xn) + (row.n > 1 ? (rnd() - 0.5) * 0.38 : 0);
      const ratio = Math.pow(item.cases / maxCases, 0.86);
      const boost = items.length <= 2 ? 1.36 : items.length <= 5 ? 1.18 : items.length <= 9 ? 1.08 : 1;
      placed.push({
        ...item,
        x,
        z,
        ring: ri,
        order: idx,
        ratio,
        scale: (0.82 + 0.36 * ratio) * boost,
      });
    }
  });
  const signature = placed.map((it) => `${it.id}:${it.cases}:${it.scale.toFixed(3)}:${it.x.toFixed(2)}:${it.z.toFixed(2)}`).join("|");
  return { items: placed, rows, maxCases, byId: new Map(placed.map((it) => [it.id, it])), signature };
}

// ---------------------------------------------------------------- shared paper helpers (from demo core.js)
function stateColor(item, C) {
  return C[item.state] || C.idle;
}

function shortName(name) {
  const chars = Array.from(String(name || ""));
  let width = 0;
  const out = [];
  for (const ch of chars) {
    const w = /[⺀-鿿＀-￯]/.test(ch) ? 1 : 0.58;
    if (width + w > 15.2) {
      out.push("…");
      break;
    }
    out.push(ch);
    width += w;
  }
  return out.join("") || "未命名项目";
}

function roundRectPts(x, y, w, h, r = 0.15, seg = 5) {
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

function ellipsePts(cx, cz, rx, rz, n = 48, rnd = Math.random, wobble = 0) {
  const ph = rnd() * 6.28;
  const out = [];
  for (let i = 0; i < n; i += 1) {
    const a = (i / n) * Math.PI * 2;
    const k = 1 + wobble * (Math.sin(a * 3 + ph) * 0.6 + Math.sin(a * 5 + ph * 2) * 0.4);
    out.push([cx + Math.cos(a) * rx * k, cz + Math.sin(a) * rz * k]);
  }
  return out;
}

function starPts(cx, cy, r, points = 4, inner = 0.38) {
  const pts = [];
  for (let i = 0; i < points * 2; i += 1) {
    const a = (i / (points * 2)) * Math.PI * 2 + Math.PI / 2;
    const rr = i % 2 === 0 ? r : r * inner;
    pts.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr]);
  }
  return pts;
}

function fillStar(g, cx, cy, r, points = 4, inner = 0.38) {
  g.beginPath();
  starPts(cx, cy, r, points, inner).forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
  g.closePath();
  g.fill();
}

function paintPlaque(P, item, C, rect) {
  const { x0, y0, x1, y1 } = rect;
  const w = x1 - x0;
  const h = y1 - y0;
  const cx = (x0 + x1) / 2;
  const accent = stateColor(item, C);
  const core = C.core;
  const ink = C.ink;
  const accentDeep = P2.shade(accent, -0.28);
  const ribbonH = h * 0.235;
  const padX = Math.max(0.1, w * 0.055);

  P.layer(
    roundRectPts(x0 + padX * 0.6, y1 - ribbonH - 0.05, w - padX * 1.2, ribbonH, ribbonH * 0.32),
    accent,
    { depth: 0.55, shadow: 0.8, lip: 0.8, shade: 0.7 },
  );
  P.text(STATUS_LABEL[item.state] || item.state, x0 + padX + 0.02, y1 - 0.05 - ribbonH * 0.46, {
    size: ribbonH * 0.54, color: core, weight: 600, align: "start", font: ORCHARD_FONT, maxWidth: w * 0.6,
  });
  P.text(item.code, x1 - padX, y1 - 0.05 - ribbonH * 0.46, {
    size: ribbonH * 0.46, color: P2.rgba(core, 0.92), weight: 500, align: "end", font: ORCHARD_FONT,
  });

  const label = shortName(item.name);
  let textWidth = 0;
  for (const ch of Array.from(label)) textWidth += /[⺀-鿿＀-￯]/.test(ch) ? 1 : 0.58;
  const nameSize = Math.min(h * 0.285, (w - padX * 2) / (textWidth + 0.6));
  P.text(label, cx, y0 + h * 0.585, {
    size: nameSize, maxWidth: w - padX * 2, color: ink, weight: 700, font: ORCHARD_FONT,
  });

  const numY = y0 + h * 0.205;
  const numSize = h * 0.25;
  P.text(String(item.cases), x0 + padX, numY, { size: numSize, color: ink, weight: 700, italic: true, align: "start", font: ORCHARD_FONT });
  const numW = String(item.cases).length * numSize * 0.52;
  P.text("用例", x0 + padX + numW + 0.05, numY - h * 0.025, { size: h * 0.105, color: P2.rgba(ink, 0.8), weight: 600, align: "start", font: ORCHARD_FONT });

  const gx0 = x0 + w * 0.47;
  const gx1 = x1 - padX;
  const gw = gx1 - gx0;
  const barY = y0 + h * 0.135;
  const barH = Math.max(0.07, h * 0.085);
  P.layer(roundRectPts(gx0, barY, gw, barH, barH * 0.5), P2.mix(C.plaqueShade || C.plaque, ink, 0.2), { depth: 0.35, shadow: 0.45, lip: 0.35, shade: 0.4 });
  if (item.hasRun) {
    const total = Math.max(1, item.pass + item.fail);
    const pw = Math.max(0, Math.min(1, item.pass / total)) * gw;
    const fw = Math.max(0, Math.min(1, item.fail / total)) * gw;
    if (pw > 0.04) P.layer(roundRectPts(gx0, barY, pw, barH, barH * 0.5), C.pass, { depth: 0.35, shadow: 0.5, lip: 0.55, shade: 0.4 });
    if (fw > 0.04) P.layer(roundRectPts(gx0 + pw, barY, fw, barH, barH * 0.5), C.fail, { depth: 0.35, shadow: 0.5, lip: 0.55, shade: 0.4 });
  }
  P.text(item.hasRun ? `通过 ${item.pass}  失败 ${item.fail}` : "暂无运行", gx1, y0 + h * 0.305, {
    size: h * 0.098, color: P2.rgba(ink, 0.82), weight: 600, align: "end", font: ORCHARD_FONT,
  });

  P.draw((g) => {
    g.fillStyle = P2.rgba(accentDeep, 0.5);
    fillStar(g, x0 + w * 0.29, y0 + h * 0.77, h * 0.035, 4, 0.35);
  });
}

function printChartGround(T, layout, C, opts = {}) {
  const { g, ppu, X, Z, rnd, washes, torn, line } = T;
  const cx = opts.cx ?? 0;
  const cz = opts.cz ?? 0.9;
  const rx = opts.rx ?? 18.4;
  const rz = opts.rz ?? 12.2;
  washes(opts.washes || C.wash);
  torn(ellipsePts(cx, cz, rx, rz, 96, rnd, 0.018), C.chart, C.chartFringe || P2.rgba(C.core, 0.55));
  if (opts.plateWash) torn(ellipsePts(cx, cz, rx * 0.93, rz * 0.92, 80, rnd, 0.03), P2.rgba(opts.plateWash, 0.5), "rgba(0,0,0,0)");

  g.save();
  g.setLineDash([0.55 * ppu, 0.38 * ppu]);
  for (const row of layout.rows) {
    if (row.xmax == null) continue;
    g.strokeStyle = P2.rgba(C.line, opts.ringAlpha ?? 0.5);
    g.lineWidth = 0.065 * ppu;
    g.beginPath();
    for (let i = 0; i <= 60; i += 1) {
      const x = (-1.08 + 2.16 * (i / 60)) * row.xmax;
      const xn = Math.min(1.02, Math.abs(x) / row.xmax);
      const z = row.baseZ + row.bow * (1 - xn * xn);
      if (i === 0) g.moveTo(X(x), Z(z));
      else g.lineTo(X(x), Z(z));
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
    line(
      [[cx + Math.cos(a) * rx * r1, cz + Math.sin(a) * rz * r1], [cx + Math.cos(a) * rx * 0.998, cz + Math.sin(a) * rz * 0.998]],
      0.055,
      P2.rgba(C.line, 0.72),
    );
  }
  line([[cx - rx, cz], [cx + rx, cz]], 0.045, P2.rgba(C.line, 0.34));
  line([[cx, cz - rz], [cx, cz + rz]], 0.045, P2.rgba(C.line, 0.34));
  g.save();
  g.strokeStyle = P2.rgba(C.line, 0.4);
  g.lineWidth = 0.055 * ppu;
  g.beginPath();
  g.ellipse(X(cx), Z(cz), rx * 0.955 * ppu, rz * 0.955 * ppu, 0, 0, Math.PI * 2);
  g.stroke();
  g.restore();

  const rows = layout.items.reduce((m, it) => {
    (m[it.ring] = m[it.ring] || []).push(it);
    return m;
  }, {});
  for (const list of Object.values(rows)) {
    list.sort((a, b) => a.x - b.x);
    for (let i = 0; i < list.length - 1; i += 1) {
      const a = list[i];
      const b = list[i + 1];
      line([[a.x, a.z], [b.x, b.z]], 0.06, P2.rgba(C.line, opts.linkAlpha ?? 0.34));
    }
  }
  const starArea = rx * rz * 2.6;
  for (let i = 0; i < starArea * 0.55; i += 1) {
    const a = rnd() * Math.PI * 2;
    const r = Math.sqrt(rnd()) * 0.93;
    const x = cx + Math.cos(a) * rx * r;
    const z = cz + Math.sin(a) * rz * r;
    const px = X(x);
    const pz = Z(z);
    const big = rnd() < 0.07;
    g.save();
    g.globalAlpha = 0.25 + rnd() * 0.55;
    g.fillStyle = C.star;
    if (big) {
      const s = (0.18 + rnd() * 0.2) * ppu;
      g.beginPath();
      g.moveTo(px, pz - s);
      g.quadraticCurveTo(px, pz, px + s, pz);
      g.quadraticCurveTo(px, pz, px, pz + s);
      g.quadraticCurveTo(px, pz, px - s, pz);
      g.quadraticCurveTo(px, pz, px, pz - s);
      g.fill();
    } else {
      g.beginPath();
      g.arc(px, pz, (0.03 + rnd() * 0.05) * ppu, 0, Math.PI * 2);
      g.fill();
    }
    g.restore();
  }
  if (opts.compass !== false) {
    const [ox, oz] = opts.compassAt || [cx - rx * 0.8, cz + rz * 0.62];
    const R = opts.compassR || 1.55;
    g.save();
    g.strokeStyle = P2.rgba(C.line, 0.7);
    g.lineWidth = 0.055 * ppu;
    g.beginPath();
    g.ellipse(X(ox), Z(oz), R * ppu, R * 0.92 * ppu, 0, 0, Math.PI * 2);
    g.stroke();
    g.beginPath();
    g.ellipse(X(ox), Z(oz), R * 0.86 * ppu, R * 0.79 * ppu, 0, 0, Math.PI * 2);
    g.stroke();
    for (let i = 0; i < 8; i += 1) {
      const a = (i / 8) * Math.PI * 2;
      const len = i % 2 === 0 ? R * 0.78 : R * 0.4;
      const w = i % 2 === 0 ? 0.16 : 0.11;
      const tip = [ox + Math.cos(a) * len, oz + Math.sin(a) * len * 0.92];
      const s1 = [ox + Math.cos(a + Math.PI / 2) * w, oz + Math.sin(a + Math.PI / 2) * w * 0.92];
      const s2 = [ox + Math.cos(a - Math.PI / 2) * w, oz + Math.sin(a - Math.PI / 2) * w * 0.92];
      g.fillStyle = i % 2 === 0 ? C.line : P2.rgba(C.line, 0.55);
      g.beginPath();
      g.moveTo(X(tip[0]), Z(tip[1]));
      g.lineTo(X(s1[0]), Z(s1[1]));
      g.lineTo(X(ox), Z(oz));
      g.lineTo(X(s2[0]), Z(s2[1]));
      g.closePath();
      g.fill();
    }
    g.fillStyle = C.core;
    g.beginPath();
    g.arc(X(ox), Z(oz), 0.12 * ppu, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = P2.rgba(C.core, 0.9);
    g.font = `600 ${Math.round(0.42 * ppu)}px ${ORCHARD_FONT}`;
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText("N", X(ox), Z(oz - R * 1.08));
    g.restore();
  }
  if (opts.extra) opts.extra(T, { cx, cz, rx, rz });
}

function scatterDressing(H, { rng, avoid, kinds, spacing = 3.4, groupMin = 2, groupMax = 4, res = 1, zone = null }) {
  const used = new Map();
  const x0 = -24;
  const x1 = 24;
  const z0 = -20;
  const z1 = 14;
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
        if (picks.filter((p) => p.name === cand.name).length >= 1) continue;
        if ((used.get(cand.name) || 0) > 5 && rng() < 0.65) continue;
        picks.push(cand);
      }
      const cx = x + (rng() - 0.5) * 1.4;
      const cz = z + (rng() - 0.35) * 1.2;
      picks.forEach((kind, i) => {
        const a = (i / Math.max(1, picks.length)) * Math.PI * 2 + rng();
        const rr = i === 0 ? 0 : 0.7 + rng() * 1.1;
        const px = cx + Math.cos(a) * rr;
        const pz = cz + Math.sin(a) * rr * 0.7;
        if (avoid(px, pz, 1.3)) return;
        if (!H.inFrame(px, pz, 0.02, 1)) return;
        used.set(kind.name, (used.get(kind.name) || 0) + 1);
        kind.build(px, pz, rng, { res });
      });
    }
  }
}

function buildRock(H, C, x, z, rng, opts = {}) {
  const w = opts.w ?? 2.4 + rng() * 1.8;
  const h = w * (0.5 + rng() * 0.12);
  const col = opts.col ?? C.stone;
  const pts = P2.roughen(P2.shape.mound(rng, { w, h, lobes: 4, depth: 0.1 }), rng, { amp: 0.012 });
  const paint = (P) => {
    P.gradient(P2.shade(col, 0.12), P2.shade(col, -0.18), 0.5);
    P.felt(0.6);
    P.layer((g) => { g.fillStyle = P2.shade(col, -0.26); g.beginPath(); g.moveTo(-w * 0.42, 0); g.lineTo(-w * 0.16, h * 0.78); g.lineTo(w * 0.12, h * 0.55); g.lineTo(w * 0.05, 0); g.closePath(); g.fill(); }, P2.shade(col, -0.26), { lip: 0.5, depth: 0.8 });
    P.layer((g) => { g.fillStyle = P2.shade(col, 0.2); g.beginPath(); g.moveTo(-w * 0.12, h * 0.86); g.lineTo(w * 0.34, h * 0.62); g.lineTo(w * 0.42, 0); g.lineTo(w * 0.1, 0); g.closePath(); g.fill(); }, P2.shade(col, 0.2), { lip: 0.6, depth: 0.8 });
    P.marks("tick", { color: P2.shade(col, -0.45), alpha: 0.32, size: 0.06, density: 0.5 });
    P.innerShade(P2.shade(col, -0.6), { alpha: 0.32, blurPx: 7 });
  };
  return H.popup(pts, paint, { x, z, yaw: (rng() - 0.5) * 0.5, scale: opts.scale ?? 1, solid: 0.6 * (opts.scale ?? 1), sway: 0, res: opts.res ?? 1 });
}

function buildBush(H, C, x, z, rng, opts = {}) {
  const w = opts.w ?? 2.6 + rng() * 1.6;
  const h = w * (0.42 + rng() * 0.08);
  const col = opts.col ?? C.bush ?? C.leaf;
  const accent = opts.accent ?? C.paperGold;
  const pts = P2.roughen(P2.shape.mound(rng, { w, h, lobes: 6 + Math.floor(rng() * 3), depth: 0.2 }), rng, { amp: 0.011 });
  const paint = (P) => {
    P.gradient(P2.shade(col, 0.1), P2.shade(col, -0.16), 0.4);
    P.felt(0.65);
    P.layer(P2.roughen(P2.shape.mound(rng, { w: w * 0.68, h: h * 0.68, lobes: 5, depth: 0.14 }), rng, { amp: 0.008 }).map(([px, py]) => [px, py + h * 0.06]), P2.mix(col, C.core, 0.22), { lip: 0.8, shadow: 0.9, depth: 0.8 });
    P.marks("leaf", { color: P2.shade(col, -0.3), alpha: 0.55, size: 0.11, density: 0.7 });
    P.marks("leaf", { color: P2.mix(col, C.core, 0.5), alpha: 0.5, size: 0.085, density: 0.5, angle: 0.6 });
    for (let i = 0; i < 6; i += 1) {
      const bx = (rng() - 0.5) * w * 0.62;
      const by = h * (0.22 + rng() * 0.45);
      const r = h * 0.06;
      P.layer((g) => { g.beginPath(); g.arc(bx, by, r, 0, Math.PI * 2); g.fill(); }, accent, { depth: 0.45, lip: 0.7, shadow: 0.6 });
    }
    P.innerShade(P2.shade(col, -0.55), { alpha: 0.3, blurPx: 7 });
  };
  return H.popup(pts, paint, { x, z, yaw: (rng() - 0.5) * 0.4, scale: opts.scale ?? 1, solid: 0.5 * (opts.scale ?? 1), sway: 0.3, res: opts.res ?? 1 });
}

function buildTuft(H, C, x, z, rng, opts = {}) {
  const w = opts.w ?? 1.5 + rng() * 0.8;
  const h = opts.h ?? 1.0 + rng() * 0.4;
  const col = opts.col ?? C.leaf;
  const accent = opts.accent ?? C.paperGold;
  const pts = P2.roughen(P2.shape.mound(rng, { w, h, lobes: 6 + Math.floor(rng() * 3), depth: 0.42 }), rng, { amp: 0.01 });
  const paint = (P) => {
    P.gradient(P2.shade(col, 0.12), P2.shade(col, -0.15), 0.4);
    P.felt(0.6);
    P.marks("tick", { color: P2.shade(col, -0.35), alpha: 0.5, size: 0.12, density: 0.9 });
    for (let i = 0; i < 3; i += 1) {
      const bx = (rng() - 0.5) * w * 0.55;
      const by = h * (0.55 + rng() * 0.3);
      const r = h * 0.075;
      P.layer((g) => { for (let k = 0; k < 5; k += 1) { const a = (k / 5) * Math.PI * 2; g.beginPath(); g.ellipse(bx + Math.cos(a) * r, by + Math.sin(a) * r, r * 0.75, r * 0.45, a, 0, Math.PI * 2); g.fill(); } }, accent, { depth: 0.4, lip: 0.7, shadow: 0.6 });
    }
    P.innerShade(P2.shade(col, -0.55), { alpha: 0.3, blurPx: 6 });
  };
  return H.popup(pts, paint, { x, z, yaw: (rng() - 0.5) * 0.6, scale: opts.scale ?? 1, sway: 0.45, res: opts.res ?? 1 });
}

// ---------------------------------------------------------------- project / landmark silhouettes (static geometry)
const treeOutline = P2.roughen(P2.fromDrawing((g) => {
  D.rect(g, -1.5, 0, 3.0, 1.28, 0.2);
  D.rect(g, -0.22, 1.2, 0.44, 1.05, 0.06);
  D.ell(g, -0.55, 2.55, 0.62, 0.56);
  D.ell(g, 0.55, 2.55, 0.6, 0.54);
  D.ell(g, 0, 2.95, 0.68, 0.6);
  D.ell(g, 0, 2.35, 0.72, 0.55);
}, { w: 3.2, h: 3.72, res: 64, name: "starfruit tree" }), P2.rng(110), { amp: 0.008, step: 0.06 })
  .map(([x, y]) => [x, y < 0.02 ? 0.02 : y]);

const barnOutline = P2.roughen(P2.fromDrawing((g) => {
  D.rect(g, -2.1, 0, 4.2, 1.92, 0.08);
  D.poly(g, [[-2.35, 1.86], [-1.6, 2.62], [-0.9, 3.06], [0, 3.2], [0.9, 3.06], [1.6, 2.62], [2.35, 1.86]]);
  D.rect(g, -0.08, 3.16, 0.16, 0.34, 0.04);
  D.ell(g, 0, 3.64, 0.17, 0.17);
}, { w: 4.78, h: 3.86, res: 76, name: "orchard barn" }), P2.rng(111), { amp: 0.007, step: 0.06 })
  .map(([x, y]) => [x, y < 0.03 ? 0 : y]);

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
}, { w: 5.1, h: 6.85, res: 84, name: "orchard windmill" }), P2.rng(112), { amp: 0.007, step: 0.06 })
  .map(([x, y]) => [x, y < 0.03 ? 0 : y]);

// ---------------------------------------------------------------- world builder (per instance + palette)
function createWorld(H, C, layout) {
  const paintStarTree = (P, item) => {
    const accent = stateColor(item, C);
    const active = isActiveState(item.state);
    const deep = P2.shade(accent, -0.26);
    P.gradient(P2.shade(C.plaque, 0.1), P2.shade(C.plaque, -0.09), 0.45);
    P.felt(0.7);
    P.layer(roundRectPts(-0.2, 1.22, 0.4, 1.08, 0.08), C.wood, { depth: 0.9, rim: 0.35, shadow: 0.8, lip: 0.75 });
    P.marks("hatch", { color: P2.rgba(C.woodDark, 0.5), alpha: 0.45, size: 0.08, density: 0.85, region: { x0: -0.17, x1: 0.17, y0: 1.26, y1: 2.06 }, angle: 1.5 });
    P.draw((g) => { g.strokeStyle = C.woodDark; g.lineWidth = 0.08; g.lineCap = "round"; g.beginPath(); g.moveTo(-0.06, 2.0); g.lineTo(-0.42, 2.42); g.moveTo(0.06, 2.02); g.lineTo(0.44, 2.46); g.stroke(); });
    P.layer(ellipsePts(-0.54, 2.55, 0.58, 0.52, 28), P2.mix(C.leaf, C.leafLight, 0.22), { depth: 0.88, rim: 0.4, shadow: 0.8, lip: 0.84 });
    P.layer(ellipsePts(0.54, 2.55, 0.56, 0.5, 28), P2.mix(C.leaf, C.leafLight, 0.12), { depth: 0.88, rim: 0.4, shadow: 0.8, lip: 0.84 });
    P.layer(ellipsePts(0, 2.3, 0.68, 0.5, 28), C.leaf, { depth: 0.9, rim: 0.4, shadow: 0.8, lip: 0.84 });
    P.layer(ellipsePts(0, 2.92, 0.64, 0.56, 28), P2.mix(C.leaf, C.leafLight, 0.34), { depth: 0.92, rim: 0.42, shadow: 0.82, lip: 0.85 });
    P.marks("leaf", { color: P2.rgba(C.leafDark, 0.5), alpha: 0.5, size: 0.1, density: 0.7 });
    P.marks("leaf", { color: P2.rgba(C.core, 0.45), alpha: 0.42, size: 0.08, density: 0.5, angle: 0.6 });
    const fruits = [[-0.54, 2.44, 0.29, 0.1], [0.46, 2.66, 0.31, 0.155], [-0.06, 2.14, 0.26, -0.1], [0.12, 3.01, 0.3, 0.2], [-0.64, 2.86, 0.22, 0.3]];
    fruits.forEach(([fx, fy, fr, rot], i) => {
      const pts = starPts(0, 0, fr, 5, 0.52).map(([x, y]) => [fx + x * Math.cos(rot) - y * Math.sin(rot), fy + x * Math.sin(rot) + y * Math.cos(rot)]);
      P.layer(pts, accent, { depth: 0.72, rim: 0.42, shadow: 0.65, lip: 0.84 });
      if (active && i < 4) P.glow((gc) => { gc.beginPath(); gc.arc(fx, fy, fr * 1.25, 0, Math.PI * 2); gc.fill(); });
      P.draw((g) => {
        g.fillStyle = P2.rgba(C.core, 0.9);
        fillStar(g, fx, fy, fr * 0.34, 4, 0.4);
        g.fillStyle = P2.rgba(C.paperGold, 0.95);
        g.beginPath();
        g.arc(fx, fy, fr * 0.11, 0, Math.PI * 2);
        g.fill();
      });
    });
    paintPlaque(P, item, C, { x0: -1.4, y0: 0.05, x1: 1.4, y1: 1.23 });
    P.innerShade(P2.shade(C.ink, -0.07), { alpha: 0.14, blurPx: 8 });
  };

  const handles = new Map();

  const placeProject = (it, { immediate = false, yaw = undefined } = {}) => {
    const h = H.popup(treeOutline, (P) => paintStarTree(P, it), {
      x: it.x,
      z: it.z,
      yaw,
      scale: it.scale * 0.86,
      sway: 0.22,
      solid: 0.45 * it.scale,
      res: 1,
    });
    h.group.traverse((o) => {
      if (o.isMesh) o.userData.projectId = it.id;
    });
    handles.set(it.id, { hinge: h, item: it });
    if (isActiveState(it.state)) H.glowing(h.group);
    if (immediate) h.reset(1);
    return h;
  };

  // ---- printed orchard atlas
  H.printGround((T) => {
    const { g, ppu, X, Z, rnd: r, torn, ribbon } = T;
    printChartGround(T, layout, C, {
      cx: 0, cz: 0.9, rx: 18.4, rz: 12.2, plateWash: "#faf8ef",
      compassAt: [-16.3, 5.9], compassR: 1.45, ringAlpha: 0.34, linkAlpha: 0.22,
      extra: (TT, { cx, cz, rx, rz }) => {
        const lx = (z) => Math.sin(z * 0.25 + 0.6) * 3.2 + (z + 18) * 0.1;
        ribbon((z) => lx(z), 1.9, P2.rgba("#fdfaf0", 0.85), -19, 15, 0.25);
        ribbon((z) => lx(z) + 0.94, 0.15, P2.rgba(C.wood, 0.45), -19, 15, 0.18);
        ribbon((z) => lx(z) - 0.94, 0.15, P2.rgba(C.wood, 0.45), -19, 15, 0.18);
        g.save();
        g.setLineDash([0.1 * ppu, 0.34 * ppu]);
        for (let k = -3; k <= 3; k += 1) {
          g.strokeStyle = P2.rgba(C.leaf, 0.3);
          g.lineWidth = 0.07 * ppu;
          g.beginPath();
          g.ellipse(X(cx), Z(cz + k * 2.6), 12.6 * ppu - Math.abs(k) * 0.7 * ppu, 5.4 * ppu, 0, 0.1, Math.PI - 0.1);
          g.stroke();
        }
        g.restore();
        for (let k = 0; k < 46; k += 1) {
          const a = r() * Math.PI * 2;
          const rr = Math.sqrt(r()) * 0.92;
          const x = cx + Math.cos(a) * rx * rr;
          const z = cz + Math.sin(a) * rz * rr;
          g.fillStyle = P2.rgba([C.leafLight, C.leaf, C.fruitCream, C.fruitBlue][Math.floor(r() * 4)], 0.42);
          if (r() < 0.5) {
            g.beginPath();
            g.ellipse(X(x), Z(z), 0.15 * ppu, 0.075 * ppu, r() * 3, 0, Math.PI * 2);
            g.fill();
          } else {
            fillStar(g, X(x), Z(z), (0.1 + r() * 0.08) * ppu, 5, 0.5);
          }
        }
        for (let k = 0; k < 30; k += 1) {
          const a = r() * Math.PI * 2;
          const x = cx + Math.cos(a) * rx * (1.02 + r() * 0.08);
          const z = cz + Math.sin(a) * rz * (1.02 + r() * 0.08);
          g.fillStyle = P2.rgba(C.leaf, 0.3 + r() * 0.2);
          g.beginPath();
          g.ellipse(X(x), Z(z), 0.22 * ppu, 0.1 * ppu, r() * 3, 0, Math.PI * 2);
          g.fill();
        }
        torn(ellipsePts(14.6, -3.2, 2.3, 0.62, 26, r, 0.03), P2.rgba(C.ink, 0.24), P2.rgba(C.core, 0.5));
        g.save();
        g.fillStyle = P2.rgba(C.ink, 0.84);
        g.font = `italic 600 ${Math.round(0.31 * ppu)}px ${ORCHARD_FONT}`;
        g.textAlign = "center";
        g.textBaseline = "middle";
        g.fillText("星光果园图 · ORCHARD ATLAS", X(14.6), Z(-3.2) - 0.04 * ppu);
        g.font = `500 ${Math.round(0.18 * ppu)}px ${ORCHARD_FONT}`;
        g.fillStyle = P2.rgba(C.line, 0.95);
        g.fillText("REINTEST ORCHARD · PLATE 10", X(14.6), Z(-3.2) + 0.28 * ppu);
        g.restore();
      },
    });
  }, { ppu: 20, seed: 30 });

  // ---- landmark: star-window barn + patchwork windmill
  const paintBarn = (P) => {
    P.gradient(P2.shade(C.plaque, 0.12), P2.shade(C.plaque, -0.09), 0.45);
    P.felt(0.7);
    P.layer(roundRectPts(-2.06, 0.04, 4.12, 1.86, 0.08), C.barn, { depth: 0.95, rim: 0.42, shadow: 0.85, lip: 0.82 });
    P.marks("hatch", { color: P2.rgba(C.barnShade, 0.9), alpha: 0.42, size: 0.1, density: 0.85, region: { x0: -2.0, x1: 2.0, y0: 0.08, y1: 1.86 }, angle: Math.PI / 2 });
    P.draw((g) => {
      g.fillStyle = P2.rgba(C.stone, 0.85);
      g.fillRect(-2.04, 0.06, 4.08, 0.2);
    });
    P.marks("brick", { color: P2.rgba(C.stoneDark, 0.5), alpha: 0.45, size: 0.08, density: 0.85, region: { x0: -1.96, x1: 1.96, y0: 0.08, y1: 0.24 } });
    P.layer([[-2.32, 1.9], [-1.58, 2.64], [-0.9, 3.06], [0, 3.2], [0.9, 3.06], [1.58, 2.64], [2.32, 1.9]], C.roof, { depth: 1.02, rim: 0.45, shadow: 0.88, lip: 0.85 });
    P.marks("scallop", { color: P2.shade(C.roofDark, -0.1), alpha: 0.62, size: 0.12, density: 0.95, region: { x0: -1.65, x1: 1.65, y0: 1.96, y1: 2.46 } });
    P.marks("scale", { color: P2.rgba(C.core, 0.45), alpha: 0.45, size: 0.1, density: 0.8, region: { x0: -1.2, x1: 1.2, y0: 2.52, y1: 2.86 } });
    P.layer(roundRectPts(-0.86, 0.24, 1.72, 1.46, 0.12), C.roofLight, { depth: 0.85, rim: 0.42, shadow: 0.78, lip: 0.8 });
    P.draw((g) => {
      g.strokeStyle = P2.rgba(C.roofDark, 0.75);
      g.lineWidth = 0.075;
      g.beginPath();
      g.moveTo(-0.8, 0.32);
      g.lineTo(0.8, 1.62);
      g.moveTo(0.8, 0.32);
      g.lineTo(-0.8, 1.62);
      g.moveTo(0, 0.26);
      g.lineTo(0, 1.68);
      g.stroke();
    });
    const win = starPts(0, 1.34, 0.3, 4, 0.42);
    P.layer(win, C.pane, { depth: 0.65, rim: 0.35, shadow: 0.55, lip: 0.8 });
    P.glow((gc) => { gc.beginPath(); gc.arc(0, 1.3, 0.75, 0, Math.PI * 2); gc.fill(); });
    for (const wx of [-1.55, 1.55]) {
      P.layer(roundRectPts(wx - 0.24, 0.86, 0.48, 0.56, 0.08), C.barnShade, { depth: 0.65, rim: 0.3, shadow: 0.6, lip: 0.7 });
      P.layer(roundRectPts(wx - 0.17, 0.93, 0.34, 0.42, 0.05), C.pane, { depth: 0.6, rim: 0.25, shadow: 0.5, lip: 0.75 });
      P.draw((g) => { g.strokeStyle = P2.rgba(C.roofDark, 0.85); g.lineWidth = 0.05; g.beginPath(); g.moveTo(wx, 0.93); g.lineTo(wx, 1.35); g.moveTo(wx - 0.17, 1.14); g.lineTo(wx + 0.17, 1.14); g.stroke(); });
    }
    P.draw((g) => { g.fillStyle = C.paperGold; fillStar(g, 0, 2.68, 0.2, 4, 0.38); });
    P.layer(roundRectPts(-0.07, 3.18, 0.14, 0.36, 0.04), C.woodDark, { depth: 0.6, lip: 0.55, shadow: 0.55 });
    P.layer(starPts(0, 3.64, 0.2, 4, 0.38), C.paperGold, { depth: 0.6, lip: 0.85, shadow: 0.55 });
    P.text("REINTEST · 星光果园", 0, 1.88, { size: 0.26, color: C.cream, weight: 700, font: ORCHARD_FONT, maxWidth: 2.2 });
    P.innerShade(P2.shade(C.ink, -0.06), { alpha: 0.15, blurPx: 9 });
  };

  const paintMill = (P) => {
    P.gradient(P2.shade(C.plaque, 0.12), P2.shade(C.plaque, -0.1), 0.45);
    P.felt(0.7);
    P.layer(roundRectPts(-1.02, 0.04, 2.04, 0.32, 0.08), C.stone, { depth: 0.85, rim: 0.4, shadow: 0.8, lip: 0.75 });
    P.marks("brick", { color: P2.rgba(C.stoneDark, 0.55), alpha: 0.5, size: 0.09, density: 0.9, region: { x0: -0.92, x1: 0.92, y0: 0.08, y1: 0.32 } });
    const tower = [[-0.86, 0.32], [0.86, 0.32], [0.56, 3.6], [-0.56, 3.6]];
    P.layer(tower, C.barn, { depth: 0.95, rim: 0.45, shadow: 0.85, lip: 0.82 });
    P.draw((g) => {
      g.save();
      g.beginPath();
      tower.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
      g.closePath();
      g.clip();
      g.fillStyle = P2.rgba(C.roof, 0.9);
      g.fillRect(-1.0, 2.52, 2.0, 0.26);
      g.fillStyle = P2.rgba(C.barnShade, 0.7);
      g.fillRect(-1.0, 0.7, 2.0, 0.16);
      g.restore();
      g.fillStyle = C.roofDark;
      g.beginPath();
      g.roundRect(-0.28, 0.3, 0.56, 0.92, 0.24);
      g.fill();
      for (const [wx, wy] of [[0, 1.72], [0, 2.98]]) {
        g.fillStyle = C.roof;
        g.beginPath();
        g.roundRect(wx - 0.19, wy - 0.26, 0.38, 0.52, 0.16);
        g.fill();
        g.fillStyle = C.pane;
        g.beginPath();
        g.roundRect(wx - 0.13, wy - 0.2, 0.26, 0.4, 0.12);
        g.fill();
        g.strokeStyle = P2.rgba(C.roofDark, 0.8);
        g.lineWidth = 0.045;
        g.beginPath();
        g.moveTo(wx, wy - 0.2);
        g.lineTo(wx, wy + 0.2);
        g.moveTo(wx - 0.13, wy);
        g.lineTo(wx + 0.13, wy);
        g.stroke();
      }
      g.fillStyle = C.paperGold;
      g.beginPath();
      g.arc(0.16, 0.72, 0.05, 0, Math.PI * 2);
      g.fill();
    });
    P.layer(roundRectPts(-0.82, 3.58, 1.64, 0.22, 0.08), C.woodDark, { depth: 0.85, rim: 0.4, shadow: 0.78, lip: 0.78 });
    P.layer([[-0.7, 3.78], [0, 4.7], [0.7, 3.78]], C.roof, { depth: 1.0, rim: 0.45, shadow: 0.85, lip: 0.85 });
    P.marks("scallop", { color: P2.shade(C.roofDark, -0.1), alpha: 0.62, size: 0.1, density: 0.95, region: { x0: -0.5, x1: 0.5, y0: 3.82, y1: 4.16 } });
    const sailCols = [C.roofLight, C.exec, C.session, C.recent];
    millAngles.forEach((a, i) => {
      const pts = bladePts(millHub[0], millHub[1], a);
      P.layer(pts, C.cream, { depth: 0.9, rim: 0.45, shadow: 0.8, lip: 0.84 });
      const rot = ([px, py]) => [millHub[0] + px * Math.cos(a) - py * Math.sin(a), millHub[1] + px * Math.sin(a) + py * Math.cos(a)];
      const inner = [rot([0.52, -0.15]), rot([2.02, -0.15]), rot([2.02, 0.15]), rot([0.52, 0.15])];
      P.layer(inner, sailCols[i], { depth: 0.6, rim: 0.35, shadow: 0.55, lip: 0.75 });
      P.draw((g) => {
        g.strokeStyle = P2.rgba(C.woodDark, 0.65);
        g.lineWidth = 0.06;
        g.beginPath();
        for (let k = 1; k <= 4; k += 1) {
          const p1 = rot([0.26 + k * 0.48, -0.26]);
          const p2 = rot([0.26 + k * 0.48, 0.26]);
          g.moveTo(p1[0], p1[1]);
          g.lineTo(p2[0], p2[1]);
        }
        const c1 = rot([0.26, 0]);
        const c2 = rot([2.25, 0]);
        g.moveTo(c1[0], c1[1]);
        g.lineTo(c2[0], c2[1]);
        g.stroke();
      });
    });
    P.layer(ellipsePts(millHub[0], millHub[1], 0.3, 0.3, 24), C.paperGold, { depth: 0.8, rim: 0.42, shadow: 0.72, lip: 0.84 });
    P.glow((gc) => { gc.beginPath(); gc.arc(millHub[0], millHub[1], 0.62, 0, Math.PI * 2); gc.fill(); });
    P.draw((g) => { g.fillStyle = C.core; fillStar(g, millHub[0], millHub[1], 0.16, 4, 0.4); });
    P.text("星光果园", 0, 1.34, { size: 0.32, color: C.roofDark, weight: 700, font: ORCHARD_FONT, maxWidth: 0.95 });
    P.innerShade(P2.shade(C.ink, -0.06), { alpha: 0.15, blurPx: 9 });
  };

  const barn = H.popup(barnOutline, paintBarn, { x: -3.3, z: -4.5, scale: 0.95, sway: 0.02, solid: 0.9, cross: true });
  H.glowing(barn.group);
  const mill = H.popup(millOutline, paintMill, { x: 3.0, z: -4.3, scale: 0.95, sway: 0.06, solid: 0.9, cross: true });
  H.glowing(mill.group);
  H.lamp(-3.3, 2.0, -3.5, 0.8, 10);
  H.lamp(3.0, 4.2, -3.6, 0.9, 11);

  // ---- dressing
  const buildFruitTree = (x, z, r, o = {}) => {
    const scale = o.scale ?? 1;
    const w = 2.5 + r() * 0.8;
    const h = 3.6 + r() * 0.9;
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
    }, { w: w + 0.6, h: h * 1.14, res: 54, name: "orchard fruit tree" }), r, { amp: 0.01, step: 0.06 }).map(([px, py]) => [px, py < 0.03 ? 0 : py]);
    const paint = (P) => {
      P.gradient(P2.mix(lcol, C.core, 0.12), P2.shade(lcol, -0.16), 0.45);
      P.felt(0.65);
      P.layer(roundRectPts(-0.16, 0.04, 0.32, h * 0.58, 0.06), C.wood, { depth: 0.85, rim: 0.3, shadow: 0.75, lip: 0.7 });
      P.marks("hatch", { color: P2.rgba(C.woodDark, 0.5), alpha: 0.45, size: 0.08, density: 0.8, region: { x0: -0.14, x1: 0.14, y0: 0.08, y1: h * 0.5 }, angle: 1.45 });
      P.layer((g) => { g.beginPath(); g.ellipse(-w * 0.2, h * 0.67, w * 0.27, h * 0.19, 0, 0, Math.PI * 2); g.fill(); g.beginPath(); g.ellipse(w * 0.2, h * 0.68, w * 0.27, h * 0.19, 0, 0, Math.PI * 2); g.fill(); g.beginPath(); g.ellipse(0, h * 0.83, w * 0.3, h * 0.16, 0, 0, Math.PI * 2); g.fill(); }, P2.mix(lcol, C.core, 0.22), { depth: 0.9, rim: 0.38, shadow: 0.8, lip: 0.84 });
      P.marks("leaf", { color: P2.shade(lcol, -0.32), alpha: 0.52, size: 0.11, density: 0.7 });
      P.marks("leaf", { color: P2.rgba(C.core, 0.45), alpha: 0.42, size: 0.085, density: 0.5, angle: 0.7 });
      for (let k = 0; k < 5; k += 1) {
        const fx = (r() - 0.5) * w * 0.56;
        const fy = h * (0.55 + r() * 0.3);
        const fr = 0.17 + r() * 0.06;
        const col = k === 0 ? fcol : [C.fruitCyan, C.fruitViolet, C.fruitBlue, C.fruitCream][Math.floor(r() * 4)];
        P.layer(starPts(fx, fy, fr, 5, 0.52), col, { depth: 0.65, rim: 0.4, shadow: 0.58, lip: 0.82 });
        P.draw((g) => { g.fillStyle = P2.rgba(C.core, 0.85); g.beginPath(); g.arc(fx, fy, fr * 0.16, 0, Math.PI * 2); g.fill(); });
      }
      P.innerShade(P2.shade(lcol, -0.55), { alpha: 0.24, blurPx: 7 });
    };
    return H.popup(pts, paint, { x, z, cross: true, scale, sway: 0.3, res: o.res ?? 1, solid: 0.45 * scale });
  };

  const buildFence = (x, z, r, o = {}) => {
    const scale = o.scale ?? 1;
    const w = 3.5;
    const h = 1.25;
    const pts = P2.roughen(P2.fromDrawing((g) => {
      D.rect(g, -w / 2, 0.28, w, 0.17, 0.05);
      D.rect(g, -w / 2, 0.66, w, 0.17, 0.05);
      for (let i = 0; i <= 4; i += 1) D.rect(g, -w / 2 + (i * (w - 0.22)) / 4, 0, 0.22, h, 0.05);
    }, { w: w + 0.25, h: h + 0.1, res: 54, name: "orchard fence" }), r, { amp: 0.008 }).map(([px, py]) => [px, py < 0.03 ? 0 : py]);
    const paint = (P) => {
      P.gradient(P2.shade(C.plaque, 0.05), C.woodLight, 0.4);
      P.felt(0.6);
      P.marks("hatch", { color: P2.rgba(C.woodDark, 0.4), alpha: 0.4, size: 0.06, density: 0.7, angle: 1.5 });
      P.draw((g) => { g.fillStyle = P2.rgba(C.woodDark, 0.5); for (let k = 0; k < 5; k += 1) { g.beginPath(); g.arc(-w / 2 + 0.28 + k * 0.74, 1.08, 0.065, 0, Math.PI * 2); g.fill(); } });
    };
    return H.popup(pts, paint, { x, z, scale, yaw: (r() - 0.5) * 0.3, sway: 0, res: o.res ?? 1, solid: 0.4 * scale });
  };

  const buildBasket = (x, z, r, o = {}) => {
    const scale = o.scale ?? 1;
    const pts = P2.fromDrawing((g) => {
      D.rect(g, -0.62, 0, 1.24, 0.72, 0.14);
      D.ell(g, -0.36, 0.78, 0.3, 0.18);
      D.ell(g, 0.12, 0.84, 0.34, 0.2);
      D.ell(g, 0.46, 0.76, 0.22, 0.15);
    }, { w: 1.5, h: 1.15, res: 52, name: "fruit basket" });
    const paint = (P) => {
      P.gradient(C.woodLight, C.wood, 0.45);
      P.felt(0.6);
      P.layer(roundRectPts(-0.6, 0.04, 1.2, 0.7, 0.13), C.woodLight, { depth: 0.85, rim: 0.4, shadow: 0.75, lip: 0.8 });
      P.marks("hatch", { color: P2.rgba(C.woodDark, 0.5), alpha: 0.5, size: 0.08, density: 0.9, region: { x0: -0.54, x1: 0.54, y0: 0.08, y1: 0.68 }, angle: 1.57 });
      P.marks("hatch", { color: P2.rgba(C.woodDark, 0.4), alpha: 0.45, size: 0.08, density: 0.85, region: { x0: -0.54, x1: 0.54, y0: 0.08, y1: 0.68 }, angle: 0.2 });
      P.layer(roundRectPts(-0.66, 0.62, 1.32, 0.14, 0.06), C.wood, { depth: 0.6, lip: 0.6, shadow: 0.55 });
      for (const [fx, fy, fc] of [[-0.34, 0.82, C.fruitCyan], [0.1, 0.88, C.fruitViolet], [0.44, 0.8, C.fruitBlue]]) {
        P.layer(starPts(fx, fy, 0.2, 5, 0.52), fc, { depth: 0.65, rim: 0.4, shadow: 0.58, lip: 0.82 });
        P.draw((g) => { g.fillStyle = P2.rgba(C.core, 0.85); g.beginPath(); g.arc(fx, fy, 0.035, 0, Math.PI * 2); g.fill(); });
      }
    };
    return H.popup(pts, paint, { x, z, scale, yaw: (r() - 0.5) * 0.7, sway: 0, solid: 0.4 * scale });
  };

  const buildScarecrow = (x, z, r, o = {}) => {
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
    }, { w: 1.9, h: 3.12, res: 56, name: "scarecrow" }), r, { amp: 0.008, step: 0.06 }).map(([px, py]) => [px, py < 0.03 ? 0 : py]);
    const paint = (P) => {
      P.gradient(P2.shade(C.plaque, 0.08), P2.shade(C.woodLight, -0.05), 0.45);
      P.felt(0.65);
      P.layer(roundRectPts(-0.28, 0.04, 0.56, 0.18, 0.06), C.woodDark, { depth: 0.6, lip: 0.55, shadow: 0.6 });
      P.layer(roundRectPts(-0.055, 0.2, 0.11, 2.2, 0.04), C.wood, { depth: 0.7, lip: 0.65, shadow: 0.65 });
      P.layer(roundRectPts(-0.82, 1.74, 1.64, 0.11, 0.05), C.wood, { depth: 0.65, lip: 0.6, shadow: 0.6 });
      P.layer(roundRectPts(-0.31, 1.52, 0.62, 0.66, 0.1), C.cream, { depth: 0.82, rim: 0.4, shadow: 0.75, lip: 0.8 });
      P.draw((g) => {
        g.fillStyle = P2.rgba(C.fruitBlue, 0.55);
        g.fillRect(-0.22, 1.86, 0.2, 0.18);
        g.fillStyle = P2.rgba(C.fruitViolet, 0.5);
        g.fillRect(0.04, 1.64, 0.18, 0.16);
        g.fillStyle = C.paperGold;
        g.beginPath();
        g.arc(0, 1.78, 0.06, 0, Math.PI * 2);
        g.fill();
        g.beginPath();
        g.arc(0, 1.98, 0.06, 0, Math.PI * 2);
        g.fill();
      });
      for (const sx of [-0.74, 0.74]) {
        P.layer(ellipsePts(sx, 1.74, 0.1, 0.14, 16), C.paperGold, { depth: 0.55, lip: 0.7, shadow: 0.5 });
      }
      P.layer(ellipsePts(0, 2.4, 0.3, 0.3, 24), C.woodLight, { depth: 0.78, rim: 0.4, shadow: 0.7, lip: 0.82 });
      P.draw((g) => {
        g.fillStyle = C.ink;
        g.beginPath();
        g.arc(-0.1, 2.44, 0.04, 0, Math.PI * 2);
        g.fill();
        g.beginPath();
        g.arc(0.1, 2.44, 0.04, 0, Math.PI * 2);
        g.fill();
        g.strokeStyle = C.ink;
        g.lineWidth = 0.035;
        g.beginPath();
        g.arc(0, 2.37, 0.1, 0.15, Math.PI - 0.15);
        g.stroke();
      });
      P.layer([[-0.5, 2.56], [0, 2.96], [0.5, 2.56]], hatCol, { depth: 0.85, rim: 0.42, shadow: 0.76, lip: 0.82 });
      P.layer(roundRectPts(-0.6, 2.5, 1.2, 0.12, 0.05), P2.shade(hatCol, -0.14), { depth: 0.6, lip: 0.6, shadow: 0.55 });
    };
    return H.popup(pts, paint, { x, z, scale, sway: 0.18, solid: 0.35 * scale });
  };

  layout.items.forEach((it) => placeProject(it));

  const avoid = (x, z, m = 0) =>
    layout.items.some((it) => Math.hypot(x - it.x, z - it.z) < 2.0 + m) ||
    Math.hypot(x + 3.3, z + 4.5) < 3.3 + m ||
    Math.hypot(x - 3.0, z + 4.3) < 3.0 + m;
  const kinds = [
    { name: "tree", build: (x, z, r, o) => buildFruitTree(x, z, r, o) },
    { name: "fence", build: (x, z, r, o) => buildFence(x, z, r, o) },
    { name: "basket", build: (x, z, r, o) => buildBasket(x, z, r, o) },
    { name: "scarecrow", build: (x, z, r, o) => buildScarecrow(x, z, r, o) },
    { name: "bush", build: (x, z, r, o) => buildBush(H, C, x, z, r, { scale: (o.scale ?? 1) * (0.64 + r() * 0.22), col: r() < 0.5 ? C.leaf : C.leafBlue, accent: [C.fruitCream, C.paperGold, C.fruitCyan][Math.floor(r() * 3)], res: o.res }) },
    { name: "rock", build: (x, z, r, o) => buildRock(H, C, x, z, r, { scale: (o.scale ?? 1) * (0.52 + r() * 0.22), col: C.stone, res: o.res }) },
    { name: "tuft", build: (x, z, r, o) => buildTuft(H, C, x, z, r, { scale: (o.scale ?? 1) * (0.68 + r() * 0.24), col: C.leaf, accent: [C.fruitBlue, C.fruitViolet, C.fruitCream][Math.floor(r() * 3)], res: o.res }) },
  ];
  const rng = P2.rng(3100);
  scatterDressing(H, { rng, avoid, kinds, spacing: 3.5, groupMin: 2, groupMax: 4 });
  buildFruitTree(-9.8, -2.5, rng, { scale: 1.05, col: C.fruitCyan });
  buildFruitTree(9.8, -2.6, rng, { scale: 1.05, col: C.fruitViolet });
  buildScarecrow(-6.4, -2.4, rng, { scale: 1.05, hat: C.roof });
  buildBasket(6.4, -2.2, rng, { scale: 1.15 });
  buildFence(-12.8, -1.9, rng, { scale: 0.95 });
  buildScarecrow(12.6, -1.9, rng, { scale: 0.95, hat: C.session });
  const fr = P2.rng(3200);
  if (layout.items.length > 2) {
    for (const sx of [-1.08, 1.08]) {
      const p = H.groundAt(sx, -1.03);
      if (p) buildFruitTree(p.x, p.z + 2.5, fr, { scale: 1.15, col: C.fruitCream, res: 0.75 });
    }
  }
  for (const [sx, dz] of [[-0.64, 5.2], [-0.1, 4.8], [0.42, 5.1], [0.76, 5.3]]) {
    const p = H.groundAt(sx, -1.03);
    if (p) buildBush(H, C, p.x + (fr() - 0.5), p.z + dz, fr, { scale: 0.85, col: C.leaf, accent: C.paperGold, res: 0.75 });
  }

  // ---- life: petals, butterflies, birds, motes
  const life = createLife({ scene: H.scene, camera: H.camera, heroHeight: H.heroHeight, seed: 100, wind: [0.8, 0.35], box: { w: 30, d: 24, h: 7 } });
  life.fallers({ count: 20, cut: "petal", colors: [C.leafLight, C.fruitCream, C.fruitBlue, C.fruitViolet, C.core], size: [0.12, 0.18], fall: [0.3, 0.55], sway: 0.8, tumble: 1.4, land: 9, day: 1, night: 0.22 });
  life.flyers({ count: 10, colors: [C.fruitCyan, C.fruitViolet, C.fruitBlue, C.paperGold], size: 0.18, roam: 1.9, height: [0.5, 1.4], flap: 10, day: 1, night: 0.15 });
  life.flyers({ count: 8, colors: [C.pane, C.core], size: 0.08, roam: 2.0, height: [0.5, 2.2], glow: 0.85, day: 0.7, night: 0.65 });
  life.flock({ size: 5, every: 32, cross: 14, height: 3.4, span: 46, wing: 0.3, colors: ["#fbf8ee", "#e3e8ef"], day: 1, night: 0.2 });
  life.motes({ count: 22, colors: ["#fff8e0", C.fruitBlue], size: [0.03, 0.055], speed: [0.12, 0.28], height: [0.4, 2.8], rise: 0.035, glow: 0.45, day: 1, night: 0.6 });
  life.reset(H.target);
  H.onStep((t, dt) => life.update(dt, H.target));
  H.onRestart(() => life.reset(H.target));

  return { handles, placeProject };
}

// ---------------------------------------------------------------- camera framing for the dashboard card
function computeView(layout, aspect) {
  const pitch = 46;
  const fov = 26;
  const pitchRad = THREE.MathUtils.degToRad(pitch);
  const tanHalf = Math.tan(THREE.MathUtils.degToRad(fov / 2));
  const aspectSafe = Math.max(0.85, aspect);
  const pts = [];
  const add = (x, y, z) => pts.push([x, y, z]);
  // landmark bounds (barn + windmill)
  for (const x of [-5.5, 5.5]) {
    for (const y of [0, 4.6]) {
      for (const z of [-4.9, -4.0]) add(x, y, z);
    }
  }
  for (const it of layout.items) {
    const s = it.scale * 0.86;
    const hw = 1.9 * s;
    const h = 3.6 * s;
    add(it.x - hw, 0, it.z + 0.5);
    add(it.x + hw, 0, it.z + 0.5);
    add(it.x - hw, h, it.z + 0.3);
    add(it.x + hw, h, it.z + 0.3);
    add(it.x, h, it.z - 0.3);
  }
  if (!pts.length) add(0, 1, 0);
  const marginX = 0.87;
  const top = 0.72;
  const bottom = -0.78;
  let best = null;
  for (let D = 16; D <= 60; D += 0.5) {
    for (let ty = 0.5; ty <= 2.8; ty += 0.15) {
      for (let tz = -1.2; tz <= 2.2; tz += 0.15) {
        let minX = 9;
        let maxX = -9;
        let minY = 9;
        let maxY = -9;
        let ok = true;
        for (const [x, y, z] of pts) {
          const dy = y - ty;
          const dz = z - tz;
          const up = dy * Math.cos(pitchRad) - dz * Math.sin(pitchRad);
          const forward = D - dy * Math.sin(pitchRad) - dz * Math.cos(pitchRad);
          if (forward < 4) {
            ok = false;
            break;
          }
          const ny = up / (forward * tanHalf);
          const nx = x / (forward * tanHalf * aspectSafe);
          if (ny > maxY) maxY = ny;
          if (ny < minY) minY = ny;
          if (nx > maxX) maxX = nx;
          if (nx < minX) minX = nx;
        }
        if (!ok || maxX > marginX || minX < -marginX || maxY > top || minY < bottom) continue;
        const score = D * 100 + Math.abs((maxY + minY) / 2 - (top + bottom) / 2) * 120 + Math.abs((maxX + minX) / 2) * 40;
        if (!best || score < best.score) best = { score, D, ty, tz };
      }
    }
    if (best) break;
  }
  if (!best) best = { D: 56, ty: 1.55, tz: 1.45 };
  return { pitch, dist: best.D, target: [0, best.ty, best.tz], fov, targetZ: best.tz };
}

const DARK_MOODS = {
  ...MOODS,
  night: {
    ...MOODS.night,
    key: "#d8dcff", ki: 1.82, dir: [-0.72, 0.82, 0.62],
    fill: "#8a80d4", fi: 0.72, sky: "#3f488e", skyG: "#191b38", si: 0.88,
    leak: "#3a2f9e", wrap: 0.4, glow: 1.35, lamp: 5.2,
    post: {
      ...MOODS.night.post,
      exposure: 0.98, tint: [1.0, 0.985, 1.02], saturation: 1.03, greenDesat: 0.12,
      haze: "#141a3e", hazeStart: 30, hazeEnd: 90, hazeAmount: 0.34, vignette: 0.1, vignetteColor: "#070a20", shadowTint: "#15183e",
    },
  },
};

// ---------------------------------------------------------------- public scene class
export class OrchardScene {
  constructor({ container, projects, theme = "light", selectedId = null, onSelect, onHover }) {
    this.container = container;
    this.rawProjects = Array.isArray(projects) ? projects : [];
    this.theme = theme === "dark" ? "dark" : "light";
    this.onSelect = onSelect || (() => {});
    this.onHover = onHover || (() => {});
    this.selectedId = selectedId;
    this.H = null;
    this.handles = new Map();
    this.itemsById = new Map();
    this.layout = null;
    this.layoutSig = "";
    this.disposed = false;
    this.yaw = 0;
    this.pitch = null;
    this.down = null;
    this.hoverId = null;
    this.ring = null;
    this.glowLevel = 0.35;
    this.build(this.rawProjects, { immediate: false, preserveCamera: false });
  }

  currentItems() {
    return mapProjects(this.rawProjects);
  }

  build(projects, { immediate = false, preserveCamera = true } = {}) {
    const prev = this.H;
    if (prev && preserveCamera) {
      this.yaw = prev.view.tyaw ?? 0;
      this.pitch = prev.view.tpitch ?? null;
    }
    this.teardown();
    this.rawProjects = Array.isArray(projects) ? projects : [];
    const C = this.theme === "dark" ? DARK : LIGHT;
    const night = this.theme === "dark";
    this.glowLevel = night ? 1.35 : 0.35;
    const items = this.currentItems();
    const layout = orchardLayout(items);
    this.layout = layout;
    this.layoutSig = layout.signature;
    this.itemsById = layout.byId;

    const rect = this.container.getBoundingClientRect();
    const aspect = rect.width && rect.height ? rect.width / rect.height : 2;
    const viewCfg = computeView(layout, aspect);
    const view = {
      pitch: this.pitch != null ? this.pitch : viewCfg.pitch,
      yaw: this.yaw,
      dist: viewCfg.dist,
      target: viewCfg.target,
      fov: viewCfg.fov,
    };
    const common = {
      container: this.container,
      canvasClass: "dash-scene-canvas",
      ground: C.ground,
      stock: night ? "#eef0f3" : "#f3f0e6",
      bounds: { x0: -34, x1: 34, z0: -28, z1: 22 },
      view,
      focus: viewCfg.target,
      autoOpen: !immediate,
      clickFold: false,
      soundOn: false,
      orbit: { yaw: 22, pitchMin: 39, pitchMax: 54 },
      crossTurn: 30,
    };
    const options = night
      ? {
          ...common,
          mood: "night",
          moods: DARK_MOODS,
          lens: {
            focusBand: 0.5, ramp: 0.45, maxBlur: 7, nearGain: 1.2, farGain: 0.8, aoTint: "#1a2158", edgeLineColor: "#9aa6c8",
            exposure: 0.98, contrast: 1.14, saturation: 1.03, greenDesat: 0.12, haze: "#141a3e", hazeStart: 30, hazeEnd: 90,
            hazeAmount: 0.32, shadowTint: "#15183e", shadowLift: 0.035, vignette: 0.1, vignetteColor: "#070a20",
          },
        }
      : {
          ...common,
          light: { key: "#ffe0b8", keyIntensity: 2.95, keyDir: [-0.8, 0.95, 0.55], fill: "#dfe4e6", fillIntensity: 0.82, sky: "#fff0da", ground: "#a8ada8", skyIntensity: 0.42, leak: "#a0703e", softness: 0.26, maxPenumbra: 1.4 },
          lens: {
            focusBand: 0.5, ramp: 0.45, maxBlur: 7, nearGain: 1.2, farGain: 0.8, exposure: 0.85, tint: [1.01, 0.995, 0.985], contrast: 1.13, saturation: 0.99,
            greenDesat: 0.12, aoTint: "#3a4238", edgeLineColor: "#b0b4ae", haze: "#d5d6cd", hazeStart: 34, hazeEnd: 95, hazeAmount: 0.22,
            vignette: 0.035, vignetteColor: "#242a26", shadowTint: "#333c36", shadowLift: 0.025,
          },
        };
    const H = createHarness(options);
    H.renderer.domElement.setAttribute("role", "img");
    H.renderer.domElement.setAttribute("aria-label", "项目活动三维星图");
    this.H = H;
    const world = createWorld(H, C, layout);
    this.handles = world.handles;
    this.placeProject = world.placeProject;
    H.start();
    if (immediate) {
      for (const hinge of H.hinges) hinge.reset(1);
    }
    if (night) {
      for (const { hinge } of this.handles.values()) {
        hinge.group.traverse((o) => o.userData.setGlow?.(this.glowLevel));
      }
    }
    this.createSelectionRing(C);
    this.attachInput();
    this.setSelected(this.selectedId, true);
  }

  teardown() {
    this.detachInput();
    if (this.ring) {
      this.ring.geometry?.dispose?.();
      this.ring.material?.dispose?.();
      this.ring = null;
    }
    this.handles = new Map();
    this.itemsById = new Map();
    if (this.H) {
      try {
        this.H.dispose();
      } catch (error) {
        console.warn("[dashboard] orchard dispose failed", error);
      }
      this.H = null;
    }
  }

  createSelectionRing(C) {
    const H = this.H;
    if (!H) return;
    const geo = new THREE.RingGeometry(1.48, 1.86, 48);
    const mat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(C.recent),
      transparent: true,
      opacity: 0.55,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(geo, mat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.06;
    ring.visible = false;
    ring.renderOrder = 2;
    H.scene.add(ring);
    this.ring = ring;
    const inner = new THREE.Mesh(
      new THREE.RingGeometry(1.96, 2.04, 48),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(C.paperGold), transparent: true, opacity: 0.75, side: THREE.DoubleSide, depthWrite: false }),
    );
    inner.position.y = 0;
    ring.add(inner);
    this.ringPulse = inner;
    H.onStep((t) => {
      if (!this.ring || !this.ring.visible) return;
      this.ring.material.opacity = 0.5 + Math.sin(t * 2.4) * 0.14;
      if (this.ringPulse) this.ringPulse.material.opacity = 0.68 + Math.cos(t * 2.4) * 0.2;
    });
  }

  attachInput() {
    const el = this.container;
    if (!el) return;
    this.onPointerDown = (event) => {
      if (event.button !== 0) return;
      this.down = { x: event.clientX, y: event.clientY, moved: 0 };
      this.setHover(null);
    };
    this.onPointerMove = (event) => {
      if (this.down) {
        this.down.moved = Math.max(this.down.moved, Math.hypot(event.clientX - this.down.x, event.clientY - this.down.y));
        if (this.down.moved >= 4) this.setHover(null);
        return;
      }
      const id = this.pickAt(event.clientX, event.clientY);
      this.setHover(id, event.clientX, event.clientY);
    };
    this.onPointerUp = (event) => {
      if (!this.down) return;
      const moved = Math.max(this.down.moved, Math.hypot(event.clientX - this.down.x, event.clientY - this.down.y));
      this.down = null;
      if (moved >= 6) return;
      const id = this.pickAt(event.clientX, event.clientY);
      if (id) this.onSelect(id);
      this.setHover(id, event.clientX, event.clientY);
    };
    this.onPointerLeave = () => {
      this.down = null;
      this.setHover(null);
    };
    el.addEventListener("pointerdown", this.onPointerDown);
    el.addEventListener("pointermove", this.onPointerMove);
    el.addEventListener("pointerup", this.onPointerUp);
    el.addEventListener("pointercancel", this.onPointerUp);
    el.addEventListener("pointerleave", this.onPointerLeave);
  }

  detachInput() {
    const el = this.container;
    if (!el || !this.onPointerDown) return;
    el.removeEventListener("pointerdown", this.onPointerDown);
    el.removeEventListener("pointermove", this.onPointerMove);
    el.removeEventListener("pointerup", this.onPointerUp);
    el.removeEventListener("pointercancel", this.onPointerUp);
    el.removeEventListener("pointerleave", this.onPointerLeave);
    this.onPointerDown = null;
  }

  setHover(id, clientX, clientY) {
    this.hoverId = id;
    const canvas = this.H && this.H.renderer ? this.H.renderer.domElement : null;
    if (canvas) canvas.style.cursor = id ? "pointer" : "";
    this.onHover(id, id ? { clientX, clientY } : null);
  }

  pickAt(clientX, clientY) {
    const H = this.H;
    if (!H || !this.handles.size) return null;
    const canvas = H.renderer.domElement;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const nx = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ny = -((clientY - rect.top) / rect.height) * 2 + 1;
    if (nx < -1 || nx > 1 || ny < -1 || ny > 1) return null;
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(new THREE.Vector2(nx, ny), H.camera);
    const roots = [];
    for (const { hinge } of this.handles.values()) roots.push(hinge.group);
    const hits = raycaster.intersectObjects(roots, true);
    for (const hit of hits) {
      let obj = hit.object;
      while (obj) {
        if (obj.userData && obj.userData.projectId) return obj.userData.projectId;
        obj = obj.parent;
      }
    }
    return null;
  }

  update(projects, selectedId) {
    if (this.disposed) return;
    this.rawProjects = Array.isArray(projects) ? projects : [];
    this.selectedId = selectedId;
    const items = this.currentItems();
    const layout = orchardLayout(items);
    if (layout.signature !== this.layoutSig) {
      this.build(this.rawProjects, { immediate: true, preserveCamera: true });
      return;
    }
    // Same layout: swap only the cards whose printed content changed.
    this.layout = layout;
    this.itemsById = layout.byId;
    const nextKey = new Map(items.map((it) => [it.id, `${it.name}|${it.state}|${it.cases}|${it.pass}|${it.fail}|${it.hasRun}|${it.code}`]));
    let changed = false;
    for (const [id, handle] of [...this.handles]) {
      const item = layout.byId.get(id);
      if (!item) {
        this.H.removeHinge(handle.hinge);
        this.handles.delete(id);
        changed = true;
        continue;
      }
      const oldItem = handle.item;
      const oldKey = `${oldItem.name}|${oldItem.state}|${oldItem.cases}|${oldItem.pass}|${oldItem.fail}|${oldItem.hasRun}|${oldItem.code}`;
      if (oldKey !== nextKey.get(id)) {
        this.H.removeHinge(handle.hinge);
        const h = this.placeProject(item, { immediate: true });
        if (this.theme === "dark") {
          h.group.traverse((o) => o.userData.setGlow?.(this.glowLevel));
        }
        changed = true;
      }
    }
    if (changed && this.selectedId) {
      // a replaced card may be the selected one: refresh highlight
      this.applySelectedHighlight(this.selectedId, true);
    } else {
      this.applySelectedHighlight(this.selectedId, false);
    }
    if (this.theme === "dark" && changed) {
      for (const { hinge } of this.handles.values()) {
        hinge.group.traverse((o) => o.userData.setGlow?.(this.glowLevel));
      }
    }
  }

  setSelected(id) {
    this.selectedId = id;
    this.applySelectedHighlight(id, false);
  }

  applySelectedHighlight(id, force) {
    for (const [pid, handle] of this.handles) {
      const want = pid === id ? 1.07 : 1;
      if (force || handle.hinge.group.scale.x !== want) handle.hinge.group.scale.setScalar(want);
    }
    if (!this.ring) return;
    const item = id ? this.itemsById.get(id) : null;
    if (!item) {
      this.ring.visible = false;
      return;
    }
    this.ring.visible = true;
    this.ring.position.set(item.x, 0.06, item.z);
    const scale = item.scale * 0.86;
    this.ring.scale.setScalar(Math.max(0.8, scale));
  }

  setTheme(theme) {
    const next = theme === "dark" ? "dark" : "light";
    if (next === this.theme) return;
    this.theme = next;
    this.build(this.rawProjects, { immediate: true, preserveCamera: true });
  }

  dispose() {
    this.disposed = true;
    this.teardown();
  }
}
