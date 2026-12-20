import ChristmasVillage from '../components/ChristmasVillage';
import { useEffect, useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { api, isMock } from '../api';
import Notice from '../components/Notice';
import { rupees } from '../utils/format';
import { useAuth } from '../auth/AuthProvider';
import { JOIN_BUDGETS } from '../api/joinEvent';
import { myEventsEnabled } from '../api/myEvents';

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
  const [lit, setLit] = useState(true);
  const [role, setRole] = useState(state?.returnRole === 'organizer' ? 'organizer' : 'resident');
  const [form, setForm] = useState({ name: '', flat: '', budget: 500 });
  const [demoResidents, setDemoResidents] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (isMock && !account) api.getDemoResidents().then(setDemoResidents);
  }, [account]);

  const session = api.getSession();
  if (account && myEventsEnabled && state?.returnRole !== 'organizer') return <Navigate to="/events" replace />;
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
    <div className="welcome">
      <section className="postcard" data-lit={lit}>
        <svg className="ornaments" viewBox="0 0 480 92" aria-hidden="true">
          {[35, 65, 415, 445].map((x, i) => (
            <g key={x} transform={`translate(${x} ${[64, 32, 39, 71][i]})`}>
              <path d="M0 -80V-8" stroke="#dcb978" />
              {i === 1 || i === 2 ? (
                <path d="M0 -11Q1 -1 8 0Q1 1 0 11Q-1 1 -8 0Q-1 -1 0 -11" fill="#ffe0a0" />
              ) : (
                <>
                  <rect x="-4" y="-15" width="8" height="6" rx="1" fill="#e0b569" />
                  <circle r="12" fill="#bd3946" />
                  <path d="M-12 0L-8 3 -4 -2 0 3 4 -2 8 3 12 0" stroke="#ffdf97" strokeWidth="2" fill="none" />
                  <path d="M-8 -5l3 -2" stroke="#ffb9a6" strokeWidth="2" strokeLinecap="round" />
                </>
              )}
            </g>
          ))}
        </svg>
        <div className="kicker">Community gift exchange</div>
        <h1>A little Christmas <em>thank you.</em></h1>
        <p>Choose a gift from the wish list of someone who keeps your building running.</p>
        <button type="button" className="tree-switch" aria-pressed={lit} aria-label="Town lights"
          onClick={() => setLit(!lit)}>
          <span aria-hidden="true">✦</span> {lit ? 'Turn off the lights' : 'Light up the town'}
        </button>
        <ChristmasVillage />
      </section>

      <div className="card entry">
        <h2>Join the celebration</h2>
        <p className="muted">{account ? `Welcome, ${account.name}. Choose your role.` : 'Choose your role to get started.'}</p>
        <div className="tabs" role="group" aria-label="Sign in as">
          <button disabled={busy} aria-pressed={role === 'resident'} className={`tab ${role === 'resident' ? 'active' : ''}`} onClick={() => { setError(null); setRole('resident'); }}>
            I’m a resident
          </button>
          <button disabled={busy} aria-pressed={role === 'organizer'} className={`tab ${role === 'organizer' ? 'active' : ''}`} onClick={() => { setError(null); setRole('organizer'); }}>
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
              <input id="name" placeholder="e.g. Maya" value={form.name} onChange={update('name')} autoComplete="given-name" required />
            </div>}
            <div className="field">
              <label htmlFor="flat">Flat number</label>
              <input id="flat" value={form.flat} onChange={update('flat')} placeholder="e.g. B-304" required />
            </div>
            <div className="field">
              <label htmlFor="budget">How much would you like to spend?</label>
              <select id="budget" value={form.budget} onChange={update('budget')}>
                {JOIN_BUDGETS.map((b) => (
                  <option key={b} value={b}>
                    {'Up to ' + rupees(b)}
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
            <p className="muted">Set the gift deadline and handover date, then record staff wishes.</p>
            <button className="button button-primary button-block" disabled={busy} onClick={() => submit({ role: 'organizer' })}>
              {busy ? 'Signing in…' : 'Continue as organizer'}
            </button>
          </div>
        )}
      </div>

      {isMock && !account && role === 'resident' && demoResidents.length > 0 && (
        <div className="samples">
          <h2>Try a demo profile</h2>
          <p className="muted">Choose a profile to use its saved flat number and budget.</p>
          <div className="chips">
            {demoResidents.map((r) => (
              <button key={r.id} className="chip" disabled={busy} onClick={() => submit({ role: 'resident', name: r.name, flat: r.flat })}>
                <strong>{r.name}</strong><span>{r.flat} · {rupees(r.budget)}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
