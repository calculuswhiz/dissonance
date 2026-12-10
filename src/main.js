import {
  createRenderer, rendererSetTimbre, rendererInvalidate, rendererComputeField, rendererComputeRegion, rendererComputeDyad,
  rendererValueAt, rendererWorldAt, rendererOrbit, rendererZoom, rendererZoomLevel, rendererSetZoomLevel, rendererResetCamera, rendererProject,
  rendererPick, rendererRequestDraw, rendererDrawFrame, rendererFrequencies, rendererAxisAt, rendererColourAt,
} from './renderer.js';
import {
  createSynth, synthWake, synthRenew, synthSetVolume, synthSetTimbre, synthNoteOn, synthNoteOff, synthPluck, synthStartDrone, synthRetuneDrone, synthStopDrone, synthStopAll, SYNTH_CLICK_HOLD,
} from './audio.js';
import { createInstrumentEditor, instrumentEditorSetF0 } from './instrument.js';
import { createDyadCurve, dyadCurveUpdate, dyadCurveSetMarkers, DYAD_SAMPLES } from './curve.js';
import { COLOURS, colourAlpha } from './colours.js';
import { valleysFind } from './valleys.js';
import { createScope, scopeToggle, scopeUpdate } from './scope.js';
import {
  createTunerPad, tunerPadRecenter, tunerPadSetSpan, tunerPadFollowPin, tunerPadUpdate, tunerPadDraw, TRIADS, DYADS,
} from './tuner.js';
import { createEnvelopeView, envelopeViewUpdate } from './envelope.js';
import { createTouchGuard } from './touchguard.js';
import {
  buildTimbre, partialRatio, presetEnvelope, chordDissonance, approxRatio, approxChord, intervalName, noteName, fmtCents, JUST,
} from './dissonance.js';

const $ = (id) => document.getElementById(id);
const canvas = $('gl');
const labelsRoot = $('labels');

const renderer = await createRenderer(canvas);
if (renderer instanceof Error) {
  $('error').hidden = false;
  $('error').textContent = renderer.message;
  throw renderer; // the only way to stop a module partway; nothing below works without a renderer
}
const synth = createSynth();
// Browsers (iOS Safari especially) stop the audio after a screen lock, a call or a long idle, and
// only let it restart inside a gesture: so every press tries, before anything plays. After a long
// absence the audio is remade outright, since iOS may report it running yet play nothing.
const AWAY_RENEW_MS = 10_000;
for (const type of ['pointerdown', 'touchend', 'keydown']) window.addEventListener(type, () => synthWake(synth), { capture: true, passive: true });
let hiddenAt = 0;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) hiddenAt = Date.now(); // wall clock: timers may sleep while away
  else if (Date.now() - hiddenAt > AWAY_RENEW_MS) synthRenew(synth);
});
const envelope = createEnvelopeView($('env-canvas'), synth);

const state = {
  mode: 0,
  range: 1200,
  f0: 220,
  hover: null, // {x, y} in axis units
  pin: { x: 386.3, y: 315.6 },
  ref: TRIADS[0], // reference chord for the tuner (null once you pin something else)
  tuning: 'just',
  showMinima: true,
  drone: false,
};
let timbre = null;
let timbreVersion = 0;
let padDrone = false; // temporary drone while dragging the tuner pad
let curveDrone = null; // { cents, since } while the mouse is held on the dyad curve
let surfaceDrone = null; // { since } while the pointer is held on the landscape in drone mode

// ---------------------------------------------------------------- settling
// Work too slow to redo on every step of a drag (the valley labels, and the dyad curve when
// the GPU can't compute it). An isolated change is handled on the next frame; a run of
// changes waits until they pause for SETTLE_MS, so a drag pays for it once at the end instead
// of every frame.
const SETTLE_MS = 120;
const createSettler = () => ({ due: 0, changedAt: -Infinity });
function settlerMark(settler) {
  const now = performance.now();
  settler.due = now - settler.changedAt > SETTLE_MS ? now : now + SETTLE_MS;
  settler.changedAt = now;
}
// True once a marked change is due (at once if `immediately`); it then counts as handled.
function settlerTake(settler, immediately = false) {
  if (!settler.due || (!immediately && performance.now() < settler.due)) return false;
  settler.due = 0;
  return true;
}
const settlerPending = (settler) => settler.due > 0;
const curveSettler = createSettler();
const minimaSettler = createSettler();
settlerMark(curveSettler);

// ---------------------------------------------------------------- instrument
const editor = createInstrumentEditor(onTimbreChange, (name) => applyEnvelope(presetEnvelope(name)));
instrumentEditorSetF0(editor, state.f0);
function onTimbreChange() {
  timbre = buildTimbre(editor.inst);
  rendererSetTimbre(renderer, timbre);
  synthSetTimbre(synth, timbre);
  timbreVersion++;
  settlerMark(curveSettler);
}
onTimbreChange();

let curveMarkerKey = null; // markers last sent to the curve, so unchanged ones aren't redrawn
// Held on the curve, the root and the interval under the pointer play as (the Drone / Note
// switch; a pick is remembered):
// - note (the default): a note of the instrument, held until let go like the Play buttons'
//   (a tap holds it for SYNTH_CLICK_HOLD). Sliding leaves it be.
// - drone: a drone following the pointer along, over any other drone. A tap (shorter than
//   TAP_MS) is played as a click instead.
const dyadFrequencies = (cents) => [state.f0, state.f0 * 2 ** (cents / 1200)];
let curvePlay = localStorage.getItem('curvePress') === 'drone' ? 'drone' : 'note';
function showCurvePlay() {
  for (const button of document.querySelectorAll('#curve-play button')) {
    button.classList.toggle('on', button.dataset.play === curvePlay);
    button.setAttribute('aria-pressed', button.dataset.play === curvePlay);
  }
}
showCurvePlay();
for (const button of document.querySelectorAll('#curve-play button'))
  button.onclick = () => {
    curvePlay = button.dataset.play;
    localStorage.setItem('curvePress', curvePlay);
    showCurvePlay();
  };
const curve = createDyadCurve($('curve'), {
  onGrab: (cents) => {
    if (curvePlay === 'note') return holdStart('curve', synthNoteOn(synth, dyadFrequencies(cents)));
    curveDrone = { cents, since: performance.now() };
    synthStartDrone(synth, dyadFrequencies(cents));
  },
  onDrag: (cents) => {
    if (!curveDrone) return; // a note, or stopped while held
    curveDrone.cents = cents;
    synthRetuneDrone(synth, dyadFrequencies(cents));
  },
  onRelease: () => {
    holdEnd('curve');
    if (!curveDrone) return;
    const { cents, since } = curveDrone;
    curveDrone = null;
    if (state.drone || padDrone || surfaceDrone) synthRetuneDrone(synth, frequenciesOf(focus())); // back to the chord
    else synthStopDrone(synth);
    if (performance.now() - since < TAP_MS) synthPluck(synth, dyadFrequencies(cents));
  },
});

// ---------------------------------------------------------------- controls
// Wire a slider to a value. Returns set(value, asDefault): moves the slider and its readout
// (without calling onInput) and, if asDefault, makes it what a double-click returns to.
function bind(id, { value, toValue = (value) => value, fromValue = (value) => value, format, onInput }) {
  const input = $(id);
  const output = input.parentElement.querySelector('output');
  const set = (next, asDefault = false) => {
    input.value = fromValue(next);
    if (asDefault) input.dataset.default = input.value; // double-click returns here (wheel.js)
    if (output) output.textContent = format(next);
  };
  set(value, true);
  input.addEventListener('input', () => {
    const next = toValue(+input.value);
    onInput(next);
    if (output) output.textContent = format(next);
  });
  return set;
}
// A slider running 0…1 across min…max seconds on a log scale, so short times get room too.
const logSeconds = (min, max) => ({
  toValue: (position) => +(min * (max / min) ** position).toPrecision(2),
  fromValue: (seconds) => Math.log(seconds / min) / Math.log(max / min),
  format: (seconds) => (seconds < 1 ? `${Math.round(seconds * 1000)}ms` : `${seconds.toFixed(1)}s`),
});

const formatHz = (frequency) => `${noteName(frequency).name} ${Math.round(frequency)}`;
bind('f0', {
  value: state.f0,
  toValue: (value) => 55 * 2 ** (value * 4),
  fromValue: (frequency) => Math.log2(frequency / 55) / 4,
  format: formatHz,
  onInput: (frequency) => {
    state.f0 = frequency;
    renderer.params.f0 = frequency;
    instrumentEditorSetF0(editor, frequency);
    if (state.mode === 0) rendererInvalidate(renderer);
    // the dyad landscape's y axis is the root, so the pin rides along with it
    else if (state.pin) setPin({ x: state.pin.x, y: Math.log2(frequency) });
    settlerMark(curveSettler);
  },
});
// The envelope: each preset sets its own (presetEnvelope), which double-clicks return to.
const envelopeSliders = {
  attack: bind('attack', { value: synth.params.attack, format: (value) => `${Math.round(value * 1000)}ms`, onInput: (value) => (synth.params.attack = value) }),
  decay: bind('decay', { value: synth.params.decay, ...logSeconds(0.1, 20), onInput: (value) => (synth.params.decay = value) }),
  sustain: bind('sustain', { value: synth.params.sustain, format: (value) => `${Math.round(value * 100)}%`, onInput: (value) => (synth.params.sustain = value) }),
  release: bind('release', { value: synth.params.release, ...logSeconds(0.02, 20), onInput: (value) => (synth.params.release = value) }),
  damping: bind('damping', { value: synth.params.damping, format: (value) => value.toFixed(2), onInput: (value) => (synth.params.damping = value) }),
};
function applyEnvelope(envelope) {
  for (const [key, value] of Object.entries(envelope)) {
    synth.params[key] = value;
    envelopeSliders[key](value, true);
  }
}
applyEnvelope(presetEnvelope(editor.base));
bind('volume', { value: synth.params.volume, format: (value) => `${Math.round(value * 100)}%`, onInput: (value) => synthSetVolume(synth, value) });
bind('scale', { value: renderer.params.scale, format: (value) => value.toFixed(2), onInput: (value) => (renderer.params.scale = value) });
bind('gamma', { value: renderer.params.gamma, format: (value) => value.toFixed(2), onInput: (value) => (renderer.params.gamma = value) });
bind('res', {
  value: renderer.params.res,
  format: (value) => `${value}²`,
  onInput: (value) => {
    renderer.params.res = value;
    rendererInvalidate(renderer);
  },
});
$('tilt').addEventListener('input', (event) => (event.target.parentElement.querySelector('output').textContent = (+event.target.value).toFixed(2)));
$('tilt').parentElement.querySelector('output').textContent = '1.00';

const flagToggle = (id, bit) =>
  $(id).addEventListener('change', (event) => {
    renderer.params.flags = event.target.checked ? renderer.params.flags | bit : renderer.params.flags & ~bit;
  });
flagToggle('t-tet', 1);
flagToggle('t-ji', 2);
flagToggle('t-contour', 4);
$('t-rows').addEventListener('change', (event) => {
  renderer.params.normRows = event.target.checked;
  rendererInvalidate(renderer);
});
$('t-ortho').addEventListener('change', (event) => (renderer.params.orthographic = event.target.checked));
$('t-minima').addEventListener('change', (event) => {
  state.showMinima = event.target.checked;
  rebuildMinima();
});

for (const button of document.querySelectorAll('#mode button'))
  button.onclick = () => {
    state.mode = +button.dataset.mode;
    state.pin = { x: 0, y: Math.log2(state.f0) }; // (on the dyad landscape, at the Root slider's pitch)
    state.ref = state.mode === 0 ? TRIADS[0] : DYADS[4];
    document.querySelectorAll('#mode button').forEach((other) => other.classList.toggle('on', other === button));
    applyMode();
    applyRef();
  };
for (const button of document.querySelectorAll('#range button'))
  button.onclick = () => {
    state.range = +button.dataset.range;
    document.querySelectorAll('#range button').forEach((other) => other.classList.toggle('on', other === button));
    applyMode();
  };

// the editor's picked partial alone, at the root
function playPartial() {
  const k = editor.selected + 1;
  synthPluck(synth, [state.f0], 0, [{ r: partialRatio(k, editor.inst), a: 1, ph: editor.inst.phase[k - 1] }]);
}
$('play-partial').onclick = () => playPartial();
$('play-envelope').onclick = () => synthPluck(synth, [state.f0]);
$('arp').onclick = () => play(true);
$('drone').onclick = () => toggleDrone();

// ---------------------------------------------------------------- mode / axes
const LOG55 = Math.log2(55);
function applyMode() {
  const params = renderer.params;
  const range = state.range;
  params.mode = state.mode;
  params.f0 = state.f0;
  const justCents = JUST.filter((justInterval) => justInterval.cents <= range + 1).map((justInterval) => justInterval.cents);
  if (state.mode === 0) {
    params.xRange = [0, range];
    params.yRange = [0, range];
    params.gridStep = [100, 100];
    params.gridOff = [0, 0];
    params.jiX = justCents;
    params.jiY = justCents;
  } else {
    params.xRange = [0, range];
    params.yRange = [LOG55, LOG55 + 5];
    params.gridStep = [100, 1];
    params.gridOff = [0, LOG55];
    params.jiX = justCents;
    params.jiY = [];
  }
  $('t-rows').parentElement.hidden = state.mode !== 1;
  rendererInvalidate(renderer);
  rebuildTicks();
  buildChords();
  setPin(state.pin);
  settlerMark(curveSettler);
}

function uvOf(point) {
  if (!point) return null;
  const params = renderer.params;
  const u = (point.x - params.xRange[0]) / (params.xRange[1] - params.xRange[0]);
  const v = (point.y - params.yRange[0]) / (params.yRange[1] - params.yRange[0]);
  if (u < -1e-6 || u > 1 + 1e-6 || v < -1e-6 || v > 1 + 1e-6) return null;
  return { u, v };
}
function pointAt(uv) {
  const [x, y] = rendererAxisAt(renderer.params, uv.u, uv.v);
  return { x, y };
}

// ---------------------------------------------------------------- labels
let ticks = [];
function makeLabel(text, className = '') {
  const label = document.createElement('div');
  label.className = 'lbl ' + className;
  label.textContent = text;
  labelsRoot.appendChild(label);
  return label;
}

function rebuildTicks() {
  ticks.forEach((tick) => tick.element.remove());
  ticks = [];
  rendererRequestDraw(renderer);
  const range = state.range;
  const step = range > 1200 ? 200 : 100;
  for (let cents = 0; cents <= range + 1; cents += step) ticks.push({ element: makeLabel(String(cents)), axis: 'x', fraction: cents / range });
  if (state.mode === 0) {
    for (let cents = 0; cents <= range + 1; cents += step) ticks.push({ element: makeLabel(String(cents)), axis: 'y', fraction: cents / range });
    ticks.push({ element: makeLabel('lower interval (¢)', 'title'), axis: 'x', fraction: 0.5, title: true });
    ticks.push({ element: makeLabel('upper interval (¢)', 'title'), axis: 'y', fraction: 0.5, title: true });
  } else {
    for (let octave = 0; octave <= 5; octave++) ticks.push({ element: makeLabel(`${55 * 2 ** octave} Hz`), axis: 'y', fraction: octave / 5 });
    ticks.push({ element: makeLabel('interval (¢)', 'title'), axis: 'x', fraction: 0.5, title: true });
    ticks.push({ element: makeLabel('lower note', 'title'), axis: 'y', fraction: 0.5, title: true });
  }
}

function place(label, world) {
  const screen = rendererProject(renderer, world);
  if (!screen || screen.x < -40 || screen.y < -20 || screen.x > canvas.clientWidth + 40 || screen.y > canvas.clientHeight + 20) {
    label.style.display = 'none';
    return;
  }
  label.style.display = '';
  label.style.left = `${screen.x}px`;
  label.style.top = `${screen.y}px`;
}

function placeLabels() {
  const eye = renderer.view.eye;
  const sideZ = eye[2] >= 0 ? 1 : -1;
  const sideX = eye[0] >= 0 ? 1 : -1;
  for (const tick of ticks) {
    const offset = tick.title ? 1.26 : 1.1;
    const position = tick.axis === 'x' ? [tick.fraction * 2 - 1, 0, sideZ * offset] : [sideX * offset, 0, 1 - 2 * tick.fraction];
    place(tick.element, position);
  }
  // minima are sorted deepest first; hide any label that would overlap one already placed
  const boxes = [];
  for (const minimum of minima) {
    const position = rendererWorldAt(renderer, minimum.u, minimum.v, 0.01);
    place(minimum.element, [position[0], position[1] + 0.05, position[2]]);
    if (minimum.element.style.display === 'none') continue;
    const x = parseFloat(minimum.element.style.left), y = parseFloat(minimum.element.style.top);
    const halfWidth = (minimum.width ??= minimum.element.offsetWidth) / 2 + 2;
    const overlaps = boxes.some((box) => Math.abs(box.x - x) < box.halfWidth + halfWidth && Math.abs(box.y - y) < 20);
    minimum.element.style.visibility = overlaps ? 'hidden' : '';
    if (!overlaps) boxes.push({ x, y, halfWidth });
  }
}

// ---------------------------------------------------------------- minima
let minima = [];
renderer.onComputed = () => settlerMark(minimaSettler);

function rebuildMinima() {
  minima.forEach((minimum) => minimum.element.remove());
  minima = [];
  rendererRequestDraw(renderer); // the new labels are placed, and their dots drawn, on the next frame
  if (state.mode !== 0 || !state.showMinima || !renderer.data) return;
  const resolution = renderer.resolution, field = renderer.data, max = renderer.maxValue;
  const radius = Math.max(3, Math.round(resolution / 36));
  const axisAt = (i, j) => rendererAxisAt(renderer.params, i / (resolution - 1), j / (resolution - 1));
  const found = [];
  // (the corner below 40¢ either way is all near-unisons, never a chord worth naming)
  for (const { i, j, value, peak } of valleysFind(field, resolution, radius, (i, j) => axisAt(i, j).every((cents) => cents >= 40))) {
    if ((peak - value) / max < 0.015) continue; // too shallow to name
    const [x, y] = axisAt(i, j);
    found.push({ u: i / (resolution - 1), v: j / (resolution - 1), x, y, roughness: value });
  }
  found.sort((a, b) => a.roughness - b.roughness);
  for (const minimum of found.slice(0, 18)) {
    const middleRatio = 2 ** (minimum.x / 1200), topRatio = 2 ** ((minimum.x + minimum.y) / 1200);
    const chord = approxChord([middleRatio, topRatio], 12, 14);
    minimum.label = chord ? chord.join(':') : `${Math.round(minimum.x)}+${Math.round(minimum.y)}¢`;
    minimum.element = makeLabel(minimum.label, 'min');
    minimum.element.dataset.tip = `${Math.round(minimum.x)}¢ + ${Math.round(minimum.y)}¢ — click to play`;
    minimum.element.onclick = () => {
      state.ref = null;
      setPin({ x: minimum.x, y: minimum.y });
      play(false);
    };
    minima.push(minimum);
  }
}

// ---------------------------------------------------------------- interaction
// What a drag on the landscape does (the Orbit / Drone switch, or D): orbit turns the camera;
// drone holds a drone of the chord under the pointer, dragging the pin along with it, until
// let go. Either way a click pins and plays a chord.
const DRAG_MODES = {
  orbit: { verb: 'orbit', tip: 'Drag to orbit, scroll to zoom, click to pin and play a chord.' },
  drone: { verb: 'drone', tip: 'Hold to drone the chord under the pointer and drag to move the pin, by ear; let go to stop. A middle-button drag orbits; scroll to zoom; a click pins and plays a chord.' },
};
let dragMode = localStorage.getItem('dragMode') === 'drone' ? 'drone' : 'orbit';
function setDragMode(mode) {
  dragMode = mode;
  localStorage.setItem('dragMode', mode);
  for (const button of document.querySelectorAll('#drag-mode button')) button.setAttribute('aria-pressed', button.dataset.mode === mode);
  canvas.dataset.tip = DRAG_MODES[mode].tip;
  document.querySelector('#hint .drag-verb').textContent = DRAG_MODES[mode].verb;
}
setDragMode(dragMode);
for (const button of document.querySelectorAll('#drag-mode button')) button.onclick = () => setDragMode(button.dataset.mode);

// pin the point under the pointer, if it's over the surface
function pinUnder(event) {
  const hit = rendererPick(renderer, event.clientX, event.clientY);
  if (!hit) return false;
  state.ref = null;
  setPin(pointAt(hit));
  return true;
}

// A middle-button drag always orbits, whatever the switch says (and its click does nothing).
let down = null;
canvas.addEventListener('pointerdown', (event) => {
  if (down || (event.button !== 0 && event.button !== 1)) return;
  canvas.setPointerCapture(event.pointerId);
  const middle = event.button === 1;
  down = { x: event.clientX, y: event.clientY, lastX: event.clientX, lastY: event.clientY, moved: false, middle, orbit: middle || dragMode === 'orbit' };
  if (!down.orbit && pinUnder(event)) {
    state.hover = null; // the drone follows the pin (see the loop)
    surfaceDrone = { since: performance.now() };
    if (!state.drone) synthStartDrone(synth, frequenciesOf(state.pin));
  }
});
canvas.addEventListener('pointermove', (event) => {
  if (down) {
    if (!down.moved && Math.hypot(event.clientX - down.x, event.clientY - down.y) > 4) {
      down.moved = true;
      if (down.orbit) canvas.classList.add('dragging');
      state.hover = null;
    }
    if (!down.orbit) {
      if (surfaceDrone || down.moved) pinUnder(event);
      // dragged on from off the surface: start there
      if (!surfaceDrone && rendererPick(renderer, event.clientX, event.clientY)) {
        surfaceDrone = { since: -Infinity }; // not a tap
        if (!state.drone) synthStartDrone(synth, frequenciesOf(state.pin));
      }
    } else if (down.moved) rendererOrbit(renderer, event.clientX - down.lastX, event.clientY - down.lastY);
    down.lastX = event.clientX;
    down.lastY = event.clientY;
    return;
  }
  const hit = rendererPick(renderer, event.clientX, event.clientY);
  state.hover = hit ? pointAt(hit) : null;
});
function letGoOfSurface(event) {
  if (!down) return;
  const tapped = !down.moved && !down.middle;
  down = null;
  canvas.classList.remove('dragging');
  if (surfaceDrone) {
    const quick = performance.now() - surfaceDrone.since < TAP_MS;
    surfaceDrone = null;
    if (!state.drone) synthStopDrone(synth);
    if (tapped && quick && event.type === 'pointerup') play(false); // a click: play it as a note
    state.hover = state.pin;
  } else if (tapped && event.type === 'pointerup' && pinUnder(event)) {
    state.hover = state.pin;
    play(false);
  }
}
canvas.addEventListener('pointerup', letGoOfSurface);
canvas.addEventListener('pointercancel', letGoOfSurface);
// stops the browser's middle-click autoscroll on Windows and Linux
canvas.addEventListener('mousedown', (event) => event.button === 1 && event.preventDefault());
canvas.addEventListener('pointerleave', () => {
  if (!down) state.hover = null;
});
canvas.addEventListener('wheel', (event) => {
  event.preventDefault();
  rendererZoom(renderer, Math.exp(event.deltaY * 0.0012));
}, { passive: false });

// Zoom slider and buttons in the landscape's corner (touch screens have no scroll wheel). The
// slider runs 0 (farthest) … 100 (nearest); the loop keeps it in step with scrolling and R.
const zoomSlider = $('zoom-slider');
zoomSlider.dataset.default = (rendererZoomLevel(renderer) * 100).toFixed(1); // the home view's zoom
const ZOOM_STEP = 1.25; // camera distance factor per button press
zoomSlider.addEventListener('input', () => rendererSetZoomLevel(renderer, zoomSlider.value / 100));
$('zoom-in').onclick = () => rendererZoom(renderer, 1 / ZOOM_STEP);
$('zoom-out').onclick = () => rendererZoom(renderer, ZOOM_STEP);
// It and the Orbit / Drone switch hang below the top-right buttons, whose rows wrap with the width.
const hudRow = document.querySelector('#topbar .hud-row');
new ResizeObserver(() => {
  const bottom = hudRow.getBoundingClientRect().bottom - $('stage').getBoundingClientRect().top;
  $('scene').style.setProperty('--hud-bottom', `${Math.round(bottom)}px`);
}).observe($('topbar'));

const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowDown: [0, -1], ArrowUp: [0, 1] };
window.addEventListener('keydown', (event) => {
  const target = event.target;
  if (target.tagName === 'TEXTAREA' || (target.tagName === 'INPUT' && (target.type === 'text' || target.type === 'number'))) return;
  if (event.metaKey || event.ctrlKey) return;
  if (document.querySelector('dialog[open]')) return; // shortcuts sleep while a dialog is up
  if (ARROWS[event.key]) {
    if (target.tagName === 'INPUT' && target.type === 'range') return; // let sliders use arrows
    event.preventDefault();
    const step = event.shiftKey ? 10 : event.altKey ? 0.1 : 1; // cents
    const [directionX, directionY] = ARROWS[event.key];
    const pin = state.pin;
    setPin({ x: pin.x + directionX * step, y: pin.y + directionY * (state.mode === 0 ? step : step / 1200) });
    state.hover = null;
    return;
  }
  const key = event.key.toLowerCase();
  if (key === ' ' || key === 'enter' || key === 'a' || key === 'd' || key === 'r' || key === 'n' || key === 'p' || key === 's') {
    event.preventDefault();
    if (document.activeElement?.tagName === 'BUTTON') document.activeElement.blur();
  }
  if (HELD_KEYS[key]) {
    if (!event.repeat) holdStart(`key ${key}`, HELD_KEYS[key]());
  } else if (key === ' ') toggleDrone();
  else if (key === 'a') play(true);
  else if (key === 'd') setDragMode(dragMode === 'orbit' ? 'drone' : 'orbit');
  else if (key === 'r') rendererResetCamera(renderer);
  else if (key === 'p') playPartial();
  else if (key === 's') stopAll();
});
window.addEventListener('keyup', (event) => holdEnd(`key ${event.key.toLowerCase()}`));

// ---------------------------------------------------------------- sound
const focus = () => state.hover || state.pin;
const frequenciesOf = (point) => rendererFrequencies(renderer.params, point.x, point.y);

function play(arpeggio) {
  const point = focus();
  if (!point) return;
  synthPluck(synth, frequenciesOf(point), arpeggio ? 0.3 : 0);
}

// Held notes: Play note and Play sound for as long as their button or key is held, then fade
// with the envelope's release. A tap (shorter than TAP_MS) plays out like a click instead.
const TAP_MS = 250;
const noteAtRoot = () => synthNoteOn(synth, [state.f0]);
const chordAtFocus = () => {
  const point = focus();
  return point ? synthNoteOn(synth, frequenciesOf(point)) : null;
};
const HELD_KEYS = { n: noteAtRoot, enter: chordAtFocus };
const heldNotes = new Map(); // what holds it ('pointer 3', 'key n') → note
function holdStart(holder, note) {
  holdEnd(holder);
  if (note) heldNotes.set(holder, note);
}
function holdEnd(holder) {
  const note = heldNotes.get(holder);
  if (!note) return;
  heldNotes.delete(holder);
  synthNoteOff(synth, note, performance.now() - note.starts[0] < TAP_MS ? SYNTH_CLICK_HOLD : 0);
}
const holdEndAll = () => [...heldNotes.keys()].forEach(holdEnd);
window.addEventListener('blur', holdEndAll); // a key released in another window never reports
document.addEventListener('visibilitychange', holdEndAll);
function holdToPlay(button, start) {
  button.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    button.setPointerCapture(event.pointerId);
    holdStart(`pointer ${event.pointerId}`, start());
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'])
    button.addEventListener(type, (event) => holdEnd(`pointer ${event.pointerId}`));
  // activated without a pointer (keyboard focus, assistive tech): a pluck
  button.addEventListener('click', (event) => event.detail === 0 && synthNoteOff(synth, start(), SYNTH_CLICK_HOLD));
  button.addEventListener('contextmenu', (event) => event.preventDefault()); // a long press is a hold
}
holdToPlay($('play-note'), noteAtRoot);
holdToPlay($('play'), chordAtFocus);
function setDroneButton() {
  $('drone').classList.toggle('on', state.drone);
  $('drone').setAttribute('aria-pressed', state.drone);
}
function toggleDrone() {
  state.drone = !state.drone;
  setDroneButton();
  if (state.drone) synthStartDrone(synth, frequenciesOf(focus()));
  else synthStopDrone(synth);
}
// Silence everything (the Stop button, S): the synth cuts every note and the drone; the drone
// switches off, and held buttons and keys count as let go.
function stopAll() {
  synthStopAll(synth);
  state.drone = padDrone = false;
  curveDrone = surfaceDrone = null;
  setDroneButton();
  heldNotes.clear();
}
// the top bar's Stop, and the small ones at the foot of each panel
for (const button of document.querySelectorAll('#stop-btn, .foot-stop')) {
  button.addEventListener('click', () => {
    stopAll();
    button.blur(); // keep Space/Enter shortcuts going to the app
  });
}

// ---------------------------------------------------------------- readout
function ratioCell(cents) {
  const ratio = approxRatio(2 ** (cents / 1200), 16, 10);
  return ratio ? `<td class="ji">${ratio.p}/${ratio.q} ${fmtCents(ratio.error)}</td>` : '<td>—</td>';
}
let lastReadout = '';
// Per-frame DOM writes only when the text changes: even an identical write invalidates
// layout, and the next size read in the frame then pays for a full layout.
function setText(element, text) {
  if (element.textContent !== text) element.textContent = text;
}
function setValue(input, value) {
  if (input.value !== value) input.value = value;
}

function updateReadout() {
  const point = focus();
  setText($('readout-title'), state.hover ? 'Cursor' : 'Pinned');
  if (!point || !timbre) return;
  const frequencies = frequenciesOf(point);
  const uv = uvOf(point);
  const roughness = uv ? rendererValueAt(renderer, uv.u, uv.v) : chordDissonance(frequencies, timbre) / renderer.maxValue;
  const rows = state.mode === 0 ? [['lower', point.x], ['upper', point.y], ['outer', point.x + point.y]] : [['interval', point.x]];
  let chord;
  if (state.mode === 0) {
    const ratios = approxChord([2 ** (point.x / 1200), 2 ** ((point.x + point.y) / 1200)], 12, 10);
    chord = ratios ? ratios.join(' : ') : null;
  } else {
    const ratio = approxRatio(2 ** (point.x / 1200), 16, 10);
    chord = ratio ? `${ratio.q} : ${ratio.p}` : null;
  }
  let html = `<div class="chord ${chord ? '' : 'none'}">${chord ?? 'no simple ratio'}</div>`;
  html += `<div class="chord-sub">${chord ? 'nearest just chord (±10¢)' : 'none within ±10¢, denominators ≤ 12'}</div><table>`;
  for (const [name, cents] of rows) {
    const interval = intervalName(cents);
    html += `<tr><td>${name}</td><td>${Math.round(cents)}¢</td>${ratioCell(cents)}<td>${interval.name} ${fmtCents(interval.offset)}</td></tr>`;
  }
  html += '</table><div class="notes">';
  html += frequencies.map((frequency) => { const note = noteName(frequency); return `<b>${note.name}</b>${note.offset ? ' ' + fmtCents(note.offset) : ''} <span>${frequency.toFixed(1)} Hz</span>`; }).join('<br>');
  html += `</div><div class="meter"><div class="bar"><i style="width:${Math.min(100, roughness * 100).toFixed(1)}%"></i></div><span>roughness ${roughness.toFixed(3)}</span></div>`;
  if (html !== lastReadout) {
    $('readout').innerHTML = html;
    lastReadout = html;
  }

  const markers =
    state.mode === 0
      ? [
          { cents: point.x, color: colourAlpha(COLOURS.white), label: 'L' },
          { cents: point.y, color: colourAlpha(COLOURS.white, 0.6), label: 'U', dash: true },
          { cents: point.x + point.y, color: colourAlpha(COLOURS.gold), label: 'O' },
        ]
      : [{ cents: point.x, color: colourAlpha(COLOURS.white), label: '' }];
  const key = markers.map((marker) => marker.cents.toFixed(1)).join();
  if (key !== curveMarkerKey) {
    curveMarkerKey = key;
    dyadCurveSetMarkers(curve, markers);
  }
  if ((state.drone || padDrone || surfaceDrone) && !curveDrone) synthRetuneDrone(synth, frequencies);
}

// ---------------------------------------------------------------- chord tuner
function clampPin(point) {
  const params = renderer.params;
  return {
    x: Math.min(params.xRange[1], Math.max(params.xRange[0], point.x)),
    y: Math.min(params.yRange[1], Math.max(params.yRange[0], point.y)),
  };
}
function setPin(point) {
  state.pin = clampPin(point);
}

const chordList = () => (state.mode === 0 ? TRIADS : DYADS);
function buildChords() {
  const box = $('chords');
  box.innerHTML = '';
  for (const chord of chordList()) {
    const button = document.createElement('button');
    button.innerHTML = `${chord.name} <small>${chord.label}</small>`;
    button.dataset.tip = `${chord.name} (${chord.label}): ${chord.about}. Pins it in the selected tuning and plays it.`;
    button.onclick = () => {
      state.ref = chord;
      applyRef();
      play(false);
    };
    chord.btn = button;
    box.appendChild(button);
  }
  const isTriad = state.mode === 0;
  $('tx-label').textContent = isTriad ? 'Lower' : 'Interval';
  $('ty-label').textContent = isTriad ? 'Upper' : 'Root';
  $('ty-unit').textContent = isTriad ? '¢' : 'Hz';
  $('tune-y').parentElement.dataset.tip = isTriad
    ? 'Upper interval in cents (middle → top note). Type a value or use ↑/↓.'
    : 'Frequency of the lower note in Hz. ↑/↓ move it by 1¢.';
  $('tune-x').parentElement.dataset.tip = isTriad
    ? 'Lower interval in cents (root → middle note). Type a value or use ←/→.'
    : 'Interval in cents. Type a value or use ←/→.';
  $('pad-x-label').textContent = isTriad ? 'lower →' : 'interval →';
  $('pad-y-label').textContent = isTriad ? '↑ upper' : '↑ root';
}

// Pin the reference chord in the chosen tuning and centre the pad between its just and 12-TET forms.
function applyRef() {
  const chord = state.ref;
  if (!chord) return;
  const intervals = state.tuning === 'just' ? chord.just : chord.et;
  if (state.mode === 0) {
    setPin({ x: intervals[0], y: intervals[1] });
    tunerPadRecenter(pad, { x: (chord.just[0] + chord.et[0]) / 2, y: (chord.just[1] + chord.et[1]) / 2 });
  } else {
    setPin({ x: intervals[0], y: state.pin.y });
    tunerPadRecenter(pad, { x: (chord.just[0] + chord.et[0]) / 2, y: state.pin.y });
  }
  state.hover = null;
}

const pad = createTunerPad($('pad'), {
  region: (xRange, yRange, size) => rendererComputeRegion(renderer, xRange, yRange, size),
  sample: (x, y) => chordDissonance(rendererFrequencies(renderer.params, x, y), timbre),
  onDrag: (x, y) => {
    setPin({ x, y });
    state.hover = null;
  },
  onGrab: () => {
    if (!state.drone) {
      padDrone = true;
      synthStartDrone(synth, frequenciesOf(state.pin));
    }
  },
  onRelease: () => {
    if (padDrone) {
      padDrone = false;
      if (!state.drone) synthStopDrone(synth);
    }
  },
  onZoom: () => showSpan(),
});

// On touch screens these take drags only after a tap, so swipes over them scroll the panel.
createTouchGuard(['amp-canvas', 'phase-canvas', 'spec-canvas', 'pad'].map($));

// Light the preset button matching the zoom (none while scroll-zoomed in between).
function showSpan() {
  for (const button of document.querySelectorAll('#span button')) button.classList.toggle('on', Math.abs(+button.dataset.span - pad.span) < 0.05);
  const span = pad.span;
  $('pad-range').textContent = `±${span < 10 ? span.toFixed(1) : Math.round(span)}¢`;
}
showSpan();

for (const button of document.querySelectorAll('#tuning button'))
  button.onclick = () => {
    state.tuning = button.dataset.t;
    document.querySelectorAll('#tuning button').forEach((other) => other.classList.toggle('on', other === button));
    if (state.ref) {
      applyRef();
      play(false);
    }
  };
for (const button of document.querySelectorAll('#span button'))
  button.onclick = () => {
    tunerPadSetSpan(pad, +button.dataset.span);
    showSpan();
  };

$('tune-x').addEventListener('input', (event) => {
  const value = parseFloat(event.target.value);
  if (isFinite(value)) setPin({ x: value, y: state.pin.y });
});
$('tune-y').addEventListener('input', (event) => {
  const value = parseFloat(event.target.value);
  if (!isFinite(value)) return;
  setPin({ x: state.pin.x, y: state.mode === 0 ? value : Math.log2(Math.max(1, value)) });
});

const signed = (offset) => (Math.abs(offset) < 0.05 ? '±' : offset > 0 ? '+' : '−') + Math.abs(offset).toFixed(1) + '¢';
let lastDelta = '';
function updateTuner() {
  const pin = state.pin;
  tunerPadFollowPin(pad, pin, state.mode);
  tunerPadUpdate(pad, state.mode, `${timbreVersion}|${state.f0}`);
  tunerPadDraw(pad, pin, state.ref);

  const inputX = $('tune-x'), inputY = $('tune-y');
  if (document.activeElement !== inputX) setValue(inputX, pin.x.toFixed(1));
  if (document.activeElement !== inputY) setValue(inputY, state.mode === 0 ? pin.y.toFixed(1) : (2 ** pin.y).toFixed(1));

  for (const chord of chordList()) chord.btn?.classList.toggle('on', chord === state.ref);

  let html = '';
  const reference = state.ref;
  if (reference) {
    const columns = state.mode === 0 ? ['lower', 'upper', 'outer'] : ['interval'];
    const offsetsFrom = (target) => (state.mode === 0 ? [pin.x - target[0], pin.y - target[1], pin.x + pin.y - target[0] - target[1]] : [pin.x - target[0]]);
    html = `<table><tr><td>offset from</td>${columns.map((column) => `<td>${column}</td>`).join('')}</tr>`;
    html += `<tr><td class="ji">just ${reference.label}</td>${offsetsFrom(reference.just).map((offset) => `<td>${signed(offset)}</td>`).join('')}</tr>`;
    html += `<tr><td>12-TET</td>${offsetsFrom(reference.et).map((offset) => `<td>${signed(offset)}</td>`).join('')}</tr></table>`;
  } else {
    html = '<div class="note">Pick a chord above to compare against its just and 12-TET forms.</div>';
  }
  if (html !== lastDelta) {
    $('tune-delta').innerHTML = html;
    lastDelta = html;
  }
}

const scope = createScope($('scope-canvas'), localStorage.getItem('scopeView') === 'spectrum' ? 'spectrum' : 'wave');
const scopeButton = $('scope');
const scopeLabel = () => {
  scopeButton.dataset.view = scope.view; // lights its icon
  scopeButton.setAttribute('aria-label', scope.view === 'wave' ? 'Output waveform: click for the spectrum' : 'Output spectrum: click for the waveform');
};
scopeLabel();
scopeButton.addEventListener('click', () => {
  scopeToggle(scope);
  localStorage.setItem('scopeView', scope.view);
  scopeLabel();
});

// ---------------------------------------------------------------- loop
applyMode();
applyRef();
// The pin's roughness as a needle on the legend, on the surface's colour scale (hidden while
// the pin is off the landscape).
const legendNeedle = $('legend-needle');
let legendNeedleAt = '';
function updateLegendNeedle() {
  const pin = renderer.pin;
  const colourAt = pin ? rendererColourAt(renderer, pin.u, pin.v) : null;
  const at = colourAt === null ? '' : colourAt.toFixed(4);
  if (at === legendNeedleAt) return;
  legendNeedleAt = at;
  legendNeedle.hidden = !at;
  if (at) legendNeedle.style.setProperty('--at', at);
}
let stageWasHidden = false;
function loop() {
  requestAnimationFrame(loop); // first, so one failing frame can't freeze everything
  // the GPU computes the dyad curve in well under a frame, so it needn't wait for a drag to settle
  if (timbre && settlerTake(curveSettler, renderer.gpuCompute))
    dyadCurveUpdate(curve, timbre, state.f0, state.range, rendererComputeDyad(renderer, state.f0, state.range, DYAD_SAMPLES));
  // the readout and tuner read the field even while the landscape is hidden
  if (renderer.dirty && renderer.timbre) rendererComputeField(renderer);
  if (settlerTake(minimaSettler)) rebuildMinima();
  // while a drag's slow work waits, dim what it would change
  $('curve').classList.toggle('stale', settlerPending(curveSettler));
  labelsRoot.classList.toggle('stale', settlerPending(minimaSettler));

  renderer.cursor = uvOf(state.hover);
  renderer.pin = uvOf(state.pin);
  // on Dyad × register, the row the dyad curve is a slice of: the root's
  renderer.cut = state.mode === 1 ? uvOf({ x: renderer.params.xRange[0], y: Math.log2(state.f0) })?.v ?? null : null;
  const stageHidden = canvas.clientWidth === 0; // hidden beside the panels, or on another tab
  if (!stageHidden) {
    if (stageWasHidden) rendererRequestDraw(renderer);
    // the number as the slider itself writes it ("50", not "50.0"), so unchanged means no write
    setValue(zoomSlider, String(+(rendererZoomLevel(renderer) * 100).toFixed(1)));
    // gold dots on the valleys; none while the labels wait to be rebuilt
    renderer.points = settlerPending(minimaSettler) ? [] : minima.map((minimum) => rendererWorldAt(renderer, minimum.u, minimum.v, 0.01));
    if (rendererDrawFrame(renderer)) placeLabels(); // labels move only when the view does
    updateLegendNeedle();
  }
  stageWasHidden = stageHidden;
  updateReadout();
  updateTuner();
  envelopeViewUpdate(envelope, timbre, state.f0, timbreVersion);
  scopeUpdate(scope, synth);
}
requestAnimationFrame(loop);
// Started. For automation: the app loads its shaders before anything above runs, which the
// page's load event doesn't wait for, so the tests wait for this instead.
document.body.dataset.ready = '';
