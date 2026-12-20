export function normalizeLabel(label) {
  return label.replace(/\s/g, '').toUpperCase();
}

export function validLabel(label) {
  return /^THANKS-[1-9][0-9]*$/.test(label) && Number.isSafeInteger(Number(label.slice(7)));
}

export async function markReceived(baseUrl, getIdToken, eventId, label, fetcher = fetch) {
  const signInMessage = 'Sign in again before recording a delivery.';
  const token = await getIdToken();
  if (!token) throw new Error(signInMessage);
  const labelCode = normalizeLabel(label);
  const response = await fetcher(`${baseUrl.replace(/\/+$/, '')}/events/${encodeURIComponent(eventId)}/received`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ labelCode }),
  });
  if (response.status === 401) throw new Error(signInMessage);
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const { code, message } = data?.error ?? {};
    const error = new Error(code === 'CONFLICT'
      ? 'The gift changed. Check the event and the label on the package before retrying.'
      : message || 'Could not confirm the receipt. Check the event and label, then try again.');
    error.code = code;
    throw error;
  }
  if (response.status !== 200 || data?.staff?.status !== 'RECEIVED' || data.staff.labelCode !== labelCode) {
    throw new Error('AWS did not confirm the receipt. Check the label before retrying.');
  }
  return data.staff;
}
