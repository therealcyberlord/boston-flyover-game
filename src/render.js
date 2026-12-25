// Loads the exported city and draws it with plain WebGL2.
import * as S from './shaders.js';
import { mul, perspective, ortho, look, pose, frustum, sees, norm, dot, cross } from './math.js';
import { seaplane, propeller, ring, car, carShapes, person, sailboat, shell, harborBoats, wake, railcar } from './models.js';
import { boats } from './boats.js';
import { trains } from './trains.js';
import { lamps } from './lamps.js';
import { newPeople, PARK } from './people.js';
import { newTraffic, dress, bridges } from './traffic.js';
import { foamStrip, sprayPoints } from './wake.js';

const lin = (h) =>
  [1, 3, 5].map((i) => {
    const c = parseInt(h.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
const AZ = (140 * Math.PI) / 180,
  EL = (38 * Math.PI) / 180; // same sun as the film
const SUN = [Math.sin(AZ) * Math.cos(EL), Math.cos(AZ) * Math.cos(EL), Math.sin(EL)];
// per wall type: three wall colours, window pitch m, floor height m, window width and height (0..1), roughness, metal
const WALLS = {
  glass: ['#24394a #2c4146 #353f4d', 1.5, 4.0, 0.05, 0.24, 0.045, 0.25],
  office: ['#8f8c85 #77756f #a39b8e', 1.8, 3.8, 0.64, 0.52, 0.7, 0],
  brick: ['#8a4a3a #76402f #9b5b45', 2.3, 3.3, 0.46, 0.56, 0.85, 0],
  brownstone: ['#6b4a3e #5b4035 #7c5747', 2.2, 3.6, 0.44, 0.6, 0.85, 0],
  limestone: ['#bdb29c #a89d88 #c9c0ae', 2.6, 3.8, 0.5, 0.56, 0.75, 0],
  mirror: ['#2f4c66 #2f4c66 #2f4c66', 1.37, 3.35, 0.025, 0, 0.012, 0.65],
  pru: ['#8e939a #8e939a #8e939a', 1.55, 3.7, 0.56, 0.64, 0.4, 0.3],
  granite: ['#aaa8a1 #9a988f #b7b4aa', 2.8, 4.2, 0.42, 0.56, 0.75, 0],
  gold: ['#e0b04e #e0b04e #e0b04e', 1, 1, 0, 0, 0.24, 1],
  concrete: ['#d6d4ce #cfcdc6 #dcdad4', 3, 3.5, 0, 0, 0.8, 0],
  wood: ['#d8d2c2 #a3b1b5 #c9b98c', 2.4, 2.9, 0.4, 0.5, 0.7, 0],
};
const PHOTO = 0,
  SKY = 1,
  NOISE = 2,
  WET = 3,
  NEAR = 4,
  FAR = 5,
  STREETS = 6,
  STREETS_FAR = 7,
  ASPHALT = 8,
  LEAVES = 9,
  LAMPS = 10,
  PICTURE = 11; // texture slots
const NEAR_HALF = 700,
  FAR_HALF = 5400;
const CITY = { x0: -3810, y0: -3810, w: 9144, h: 7620 };
const STREET_HALF = 240, // metres: half the side of the sharp street map that follows the plane
  STREET_AHEAD = 140;
const WET_W = 1536,
  WET_H = 1280;
const TREE_NEAR = 180,
  TREE_MID = 600, // metres: a ragged edge of sprigs, then fewer and larger ones, then only the round body
  TREE_FAR = 2200; // from here on half of the trees is enough
const TRIM_FAR = 1000; // a cornice is thinner than a pixel by then
const WATER = 0.45, // height of the river
  BOATS_FAR = 1600,
  DOCKED_FAR = 700,
  TRAINS_FAR = 2500;
const PEOPLE_FAR = 420; // the person shader has shrunk them away by then
const CAR_NEAR = [240, 110]; // cars closer than this have every detail; the second is for phones
const CAR_FAR = 650, // the car shader has sunk them flat by then
  LIGHTS_FAR = 1800; // but at night the lights of moving cars show from much farther

/**
 * Each tile has a small ground photo, and a sharp one that is only loaded while the plane is near.
 * light: smaller shadow maps, so a tablet or phone does not run out of graphics memory.
 */
export async function loadCity(canvas, onProgress, light) {
  const MAP = light ? 2048 : 4096;
  const gl = canvas.getContext('webgl2', { antialias: true, alpha: false, powerPreference: 'high-performance' });
  if (!gl) throw new Error('This browser cannot draw the city. Please try a current Chrome, Edge, Firefox or Safari.');
  const provoking = gl.getExtension('WEBGL_provoking_vertex'); // many phones have none: chunk() turns the triangles instead
  provoking?.provokingVertexWEBGL(provoking.FIRST_VERTEX_CONVENTION_WEBGL); // face values sit on the first corner
  const aniso = gl.getExtension('EXT_texture_filter_anisotropic');

  // ---------- small helpers ----------
  const program = ({ vs, fs }) => {
    const p = gl.createProgram();
    for (const [type, src] of [
      [gl.VERTEX_SHADER, vs],
      [gl.FRAGMENT_SHADER, fs],
    ]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      gl.attachShader(p, s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    }
    gl.linkProgram(p);
    const u = {};
    for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) {
      const n = gl.getActiveUniform(p, i).name;
      u[n.replace('[0]', '')] = gl.getUniformLocation(p, n);
    }
    return { p, u };
  };
  const buffer = (data, target = gl.ARRAY_BUFFER, usage = gl.STATIC_DRAW) => {
    const b = gl.createBuffer();
    gl.bindBuffer(target, b);
    gl.bufferData(target, data, usage);
    return b;
  };
  /** attrs: [slot, size, type, normalized, stride, offset, buffer, everyInstance?] */
  const vao = (attrs, index) => {
    const a = gl.createVertexArray();
    gl.bindVertexArray(a);
    for (const [slot, size, type, normal, stride, offset, buf, inst] of attrs) {
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.enableVertexAttribArray(slot);
      if (normal === 'int') gl.vertexAttribIPointer(slot, size, type, stride, offset);
      else gl.vertexAttribPointer(slot, size, type, normal, stride, offset);
      if (inst) gl.vertexAttribDivisor(slot, 1);
    }
    if (index) buffer(index, gl.ELEMENT_ARRAY_BUFFER);
    gl.bindVertexArray(null);
    return a;
  };
  const blank = (slot, wrapX = gl.CLAMP_TO_EDGE, wrapY = gl.CLAMP_TO_EDGE) => {
    const t = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + slot);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrapX);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrapY);
    if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, 8);
    return t;
  };
  const texture = (slot, internal, format, source, wrapX, wrapY) => {
    const t = blank(slot, wrapX, wrapY);
    gl.texImage2D(gl.TEXTURE_2D, 0, internal, format, gl.UNSIGNED_BYTE, source);
    gl.generateMipmap(gl.TEXTURE_2D);
    return t;
  };

  // ---------- download ----------
  const get = async (path) => {
    const r = await fetch('data/' + path);
    if (!r.ok) throw new Error(`Could not load data/${path} (${r.status})`);
    return r;
  };
  const M = await (await get('manifest.json')).json();
  const names = Object.keys(M.tiles),
    trimFiles = [...new Set(M.trim.map((c) => c.file))];
  let done = 0;
  const total = names.length * 2 + 8 + trimFiles.length;
  const bin = async (p) => {
    const b = await (await get(p)).arrayBuffer();
    onProgress(++done / total);
    return b;
  };
  const image = async (path) =>
    // rows bottom-up, so v grows to the north
    createImageBitmap(await (await get(path)).blob(), {
      imageOrientation: 'flipY',
      colorSpaceConversion: 'none',
      premultiplyAlpha: 'none',
    });
  const pic = async (p) => {
    const b = await image('photos/' + p);
    onProgress(++done / total);
    return b;
  };

  const chunks = [],
    tiles = {},
    tilePhotos = {};
  /** wide: a piece of buildings, 16 bytes a corner; else a piece of ground, 8 bytes. */
  const chunk = (raw, c, wide, tile) => {
    const stride = wide ? M.stride : 8,
      vb = buffer(new Uint8Array(raw, c.v, c.nv * stride)),
      attrs = [
        [0, 3, gl.UNSIGNED_SHORT, true, stride, 0, vb],
        [1, 2, gl.BYTE, true, stride, 6, vb],
      ];
    let index = new Uint16Array(raw, c.i, c.ni);
    if (wide && !provoking) index = index.map((_, i, a) => a[i - (i % 3) + ((i + 1) % 3)]); // first corner last, where WebGL looks by default
    if (wide) attrs.push([2, 4, gl.UNSIGNED_BYTE, 'int', stride, 8, vb], [3, 2, gl.UNSIGNED_SHORT, 'int', stride, 12, vb]);
    return {
      wide,
      tile,
      n: c.ni,
      lo: c.lo,
      span: c.span,
      mid: c.lo.map((v, i) => v + c.span[i] / 2),
      radius: Math.hypot(...c.span) / 2,
      vao: vao(attrs, index),
    };
  };
  const trim = []; // cornices, chimneys, roof boxes: drawn near the plane only, and not in the height map, so nobody crashes into them
  const addTile = (name, raw) => {
    const t = M.tiles[name],
      [x0, y0, size] = t.box;
    tiles[name] = { name, box: [x0, y0, 1 / size] };
    for (const kind of ['chunks', 'terrain'])
      for (const c of t[kind]) chunks.push(chunk(raw, c, kind === 'chunks', tiles[name]));
  };
  const inTurn = async (list, lanes, job) => {
    const q = [...list];
    await Promise.all(
      Array.from({ length: lanes }, async () => {
        while (q.length) await job(q.shift());
      }),
    );
  };
  let flat, wetPixels, treeData, treeModels, sprawlData, carData, streetData, trafficData, moored;
  await Promise.all([
    inTurn(names, 4, async (n) => addTile(n, await bin(`tiles/${n}.bin`))),
    inTurn(names, 3, async (n) => {
      const b = await pic(n + '.jpg');
      tilePhotos[n] = texture(PHOTO, gl.SRGB8_ALPHA8, gl.RGBA, b, gl.MIRRORED_REPEAT, gl.MIRRORED_REPEAT);
      b.close();
    }),
    bin('flat.bin').then((b) => (flat = b)),
    bin('trees.bin').then((b) => (treeData = new Float32Array(b))),
    bin('treemodels.bin').then((b) => (treeModels = new Float32Array(b))),
    bin('sprawl.bin').then((b) => (sprawlData = b)),
    bin('cars.bin').then((b) => dress((carData = b))),
    bin('streets.bin').then((b) => (streetData = b)),
    bin('traffic.bin').then((b) => (trafficData = b)),
    bin('boats.json').then((b) => (moored = JSON.parse(new TextDecoder().decode(b)))),
    ...trimFiles.map((f) => bin(f).then((b) => trim.push(...M.trim.filter((c) => c.file === f).map((c) => chunk(b, c, true))))),
    pic('sky.jpg').then((b) => {
      texture(SKY, gl.SRGB8_ALPHA8, gl.RGBA, b, gl.REPEAT);
      b.close();
    }),
    pic('water.png').then((b) => {
      texture(WET, gl.R8, gl.RED, b);
      const small = new OffscreenCanvas(WET_W, WET_H).getContext('2d'); // a copy the game can read, 6 m a pixel
      small.drawImage(b, 0, 0, WET_W, WET_H);
      wetPixels = small.getImageData(0, 0, WET_W, WET_H).data;
      b.close();
    }),
  ]);
  {
    // random numbers, smoothed by the texture unit: cheap noise for bricks, leaves and waves
    const d = new ImageData(256, 256);
    let s = 1234567;
    for (let i = 0; i < d.data.length; i++) {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      d.data[i] = s >>> 24;
    }
    texture(NOISE, gl.RGBA8, gl.RGBA, d, gl.REPEAT, gl.REPEAT);
  }
  for (const slot of [SKY, NOISE, WET]) {
    // water reads these blurred: without this the small copies show their square pixels
    gl.activeTexture(gl.TEXTURE0 + slot);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  }
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647; // the same trees on every visit
  {
    // one sprig of leaves: red is how bright a leaf is, green how it is tilted, blue is where there is a leaf at all
    const g = new OffscreenCanvas(512, 512).getContext('2d');
    g.fillStyle = 'rgb(128,128,0)';
    g.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 300; i++) {
      const a = rnd() * 6.2832,
        far = 222 * Math.sqrt(rnd()),
        turn = a + (rnd() - 0.5) * 2.6, // most point outwards
        size = 14 + rnd() * 16;
      g.setTransform(Math.cos(turn), Math.sin(turn), -Math.sin(turn), Math.cos(turn), 256 + Math.cos(a) * far, 256 + Math.sin(a) * far);
      g.fillStyle = `rgb(${45 + 165 * rnd()},${20 + 215 * rnd()},255)`;
      g.beginPath();
      g.moveTo(-size, 0);
      g.quadraticCurveTo(0, -size * 0.8, size, 0);
      g.quadraticCurveTo(0, size * 0.8, -size, 0);
      g.fill();
    }
    texture(LEAVES, gl.RGBA8, gl.RGBA, g.canvas);
  }

  // ---------- flat layers, filler city, trees, plane ----------
  const F32 = gl.FLOAT,
    flatVao = vao([[0, 2, F32, false, 8, 0, buffer(flat)]]);
  const seaVao = vao([[0, 2, F32, false, 8, 0, buffer(new Float32Array([-1, -1, 1, -1, 1, 1, -1, -1, 1, 1, -1, 1].map((v) => v * 40000)))]]);
  const cube = []; // 5 sides, no floor
  for (const [n, a, b] of [
    [[1, 0, 0], 1, 2],
    [[-1, 0, 0], 1, 2],
    [[0, 1, 0], 0, 2],
    [[0, -1, 0], 0, 2],
    [[0, 0, 1], 0, 1],
  ])
    for (const [s, t] of [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 0],
      [1, 1],
      [0, 1],
    ]) {
      const p = n.map((v) => v / 2);
      p[2] = n[2];
      p[a] = s - 0.5;
      p[b] = b === 2 ? t : t - 0.5;
      cube.push(...p, ...n);
    }
  const cubeB = buffer(new Float32Array(cube)),
    sprawlB = buffer(sprawlData);
  const sprawlVao = vao([
    [0, 3, F32, false, 24, 0, cubeB],
    [1, 3, F32, false, 24, 12, cubeB],
    [2, 3, F32, false, 28, 0, sprawlB, 1],
    [3, 4, F32, false, 28, 12, sprawlB, 1],
  ]);

  // parked cars come sorted by 190.5 m map cell (1270 position steps): one group and one vertex array per cell
  const carGroups = [],
    carMesh = buffer(car());
  {
    const q = new Uint16Array(carData),
      cell = (i) => `${(q[i * 6] / 1270) | 0} ${(q[i * 6 + 1] / 1270) | 0}`,
      list = buffer(carData);
    for (let start = 0, i = 1; i <= q.length / 6; i++) {
      if (i < q.length / 6 && cell(i) === cell(start)) continue;
      const lo = [1e9, 1e9, 1e9],
        hi = [-1e9, -1e9, -1e9];
      for (let j = start; j < i; j++)
        [q[j * 6] * 0.15 - 3810, q[j * 6 + 1] * 0.15 - 3810, q[j * 6 + 2] * 0.01 - 10].forEach((v, k) => {
          lo[k] = Math.min(lo[k], v);
          hi[k] = Math.max(hi[k], v);
        });
      const at = start * 12;
      carGroups.push({
        start,
        n: i - start,
        mid: lo.map((v, k) => (v + hi[k]) / 2),
        radius: Math.hypot(...lo.map((v, k) => hi[k] - v)) / 2 + 3,
        vao: vao([
          [0, 3, F32, false, 28, 0, carMesh],
          [1, 3, F32, false, 28, 12, carMesh],
          [2, 1, F32, false, 28, 24, carMesh],
          [3, 3, gl.UNSIGNED_SHORT, false, 12, at, list, 1],
          [4, 4, gl.UNSIGNED_BYTE, false, 12, at + 6, list, 1],
          [5, 1, gl.UNSIGNED_BYTE, false, 12, at + 10, list, 1],
        ]),
      });
      start = i;
    }
  }

  const T = M.trees,
    model = (i) => treeModels.subarray(T.models[i][0] * 7, (T.models[i][0] + T.models[i][1]) * 7);
  const CLUMP = 60 * 7, // one leaf clump: 20 triangles
    SPRIGS = 5;
  const parts = (m) => {
    const bark = [],
      leaf = [];
    for (let i = 0; i < m.length; i += 7) (m[i + 6] === 1 ? bark : leaf).push(...m.subarray(i, i + 7));
    return { bark, leaf };
  };
  const centre = (v) => {
    const c = [0, 0, 0];
    for (let i = 0; i < v.length; i += 7) for (let k = 0; k < 3; k++) c[k] += (v[i + k] * 7) / v.length;
    return c;
  };
  /** A round body with leaves painted on: most of the crown, because see-through sprigs in many layers are slow to draw. Also the whole tree in the far shadow map. */
  const blob = (m, size, shade) => {
    const { leaf } = parts(m),
      c = leaf.slice(0, CLUMP),
      o = centre(c),
      at = centre(leaf),
      out = [];
    for (let j = 0; j < c.length; j += 7) {
      const d = norm([0, 1, 2].map((k) => c[j + k] - o[k]));
      out.push(at[0] + d[0] * 4.6 * size, at[1] + d[1] * 4.6 * size, at[2] + d[2] * 3.9 * size, ...d.map((v) => v * shade), c[6], -1, -1);
    }
    return out;
  };
  /** Branches from the top of the trunk to every 5th clump: three-sided, thin at the end. */
  const branches = ({ bark, leaf }) => {
    const out = [],
      top = Math.max(...bark.filter((_, i) => i % 7 === 2)) * 0.8;
    for (let i = 0; i < leaf.length; i += CLUMP * 5) {
      const end = centre(leaf.slice(i, i + CLUMP)),
        corner = (k, tip) => {
          const d = [Math.cos(k * 2.0944), Math.sin(k * 2.0944), 0];
          return [...d.map((v, j) => (tip ? end[j] : [0, 0, top][j]) + v * (tip ? 0.04 : 0.15)), ...d, 1, -1, -1];
        };
      for (let k = 0; k < 3; k++) for (const [e, tip] of [[k, 0], [k + 1, 0], [k + 1, 1], [k, 0], [k + 1, 1], [k, 1]]) out.push(...corner(e, tip));
    }
    return out;
  };
  /**
   * The same tree with flat sprigs of leaves in place of each solid clump. A corner is 9 numbers: place, normal, kind, spot in the leaf picture.
   * Normals point away from the crown, so the light sees one round tree and not the flat cards; a short normal means deep in the shade.
   */
  const leafy = (m, every, grow) => {
    const { bark, leaf } = parts(m),
      at = centre(leaf),
      willow = leaf[6] === 2,
      out = blob(m, 0.78, 0.62);
    for (let i = 0; i < bark.length; i += 7) out.push(...bark.slice(i, i + 7), -1, -1);
    if (every < 10) out.push(...branches({ bark, leaf }));
    seed = 7;
    for (let i = 0, n = 0; i < leaf.length; i += CLUMP) {
      const o = centre(leaf.slice(i, i + CLUMP)),
        size = Math.hypot(...[0, 1, 2].map((k) => leaf[i + k] - o[k]));
      for (let j = 0; j < SPRIGS; j++) {
        const any = () => norm([rnd() - 0.5, rnd() - 0.5, rnd() - 0.5]),
          d = any(),
          tilt = any(),
          turn = willow ? [0, 0, 1] : any();
        if (dot(d, norm(o.map((v, k) => v - at[k]))) < -0.4 || n++ % every) continue; // a sprig that faces inwards is never seen
        const face = norm(d.map((v, k) => v + tilt[k] * 0.7)),
          side = norm(cross(face, turn)),
          up = cross(side, face),
          half = size * 0.95 * grow;
        const corner = (a, b) => {
          const q = o.map((v, k) => v + d[k] * size * 0.7 + (side[k] * a + up[k] * b * (willow ? 1.4 : 1)) * half),
            away = [(q[0] - at[0]) / 4.8, (q[1] - at[1]) / 4.8, (q[2] - at[2]) / 4.2],
            shade = Math.min(1, Math.max(0.3, Math.hypot(...away) * 1.15 - 0.1 + away[2] * 0.25));
          out.push(...q, ...norm(away.map((v, k) => v + d[k] * 0.8)).map((v) => v * shade), leaf[6], a / 2 + 0.5, b / 2 + 0.5);
        };
        for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]]) corner(a, b);
      }
    }
    return new Float32Array(out);
  };
  const treeKind = (verts, data = null, count = 0) => {
    const mb = buffer(verts),
      ib = data ? buffer(data) : gl.createBuffer();
    return {
      verts: verts.length / 9,
      ib,
      n: count,
      list: data ? null : new Float32Array(T.count * 6),
      vao: vao([
        [0, 3, F32, false, 36, 0, mb],
        [1, 4, F32, false, 36, 12, mb],
        [4, 2, F32, false, 36, 28, mb],
        [2, 4, F32, false, 24, 0, ib, 1],
        [3, 2, F32, false, 24, 16, ib, 1],
      ]),
    };
  };
  const nearTrees = [0, 1, 2, 3].map((i) => treeKind(leafy(model(i), 4, 1.5))),
    midTrees = [0, 1, 2, 3].map((i) => treeKind(leafy(model(i), 16, 2.2))),
    farTrees = treeKind(new Float32Array(blob(model(0), 1, 0.9)));
  const allTrees = treeKind(new Float32Array(blob(model(0), 1, 1)), treeData.subarray(0, T.count * 6), T.count);
  const willows = T.willows.map((n, i) => {
    const at = T.count + (i ? T.willows[0] : 0);
    return treeKind(leafy(model(4 + i), 3, 1.4), treeData.subarray(at * 6, (at + n) * 6), n);
  });
  const push = (kind, start, n) => {
    kind.list.set(treeData.subarray(start * 6, (start + n) * 6), kind.n * 6);
    kind.n += n;
  };
  const sendTrees = (kinds) => {
    for (const k of kinds)
      if (k.n) {
        gl.bindBuffer(gl.ARRAY_BUFFER, k.ib);
        gl.bufferData(gl.ARRAY_BUFFER, k.list.subarray(0, k.n * 6), gl.STREAM_DRAW);
      }
  };
  const drawTrees = (kinds) => {
    for (const k of kinds)
      if (k.n) {
        gl.bindVertexArray(k.vao);
        gl.drawArraysInstanced(gl.TRIANGLES, 0, k.verts, k.n);
      }
  };

  const solidVao = (v) => {
    const b = buffer(v);
    return {
      n: v.length / 9,
      vao: vao([
        [0, 3, F32, false, 36, 0, b],
        [1, 3, F32, false, 36, 12, b],
        [2, 3, F32, false, 36, 24, b],
      ]),
    };
  };
  const planeM = solidVao(seaplane()),
    propM = solidVao(propeller()),
    ringM = solidVao(ring()),
    boatM = { sail: solidVao(sailboat()), shell: solidVao(shell()) },
    wakeM = solidVao(wake()),
    trainM = { red: solidVao(railcar('#c8102e')), green: solidVao(railcar('#00843d')) };
  const foamB = gl.createBuffer(),
    sprayB = gl.createBuffer();
  const foamVao = vao([
      [0, 2, F32, false, 20, 0, foamB],
      [1, 3, F32, false, 20, 8, foamB],
    ]),
    sprayVao = vao([[0, 4, F32, false, 16, 0, sprayB]]);
  const beamVao = vao([[0, 2, F32, false, 8, 0, buffer(new Float32Array([-1, 0, 1, 0, 1, 1, -1, 0, 1, 1, -1, 1]))]]);

  const P = Object.fromEntries(
    ['building', 'ground', 'farLand', 'sea', 'tree', 'car', 'nearCar', 'boat', 'person', 'sprawl', 'sky', 'solid', 'beam', 'foam', 'spray', 'depth', 'treeDepth', 'heights', 'street', 'asphalt', 'glow', 'headlight', 'pool', 'sharpen'].map((k) => [
      k,
      program(S[k]),
    ]),
  );

  // values that never change
  const wetBox = [CITY.x0, CITY.y0, 1 / CITY.w, 1 / CITY.h];
  gl.useProgram(P.building.p);
  {
    const w = M.classes.map((c) => WALLS[c]),
      u = P.building.u;
    gl.uniform3fv(
      u.uPal,
      w.flatMap((c) => c[0].split(' ').flatMap(lin)),
    );
    gl.uniform4fv(
      u.uGrid,
      w.flatMap((c) => c.slice(1, 5)),
    );
    gl.uniform2fv(
      u.uGloss,
      w.flatMap((c) => c.slice(5, 7)),
    );
    gl.uniform3fv(
      u.uSolid,
      M.solids.flatMap((s) => s[1]),
    );
    gl.uniform2fv(
      u.uSolidGloss,
      M.solids.flatMap((s) => [s[2], s[3]]),
    );
  }
  for (const p of [P.building, P.ground, P.farLand, P.sea]) {
    gl.useProgram(p.p);
    gl.uniform1i(p.u.uPhoto, PHOTO);
    gl.uniform4fv(p.u.uWetBox, wetBox);
  }

  for (const p of [P.tree, P.treeDepth]) {
    gl.useProgram(p.p);
    gl.uniform1i(p.u.uLeaves, LEAVES);
  }

  gl.useProgram(P.ground.p);
  gl.uniform1i(P.ground.u.uStreets, STREETS);
  gl.uniform1i(P.ground.u.uStreetsFar, STREETS_FAR);
  gl.uniform1i(P.ground.u.uAsphalt, ASPHALT);

  const box = (u, lo, span) => {
    gl.uniform3fv(u.uLo, lo);
    gl.uniform3fv(u.uSpan, span);
  };
  const drawChunks = (list, u) => {
    for (const c of list) {
      box(u, c.lo, c.span);
      gl.bindVertexArray(c.vao);
      gl.drawElements(gl.TRIANGLES, c.n, gl.UNSIGNED_SHORT, 0);
    }
  };

  // ---------- height map for crashes: look straight down once and read the heights back ----------
  const HW = 4096,
    HH = Math.round((HW * CITY.h) / CITY.w),
    heights = new Uint16Array(HW * HH);
  {
    const fb = gl.createFramebuffer(),
      col = gl.createRenderbuffer(),
      dep = gl.createRenderbuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.bindRenderbuffer(gl.RENDERBUFFER, col);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.RGBA8, HW, HH);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, col);
    gl.bindRenderbuffer(gl.RENDERBUFFER, dep);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, HW, HH);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, dep);
    gl.viewport(0, 0, HW, HH);
    gl.enable(gl.DEPTH_TEST);
    gl.clearColor(2 / 255, 128 / 255, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.useProgram(P.heights.p);
    gl.uniformMatrix4fv(P.heights.u.uVP, false, ortho(CITY.x0, CITY.x0 + CITY.w, CITY.y0, CITY.y0 + CITY.h, -500, 100)); // map axes are already x right, y up
    drawChunks(chunks, P.heights.u);
    const px = new Uint8Array(HW * HH * 4);
    gl.readPixels(0, 0, HW, HH, gl.RGBA, gl.UNSIGNED_BYTE, px);
    for (let i = 0; i < heights.length; i++) heights[i] = px[i * 4] * 256 + px[i * 4 + 1];
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.deleteFramebuffer(fb);
    gl.deleteRenderbuffer(col);
    gl.deleteRenderbuffer(dep);
  }
  /** Height of whatever is on top at this spot: roof, street or water (metres above sea level). */
  const heightAt = (x, y) => {
    const i = Math.floor(((x - CITY.x0) / CITY.w) * HW),
      j = Math.floor(((y - CITY.y0) / CITY.h) * HH);
    return i < 0 || j < 0 || i >= HW || j >= HH ? 0.4 : Math.max(0.4, heights[j * HW + i] / 64 - 10);
  };

  // ---------- sun shadows: one map for the whole city, one sharp map that follows the plane ----------
  const shadowMap = (slot, half) => {
    const tex = gl.createTexture(),
      fb = gl.createFramebuffer();
    gl.activeTexture(gl.TEXTURE0 + slot);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, MAP, MAP);
    for (const [k, v] of [
      [gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE],
      [gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL],
      [gl.TEXTURE_MIN_FILTER, gl.LINEAR],
      [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
      [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
      [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
    ])
      gl.texParameteri(gl.TEXTURE_2D, k, v);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, tex, 0);
    gl.drawBuffers([gl.NONE]);
    return { fb, half, m: null, at: [1e9, 1e9] };
  };
  const castShadows = (map, cx, cy) => {
    const v = look(
        [0, 0, 0],
        SUN.map((c) => -c),
      ),
      px = (map.half * 2) / MAP,
      snap = (a) => Math.round(a / px) * px,
      h = map.half;
    const r = snap(dot(v.r, [cx, cy, 0])),
      u = snap(dot(v.u, [cx, cy, 0])),
      vp = mul(ortho(r - h, r + h, u - h, u + h, -9000, 9000), v.m),
      planes = frustum(vp);
    map.m = vp;
    map.at = [cx, cy];
    gl.bindFramebuffer(gl.FRAMEBUFFER, map.fb);
    gl.viewport(0, 0, MAP, MAP);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.POLYGON_OFFSET_FILL);
    gl.polygonOffset(1.5, 4);
    gl.useProgram(P.depth.p);
    gl.uniformMatrix4fv(P.depth.u.uVP, false, vp);
    drawChunks(
      [...chunks, ...(map.half === NEAR_HALF ? trim : [])].filter((c) => c.wide && sees(planes, c.mid, c.radius)),
      P.depth.u,
    );
    gl.useProgram(P.treeDepth.p);
    gl.uniformMatrix4fv(P.treeDepth.u.uVP, false, vp);
    if (map.half === NEAR_HALF) {
      for (const k of midTrees) k.n = 0;
      for (const [start, n, mid, rad] of T.groups)
        if (sees(planes, mid, rad)) {
          let s = start;
          n.forEach((c, i) => {
            push(midTrees[i], s, c);
            s += c;
          });
        }
      sendTrees(midTrees);
      drawTrees(midTrees);
      drawTrees(willows);
    } else drawTrees([allTrees]);
    gl.disable(gl.POLYGON_OFFSET_FILL);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  };
  const farShadow = shadowMap(FAR, FAR_HALF),
    nearShadow = shadowMap(NEAR, NEAR_HALF);
  castShadows(farShadow, 760, 0);

  // ---------- streets: one coarse map for the whole city, one sharp map that follows the plane ----------
  const canvasMap = (slot, w, h, wrap) => {
    const tex = blank(slot, wrap, wrap),
      fb = gl.createFramebuffer();
    gl.texStorage2D(gl.TEXTURE_2D, Math.floor(Math.log2(Math.max(w, h))) + 1, gl.RGBA8, w, h);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { fb, slot, w, h, at: [1e9, 1e9] };
  };
  const paint = (map, drawIt) => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, map.fb);
    gl.viewport(0, 0, map.w, map.h);
    gl.disable(gl.DEPTH_TEST);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    drawIt();
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.activeTexture(gl.TEXTURE0 + map.slot);
    gl.generateMipmap(gl.TEXTURE_2D);
  };
  const pieces = new Float32Array(streetData), // sorted south to north, none longer than 40 m
    streetB = buffer(streetData),
    streetVao = vao([[0, 2, F32, false, 8, 0, buffer(new Float32Array([-1, -1, 1, -1, 1, 1, -1, -1, 1, 1, -1, 1]))]]);
  /** The first piece that starts north of y. */
  const pieceAt = (y) => {
    let lo = 0,
      hi = pieces.length / 6;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (pieces[mid * 6 + 1] < y) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  const castStreets = (map, x, y, halfW, halfH, ramp) => {
    map.at = [x, y];
    paint(map, () => {
      gl.useProgram(P.street.p);
      gl.uniform4f(P.street.u.uMap, x, y, 1 / halfW, 1 / halfH);
      gl.uniform2f(P.street.u.uRamp, ramp, S.STREET_RAMP.paint);
      gl.enable(gl.BLEND);
      gl.blendEquation(gl.MAX); // where streets overlap, the point is as far inside as the deepest of them says
      gl.bindVertexArray(streetVao);
      const reach = halfH + 40 + 25, // a piece and its width
        first = pieceAt(y - reach);
      gl.bindBuffer(gl.ARRAY_BUFFER, streetB);
      for (const [slot, size, at] of [
        [1, 4, 0],
        [2, 2, 16],
      ]) {
        gl.enableVertexAttribArray(slot);
        gl.vertexAttribPointer(slot, size, F32, false, 24, first * 24 + at);
        gl.vertexAttribDivisor(slot, 1);
      }
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, pieceAt(y + reach) - first);
      gl.blendEquation(gl.FUNC_ADD);
      gl.disable(gl.BLEND);
    });
  };
  const farStreets = canvasMap(STREETS_FAR, light ? 2048 : 4096, light ? 1707 : 3413, gl.CLAMP_TO_EDGE),
    nearStreets = canvasMap(STREETS, 2048, 2048, gl.CLAMP_TO_EDGE);
  castStreets(farStreets, CITY.x0 + CITY.w / 2, CITY.y0 + CITY.h / 2, CITY.w / 2, CITY.h / 2, S.STREET_RAMP.far);
  paint(canvasMap(ASPHALT, 1024, 1024, gl.REPEAT), () => {
    gl.useProgram(P.asphalt.p);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  });

  // ---------- sharp photos for the ground near the plane ----------
  const sharp = new Map(), // tile name -> texture
    broken = new Set();
  let loading = false;
  const away = (name, p) => {
    const [x0, y0, size] = M.tiles[name].box;
    return Math.hypot(x0 + size / 2 - p.x, y0 + size / 2 - p.y);
  };
  // unpacking a big WebP can freeze Safari, so chips that read ASTC take ready-made blocks (tools/export_ktx.sh)
  const astc = gl.getExtension('WEBGL_compressed_texture_astc');
  const sharpTexture = async (name) => {
    if (!astc) {
      const b = await image(`sharp/${name}.webp`),
        t = texture(PHOTO, gl.SRGB8_ALPHA8, gl.RGBA, b, gl.MIRRORED_REPEAT, gl.MIRRORED_REPEAT);
      b.close();
      return t;
    }
    const b = await (await get(`sharp/${name}.ktx`)).arrayBuffer(),
      [format, , width, height, , , , levels, extra] = new Uint32Array(b, 28, 9), // KTX 1 header
      t = blank(PHOTO, gl.MIRRORED_REPEAT, gl.MIRRORED_REPEAT); // mirrored: the airfield goes on past the last photo
    for (let i = 0, at = 64 + extra; i < levels; i++) {
      const [size] = new Uint32Array(b, at, 1);
      gl.compressedTexImage2D(gl.TEXTURE_2D, i, format, width >> i, height >> i, 0, new Uint8Array(b, at + 4, size));
      at += 4 + size;
    }
    return t;
  };
  /** Loads one missing photo at a time, for the four tiles nearest the plane. */
  const sharpen = (p) => {
    if (loading) return;
    const name = [...names]
      .sort((a, b) => away(a, p) - away(b, p))
      .slice(0, 4)
      .find((n) => !sharp.has(n) && !broken.has(n));
    if (!name) return;
    loading = true;
    sharpTexture(name)
      .then((t) => {
        sharp.set(name, t);
        if (sharp.size <= 5) return; // one spare, so a border does not make it load again and again
        const far = [...sharp.keys()].sort((a, b) => away(b, p) - away(a, p))[0];
        gl.deleteTexture(sharp.get(far));
        sharp.delete(far);
      })
      .catch(() => broken.add(name)) // keeps its small photo
      .finally(() => (loading = false));
  };

  // ---------- one frame ----------
  /** Is this spot inside the detailed city? */
  const isBuilt = (x, y) =>
    names.some((n) => {
      const [x0, y0, size] = M.tiles[n].box;
      return x >= x0 && x < x0 + size && y >= y0 && y < y0 + size;
    });
  const isWater = (x, y) =>
    isBuilt(x, y) && wetPixels[(Math.floor(((y - CITY.y0) / CITY.h) * WET_H) * WET_W + Math.floor(((x - CITY.x0) / CITY.w) * WET_W)) * 4] > 127;

  // ---------- night: a map of the light that the street lamps throw on the ground, with the height of everything beside it for reflections in water and glass ----------
  const lampAt = lamps(new Float32Array([...bridges(trafficData), ...PARK.flatMap((l) => l.slice(1).flatMap((p, i) => [...l[i], ...p, 2.4, 1])), ...pieces]), heightAt, isWater),
    lampB = buffer(lampAt),
    lampVao = vao([[0, 3, F32, false, 12, 0, lampB]]);
  {
    const skip = light ? 2 : 1,
      [w, h] = [HW / skip, Math.floor(HH / skip)],
      both = new Uint8Array(w * h * 2);
    for (let j = 0, o = 1; j < h; j++) for (let i = 0; i < w; i++, o += 2) both[o] = Math.min(255, Math.max(0, heights[j * skip * HW + i * skip] / 64 - 10));
    const tex = blank(LAMPS),
      fb = gl.createFramebuffer();
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG8, w, h, 0, gl.RG, gl.UNSIGNED_BYTE, both);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.viewport(0, 0, w, h);
    gl.disable(gl.DEPTH_TEST);
    gl.colorMask(true, false, false, false);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.useProgram(P.pool.p);
    gl.uniform1f(P.pool.u.uSize, (48 * w) / CITY.w);
    gl.bindVertexArray(lampVao);
    gl.drawArrays(gl.POINTS, 0, lampAt.length / 3);
    gl.disable(gl.BLEND);
    gl.colorMask(true, true, true, true);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.deleteFramebuffer(fb);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  }
  const glowB = gl.createBuffer(),
    glowVao = vao([
      [0, 4, F32, false, 28, 0, glowB],
      [1, 3, F32, false, 28, 16, glowB],
    ]),
    lampGlowB = buffer(new Float32Array(Array.from({ length: lampAt.length / 3 }, (_, i) => [...lampAt.subarray(i * 3, i * 3 + 3), 3.4, 1, ...(i % 5 ? [0.72, 0.4] : [0.85, 0.68])]).flat())),
    lampGlowVao = vao([
      [0, 4, F32, false, 28, 0, lampGlowB],
      [1, 3, F32, false, 28, 16, lampGlowB],
    ]);

  const traffic = newTraffic(trafficData, heightAt, isWater, light ? 0.6 : 1),
    trafficB = gl.createBuffer(),
    trafficVao = vao([
      [0, 3, F32, false, 28, 0, carMesh],
      [1, 3, F32, false, 28, 12, carMesh],
      [2, 1, F32, false, 28, 24, carMesh],
      [3, 3, F32, false, 32, 0, trafficB, 1],
      [4, 4, F32, false, 32, 12, trafficB, 1],
      [5, 1, F32, false, 32, 28, trafficB, 1],
    ]),
    headlightVao = vao([
      [0, 2, F32, false, 8, 0, buffer(new Float32Array([-1, -1, 1, -1, 1, 1, -1, -1, 1, 1, -1, 1]))],
      [3, 3, F32, false, 32, 0, trafficB, 1],
      [4, 4, F32, false, 32, 12, trafficB, 1],
    ]);

  const NEAR_CAR = CAR_NEAR[light ? 1 : 0],
    nearCars = carShapes().map(({ mesh, lamps }) => {
      const [shape, list] = [buffer(mesh), gl.createBuffer()];
      const attrs = [[0, 3, F32, false, 28, 0, shape], [1, 3, F32, false, 28, 12, shape], [2, 1, F32, false, 28, 24, shape], [3, 3, F32, false, 32, 0, list, 1], [4, 4, F32, false, 32, 12, list, 1], [5, 1, F32, false, 32, 28, list, 1]];
      return { lamps, verts: mesh.length / 7, list, vao: vao(attrs), all: [] };
    }),
    carPlaces = new Uint16Array(carData),
    carLooks = new Uint8Array(carData);

  // the boats of the marinas: the city model has them as plain shapes, which the detailed ones cover from near
  const docked = moored
      .map(([x, y, heading, long], i) => ({ kind: long >= 15 ? 1 : i % 2 ? 2 : 0, at: [x, y, (heading * Math.PI) / 180, long, i] }))
      .filter(({ at: [x, y] }) => (isWater(x, y) ? heightAt(x, y) > 1.2 : Math.abs(heightAt(x, y) - 2.06) < 0.6)), // the plain one is there, and afloat
    boatModels = harborBoats().map((mesh) => {
      const [shape, list] = [buffer(mesh), gl.createBuffer()];
      const attrs = [[0, 3, F32, false, 28, 0, shape], [1, 3, F32, false, 28, 12, shape], [2, 1, F32, false, 28, 24, shape], [3, 4, F32, false, 20, 0, list, 1], [4, 1, F32, false, 20, 16, list, 1]];
      return { verts: mesh.length / 7, list, vao: vao(attrs) };
    });

  const people = newPeople(new Float32Array(streetData), heightAt, isWater, light ? 0.5 : 1),
    personMesh = person(),
    personB = buffer(personMesh),
    peopleB = gl.createBuffer(),
    peopleVao = vao([
      [0, 3, F32, false, 32, 0, personB],
      [1, 3, F32, false, 32, 12, personB],
      [2, 2, F32, false, 32, 24, personB],
      [3, 4, F32, false, 28, 0, peopleB, 1],
      [4, 3, F32, false, 28, 16, peopleB, 1],
    ]);

  let picture = {}; // a copy of the finished frame, to sharpen it at night
  /** view: { eye, dir, roll, fov, time, night, scale (share of full sharpness), plane or null, inside, wake, rings: [{ x, y, z, near }] } */
  function draw(view) {
    const dpr = Math.min(devicePixelRatio, 2) * view.scale,
      w = Math.max(1, Math.round(canvas.clientWidth * dpr)),
      h = Math.max(1, Math.round(canvas.clientHeight * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    const { eye, dir, night } = view,
      l = Math.hypot(dir[0], dir[1]) || 1,
      ahead = [eye[0] + (dir[0] / l) * 330, eye[1] + (dir[1] / l) * 330];
    if (Math.hypot(ahead[0] - nearShadow.at[0], ahead[1] - nearShadow.at[1]) > 140) castShadows(nearShadow, ...ahead);
    const sx = eye[0] + (dir[0] / l) * STREET_AHEAD,
      sy = eye[1] + (dir[1] / l) * STREET_AHEAD;
    if (Math.hypot(sx - nearStreets.at[0], sy - nearStreets.at[1]) > 60) castStreets(nearStreets, sx, sy, STREET_HALF, STREET_HALF, S.STREET_RAMP.near);

    const cam = look(eye, dir, [0, 0, 1], view.roll),
      tan = Math.tan(view.fov / 2),
      VP = mul(perspective(view.fov, w / h, 2, 45000), cam.m),
      planes = frustum(VP),
      pl = view.plane;
    if (pl) sharpen(pl);
    gl.viewport(0, 0, w, h);
    gl.depthMask(true);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    const use = (p) => {
      gl.useProgram(p.p);
      const u = p.u;
      gl.uniformMatrix4fv(u.uVP, false, VP);
      gl.uniform3fv(u.uCam, eye);
      gl.uniform3fv(u.uSun, SUN);
      gl.uniform3fv(u.uPlane, pl ? [pl.x, pl.y, pl.z] : [0, 0, -999]);
      gl.uniform1f(u.uTime, view.time);
      gl.uniform1i(u.uLight, light); // calmer, cheaper water
      gl.uniform1i(u.uNight, night);
      gl.uniform1i(u.uLamps, LAMPS);
      gl.uniform1i(u.uSky, SKY);
      gl.uniform1i(u.uNoise, NOISE);
      gl.uniform1i(u.uWet, WET);
      gl.uniform1i(u.uShNear, NEAR);
      gl.uniform1i(u.uShFar, FAR);
      gl.uniformMatrix4fv(u.uShNearM, false, nearShadow.m);
      gl.uniformMatrix4fv(u.uShFarM, false, farShadow.m);
      gl.uniform3f(u.uStreetBox, ...nearStreets.at, 0.5 / STREET_HALF);
      return u;
    };
    const photo = (tile, u) => {
      gl.activeTexture(gl.TEXTURE0 + PHOTO);
      gl.bindTexture(gl.TEXTURE_2D, sharp.get(tile.name) ?? tilePhotos[tile.name]);
      gl.uniform3fv(u.uBox, tile.box);
    };
    const one = [1, 1, 1];

    // flat layers from the bottom up, painted without depth because the camera is always above them
    gl.disable(gl.DEPTH_TEST);
    let u = use(P.sea);
    box(u, [eye[0], eye[1], M.flat.zSea], one);
    gl.bindVertexArray(seaVao);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    gl.bindVertexArray(flatVao);
    u = use(P.farLand);
    photo(tiles.F_6, u);
    box(u, [0, 0, M.flat.zLand], one);
    gl.drawArrays(gl.TRIANGLES, ...M.flat.land.far);
    u = use(P.ground);
    box(u, [0, 0, M.flat.zLand], one);
    for (const [n, range] of Object.entries(M.flat.land))
      if (n !== 'far') {
        photo(tiles[n], u);
        gl.drawArrays(gl.TRIANGLES, ...range);
      }
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);

    const seen = chunks.filter((c) => sees(planes, c.mid, c.radius));
    for (const c of seen) c.d = Math.hypot(c.mid[0] - eye[0], c.mid[1] - eye[1]);
    seen.sort((a, b) => a.d - b.d); // nearest first, so hidden walls are skipped cheaply
    for (const wide of [true, false]) {
      u = use(wide ? P.building : P.ground);
      let last = null;
      for (const c of seen)
        if (c.wide === wide) {
          if (c.tile !== last) photo((last = c.tile), u);
          drawChunks([c], u);
        }
      if (wide)
        drawChunks(
          trim.filter((c) => Math.hypot(...c.mid.map((v, k) => v - eye[k])) - c.radius < TRIM_FAR && sees(planes, c.mid, c.radius)),
          u,
        );
    }

    use(P.sprawl);
    gl.bindVertexArray(sprawlVao);
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 30, M.sprawl);

    const parked = carGroups.filter((c) => Math.hypot(...c.mid.map((v, k) => v - eye[k])) - c.radius < CAR_FAR && sees(planes, c.mid, c.radius));
    const { uNear, uMoving } = use(P.car);
    gl.uniform1f(uNear, NEAR_CAR);
    gl.uniform1i(uMoving, 0);
    for (const c of parked) {
      gl.bindVertexArray(c.vao);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 60, c.n);
    }

    /** Draws a mesh once for every `size` numbers of data. */
    const swarm = (vertexArray, verts, list, data, size) => {
      gl.bindVertexArray(vertexArray);
      gl.bindBuffer(gl.ARRAY_BUFFER, list);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STREAM_DRAW);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, verts, data.length / size);
    };
    const within = (far) => (mid, r) => Math.hypot(mid[0] - eye[0], mid[1] - eye[1], mid[2] - eye[2]) - r < far && sees(planes, mid, r),
      driving = traffic(within(night ? LIGHTS_FAR : CAR_FAR), view.time);
    gl.uniform1i(uMoving, 1);
    if (driving.length) swarm(trafficVao, 60, trafficB, driving, 8);

    for (const c of nearCars) c.all.length = 0;
    const [ex, ey, ez] = [(eye[0] + 3810) / 0.15, (eye[1] + 3810) / 0.15, (eye[2] + 10) / 0.01], // the eye in the steps of cars.bin
      isNear = (x, y, z) => ((x - ex) * 0.15) ** 2 + ((y - ey) * 0.15) ** 2 + ((z - ez) * 0.01) ** 2 <= NEAR_CAR ** 2;
    for (const c of parked) {
      if (Math.hypot(...c.mid.map((v, k) => v - eye[k])) - c.radius > NEAR_CAR) continue;
      for (let i = c.start; i < c.start + c.n; i++) {
        const [p, l] = [i * 6, i * 12 + 6];
        if (isNear(carPlaces[p], carPlaces[p + 1], carPlaces[p + 2]))
          nearCars[carLooks[l + 4]].all.push(carPlaces[p], carPlaces[p + 1], carPlaces[p + 2], carLooks[l], carLooks[l + 1], carLooks[l + 2], carLooks[l + 3], 0);
      }
    }
    for (let o = 0; o < driving.length; o += 8)
      if (isNear(driving[o], driving[o + 1], driving[o + 2])) nearCars[driving[o + 7]].all.push(...driving.subarray(o, o + 7), 1);
    const { uBulbs } = use(P.nearCar);
    gl.enable(gl.BLEND); // for their shadows
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    for (const c of nearCars) {
      if (!c.all.length) continue;
      gl.uniform4fv(uBulbs, c.lamps);
      swarm(c.vao, c.verts, c.list, new Float32Array(c.all), 8);
    }
    gl.disable(gl.BLEND);

    const crowd = people(within(PEOPLE_FAR), view.time);
    if (crowd.length) {
      use(P.person);
      gl.enable(gl.BLEND); // for their shadows
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      swarm(peopleVao, personMesh.length / 8, peopleB, crowd, 7);
      gl.disable(gl.BLEND);
    }

    const afloat = boats(view.time).filter((b) => within(BOATS_FAR)([b.x, b.y, 3], 20)),
      boatsSeen = [
        ...docked.filter(({ at: [x, y] }) => within(DOCKED_FAR)([x, y, 3], 40)),
        ...afloat.filter((b) => b.kind === 'launch').map((b) => ({ kind: 0, at: [b.x, b.y, b.yaw, 9, b.speed] })),
      ];
    if (boatsSeen.length) use(P.boat);
    boatModels.forEach((m, kind) => {
      const list = boatsSeen.filter((b) => b.kind === kind).flatMap((b) => b.at);
      if (list.length) swarm(m.vao, m.verts, m.list, new Float32Array(list), 5);
    });

    const moving = [...nearTrees, ...midTrees, farTrees];
    for (const k of moving) k.n = 0;
    const woods = T.groups
      .filter(([, , mid, rad]) => sees(planes, mid, rad))
      .map(([start, n, mid, rad]) => [Math.hypot(...mid.map((v, k) => v - eye[k])) - rad, start, n])
      .sort((a, b) => a[0] - b[0]); // nearest first, as with the walls: leaves hide more leaves
    for (const [d, start, n] of woods) {
      if (d > TREE_MID) push(farTrees, start, d > TREE_FAR ? n[0] + n[1] : n[0] + n[1] + n[2] + n[3]);
      else {
        const set = d < TREE_NEAR ? nearTrees : midTrees;
        let s = start;
        n.forEach((c, i) => {
          push(set[i], s, c);
          s += c;
        });
      }
    }
    sendTrees(moving);
    use(P.tree);
    gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE); // soft leaf edges without sorting
    drawTrees(moving);
    drawTrees(willows);
    gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE);

    gl.enable(gl.POLYGON_OFFSET_FILL);
    gl.polygonOffset(-1, -6);
    u = use(P.sea);
    box(u, [0, 0, M.flat.zRivers], one);
    gl.bindVertexArray(flatVao);
    gl.drawArrays(gl.TRIANGLES, ...M.flat.rivers);
    gl.disable(gl.POLYGON_OFFSET_FILL);

    u = use(P.sky);
    gl.uniform3fv(u.uF, cam.f);
    gl.uniform3fv(
      u.uR,
      cam.r.map((v) => (v * tan * w) / h),
    );
    gl.uniform3fv(
      u.uU,
      cam.u.map((v) => v * tan),
    );
    gl.bindVertexArray(beamVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    u = use(P.solid);
    const put = (m, mat, alpha, glow = one) => {
      gl.uniformMatrix4fv(u.uModel, false, mat);
      gl.uniform1f(u.uAlpha, alpha);
      gl.uniform3fv(u.uGlow, glow);
      gl.bindVertexArray(m.vao);
      gl.drawArrays(gl.TRIANGLES, 0, m.n);
    };
    const showPlane = pl && !view.inside,
      body = showPlane && pose(pl.x, pl.y, pl.z, pl.yaw, pl.pitch, pl.roll);
    if (showPlane) put(planeM, body, 1);
    for (const b of afloat) if (boatM[b.kind]) put(boatM[b.kind], pose(b.x, b.y, WATER, b.yaw, 0, b.roll), 1);
    gl.uniform1i(u.uTrain, 1);
    for (const c of trains(view.time)) if (within(TRAINS_FAR)([c.x, c.y, c.z], 12)) put(trainM[c.kind], pose(c.x, c.y, c.z, c.yaw, c.pitch), 1);
    gl.uniform1i(u.uTrain, 0);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    for (const b of afloat) {
      const long = { sail: 9, shell: 16, launch: 34 }[b.kind],
        mat = pose(b.x - Math.cos(b.yaw) * 2, b.y - Math.sin(b.yaw) * 2, WATER + 0.12, b.yaw, 0, 0);
      for (let k = 0; k < 3; k++) mat[k] *= long;
      for (let k = 4; k < 7; k++) mat[k] *= long * 0.28;
      put(wakeM, mat, (b.kind === 'launch' ? 0.5 : 0.25) * (night ? 0.12 : 1), [0.5, 0.55, 0.57]);
    }
    for (const r of view.rings)
      put(ringM, pose(r.x, r.y, r.z, Math.atan2(eye[1] - r.y, eye[0] - r.x)), 0.95, r.near ? [1, 0.78, 0.25] : [1, 0.93, 0.8]);
    if (showPlane) put(propM, body, 0.22, night ? [0.1, 0.1, 0.12] : [0.75, 0.75, 0.72]);

    const stream = (p, vertexArray, buf, data, size, mode) => {
      if (!data.length) return;
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STREAM_DRAW);
      gl.uniform1f(use(p).uPx, h / tan);
      gl.bindVertexArray(vertexArray);
      gl.drawArrays(mode, 0, data.length / size);
    };
    if (pl) {
      stream(P.foam, foamVao, foamB, foamStrip(view.wake), 5, gl.TRIANGLE_STRIP);
      stream(P.spray, sprayVao, sprayB, sprayPoints(view.wake), 4, gl.POINTS);
    }
    if (night) {
      gl.blendFunc(gl.ONE, gl.ONE);
      use(P.headlight);
      gl.bindVertexArray(headlightVao);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, driving.length / 8);
      const lights = [], // x, y, z, size in metres, r, g, b
        WHITE = [1, 0.95, 0.85],
        RED = [1, 0.08, 0.04],
        GREEN = [0.05, 1, 0.35];
      for (let o = 0; o < driving.length; o += 8) {
        const [x, y, z] = [driving[o] * 0.15 - 3810, driving[o + 1] * 0.15 - 3810, driving[o + 2] * 0.01 - 9.2],
          a = (driving[o + 3] * Math.PI) / 256,
          [c, s] = [Math.cos(a), Math.sin(a)],
          d = Math.hypot(eye[0] - x, eye[1] - y, eye[2] - z),
          ahead = ((eye[0] - x) * c + (eye[1] - y) * s) / d, // 1: it comes straight at the camera
          half = driving[o + 7] === 5 ? 3.6 : 2.4;
        for (const side of d < 400 ? [-0.7, 0.7] : [0])
          for (const [end, k, colour] of [[half, ahead, WHITE], [-half, -ahead, RED]])
            if (k > -0.2) lights.push(x + c * end - s * side, y + s * end + c * side, z, 2, ...colour.map((v) => v * (0.25 + 0.75 * Math.max(k, 0))));
      }
      for (const b of afloat) {
        const [c, s] = [Math.cos(b.yaw), Math.sin(b.yaw)];
        lights.push(b.x, b.y, b.kind === 'sail' ? 8.7 : 3.2, 1.6, ...WHITE);
        for (const [side, colour] of [[0.8, RED], [-0.8, GREEN]]) lights.push(b.x + c * 2.4 - s * side, b.y + s * 2.4 + c * side, 1.4, 1, ...colour);
      }
      if (showPlane)
        for (const [x, y, z, colour] of [[0.9, 7.6, 1.4, RED], [0.9, -7.6, 1.4, GREEN], [-5.6, 0, 0.7, WHITE]])
          lights.push(...[0, 1, 2].map((k) => body[k] * x + body[4 + k] * y + body[8 + k] * z + body[12 + k]), 0.9, ...colour);
      stream(P.glow, glowVao, glowB, new Float32Array(lights), 7, gl.POINTS);
      gl.uniform1f(use(P.glow).uPx, h / tan);
      gl.bindVertexArray(lampGlowVao);
      gl.drawArrays(gl.POINTS, 0, lampAt.length / 3);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    }
    u = use(P.beam);
    gl.bindVertexArray(beamVao);
    for (const r of view.rings) {
      gl.uniform3fv(u.uAt, [r.x, r.y, r.z + 32]);
      gl.uniform1f(u.uTop, r.z + 420);
      gl.uniform3fv(u.uGlow, r.near ? [1, 0.78, 0.25] : [1, 0.93, 0.8]);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
    }
    gl.disable(gl.BLEND);
    gl.depthMask(true);
    if (night) {
      gl.activeTexture(gl.TEXTURE0 + PICTURE);
      if (picture.w !== w || picture.h !== h) {
        gl.deleteTexture(picture.tex ?? null);
        picture = { w, h, tex: blank(PICTURE) };
        gl.texStorage2D(gl.TEXTURE_2D, Math.min(7, Math.floor(Math.log2(Math.max(w, h))) + 1), gl.RGB8, w, h);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      }
      gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 0, 0, w, h);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.useProgram(P.sharpen.p);
      gl.uniform1i(P.sharpen.u.uPicture, PICTURE);
      gl.disable(gl.DEPTH_TEST);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.enable(gl.DEPTH_TEST);
    }
    return VP;
  }
  return { draw, heightAt, isBuilt, isWater };
}
