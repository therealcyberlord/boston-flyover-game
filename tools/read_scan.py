"""Make $SCENE/mapdata/scan.npz, which scanned.py reads, from the public 2021 laser scan (USGS 3D Elevation Program).
  pip install numpy laspy lazrs
  python3 tools/read_scan.py $SCENE [folder of .laz files you have already]
Without the folder it first downloads about 1.3 GB into $SCENE/mapdata/laz, which can be deleted afterwards.
"""
import sys, os, json, math, glob, urllib.request
from concurrent.futures import ThreadPoolExecutor
from multiprocessing import get_context
import numpy as np, laspy

URL = 'https://s3-us-west-2.amazonaws.com/usgs-lidar-public/MA_CentralEastern_1_2021/'
X0, Y0, X1, Y1, NX, NY = -3810, -3810, 5334.9, 3810.9, 9145, 7621      # 1 m cells [row, col] counted from (X0, Y0)
FT = 0.3048006096012192
KIND = np.full(256, 3); KIND[2] = 0; KIND[[3, 4, 5]] = 1; KIND[6] = 2; KIND[9] = 4; KIND[17] = 5      # ground plants building other water bridge
e = math.sqrt(2 / 298.257222101 - 298.257222101 ** -2)
m = lambda p: math.cos(p) / math.sqrt(1 - (e * math.sin(p)) ** 2)
t = lambda p: np.tan(math.pi / 4 - p / 2) / ((1 - e * np.sin(p)) / (1 + e * np.sin(p))) ** (e / 2)
p0, l0, p1, p2 = map(math.radians, (41.0, -71.5, 42.68333333333333, 41.71666666666667))
n = (math.log(m(p1)) - math.log(m(p2))) / (math.log(t(p1)) - math.log(t(p2))); F = 6378137 * m(p1) / (n * t(p1) ** n)

def scene(X, Y):
    """Web Mercator -> the game's metres, through the Massachusetts state plane like the city's model."""
    p = np.arctan(np.sinh(np.asarray(Y) / 6378137)); r = F * t(p) ** n; th = n * (np.asarray(X) / 6378137 - l0)
    return ((200000 + r * np.sin(th)) / FT - 731100 - 42500) * FT, ((750000 + F * t(p0) ** n - r * np.cos(th)) / FT - 2902900 - 52500) * FT

def get(path): return urllib.request.urlopen(URL + path, timeout=60).read()

def download(folder):
    """The point-cloud octree's nodes over the map, down to depth 10; the finest three not over the race area or F_2/F_3."""
    os.makedirs(folder, exist_ok=True)
    bounds = json.loads(get('ept.json'))['bounds']; size = bounds[3] - bounds[0]
    def box(key):
        d, x, y, _ = map(int, key.split('-')); w = size / 2 ** d
        sx, sy = scene(bounds[0] + w * np.array([x, x + 1, x, x + 1]), bounds[1] + w * np.array([y, y, y + 1, y + 1]))
        return d, sx.min(), sy.min(), sx.max(), sy.max()
    def over(key):
        d, a, b, c, f = box(key)
        return d <= 10 and a < X1 and c > X0 and b < Y1 and f > Y0
    def wanted(key):
        d, a, b, c, f = box(key)
        return over(key) and (d < 8 or not (a >= -1900 and b >= -1500 and c <= 1500 and f <= 1400 or c < -2286 and b > 762))
    pages, keys = ['0-0-0-0'], []
    while pages:
        todo, pages = pages, []
        for page in todo:
            for key, count in json.loads(get(f'ept-hierarchy/{page}.json')).items():
                if count == -1 and over(key): pages.append(key)
                elif count > 0 and wanted(key): keys.append(key)
    def one(key):
        path = f'{folder}/{key}.laz'
        if os.path.exists(path): return
        data = get(f'ept-data/{key}.laz')
        assert data[:4] == b'LASF', key
        open(path + '.part', 'wb').write(data); os.rename(path + '.part', path)
    print(f'{len(keys)} files')
    with ThreadPoolExecutor(32) as pool: list(pool.map(one, keys))

def read(files):
    """Per cell and kind: (index, highest, lowest, points)."""
    idx, zs = [], []
    for f in files:
        las = laspy.read(f); x, y = scene(las.x, las.y); c = np.asarray(las.classification)
        k = (x >= X0) & (x < X1) & (y >= Y0) & (y < Y1) & (c != 7) & (c != 18)        # 7, 18: noise
        idx.append(((np.floor(y[k] - Y0).astype(np.int64) * NX + np.floor(x[k] - X0).astype(np.int64)) * 6 + KIND[c[k]]))
        zs.append(np.asarray(las.z)[k].astype(np.float32))
    i, z = np.concatenate(idx), np.concatenate(zs); order = np.lexsort((z, i)); i, z = i[order], z[order]
    u, first = np.unique(i, return_index=True); end = np.r_[first[1:], len(i)]
    return u, z[end - 1], z[first], end - first

if __name__ == '__main__':
    scene_folder = sys.argv[1]; folder = sys.argv[2] if len(sys.argv) > 2 else f'{scene_folder}/mapdata/laz'
    if len(sys.argv) < 3: download(folder)
    files = sorted(glob.glob(f'{folder}/*.laz'))
    top = np.full(NX * NY * 6, -99, np.float32); low = np.full(NX * NY * 6, 999, np.float32); count = np.zeros(NX * NY * 6, np.uint16)
    with get_context('fork').Pool(5) as pool:
        for u, hi, lo, c in pool.imap_unordered(read, [files[i::200] for i in range(min(200, len(files)))]):
            top[u] = np.maximum(top[u], hi); low[u] = np.minimum(low[u], lo); count[u] += c.astype(np.uint16)
    top, low, count = (a.reshape(NY, NX, 6) for a in (top, low, count))
    cm = lambda a: np.round(a.clip(-90, 320) * 100).astype(np.int16)          # none: -9000, or 32000 for a lowest point
    os.makedirs(f'{scene_folder}/mapdata', exist_ok=True)
    np.savez_compressed(f'{scene_folder}/mapdata/scan.npz', ground=cm(low[:, :, 0]), plants=cm(top[:, :, 1]), building=cm(top[:, :, 2]),
                        bridge=cm(top[:, :, 5]), n=count.clip(0, 255).astype(np.uint8))
    print(f'{len(files)} files, {int(count.sum()) / 1e6:.0f} M points')
