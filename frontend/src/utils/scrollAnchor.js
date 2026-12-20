// React keeps keyed cards mounted across refreshes. Track their viewport
// positions so a disappearing card can fall back to the next visible one.
export function captureScrollAnchor(list, viewport = window) {
  if (!list || viewport.scrollY <= 0) return null;
  const visible = [];
  for (const card of list.children) {
    const { top, bottom } = card.getBoundingClientRect();
    if (top >= viewport.innerHeight) break;
    if (bottom > 0) visible.push({ card, top });
  }
  return () => {
    const anchor = visible.find(({ card }) => card.isConnected);
    if (!anchor) return;
    const delta = anchor.card.getBoundingClientRect().top - anchor.top;
    if (delta) viewport.scrollBy({ top: delta, behavior: 'instant' });
  };
}
