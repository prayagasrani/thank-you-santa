export const LIMITS = { displayName: 80, role: 50, title: 100, note: 250 };
export const MAX_WISH_PRICE = 5_000;
const MAX_WISHES = 3;
const AFFORDABLE_LIMIT = 500;

function invalid(field, message, code = 'VALIDATION_ERROR') {
  return { error: { code, message, details: { field } } };
}

function checkLength(value, field, label, limit) {
  if ([...value.trim()].length > limit) {
    return invalid(field, `${label} must be ${limit} characters or fewer.`);
  }
}

export function validateStaffDetails({ displayName, role, consent }) {
  if (typeof displayName !== 'string' || !displayName.trim()) {
    return invalid('displayName', 'Enter a first name or role.');
  }
  if (typeof role !== 'string' || !role.trim()) return invalid('role', 'Enter the staff member’s role.');
  const problem = checkLength(displayName, 'displayName', 'Display name', LIMITS.displayName)
    || checkLength(role, 'role', 'Role', LIMITS.role);
  if (problem) return problem;
  if (consent !== true) {
    return invalid('consent', 'Confirm that the staff member agreed to participate.', 'CONSENT_REQUIRED');
  }
}

// Validate the complete list, including any wish about to be appended.
function validateWishes(wishes) {
  if (!Array.isArray(wishes)) return invalid('wishes', 'Send wishes as a list.');
  if (wishes.length === 0) return invalid('wishes', 'Add at least one wish.');
  if (wishes.length > MAX_WISHES) {
    return invalid('wishes', 'Add at most three wishes.', 'TOO_MANY_WISHES');
  }

  for (const [index, wish] of wishes.entries()) {
    const field = 'wishes[' + index + ']';
    if (typeof wish?.title !== 'string' || !wish.title.trim()) {
      return invalid(field + '.title', 'Enter a wish title.');
    }
    const titleError = checkLength(wish.title, field + '.title', 'Wish title', LIMITS.title);
    if (titleError) return titleError;
    if (!Number.isSafeInteger(wish.price) || wish.price <= 0) {
      return invalid(field + '.price', 'Enter a positive price in whole rupees.');
    }
    if (wish.price > MAX_WISH_PRICE) {
      return invalid(field + '.price', `Each wish must cost ₹${MAX_WISH_PRICE.toLocaleString('en-IN')} or less.`);
    }
    if (wish.note != null) {
      if (typeof wish.note !== 'string') return invalid(field + '.note', 'Enter a note as text.');
      const noteError = checkLength(wish.note, field + '.note', 'Wish note', LIMITS.note);
      if (noteError) return noteError;
    }
  }

  const hasAffordableWish = wishes.some(wish => wish.price <= AFFORDABLE_LIMIT);
  if (wishes.length === MAX_WISHES && !hasAffordableWish) {
    return invalid('wishes', 'At least one of the three wishes must cost ₹500 or less.', 'NEEDS_AFFORDABLE_WISH');
  }
  return { hasAffordableWish };
}

export { validateWishes, AFFORDABLE_LIMIT, MAX_WISHES };
