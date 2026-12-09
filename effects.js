/* eslint-disable max-classes-per-file */
// Visual effects: launch plumes, explosions (flash, debris, shockwave,
// smoke), landing dust, soft star field, parallax clouds and the sun.
// Everything is drawn in CSS px with the caller's dpr transform in place.
// Particle counts are capped per kind to stay cheap on phones.

const PI_ON_180 = Math.PI / 180;
const GRAVITY = 700;
const CAPS = {
  smoke: 90, glow: 70, debris: 30, ring: 4, dust: 40,
};

// --- pre-rendered soft sprites (radial gradients are slow to build per frame)
const sprites = {};
function softSprite(key, stops, size = 64) {
  if (sprites[key]) return sprites[key];
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const g = c.getContext('2d');
  const gr = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  stops.forEach(([o, col]) => gr.addColorStop(o, col));
  g.fillStyle = gr;
  g.fillRect(0, 0, size, size);
  sprites[key] = c;
  return c;
}
const SPRITE_STOPS = {
  fire: [[0, 'rgba(255,255,240,1)'], [0.25, 'rgba(255,220,120,0.9)'], [0.55, 'rgba(255,120,30,0.45)'], [1, 'rgba(255,60,0,0)']],
  spark: [[0, 'rgba(255,255,255,1)'], [0.3, 'rgba(255,200,90,0.8)'], [1, 'rgba(255,120,0,0)']],
  smokeDark: [[0, 'rgba(70,66,62,0.9)'], [0.6, 'rgba(60,58,55,0.45)'], [1, 'rgba(50,50,50,0)']],
  smokeLight: [[0, 'rgba(240,238,232,0.85)'], [0.6, 'rgba(225,222,215,0.4)'], [1, 'rgba(220,220,220,0)']],
  smokeGrey: [[0, 'rgba(176,172,166,0.85)'], [0.6, 'rgba(160,157,152,0.4)'], [1, 'rgba(150,150,150,0)']],
  dust: [[0, 'rgba(205,180,140,0.9)'], [0.6, 'rgba(190,165,125,0.4)'], [1, 'rgba(180,160,120,0)']],
  star: [[0, 'rgba(255,255,255,1)'], [0.25, 'rgba(230,240,255,0.7)'], [1, 'rgba(200,220,255,0)']],
  sunGlow: [[0, 'rgba(255,240,190,0.75)'], [0.35, 'rgba(255,210,120,0.28)'], [1, 'rgba(255,190,90,0)']],
};
function sprite(key) { return softSprite(key, SPRITE_STOPS[key], key === 'star' ? 16 : 64); }

const rand = (a, b) => a + Math.random() * (b - a);

export class Fx {
  constructor() {
    this.items = [];
    this.counts = {};
    this.emitters = [];
    this.flash = 0;
    this.shake = 0;
  }

  clear() {
    this.items.length = 0;
    this.emitters.length = 0;
    this.counts = {};
    this.flash = 0;
    this.shake = 0;
  }

  spawn(kind, props) {
    const n = this.counts[kind] || 0;
    if (n >= CAPS[kind]) return;
    this.counts[kind] = n + 1;
    this.items.push({
      kind, age: 0, vx: 0, vy: 0, grow: 0, alpha: 1, ...props,
    });
  }

  addShake(px) { this.shake = Math.max(this.shake, px); }

  shakeOffset() {
    if (!this.shake) return { x: 0, y: 0 };
    return { x: rand(-1, 1) * this.shake, y: rand(-1, 1) * this.shake };
  }

  // Billowing grey/white smoke puff around the plume tail (low atmosphere only).
  exhaustSmoke(x, y, dirRad, density, size = 1) {
    const sp = rand(40, 130);
    const side = rand(-1, 1);
    this.spawn('smoke', {
      x: x + Math.cos(dirRad + Math.PI / 2) * side * 10 * size,
      y: y + Math.sin(dirRad + Math.PI / 2) * side * 10 * size,
      vx: Math.cos(dirRad) * sp + rand(-35, 35),
      vy: Math.sin(dirRad) * sp + rand(-35, 35) - 15,
      r: rand(10, 18) * size,
      grow: rand(38, 70) * size,
      life: rand(1.3, 2.3),
      alpha: rand(0.45, 0.7) * density,
      tone: Math.random() < 0.35 ? 'smokeGrey' : 'smokeLight',
      drag: 1.6,
    });
  }

  // Ground billow while the engine fires near the pad.
  groundBillow(x, groundY, strength) {
    const side = Math.random() < 0.5 ? -1 : 1;
    this.spawn('dust', {
      x: x + rand(-20, 20),
      y: groundY - rand(0, 12),
      vx: side * rand(180, 380),
      vy: rand(-50, -10),
      r: rand(12, 20),
      grow: rand(40, 70),
      life: rand(0.8, 1.4),
      alpha: 0.55 * strength,
      tone: 'smokeLight',
    });
  }

  // Dust puff on a tower catch.
  dustPuff(x, y, count = 16) {
    for (let i = 0; i < count; i += 1) {
      const a = rand(0, Math.PI * 2);
      const s = rand(60, 220);
      this.spawn('dust', {
        x: x + rand(-30, 30),
        y: y + rand(-10, 10),
        vx: Math.cos(a) * s,
        vy: Math.sin(a) * s * 0.5 - 30,
        r: rand(10, 18),
        grow: rand(25, 45),
        life: rand(0.7, 1.2),
        alpha: 0.7,
        tone: 'dust',
      });
    }
  }

  // Full crash: white flash, shockwave rings, fireball, sparks, debris cut
  // from the ship sprite, and (in the atmosphere) a smoke column.
  explode(x, y, image, rotationDeg, { groundY = Infinity, air = 1 } = {}) {
    this.flash = 1;
    this.addShake(16);
    this.spawn('ring', {
      x, y, r: 10, vr: 950, life: 0.55, w: 6, rgb: '255,255,255',
    });
    this.spawn('ring', {
      x, y, r: 6, vr: 520, life: 0.85, w: 10, rgb: '255,170,60',
    });
    for (let i = 0; i < 12; i += 1) {
      const a = rand(0, Math.PI * 2);
      const s = rand(30, 220);
      this.spawn('glow', {
        x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, r: rand(18, 40), grow: rand(60, 110), life: rand(0.45, 0.9), tone: 'fire', drag: 3,
      });
    }
    for (let i = 0; i < 24; i += 1) {
      const a = rand(0, Math.PI * 2);
      const s = rand(200, 650);
      this.spawn('glow', {
        x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 150, r: rand(2.5, 5), life: rand(0.6, 1.2), tone: 'spark', gravity: 1, drag: 0.6,
      });
    }
    if (image && image.width) {
      const cols = 7;
      const rows = 3;
      const cw = image.width / cols;
      const ch = image.height / rows;
      const rot = rotationDeg * PI_ON_180;
      const cos = Math.cos(rot);
      const sin = Math.sin(rot);
      let n = 0;
      for (let c = 0; c < cols; c += 1) {
        for (let r = 0; r < rows; r += 1) {
          const lx = -image.width / 2 + (c + 0.5) * cw;
          const ly = -image.height / 2 + (r + 0.5) * ch;
          const wx = x + lx * cos - ly * sin;
          const wy = y + lx * sin + ly * cos;
          const out = Math.atan2(wy - y, wx - x) || rand(0, Math.PI * 2);
          const s = rand(150, 480);
          this.spawn('debris', {
            x: wx,
            y: wy,
            vx: Math.cos(out) * s,
            vy: Math.sin(out) * s - rand(250, 520),
            rot,
            vr: rand(-9, 9),
            life: rand(2.0, 2.8),
            image,
            sx: c * cw,
            sy: r * ch,
            sw: cw,
            sh: ch,
            floor: groundY,
            trail: air > 0.2 && n % 3 === 0,
          });
          n += 1;
        }
      }
    }
    if (air > 0.2) {
      this.emitters.push({
        x, y: Math.min(y, groundY - 10), left: 1.8, acc: 0, air,
      });
    }
  }

  update(dt) {
    this.flash = Math.max(0, this.flash - dt * 4);
    this.shake *= Math.exp(-dt * 7);
    if (this.shake < 0.3) this.shake = 0;
    for (let i = this.emitters.length - 1; i >= 0; i -= 1) {
      const e = this.emitters[i];
      e.left -= dt;
      e.acc += dt;
      while (e.acc > 0.05) {
        e.acc -= 0.05;
        this.spawn('smoke', {
          x: e.x + rand(-22, 22),
          y: e.y + rand(-10, 10),
          vx: rand(-18, 18),
          vy: rand(-140, -70),
          r: rand(14, 24),
          grow: rand(22, 34),
          life: rand(1.6, 2.4),
          alpha: 0.6 * e.air,
          tone: 'smokeDark',
        });
      }
      if (e.left <= 0) this.emitters.splice(i, 1);
    }
    const { items } = this;
    for (let i = items.length - 1; i >= 0; i -= 1) {
      const p = items[i];
      p.age += dt;
      if (p.age >= p.life) {
        this.counts[p.kind] -= 1;
        items[i] = items[items.length - 1];
        items.pop();
        continue; // eslint-disable-line no-continue
      }
      if (p.kind === 'ring') {
        p.r += p.vr * dt;
        p.vr *= 1 - Math.min(1, dt * 2);
        continue; // eslint-disable-line no-continue
      }
      if (p.kind === 'debris') {
        p.vy += GRAVITY * dt;
        p.rot += p.vr * dt;
        if (p.y > p.floor) {
          p.y = p.floor;
          p.vy *= -0.3;
          p.vx *= 0.6;
          p.vr *= 0.6;
        }
        if (p.trail && Math.random() < dt * 14) {
          this.spawn('smoke', {
            x: p.x, y: p.y, vy: -20, r: 5, grow: 18, life: 0.9, alpha: 0.5, tone: 'smokeDark',
          });
        }
      } else {
        const drag = p.drag ?? (p.kind === 'dust' ? 2.2 : 0.8);
        p.vx *= 1 - Math.min(1, dt * drag);
        p.vy *= 1 - Math.min(1, dt * drag);
        if (p.gravity) p.vy += GRAVITY * p.gravity * dt;
        p.r += p.grow * dt;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
    }
  }

  // World-space layer (call with the dpr transform; cam = Camera).
  render(ctx, cam, W, H) {
    if (!this.items.length) return;
    const onScreen = (p, m) => p.x + cam.x > -m && p.x + cam.x < W + m && p.y + cam.y > -m && p.y + cam.y < H + m;
    ctx.save();
    // smoke and dust (normal blending)
    for (let i = 0; i < this.items.length; i += 1) {
      const p = this.items[i];
      if ((p.kind === 'smoke' || p.kind === 'dust') && onScreen(p, p.r)) {
        const k = p.age / p.life;
        ctx.globalAlpha = p.alpha * (1 - k) * Math.min(1, p.age * 8);
        ctx.drawImage(sprite(p.tone), p.x + cam.x - p.r, p.y + cam.y - p.r, p.r * 2, p.r * 2);
      }
    }
    // debris
    for (let i = 0; i < this.items.length; i += 1) {
      const p = this.items[i];
      if (p.kind === 'debris' && onScreen(p, 40)) {
        ctx.save();
        ctx.globalAlpha = Math.min(1, (p.life - p.age) * 2);
        ctx.translate(p.x + cam.x, p.y + cam.y);
        ctx.rotate(p.rot);
        ctx.drawImage(p.image, p.sx, p.sy, p.sw, p.sh, -p.sw / 2, -p.sh / 2, p.sw, p.sh);
        ctx.restore();
      }
    }
    // glow, sparks and shockwaves (additive)
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < this.items.length; i += 1) {
      const p = this.items[i];
      const k = p.age / p.life;
      if (p.kind === 'glow' && onScreen(p, p.r)) {
        ctx.globalAlpha = 1 - k;
        ctx.drawImage(sprite(p.tone), p.x + cam.x - p.r, p.y + cam.y - p.r, p.r * 2, p.r * 2);
      } else if (p.kind === 'ring') {
        ctx.globalAlpha = 1;
        ctx.strokeStyle = `rgba(${p.rgb},${0.9 * (1 - k)})`;
        ctx.lineWidth = Math.max(1, p.w * (1 - k));
        ctx.beginPath();
        ctx.arc(p.x + cam.x, p.y + cam.y, p.r, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  // Screen-space white flash (call last).
  renderFlash(ctx, W, H) {
    if (this.flash <= 0) return;
    ctx.save();
    ctx.globalAlpha = 0.9 * this.flash ** 1.5;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, W, H);
    ctx.restore();
  }
}

// 1 in the thick atmosphere near the ground, 0 in vacuum.
export function airDensity(worldY) {
  return Math.max(0, Math.min(1, 1 - (-worldY) / 16000));
}

// Engine nozzle position in world space (the back end of the sprite).
export function nozzle(ship) {
  const back = (ship.rotation + 180) * PI_ON_180;
  const d = ship.image.width * 0.48;
  return { x: ship.x + Math.cos(back) * d, y: ship.y + Math.sin(back) * d, dir: back };
}

// --- Launch plume -----------------------------------------------------------
// Built once as small offscreen sprites (per-pixel, a few ms at startup) and
// then only stretched/rotated with drawImage each frame: ~5 draws per vehicle,
// no per-frame gradients, no extra particles. Sprite x runs from the nozzle
// (u = 0) to the tail (u = 1), y across the plume (v = -1..1).
const clamp01 = (x) => Math.min(1, Math.max(0, x));
const smooth = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const lerp = (a, b, k) => a + (b - a) * k;
function pixelSprite(key, w, h, fn) {
  if (sprites[key]) return sprites[key];
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  const img = g.createImageData(w, h);
  const d = img.data;
  for (let y = 0; y < h; y += 1) {
    const v = ((y + 0.5) / h) * 2 - 1;
    for (let x = 0; x < w; x += 1) {
      const px = fn((x + 0.5) / w, v);
      const i = (y * w + x) * 4;
      [d[i], d[i + 1], d[i + 2]] = px;
      d[i + 3] = Math.round(255 * clamp01(px[3]));
    }
  }
  g.putImageData(img, 0, 0);
  sprites[key] = c;
  return c;
}
// colour ramp by "heat": white-hot -> yellow -> orange -> pale peach
const HEAT = [[0, [255, 196, 150]], [0.3, [255, 138, 38]], [0.58, [255, 196, 70]], [0.8, [255, 236, 170]], [1, [255, 253, 244]]];
function heatRgb(t) {
  for (let i = 1; i < HEAT.length; i += 1) {
    if (t <= HEAT[i][0]) {
      const [a, ca] = HEAT[i - 1];
      const [b, cb] = HEAT[i];
      const k = (t - a) / (b - a);
      return [lerp(ca[0], cb[0], k), lerp(ca[1], cb[1], k), lerp(ca[2], cb[2], k)];
    }
  }
  return HEAT[HEAT.length - 1][1];
}
const PLUME = {
  // dense orange-yellow column, softer and paler towards the tail and edges
  body: () => pixelSprite('plumeBody', 256, 64, (u, v) => {
    const w = (0.6 + 0.4 * Math.sqrt(u)) * (u > 0.85 ? Math.sqrt(Math.max(0, 1 - ((u - 0.85) / 0.15) ** 2)) : 1);
    if (w <= 0) return [0, 0, 0, 0];
    const r = Math.abs(v) / w;
    const soft = 0.14 + 0.6 * u;
    const edge = 1 - smooth(1 - soft, 1, r);
    const along = 1 - smooth(0.5, 1, u) ** 1.2;
    const heat = clamp01((1 - u) ** 1.5 * (1 - 0.65 * r * r) + 0.12);
    const col = heatRgb(heat);
    // paler, cooler and more translucent at the tail and edges
    const pale = clamp01(u * 0.9 + r * 0.4 - 0.35);
    return [lerp(col[0], 250, pale), lerp(col[1], 214, pale), lerp(col[2], 182, pale), (1 - 0.4 * u) * edge * along];
  }),
  // white-hot core near the nozzles with faint shock diamonds
  core: () => pixelSprite('plumeCore', 128, 32, (u, v) => {
    const w = 0.62 * (1 - u) ** 0.7 + 0.05;
    const r = Math.abs(v) / w;
    const diamonds = 0.82 + 0.18 * Math.cos(u * Math.PI * 2 * 4.5) ** 2;
    const a = (1 - smooth(0.35, 1, r)) * (1 - smooth(0.25, 1, u)) * diamonds;
    return [255, lerp(255, 232, u), lerp(250, 170, u), a];
  }),
  // wide soft translucent haze around and beyond the column
  haze: () => pixelSprite('plumeHaze', 128, 48, (u, v) => {
    const w = 0.3 + 0.7 * Math.sqrt(u);
    const r = Math.abs(v) / w;
    const a = 0.65 * (1 - smooth(0, 1, r)) ** 1.5 * smooth(0, 0.12, u) * (1 - smooth(0.4, 1, u));
    return [lerp(255, 236, u), lerp(205, 226, u), lerp(150, 214, u), a];
  }),
  // vacuum: short, wide, faint bell (additive)
  vac: () => pixelSprite('plumeVac', 128, 64, (u, v) => {
    const w = 0.22 + 0.78 * (1 - (1 - u) ** 2.5);
    const r = Math.abs(v) / w;
    const a = 0.95 * (1 - smooth(0.1, 1, r)) * (1 - u) ** 1.15 * smooth(0, 0.04, u);
    const hot = clamp01((1 - u) ** 3 * (1 - r));
    return [lerp(255, 255, hot), lerp(160, 240, hot), lerp(130, 215, hot), a];
  }),
};

// Per-vehicle plume size: engine-cluster width as a fraction of the sprite
// height and length in cluster widths. The booster (33 engines) is biggest.
const PLUME_KIND = {
  full: { d: 0.52, len: 11 },
  booster: { d: 0.88, len: 12 },
  ship: { d: 0.42, len: 6.5 },
};

// Plume geometry for a vehicle; also used to place exhaust smoke at the tail.
export function plumeSize(ship, kind, throttle, air) {
  const k = PLUME_KIND[kind] || PLUME_KIND.full;
  const D = ship.image.height * k.d;
  const t = 0.3 + 0.7 * throttle; // length scales with thrust
  const vac = 1 - air;
  return {
    D,
    len: D * lerp(k.len, 4.2, vac ** 0.7) * t,
    width: D * lerp(1.6, 3.8, vac),
  };
}

// Launch plume from the nozzle. Atmosphere: long dense orange-yellow column
// with a white-hot core and pale translucent haze. Vacuum: shorter, wider,
// fainter additive glow. Drawn in the vehicle's frame so it follows rotation.
export function drawExhaust(ctx, cam, ship, throttle, air, now, kind = 'full', groundY = Infinity) {
  if (throttle < 0.03 || !ship.image || !ship.image.width) return;
  const n = nozzle(ship);
  const { D, len, width } = plumeSize(ship, kind, throttle, air);
  const atm = smooth(0.05, 0.6, air); // body/haze weight; vacuum glow gets the rest
  const vac = 1 - atm;
  const bright = 0.55 + 0.45 * throttle;
  // subtle flicker: two slow sines plus a little noise
  const flick = 1 + 0.05 * Math.sin(now * 0.041) * Math.sin(now * 0.027 + 1) + 0.035 * (Math.random() - 0.5);
  const wob = 1 + 0.04 * Math.sin(now * 0.033 + 2) + 0.02 * (Math.random() - 0.5);
  const L = len * flick;
  // Where the plume would reach the ground (pad): clip it there and splash
  // sideways instead of drawing through the ground.
  const down = Math.sin(n.dir);
  const hit = down > 0.2 ? (groundY - n.y) / down : Infinity;
  const splash = hit < L * 1.1 ? Math.min(1, (L * 1.1 - Math.max(0, hit)) / (L * 0.6)) : 0;
  ctx.save();
  if (splash > 0) {
    ctx.beginPath();
    ctx.rect(-1e4, -1e4, 2e4, groundY + cam.y + 1e4);
    ctx.clip();
  }
  ctx.save();
  ctx.translate(n.x + cam.x, n.y + cam.y);
  ctx.rotate(n.dir);
  const x0 = -D * 0.05; // tuck a hair under the engine skirt
  if (atm > 0.01) {
    // soft haze: further and wider than the column (normal blend so it reads on a bright sky)
    const hw = width * 2.1 * wob;
    ctx.globalAlpha = atm * bright * 0.8;
    ctx.drawImage(PLUME.haze(), x0, -hw / 2, L * 1.35, hw);
    // dense column
    const bw = width * wob;
    ctx.globalAlpha = Math.min(1, (0.25 + 0.75 * atm) * bright * 1.05);
    ctx.drawImage(PLUME.body(), x0, -bw / 2, L, bw);
  }
  ctx.globalCompositeOperation = 'lighter';
  if (vac > 0.01) {
    const vw = width * wob;
    ctx.globalAlpha = vac * bright;
    ctx.drawImage(PLUME.vac(), x0, -vw / 2, L * 1.1, vw);
  }
  // white-hot core at the nozzles
  const cl = Math.min(L * 0.45, D * (1.6 + 2.6 * throttle * atm + 0.6 * throttle));
  const cw = D * (0.95 + 0.25 * vac);
  ctx.globalAlpha = (0.7 + 0.3 * throttle) * (0.75 + 0.25 * atm);
  ctx.drawImage(PLUME.core(), x0, -cw / 2, cl, cw);
  // glow around the engines
  const gs = D * (2.2 + 1.6 * vac) * (0.7 + 0.3 * throttle);
  ctx.globalAlpha = (0.35 + 0.25 * vac) * bright;
  ctx.drawImage(sprite('fire'), -gs / 2 + D * 0.2, -gs / 2, gs, gs);
  ctx.restore();
  if (splash > 0) {
    // flame spreading sideways along the pad, with a hot glow where it hits
    const hx = n.x + Math.cos(n.dir) * Math.max(0, hit) + cam.x;
    const hy = groundY + cam.y;
    const sl = L * 0.55 * splash;
    const sw = width * 1.7;
    ctx.translate(hx, hy);
    ctx.globalCompositeOperation = 'source-over';
    for (let side = -1; side <= 1; side += 2) {
      ctx.save();
      ctx.scale(side, 1);
      ctx.globalAlpha = 0.9 * splash * bright * atm;
      ctx.drawImage(PLUME.haze(), 0, -sw * 0.8, sl * 1.4, sw);
      ctx.globalAlpha = 0.85 * splash * bright * atm;
      ctx.drawImage(PLUME.body(), D * 0.1, -sw * 0.42, sl, sw * 0.45);
      ctx.restore();
    }
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = 0.6 * splash * bright;
    const hs = D * 3.2;
    ctx.drawImage(sprite('fire'), -hs / 2, -hs * 0.7, hs, hs);
  }
  ctx.restore();
}

// --- Soft star field: screen-space with slight parallax, twinkle, and a
// fade under the top HUD so stars never draw through the HUD text.
export class StarField {
  constructor() { this.stars = []; this.key = ''; }

  ensure(W, H) {
    const key = `${W}x${H}`;
    if (key === this.key) return;
    this.key = key;
    const n = Math.min(220, Math.round((W * H) / 4500));
    this.stars = [];
    for (let i = 0; i < n; i += 1) {
      this.stars.push({
        x: Math.random(), y: Math.random(), r: 0.6 + Math.random() ** 3 * 1.8, depth: 0.02 + Math.random() * 0.08, tw: Math.random() * 6.28, sp: 0.6 + Math.random() * 1.6,
      });
    }
  }

  render(ctx, cam, W, H, alpha, hudBottom, now) {
    if (alpha <= 0.01) return;
    this.ensure(W, H);
    const img = sprite('star');
    const fade = 36;
    ctx.save();
    for (let i = 0; i < this.stars.length; i += 1) {
      const s = this.stars[i];
      const sx = ((((s.x * W + cam.x * s.depth) % W) + W) % W);
      const sy = ((((s.y * H + cam.y * s.depth) % H) + H) % H);
      let a = alpha * (0.6 + 0.4 * Math.sin(now * 0.001 * s.sp + s.tw));
      if (sy < hudBottom + fade) a *= Math.max(0, (sy - hudBottom) / fade);
      if (a > 0.02) {
        ctx.globalAlpha = a;
        const d = s.r * 4;
        ctx.drawImage(img, sx - d / 2, sy - d / 2, d, d);
      }
    }
    ctx.restore();
  }
}

// Strip stray non-white pixels (the cloud PNGs have bits of the sun in them).
const cleaned = new WeakMap();
function cleanCloud(img) {
  if (cleaned.has(img)) return cleaned.get(img);
  if (!img.complete || !img.naturalWidth) return null;
  let out = img;
  try {
    const c = document.createElement('canvas');
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    const g = c.getContext('2d');
    g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height);
    for (let i = 0; i < d.data.length; i += 4) {
      const r = d.data[i]; const b = d.data[i + 2];
      if (b < 170 || r - b > 35) d.data[i + 3] = 0;
    }
    g.putImageData(d, 0, 0);
    out = c;
  } catch { /* tainted canvas: use as is */ }
  cleaned.set(img, out);
  return out;
}

// --- Parallax clouds at low altitude (speed cue on ascent and landing).
export class Clouds {
  constructor(images) {
    this.images = images;
    this.clouds = [];
    const SPAN = 2600;
    this.span = SPAN;
    for (let i = 0; i < 16; i += 1) {
      const front = i < 3;
      this.clouds.push({
        img: i % images.length,
        x: rand(-SPAN / 2, SPAN / 2),
        y: front ? rand(-3800, -900) : rand(-7200, -250),
        depth: front ? rand(1.15, 1.3) : rand(0.55, 0.95),
        scale: front ? rand(0.7, 1) : rand(0.3, 0.7),
        alpha: front ? 0.45 : rand(0.65, 0.95),
        front,
      });
    }
  }

  render(ctx, cam, W, H, shipY, front) {
    if (shipY < -10000) return;
    const fadeHigh = Math.max(0, Math.min(1, (10000 + shipY) / 2500));
    ctx.save();
    for (let i = 0; i < this.clouds.length; i += 1) {
      const c = this.clouds[i];
      if (c.front !== front) continue; // eslint-disable-line no-continue
      const img = cleanCloud(this.images[c.img]);
      if (!img) continue; // eslint-disable-line no-continue
      const w = img.width * c.scale;
      const h = img.height * c.scale;
      let sx = c.x + cam.x * c.depth + (W / 2) * (1 - c.depth);
      sx = ((((sx + this.span / 2) % this.span) + this.span) % this.span) - this.span / 2 + W / 2;
      const sy = c.y + cam.y * c.depth + (H / 2) * (1 - c.depth);
      if (sx + w / 2 < 0 || sx - w / 2 > W || sy + h < 0 || sy - h > H) continue; // eslint-disable-line no-continue
      ctx.globalAlpha = c.alpha * fadeHigh;
      ctx.drawImage(img, sx - w / 2, sy - h / 2, w, h);
    }
    ctx.restore();
  }
}

// Sun visibility: full in the lower atmosphere, fades out between world
// y -9000 and -15000 (HUD 45–75 km, where the stars and Earth come in), gone
// in vacuum.
export const SUN_FADE_START_Y = -9000;
export const SUN_GONE_Y = -15000;
export function sunAlpha(shipY) {
  const k = (shipY - SUN_GONE_Y) / (SUN_FADE_START_Y - SUN_GONE_Y);
  const t = Math.max(0, Math.min(1, Number.isFinite(k) ? k : 1));
  return t * t * (3 - 2 * t); // smoothstep
}

// --- Sun with a soft additive glow, right of centre, clear of the HUD.
export function renderSun(ctx, img, W, H, shipY) {
  const fade = sunAlpha(shipY);
  if (fade <= 0) return;
  const size = Math.max(54, Math.min(90, Math.min(W, H) * 0.13));
  const x = W * 0.84;
  const y = H * 0.47 + Math.min(60, Math.max(0, -shipY / 400));
  const air = airDensity(shipY);
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  const gs = size * (3.2 + 1.5 * air);
  ctx.globalAlpha = (0.5 + 0.4 * air) * fade;
  ctx.drawImage(sprite('sunGlow'), x - gs / 2, y - gs / 2, gs, gs);
  ctx.restore();
  if (img && img.complete && img.naturalWidth) {
    ctx.save();
    ctx.globalAlpha = 0.95 * fade;
    ctx.drawImage(img, x - size / 2, y - size / 2, size, size);
    ctx.restore();
  }
}

// Sky: vertical gradient with horizon haze, darkening to black in space.
export function renderSky(ctx, W, H, shipY) {
  const s = Math.min(1, Math.max(0, -shipY / 20000)); // 0 ground → 1 space
  const mix = (a, b, k) => Math.round(a + (b - a) * k);
  const top = [mix(52, 0, s ** 0.8), mix(110, 0, s ** 0.8), mix(222, 6, s ** 0.8)];
  const bot = [mix(176, 2, s ** 0.6), mix(214, 4, s ** 0.6), mix(255, 14, s ** 0.6)];
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, `rgb(${top})`);
  g.addColorStop(1, `rgb(${bot})`);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
}
