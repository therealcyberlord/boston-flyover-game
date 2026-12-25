// Street lamps. No map lists them, so they stand along the streets at an even distance, now on one side and now on the other.
const APART = 27, // metres from lamp to lamp, and the least between any two
  STEP = 6, // metres between the places tried along a street
  NARROW = 2.4, // half the width: alleys and driveways stay dark
  HIGH = 8.5;

/** streets: rows as in data/streets.bin, roads and sidewalks. Returns x, y, z of every lamp head. */
export function lamps(streets, heightAt, isWater) {
  const cells = new Map(), // lamps so far, in squares of APART
    key = (i, j) => i * 4096 + j,
    out = [];
  const free = (x, y) => {
    const [i, j] = [x, y].map((v) => Math.floor(v / APART));
    for (let a = i - 1; a <= i + 1; a++)
      for (let b = j - 1; b <= j + 1; b++) for (const [u, v] of cells.get(key(a, b)) ?? []) if (Math.hypot(u - x, v - y) < APART) return false;
    return true;
  };
  for (let o = 0; o < streets.length; o += 6) {
    const [x0, y0, x1, y1, half, kind] = streets.subarray(o, o + 6),
      long = Math.hypot(x1 - x0, y1 - y0);
    if (kind > 1 || half < NARROW || !long) continue;
    const [dx, dy] = [(x1 - x0) / long, (y1 - y0) / long];
    for (let s = 0; s < long; s += STEP) {
      const [mx, my] = [x0 + dx * s, y0 + dy * s],
        side = out.length % 2 ? half : -half,
        [x, y] = [mx - dy * side, my + dx * side];
      if (!free(x, y)) continue;
      const ground = Math.min(heightAt(x, y), heightAt(mx, my)); // the lower one: not on the roof beside the street
      if (ground < 1.2 && isWater(mx, my)) continue; // a bridge the model does not have
      const k = key(Math.floor(x / APART), Math.floor(y / APART));
      if (!cells.has(k)) cells.set(k, []);
      cells.get(k).push([x, y]);
      out.push(x, y, ground + HIGH);
    }
  }
  return new Float32Array(out);
}
