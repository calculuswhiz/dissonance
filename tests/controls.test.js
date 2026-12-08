// The app's controls, driven in an iframe: sliders, double-click resets, the scroll wheel,
// Stop and the Envelope section.

import {
  suite, test, assertTrue, assertEqual, appOpen, appFrames, appWaitFor, appQuery, appQueryAll, appClick, appKey, appWheel, appSetSlider, appPickPreset,
} from './runner.js';

const sliders = (app) => appQueryAll(app, 'input[type=range]');
const readout = (app, id) => app.document.getElementById(`${id}-out`).textContent;
const doubleClick = (app, slider) => slider.dispatchEvent(new app.window.MouseEvent('dblclick', { bubbles: true }));

suite('Controls', () => {
  test('every slider has a default, and double-clicking returns it there', async () => {
    const app = await appOpen();
    const all = sliders(app);
    assertEqual(all.filter((slider) => slider.dataset.default === undefined).map((slider) => slider.id).join(', '), '', 'sliders without a default');
    // the zoom slider follows the camera, which the frame loop has synced by now
    await appWaitFor(app, () => appQuery(app, '#zoom-slider').value === appQuery(app, '#zoom-slider').dataset.default, { message: 'the zoom slider to show the home view' });
    const initial = Object.fromEntries(all.map((slider) => [slider.id, slider.value]));
    for (const slider of all) appSetSlider(app, slider.id, slider.value === slider.max ? slider.min : slider.max);
    for (const slider of all) doubleClick(app, slider);
    const wrong = all.filter((slider) => slider.value !== initial[slider.id]).map((slider) => `${slider.id} ${slider.value} (was ${initial[slider.id]})`);
    assertEqual(wrong.join(', '), '', 'sliders not back where they started');
  });

  test('the instrument and envelope sliders return to the last preset picked', async () => {
    const app = await appOpen();
    appPickPreset(app, 'Keys', 'Piano');
    const ids = ['partials', 'stretch', 'inharm', 'attack', 'decay', 'sustain', 'release', 'damping'];
    const piano = Object.fromEntries(ids.map((id) => [id, readout(app, id)]));
    assertEqual(piano.inharm, '1.2e-3', 'Piano stiffness');
    for (const id of ids) appSetSlider(app, id, app.document.getElementById(id).min);
    for (const id of ids) doubleClick(app, app.document.getElementById(id));
    for (const id of ids) assertEqual(readout(app, id), piano[id], id);
    // Reset all does the same for everything at once
    for (const id of ids) appSetSlider(app, id, app.document.getElementById(id).max);
    appClick(app, '#reset-all');
    for (const id of ids) assertEqual(readout(app, id), piano[id], `${id} after Reset all`);
  });

  test('the Root slider steps by semitones on the wheel, both ways, without sticking (F♯4)', async () => {
    const app = await appOpen();
    const root = appSetSlider(app, 'f0', 33 / 48); // F♯4 sits halfway between two of the slider's steps
    const names = () => readout(app, 'f0').split(' ')[0];
    assertEqual(names(), 'F♯4');
    const down = [];
    for (let i = 0; i < 3; i++) {
      appWheel(app, root, 100);
      down.push(names());
    }
    assertEqual(down.join(' '), 'F4 E4 E♭4', 'scrolling down');
    const up = [];
    for (let i = 0; i < 4; i++) {
      appWheel(app, root, -100);
      up.push(names());
    }
    assertEqual(up.join(' '), 'E4 F4 F♯4 G4', 'scrolling up');
  });

  test('every slider can be wheeled from end to end and back, and Shift steps it finely', async () => {
    const app = await appOpen();
    const stuck = [];
    // one notch: did the slider move the way the wheel went?
    const notch = (slider, direction, shiftKey = false) => {
      const before = +slider.value;
      appWheel(app, slider, -100 * direction, { shiftKey });
      return (+slider.value - before) * direction > 0;
    };
    for (const slider of sliders(app)) {
      const min = +slider.min, max = +slider.max, step = +slider.step || 1;
      appSetSlider(app, slider.id, min);
      let notches = 0;
      while (+slider.value < max && notches < 200) {
        notches++;
        if (!notch(slider, 1)) { stuck.push(`${slider.id} up at ${slider.value}`); break; }
      }
      while (+slider.value > min && notches < 400) {
        notches++;
        if (!notch(slider, -1)) { stuck.push(`${slider.id} down at ${slider.value}`); break; }
      }
      assertTrue(notches <= 2 * 101, `${slider.id} takes ${notches} notches end to end and back (at most ~100 each way)`);
      // Shift: the slider's own step, from the middle
      appSetSlider(app, slider.id, min + Math.round((max - min) / 2 / step) * step);
      for (const direction of [1, 1, 1, -1, -1, -1]) {
        const before = +slider.value;
        if (!notch(slider, direction, true)) { stuck.push(`${slider.id} fine ${direction > 0 ? 'up' : 'down'} at ${before}`); break; }
        if (Math.abs(+slider.value - before) > step * 1.5) { stuck.push(`${slider.id} fine step jumped ${before} → ${slider.value}`); break; }
      }
    }
    assertEqual(stuck.join(', '), '', 'sliders that stopped moving');
  }, { timeout: 30000 });

  test("Stop (the top bar's, each panel's and S) switches the drone off", async () => {
    const app = await appOpen();
    const drone = appQuery(app, '#drone');
    appKey(app, ' ');
    assertTrue(drone.classList.contains('on'), 'Space starts the drone');
    appClick(app, '#stop-btn');
    assertTrue(!drone.classList.contains('on'), 'the Stop button stops it');
    appKey(app, ' ');
    assertTrue(drone.classList.contains('on'), 'Space starts it again');
    appKey(app, 's');
    assertTrue(!drone.classList.contains('on'), 'S stops it');
    for (const panel of ['#left', '#right']) {
      appKey(app, ' ');
      assertTrue(drone.classList.contains('on'), 'Space starts it again');
      appClick(app, `${panel} .panel-foot .foot-stop`);
      assertTrue(!drone.classList.contains('on'), `the Stop at the foot of ${panel} stops it`);
    }
  });

  test('the Envelope section: named, linked, with a Play button that starts a playhead', async () => {
    const app = await appOpen();
    assertEqual(appQuery(app, '#sec-envelope h2').textContent, 'Envelope', 'heading');
    assertEqual(appQuery(app, '#left .panel-nav a[href="#sec-envelope"]').textContent, 'Envelope', 'section link');
    const heading = appQuery(app, '#sec-envelope h2').getBoundingClientRect(), play = appQuery(app, '#play-envelope').getBoundingClientRect();
    assertTrue(Math.abs((heading.top + heading.bottom) / 2 - (play.top + play.bottom) / 2) < 4, 'Play sits on the heading row');
    // the envelope graph redraws while a playhead runs: watch its pixels change
    const canvas = appQuery(app, '#env-canvas');
    canvas.scrollIntoView();
    await appFrames(app, 2);
    const snapshot = () => canvas.toDataURL();
    const before = snapshot();
    appClick(app, '#play-envelope');
    await appWaitFor(app, () => snapshot() !== before, { message: 'the playhead to appear on the envelope graph' });
  });
});
