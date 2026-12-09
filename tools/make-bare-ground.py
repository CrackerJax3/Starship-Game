"""Strip the baked-in grass tufts and dune dots out of Ground.png.

Writes public/images/Ground-bare.png: the same ground strip, dune and rim,
with every dark-green (0,128,0) tuft pixel removed: antialiased edges are
un-mixed back to the clean colour underneath, solid tuft pixels are refilled
from the nearest clean pixels around them (see below).
The new vegetation sprites (plants.js) are drawn on top at runtime.

Usage: python3 tools/make-bare-ground.py
"""
import numpy as np
from PIL import Image

SRC = 'public/images/Ground.png'
DST = 'public/images/Ground-bare.png'

a = np.array(Image.open(SRC).convert('RGBA')).astype(np.float64)
# premultiplied colour so "tuft over transparent" is a blend like any other
pm = a.copy()
pm[..., :3] *= a[..., 3:4] / 255.0
T = np.array([0, 128, 0, 255.0])  # tuft / dune-dot green
CLEAN = [np.array(c, float) for c in ([11, 176, 58, 255], [238, 229, 207, 255], [10, 142, 47, 255], [0, 0, 0, 0])]
best_t = np.zeros(pm.shape[:2])
best_res = np.full(pm.shape[:2], 1e18)
best_c = np.zeros(pm.shape[:2], int)
for i, C in enumerate(CLEAN):
    d = T - C
    t = np.clip(((pm - C) @ d) / (d @ d), 0, 1)
    res = np.linalg.norm(pm - (C + t[..., None] * d), axis=-1)
    better = res < best_res
    best_res[better], best_t[better], best_c[better] = res[better], t[better], i
blend = (best_t > 0.04) & (best_res < 30)
out = pm.copy()
# light blends: un-mix back to the clean colour underneath
light = blend & (best_t < 0.55)
for i, C in enumerate(CLEAN):
    out[light & (best_c == i)] = C
# solid tuft: refill row by row from the nearest clean pixel left or right
mask = blend & ~light
m = mask.copy()
m[:, 1:] |= mask[:, :-1]
m[:, :-1] |= mask[:, 1:]
mask = m & blend
h, w = mask.shape
src_img = out.copy()
# For each tuft pixel find the nearest clean pixel left, right, up and down,
# then take the colour class (green / sand / rim / sky) with the most
# 1/d^2 weight. A slanted edge (the dune's foot) then runs straight through
# the old tuft instead of stepping at its middle column.
klass = np.argmin(np.stack([np.linalg.norm(src_img - C, axis=-1) for C in CLEAN]), 0)
cand = []  # (distance, row index, col index) per direction
rows = np.arange(h)[:, None].repeat(w, 1)
cols = np.arange(w)[None, :].repeat(h, 0)
big = 10 ** 6
left = np.maximum.accumulate(np.where(~mask, cols, -big), axis=1)
right = np.minimum.accumulate(np.where(~mask, cols, big)[:, ::-1], axis=1)[:, ::-1]
up = np.maximum.accumulate(np.where(~mask, rows, -big), axis=0)
down = np.minimum.accumulate(np.where(~mask, rows, big)[::-1, :], axis=0)[::-1, :]
cand.append((cols - left, rows, left))
cand.append((right - cols, rows, right))
cand.append((rows - up, up, cols))
cand.append((down - rows, down, cols))
votes = np.zeros((h, w, len(CLEAN)))
best_d = np.full((h, w, len(CLEAN)), 1e9)
best_rc = np.zeros((h, w, len(CLEAN), 2), int)
for d, rr, cc in cand:
    ok = (d < 10 ** 5) & mask
    rr = np.clip(rr, 0, h - 1)
    cc = np.clip(cc, 0, w - 1)
    k = klass[rr, cc]
    wgt = np.where(ok, 1.0 / np.maximum(d, 1) ** 2, 0)
    for i in range(len(CLEAN)):
        sel = ok & (k == i)
        votes[..., i] += np.where(sel, wgt, 0)
        closer = sel & (d < best_d[..., i])
        best_d[..., i] = np.where(closer, d, best_d[..., i])
        best_rc[..., i, 0] = np.where(closer, rr, best_rc[..., i, 0])
        best_rc[..., i, 1] = np.where(closer, cc, best_rc[..., i, 1])
win = np.where(mask, np.argmax(votes, -1), klass)


def box(a, r):
    """Sum of a over a (2r+1)^2 window (zero padded)."""
    p = np.pad(a, r)
    c = p.cumsum(0).cumsum(1)
    c = np.pad(c, ((1, 0), (1, 0)))
    n = 2 * r + 1
    return c[n:, n:] - c[:-n, n:] - c[n:, :-n] + c[:-n, :-n]


# a few majority-filter passes inside the refilled area remove speckle and
# spikes along the dune's foot
for _ in range(4):
    counts = np.stack([box((win == i).astype(np.int32), 3) for i in range(len(CLEAN))], -1)
    win = np.where(mask, np.argmax(counts, -1), win)
ys, xs = np.where(mask)
wk = win[ys, xs]
out[ys, xs] = src_img[best_rc[ys, xs, wk, 0], best_rc[ys, xs, wk, 1]]
# pixels whose winning class had no direct neighbour sample get the pure colour
lost = best_d[ys, xs, wk] >= 1e9
out[ys[lost], xs[lost]] = np.array(CLEAN)[wk[lost]]
# snap near-flat colours (rounding left-overs) back onto the flat palette
for C in CLEAN[:3]:
    near = np.linalg.norm(out - C, axis=-1) < 16
    out[near] = C
out[out[..., 3] < 12] = 0  # faint tuft ghosts over the sky
alpha = out[..., 3:4]
rgb = np.where(alpha > 0, out[..., :3] * 255.0 / np.maximum(alpha, 1e-6), 0)
res_img = np.concatenate([rgb, alpha], -1).round().clip(0, 255).astype(np.uint8)
Image.fromarray(res_img, 'RGBA').save(DST, optimize=True)
print('unmixed px:', int(light.sum()), 'refilled px:', int(mask.sum()), '->', DST)
