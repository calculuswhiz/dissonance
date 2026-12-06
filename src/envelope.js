// Envelope view for the Sound section: how loud each partial is over time for the
// current attack / decay / damping / volume, mirroring the synth's own maths.
//
// - envelopeAmp / envelopeSpan / envelopeHeadTime: the envelope maths
// - envelopeDraw: pure drawing of one note's envelope, with playheads
// - createEnvelopeView: the view's state, hooked to the synth and the canvas size
// - envelopeViewUpdate: per-frame update of a view, redrawing only when something changed

import { synthDecayTau } from './audio.js';

const MINT = [107, 246, 214];
const AMBER = [255, 177, 90];
const MAX_LINES = 10;

const mixRGB = (from, to, amount) => from.map((channel, i) => Math.round(channel + (to[i] - channel) * amount));

// Amplitude of a partial with this ratio at `time` seconds, before amp/volume scaling,
// for synth parameters { attack, decay, damping }.
export function envelopeAmp(params, time, ratio) {
  if (time < 0) return 0;
  if (time < params.attack) return time / params.attack;
  return Math.exp(-(time - params.attack) / synthDecayTau(params, ratio));
}

// Seconds shown: the attack plus a little past the fundamental's −60 dB point.
export const envelopeSpan = (params) => Math.max(0.5, params.attack + params.decay * 1.08);

// Where a playhead { start, note } is on the envelope, in seconds: it rises through the attack,
// waits at the peak while the note is held, then runs down the decay from its release.
export function envelopeHeadTime({ attack }, { start, note }, now) {
  const elapsed = (now - start) / 1000;
  if (note.releasedAt === null) return Math.min(elapsed, attack);
  return elapsed - Math.max(0, (note.releasedAt - start) / 1000 - attack);
}

// timbre: { ratios, amps, count }; params: the synth's parameters (attack, decay, damping, volume);
// heads: playheads { start (performance.now() ms), note (from synthNoteOn) } of notes sounding
// now; now: the current time.
export function envelopeDraw(context, { width, height }, { timbre, params, heads, now }) {
  context.clearRect(0, 0, width, height);
  const { attack, decay, volume } = params;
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
    context.strokeStyle = 'rgba(140,150,175,0.12)';
    context.beginPath();
    context.moveTo(x, top);
    context.lineTo(x, bottom);
    context.stroke();
    context.fillStyle = 'rgba(160,172,196,0.6)';
    context.fillText(step < 1 ? `${+time.toFixed(1)}s` : `${time}s`, Math.min(right - 10, Math.max(left + 8, x)), height - 3);
  }
  // level grid every 20 dB
  context.textAlign = 'right';
  for (const decibels of [-20, -40]) {
    const y = Math.round(yOf(Math.pow(10, decibels / 20))) + 0.5;
    context.strokeStyle = 'rgba(140,150,175,0.12)';
    context.beginPath();
    context.moveTo(left, y);
    context.lineTo(right, y);
    context.stroke();
    context.fillStyle = 'rgba(160,172,196,0.5)';
    context.fillText(`${decibels} dB`, right, y - 2);
  }
  // floor and volume reference lines
  context.strokeStyle = 'rgba(140,150,175,0.25)';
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
  gradient.addColorStop(0, 'rgba(107,246,214,0.28)');
  gradient.addColorStop(1, 'rgba(107,246,214,0.02)');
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
    const [red, green, blue] = mixRGB(MINT, AMBER, Math.max(0, Math.min(1, blend)));
    context.strokeStyle = `rgba(${red},${green},${blue},0.8)`;
    context.beginPath();
    for (let i = 0; i <= samples; i++) {
      const time = (i / samples) * duration;
      const y = yOf(partial.amp * envelopeAmp(params, time, partial.ratio));
      i ? context.lineTo(xOf(time), y) : context.moveTo(xOf(time), y);
    }
    context.stroke();
  }
  // summed envelope outline
  context.strokeStyle = '#dfe4ef';
  context.lineWidth = 1.25;
  context.beginPath();
  for (let i = 0; i <= samples; i++) {
    const time = (i / samples) * duration;
    const y = yOf(total(time));
    i ? context.lineTo(xOf(time), y) : context.moveTo(xOf(time), y);
  }
  context.stroke();
  context.lineWidth = 1;

  // attack end and fundamental's −60 dB point
  const mark = (time, label, align) => {
    const x = Math.round(xOf(time)) + 0.5;
    context.strokeStyle = 'rgba(255,209,107,0.55)';
    context.setLineDash([3, 3]);
    context.beginPath();
    context.moveTo(x, top - 2);
    context.lineTo(x, bottom);
    context.stroke();
    context.setLineDash([]);
    context.fillStyle = '#ffd16b';
    context.textAlign = align;
    context.fillText(label, align === 'left' ? x + 3 : x - 3, top - 4);
  };
  if (xOf(attack) - left > 3) mark(attack, `A ${Math.round(attack * 1000)}ms`, 'left');
  mark(attack + decay, `−60 dB ${decay.toFixed(1)}s`, 'right');

  // playheads for notes currently sounding
  for (const head of heads) {
    const time = envelopeHeadTime(params, head, now);
    if (time < 0 || time > duration) continue;
    const x = xOf(time);
    context.strokeStyle = 'rgba(255,255,255,0.7)';
    context.beginPath();
    context.moveTo(x, top);
    context.lineTo(x, bottom);
    context.stroke();
    context.fillStyle = '#fff';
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
  synth.onNote = (note) => {
    for (const start of note.starts) view.heads.push({ start, note });
  };
  new ResizeObserver(() => (view.key = '')).observe(canvas);
  return view;
}

// Call every frame; redraws only when something changed or a playhead is moving.
export function envelopeViewUpdate(view, timbre, f0, version) {
  view.timbre = timbre;
  const params = view.synth.params;
  const duration = envelopeSpan(params);
  const now = performance.now();
  view.heads = view.heads.filter((head) => envelopeHeadTime(params, head, now) < duration);
  const key = `${version}|${f0}|${params.attack}|${params.decay}|${params.damping}|${params.volume}|${view.canvas.clientWidth}`;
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
