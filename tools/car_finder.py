"""Finds cars in the aerial photos: a search pattern proposes spots, then a small network judges each one.
Both learn from the cars marked by hand in cars.json. After a change there, make car_finder.npz again with
  Blender -b boston_park.blend --python-exit-code 1 -P tools/car_finder.py
Of marked cars it had not seen, it found 83%. On streets and car parks 1 in 20 of its finds was wrong."""
import bpy, os, sys, json, functools
import numpy as np
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
import outskirts as O

T = 1524.003; M = T / 5000                    # tile size, metres per photo pixel
X0 = Y0 = -2 * T - T / 2                      # south-west corner of tile F_6: origin of the mosaic's pixels
TURNS = 16                                    # angles tried
U, V = np.meshgrid(np.arange(27) - 13, np.arange(17) - 8, indexing='ij')     # a patch is 8 x 5 m, one sample per photo pixel
OVER = [g.ravel() / M for g in np.meshgrid(np.arange(-2.1, 2.11, .3), np.arange(-.8, .81, .3))]      # pixels a car covers

photos = {}
def photo(c, r):
    """Tile column c (0 = F), row r (0 = row 6, southmost), rows south to north, or None."""
    if (c, r) not in photos:
        t = f"{'FGHIJK'[c]}_{6 - r}"; path = f'{O.SCENE}/bpda/x/BOS_{t}_Orthophoto_2023/BOS_{t}_Orthophoto_2023.jpg'
        photos[c, r] = None
        if os.path.exists(path):
            img = bpy.data.images.load(path); a = np.empty(5000 * 5000 * 4, np.float32); img.pixels.foreach_get(a); bpy.data.images.remove(img)
            photos[c, r] = (a.reshape(5000, 5000, 4)[:, :, :3] * 255 + 0.5).astype(np.uint8)
    return photos[c, r]

def window(x0, y0, w):
    """w x w pixels of the mosaic from pixel x0, y0."""
    out = np.zeros((w, w, 3), np.uint8)
    for c in range(max(x0 // 5000, 0), min((x0 + w - 1) // 5000, 5) + 1):
        for r in range(max(y0 // 5000, 0), min((y0 + w - 1) // 5000, 4) + 1):
            a = photo(c, r)
            if a is None: continue
            ax, ay, bx, by = max(x0, c * 5000), max(y0, r * 5000), min(x0 + w, c * 5000 + 5000), min(y0 + w, r * 5000 + 5000)
            out[ay - y0:by - y0, ax - x0:bx - x0] = a[ay - r * 5000:by - r * 5000, ax - c * 5000:bx - c * 5000]
    return out

# ---------------- what the finder looks at ----------------
def layers(img):
    """Brighter and darker than the surroundings, colour difference, slope of the brightness (x, y)."""
    a = img.astype(np.float32) / 255; n = len(a) // 8
    med = np.median(a.reshape(n, 8, n, 8, 3).transpose(0, 2, 1, 3, 4).reshape(n, n, 64, 3), axis=2)
    p = np.pad(med, ((3, 3), (3, 3), (0, 0)), 'edge')
    bg = np.median(np.stack([p[y:y + n, x:x + n] for y in range(7) for x in range(7)]), axis=0).repeat(8, 0).repeat(8, 1)
    l = np.log(a.mean(2) + .06); d = np.clip(l - np.log(bg.mean(2) + .06), -1.2, 1.2)
    return np.stack([np.maximum(d, 0), np.maximum(-d, 0), np.minimum(np.abs(a - bg).max(2) / (bg.mean(2) + .08), 1.2),
                     np.roll(l, -1, 1) - np.roll(l, 1, 1), np.roll(l, -1, 0) - np.roll(l, 1, 0)]).astype(np.float32)

def turned(gx, gy, c, s): return np.minimum(np.abs(gx * c + gy * s), 1), np.minimum(np.abs(gy * c - gx * s), 1)

def sample(im, y, x):
    y, x = (np.clip(v, 0, n - 1.001).astype(np.float32) for v, n in zip((y, x), im.shape[-2:])); i, j = y.astype(int), x.astype(int); f, g = y - i, x - j
    return im[..., i, j] * (1 - f) * (1 - g) + im[..., i + 1, j] * f * (1 - g) + im[..., i, j + 1] * (1 - f) * g + im[..., i + 1, j + 1] * f * g

def patches(L, y, x, th):
    """The layers around each spot in the car's own frame, one row per spot."""
    c, s = np.cos(th)[:, None, None], np.sin(th)[:, None, None]
    v = sample(L, y[:, None, None] + U * s + V * c, x[:, None, None] + U * c - V * s)
    return np.stack([*v[:3], *turned(v[3], v[4], c, s)], 1).reshape(len(y), 5 * U.size).astype(np.float32)

@functools.cache
def kernels(w):
    """The search pattern at each angle, as spectra for w x w windows."""
    y, x = np.mgrid[-20:21, -20:21]; out = []
    for th in np.arange(TURNS) * np.pi / TURNS:
        u, v = x * np.cos(th) + y * np.sin(th) + 13, y * np.cos(th) - x * np.sin(th) + 8
        k = sample(model['pattern'], u, v) * ((u >= 0) & (u <= 26) & (v >= 0) & (v <= 16))
        out.append(np.conj(np.fft.rfft2(np.roll(np.pad(k, ((0, 0), (0, w - 41), (0, w - 41))), (-20, -20), (1, 2)))).astype(np.complex64))
    return out

def propose(L, ok):
    """Peaks of the search pattern over place and angle where ok: (y, x, angle)."""
    w = L.shape[-1]; F = np.fft.rfft2(L[:3]); R = np.empty((TURNS, w, w), np.float32)
    for i, K in enumerate(kernels(w)):
        t = np.fft.rfft2(np.stack(turned(L[3], L[4], np.cos(np.pi * i / TURNS), np.sin(np.pi * i / TURNS))))
        R[i] = np.fft.irfft2((F * K[:3]).sum(0) + (t * K[3:]).sum(0), (w, w))
    top = R.max(0); near = np.max([np.roll(top, (a, b), (0, 1)) for a in (-1, 0, 1) for b in (-1, 0, 1)], 0)
    k, y, x = np.nonzero((R > model['cut']) & ok & (R > near - .15 * abs(near)))
    l, c, r = (R[(k + d) % TURNS, y, x] for d in (-1, 0, 1)); m = (c >= l) & (c > r)
    for a in (-1, 0, 1):
        for b in (-1, 0, 1): m &= c >= R[k, (y + a) % w, (x + b) % w]
    k, y, x, l, c, r = (v[m] for v in (k, y, x, l, c, r))
    return y.astype(float), x.astype(float), (k + np.clip((l - r) / 2 / np.minimum(l - 2 * c + r, -1e-9), -.5, .5)) * np.pi / TURNS

def judge(L, y, x, th):
    """A score per spot: above 0 it is more likely a car than not. Each net sees the spot both ways round."""
    out = np.zeros(len(y), np.float32)
    for i in range(0, len(y), 1000):
        q = slice(i, i + 1000)
        for turn in (0, np.pi):
            p = patches(L, y[q], x[q], th[q] + turn)
            for n in model['nets']: out[q] += (np.maximum((p - n[0]) / n[1] @ n[2] + n[3], 0) @ n[4] + n[5])[:, 0]
    return out / 2 / len(model['nets'])

def load():
    z = np.load(HERE + '/car_finder.npz'); return dict(pattern=z['pattern'].astype(np.float32), cut=float(z['cut']), nets=[[z[f'{i}{j}'].astype(np.float32) for j in range(6)] for i in 'ab'])

# ---------------- learning ----------------
def net(X, y, weight, rng, hidden=48, rounds=14):
    """One hidden layer, trained with Adam: [mean, spread, weights, offsets, weights, offset]."""
    mean, spread = X.mean(0), X.std(0) + .05; X = (X - mean) / spread; n = X.shape[1]
    P = [rng.normal(0, n ** -.5, (n, hidden)), np.zeros(hidden), rng.normal(0, hidden ** -.5, (hidden, 1)), np.zeros(1)]
    P = [p.astype(np.float32) for p in P]; A, B, t = [0] * 4, [0] * 4, 0
    for e in range(rounds):
        for j in np.array_split(rng.permutation(len(X)), len(X) // 256):
            x = X[j] * (rng.random((len(j), n)) > .2) / .8; h = np.maximum(x @ P[0] + P[1], 0); keep = (rng.random(h.shape) > .3) / .7; h = h * keep
            g = ((1 / (1 + np.exp(-(h @ P[2] + P[3])[:, 0])) - y[j]) * weight[j])[:, None] / len(j); b = (g @ P[2].T) * (h > 0) * keep; t += 1
            for i, G in enumerate((x.T @ b + .002 * P[0], b.sum(0), h.T @ g + .002 * P[2], g.sum(0))):
                A[i], B[i] = .9 * A[i] + .1 * G, .999 * B[i] + .001 * G ** 2
                P[i] = (P[i] - .0015 * (1 - e / rounds) * (A[i] / (1 - .9 ** t)) / (np.sqrt(B[i] / (1 - .999 ** t)) + 1e-8)).astype(np.float32)
    return [mean, spread, *P]

def learn(squares):
    """cars.json: per square its middle, the cars in it (x, y from its south-west corner, degrees) and spots too unclear to use."""
    global model
    rng = np.random.default_rng(1); w, n = 256, round(45 / M); a = w // 2 - n // 2; S = []; model = {}
    for q in squares:
        L = layers(window(round((q['at'][0] - X0) / M) - w // 2, round((q['at'][1] - Y0) / M) - w // 2, w))
        c = np.array(q['cars'], float).reshape(-1, 3); S.append((L, c[:, 1] / M + a, c[:, 0] / M + a, np.radians(c[:, 2]), np.array(q['unclear'], float).reshape(-1, 2) / M + a))
    def some(s, k):                            # its cars, k times each, nudged and mirrored
        L, y, x, t, _ = s; y, x, t = (np.repeat(v, k) for v in (y, x, t)); m = len(y)
        p = patches(L, y + rng.normal(0, .7, m), x + rng.normal(0, .7, m), t + rng.normal(0, .05, m) + np.pi * rng.integers(0, 2, m)).reshape(m, 5, *U.shape)
        f = rng.random(m) < .5; p[f] = p[f][:, :, :, ::-1]; return p.reshape(m, 5 * U.size)
    def not_cars(s, y, x, t):
        _, cy, cx, ct, un = s; ok = (y > a) & (y < a + n) & (x > a) & (x < a + n) & (np.hypot(y[:, None] - un[:, 1], x[:, None] - un[:, 0]) > 3 / M).all(1)
        ok &= ~((np.hypot(y[:, None] - cy, x[:, None] - cx) < 1.6 / M) & (np.abs((t[:, None] - ct + np.pi / 2) % np.pi - np.pi / 2) < .52)).any(1); return y[ok], x[ok], t[ok]
    yes = np.concatenate([some(s, 12) for s in S])
    no = np.concatenate([patches(s[0], *not_cars(s, *rng.uniform(a, a + n, (2, 3000)), rng.uniform(0, np.pi, 3000))) for s in S])
    C = np.cov(no.T); C += np.eye(len(C)) * np.trace(C) / len(C) * .3; p = np.linalg.solve(C, yes.mean(0) - no.mean(0)); p /= np.linalg.norm(p)
    model.update(pattern=p.reshape(5, 27, 17).astype(np.float32), cut=float(np.percentile(yes @ p, 3))); kernels.cache_clear()
    yes = np.concatenate([some(s, 40) for s in S]); no = []
    for s in S:
        y, x, t = not_cars(s, *propose(s[0], True))
        for k in range(4): no.append(patches(s[0], y + rng.normal(0, .5, len(y)), x + rng.normal(0, .5, len(y)), t + rng.normal(0, .05, len(y)) + np.pi * (k & 1)))
    X = np.concatenate([yes, *no]); y = np.arange(len(X)) < len(yes); print(len(yes), 'car patches,', len(X) - len(yes), 'others')
    model['nets'] = [net(X, y, np.where(y, (~y).sum() / y.sum() / 2, 1), rng) for _ in 'ab']

if __name__ == '__main__':
    learn(json.load(open(HERE + '/cars.json')))
    np.savez_compressed(HERE + '/car_finder.npz', pattern=model['pattern'], cut=model['cut'], **{f'{i}{j}': v.astype(np.float16) for i, n in zip('ab', model['nets']) for j, v in enumerate(n)})
else: model = load() if os.path.exists(HERE + '/car_finder.npz') else {}
