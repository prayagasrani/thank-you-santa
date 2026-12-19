import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../api';
import Notice from '../../components/Notice';
import GiftLabel from '../../components/GiftLabel';
import { formatDate, rupees, timeLeft } from '../../utils/format';

export default function MyGift() {
  const [gift, setGift] = useState(undefined);
  const [event, setEvent] = useState(null);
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

  if (gift === undefined) {
    return notice ? <Notice type={notice.type}>{notice.text}</Notice> : <p className="muted">Loading…</p>;
  }

  if (!gift) {
    return (
      <div className="stack">
        {notice && <Notice type={notice.type}>{notice.text}</Notice>}
        <div className="card empty">
          <div className="big" aria-hidden="true">🎁</div>
          <p>You haven’t picked anyone yet.</p>
          <Link className="button button-primary" to="/resident">See who needs a gift</Link>
        </div>
      </div>
    );
  }

  const received = gift.status === 'received';

  return (
    <div className="stack">
      <div className="page-head">
        <h1>My gift</h1>
        <p>
          You’re getting a gift for <strong>{gift.staffName}</strong> ({gift.staffRole}).
        </p>
      </div>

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
          <li className={received ? 'done' : ''}>Received at reception</li>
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
          </>
        )}
      </div>
    </div>
  );
}
