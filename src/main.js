// The game: keys, camera, rings and the numbers on screen.
import { loadCity } from './render.js';
import { fly, newPlane, turnTo, CLEARANCE, SPEED } from './flight.js';
import { newWake, moveWake } from './wake.js';
import { newSound } from './sound.js';
import { LANDMARKS } from './landmarks.js';

const $ = (id) => document.getElementById(id);
const RING = 30,
  CATCH = 42; // metres: ring size, and how close counts as through it
const coarse = matchMedia('(pointer: coarse)').matches; // touch: no focus ring from a script
const stillMenu = matchMedia('(prefers-reduced-motion: reduce)').matches;
const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

// before the city loads, so the settings work while you wait
for (const box of document.querySelectorAll('#menu input')) {
  const key = `flyover-${box.id}`,
    saved = localStorage.getItem(key);
  if (saved) box.checked = saved === 'true';
  box.addEventListener('change', () => localStorage.setItem(key, box.checked));
}
$('settings').addEventListener('click', () => showSettings(true));
$('done').addEventListener('click', () => showSettings(false));

const city = await loadCity(
  $('view'),
  (part) => {
    $('bar').style.width = `${part * 100}%`;
  },
  coarse,
).catch((e) => {
  $('goText').textContent = 'Could not start';
  $('lead').textContent = e.message;
  $('lead').style.display = 'block'; // short screens hide it
  throw e;
});

let plane,
  wake,
  rings,
  target, // the ring the arrow points at
  wasBuilt = true,
  seconds,
  playing = false,
  started = false, // false on the first screen; after that, not playing means paused
  menu, // the first screen's camera, for the glide into the chase view
  glide = 1, // 0..1 along that glide
  time = 0, // stands still while paused
  inside = false,
  afloat = false,
  noteTimer = 0,
  scale = 1;
const keys = new Set(),
  orbit = { yaw: 0, pitch: 0 },
  stick = { x: 0, y: 0 };
let looking = null; // where the mouse or finger that is looking around was last
const cam = { yaw: 0, pitch: 0, roll: 0, fov: 1, fresh: true };

function roofNear(x, y) {
  let top = 0;
  for (let i = -36; i <= 36; i += 4) for (let j = -36; j <= 36; j += 4) top = Math.max(top, city.heightAt(x + i, y + j));
  return top;
}
/** The first screen: swing around the State House, low over the Common, with the plane placed in the camera's own frame. t: seconds, arrive: 0..1 of the fly-in. */
function menuPose(t, arrive = 1) {
  const { clientWidth: w, clientHeight: h } = $('view'),
    tall = w < h,
    a = 4.05 + 0.15 * Math.cos(t * 0.1), // a slow swing that keeps the Common in view
    aim = a + Math.PI + (tall ? 0.22 : 0.42), // a little left of the State House, so the city sits beside the text
    cos = Math.cos(aim),
    sin = Math.sin(aim),
    eye = [147 + Math.cos(a) * 640, 148 + Math.sin(a) * 640, 150],
    n = Math.hypot(1, 0.27),
    d = tall ? 52 : 40, // metres ahead of the camera
    rest = tall ? 0.22 : 0.3,
    half = d * Math.tan(0.95 / 2), // half the screen's height at that distance
    right = ((rest + 1.6) * (1 - (1 - Math.min(arrive, 1)) ** 3) - 1.6) * half * (w / h),
    up = ((tall ? 0.17 : -0.14) + 0.006 * Math.sin(t * 1.7)) * half;
  const p = newPlane(
    eye[0] + (cos * (d + up * 0.27)) / n + sin * right,
    eye[1] + (sin * (d + up * 0.27)) / n - cos * right,
    eye[2] + (up - d * 0.27) / n,
    aim + 0.5,
  );
  p.roll = -0.3;
  p.pitch = 0.05;
  return { eye, dir: [cos, sin, -0.27], roll: 0, fov: 0.95, plane: p };
}
function restart() {
  plane = menuPose(0).plane;
  glide = 1;
  wake = newWake();
  rings = LANDMARKS.map((l) => ({ ...l, z: roofNear(l.x, l.y) + RING + 12, found: false }));
  target = rings.find((r) => r.name === 'State House'); // gold, in the middle of the first screen
  seconds = 0;
  afloat = false;
  cam.fresh = true;
  $('found').textContent = 0;
  $('note').classList.remove('on');
}

// ---------- keys, mouse, menu ----------
const FLY = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'ShiftLeft', 'ShiftRight'];
const PRESS = {
  Escape: () => (document.body.classList.contains('settings') ? showSettings(false) : setPlaying(!playing)),
  KeyM: () => $('sound').click(),
  KeyC: () => {
    inside = !inside;
    cam.fresh = true;
  },
  KeyR: restart,
};
addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (playing && FLY.includes(e.code)) {
    keys.add(e.code);
    e.preventDefault();
  }
  if (!e.repeat && (playing || e.code === 'Escape')) PRESS[e.code]?.();
});
addEventListener('keyup', (e) => keys.delete(e.code));
addEventListener('blur', () => keys.clear());

/** Not 'lostpointercapture': an iPad skips it when two fingers are down. */
const onLift = (el, job) => ['pointerup', 'pointercancel'].forEach((type) => el.addEventListener(type, job));

const view = $('view');
view.addEventListener('pointerdown', (e) => {
  looking = { id: e.pointerId, x: e.clientX, y: e.clientY };
  view.setPointerCapture(e.pointerId);
});
onLift(view, (e) => {
  if (looking?.id === e.pointerId) looking = null;
});
view.addEventListener('pointermove', (e) => {
  if (looking?.id !== e.pointerId) return;
  orbit.yaw -= (e.clientX - looking.x) * 0.005;
  orbit.pitch = Math.max(-1, Math.min(0.6, orbit.pitch - (e.clientY - looking.y) * 0.004));
  looking = { id: e.pointerId, x: e.clientX, y: e.clientY };
});

const base = $('stick');
function push(x, y) {
  const far = Math.max(1, Math.hypot(x, y));
  stick.x = x / far;
  stick.y = y / far;
  base.firstElementChild.style.transform = `translate(${stick.x * 75}%,${stick.y * -75}%)`;
}
function follow(e) {
  const { left, top, width } = base.getBoundingClientRect();
  push(((e.clientX - left) / width) * 2 - 1, 1 - ((e.clientY - top) / width) * 2);
}
base.addEventListener('pointerdown', (e) => {
  base.setPointerCapture(e.pointerId);
  follow(e);
});
base.addEventListener('pointermove', (e) => base.hasPointerCapture(e.pointerId) && follow(e));
onLift(base, () => push(0, 0));
for (const b of document.querySelectorAll('[data-hold]')) {
  b.addEventListener('pointerdown', (e) => {
    b.setPointerCapture(e.pointerId);
    keys.add(b.dataset.hold);
  });
  onLift(b, () => keys.delete(b.dataset.hold));
}
// not 'click': a phone sends no click while another finger is on the stick
for (const b of document.querySelectorAll('[data-tap]')) b.addEventListener('pointerup', () => PRESS[b.dataset.tap]());
document.addEventListener('visibilitychange', () => document.hidden && playing && setPlaying(false));

const music = $('music');
let audio, sound; // made on the first Fly: browsers only allow sound after a press
function playSound() {
  if (playing && $('sound').checked) {
    audio.resume();
    music.play();
  } else {
    audio.suspend();
    music.pause();
  }
}
function setPlaying(on) {
  if (!audio) {
    audio = new AudioContext();
    sound = newSound(audio);
    // a gain node, because iPads ignore music.volume
    audio
      .createMediaElementSource(music)
      .connect(new GainNode(audio, { gain: 0.55 }))
      .connect(audio.destination);
  }
  if (on && !started) {
    started = true;
    if (menu && !stillMenu) {
      glide = 0;
      menu.off = [menu.eye[0] - plane.x, menu.eye[1] - plane.y, menu.eye[2] - plane.z]; // from the plane, so it stays in view as it flies
    }
  }
  playing = on;
  keys.clear();
  document.body.classList.toggle('menu', !on);
  // blur whatever has focus: Space, the fly-fast key, would also tick a focused box
  if (on) {
    document.activeElement.blur();
    document.body.classList.remove('settings');
  } else {
    document.body.classList.add('paused');
    $('goText').textContent = 'Keep flying';
    if (!coarse) $('go').focus();
  }
  playSound();
}

function showSettings(on) {
  document.body.classList.toggle('settings', on);
  document.querySelector('h1').style.animation = 'none'; // or the title rises again each time the settings close
  if (!coarse) $(on ? 'rate' : 'settings').focus();
}

function note(title, small, text, time) {
  $('noteTitle').textContent = title;
  $('noteSmall').textContent = small;
  $('noteText').textContent = text;
  $('note').classList.add('on');
  noteTimer = time;
}

// ---------- one step of the game ----------
function play(dt) {
  const on = (...codes) => codes.some((k) => keys.has(k));
  // for the first two seconds the plane turns to the first ring by itself, unless the player steers
  const lead = seconds < 2 ? turnTo(plane, target.x, target.y) : 0;
  const input = {
    turn: on('KeyA', 'ArrowLeft') - on('KeyD', 'ArrowRight') || -stick.x * Math.abs(stick.x) || lead, // squared: gentle near the middle
    climb: on('KeyW', 'ArrowUp') - on('KeyS', 'ArrowDown') || stick.y * Math.abs(stick.y),
    boost: on('Space'),
    slow: on('ShiftLeft', 'ShiftRight'),
  };
  if (fly(plane, input, dt, city.heightAt)) {
    cam.fresh = true;
    sound.crash();
    $('flash').animate({ opacity: [0.9, 0] }, 600);
    note('Too close!', 'Back a few seconds', 'Turn or climb before the building.', 3);
  }
  const top = city.heightAt(plane.x, plane.y),
    onWater = top < 1 && city.isWater(plane.x, plane.y); // a bridge or pier is not water
  const touch = onWater ? Math.max(0, 1 - (plane.z - top - CLEARANCE) / 9) : 0;
  moveWake(wake, plane, touch, dt);
  sound.update(plane, touch);
  if (touch > 0.85 && !afloat) {
    afloat = true;
    sound.splash();
    wake.owed += 60; // a burst of spray
  }
  if (touch < 0.4) afloat = false; // well clear, so bobbing does not splash again

  const built = city.isBuilt(plane.x + Math.cos(plane.yaw) * 500, plane.y + Math.sin(plane.yaw) * 500); // the edge is in view well before the plane gets there
  if (!built && wasBuilt)
    note('Edge of the map', 'Not built yet', 'Only the middle of Boston is modelled in detail so far. Turn around to get back to it.', Infinity);
  if (built && !wasBuilt) noteTimer = 0;
  wasBuilt = built;

  noteTimer -= dt;
  if (noteTimer < 0) $('note').classList.remove('on');

  const left = rings.filter((r) => !r.found);
  if (left.length) seconds += dt;
  const hit = left.find((r) => Math.hypot(r.x - plane.x, r.y - plane.y, r.z - plane.z) < CATCH);
  if (!hit) return;
  hit.found = true;
  sound.chime();
  $('found').textContent = rings.length - left.length + 1;
  note(hit.name, hit.year, hit.fact, 9);
  if (left.length === 1) finish();
}

function finish() {
  const best = Number(localStorage.getItem('flyover-best')) || Infinity;
  localStorage.setItem('flyover-best', Math.min(best, seconds));
  note(
    `All ten in ${mmss(seconds)}`,
    seconds < best ? 'Your best time' : `Your best is ${mmss(best)}`,
    `The city is yours now. ${coarse ? 'Tap Start over' : 'Press R'} to race again.`,
    30,
  );
}

function chase(dt) {
  if (!looking) {
    orbit.yaw *= Math.exp(-2.5 * dt);
    orbit.pitch *= Math.exp(-2.5 * dt);
  }
  const ease = (k, goal, rate) => {
    cam[k] = cam.fresh ? goal : goal + (cam[k] - goal) * Math.exp(-rate * dt);
  };
  ease('yaw', plane.yaw, 4);
  ease('pitch', plane.pitch, 4);
  ease('roll', plane.roll, 5);
  ease('fov', 0.95 + 0.28 * Math.max(0, (plane.speed - SPEED.cruise) / (SPEED.boost - SPEED.cruise)), 3);
  cam.fresh = false;

  const a = cam.yaw + orbit.yaw,
    b = orbit.pitch + (inside ? cam.pitch : cam.pitch * 0.7 - 0.13);
  const dir = [Math.cos(a) * Math.cos(b), Math.sin(a) * Math.cos(b), Math.sin(b)];
  if (inside)
    return {
      eye: [plane.x + Math.cos(plane.yaw) * 4, plane.y + Math.sin(plane.yaw) * 4, plane.z + 1.2],
      dir,
      roll: -cam.roll * 0.8,
      fov: cam.fov + 0.1,
    };
  const x = plane.x - dir[0] * 26,
    y = plane.y - dir[1] * 26;
  return { eye: [x, y, Math.max(plane.z - dir[2] * 26 + 3.5, city.heightAt(x, y) + 2.5)], dir, roll: -cam.roll * 0.25, fov: cam.fov };
}

/** The chase view, or on the way to it from the first screen. */
function camera(dt) {
  const to = chase(dt);
  glide = Math.min(1, glide + dt / 1.8);
  if (glide === 1) return to;
  const k = glide * glide * (3 - 2 * glide),
    mix = (a, b) => a + (b - a) * k,
    at = [plane.x, plane.y, plane.z];
  return {
    eye: to.eye.map((v, i) => at[i] + mix(menu.off[i], v - at[i])),
    dir: to.dir.map((v, i) => mix(menu.dir[i], v)),
    roll: mix(menu.roll, to.roll),
    fov: mix(menu.fov, to.fov),
  };
}

// ---------- numbers and markers on screen ----------
const dots = LANDMARKS.map(() => $('dots').appendChild(document.createElement('i')));
const [arrow, label] = $('marker').children;

function hud(VP, target) {
  $('clock').textContent = mmss(seconds);
  $('alt').textContent = Math.round(plane.z);
  $('speed').textContent = Math.round(plane.speed * 3.6);

  const { clientWidth: w, clientHeight: h } = view;
  const place = (el, x, y) => {
    el.style.transform = `translate(${((x + 1) / 2) * w}px,${((1 - y) / 2) * h}px)`;
  };
  const spot = (r) => {
    // -1..1 across the screen
    const [x, y, depth] = [0, 1, 3].map((i) => VP[i] * r.x + VP[4 + i] * r.y + VP[8 + i] * r.z + VP[12 + i]);
    return { x: x / Math.abs(depth), y: y / Math.abs(depth), behind: depth <= 0 };
  };
  rings.forEach((r, i) => {
    const { x, y, behind } = spot(r);
    dots[i].hidden = r.found || r === target || behind;
    place(dots[i], x, y);
  });

  $('marker').hidden = !target;
  if (!target) return;
  let { x, y, behind } = spot(target);
  if (behind) y = 0; // points to the side: turn round, not dive
  const low = h - $('gauges').offsetTop + 40, // the name stays above the numbers
    edge = Math.max(Math.abs(x) / (1 - 260 / w), Math.abs(y) / (1 - (2 * low) / h)),
    off = behind || edge > 1; // leaves room for the name
  if (off) {
    x /= edge;
    y /= edge;
  }
  place($('marker'), x, y);
  arrow.style.transform = `rotate(${off ? Math.atan2(x * w, y * h) - Math.PI / 4 : (3 * Math.PI) / 4}rad)`; // points off screen, or down at the ring
  const d = distance(target);
  label.textContent = `${target.name}, ${d > 950 ? `${(d / 1000).toFixed(1)} km` : `${Math.round(d / 10) * 10} m`}`;
}

// ---------- loop ----------
const distance = (r) => Math.hypot(r.x - plane.x, r.y - plane.y, r.z - plane.z);
let recent = [],
  before = null, // the last step down: { mean, scale } as they were
  stopped = false,
  last = performance.now();
/** If frames are being missed, draw fewer pixels. If a step does not help (some browsers cap at 30 a second), undo it and stop. */
function keepSmooth(ms) {
  recent.push(ms);
  if (recent.length < 75) return;
  const mean = // without the 5 slowest, so single hiccups do not count
    recent
      .sort((a, b) => a - b)
      .slice(0, 70)
      .reduce((sum, v) => sum + v) / 70;
  recent = [];
  if (stopped) return;
  if (mean <= 18.5) before = null;
  else if (before && mean > before.mean * 0.9) {
    scale = before.scale;
    stopped = true;
  } else {
    before = scale > 0.5 ? { mean, scale } : null;
    scale = Math.max(0.5, scale * Math.max(0.7, Math.sqrt(15 / mean)));
  }
}
$('sound').addEventListener('change', playSound);
const uncapped = $('uncapped');
uncapped.addEventListener('change', () => {
  recent = []; // gaps and the last step from the other setting do not compare
  before = null;
});
let drawn = 0,
  since = last;
function frame(now) {
  requestAnimationFrame(frame);
  const ms = now - last;
  if (ms < 10 && !uncapped.checked) return; // 120 Hz screens: every second refresh, because a steady 60 looks smoother than an uneven 90
  const dt = playing || !started ? Math.min(ms / 1000, 0.1) : 0; // paused: nothing moves
  last = now;
  drawn++;
  if (now - since >= 500) {
    $('fps').textContent = $('rate').checked ? `${Math.round((drawn * 1000) / (now - since))} fps` : '';
    drawn = 0;
    since = now;
  }
  time += dt;
  keepSmooth(ms);
  if (!started) {
    menu = stillMenu ? menuPose(0) : menuPose(time, time / 2.6);
    plane = menu.plane;
  } else if (playing) play(dt);
  const left = rings.filter((r) => !r.found).sort((a, b) => distance(a) - distance(b));
  // stays on one ring until another is much closer, so the arrow does not flip between two
  if (started && (!target || target.found || distance(left[0]) < distance(target) / 3)) target = left[0];
  const VP = city.draw({
    ...(started ? camera(dt) : menu),
    time,
    scale,
    plane,
    inside: started && inside,
    wake,
    rings: left.map((r) => ({ ...r, near: r === target })),
  });
  document.body.classList.add('ready'); // fades the picture in
  if (started) hud(VP, target);
}

restart();
$('go').addEventListener('click', () => setPlaying(true));
$('go').disabled = false;
$('goText').textContent = 'Fly';
if (!coarse) $('go').focus();
requestAnimationFrame(frame);
