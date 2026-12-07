// The landscape modes and the pin, read through the readout and the tuner's number fields
// (which the frame loop keeps up to date).

import { suite, test, assertEqual, appOpen, appWaitFor, appClick, appSetSlider } from './runner.js';

const tuner = (app) => ({ x: app.document.getElementById('tune-x').value, y: app.document.getElementById('tune-y').value });
// the Root slider's position for a frequency (it spans 55 Hz … 880 Hz on a log scale)
const rootPosition = (frequency) => Math.log2(frequency / 55) / 4;

suite('Landscape', () => {
  test('on Dyad × register the pin starts at the Root and follows the Root slider', async () => {
    const app = await appOpen();
    appSetSlider(app, 'f0', rootPosition(110));
    appClick(app, '#mode button[data-mode="1"]');
    await appWaitFor(app, () => tuner(app).y === '110.0', { message: 'the pin at the 110 Hz root' });
    const interval = tuner(app).x;
    appSetSlider(app, 'f0', rootPosition(440));
    await appWaitFor(app, () => tuner(app).y === '440.0', { message: 'the pin to follow Root to 440 Hz' });
    assertEqual(tuner(app).x, interval, 'the interval is kept');
    appSetSlider(app, 'f0', rootPosition(220));
    await appWaitFor(app, () => tuner(app).y === '220.0', { message: 'the pin to follow Root to 220 Hz' });
  });

  test('on the Triad landscape the Root slider transposes the chord and leaves the pin alone', async () => {
    const app = await appOpen();
    appClick(app, '#mode button[data-mode="0"]');
    await appWaitFor(app, () => tuner(app).x !== '', { message: 'the tuner to show the pin' });
    const before = tuner(app);
    appSetSlider(app, 'f0', rootPosition(440));
    await appWaitFor(app, () => app.document.querySelector('#readout .notes').textContent.includes('440.0 Hz'), { message: 'the readout to show the 440 Hz root' });
    const after = tuner(app);
    assertEqual(after.x, before.x, 'lower interval');
    assertEqual(after.y, before.y, 'upper interval');
  });
});
