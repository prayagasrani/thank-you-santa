import { useEffect, useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { api, isMock } from '../api';
import Notice from '../components/Notice';
import { rupees } from '../utils/format';
import { useAuth } from '../auth/AuthProvider';

const BUDGETS = [300, 500, 1000, 1500];

export default function SignIn() {
  const navigate = useNavigate();
  const { state } = useLocation();
  const destination = role => {
    if (role !== 'organizer') return '/resident';
    if (state?.returnRole === role && state.returnPath === '/organizer/dashboard') {
      const eventId = new URLSearchParams(state.returnSearch).get('eventId');
      if (eventId) return { pathname: '/organizer/dashboard', search: `?${new URLSearchParams({ eventId })}` };
    }
    return '/organizer';
  };
  const { account } = useAuth();
  const [role, setRole] = useState(state?.returnRole === 'organizer' ? 'organizer' : 'resident');
  const [form, setForm] = useState({ name: '', flat: '', budget: 500 });
  const [demoResidents, setDemoResidents] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (isMock && !account) api.getDemoResidents().then(setDemoResidents);
  }, [account]);

  const session = api.getSession();
  if (session) return <Navigate to={destination(session.role)} replace />;

  async function submit(details) {
    setBusy(true);
    setError(null);
    try {
      const s = await api.signIn(details);
      navigate(destination(s.role), { replace: true });
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }

  const update = (key) => (e) => setForm({ ...form, [key]: e.target.value });

  return (
    <div className="stack">
      <div className="page-head">
        <h1>Thank the people who keep our building running</h1>
        <p>Pick a winter gift that a guard, cleaner or driver actually asked for. Everyone gets exactly one.</p>
      </div>

      <div className="card">
        <p className="hint">{account ? `Signed in as ${account.name}. Choose a role for the local demo.` : 'Demo sign-in — Cognito is not configured.'}</p>
        <div className="tabs" role="tablist">
          <button role="tab" aria-selected={role === 'resident'} className={`tab ${role === 'resident' ? 'active' : ''}`} onClick={() => setRole('resident')}>
            I’m a resident
          </button>
          <button role="tab" aria-selected={role === 'organizer'} className={`tab ${role === 'organizer' ? 'active' : ''}`} onClick={() => setRole('organizer')}>
            I’m the organizer
          </button>
        </div>

        <Notice type="error" onClose={() => setError(null)}>{error}</Notice>

        {role === 'resident' ? (
          <form
            className="form"
            onSubmit={(e) => {
              e.preventDefault();
              submit({ role: 'resident', ...form, name: account?.name ?? form.name });
            }}
          >
            {!account && <div className="field">
              <label htmlFor="name">Your name</label>
              <input id="name" value={form.name} onChange={update('name')} autoComplete="given-name" required />
            </div>}
            <div className="field">
              <label htmlFor="flat">Flat number</label>
              <input id="flat" value={form.flat} onChange={update('flat')} placeholder="e.g. B-304" required />
            </div>
            <div className="field">
              <label htmlFor="budget">How much would you like to spend?</label>
              <select id="budget" value={form.budget} onChange={update('budget')}>
                {BUDGETS.map((b) => (
                  <option key={b} value={b}>
                    Up to {rupees(b)}{b === 1500 ? '+' : ''}
                  </option>
                ))}
              </select>
              <span className="hint">You’ll only see wishes within this budget.</span>
            </div>
            <button className="button button-primary button-block" disabled={busy}>
              {busy ? 'Signing in…' : 'Continue'}
            </button>
          </form>
        ) : (
          <div className="form">
            <p className="muted">Set up the event, add staff wishes and track gifts as they arrive at reception.</p>
            <button className="button button-primary button-block" disabled={busy} onClick={() => submit({ role: 'organizer' })}>
              {busy ? 'Signing in…' : 'Continue as organizer'}
            </button>
          </div>
        )}
      </div>

      {isMock && !account && role === 'resident' && demoResidents.length > 0 && (
        <div className="card">
          <h2>Demo: sign in as a sample resident</h2>
          <p className="muted">Tip: open a second tab as another resident to see what happens when two people pick the same person.</p>
          <div className="chips" style={{ marginTop: 10 }}>
            {demoResidents.map((r) => (
              <button key={r.id} className="chip" disabled={busy} onClick={() => submit({ role: 'resident', name: r.name, flat: r.flat })}>
                {r.name} · {r.flat} · {rupees(r.budget)}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
