// The landscape modes and the pin, read through the readout and the tuner's number fields
// (which the frame loop keeps up to date).

import { suite, test, assertTrue, assertEqual, appOpen, appClose, appFrames, appWaitFor, appQuery, appClick, appKey, appSetSlider, appBox } from './runner.js';

const tuner = (app) => ({ x: app.document.getElementById('tune-x').value, y: app.document.getElementById('tune-y').value });
// the Root slider's position for a frequency (it spans 55 Hz … 880 Hz on a log scale)
const rootPosition = (frequency) => Math.log2(frequency / 55) / 4;
const pressed = (app) => appQuery(app, '#drag-mode [aria-pressed="true"]')?.dataset.mode;
// a mouse drag across the landscape, from its centre to `dx` px right, with the left button
// (or `button`: 1 for the middle). Pointer capture is stubbed: synthetic pointers can't be captured.
async function dragAcross(app, dx, button = 0) {
  const canvas = appQuery(app, '#gl');
  canvas.setPointerCapture = () => {};
  const rect = canvas.getBoundingClientRect();
  const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
  const pointer = (type, clientX) => canvas.dispatchEvent(new app.window.PointerEvent(type, { bubbles: true, pointerId: 1, pointerType: 'mouse', isPrimary: true, clientX, clientY: y, button: type === 'pointermove' ? -1 : button, buttons: type === 'pointerup' ? 0 : button === 1 ? 4 : 1 }));
  pointer('pointerdown', x);
  await appFrames(app, 1);
  for (let step = 1; step <= 4; step++) {
    pointer('pointermove', x + (dx * step) / 4);
    await appFrames(app, 1);
  }
  pointer('pointerup', x + dx);
  await appFrames(app, 2);
}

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

  test('the Orbit / Drone switch (and D) sets what a drag does, and is remembered', async () => {
    let app = await appOpen();
    assertEqual(pressed(app), 'orbit', 'orbit to start with');
    appKey(app, 'd');
    assertEqual(pressed(app), 'drone', 'D switches to drone');
    assertTrue(appQuery(app, '#gl').dataset.tip.startsWith('Hold to drone') && appQuery(app, '#hint .drag-verb').textContent === 'drone', 'the landscape\'s tip and hint say so');
    appClose(app);
    app = await appOpen({ keepStorage: true });
    assertEqual(pressed(app), 'drone', 'still drone after a reload');
    appClick(app, '#drag-mode [data-mode="orbit"]');
    assertEqual(pressed(app), 'orbit', 'the Orbit button switches back');
  });

  test('dragging the landscape orbits in orbit mode, and drags the pin in drone mode (but a middle drag orbits)', async () => {
    const app = await appOpen();
    appClick(app, '#mode button[data-mode="0"]');
    await appWaitFor(app, () => tuner(app).x !== '', { message: 'the tuner to show the pin' });
    const start = tuner(app);
    await dragAcross(app, 80);
    assertEqual(JSON.stringify(tuner(app)), JSON.stringify(start), 'orbiting leaves the pin alone');
    appClick(app, '#drag-mode [data-mode="drone"]');
    await dragAcross(app, 60);
    const moved = tuner(app);
    assertTrue(moved.x !== start.x || moved.y !== start.y, `the pin moved with the pointer (${start.x}, ${start.y} → ${moved.x}, ${moved.y})`);
    await dragAcross(app, -60);
    const back = tuner(app);
    assertTrue(JSON.stringify(back) !== JSON.stringify(moved), 'and again, back the other way');
    const label = () => JSON.stringify(appQuery(app, '#labels > *').getBoundingClientRect());
    const labelBefore = label();
    await dragAcross(app, 80, 1);
    assertEqual(JSON.stringify(tuner(app)), JSON.stringify(back), 'a middle-button drag leaves the pin alone');
    assertTrue(label() !== labelBefore, 'and turns the view (the axis labels move)');
  });

  test("a gold needle on the legend shows the pinned chord's roughness", async () => {
    const app = await appOpen();
    appClick(app, '#mode button[data-mode="0"]');
    const needle = appQuery(app, '#legend-needle');
    const at = () => +app.window.getComputedStyle(needle).getPropertyValue('--at');
    const pinAt = async (lower, upper) => {
      for (const [id, value] of [['tune-x', lower], ['tune-y', upper]]) {
        const input = appQuery(app, `#${id}`);
        input.value = value;
        input.dispatchEvent(new app.window.Event('input', { bubbles: true }));
      }
      await appWaitFor(app, () => !needle.hidden, { message: 'the needle' });
      await appFrames(app, 2);
      await Promise.all(needle.getAnimations().map((animation) => animation.finished)); // it glides
      return at();
    };
    const octaves = await pinAt(1200, 1200); // 1:2:4, about as smooth as this landscape gets
    const major = await pinAt(386.3, 315.6); // 4:5:6, a valley
    const nearMajor = await pinAt(350, 350); // just off it, between two valleys
    const cluster = await pinAt(100, 100); // two semitones stacked: rough
    assertTrue(octaves < 0.15, `octaves sit at the consonant end (${octaves.toFixed(2)})`);
    assertTrue(major < nearMajor && nearMajor < cluster, `the major triad smoother than its neighbour, the cluster roughest (${[major, nearMajor, cluster].map((value) => value.toFixed(2)).join(' < ')})`);
    assertTrue(cluster > 0.75, `a semitone cluster sits toward the rough end (${cluster.toFixed(2)})`);
    const bar = appBox(app, '#legend i'), mark = appBox(app, needle);
    assertTrue(Math.abs((mark.left + mark.right) / 2 - (bar.left + cluster * bar.width)) < 1.5, 'the needle stands at that point on the bar');
  });
});
