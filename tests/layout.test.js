// The responsive layouts, with the app in frames the size of a desktop, a tablet and phones.

import { suite, test, assertTrue, assertEqual, assertClose, appOpen, appFrames, appClose, appQuery, appQueryAll, appClick, appBox } from './runner.js';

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

// The top bar: everything it shows on one row, inside the bar, in order without overlapping,
// and the panel tabs not cut off. Asserts, so a failure names the width.
const assertTopBarFits = (app) => {
  const nav = appBox(app, '#nav');
  const items = ['#about-btn', '.nav-tabs', '#scope', '#stop-btn', '#stage-btn', '#help-btn'].filter((selector) => displayed(app, selector)).map((selector) => appBox(app, selector));
  // one row: centred on one line (the brand fills the bar's height, the rest are shorter)
  const middle = (box) => (box.top + box.bottom) / 2;
  assertTrue(items.every((box) => box.shown && box.left >= nav.left && box.right <= nav.right && Math.abs(middle(box) - middle(items[0])) < 4), 'every item shown, on one row, inside the bar');
  assertTrue(items.every((box, i) => i === 0 || box.left >= items[i - 1].right), 'no overlaps');
  const tabs = appQuery(app, '.nav-tabs');
  assertTrue(tabs.scrollWidth <= tabs.clientWidth, `the panel tabs aren't cut off (${tabs.scrollWidth} px in ${tabs.clientWidth})`);
};

// is the Dyad curve docked under the landscape (rather than in the Timbre panel)?
const curveDocked = (app) => appQuery(app, '#sec-curve').parentElement.id === 'dock';
// docked: right under the 3D view, as wide as the stage, and the panel's link to it gone
const dockedProperly = (app) => {
  const scene = appBox(app, '#scene'), curve = appBox(app, '#curve'), stage = appBox(app, '#stage');
  return curveDocked(app) && curve.top >= scene.bottom && Math.abs(scene.width - stage.width) < 1 && curve.width > stage.width - 40
    && !displayed(app, '#left .panel-nav a[href="#sec-curve"]');
};

suite('Layout', () => {
  test('desktop (1280×800): both panels and the landscape side by side, no panel tabs', async () => {
    const app = await appOpen({ width: 1280, height: 800 });
    const left = appBox(app, '#left'), right = appBox(app, '#right'), stage = appBox(app, '#stage');
    assertEqual(left.width, 320, 'Timbre width');
    assertEqual(right.width, 320, 'Harmony width');
    assertTrue(stage.left >= right.right - 1 && stage.width > 600, 'the landscape takes the rest');
    assertTrue(!displayed(app, '.nav-tabs'), 'no panel tabs');
    assertTrue(shown(app, '#stage-btn') && shown(app, '#stop-btn'), 'Hide landscape and Stop in the top bar');
    assertEqual(appQuery(app, '#stage-label').textContent, 'Hide landscape', 'the button names the landscape');
    assertTrue(sameRow(app, '#wave-canvas', '#left-title'), 'the waveform sits on the Timbre title row');
    assertTrue(footFits(app, '#left') && footFits(app, '#right'), 'each panel foot is one row ending in a small Stop');
    assertTrue(dockedProperly(app), 'the Dyad curve is docked under the landscape');
    const scope = appBox(app, '#scope'), stop = appBox(app, '#stop-btn'), toggle = appBox(app, '#stage-btn'), brand = appBox(app, '#about-btn');
    assertTrue(scope.shown && sameRow(app, '#scope', '#stop-btn') && scope.left > brand.right, 'the output scope sits in the top bar');
    assertTrue(stop.left - scope.right >= 4 && stop.left - scope.right <= 10 && stop.right < toggle.left, 'Stop right beside it, then Hide landscape');
    assertTrue(displayed(app, '#scope .scope-modes'), 'with icons for its two views');
    const icons = appQueryAll(app, '#scope svg');
    await Promise.all(icons.flatMap((icon) => icon.getAnimations().map((animation) => animation.finished))); // they fade in as the app starts
    const lit = icons.filter((icon) => app.window.getComputedStyle(icon).opacity === '1').map((icon) => icon.dataset.view);
    assertEqual(lit.join(), appQuery(app, '#scope').dataset.view, 'the lit icon is the view shown');
    assertTrue(appBox(app, '#scene').height > 400, `the 3D view keeps most of the height (${appBox(app, '#scene').height} px)`);
    assertTrue(shown(app, '#hint') && !displayed(app, '#hint-chip'), 'the landscape\'s controls are spelled out under it');
  });

  test('where the landscape has no room for its controls hint, a chip in its place opens it', async () => {
    for (const [width, height] of [[375, 812], [844, 340]]) {
      const app = await appOpen({ width, height });
      assertTrue(!displayed(app, '#hint'), `no room for the hint at ${width}×${height}`);
      const chip = appBox(app, '#hint-chip'), scene = appBox(app, '#scene');
      assertTrue(chip.shown && chip.left >= scene.left && chip.right <= scene.right && chip.bottom <= scene.bottom, 'the chip sits inside the landscape');
      appClick(app, '#hint-chip');
      await appFrames(app, 1);
      const tip = appQuery(app, '#tip');
      assertTrue(tip.matches(':popover-open') && tip.textContent.includes('Space drone'), 'a click opens the controls as a tip');
      appClose(app);
    }
  });

  test('narrower desktop (1000×800): 280 px panels keep the waveform on the title row', async () => {
    const app = await appOpen({ width: 1000, height: 800 });
    assertEqual(appBox(app, '#left').width, 280, 'Timbre width');
    assertTrue(sameRow(app, '#wave-canvas', '#left-title'), 'waveform on the title row');
  });

  test('middle width (760×1000): one panel beside the landscape, picked with tabs; Hide landscape shows both', async () => {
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
    assertTrue(dockedProperly(app), 'the Dyad curve is docked under the landscape');
    appClick(app, '#stage-btn');
    await appFrames(app, 1);
    assertTrue(shown(app, '#left') && shown(app, '#right') && !shown(app, '#stage'), 'Hide landscape: both panels, no landscape');
    assertTrue(!displayed(app, '.nav-tabs'), 'Hide landscape: no tabs');
    assertEqual(appQuery(app, '#stage-label').textContent, 'Show landscape', 'the button now offers to show it');
    assertTrue(!curveDocked(app) && shown(app, '#curve'), 'Hide landscape: the Dyad curve is back in the Timbre panel');
    assertTrue(displayed(app, '#left .panel-nav a[href="#sec-curve"]'), 'Hide landscape: with its link');
    const order = [...appQuery(app, '#left .panel-body').children].map((section) => section.id);
    assertEqual(order.join(' '), 'sec-instrument sec-curve sec-envelope', 'in its old place');
    appClick(app, '#stage-btn');
    await appFrames(app, 1);
    assertTrue(dockedProperly(app), 'Show landscape: docked again');
  });

  test('narrowest middle width (621×800): the top bar fits, output scope and longer button labels and all', async () => {
    const app = await appOpen({ width: 621, height: 800 });
    assertTrue(['#about-btn', '.nav-tabs', '#scope', '#stop-btn', '#stage-btn', '#help-btn'].every((selector) => displayed(app, selector)), 'the scope and the rest are all in the bar');
    assertTopBarFits(app);
    assertTrue(!displayed(app, '#scope .scope-modes'), 'no room for the scope\'s view icons');
  });

  test('phone on its side (844×340): half and half, one-row panel header with the waveform', async () => {
    const app = await appOpen({ width: 844, height: 340 });
    assertClose(appBox(app, '#left').width, 422, 1, 'panel width');
    assertClose(appBox(app, '#stage').width, 422, 1, 'landscape width');
    assertTrue(appBox(app, '#left .panel-head').height <= 40, `panel header is one row (${appBox(app, '#left .panel-head').height} px)`);
    assertTrue(shown(app, '#wave-canvas') && sameRow(app, '#wave-canvas', '#left-title'), 'waveform on the title row');
    assertTrue(linksFit(app, '#left'), 'section links fit');
    assertTrue(!curveDocked(app), 'too short to dock the Dyad curve: it stays in the panel beside the landscape');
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
    assertTrue(!curveDocked(app), 'the Dyad curve is in the Timbre panel');
    assertEqual(app.window.getComputedStyle(appQuery(app, '#curve')).touchAction, 'none', 'holding a touch on the curve doesn\'t scroll the panel');
    assertTrue(displayed(app, '#scope'), 'the output scope is in the bar');
    assertTopBarFits(app);
    appClick(app, '.nav-tabs [data-panel=right]');
    await appFrames(app, 1);
    assertTrue(footFits(app, '#right'), 'Harmony foot: one row ending in a small Stop');
  });

  test('narrow phone (370×800): the output scope still fits in the top bar, narrowed; narrower, it goes', async () => {
    let app = await appOpen({ width: 370, height: 800 });
    assertTrue(['#about-btn', '.nav-tabs', '#scope', '#stop-btn', '#help-btn'].every((selector) => displayed(app, selector)), 'the scope and the rest are all in the bar');
    assertTopBarFits(app);
    const canvasWidth = appBox(app, '#scope-canvas').width;
    assertTrue(canvasWidth >= 36 && canvasWidth < 48, `the scope gives way first (${canvasWidth} px)`);
    assertTrue(!displayed(app, '#scope .scope-modes'), 'no room for the scope\'s view icons');
    appClose(app);
    app = await appOpen({ width: 369, height: 800 });
    assertTrue(!displayed(app, '#scope'), 'no room for the output scope at 369 px');
    assertTopBarFits(app);
  });

  test("the output scope's view icons show wherever the top bar has room (from 645 px, and 410 px on phones)", async () => {
    for (const [width, height] of [[645, 800], [410, 900]]) {
      const app = await appOpen({ width, height });
      assertTrue(displayed(app, '#scope .scope-modes'), `icons shown at ${width} px`);
      assertTopBarFits(app);
      appClose(app);
    }
  });

  test("the Dyad curve's Drone / Note switch sits on its title row, docked or in the panel, and is remembered", async () => {
    const played = (app) => appQuery(app, '#curve-play .on')?.dataset.play;
    for (const [width, height] of [[1280, 800], [375, 812]]) {
      const app = await appOpen({ width, height });
      if (width === 375) {
        appClick(app, '.nav-tabs [data-panel=left]');
        appQuery(app, '#sec-curve').scrollIntoView();
        await appFrames(app, 1);
      }
      const head = appBox(app, '#sec-curve h2'), choice = appBox(app, '#curve-play'), section = appBox(app, '#sec-curve');
      assertTrue(choice.shown && Math.abs((choice.top + choice.bottom) / 2 - (head.top + head.bottom) / 2) < 4 && choice.left > head.right && choice.right <= section.right, `on the title row, inside the section, at ${width}×${height}`);
      appClose(app);
    }
    let app = await appOpen();
    assertEqual(played(app), 'note', 'Note to start with');
    appClick(app, '#curve-play [data-play="drone"]');
    assertEqual(played(app), 'drone', 'Drone picked');
    appClose(app);
    app = await appOpen({ keepStorage: true });
    assertEqual(played(app), 'drone', 'still Drone after a reload');
  });

  test('the docked Root slider keeps room: beside the title where the dock is wide, under it where narrow', async () => {
    for (const [width, height] of [[800, 640], [900, 700], [1100, 800], [1280, 800], [1600, 900]]) {
      const app = await appOpen({ width, height });
      assertTrue(appQuery(app, '#dock').contains(appQuery(app, '#sec-curve')), `docked at ${width}×${height}`);
      const dock = appBox(app, '#dock'), slider = appBox(app, '#f0'), switcher = appBox(app, '#curve-play'), fold = appBox(app, '#curve-fold');
      assertTrue(slider.width >= 180, `the slider is ${Math.round(slider.width)} px wide at ${width}×${height} (dock ${Math.round(dock.width)} px)`);
      const ownRow = slider.top >= switcher.bottom;
      assertTrue(ownRow || slider.left > switcher.right, `the slider clear of the switch at ${width}×${height}`);
      // the readout ends before the fold button on a shared row, inside the dock on its own
      assertTrue(fold.right <= dock.right && appBox(app, '#f0-out').right <= (ownRow ? dock.right : fold.left), `fits at ${width}×${height}`);
      appClose(app);
    }
  });

  test('the docked Dyad curve folds down to its title and Root slider, and stays folded', async () => {
    let app = await appOpen({ width: 1280, height: 800 });
    const sceneBefore = appBox(app, '#scene').height;
    appClick(app, '#curve-fold');
    await appFrames(app, 1);
    assertTrue(!shown(app, '#curve') && shown(app, '#f0'), 'folded: no curve, Root still there');
    assertEqual(appQuery(app, '#curve-fold').getAttribute('aria-expanded'), 'false', 'fold button state');
    assertTrue(appBox(app, '#scene').height > sceneBefore + 80, 'the 3D view takes the room');
    // a new visit keeps it folded (the run keeps localStorage between apps in one test)
    app = await appOpen({ width: 1280, height: 800, keepStorage: true });
    assertTrue(!shown(app, '#curve'), 'still folded after a reload');
    // folding only applies while docked: in the panel the curve always shows
    appClick(app, '#stage-btn');
    await appFrames(app, 1);
    assertTrue(shown(app, '#curve') && !displayed(app, '#curve-fold'), 'in the panel: shown, no fold button');
  });

  test('the chord readout uses its smaller size', async () => {
    const app = await appOpen({ width: 1280, height: 800 });
    assertEqual(app.window.getComputedStyle(appQuery(app, '#readout .chord')).fontSize, '21px');
  });
});
