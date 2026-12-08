// The top bar (about, panel tabs, show / hide the landscape, stop, help) and each panel's section links: jump to a
// section (scrolling its panel), flash it, and mark the links whose sections are on screen.

const links = [...document.querySelectorAll('.panel-nav a')];
const targets = new Map(links.map((link) => [document.querySelector(link.getAttribute('href')), link]));

const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');

function flash(element) {
  element.classList.remove('flash');
  void element.offsetWidth; // restart the animation if it is already running
  element.classList.add('flash');
  setTimeout(() => element.classList.remove('flash'), 1400);
}

// About dialog: what this is and the roughness model.
const about = document.getElementById('about');
document.getElementById('about-btn').addEventListener('click', () => {
  about.showModal();
  about.focus(); // the dialog itself, so the close button doesn't open with a focus ring
});
about.querySelector('.about-close').addEventListener('click', () => about.close());
// backdrop: clicks there land on the dialog element itself, but outside its box
about.addEventListener('click', (event) => {
  if (event.target !== about) return;
  const rect = about.getBoundingClientRect();
  if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) about.close();
});

// Landscape view options: a panel floating over the stage, under the View button.
const viewPanel = document.getElementById('view-panel');
const viewButton = document.getElementById('view-btn');
function setView(open) {
  viewPanel.hidden = !open;
  viewButton.setAttribute('aria-expanded', open);
}
viewButton.addEventListener('click', () => {
  setView(viewPanel.hidden);
  viewButton.blur();
});
viewPanel.querySelector('.view-close').addEventListener('click', () => setView(false));

// The Dyad curve docks under the landscape while the landscape is on screen beside the panels
// with height to spare. Otherwise it is in the Timbre panel: on phones (where the landscape is a
// tab of its own), phones on their side (the panel is beside the landscape anyway) and with the
// 3D hidden. Docked, it can be folded down to its title and Root slider.
const tabbed = matchMedia('(max-width: 620px)');
const short = matchMedia('(max-height: 540px)');
const curveSection = document.getElementById('sec-curve');
const curveHome = document.createComment(' the Dyad curve, while it is not docked ');
curveSection.before(curveHome);
const dock = document.getElementById('dock');
function placeCurve() {
  const docked = !tabbed.matches && !short.matches && !document.body.classList.contains('stage-hidden');
  document.body.classList.toggle('curve-docked', docked);
  if (docked === (curveSection.parentElement === dock)) return;
  if (docked) dock.append(curveSection);
  else curveHome.after(curveSection);
}
tabbed.addEventListener('change', placeCurve);
short.addEventListener('change', placeCurve);
const foldButton = document.getElementById('curve-fold');
function setCurveFolded(folded) {
  curveSection.classList.toggle('folded', folded);
  foldButton.setAttribute('aria-expanded', !folded);
  foldButton.setAttribute('aria-label', folded ? 'Show the dyad curve' : 'Fold the dyad curve away');
  localStorage.setItem('curveFolded', folded ? '1' : '');
}
setCurveFolded(!!localStorage.getItem('curveFolded'));
foldButton.addEventListener('click', () => {
  setCurveFolded(!curveSection.classList.contains('folded'));
  foldButton.blur(); // keep Space/Enter shortcuts going to the app
});

// Show / hide the 3D landscape (side-by-side layouts). main.js skips drawing it while
// its canvas has no size, whether hidden this way or by the tabs below.
const stageButton = document.getElementById('stage-btn');
function setStage(shown) {
  document.body.classList.toggle('stage-hidden', !shown);
  placeCurve();
  document.getElementById('stage-label').textContent = shown ? 'Hide landscape' : 'Show landscape';
  stageButton.setAttribute('aria-pressed', shown);
  localStorage.setItem('stageHidden', shown ? '' : '1');
}
setStage(!localStorage.getItem('stageHidden'));
stageButton.addEventListener('click', () => {
  setStage(document.body.classList.contains('stage-hidden'));
  stageButton.blur(); // keep Space/Enter shortcuts going to the app
});

// Very narrow windows show one panel at a time, picked with the tabs in the top bar (the
// CSS switches layout at the same width). The open tab is remembered. Middle widths (a
// tablet, a phone on its side) show one panel beside the landscape: the last panel tab
// picked, marked .side-panel; there the Landscape tab is hidden and L shows or hides the 3D.
const sideBySide = matchMedia('(min-width: 621px) and (max-width: 980px)');
const tabs = [...document.querySelectorAll('.nav-tabs [role=tab]')];
let currentTab = null;
let lastPanelTab = 'left'; // where L goes back to from the landscape
function setTab(id) {
  currentTab = id;
  if (id !== 'stage') lastPanelTab = id;
  const selected = sideBySide.matches ? lastPanelTab : id;
  for (const tab of tabs) {
    const panel = document.getElementById(tab.dataset.panel);
    tab.setAttribute('aria-selected', tab.dataset.panel === selected);
    panel.classList.toggle('current', tab.dataset.panel === id);
    panel.classList.toggle('side-panel', tab.dataset.panel === lastPanelTab);
  }
  localStorage.setItem('tab', id);
}
sideBySide.addEventListener('change', () => setTab(currentTab)); // which tab shows as picked
const savedTab = localStorage.getItem('tab');
setTab(tabs.some((tab) => tab.dataset.panel === savedTab) ? savedTab : 'stage');
for (const tab of tabs)
  tab.addEventListener('click', () => {
    setTab(tab.dataset.panel);
    tab.blur(); // keep Space/Enter shortcuts going to the app
  });

// Bring the landscape on screen: its tab, or un-hide it beside the panels.
function showStage() {
  if (tabbed.matches) setTab('stage');
  else setStage(true);
}

addEventListener('keydown', (event) => {
  const target = event.target;
  if (event.metaKey || event.ctrlKey || event.altKey || about.open) return;
  if (target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || (target.tagName === 'INPUT' && target.type !== 'range' && target.type !== 'checkbox')) return;
  const key = event.key.toLowerCase();
  if (key === 'l') {
    if (tabbed.matches) setTab(currentTab === 'stage' ? lastPanelTab : 'stage');
    else setStage(document.body.classList.contains('stage-hidden'));
  } else if (key === 'v') {
    if (viewPanel.hidden) showStage();
    setView(viewPanel.hidden);
  } else if (key === 'escape' && !viewPanel.hidden && !document.body.classList.contains('help-mode')) setView(false);
});

for (const link of links) {
  link.addEventListener('click', (event) => {
    event.preventDefault();
    const element = document.querySelector(link.getAttribute('href'));
    if (!element) return;
    const panel = element.closest('.panel');
    if ((tabbed.matches || sideBySide.matches) && panel) setTab(panel.id);
    element.querySelector('details')?.setAttribute('open', '');
    element.scrollIntoView({ block: 'start', behavior: reduceMotion.matches ? 'auto' : 'smooth' });
    flash(element);
    link.blur(); // keep Space/Enter shortcuts going to the app, not the link
  });
}

// Scroll-spy. A null root still accounts for clipping by each panel's scrolling body.
const visible = new Set();
const observer = new IntersectionObserver(
  (entries) => {
    for (const entry of entries) {
      const shown = entry.intersectionRect.height;
      const enough = shown >= Math.min(90, entry.boundingClientRect.height * 0.5);
      if (entry.isIntersecting && enough) visible.add(entry.target);
      else visible.delete(entry.target);
    }
    for (const [element, link] of targets) link.classList.toggle('visible', visible.has(element));
  },
  { threshold: [0, 0.1, 0.25, 0.5, 0.75, 1] }
);
for (const element of targets.keys()) if (element) observer.observe(element);
