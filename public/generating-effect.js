// While a render is in flight, everything around the car (car-mask.js finds it) goes almost black
// and the car stays as a dim silhouette; bands of light sweep across it, lighting it back to its own
// colours, with twinkling points of light gathered at the band's edges. The darkness closes in from
// the frame and breathes while the render runs. When the render lands, the new picture opens from
// the middle outward behind a ring of light. It is a local effect that only says "working": it never
// reports progress. The canvas covers the image's own box (object-fit contain or cover), never the
// letterbox around it.

import { carMask } from './car-mask.js';

const VS = 'attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}';

const FS = `
precision highp float;
uniform vec2  uRes;
uniform float uT;
uniform float uCell;
uniform float uFade;     // 0..1, the dim arriving from the frame inward
uniform float uReveal;   // 0..1, the result opening from the middle outward
uniform float uBreath;   // 0..1, the vignette breathing while the render runs
uniform vec4  uB0;       // angle, position, sigma, intensity (current band)
uniform vec4  uB1;       // same, for the band still leaving
uniform sampler2D uImg;
uniform vec2  uUv0;
uniform vec2  uUvSize;
uniform sampler2D uPrev;
uniform vec2  uPrevUv0;
uniform vec2  uPrevUvSize;
uniform float uHasPrev;
uniform sampler2D uMask;  // where the car is in the dimmed picture: 1 on the car, 0 around it
uniform float uMaskOn;    // 0..1, the mask easing in once the car has been found

float hash(vec3 p){
  p = fract(p * 0.3183099 + vec3(0.1, 0.2, 0.3));
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float noise(vec3 x){
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  float n000 = hash(i);
  float n100 = hash(i + vec3(1.,0.,0.));
  float n010 = hash(i + vec3(0.,1.,0.));
  float n110 = hash(i + vec3(1.,1.,0.));
  float n001 = hash(i + vec3(0.,0.,1.));
  float n101 = hash(i + vec3(1.,0.,1.));
  float n011 = hash(i + vec3(0.,1.,1.));
  float n111 = hash(i + vec3(1.,1.,1.));
  float a = mix(mix(n000, n100, f.x), mix(n010, n110, f.x), f.y);
  float b = mix(mix(n001, n101, f.x), mix(n011, n111, f.x), f.y);
  return mix(a, b, f.z);
}
float drift(vec2 q, float r, float seed){
  vec2 flow = vec2(0.085, 0.052) * r * uT;
  return noise(vec3(q + flow, seed));
}
float bandS(vec4 b, vec2 qn, float bend){
  vec2 d = vec2(cos(b.x), sin(b.x));
  return dot(qn - 0.5, d) - b.y + bend;
}
// The light's profile across a band: a crisp front where it arrives, a long glow where it has been.
// The bands travel toward positive s, so s < 0 is behind the front.
float bell(float s, float sig){
  float k = s < 0.0 ? 1.7 : 0.75;
  return exp(-(s * s) / (2.0 * sig * sig * k * k));
}
float sdRound(vec2 p, vec2 b, float r){
  vec2 d = abs(p) - b + r;
  return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - r;
}
vec3 photo(vec2 frag){
  vec2 k = clamp(frag / uRes, 0.0, 1.0);
  return texture2D(uImg, uUv0 + vec2(k.x, 1.0 - k.y) * uUvSize).rgb;
}
// The picture the reveal is uncovering from: the original, until the reveal has passed.
vec3 before(vec2 frag){
  vec2 k = clamp(frag / uRes, 0.0, 1.0);
  return texture2D(uPrev, uPrevUv0 + vec2(k.x, 1.0 - k.y) * uPrevUvSize).rgb;
}
// How much a point belongs to the car in the dimmed picture; everywhere, until the car is found.
// The mask's soft edge is tightened, so the light stops at the car's outline instead of hazing past.
float subject(vec2 frag){
  vec2 k = clamp(frag / uRes, 0.0, 1.0);
  vec2 uv = uHasPrev > 0.5 ? uPrevUv0 + vec2(k.x, 1.0 - k.y) * uPrevUvSize : uUv0 + vec2(k.x, 1.0 - k.y) * uUvSize;
  return mix(1.0, smoothstep(0.35, 0.7, texture2D(uMask, uv).r), uMaskOn);
}

// Distance to the frame in short-side units: 0 on the border, 0.5 in the middle of the short side.
float frameDist(vec2 frag){
  float m = min(uRes.x, uRes.y);
  return max(0.0, -sdRound(frag - 0.5 * uRes, 0.5 * uRes, 0.08 * m) / m);
}

// How far the dim has arrived at a point: the frame darkens first, the middle last.
float arrived(float e){
  float k = clamp(uFade * 1.6 - e * 1.2, 0.0, 1.0);
  return k * k * (3.0 - 2.0 * k);
}

// The reveal at a point: x = 1 where the result is open, y = the ring of light on its front.
vec2 reveal(vec2 frag){
  float m = min(uRes.x, uRes.y);
  vec2 rq = (frag - 0.5 * uRes) / m;
  float rn = length(rq) / length(0.5 * uRes / m);   // 0 in the middle, 1 in the corners
  float front = uReveal * 1.28 - 0.08;
  float open = smoothstep(front + 0.015, front - 0.11, rn) * step(0.0001, uReveal);
  float ring = exp(-pow((rn - front) / 0.05, 2.0)) * step(0.0001, uReveal) * (1.0 - smoothstep(0.80, 1.0, uReveal));
  return vec2(open, ring);
}

// The light at one point: x = intensity, y/z = the red and blue channels split off the axis,
// w = signed distance to the nearest band's axis.
vec4 light(vec2 qn){
  // the line wanders a little, a touch more near the frame
  float edgeD = min(min(qn.x, 1.0 - qn.x), min(qn.y, 1.0 - qn.y));
  float edgeK = 1.0 + 0.6 * (1.0 - smoothstep(0.0, 0.30, edgeD));
  float bend = edgeK * (0.30 * (drift(qn * 1.70, 0.55, 3.0) - 0.5)
                      + 0.13 * (drift(qn * 3.60, 0.80, 8.0) - 0.5));
  float sA = bandS(uB0, qn, bend);
  float sB = bandS(uB1, qn, bend);
  // dispersion: channels meet on the axis and split away from it
  float dA = (0.010 + 0.090 * smoothstep(0.05, 0.55, abs(sA))) * uB0.w;
  float dB = (0.010 + 0.090 * smoothstep(0.05, 0.55, abs(sB))) * uB1.w;
  float I  = bell(sA, uB0.z) * uB0.w + bell(sB, uB1.z) * uB1.w;
  float Ir = bell(sA + dA, uB0.z) * uB0.w + bell(sB + dB, uB1.z) * uB1.w;
  float Ib = bell(sA - dA, uB0.z) * uB0.w + bell(sB - dB, uB1.z) * uB1.w;
  // soft compression, so two crossing bands never show a hard edge
  I  = I  / (1.0 + 0.45 * max(0.0, I  - 1.0));
  Ir = Ir / (1.0 + 0.45 * max(0.0, Ir - 1.0));
  Ib = Ib / (1.0 + 0.45 * max(0.0, Ib - 1.0));
  return vec4(I, Ir, Ib, abs(sA) < abs(sB) ? sA : sB);
}

void main(){
  vec2 frag = gl_FragCoord.xy;
  vec2 qn = vec2(frag.x / uRes.x, 1.0 - frag.y / uRes.y);
  vec3 pearl = vec3(0.87, 0.86, 0.89);
  vec3 luma = vec3(0.299, 0.587, 0.114);

  // ----- the darkened photo -----
  vec3 img = photo(frag);
  // outside the reveal the original stays; the result only shows where the reveal has opened
  vec3 src = uHasPrev > 0.5 ? before(frag) : img;
  vec3 muted = mix(vec3(dot(src, luma)), src, 0.7);
  float e = frameDist(frag);
  float here = arrived(e);
  float s = subject(frag);
  // around the car the room goes dark: a trace of the scene in the middle, black at the frame;
  // the car stays as a dim silhouette that breathes slowly while the render runs
  float shade = 1.0 - smoothstep(0.0, 0.24 + 0.08 * uBreath, e);
  float around = 0.06 * (1.0 - shade);
  float rest = 0.36 + 0.06 * uBreath - 0.10 * shade;
  vec3 dimmed = muted * mix(around, rest, s);

  // the wave lights the car back to its own colours, with the band's warm and cool fringes;
  // around the car it passes unseen
  vec4 Lp = light(qn);
  vec3 tint = vec3(1.0 + 0.25 * (Lp.y - Lp.x), 1.0, 1.0 + 0.25 * (Lp.z - Lp.x));
  vec3 litPhoto = src * tint * (1.0 + 0.10 * Lp.x) + pearl * 0.04 * Lp.x;
  dimmed = mix(dimmed, litPhoto, smoothstep(0.12, 1.0, Lp.x) * 0.9 * s);
  vec2 rv = reveal(frag);
  vec3 base = mix(mix(src, dimmed, here), img, rv.x);

  // ----- points of light, on a staggered grid anchored to the middle -----
  vec2 g = (frag - 0.5 * uRes) / uCell + 0.5;
  float row = floor(g.y);
  g.x += 0.5 * mod(row, 2.0);
  vec2 cellId = floor(g);
  vec2 f = fract(g) - 0.5;
  vec2 c = 0.5 * uRes + (cellId - vec2(0.5 * mod(row, 2.0), 0.0)) * uCell;
  vec2 cq = vec2(c.x / uRes.x, 1.0 - c.y / uRes.y);
  vec4 L = light(cq);
  vec2 rc = reveal(c);
  float band = L.x * arrived(frameDist(c)) * (1.0 - rc.x) * subject(c);
  float ring = rc.y;

  float h1 = hash(vec3(cellId, 1.0));
  float h2 = hash(vec3(cellId, 7.0));
  float h3 = hash(vec3(cellId, 13.0));
  // every point twinkles on its own clock
  float twinkle = 0.5 + 0.5 * sin(uT * (1.6 + 2.6 * h1) + 6.2832 * h2);

  // the points ride the crest of each band, a narrow line of sparkle that sweeps over the car ahead
  // of the light; each one flares and fades on its own clock, so only some are lit at a time
  float sig = max(uB0.z, 0.05);
  float crest = exp(-(L.w * L.w) / (2.0 * pow(0.55 * sig, 2.0))) * smoothstep(0.02, 0.3, band);
  float lightOn = crest * smoothstep(0.25, 0.9, twinkle);
  // halftone: the photo's own brightness sets each point's size, so the points draw the car
  vec3 cellSrc = uHasPrev > 0.5 ? before(c) : photo(c);
  float cellLum = dot(cellSrc, luma);
  float radius = (0.12 + 0.16 * sqrt(cellLum)) * lightOn;
  radius = max(radius, 0.30 * ring * (0.8 + 0.2 * twinkle));
  // only whole points: a cell the frame would cut stays empty
  float edgePx = min(min(c.x, uRes.x - c.x), min(c.y, uRes.y - c.y));
  radius *= step(0.5 * uCell, edgePx + 0.01);

  float d = length(f);
  float aa = 1.0 / uCell;
  float core = 1.0 - smoothstep(radius - aa, radius + aa, d);
  float halo = exp(-pow(d / max(radius * 1.35, 1e-3), 2.0)) * 0.28 * smoothstep(0.5, 0.36, d);
  // clipped to the car's outline pixel by pixel, so no point spills past its edge
  float ringShare = ring / max(ring + band, 1e-4);
  float dotA = (core + halo) * step(0.02, radius) * mix(s, 1.0, ringShare);

  // each point takes the colour of the car beneath it, lifted toward pearl, with the band's fringe;
  // a few cells catch a brighter glint
  vec3 cellTint = vec3(1.0 + 0.35 * (L.y - L.x), 1.0, 1.0 + 0.35 * (L.z - L.x));
  vec3 col = mix(cellSrc * 1.3 + 0.15, pearl, 0.6) * cellTint;
  col *= 0.85 + 0.35 * twinkle * step(0.88, h3);
  col = mix(col, pearl, ringShare);
  col = clamp(col, 0.0, 1.0);

  // screen blend: the points add light over the photo instead of covering it
  vec3 outc = 1.0 - (1.0 - base) * (1.0 - col * dotA * 0.9);
  gl_FragColor = vec4(outc, 1.0);
}`;

const TAU = Math.PI * 2;
// The dim closes in from the frame; the reveal opens the result from the middle.
const FADE_IN = 0.9;
const REVEAL = 1.4;
// A render in another aspect ratio reshapes the frame over this long, while the reveal runs.
const MORPH = 0.9;
const BREATH = 3.6;
// How long the reveal waits for a new picture (the render) before opening on what is there.
const REVEAL_WAIT = 1500;
const MAX_TEXTURE = 2048;
// The next band starts before the current one leaves, so the picture is never empty.
const OVERLAP = 0.46;

function hash1(i) {
  const x = Math.sin(i * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

function passAt(i) {
  const h = (k) => hash1(i * 7.13 + k * 13.71);
  return {
    dur: 2.75 + 0.35 * h(1),
    // Golden angle: each pass lands far from the one before, never a back-and-forth.
    ang: ((i * 2.399963229728653) % TAU) + (h(3) - 0.5) * 0.6,
    from: -(1.15 + 0.10 * h(7)),
    to: +(1.15 + 0.10 * h(8)),
    sig: 0.130 + 0.025 * h(5),
    inten: 0.90 + 0.10 * h(6),
  };
}

function bandState(i, start, t, out, o) {
  const p = passAt(i);
  const local = t - start;
  const halfProj = 0.5 * (Math.abs(Math.cos(p.ang)) + Math.abs(Math.sin(p.ang)));
  const span = halfProj + 1.9 * p.sig;
  if (local < 0 || local > p.dur) {
    out[o] = p.ang; out[o + 1] = 0; out[o + 2] = p.sig; out[o + 3] = 0;
    return p;
  }
  const f = local / p.dur;
  const e = f - 0.10 * Math.sin(TAU * f) / TAU;
  out[o] = p.ang;
  out[o + 1] = span * (p.from + (p.to - p.from) * e);
  out[o + 2] = p.sig * (1.0 + 0.12 * Math.sin(f * TAU * 1.5));
  // Ramp in while crossing the edge; the exit is the crossing itself, so a band never stalls.
  const r = Math.min(1, f / 0.17);
  out[o + 3] = p.inten * r * r * (3 - 2 * r);
  return p;
}

function compile(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
  return shader;
}

const easeOut = (x) => 1 - (1 - x) ** 3;
const easeInOut = (x) => (x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2);
// How long the light takes to settle onto the car once the car has been found.
const MASK_IN = 0.6;

export function createGeneratingEffect(viewport, image) {
  // Look for the car as soon as a picture shows, so the light is ready to settle on it at once.
  image.addEventListener('load', () => void carMask(image));
  let canvas = null;
  let gl = null;
  let u = null;
  let texture = null;
  // During a reveal, the picture being uncovered (the original) stays here.
  let previous = null;
  let hasPrevious = false;
  let scratch = null;
  let failed = false;
  let uploaded = '';
  let shown = null;
  let morph = null;
  let raf = 0;
  let t0 = 0;
  let last = 0;
  // idle -> running (dim closes in, light sweeps) -> revealing (result opens) -> idle
  let phase = 'idle';
  let fade = 0;
  let revealAsked = 0;
  let revealStart = 0;
  let reveal = 0;
  let still = false;
  const bands = new Float32Array(8);
  let cur = { i: 0, start: 0, prevStart: -1e9, prevI: -1 };

  function setup() {
    if (gl) return true;
    if (failed) return false;
    try {
      canvas = document.createElement('canvas');
      canvas.className = 'generating-effect';
      canvas.setAttribute('aria-hidden', 'true');
      canvas.hidden = true;
      gl = canvas.getContext('webgl', { antialias: false, alpha: false });
      if (!gl) throw new Error('WebGL is unavailable.');
      const program = gl.createProgram();
      gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, VS));
      gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, FS));
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
      gl.useProgram(program);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      const position = gl.getAttribLocation(program, 'p');
      gl.enableVertexAttribArray(position);
      gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
      u = Object.fromEntries(['uRes', 'uT', 'uCell', 'uFade', 'uReveal', 'uBreath', 'uB0', 'uB1', 'uImg', 'uUv0', 'uUvSize', 'uPrev', 'uPrevUv0', 'uPrevUvSize', 'uHasPrev', 'uMask', 'uMaskOn']
        .map((name) => [name, gl.getUniformLocation(program, name)]));
      const createTexture = () => {
        const created = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, created);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, 1, 1, 0, gl.RGB, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255]));
        return created;
      };
      // Each picture carries its car mask, so the original keeps its own through a reveal.
      const picture = () => ({ id: createTexture(), mask: createTexture(), width: 0, height: 0, src: '', maskReady: false, maskOn: 0 });
      texture = picture();
      previous = picture();
      gl.uniform1i(u.uImg, 0);
      gl.uniform1i(u.uPrev, 1);
      gl.uniform1i(u.uMask, 2);
      viewport.append(canvas);
      return true;
    } catch (error) {
      // No WebGL means no effect; the render itself is unaffected.
      console.warn('Generating effect disabled:', error);
      failed = true;
      canvas?.remove();
      canvas = gl = null;
      return false;
    }
  }

  // The texture follows the image on screen, so switching views mid-render keeps the effect on the
  // picture actually shown, and the reveal opens on the render once it has loaded.
  function upload() {
    const src = image.src;
    if (!src || src === uploaded || !image.complete || !image.naturalWidth) return;
    const scale = Math.min(1, Math.min(MAX_TEXTURE, gl.getParameter(gl.MAX_TEXTURE_SIZE)) / Math.max(image.naturalWidth, image.naturalHeight));
    let source = image;
    if (scale < 1) {
      scratch ??= document.createElement('canvas');
      scratch.width = Math.round(image.naturalWidth * scale);
      scratch.height = Math.round(image.naturalHeight * scale);
      scratch.getContext('2d').drawImage(image, 0, 0, scratch.width, scratch.height);
      source = scratch;
    }
    try {
      // The result arriving during a reveal keeps the original, which the reveal uncovers it from.
      hasPrevious = phase === 'revealing' && Boolean(uploaded);
      if (hasPrevious) [texture, previous] = [previous, texture];
      gl.bindTexture(gl.TEXTURE_2D, texture.id);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, source);
      uploaded = src;
      texture.width = image.naturalWidth;
      texture.height = image.naturalHeight;
      findCar(texture, src);
    } catch {
      uploaded = '';
    }
  }

  // The car mask arrives on its own time (usually already found when the photo loaded); until it
  // does, the whole picture is lit, and then the light eases onto the car.
  function findCar(picture, src) {
    picture.src = src;
    picture.maskReady = false;
    picture.maskOn = 0;
    carMask(image).then((mask) => {
      if (!mask || !gl || picture.src !== src) return;
      gl.bindTexture(gl.TEXTURE_2D, picture.mask);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, mask);
      picture.maskReady = true;
    });
  }

  // Where the picture sits in the image's box (object-fit contain or cover), clipped to that box and
  // snapped outward to device pixels, so no line of the photo ever shows along the frame. Undefined
  // while a new picture is still loading: the frame on screen stays until it has.
  function target(dpr) {
    if (image.hidden || !uploaded) return null;
    if (image.src !== uploaded) return undefined;
    const boxWidth = image.clientWidth;
    const boxHeight = image.clientHeight;
    if (!boxWidth || !boxHeight) return null;
    const cover = getComputedStyle(image).objectFit === 'cover';
    const scale = (cover ? Math.max : Math.min)(boxWidth / texture.width, boxHeight / texture.height);
    const x = (boxWidth - texture.width * scale) / 2;
    const y = (boxHeight - texture.height * scale) / 2;
    const rect = image.getBoundingClientRect();
    const out = (origin, v, round) => round((origin + v) * dpr) / dpr - origin;
    const left = Math.max(0, out(rect.left, Math.max(0, x), Math.floor));
    const top = Math.max(0, out(rect.top, Math.max(0, y), Math.floor));
    const right = Math.min(boxWidth, out(rect.left, Math.min(boxWidth, boxWidth - x), Math.ceil));
    const bottom = Math.min(boxHeight, out(rect.top, Math.min(boxHeight, boxHeight - y), Math.ceil));
    if (right - left < 1 || bottom - top < 1) return null;
    return { left: image.offsetLeft + left, top: image.offsetTop + top, width: right - left, height: bottom - top };
  }

  const differs = (a, b) => ['left', 'top', 'width', 'height'].some((key) => Math.abs(a[key] - b[key]) > 0.5);
  const lerpBox = (a, b, k) => Object.fromEntries(['left', 'top', 'width', 'height'].map((key) => [key, a[key] + (b[key] - a[key]) * k]));

  function updateBands(t) {
    if (t < cur.start) cur = { i: 0, start: 0, prevStart: -1e9, prevI: -1 };
    for (;;) {
      const next = cur.start + passAt(cur.i).dur * OVERLAP;
      if (next > t) break;
      cur = { i: cur.i + 1, start: next, prevStart: cur.start, prevI: cur.i };
    }
    bandState(cur.i, cur.start, t, bands, 0);
    if (cur.prevI >= 0) {
      const previous = bandState(cur.prevI, cur.prevStart, t, bands, 4);
      if (t > cur.prevStart + previous.dur) bands[7] = 0;
    } else {
      bands[4] = 0; bands[5] = 0; bands[6] = 0.1; bands[7] = 0;
    }
  }

  function draw(box, dpr, t, breath) {
    Object.assign(canvas.style, {
      left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px`,
    });
    const width = Math.max(1, Math.round(box.width * dpr));
    const height = Math.max(1, Math.round(box.height * dpr));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    gl.viewport(0, 0, width, height);
    updateBands(t);
    // Each picture covers the frame, centred, as object-fit does; while the frame morphs to a new
    // shape this crops the pictures smoothly instead of stretching them.
    const fit = ({ width: w, height: h }) => {
      const scale = Math.max(box.width / w, box.height / h);
      const size = [box.width / (w * scale), box.height / (h * scale)];
      return [(1 - size[0]) / 2, (1 - size[1]) / 2, size[0], size[1]];
    };
    const [u0, v0, uSize, vSize] = fit(texture);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture.id);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, previous.id);
    // The mask belongs to the dimmed picture: the original while a reveal uncovers the result.
    const dimmed = hasPrevious ? previous : texture;
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, dimmed.mask);
    gl.uniform1f(u.uMaskOn, dimmed.maskOn * dimmed.maskOn * (3 - 2 * dimmed.maskOn));
    gl.uniform1f(u.uHasPrev, hasPrevious ? 1 : 0);
    if (hasPrevious) {
      const [pu0, pv0, puSize, pvSize] = fit(previous);
      gl.uniform2f(u.uPrevUv0, pu0, pv0);
      gl.uniform2f(u.uPrevUvSize, puSize, pvSize);
    }
    gl.uniform2f(u.uRes, width, height);
    gl.uniform1f(u.uT, t);
    // About one point of light per 10 CSS px: sparse enough to read as points, dense enough to
    // draw the car.
    gl.uniform1f(u.uCell, 10 * dpr);
    // Reduced motion trades the reveal for a plain fade.
    gl.uniform1f(u.uFade, still ? fade * (1 - reveal) : fade);
    gl.uniform1f(u.uReveal, still ? 0 : reveal);
    gl.uniform1f(u.uBreath, breath);
    gl.uniform4fv(u.uB0, bands.subarray(0, 4));
    gl.uniform4fv(u.uB1, bands.subarray(4, 8));
    gl.uniform2f(u.uUv0, u0, v0);
    gl.uniform2f(u.uUvSize, uSize, vSize);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  // The canvas draws the picture itself, so the image underneath steps aside while it shows: a
  // frame changing shape never uncovers the image at its new size.
  function show(visible) {
    canvas.hidden = !visible;
    image.style.visibility = visible ? 'hidden' : '';
  }

  function finish() {
    phase = 'idle';
    shown = null;
    morph = null;
    hasPrevious = false;
    show(false);
  }

  function tick(now) {
    raf = 0;
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    fade = Math.min(1, fade + dt / FADE_IN);
    for (const picture of [texture, previous]) {
      picture.maskOn = picture.maskReady ? Math.min(1, picture.maskOn + (still ? 1 : dt / MASK_IN)) : 0;
    }
    const before = uploaded;
    upload();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const goal = target(dpr);
    // A new picture with another shape (a render in a new aspect ratio) morphs the frame.
    if (uploaded !== before && shown && goal && differs(shown, goal)) morph = { from: shown, start: now };
    let box = goal === undefined ? shown : goal;
    if (morph && goal) {
      const k = Math.min(1, (now - morph.start) / 1000 / MORPH);
      box = lerpBox(morph.from, goal, still ? 1 : easeInOut(k));
      if (k >= 1) morph = null;
    }
    shown = box;
    if (phase === 'revealing') {
      // The reveal opens on the render: wait for it to load (or give up and open on what is there).
      if (!revealStart && (image.src === uploaded || now - revealAsked > REVEAL_WAIT)) revealStart = now;
      reveal = revealStart ? easeOut(Math.min(1, (now - revealStart) / 1000 / REVEAL)) : 0;
      if (reveal >= 1 && !morph) {
        finish();
        return;
      }
    }
    show(Boolean(box));
    const t = (now - t0) / 1000;
    // The vignette breathes once it has closed in; reduced motion holds one frame of the light.
    const breath = still ? 0 : (0.5 - 0.5 * Math.cos((Math.max(0, t - FADE_IN) * TAU) / BREATH));
    if (box) draw(box, dpr, still ? 1.4 : t, breath);
    raf = requestAnimationFrame(tick);
  }

  return {
    start() {
      if (!setup()) return;
      if (phase === 'idle') {
        t0 = performance.now();
        fade = 0;
        cur = { i: 0, start: 0, prevStart: -1e9, prevI: -1 };
      }
      // A render started during a reveal takes the picture back from where the reveal is.
      phase = 'running';
      reveal = 0;
      revealStart = 0;
      hasPrevious = false;
      still = matchMedia('(prefers-reduced-motion: reduce)').matches;
      last = performance.now();
      raf ||= requestAnimationFrame(tick);
    },
    stop() {
      if (phase !== 'running') return;
      phase = 'revealing';
      revealAsked = performance.now();
      revealStart = 0;
    },
  };
}
