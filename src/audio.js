// Additive synth: one sine oscillator per partial, so inharmonic timbres sound
// exactly like the spectrum the model sees.
//
// - synthPartials / synthDecayTau: pure helpers (noiseImpulse is private)
// - createSynth: the synth's state (audio graph, current timbre, any drone)
// - synthWake / synthRenew / synthSetVolume / synthSetTimbre / synthNoteOn / synthNoteOff /
//   synthPluck / synthStartDrone / synthRetuneDrone / synthStopDrone: act on a synth

// timbre { ratios, amps, phases?, count } → [{ r, a, ph }] and the amplitude sum (for levels)
export function synthPartials(timbre) {
  const list = [];
  let sum = 0;
  for (let i = 0; i < timbre.count; i++) {
    list.push({ r: timbre.ratios[i], a: timbre.amps[i], ph: timbre.phases?.[i] ?? 0 });
    sum += timbre.amps[i];
  }
  return { list, sum: sum || 1 };
}

// Exponential decay time constant of a partial with ratio r: `decay` is the fundamental's
// time to fall ~60 dB, and damping makes higher partials die faster.
export const synthDecayTau = ({ decay, damping }, ratio) => (decay / 6.9) * Math.pow(Math.max(ratio, 0.25), -damping);

// Stereo noise burst with a falling tail, used as a small-room reverb impulse.
function noiseImpulse(context, seconds) {
  const length = Math.floor(context.sampleRate * seconds);
  const buffer = context.createBuffer(2, length, context.sampleRate);
  for (let channel = 0; channel < 2; channel++) {
    const samples = buffer.getChannelData(channel);
    for (let i = 0; i < length; i++) samples[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / length, 4);
  }
  return buffer;
}

// The synth's state. `params` (attack, decay, damping, volume) is read and written by the
// app's sliders; `onNote(note)` may be set to hear about played notes (see synthNoteOn).
// The audio graph is made on the first note (browsers need a gesture first).
export function createSynth() {
  return {
    params: { attack: 0.006, decay: 3.0, damping: 0.6, volume: 0.7 },
    onNote: null,
    context: null, // AudioContext
    output: null,
    bus: null,
    timbre: null,
    drone: null, // { gain, voices: [[{ oscillator, gain, ratio, amp }]], frequencies }
    waves: new Map(), // phase -> PeriodicWave (belongs to the context)
    renew: false, // remake the audio graph at the next wake (see synthRenew)
  };
}

// Bring the audio back if the browser stopped it. iOS Safari leaves the context 'suspended' or
// 'interrupted' after a screen lock, a call or a long idle, and only resumes it inside a user
// gesture, so call this from gestures. Does nothing before the first note has made the graph.
export function synthWake(synth) {
  if (!synth.context) return;
  if (synth.renew || synth.context.state === 'closed') return rebuild(synth);
  if (synth.context.state !== 'running') synth.context.resume().catch(() => {});
}

// Remake the audio graph at the next wake. For when the page has been away a long time:
// iOS can come back with a context that says it's running but makes no sound.
export function synthRenew(synth) {
  if (synth.context) synth.renew = true;
}

// Swap in a fresh context, carrying a sounding drone across.
function rebuild(synth) {
  const droneFrequencies = synth.drone?.frequencies;
  const old = synth.context;
  synth.context = synth.output = synth.bus = synth.drone = null;
  synth.waves.clear();
  synth.renew = false;
  old.close().catch(() => {});
  wake(synth);
  if (droneFrequencies) synthStartDrone(synth, droneFrequencies);
}

// Make the audio graph on first use, or bring it back.
function wake(synth) {
  if (synth.context) return synthWake(synth);
  const context = (synth.context = new AudioContext());
  const output = (synth.output = context.createGain());
  output.gain.value = synth.params.volume;
  const compressor = context.createDynamicsCompressor();
  compressor.threshold.value = -16;
  compressor.knee.value = 12;
  compressor.ratio.value = 4;
  compressor.attack.value = 0.004;
  compressor.release.value = 0.25;
  const bus = (synth.bus = context.createGain());
  bus.connect(compressor);
  const convolver = context.createConvolver();
  convolver.buffer = noiseImpulse(context, 2.6);
  const wet = context.createGain();
  wet.gain.value = 0.2;
  bus.connect(convolver);
  convolver.connect(wet);
  wet.connect(compressor);
  compressor.connect(output);
  output.connect(context.destination);
}

// An oscillator that starts at sin(phase) instead of sin(0).
function makeOscillator({ context, waves }, frequency, phase) {
  const oscillator = context.createOscillator();
  oscillator.frequency.value = frequency;
  const wrapped = Math.round((((phase % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)) * 1000) / 1000;
  if (wrapped > 1e-3 && wrapped < 2 * Math.PI - 1e-3) {
    let wave = waves.get(wrapped);
    if (!wave) {
      // sin(ωt + φ) = sin φ · cos ωt + cos φ · sin ωt
      const real = new Float32Array([0, Math.sin(wrapped)]), imag = new Float32Array([0, Math.cos(wrapped)]);
      wave = context.createPeriodicWave(real, imag, { disableNormalization: true });
      waves.set(wrapped, wave);
    }
    oscillator.setPeriodicWave(wave);
  }
  return oscillator;
}

export function synthSetVolume(synth, volume) {
  synth.params.volume = volume;
  if (synth.context) synth.output.gain.setTargetAtTime(volume, synth.context.currentTime, 0.02);
}

export function synthSetTimbre(synth, timbre) {
  synth.timbre = timbre;
  const drone = synth.drone;
  if (!drone) return;
  if (drone.voices[0].length !== timbre.count) return synthStartDrone(synth, drone.frequencies);
  // same partial count: retune in place so editing doesn't click
  const { list, sum } = synthPartials(timbre);
  const now = synth.context.currentTime;
  const nyquist = synth.context.sampleRate * 0.45;
  drone.gain.gain.setTargetAtTime(0.3 / Math.pow(drone.frequencies.length, 0.6) / sum, now, 0.03);
  drone.frequencies.forEach((frequency, noteIndex) =>
    drone.voices[noteIndex].forEach((voice, i) => {
      voice.ratio = list[i].r;
      voice.amp = list[i].a;
      voice.oscillator.frequency.setTargetAtTime(Math.min(frequency * voice.ratio, nyquist), now, 0.02);
      voice.gain.gain.setTargetAtTime(frequency * voice.ratio < nyquist ? voice.amp : 0, now, 0.02);
    })
  );
}

// Start notes that hold at full level after the attack until synthNoteOff, then fall away
// with the Sound decay. stagger: seconds between successive notes' starts. only: play these
// partials ({r, a, ph}) instead of the instrument's, e.g. one partial alone.
// Returns the note: { context, voices, starts (performance.now() ms of each note's start),
// releasedAt (performance.now() ms, null while held) }, or null with no timbre yet.
export function synthNoteOn(synth, frequencies, stagger = 0, only = null) {
  if (!synth.timbre) return null;
  wake(synth);
  const { context, bus } = synth;
  const nyquist = context.sampleRate * 0.45;
  const { list, sum } = only ? { list: only, sum: only.reduce((total, partial) => total + partial.a, 0) || 1 } : synthPartials(synth.timbre);
  const { attack } = synth.params;
  const level = 0.42 / Math.pow(frequencies.length, 0.6) / sum;
  const startTime = context.currentTime + 0.015;
  const startedAt = performance.now() + 15;
  const note = { context, voices: [], starts: frequencies.map((_, noteIndex) => startedAt + noteIndex * stagger * 1000), releasedAt: null };
  frequencies.forEach((frequency, noteIndex) => {
    const noteStart = startTime + noteIndex * stagger;
    const output = context.createGain();
    output.gain.value = level;
    output.connect(bus);
    const partials = [];
    for (const { r: ratio, a: amp, ph: phase } of list) {
      const partialFrequency = frequency * ratio;
      if (partialFrequency > nyquist || partialFrequency < 15) continue;
      const oscillator = makeOscillator(synth, partialFrequency, phase);
      const gain = context.createGain();
      gain.gain.setValueAtTime(0, noteStart);
      gain.gain.linearRampToValueAtTime(amp, noteStart + attack);
      oscillator.connect(gain).connect(output);
      oscillator.start(noteStart);
      partials.push({ oscillator, gain, tau: synthDecayTau(synth.params, ratio) });
    }
    note.voices.push({ output, peak: noteStart + attack, partials });
  });
  synth.onNote?.(note);
  return note;
}

// Let a held note fall away with the Sound decay (from its peak, if the attack isn't over).
export function synthNoteOff(synth, note) {
  if (!note || note.releasedAt !== null) return;
  note.releasedAt = performance.now();
  if (note.context.state === 'closed') return; // its context was replaced; nothing left to fade
  const now = note.context.currentTime;
  for (const { output, peak, partials } of note.voices) {
    const releaseTime = Math.max(now, peak);
    let end = releaseTime;
    for (const { oscillator, gain, tau } of partials) {
      gain.gain.setTargetAtTime(0, releaseTime, tau);
      const stop = releaseTime + tau * 7 + 0.05;
      oscillator.stop(stop);
      end = Math.max(end, stop);
    }
    setTimeout(() => output.disconnect(), (end - now + 0.5) * 1000);
  }
}

// A note released as soon as its attack ends: the instrument struck once.
export function synthPluck(synth, frequencies, stagger = 0, only = null) {
  synthNoteOff(synth, synthNoteOn(synth, frequencies, stagger, only));
}

export function synthStartDrone(synth, frequencies) {
  if (!synth.timbre) return;
  wake(synth);
  const { context, bus } = synth;
  const now = context.currentTime;
  if (synth.drone) synthStopDrone(synth);
  const { list, sum } = synthPartials(synth.timbre);
  const nyquist = context.sampleRate * 0.45;
  const gain = context.createGain();
  const level = 0.3 / Math.pow(frequencies.length, 0.6) / sum;
  gain.gain.setValueAtTime(0, now);
  gain.gain.linearRampToValueAtTime(level, now + 0.12);
  gain.connect(bus);
  const voices = frequencies.map((frequency) =>
    list.map(({ r: ratio, a: amp, ph: phase }) => {
      const oscillator = makeOscillator(synth, Math.min(frequency * ratio, nyquist), phase); // muted above Nyquist; clamped so the browser doesn't warn
      const partialGain = context.createGain();
      partialGain.gain.value = frequency * ratio < nyquist ? amp : 0;
      oscillator.connect(partialGain).connect(gain);
      oscillator.start(now);
      return { oscillator, gain: partialGain, ratio, amp };
    })
  );
  synth.drone = { gain, voices, frequencies: frequencies.slice() };
}

// Glide a sounding drone to new note frequencies (restarting it if the note count changed).
export function synthRetuneDrone(synth, frequencies) {
  const drone = synth.drone;
  if (!drone) return;
  if (frequencies.length !== drone.frequencies.length) return synthStartDrone(synth, frequencies);
  if (frequencies.every((frequency, i) => Math.abs(frequency - drone.frequencies[i]) < 1e-6)) return;
  const now = synth.context.currentTime;
  const nyquist = synth.context.sampleRate * 0.45;
  drone.frequencies = frequencies.slice();
  frequencies.forEach((frequency, noteIndex) =>
    drone.voices[noteIndex].forEach(({ oscillator, gain: partialGain, ratio, amp }) => {
      oscillator.frequency.setTargetAtTime(Math.min(frequency * ratio, nyquist), now, 0.035);
      partialGain.gain.setTargetAtTime(frequency * ratio < nyquist ? amp : 0, now, 0.02);
    })
  );
}

export function synthStopDrone(synth) {
  const drone = synth.drone;
  if (!drone) return;
  synth.drone = null;
  const now = synth.context.currentTime;
  drone.gain.gain.cancelScheduledValues(now);
  drone.gain.gain.setValueAtTime(drone.gain.gain.value, now);
  drone.gain.gain.linearRampToValueAtTime(0, now + 0.15);
  drone.voices.flat().forEach(({ oscillator }) => oscillator.stop(now + 0.2));
  setTimeout(() => drone.gain.disconnect(), 400);
}
