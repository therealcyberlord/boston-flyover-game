// The game: keys, camera, rings and the numbers on screen.
import { loadCity } from './render.js';
import { fly, newPlane, CLEARANCE, SPEED } from './flight.js';
import { newWake, moveWake } from './wake.js';
import { newSound } from './sound.js';
import { LANDMARKS, START } from './landmarks.js';

const $ = (id) => document.getElementById(id);
const RING = 30,
  CATCH = 42; // metres: ring size, and how close counts as through it
const stillMenu = matchMedia('(prefers-reduced-motion: reduce)').matches;
const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

const city = await loadCity(
  $('view'),
  (part) => {
    $('bar').style.width = `${part * 100}%`;
  },
  matchMedia('(pointer: coarse)').matches,
).catch((e) => {
  $('goText').textContent = 'Could not start';
  $('lead').textContent = e.message;
  throw e;
});

let plane,
  wake,
  rings,
  wasBuilt = true,
  seconds,
  playing = false,
  inside = false,
  soundOn = true,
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
function restart() {
  plane = newPlane(START.x, START.y, START.z, START.yaw);
  wake = newWake();
  rings = LANDMARKS.map((l) => ({ ...l, z: roofNear(l.x, l.y) + RING + 12, found: false }));
  seconds = 0;
  afloat = false;
  cam.fresh = true;
  $('found').textContent = 0;
  $('note').classList.remove('on');
}

// ---------- keys, mouse, menu ----------
const FLY = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'ShiftLeft', 'ShiftRight'];
const PRESS = {
  Escape: () => setPlaying(!playing),
  KeyM: () => {
    soundOn = !soundOn;
    playSound();
  },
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
  if (playing && soundOn) {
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
  playing = on;
  cam.fresh = true;
  keys.clear();
  document.body.classList.toggle('menu', !on);
  $('goText').textContent = 'Keep flying';
  if (on) $('go').blur();
  else $('go').focus();
  playSound();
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
  const input = {
    turn: on('KeyA', 'ArrowLeft') - on('KeyD', 'ArrowRight') || -stick.x * Math.abs(stick.x), // squared: gentle near the middle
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
    'The city is yours now. Start over to race again.',
    30,
  );
}

function camera(dt, time) {
  if (!playing) {
    // behind the menu: circle the State House, looking a little left of it so the city sits beside the text
    const a = 4.2 + (stillMenu ? 0 : time * 0.03),
      aim = a + Math.PI + 0.42;
    return { eye: [147 + Math.cos(a) * 900, 148 + Math.sin(a) * 900, 330], dir: [Math.cos(aim), Math.sin(aim), -0.27], roll: 0, fov: 0.95 };
  }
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
  const edge = Math.max(Math.abs(x) / (1 - 260 / w), Math.abs(y) / (1 - 120 / h)),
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
const distance = (r) => Math.hypot(r.x - plane.x, r.y - plane.y);
let recent = [],
  before = Infinity,
  last = performance.now();
/** If the computer cannot keep up, draw half the pixels. If that does not help (Low Power Mode caps browsers at 30 a second), undo it. */
function keepSmooth(ms) {
  recent.push(ms);
  if (recent.length < 75) return;
  const typical = recent.sort((a, b) => a - b)[37];
  recent = [];
  if (typical <= 21 || before === 0) return;
  if (typical > before * 0.9) {
    scale /= 0.7;
    before = 0; // stop trying
  } else if (scale > 0.5) {
    before = typical;
    scale *= 0.7;
  }
}
function frame(now) {
  requestAnimationFrame(frame);
  const ms = now - last,
    dt = Math.min(ms / 1000, 0.1),
    time = now / 1000;
  last = now;
  keepSmooth(ms);
  if (!playing) return city.draw({ ...camera(dt, time), time, scale, plane: null, rings: [] });
  play(dt);
  const left = rings.filter((r) => !r.found).sort((a, b) => distance(a) - distance(b));
  const VP = city.draw({ ...camera(dt, time), time, scale, plane, inside, wake, rings: left.map((r, i) => ({ ...r, near: i === 0 })) });
  hud(VP, left[0]);
}

restart();
$('go').addEventListener('click', () => setPlaying(true));
$('go').disabled = false;
$('goText').textContent = 'Fly';
$('go').focus();
requestAnimationFrame(frame);
