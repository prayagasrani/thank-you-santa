export { BUDGETS } from '../../../backend/layers/wish-list/nodejs/cards.mjs';

export const rupees = (n) => `₹${Number(n).toLocaleString('en-IN')}`;

export function formatDate(isoDate) {
  if (!isoDate) return '—';
  return new Date(`${isoDate}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

export function timeLeft(timestamp) {
  const ms = timestamp - Date.now();
  if (ms <= 0) return 'expired';
  const hours = Math.floor(ms / 3_600_000);
  if (hours >= 1) return `${hours} h left`;
  return `${Math.max(1, Math.floor(ms / 60_000))} min left`;
}
