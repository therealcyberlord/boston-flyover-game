"""Colour-grade the aerial photos the way the film did, and cut them to game size.
  Blender -b --factory-startup --python-exit-code 1 -P tools/export_photos.py -- <project> <scratch folder> <blend> <part> <parts>
Run every part (they do not depend on each other), then once more with part = merge to join the water masks.
Photo pixels painted in the city's flat water colour go into water.png, so the game can draw real water there.
"""
import bpy, sys, os, subprocess, tempfile
import numpy as np

OUT, SRC, BLEND, PART = sys.argv[sys.argv.index('--') + 1:][:4]
OUT += '/data/photos'; TMP = os.path.join(tempfile.gettempdir(), 'boston_wet'); os.makedirs(TMP, exist_ok=True)
FT = 0.3048006096012192
INNER = ['H_3', 'I_3', 'J_3', 'G_4', 'H_4', 'I_4', 'J_4', 'G_5', 'H_5', 'I_5', 'J_5']
RING = ['F_4', 'F_5', 'F_6', 'G_2', 'G_3', 'G_6', 'H_2', 'H_6', 'I_2', 'I_6', 'J_2', 'J_6', 'K_2', 'K_3', 'K_4', 'K_5', 'K_6']
M = 1024                                       # water mask pixels per tile

def save(rgb, path, quality=80):
    h, w = rgb.shape[:2]; px = np.ones((h, w, 4), np.float32); px[..., :3] = rgb if rgb.ndim == 3 else rgb[..., None]
    im = bpy.data.images.new('out', w, h, alpha=False); im.pixels.foreach_set(px.ravel())
    im.file_format = 'PNG' if path.endswith('png') else 'JPEG'; im.save(filepath=path, quality=quality); bpy.data.images.remove(im)
def load(path):
    im = bpy.data.images.load(path); w, h = im.size; a = np.empty(w * h * 4, np.float32); im.pixels.foreach_get(a)
    bpy.data.images.remove(im); return a.reshape(h, w, 4)[..., :3]
to_lin = lambda c: np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)
to_srgb = lambda c: np.where(c <= 0.0031308, c * 12.92, 1.055 * np.maximum(c, 1e-6) ** (1 / 2.4) - 0.055)
hexlin = lambda h: to_lin(np.array([int(h[i:i + 2], 16) / 255 for i in (1, 3, 5)]))
LUM = np.array([0.2126, 0.7152, 0.0722], np.float32)

if PART == 'merge':
    atlas = np.zeros((5 * M, 6 * M), np.float32)
    for t in INNER + RING:
        c, r = ord(t[0]) - ord('F'), 6 - int(t[2]); atlas[r * M:(r + 1) * M, c * M:(c + 1) * M] = np.load(f'{TMP}/{t}.npy')
    # tiles without a photo of open water (F_2, F_3) stay black
    save(atlas[:, :], OUT + '/water.png'); print('MERGE_OK', atlas.mean()); sys.exit()

part, parts = int(PART), int(sys.argv[sys.argv.index('--') + 5])
with bpy.data.libraries.load(BLEND) as (_, dst): dst.materials = ['Ground_H_4']
nodes = dst.materials[0].node_tree.nodes
mk = next(n for n in nodes if n.bl_idname == 'ShaderNodeTexImage' and n.image.name.startswith('ParkLawnMask')).image
W, H = mk.size; lawn = np.empty(W * H * 4, np.float32); mk.pixels.foreach_get(lawn); lawn = lawn.reshape(H, W, 4)[..., 0]
sub = next(n for n in nodes if n.bl_idname == 'ShaderNodeVectorMath' and n.operation == 'SUBTRACT' and any(abs(v) > 50 for v in n.inputs[1].default_value))
BX0, BY0 = sub.inputs[1].default_value[:2]
LAWN = hexlin('#57773a'); FILL = to_lin(np.array([144, 176, 199]) / 255); DEEP = hexlin('#16343a')

for t in (INNER + RING)[part::parts]:
    inner = t in INNER; size = 3072 if inner else 1536
    src = f'{SRC}/bpda/x/BOS_{t}_Orthophoto_2023/BOS_{t}_Orthophoto_2023.jpg' if inner else f'{SRC}/bpda/small/BOS_{t}_Orthophoto_2023.jpg'
    small = f'{TMP}/{t}.png'
    subprocess.run(['sips', '-s', 'format', 'png', '-z', str(size), str(size), src, '--out', small], check=True, capture_output=True)
    raw = to_lin(load(small)); os.remove(small)
    d = np.sqrt(((raw - FILL) ** 2).sum(-1)); wet = np.clip((0.09 - d) / 0.05, 0, 1)
    k = size // M if size % M == 0 else None
    if k: m = wet.reshape(M, k, M, k).mean((1, 3))
    else:                                      # 1536 -> 1024: nearest sample is plenty for the outer ring
        i = ((np.arange(M) + 0.5) * size / M).astype(int); m = wet[np.ix_(i, i)]
    np.save(f'{TMP}/{t}.npy', m.astype(np.float32))
    # same steps as the film's shader: brightness/contrast, then saturation and value
    c = np.maximum(raw * 1.32 + (-0.06 - 0.16), 0)
    v = c.max(-1, keepdims=True); s = (v - c.min(-1, keepdims=True)) / np.maximum(v, 1e-6)
    c = (v - (v - c) * np.minimum(1.30, 1 / np.maximum(s, 1e-6))) * 0.90
    c[..., 2] -= 0.65 * np.maximum(c[..., 2] - c[..., :2].max(-1), 0)   # calm the blue the camera put in the shadows
    x0 = (40000 + (ord(t[0]) - ord('H')) * 5000 - 42500) * FT; y0 = (50000 - (int(t[2]) - 4) * 5000 - 52500) * FT
    p = (np.arange(size) + 0.5) / size * 5000 * FT
    ix, iy = ((x0 + p - BX0) / 0.5).astype(int), ((y0 + p - BY0) / 0.5).astype(int)
    ox, oy = np.flatnonzero((ix >= 0) & (ix < W)), np.flatnonzero((iy >= 0) & (iy < H))
    if len(ox) and len(oy):                    # greener lawns in the Common and the Public Garden
        sel = np.ix_(oy, ox); f = lawn[np.ix_(iy[oy], ix[ox])][..., None] * 0.7; cc = c[sel]
        c[sel] = cc * (1 - f) + f * LAWN * np.minimum((cc @ LUM)[..., None] / 0.33, 1.6)
    c = c * (1 - wet[..., None]) + DEEP * wet[..., None]
    save(np.clip(to_srgb(c), 0, 1), f'{OUT}/{t}.jpg'); print('PHOTO', t, size, f'water {wet.mean():.0%}', flush=True)
