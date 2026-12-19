const istDate = new Intl.DateTimeFormat('en', {
  timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
});

export function todayInIndia(now = new Date()) {
  const parts = Object.fromEntries(istDate.formatToParts(now).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function validateEvent({ name, giftDeadline, handoverDate }, today = todayInIndia()) {
  const errors = {};
  if (!name.trim()) errors.name = 'Enter an event name.';
  else if ([...name.trim()].length > 80) errors.name = 'Use 80 characters or fewer.';
  if (!validDate(giftDeadline)) errors.giftDeadline = 'Enter a valid gift deadline.';
  else if (giftDeadline < today) errors.giftDeadline = 'The gift deadline cannot be in the past (IST).';
  if (!validDate(handoverDate)) errors.handoverDate = 'Enter a valid handover date.';
  else if (handoverDate < today) errors.handoverDate = 'The handover date cannot be in the past (IST).';
  else if (!errors.giftDeadline && handoverDate < giftDeadline) errors.handoverDate = 'Handover must be on or after the gift deadline.';
  return errors;
}

function signInError() {
  return new Error('Your sign-in has expired. Sign out and sign back in, then try again.');
}

export async function createEvent(baseUrl, getIdToken, { name, giftDeadline, handoverDate }) {
  const token = await getIdToken();
  if (!token) throw signInError();

  const response = await fetch(`${baseUrl.replace(/\/+$/, '')}/events`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: name.trim(), giftDeadline, handoverDate }),
  });
  if (response.status === 401) throw signInError();

  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const error = new Error(data?.error?.message || 'Could not create the event. Please try again.');
    error.field = data?.error?.details?.field;
    throw error;
  }
  if (response.status !== 201 || typeof data?.event?.eventId !== 'string' || !data.event.eventId.trim()) {
    throw new Error('AWS did not return an event ID. Check with the organizer before retrying.');
  }
  return data.event;
}
