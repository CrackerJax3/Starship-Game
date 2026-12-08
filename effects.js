/* eslint-disable max-classes-per-file */
// Visual effects: exhaust flames, explosions (flash, debris, shockwave,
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

  // Exhaust smoke puff at the flame tip (only called in thick air).
  exhaustSmoke(x, y, dirRad, density) {
    this.spawn('smoke', {
      x: x + rand(-6, 6),
      y: y + rand(-6, 6),
      vx: Math.cos(dirRad) * rand(80, 160) + rand(-25, 25),
      vy: Math.sin(dirRad) * rand(80, 160) + rand(-25, 25),
      r: rand(8, 14),
      grow: rand(30, 50),
      life: rand(0.9, 1.5),
      alpha: 0.4 * density,
      tone: 'smokeLight',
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

// Gradient flame cone from the nozzle. Length follows `throttle` (0–1);
// in vacuum the flame is shorter and wider with a bigger soft glow.
export function drawExhaust(ctx, cam, ship, throttle, air, now) {
  if (throttle < 0.03 || !ship.image || !ship.image.width) return;
  const h = ship.image.height;
  const n = nozzle(ship);
  const vac = 1 - air;
  const flick = 0.9 + 0.07 * Math.sin(now * 0.047) * Math.sin(now * 0.031) + 0.06 * Math.random();
  const len = h * (2.9 - 1.5 * vac) * throttle * flick;
  const half = h * (0.24 + 0.2 * vac);
  ctx.save();
  ctx.translate(n.x + cam.x, n.y + cam.y);
  ctx.rotate(n.dir);
  ctx.globalCompositeOperation = 'lighter';
  // nozzle glow
  const gs = h * (1.2 + 1.4 * vac) * (0.6 + 0.4 * throttle);
  ctx.globalAlpha = 0.55 + 0.25 * vac;
  ctx.drawImage(sprite('fire'), -gs / 2, -gs / 2, gs, gs);
  ctx.globalAlpha = 1;
  // outer flame
  let g = ctx.createLinearGradient(0, 0, len, 0);
  g.addColorStop(0, 'rgba(255,250,235,0.95)');
  g.addColorStop(0.18, 'rgba(255,224,120,0.85)');
  g.addColorStop(0.5, `rgba(255,140,40,${0.55 - 0.2 * vac})`);
  g.addColorStop(1, 'rgba(255,70,10,0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.moveTo(0, -half);
  ctx.quadraticCurveTo(len * 0.35, -half * (1.2 + 0.6 * vac), len, 0);
  ctx.quadraticCurveTo(len * 0.35, half * (1.2 + 0.6 * vac), 0, half);
  ctx.closePath();
  ctx.fill();
  // white-hot core
  const cl = len * 0.42;
  g = ctx.createLinearGradient(0, 0, cl, 0);
  g.addColorStop(0, 'rgba(255,255,255,0.95)');
  g.addColorStop(1, 'rgba(255,240,200,0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.moveTo(0, -half * 0.5);
  ctx.quadraticCurveTo(cl * 0.4, -half * 0.55, cl, 0);
  ctx.quadraticCurveTo(cl * 0.4, half * 0.55, 0, half * 0.5);
  ctx.closePath();
  ctx.fill();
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

// --- Sun with a soft additive glow, right of centre, clear of the HUD.
export function renderSun(ctx, img, W, H, shipY) {
  const size = Math.max(54, Math.min(90, Math.min(W, H) * 0.13));
  const x = W * 0.84;
  const y = H * 0.47 + Math.min(60, Math.max(0, -shipY / 400));
  const air = airDensity(shipY);
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  const gs = size * (3.2 + 1.5 * air);
  ctx.globalAlpha = 0.5 + 0.4 * air;
  ctx.drawImage(sprite('sunGlow'), x - gs / 2, y - gs / 2, gs, gs);
  ctx.restore();
  if (img && img.complete && img.naturalWidth) {
    ctx.save();
    ctx.globalAlpha = 0.95;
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
