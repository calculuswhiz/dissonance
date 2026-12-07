// The chord tuner pad on its own canvas: dragging moves the pin, middle-dragging pans.

import { suite, test, assertTrue, assertEqual, assertClose } from './runner.js';
import { createTunerPad } from '../src/tuner.js';

// A 200×200 pad at the top left of the page, centred on (400, 300) at ±50¢, so a pixel is
// half a cent each way. Pointer capture is stubbed: synthetic pointers can't be captured.
function makePad() {
  const canvas = document.createElement('canvas');
  canvas.style.cssText = 'position: fixed; left: 0; top: 0; width: 200px; height: 200px; opacity: 0;';
  document.body.append(canvas);
  canvas.setPointerCapture = () => {};
  const calls = [];
  const pad = createTunerPad(canvas, {
    region: () => null,
    sample: () => 0,
    onDrag: (x, y) => calls.push(['drag', x, y]),
    onGrab: () => calls.push(['grab']),
    onRelease: () => calls.push(['release']),
  });
  pad.center = { x: 400, y: 300 };
  pad.span = 50;
  const pointer = (type, x, y, button, buttons) => {
    const event = new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, pointerType: 'mouse', clientX: x, clientY: y, button, buttons });
    canvas.dispatchEvent(event);
    return event;
  };
  return { canvas, pad, calls, pointer, remove: () => canvas.remove() };
}

suite('Tuner pad', () => {
  test('a left drag moves the pin and brackets it with grab and release', () => {
    const { calls, pointer, remove } = makePad();
    try {
      pointer('pointerdown', 100, 100, 0, 1);
      pointer('pointermove', 120, 100, -1, 1);
      pointer('pointerup', 120, 100, 0, 0);
      assertEqual(calls.map(([kind]) => kind).join(' '), 'drag grab drag release');
      assertClose(calls[0][1], 400, 1e-9, 'first drag x (the centre)');
      assertClose(calls[2][1], 410, 1e-9, 'x after moving 20 px right');
    } finally {
      remove();
    }
  });

  test('a middle drag pans the view, keeping the grabbed point under the pointer, and leaves the pin alone', () => {
    const { canvas, pad, calls, pointer, remove } = makePad();
    try {
      const mouseDown = new MouseEvent('mousedown', { button: 1, bubbles: true, cancelable: true });
      canvas.dispatchEvent(mouseDown);
      assertTrue(mouseDown.defaultPrevented, 'middle-click autoscroll is prevented');
      assertTrue(pointer('pointerdown', 100, 100, 1, 4).defaultPrevented, 'middle pointerdown is taken');
      pointer('pointermove', 150, 60, -1, 4);
      pointer('pointerup', 150, 60, 1, 0);
      assertClose(pad.center.x, 375, 1e-9, 'centre x after dragging 50 px right');
      assertClose(pad.center.y, 280, 1e-9, 'centre y after dragging 40 px up');
      assertEqual(pad.panning, null, 'pan over');
      assertEqual(calls.length, 0, 'no drag, grab or release calls');
      // the point grabbed at (100, 100) is now under (150, 60): a left click there finds it
      pointer('pointerdown', 150, 60, 0, 1);
      pointer('pointerup', 150, 60, 0, 0);
      assertClose(calls[0][1], 400, 1e-9, 'x under the pointer');
      assertClose(calls[0][2], 300, 1e-9, 'y under the pointer');
    } finally {
      remove();
    }
  });
});
