import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../../api';
import Notice from '../../components/Notice';
import { AFFORDABLE_LIMIT, MAX_WISH_PRICE, MAX_WISHES, LIMITS, formWishes, validateStaff } from '../../utils/validation';

const emptyWishes = () => Array.from({ length: MAX_WISHES }, () => ({ item: '', price: '', note: '' }));

export default function AddStaff() {
  const saving = useRef(false);
  const submissionId = useRef(null);
  const navigate = useNavigate();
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
    const input = { ...form, wishes: formWishes(wishes) };
    const problem = validateStaff(input);
    if (problem) {
      setError(problem);
      return;
    }
    saving.current = true;
    setBusy(true);
    setError(null);
    try {
      // Retain this ID on failure so a retry cannot create a second record.
      submissionId.current ??= crypto.randomUUID();
      await api.addStaff({ ...input, submissionId: submissionId.current });
      submissionId.current = null;
      if (addAnother) {
        setForm({ name: '', role: '', consent: false });
        setWishes(emptyWishes());
        setError(null);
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
      <div className="page-head">
        <h1>Add a staff member</h1>
        <p>Ask what would help this winter. Add at least one wish to register them.</p>
      </div>

      <form className="card form" onSubmit={(e) => submit(e, false)}>
        <Notice type="error" onClose={() => setError(null)}>{error}</Notice>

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
          <span className="hint">Titles can be up to {LIMITS.title} characters. Each wish can cost up to ₹{MAX_WISH_PRICE.toLocaleString('en-IN')}. If you add {MAX_WISHES} wishes, at least one must cost ₹{AFFORDABLE_LIMIT} or less.</span>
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
