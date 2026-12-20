import WinterHeader from '../../components/WinterHeader';
import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { createEvent, todayInIndia, validateEvent } from '../../api/createEvent';
import { cognitoEnabled, getIdToken } from '../../auth/cognito';
import Notice from '../../components/Notice';
import { myEventsEnabled } from '../../api/myEvents';

const apiUrl = import.meta.env.VITE_API_URL?.trim();
export const liveEventEnabled = cognitoEnabled && Boolean(apiUrl);
const fields = [
  ['name', 'Event name', 'text'],
  ['giftDeadline', 'Gifts due at reception by', 'date'],
  ['handoverDate', 'Handover day', 'date'],
];

export default function CreateEvent() {
  const [form, setForm] = useState({ name: '', giftDeadline: '', handoverDate: '' });
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState(null);
  const submitting = useRef(false);
  const today = todayInIndia();

  async function submit(e) {
    e.preventDefault();
    if (submitting.current) return;
    const problems = validateEvent(form);
    setErrors(problems);
    if (Object.keys(problems).length) return;
    submitting.current = true;
    setBusy(true);
    try {
      setCreated(await createEvent(apiUrl, getIdToken, form));
    } catch (error) {
      const field = fields.some(([key]) => key === error.field) ? error.field : 'general';
      setErrors({ [field]: error.message });
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  if (!liveEventEnabled) return <Link to="/organizer/event">Open demo event settings</Link>;

  if (created) return (
    <section className="card stack">
      <h1>Event created</h1>
      <Notice type="success">{created.name} was saved to AWS.</Notice>
      <p>Event ID: <strong>{created.eventId}</strong></p>
      <p>Use the actions below to set up this event.</p>
      <div className="row">
        <Link className="button button-primary" to={`/organizer/staff/new?${new URLSearchParams({ eventId: created.eventId })}`}>Add staff to this event</Link>
        <Link className="button" to={`/organizer/invites?${new URLSearchParams({ eventId: created.eventId })}`}>Issue a flat invite</Link>
        {myEventsEnabled ? <Link className="button" to={`/events?${new URLSearchParams({ eventId: created.eventId, view: 'organizer' })}`} state={{ createdEvent: created }}>View in My Events</Link> : <Link className="button" to="/organizer">Back to organizer setup</Link>}
      </div>
    </section>
  );

  return (
    <section className="stack">
      <WinterHeader>
        <h1>Create event</h1>
        <p>This saves a real event to AWS. Dates use India Standard Time.</p>
      </WinterHeader>
      <form className="card form" onSubmit={submit} noValidate>
        <Notice type="error">{errors.general}</Notice>
        {fields.map(([key, label, type]) => (
          <div className="field" key={key}>
            <label htmlFor={key}>{label}</label>
            <input id={key} type={type} required disabled={busy} value={form[key]}
              min={type === 'date' ? (key === 'handoverDate' && form.giftDeadline > today ? form.giftDeadline : today) : undefined}
              aria-invalid={Boolean(errors[key])} aria-describedby={errors[key] ? `${key}-error` : undefined}
              onChange={e => {
                setForm({ ...form, [key]: e.target.value });
                setErrors(previous => ({ ...previous, [key]: undefined }));
              }} />
            {errors[key] && <span id={`${key}-error`} role="alert">{errors[key]}</span>}
          </div>
        ))}
        <div className="row">
          <button className="button button-primary" disabled={busy}>{busy ? 'Creating…' : 'Create event'}</button>
          {!busy && <Link className="button" to="/organizer">Cancel</Link>}
        </div>
      </form>
    </section>
  );
}
