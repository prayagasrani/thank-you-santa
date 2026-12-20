export const BUDGETS = [300, 500, 1000, 1500, 2000, 2500, 3000, 3500, 4000, 4500, 5000];

export function affordable(price, budget) {
  return Number.isSafeInteger(price) && price > 0 && price <= budget;
}

export function pickingClosed(event, now = Date.now()) {
  if (event.phase && event.phase !== 'PICKING') return true;
  if (!event.giftDeadline) return false;
  const end = Date.parse(event.giftDeadline + 'T00:00:00+05:30') + 86400000;
  return !(now < end);
}

export function staffCards(staff, budget) {
  const cards = [];
  for (const person of staff) {
    if (person.status !== 'OPEN') continue;
    const wishes = person.wishes
      .filter(wish => affordable(wish.price, budget))
      .map(({ wishId, title, price, note = null }) => ({ wishId, title, price, note }))
      .sort((a, b) => b.price - a.price || a.wishId.localeCompare(b.wishId));
    if (!wishes.length) continue;

    const minimum = wishes[wishes.length - 1].price;
    const { staffId, displayName, role, createdAt } = person;
    cards.push({ minimum, createdAt, staff: { staffId, displayName, role, wishes } });
  }
  // Every flat that can afford a higher minimum can afford a lower one.
  // Highest minimum first also breaks ties in eligible flat counts.
  cards.sort((a, b) => b.minimum - a.minimum
    || Date.parse(a.createdAt) - Date.parse(b.createdAt)
    || a.staff.staffId.localeCompare(b.staff.staffId));
  return cards.map(card => card.staff);
}
