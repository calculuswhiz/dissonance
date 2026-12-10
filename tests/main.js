// The test page: lists the suites, runs them and shows the results. The outcome is also on
// window.testResults and body[data-status] ('running', 'pass' or 'fail'), for automation.

import { runnerSuites, runnerRun } from './runner.js';
import './audio.test.js';
import './envelope.test.js';
import './tuner.test.js';
import './controls.test.js';
import './presets.test.js';
import './layout.test.js';
import './landscape.test.js';
import './valleys.test.js';
import './scope.test.js';
import './curve.test.js';

const $ = (id) => document.getElementById(id);
const parameters = new URLSearchParams(location.search);
$('filter').value = parameters.get('filter') ?? '';

// one list item per test, keyed by "suite › test"
const items = new Map();
function list() {
  const box = $('results');
  box.innerHTML = '';
  items.clear();
  for (const { name: suiteName, tests } of runnerSuites()) {
    const heading = document.createElement('h2');
    heading.textContent = suiteName;
    const listElement = document.createElement('ol');
    for (const { name } of tests) {
      const fullName = `${suiteName} › ${name}`;
      const item = document.createElement('li');
      const link = document.createElement('a');
      link.href = `?run&filter=${encodeURIComponent(fullName)}`;
      link.textContent = name;
      link.title = 'Run only this test';
      item.append(link);
      listElement.append(item);
      items.set(fullName, item);
    }
    box.append(heading, listElement);
  }
  $('summary').textContent = `${items.size} tests`;
}

async function run() {
  const filter = $('filter').value.trim();
  $('run').disabled = true;
  document.body.dataset.status = 'running';
  for (const [fullName, item] of items) {
    item.className = !filter || fullName.toLowerCase().includes(filter.toLowerCase()) ? 'running' : '';
    item.querySelector('pre')?.remove();
    item.querySelector('.time')?.remove();
  }
  const summary = $('summary');
  summary.className = '';
  let passed = 0, failed = 0;
  const results = await runnerRun({
    filter,
    onResult: ({ suite, test, status, error, milliseconds }) => {
      const item = items.get(`${suite} › ${test}`);
      item.className = status;
      const time = document.createElement('span');
      time.className = 'time';
      time.textContent = `${milliseconds} ms`;
      item.append(time);
      if (error) {
        const details = document.createElement('pre');
        // the message, and where in the test file it came from
        const where = error.stack?.split('\n').find((line) => line.includes('.test.js'));
        details.textContent = where ? `${error.message}\n${where.trim()}` : error.message;
        item.append(details);
      }
      status === 'pass' ? passed++ : failed++;
      summary.textContent = `${passed} passed, ${failed} failed…`;
    },
  });
  summary.textContent = `${passed} passed, ${failed} failed${filter ? ` (filter "${filter}")` : ''}`;
  summary.className = failed ? 'fail' : 'pass';
  document.body.dataset.status = failed ? 'fail' : 'pass';
  window.testResults = results.map(({ suite, test, status, error, milliseconds }) => ({ suite, test, status, error: error?.message ?? null, milliseconds }));
  $('run').disabled = false;
}

list();
$('run').addEventListener('click', run);
$('filter').addEventListener('keydown', (event) => event.key === 'Enter' && run());
if (parameters.has('run')) run();
