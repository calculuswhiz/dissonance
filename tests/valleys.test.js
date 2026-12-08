// The valley search behind the landscape's minima labels: the fast search must find exactly what
// the straightforward one (every point checked against its whole square) finds.

import { suite, test, assertTrue, assertEqual } from './runner.js';
import { valleysFind } from '../src/valleys.js';
import { chordDissonance, applyPreset, buildTimbre } from '../src/dissonance.js';

// the straightforward search, as the app used to do it
function valleysBySquareScan(field, resolution, radius, include = () => true) {
  const found = [];
  for (let j = 1; j < resolution; j++)
    for (let i = 1; i < resolution; i++) {
      if (!include(i, j)) continue;
      const value = field[j * resolution + i];
      let isValley = true, peak = value;
      for (let rowOffset = -radius; rowOffset <= radius && isValley; rowOffset++) {
        const row = j + rowOffset;
        if (row < 0 || row >= resolution) continue;
        for (let columnOffset = -radius; columnOffset <= radius; columnOffset++) {
          const column = i + columnOffset;
          if (column < 0 || column >= resolution) continue;
          const neighbour = field[row * resolution + column];
          if (neighbour < value || (neighbour === value && (rowOffset < 0 || (rowOffset === 0 && columnOffset < 0)))) {
            isValley = false;
            break;
          }
          if (neighbour > peak) peak = neighbour;
        }
      }
      if (isValley) found.push({ i, j, value, peak });
    }
  return found;
}

// fields to search: noise, noise in coarse steps (lots of exact ties and flat patches), a smooth
// bumpy surface, and a real roughness landscape (a sawtooth's triads, computed on the CPU)
let seed = 7;
const random = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;
const fieldOf = (resolution, valueAt) => {
  const field = new Float32Array(resolution * resolution);
  for (let j = 0; j < resolution; j++) for (let i = 0; i < resolution; i++) field[j * resolution + i] = valueAt(i, j);
  return field;
};
const noise = (resolution) => fieldOf(resolution, () => random());
const steppedNoise = (resolution) => fieldOf(resolution, () => Math.floor(random() * 4));
const bumps = (resolution) => fieldOf(resolution, (i, j) => Math.sin(i / 5) * Math.cos(j / 7) + 0.3 * Math.sin((i + j) / 3));
function roughness(resolution) {
  const timbre = buildTimbre(applyPreset('Sawtooth'));
  return fieldOf(resolution, (i, j) => {
    const middle = 220 * 2 ** ((i / (resolution - 1)) * 1200 / 1200);
    return chordDissonance([220, middle, middle * 2 ** ((j / (resolution - 1)) * 1200 / 1200)], timbre);
  });
}
const describe = (valleys) => valleys.map(({ i, j, value, peak }) => `${i},${j}:${value}/${peak}`).join(' ');

suite('Valleys', () => {
  test('finds exactly what checking every point against its whole square finds', () => {
    const cases = [
      ['noise', noise(40), 3], ['noise, wide squares', noise(40), 9], ['stepped noise (ties)', steppedNoise(48), 3],
      ['stepped noise, wide squares', steppedNoise(48), 7], ['bumps', bumps(64), 4], ['roughness', roughness(64), 3],
    ];
    for (const [name, field, radius] of cases) {
      const resolution = Math.sqrt(field.length);
      const expected = valleysBySquareScan(field, resolution, radius), actual = valleysFind(field, resolution, radius);
      assertTrue(expected.length > 0, `${name}: has valleys to find`);
      assertEqual(describe(actual), describe(expected), name);
    }
  });

  test('skips the points left out, and still settles ties among the rest', () => {
    const field = steppedNoise(48);
    const include = (i, j) => i > 10 && j > 5;
    assertEqual(describe(valleysFind(field, 48, 4, include)), describe(valleysBySquareScan(field, 48, 4, include)));
  });

  test('a NaN in the field changes nothing nearby', () => {
    const field = bumps(32);
    field[16 * 32 + 16] = NaN;
    assertEqual(describe(valleysFind(field, 32, 3)), describe(valleysBySquareScan(field, 32, 3)));
  });

  test('at the highest resolution (384², the app\'s squares) it is at least twice as quick', () => {
    const resolution = 384, radius = Math.max(3, Math.round(resolution / 36));
    const field = bumps(resolution);
    const time = (search) => {
      search(); // warm up
      const start = performance.now();
      for (let repeat = 0; repeat < 3; repeat++) search();
      return (performance.now() - start) / 3;
    };
    const slow = time(() => valleysBySquareScan(field, resolution, radius));
    const fast = time(() => valleysFind(field, resolution, radius));
    // (about 3× on this smooth field and 4–5× on a real landscape, in Chrome on a Mac)
    assertTrue(fast < slow / 2, `${fast.toFixed(1)} ms, against ${slow.toFixed(1)} ms checking every square`);
  });
});
