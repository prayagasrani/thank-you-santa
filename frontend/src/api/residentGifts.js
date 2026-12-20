export function residentApi(baseUrl, getIdToken, eventId, fetcher = fetch) {
  async function request(path, body) {
    const token = await getIdToken();
    if (!token) throw new Error('Sign in again, then reopen the event link.');
    const response = await fetcher(`${baseUrl.replace(/\/+$/, '')}/events/${encodeURIComponent(eventId)}/${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
      cache: 'no-store',
    });
    const data = await response.json().catch(() => null);
    if (response.status === 401) throw new Error('Sign in again, then reopen the event link.');
    if (!response.ok) {
      const error = new Error(data?.error?.message || 'The request could not be completed. Please try again.');
      error.code = data?.error?.code;
      error.field = data?.error?.details?.field;
      throw error;
    }
    return data;
  }

  return {
    async list() {
      const data = await request('wishes');
      if (!Array.isArray(data?.staff) || typeof data.closed !== 'boolean' || !Number.isFinite(data.budget)) {
        throw new Error('AWS did not return a valid wish list.');
      }
      return data;
    },
    async claim(staffId, wishId, expectedPrice) {
      const data = await request('claims', { staffId, wishId, expectedPrice });
      if (!data?.gift?.labelCode || !data.gift.wish) {
        throw new Error('AWS did not confirm the claim. Retry the same selection to check its status.');
      }
      return data.gift;
    },
  };
}
