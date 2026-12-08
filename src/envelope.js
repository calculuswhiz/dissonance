// Envelope view for the Envelope section: how loud each partial of a clicked note is over time
// (held for SYNTH_CLICK_HOLD, then released) for the current attack / decay / sustain /
// release / damping / volume, mirroring the synth's own maths.
//
// - envelopeAmp / envelopeSpan / envelopeHeadTime: the envelope maths
// - envelopeDraw: pure drawing of one note's envelope, with playheads
// - createEnvelopeView: the view's state, hooked to the synth and the canvas size
// - envelopeViewUpdate: per-frame update of a view, redrawing only when something changed

import { synthDecayTau, synthHeldLevel, SYNTH_CLICK_HOLD } from './audio.js';
import { COLOURS, colourAlpha, colourMix } from './colours.js';

const MAX_LINES = 10;

// what each part of the graph is drawn in (each partial's line is mint → amber, low → high)
const PAINT = {
  gridLine: colourAlpha(COLOURS.grid, 0.12),
  timeNumber: colourAlpha(COLOURS.axis, 0.6),
  levelNumber: colourAlpha(COLOURS.axis, 0.5),
  referenceLine: colourAlpha(COLOURS.grid, 0.25), // the −60 dB floor and the volume level
  fillTop: colourAlpha(COLOURS.mint, 0.28), // under the summed envelope
  fillBottom: colourAlpha(COLOURS.mint, 0.02),
  total: colourAlpha(COLOURS.text), // the summed envelope
  markLine: colourAlpha(COLOURS.gold, 0.55), // attack end, release, −60 dB
  markLabel: colourAlpha(COLOURS.gold),
  playhead: colourAlpha(COLOURS.white, 0.7),
  playheadDot: colourAlpha(COLOURS.white),
};

// When a clicked note is released, in seconds from its start (never during the attack).
const releaseTimeOf = ({ attack }) => Math.max(attack, SYNTH_CLICK_HOLD);

// Amplitude of a partial with this ratio at `time` seconds into a clicked note, before
// amp/volume scaling, for synth parameters { attack, decay, sustain, release, damping }.
export function envelopeAmp(params, time, ratio) {
  const decayTau = synthDecayTau(params, ratio);
  const releaseAt = releaseTimeOf(params);
  if (time < releaseAt) return synthHeldLevel(params, time, decayTau);
  const releaseTau = synthDecayTau({ decay: params.release, damping: params.damping }, ratio);
  return synthHeldLevel(params, releaseAt, decayTau) * Math.exp(-(time - releaseAt) / releaseTau);
}

// When the fundamental of a clicked note has faded by 60 dB: during the decay, if nothing is
// sustained and it gets there before the release, otherwise partway down the release.
const silentAt = (params) => {
  const releaseAt = releaseTimeOf(params);
  const held = synthHeldLevel(params, releaseAt, params.decay / 6.9);
  if (held <= 1e-3) return params.attack + params.decay * Math.log(1e3) / 6.9;
  return releaseAt + params.release * Math.max(0, 1 + (20 * Math.log10(held)) / 60);
};

// Seconds shown: a little past the fundamental's −60 dB point.
export const envelopeSpan = (params) => Math.max(0.5, silentAt(params) * 1.08);

// Where a playhead { start, note, index } is on the envelope, in seconds: it runs through the
// attack and decay while the note is held, waits at the release mark if it is held longer than a
// click, and runs down the release once the note is let go.
export function envelopeHeadTime(params, { start, note, index }, now) {
  const elapsed = (now - start) / 1000;
  const releaseAt = releaseTimeOf(params);
  const released = note.releases[index];
  if (released === null || now < released) return Math.min(elapsed, releaseAt);
  return releaseAt + (now - released) / 1000;
}

// timbre: { ratios, amps, count }; params: the synth's parameters (attack … volume, see createSynth);
// heads: playheads { start (performance.now() ms), note (from synthNoteOn) } of notes sounding
// now; now: the current time.
export function envelopeDraw(context, { width, height }, { timbre, params, heads, now }) {
  context.clearRect(0, 0, width, height);
  const { attack, release, volume } = params;
  const duration = envelopeSpan(params);
  const left = 6, right = width - 6, top = 16, bottom = height - 15;
  const xOf = (time) => left + (time / duration) * (right - left);
  // decibel axis (0 dB at the top, −60 dB at the bottom): exponential decays become straight lines
  const FLOOR = 60;
  const yOf = (amp) => {
    const decibels = 20 * Math.log10(Math.max(amp, 1e-9));
    return bottom - Math.min(1, Math.max(0, (decibels + FLOOR) / FLOOR)) * (bottom - top);
  };
  const samples = 160;
  context.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';

  // time grid
  const step = duration > 8 ? 2 : duration > 2.5 ? 1 : duration > 1 ? 0.5 : 0.1;
  context.textAlign = 'center';
  for (let time = 0; time <= duration + 1e-6; time += step) {
    const x = Math.round(xOf(time)) + 0.5;
    context.strokeStyle = PAINT.gridLine;
    context.beginPath();
    context.moveTo(x, top);
    context.lineTo(x, bottom);
    context.stroke();
    context.fillStyle = PAINT.timeNumber;
    context.fillText(step < 1 ? `${+time.toFixed(1)}s` : `${time}s`, Math.min(right - 10, Math.max(left + 8, x)), height - 3);
  }
  // level grid every 20 dB
  context.textAlign = 'right';
  for (const decibels of [-20, -40]) {
    const y = Math.round(yOf(Math.pow(10, decibels / 20))) + 0.5;
    context.strokeStyle = PAINT.gridLine;
    context.beginPath();
    context.moveTo(left, y);
    context.lineTo(right, y);
    context.stroke();
    context.fillStyle = PAINT.levelNumber;
    context.fillText(`${decibels} dB`, right, y - 2);
  }
  // floor and volume reference lines
  context.strokeStyle = PAINT.referenceLine;
  context.beginPath();
  context.moveTo(left, bottom + 0.5);
  context.lineTo(right, bottom + 0.5);
  context.stroke();
  context.setLineDash([2, 3]);
  context.beginPath();
  context.moveTo(left, Math.round(yOf(volume)) + 0.5);
  context.lineTo(right, Math.round(yOf(volume)) + 0.5);
  context.stroke();
  context.setLineDash([]);

  // partials, normalised so the summed envelope peaks at the volume level
  let sum = 0;
  for (let i = 0; i < timbre.count; i++) sum += timbre.amps[i];
  sum = sum || 1;
  const parts = [];
  for (let i = 0; i < timbre.count; i++) parts.push({ ratio: timbre.ratios[i], amp: (timbre.amps[i] / sum) * volume });

  // total envelope (filled)
  const total = (time) => parts.reduce((level, partial) => level + partial.amp * envelopeAmp(params, time, partial.ratio), 0);
  const gradient = context.createLinearGradient(0, top, 0, bottom);
  gradient.addColorStop(0, PAINT.fillTop);
  gradient.addColorStop(1, PAINT.fillBottom);
  context.beginPath();
  context.moveTo(xOf(0), bottom);
  for (let i = 0; i <= samples; i++) {
    const time = (i / samples) * duration;
    context.lineTo(xOf(time), yOf(total(time)));
  }
  context.lineTo(xOf(duration), bottom);
  context.closePath();
  context.fillStyle = gradient;
  context.fill();

  // strongest partials as individual lines, mint (low) → amber (high)
  const shown = parts
    .map((partial, i) => ({ ...partial, i }))
    .sort((a, b) => b.amp - a.amp)
    .slice(0, MAX_LINES)
    .sort((a, b) => a.ratio - b.ratio);
  const maxRatio = Math.max(...shown.map((partial) => partial.ratio), 1.0001);
  for (const partial of shown) {
    const blend = Math.log(partial.ratio) / Math.log(maxRatio);
    context.strokeStyle = colourAlpha(colourMix(COLOURS.mint, COLOURS.amber, Math.max(0, Math.min(1, blend))), 0.8);
    context.beginPath();
    for (let i = 0; i <= samples; i++) {
      const time = (i / samples) * duration;
      const y = yOf(partial.amp * envelopeAmp(params, time, partial.ratio));
      i ? context.lineTo(xOf(time), y) : context.moveTo(xOf(time), y);
    }
    context.stroke();
  }
  // summed envelope outline
  context.strokeStyle = PAINT.total;
  context.lineWidth = 1.25;
  context.beginPath();
  for (let i = 0; i <= samples; i++) {
    const time = (i / samples) * duration;
    const y = yOf(total(time));
    i ? context.lineTo(xOf(time), y) : context.moveTo(xOf(time), y);
  }
  context.stroke();
  context.lineWidth = 1;

  // attack end, release and the fundamental's −60 dB point
  const mark = (time, label, align) => {
    const x = Math.round(xOf(time)) + 0.5;
    context.strokeStyle = PAINT.markLine;
    context.setLineDash([3, 3]);
    context.beginPath();
    context.moveTo(x, top - 2);
    context.lineTo(x, bottom);
    context.stroke();
    context.setLineDash([]);
    context.fillStyle = PAINT.markLabel;
    // a label that would run off the edge goes on the mark's other side
    const labelWidth = context.measureText(label).width;
    if (align === 'left' && x + 3 + labelWidth > width) align = 'right';
    else if (align === 'right' && x - 3 - labelWidth < 0) align = 'left';
    context.textAlign = align;
    context.fillText(label, align === 'left' ? x + 3 : x - 3, top - 4);
  };
  if (xOf(attack) - left > 3) mark(attack, `A ${Math.round(attack * 1000)}ms`, 'left');
  const releaseAt = releaseTimeOf(params), silent = silentAt(params);
  // (when the note has already faded, the release changes nothing, so it isn't marked)
  if (releaseAt < silent) mark(releaseAt, `R ${release < 1 ? `${Math.round(release * 1000)}ms` : `${release.toFixed(1)}s`}`, 'left');
  // its label would run into the release's when they are close
  if (releaseAt >= silent || xOf(silent) - xOf(releaseAt) > 110) mark(silent, `−60 dB ${silent.toFixed(1)}s`, 'right');

  // playheads for notes currently sounding
  for (const head of heads) {
    const time = envelopeHeadTime(params, head, now);
    if (time < 0 || time > duration) continue;
    const x = xOf(time);
    context.strokeStyle = PAINT.playhead;
    context.beginPath();
    context.moveTo(x, top);
    context.lineTo(x, bottom);
    context.stroke();
    context.fillStyle = PAINT.playheadDot;
    context.beginPath();
    context.arc(x, yOf(total(time)), 3, 0, Math.PI * 2);
    context.fill();
  }
}

// The view's state: the canvas and synth it shows, the timbre last drawn, the playheads
// ({ start, note }, one per note started) and what the last drawing depended on.
// synth: its parameters (synth.params) are read, and synth.onNote is hooked for the playheads.
export function createEnvelopeView(canvas, synth) {
  const view = { canvas, synth, timbre: null, heads: [], key: '', hadHeads: false };
  synth.onNote = (note) => note.starts.forEach((start, index) => view.heads.push({ start, note, index }));
  new ResizeObserver(() => (view.key = '')).observe(canvas);
  return view;
}

// Call every frame; redraws only when something changed or a playhead is moving.
export function envelopeViewUpdate(view, timbre, f0, version) {
  view.timbre = timbre;
  const params = view.synth.params;
  const duration = envelopeSpan(params);
  const now = performance.now();
  view.heads = view.heads.filter((head) => !head.note.stopped && envelopeHeadTime(params, head, now) < duration);
  const key = `${version}|${f0}|${params.attack}|${params.decay}|${params.sustain}|${params.release}|${params.damping}|${params.volume}|${view.canvas.clientWidth}`;
  if (key === view.key && !view.heads.length && !view.hadHeads) return;
  view.hadHeads = view.heads.length > 0;
  view.key = key;
  envelopeViewPaint(view, now);
}

// Size the canvas for the display and draw the view's current state onto it.
function envelopeViewPaint({ canvas, synth, timbre, heads }, now) {
  if (!timbre) return;
  const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
  const width = canvas.clientWidth, height = canvas.clientHeight;
  if (!width) return;
  if (canvas.width !== Math.round(width * pixelRatio)) canvas.width = Math.round(width * pixelRatio);
  if (canvas.height !== Math.round(height * pixelRatio)) canvas.height = Math.round(height * pixelRatio);
  const context = canvas.getContext('2d');
  context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  envelopeDraw(context, { width, height }, { timbre, params: synth.params, heads, now });
}
