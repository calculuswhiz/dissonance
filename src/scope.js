// A small live view of what the synth sends to the speakers: the waveform (oscilloscope) or
// its spectrum, one at a time. While nothing sounds, it freezes as a flat line and stops redrawing.
//
// - scopeDrawWave / scopeDrawSpectrum: pure drawing of one frame
// - createScope: the view's state (its canvas, which view, the analyser once there is audio)
// - scopeToggle: switch between the two views
// - scopeUpdate: per-frame update, tapping the synth's output when it has one

import { COLOURS, colourAlpha } from './colours.js';

const FFT_SIZE = 8192; // fine enough to tell low notes apart (about 6 Hz a bin at 48 kHz)
const WAVE_SAMPLES = 1024; // samples shown, about 21 ms at 48 kHz
const SILENT = 1e-4; // peak level (−80 dB) below which the output counts as silent
export const SCOPE_LOW = 30, SCOPE_HIGH = 16000; // spectrum range, Hz (log scale)
export const SCOPE_FLOOR = -100, SCOPE_CEILING = -20; // spectrum range, dB

const PAINT = {
  idle: colourAlpha(COLOURS.axis, 0.45), // the flat line while silent
  wave: colourAlpha(COLOURS.mint),
  spectrum: colourAlpha(COLOURS.gold),
  spectrumFill: colourAlpha(COLOURS.gold, 0.18),
  middle: colourAlpha(COLOURS.grid, 0.2), // the waveform's zero line
};

// Size a canvas for the display; null when it isn't shown.
function prepare(canvas) {
  const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
  const width = canvas.clientWidth, height = canvas.clientHeight;
  if (!width || !height) return null;
  if (canvas.width !== Math.round(width * pixelRatio)) canvas.width = Math.round(width * pixelRatio);
  if (canvas.height !== Math.round(height * pixelRatio)) canvas.height = Math.round(height * pixelRatio);
  const context = canvas.getContext('2d');
  context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  context.clearRect(0, 0, width, height);
  return { context, width, height };
}

// samples: the latest output, or null for the flat line. gain: how much to enlarge it.
export function scopeDrawWave(context, { width, height }, samples, gain = 1) {
  const middle = height / 2;
  context.lineWidth = 1.25;
  if (!samples) {
    context.strokeStyle = PAINT.idle;
    context.beginPath();
    context.moveTo(2, Math.round(middle) + 0.5);
    context.lineTo(width - 2, Math.round(middle) + 0.5);
    context.stroke();
    return;
  }
  context.strokeStyle = PAINT.middle;
  context.lineWidth = 1;
  context.beginPath();
  context.moveTo(0, Math.round(middle) + 0.5);
  context.lineTo(width, Math.round(middle) + 0.5);
  context.stroke();
  // start at a rising zero crossing, so a steady tone stands still instead of crawling
  let start = 0;
  for (let i = 1; i < samples.length - WAVE_SAMPLES; i++)
    if (samples[i - 1] < 0 && samples[i] >= 0) {
      start = i;
      break;
    }
  const count = Math.min(WAVE_SAMPLES, samples.length - start);
  const amplitude = middle - 2;
  context.strokeStyle = PAINT.wave;
  context.lineWidth = 1.25;
  context.beginPath();
  for (let i = 0; i < count; i++) {
    const x = 1 + (i / (count - 1)) * (width - 2);
    const y = middle - Math.max(-1, Math.min(1, samples[start + i] * gain)) * amplitude;
    i ? context.lineTo(x, y) : context.moveTo(x, y);
  }
  context.stroke();
}

// decibels: the analyser's spectrum (dB per bin), or null for the flat line. binWidth: Hz a bin.
export function scopeDrawSpectrum(context, { width, height }, decibels, binWidth) {
  const bottom = height - 1.5;
  context.lineWidth = 1.25;
  if (!decibels) {
    context.strokeStyle = PAINT.idle;
    context.beginPath();
    context.moveTo(2, Math.round(bottom) + 0.5);
    context.lineTo(width - 2, Math.round(bottom) + 0.5);
    context.stroke();
    return;
  }
  const yOf = (level) => bottom - Math.max(0, Math.min(1, (level - SCOPE_FLOOR) / (SCOPE_CEILING - SCOPE_FLOOR))) * (bottom - 1);
  // one point per pixel column: the loudest bin under it, so narrow peaks don't vanish
  const points = [];
  for (let x = 0; x < width; x++) {
    const low = SCOPE_LOW * Math.pow(SCOPE_HIGH / SCOPE_LOW, x / width);
    const high = SCOPE_LOW * Math.pow(SCOPE_HIGH / SCOPE_LOW, (x + 1) / width);
    const first = Math.max(0, Math.floor(low / binWidth)), last = Math.min(decibels.length - 1, Math.max(first, Math.floor(high / binWidth)));
    let loudest = -Infinity;
    for (let bin = first; bin <= last; bin++) loudest = Math.max(loudest, decibels[bin]);
    points.push(yOf(loudest));
  }
  context.beginPath();
  context.moveTo(0, bottom);
  for (const [x, y] of points.entries()) context.lineTo(x + 0.5, y);
  context.lineTo(width, bottom);
  context.closePath();
  context.fillStyle = PAINT.spectrumFill;
  context.fill();
  context.beginPath();
  for (const [x, y] of points.entries()) x ? context.lineTo(x + 0.5, y) : context.moveTo(x + 0.5, y);
  context.strokeStyle = PAINT.spectrum;
  context.stroke();
}

// The view's state. canvas: where to draw. view: 'wave' or 'spectrum', the one shown.
export function createScope(canvas, view = 'wave') {
  return {
    canvas,
    view,
    source: null, // the node tapped (the synth's output), to notice when the synth remakes it
    analyser: null,
    samples: new Float32Array(FFT_SIZE),
    decibels: new Float32Array(FFT_SIZE / 2),
    gain: 1, // the waveform's display gain, eased so it doesn't pump
    silent: null, // whether the last drawing was the flat line (null: redraw at the next update)
    width: 0, // canvas width last drawn at, to redraw the flat line after a resize
  };
}

// Switch between the waveform and the spectrum.
export function scopeToggle(scope) {
  scope.view = scope.view === 'wave' ? 'spectrum' : 'wave';
  scope.silent = null; // so a frozen view redraws as the other's flat line
}

// Call every frame. Draws while sound comes through; draws the flat line once when it stops.
export function scopeUpdate(scope, synth) {
  const { canvas } = scope;
  if (!canvas.clientWidth) return; // not shown in this layout
  // tap the output once there is one, and again if the synth remade its audio graph
  if (synth.output && synth.output !== scope.source) {
    scope.analyser = synth.output.context.createAnalyser();
    scope.analyser.fftSize = FFT_SIZE;
    scope.analyser.smoothingTimeConstant = 0.6;
    synth.output.connect(scope.analyser);
    scope.source = synth.output;
  }
  let peak = 0;
  if (scope.analyser && synth.context?.state === 'running') {
    scope.analyser.getFloatTimeDomainData(scope.samples);
    for (const sample of scope.samples) peak = Math.max(peak, Math.abs(sample));
  }
  const silent = peak < SILENT;
  if (silent && scope.silent && canvas.clientWidth === scope.width) return; // frozen
  scope.silent = silent;
  scope.width = canvas.clientWidth;
  const frame = prepare(canvas);
  if (!frame) return;
  if (scope.view === 'wave') {
    // fill most of the height whatever the volume, rising at once and falling back gently
    const target = 0.9 / Math.max(peak, 0.02);
    scope.gain = target < scope.gain ? target : scope.gain + (target - scope.gain) * 0.05;
    scopeDrawWave(frame.context, frame, silent ? null : scope.samples, scope.gain);
  } else {
    if (!silent) scope.analyser.getFloatFrequencyData(scope.decibels);
    scopeDrawSpectrum(frame.context, frame, silent ? null : scope.decibels, scope.analyser?.context.sampleRate / FFT_SIZE);
  }
}
