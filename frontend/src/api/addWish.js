export async function addWish(baseUrl, getIdToken, eventId, staffId, wish, fetcher = fetch) {
  const token = await getIdToken();
  const signInMessage = 'Sign in again before adding a wish.';
  if (!token) throw new Error(signInMessage);
  const response = await fetcher(`${baseUrl.replace(/\/+$/, '')}/events/${encodeURIComponent(eventId)}/staff/${encodeURIComponent(staffId)}/wishes`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(wish),
  });
  if (response.status === 401) throw new Error(signInMessage);
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error?.message || 'Could not save the wish. Check the event and staff ID.');
  if (response.status !== 201 || data?.staff?.staffId !== staffId || !Array.isArray(data.staff.wishes)) {
    throw new Error('AWS did not confirm the wish. Check the saved staff record before retrying.');
  }
  return data.staff;
}
