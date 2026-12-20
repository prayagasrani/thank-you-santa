import WinterHeader from '../../components/WinterHeader';
import { useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { getIdToken } from '../../auth/cognito';
import Notice from '../../components/Notice';
import { LIMITS, MAX_WISH_PRICE } from '../../utils/validation';
import { liveEventEnabled } from './CreateEvent';
import { addWish } from '../../api/addWish';

const blank = { title: '', price: '', note: '' };
const apiUrl = import.meta.env.VITE_API_URL?.trim();

export default function AddWish() {
  const [query] = useSearchParams();
  const [eventId, setEventId] = useState(() => query.get('eventId') ?? '');
  const [staffId, setStaffId] = useState(() => query.get('staffId') ?? '');
  const [wish, setWish] = useState(blank);
  const [notice, setNotice] = useState(null);
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);

  async function submit(event) {
    event.preventDefault();
    if (submitting.current || !liveEventEnabled) return;
    const title = wish.title.trim();
    const note = wish.note.trim();
    const price = Number(wish.price);
    if (!eventId.trim() || !staffId.trim() || !title || [...title].length > LIMITS.title ||
        [...note].length > LIMITS.note || !Number.isSafeInteger(price) || price < 1 || price > MAX_WISH_PRICE) {
      setNotice({ type: 'error', text: 'Check the IDs, wish description, and whole-rupee price before saving.' });
      return;
    }
    submitting.current = true;
    setBusy(true);
    setNotice(null);
    try {
      const staff = await addWish(apiUrl, getIdToken, eventId.trim(), staffId.trim(), { title, price, ...(note ? { note } : {}) });
      setNotice({ type: 'success', text: `Wish saved for ${staff.displayName}. They now have ${staff.wishes.length} wish(es).` });
      setWish(blank);
    } catch (error) {
      setNotice({ type: 'error', text: error.message });
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return (
    <section className="stack">
      <WinterHeader>
        <h1>Add another wish</h1>
        <p>Each staff member can have up to three wishes. At least one must cost ₹500 or less.</p>
      </WinterHeader>
      {!liveEventEnabled && <Notice>This form requires AWS configuration. Demo data won’t be changed.</Notice>}
      <form className="card form" onSubmit={submit}>
        <Notice type={notice?.type}>{notice?.text}</Notice>
        <label className="field">AWS event ID<input required value={eventId} disabled={busy} onChange={e => setEventId(e.target.value)} /></label>
        <label className="field">Staff ID<input required value={staffId} disabled={busy} onChange={e => setStaffId(e.target.value)} /></label>
        <label className="field">Wish description<input required value={wish.title} disabled={busy} onChange={e => setWish({ ...wish, title: e.target.value })} /></label>
        <label className="field">Price in rupees<input type="number" required min="1" max={MAX_WISH_PRICE} value={wish.price} disabled={busy} onChange={e => setWish({ ...wish, price: e.target.value })} /></label>
        <label className="field">Optional note<input value={wish.note} disabled={busy} onChange={e => setWish({ ...wish, note: e.target.value })} /></label>
        <div className="row"><button className="button button-primary" disabled={busy || !liveEventEnabled}>{busy ? 'Saving…' : 'Save wish'}</button><Link className="button" to="/organizer">Back to organizer setup</Link></div>
      </form>
    </section>
  );
}
