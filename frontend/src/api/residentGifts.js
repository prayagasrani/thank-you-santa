export function residentApi(baseUrl, getIdToken, eventId, fetcher = fetch) {
  async function request(path, body, method = body ? 'POST' : 'GET', signal) {
    const token = await getIdToken();
    if (!token) throw new Error('Sign in again, then reopen the event link.');
    const response = await fetcher(`${baseUrl.replace(/\/+$/, '')}/events/${encodeURIComponent(eventId)}/${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
      cache: 'no-store',
      signal,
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
    async me(signal) {
      const data = await request('me', undefined, 'GET', signal);
      if (data?.event?.eventId !== eventId || !Object.hasOwn(data, 'membership') || !Object.hasOwn(data, 'gift')) {
        throw new Error('AWS did not return valid event details.');
      }
      return data;
    },
    async release(labelCode) {
      const data = await request('claims/mine', { labelCode }, 'DELETE');
      if (data?.released !== true) throw new Error('AWS did not confirm the release. Retry with the same label.');
    },
    async list(signal) {
      const data = await request('wishes', undefined, 'GET', signal);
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
