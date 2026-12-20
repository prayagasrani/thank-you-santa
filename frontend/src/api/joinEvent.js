// Fixed budget choices proposed in List Wishes (#54). Confirm against the
// deployed Join Event contract before enabling this route.
export const JOIN_BUDGETS = [300, 500, 1000, 1500, 2000, 2500, 3000, 3500, 4000, 4500, 5000];

export async function joinEvent(baseUrl, getIdToken, eventId, { flat, budget }) {
  const signInMessage = 'Sign in again, then reopen this invite link.';
  const token = await getIdToken();
  if (!token) throw new Error(signInMessage);

  const response = await fetch(`${baseUrl.replace(/\/+$/, '')}/events/${encodeURIComponent(eventId)}/join`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ flat: flat.replace(/\s/g, '').toUpperCase(), budget: Number(budget) }),
  });
  if (response.status === 401) throw new Error(signInMessage);

  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const error = new Error(data?.error?.message ?? 'Could not join this event. Check the invite link or try again.');
    error.field = data?.error?.details?.field;
    throw error;
  }
  if (data?.event?.eventId !== eventId || !data?.membership) {
    throw new Error('The server did not confirm your membership. Please try again.');
  }
  return data;
}
