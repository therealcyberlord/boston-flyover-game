// Keeps the picture smooth: fewer pixels where frames are being missed, more again where there is room.
const LEAST = 0.5, // share of full sharpness
  WINDOW = 45, // frames to judge by
  HICCUPS = 3; // of them: the slowest do not count

/** Returns a function that takes the milliseconds of each frame and gives the sharpness for the next one, LEAST..1. */
export function newSmooth() {
  let scale = 1,
    recent = [],
    before = null, // the last step down: { mean, scale } as they were
    raised = false, // the last step went up
    calm = 0, // smooth windows in a row
    patience = 6, // that many before a step up
    rest = 0; // windows to sit out
  return (ms) => {
    recent.push(ms);
    if (recent.length < WINDOW) return scale;
    const mean = recent.sort((a, b) => a - b).slice(0, -HICCUPS).reduce((sum, v) => sum + v) / (WINDOW - HICCUPS); // prettier-ignore
    recent = [];
    if (rest-- > 0) return scale;
    if (mean <= 18.5) {
      before = null;
      if (raised) patience = 6; // it held
      raised = false;
      if (scale < 1 && ++calm >= patience) {
        calm = 0;
        raised = true;
        scale = Math.min(1, scale * 1.15);
      }
      return scale;
    }
    calm = 0;
    if (raised) patience = Math.min(patience * 2, 64); // too much: wait longer, or it would go up and down all the time
    raised = false;
    if (before && mean > 28 && mean > before.mean * 0.9) {
      // some browsers cap at 30 a second, for good or to save power: fewer pixels do not help, so look again in a minute
      scale = before.scale;
      before = null;
      rest = 40;
    } else {
      before = { mean, scale };
      scale = Math.max(LEAST, scale * Math.max(0.7, Math.sqrt(15 / mean)));
    }
    return scale;
  };
}
