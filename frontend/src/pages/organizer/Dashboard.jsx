import Sleigh, { Moon } from '../../components/Sleigh';
import ChristmasVillage from '../../components/ChristmasVillage';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../api';
import Notice from '../../components/Notice';
import { formatDate, rupees } from '../../utils/format';

const labels = { OPEN: 'Open', CLAIMED: 'Claimed', ASSIGNED: 'Assigned', RECEIVED: 'Received' };

export default function Dashboard() {
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(true);
  const [filter, setFilter] = useState('ALL');
  const [code, setCode] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  async function refresh(action) {
    setBusy(true);
    setMessage('');
    setError('');
    try {
      if (action) setMessage(await action());
    } catch (e) {
      setError(e.message);
    }
    try {
      const [dashboard, event] = await Promise.all([api.listStaff(), api.getEvent()]);
      setData({ ...dashboard, event });
    } catch (e) {
      setError('Could not refresh the dashboard. ' + e.message);
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => { refresh(); }, []);

  function receive(event) {
    event.preventDefault();
    refresh(async () => {
      const { staff } = await api.markReceived({ labelCode: code });
      setCode('');
      return staff.displayName + '’s gift was received at reception.';
    });
  }

  function match() {
    refresh(async () => {
      const { assigned, groupGifts } = await api.fillGaps();
      return assigned
        ? `Gifts assigned this time: ${assigned} · Group gifts: ${groupGifts}`
        : 'No new matches. See the funding gaps below.';
    });
  }

  const { summary, staff, shortfalls, event } = data || {};
  const visibleStaff = staff?.filter(member => filter === 'ALL' || member.status === filter);
  const percent = summary?.total ? Math.round(100 * summary.received / summary.total) : 0;

  return (
    <div className="stack dashboard">
      <Sleigh />
      <header className="stack">
        <h1>Organizer dashboard</h1>
        <Moon />
        <button className="button" disabled={busy} onClick={() => refresh()}>Refresh</button>
        <div className="row">
          <Link className="button button-primary" to="/organizer/staff/new">Add staff and wishes</Link>
          <Link className="button" to="/organizer/event">Edit event and dates</Link>
        </div>
      </header>
      <Notice type="error">{error}</Notice>
      <div className="receipt-feedback" key={message} hidden={!message}><Notice type="success">{message}</Notice></div>
      {busy && <p role="status">Updating gifts…</p>}
      {data && <>
        <section className="card stack">
          <div className="winter-banner">
            <ChristmasVillage />
            <h2>{event.name}</h2>
            <p>Drop off by {formatDate(event.giftDeadline)} · Handover {formatDate(event.handoverDate)}</p>
          </div>
          <div>
            <div className="progress-label">
              <strong>{summary.received} of {summary.total} gifts ready</strong>
              <span>{percent}%</span>
            </div>
            <div className="progress-track" role="progressbar" aria-label="Gifts received" aria-valuenow={percent}>
              <div className="progress-fill" style={{ width: percent + '%' }} />
            </div>
          </div>
          <div className="stats">
            {['OPEN', 'CLAIMED', 'ASSIGNED'].map(status => (
              <div className={`stat badge-${status.toLowerCase()}`} key={status}>
                <strong>{summary[status.toLowerCase()]}</strong><span>{labels[status]}</span>
              </div>
            ))}
          </div>
          <p className="hint">Residents claim gifts themselves. Fill the gaps assigns the remaining gifts.</p>
          {summary.total > 0 && summary.received === summary.total &&
            <Notice type="success">All gifts are at reception. Ready for handover!</Notice>}
        </section>

        <div className="dashboard-actions">
          <form className="card stack" onSubmit={receive}>
            <h2>Record a drop-off</h2>
            <label className="field">Label code on the gift
              <input required autoCapitalize="characters" autoComplete="off" placeholder="THANKS-12" disabled={busy} value={code}
                onChange={event => setCode(event.target.value)} />
            </label>
            <button className="button button-primary" disabled={busy || !code.trim()}>Mark received</button>
          </form>

          <section className="card stack">
            <h2>Match open wishes</h2>
            <p>When picking ends, match open wishes with residents who haven’t picked. Some gifts may be shared.</p>
            <button className="button" disabled={busy || !summary.open} onClick={match}>Fill the gaps</button>
            {shortfalls.length > 0 && <>
              <strong>Shortfalls at last match</strong>
              <ul className="result-list">
                {shortfalls.map(gap => (
                  <li key={gap.staffId}>{gap.displayName} needs {rupees(gap.needed)} more for {gap.wishTitle}.</li>
                ))}
              </ul>
            </>}
          </section>
        </div>
        <h2>Gift status by staff member</h2>
        <div className="filters" role="group" aria-label="Filter gifts">
          {Object.entries({ ALL: 'All', ...labels }).map(([key, label]) => (
            <button type="button" className="chip" key={key} aria-pressed={filter === key}
              onClick={() => setFilter(key)}>
              {label} · {key === 'ALL' ? summary.total : summary[key.toLowerCase()]}
            </button>
          ))}
        </div>
        {staff.length > 0 && !visibleStaff.length && <p role="status">No gifts with this status yet.</p>}
        {!staff.length && <p>Ask each staff member for permission before adding their wishes.</p>}
        {visibleStaff.length > 0 && (
          <div className="staff-grid">
            {visibleStaff.map(member => (
              <article className="card staff-row" key={member.staffId}>
                <div className="staff-row-head">
                  <strong>{member.displayName}</strong>
                  <span className={'badge badge-' + member.status.toLowerCase()}>{labels[member.status]}</span>
                </div>
                <p className="muted">{member.role}</p>
                {!member.hasAffordableWish && <p>Add a wish costing ₹500 or less.</p>}
                {member.labelCode && <p className="staff-label">Label <strong>{member.labelCode}</strong></p>}
              </article>
            ))}
          </div>
        )}
      </>}
    </div>
  );
}
