export async function addLiveStaff(baseUrl, getIdToken, eventId, input) {
  const sessionError = 'Your sign-in has expired. Sign out and sign back in, then try again.';
  const token = await getIdToken();
  if (!token) throw new Error(sessionError);

  const response = await fetch(`${baseUrl.replace(/\/+$/, '')}/events/${encodeURIComponent(eventId)}/staff`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      displayName: input.name.trim(), role: input.role.trim(), consent: input.consent,
      submissionId: input.submissionId, wishes: input.wishes,
    }),
  });
  if (response.status === 401) throw new Error(sessionError);

  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const { code, details, message } = data?.error ?? {};
    const duplicate = code === 'CONFLICT' && details?.field === 'submissionId';
    const error = new Error(duplicate
      ? 'This submission was already saved to AWS. Don’t submit it again.'
      : message || 'Could not confirm the staff registration. Please try again.');
    error.field = details?.field;
    throw error;
  }
  if (response.status !== 201 || !data?.staff?.staffId) {
    throw new Error('AWS did not confirm the staff registration. Retry this same submission to avoid duplicates.');
  }
  return data.staff;
}
