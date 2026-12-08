// The responsive layouts, with the app in frames the size of a desktop, a tablet and phones.

import { suite, test, assertTrue, assertEqual, assertClose, appOpen, appFrames, appQuery, appClick, appBox } from './runner.js';

const shown = (app, selector) => appBox(app, selector).shown;
const displayed = (app, selector) => app.window.getComputedStyle(appQuery(app, selector)).display !== 'none';
// is the element's vertical middle within a few px of the other's?
const sameRow = (app, first, second) => {
  const a = appBox(app, first), b = appBox(app, second);
  return Math.abs((a.top + a.bottom) / 2 - (b.top + b.bottom) / 2) < 6;
};
// the panel's section links all fit (none scrolled out of sight)
const linksFit = (app, panel) => {
  const nav = appQuery(app, `${panel} .panel-nav`);
  return nav.scrollWidth <= nav.clientWidth + 1;
};

// the panel's foot: its buttons on one row, ending with the small Stop
const footFits = (app, panel) => {
  const buttons = [...app.document.querySelectorAll(`${panel} .panel-foot button`)].map((button) => button.getBoundingClientRect());
  const foot = appBox(app, `${panel} .panel-foot`);
  const stop = appBox(app, `${panel} .panel-foot .foot-stop`);
  const row = buttons.every((box) => Math.abs(box.top - buttons[0].top) < 2);
  return row && stop.right === Math.max(...buttons.map((box) => box.right)) && stop.right <= foot.right && stop.width < 40;
};

suite('Layout', () => {
  test('desktop (1280×800): both panels and the landscape side by side, no panel tabs', async () => {
    const app = await appOpen({ width: 1280, height: 800 });
    const left = appBox(app, '#left'), right = appBox(app, '#right'), stage = appBox(app, '#stage');
    assertEqual(left.width, 320, 'Timbre width');
    assertEqual(right.width, 320, 'Harmony width');
    assertTrue(stage.left >= right.right - 1 && stage.width > 600, 'the landscape takes the rest');
    assertTrue(!displayed(app, '.nav-tabs'), 'no panel tabs');
    assertTrue(shown(app, '#stage-btn') && shown(app, '#stop-btn'), 'Hide 3D and Stop in the top bar');
    assertTrue(sameRow(app, '#wave-canvas', '#left-title'), 'the waveform sits on the Timbre title row');
    assertTrue(footFits(app, '#left') && footFits(app, '#right'), 'each panel foot is one row ending in a small Stop');
  });

  test('narrower desktop (1000×800): 280 px panels keep the waveform on the title row', async () => {
    const app = await appOpen({ width: 1000, height: 800 });
    assertEqual(appBox(app, '#left').width, 280, 'Timbre width');
    assertTrue(sameRow(app, '#wave-canvas', '#left-title'), 'waveform on the title row');
  });

  test('middle width (760×1000): one panel beside the landscape, picked with tabs; Hide 3D shows both', async () => {
    const app = await appOpen({ width: 760, height: 1000 });
    const left = appBox(app, '#left'), stage = appBox(app, '#stage');
    assertTrue(left.shown && !shown(app, '#right'), 'Timbre shown, Harmony hidden');
    assertTrue(left.width >= 300 && stage.width > left.width && stage.left >= left.right - 1, 'panel on the left, the landscape wider on the right');
    assertTrue(displayed(app, '.nav-tabs') && !displayed(app, '.nav-tabs [data-panel=stage]'), 'Timbre / Harmony tabs, no Landscape tab');
    assertTrue(sameRow(app, '#wave-canvas', '#left-title'), 'waveform on the title row');
    appClick(app, '.nav-tabs [data-panel=right]');
    await appFrames(app, 1);
    assertTrue(shown(app, '#right') && !shown(app, '#left'), 'the Harmony tab swaps panels');
    assertEqual(appQuery(app, '.nav-tabs [data-panel=right]').getAttribute('aria-selected'), 'true', 'Harmony tab selected');
    appClick(app, '#stage-btn');
    await appFrames(app, 1);
    assertTrue(shown(app, '#left') && shown(app, '#right') && !shown(app, '#stage'), 'Hide 3D: both panels, no landscape');
    assertTrue(!displayed(app, '.nav-tabs'), 'Hide 3D: no tabs');
  });

  test('phone on its side (844×340): half and half, one-row panel header with the waveform', async () => {
    const app = await appOpen({ width: 844, height: 340 });
    assertClose(appBox(app, '#left').width, 422, 1, 'panel width');
    assertClose(appBox(app, '#stage').width, 422, 1, 'landscape width');
    assertTrue(appBox(app, '#left .panel-head').height <= 40, `panel header is one row (${appBox(app, '#left .panel-head').height} px)`);
    assertTrue(shown(app, '#wave-canvas') && sameRow(app, '#wave-canvas', '#left-title'), 'waveform on the title row');
    assertTrue(linksFit(app, '#left'), 'section links fit');
  });

  test('small phone on its side (667×320): the waveform makes way for the section links', async () => {
    const app = await appOpen({ width: 667, height: 320 });
    assertTrue(!displayed(app, '#wave-canvas'), 'waveform hidden');
    assertTrue(linksFit(app, '#left'), 'section links fit');
  });

  test('phone (375×812): one view at a time, picked with three tabs; Stop is just its icon', async () => {
    const app = await appOpen({ width: 375, height: 812 });
    const visible = ['#left', '#right', '#stage'].filter((selector) => shown(app, selector));
    assertEqual(visible.length, 1, `views shown (${visible.join(', ')})`);
    assertTrue(displayed(app, '.nav-tabs [data-panel=stage]'), 'Landscape tab');
    appClick(app, '.nav-tabs [data-panel=left]');
    await appFrames(app, 1);
    assertTrue(shown(app, '#left') && !shown(app, '#stage'), 'the Timbre tab shows Timbre alone');
    assertTrue(!displayed(app, '.nav-stop-label'), 'Stop shows only its square');
    assertTrue(appBox(app, '#stop-btn').right <= 375, 'Stop fits in the bar');
    assertTrue(footFits(app, '#left'), 'Timbre foot: one row ending in a small Stop');
    appClick(app, '.nav-tabs [data-panel=right]');
    await appFrames(app, 1);
    assertTrue(footFits(app, '#right'), 'Harmony foot: one row ending in a small Stop');
  });

  test('the chord readout uses its smaller size', async () => {
    const app = await appOpen({ width: 1280, height: 800 });
    assertEqual(app.window.getComputedStyle(appQuery(app, '#readout .chord')).fontSize, '21px');
  });
});
