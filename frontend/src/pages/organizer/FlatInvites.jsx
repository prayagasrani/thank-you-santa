import WinterHeader from '../../components/WinterHeader';
import { useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { issueFlatInvite, validFlat } from '../../api/joinEvent';
import { useAuth } from '../../auth/AuthProvider';
import { getIdToken } from '../../auth/cognito';
import Notice from '../../components/Notice';

const apiUrl = import.meta.env.VITE_API_URL?.trim();
const liveInvites = import.meta.env.VITE_ENABLE_LIVE_JOIN === 'true' && Boolean(apiUrl);

export default function FlatInvites() {
  const [query] = useSearchParams();
  const { account } = useAuth();
  const [eventId, setEventId] = useState(() => query.get('eventId') ?? '');
  const [flat, setFlat] = useState('');
  const [review, setReview] = useState(null);
  const [issued, setIssued] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const enabled = liveInvites && Boolean(account);

  async function submit(e, replacement) {
    e.preventDefault();
    if (!enabled || submitting.current) return;
    const target = eventId.trim();
    setIssued(null);
    setReview(null);
    if (!target || !validFlat(flat)) {
      setError('Enter an event ID and a flat number such as A-101 or 101.');
      return;
    }
    submitting.current = true;
    setBusy(true);
    setError(null);
    try {
      const result = await issueFlatInvite(apiUrl, getIdToken, target, flat, replacement?.registrationId);
      setIssued({ ...result, eventId: target });
    } catch (err) {
      if (!replacement && err.code === 'FLAT_ALREADY_REGISTERED' && err.details?.registrationId) {
        setReview(err.details);
      } else setError(err.message);
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return (
    <section className="stack">
      <WinterHeader>
        <h1>Issue a flat invite</h1>
        <p>Issue a one-time code for a resident you’ve verified. Issuing a new code for the same flat invalidates any previous unused code.</p>
      </WinterHeader>
      {!enabled && <Notice>Live invites aren’t enabled here yet.</Notice>}
      <form className="card form" onSubmit={submit}>
        <Notice type="error">{error}</Notice>
        <label className="field">AWS event ID<input required value={eventId} disabled={busy} onChange={e => { setEventId(e.target.value); setIssued(null); setReview(null); }} /></label>
        <label className="field">Flat number<input required value={flat} disabled={busy} placeholder="e.g. A-101" onChange={e => { setFlat(e.target.value); setIssued(null); setReview(null); }} /></label>
        <div className="row">
          <button className="button button-primary" disabled={!enabled || busy}>{busy ? 'Issuing…' : 'Issue invite code'}</button>
          <Link className="button" to="/organizer">Back to organizer setup</Link>
        </div>
      </form>
      {review && (
        <section className="card stack">
          <h2>Review existing registration</h2>
          <p>{review.displayName} is registered for {review.flat}. Verify the dispute before proceeding. Replacing this registration permanently removes it and issues a new private code.</p>
          <div className="row">
            <button type="button" className="button button-danger" disabled={busy || !enabled} onClick={e => submit(e, review)}>Replace registration and issue code</button>
            <button type="button" className="button" onClick={() => setReview(null)}>Cancel</button>
          </div>
        </section>
      )}
      {issued && (
        <section className="card stack" aria-labelledby="issued-invite-title">
          <h2 id="issued-invite-title">Invite for flat {issued.flat}</h2>
          <label className="field">Event link<input readOnly value={new URL(`/join/${encodeURIComponent(issued.eventId)}`, window.location.origin).href} onFocus={e => e.target.select()} /></label>
          <label className="field">Private one-time code<input readOnly autoComplete="off" spellCheck={false} value={issued.inviteCode} onFocus={e => e.target.select()} /></label>
          <p>Send the code privately to this resident, separately from the event link. Copy it before leaving this page; it won’t be shown again.</p>
          <div><button type="button" className="button" onClick={() => setIssued(null)}>Hide invite details</button></div>
        </section>
      )}
    </section>
  );
}
