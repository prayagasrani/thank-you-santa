import { cognitoEnabled, getIdToken } from '../auth/cognito';
import { residentApi } from './residentGifts';

const base = import.meta.env.VITE_API_URL?.trim().replace(/\/+$/, '');
export const myEventsEnabled = cognitoEnabled && Boolean(base) && import.meta.env.VITE_ENABLE_MY_EVENTS === 'true';

async function read(path, signal) {
  const token = await getIdToken();
  if (!token) throw new Error('Sign in again to view your events.');
  const response = await fetch(`${base}${path}`, { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store', signal });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error?.message || (response.status === 401 ? 'Sign in again to view your events.' : 'Could not load event data. Try again.'));
  return data;
}

export async function listEvents(signal) {
  const data = await read('/events', signal);
  if (!Array.isArray(data?.organizing) || !Array.isArray(data?.joined)) throw new Error('AWS did not return an event list.');
  return data;
}

export function loadEvent(eventId, signal) {
  return residentApi(base, getIdToken, eventId).me(signal);
}
