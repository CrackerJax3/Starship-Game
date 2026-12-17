// Coastal vegetation around the pad (Starbase / Boca Chica): palms, yucca and
// agave, sea oats and tall grass, low scrub. Flat-vector sprites in the
// ground's palette, drawn procedurally ONCE per (variant, depth layer, dpr) to
// an offscreen canvas; each frame is then one setTransform + drawImage per
// visible plant. The plants stand still (no sway or blast bending): moving
// scenery cost frame time on phones during the low-altitude landing.
//
// Three depth layers: far (small, hazy, slower parallax), mid (on the
// horizon), near (bigger, darker, faster). Plants keep clear of the tower,
// the launch mount, the plume and the on-screen stick (nothing inside |x| < 110)
// and the near layer stays outside the pad trapezoid. Everything is skipped
// once the camera has climbed above the ground.
//
// Placement is pure (seeded) so it can be unit tested without a DOM.

// --- ground profile ------------------------------------------------------
// Top surface of Ground-bare.png (drawn centred at world (0, 220)), sampled
// every 50 px from x = -1900: world y of the first solid row. x <= -350 is the
// sand dune, the rest is grass. Outside [-1880, 2150] there is no strip.
const PROFILE_X0 = -1900;
const PROFILE_STEP = 50;
const PROFILE = [
  203, 142, 93, 67, 92, 135, 178, 152, 111, 86, 77, 88, 119, 148, 133, 111, 90, 70,
  60, 52, 46, 41, 38, 36, 36, 36, 38, 43, 50, 64, 84, 122, 149, 147, 136, 129, 127,
  124, 124, 124, 124, 124, 124, 127, 127, 130, 130, 130, 132, 138, 149, 157, 165,
  174, 179, 179, 183, 186, 191, 193, 193, 193, 194, 190, 185, 180, 175, 169, 169,
  169, 178, 186, 196, 201, 209, 212, 216, 218, 218, 221, 221, 226, 241,
];
export const SAND_MAX_X = -350;
export const STRIP_MIN_X = -1880;
export const STRIP_MAX_X = 2150;
export const CLEAR_HALF_WIDTH = 110; // no plant body inside |x| < 110: tower, mount, plume, stick
export const PLANT_SEED = 20261208;

export function surfaceY(x) {
  const f = (x - PROFILE_X0) / PROFILE_STEP;
  const i = Math.max(0, Math.min(PROFILE.length - 2, Math.floor(f)));
  const t = Math.max(0, Math.min(1, f - i));
  return PROFILE[i] + (PROFILE[i + 1] - PROFILE[i]) * t;
}
export const isSand = (x) => x <= SAND_MAX_X;

// --- depth layers ----------------------------------------------------------
export const LAYERS = [
  {
    name: 'far', scale: 0.55, parallax: 0.85, haze: 0.45, shade: 0,
  },
  {
    name: 'mid', scale: 0.85, parallax: 1, haze: 0, shade: 0,
  },
  {
    name: 'near', scale: 1.15, parallax: 1.12, haze: 0, shade: 0.16,
  },
];

// Bounding box (CSS px at layer scale 1, anchored bottom centre) of every
// variant, crowns and leaf tips included.
const PALM_SIZE = [80, 64, 105]; // trunk + crown scale used by the palm art
export const VARIANT_H = {
  palm: [94, 76, 116], // feather palm (leaning), short feather palm, tall fan palm
  yucca: [30, 62, 26], // yucca rosette, flowering yucca, agave
  oats: [46, 56, 40], // sea oats, dense sea oats, tall grass clump
  scrub: [20, 26, 22], // low scrub, round bush, flowering scrub (sea ox-eye)
  xmas: [104], // decorated Christmas tree (holiday season only)
};
export const VARIANT_W = {
  palm: [108, 74, 56],
  yucca: [40, 40, 54],
  oats: [46, 50, 52],
  scrub: [50, 40, 46],
  xmas: [64],
};

// Holiday season only: a decorated tree on the grass left of the tower, in front of the palm, in the
// mid layer so it stays put on screen while the stick and tower stay clear.
export const HOLIDAY_ANCHORS = [
  {
    type: 'xmas', variant: 0, layer: 1, x: -150, depth: 16, flip: false,
  },
];

// Near-pad composition (fixed so the phone view, about +-180 px, always has a
// palm and some low plants on both sides of the stick).
export const ANCHORS = [
  {
    type: 'palm', variant: 1, layer: 0, x: -246, depth: 3, flip: true,
  },
  {
    type: 'palm', variant: 2, layer: 0, x: 268, depth: 3, flip: false,
  },
  {
    type: 'scrub', variant: 0, layer: 1, x: -212, depth: 15, flip: false,
  },
  {
    type: 'palm', variant: 0, layer: 1, x: -160, depth: 12, flip: true,
  },
  {
    type: 'oats', variant: 2, layer: 1, x: -186, depth: 18, flip: false,
  },
  {
    type: 'oats', variant: 0, layer: 1, x: -132, depth: 20, flip: false,
  },
  {
    type: 'yucca', variant: 1, layer: 1, x: 142, depth: 20, flip: false,
  },
  {
    type: 'palm', variant: 2, layer: 1, x: 176, depth: 9, flip: true,
  },
  {
    type: 'scrub', variant: 1, layer: 1, x: 162, depth: 18, flip: true,
  },
  {
    type: 'scrub', variant: 2, layer: 1, x: 222, depth: 16, flip: false,
  },
];
const FILL_INNER = 290; // seeded fill starts outside the anchors

// Weighted type tables per layer / surface.
const MIX = {
  far: [['palm', 4], ['scrub', 4], ['yucca', 1]],
  midGrass: [['palm', 2], ['yucca', 2], ['oats', 3], ['scrub', 3]],
  midSand: [['oats', 5], ['scrub', 3], ['yucca', 2]],
  near: [['oats', 4], ['scrub', 3], ['yucca', 3]], // no tall palms in front
};
const GAPS = { far: [95, 175], mid: [85, 160], near: [150, 250] };

/* eslint-disable no-bitwise */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/* eslint-enable no-bitwise */

function pick(rng, table) {
  const total = table.reduce((s, [, w]) => s + w, 0);
  let r = rng() * total;
  for (let i = 0; i < table.length; i += 1) {
    r -= table[i][1];
    if (r < 0) return table[i][0];
  }
  return table[table.length - 1][0];
}

// The launch pad (Launchpad.png at (0, 300)) is a trapezoid: top edge y = 170
// about +-250 wide, widening to +-420 at y = 430. Near plants stay outside.
export function clearsPad(x, y, halfW) {
  if (y < 170) return true;
  return Math.abs(x) - halfW > 260 + (y - 170) * 0.66;
}

function plantAt(type, variant, layer, x, y, rng, flip) {
  return {
    type,
    variant,
    layer,
    x: Math.round(x),
    y: Math.round(y),
    phase: rng() * Math.PI * 2,
    speed: 0.8 + rng() * 0.6,
    flip,
  };
}

// Deterministic plant list, sorted back to front (far -> near, then by y).
export function placePlants(seed = PLANT_SEED, { holiday = false } = {}) {
  const rng = mulberry32(seed);
  const out = ANCHORS.map((a) => plantAt(a.type, a.variant, a.layer, a.x, surfaceY(a.x) + a.depth, rng, a.flip));
  const extra = holiday ? HOLIDAY_ANCHORS.map((a) => plantAt(a.type, a.variant, a.layer, a.x, surfaceY(a.x) + a.depth, () => 0.5, a.flip)) : [];
  LAYERS.forEach((layer, li) => {
    const [g0, g1] = GAPS[layer.name];
    let x = STRIP_MIN_X + rng() * g1;
    while (x < STRIP_MAX_X) {
      const sand = isSand(x);
      let type;
      let y;
      if (layer.name === 'far') {
        type = sand ? null : pick(rng, MIX.far); // the dune hides the far layer
        y = surfaceY(x) + 2 + rng() * 3;
      } else if (layer.name === 'mid') {
        type = pick(rng, sand ? MIX.midSand : MIX.midGrass);
        y = surfaceY(x) + 7 + rng() * (sand ? 30 : 16);
      } else {
        type = pick(rng, MIX.near);
        y = 214 + rng() * 48;
      }
      if (type) {
        const variant = Math.floor(rng() * VARIANT_H[type].length);
        const halfW = (VARIANT_W[type][variant] * layer.scale) / 2;
        const flip = rng() < 0.5;
        const inner = Math.abs(x) - halfW < FILL_INNER;
        if (!inner && (li !== 2 || clearsPad(x, y, halfW))) out.push(plantAt(type, variant, li, x, y, rng, flip));
      }
      x += g0 + rng() * (g1 - g0);
    }
  });
  return out.concat(extra).sort((a, b) => (a.layer - b.layer) || (a.y - b.y));
}

// Screen x of a plant: the mid layer is locked to the world, far drifts
// slower and near faster when the camera pans sideways.
export function plantScreenX(p, cameraX, viewW) {
  return viewW / 2 + (cameraX - viewW / 2) * LAYERS[p.layer].parallax + p.x;
}

// Highest world y any plant reaches (top of the tallest sprite).
export function plantsTopY(plants) {
  return plants.reduce((m, p) => Math.min(m, p.y - VARIANT_H[p.type][p.variant] * LAYERS[p.layer].scale), Infinity);
}

// Plants on screen for a camera (pure; used by tests and the debug counter).
export function visiblePlants(plants, cameraX, cameraY, viewW, viewH) {
  if (cameraY + plantsTopY(plants) > viewH) return [];
  return plants.filter((p) => {
    const s = LAYERS[p.layer].scale;
    const sx = plantScreenX(p, cameraX, viewW);
    const halfW = (VARIANT_W[p.type][p.variant] * s) / 2 + 4;
    const sy = cameraY + p.y;
    return sx + halfW > 0 && sx - halfW < viewW && sy > 0 && sy - VARIANT_H[p.type][p.variant] * s < viewH;
  });
}

// Plants that would sit under the on-screen stick while the ship rests on the
// pad (camera centred on (0, 0)). `zone` is the stick's circle in CSS px:
// {x, y, r}. Desktop puts the stick at (0.75 W, 0.75 H), so this depends on
// the window size and is recomputed on resize.
export function keepOutMask(plants, viewW, viewH, zone) {
  return plants.map((p) => {
    if (!zone) return false;
    const s = LAYERS[p.layer].scale;
    const halfW = (VARIANT_W[p.type][p.variant] * s) / 2;
    const top = viewH / 2 + p.y - VARIANT_H[p.type][p.variant] * s;
    const bottom = viewH / 2 + p.y;
    const x = viewW / 2 + p.x;
    const nx = Math.max(x - halfW, Math.min(zone.x, x + halfW));
    const ny = Math.max(top, Math.min(zone.y, bottom));
    return Math.hypot(nx - zone.x, ny - zone.y) < zone.r;
  });
}

// --- sprite art --------------------------------------------------------------
const C = {
  frond: '#1f8a3c',
  frondHi: '#36a852',
  frondLine: '#0d5a26',
  fan: '#3a9a5a',
  fanHi: '#58b574',
  fanLine: '#1c6438',
  trunk: '#a47a4c',
  trunkDark: '#7f5a37',
  trunkLine: '#5a3d24',
  skirt: '#b58d55',
  skirtLine: '#7a5a30',
  nut: '#6b4a2a',
  yucca: '#4f9a78',
  yuccaBack: '#3c8064',
  yuccaLine: '#24604a',
  agave: '#7fae9c',
  agaveBack: '#699886',
  agaveLine: '#46705f',
  bloom: '#f6f0d4',
  bloomLine: '#b8ab80',
  stalk: '#8c8a4c',
  blade: '#8fb35a',
  bladeBack: '#7ba04b',
  bladeLine: '#557530',
  oatStem: '#bca868',
  oatHead: '#dcc27c',
  oatHeadLine: '#9a8248',
  grass: '#3f9e48',
  grassBack: '#348a3c',
  grassLine: '#1f6428',
  scrub: '#1e7f3a',
  scrubHi: '#2f9c4a',
  scrubLine: '#0f5426',
  flower: '#f2c531',
  flowerLine: '#b38a10',
  flowerEye: '#8a5a12',
};
const LINE = 1.3;
const D2R = Math.PI / 180;

function paint(ctx, fill, line, lw = LINE) {
  ctx.fillStyle = fill;
  ctx.fill();
  if (line) {
    ctx.lineWidth = lw;
    ctx.strokeStyle = line;
    ctx.stroke();
  }
}

// Tapered leaf from (x0, y0) to its tip; `bend` pushes the middle sideways.
function leaf(ctx, x0, y0, x1, y1, w, bend, fill, line, lw) {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len;
  const ny = dx / len;
  const cx = (x0 + x1) / 2 + nx * bend;
  const cy = (y0 + y1) / 2 + ny * bend;
  ctx.beginPath();
  ctx.moveTo(x0 + (nx * w) / 2, y0 + (ny * w) / 2);
  ctx.quadraticCurveTo(cx + nx * w, cy + ny * w, x1, y1);
  ctx.quadraticCurveTo(cx - nx * w, cy - ny * w, x0 - (nx * w) / 2, y0 - (ny * w) / 2);
  ctx.closePath();
  paint(ctx, fill, line, lw);
  return [cx, cy];
}

// Curved tapered trunk from the base to (tx, ty) with ring marks.
function trunk(ctx, tx, ty, w0, w1, curve, rings) {
  const cx = tx * 0.15 + curve;
  const cy = ty * 0.55;
  const pt = (t) => {
    const u = 1 - t;
    return [2 * u * t * cx + t * t * tx, 2 * u * t * cy + t * t * ty];
  };
  const left = [];
  const right = [];
  const N = 12;
  for (let i = 0; i <= N; i += 1) {
    const t = i / N;
    const [x, y] = pt(t);
    const [xa, ya] = pt(Math.min(1, t + 0.01));
    const [xb, yb] = pt(Math.max(0, t - 0.01));
    const len = Math.hypot(xa - xb, ya - yb) || 1;
    const nx = -(ya - yb) / len;
    const ny = (xa - xb) / len;
    const w = (w0 + (w1 - w0) * t) / 2;
    left.push([x + nx * w, y + ny * w]);
    right.push([x - nx * w, y - ny * w]);
  }
  ctx.beginPath();
  left.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  right.reverse().forEach(([x, y]) => ctx.lineTo(x, y));
  ctx.closePath();
  paint(ctx, C.trunk, C.trunkLine);
  if (!rings) return;
  ctx.strokeStyle = C.trunkDark;
  ctx.lineWidth = 1;
  right.reverse();
  for (let i = 1; i < N; i += 1) {
    ctx.beginPath();
    ctx.moveTo(left[i][0], left[i][1]);
    ctx.lineTo(right[i][0], right[i][1] - 1.2);
    ctx.stroke();
  }
}

function featherPalm(ctx, h, lean) {
  const crownX = lean * h * 0.22;
  const crownY = -h * 0.84;
  trunk(ctx, crownX, crownY, 7, 4.5, -lean * h * 0.06, true);
  const L = h * 0.42;
  // [angle (0 = right, -90 = up), length factor, droop]
  const fronds = [[-178, 0.95, 0.55], [-150, 1, 0.35], [-118, 0.85, 0.2], [-62, 0.85, 0.2],
    [-30, 1, 0.35], [-2, 0.95, 0.55], [160, 0.75, 0.5], [20, 0.75, 0.5]];
  const drawFrond = ([a, lf, droop], fill) => {
    const len = L * lf;
    const tx = crownX + Math.cos(a * D2R) * len;
    const ty = crownY + Math.sin(a * D2R) * len + droop * len * 0.7;
    const dir = Math.cos(a * D2R) >= 0 ? 1 : -1;
    const [mx, my] = leaf(ctx, crownX, crownY, tx, ty, len * 0.2, -dir * len * 0.22, fill, C.frondLine, 1.1);
    ctx.beginPath(); // midrib
    ctx.moveTo(crownX, crownY);
    ctx.quadraticCurveTo(mx, my, tx, ty);
    ctx.lineWidth = 0.8;
    ctx.strokeStyle = C.frondLine;
    ctx.stroke();
  };
  fronds.slice(6).forEach((f) => drawFrond(f, C.frond));
  [[-4, 3], [3, 3.5], [0, 6]].forEach(([dx, dy]) => {
    ctx.beginPath();
    ctx.arc(crownX + dx, crownY + dy, 2.6, 0, Math.PI * 2);
    paint(ctx, C.nut, C.trunkLine, 0.8);
  });
  fronds.slice(0, 6).forEach((f, i) => drawFrond(f, i % 2 ? C.frondHi : C.frond));
}

// Tall skinny Washingtonia with a dry skirt and a round fan crown.
function fanPalm(ctx, h) {
  const crownX = h * 0.05;
  const crownY = -h * 0.86;
  trunk(ctx, crownX, crownY + 10, 5.5, 4, h * 0.03, false);
  ctx.beginPath(); // dry skirt of dead fronds
  ctx.moveTo(crownX - 6, crownY);
  ctx.lineTo(crownX + 6, crownY);
  ctx.lineTo(crownX + 8, crownY + 17);
  for (let i = 0; i <= 6; i += 1) ctx.lineTo(crownX + 8 - (16 * i) / 6, crownY + 17 + (i % 2 ? 4 : 0));
  ctx.closePath();
  paint(ctx, C.skirt, C.skirtLine, 1);
  const R = h * 0.16;
  const fan = (a, r, fill) => {
    const ax = crownX + Math.cos(a * D2R) * r * 0.25;
    const ay = crownY + Math.sin(a * D2R) * r * 0.25;
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.arc(ax, ay, r, (a - 22) * D2R, (a + 22) * D2R);
    ctx.closePath();
    paint(ctx, fill, C.fanLine, 1);
    ctx.beginPath(); // a few rays
    [-11, 0, 11].forEach((da) => {
      ctx.moveTo(ax, ay);
      ctx.lineTo(ax + Math.cos((a + da) * D2R) * r * 0.92, ay + Math.sin((a + da) * D2R) * r * 0.92);
    });
    ctx.lineWidth = 0.6;
    ctx.strokeStyle = C.fanLine;
    ctx.stroke();
  };
  [[160, 0.9], [20, 0.9], [200, 0.8], [-20, 0.8]].forEach(([a, f]) => fan(a, R * f, C.fan));
  [[-150, 1], [-30, 1], [-120, 1.05], [-60, 1.05], [-90, 1.1]].forEach(([a, f], i) => fan(a, R * f, i % 2 ? C.fanHi : C.fan));
}

function rosette(ctx, n, spread, len, w, back, fill, line, lean = 0) {
  const leaves = [];
  for (let i = 0; i < n; i += 1) {
    const f = n === 1 ? 0.5 : i / (n - 1);
    const a = -90 - spread / 2 + spread * f + lean;
    const centre = 1 - Math.abs(f - 0.5) * 2;
    leaves.push({ a, l: len * (0.62 + 0.38 * centre), back: i % 2 === 1 });
  }
  const draw = (lf, col) => {
    const tx = Math.cos(lf.a * D2R) * lf.l;
    const ty = -2 + Math.sin(lf.a * D2R) * lf.l;
    leaf(ctx, 0, -1, tx, ty, w, (tx > 0 ? -1 : 1) * lf.l * 0.06, col, line, 1);
  };
  leaves.filter((l) => l.back).forEach((l) => draw(l, back));
  leaves.filter((l) => !l.back).forEach((l) => draw(l, fill));
}

function yucca(ctx, flowering) {
  if (flowering) {
    ctx.beginPath();
    ctx.moveTo(0, -10);
    ctx.quadraticCurveTo(2, -36, 1, -60);
    ctx.lineWidth = 2;
    ctx.strokeStyle = C.stalk;
    ctx.stroke();
    for (let i = 0; i < 9; i += 1) {
      const y = -34 - i * 2.9;
      const side = i % 2 ? 1 : -1;
      const r = 3.3 - i * 0.15;
      ctx.beginPath();
      ctx.ellipse(1 + side * (3.2 - i * 0.18), y, r, r * 0.8, 0, 0, Math.PI * 2);
      paint(ctx, C.bloom, C.bloomLine, 0.8);
    }
  }
  rosette(ctx, 11, 150, 30, 3.4, C.yuccaBack, C.yucca, C.yuccaLine);
}

function agave(ctx) {
  const n = 7;
  const spread = 165;
  const len = 27;
  rosette(ctx, n, spread, len, 7, C.agaveBack, C.agave, C.agaveLine);
  ctx.beginPath(); // spiny tips, on the same leaf geometry as rosette()
  for (let i = 0; i < n; i += 1) {
    const f = i / (n - 1);
    const a = (-90 - spread / 2 + spread * f) * D2R;
    const l = len * (0.62 + 0.38 * (1 - Math.abs(f - 0.5) * 2));
    const x = Math.cos(a) * l;
    const y = -2 + Math.sin(a) * l;
    ctx.moveTo(x + 1, y);
    ctx.arc(x, y, 1, 0, Math.PI * 2);
  }
  ctx.fillStyle = C.agaveLine;
  ctx.fill();
}

function oats(ctx, stems, h, heads) {
  const blades = heads ? 9 : 12;
  const bladeCol = heads ? C.blade : C.grass;
  const backCol = heads ? C.bladeBack : C.grassBack;
  const line = heads ? C.bladeLine : C.grassLine;
  for (let i = 0; i < blades; i += 1) { // arching blades
    const f = i / (blades - 1);
    const a = -90 + (f - 0.5) * 120;
    const l = (heads ? 26 : h) * (0.6 + 0.4 * (1 - Math.abs(f - 0.5) * 2));
    const tx = Math.cos(a * D2R) * l + (f - 0.5) * 10;
    const ty = Math.sin(a * D2R) * l * 0.95;
    leaf(ctx, (f - 0.5) * 6, 0, tx, ty, 2.2, (tx > 0 ? -1 : 1) * l * 0.15, i % 2 ? backCol : bladeCol, line, 0.8);
  }
  if (!heads) return;
  for (let s = 0; s < stems; s += 1) {
    const f = stems === 1 ? 0.5 : s / (stems - 1);
    const bx = (f - 0.5) * 8;
    const tx = (f - 0.5) * 22;
    const top = -h * (0.86 + 0.14 * (1 - Math.abs(f - 0.5) * 2));
    const nod = f < 0.5 ? -1 : 1;
    ctx.beginPath();
    ctx.moveTo(bx, 0);
    ctx.quadraticCurveTo(tx * 0.4, top * 0.6, tx, top);
    ctx.quadraticCurveTo(tx + nod * 4, top - 2, tx + nod * 6, top + 5);
    ctx.lineWidth = 1.1;
    ctx.strokeStyle = C.oatStem;
    ctx.stroke();
    for (let k = 0; k < 6; k += 1) { // flat hanging spikelets
      const px = tx + nod * (k * 1.1) - nod * 1;
      const py = top + 2 + k * 3;
      ctx.beginPath();
      ctx.ellipse(px + nod * 2.6, py, 3.1, 1.6, nod * 1.15, 0, Math.PI * 2);
      paint(ctx, C.oatHead, C.oatHeadLine, 0.7);
    }
  }
}

function scrub(ctx, lumps, flowers) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(-60, -60, 120, 60.5);
  ctx.clip();
  lumps.forEach(([x, y, r]) => {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    paint(ctx, C.scrub, C.scrubLine);
  });
  ctx.fillStyle = C.scrubHi;
  lumps.forEach(([x, y, r]) => {
    ctx.beginPath();
    ctx.arc(x - r * 0.28, y - r * 0.3, r * 0.5, 0, Math.PI * 2);
    ctx.fill();
  });
  ctx.restore();
  (flowers || []).forEach(([x, y]) => {
    ctx.beginPath();
    ctx.arc(x, y, 2.2, 0, Math.PI * 2);
    paint(ctx, C.flower, C.flowerLine, 0.7);
    ctx.beginPath();
    ctx.arc(x, y, 0.8, 0, Math.PI * 2);
    ctx.fillStyle = C.flowerEye;
    ctx.fill();
  });
}

// Christmas tree: three stacked tiers, a trunk, a gold star, baubles and a
// swag of lights. Baked once like every plant, so it costs nothing per frame.
const XMAS_LIGHTS = ['#ff3b3b', '#ffd23b', '#3bdc6e', '#3b8bff'];
function xmasTree(ctx) {
  ctx.beginPath();
  ctx.rect(-5, -12, 10, 12);
  paint(ctx, C.trunk, C.trunkLine);
  const tiers = [[-12, 30, 34], [-36, 24, 30], [-58, 17, 28]]; // [baseY, halfW, height]
  tiers.forEach(([y, hw, th]) => {
    ctx.beginPath();
    ctx.moveTo(-hw, y);
    ctx.quadraticCurveTo(0, y + 5, hw, y);
    ctx.lineTo(0, y - th);
    ctx.closePath();
    paint(ctx, '#1d7a3a', '#0d4a22');
  });
  // light swags across each tier
  tiers.forEach(([y, hw, th], t) => {
    const n = 5 - t;
    for (let i = 0; i < n; i += 1) {
      const f = (i + 0.5) / n;
      const x = -hw * 0.8 + f * hw * 1.6;
      const yy = y - th * 0.3 + Math.sin(f * Math.PI) * 4;
      ctx.beginPath();
      ctx.arc(x, yy, 2.4, 0, Math.PI * 2);
      ctx.fillStyle = XMAS_LIGHTS[(i + t) % XMAS_LIGHTS.length];
      ctx.shadowColor = ctx.fillStyle;
      ctx.shadowBlur = 4;
      ctx.fill();
    }
  });
  ctx.shadowBlur = 0;
  // star
  ctx.beginPath();
  for (let i = 0; i < 10; i += 1) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const r = i % 2 ? 3.2 : 7.5;
    const x = Math.cos(a) * r;
    const y = -90 + Math.sin(a) * r;
    if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
  }
  ctx.closePath();
  paint(ctx, '#ffd23b', '#b38a10', 1);
}

// Every variant draws with its anchor (base centre) at the origin, up = -y.
const ART = {
  xmas: [xmasTree],
  palm: [
    (ctx) => featherPalm(ctx, PALM_SIZE[0], 1),
    (ctx) => featherPalm(ctx, PALM_SIZE[1], -0.45),
    (ctx) => fanPalm(ctx, PALM_SIZE[2]),
  ],
  yucca: [(ctx) => yucca(ctx, false), (ctx) => yucca(ctx, true), agave],
  oats: [
    (ctx) => oats(ctx, 3, VARIANT_H.oats[0], true),
    (ctx) => oats(ctx, 5, VARIANT_H.oats[1], true),
    (ctx) => oats(ctx, 0, VARIANT_H.oats[2], false),
  ],
  scrub: [
    (ctx) => scrub(ctx, [[-20, -4, 6], [-11, -8, 9], [0, -10, 10], [11, -8, 9], [19, -4, 6]]),
    (ctx) => scrub(ctx, [[-11, -8, 9], [10, -9, 9], [0, -15, 11], [-4, -6, 8], [6, -5, 8]]),
    (ctx) => scrub(
      ctx,
      [[-17, -5, 7], [-7, -10, 9], [5, -11, 9], [15, -6, 7]],
      [[-14, -10], [-4, -16], [7, -17], [15, -11], [1, -9], [-9, -5]],
    ),
  ],
};

const MARGIN = 5;
const HAZE = 'rgb(178, 208, 238)'; // matches the low sky near the horizon

function buildSprite(type, variant, layer, dpr) {
  const w = VARIANT_W[type][variant] + MARGIN * 2;
  const h = VARIANT_H[type][variant] + MARGIN * 2;
  const res = layer.scale * Math.min(dpr, 3);
  const c = document.createElement('canvas');
  c.width = Math.ceil(w * res);
  c.height = Math.ceil(h * res);
  const ctx = c.getContext('2d');
  ctx.scale(res, res);
  ctx.translate(w / 2, h - MARGIN);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ART[type][variant](ctx);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = 'source-atop';
  if (layer.haze) {
    ctx.globalAlpha = layer.haze;
    ctx.fillStyle = HAZE;
    ctx.fillRect(0, 0, c.width, c.height);
  }
  if (layer.shade) {
    ctx.globalAlpha = layer.shade;
    ctx.fillStyle = '#05200c';
    ctx.fillRect(0, 0, c.width, c.height);
  }
  return {
    canvas: c,
    ax: (w / 2) * layer.scale,
    ay: (h - MARGIN) * layer.scale,
    dw: w * layer.scale,
    dh: h * layer.scale,
  };
}

export class Plants {
  // dpr(): current device pixel ratio; keepOut(): the on-screen stick
  // circle {x, y, r} in CSS px, or null.
  constructor({
    dpr = () => 1, keepOut = () => null, seed = PLANT_SEED, holiday = false,
  } = {}) {
    this.plants = placePlants(seed, { holiday });
    this.topY = plantsTopY(this.plants);
    this.dpr = dpr;
    this.keepOut = keepOut;
    this.hidden = [];
    this.hiddenKey = '';
    this.cache = null;
    this.cacheDpr = 0;
    this.drawn = 0;
  }

  update() {} // eslint-disable-line class-methods-use-this -- Scene calls update() on every object

  sprites(d) {
    if (this.cache && this.cacheDpr === d) return this.cache;
    this.cache = {};
    this.cacheDpr = d;
    this.cacheBytes = 0;
    this.plants.forEach((p) => {
      const key = `${p.type}${p.variant}_${p.layer}`;
      if (!this.cache[key]) {
        this.cache[key] = buildSprite(p.type, p.variant, LAYERS[p.layer], d);
        this.cacheBytes += this.cache[key].canvas.width * this.cache[key].canvas.height * 4;
      }
    });
    return this.cache;
  }

  // Plants are static: no sway, no bending in the plume's blast. Each one is
  // a plain translate + drawImage, snapped to whole device pixels so WebKit
  // can copy the sprite without resampling a sheared image every frame.
  drawPlant(ctx, p, cache, Camera, W, H, d) {
    const s = cache[`${p.type}${p.variant}_${p.layer}`];
    const sx = plantScreenX(p, Camera.x, W);
    const sy = Camera.y + p.y;
    if (sx + s.dw / 2 < 0 || sx - s.dw / 2 > W || sy < 0 || sy - s.dh > H) return;
    ctx.setTransform(p.flip ? -d : d, 0, 0, d, Math.round(sx * d), Math.round(sy * d));
    ctx.drawImage(s.canvas, -s.ax, -s.ay, s.dw, s.dh);
    this.drawn += 1;
  }

  render(ctx, Camera) {
    this.drawn = 0;
    const W = window.innerWidth;
    const H = window.innerHeight;
    if (Camera.y + this.topY > H) return; // camera high above the ground
    const d = this.dpr();
    const cache = this.sprites(d);
    const zone = this.keepOut();
    const key = zone ? `${W}x${H}:${zone.x},${zone.y},${zone.r}` : `${W}x${H}`;
    if (key !== this.hiddenKey) {
      this.hiddenKey = key;
      this.hidden = keepOutMask(this.plants, W, H, zone);
    }
    for (let i = 0; i < this.plants.length; i += 1) {
      if (!this.hidden[i]) this.drawPlant(ctx, this.plants[i], cache, Camera, W, H, d);
    }
    ctx.setTransform(d, 0, 0, d, 0, 0);
  }
}
