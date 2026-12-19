import { validateStaffDetails, validateWishes } from '../../../backend/shared/nodejs/wishValidation.mjs';
export { AFFORDABLE_LIMIT, MAX_WISH_PRICE, MAX_WISHES, LIMITS } from '../../../backend/shared/nodejs/wishValidation.mjs';

// Ignore untouched form rows, but submit incomplete rows for validation.
export function formWishes(rows) {
  return rows
    .filter(row => row.item.trim() || row.price !== '' || row.note?.trim())
    .map(row => ({ title: row.item.trim(), price: Number(row.price), note: row.note?.trim() || null }));
}

export function validateStaff({ name, role, consent, wishes = [] }) {
  const problem = validateStaffDetails({ displayName: name, role, consent });
  return problem?.error.message ?? validateWishes(wishes).error?.message ?? null;
}
