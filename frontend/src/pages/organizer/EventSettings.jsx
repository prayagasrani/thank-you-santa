import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../../api';
import Notice from '../../components/Notice';

export default function EventSettings() {
  const navigate = useNavigate();
  const [form, setForm] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.getEvent().then(setForm).catch((e) => setError(e.message));
  }, []);

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.updateEvent(form);
      navigate('/organizer');
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  if (!form) return error ? <Notice type="error">{error}</Notice> : <p className="muted">Loading…</p>;

  const update = (key) => (e) => setForm({ ...form, [key]: e.target.value });

  return (
    <div className="stack">
      <div className="page-head">
        <h1>Event settings</h1>
        <p>Share the invite link in your building’s group once this is set up.</p>
      </div>

      <form className="card form" onSubmit={submit}>
        <Notice type="error" onClose={() => setError(null)}>{error}</Notice>

        <div className="field">
          <label htmlFor="event-name">Event name</label>
          <input id="event-name" value={form.name} onChange={update('name')} required />
        </div>
        <div className="field">
          <label htmlFor="gift-deadline">Gifts due at reception by</label>
          <input id="gift-deadline" type="date" value={form.giftDeadline} onChange={update('giftDeadline')} required />
        </div>
        <div className="field">
          <label htmlFor="handover">Handover day</label>
          <input id="handover" type="date" value={form.handoverDate} onChange={update('handoverDate')} required />
        </div>
        <div className="field">
          <label htmlFor="flat-limit">Gifts each flat can pick</label>
          <input id="flat-limit" type="number" min="1" max="10" value={form.perFlatLimit} onChange={update('perFlatLimit')} />
          <span className="hint">Keeps one flat from claiming everyone. “Fill the gaps” can go over this.</span>
        </div>

        <div className="row">
          <button className="button button-primary" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
          <button type="button" className="button" onClick={() => navigate('/organizer')}>Cancel</button>
        </div>
      </form>
    </div>
  );
}
