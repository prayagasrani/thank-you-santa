import { useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { JOIN_BUDGETS, joinEvent } from '../../api/joinEvent';
import { useAuth } from '../../auth/AuthProvider';
import { getIdToken } from '../../auth/cognito';
import Notice from '../../components/Notice';
import { rupees } from '../../utils/format';

const apiUrl = import.meta.env.VITE_API_URL?.trim();
const liveJoin = import.meta.env.VITE_ENABLE_LIVE_JOIN === 'true' && Boolean(apiUrl);

export default function JoinEvent() {
  const { eventId } = useParams();
  const { account } = useAuth();
  const [flat, setFlat] = useState('');
  const [budget, setBudget] = useState('');
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const [joined, setJoined] = useState(null);
  const submitting = useRef(false);
  const enabled = liveJoin && Boolean(account);

  async function submit(event) {
    event.preventDefault();
    if (!enabled || submitting.current) return;
    const problems = {};
    if (!flat.trim()) problems.flat = 'Enter your flat number.';
    if (!JOIN_BUDGETS.includes(Number(budget))) problems.budget = 'Choose your maximum budget.';
    setErrors(problems);
    if (Object.keys(problems).length) return;

    submitting.current = true;
    setBusy(true);
    try {
      setJoined(await joinEvent(apiUrl, getIdToken, eventId, { flat, budget }));
    } catch (error) {
      const field = ['flat', 'budget'].includes(error.field) ? error.field : 'general';
      setErrors({ [field]: error.message });
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  if (joined) return (
    <section className="card stack">
      <h1>You joined {joined.event.name}</h1>
      <p>Flat {joined.membership.flat} · Budget up to {rupees(joined.membership.budget)}</p>
      <p>The live wish list isn’t connected yet. Keep this invite link for when it’s ready.</p>
      <div><Link className="button" to="/">Back to home</Link></div>
    </section>
  );

  return (
    <section className="stack">
      <header className="page-head">
        <h1>Join a gift event</h1>
        <p>Enter your flat number and the most you’d like to spend.</p>
      </header>
      {!enabled && <Notice type="info">Live joining is not enabled here yet. <Link to="/">Return to the home screen</Link>.</Notice>}
      <form className="card form" onSubmit={submit} noValidate>
        <Notice type="error">{errors.general}</Notice>
        <div className="field">
          <label htmlFor="join-flat">Flat number</label>
          <input id="join-flat" required value={flat} onChange={e => setFlat(e.target.value)} placeholder="e.g. A-101" disabled={busy}
            aria-invalid={Boolean(errors.flat)} aria-describedby={errors.flat ? 'join-flat-error' : undefined} />
          {errors.flat && <span id="join-flat-error" role="alert">{errors.flat}</span>}
        </div>
        <div className="field">
          <label htmlFor="join-budget">Maximum budget</label>
          <select id="join-budget" required value={budget} onChange={e => setBudget(e.target.value)} disabled={busy}
            aria-invalid={Boolean(errors.budget)} aria-describedby={errors.budget ? 'join-budget-error' : undefined}>
            <option value="">Choose a budget</option>
            {JOIN_BUDGETS.map(amount => <option key={amount} value={amount}>{rupees(amount)}</option>)}
          </select>
          {errors.budget && <span id="join-budget-error" role="alert">{errors.budget}</span>}
        </div>
        <div><button className="button button-primary" disabled={!enabled || busy}>{busy ? 'Joining…' : 'Join event'}</button></div>
      </form>
    </section>
  );
}
