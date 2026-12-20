export function organizerDashboardApi(baseUrl, getIdToken, fetcher = fetch) {
  async function request(eventId, route, runKey) {
    const token = await getIdToken();
    if (!token) throw new Error('Sign in again before managing this event.');

    const response = await fetcher(`${baseUrl.replace(/\/+$/, '')}/events/${encodeURIComponent(eventId)}/${route}`, {
      method: runKey ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${token}`, ...(runKey ? { 'Idempotency-Key': runKey } : {}) },
      cache: 'no-store',
    });
    if (response.status === 401) throw new Error('Sign in again before managing this event.');
    const data = await response.json().catch(() => null);
    if (!response.ok) {
      const error = new Error(data?.error?.message || 'Could not complete the AWS request. Please try again.');
      error.status = response.status;
      throw error;
    }
    return data;
  }

  return {
    async load(eventId) {
      const data = await request(eventId, 'staff');
      if (!Array.isArray(data?.staff) || !Array.isArray(data.shortfalls) ||
          !['total', 'open', 'claimed', 'assigned', 'received'].every(key => Number.isSafeInteger(data.summary?.[key]) && data.summary[key] >= 0)) {
        throw new Error('AWS did not return valid dashboard data.');
      }
      return data;
    },
    async fillGaps(eventId, runKey) {
      const data = await request(eventId, 'fill-gaps', runKey);
      if (!Number.isSafeInteger(data?.assigned) || !Number.isSafeInteger(data?.groupGifts) || !Array.isArray(data.shortfalls)) {
        throw new Error('AWS did not confirm the matching result. Retry the same run.');
      }
      return data;
    },
  };
}
