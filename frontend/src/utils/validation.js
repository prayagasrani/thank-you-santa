// Shared by the Add Staff form and the mock backend, so the rules are written once.
export const AFFORDABLE_LIMIT = 500;
export const MAX_WISHES = 3;

export function validateStaff({ name, role, consent, wishes }) {
  if (!name?.trim()) return 'Enter the staff member’s name or how they’d like to be shown.';
  if (!role?.trim()) return 'Enter their role, e.g. Security (night shift).';
  if (!consent) return 'Confirm the staff member has agreed to take part.';

  const filled = wishes.filter((w) => w.item?.trim() || w.price);
  if (filled.length === 0) return 'Add at least one wish.';
  if (filled.length > MAX_WISHES) return `Add at most ${MAX_WISHES} wishes.`;

  for (const w of filled) {
    if (!w.item?.trim()) return 'Each wish needs a description.';
    const price = Number(w.price);
    if (!Number.isFinite(price) || price <= 0) return `Enter a price for “${w.item.trim()}”.`;
  }

  if (!filled.some((w) => Number(w.price) <= AFFORDABLE_LIMIT)) {
    return `At least one wish must cost ₹${AFFORDABLE_LIMIT} or less, so every staff member can be covered.`;
  }
  return null;
}
