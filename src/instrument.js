// Instrument builder: paint partial amplitudes and phases, drag partials in frequency,
// stretch / stiffen the series, or type a partial's numbers directly.
//
// - instrumentWrapPhase / instrumentAmpToUnit / instrumentUnitToAmp / instrumentStepAmp /
//   instrumentSpectrumRange / instrumentSpectrumX / instrumentSpectrumRatio: pure conversions
//   between values and screen units
// - instrumentDrawAmp / instrumentDrawPhase / instrumentDrawSpectrum / instrumentDrawWave:
//   pure drawing of each view
// - createInstrumentEditor: the editor's state (instrument, selection, hover), wired to the
//   DOM (presets, sliders, number fields, pointer handling)
// - instrumentEditorSetF0: act on an editor

import {
  MAX_PARTIALS, PRESETS, PRESET_GROUPS, applyPreset, baseRatio, partialRatio, centsOf,
} from './dissonance.js';
import { claimWheel } from './wheel.js';
import { COLOURS, colourAlpha } from './colours.js';

// what each part of the plots is drawn in; partials themselves are partialColour's
const PAINT = {
  ampGridLine: colourAlpha(COLOURS.grid, 0.12),
  phaseGridLine: colourAlpha(COLOURS.grid, 0.1), // ±90°
  phaseZeroLine: colourAlpha(COLOURS.grid, 0.3),
  harmonicLine: colourAlpha(COLOURS.grid, 0.1), // the spectrum's whole-number ratios
  octaveLine: colourAlpha(COLOURS.grid, 0.25), // … that are powers of two
  baseLine: colourAlpha(COLOURS.grid, 0.3), // the spectrum's axis
  zeroLine: colourAlpha(COLOURS.grid, 0.25), // the waveform's
  periodTick: colourAlpha(COLOURS.bright, 0.35),
  labelBack: colourAlpha(COLOURS.panel2, 0.75), // behind axis labels, over the bars
  labelText: colourAlpha(COLOURS.axis, 0.6),
  axisNumber: colourAlpha(COLOURS.axis, 0.55), // partial and harmonic numbers
  axisNumberLit: colourAlpha(COLOURS.white), // … of the hovered or picked partial
  columnHovered: colourAlpha(COLOURS.white, 0.05),
  columnPicked: colourAlpha(COLOURS.white, 0.03),
  readout: colourAlpha(COLOURS.bright), // the hovered partial's numbers
  handleHovered: colourAlpha(COLOURS.white),
  fundamental: colourAlpha(COLOURS.axis, 0.45), // the waveform's fundamental alone
  waveFillEdge: colourAlpha(COLOURS.mint, 0.22),
  waveFillMiddle: colourAlpha(COLOURS.mint, 0.02),
  wave: colourAlpha(COLOURS.mint),
};
const MONO = 'ui-monospace, SFMono-Regular, Menlo, monospace';
const SILENT = 0.002; // below this a partial is left out of the timbre
const DB_FLOOR = -54; // bottom of the dB scale (≈ SILENT)
const WHEEL_PX = 40; // accumulated trackpad delta per wheel step
const DEG = Math.PI / 180;
const DRAG_PX = 4; // pointer travel before a press on the bars / phases becomes a drag
const AMP_TOP = 14, AMP_BOT = 16; // amplitude plot margins
const PHASE_PAD = 6; // phase strip margin

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const toDb = (amp) => 20 * Math.log10(amp);
const fromDb = (decibels) => Math.pow(10, decibels / 20);
// degrees into [−180, 180]: values already in range stay put, others wrap into (−180, 180]
export const instrumentWrapPhase = (degrees) => {
  if (degrees >= -180.01 && degrees <= 180.01) return clamp(degrees, -180, 180); // (float32 π is a hair over 180°)
  const wrapped = ((((degrees + 180) % 360) + 360) % 360) - 180;
  return wrapped === -180 ? 180 : wrapped;
};
const offHarmonic = (ratio) => centsOf(ratio / Math.max(1, Math.round(ratio)));
// a partial's colour: blue when picked, amber when more than 8¢ off a harmonic, mint otherwise
const partialColour = (ratio, picked) => (picked ? COLOURS.pick : Math.abs(offHarmonic(ratio)) > 8 ? COLOURS.amber : COLOURS.mint);
const pointerDistance = (from, to) => Math.hypot(from.clientX - to.clientX, from.clientY - to.clientY);

// One wheel event → -1, 0 or +1 steps (up / away = +1), accumulating trackpad deltas.
function wheelSteps(event, state) {
  let delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
  if (event.deltaMode === 1) delta *= 16;
  else if (event.deltaMode === 2) delta *= 400;
  state.acc = (state.acc || 0) + delta;
  if (Math.abs(state.acc) < WHEEL_PX) return 0;
  const direction = state.acc < 0 ? 1 : -1;
  state.acc = 0;
  return direction;
}

function setupCanvas(canvas) {
  const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
  const width = canvas.clientWidth, height = canvas.clientHeight;
  if (canvas.width !== Math.round(width * pixelRatio)) canvas.width = Math.round(width * pixelRatio);
  if (canvas.height !== Math.round(height * pixelRatio)) canvas.height = Math.round(height * pixelRatio);
  const context = canvas.getContext('2d');
  context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  return { context, width, height };
}

// small axis label on a backing so bars underneath don't swallow it
function label(context, text, x, y) {
  const textWidth = context.measureText(text).width;
  const left = context.textAlign === 'left' ? x : x - textWidth;
  context.fillStyle = PAINT.labelBack;
  context.fillRect(left - 2, y - 8, textWidth + 3, 10);
  context.fillStyle = PAINT.labelText;
  context.fillText(text, x, y);
}

// bar geometry inside a column, shared by the amplitude bars and the phase strip
const barOf = (x, columnWidth) => ({ barX: x + Math.max(1, columnWidth * 0.14), barWidth: columnWidth - Math.max(2, columnWidth * 0.28) });

// ------------------------------------------------------------------ amplitude scale
// Painting works in "units" (0 = bottom, 1 = top) of whichever axis is showing, so the
// dB scale gives quiet partials real room.
export function instrumentAmpToUnit(amp, scale) {
  if (scale === 'lin') return amp;
  return amp < SILENT ? 0 : clamp((toDb(amp) - DB_FLOOR) / -DB_FLOOR, 0, 1);
}
export function instrumentUnitToAmp(unit, scale) {
  if (scale === 'lin') return unit < 0.02 ? 0 : clamp(unit, 0, 1);
  return unit < 0.015 ? 0 : fromDb(DB_FLOOR + clamp(unit, 0, 1) * -DB_FLOOR);
}

// one wheel / arrow step of amplitude: 0.01·k on the linear scale, k dB on the dB scale
export function instrumentStepAmp(amp, direction, size, scale) {
  if (scale === 'lin') {
    const increment = 0.01 * size;
    let value = clamp(+(Math.round(amp / increment) * increment + direction * increment).toFixed(4), 0, 1);
    if (Math.abs(value - amp) < increment / 2) value = clamp(+(value + direction * increment).toFixed(4), 0, 1); // was between grid steps
    return value < SILENT ? (direction > 0 ? SILENT : 0) : value;
  }
  if (amp < SILENT) return direction > 0 ? fromDb(DB_FLOOR) : 0;
  const decibels = toDb(amp);
  let next = Math.round(decibels / size) * size;
  if (Math.abs(next - decibels) < size / 2 || Math.sign(next - decibels) !== direction) next += direction * size;
  if (next < DB_FLOOR - 1e-9) return 0;
  return Math.min(1, fromDb(+next.toFixed(2)));
}

// ------------------------------------------------------------------ spectrum axis (log frequency)
// [log2 lo, log2 hi] covering every partial with some room
export function instrumentSpectrumRange(inst) {
  let lowest = 1, highest = 1;
  for (let k = 1; k <= inst.n; k++) {
    const ratio = partialRatio(k, inst);
    lowest = Math.min(lowest, ratio);
    highest = Math.max(highest, ratio);
  }
  return [Math.log2(Math.min(0.8, lowest * 0.85)), Math.log2(Math.max(8, highest * 1.25))];
}
export const instrumentSpectrumX = (ratio, width, [low, high]) => 6 + ((Math.log2(ratio) - low) / (high - low)) * (width - 12);
export const instrumentSpectrumRatio = (x, width, [low, high]) => Math.pow(2, low + ((x - 6) / (width - 12)) * (high - low));

// ------------------------------------------------------------------ drawing
// Bars on a linear or dB axis, one column per partial, with the hovered one read out.
export function instrumentDrawAmp(context, { width, height }, { inst, scale, hover, selected }) {
  const count = inst.n;
  context.clearRect(0, 0, width, height);
  const top = AMP_TOP, bottom = height - AMP_BOT, plotHeight = bottom - top;
  context.lineWidth = 1;
  context.font = `9px ${MONO}`;
  context.textAlign = 'right';
  const grid = scale === 'db' ? [-12, -24, -36, -48].map((decibels) => [(decibels - DB_FLOOR) / -DB_FLOOR, `${decibels}`]) : [0.25, 0.5, 0.75].map((fraction) => [fraction, '']);
  grid.push([1, '']);
  for (const [fraction, text] of grid) {
    const y = Math.round(bottom - fraction * plotHeight) + 0.5;
    context.strokeStyle = PAINT.ampGridLine;
    context.beginPath();
    context.moveTo(0, y);
    context.lineTo(width, y);
    context.stroke();
    if (text) label(context, text, width - 2, y - 2);
  }
  const columnWidth = width / count;
  for (let k = 1; k <= count; k++) {
    const amp = inst.amps[k - 1];
    const hovered = hover === k - 1, picked = selected === k - 1;
    const colour = partialColour(partialRatio(k, inst), picked);
    const x = (k - 1) * columnWidth;
    if (hovered || picked) {
      context.fillStyle = hovered ? PAINT.columnHovered : PAINT.columnPicked;
      context.fillRect(x, top, columnWidth, plotHeight);
    }
    const barHeight = Math.max(instrumentAmpToUnit(amp, scale) * plotHeight, 0);
    const gradient = context.createLinearGradient(0, bottom - barHeight, 0, bottom);
    gradient.addColorStop(0, colourAlpha(colour));
    gradient.addColorStop(1, colourAlpha(colour, 0.2));
    context.fillStyle = gradient;
    const { barX, barWidth } = barOf(x, columnWidth);
    context.fillRect(barX, bottom - barHeight, barWidth, barHeight);
    if (columnWidth > 17 || k === 1 || k % 4 === 0) {
      context.fillStyle = hovered || picked ? PAINT.axisNumberLit : PAINT.axisNumber;
      context.font = `10px ${MONO}`;
      context.textAlign = 'center';
      context.fillText(k, x + columnWidth / 2, height - 4);
    }
  }
  if (hover >= 0 && hover < count) {
    const k = hover + 1;
    const amp = inst.amps[k - 1];
    context.fillStyle = PAINT.readout;
    context.font = `11px ${MONO}`;
    context.textAlign = 'left';
    const level = amp < SILENT ? 'silent' : `amp ${amp.toFixed(3)}  ${toDb(amp).toFixed(1)} dB`;
    context.fillText(`partial ${k}  ×${partialRatio(k, inst).toFixed(3)}  ${level}`, 2, 10);
  }
}

// One column per partial, lined up with the bars: −180° at the bottom, +180° at the top.
export function instrumentDrawPhase(context, { width, height }, { inst, hover, selected }) {
  const count = inst.n;
  context.clearRect(0, 0, width, height);
  const padding = PHASE_PAD, plotHeight = height - 2 * padding, middle = padding + plotHeight / 2;
  const yOf = (degrees) => padding + (1 - (degrees + 180) / 360) * plotHeight;
  for (const degrees of [-90, 0, 90]) {
    context.strokeStyle = degrees ? PAINT.phaseGridLine : PAINT.phaseZeroLine;
    const y = Math.round(yOf(degrees)) + 0.5;
    context.beginPath();
    context.moveTo(0, y);
    context.lineTo(width, y);
    context.stroke();
  }
  const columnWidth = width / count;
  for (let i = 0; i < count; i++) {
    const degrees = instrumentWrapPhase(inst.phase[i] / DEG);
    const hovered = hover === i, picked = selected === i;
    const colour = partialColour(partialRatio(i + 1, inst), picked);
    const x = i * columnWidth;
    if (hovered || picked) {
      context.fillStyle = hovered ? PAINT.columnHovered : PAINT.columnPicked;
      context.fillRect(x, padding, columnWidth, plotHeight);
    }
    context.globalAlpha = inst.amps[i] >= SILENT ? 1 : 0.3;
    const { barX, barWidth } = barOf(x, columnWidth);
    const y = yOf(degrees);
    context.fillStyle = colourAlpha(colour, 0.4);
    context.fillRect(barX, Math.min(y, middle), barWidth, Math.abs(y - middle));
    context.fillStyle = colourAlpha(colour);
    context.fillRect(barX, y - 1, barWidth, 2);
    context.globalAlpha = 1;
  }
  context.font = `9px ${MONO}`;
  context.textAlign = 'left'; // left: partial 1 is usually at 0°, so these rarely cover a bar
  if (hover < 0) {
    label(context, '+180°', 2, padding + 8); // (the hover readout takes this corner)
    label(context, '−180°', 2, height - padding - 1);
  }
  if (hover >= 0 && hover < count) {
    const degrees = instrumentWrapPhase(inst.phase[hover] / DEG);
    const isNear = (target) => Math.abs(degrees - target) < 0.05;
    const shape = isNear(0) ? 'sine' : isNear(90) ? 'cosine' : Math.abs(Math.abs(degrees) - 180) < 0.05 ? 'inverted' : isNear(-90) ? '−cosine' : '';
    const magnitude = Math.abs(degrees).toFixed(Number.isInteger(+degrees.toFixed(1)) ? 0 : 1);
    context.fillStyle = PAINT.readout;
    context.font = `11px ${MONO}`;
    context.fillText(`partial ${hover + 1}  φ ${degrees >= 0 ? '+' : '−'}${magnitude}°${shape ? `  ${shape}` : ''}`, 2, 11);
  }
}

// Partials as stems on a log-frequency axis over faint harmonic ghosts (hover is 1-based,
// selected 0-based). Stem heights use the amplitude bars' scale (lin or dB), so the two views
// agree, but they are only a readout: what drags is the flat handle at each stem's foot,
// sliding along the axis like a slider thumb (arrows either side of the hovered one).
export function instrumentDrawSpectrum(context, { width, height }, { inst, range, scale, hover, selected }) {
  context.clearRect(0, 0, width, height);
  const top = 16, bottom = height - 16, plotHeight = bottom - top;
  const [low, high] = range;
  const xOf = (ratio) => instrumentSpectrumX(ratio, width, range);
  context.font = `10px ${MONO}`;
  context.textAlign = 'center';
  // harmonic ghosts
  for (let harmonic = 1; harmonic <= Math.pow(2, high); harmonic++) {
    if (Math.log2(harmonic) < low) continue;
    const isPowerOfTwo = (harmonic & (harmonic - 1)) === 0;
    const x = Math.round(xOf(harmonic)) + 0.5;
    context.strokeStyle = isPowerOfTwo ? PAINT.octaveLine : PAINT.harmonicLine;
    context.beginPath();
    context.moveTo(x, top);
    context.lineTo(x, bottom);
    context.stroke();
    if (isPowerOfTwo || (harmonic < 8 && harmonic !== 7)) {
      context.fillStyle = PAINT.axisNumber;
      context.fillText(harmonic, x, height - 4);
    }
  }
  context.strokeStyle = PAINT.baseLine;
  context.beginPath();
  context.moveTo(0, bottom + 0.5);
  context.lineTo(width, bottom + 0.5);
  context.stroke();
  // partials: stems (amplitude, read-only) standing on handles (frequency, draggable)
  for (let k = 1; k <= inst.n; k++) {
    const amp = inst.amps[k - 1];
    const ratio = partialRatio(k, inst);
    const x = xOf(ratio), y = bottom - instrumentAmpToUnit(amp, scale) * plotHeight;
    const hovered = hover === k;
    const colour = partialColour(ratio, k - 1 === selected);
    context.strokeStyle = colourAlpha(colour);
    context.globalAlpha = (amp > SILENT ? 1 : 0.35) * (hovered ? 1 : 0.8);
    context.lineWidth = hovered ? 2 : 1.5;
    context.beginPath();
    context.moveTo(x, bottom);
    context.lineTo(x, y);
    context.stroke();
    context.globalAlpha = 1;
    context.fillStyle = hovered ? PAINT.handleHovered : colourAlpha(colour);
    // wider than tall, so it reads as sliding sideways
    const handleWidth = hovered ? 12 : 9, handleHeight = hovered ? 5 : 4;
    context.beginPath();
    context.roundRect(x - handleWidth / 2, bottom - handleHeight / 2, handleWidth, handleHeight, 2);
    context.fill();
    if (hovered) {
      // ◂ ▸ either side: this moves along the axis
      const gap = handleWidth / 2 + 2;
      context.beginPath();
      context.moveTo(x - gap, bottom - 3.5);
      context.lineTo(x - gap - 4, bottom);
      context.lineTo(x - gap, bottom + 3.5);
      context.moveTo(x + gap, bottom - 3.5);
      context.lineTo(x + gap + 4, bottom);
      context.lineTo(x + gap, bottom + 3.5);
      context.fill();
    }
  }
  context.lineWidth = 1;
  if (hover > 0) {
    const ratio = partialRatio(hover, inst);
    const nearestHarmonic = Math.max(1, Math.round(ratio));
    const offset = centsOf(ratio / nearestHarmonic);
    context.fillStyle = PAINT.readout;
    context.textAlign = 'left';
    context.font = `11px ${MONO}`;
    context.fillText(`partial ${hover}  ×${ratio.toFixed(3)}  (${nearestHarmonic}${offset >= 0 ? '+' : '−'}${Math.abs(offset).toFixed(0)}¢)`, 2, 11);
  }
}

// Three periods of one note as the synth starts it: every partial a sine at its phase, summed.
export function instrumentDrawWave(context, { width, height }, { inst }) {
  context.clearRect(0, 0, width, height);
  const PERIODS = 3;
  const tick = Math.min(6, Math.round(height / 8)); // period tick length, which the wave stays clear of
  const left = 4, right = width - 4, middle = height / 2, amplitude = height / 2 - tick - 1;
  const parts = [];
  for (let k = 1; k <= inst.n; k++) {
    const amp = inst.amps[k - 1];
    if (amp > SILENT) parts.push({ r: partialRatio(k, inst), a: amp, ph: inst.phase[k - 1] });
  }
  const samples = Math.max(200, Math.round((right - left) * 2));
  const values = new Float32Array(samples + 1);
  let peak = 1e-9;
  for (let i = 0; i <= samples; i++) {
    const phase = 2 * Math.PI * PERIODS * (i / samples); // phase of the fundamental
    let y = 0;
    for (const part of parts) y += part.a * Math.sin(phase * part.r + part.ph);
    values[i] = y;
    peak = Math.max(peak, Math.abs(y));
  }
  const xOf = (i) => left + (i / samples) * (right - left);
  const yOf = (y) => middle - (y / peak) * amplitude;

  // zero line and period ticks
  context.strokeStyle = PAINT.zeroLine;
  context.beginPath();
  context.moveTo(left, Math.round(middle) + 0.5);
  context.lineTo(right, Math.round(middle) + 0.5);
  context.stroke();
  context.strokeStyle = PAINT.periodTick;
  for (let period = 1; period < PERIODS; period++) {
    const x = Math.round(left + (period / PERIODS) * (right - left)) + 0.5;
    context.beginPath();
    context.moveTo(x, 0);
    context.lineTo(x, tick);
    context.moveTo(x, height - tick);
    context.lineTo(x, height);
    context.stroke();
  }
  // the fundamental alone, at its share of the mix
  const fundamentalAmp = inst.amps[0] > SILENT ? inst.amps[0] : 0;
  if (fundamentalAmp && parts.length > 1) {
    const fundamentalRatio = partialRatio(1, inst);
    context.strokeStyle = PAINT.fundamental;
    context.setLineDash([2, 3]);
    context.beginPath();
    for (let i = 0; i <= samples; i++) {
      const y = yOf(fundamentalAmp * Math.sin(2 * Math.PI * PERIODS * (i / samples) * fundamentalRatio + inst.phase[0]));
      i ? context.lineTo(xOf(i), y) : context.moveTo(xOf(i), y);
    }
    context.stroke();
    context.setLineDash([]);
  }
  // the sum, filled towards zero
  const gradient = context.createLinearGradient(0, middle - amplitude, 0, middle + amplitude);
  gradient.addColorStop(0, PAINT.waveFillEdge);
  gradient.addColorStop(0.5, PAINT.waveFillMiddle);
  gradient.addColorStop(1, PAINT.waveFillEdge);
  context.beginPath();
  context.moveTo(xOf(0), middle);
  for (let i = 0; i <= samples; i++) context.lineTo(xOf(i), yOf(values[i]));
  context.lineTo(xOf(samples), middle);
  context.closePath();
  context.fillStyle = gradient;
  context.fill();
  context.beginPath();
  for (let i = 0; i <= samples; i++) i ? context.lineTo(xOf(i), yOf(values[i])) : context.moveTo(xOf(i), yOf(values[i]));
  context.strokeStyle = PAINT.wave;
  context.lineWidth = 1.25;
  context.stroke();
  context.lineWidth = 1;
}

// ------------------------------------------------------------------ the editor
const $ = (id) => document.getElementById(id);
const WAVE_TIP = $('wave-canvas').dataset.tip; // as written in the page, before the timing is added

// The editor's state. onChange(): the instrument was edited. onPreset(name): a preset was picked
// (after onChange). Read-only outside this module:
// inst (the instrument being edited) and selected (0-based partial picked for the number fields).
export function createInstrumentEditor(onChange, onPreset) {
  const editor = {
    onChange,
    onPreset,
    canvases: { amp: $('amp-canvas'), phase: $('phase-canvas'), spec: $('spec-canvas'), wave: $('wave-canvas') },
    inst: applyPreset('Sawtooth'),
    preset: 'Sawtooth', // highlighted preset: cleared by any edit
    base: 'Sawtooth', // last preset picked: what the Reset buttons return to
    group: null, // preset tab showing
    ampScale: localStorage.getItem('ampScale') === 'db' ? 'db' : 'lin',
    selected: 0,
    f0: 220, // root, only for the waveform's time labels
    hoverAmp: -1,
    hoverPhase: -1,
    hoverSpec: -1, // 1-based
    specRange: null, // spectrum axis, held still while a partial is dragged
  };
  buildPresets(editor);
  bindAmp(editor);
  bindPhase(editor);
  bindFields(editor);
  bindSpec(editor);
  bindControls(editor);
  const resizeObserver = new ResizeObserver(() => draw(editor));
  resizeObserver.observe(editor.canvases.amp);
  resizeObserver.observe(editor.canvases.phase);
  resizeObserver.observe(editor.canvases.wave); // it flexes with the header, not the panel body
  markDefaults(editor);
  sync(editor);
  return editor;
}

// The root frequency, for the waveform's time labels.
export function instrumentEditorSetF0(editor, frequency) {
  editor.f0 = frequency;
  paintWave(editor);
}

const rangeOf = (editor) => (editor.specRange ??= instrumentSpectrumRange(editor.inst));

// ---------------------------------------------------------------- drawing
function paintAmp({ canvases, inst, ampScale, hoverAmp, selected }) {
  const { context, width, height } = setupCanvas(canvases.amp);
  instrumentDrawAmp(context, { width, height }, { inst, scale: ampScale, hover: hoverAmp, selected });
}
function paintPhase({ canvases, inst, hoverPhase, selected }) {
  const { context, width, height } = setupCanvas(canvases.phase);
  instrumentDrawPhase(context, { width, height }, { inst, hover: hoverPhase, selected });
}
function paintSpec(editor) {
  const { context, width, height } = setupCanvas(editor.canvases.spec);
  instrumentDrawSpectrum(context, { width, height }, { inst: editor.inst, range: rangeOf(editor), scale: editor.ampScale, hover: editor.hoverSpec, selected: editor.selected });
}
function paintWave({ canvases, inst, f0 }) {
  const { context, width, height } = setupCanvas(canvases.wave);
  instrumentDrawWave(context, { width, height }, { inst });
  // the waveform sits in the panel header with no caption, so its tooltip carries the timing
  const tip = `${WAVE_TIP} Now: 3 periods = ${((3 / f0) * 1000).toFixed(1)} ms at ${Math.round(f0)} Hz.`;
  canvases.wave.dataset.tip = tip;
  canvases.wave.setAttribute('aria-description', tip);
}
function draw(editor) {
  syncFields(editor, document.activeElement);
  paintAmp(editor);
  paintPhase(editor);
  paintSpec(editor);
  paintWave(editor);
}

// After an edit: unlight the preset, redraw and tell the owner (controls: resync the sliders too).
function changed(editor, controls = false) {
  editor.preset = null;
  markPreset(editor);
  if (controls) syncControls(editor);
  draw(editor);
  editor.onChange();
}

// ---------------------------------------------------------------- presets
// Presets are grouped behind tabs so the list stays short at any panel width.
function load(editor, name) {
  editor.inst = applyPreset(name);
  editor.preset = editor.base = name;
  markDefaults(editor);
  sync(editor);
  editor.onChange();
  editor.onPreset?.(name);
}
function buildPresets(editor) {
  const tabs = $('preset-groups');
  for (const presetGroup of PRESET_GROUPS) {
    const tab = document.createElement('button');
    tab.textContent = presetGroup.name;
    tab.dataset.group = presetGroup.name;
    tab.dataset.tip = `${presetGroup.about} (${Object.keys(presetGroup.items).length} presets)`;
    tab.onclick = () => showGroup(editor, presetGroup.name);
    tabs.appendChild(tab);
  }
  showGroup(editor, PRESETS[editor.preset]?.group ?? PRESET_GROUPS[0].name);
}
function showGroup(editor, name) {
  editor.group = name;
  const box = $('presets');
  box.innerHTML = '';
  for (const presetName of Object.keys(PRESET_GROUPS.find((candidate) => candidate.name === name).items)) {
    const button = document.createElement('button');
    button.textContent = presetName;
    button.dataset.tip = PRESETS[presetName].info;
    button.dataset.tipClick = ''; // choosing a preset also shows what it is
    button.dataset.name = presetName;
    button.onclick = () => load(editor, presetName);
    box.appendChild(button);
  }
  markPreset(editor);
}
function markPreset({ preset, group }) {
  const activeGroup = PRESETS[preset]?.group;
  for (const button of document.querySelectorAll('#presets button')) button.classList.toggle('on', button.dataset.name === preset);
  for (const tab of document.querySelectorAll('#preset-groups button')) {
    tab.classList.toggle('on', tab.dataset.group === group);
    tab.classList.toggle('has-active', tab.dataset.group === activeGroup);
  }
}
// After a reset, light the preset again if nothing else differs from it.
function remark(editor) {
  const { inst, base } = editor;
  const reference = applyPreset(base);
  const same = (a, b) => Math.abs(a - b) < 1e-6;
  let matches = inst.n === reference.n && same(inst.stretch, reference.stretch) && same(inst.B, reference.B);
  for (let k = 0; matches && k < inst.n; k++) matches = same(inst.amps[k], reference.amps[k]) && same(inst.detune[k], reference.detune[k]) && same(inst.phase[k], reference.phase[k]);
  if (matches) {
    editor.preset = base;
    markPreset(editor);
  }
}
// The Reset buttons' explanations name the preset they go back to.
function resetTips({ base }) {
  $('reset-all').dataset.tip = `Undo every edit: back to the ${base} preset exactly as it loads.`;
  $('reset-detune').dataset.tip = `Put the tuning back to the ${base} preset's: per-partial detuning, octave stretch and stiffness. Amplitudes and partial count are kept.`;
  $('reset-levels').dataset.tip = `Put every partial's amplitude back to the ${base} preset's and phases (partials it doesn't have go silent), and the tilt slider to 1. Tuning and partial count are kept.`;
}
// Bring the whole widget in line with a newly loaded instrument.
function sync(editor) {
  resetTips(editor);
  // a preset applied from elsewhere (e.g. Reset → All) brings its group into view
  const presetGroup = PRESETS[editor.preset]?.group;
  if (presetGroup && presetGroup !== editor.group) showGroup(editor, presetGroup);
  markPreset(editor);
  syncControls(editor);
  editor.specRange = null;
  draw(editor);
}

// ---------------------------------------------------------------- sliders and buttons
function bindControls(editor) {
  const partialsInput = $('partials');
  partialsInput.max = MAX_PARTIALS;
  partialsInput.oninput = () => {
    const { inst } = editor;
    const previous = inst.n;
    inst.n = +partialsInput.value;
    for (let k = previous + 1; k <= inst.n; k++) if (!(inst.amps[k - 1] > 0)) inst.amps[k - 1] = 1 / k;
    editor.specRange = null;
    changed(editor, true);
  };
  const stretchInput = $('stretch');
  stretchInput.oninput = () => {
    editor.inst.stretch = Math.pow(2, +stretchInput.value / 1200);
    editor.specRange = null;
    changed(editor, true);
  };
  const stiffnessInput = $('inharm');
  stiffnessInput.oninput = () => {
    const value = +stiffnessInput.value;
    editor.inst.B = value === 0 ? 0 : Math.pow(10, -5 + value * 3.3);
    editor.specRange = null;
    changed(editor, true);
  };
  const tiltInput = $('tilt');
  tiltInput.oninput = () => {
    const { inst } = editor;
    const power = +tiltInput.value;
    for (let k = 1; k <= inst.n; k++) if (inst.amps[k - 1] > SILENT) inst.amps[k - 1] = Math.pow(k, -power);
    changed(editor, true);
  };
  const setTilt = (value) => {
    tiltInput.value = value;
    tiltInput.parentElement.querySelector('output').textContent = value.toFixed(2);
  };
  // The resets go back to the last preset picked, not to a fixed default.
  $('reset-detune').onclick = () => {
    const { inst } = editor;
    const reference = applyPreset(editor.base);
    inst.detune.set(reference.detune);
    inst.stretch = reference.stretch;
    inst.B = reference.B;
    editor.specRange = null;
    changed(editor, true);
    remark(editor);
  };
  $('reset-levels').onclick = () => {
    const { inst } = editor;
    const reference = applyPreset(editor.base);
    inst.amps.set(reference.amps);
    inst.phase.set(reference.phase);
    setTilt(1);
    changed(editor, true);
    remark(editor);
  };
  $('reset-all').onclick = () => {
    setTilt(1);
    load(editor, editor.base);
  };
  $('odd-only').onclick = () => {
    const { inst } = editor;
    for (let k = 2; k <= inst.n; k += 2) inst.amps[k - 1] = 0;
    changed(editor, true);
  };
  $('flatten').onclick = () => {
    const { inst } = editor;
    for (let k = 1; k <= inst.n; k++) inst.amps[k - 1] = 1;
    changed(editor, true);
  };
}
// Where the Partials, Octave stretch and Stiffness sliders sit for an instrument.
const sliderPositions = (inst) => ({ partials: inst.n, stretch: centsOf(inst.stretch), inharm: inst.B > 0 ? (Math.log10(inst.B) + 5) / 3.3 : 0 });
function syncControls({ inst }) {
  const positions = sliderPositions(inst);
  for (const [id, position] of Object.entries(positions)) $(id).value = position;
  $('partials-out').textContent = inst.n;
  $('stretch-out').textContent = `${Math.round(positions.stretch)}¢`;
  $('inharm-out').textContent = inst.B > 0 ? inst.B.toExponential(1) : '0';
}
// Double-clicking a slider (see wheel.js) returns it to the last preset picked, like the Reset buttons.
function markDefaults({ base }) {
  for (const [id, position] of Object.entries(sliderPositions(applyPreset(base)))) $(id).dataset.default = position;
}

// ---------------------------------------------------------------- bars and phases
// the partial (0-based) whose column is under the pointer
function columnAt({ inst }, canvas, event) {
  const rect = canvas.getBoundingClientRect();
  return clamp(Math.floor(((event.clientX - rect.left) / rect.width) * inst.n), 0, inst.n - 1);
}
function setScale(editor, scale) {
  editor.ampScale = scale;
  localStorage.setItem('ampScale', scale);
  for (const button of document.querySelectorAll('#amp-scale button')) button.classList.toggle('on', button.dataset.scale === scale);
  paintAmp(editor);
  paintSpec(editor);
}

// Shared pointer handling for the bars and the phase strip, one column per partial:
// a press picks a partial without changing it, a drag paints across columns from where
// the press was (interpolating any skipped), Shift-drag nudges one partial finely, and
// the wheel steps the partial under the pointer.
//   value(event) → the painted value at the pointer; put(i, value) stores one
//   lerp(from, to, fraction) → the value for a skipped column (default: linear)
//   fineStart(i) → the start value; fineAt(start, deltaY) → the value deltaY px of drag later
//   step(i, direction, shift) → stores one wheel step; setHover(i) / paint() for this view
function bindColumns(editor, canvas, { value, put, lerp = (from, to, fraction) => from + (to - from) * fraction, fineStart, fineAt, step, setHover, paint }) {
  let last = null, fine = null, press = null;
  const pickAt = (i) => {
    editor.selected = i;
    setHover(i);
  };
  const paintTo = (event) => {
    const column = columnAt(editor, canvas, event), painted = value(event);
    if (last && last.column !== column) {
      const direction = Math.sign(column - last.column);
      for (let i = last.column + direction; i !== column; i += direction) put(i, lerp(last.value, painted, (i - last.column) / (column - last.column)));
    }
    put(column, painted);
    last = { column, value: painted };
    pickAt(column);
    changed(editor);
  };
  canvas.addEventListener('pointerdown', (event) => {
    canvas.setPointerCapture(event.pointerId);
    last = fine = press = null;
    const column = columnAt(editor, canvas, event);
    pickAt(column);
    if (event.shiftKey) fine = { column, y: event.clientY, start: fineStart(column) };
    else press = { clientX: event.clientX, clientY: event.clientY };
    syncFields(editor);
    draw(editor);
  });
  canvas.addEventListener('pointermove', (event) => {
    if (!(event.buttons & 1)) {
      setHover(columnAt(editor, canvas, event));
      return paint();
    }
    if (fine) {
      put(fine.column, fineAt(fine.start, event.clientY - fine.y));
      return changed(editor);
    }
    // a click only picks the partial: painting starts once the pointer really moves
    if (press && pointerDistance(event, press) < DRAG_PX) return;
    if (press) paintTo(press);
    press = null;
    paintTo(event);
  });
  canvas.addEventListener('pointerup', () => (fine = press = null));
  canvas.addEventListener('pointerleave', () => {
    setHover(-1);
    paint();
  });
  const wheelState = {};
  canvas.addEventListener(
    'wheel',
    (event) => {
      if (!claimWheel(event)) return;
      const direction = wheelSteps(event, wheelState);
      if (!direction) return;
      const i = columnAt(editor, canvas, event);
      step(i, direction, event.shiftKey);
      pickAt(i);
      changed(editor);
    },
    { passive: false }
  );
}

function bindAmp(editor) {
  const canvas = editor.canvases.amp;
  const plotHeight = () => canvas.getBoundingClientRect().height - AMP_TOP - AMP_BOT;
  bindColumns(editor, canvas, {
    value: (event) => instrumentUnitToAmp(1 - (event.clientY - canvas.getBoundingClientRect().top - AMP_TOP) / plotHeight(), editor.ampScale),
    put: (i, amp) => (editor.inst.amps[i] = amp),
    fineStart: (i) => instrumentAmpToUnit(editor.inst.amps[i], editor.ampScale),
    // a tenth of the speed; unlike painting, it goes all the way to the floor
    fineAt: (startUnit, deltaY) => {
      const unit = clamp(startUnit - (deltaY / plotHeight()) * 0.1, 0, 1);
      const amp = editor.ampScale === 'lin' ? unit : fromDb(DB_FLOOR + unit * -DB_FLOOR);
      return amp < SILENT * 0.999 ? 0 : amp;
    },
    // 0.01 (lin) or 1 dB (dB) per notch; Shift for a tenth of that
    step: (i, direction, shift) => (editor.inst.amps[i] = instrumentStepAmp(editor.inst.amps[i], direction, shift ? 0.1 : 1, editor.ampScale)),
    setHover: (i) => (editor.hoverAmp = i),
    paint: () => paintAmp(editor),
  });
  for (const button of document.querySelectorAll('#amp-scale button')) button.onclick = () => setScale(editor, button.dataset.scale);
  setScale(editor, editor.ampScale);
}

function bindPhase(editor) {
  const canvas = editor.canvases.phase;
  const plotHeight = () => canvas.getBoundingClientRect().height - 2 * PHASE_PAD;
  const setDegrees = (i, degrees) => (editor.inst.phase[i] = degrees * DEG);
  bindColumns(editor, canvas, {
    value: (event) => {
      const degrees = clamp((1 - (event.clientY - canvas.getBoundingClientRect().top - PHASE_PAD) / plotHeight()) * 360 - 180, -180, 180);
      const snapped = Math.round(degrees / 45) * 45; // magnets at 0, ±45, ±90, …
      return Math.abs(degrees - snapped) < 6 ? snapped : Math.round(degrees);
    },
    put: setDegrees,
    lerp: (from, to, fraction) => Math.round(from + (to - from) * fraction),
    fineStart: (i) => editor.inst.phase[i] / DEG,
    fineAt: (startDegrees, deltaY) => Math.round(clamp(startDegrees - (deltaY / plotHeight()) * 36, -180, 180) * 10) / 10, // a tenth of the full range
    // 15° per notch, Shift for 1°
    step: (i, direction, shift) => {
      const increment = shift ? 1 : 15;
      const degrees = editor.inst.phase[i] / DEG;
      let next = Math.round(degrees / increment) * increment;
      if (Math.abs(next - degrees) < 1e-6 || Math.sign(next - degrees) !== direction) next += direction * increment;
      setDegrees(i, instrumentWrapPhase(next));
    },
    setHover: (i) => (editor.hoverPhase = i),
    paint: () => paintPhase(editor),
  });
  canvas.addEventListener('dblclick', (event) => {
    const i = columnAt(editor, canvas, event);
    setDegrees(i, 0);
    editor.selected = i;
    changed(editor);
  });
}

// ---------------------------------------------------------------- number fields
function bindFields(editor) {
  const ampInput = $('p-amp'), decibelInput = $('p-db'), phaseInput = $('p-phase'), ratioInput = $('p-ratio');
  const typed = (input) => input.value !== '' && isFinite(+input.value);
  const commit = () => {
    changed(editor);
    syncFields(editor, document.activeElement);
  };
  const setAmp = (amp) => (editor.inst.amps[editor.selected] = amp < SILENT ? 0 : amp);
  ampInput.addEventListener('input', () => {
    if (!typed(ampInput)) return;
    setAmp(clamp(+ampInput.value, 0, 1));
    commit();
  });
  decibelInput.addEventListener('input', () => {
    if (!typed(decibelInput)) return;
    setAmp(fromDb(Math.min(0, +decibelInput.value)));
    commit();
  });
  phaseInput.addEventListener('input', () => {
    if (!typed(phaseInput)) return;
    editor.inst.phase[editor.selected] = instrumentWrapPhase(+phaseInput.value) * DEG;
    commit();
  });
  // ratio: typed as text (fractions allowed), applied on Enter or when leaving the field
  const applyRatio = () => {
    const { inst, selected } = editor;
    const text = ratioInput.value.trim();
    const value = text.includes('/') ? text.split('/').reduce((quotient, divisor) => quotient / +divisor) : +text;
    if (!(value > 0) || !isFinite(value)) return syncFields(editor); // not a ratio: show the real one again
    const k = selected + 1;
    if (Math.abs(partialRatio(k, inst) - value) < 1e-9) return;
    inst.detune[selected] = centsOf(value / baseRatio(k, inst));
    editor.specRange = null;
    changed(editor);
  };
  ratioInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      applyRatio();
      syncFields(editor); // show what was applied, e.g. 7/4 → 1.75
      ratioInput.select();
    } else if (event.key === 'Escape') {
      syncFields(editor);
      ratioInput.blur();
    }
  });
  ratioInput.addEventListener('change', applyRatio);
  // a field left half-typed shows the real value again
  for (const input of [ampInput, decibelInput, phaseInput, ratioInput]) input.addEventListener('blur', () => syncFields(editor));
}
// fill the fields from the picked partial, leaving `keep` (the field being typed in) alone
function syncFields(editor, keep = null) {
  const { inst } = editor;
  const selected = (editor.selected = Math.min(editor.selected, inst.n - 1));
  const amp = inst.amps[selected];
  $('p-name').textContent = `Partial ${selected + 1}`;
  const fields = {
    'p-ratio': +partialRatio(selected + 1, inst).toFixed(4),
    'p-amp': +amp.toFixed(4),
    'p-db': amp < SILENT ? '' : +toDb(amp).toFixed(2),
    'p-phase': +instrumentWrapPhase(inst.phase[selected] / DEG).toFixed(1),
  };
  for (const [id, value] of Object.entries(fields)) {
    const input = $(id);
    if (input !== keep) input.value = value;
  }
  $('p-db').placeholder = amp < SILENT ? 'silent' : '';
}

// ---------------------------------------------------------------- spectrum
function bindSpec(editor) {
  const canvas = editor.canvases.spec;
  let dragged = 0, press = null; // drag: 1-based partial held
  const nearest = (event) => {
    const { inst } = editor;
    const rect = canvas.getBoundingClientRect();
    const x = event.clientX - rect.left;
    let best = -1, bestDistance = 12;
    for (let k = 1; k <= inst.n; k++) {
      const distance = Math.abs(instrumentSpectrumX(partialRatio(k, inst), rect.width, rangeOf(editor)) - x);
      if (distance < bestDistance || (distance === bestDistance && inst.amps[k - 1] > inst.amps[best - 1])) {
        bestDistance = distance;
        best = k;
      }
    }
    return best;
  };
  canvas.addEventListener('pointerdown', (event) => {
    const k = nearest(event);
    if (k < 0) return;
    canvas.setPointerCapture(event.pointerId);
    dragged = k;
    press = { clientX: event.clientX, clientY: event.clientY };
    if (k - 1 !== editor.selected) {
      editor.selected = k - 1;
      syncFields(editor);
    }
    rangeOf(editor); // hold the axis still while dragging
    draw(editor);
  });
  canvas.addEventListener('pointermove', (event) => {
    const { inst } = editor;
    const rect = canvas.getBoundingClientRect();
    if (dragged && event.buttons & 1) {
      if (press && pointerDistance(event, press) < DRAG_PX) return; // still a click
      press = null;
      let target = instrumentSpectrumRatio(event.clientX - rect.left, rect.width, rangeOf(editor));
      // gentle snap to integer harmonics
      const harmonic = Math.round(target);
      if (harmonic >= 1 && Math.abs(centsOf(target / harmonic)) < 6) target = harmonic;
      inst.detune[dragged - 1] = centsOf(target / baseRatio(dragged, inst)); // frequency only: the bars set loudness
      editor.hoverSpec = dragged;
      return changed(editor);
    }
    editor.hoverSpec = nearest(event);
    canvas.style.cursor = editor.hoverSpec > 0 ? 'ew-resize' : 'default';
    draw(editor);
  });
  canvas.addEventListener('pointerup', () => {
    dragged = 0;
    editor.specRange = null;
    draw(editor);
  });
  canvas.addEventListener('pointerleave', () => {
    editor.hoverSpec = -1;
    draw(editor);
  });
  canvas.addEventListener('dblclick', (event) => {
    const k = nearest(event);
    if (k < 0) return;
    editor.inst.detune[k - 1] = 0;
    editor.specRange = null;
    changed(editor);
  });
}
