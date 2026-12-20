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
    <section className="stack">
      <WinterHeader>
        <h1>My Events</h1>
        <p>Choose an event to manage it or see your gift.</p>
      </WinterHeader>
      <div className="row">
        <OrganizerAction to="/organizer/event">Create event</OrganizerAction>
        <button type="button" className="button" onClick={refresh}>Refresh events</button>
      </div>
      <Notice type="error">{error}</Notice>
      {!events && !error && <p role="status">Loading your events…</p>}
      {(events || created) && <>
        <div className="dashboard-actions">
          <EventList title="Events you organize" empty="You haven’t created an event yet." events={created && !events?.organizing.some(event => event.eventId === created.eventId) ? [created, ...(events?.organizing ?? [])] : (events?.organizing ?? [])}
            select={id => setQuery({ eventId: id, view: 'organizer' }, { state })} />
          <EventList title="Events you joined" empty="You haven’t joined an event yet. Open the link your organizer sent you." events={events?.joined.map(item => item.event) ?? []}
            select={id => setQuery({ eventId: id, view: 'resident' }, { state })} />
        </div>
      </>}
      {eventId && <SelectedEvent key={JSON.stringify([eventId, view])} eventId={eventId} view={view} revision={revision} />}
    </section>
  );
}

function EventList({ title, empty, events, select }) {
  return <section className="card stack">
    <h2>{title}</h2>
    {!events.length ? <p>{empty}</p> : events.map(event => (
      <div className="row" key={event.eventId}>
        <button type="button" className="button" onClick={() => select(event.eventId)}>{event.name}</button>
        <span className="muted">Gifts due {formatDate(event.giftDeadline)}</span>
      </div>
    ))}
  </section>;
}

// The existing organizer pages still use a browser role session for routing.
// AWS authorizes every write independently using the Cognito identity.
function OrganizerAction({ to, children }) {
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return <>
    <button type="button" className="button" disabled={busy} onClick={async () => {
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
  return <section className="card stack" aria-label="Selected event">
    <h2>{event.name}</h2>
    <p>Gift deadline: {formatDate(event.giftDeadline)} · Handover: {formatDate(event.handoverDate)}</p>
    {view === 'organizer' ? (event.isOrganizer ? (
      <div className="row">
        {import.meta.env.VITE_ENABLE_LIVE_DASHBOARD === 'true' && <OrganizerAction to={`/organizer/dashboard?${search}`}>View dashboard</OrganizerAction>}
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
