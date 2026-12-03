// Collapsible "Show ..." sections: native <details class="more"> with a smooth height animation.
// With prefers-reduced-motion the browser opens and closes them instantly, without animation.
// For printing, every section opens and goes back to how it was afterwards.

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const EASE = 'cubic-bezier(0.2, 0.7, 0.2, 1)';
const running = new WeakMap();

const bodyOf = (details) => details.querySelector(':scope > .more-body');

function toggle(details, body) {
  const closing = details.classList.contains('is-closing');
  const opening = !details.open || closing;
  const from = details.open ? body.getBoundingClientRect().height : 0;
  running.get(details)?.cancel();
  details.classList.remove('is-closing');
  details.open = true;
  const to = opening ? body.scrollHeight : 0;
  if (!opening) details.classList.add('is-closing');
  details.classList.add('is-animating');
  const anim = body.animate(
    [
      { height: `${from}px`, opacity: from === 0 ? 0 : 1 },
      { height: `${to}px`, opacity: opening ? 1 : 0 },
    ],
    { duration: opening ? 300 : 220, easing: EASE }
  );
  running.set(details, anim);
  anim.onfinish = () => {
    running.delete(details);
    details.classList.remove('is-animating', 'is-closing');
    if (!opening) details.open = false;
  };
}

document.addEventListener('click', (event) => {
  const summary = event.target.closest?.('summary');
  const details = summary?.parentElement;
  if (!details?.matches('details.more')) return;
  const body = bodyOf(details);
  if (!body || reducedMotion.matches || typeof body.animate !== 'function') return; // native toggle
  event.preventDefault();
  toggle(details, body);
});

const closedBeforePrint = new Set();

export function openAllForPrint() {
  document.querySelectorAll('details.more').forEach((details) => {
    running.get(details)?.cancel();
    running.delete(details);
    if (!details.open || details.classList.contains('is-closing')) closedBeforePrint.add(details);
    details.classList.remove('is-animating', 'is-closing');
    details.open = true;
  });
}

export function restoreAfterPrint() {
  closedBeforePrint.forEach((details) => (details.open = false));
  closedBeforePrint.clear();
}
