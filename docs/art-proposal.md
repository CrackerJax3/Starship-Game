# Art-style redo: proposal (not implemented)

**Decision (Dec 8, 2026): Jackson is keeping the current art look. The art-style redo (including option A) is dropped for now.** The rest of this document is kept for reference only.

Status: proposal only. Nothing in this branch redraws the core sprites.

## Problem
The game mixes three looks:
- flat vector ship, booster, tower and pad sprites (`images/`, `StarshipSprites/`)
- a photoreal Earth backdrop (`images/Earth*.png`)
- hand-placed cartoon extras (clouds, sun, grass ground strip)

Bundle 4 added code-drawn effects (gradient exhaust, debris, shockwave, soft stars, clouds and sun), which helps, but the ship, tower and ground still clash with the Earth. This is most visible in screenshots and the Play listing, which drive the 23.7% listing conversion.

## Options
| Option | Look | Effort | Notes |
|---|---|---|---|
| A. Clean flat-vector everywhere (recommended) | Keep the ship and tower style; replace the photoreal Earth with a stylised vector Earth and gradient sky; matching vector ground, pad and clouds | about 1 week | Cheapest. Matches the existing sprites, scales sharply on every phone, small files |
| B. Semi-realistic painted | Repaint the ship, booster, tower and ground with shading and highlights to match the photoreal Earth | 2–3 weeks | Best screenshots, but every sprite has to be redone and kept consistent |
| C. Pixel-art retro | Everything at a fixed low resolution | 1–2 weeks | Distinct, but a big departure from what current players know |

## Scope for option A
1. Style sheet: palette (6–8 colours), outline weight, shading rule (one flat shadow tone), and font (Rajdhani, already bundled).
2. Assets: Earth limb, sky gradient stops by altitude, ground and grass strip, launch pad, tower and chopsticks (open and closed), clouds (3), sun, Starlink sats, and a refined ship and booster with the same outline weight.
3. Export as SVG source plus 2x PNG (or draw the simple ones in canvas code).
4. Swap the assets behind the same filenames and sizes so the game code barely changes, then re-shoot the Play screenshots and feature graphic.
5. Remove leftovers that nothing references (e.g. `StarshipSprites/dog.png`, `spmt.png`, the WhatsApp image, raw ground variants) once confirmed.

## Effort and risk
- About 5–7 working days for one artist or AI-assisted pass plus about 1 day of integration and testing.
- Risk: hitbox and landing-window tuning depend on sprite sizes. Keep the same pixel dimensions and anchor points to avoid changing gameplay.
- Keep the "Unofficial fan game. Not affiliated with SpaceX." line and avoid SpaceX logos or trade dress on the new art.

## Decision
- Dec 8, 2026: keep the current look; no redo. Only the code-drawn effects from bundle 4 (and the longer launch plume) change the visuals.
