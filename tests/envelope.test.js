// The envelope graph's maths: the level of a clicked note over time, the span shown, and where
// a playhead sits.

import { suite, test, assertTrue, assertClose } from './runner.js';
import { envelopeAmp, envelopeSpan, envelopeHeadTime } from '../src/envelope.js';
import { SYNTH_CLICK_HOLD } from '../src/audio.js';

const HOLD = SYNTH_CLICK_HOLD;
const decibels = (amplitude) => 20 * Math.log10(amplitude);

suite('Envelope maths', () => {
  test('a sustained note holds full level until the release, then falls 60 dB in the release time', () => {
    const params = { attack: 0.01, decay: 2, sustain: 1, release: 0.5, damping: 0 };
    assertClose(envelopeAmp(params, 0.005, 1), 0.5, 1e-9, 'halfway up the attack');
    assertClose(envelopeAmp(params, 1, 1), 1, 1e-9, 'held');
    assertClose(decibels(envelopeAmp(params, HOLD + 0.5, 1)), -60, 0.5, 'one release time after letting go');
  });

  test('a struck note (no sustain) falls 60 dB in the decay time while held', () => {
    const params = { attack: 0.001, decay: 1, sustain: 0, release: 1, damping: 0 };
    assertClose(decibels(envelopeAmp(params, 1.001, 1)), -60, 0.5);
  });

  test('damping speeds up the higher partials only', () => {
    const params = { attack: 0.001, decay: 2, sustain: 0, release: 2, damping: 1 };
    assertClose(envelopeAmp(params, 1, 1), Math.exp(-(1 - 0.001) * 6.9 / 2), 1e-9, 'fundamental unchanged');
    assertTrue(envelopeAmp(params, 1, 4) < envelopeAmp(params, 1, 1) ** 3, 'the 4th partial is far lower');
  });

  test('the graph spans a little past the −60 dB point', () => {
    assertClose(envelopeSpan({ attack: 0.01, decay: 2, sustain: 1, release: 0.5, damping: 0 }), (HOLD + 0.5) * 1.08, 0.01, 'sustained: hold + release');
    assertClose(envelopeSpan({ attack: 0.001, decay: 1, sustain: 0, release: 5, damping: 0 }), (0.001 + 1) * 1.08, 0.01, 'rings out before the release');
    assertClose(envelopeSpan({ attack: 0.006, decay: 0.05, sustain: 0, release: 0.05, damping: 0 }), 0.5, 1e-9, 'never shorter than half a second');
  });

  test('playheads: a click runs straight through, a long hold waits at the release, an early release jumps to it', () => {
    const params = { attack: 0.01, decay: 1, sustain: 0.5, release: 1, damping: 0.6 };
    const now = 100000;
    const head = (startedAgo, releasedAgo) => envelopeHeadTime(params, { start: now - startedAgo * 1000, note: { releases: [releasedAgo === null ? null : now - releasedAgo * 1000] }, index: 0 }, now);
    assertClose(head(2, 0.5), 2, 1e-9, 'a click 2 s in');
    assertClose(head(0.7, null), 0.7, 1e-9, 'held, still before the release mark');
    assertClose(head(4, null), HOLD, 1e-9, 'held past the click length: waits at the mark');
    assertClose(head(1, 0.7), HOLD + 0.7, 1e-9, 'let go at 0.3 s: 0.7 s down the release');
  });
});
