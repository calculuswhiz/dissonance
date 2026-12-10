// Sensory dissonance model (Plomp & Levelt 1965, parameterised by Sethares 1993)
// and timbre construction helpers.

export const MAX_PARTIALS = 24;

// Sethares' constants. s scales the curve to the critical bandwidth at the lower
// frequency, so the same interval is rougher in the bass than in the treble.
export const MODEL = { dstar: 0.24, s1: 0.0207, s2: 18.96, b1: 3.51, b2: 5.75 };

export function pairDissonance(f1, a1, f2, a2) {
  const lower = f1 < f2 ? f1 : f2;
  const bandScale = MODEL.dstar / (MODEL.s1 * lower + MODEL.s2);
  const x = Math.abs(f2 - f1) * bandScale;
  if (x > 10) return 0;
  return Math.min(a1, a2) * (Math.exp(-MODEL.b1 * x) - Math.exp(-MODEL.b2 * x));
}

// Dissonance between two notes with the same timbre (intra-note pairs excluded:
// they are a constant offset and only blur the shape).
export function noteDissonance(first, second, timbre) {
  const { ratios, amps, count } = timbre;
  let total = 0;
  for (let i = 0; i < count; i++) {
    const partialFrequency = first * ratios[i];
    for (let j = 0; j < count; j++) {
      total += pairDissonance(partialFrequency, amps[i], second * ratios[j], amps[j]);
    }
  }
  return total;
}

export function chordDissonance(frequencies, timbre) {
  let total = 0;
  for (let i = 0; i < frequencies.length; i++)
    for (let j = i + 1; j < frequencies.length; j++) total += noteDissonance(frequencies[i], frequencies[j], timbre);
  return total;
}

// ---------------------------------------------------------------------------
// Instrument state -> timbre

export function defaultInstrument() {
  return {
    n: MAX_PARTIALS,
    amps: Float32Array.from({ length: MAX_PARTIALS }, (_, i) => 1 / (i + 1)),
    detune: new Float32Array(MAX_PARTIALS), // cents, per partial
    // starting phase of each partial's sine, radians. Shapes the waveform only: the
    // roughness model (and, for steady tones, the ear) ignores phase.
    phase: new Float32Array(MAX_PARTIALS),
    stretch: 2.0, // frequency ratio of the "octave" partial (2 = harmonic)
    B: 0, // piano-style stiffness inharmonicity
  };
}

export function baseRatio(k, inst) {
  // k is 1-based partial number
  const stretched = k ** Math.log2(inst.stretch);
  const stiff = Math.sqrt(1 + inst.B * k * k) / Math.sqrt(1 + inst.B);
  return stretched * stiff;
}

export function partialRatio(k, inst) {
  return baseRatio(k, inst) * 2 ** (inst.detune[k - 1] / 1200);
}

// Compact timbre: only audible partials, used by model, GPU and synth.
export function buildTimbre(inst) {
  const ratios = [];
  const amps = [];
  const phases = [];
  for (let k = 1; k <= inst.n; k++) {
    const amp = inst.amps[k - 1];
    if (amp < 0.002) continue;
    ratios.push(partialRatio(k, inst));
    amps.push(amp);
    phases.push(inst.phase[k - 1]);
  }
  if (!ratios.length) {
    ratios.push(1);
    amps.push(0.002);
    phases.push(0);
  }
  return {
    ratios: Float32Array.from(ratios),
    amps: Float32Array.from(amps),
    phases: Float32Array.from(phases),
    count: ratios.length,
  };
}

// ---------------------------------------------------------------------------
// Presets

// Every preset fills all MAX_PARTIALS slots, so partial counts never differ between
// instruments: comparing two landscapes compares spectra, not how many partials each has.
function harmonic(ampAt) {
  const count = MAX_PARTIALS;
  return { n: count, amps: Array.from({ length: count }, (_, i) => ampAt(i + 1)) };
}
function explicit(ratios, amps) {
  return { n: ratios.length, amps: amps.slice(0, ratios.length), ratios };
}

// listed harmonic amplitudes, continued past the list as a power-law tail (∝ 1/k^p)
const list = (amps, power = 2) => harmonic((k) => (k <= amps.length ? amps[k - 1] : amps[amps.length - 1] * (amps.length / k) ** power));
// string plucked at fraction p of its length: modes with a node at p are missing
const pluck = (position, power) => (k) => Math.abs(Math.sin(Math.PI * k * position)) / k ** power;
// Phases for the textbook waveforms (sine-series convention: 0 = sin, π/2 = cos).
const HALF_PI = Math.PI / 2;
// triangle: sin terms with alternating sign, + − + − on harmonics 1, 3, 5, 7…
const trianglePhase = (k) => (k % 4 === 3 ? Math.PI : 0);
// pulse of duty d: cos terms weighted by sin(πkd), so the sign of that sets the phase
const pulsePhase = (duty) => (k) => HALF_PI + (Math.sin(Math.PI * k * duty) < 0 ? Math.PI : 0);
// 1/n spectrum with a resonance (formant) bump centred on harmonic c
const formant = (centre, width, gain) => (k) => (1 / k) * (1 + gain * Math.exp(-((k - centre) ** 2) / width));
// any spectrum with the same kind of resonance bump (a body, head or cone) laid over it
const resonance = (ampAt, centre, width, gain) => (k) => ampAt(k) * (1 + gain * Math.exp(-((k - centre) ** 2) / width));

// Inharmonic presets list their partials explicitly. Each continues its own series up to
// RATIO_CAP × the fundamental (the span of a 24-harmonic tone); slots left over start
// silent at their harmonic positions, so raising one adds a plain harmonic.
const RATIO_CAP = 24;
// free-free bar: mode n at (β_n / β_1)², β ≈ (n + ½)π above the 5th
const FREE_BAR = [4.73004, 7.8532, 10.99561, 14.13717, 17.27876, 20.42035].map((beta) => +((beta / 4.73004) ** 2).toFixed(3));
// uniform wooden bar: its six lowest modes, from John Bower's list (Csound manual, "Modal
// Frequency Ratios"). Lower than a metal bar's (2.76, 5.40…): wood is soft in shear.
const WOODEN_BAR = [1, 2.572, 4.644, 6.984, 9.723, 12];
// Himalayan singing bowl, 180 mm, 934 g: its seven lowest modes, measured in Hz by John
// Bower (Csound manual, "Modal Frequency Ratios")
const SINGING_BOWL = [221, 614, 1145, 1804, 2577, 3456, 4419].map((frequency) => +(frequency / 221).toFixed(3));
// circular membrane: zeros of J_m, j_mn / j_01, lowest 24
const DRUMHEAD = [1, 1.594, 2.136, 2.296, 2.653, 2.918, 3.156, 3.501, 3.598, 3.647, 4.059, 4.132, 4.23, 4.601, 4.61, 4.832, 4.903, 5.084, 5.131, 5.412, 5.54, 5.553, 5.651, 5.977];
// 1, x, x², … up to the cap
const powers = (base) => {
  const result = [];
  for (let ratio = 1; ratio <= RATIO_CAP && result.length < MAX_PARTIALS; ratio *= base) result.push(+ratio.toFixed(4));
  return result;
};
// amplitudes listed, then each further one `k` times the one before (length comes from the ratios)
const decay = (amps, factor) => Array.from({ length: MAX_PARTIALS }, (_, i) => (i < amps.length ? amps[i] : amps[amps.length - 1] * factor ** (i - amps.length + 1)));
// amplitudes listed, then a power-law tail ∝ 1/i^p in partial index
const tail = (amps, count, power) => Array.from({ length: count }, (_, i) => (i < amps.length ? amps[i] : amps[amps.length - 1] * (amps.length / (i + 1)) ** power));

// Spectra are idealised approximations meant for comparing shapes, not measurements.
// A preset's envelope (see createSynth): attack, decay and release in seconds, sustain 0…1,
// damping. These are rough estimates of each instrument's onset and ring time, not
// measurements. Struck and plucked instruments ring down (sustain 0) and release with their
// damper, or keep ringing if they have none; blown, bowed and keyboard-held ones sustain.
const envelope = (attack, decay, sustain, release, damping) => ({ attack, decay, sustain, release, damping });
const HELD = envelope(0.006, 3, 1, 0.6, 0.6); // a plain oscillator: on while held, quick fade
const RINGING = envelope(0.006, 4.6, 0.05, 6, 0.6); // settles low while held and rings on after

export const PRESET_GROUPS = [
  {
    name: 'Waves',
    envelope: RINGING, // for every item that doesn't set its own
    about: 'Textbook oscillator waveforms.',
    items: {
      Sine: [harmonic((k) => (k === 1 ? 1 : 0)), 'A single pure partial. Only the fundamentals interact, so roughness appears only for small intervals.'],
      Sawtooth: [harmonic((k) => 1 / k), 'All harmonics at 1/n. The classic harmonic timbre: valleys land on just ratios.'],
      Square: [harmonic((k) => (k % 2 ? 1 / k : 0)), 'Odd harmonics at 1/n. Hollow sound; intervals that rely on even harmonics lose their valleys.'],
      Triangle: [{ ...harmonic((k) => (k % 2 ? 1 / (k * k) : 0)), phase: trianglePhase }, 'Odd harmonics at 1/n². Soft and nearly pure, so the landscape is smooth.'],
      'Pulse 25%': [{ ...harmonic(pluck(0.25, 1)), phase: pulsePhase(0.25) }, 'Narrow pulse wave: harmonics at about 1/n, with every 4th harmonic missing.'],
      Impulse: [{ ...harmonic(() => 1), phase: () => HALF_PI }, 'Every harmonic at full strength. Very bright and buzzy, so the valleys are deep and sharp.'],
    },
  },
  {
    name: 'Winds',
    about: 'Woodwind and brass spectra.',
    items: {
      Flute: [list([1, 0.55, 0.3, 0.14, 0.09, 0.05, 0.03, 0.02]), 'Strong fundamental and 2nd harmonic, falling off quickly.', envelope(0.08, 1, 0.9, 0.15, 0.6)],
      Recorder: [list([1, 0.18, 0.12, 0.04, 0.03, 0.02]), 'Almost a sine wave, with a few faint upper harmonics.', envelope(0.04, 1, 0.9, 0.1, 0.5)],
      Clarinet: [harmonic((k) => (k % 2 ? 1 / k ** 0.7 : 0.06 / k)), 'Strong odd harmonics with faint even ones.', envelope(0.04, 1, 0.9, 0.12, 0.5)],
      Oboe: [list([0.45, 0.75, 1, 0.95, 0.7, 0.5, 0.45, 0.3, 0.22, 0.15, 0.1, 0.08, 0.05, 0.04]), 'Weak fundamental with a formant peak around the 3rd–4th harmonics: nasal and reedy.', envelope(0.04, 1, 0.9, 0.1, 0.5)],
      Bassoon: [list([0.35, 0.6, 0.75, 0.95, 1, 0.8, 0.55, 0.4, 0.3, 0.22, 0.15, 0.1, 0.07, 0.05]), 'Low reed with a weak fundamental; the energy peaks around the 5th harmonic.', envelope(0.05, 1, 0.9, 0.12, 0.5)],
      Trumpet: [harmonic((k) => k ** 0.9 * Math.exp(-0.32 * (k - 1))), 'Bright brass: harmonics rise to a peak around the 3rd, then fall away slowly.', envelope(0.03, 0.8, 0.8, 0.12, 0.6)],
      Horn: [harmonic((k) => k * Math.exp(-0.6 * (k - 1))), 'Darker brass: energy concentrated in the first three harmonics.', envelope(0.06, 1, 0.85, 0.2, 0.6)],
    },
  },
  {
    name: 'Strings',
    about: 'Bowed and plucked strings.',
    items: {
      Violin: [harmonic(formant(4, 2, 0.9)), 'Sawtooth-like bowed string with a body resonance boosting harmonics around the 4th.', envelope(0.08, 1.5, 0.85, 0.3, 0.8)],
      Cello: [harmonic(formant(2.5, 1.5, 0.9)), 'Bowed string with a body resonance around the 2nd–3rd harmonics.', envelope(0.1, 1.5, 0.85, 0.5, 0.8)],
      Guitar: [{ ...harmonic(pluck(0.2, 1.5)), B: 0.00008 }, 'Plucked at one fifth of the string, so every 5th harmonic is missing. Slight stiffness.', envelope(0.003, 5, 0, 0.3, 1)],
      'Resonator guitar': [{ ...harmonic(resonance(pluck(1 / 6, 1.2), 3.5, 3, 1)), B: 0.0001 }, 'Steel strings over a spun-metal cone (as on a Dobro): picked about a sixth of the way along, so every 6th harmonic is missing, with a nasal, metallic boost around the 3rd–4th harmonics and a long, bright ring. An approximation.', envelope(0.003, 6, 0, 0.4, 0.7)],
      Banjo: [{ ...harmonic(resonance(pluck(1 / 8, 1.2), 5, 6, 1.2)), B: 0.00005 }, 'Thin steel strings over a drum head: picked close to the bridge (about an eighth of the way along, so every 8th harmonic is missing), with the head boosting harmonics around the 5th. Bright and twangy, and it dies away fast. An approximation.', envelope(0.002, 1.5, 0, 0.15, 1.3)],
      Mandolin: [{ ...harmonic(resonance(pluck(1 / 7, 1.3), 3.5, 3, 0.7)), B: 0.0001 }, 'Short steel strings played with a pick about a seventh of the way along (every 7th harmonic missing), with a small body resonance around the 3rd–4th harmonics. Bright, with a short ring. Its paired strings are played as one. An approximation.', envelope(0.002, 2, 0, 0.2, 1.1)],
      Ukulele: [{ ...harmonic(resonance(pluck(1 / 4, 2), 2, 1.5, 0.6)), B: 0.00002 }, 'Nylon strings plucked about a quarter of the way along, so every 4th harmonic is missing; soft nylon rolls the upper harmonics off steeply, and a small body boosts the 2nd. Warm and short. An approximation.', envelope(0.004, 2, 0, 0.3, 1.3)],
      Sitar: [harmonic(resonance(pluck(1 / 13, 0.8), 8, 30, 1.5)), 'Its curved jawari bridge makes the string buzz, which feeds energy into the upper harmonics (a broad hump peaking around the 6th, stronger than the fundamental) and keeps them ringing. Plucked about a thirteenth of the way along, so the 13th harmonic is missing. The sympathetic strings are left out. An approximation.', envelope(0.003, 6, 0, 3, 0.3)],
      Harp: [harmonic(pluck(0.45, 2)), 'Plucked near the middle of the string: weak even harmonics, soft and round.', envelope(0.004, 6, 0, 3, 0.8)],
    },
  },
  {
    name: 'Keys',
    about: 'Keyboard instruments.',
    items: {
      Piano: [{ ...harmonic((k) => 1 / k ** 1.1), B: 0.0012 }, 'Harmonic amplitudes with string stiffness (B), so upper partials run sharp.', envelope(0.003, 6, 0, 0.4, 1)],
      Harpsichord: [{ ...harmonic(pluck(0.08, 1)), B: 0.0001 }, 'Plucked very close to the end of the string: many strong harmonics, bright and twangy.', envelope(0.002, 3, 0, 0.25, 0.8)],
      Organ: [harmonic((k) => ({ 1: 1, 2: 0.8, 3: 0.6, 4: 0.7, 6: 0.4, 8: 0.5, 10: 0.15, 12: 0.2, 16: 0.15 })[k] || 0), 'Drawbar-style harmonics at octaves, 12ths and 15ths.', envelope(0.03, 1, 1, 0.08, 0.3)],
      'Pipe organ': [list([1, 0.45, 0.3, 0.18, 0.12, 0.08, 0.05, 0.04, 0.03, 0.02]), 'Principal (diapason) flue pipe: strong fundamental, smoothly falling harmonics.', envelope(0.06, 1, 1, 0.15, 0.3)],
    },
  },
  {
    name: 'Percussion',
    about: 'Bars, blocks, bells, bowls, drums and struck strings, mostly inharmonic.',
    items: {
      'Free bar': [explicit(FREE_BAR, decay([1, 0.6, 0.35, 0.2, 0.1], 0.5)), 'Modes of an untuned free bar (1, 2.76, 5.40, 8.93, 13.3, 18.6), the six that fit below 24×. Strongly inharmonic.', envelope(0.002, 2, 0, 2, 1.2)],
      Marimba: [explicit([1, 3.93, 9.98, 16.5], [1, 0.45, 0.18, 0.07]), 'Bar tuned so its overtones sit near 4× and 10× the fundamental; the untuned 4th mode (≈16.5×) is approximate.', envelope(0.003, 1.2, 0, 1.2, 1.5)],
      Xylophone: [explicit([1, 3, 6.1, 10.1, 15.1, 21], decay([1, 0.5, 0.2], 0.5)), 'Bar tuned so its 2nd mode sits a twelfth (3×) above the fundamental; the modes above it are approximate.', envelope(0.002, 0.6, 0, 0.6, 1.2)],
      'Wood block': [explicit(WOODEN_BAR, [1, 0.6, 0.3, 0.15, 0.08, 0.04]), 'A hollow hardwood block struck with a stick: a dry "tok". Its modes are taken from a uniform wooden bar (1, 2.57, 4.64, 6.98, 9.72, 12), lower than a metal bar\'s because wood is soft in shear, and wood\'s high internal friction kills them within a fraction of a second, the upper ones fastest. The click of the stick and the block\'s hollow cavity are left out. An approximation.', envelope(0.002, 0.25, 0, 0.25, 1.8)],
      Bell: [explicit([0.5, 1, 1.183, 1.506, 2, 2.514, 2.662, 3.011, 4.166, 5.433, 6.79, 8.49, 10.6, 13.3, 16.6, 20.7], decay([0.6, 0.9, 0.7, 0.35, 1, 0.45, 0.3, 0.3, 0.25, 0.15], 0.7)), 'Church-bell partials: hum, prime, minor-third tierce, quint, nominal…; the partials above 5.4× are a smooth approximation.', envelope(0.002, 12, 0, 12, 0.7)],
      'Singing bowl': [explicit(SINGING_BOWL, decay([1, 0.6, 0.35, 0.2], 0.5)), 'Himalayan singing bowl: the measured ring modes of a 180 mm bowl (1, 2.78, 5.18, 8.16, 11.66, 15.64, 20.0×), strongly inharmonic. The amplitudes are an estimate.', envelope(0.004, 20, 0, 20, 0.6)],
      Gamelan: [explicit([1, 1.52, 3.46, 3.92, 6.4, 9.5, 13.2, 17.6, 22.6], decay([1, 0.55, 0.5, 0.35, 0.15], 0.6)), 'Metallophone-like inharmonic partials, a rough stand-in for a gamelan bar; the partials above 6.4× are extrapolated.', envelope(0.003, 5, 0, 5, 0.8)],
      'Hammered dulcimer': [{ ...harmonic(pluck(1 / 9, 1.2)), B: 0.0001 }, 'Steel strings struck with light hammers about a ninth of the way along, so every 9th harmonic is missing; a struck string loses its upper harmonics more slowly than a plucked one, so it is bright and metallic. There are no dampers, so notes ring on after release. Each note\'s 2–4 unison strings are played as one (their slight detuning adds a shimmer this leaves out). An approximation.', envelope(0.002, 5, 0, 5, 0.7)],
      Timpani: [explicit(Array.from({ length: 24 }, (_, i) => [1, 1.5, 1.98, 2.44, 2.89, 3.33][i] ?? +(3.33 + 0.44 * (i - 5)).toFixed(2)), tail([1, 0.8, 0.6, 0.4, 0.25, 0.15], 24, 2)), 'Kettledrum: air loading pulls the drum modes close to a harmonic series, giving a clear pitch. Modes above the 6th continue the series approximately.', envelope(0.004, 3, 0, 3, 1)],
      Drumhead: [explicit(DRUMHEAD, tail([1, 0.8, 0.6, 0.55, 0.4, 0.3, 0.25, 0.2], 24, 1.5)), 'Ideal circular membrane: its 24 lowest Bessel-function modes (1, 1.59, 2.14, 2.30…), strongly inharmonic.', envelope(0.003, 1.2, 0, 1.2, 1.2)],
    },
  },
  {
    name: 'Synthetic',
    envelope: HELD, // for every item that doesn't set its own
    about: 'Theoretical spectra for exploring alternative tunings.',
    items: {
      Stretched: [{ ...harmonic((k) => 1 / k), stretch: 2.1 }, 'Every partial stretched so the "octave" is about 1285¢. Consonant intervals stretch with it.'],
      Compressed: [{ ...harmonic((k) => 1 / k), stretch: 1.9 }, 'Partials compressed so the "octave" is about 1110¢.'],
      Octaves: [explicit([1, 2, 4, 8, 16], [1, 0.7, 0.5, 0.35, 0.25]), 'Partials only at octaves (1, 2, 4, 8, 16: the next, 32, is past 24×). The octave is the only strong valley.'],
      Fifths: [explicit(powers(1.5), decay([1, 0.7, 0.5, 0.35, 0.25], 0.7)), 'Partials stacked in pure fifths (1, 3/2, 9/4… up to 3¹⁷/2¹⁰ ≈ 17×). Valleys follow the fifths, not the harmonic series.'],
      Primes: [explicit([1, 2, 3, 5, 7, 11, 13, 17, 19, 23], [1, 0.5, 0.33, 0.2, 0.14, 0.09, 0.08, 1 / 17, 1 / 19, 1 / 23]), 'Only prime-numbered harmonics (1, 2, 3, 5, 7, 11, 13, 17, 19, 23).'],
      Golden: [explicit(powers((1 + Math.sqrt(5)) / 2), decay([1, 0.7, 0.5, 0.35, 0.25], 0.7)), 'Partials at powers of the golden ratio (1, 1.618, 2.618… up to φ⁶ ≈ 17.9×). Suits golden-ratio scales.'],
    },
  },
];

export const PRESETS = {};
for (const group of PRESET_GROUPS)
  for (const [name, [definition, info, itemEnvelope]] of Object.entries(group.items))
    PRESETS[name] = { ...definition, info, group: group.name, envelope: itemEnvelope ?? group.envelope };

// The envelope a preset sets (a copy).
export const presetEnvelope = (name) => ({ ...PRESETS[name].envelope });

export function applyPreset(name) {
  const preset = PRESETS[name];
  const inst = defaultInstrument();
  inst.amps.fill(0);
  inst.n = preset.n;
  inst.stretch = preset.stretch ?? 2;
  inst.B = preset.B ?? 0;
  preset.amps.forEach((amp, i) => (inst.amps[i] = amp));
  if (preset.phase) for (let k = 1; k <= MAX_PARTIALS; k++) inst.phase[k - 1] = preset.phase(k);
  normaliseAmps(inst);
  if (preset.ratios) {
    setRatios(inst, preset.ratios, preset.amps);
    inst.n = MAX_PARTIALS; // the rest stay silent, at their harmonic positions
  }
  return inst;
}

export function normaliseAmps(inst) {
  let max = 0;
  for (let i = 0; i < inst.n; i++) max = Math.max(max, inst.amps[i]);
  if (max > 0) for (let i = 0; i < inst.n; i++) inst.amps[i] /= max;
}

// Force specific partial ratios by solving for per-partial detune.
export function setRatios(inst, ratios, amps) {
  inst.n = Math.min(ratios.length, MAX_PARTIALS);
  for (let k = 1; k <= inst.n; k++) {
    inst.detune[k - 1] = 1200 * Math.log2(ratios[k - 1] / baseRatio(k, inst));
    if (amps) inst.amps[k - 1] = amps[k - 1];
    else if (!(inst.amps[k - 1] > 0)) inst.amps[k - 1] = 1 / k;
  }
  if (amps) normaliseAmps(inst);
}

// ---------------------------------------------------------------------------
// Ratio + naming helpers

export const centsOf = (ratio) => 1200 * Math.log2(ratio);
export const ratioOf = (cents) => 2 ** (cents / 1200);

function gcd(a, b) {
  while (b) [a, b] = [b, a % b];
  return a;
}

// Simplest fraction p/q within toleranceCents of the ratio.
export function approxRatio(ratio, maxDenominator = 16, toleranceCents = 12) {
  for (let q = 1; q <= maxDenominator; q++) {
    const p = Math.round(ratio * q);
    if (p < 1) continue;
    const error = centsOf(p / q / ratio);
    if (Math.abs(error) <= toleranceCents) {
      const divisor = gcd(p, q);
      return { p: p / divisor, q: q / divisor, error: -error };
    }
  }
  return null;
}

// Simplest integer chord a:b:c… matching the given frequency ratios (relative to the lowest).
export function approxChord(ratios, maxBase = 16, toleranceCents = 12) {
  for (let base = 1; base <= maxBase; base++) {
    const numerators = ratios.map((ratio) => Math.round(ratio * base));
    const matches = numerators.every((numerator, i) => numerator >= 1 && Math.abs(centsOf(numerator / base / ratios[i])) <= toleranceCents);
    if (matches) {
      const divisor = numerators.reduce(gcd, base);
      return [base / divisor, ...numerators.map((numerator) => numerator / divisor)];
    }
  }
  return null;
}

const INTERVALS = ['P1', 'm2', 'M2', 'm3', 'M3', 'P4', 'TT', 'P5', 'm6', 'M6', 'm7', 'M7'];
export function intervalName(cents) {
  const semitones = Math.round(cents / 100);
  const offset = Math.round(cents - semitones * 100);
  const octaves = Math.floor(semitones / 12);
  const pitchClass = ((semitones % 12) + 12) % 12;
  let name;
  if (pitchClass === 0 && octaves > 0) name = octaves === 1 ? 'P8' : `${octaves}·P8`;
  else name = INTERVALS[pitchClass] + (octaves > 0 ? `+${octaves === 1 ? '' : octaves}P8` : '');
  return { name, offset };
}

const NOTES = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
export function noteName(frequency) {
  const midi = 69 + 12 * Math.log2(frequency / 440);
  const nearest = Math.round(midi);
  const offset = Math.round((midi - nearest) * 100);
  return { name: NOTES[((nearest % 12) + 12) % 12] + (Math.floor(nearest / 12) - 1), offset };
}

export const fmtCents = (cents) => {
  const rounded = Math.round(cents);
  return (rounded === 0 ? '±' : rounded > 0 ? '+' : '−') + Math.abs(rounded) + '¢';
};

// Just intervals drawn as reference lines on the surface.
export const JUST = [
  [16, 15], [9, 8], [7, 6], [6, 5], [5, 4], [4, 3], [7, 5], [3, 2], [8, 5], [5, 3], [7, 4], [15, 8],
  [2, 1], [9, 4], [12, 5], [5, 2], [8, 3], [3, 1], [10, 3], [7, 2], [4, 1],
].map(([p, q]) => ({ p, q, cents: centsOf(p / q) }));
