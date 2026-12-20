import { useEffect, useMemo, useRef, useState } from 'react';
import { residentApi } from '../../api/residentGifts';
import { getIdToken } from '../../auth/cognito';
import Notice from '../../components/Notice';
import { rupees } from '../../utils/format';

export default function LiveWishes({ apiUrl, eventId }) {
  const api = useMemo(() => residentApi(apiUrl, getIdToken, eventId), [apiUrl, eventId]);
  const claimsEnabled = import.meta.env.VITE_ENABLE_LIVE_CLAIMS === 'true';
  const [list, setList] = useState(null);
  const [gift, setGift] = useState(null);
  const [choice, setChoice] = useState(null);
  const [message, setMessage] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const claiming = useRef(false);

  useEffect(() => {
    let active = true;
    api.list().then(data => { if (active) setList(data); }).catch(error => {
      if (active) setMessage(error.code === 'NOT_A_MEMBER' ? 'Join this event before browsing wishes.' : error.message);
    });
    return () => { active = false; };
  }, [api, refresh]);

  function reload() {
    setChoice(null);
    setList(null);
    setRefresh(value => value + 1);
  }

  async function confirm() {
    if (!claimsEnabled || !choice || claiming.current || list?.closed) return;
    claiming.current = true;
    setBusy(true);
    setMessage('');
    try {
      setGift(await api.claim(choice.staffId, choice.wishId, choice.price));
      setChoice(null);
    } catch (error) {
      if (['ALREADY_TAKEN', 'PICKING_CLOSED', 'WISH_NOT_FOUND', 'STAFF_NOT_FOUND', 'CONFLICT', 'OVER_BUDGET'].includes(error.code)) {
        reload();
        setMessage(error.code === 'CONFLICT' ? 'The wish may have changed. Review the refreshed list and confirm your selection again.' : error.message);
      } else {
        setMessage(error.message);
      }
    } finally {
      claiming.current = false;
      setBusy(false);
    }
  }

  async function release() {
    if (claiming.current || !gift?.canRelease || !window.confirm(`Release gift ${gift.labelCode}? Another resident can then claim it.`)) return;
    claiming.current = true;
    setBusy(true);
    setMessage('');
    try {
      await api.release(gift.labelCode);
      setGift(null);
      reload();
    } catch (error) {
      if (error.code === 'NO_GIFT') {
        setGift(null);
        reload();
      } else {
        if (['CONFLICT', 'CANNOT_RELEASE'].includes(error.code)) {
          setGift(previous => ({ ...previous, canRelease: false }));
        }
        setMessage(error.code === 'CONFLICT'
          ? 'This reservation changed. Check the current gift with your organizer before trying again.'
          : error.message);
      }
    } finally {
      claiming.current = false;
      setBusy(false);
    }
  }

  if (gift) return (
    <section className="card stack" aria-labelledby="live-gift-heading">
      <h2 id="live-gift-heading">My gift</h2>
      <Notice type="success">Gift claimed for {gift.displayName}.</Notice>
      <p>{gift.wish.title} · {rupees(gift.wish.price)}</p>
      <p>Write this code on the gift and drop it at reception: <strong>{gift.labelCode}</strong></p>
      {gift.expiresAt && <p>Reservation expires {new Date(gift.expiresAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST.</p>}
      <Notice type="error">{message}</Notice>
      {gift.canRelease && !list?.closed && <div><button type="button" className="button button-danger" disabled={busy} onClick={release}>{busy ? 'Releasing…' : 'Release gift'}</button></div>}
      <p>Keep the label handy. Restoring this view after a refresh needs the My Gift API.</p>
    </section>
  );

  return (
    <section className="stack" aria-labelledby="live-wishes-heading">
      <h2 id="live-wishes-heading">Event wish list</h2>
      <Notice type="error">{message}</Notice>
      {!list && !message && <p role="status">Loading wishes from AWS…</p>}
      {!list && message && <div><button className="button" onClick={() => { setMessage(''); reload(); }}>Retry list</button></div>}
      {list && <>
        <p>{list.closed ? 'Gift selection has closed.' : `${list.staff.length} available · Budget up to ${rupees(list.budget)}`}</p>
        {!list.closed && !list.staff.length && <p>No open wishes fit your budget right now.</p>}
        {!claimsEnabled && <p>Live claiming isn’t enabled yet.</p>}
        {!list.closed && list.staff.map(staff => (
          <article className="card stack" key={staff.staffId}>
            <div><h3>{staff.displayName}</h3><p className="muted">{staff.role}</p></div>
            {staff.wishes.map(wish => (
              <div className="row" key={wish.wishId}>
                <span>{wish.title} · {rupees(wish.price)}{wish.note && ` · ${wish.note}`}</span>
                {claimsEnabled && <button className="button button-small" disabled={busy} onClick={() => {
                  setMessage('');
                  setChoice({ staffId: staff.staffId, name: staff.displayName, ...wish });
                }}>Choose</button>}
              </div>
            ))}
          </article>
        ))}
        {choice && !list.closed && <section className="card stack" aria-labelledby="confirm-live-heading">
          <h3 id="confirm-live-heading">Confirm your gift</h3>
          <p>{choice.title} for {choice.name} at {rupees(choice.price)}.</p>
          <div className="row">
            <button className="button button-primary" disabled={busy} onClick={confirm}>{busy ? 'Claiming…' : 'Confirm gift'}</button>
            <button className="button" disabled={busy} onClick={() => setChoice(null)}>Cancel</button>
          </div>
        </section>}
      </>}
    </section>
  );
}
