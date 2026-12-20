import { useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../../api';
import { addLiveStaff } from '../../api/addStaff';
import { getIdToken } from '../../auth/cognito';
import Notice from '../../components/Notice';
import { AFFORDABLE_LIMIT, MAX_WISH_PRICE, MAX_WISHES, LIMITS, formWishes, validateStaff } from '../../utils/validation';

import { liveEventEnabled } from './CreateEvent';

const apiUrl = import.meta.env.VITE_API_URL?.trim();
const emptyWishes = () => Array.from({ length: MAX_WISHES }, () => ({ item: '', price: '', note: '' }));

export default function AddStaff() {
  const saving = useRef(false);
  const submission = useRef(null);
  const navigate = useNavigate();
  const [query] = useSearchParams();
  const [eventId, setEventId] = useState(() => query.get('eventId') ?? '');
  const [saved, setSaved] = useState(null);
  const [form, setForm] = useState({ name: '', role: '', consent: false });
  const [wishes, setWishes] = useState(emptyWishes);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  function updateWish(index, key, value) {
    setWishes(wishes.map((w, i) => (i === index ? { ...w, [key]: value } : w)));
  }

  async function submit(e, addAnother) {
    e.preventDefault();
    if (saving.current) return;
    setSaved(null);
    const target = eventId.trim();
    if (liveEventEnabled && !target) {
      setError('Enter the event ID from Create Event.');
      return;
    }
    const input = { ...form, name: form.name.trim(), role: form.role.trim(), wishes: formWishes(wishes) };
    const problem = validateStaff(input);
    if (problem) {
      setError(problem);
      return;
    }
    saving.current = true;
    setBusy(true);
    setError(null);
    try {
      const payloadKey = JSON.stringify([liveEventEnabled ? target : null, input]);
      // Retry an unchanged submission with its original ID.
      if (submission.current?.payloadKey !== payloadKey) {
        submission.current = { payloadKey, id: crypto.randomUUID() };
      }
      const payload = { ...input, submissionId: submission.current.id };
      const staff = liveEventEnabled
        ? await addLiveStaff(apiUrl, getIdToken, target, payload)
        : await api.addStaff(payload);
      submission.current = null;
      if (liveEventEnabled) setSaved(staff);
      if (addAnother || liveEventEnabled) {
        setForm({ name: '', role: '', consent: false });
        setWishes(emptyWishes());
        window.scrollTo({ top: 0 });
      } else {
        navigate('/organizer');
      }
    } catch (err) {
      setError(err.message);
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  return (
    <div className="stack">
      <div className="page-head">
        <h1>Add a staff member</h1>
        <p>{liveEventEnabled ? 'Save staff and their initial wishes to an event you own on AWS.' : 'Demo mode: staff and wishes are saved in this browser only.'}</p>
      </div>

      {saved && <Notice type="success">{saved.displayName} was saved to AWS. Staff ID: {saved.staffId}</Notice>}
      <form className="card form" onSubmit={(e) => submit(e, false)}>
        <Notice type="error" onClose={() => setError(null)}>{error}</Notice>
        {liveEventEnabled && (
          <div className="field">
            <label htmlFor="staff-event-id">AWS event ID</label>
            <input id="staff-event-id" value={eventId} onChange={(e) => { setEventId(e.target.value); setSaved(null); }} disabled={busy} required aria-describedby="staff-event-hint" />
            <span id="staff-event-hint" className="hint">Use the ID shown after <Link to="/organizer/event">creating an event</Link>.</span>
          </div>
        )}

        <div className="field">
          <label htmlFor="staff-name">Name to show (up to {LIMITS.displayName} characters)</label>
          <input id="staff-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Ramesh" />
          <span className="hint">First name only, or their role if they prefer.</span>
        </div>

        <div className="field">
          <label htmlFor="staff-role">Role (up to {LIMITS.role} characters)</label>
          <input id="staff-role" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })} placeholder="e.g. Security (night shift)" />
        </div>

        <div className="field">
          <span className="field-label">Wishes (1–{MAX_WISHES} required)</span>
          {wishes.map((w, i) => (
            <div key={i} className="wish-row">
              <input aria-label={`Wish ${i + 1}`} value={w.item} onChange={(e) => updateWish(i, 'item', e.target.value)} placeholder={i === 0 ? 'e.g. Warm jacket, size L' : 'Optional'} />
              <input aria-label={`Wish ${i + 1} price in rupees`} type="number" min="1" max={MAX_WISH_PRICE} inputMode="numeric" value={w.price} onChange={(e) => updateWish(i, 'price', e.target.value)} placeholder="₹" />
              <input
                style={{ gridColumn: '1 / -1' }}
                aria-label={`Wish ${i + 1} note`}
                value={w.note}
                onChange={(e) => updateWish(i, 'note', e.target.value)}
                placeholder={`Optional note (up to ${LIMITS.note} characters)`}
              />
            </div>
          ))}
          <span className="hint">Titles can be up to {LIMITS.title} characters. Each wish can cost up to ₹{MAX_WISH_PRICE.toLocaleString('en-IN')}. At least one must cost ₹{AFFORDABLE_LIMIT} or less.</span>
        </div>

        <label className="checkbox">
          <input type="checkbox" checked={form.consent} onChange={(e) => setForm({ ...form, consent: e.target.checked })} />
          <span>They’ve agreed to take part and to have their name and wishes shown to residents.</span>
        </label>

        <div className="row">
          <button className="button button-primary" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
          <button type="button" className="button" disabled={busy} onClick={(e) => submit(e, true)}>Save and add another</button>
        </div>
      </form>
    </div>
  );
}
