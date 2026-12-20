import WinterHeader from '../../components/WinterHeader';
import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../../api';
import Notice from '../../components/Notice';
import GiftLabel from '../../components/GiftLabel';
import { useAuth } from '../../auth/AuthProvider';
import { myEventsEnabled } from '../../api/myEvents';
import LiveWishes from './LiveWishes';
import { formatDate, rupees, timeLeft } from '../../utils/format';

export default function MyGift() {
  const { account } = useAuth();
  const [query] = useSearchParams();
  const apiUrl = import.meta.env.VITE_API_URL?.trim();
  if (account && apiUrl) {
    const eventId = query.get('eventId')?.trim();
    if (eventId) return <LiveWishes key={eventId} apiUrl={apiUrl} eventId={eventId} />;
    return <section className="card stack">
      <h1>My Gift</h1>
      {myEventsEnabled ? <Link to="/events">Select an event in My Events</Link> : <p>Open your event’s invite link to see your current AWS gift.</p>}
    </section>;
  }
  return <DemoGift />;
}

function DemoGift() {
  const [gift, setGift] = useState(undefined);
  const [event, setEvent] = useState(null);
  const [confirming, setConfirming] = useState(false);
  const [releasing, setReleasing] = useState(false);
  const [notice, setNotice] = useState(null);

  const load = useCallback(async () => {
    try {
      const [g, e] = await Promise.all([api.getMyGift(), api.getEvent()]);
      setGift(g);
      setEvent(e);
    } catch (e) {
      setNotice({ type: 'error', text: e.message });
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function release() {
    setReleasing(true);
    try {
      await api.releaseClaim(gift.labelCode);
      setGift(null);
      setNotice({ type: 'success', text: gift.staffName + ' is back on the wish list.' });
    } catch (error) {
      setNotice({ type: 'error', text: error.message });
      await load();
    } finally {
      setReleasing(false);
      setConfirming(false);
    }
  }

  if (gift === undefined) {
    return notice ? <Notice type={notice.type}>{notice.text}</Notice> : <p className="muted">Loading…</p>;
  }

  if (!gift) {
    return (
      <div className="stack">
        {notice && <Notice type={notice.type}>{notice.text}</Notice>}
        <div className="card empty">
          <div className="big" aria-hidden="true">🎁</div>
          <p>You have no active gift.</p>
          <Link className="button button-primary" to="/resident">See who needs a gift</Link>
        </div>
      </div>
    );
  }

  const received = gift.status === 'received';

  return (
    <div className="stack">
      <WinterHeader>
        <h1>My gift</h1>
        <p>
          {received ? 'Reception has the gift for' : 'You’re getting a gift for'} <strong>{gift.staffName}</strong> · {gift.staffRole}
        </p>
      </WinterHeader>

      {notice && (
        <Notice type={notice.type} onClose={() => setNotice(null)}>
          {notice.text}
        </Notice>
      )}

      <div className="card">
        <h2>{gift.wish.item}</h2>
        <p className="muted">About {rupees(gift.wish.price)}</p>

        {gift.group && (
          <Notice type="info">
            This is a group gift. You’re sharing it with <strong>{gift.partners.join(', ')}</strong>. Agree who buys it and
            settle up between yourselves.
          </Notice>
        )}

        <ol className="steps">
          <li className="done">Picked</li>
          <li className={received ? 'done' : ''}>{received ? "Received at reception" : "Awaiting drop-off"}</li>
        </ol>

        {received ? (
          <Notice type="success">Thank you! Your gift is at reception and will be handed over on {formatDate(event?.handoverDate)}.</Notice>
        ) : (
          <>
            <p>
              <strong>Write this code on the gift</strong> and leave it at reception by {formatDate(event?.giftDeadline)}:
            </p>
            <GiftLabel key={gift.labelCode} code={gift.labelCode} />
            {gift.claimExpiresAt && (
              <p className="muted">
                Your pick is held for 48 hours ({timeLeft(gift.claimExpiresAt)}). If the gift isn’t at reception by then,{' '}
                {gift.staffName} goes back on the list.
              </p>
            )}
            {!gift.group && (confirming ? (
              <div className="stack">
                <p>Release this gift? Another resident can then pick {gift.staffName}.</p>
                <div className="row">
                  <button className="button" disabled={releasing} onClick={() => setConfirming(false)}>Keep gift</button>
                  <button className="button button-danger" disabled={releasing} onClick={release}>Confirm release</button>
                </div>
              </div>
            ) : (
              <button className="button" onClick={() => setConfirming(true)}>Release gift</button>
            ))}
          </>
        )}
      </div>
    </div>
  );
}
