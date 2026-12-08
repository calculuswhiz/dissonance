// Additive synth: one sine oscillator per partial, so inharmonic timbres sound
// exactly like the spectrum the model sees.
//
// - synthPartials / synthDecayTau / synthHeldLevel: pure helpers (noiseImpulse is private)
// - SYNTH_CLICK_HOLD: how long a click holds its note
// - createSynth: the synth's state (audio graph, current timbre, any drone)
// - synthWake / synthRenew / synthSetVolume / synthSetTimbre / synthNoteOn / synthNoteOff /
//   synthPluck / synthStartDrone / synthRetuneDrone / synthStopDrone / synthStopAll: act on a synth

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

// Exponential time constant of a partial with ratio r: `decay` is the fundamental's time to fall
// ~60 dB, and damping makes higher partials die faster. For the release, pass { decay: release, damping }.
export const synthDecayTau = ({ decay, damping }, ratio) => (decay / 6.9) * Math.pow(Math.max(ratio, 0.25), -damping);

// A click (synthPluck) holds its notes this long before releasing them, like a short key press.
export const SYNTH_CLICK_HOLD = 1.5;

// Level (0…1) of a held partial `time` seconds into its note: up the attack, then falling with
// the decay towards the sustain level. tau: the partial's decay time constant.
export function synthHeldLevel({ attack, sustain }, time, tau) {
  if (time <= 0) return 0;
  if (time < attack) return time / attack;
  return sustain + (1 - sustain) * Math.exp(-(time - attack) / tau);
}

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

// The synth's state. `params` is read and written by the app's sliders and presets: attack (s),
// decay (s to −60 dB while held), sustain (level held to, 0…1), release (s to −60 dB once let
// go), damping (how much faster high partials fade) and volume. `onNote(note)` may be set to
// hear about played notes (see synthNoteOn).
// The audio graph is made on the first note (browsers need a gesture first).
export function createSynth() {
  return {
    params: { attack: 0.006, decay: 3, sustain: 1, release: 0.6, damping: 0.6, volume: 0.7 },
    onNote: null,
    context: null, // AudioContext
    output: null,
    bus: null,
    reverb: null, // { convolver, wet, into: the node the wet signal joins }
    notes: new Set(), // notes still sounding or scheduled, for synthStopAll
    timbre: null,
    drone: null, // { output, voices: [[{ oscillator, fader, ratio, amp }]], frequencies }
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
  synth.context = synth.output = synth.bus = synth.reverb = synth.drone = null;
  synth.notes.clear();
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
  addReverb(synth, compressor, noiseImpulse(context, 2.6));
  compressor.connect(output);
  output.connect(context.destination);
}

// A small-room reverb from the bus into `into` (synthStopAll swaps in a fresh one to cut its tail).
function addReverb(synth, into, impulse) {
  const { context, bus } = synth;
  const convolver = context.createConvolver();
  convolver.buffer = impulse;
  const wet = context.createGain();
  wet.gain.value = 0.2;
  bus.connect(convolver);
  convolver.connect(wet);
  wet.connect(into);
  synth.reverb = { convolver, wet, into };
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
  drone.output.gain.setTargetAtTime(0.3 / Math.pow(drone.frequencies.length, 0.6) / sum, now, 0.03);
  for (const [noteIndex, frequency] of drone.frequencies.entries()) {
    for (const [i, voice] of drone.voices[noteIndex].entries()) {
      voice.ratio = list[i].r;
      voice.amp = list[i].a;
      voice.oscillator.frequency.setTargetAtTime(Math.min(frequency * voice.ratio, nyquist), now, 0.02);
      voice.fader.gain.setTargetAtTime(frequency * voice.ratio < nyquist ? voice.amp : 0, now, 0.02);
    }
  }
}

// Start notes that rise through the attack, then fall with the decay towards the sustain level
// until synthNoteOff, then fade with the release. stagger: seconds between successive notes'
// starts. only: play these partials ({r, a, ph}) instead of the instrument's, e.g. one partial alone.
// Returns the note: { context, params (the envelope it was started with), voices,
// starts (performance.now() ms of each note's start), releases (performance.now() ms each note
// starts fading, null while held), released, stopped (cut off by synthStopAll) }, or null
// with no timbre yet.
export function synthNoteOn(synth, frequencies, stagger = 0, only = null) {
  if (!synth.timbre) return null;
  wake(synth);
  const { context, bus } = synth;
  const nyquist = context.sampleRate * 0.45;
  const { list, sum } = only ? { list: only, sum: only.reduce((total, partial) => total + partial.a, 0) || 1 } : synthPartials(synth.timbre);
  const params = { ...synth.params };
  const { attack, sustain } = params;
  const level = 0.42 / Math.pow(frequencies.length, 0.6) / sum;
  const startTime = context.currentTime + 0.015;
  const startedAt = performance.now() + 15;
  const note = {
    context,
    params,
    voices: [],
    starts: frequencies.map((_, noteIndex) => startedAt + noteIndex * stagger * 1000),
    releases: frequencies.map(() => null),
    ends: frequencies.map(() => null), // context time each note's oscillators stop
    released: false,
    stopped: false,
  };
  for (const [noteIndex, frequency] of frequencies.entries()) {
    const noteStart = startTime + noteIndex * stagger;
    const output = context.createGain();
    output.gain.value = level;
    output.connect(bus);
    const partials = [];
    for (const { r: ratio, a: amp, ph: phase } of list) {
      const partialFrequency = frequency * ratio;
      if (partialFrequency > nyquist || partialFrequency < 15) continue;
      const oscillator = makeOscillator(synth, partialFrequency, phase);
      const fader = context.createGain(); // this partial's own level, under the note's output
      const decayTau = synthDecayTau(params, ratio);
      fader.gain.setValueAtTime(0, noteStart);
      fader.gain.linearRampToValueAtTime(amp, noteStart + attack);
      if (sustain < 1) fader.gain.setTargetAtTime(amp * sustain, noteStart + attack, decayTau);
      oscillator.connect(fader).connect(output);
      oscillator.start(noteStart);
      partials.push({ oscillator, fader, amp, decayTau, releaseTau: synthDecayTau({ decay: params.release, damping: params.damping }, ratio) });
    }
    note.voices.push({ output, start: noteStart, peak: noteStart + attack, partials });
  }
  synth.notes.add(note);
  synth.onNote?.(note);
  return note;
}

// Fade one of a note's voices with the release, from `time` (context seconds) or the end of its
// attack, whichever is later: each partial carries on from the level it has reached by then.
function releaseVoice(synth, note, voiceIndex, time) {
  const { output, start, peak, partials } = note.voices[voiceIndex];
  const now = note.context.currentTime;
  const releaseTime = Math.max(time, now, peak + 0.001); // just after the peak, so the attack ramp survives the cancel
  note.releases[voiceIndex] = performance.now() + (releaseTime - now) * 1000;
  let end = releaseTime;
  for (const { oscillator, fader, amp, decayTau, releaseTau } of partials) {
    fader.gain.cancelScheduledValues(releaseTime);
    fader.gain.setValueAtTime(amp * synthHeldLevel(note.params, releaseTime - start, decayTau), releaseTime);
    fader.gain.setTargetAtTime(0, releaseTime, releaseTau);
    const stop = releaseTime + releaseTau * 7 + 0.05;
    oscillator.stop(stop);
    end = Math.max(end, stop);
  }
  note.ends[voiceIndex] = end;
  setTimeout(() => {
    output.disconnect();
    if (note.ends.every((voiceEnd) => voiceEnd !== null && voiceEnd <= note.context.currentTime)) synth.notes.delete(note);
  }, (end - now + 0.5) * 1000);
}

// Let a held note go: it fades with the release (from its peak, if the attack isn't over).
// minimumHold: seconds each of its notes sounds before fading, counted from its own start
// (SYNTH_CLICK_HOLD turns a tap into a click).
export function synthNoteOff(synth, note, minimumHold = 0) {
  if (!note || note.released) return;
  note.released = true;
  if (note.context.state === 'closed') return; // its context was replaced; nothing left to fade
  for (const [voiceIndex, voice] of note.voices.entries()) releaseVoice(synth, note, voiceIndex, voice.start + minimumHold);
}

// A click: each note is held for SYNTH_CLICK_HOLD seconds from its own start, then released.
export function synthPluck(synth, frequencies, stagger = 0, only = null) {
  synthNoteOff(synth, synthNoteOn(synth, frequencies, stagger, only), SYNTH_CLICK_HOLD);
}

// Silence everything at once: notes held, ringing or still to come (an arpeggio's later
// notes), the drone, and the reverb's tail. Held notes count as released.
export function synthStopAll(synth) {
  if (!synth.context || synth.context.state === 'closed') return;
  const { context } = synth;
  const now = context.currentTime, FADE = 0.03; // seconds: quick, but no click
  const fadeOut = (gain) => {
    gain.cancelScheduledValues(now);
    gain.setValueAtTime(gain.value, now);
    gain.linearRampToValueAtTime(0, now + FADE);
  };
  for (const note of synth.notes) {
    note.released = note.stopped = true;
    for (const { output, partials } of note.voices) {
      fadeOut(output.gain);
      for (const { oscillator } of partials) {
        try {
          oscillator.stop(now + FADE + 0.01); // (older Safari refuses a second stop; the fade has it covered)
        } catch {}
      }
      setTimeout(() => output.disconnect(), (FADE + 0.1) * 1000);
    }
  }
  synth.notes.clear();
  synthStopDrone(synth, FADE);
  // the reverb keeps ringing what it was fed: fade it out and swap in a fresh one
  const { convolver, wet, into } = synth.reverb;
  fadeOut(wet.gain);
  setTimeout(() => { convolver.disconnect(); wet.disconnect(); }, (FADE + 0.1) * 1000);
  addReverb(synth, into, convolver.buffer);
}

export function synthStartDrone(synth, frequencies) {
  if (!synth.timbre) return;
  wake(synth);
  const { context, bus } = synth;
  const now = context.currentTime;
  if (synth.drone) synthStopDrone(synth);
  const { list, sum } = synthPartials(synth.timbre);
  const nyquist = context.sampleRate * 0.45;
  const output = context.createGain();
  const level = 0.3 / Math.pow(frequencies.length, 0.6) / sum;
  output.gain.setValueAtTime(0, now);
  output.gain.linearRampToValueAtTime(level, now + 0.12);
  output.connect(bus);
  const voices = frequencies.map((frequency) =>
    list.map(({ r: ratio, a: amp, ph: phase }) => {
      const oscillator = makeOscillator(synth, Math.min(frequency * ratio, nyquist), phase); // muted above Nyquist; clamped so the browser doesn't warn
      const fader = context.createGain();
      fader.gain.value = frequency * ratio < nyquist ? amp : 0;
      oscillator.connect(fader).connect(output);
      oscillator.start(now);
      return { oscillator, fader, ratio, amp };
    })
  );
  synth.drone = { output, voices, frequencies: frequencies.slice() };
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
  for (const [noteIndex, frequency] of frequencies.entries()) {
    for (const { oscillator, fader, ratio, amp } of drone.voices[noteIndex]) {
      oscillator.frequency.setTargetAtTime(Math.min(frequency * ratio, nyquist), now, 0.035);
      fader.gain.setTargetAtTime(frequency * ratio < nyquist ? amp : 0, now, 0.02);
    }
  }
}

// fade: seconds to fade out over.
export function synthStopDrone(synth, fade = 0.15) {
  const drone = synth.drone;
  if (!drone) return;
  synth.drone = null;
  const now = synth.context.currentTime;
  drone.output.gain.cancelScheduledValues(now);
  drone.output.gain.setValueAtTime(drone.output.gain.value, now);
  drone.output.gain.linearRampToValueAtTime(0, now + fade);
  for (const voices of drone.voices) for (const { oscillator } of voices) oscillator.stop(now + fade + 0.05);
  setTimeout(() => drone.output.disconnect(), (fade + 0.25) * 1000);
}
