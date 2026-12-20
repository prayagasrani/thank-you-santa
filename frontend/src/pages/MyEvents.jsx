import WinterHeader from '../components/WinterHeader';
import { useEffect, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { listEvents, loadEvent, myEventsEnabled } from '../api/myEvents';
import { useAuth } from '../auth/AuthProvider';
import Notice from '../components/Notice';
import { formatDate, rupees } from '../utils/format';
import LiveWishes from './resident/LiveWishes';

export default function MyEvents() {
  const { account } = useAuth();
  const [query, setQuery] = useSearchParams();
  const { state } = useLocation();
  const created = state?.createdEvent;
  const enabled = myEventsEnabled && Boolean(account);
  const [events, setEvents] = useState(null);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const eventId = query.get('eventId');
  const view = query.get('view') === 'organizer' ? 'organizer' : 'resident';

  useEffect(() => {
    if (!enabled) return;
    const request = new AbortController();
    listEvents(request.signal).then(value => {
      if (!request.signal.aborted) setEvents(value);
    }).catch(err => {
      if (!request.signal.aborted) setError(err.message);
    });
    return () => request.abort();
  }, [enabled, revision]);

  if (!enabled) return <Navigate to="/" replace />;

  function refresh() {
    setError('');
    setRevision(value => value + 1);
  }

  return (
    <section className="stack my-events">
      <WinterHeader>
        <h1>My Events</h1>
        <p>Choose an event to manage it or see your gift.</p>
      </WinterHeader>
      <div className="row event-tools">
        <OrganizerAction to="/organizer/event" primary><span aria-hidden="true">＋</span> Create event</OrganizerAction>
        <button type="button" className="button event-refresh" onClick={refresh}><span aria-hidden="true">↻</span> Refresh events</button>
      </div>
      <Notice type="error">{error}</Notice>
      {!events && !error && <p role="status">Loading your events…</p>}
      {(events || created) && <>
        <div className="dashboard-actions">
          <EventList title="Events you organize" organizer selected={view === 'organizer' ? eventId : null} events={created && !events?.organizing.some(event => event.eventId === created.eventId) ? [created, ...(events?.organizing ?? [])] : (events?.organizing ?? [])}
            select={id => setQuery({ eventId: id, view: 'organizer' }, { state })} />
          <EventList title="Events you joined" selected={view === 'resident' ? eventId : null} events={events?.joined.map(item => item.event) ?? []}
            select={id => setQuery({ eventId: id, view: 'resident' }, { state })} />
        </div>
      </>}
      {eventId && <SelectedEvent key={JSON.stringify([eventId, view])} eventId={eventId} view={view} revision={revision} />}
    </section>
  );
}

function EventIcon({ tree }) {
  return <svg aria-hidden="true" width="34" height="34" viewBox="0 0 40 40">
    {tree ? <>
      <path fill="#9a5839" d="M17 29h6v9h-6z" />
      <path fill="#176451" d="M20 5 9 19h5L6 27h6l-7 6h30l-7-6h6l-8-8h5Z" />
      <path fill="#e6a537" d="m20 0 2 4 5 1-4 3 1 5-4-3-4 3 1-5-4-3 5-1Z" />
      <circle cx="17" cy="21" r="2" fill="#ffe1a1" /><circle cx="24" cy="27" r="2" fill="#ff806e" />
    </> : <>
      <path d="M20 14Q3 10 11 5Q17 2 20 14Q23 2 29 5Q37 10 20 14Z" fill="none" stroke="#b32640" strokeWidth="3" />
      <rect x="5" y="16" width="30" height="21" rx="3" fill="#ae243f" />
      <rect x="3" y="13" width="34" height="8" rx="2" fill="#db4759" />
      <path d="M17 13h6v24h-6z" fill="#ffd684" />
    </>}
  </svg>;
}

function EventList({ title, organizer, selected, events, select }) {
  return <section className={`card event-list ${organizer ? 'organized' : 'joined'}`}>
    <h2><EventIcon tree={organizer} />{title}<span>{events.length}</span></h2>
    {!events.length ? <div className="event-empty">
      <svg viewBox="0 0 144 88" width="132" aria-hidden="true">
        <g fill="#d99c34"><path d="m21 23 3 8 7 3-7 2-3 9-3-9-7-2 7-3Zm100-14 2 6 6 2-6 2-2 6-2-6-6-2 6-2Zm5 43 3 7 6 2-6 2-3 7-2-7-7-2 7-2Z"/></g>
        <g transform="rotate(-8 72 44)">
          <path fill="#ac3045" d="M36 35 72 7l36 28v41H36Z"/>
          <rect x="43" y="23" width="58" height="48" rx="4" fill="#fff" stroke="#efd1ac"/>
          <path fill="#176451" d="M72 45q-16-10-8-15 5-3 8 2 4-5 8-2 8 5-8 15"/>
          <path fill="#e96968" d="m36 35 36 23 36-23v41H36Z"/>
          <path fill="#c43a51" d="m36 76 36-26 36 26Z"/>
          <circle cx="72" cy="55" r="6" fill="#ffce73"/>
        </g>
      </svg>
      <h3>{organizer ? 'No events yet' : 'No events joined yet'}</h3>
      <p>{organizer ? 'Create an event to start your gift exchange.' : 'Open your organizer’s invite link to join the celebration.'}</p>
    </div> : events.map(event => (
      <button type="button" className="event-choice" key={event.eventId}
        aria-pressed={selected === event.eventId} onClick={() => select(event.eventId)}>
        <span>{event.name}<small>Gifts due {formatDate(event.giftDeadline)}</small></span>
        <svg aria-hidden="true" width="20" height="20" viewBox="0 0 20 20">
          <path d="m7 4 6 6-6 6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        </svg>
      </button>
    ))}
  </section>;
}

// The existing organizer pages still use a browser role session for routing.
// AWS authorizes every write independently using the Cognito identity.
function OrganizerAction({ to, children, primary }) {
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return <>
    <button type="button" className={primary ? "button button-primary" : "button"} disabled={busy} onClick={async () => {
      setBusy(true);
      setError('');
      try {
        await api.signIn({ role: 'organizer' });
        navigate(to);
      } catch (err) {
        setError(err.message);
        setBusy(false);
      }
    }}>{children}</button>
    <Notice type="error">{error}</Notice>
  </>;
}

function SelectedEvent({ eventId, view, revision }) {
  const [details, setDetails] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    const request = new AbortController();
    setError('');
    setDetails(null);
    loadEvent(eventId, request.signal).then(value => {
      if (!request.signal.aborted) setDetails(value);
    }).catch(err => {
      if (!request.signal.aborted) setError(err.message);
    });
    return () => request.abort();
  }, [eventId, revision]);

  if (error) return <Notice type="error">{error}</Notice>;
  if (!details) return <p role="status">Loading the selected event…</p>;
  const { event, membership, gift } = details;
  const search = new URLSearchParams({ eventId });
  return <section className="card stack selected-event" aria-label="Selected event">
    <h2>{event.name}</h2>
    <p>Gift deadline: {formatDate(event.giftDeadline)} · Handover: {formatDate(event.handoverDate)}</p>
    {view === 'organizer' ? (event.isOrganizer ? (
      <div className="row">
        {import.meta.env.VITE_ENABLE_LIVE_DASHBOARD === 'true' && <OrganizerAction primary to={`/organizer/dashboard?${search}`}>View dashboard</OrganizerAction>}
        <OrganizerAction to={`/organizer/staff/new?${search}`}>Add staff</OrganizerAction>
        <OrganizerAction to={`/organizer/wishes/new?${search}`}>Add another wish</OrganizerAction>
        <OrganizerAction to={`/organizer/invites?${search}`}>Issue a flat invite</OrganizerAction>
        <OrganizerAction to={`/organizer/received?${search}`}>Mark gift received</OrganizerAction>
      </div>
    ) : <Notice type="error">You no longer organize this event.</Notice>) : !membership ? (
      <Link to={`/join/${encodeURIComponent(eventId)}`}>Join this event</Link>
    ) : <>
      <p>{membership.displayName} · Flat {membership.flat} · Budget up to {rupees(membership.budget)}</p>
      <LiveWishes apiUrl={import.meta.env.VITE_API_URL.trim()} eventId={eventId} initialGift={gift} />
      <Link to={`/join/${encodeURIComponent(eventId)}`}>Open join and membership form</Link>
    </>}
  </section>;
}
