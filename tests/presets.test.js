// Instrument presets: what's there, and that picking one sets its envelope.

import { suite, test, assertTrue, assertEqual, appOpen, appQueryAll, appPickPreset } from './runner.js';
import { PRESET_GROUPS, PRESETS, presetEnvelope, applyPreset } from '../src/dissonance.js';

// the Envelope readouts as main.js formats them
const seconds = (value) => (value < 1 ? `${Math.round(value * 1000)}ms` : `${value.toFixed(1)}s`);
const expectedReadouts = ({ attack, decay, sustain, release, damping }) =>
  [`${Math.round(attack * 1000)}ms`, seconds(decay), `${Math.round(sustain * 100)}%`, seconds(release), damping.toFixed(2)].join(' · ');

suite('Presets', () => {
  test('every preset has a complete envelope within the sliders\' ranges', () => {
    const problems = [];
    for (const [name, preset] of Object.entries(PRESETS)) {
      const { attack, decay, sustain, release, damping } = preset.envelope ?? {};
      if (!(attack >= 0.002 && attack <= 0.6)) problems.push(`${name} attack ${attack}`);
      if (!(decay >= 0.1 && decay <= 20)) problems.push(`${name} decay ${decay}`);
      if (!(sustain >= 0 && sustain <= 1)) problems.push(`${name} sustain ${sustain}`);
      if (!(release >= 0.02 && release <= 20)) problems.push(`${name} release ${release}`);
      if (!(damping >= 0 && damping <= 2)) problems.push(`${name} damping ${damping}`);
    }
    assertEqual(problems.join(', '), '', 'out of range');
  });

  test('every preset builds an instrument with sound in it', () => {
    for (const name of Object.keys(PRESETS)) {
      const inst = applyPreset(name);
      assertTrue(inst.n >= 1 && Math.max(...inst.amps.slice(0, inst.n)) === 1, `${name}: amplitudes normalised to a peak of 1`);
    }
  });

  test('the plucked and struck strings are in their tabs', () => {
    const names = (group) => Object.keys(PRESET_GROUPS.find((candidate) => candidate.name === group).items);
    for (const name of ['Guitar', 'Resonator guitar', 'Banjo', 'Mandolin', 'Ukulele', 'Sitar', 'Harp']) assertTrue(names('Strings').includes(name), `Strings has ${name}`);
    assertTrue(names('Percussion').includes('Hammered dulcimer'), 'Percussion has Hammered dulcimer');
    assertTrue(names('Percussion').includes('Singing bowl'), 'Percussion has Singing bowl');
    assertTrue(names('Percussion').includes('Wood block'), 'Percussion has Wood block');
  });

  test('the Waves presets ring on with a low sustain; Synthetic ones hold', () => {
    for (const name of Object.keys(PRESET_GROUPS.find((group) => group.name === 'Waves').items)) {
      const { decay, sustain, release } = presetEnvelope(name);
      assertTrue(sustain <= 0.1 && decay >= 4 && release >= 5, `${name}: long decay and release, low sustain`);
    }
    for (const name of Object.keys(PRESET_GROUPS.find((group) => group.name === 'Synthetic').items)) assertEqual(presetEnvelope(name).sustain, 1, `${name} sustain`);
  });

  test('picking each preset in the app sets the Envelope sliders to its envelope', async () => {
    const app = await appOpen();
    const shown = () => ['attack', 'decay', 'sustain', 'release', 'damping'].map((id) => app.document.getElementById(`${id}-out`).textContent).join(' · ');
    for (const { name: group, items } of PRESET_GROUPS) {
      for (const name of Object.keys(items)) {
        appPickPreset(app, group, name);
        assertEqual(shown(), expectedReadouts(presetEnvelope(name)), name);
        assertTrue(appQueryAll(app, '#presets button.on').map((button) => button.textContent).includes(name), `${name} is highlighted`);
      }
    }
  }, { timeout: 30000 });
});
