import WinterHeader from '../../components/WinterHeader';
import { useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { markReceived, normalizeLabel, validLabel } from '../../api/markReceived';
import { getIdToken } from '../../auth/cognito';
import Notice from '../../components/Notice';
import { liveEventEnabled } from './CreateEvent';

const apiUrl = import.meta.env.VITE_API_URL?.trim();

export default function MarkReceived() {
  const [query] = useSearchParams();
  const [eventId, setEventId] = useState(() => query.get('eventId') ?? '');
  const [label, setLabel] = useState('');
  const [notice, setNotice] = useState(null);
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);

  async function submit(e) {
    e.preventDefault();
    if (!liveEventEnabled || submitting.current) return;
    const target = eventId.trim();
    const code = normalizeLabel(label);
    if (!target || !validLabel(code)) {
      setNotice({ type: 'error', text: 'Enter the AWS event ID and a gift label like THANKS-12.' });
      return;
    }
    submitting.current = true;
    setBusy(true);
    setNotice(null);
    try {
      const staff = await markReceived(apiUrl, getIdToken, target, code);
      setNotice({ type: 'success', text: `Delivery recorded for ${staff.displayName} (${code}).` });
      setLabel('');
    } catch (error) {
      setNotice(error.code === 'ALREADY_RECEIVED'
        ? { type: 'info', text: `${code} was already checked in. No new receipt was recorded.` }
        : { type: 'error', text: error.message });
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return (
    <section className="stack">
      <WinterHeader>
        <h1>Mark gift received</h1>
        <p>Enter the label printed on the gift when it arrives at reception. Recording a delivery is final.</p>
      </WinterHeader>
      {!liveEventEnabled && <Notice>Check-in needs a live AWS event and Cognito sign-in. Demo data won’t be changed.</Notice>}
      <form className="card form" onSubmit={submit}>
        <Notice type={notice?.type}>{notice?.text}</Notice>
        <div className="field">
          <label htmlFor="receipt-event">AWS event ID</label>
          <input id="receipt-event" required disabled={busy} value={eventId} onChange={e => { setEventId(e.target.value); setNotice(null); }} />
        </div>
        <div className="field">
          <label htmlFor="receipt-label">Gift label</label>
          <input id="receipt-label" required disabled={busy} value={label} placeholder="THANKS-12" autoComplete="off" spellCheck={false} onChange={e => { setLabel(e.target.value); setNotice(null); }} />
        </div>
        <div className="row">
          <button className="button button-primary" disabled={!liveEventEnabled || busy}>{busy ? 'Recording…' : 'Mark received'}</button>
          <Link className="button" to="/organizer">Back to organizer setup</Link>
        </div>
      </form>
    </section>
  );
}
