// The synth, rendered offline: what it plays, compared with the envelope maths the graph draws.

import { suite, test, assertTrue, assertEqual, assertClose } from './runner.js';
import { createSynth, synthNoteOn, synthNoteOff, synthPluck, synthStartDrone, synthStopAll, SYNTH_CLICK_HOLD } from '../src/audio.js';
import { envelopeAmp } from '../src/envelope.js';

const SAMPLE_RATE = 44100;
const NOTE_LEVEL = 0.42; // synthNoteOn's level for one note whose amplitudes sum to 1
const LEAD_IN = 0.015; // synthNoteOn starts notes this far ahead of the context clock

// A synth on an OfflineAudioContext with a one-partial timbre, wired like wake() wires the real
// one (a bus, and a reverb into the same mix). The reverb is muted unless `wet` is given, so
// levels can be compared with the envelope maths. play(synth, context) schedules what to hear;
// it may use context.suspend(time) to act mid-render. Resolves to level(from, to): the RMS of
// the output between two times, and amplitude(time): the sine's peak around `time` relative
// to a full-level note.
async function renderOffline(play, { seconds = 3, params = {}, timbre = null, wet: wetLevel = 0 } = {}) {
  const synth = createSynth();
  Object.assign(synth.params, params);
  const context = new OfflineAudioContext(1, SAMPLE_RATE * seconds, SAMPLE_RATE);
  synth.context = context;
  const mix = context.createGain();
  mix.connect(context.destination);
  synth.bus = context.createGain();
  synth.bus.connect(mix);
  const convolver = context.createConvolver();
  const impulse = context.createBuffer(1, SAMPLE_RATE, SAMPLE_RATE);
  const samples = impulse.getChannelData(0);
  // decaying noise from a fixed seed, so every run hears the same room
  let seed = 1;
  const noise = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 31) - 1;
  for (let i = 0; i < samples.length; i++) samples[i] = noise() * Math.pow(1 - i / samples.length, 4);
  convolver.buffer = impulse;
  const wet = context.createGain();
  wet.gain.value = wetLevel;
  synth.bus.connect(convolver);
  convolver.connect(wet);
  wet.connect(mix);
  synth.reverb = { convolver, wet, into: mix };
  synth.timbre = timbre ?? { ratios: new Float32Array([1]), amps: new Float32Array([1]), count: 1 };
  await play(synth, context);
  const output = (await context.startRendering()).getChannelData(0);
  const level = (from, to) => {
    let sum = 0;
    const first = Math.floor(from * SAMPLE_RATE), last = Math.floor(to * SAMPLE_RATE);
    for (let i = first; i < last; i++) sum += output[i] * output[i];
    return Math.sqrt(sum / (last - first));
  };
  const amplitude = (time) => (level(time - 0.01, time + 0.01) * Math.SQRT2) / NOTE_LEVEL;
  return { synth, level, amplitude };
}

// Act at `time` seconds into an offline render.
const at = (context, time, action) => context.suspend(time).then(() => { action(); context.resume(); });

suite('Audio', () => {
  test('a click follows the graphed envelope: attack, decay to the sustain level, release after the hold', async () => {
    const params = { attack: 0.01, decay: 0.8, sustain: 0.3, release: 0.4, damping: 0.6 };
    const { amplitude } = await renderOffline((synth) => synthPluck(synth, [441]), { params, seconds: 2.5 });
    // during the hold (well clear of the attack and the release's steep start)
    for (const time of [0.3, 0.8, 1.4]) assertClose(amplitude(time + LEAD_IN), envelopeAmp(params, time, 1), 0.02, `level at ${time} s`);
    assertClose(amplitude(1.4 + LEAD_IN), 0.3, 0.02, 'settled on the sustain level');
    assertTrue(amplitude(1.9 + LEAD_IN) < 0.01, 'faded after the release');
  });

  test('a held note fades with the release as soon as it is let go', async () => {
    const params = { attack: 0.01, decay: 1, sustain: 1, release: 0.3, damping: 0.6 };
    const { amplitude } = await renderOffline((synth, context) => {
      const note = synthNoteOn(synth, [441]);
      return void at(context, 0.5, () => synthNoteOff(synth, note));
    }, { params, seconds: 1.5 });
    assertClose(amplitude(0.4), 1, 0.02, 'held at full level (100% sustain)');
    // release: −60 dB in 0.3 s, so 0.1 s after letting go it is down about 20 dB
    assertClose(amplitude(0.6), Math.exp(-0.1 * 6.9 / 0.3), 0.03, 'a tenth of a second into the release');
    assertTrue(amplitude(0.9) < 0.005, 'gone after the release');
  });

  test('a tap (let go with the click hold) sounds for the full 1.5 s', async () => {
    const params = { attack: 0.01, decay: 1, sustain: 1, release: 0.2, damping: 0.6 };
    const { amplitude } = await renderOffline((synth, context) => {
      const note = synthNoteOn(synth, [441]);
      return void at(context, 0.1, () => synthNoteOff(synth, note, SYNTH_CLICK_HOLD));
    }, { params, seconds: 2.5 });
    assertClose(amplitude(1.4), 1, 0.02, 'still held just before 1.5 s');
    assertTrue(amplitude(1.75) < 0.01, 'released at 1.5 s');
  });

  test('damping makes higher partials fade faster', async () => {
    const params = { attack: 0.005, decay: 2, sustain: 0, release: 2, damping: 1 };
    const one = { ratios: new Float32Array([1]), amps: new Float32Array([1]), count: 1 };
    const four = { ratios: new Float32Array([4]), amps: new Float32Array([1]), count: 1 };
    const low = await renderOffline((synth) => synthPluck(synth, [220]), { params, timbre: one, seconds: 1 });
    const high = await renderOffline((synth) => synthPluck(synth, [220]), { params, timbre: four, seconds: 1 });
    assertClose(low.amplitude(0.5), envelopeAmp(params, 0.5 - LEAD_IN, 1), 0.02, 'the fundamental');
    assertClose(high.amplitude(0.5), envelopeAmp(params, 0.5 - LEAD_IN, 4), 0.02, 'the 4th partial');
    assertTrue(high.amplitude(0.5) < low.amplitude(0.5) / 2, 'the 4th partial is well below the fundamental');
  });

  test('Stop silences ringing, held and scheduled notes, the drone and the reverb at once', async () => {
    const params = { attack: 0.004, decay: 20, sustain: 0, release: 20, damping: 0.6 };
    const timbre = { ratios: new Float32Array([1, 2, 3]), amps: new Float32Array([1, 0.5, 0.3]), count: 3 };
    const seen = {};
    const { level, synth } = await renderOffline((synth, context) => {
      synthPluck(synth, [220]); // rings for 20 s
      synthPluck(synth, [277, 330, 440], 0.3); // an arpeggio: its last note is due at 0.6 s
      seen.held = synthNoteOn(synth, [165]);
      synthStartDrone(synth, [110, 165]);
      at(context, 0.5, () => {
        seen.notesBefore = synth.notes.size;
        synthStopAll(synth);
      });
    }, { params, timbre, seconds: 1.5, wet: 0.2 });
    assertEqual(seen.notesBefore, 3, 'notes tracked before stopping');
    assertEqual(synth.notes.size, 0, 'notes tracked after stopping');
    assertEqual(synth.drone, null, 'drone');
    assertTrue(seen.held.stopped && seen.held.released, 'the held note is marked stopped and released');
    const before = level(0.3, 0.5), after = level(0.56, 1.5);
    assertTrue(before > 0.1, `sounding before the stop (RMS ${before.toFixed(3)})`);
    assertTrue(after < before / 50, `at least 34 dB down from 60 ms after the stop (RMS ${after.toFixed(4)} vs ${before.toFixed(3)})`);
  });

  test('Stop leaves a working reverb for the next note', async () => {
    const { level } = await renderOffline((synth, context) => {
      synthPluck(synth, [220]);
      at(context, 0.2, () => {
        synthStopAll(synth);
        synthPluck(synth, [330]);
      });
    }, { params: { attack: 0.005, decay: 3, sustain: 0, release: 3, damping: 0.6 }, seconds: 1, wet: 0.2 });
    assertTrue(level(0.4, 0.6) > 0.05, 'the note played after Stop is heard');
  });
});
