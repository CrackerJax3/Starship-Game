import { FIREBASE_API_KEY, FIREBASE_PROJECT_ID } from './firebase.js';
import { bestPerPlayer, periodStart } from './board.js';

const ROOT = `https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents`;

// Keep these in sync with firestore.rules
export const MIN_TIME_MS = 10000; // anything faster is treated as impossible
export const MAX_TIME_MS = 3600000;
const NAME_MAX = 20;

// Pull more rows than we display so one player with many fast runs
// can't push everyone else off the board after de-duplication.
const FETCH_LIMIT = 100;
// Today / Week boards: the server filters on createdAt and returns the most
// recent runs; ordering by time happens here, because Firestore can't order by
// `time` with a range filter on `createdAt` without a composite index (and
// even then the range field sorts first). Limit: if more than this many runs
// land in the period, the oldest ones in it are not considered.
const PERIOD_FETCH_LIMIT = 300;
const CACHE_MS = 20000;

let cache = null; // { n, at, scores }
const boardCache = new Map(); // period -> { at, rows }

function configured() {
  return !FIREBASE_API_KEY.startsWith('REPLACE') && !FIREBASE_PROJECT_ID.startsWith('REPLACE');
}

export function cleanName(name) {
  // eslint-disable-next-line no-control-regex
  return String(name || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, NAME_MAX);
}

const docId = (doc) => String(doc?.name || '').split('/').pop() || null;

// Returns the new score's document ID (truthy) on success, otherwise false.
export async function submitScore(name, timeMs) {
  if (!configured()) return false;
  const cleaned = cleanName(name);
  const time = Math.round(timeMs);
  if (!cleaned || !Number.isFinite(time) || time < MIN_TIME_MS || time > MAX_TIME_MS) {
    return false;
  }
  try {
    const res = await fetch(`${ROOT}/scores?key=${FIREBASE_API_KEY}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fields: {
          name: { stringValue: cleaned },
          time: { integerValue: String(time) },
          createdAt: { integerValue: String(Date.now()) },
        },
      }),
    });
    cache = null; // force a fresh read next time
    boardCache.clear();
    if (!res.ok) return false;
    const doc = await res.json().catch(() => null);
    return docId(doc) || true;
  } catch (e) {
    console.warn('Failed to submit score:', e);
    return false;
  }
}

// Count how many runs a player has submitted (their "flights").
async function countFlights(name) {
  try {
    const res = await fetch(`${ROOT}:runAggregationQuery?key=${FIREBASE_API_KEY}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        structuredAggregationQuery: {
          aggregations: [{ count: {}, alias: 'c' }],
          structuredQuery: {
            from: [{ collectionId: 'scores' }],
            where: {
              fieldFilter: {
                field: { fieldPath: 'name' },
                op: 'EQUAL',
                value: { stringValue: name },
              },
            },
          },
        },
      }),
    });
    const data = await res.json();
    const raw = data?.[0]?.result?.aggregateFields?.c?.integerValue;
    return raw ? parseInt(raw, 10) : 1;
  } catch {
    return 1;
  }
}

function parseRows(rows) {
  if (!Array.isArray(rows)) return null;
  const out = [];
  rows.forEach((row) => {
    const f = row.document?.fields;
    if (!f?.name || !f?.time) return;
    const createdAt = parseInt(f.createdAt?.integerValue, 10);
    out.push({
      id: docId(row.document),
      name: cleanName(f.name.stringValue),
      time: parseInt(f.time.integerValue, 10),
      createdAt: Number.isFinite(createdAt) ? createdAt : undefined,
    });
  });
  return out;
}

async function runQuery(structuredQuery) {
  const res = await fetch(`${ROOT}:runQuery?key=${FIREBASE_API_KEY}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ structuredQuery }),
  });
  return parseRows(await res.json());
}

// One row per player (their best), fastest first, for 'today' | 'week' | 'all'.
// No flight counts. All-time is server-ordered by time (top FETCH_LIMIT runs);
// Today/Week are server-filtered by createdAt, see PERIOD_FETCH_LIMIT.
// Returns { rows, truncated } where truncated means the fetch hit its limit,
// so a rank past the end is "outside the fetched board", not last.
export async function getBoard(period = 'all') {
  if (!configured()) return { rows: [], truncated: false };
  const hit = boardCache.get(period);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.board;
  try {
    const since = periodStart(period);
    const raw = since > 0
      ? await runQuery({
        from: [{ collectionId: 'scores' }],
        where: {
          fieldFilter: {
            field: { fieldPath: 'createdAt' },
            op: 'GREATER_THAN_OR_EQUAL',
            value: { integerValue: String(since) },
          },
        },
        orderBy: [{ field: { fieldPath: 'createdAt' }, direction: 'DESCENDING' }],
        limit: PERIOD_FETCH_LIMIT,
      })
      : await runQuery({
        from: [{ collectionId: 'scores' }],
        orderBy: [{ field: { fieldPath: 'time' }, direction: 'ASCENDING' }],
        limit: FETCH_LIMIT,
      });
    if (!raw) return hit?.board ?? { rows: [], truncated: false };
    const board = {
      rows: bestPerPlayer(raw, since),
      truncated: raw.length >= (since > 0 ? PERIOD_FETCH_LIMIT : FETCH_LIMIT),
    };
    boardCache.set(period, { at: Date.now(), board });
    return board;
  } catch (e) {
    console.warn('Failed to fetch scores:', e);
    return hit?.board ?? { rows: [], truncated: false };
  }
}

// Adds each player's total runs ("flights") to the given rows.
export async function withFlights(rows) {
  const flights = await Promise.all(rows.map((e) => countFlights(e.name)));
  return rows.map((e, i) => ({ ...e, flights: flights[i] }));
}

// All-time Top n with flight counts (HUD rank line, ghosts, menus).
export async function getTopScores(n = 10) {
  if (!configured()) return [];
  if (cache && cache.n === n && Date.now() - cache.at < CACHE_MS) return cache.scores;
  try {
    const { rows } = await getBoard('all');
    if (!rows.length) return cache?.scores ?? [];
    const scores = await withFlights(rows.slice(0, n));
    cache = { n, at: Date.now(), scores };
    return scores;
  } catch (e) {
    console.warn('Failed to fetch scores:', e);
    return cache?.scores ?? [];
  }
}

// ── Ghosts ──────────────────────────────────────────────────────────────────
// A ghost is stored under the same document ID as the score it belongs to, and
// firestore.rules only accept it if that score exists with the same name and
// time. Kept out of the scores documents so leaderboard reads stay small.
export const GHOST_MAX_CHARS = 200000; // keep in sync with firestore.rules

export async function submitGhost(scoreId, name, timeMs, ghost) {
  if (!configured() || typeof scoreId !== 'string' || !ghost) return false;
  if (ghost.data.length > GHOST_MAX_CHARS) return false;
  try {
    const res = await fetch(`${ROOT}/ghosts?documentId=${encodeURIComponent(scoreId)}&key=${FIREBASE_API_KEY}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fields: {
          name: { stringValue: cleanName(name) },
          time: { integerValue: String(Math.round(timeMs)) },
          v: { integerValue: String(ghost.v) },
          data: { stringValue: ghost.data },
          splits: { stringValue: JSON.stringify(ghost.splits || {}) },
          createdAt: { integerValue: String(Date.now()) },
        },
      }),
    });
    return res.ok;
  } catch (e) {
    console.warn('Failed to submit ghost:', e);
    return false;
  }
}

const ghostCache = new Map(); // scoreId -> stored ghost or null (none)

export async function fetchGhost(scoreId) {
  if (!configured() || !scoreId) return null;
  if (ghostCache.has(scoreId)) return ghostCache.get(scoreId);
  try {
    const res = await fetch(`${ROOT}/ghosts/${encodeURIComponent(scoreId)}?key=${FIREBASE_API_KEY}`);
    if (res.status === 404) { ghostCache.set(scoreId, null); return null; }
    if (!res.ok) return null; // transient: don't cache
    const f = (await res.json())?.fields;
    let splits = {};
    try { splits = JSON.parse(f?.splits?.stringValue || '{}'); } catch { /* ignore */ }
    const ghost = f ? {
      name: cleanName(f.name?.stringValue),
      time: parseInt(f.time?.integerValue, 10),
      v: parseInt(f.v?.integerValue, 10),
      data: f.data?.stringValue,
      splits,
    } : null;
    ghostCache.set(scoreId, ghost);
    return ghost;
  } catch {
    return null;
  }
}
