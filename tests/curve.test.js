// The dyad curve's pointer handling: a press holds an interval (the app drones it) until let go.

import { suite, test, assertTrue, assertEqual, assertClose } from './runner.js';
import { createDyadCurve, dyadCurveUpdate } from '../src/curve.js';
import { applyPreset, buildTimbre } from '../src/dissonance.js';

// A 600×150 curve of a sawtooth's roughness over an octave, at the top left of the page, so
// a pixel is about 2¢ (the plot is inset 4 px each side). Pointer capture is stubbed: synthetic
// pointers can't be captured.
function makeCurve() {
  const canvas = document.createElement('canvas');
  canvas.style.cssText = 'position: fixed; left: 0; top: 0; width: 600px; height: 150px; opacity: 0;';
  document.body.append(canvas);
  canvas.setPointerCapture = () => {};
  const calls = [];
  const curve = createDyadCurve(canvas, {
    onGrab: (cents) => calls.push(['grab', cents]),
    onDrag: (cents) => calls.push(['drag', cents]),
    onRelease: () => calls.push(['release']),
  });
  dyadCurveUpdate(curve, buildTimbre(applyPreset('Sawtooth')), 220, 1200);
  const xOf = (cents) => 4 + (cents / 1200) * 592;
  const pointer = (type, x, { y = 120, button = 0, pointerId = 1 } = {}) =>
    canvas.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId, pointerType: 'mouse', clientX: x, clientY: y, button, buttons: type === 'pointerup' ? 0 : 1 }));
  return { curve, calls, xOf, pointer, remove: () => canvas.remove() };
}

suite('Dyad curve', () => {
  test('a press holds the interval under the pointer, near a minimum or not, until let go', () => {
    const { curve, calls, xOf, pointer, remove } = makeCurve();
    try {
      const fifth = curve.minima.find((minimum) => Math.abs(minimum.cents - 702) < 5);
      assertTrue(fifth, 'the sawtooth curve has a minimum at the fifth');
      pointer('pointerdown', xOf(fifth.cents + 10));
      pointer('pointermove', xOf(fifth.cents - 6));
      pointer('pointermove', xOf(300));
      pointer('pointerup', xOf(300));
      assertEqual(calls.map(([kind]) => kind).join(' '), 'grab drag drag release');
      assertClose(calls[0][1], fifth.cents + 10, 1e-6, '10¢ sharp of the fifth: not pulled onto it');
      assertClose(calls[1][1], fifth.cents - 6, 1e-6, '6¢ flat of it');
      assertClose(calls[2][1], 300, 1e-6, 'slid to 300¢');
    } finally {
      remove();
    }
  });

  test("a press on a minimum's label holds exactly its interval", () => {
    const { curve, calls, pointer, remove } = makeCurve();
    try {
      const box = curve.hits[Math.floor(curve.hits.length / 2)];
      assertTrue(box, 'labels were drawn');
      pointer('pointerdown', (box.x0 + box.x1) / 2, { y: (box.y0 + box.y1) / 2 });
      pointer('pointerup', (box.x0 + box.x1) / 2, { y: (box.y0 + box.y1) / 2 });
      assertEqual(calls.map(([kind]) => kind).join(' '), 'grab release');
      assertEqual(calls[0][1], box.minimum.cents, 'the label\'s interval');
    } finally {
      remove();
    }
  });

  test('other buttons, and other pointers while one holds, are ignored', () => {
    const { calls, xOf, pointer, remove } = makeCurve();
    try {
      pointer('pointerdown', xOf(300), { button: 2 });
      pointer('pointerup', xOf(300), { button: 2 });
      assertEqual(calls.length, 0, 'a right press holds nothing');
      pointer('pointerdown', xOf(300));
      pointer('pointerdown', xOf(900), { pointerId: 2 });
      pointer('pointermove', xOf(1000), { pointerId: 2 });
      pointer('pointerup', xOf(1000), { pointerId: 2 });
      assertEqual(calls.map(([kind]) => kind).join(' '), 'grab', 'a second pointer neither grabs, drags nor lets go');
      pointer('pointerup', xOf(300));
      assertEqual(calls.map(([kind]) => kind).join(' '), 'grab release');
    } finally {
      remove();
    }
  });
});
