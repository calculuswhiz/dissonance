// Chord tuner: just vs 12-TET reference chords and a zoomed 2D pad for
// sub-cent adjustment of both intervals.
//
// Layout of this file:
// - chord tables (TRIADS, DYADS)
// - tunerPadRenderHeatmap / tunerPadDrawOverlay: pure drawing, no pad state; they only need the values
//   or the view they are given
// - createTunerPad: the pad's state (view centre, span, mode, heatmap) and its pointer /
//   wheel handling
// - tunerPadRecenter / tunerPadSetSpan / tunerPadFollowPin / tunerPadUpdate / tunerPadDraw:
//   act on a pad

import { centsOf, JUST } from './dissonance.js';
import { claimWheel } from './wheel.js';

// Triads as integer frequency ratios (root : middle : top) plus their 12-TET spelling.
export const TRIADS = [
  { name: 'Major', ratios: [4, 5, 6], et: [400, 300], about: 'major third 5/4 + minor third 6/5' },
  { name: 'Minor', ratios: [10, 12, 15], et: [300, 400], about: 'minor third 6/5 + major third 5/4' },
  { name: 'Sus4', ratios: [6, 8, 9], et: [500, 200], about: 'fourth 4/3 + whole tone 9/8' },
  { name: 'Sus2', ratios: [8, 9, 12], et: [200, 500], about: 'whole tone 9/8 + fourth 4/3' },
  { name: 'Dim', ratios: [25, 30, 36], et: [300, 300], about: 'two stacked minor thirds 6/5 · 6/5' },
  { name: 'Aug', ratios: [16, 20, 25], et: [400, 400], about: 'two stacked major thirds 5/4 · 5/4' },
  { name: 'Septimal', ratios: [4, 5, 7], et: [400, 600], about: 'harmonic-seventh chord without the fifth (5/4 + 7/5); 12-TET spells it as a dominant-seventh shell' },
  { name: 'Open', ratios: [2, 3, 4], et: [700, 500], about: 'fifth 3/2 + fourth 4/3, an octave outside' },
].map((chord) => ({
  ...chord,
  just: [centsOf(chord.ratios[1] / chord.ratios[0]), centsOf(chord.ratios[2] / chord.ratios[1])],
  label: chord.ratios.join(':'),
}));

export const DYADS = [
  ['m3', 6, 5, 300], ['M3', 5, 4, 400], ['P4', 4, 3, 500], ['TT', 7, 5, 600], ['P5', 3, 2, 700],
  ['m6', 8, 5, 800], ['M6', 5, 3, 900], ['h7', 7, 4, 1000], ['P8', 2, 1, 1200],
].map(([name, numerator, denominator, equalCents]) => ({
  name,
  ratios: [denominator, numerator],
  label: `${numerator}/${denominator}`,
  just: [centsOf(numerator / denominator)],
  et: [equalCents],
  about: `${numerator}/${denominator} against its 12-TET neighbour (${equalCents}¢)`,
}));

const CPU_SAMPLES = 56; // heatmap samples per side on the CPU fallback
const GPU_SAMPLES = 128; // and on the GPU, which is fast enough to redo every frame
export const SPAN_MIN = 2, SPAN_MAX = 300; // ¢ either side of the centre

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

// ---------------------------------------------------------------------------- drawing

const PALETTE = [
  [0.42, 0.98, 0.84], [0.13, 0.55, 0.86], [0.27, 0.19, 0.55], [0.8, 0.2, 0.44], [1.0, 0.66, 0.3],
];
function palette(position) {
  position = clamp(position || 0, 0, 1) * 4; // (NaN → 0)
  const i = Math.min(3, Math.floor(position));
  const blend = position - i;
  return PALETTE[i].map((channel, k) => Math.round((channel + (PALETTE[i + 1][k] - channel) * blend) * 255));
}

// n×n roughness values (row 0 = bottom) → colours on `image`, each map scaled to its own
// range. Non-finite values (a bad GPU readback) are treated as 0 rather than poisoning it.
export function tunerPadRenderHeatmap(values, size, image) {
  let low = Infinity, high = -Infinity;
  for (let i = 0; i < size * size; i++) {
    if (!Number.isFinite(values[i])) values[i] = 0;
    if (values[i] < low) low = values[i];
    if (values[i] > high) high = values[i];
  }
  if (image.width !== size) image.width = image.height = size;
  const context = image.getContext('2d');
  const pixels = context.createImageData(size, size);
  const range = high - low || 1;
  for (let j = 0; j < size; j++)
    for (let i = 0; i < size; i++) {
      const [red, green, blue] = palette((values[j * size + i] - low) / range);
      const offset = ((size - 1 - j) * size + i) * 4; // flip so +y is up
      pixels.data[offset] = red;
      pixels.data[offset + 1] = green;
      pixels.data[offset + 2] = blue;
      pixels.data[offset + 3] = 255;
    }
  context.putImageData(pixels, 0, 0);
}

// Everything drawn over the heatmap: 12-TET and just-ratio lines, the outer-interval
// diagonals (triads), the reference chord's ring / square, and the pin's crosshair.
// view: { width, height, bounds: [x0, x1, y0, y1] } in CSS pixels and axis units.
// mode 0: both axes in cents; mode 1: x in cents, y is log2(Hz), so only x gets lines.
export function tunerPadDrawOverlay(context, { width, height, bounds }, { mode, pin, reference }) {
  const [x0, x1, y0, y1] = bounds;
  const xOf = (x) => ((x - x0) / (x1 - x0)) * width;
  const yOf = (y) => height - ((y - y0) / (y1 - y0)) * height;
  context.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
  context.lineWidth = 1;

  const verticalLine = (x, style, dash, label, atTop) => {
    const pixelX = Math.round(xOf(x)) + 0.5;
    context.strokeStyle = style;
    context.setLineDash(dash);
    context.beginPath();
    context.moveTo(pixelX, 0);
    context.lineTo(pixelX, height);
    context.stroke();
    context.setLineDash([]);
    if (label) {
      context.fillStyle = style;
      context.textAlign = 'center';
      context.fillText(label, clamp(pixelX, 16, width - 16), atTop ? 11 : height - 4);
    }
  };
  const horizontalLine = (y, style, dash, label) => {
    const pixelY = Math.round(yOf(y)) + 0.5;
    context.strokeStyle = style;
    context.setLineDash(dash);
    context.beginPath();
    context.moveTo(0, pixelY);
    context.lineTo(width, pixelY);
    context.stroke();
    context.setLineDash([]);
    if (label) {
      context.fillStyle = style;
      context.textAlign = 'right';
      context.fillText(label, width - 3, clamp(pixelY - 3, 10, height - 3));
    }
  };

  // 12-TET lines
  const grey = 'rgba(225,230,240,0.55)';
  for (let k = Math.ceil(x0 / 100); k * 100 <= x1; k++) verticalLine(k * 100, grey, [2, 3], `${k * 100}`, false);
  if (mode === 0) for (let k = Math.ceil(y0 / 100); k * 100 <= y1; k++) horizontalLine(k * 100, grey, [2, 3], `${k * 100}`);

  // just-ratio lines (and the outer interval as a diagonal in triad mode)
  const gold = 'rgba(255,209,107,0.9)';
  for (const justInterval of JUST) {
    if (justInterval.cents >= x0 && justInterval.cents <= x1) verticalLine(justInterval.cents, gold, [], `${justInterval.p}/${justInterval.q}`, true);
    if (mode === 0 && justInterval.cents >= y0 && justInterval.cents <= y1) horizontalLine(justInterval.cents, gold, [], `${justInterval.p}/${justInterval.q}`);
  }
  if (mode === 0) {
    context.strokeStyle = 'rgba(255,209,107,0.45)';
    context.setLineDash([5, 4]);
    for (const justInterval of JUST) {
      const sum = justInterval.cents; // x + y = sum
      if (sum < x0 + y0 || sum > x1 + y1) continue;
      context.beginPath();
      context.moveTo(xOf(sum - y0), yOf(y0));
      context.lineTo(xOf(sum - y1), yOf(y1));
      context.stroke();
    }
    context.setLineDash([]);
  }

  // reference chord: just (ring) and 12-TET (square). In dyad mode they sit at the pin's register.
  if (reference) {
    const justY = mode === 0 ? reference.just[1] : pin?.y;
    const equalY = mode === 0 ? reference.et[1] : pin?.y;
    if (justY != null) {
      context.strokeStyle = '#ffd16b';
      context.lineWidth = 2;
      context.beginPath();
      context.arc(xOf(reference.just[0]), yOf(justY), 6, 0, Math.PI * 2);
      context.stroke();
      context.strokeStyle = '#e6e9f0';
      context.strokeRect(xOf(reference.et[0]) - 5, yOf(equalY) - 5, 10, 10);
      context.lineWidth = 1;
    }
  }

  // pin crosshair
  if (pin) {
    const pixelX = xOf(pin.x), pixelY = yOf(pin.y);
    context.strokeStyle = 'rgba(255,255,255,0.75)';
    context.beginPath();
    context.moveTo(pixelX, 0);
    context.lineTo(pixelX, height);
    context.moveTo(0, pixelY);
    context.lineTo(width, pixelY);
    context.stroke();
    context.fillStyle = '#fff';
    context.beginPath();
    context.arc(pixelX, pixelY, 4, 0, Math.PI * 2);
    context.fill();
    context.strokeStyle = '#090b0f';
    context.stroke();
  }
}

// ---------------------------------------------------------------------------- the pad

// The pad's state. Callbacks:
// region(xRange, yRange, size) -> size×size roughness values from the GPU, or null
// sample(x, y) -> roughness, the CPU fallback
// onDrag(x, y) while dragging; onGrab / onRelease bracket a drag
// onZoom(span) after the scroll wheel changes the zoom
// `span` (¢ either side of the centre) may be read; change it with tunerPadSetSpan.
export function createTunerPad(canvas, { region, sample, onDrag, onGrab, onRelease, onZoom }) {
  const heatmap = document.createElement('canvas');
  heatmap.width = heatmap.height = CPU_SAMPLES;
  const pad = {
    canvas,
    region,
    sample,
    onDrag,
    onGrab,
    onRelease,
    onZoom,
    // the view
    span: 25,
    mode: 0,
    center: { x: 0, y: 0 },
    // the heatmap and when it was made
    heatmap,
    cpuValues: new Float32Array(CPU_SAMPLES * CPU_SAMPLES),
    heatmapBounds: null, // view the heatmap was computed for
    key: '', // what the heatmap was computed for
    drawKey: '', // what the last drawing showed
    lastCompute: 0,
    // interaction
    pin: null, // last pin drawn, for double-click re-centring
    followed: null, // last pin tunerPadFollowPin reacted to
    dragging: false,
    panning: null, // the axis point grabbed by a middle-drag, while one lasts
  };
  tunerPadBind(pad);
  return pad;
}

// [x0, x1, y0, y1] in axis units; in mode 1 y is log2(Hz), so its half-height is in octaves
function boundsOf({ span, mode, center }) {
  const halfY = mode === 0 ? span : span / 1200;
  return [center.x - span, center.x + span, center.y - halfY, center.y + halfY];
}

export function tunerPadRecenter(pad, point) {
  pad.center = { x: point.x, y: point.y };
}

export function tunerPadSetSpan(pad, span) {
  pad.span = clamp(span, SPAN_MIN, SPAN_MAX);
}

// When the pin moves, keep it inside the middle 80% of the view (unless the user is
// dragging on the pad). Zooming away from a pin that stays put is left alone.
// A mode switch changes what the axes mean, so it always re-centres on the new pin.
export function tunerPadFollowPin(pad, point, mode) {
  if (mode !== pad.mode) {
    pad.mode = mode;
    pad.followed = null;
    if (point) tunerPadRecenter(pad, point);
  }
  if (pad.dragging || !point) return;
  if (pad.followed && pad.followed.x === point.x && pad.followed.y === point.y) return;
  pad.followed = { x: point.x, y: point.y };
  const [x0, x1, y0, y1] = boundsOf(pad);
  const marginX = (x1 - x0) * 0.1, marginY = (y1 - y0) * 0.1;
  if (point.x < x0 + marginX || point.x > x1 - marginX || point.y < y0 + marginY || point.y > y1 - marginY) tunerPadRecenter(pad, point);
}

// Recompute the heatmap when anything it depends on changed. On the GPU that's every
// frame it needs to; the CPU fallback is throttled because it takes tens of ms.
export function tunerPadUpdate(pad, mode, dependencies) {
  pad.mode = mode;
  const key = `${mode}|${pad.center.x}|${pad.center.y}|${pad.span}|${dependencies}`;
  if (key === pad.key) return;
  const now = performance.now();
  const view = boundsOf(pad);
  const [x0, x1, y0, y1] = view;
  let size = GPU_SAMPLES;
  let values = pad.region?.([x0, x1], [y0, y1], size);
  if (!values) {
    if (now - pad.lastCompute < 70) return;
    size = CPU_SAMPLES;
    values = pad.cpuValues;
    for (let j = 0; j < CPU_SAMPLES; j++)
      for (let i = 0; i < CPU_SAMPLES; i++) values[j * CPU_SAMPLES + i] = pad.sample(x0 + ((x1 - x0) * i) / (CPU_SAMPLES - 1), y0 + ((y1 - y0) * j) / (CPU_SAMPLES - 1));
  }
  pad.lastCompute = now;
  pad.key = key;
  pad.heatmapBounds = view;
  tunerPadRenderHeatmap(values, size, pad.heatmap);
}

// Draw the heatmap with the pin (point) and the reference chord over it; skipped when
// none of that, the view or the canvas size has changed since the last drawing.
export function tunerPadDraw(pad, point, reference) {
  const { canvas, mode, heatmap, heatmapBounds } = pad;
  pad.pin = point;
  const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
  const width = canvas.clientWidth, height = canvas.clientHeight;
  if (!width) return;
  const drawKey = [
    pad.key, heatmapBounds, boundsOf(pad), mode, point ? `${point.x},${point.y}` : '',
    reference ? `${reference.just},${reference.et}` : '', width, height, pixelRatio,
  ].join('|');
  if (drawKey === pad.drawKey) return;
  pad.drawKey = drawKey;
  if (canvas.width !== Math.round(width * pixelRatio)) canvas.width = Math.round(width * pixelRatio);
  if (canvas.height !== Math.round(height * pixelRatio)) canvas.height = Math.round(height * pixelRatio);
  const context = canvas.getContext('2d');
  context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  const view = boundsOf(pad);
  const [x0, x1, y0, y1] = view;
  const xOf = (x) => ((x - x0) / (x1 - x0)) * width;
  const yOf = (y) => height - ((y - y0) / (y1 - y0)) * height;
  // Place the heatmap where it was computed: on the throttled CPU fallback it can lag
  // the view mid-zoom, and then it scales with the view instead of lying about positions.
  context.clearRect(0, 0, width, height);
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  if (heatmapBounds) {
    const [imageLeft, imageRight, imageBottom, imageTop] = heatmapBounds;
    context.drawImage(heatmap, xOf(imageLeft), yOf(imageTop), xOf(imageRight) - xOf(imageLeft), yOf(imageBottom) - yOf(imageTop));
  }
  context.fillStyle = 'rgba(9,11,15,0.18)';
  context.fillRect(0, 0, width, height);
  tunerPadDrawOverlay(context, { width, height, bounds: view }, { mode, pin: point, reference });
}

// pointer position → axis units
function toAxis(pad, event) {
  const rect = pad.canvas.getBoundingClientRect();
  const fractionX = (event.clientX - rect.left) / rect.width, fractionY = 1 - (event.clientY - rect.top) / rect.height;
  const [x0, x1, y0, y1] = boundsOf(pad);
  return { x: x0 + (x1 - x0) * fractionX, y: y0 + (y1 - y0) * fractionY };
}

// Drag to move the pin, middle-drag to pan, double-click to re-centre on the pin, scroll
// to zoom.
function tunerPadBind(pad) {
  const { canvas } = pad;
  canvas.addEventListener('pointerdown', (event) => {
    if (pad.dragging || pad.panning) return;
    canvas.setPointerCapture(event.pointerId);
    if (event.button === 1) {
      event.preventDefault();
      pad.panning = toAxis(pad, event); // the axis point that stays under the pointer
      return;
    }
    pad.dragging = true;
    const point = toAxis(pad, event);
    pad.onDrag(point.x, point.y);
    pad.onGrab();
  });
  // Stops the browser's middle-click autoscroll on Windows and Linux.
  canvas.addEventListener('mousedown', (event) => {
    if (event.button === 1) event.preventDefault();
  });
  canvas.addEventListener('pointermove', (event) => {
    if (pad.panning) {
      const point = toAxis(pad, event);
      pad.center = { x: pad.center.x - (point.x - pad.panning.x), y: pad.center.y - (point.y - pad.panning.y) };
      return;
    }
    if (!pad.dragging) return;
    const point = toAxis(pad, event);
    pad.onDrag(point.x, point.y);
  });
  const endDrag = () => {
    pad.panning = null;
    if (!pad.dragging) return;
    pad.dragging = false;
    pad.onRelease();
  };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);
  canvas.addEventListener('lostpointercapture', endDrag);
  canvas.addEventListener('dblclick', () => {
    if (pad.pin) tunerPadRecenter(pad, pad.pin);
  });
  // Scroll to zoom about the pointer: the cents under it stay put. Trackpad pinches
  // arrive as ctrl+wheel with small deltas, so they get more gain.
  canvas.addEventListener(
    'wheel',
    (event) => {
      if (!claimWheel(event)) return;
      let delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
      if (event.deltaMode === 1) delta *= 16;
      else if (event.deltaMode === 2) delta *= 400;
      const zoom = Math.exp(clamp(delta * (event.ctrlKey ? 0.01 : 0.0015), -1, 1));
      const next = clamp(pad.span * zoom, SPAN_MIN, SPAN_MAX);
      if (next === pad.span) return;
      const point = toAxis(pad, event), scale = next / pad.span;
      pad.center = { x: point.x + (pad.center.x - point.x) * scale, y: point.y + (pad.center.y - point.y) * scale };
      pad.span = next;
      pad.onZoom?.(pad.span);
    },
    { passive: false }
  );
}
