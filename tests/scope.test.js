// The output scope: it draws the waveform or the spectrum (a click switches) while sound comes
// through, then lies flat and stops redrawing. Driven with audio rendered offline, so nothing
// plays out loud.

import { suite, test, assertTrue, assertEqual } from './runner.js';
import { createScope, scopeToggle, scopeUpdate } from '../src/scope.js';

const SAMPLE_RATE = 44100;

// A canvas the size of the real one, on the page so it has a layout size.
function makeScope() {
  const canvas = document.createElement('canvas');
  canvas.style.cssText = 'position: fixed; left: -200px; top: 0; width: 92px; height: 22px';
  document.body.append(canvas);
  return { scope: createScope(canvas), canvas, remove: () => canvas.remove() };
}

// the rows of a canvas with anything drawn on them
function drawnRows(canvas) {
  const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
  const rows = new Set();
  for (let y = 0; y < canvas.height; y++) for (let x = 0; x < canvas.width; x++) if (data[(y * canvas.width + x) * 4 + 3] > 0) rows.add(y);
  return [...rows];
}

// Count the redraws of a canvas from now on.
function countRedraws(canvas) {
  const counter = { redraws: 0 };
  const context = canvas.getContext('2d'), clear = context.clearRect;
  context.clearRect = function (...parts) {
    counter.redraws++;
    return clear.apply(this, parts);
  };
  return counter;
}

// A tone into a gain standing in for the synth's output; each check runs with the render paused
// at its time (seconds). The scope sees { output, context } as it would a synth.
async function renderWith(checks, { toneUntil = 0.5 } = {}) {
  const context = new OfflineAudioContext(1, SAMPLE_RATE * 2, SAMPLE_RATE);
  const output = context.createGain();
  output.connect(context.destination);
  const tone = context.createOscillator();
  tone.type = 'sawtooth';
  tone.frequency.value = 220;
  tone.connect(output);
  tone.start(0);
  tone.stop(toneUntil);
  const synth = { output, context: { state: 'running' } }; // the offline context is 'suspended' while paused
  for (const [time, check] of checks)
    context.suspend(time).then(() => {
      check(synth);
      context.resume();
    });
  await context.startRendering();
}

suite('Output scope', () => {
  test('before any sound: a flat line, across the middle for the waveform and along the floor for the spectrum', () => {
    const { scope, canvas, remove } = makeScope();
    const silence = { output: null, context: null };
    try {
      scopeUpdate(scope, silence);
      const waveRows = drawnRows(canvas);
      assertTrue(waveRows.length > 0 && waveRows.length <= 4, `one thin line (${waveRows.length} rows)`);
      assertTrue(Math.abs(waveRows[0] - canvas.height / 2) <= 3, 'across the middle');
      scopeToggle(scope);
      assertEqual(scope.view, 'spectrum', 'view after a toggle');
      scopeUpdate(scope, silence); // frozen, but a toggle redraws
      const spectrumRows = drawnRows(canvas);
      assertTrue(spectrumRows.length > 0 && spectrumRows.length <= 4 && Math.min(...spectrumRows) >= canvas.height - 5, `along the bottom (rows ${spectrumRows})`);
      scopeToggle(scope);
      assertEqual(scope.view, 'wave', 'view after a second toggle');
    } finally {
      remove();
    }
  });

  test('while sound comes through it draws the waveform, or the spectrum after a toggle; once it stops it lies flat and stops redrawing', async () => {
    const { scope, canvas, remove } = makeScope();
    const seen = {};
    try {
      await renderWith([
        // the first update taps the output (as the app's first frame after the synth wakes);
        // the analyser hears what is rendered from then on
        [0.05, (synth) => scopeUpdate(scope, synth)],
        [0.3, (synth) => {
          scopeUpdate(scope, synth);
          seen.wave = drawnRows(canvas).length;
          scopeToggle(scope);
          scopeUpdate(scope, synth);
          seen.spectrum = drawnRows(canvas);
        }],
        [1.0, (synth) => {
          scopeUpdate(scope, synth); // half a second after the tone stopped
          seen.flat = drawnRows(canvas);
          const counter = countRedraws(canvas);
          for (let frame = 0; frame < 5; frame++) scopeUpdate(scope, synth);
          seen.redraws = counter.redraws;
        }],
      ]);
      assertTrue(seen.wave > canvas.height / 2, `the waveform fills most of the height (${seen.wave} of ${canvas.height} rows)`);
      assertTrue(seen.spectrum.length > canvas.height / 3 && Math.min(...seen.spectrum) < canvas.height / 2, `the spectrum rises off the floor (rows ${Math.min(...seen.spectrum)}–${Math.max(...seen.spectrum)})`);
      assertTrue(seen.flat.length <= 4 && Math.min(...seen.flat) >= canvas.height - 5, `the spectrum lies flat again (rows ${seen.flat})`);
      assertEqual(seen.redraws, 0, 'redraws while silent');
    } finally {
      remove();
    }
  });
});
