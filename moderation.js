// Callsign moderation: a small client-side filter used when a player picks a
// callsign AND every time a leaderboard name is drawn (other players, older
// clients and the open Firestore API can still submit anything).
//
// A blocked name is never shown; it renders as a stable neutral alias such as
// "Pilot 4821" (same name -> same alias on every device). Players can also hide
// a name on their own device (see hideCallsign).
//
// Matching works on a normalised form of the name: Unicode compatibility folding,
// accents and zero-width characters stripped, common look-alike letters and
// leetspeak mapped to letters, then everything but a-z dropped, so "F.u_c|<",
// "ＦＵＣＫ", "fuuuck" and "Mike Hawk" are all caught. It is a deterrent, not a
// guarantee: Firestore rules can't filter text, so anything that slips through
// can still be hidden per device.
//
// This module is pure apart from the guarded localStorage access for the hide
// list, so it can be unit-tested with node:test.

const NAME_MAX = 20;

// Words blocked anywhere inside a name. Innocent words that contain one of
// these (ALLOWED below) are cut out before matching.
const BLOCK_SUBSTRINGS = [
  // profanity and sexual terms
  'fuck', 'fuk', 'fck', 'fuq', 'phuk', 'phuck', 'motherf', 'shit', 'shyt', 'bitch', 'biatch', 'cunt', 'kunt',
  'asshole', 'arsehole', 'dumbass', 'jackass', 'smartass', 'fatass', 'dipshit', 'bastard', 'whore', 'slut',
  'wank', 'twat', 'bollock', 'dickhead', 'cock', 'pussy', 'pussi', 'penis', 'vagina', 'dildo', 'jizz',
  'blowjob', 'handjob', 'boner', 'porn', 'tittie', 'titty', 'boobs', 'horny', 'orgasm', 'masturb', 'rapist',
  'pedo', 'paedo', 'molest', 'erection', 'testicle', 'scrotum', 'butthole', 'buttplug', 'nutsack', 'ballsack',
  'clit', 'stfu', 'wtf', 'omfg', 'gtfo',
  // slurs and hate
  'nigger', 'nigga', 'nigr', 'faggot', 'fagot', 'retard', 'tranny', 'kike', 'wetback', 'beaner', 'chink',
  'gook', 'raghead', 'towelhead', 'nazi', 'hitler', 'siegheil', 'swastika', 'kkk', 'whitepower',
  'killyourself',
];

// Words blocked only when they are a whole word of the name ("ass" is blocked;
// "Bass", "Glass" and "Assassin" are not).
const BLOCK_WORDS = [
  'ass', 'arse', 'asses', 'azz', 'dick', 'dik', 'dicks', 'cum', 'tit', 'tits', 'sex', 'sexy', 'fag', 'fags',
  'hoe', 'hoes', 'anal', 'anus', 'rape', 'prick', 'piss', 'spic', 'coon', 'dyke', 'paki', 'homo', 'balls',
  'boob', 'milf', 'thot', 'nude', 'nudes', 'naked', 'cuck', 'semen', 'heil', 'kys', 'nazis',
];

// Known joke names ("Ligma", "Mike Hawk", "Dafuq" ...), matched anywhere in the
// name with spaces and punctuation removed.
const JOKE_NAMES = [
  'ligma', 'sugma', 'sawcon', 'bofa', 'deeznut', 'deeznutz', 'deznut', 'joemama', 'yomama', 'yourmom', 'urmom',
  'mikehawk', 'mikehunt', 'mikelitoris', 'mikeoxlong', 'mikeoxmall', 'hughjass', 'hughjanus', 'hughmungus',
  'hughgrection', 'bendover', 'seymourbutt', 'seymorebutt', 'seymourbutz', 'hugginkiss', 'jackmehoff',
  'jackmeoff', 'jackmyoff', 'philmccracken', 'philmcrackin', 'heywoodjablome', 'jablome', 'jablowme',
  'dixienormous', 'bigusdickus', 'dickus', 'dafuq', 'dafuk', 'harryballs', 'anitadick', 'ivanadick',
  'candicenuts', 'sugondese', 'sugondeez', 'bofadeez', 'updog',
];

// Innocent words that contain a blocked substring.
const ALLOWED = [
  'scunthorpe', 'cockpit', 'peacock', 'hancock', 'cockatoo', 'cockatiel', 'cockerel', 'cockroach',
  'shuttlecock', 'woodcock', 'babcock', 'hitchcock', 'shiitake', 'shitake', 'nigeria', 'therapist',
  'torpedo', 'speedo', 'pedometer', 'encyclopedia', 'pedophobia', 'clitheroe', 'nazir', 'nazia', 'nazim',
  'swank', 'thorny', 'fukuoka', 'fukushima', 'fuqua', 'penistone',
];

// Look-alike characters that survive NFKD folding (mostly Cyrillic/Greek).
// Each entry is "<character><replacement>".
const pairs = (list) => new Map(list.split(' ').map((p) => [p[0], p.slice(1)]));
const CONFUSABLES = pairs('аa вb еe ёe кk мm нh оo рp сc тt уy хx іi їi јj ѕs ԁd ɡg ıi αa βb εe ηn ιi κk νv οo ρp τt υu χx ßss æae œoe øo đd łl');

// Leetspeak. '1', '|' and '!' are ambiguous (i or l), so both readings are tried.
const LEET = pairs('0o 2z 3e 4a 5s 6g 7t 8b 9g @a $s €e £l ¥y +t (c {c [c');
const AMBIGUOUS = new Set(['1', '|', '!']);

// "|<" and "|_|" style letters, replaced before single characters are mapped.
const MULTI = [['|<', 'k'], ['|_|', 'u'], ['\\/\\/', 'w'], ['|\\|', 'n'], ['/\\', 'a'], ['\\/', 'v']];

// Invisible characters (soft hyphen, zero-width spaces/joiners, bidi controls, BOM ...),
// built from code points so the source stays plain ASCII.
const ZERO_WIDTH = new RegExp([
  [0xad], [0x34f], [0x61c], [0x115f, 0x1160], [0x17b4, 0x17b5], [0x180e], [0x200b, 0x200f], [0x202a, 0x202e],
  [0x2060, 0x206f], [0xfeff],
].map(([a, b]) => `[${String.fromCharCode(a)}-${String.fromCharCode(b ?? a)}]`).join('|'), 'g');

// A term as a pattern that tolerates stretched letters: "fuck" also matches
// "fuuuck", and "boobs" needs at least two o's (so "Bobs" is fine).
function stretchy(term) {
  return term.match(/([a-z])\1*/g).map((run) => `${run[0]}${run.length > 1 ? `{${run.length},}` : '+'}`).join('');
}
const anywhere = (terms) => terms.map((t) => new RegExp(stretchy(t)));
const RE_SUBSTRINGS = anywhere(BLOCK_SUBSTRINGS);
const RE_JOKES = anywhere(JOKE_NAMES);
const RE_WORDS = BLOCK_WORDS.map((t) => new RegExp(`^${stretchy(t)}$`));
const RE_ALLOWED = new RegExp(ALLOWED.map(stretchy).join('|'), 'g');

function fold(text) {
  const s = String(text).normalize('NFKD').replace(/\p{M}/gu, '').replace(ZERO_WIDTH, '')
    .toLowerCase();
  return Array.from(s).map((ch) => CONFUSABLES.get(ch) ?? ch).join('');
}

// Every plausible letters-only reading of the name, as whole strings and as
// separate words. Words split on anything that isn't a letter/digit and on
// lower->upper case changes ("BigAss" -> "big", "ass").
function readings(name) {
  const folded = fold(String(name).replace(/([a-z])([A-Z])/g, '$1 $2'));
  let base = folded;
  MULTI.forEach(([from, to]) => { base = base.split(from).join(to); });
  const mapWith = (ambiguousAs) => Array.from(base)
    .map((ch) => (AMBIGUOUS.has(ch) ? ambiguousAs : (LEET.get(ch) ?? ch))).join('');
  // Also read digits as separators, so "Ass69" -> "ass" and not "assgg".
  const variants = [mapWith('i'), mapWith('l'), folded.replace(/[0-9]/g, ' ')];

  const joined = new Set();
  const words = new Set();
  variants.forEach((v) => {
    joined.add(v.replace(/[^a-z]/g, ''));
    v.split(/[^a-z]+/).filter(Boolean).forEach((w) => words.add(w));
  });
  return { joined: [...joined], words: [...words] };
}

// Remove control characters and HTML brackets, trim, cap the length.
// Matches leaderboard.js cleanName so entry and display agree.
export function cleanCallsign(name) {
  // eslint-disable-next-line no-control-regex
  return String(name ?? '').replace(/[\u0000-\u001f\u007f<>]/g, '').replace(ZERO_WIDTH, '').trim()
    .slice(0, NAME_MAX);
}

// Returns { ok: true } or { ok: false, reason: 'empty' | 'blocked' | 'joke' }.
export function checkCallsign(name) {
  const cleaned = cleanCallsign(name);
  if (!cleaned) return { ok: false, reason: 'empty' };
  const { joined, words } = readings(cleaned);
  if (words.some((w) => RE_WORDS.some((re) => re.test(w)))) return { ok: false, reason: 'blocked' };
  if (joined.some((s) => RE_JOKES.some((re) => re.test(s)))) return { ok: false, reason: 'joke' };
  if (joined.some((s) => {
    const rest = s.replace(RE_ALLOWED, ' ');
    return RE_SUBSTRINGS.some((re) => re.test(rest));
  })) return { ok: false, reason: 'blocked' };
  return { ok: true };
}

export function isCallsignAllowed(name) {
  return checkCallsign(name).ok;
}

// Stable key for a name: same person, same key, whatever the capitalisation.
const nameKey = (name) => cleanCallsign(name).toLowerCase();

// FNV-1a, so the alias is the same on every device and every session.
function hash(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i); // eslint-disable-line no-bitwise
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0; // eslint-disable-line no-bitwise
}

// "Pilot 1000" .. "Pilot 9999"
export function aliasFor(name) {
  return `Pilot ${1000 + (hash(nameKey(name)) % 9000)}`;
}

// ── Local hide list ("I don't want to see this name") ─────────────────────────
const HIDDEN_KEY = 'hiddenCallsigns';
const HIDDEN_MAX = 200;

function readHidden() {
  try {
    const list = JSON.parse(globalThis.localStorage?.getItem(HIDDEN_KEY) || '[]');
    return new Set(Array.isArray(list) ? list.filter((s) => typeof s === 'string') : []);
  } catch {
    return new Set();
  }
}
let hidden = readHidden();

export function isCallsignHidden(name) {
  return hidden.has(nameKey(name));
}

export function hideCallsign(name) {
  const key = nameKey(name);
  if (!key) return;
  hidden.add(key);
  const list = [...hidden].slice(-HIDDEN_MAX);
  hidden = new Set(list);
  try { globalThis.localStorage?.setItem(HIDDEN_KEY, JSON.stringify(list)); } catch { /* ignore */ }
}

// The text to draw for a leaderboard / ghost name. Always assign it with
// textContent or fillText, never innerHTML.
export function displayCallsign(name) {
  const cleaned = cleanCallsign(name);
  if (!cleaned) return 'Pilot';
  if (!isCallsignAllowed(cleaned) || isCallsignHidden(cleaned)) return aliasFor(cleaned);
  return cleaned;
}
