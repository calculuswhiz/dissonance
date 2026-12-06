// Touch guard: on touch screens, the panel canvases that take drags ignore touches until
// tapped, so a swipe that starts on one scrolls its panel instead of editing it. The tapped
// canvas is live (class .touch-live) until a touch lands anywhere else. Mouse and pen input
// never notice the guard.
//
//   createTouchGuard(canvases) → guard
//   touchGuardSetLive(guard, canvas | null)

const TAP_PX = 10; // a touch that strays further than this is a scroll, not a tap

export function createTouchGuard(canvases) {
  const guard = {
    canvases,
    live: null, // the canvas that takes touches now
    press: null, // { canvas, x, y } of a touch that may become an activating tap
    lastPointerType: '',
    liveSince: 0, // when the live canvas was tapped awake
  };
  touchGuardBind(guard);
  return guard;
}

export function touchGuardSetLive(guard, canvas) {
  if (guard.live) guard.live.classList.remove('touch-live');
  guard.live = canvas;
  guard.liveSince = performance.now();
  if (canvas) canvas.classList.add('touch-live');
}

// Listens on window in the capture phase, so it runs before the canvases' own handlers
// and can stop touches from reaching a canvas that isn't live.
function touchGuardBind(guard) {
  const asleep = (target) => guard.canvases.includes(target) && target !== guard.live;
  const onPointer = (event) => {
    if (event.type === 'pointerdown') guard.lastPointerType = event.pointerType;
    if (event.pointerType !== 'touch') return;
    if (event.type === 'pointerdown') {
      if (guard.live && event.target !== guard.live) touchGuardSetLive(guard, null);
      guard.press = asleep(event.target) ? { canvas: event.target, x: event.clientX, y: event.clientY } : null;
    }
    if (!asleep(event.target)) return;
    event.stopPropagation();
    if (event.type === 'pointerup' || event.type === 'pointercancel') {
      const press = guard.press;
      guard.press = null;
      const tapped = event.type === 'pointerup' && press?.canvas === event.target &&
        Math.hypot(event.clientX - press.x, event.clientY - press.y) < TAP_PX;
      if (tapped) touchGuardSetLive(guard, event.target);
    }
  };
  for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel']) window.addEventListener(type, onPointer, true);
  // A double-tap on a sleeping canvas mustn't reach its double-click handler either; nor may
  // one whose first tap only woke the canvas.
  window.addEventListener('dblclick', (event) => {
    if (guard.lastPointerType !== 'touch' || !guard.canvases.includes(event.target)) return;
    if (asleep(event.target) || performance.now() - guard.liveSince < 600) event.stopPropagation();
  }, true);
}
