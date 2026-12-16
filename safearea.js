// Safe-area insets (iPhone notch / Dynamic Island / home indicator).
// The page uses viewport-fit=cover, so the canvas runs under the status bar.
// CSS can use env(safe-area-inset-*) directly; the canvas HUD reads the same
// values here from a hidden probe element, refreshed on resize/rotation.
let probe = null;
let insets = { top: 0, right: 0, bottom: 0, left: 0 };

function ensureProbe() {
  if (probe || typeof document === 'undefined' || !document.body) return probe;
  probe = document.createElement('div');
  probe.setAttribute('aria-hidden', 'true');
  probe.style.cssText = [
    'position:fixed', 'left:0', 'top:0', 'width:0', 'height:0',
    'visibility:hidden', 'pointer-events:none',
    'padding-top:env(safe-area-inset-top,0px)',
    'padding-right:env(safe-area-inset-right,0px)',
    'padding-bottom:env(safe-area-inset-bottom,0px)',
    'padding-left:env(safe-area-inset-left,0px)',
  ].join(';');
  document.body.appendChild(probe);
  return probe;
}

export function refreshSafeArea() {
  const p = ensureProbe();
  if (!p) return insets;
  const cs = getComputedStyle(p);
  const px = (v) => Math.max(0, Math.round(parseFloat(v) || 0));
  insets = {
    top: px(cs.paddingTop),
    right: px(cs.paddingRight),
    bottom: px(cs.paddingBottom),
    left: px(cs.paddingLeft),
  };
  return insets;
}

export function safeArea() {
  if (!probe) refreshSafeArea();
  return insets;
}

if (typeof window !== 'undefined') {
  window.addEventListener('resize', refreshSafeArea);
  window.addEventListener('orientationchange', () => setTimeout(refreshSafeArea, 250));
}
