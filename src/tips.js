// Click-to-open explanations, replacing hover-only title tooltips.
//
// Every element with data-tip has one:
// - Text-like elements (slider and field labels, the legend) open it on a plain click.
// - Elements whose click already does something (buttons, canvases, checkboxes, links)
//   keep doing it. Their explanations open in help mode: the ? button in the nav or the
//   ? key, where a click explains instead of acting. Esc or ? again leaves it.
// - data-tip-click: act *and* explain (preset chips say what you just picked). Clicking
//   it again while its explanation is up still acts, and closes the explanation.

const popup = document.createElement('div');
popup.id = 'tip';
popup.popover = 'manual';
popup.setAttribute('role', 'tooltip');
document.body.append(popup);

const helpButton = document.getElementById('help-btn');
const ACTIVE = 'button, input, textarea, select, a, summary, canvas, [role=tab]';
let owner = null;
let autoHide = 0;
let help = false;
let hot = null;
let justShown = false; // a label click is followed by a forwarded click on its control

const tipOf = (target) => (target instanceof Element ? target.closest('[data-tip]') : null);
const inPop = (target) => target instanceof Node && popup.contains(target);
const inHelpButton = (target) => target instanceof Node && helpButton.contains(target);

// Does a click on `target` (inside tip element `el`) already do something?
function acts(target, element) {
  const active = target.closest(ACTIVE);
  if (active && (element.contains(active) || active.contains(element))) return true;
  if (element.tagName === 'LABEL' && /checkbox|radio/.test(element.control?.type)) return true; // label click toggles it
  return typeof element.onclick === 'function';
}

function show(element, x, y, { text = element.dataset.tip, timeout = 0 } = {}) {
  clearTimeout(autoHide);
  owner = element;
  justShown = true;
  setTimeout(() => (justShown = false));
  popup.textContent = text;
  if (!popup.matches(':popover-open')) popup.showPopover();
  // Small targets: hang below them. Big ones (canvases): hang below the click point.
  const rect = element.getBoundingClientRect();
  const big = rect.height > 80;
  const anchorX = big || x == null ? x ?? rect.left + rect.width / 2 : Math.min(Math.max(x, rect.left), rect.right);
  const below = big ? y + 14 : rect.bottom + 8;
  const above = big ? y - 14 : rect.top - 8;
  const width = popup.offsetWidth, height = popup.offsetHeight;
  const fitsBelow = below + height <= innerHeight - 8;
  const top = fitsBelow ? below : Math.max(8, above - height);
  const left = Math.min(Math.max(8, anchorX - width / 2), innerWidth - width - 8);
  popup.style.left = `${left}px`;
  popup.style.top = `${top}px`;
  popup.style.setProperty('--ax', `${Math.min(Math.max(anchorX - left, 12), width - 12)}px`);
  popup.dataset.side = fitsBelow ? 'below' : 'above';
  if (timeout) autoHide = setTimeout(hide, timeout);
}

function hide() {
  clearTimeout(autoHide);
  owner = null;
  if (popup.matches(':popover-open')) popup.hidePopover();
}

function setHelp(enabled) {
  help = enabled;
  document.body.classList.toggle('help-mode', enabled);
  helpButton.setAttribute('aria-pressed', enabled);
  setHot(null);
  if (enabled) show(helpButton, null, null, { text: 'Help mode: click anything to see what it does. Nothing gets played or changed. Press Esc or ? to leave.' });
  else hide();
}

function setHot(element) {
  if (element === hot) return;
  hot?.classList.remove('tip-hot');
  hot = element;
  hot?.classList.add('tip-hot');
}

helpButton.addEventListener('click', () => setHelp(!help));

// Help mode: swallow presses before the app sees them, and explain instead.
const swallow = (event) => {
  if (!help || inHelpButton(event.target) || inPop(event.target)) return;
  event.stopImmediatePropagation();
  if (event.type !== 'pointerdown' && event.type !== 'pointerup') event.preventDefault(); // keeps focus, selection and sliders still
  if (event.type !== 'click') return;
  const element = tipOf(event.target);
  if (element && element !== owner) show(element, event.clientX, event.clientY);
  else hide();
};
for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click', 'dblclick', 'contextmenu'])
  window.addEventListener(type, swallow, true);

window.addEventListener('pointermove', (event) => setHot(help ? tipOf(event.target) : null), true);

// Normal mode: close on any press elsewhere, then open on clicks that don't act.
window.addEventListener('pointerdown', (event) => {
  if (help || !owner || inPop(event.target) || owner.contains(event.target)) return;
  hide();
});
document.addEventListener('click', (event) => {
  if (help || inPop(event.target) || inHelpButton(event.target)) return;
  const element = tipOf(event.target);
  if (justShown && element === owner) return;
  if (!element) return hide();
  const actOnly = acts(event.target, element) && !('tipClick' in element.dataset);
  if (actOnly || owner === element) return hide(); // a second click closes
  show(element, event.clientX, event.clientY, { timeout: 'tipClick' in element.dataset ? 7000 : 0 });
});

window.addEventListener('keydown', (event) => {
  const target = event.target;
  const typing = target.tagName === 'TEXTAREA' || (target.tagName === 'INPUT' && (target.type === 'text' || target.type === 'number'));
  if (event.key === 'Escape') {
    if (help) setHelp(false);
    else hide();
  } else if (event.key === '?' && !typing && !event.metaKey && !event.ctrlKey && !document.querySelector('dialog[open]')) {
    event.preventDefault();
    setHelp(!help);
  }
});

// Tips are anchored to where things were; anything moving makes them stale.
addEventListener('scroll', (event) => { if (!inPop(event.target)) hide(); }, true);
addEventListener('resize', hide);

// Screen readers get the same text as a description.
const describe = (root) => {
  if (!(root instanceof Element)) return;
  const elements = root.matches('[data-tip]') ? [root] : [];
  for (const element of [...elements, ...root.querySelectorAll('[data-tip]')]) element.setAttribute('aria-description', element.dataset.tip);
};
describe(document.body);
new MutationObserver((records) => {
  for (const record of records) {
    if (record.type === 'attributes') describe(record.target);
    else record.addedNodes.forEach(describe);
  }
}).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-tip'] });
