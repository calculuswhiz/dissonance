// Scroll wheel over a slider steps it; double-click returns it to its data-default, which
// main.js and instrument.js set.
// (The tuner pad's scroll-zoom lives in tuner.js but shares claimWheel.)
//
// One notch moves one "wheel step": the slider's data-wheel value if set (Root uses a
// semitone), otherwise its step, coarsened so no slider needs more than ~100 notches end
// to end. Shift gives the slider's own fine step. Trackpads accumulate small deltas.
// A scroll gesture that started on the page keeps scrolling the page when it passes over
// a slider, so sliders don't hijack panel scrolling.

const THRESHOLD = 40; // px of accumulated delta per step (trackpads)
const GRACE = 300; // ms

let lastPageScroll = 0;
let lastClaimed = 0;
addEventListener('scroll', () => (lastPageScroll = performance.now()), true);

// Should a control take this wheel event, or is it part of a page scroll passing over it?
// Shared with the tuner pad's zoom.
export function claimWheel(event) {
  const now = performance.now();
  if (now - lastPageScroll < GRACE && now - lastClaimed > GRACE) return false;
  event.preventDefault();
  lastClaimed = now;
  return true;
}

const decimals = (value) => (String(value).split('.')[1] || '').length;

for (const slider of document.querySelectorAll('input[type=range]')) {
  const min = +slider.min, max = +slider.max, step = +slider.step || 1;
  const coarse = slider.dataset.wheel ? +slider.dataset.wheel : step * Math.max(1, Math.ceil((max - min) / 100 / step));
  let accumulated = 0;

  slider.addEventListener(
    'wheel',
    (event) => {
      if (!claimWheel(event)) return; // mid page-scroll
      // Shift+wheel arrives as deltaX on macOS, so take whichever axis moved more
      let delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
      if (event.deltaMode === 1) delta *= 16;
      else if (event.deltaMode === 2) delta *= 400;
      accumulated += delta;
      if (Math.abs(accumulated) < THRESHOLD) return;
      const direction = accumulated < 0 ? 1 : -1; // wheel up / away = more
      accumulated = 0;
      const increment = event.shiftKey ? step : coarse;
      // land on the wheel grid (e.g. exact semitones), then move one notch
      const current = +slider.value;
      // where the slider will put a value: it rounds to its own step
      const snap = (value) => Math.min(max, Math.max(min, +(min + Math.round((value - min) / step) * step).toFixed(Math.max(decimals(step), decimals(min)))));
      // the next grid point along. The slider can only sit within half a step of a grid point
      // (Root's F♯4, 33/48, is halfway between two steps), so that close counts as on it.
      const position = (current - min) / increment;
      const tolerance = (step / 2 / increment) * 1.01;
      let index = direction > 0 ? Math.floor(position + tolerance) + 1 : Math.ceil(position - tolerance) - 1;
      for (let tries = 0; tries < 3 && snap(min + index * increment) === current; tries++) index += direction;
      const value = snap(min + index * increment);
      if (value === current) return;
      slider.value = value;
      slider.dispatchEvent(new Event('input', { bubbles: true }));
      slider.dispatchEvent(new Event('change', { bubbles: true }));
    },
    { passive: false }
  );

  slider.addEventListener('dblclick', () => {
    const value = slider.dataset.default;
    if (value === undefined) return;
    slider.value = value;
    slider.dispatchEvent(new Event('input', { bubbles: true }));
    slider.dispatchEvent(new Event('change', { bubbles: true }));
  });

  // say so in the slider's explanation
  const label = slider.closest('[data-tip]');
  if (label) {
    const fine = coarse > step * 1.5 ? ', Shift for fine steps' : '';
    const unit = slider.dataset.wheelName ? ` by ${slider.dataset.wheelName}` : '';
    label.dataset.tip += ` Scroll over the slider to step it${unit}${fine}; double-click to reset it.`;
  }
}
