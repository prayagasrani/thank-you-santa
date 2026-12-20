import WinterHeader from '../../components/WinterHeader';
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
  const [form, setForm] = useState({ name: '', role: '', consent: false });
  const [wishes, setWishes] = useState(emptyWishes);
  const [error, setError] = useState(null);
  const [saved, setSaved] = useState(null);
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
      if (liveEventEnabled) setSaved(staff.displayName + ' was saved to AWS. Staff ID: ' + staff.staffId);
      else if (addAnother) setSaved(input.name + ' added. You can enter the next staff member.');
      if (addAnother || liveEventEnabled) {
        setForm({ name: '', role: '', consent: false });
        setWishes(emptyWishes());
        window.scrollTo({ top: 0, behavior: 'smooth' });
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
      <WinterHeader>
        <h1>Add a staff member</h1>
        <p>{liveEventEnabled ? 'Save staff and their initial wishes to an event you own on AWS.' : 'Demo mode: staff and wishes are saved in this browser only.'}</p>
        <p>Ask them what would help this winter, and record one to three wishes.</p>
      </WinterHeader>

      <form className="card form" onSubmit={(e) => submit(e, false)}>
        <Notice type="success" onClose={() => setSaved(null)}>{saved}</Notice>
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

        <section className="staff-wishes" aria-labelledby="wishes-title">
          <header>
            <h2 id="wishes-title">Gift wishes</h2>
            <p className="hint" id="wish-guidance">
              Add 1–{MAX_WISHES} wishes. Include at least one for ₹{AFFORDABLE_LIMIT} or less.
              Each gift can cost up to ₹{MAX_WISH_PRICE.toLocaleString('en-IN')}.
            </p>
          </header>
          {wishes.map((w, i) => (
            <fieldset key={i} className="wish-group" aria-describedby="wish-guidance">
              <legend>Wish {i + 1}{i > 0 && <span className="hint"> (optional)</span>}</legend>
              <div className="wish-row">
                <div className="field">
                  <label htmlFor={`item-${i}`}>Gift</label>
                  <input id={`item-${i}`} aria-label={`Wish ${i + 1} gift`} value={w.item}
                    onChange={(e) => updateWish(i, 'item', e.target.value)}
                    placeholder={i === 0 ? 'e.g. Warm jacket' : 'Gift name'} />
                </div>
                <div className="field">
                  <label htmlFor={`price-${i}`}>Price (₹)</label>
                  <input id={`price-${i}`} aria-label={`Wish ${i + 1} price in rupees`}
                    type="number" min="1" max={MAX_WISH_PRICE} inputMode="numeric" value={w.price}
                    onChange={(e) => updateWish(i, 'price', e.target.value)} placeholder={i === 0 ? '500' : '₹'} />
                </div>
                <div className="field wish-note">
                  <label htmlFor={`note-${i}`}>Note <span className="hint">(optional)</span></label>
                  <textarea id={`note-${i}`} aria-label={`Wish ${i + 1} note`} rows={1} value={w.note}
                    onChange={(e) => updateWish(i, 'note', e.target.value)}
                    placeholder="Size, colour or other details" />
                </div>
              </div>
            </fieldset>
          ))}
          <p className="hint">Up to {LIMITS.title} characters per gift name and {LIMITS.note} per note.</p>
        </section>

        <label className="checkbox">
          <input type="checkbox" checked={form.consent} onChange={(e) => setForm({ ...form, consent: e.target.checked })} />
          <span>They’ve agreed to take part and to have their name and wishes shown to residents.</span>
        </label>

        <div className="row">
          <button className="button button-primary" disabled={busy}>{busy ? 'Saving…' : 'Save staff member'}</button>
          <button type="button" className="button" disabled={busy} onClick={(e) => submit(e, true)}>Save and add another</button>
        </div>
      </form>
    </div>
  );
}
