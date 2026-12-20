// Fixed maximums shared by List Wishes and the Join Event contract.
export const JOIN_BUDGETS = [300, 500, 1000, 1500, 2000, 2500, 3000, 3500, 4000, 4500, 5000];

export function normalizeFlat(flat) {
  return flat.replace(/\s/g, '').toUpperCase();
}

export function validFlat(flat) {
  const compact = flat.replace(/\s/g, '');
  return compact.length <= 16 && /[1-9]/.test(compact) && /^[A-Za-z0-9]+(?:[-/][A-Za-z0-9]+)*$/.test(compact);
}

async function post(baseUrl, getIdToken, eventId, route, body) {
  const signInMessage = 'Sign in again, then reopen this page.';
  const token = await getIdToken();
  if (!token) throw new Error(signInMessage);

  const response = await fetch(`${baseUrl.replace(/\/+$/, '')}/events/${encodeURIComponent(eventId)}/${route}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    cache: 'no-store',
  });
  if (response.status === 401) throw new Error(signInMessage);
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const error = new Error(data?.error?.message ?? 'Could not complete the request. Please try again.');
    error.code = data?.error?.code;
    error.field = data?.error?.details?.field;
    error.details = data?.error?.details;
    throw error;
  }
  return { status: response.status, data };
}

export async function joinEvent(baseUrl, getIdToken, eventId, { flat, budget, inviteCode = '', displayName = '' }) {
  const { status, data } = await post(baseUrl, getIdToken, eventId, 'join', {
    flat: normalizeFlat(flat), budget: Number(budget),
    ...(inviteCode.trim() ? { inviteCode: inviteCode.trim() } : {}),
    ...(displayName.trim() ? { displayName: displayName.trim() } : {}),
  });
  if (status !== 200 || data?.event?.eventId !== eventId || !data?.membership) {
    throw new Error('The server did not confirm your membership. Please try again.');
  }
  return data;
}

export async function issueFlatInvite(baseUrl, getIdToken, eventId, flat, replaceRegistration) {
  const { status, data } = await post(baseUrl, getIdToken, eventId, 'flat-invites', {
    flat: normalizeFlat(flat), ...(replaceRegistration ? { replaceRegistration } : {}),
  });
  if (status !== 201 || typeof data?.flat !== 'string' || typeof data?.inviteCode !== 'string' || !data.inviteCode.trim()) {
    throw new Error('The server did not return an invite code. Please try again.');
  }
  return data;
}
