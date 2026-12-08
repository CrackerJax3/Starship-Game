// One display font for the whole game (canvas and DOM).
// The @font-face rules live in index.html (font-display: swap) and the CSS
// variable --font-ui uses the same stack. Files: public/fonts/ (SIL OFL 1.1).
export const FONT_FAMILY = "'Rajdhani', 'Segoe UI', Roboto, sans-serif";

// Canvas font string, e.g. font(16) -> "16px 'Rajdhani', ...".
// Weights 400-600 map to the bundled 600 face; 'bold' uses the 700 face.
export function font(px, weight = '') {
  return `${weight ? `${weight} ` : ''}${Math.round(px)}px ${FONT_FAMILY}`;
}

// Resolve once the bundled faces are ready, or after `timeoutMs` (the game
// then draws with the fallback and swaps when the font arrives). Canvas text
// never triggers a font download by itself, so load both weights explicitly.
export function loadFonts(timeoutMs = 1500) {
  const fonts = typeof document !== 'undefined' ? document.fonts : null;
  if (!fonts?.load) return Promise.resolve(false);
  const ready = Promise.all([
    fonts.load("16px 'Rajdhani'"),
    fonts.load("bold 16px 'Rajdhani'"),
  ]).then((faces) => faces.every((f) => f.length > 0)).catch(() => false);
  const timeout = new Promise((resolve) => { setTimeout(() => resolve(false), timeoutMs); });
  return Promise.race([ready, timeout]);
}
