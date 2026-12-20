export function selectionChange(choice, list) {
  if (!choice) return null;
  if (list.closed) return 'Gift selection has closed. Your selection was cleared.';
  const staff = list.staff.find(person => person.staffId === choice.staffId);
  const wish = staff?.wishes.find(item => item.wishId === choice.wishId);
  if (!wish) return `${choice.title} for ${choice.name} is no longer available. Choose another wish.`;
  if (wish.price !== choice.price || wish.title !== choice.title || (wish.note ?? '') !== (choice.note ?? '')) {
    return 'Your selected wish changed. Review the current details and confirm again.';
  }
  return null;
}

export function claimBlockMessage(code) {
  if (code === 'ALREADY_HAVE_GIFT') {
    return 'You already have a gift in this event. Use the drop-off label from your claim confirmation. If you no longer have it, ask your organizer to check.';
  }
  if (code === 'FLAT_ALREADY_CLAIMED') {
    return 'Your flat already has a gift claim. Check with the person who claimed it or ask your organizer for help.';
  }
  return '';
}

export function captureWishScroll(container) {
  if (!container) return null;
  const visible = [...container.querySelectorAll('[data-wish-staff]')]
    .map(node => ({ node, rect: node.getBoundingClientRect() }))
    .filter(({ rect }) => rect.bottom > 0 && rect.top < window.innerHeight);
  const y = window.scrollY;
  if (!visible.length) return null;
  return () => {
    const anchor = visible.find(({ node }) => node.isConnected);
    const target = anchor ? window.scrollY + anchor.node.getBoundingClientRect().top - anchor.rect.top : y;
    if (Math.abs(target - window.scrollY) > 1) window.scrollTo({ top: target, behavior: 'instant' });
  };
}
