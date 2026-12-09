// A small in-browser test runner, so the suite needs nothing but the dev server.
//
// - suite / test: register tests (test files call these when imported)
// - assertTrue / assertEqual / assertClose: assertions, throwing on failure
// - appOpen / appWaitFor / appFrames / appClick / appKey / appWheel / appSetSlider / appClose:
//   the app in an iframe of a given size, so media queries see that size
// - runnerRun: run the registered tests (optionally only those matching a filter)
//
// The app keeps settings in localStorage, which the iframes share with this page: the run
// saves it first, gives every app a clean slate, and puts it back afterwards.

const suites = [];
let currentSuite = null;

export function suite(name, register) {
  currentSuite = { name, tests: [] };
  suites.push(currentSuite);
  register();
  currentSuite = null;
}

// timeout: milliseconds before the test counts as failed.
export function test(name, run, { timeout = 15000 } = {}) {
  if (!currentSuite) throw new Error(`test "${name}" is outside a suite`);
  currentSuite.tests.push({ name, run, timeout });
}

export const runnerSuites = () => suites;

// ---------------------------------------------------------------- assertions
const show = (value) => (typeof value === 'string' ? JSON.stringify(value) : String(value));

export function assertTrue(condition, message) {
  if (!condition) throw new Error(message);
}

export function assertEqual(actual, expected, message = '') {
  if (actual !== expected) throw new Error(`${message ? `${message}: ` : ''}expected ${show(expected)}, got ${show(actual)}`);
}

export function assertClose(actual, expected, tolerance, message = '') {
  if (!(Math.abs(actual - expected) <= tolerance)) {
    throw new Error(`${message ? `${message}: ` : ''}expected ${show(expected)} ± ${tolerance}, got ${show(actual)}`);
  }
}

// ---------------------------------------------------------------- the app in an iframe
const openApps = new Set();

// Load the app at width × height CSS px, from a clean localStorage. Resolves once it has drawn
// a couple of frames. The app's errors (uncaught, rejected promises, console.error) are
// collected in app.errors; the runner fails a test that leaves any.
export async function appOpen({ width = 1280, height = 800, keepStorage = false } = {}) {
  if (!keepStorage) localStorage.clear(); // keepStorage: as a reload would, with what earlier apps saved
  const frame = document.createElement('iframe');
  frame.className = 'app-frame';
  frame.style.width = `${width}px`;
  frame.style.height = `${height}px`;
  const app = { frame, window: null, document: null, errors: [], width, height };
  const loaded = new Promise((resolve) => frame.addEventListener('load', resolve, { once: true }));
  frame.src = new URL('../index.html', import.meta.url).href;
  document.getElementById('apps').append(frame);
  openApps.add(app);
  // listen before the app's own scripts run: its document exists as soon as navigation commits,
  // while its modules still have to be fetched
  const watch = () => {
    const appWindow = frame.contentWindow;
    appWindow.addEventListener('error', (event) => app.errors.push(`error: ${event.message}`));
    appWindow.addEventListener('unhandledrejection', (event) => app.errors.push(`unhandled rejection: ${event.reason}`));
    const consoleError = appWindow.console.error.bind(appWindow.console);
    appWindow.console.error = (...parts) => {
      app.errors.push(`console.error: ${parts.join(' ')}`);
      consoleError(...parts);
    };
  };
  while (frame.contentWindow.location.href === 'about:blank') await new Promise((resolve) => setTimeout(resolve, 1));
  watch();
  await loaded;
  app.window = frame.contentWindow;
  app.document = frame.contentDocument;
  await appWaitFor(app, () => 'ready' in app.document.body.dataset, { timeout: 5000, message: 'the app to start' });
  await appFrames(app, 3);
  return app;
}

export function appClose(app) {
  openApps.delete(app);
  app.frame.remove();
}

// Resolves after `count` of the app's animation frames.
export async function appFrames(app, count = 1) {
  for (let i = 0; i < count; i++) await new Promise((resolve) => app.window.requestAnimationFrame(resolve));
}

// Resolves once check() is truthy (checked every frame), with its value; fails after timeout ms.
export async function appWaitFor(app, check, { timeout = 3000, message = 'condition' } = {}) {
  const until = performance.now() + timeout;
  for (;;) {
    const value = check();
    if (value) return value;
    if (performance.now() > until) throw new Error(`timed out waiting for ${message}`);
    await appFrames(app, 1);
  }
}

export const appQuery = (app, selector) => app.document.querySelector(selector);
export const appQueryAll = (app, selector) => [...app.document.querySelectorAll(selector)];

export function appClick(app, target) {
  const element = typeof target === 'string' ? appQuery(app, target) : target;
  if (!element) throw new Error(`nothing to click: ${target}`);
  element.click();
  return element;
}

// A key press as the app's window sees it (keydown, then keyup).
export function appKey(app, key) {
  const options = { key, bubbles: true, cancelable: true };
  app.window.dispatchEvent(new app.window.KeyboardEvent('keydown', options));
  app.window.dispatchEvent(new app.window.KeyboardEvent('keyup', options));
}

// One scroll-wheel notch over an element: deltaY > 0 scrolls down.
export function appWheel(app, element, deltaY, { shiftKey = false } = {}) {
  element.dispatchEvent(new app.window.WheelEvent('wheel', { deltaY, shiftKey, bubbles: true, cancelable: true }));
}

// Set a slider as a drag would: value, then an input event.
export function appSetSlider(app, id, value) {
  const slider = app.document.getElementById(id);
  slider.value = value;
  slider.dispatchEvent(new app.window.Event('input', { bubbles: true }));
  return slider;
}

// Pick a preset by group tab and name.
export function appPickPreset(app, group, name) {
  appClick(app, `#preset-groups button[data-group="${group}"]`);
  const button = appQueryAll(app, '#presets button').find((candidate) => candidate.textContent === name);
  if (!button) throw new Error(`no preset "${name}" in ${group}`);
  button.click();
}

// The element's box in the app's viewport, and whether it is displayed at all.
export function appBox(app, target) {
  const element = typeof target === 'string' ? appQuery(app, target) : target;
  const rect = element.getBoundingClientRect();
  return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height, shown: rect.width > 0 && rect.height > 0 };
}

// ---------------------------------------------------------------- running
// onResult({ suite, test, status: 'pass' | 'fail', error, milliseconds }) after each test.
// filter: run only tests whose "suite › test" name contains it (case-insensitive).
export async function runnerRun({ filter = '', onResult = () => {} } = {}) {
  const saved = { ...localStorage };
  const results = [];
  try {
    for (const { name: suiteName, tests } of suites) {
      for (const { name, run, timeout } of tests) {
        const fullName = `${suiteName} › ${name}`;
        if (filter && !fullName.toLowerCase().includes(filter.toLowerCase())) continue;
        const started = performance.now();
        let error = null;
        try {
          await Promise.race([
            run(),
            new Promise((_, reject) => setTimeout(() => reject(new Error(`timed out after ${timeout} ms`)), timeout)),
          ]);
          const appErrors = [...openApps].flatMap((app) => app.errors);
          if (appErrors.length) throw new Error(`the app reported errors:\n${appErrors.join('\n')}`);
        } catch (caught) {
          error = caught;
        } finally {
          for (const app of [...openApps]) appClose(app);
        }
        const result = { suite: suiteName, test: name, status: error ? 'fail' : 'pass', error, milliseconds: Math.round(performance.now() - started) };
        results.push(result);
        onResult(result);
      }
    }
  } finally {
    localStorage.clear();
    for (const [key, value] of Object.entries(saved)) localStorage.setItem(key, value);
  }
  return results;
}
