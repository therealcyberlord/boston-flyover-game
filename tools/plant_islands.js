// Low trees for the two narrow islands off the Hatch Shell, which the photo shows as bare strips of green. Run once after export_city.py:
//   node tools/plant_islands.js
import fs from 'node:fs';
const DATA = new URL('../data/', import.meta.url),
  AT = [[-701.8, 317], [-709.2, 308], [-715.9, 299], [-723.4, 290], [-728.6, 281], [-733.8, 272], [-739, 263], [-744.2, 254], [-748.7, 245], [-752.4, 236], [-756.8, 227], [-760.6, 218], [-774.2, 172], [-776.2, 165], [-778, 158], [-779.9, 149], [-780.7, 140], [-781.4, 131], [-781.4, 120], [-781, 109], [-781.4, 102], [-780.7, 93], [-779.9, 84], [-778.6, 75], [-776.9, 66], [-775.2, 58]], // prettier-ignore
  NAME = 'islands';
const random = (n) => {
  const s = Math.sin(n * 12.9898) * 43758.5453;
  return s - Math.floor(s);
};
const manifest = JSON.parse(fs.readFileSync(new URL('manifest.json', DATA))),
  T = manifest.trees;
if (T[NAME]) throw new Error('the islands have their trees already');
const rows = [[], [], [], []]; // one list per tree model: x y z size turn tint
AT.forEach(([x, y], i) => {
  for (let k = 0; k < 3; k++) {
    const n = i * 3 + k + 0.5;
    if (random(n) < 0.2) continue; // gaps
    rows[Math.floor(random(n + 100) * 4)].push([x + (random(n + 200) - 0.5) * 3, y + (random(n + 300) - 0.5) * 9, 0.6, 0.3 + 0.35 * random(n + 400) ** 2, random(n + 500) * 6.28, random(n + 600)]);
  }
});
const all = rows.flat(),
  lo = [0, 1].map((k) => Math.min(...all.map((r) => r[k]))),
  hi = [0, 1].map((k) => Math.max(...all.map((r) => r[k])));
const old = fs.readFileSync(new URL('trees.bin', DATA)),
  end = T.count * 24; // the willows come after it
T.groups.push([T.count, rows.map((r) => r.length), [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, 0.6].map((v) => Math.round(v * 10) / 10), Math.round(Math.hypot(hi[0] - lo[0], hi[1] - lo[1]) / 2 + 12)]);
T.count += all.length;
T[NAME] = all.length;
fs.writeFileSync(new URL('trees.bin', DATA), Buffer.concat([old.subarray(0, end), Buffer.from(new Float32Array(all.flat()).buffer), old.subarray(end)]));
fs.writeFileSync(new URL('manifest.json', DATA), JSON.stringify(manifest));
console.log(`${all.length} trees on the islands`);
