// 2D dissonance curve for a dyad (Sethares-style), with ratio-labelled minima.
//
// - dyadCurveCompute: roughness across the interval range (DYAD_SAMPLES of it), and its
//   labelled minima
// - dyadCurveDraw: pure drawing; returns where the minima labels landed, for pressing
// - createDyadCurve: the curve's state (values, minima, hover / flash) and its pointer handling
// - dyadCurveUpdate / dyadCurveSetMarkers: act on a curve

import { chordDissonance, approxRatio, JUST } from './dissonance.js';
import { COLOURS, colourAlpha } from './colours.js';

export const DYAD_SAMPLES = 900; // samples across the range

// what each part of the plot is drawn in
const PAINT = {
  octaveLine: colourAlpha(COLOURS.axis, 0.3),
  semitoneLine: colourAlpha(COLOURS.axis, 0.1),
  axisNumber: colourAlpha(COLOURS.axis, 0.6),
  justTick: colourAlpha(COLOURS.gold, 0.55),
  // under the curve: warm where rough, fading to mint where smooth
  fillRough: colourAlpha(COLOURS.warm, 0.35),
  fillMiddle: colourAlpha(COLOURS.violet, 0.18),
  fillSmooth: colourAlpha(COLOURS.mint, 0.06),
  curve: colourAlpha(COLOURS.text),
  minimum: colourAlpha(COLOURS.gold),
  label: colourAlpha(COLOURS.gold), // a minimum's ratio
  labelUnnamed: colourAlpha(COLOURS.text, 0.6), // a minimum with no simple ratio: its cents
  labelHovered: colourAlpha(COLOURS.white),
  labelFlashed: colourAlpha(COLOURS.bg), // on the flash's gold
  labelBackHovered: colourAlpha(COLOURS.gold, 0.2),
  labelBackFlashed: colourAlpha(COLOURS.gold, 0.55),
  leader: colourAlpha(COLOURS.gold, 0.25), // from a label down to its minimum
  leaderLit: colourAlpha(COLOURS.gold, 0.8),
  hoverDot: colourAlpha(COLOURS.white),
};

// Roughness of root + upper note for upper notes 0…range cents above, normalised to its
// maximum, into `values` (length DYAD_SAMPLES). `roughness`, if given, holds those raw values already
// (computed on the GPU); otherwise they're computed here. Returns the local minima that stand
// out by at least 0.03 from their surroundings, each named by its nearest simple ratio.
export function dyadCurveCompute(timbre, f0, range, values, roughness = null) {
  if (roughness) values.set(roughness);
  else
    for (let i = 0; i < DYAD_SAMPLES; i++) {
      const interval = (i / (DYAD_SAMPLES - 1)) * range;
      values[i] = chordDissonance([f0, f0 * 2 ** (interval / 1200)], timbre);
    }
  let max = 0;
  for (let i = 0; i < DYAD_SAMPLES; i++) if (values[i] > max) max = values[i];
  for (let i = 0; i < DYAD_SAMPLES; i++) values[i] /= max || 1;

  const radius = 10;
  const minima = [];
  for (let i = 4; i < DYAD_SAMPLES; i++) {
    const value = values[i];
    let isMin = true, peak = 0;
    for (let k = Math.max(0, i - radius); k <= Math.min(DYAD_SAMPLES - 1, i + radius); k++) if (values[k] < value) isMin = false;
    if (!isMin) continue;
    for (let k = Math.max(0, i - 4 * radius); k <= Math.min(DYAD_SAMPLES - 1, i + 4 * radius); k++) peak = Math.max(peak, values[k]);
    if (peak - value < 0.03) continue;
    const cents = (i / (DYAD_SAMPLES - 1)) * range;
    minima.push({ cents, value, depth: peak - value, ratio: approxRatio(2 ** (cents / 1200), 12, 15) });
  }
  return minima;
}

// Plot geometry shared by drawing and hit-testing.
const frame = (width, height, range) => {
  const left = 4, right = width - 4, top = 30, bottom = height - 18;
  return { left, right, top, bottom, xOf: (cents) => left + (cents / range) * (right - left), yOf: (value) => bottom - value * (bottom - top) };
};

// Draws the curve with its grid, just-ratio ticks, minima labels, cursor markers and the
// hover dot. Returns the label boxes ({minimum, x0, x1, y0, y1} in CSS px) for click targets.
export function dyadCurveDraw(context, { width, height }, { values, range, minima, markers, hover, hoverLabel, flashed }) {
  context.clearRect(0, 0, width, height);
  const { left, right, top, bottom, xOf, yOf } = frame(width, height, range);

  // 12-TET grid
  context.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
  context.textAlign = 'center';
  context.lineWidth = 1;
  const step = range > 1300 ? 200 : 100;
  for (let cents = 0; cents <= range + 1; cents += 100) {
    const x = Math.round(xOf(cents)) + 0.5;
    context.strokeStyle = cents % 1200 === 0 ? PAINT.octaveLine : PAINT.semitoneLine;
    context.beginPath();
    context.moveTo(x, top - 6);
    context.lineTo(x, bottom);
    context.stroke();
    if (cents % step === 0) {
      context.fillStyle = PAINT.axisNumber;
      context.fillText(cents / 100, x, height - 5);
    }
  }
  // JI ticks
  context.strokeStyle = PAINT.justTick;
  for (const justInterval of JUST) {
    if (justInterval.cents > range) continue;
    const x = xOf(justInterval.cents);
    context.beginPath();
    context.moveTo(x, bottom);
    context.lineTo(x, bottom + 5);
    context.stroke();
  }

  // filled curve
  const gradient = context.createLinearGradient(0, top, 0, bottom);
  gradient.addColorStop(0, PAINT.fillRough);
  gradient.addColorStop(0.6, PAINT.fillMiddle);
  gradient.addColorStop(1, PAINT.fillSmooth);
  context.beginPath();
  context.moveTo(xOf(0), bottom);
  for (let i = 0; i < DYAD_SAMPLES; i++) context.lineTo(xOf((i / (DYAD_SAMPLES - 1)) * range), yOf(values[i]));
  context.lineTo(xOf(range), bottom);
  context.closePath();
  context.fillStyle = gradient;
  context.fill();
  context.beginPath();
  for (let i = 0; i < DYAD_SAMPLES; i++) {
    const x = xOf((i / (DYAD_SAMPLES - 1)) * range), y = yOf(values[i]);
    i ? context.lineTo(x, y) : context.moveTo(x, y);
  }
  context.strokeStyle = PAINT.curve;
  context.lineWidth = 1.25;
  context.stroke();
  context.lineWidth = 1;

  // minima labels, deepest first, skipping overlaps; each is a click target
  const placed = [];
  const hits = [];
  for (const minimum of [...minima].sort((a, b) => b.depth - a.depth)) {
    const x = xOf(minimum.cents), y = yOf(minimum.value);
    context.fillStyle = PAINT.minimum;
    context.beginPath();
    context.arc(x, y, 2.5, 0, Math.PI * 2);
    context.fill();
    const label = minimum.ratio ? `${minimum.ratio.p}/${minimum.ratio.q}` : `${Math.round(minimum.cents)}`;
    const labelWidth = context.measureText(label).width + 4;
    const labelX = Math.min(right - labelWidth / 2, Math.max(left + labelWidth / 2, x)); // keep edge labels whole
    const row = placed.filter((other) => Math.abs(other.x - labelX) < (other.width + labelWidth) / 2).length;
    if (row > 1) continue;
    const labelY = top - 12 + row * 11;
    placed.push({ x: labelX, width: labelWidth });
    const hovered = minimum === hoverLabel, lit = minimum === flashed;
    const box = { minimum, x0: labelX - labelWidth / 2 - 2, x1: labelX + labelWidth / 2 + 2, y0: labelY - 10, y1: labelY + 3 };
    hits.push(box);
    if (hovered || lit) {
      context.fillStyle = lit ? PAINT.labelBackFlashed : PAINT.labelBackHovered;
      context.beginPath();
      context.roundRect(box.x0, box.y0, box.x1 - box.x0, box.y1 - box.y0, 3);
      context.fill();
    }
    context.fillStyle = lit ? PAINT.labelFlashed : hovered ? PAINT.labelHovered : minimum.ratio ? PAINT.label : PAINT.labelUnnamed;
    context.fillText(label, labelX, labelY);
    context.strokeStyle = hovered || lit ? PAINT.leaderLit : PAINT.leader;
    context.beginPath();
    context.moveTo(x + 0.5, labelY + 3);
    context.lineTo(x + 0.5, y - 4);
    context.stroke();
    if (hovered || lit) {
      context.fillStyle = PAINT.minimum;
      context.beginPath();
      context.arc(x, y, 4, 0, Math.PI * 2);
      context.fill();
    }
  }

  // markers from the 3D cursor / pin
  for (const marker of markers) {
    if (marker.cents < 0 || marker.cents > range) continue;
    const x = Math.round(xOf(marker.cents)) + 0.5;
    context.strokeStyle = marker.color;
    context.setLineDash(marker.dash ? [3, 3] : []);
    context.beginPath();
    context.moveTo(x, top - 4);
    context.lineTo(x, bottom);
    context.stroke();
    context.setLineDash([]);
    context.fillStyle = marker.color;
    context.textAlign = 'left';
    context.fillText(marker.label, Math.min(x + 3, right - 30), bottom - 4);
    context.textAlign = 'center';
  }

  if (hover != null) {
    const i = Math.round((hover / range) * (DYAD_SAMPLES - 1));
    context.fillStyle = PAINT.hoverDot;
    context.beginPath();
    context.arc(xOf(hover), yOf(values[i]), 3, 0, Math.PI * 2);
    context.fill();
  }
  return hits;
}

// The curve's state. A press holds an interval until let go: onGrab(cents) on the press,
// onDrag(cents) as the pointer slides, onRelease() when it's let go. The interval is the one
// under the pointer, or exactly a minimum's over its label.
export function createDyadCurve(canvas, { onGrab, onDrag, onRelease }) {
  const curve = {
    canvas,
    onGrab,
    onDrag,
    onRelease,
    pointer: null, // id of the pointer holding an interval
    held: null, // the interval held, in cents
    values: new Float32Array(DYAD_SAMPLES),
    range: 1200,
    markers: [],
    minima: [],
    hover: null,
    hoverLabel: null, // minimum whose label is under the pointer
    flashed: null, // minimum whose label was just clicked
    flashTimer: 0,
    hits: [], // label boxes from the last draw, in CSS px
  };
  canvas.addEventListener('pointermove', (event) => {
    curve.hoverLabel = labelAt(curve, event);
    curve.hover = curve.hoverLabel ? curve.hoverLabel.cents : centsAt(curve, event);
    if (event.pointerId === curve.pointer) {
      const cents = pickedCents(curve, event);
      if (cents !== curve.held) curve.onDrag((curve.held = cents));
    }
    dyadCurvePaint(curve);
  });
  canvas.addEventListener('pointerleave', () => {
    curve.hover = curve.hoverLabel = null;
    dyadCurvePaint(curve);
  });
  canvas.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || curve.pointer !== null) return;
    canvas.setPointerCapture(event.pointerId); // keeps holding if the pointer slides off
    curve.pointer = event.pointerId;
    const label = labelAt(curve, event);
    if (label) dyadCurveFlash(curve, label);
    curve.onGrab((curve.held = pickedCents(curve, event)));
  });
  const letGo = (event) => {
    if (event.pointerId !== curve.pointer) return;
    curve.pointer = curve.held = null;
    curve.onRelease();
  };
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) canvas.addEventListener(type, letGo);
  canvas.addEventListener('contextmenu', (event) => event.preventDefault()); // a long press is a hold
  new ResizeObserver(() => dyadCurvePaint(curve)).observe(canvas);
  return curve;
}

// Recompute for a new timbre, root or interval range, and redraw.
export function dyadCurveUpdate(curve, timbre, f0, range, roughness = null) {
  curve.range = range;
  curve.minima = dyadCurveCompute(timbre, f0, range, curve.values, roughness);
  dyadCurvePaint(curve);
}

// markers: [{ cents, color, label, dash? }] from the 3D cursor / pin
export function dyadCurveSetMarkers(curve, markers) {
  curve.markers = markers;
  dyadCurvePaint(curve);
}

// Size the canvas for the display and draw the curve's current state onto it.
function dyadCurvePaint(curve) {
  const { canvas } = curve;
  const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
  const width = canvas.clientWidth, height = canvas.clientHeight;
  if (!width) return;
  if (canvas.width !== Math.round(width * pixelRatio)) canvas.width = Math.round(width * pixelRatio);
  if (canvas.height !== Math.round(height * pixelRatio)) canvas.height = Math.round(height * pixelRatio);
  const context = canvas.getContext('2d');
  context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  curve.hits = dyadCurveDraw(context, { width, height }, curve);
}

// the minimum whose label is under the pointer, or null
function labelAt({ canvas, hits }, event) {
  const rect = canvas.getBoundingClientRect();
  const x = event.clientX - rect.left, y = event.clientY - rect.top;
  return hits.find((box) => x >= box.x0 && x <= box.x1 && y >= box.y0 && y <= box.y1)?.minimum ?? null;
}

// the interval under the pointer, in cents
function centsAt({ canvas, range }, event) {
  const rect = canvas.getBoundingClientRect();
  return Math.min(1, Math.max(0, (event.clientX - rect.left - 4) / (rect.width - 8))) * range;
}

// The interval a pointer picks: a label's minimum, or the one under it.
const pickedCents = (curve, event) => labelAt(curve, event)?.cents ?? centsAt(curve, event);

// light a pressed label briefly
function dyadCurveFlash(curve, label) {
  curve.flashed = label;
  clearTimeout(curve.flashTimer);
  curve.flashTimer = setTimeout(() => {
    curve.flashed = null;
    dyadCurvePaint(curve);
  }, 450);
  dyadCurvePaint(curve);
}
