/* eslint-disable max-classes-per-file */
// Launch-pad effects: water deluge during the countdown, flashing into
// billowing steam at ignition that drifts and fades during the ascent.
// Particles live in fixed, preallocated pools (no allocation per frame) and
// are drawn with small cached radial sprites. The pool/update logic is pure
// (no DOM) so it can be unit-tested in node; sprites are built on first render.

export const WATER_CAP = 150;
export const STEAM_CAP = 60;
export const WATER_LIFE = [0.7, 1.25]; // s (mist; spray droplets 0.35–0.75)
export const STEAM_LIFE = [3.2, 5.2]; // s
const GRAVITY = 700;
const WATER_RATE = 190; // droplets per second at full deluge
const STEAM_BURST = 30; // puffs released in the ignition flash
const STEAM_RATE = 22; // puffs per second while the plume hits the pad
const BILLOW_WINDOW = 3; // s after ignition during which the pad keeps steaming
const STEAM_R_MAX = 130; // px: limits overdraw on phones
// Deluge jets: two nozzles per mount leg (side -1 left, +1 right) aimed up
// and inward; dy below the deck top, speeds in px/s. They arc over, cross
// under the engines and rain back onto the pad.
const jet = (side, dy, vx, vy) => ({
  side, dy, vx, vy,
});
const JETS = [jet(-1, 12, 96, -315), jet(1, 12, 96, -315), jet(-1, 40, 150, -290), jet(1, 40, 150, -290)];
const JET_STEPS = 14; // segments per jet curve

let cache = null;
function radial(size, stops) {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const g = c.getContext('2d');
  const gr = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  stops.forEach(([o, col]) => gr.addColorStop(o, col));
  g.fillStyle = gr;
  g.fillRect(0, 0, size, size);
  return c;
}
function padSprites() {
  if (cache) return cache;
  cache = {
    mist: radial(48, [[0, 'rgba(236,244,252,0.9)'], [0.55, 'rgba(206,224,244,0.5)'], [1, 'rgba(190,212,238,0)']]),
    steam: radial(96, [[0, 'rgba(255,255,255,0.95)'], [0.45, 'rgba(250,251,253,0.75)'], [0.75, 'rgba(240,243,247,0.3)'], [1, 'rgba(235,238,242,0)']]),
    steamShade: radial(96, [[0, 'rgba(222,226,232,0.9)'], [0.5, 'rgba(208,213,222,0.6)'], [0.8, 'rgba(196,202,212,0.22)'], [1, 'rgba(190,196,206,0)']]),
  };
  return cache;
}

// Fixed-size pool. Live items are pool.items[0..n-1]; removal swaps the dead
// object to the end, so objects are reused and never reallocated.
export class Pool {
  constructor(cap, make) {
    this.cap = cap;
    this.n = 0;
    this.items = [];
    for (let i = 0; i < cap; i += 1) this.items.push(make());
  }

  spawn() {
    if (this.n >= this.cap) return null;
    const p = this.items[this.n];
    this.n += 1;
    return p;
  }

  kill(i) {
    const { items } = this;
    const last = this.n - 1;
    const dead = items[i];
    items[i] = items[last];
    items[last] = dead;
    this.n = last;
  }

  clear() { this.n = 0; }
}

const particle = () => ({
  x: 0, y: 0, vx: 0, vy: 0, age: 0, life: 1, r: 1, grow: 0, alpha: 1, tone: 0,
});

export class PadFx {
  // padX: launch mount centre; deckY: top of the mount (just under the
  // engines); floorY: concrete under the mount legs; legX: half-spacing of
  // the mount legs (water comes from both sides).
  constructor({
    padX = 0, deckY = 250, floorY = 315, legX = 42, rand = Math.random,
  } = {}) {
    Object.assign(this, {
      padX, deckY, floorY, legX, rand,
    });
    this.water = new Pool(WATER_CAP, particle);
    this.steam = new Pool(STEAM_CAP, particle);
    this.delugeT = 0; // seconds the deluge has run (ramps the spray in)
    this.jetLevel = 0; // 0..1: how far the jets reach (ramps in, off at ignition)
    this.waterAcc = 0;
    this.tmp = particle(); // scratch for jetAt (no allocation per frame)
    this.jetWob = JETS.map(() => 1); // slow pressure wobble per jet
    this.clock = 0;
    this.steamAcc = 0;
    this.sinceIgnition = Infinity;
    this.ignited = false;
  }

  reset() {
    this.water.clear();
    this.steam.clear();
    this.delugeT = 0;
    this.jetLevel = 0;
    this.waterAcc = 0;
    this.steamAcc = 0;
    this.sinceIgnition = Infinity;
    this.ignited = false;
  }

  get active() { return this.jetLevel > 0 || this.water.n > 0 || this.steam.n > 0; }

  r(a, b) { return a + this.rand() * (b - a); }

  // Position/velocity at time t along jet j (a ballistic arc), written into
  // `out` (a pooled particle or scratch object: no allocation per frame).
  /* eslint-disable no-param-reassign */
  jetAt(j, t, out) {
    const J = JETS[j];
    const x0 = this.padX + J.side * this.legX;
    const y0 = this.deckY + J.dy;
    const w = this.jetWob[j];
    out.x = x0 - J.side * J.vx * w * t;
    out.y = y0 + J.vy * w * t + 0.5 * GRAVITY * t * t;
    out.vx = -J.side * J.vx * w;
    out.vy = J.vy * w + GRAVITY * t;
    return out;
  }
  /* eslint-enable no-param-reassign */

  // Time for jet j to come back down to the pad floor.
  jetTime(j) {
    const { dy } = JETS[j];
    const vy = JETS[j].vy * this.jetWob[j];
    const drop = this.floorY - (this.deckY + dy);
    return (-vy + Math.sqrt(vy * vy + 2 * GRAVITY * drop)) / GRAVITY;
  }

  // Spray breaking off the jets (droplets), and a share of soft mist puffs
  // rising off the spray where the jets cross under the engines.
  spawnWater() {
    const p = this.water.spawn();
    if (!p) return;
    const mist = this.rand() < 0.22;
    const j = Math.floor(this.rand() * JETS.length);
    const t = (mist ? this.r(0.35, 0.65) : this.r(0.05, 1)) * this.jetTime(j) * this.jetLevel;
    this.jetAt(j, t, p);
    p.age = 0;
    p.tone = mist ? 1 : 0; // 1 = mist puff, 0 = droplet
    if (mist) {
      p.vx = this.r(-40, 40);
      p.vy = this.r(-70, -20);
      p.life = this.r(WATER_LIFE[0], WATER_LIFE[1]);
      p.r = this.r(12, 20);
      p.grow = this.r(26, 46);
      p.alpha = this.r(0.4, 0.6);
    } else {
      p.vx = p.vx * this.r(0.6, 1.3) + this.r(-70, 70);
      p.vy = p.vy * this.r(0.7, 1.1) + this.r(-60, 30);
      p.life = this.r(0.35, 0.75);
      p.r = 1;
      p.grow = 0;
      p.alpha = this.r(0.55, 1);
    }
  }

  spawnSteam(x, y, power = 1) {
    const p = this.steam.spawn();
    if (!p) return;
    const side = this.rand() < 0.5 ? -1 : 1;
    p.x = x;
    p.y = y;
    // mostly sideways along the pad, some straight up
    const up = this.rand() < 0.4;
    p.vx = up ? this.r(-90, 90) : side * this.r(140, 380) * power;
    p.vy = up ? this.r(-330, -150) * power : this.r(-140, -30);
    p.age = 0;
    p.life = this.r(STEAM_LIFE[0], STEAM_LIFE[1]);
    p.r = this.r(16, 30);
    p.grow = this.r(70, 120);
    p.alpha = this.r(0.7, 0.95);
    p.tone = this.rand() < 0.3 ? 1 : 0; // 1 = shaded underside for volume
  }

  // Engines light: every live droplet has a chance to flash to steam, the
  // rest vanish, and a big burst billows out from under the mount.
  ignite() {
    if (this.ignited) return;
    this.ignited = true;
    this.sinceIgnition = 0;
    const w = this.water;
    for (let i = 0; i < w.n; i += 8) this.spawnSteam(w.items[i].x, w.items[i].y, 0.8);
    w.clear();
    if (this.jetLevel > 0) {
      for (let j = 0; j < JETS.length; j += 1) {
        this.spawnSteam(this.jetAt(j, this.jetTime(j) * 0.45 * this.jetLevel, this.tmp).x, this.tmp.y, 0.8);
      }
    }
    this.jetLevel = 0;
    for (let i = 0; i < STEAM_BURST; i += 1) {
      this.spawnSteam(this.padX + this.r(-this.legX, this.legX), this.floorY - this.r(0, 40), 1);
    }
  }

  // state.deluge: countdown running (water on); state.billow: 0..1 how hard
  // the plume is hitting the pad (keeps steam coming just after ignition).
  update(dt, { deluge = false, billow = 0 } = {}) {
    const step = Math.min(dt, 0.05);
    if (deluge && !this.ignited) {
      this.delugeT += step;
      this.jetLevel = Math.min(1, this.delugeT / 0.6);
      this.clock += step;
      for (let j = 0; j < JETS.length; j += 1) {
        this.jetWob[j] = 1 + 0.035 * Math.sin(this.clock * (5.1 + j * 1.7) + j * 2.3);
      }
      this.waterAcc += step * WATER_RATE * this.jetLevel;
      while (this.waterAcc >= 1) { this.waterAcc -= 1; this.spawnWater(); }
    } else {
      this.waterAcc = 0;
      this.jetLevel = 0;
    }
    if (this.ignited) this.sinceIgnition += step;
    if (billow > 0 && this.sinceIgnition < BILLOW_WINDOW) {
      const fade = 1 - this.sinceIgnition / BILLOW_WINDOW;
      this.steamAcc += step * STEAM_RATE * billow * fade;
      while (this.steamAcc >= 1) {
        this.steamAcc -= 1;
        this.spawnSteam(this.padX + this.r(-20, 20), this.floorY - this.r(0, 25), 0.6 + 0.4 * fade);
      }
    }
    const w = this.water;
    for (let i = w.n - 1; i >= 0; i -= 1) {
      const p = w.items[i];
      p.age += step;
      if (p.age >= p.life || (p.tone === 0 && p.y > this.floorY && p.vy > 0)) { w.kill(i); continue; } // eslint-disable-line no-continue
      if (p.tone === 0) p.vy += GRAVITY * step;
      else { p.vy += 60 * step; p.vx *= 1 - Math.min(1, step * 1.5); }
      p.x += p.vx * step;
      p.y += p.vy * step;
      p.r += p.grow * step;
    }
    const s = this.steam;
    for (let i = s.n - 1; i >= 0; i -= 1) {
      const p = s.items[i];
      p.age += step;
      if (p.age >= p.life) { s.kill(i); continue; } // eslint-disable-line no-continue
      const drag = 1 - Math.min(1, step * 1.3);
      p.vx *= drag;
      p.vy = p.vy * drag - 14 * step; // buoyant
      p.x += (p.vx + 10) * step; // light breeze
      p.y += p.vy * step;
      if (p.y > this.floorY - p.r * 0.3) p.y = this.floorY - p.r * 0.3;
      p.grow *= 1 - Math.min(1, step * 0.45);
      p.r = Math.min(STEAM_R_MAX, p.r + p.grow * step);
    }
  }

  // World-space draw (cam = Camera offset). Water and steam use normal
  // blending so they read against both sky and concrete.
  render(ctx, cam, W, H) {
    if (!this.active) return;
    const spr = padSprites();
    ctx.save();
    const w = this.water;
    // mist puffs first, then the droplets as short streaks along their
    // velocity: two batched strokes (a thin blue-grey rim under a white
    // stroke so they read on both the pale concrete and the sky).
    for (let i = 0; i < w.n; i += 1) {
      const p = w.items[i];
      if (p.tone !== 1) continue; // eslint-disable-line no-continue
      const x = p.x + cam.x;
      const y = p.y + cam.y;
      if (x + p.r < 0 || x - p.r > W || y + p.r < 0 || y - p.r > H) continue; // eslint-disable-line no-continue
      const k = p.age / p.life;
      ctx.globalAlpha = p.alpha * (1 - k) * Math.min(1, p.age * 8);
      ctx.drawImage(spr.mist, x - p.r, y - p.r, p.r * 2, p.r * 2);
    }
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const q = this.tmp;
    for (let pass = 0; pass < 2; pass += 1) {
      // the jets: one polyline per jet, batched into the same stroke pass
      // (solid up to the apex, then thinner and fainter as it breaks up)
      ctx.strokeStyle = pass === 0 ? 'rgb(128,160,196)' : 'rgb(236,246,255)';
      for (let half = 0; half < 2 && this.jetLevel > 0; half += 1) {
        ctx.beginPath();
        for (let j = 0; j < JETS.length; j += 1) {
          const T = this.jetTime(j) * this.jetLevel;
          const k0 = half === 0 ? 0 : JET_STEPS / 2;
          const k1 = half === 0 ? JET_STEPS / 2 : JET_STEPS;
          for (let k = k0; k <= k1; k += 1) {
            this.jetAt(j, (T * k) / JET_STEPS, q);
            if (k === k0) ctx.moveTo(q.x + cam.x, q.y + cam.y);
            else ctx.lineTo(q.x + cam.x, q.y + cam.y);
          }
        }
        ctx.globalAlpha = (pass === 0 ? 0.45 : 0.85) * (half === 0 ? 1 : 0.55);
        ctx.lineWidth = (pass === 0 ? 4.5 : 2.4) * (half === 0 ? 1 : 0.7);
        ctx.stroke();
      }
      ctx.beginPath();
      for (let i = 0; i < w.n; i += 1) {
        const p = w.items[i];
        if (p.tone === 1) continue; // eslint-disable-line no-continue
        const x = p.x + cam.x;
        const y = p.y + cam.y;
        if (x < -20 || x > W + 20 || y < -20 || y > H + 20) continue; // eslint-disable-line no-continue
        ctx.moveTo(x, y);
        ctx.lineTo(x - p.vx * 0.02, y - p.vy * 0.02);
      }
      ctx.globalAlpha = pass === 0 ? 0.5 : 0.9;
      ctx.strokeStyle = pass === 0 ? 'rgb(128,160,196)' : 'rgb(236,246,255)';
      ctx.lineWidth = pass === 0 ? 2.8 : 1.5;
      ctx.stroke();
    }
    const s = this.steam;
    for (let i = 0; i < s.n; i += 1) {
      const p = s.items[i];
      const x = p.x + cam.x;
      const y = p.y + cam.y;
      if (x + p.r < 0 || x - p.r > W || y + p.r < 0 || y - p.r > H) continue; // eslint-disable-line no-continue
      const k = p.age / p.life;
      ctx.globalAlpha = p.alpha * Math.min(1, p.age * 7) * (k < 0.35 ? 1 : 1 - ((k - 0.35) / 0.65) ** 1.4);
      const d = p.r * 2;
      ctx.drawImage(p.tone === 1 ? spr.steamShade : spr.steam, x - p.r, y - p.r, d, d);
    }
    ctx.restore();
  }
}
