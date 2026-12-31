// Missions menu: pick Earth / Moon / Mars and the ship type. Locked items show
// what unlocks them. Opened from the pause menu.
import {
  MISSIONS, SHIP_TYPES, isMissionUnlocked, isShipUnlocked, missionBest, selectedShipType, selectShipType,
} from './missions.js';
import { shipTypeSprite } from './missionscene.js';
import { sprite } from './cosmetics.js';
import { track } from './analytics.js';

let els = null;
let opts = {
  onPick: () => {}, onClose: () => {}, current: () => null, formatTime: (ms) => String(ms), baseShip: () => null,
};
let shipChanged = false;

function $(id) { return document.getElementById(id); }

function drawShip(canvas, img) {
  const ctx = canvas.getContext('2d');
  const dpr = window.devicePixelRatio || 1;
  const cssW = canvas.clientWidth || 80;
  const cssH = canvas.clientHeight || 70;
  canvas.width = cssW * dpr;
  canvas.height = cssH * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssW, cssH);
  const w = img?.naturalWidth || img?.width;
  const h = img?.naturalHeight || img?.height;
  if (!w || !h) return;
  // upright; fixed scale so the sizes compare between ship types
  const scale = Math.min((cssH * 0.92) / 230, (cssW * 0.9) / 100);
  ctx.translate(cssW / 2, cssH / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.scale(scale, scale);
  ctx.drawImage(img, -w / 2, -h / 2);
}

function bar(label, value) {
  const row = document.createElement('div');
  row.className = 'ship-stat';
  const l = document.createElement('span');
  l.textContent = label;
  const track_ = document.createElement('span');
  track_.className = 'ship-stat-bar';
  const fill = document.createElement('span');
  fill.style.width = `${Math.round(Math.min(1, value / 1.6) * 100)}%`;
  track_.append(fill);
  row.append(l, track_);
  return row;
}

function renderMissions() {
  const current = opts.current() || 'earth';
  els.missions.replaceChildren(...MISSIONS.map((m) => {
    const unlocked = isMissionUnlocked(m.id);
    const card = document.createElement('button');
    card.className = `mission-card mission-${m.id}${unlocked ? '' : ' locked'}${m.id === current ? ' current' : ''}`;
    const icon = document.createElement('span');
    icon.className = 'mission-icon';
    icon.textContent = unlocked ? m.icon : '🔒';
    const body = document.createElement('span');
    body.className = 'mission-body';
    const name = document.createElement('span');
    name.className = 'mission-name';
    name.textContent = m.name;
    const desc = document.createElement('span');
    desc.className = 'mission-desc';
    desc.textContent = unlocked ? m.desc : m.lockedHint;
    const status = document.createElement('span');
    status.className = 'mission-status';
    if (m.id === current) status.textContent = 'Flying now';
    else if (m.id === 'earth') status.textContent = 'Global leaderboard';
    else if (unlocked) {
      const best = missionBest(m.id);
      status.textContent = best !== null ? `Best ${opts.formatTime(best)}` : 'New';
    }
    body.append(name, desc);
    card.append(icon, body, status);
    card.disabled = !unlocked;
    card.addEventListener('click', () => {
      if (!unlocked) return;
      track('mission_pick', { mission: m.id });
      shipChanged = false;
      els.overlay.style.display = 'none';
      opts.onPick(m.id);
    });
    return card;
  }));
}

function renderShips() {
  const chosen = selectedShipType();
  const base = opts.baseShip();
  els.ships.replaceChildren(...SHIP_TYPES.map((t) => {
    const unlocked = isShipUnlocked(t.id);
    const card = document.createElement('button');
    card.className = `ship-card${unlocked ? '' : ' locked'}${t.id === chosen.id ? ' selected' : ''}`;
    const thumb = document.createElement('canvas');
    thumb.className = 'ship-thumb';
    const name = document.createElement('span');
    name.className = 'ship-name';
    name.textContent = unlocked ? t.name : `🔒 ${t.name}`;
    const stats = document.createElement('span');
    stats.className = 'ship-stats';
    stats.append(bar('Thrust', t.thrust), bar('Turning', t.turn));
    card.append(thumb, name, stats);
    card.disabled = !unlocked;
    card.addEventListener('click', () => {
      if (!unlocked || t.id === selectedShipType().id) return;
      selectShipType(t.id);
      shipChanged = true;
      track('ship_pick', { ship: t.id });
      renderShips();
    });
    requestAnimationFrame(() => {
      drawShip(thumb, shipTypeSprite(base, t));
      if (!unlocked) thumb.style.opacity = '0.35';
    });
    return card;
  }));
  const pick = SHIP_TYPES.find((t) => t.id === chosen.id);
  els.shipDesc.textContent = pick.desc;
  const locked = SHIP_TYPES.filter((t) => !isShipUnlocked(t.id));
  els.shipNote.textContent = locked.length
    ? `${locked.map((t) => `${t.name}: ${t.lockedHint.toLowerCase()}`).join(' · ')}. Ships fly in Moon and Mars missions.`
    : 'Ships fly in Moon and Mars missions. Earth runs use the standard Starship.';
}

export function openMissionsMenu() {
  if (!els) return;
  shipChanged = false;
  renderMissions();
  renderShips();
  els.overlay.style.display = 'flex';
  track('missions_open');
}

export function initMissionsMenu(options) {
  opts = { ...opts, ...options };
  els = {
    overlay: $('overlay-missions'),
    missions: $('missions-list'),
    ships: $('ships-list'),
    shipDesc: $('ship-desc'),
    shipNote: $('ship-note'),
    close: $('missions-close-btn'),
  };
  if (!els.overlay) { els = null; return; }
  els.close.addEventListener('click', () => {
    els.overlay.style.display = 'none';
    opts.onClose(shipChanged);
    shipChanged = false;
  });
}

// Default ship sprite for thumbnails when no game is around yet.
export function defaultShipSprite() {
  return sprite('shipTop');
}
