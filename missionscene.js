// Moon and Mars backdrops, and the ship-type sprites. Drawn procedurally so
// the update needs no new art files (real art can replace these later).
import { MISSION_SURFACE_Y, PAD_HALF_WIDTH } from './missions.js';

function clamp01(v) { return Math.max(0, Math.min(1, v)); }

// Repeatable pseudo-random number for an integer cell (terrain features).
function cellRand(i, salt = 0) {
  const x = Math.sin(i * 127.1 + salt * 311.7) * 43758.5453;
  return x - Math.floor(x);
}

const LOOK = {
  moon: {
    skyTop: '#000000',
    skyLow: '#0b0b10',
    hills: '#3c3c44',
    ground: '#7f7f86',
    edge: '#b4b4bb',
    crater: 'rgba(40, 40, 48, 0.45)',
    craterRim: 'rgba(210, 210, 220, 0.35)',
  },
  mars: {
    skyTop: '#2a1820',
    skyLow: '#d29a66',
    hills: '#7c3a22',
    ground: '#a9502a',
    edge: '#d46c3c',
    crater: 'rgba(70, 25, 12, 0.4)',
    craterRim: 'rgba(240, 150, 100, 0.3)',
  },
};

// ── Sky ──────────────────────────────────────────────────────────────────────
function renderSky(ctx, m, W, H, viewY) {
  const look = LOOK[m.id];
  if (m.id === 'mars') {
    // Butterscotch near the ground, darker with altitude.
    const t = clamp01(-viewY / 16000);
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, mix('#c98a5a', look.skyTop, t));
    g.addColorStop(1, mix(look.skyLow, '#5a3328', t * 0.8));
    ctx.fillStyle = g;
  } else {
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, look.skyTop);
    g.addColorStop(1, look.skyLow);
    ctx.fillStyle = g;
  }
  ctx.fillRect(0, 0, W, H);
}

function hex(c) {
  const n = parseInt(c.slice(1), 16);
  /* eslint-disable no-bitwise */
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  /* eslint-enable no-bitwise */
}

function mix(a, b, t) {
  const A = hex(a);
  const B = hex(b);
  const c = A.map((v, i) => Math.round(v + (B[i] - v) * t));
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}

// Earth hanging in the lunar sky (slow parallax with altitude).
function renderEarthInSky(ctx, earthImg, W, H, viewY) {
  if (!earthImg || !(earthImg.naturalWidth || earthImg.width)) return;
  const r = Math.min(W, H) * 0.07;
  const cx = W - r - Math.max(18, W * 0.06);
  const cy = H * 0.3 + clamp01((viewY + 12000) / 12000) * H * 0.06;
  const glow = ctx.createRadialGradient(cx, cy, r * 0.9, cx, cy, r * 1.5);
  glow.addColorStop(0, 'rgba(110, 180, 255, 0.35)');
  glow.addColorStop(1, 'rgba(110, 180, 255, 0)');
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(cx, cy, r * 1.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.drawImage(earthImg, cx - r, cy - r, r * 2, r * 2);
}

// A small pale sun for Mars.
function renderMarsSun(ctx, W, H) {
  const cx = W * 0.22;
  const cy = H * 0.16;
  const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, 60);
  g.addColorStop(0, 'rgba(235, 240, 255, 0.95)');
  g.addColorStop(0.2, 'rgba(200, 215, 255, 0.6)');
  g.addColorStop(1, 'rgba(200, 215, 255, 0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(cx, cy, 60, 0, Math.PI * 2);
  ctx.fill();
}

// ── Ground ───────────────────────────────────────────────────────────────────
function hillHeight(x) {
  return 60 + 40 * Math.sin(x * 0.0021) + 28 * Math.sin(x * 0.0057 + 1.7) + 14 * Math.sin(x * 0.013 + 0.4);
}

function renderGround(ctx, m, Camera, W, H, now) {
  const look = LOOK[m.id];
  const groundY = MISSION_SURFACE_Y + Camera.y;
  if (groundY > H + 200) return;
  // distant hills (parallax 0.45)
  const par = 0.45;
  ctx.fillStyle = look.hills;
  ctx.beginPath();
  ctx.moveTo(0, groundY);
  for (let sx = 0; sx <= W + 20; sx += 20) {
    const wx = (sx - Camera.x) * par;
    ctx.lineTo(sx, groundY - hillHeight(wx) * (m.id === 'moon' ? 0.8 : 1.2));
  }
  ctx.lineTo(W, groundY);
  ctx.closePath();
  ctx.fill();
  // surface
  ctx.fillStyle = look.ground;
  ctx.fillRect(0, groundY, W, H - groundY + 10);
  ctx.strokeStyle = look.edge;
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(0, groundY);
  ctx.lineTo(W, groundY);
  ctx.stroke();
  // craters / rocks on a 520 px grid in world x
  const cell = 520;
  const first = Math.floor((-Camera.x - 200) / cell);
  const last = Math.floor((-Camera.x + W + 200) / cell);
  for (let i = first; i <= last; i += 1) {
    const wx = i * cell + cellRand(i) * cell * 0.7;
    if (Math.abs(wx - m.padX) < PAD_HALF_WIDTH + 120) continue; // keep the pad clear
    if ((m.zones || []).some((zx) => Math.abs(wx - zx) < (m.zoneHalf || 0) + 80)) continue; // and the outposts
    const sx = wx + Camera.x;
    const size = 18 + cellRand(i, 1) * 46;
    const depth = 8 + cellRand(i, 2) * 30;
    const sy = groundY + depth;
    ctx.fillStyle = look.crater;
    ctx.beginPath();
    ctx.ellipse(sx, sy, size, size * 0.28, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = look.craterRim;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(sx, sy, size, size * 0.28, 0, Math.PI * 0.05, Math.PI * 0.95);
    ctx.stroke();
  }
  renderPad(ctx, m, Camera, now);
}

function renderPad(ctx, m, Camera, now) {
  const x = m.padX + Camera.x;
  const y = MISSION_SURFACE_Y + Camera.y;
  const w = PAD_HALF_WIDTH;
  // base habitat next to the pad
  const hx = x + w + 110;
  ctx.fillStyle = m.id === 'moon' ? '#d7d9de' : '#e8d6c4';
  ctx.beginPath();
  ctx.arc(hx, y, 46, Math.PI, 0);
  ctx.fill();
  ctx.fillRect(hx + 40, y - 22, 70, 22);
  ctx.fillStyle = 'rgba(120, 200, 255, 0.85)';
  ctx.fillRect(hx - 10, y - 30, 20, 9);
  // pad deck
  ctx.fillStyle = '#4b4d52';
  ctx.fillRect(x - w, y - 10, w * 2, 12);
  ctx.fillStyle = '#6a6d73';
  ctx.fillRect(x - w, y - 12, w * 2, 4);
  // painted circle + H
  ctx.strokeStyle = 'rgba(255, 220, 90, 0.85)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.ellipse(x, y - 5, w * 0.55, 5, 0, 0, Math.PI * 2);
  ctx.stroke();
  // blinking edge lights
  const on = Math.floor(now / 450) % 2 === 0;
  ctx.fillStyle = on ? 'rgba(90, 255, 140, 1)' : 'rgba(90, 255, 140, 0.25)';
  [-1, 1].forEach((s) => {
    ctx.beginPath();
    ctx.arc(x + s * (w - 6), y - 16, 5, 0, Math.PI * 2);
    ctx.fill();
  });
}

// ── Mars dust storm ──────────────────────────────────────────────────────────
const dust = [];
function renderDust(ctx, W, H, wind, deltaTime, groundScreenY) {
  // Haze thickens near the ground.
  const nearGround = clamp01(1 - (groundScreenY - H) / 4000);
  const strength = clamp01(Math.abs(wind) / 190);
  const haze = 0.06 + 0.16 * strength * nearGround;
  ctx.fillStyle = `rgba(210, 130, 80, ${haze})`;
  ctx.fillRect(0, 0, W, H);
  const want = Math.round(30 + 50 * strength);
  while (dust.length < want) {
    dust.push({
      x: Math.random() * W, y: Math.random() * H, s: 1 + Math.random() * 2.5, v: 0.6 + Math.random() * 0.8,
    });
  }
  dust.length = Math.min(dust.length, want);
  ctx.fillStyle = 'rgba(240, 180, 130, 0.55)';
  const vx = wind * 2.2;
  dust.forEach((p) => {
    p.x += vx * p.v * deltaTime;
    p.y += 18 * p.v * deltaTime;
    if (p.x > W + 10) p.x -= W + 20;
    if (p.x < -10) p.x += W + 20;
    if (p.y > H + 10) p.y -= H + 20;
    ctx.fillRect(p.x, p.y, p.s * 3, p.s);
  });
}

// Everything behind the ships for a Moon/Mars mission.
export function renderMissionBackdrop(ctx, {
  mission, Camera, W, H, viewY, now, starField, hudBottom, earthImg,
}) {
  renderSky(ctx, mission, W, H, viewY);
  if (mission.id === 'moon') {
    starField.render(ctx, Camera, W, H, 1, hudBottom, now);
    renderEarthInSky(ctx, earthImg, W, H, viewY);
  } else {
    const stars = clamp01((-viewY - 8000) / 6000) * 0.7;
    if (stars > 0) starField.render(ctx, Camera, W, H, stars, hudBottom, now);
    renderMarsSun(ctx, W, H);
  }
  renderGround(ctx, mission, Camera, W, H, now);
}

// In front of the ships: Mars dust.
let lastDustAt = 0;
export function renderMissionForeground(ctx, {
  mission, Camera, W, H, wind, now, crates,
}) {
  (crates || []).forEach((c) => renderCrate(ctx, c, Camera));
  if (mission.id !== 'mars') return;
  const deltaTime = lastDustAt ? Math.min(0.05, (now - lastDustAt) / 1000) : 0;
  lastDustAt = now;
  renderDust(ctx, W, H, wind, deltaTime, MISSION_SURFACE_Y + Camera.y);
}

// ── Activity objects: Moon tanker, Mars outposts and crates ──────────────────
const TANKER_TYPE = {
  id: 'tanker', len: 1.7, wid: 1.25, tint: 'rgba(235, 240, 255, 0.45)', band: '#7fe3ff',
};

function renderTanker(ctx, tanker, dock, mission, Camera, baseShip, now) {
  const img = shipTypeSprite(baseShip, TANKER_TYPE);
  const x = tanker.x + Camera.x;
  const y = tanker.y + Camera.y;
  const w = img?.naturalWidth || img?.width;
  const h = img?.naturalHeight || img?.height;
  if (w && h) ctx.drawImage(img, x - w / 2, y - h / 2);
  // label
  ctx.font = 'bold 14px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillStyle = 'rgba(190, 240, 255, 0.85)';
  ctx.fillText('TANKER', x, y - (h || 90) / 2 - 10);
  if (!dock) return;
  // dock ring under the belly, with the fuel transfer as an arc
  const dx = x;
  const dy = y + mission.dockOffsetY;
  const r = mission.dockRadius;
  const pulse = 0.6 + 0.4 * Math.sin(now / 180);
  ctx.lineWidth = 3;
  ctx.setLineDash([10, 8]);
  ctx.strokeStyle = dock.docked ? 'rgba(80, 255, 140, 0.9)' : `rgba(127, 227, 255, ${0.55 + 0.35 * pulse})`;
  ctx.beginPath();
  ctx.arc(dx, dy, r, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);
  // fuel hose from the tanker to the ring
  ctx.strokeStyle = 'rgba(200, 220, 235, 0.6)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(dx, y + (h || 90) * 0.35);
  ctx.lineTo(dx, dy - r);
  ctx.stroke();
  if (dock.progress > 0) {
    ctx.strokeStyle = 'rgba(80, 255, 140, 0.95)';
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.arc(dx, dy, r + 8, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * dock.progress);
    ctx.stroke();
  }
}

const ZONE_COLOURS = {
  pending: ['rgba(255, 215, 90, 0.95)', 'rgba(255, 215, 90, 0.18)'],
  falling: ['rgba(255, 215, 90, 0.95)', 'rgba(255, 215, 90, 0.28)'],
  delivered: ['rgba(90, 255, 140, 0.95)', 'rgba(90, 255, 140, 0.2)'],
  missed: ['rgba(255, 110, 90, 0.9)', 'rgba(255, 110, 90, 0.15)'],
};

function renderOutpost(ctx, z, mission, Camera, now) {
  const x = z.x + Camera.x;
  const y = MISSION_SURFACE_Y + Camera.y;
  const half = mission.zoneHalf;
  const [line, fill] = ZONE_COLOURS[z.state] || ZONE_COLOURS.pending;
  // drop zone on the ground
  ctx.fillStyle = fill;
  ctx.fillRect(x - half, y - 4, half * 2, 8);
  ctx.strokeStyle = line;
  ctx.lineWidth = 3;
  [-1, 1].forEach((s) => {
    ctx.beginPath();
    ctx.moveTo(x + s * half, y - 26);
    ctx.lineTo(x + s * half, y);
    ctx.stroke();
  });
  // outpost: small hab and antenna
  ctx.fillStyle = '#e8d6c4';
  ctx.beginPath();
  ctx.arc(x, y, 26, Math.PI, 0);
  ctx.fill();
  ctx.fillStyle = '#6f6a66';
  ctx.fillRect(x + 30, y - 44, 3, 44);
  const blink = z.state === 'pending' && Math.floor(now / 400) % 2 === 0;
  ctx.fillStyle = blink ? line : 'rgba(255,255,255,0.4)';
  ctx.beginPath();
  ctx.arc(x + 31.5, y - 46, 4, 0, Math.PI * 2);
  ctx.fill();
  // status mark above
  ctx.font = 'bold 18px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillStyle = line;
  const mark = { pending: 'DROP HERE', falling: '…', delivered: '✓', missed: '✗' }[z.state] || '';
  ctx.fillText(mark, x, y - 58);
}

function renderCrate(ctx, c, Camera) {
  const x = c.x + Camera.x;
  const y = c.y + Camera.y;
  // parachute (thin air, so a big one)
  ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
  ctx.beginPath();
  ctx.arc(x, y - 34, 20, Math.PI, 0);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.6)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(x - 20, y - 34); ctx.lineTo(x - 7, y - 8);
  ctx.moveTo(x + 20, y - 34); ctx.lineTo(x + 7, y - 8);
  ctx.stroke();
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(Math.max(-0.4, Math.min(0.4, c.spin)));
  ctx.fillStyle = '#b0773e';
  ctx.fillRect(-11, -11, 22, 22);
  ctx.strokeStyle = '#ff9a3c';
  ctx.lineWidth = 3;
  ctx.strokeRect(-11, -11, 22, 22);
  ctx.restore();
}

// Activity objects, drawn behind the player's ship (crates go in front, see above).
export function renderMissionObjects(ctx, {
  mission, Camera, now, tanker, dock, zones, baseShip,
}) {
  if (tanker) renderTanker(ctx, tanker, dock, mission, Camera, baseShip, now);
  (zones || []).forEach((z) => renderOutpost(ctx, z, mission, Camera, now));
}

// ── Ship-type sprites ────────────────────────────────────────────────────────
// Built from the current Starship sprite (so liveries still show): scaled to
// the type's length/width, with a light tint and a coloured band.
const spriteCache = new WeakMap();
export function shipTypeSprite(base, type) {
  if (!base || !type || type.id === 'starship') return base;
  const bw = base.naturalWidth || base.width;
  const bh = base.naturalHeight || base.height;
  if (!bw || !bh || typeof document === 'undefined') return base;
  let byType = spriteCache.get(base);
  if (!byType) { byType = new Map(); spriteCache.set(base, byType); }
  const key = `${type.id}:${bw}x${bh}`;
  if (byType.has(key)) return byType.get(key);
  const c = document.createElement('canvas');
  c.width = Math.round(bw * type.len);
  c.height = Math.round(bh * type.wid);
  const g = c.getContext('2d');
  g.drawImage(base, 0, 0, c.width, c.height);
  g.globalCompositeOperation = 'source-atop';
  if (type.tint) {
    g.fillStyle = type.tint;
    g.fillRect(0, 0, c.width, c.height);
  }
  if (type.band) {
    // band across the hull, a little behind the nose (nose points right)
    g.fillStyle = type.band;
    g.globalAlpha = 0.85;
    g.fillRect(c.width * 0.52, 0, c.width * 0.07, c.height);
    g.fillRect(c.width * 0.18, 0, c.width * 0.03, c.height);
  }
  g.globalAlpha = 1;
  g.globalCompositeOperation = 'source-over';
  byType.set(key, c);
  return c;
}
