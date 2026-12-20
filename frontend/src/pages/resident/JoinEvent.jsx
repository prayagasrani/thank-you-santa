import WinterHeader from '../../components/WinterHeader';
import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { JOIN_BUDGETS, joinEvent, validFlat } from '../../api/joinEvent';
import { useAuth } from '../../auth/AuthProvider';
import { getIdToken } from '../../auth/cognito';
import { loadEvent } from '../../api/myEvents';
import Notice from '../../components/Notice';
import LiveWishes from './LiveWishes';
import { rupees } from '../../utils/format';

const apiUrl = import.meta.env.VITE_API_URL?.trim();
const liveJoin = import.meta.env.VITE_ENABLE_LIVE_JOIN === 'true' && Boolean(apiUrl);

export default function JoinEvent() {
  const { eventId } = useParams();
  return <EventRegistration key={eventId} eventId={eventId} />;
}

function EventRegistration({ eventId }) {
  const { account } = useAuth();
  const [flat, setFlat] = useState('');
  const [budget, setBudget] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [editing, setEditing] = useState(false);
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const [joined, setJoined] = useState(null);
  const [checking, setChecking] = useState(liveJoin && Boolean(account));
  const [readError, setReadError] = useState('');
  const submitting = useRef(false);
  const enabled = liveJoin && Boolean(account);

  useEffect(() => {
    if (!enabled) return;
    const request = new AbortController();
    loadEvent(eventId, request.signal).then(result => {
      if (request.signal.aborted || !result.membership) return;
      setJoined(result);
      setFlat(result.membership.flat);
      setBudget(String(result.membership.budget));
      setDisplayName(result.membership.displayName ?? '');
    }).catch(error => {
      if (!request.signal.aborted) setReadError(error.message);
    }).finally(() => {
      if (!request.signal.aborted) setChecking(false);
    });
    return () => request.abort();
  }, [enabled, eventId]);

  async function submit(event) {
    event.preventDefault();
    if (!enabled || checking || submitting.current) return;
    const problems = {};
    if (!validFlat(flat)) problems.flat = 'Enter a flat number such as A-101 or 101.';
    if (!JOIN_BUDGETS.includes(Number(budget))) problems.budget = 'Choose your maximum budget.';
    if ([...displayName.trim()].length > 100) problems.displayName = 'Use 100 characters or fewer.';
    setErrors(problems);
    if (Object.keys(problems).length) return;

    submitting.current = true;
    setBusy(true);
    try {
      const result = await joinEvent(apiUrl, getIdToken, eventId, { flat, budget, inviteCode, displayName });
      setJoined(result);
      setFlat(result.membership.flat);
      setBudget(String(result.membership.budget));
      setDisplayName(result.membership.displayName ?? '');
      setEditing(false);
      setReadError('');
      setInviteCode('');
    } catch (error) {
      const field = ['flat', 'budget', 'inviteCode', 'displayName'].includes(error.field) ? error.field : 'general';
      setErrors({ [field]: error.message });
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return <>
    {joined && <section className="card stack" hidden={editing} style={editing ? { display: 'none' } : undefined}>
      <h1>You joined {joined.event.name}</h1>
      <p>Flat {joined.membership.flat} · Budget up to {rupees(joined.membership.budget)}</p>
      <LiveWishes apiUrl={apiUrl} eventId={joined.event.eventId} initialGift={joined.gift} />
      <div className="row"><button type="button" className="button" onClick={() => { setErrors({}); setEditing(true); }}>Edit membership</button><Link className="button" to="/">Back to home</Link></div>
    </section>}

    {checking && <p role="status">Checking your event membership…</p>}
    {!checking && (!joined || editing) && <section className="stack">
      <WinterHeader>
        <h1>{editing ? 'Edit membership' : 'Join a gift event'}</h1>
        <p>Use the private code your organizer sent for your flat. Choose a maximum budget you’re comfortable with; it’s fixed for this event after you join.</p>
      </WinterHeader>
      {!enabled && <Notice type="info">Live joining is not enabled here yet. <Link to="/">Return to the home screen</Link>.</Notice>}
      <form className="card form" onSubmit={submit} noValidate>
        <Notice type="error">{errors.general || readError}</Notice>
        <div className="field">
          <label htmlFor="join-flat">Flat number</label>
          <input id="join-flat" required value={flat} onChange={e => setFlat(e.target.value)} placeholder="e.g. A-101" disabled={busy}
            aria-invalid={Boolean(errors.flat)} aria-describedby={errors.flat ? 'join-flat-error' : undefined} />
          {errors.flat && <span id="join-flat-error" role="alert">{errors.flat}</span>}
        </div>
        <div className="field">
          <label htmlFor="join-budget">Maximum budget</label>
          <select id="join-budget" required value={budget} onChange={e => setBudget(e.target.value)} disabled={busy || editing}
            aria-invalid={Boolean(errors.budget)} aria-describedby={errors.budget ? 'join-budget-error' : undefined}>
            <option value="">Choose a budget</option>
            {JOIN_BUDGETS.map(amount => <option key={amount} value={amount}>{rupees(amount)}</option>)}
          </select>
          {errors.budget && <span id="join-budget-error" role="alert">{errors.budget}</span>}
        </div>
        <div className="field">
          <label htmlFor="join-code">Private invite code</label>
          <input id="join-code" type="password" autoComplete="off" spellCheck={false} value={inviteCode} onChange={e => setInviteCode(e.target.value)} disabled={busy}
            aria-invalid={Boolean(errors.inviteCode)} aria-describedby="join-code-hint" />
          <span id="join-code-hint" className="hint">Required for first-time registration or moving flats. Leave blank for an unchanged retry.</span>
          {errors.inviteCode && <span role="alert">{errors.inviteCode}</span>}
        </div>
        <div className="field">
          <label htmlFor="join-name">Display name (optional)</label>
          <input id="join-name" value={displayName} onChange={e => setDisplayName(e.target.value)} disabled={busy} aria-invalid={Boolean(errors.displayName)} />
          {errors.displayName && <span role="alert">{errors.displayName}</span>}
        </div>
        <div className="row">
          <button className="button button-primary" disabled={!enabled || busy}>{busy ? 'Saving…' : editing ? 'Save membership' : 'Join event'}</button>
          {editing && <button type="button" className="button" disabled={busy} onClick={() => {
            setFlat(joined.membership.flat); setDisplayName(joined.membership.displayName ?? ''); setInviteCode(''); setEditing(false);
          }}>Cancel</button>}
        </div>
      </form>
    </section>}
  </>;
}
