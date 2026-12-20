import Sleigh from '../../components/Sleigh';
import WinterHeader from '../../components/WinterHeader';
import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { organizerDashboardApi } from '../../api/organizerDashboard';
import { getIdToken } from '../../auth/cognito';
import { useAuth } from '../../auth/AuthProvider';
import { pendingMatchStore } from '../../utils/pendingMatch';
import Notice from '../../components/Notice';
import { rupees } from '../../utils/format';
import { liveEventEnabled } from './CreateEvent';
import './LiveDashboard.css';

const apiUrl = import.meta.env.VITE_API_URL?.trim();
export const liveDashboardEnabled = liveEventEnabled && import.meta.env.VITE_ENABLE_LIVE_DASHBOARD === 'true';
const api = organizerDashboardApi(apiUrl, getIdToken);
const counts = { open: 'Needs a gift', claimed: 'Claimed', assigned: 'Assigned', received: 'Received' };

export default function LiveDashboard() {
  const [query, setQuery] = useSearchParams();
  const { account } = useAuth();
  const eventId = query.get('eventId')?.trim() ?? '';
  const [running, setRunning] = useState(false);

  return (
    <section className="stack live-dashboard">
      <Sleigh />
      <WinterHeader>
        <h1>Organizer dashboard</h1>
        <p>Track gift deliveries and find staff still waiting for a gift.</p>
        <Link to="/organizer">Back to organizer setup</Link>
      </WinterHeader>
      {!liveDashboardEnabled && <Notice>Live dashboard and matching aren’t enabled here yet.</Notice>}
      <form key={eventId} className="card form event-lookup" onSubmit={e => {
        e.preventDefault();
        const id = new FormData(e.currentTarget).get('eventId').trim();
        if (id && !running) setQuery({ eventId: id });
      }}>
        <div className="field">
          <label htmlFor="dashboard-event">Event ID</label>
          <input id="dashboard-event" name="eventId" required defaultValue={eventId} disabled={running} />
        </div>
        <div><button className="button button-primary" disabled={!liveDashboardEnabled || running}>Open dashboard</button></div>
      </form>
      {liveDashboardEnabled && eventId && account?.id && (
        <EventDashboard key={JSON.stringify([account.id, eventId])} eventId={eventId} accountId={account.id} onRunning={setRunning} />
      )}
      {liveDashboardEnabled && eventId && !account?.id && <Notice type="error">Sign in again to load this event.</Notice>}
    </section>
  );
}

function matchStore(accountId, eventId) {
  return pendingMatchStore(window.localStorage, apiUrl, accountId, eventId);
}

function EventDashboard({ eventId, accountId, onRunning }) {
  const [data, setData] = useState(null);
  const [readError, setReadError] = useState('');
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [matchingError, setMatchingError] = useState('');
  const [result, setResult] = useState(null);
  const [matchingShortfalls, setMatchingShortfalls] = useState(null);
  const [confirming, setConfirming] = useState(false);
  const [pendingRun, setPendingRun] = useState(() => {
    try {
      return matchStore(accountId, eventId).read();
    } catch {
      return null;
    }
  });
  const submitting = useRef(false);

  useEffect(() => {
    let active = true;
    api.load(eventId).then(value => {
      if (active) {
        setData(value);
        setMatchingShortfalls(null);
      }
    }).catch(error => {
      if (active) setReadError(error.message);
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [eventId, revision]);

  function refresh() {
    setReadError('');
    setLoading(true);
    setRevision(value => value + 1);
  }

  async function match(retryKey) {
    if (submitting.current || loading || (!retryKey && (!data || !confirming || readError))) return;
    submitting.current = true;
    setBusy(true);
    onRunning(true);
    setMatchingError('');
    setConfirming(false);
    setResult(null);
    try {
      let store;
      let key;
      try {
        store = matchStore(accountId, eventId);
        key = retryKey ? store.retry(retryKey) : store.begin(() => crypto.randomUUID());
      } catch {
        throw new Error('Enable browser storage before running matching so a retry can resume the same run.');
      }
      setPendingRun(key);
      let outcome;
      try {
        outcome = await api.fillGaps(eventId, key);
      } catch (error) {
        if ([400, 403, 404].includes(error.status)) {
          try {
            store.complete(key);
            setPendingRun(store.read());
          } catch {
            throw new Error(`${error.message} The saved retry key could not be cleared. Check browser storage before trying again.`);
          }
        }
        throw error;
      }
      setResult(outcome);
      setMatchingShortfalls(outcome.shortfalls);
      refresh();
      try {
        store.complete(key);
        setPendingRun(null);
      } catch {
        setMatchingError('AWS confirmed the run, but the saved retry key could not be cleared.');
      }
    } catch (error) {
      setMatchingError(error.message);
    } finally {
      submitting.current = false;
      setBusy(false);
      onRunning(false);
    }
  }

  // A matching result is newer than the last dashboard read until a refresh succeeds.
  const shortfalls = matchingShortfalls ?? data?.shortfalls ?? [];

  return (
    <div className="stack">
      <div className="row event-tools">
        <button type="button" className="button event-refresh" disabled={loading || busy} onClick={refresh}>Refresh dashboard</button>
        {data && <Link className="button" to={`/organizer/received?${new URLSearchParams({ eventId })}`}>Mark gift received</Link>}
      </div>
      {loading && <p role="status">Loading event progress…</p>}
      {readError && <Notice type="error">{readError}</Notice>}
      {!data && (pendingRun || result || matchingError) && (
        <section className="card stack" aria-label="Matching status">
          {matchingError && <Notice type="error">{matchingError}</Notice>}
          {result && <Notice type="success">Assigned {result.assigned} gift(s), including {result.groupGifts} group gift(s).</Notice>}
          {shortfalls.length > 0 && <ul>{shortfalls.map(row => (
            <li key={row.staffId}>{row.displayName} needs {rupees(row.needed)} more for {row.wishTitle}.</li>
          ))}</ul>}
          {pendingRun && <div><button type="button" className="button button-primary" disabled={busy || loading} onClick={() => match(pendingRun)}>
            {busy ? 'Matching…' : 'Retry same run'}
          </button></div>}
        </section>
      )}
      {data && (
        <>
          <section className="card stack gift-progress" aria-label="Gift progress">
            <label className="dashboard-progress-label" htmlFor="live-receipt-progress">
              <span>Gifts ready at reception</span><strong>{data.summary.received} of {data.summary.total}</strong>
            </label>
            <progress className="live-receipt-progress" id="live-receipt-progress" value={data.summary.received} max={data.summary.total || 1}
              aria-valuetext={`${data.summary.received} of ${data.summary.total} gifts received`} />
            <dl className="dashboard-counts">
              {Object.entries(counts).map(([key, label]) => (
                <div className={`stat badge-${key}`} key={key}><dt>{label}</dt><dd>{data.summary[key]}</dd></div>
              ))}
            </dl>
          </section>
          <section className="card stack matching-panel" aria-labelledby="matching-heading">
            <h2 id="matching-heading">Fill the gaps</h2>
            <p>Match staff who still need gifts with residents who haven’t picked yet. Larger wishes may become group gifts.</p>
            {matchingError && <Notice type="error">{matchingError}{pendingRun ? ' Retry here to reuse the same run key.' : ''}</Notice>}
            {pendingRun && !busy && !matchingError && <Notice>A previous run is awaiting confirmation. Retry to retrieve its result.</Notice>}
            {result && <Notice type="success">Assigned {result.assigned} gift(s), including {result.groupGifts} group gift(s).</Notice>}
            {shortfalls.length > 0 && <ul>{shortfalls.map(row => (
              <li key={row.staffId}>{row.displayName} needs {rupees(row.needed)} more for {row.wishTitle}.</li>
            ))}</ul>}
            {confirming ? (
              <>
                <Notice type="warn">This closes resident self-picking and release for this event. Continue only when residents are done choosing.</Notice>
                <div className="row">
                  <button type="button" className="button button-primary" disabled={loading || Boolean(readError)} onClick={() => match()}>Close picking and run matching</button>
                  <button type="button" className="button" onClick={() => setConfirming(false)}>Cancel</button>
                </div>
              </>
            ) : (
              <div><button type="button" className="button button-primary" disabled={busy || loading || (!pendingRun && Boolean(readError))}
                onClick={() => pendingRun ? match(pendingRun) : setConfirming(true)}>
                {busy ? 'Matching…' : pendingRun ? 'Retry same run' : 'Fill the gaps'}
              </button></div>
            )}
          </section>
          <section className="stack" aria-labelledby="live-staff-heading">
            <h2 id="live-staff-heading">Staff gift status</h2>
            {!data.staff.length && <p>No staff have been added to this event.</p>}
            {data.staff.length > 0 && <div className="staff-grid">
              {data.staff.map(member => (
                <article className="card staff-row" key={member.staffId}>
                  <div className="staff-row-head">
                    <span className="staff-initial" aria-hidden="true">{member.displayName?.[0]}</span>
                    <div><h3>{member.displayName}</h3><p className="muted">{member.role}</p></div>
                    <span className={`badge badge-${member.status.toLowerCase()}`}>{counts[member.status.toLowerCase()] ?? member.status}</span>
                  </div>
                  {member.labelCode && <p className="staff-label">Drop-off code: <strong>{member.labelCode}</strong></p>}
                  {member.status === 'OPEN' && member.wishes?.length < 3 && (
                    <div><Link className="button button-small" to={`/organizer/wishes/new?${new URLSearchParams({ eventId, staffId: member.staffId })}`}>Add another wish</Link></div>
                  )}
                </article>
              ))}
            </div>}
          </section>
        </>
      )}
    </div>
  );
}
