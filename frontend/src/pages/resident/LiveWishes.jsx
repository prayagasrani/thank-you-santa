import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { residentApi } from '../../api/residentGifts';
import { getIdToken } from '../../auth/cognito';
import Notice from '../../components/Notice';
import { rupees } from '../../utils/format';
import { captureWishScroll, claimBlockMessage, selectionChange } from '../../utils/liveWishSelection';

const REFRESH_MS = 30_000;

export default function LiveWishes({ apiUrl, eventId }) {
  const api = useMemo(() => residentApi(apiUrl, getIdToken, eventId), [apiUrl, eventId]);
  const claimsEnabled = import.meta.env.VITE_ENABLE_LIVE_CLAIMS === 'true';
  const [list, setList] = useState(null);
  const [gift, setGift] = useState(null);
  const [choice, setChoice] = useState(null);
  const [message, setMessage] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const [listError, setListError] = useState('');
  const [blocked, setBlocked] = useState('');
  const claiming = useRef(false);
  const cards = useRef(null);
  const restoreScroll = useRef(null);

  useLayoutEffect(() => {
    restoreScroll.current?.();
    restoreScroll.current = null;
  }, [list]);

  useEffect(() => {
    if (busy) return;
    let pending;
    let timer;

    async function load() {
      if (document.hidden || pending || claiming.current) return;
      const request = new AbortController();
      pending = request;
      try {
        const data = await api.list(request.signal);
        if (request.signal.aborted || claiming.current) return;
        restoreScroll.current = captureWishScroll(cards.current);
        setList(data);
        setListError('');
      } catch (error) {
        if (!request.signal.aborted && !claiming.current) {
          setListError(error.code === 'NOT_A_MEMBER' ? 'Join this event before browsing wishes.' : error.message);
        }
      } finally {
        if (pending === request) pending = undefined;
      }
    }

    function syncVisibility() {
      window.clearInterval(timer);
      pending?.abort();
      pending = undefined;
      if (!document.hidden) {
        load();
        timer = window.setInterval(load, REFRESH_MS);
      }
    }

    syncVisibility();
    document.addEventListener('visibilitychange', syncVisibility);
    return () => {
      document.removeEventListener('visibilitychange', syncVisibility);
      window.clearInterval(timer);
      pending?.abort();
    };
  }, [api, refresh, busy]);

  const invalidChoice = list ? selectionChange(choice, list) : null;
  useEffect(() => {
    if (invalidChoice) {
      setChoice(null);
      setMessage(invalidChoice);
    }
  }, [invalidChoice]);

  function reload() {
    setChoice(null);
    setRefresh(value => value + 1);
  }

  async function confirm() {
    if (!claimsEnabled || !choice || !list || invalidChoice || blocked || listError || claiming.current || list.closed) return;
    claiming.current = true;
    setBusy(true);
    setMessage('');
    try {
      setGift(await api.claim(choice.staffId, choice.wishId, choice.price));
      setChoice(null);
    } catch (error) {
      const blockMessage = claimBlockMessage(error.code);
      if (blockMessage) {
        setBlocked(blockMessage);
        reload();
      } else if (['ALREADY_TAKEN', 'PICKING_CLOSED', 'WISH_NOT_FOUND', 'STAFF_NOT_FOUND', 'CONFLICT', 'OVER_BUDGET'].includes(error.code)) {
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
      <Notice type="error">{blocked || message}</Notice>
      {blocked && !list?.closed && <div><button type="button" className="button" onClick={() => { setBlocked(''); reload(); }}>Refresh and choose again</button></div>}
      {listError && <Notice type="error">{listError} <button type="button" className="link-button" disabled={busy} onClick={() => { setListError(''); reload(); }}>Retry list</button></Notice>}
      {!list && !listError && <p role="status">Loading wishes from AWS…</p>}
      {list && <>
        <p>{list.closed ? 'Gift selection has closed.' : `${list.staff.length} available · Budget up to ${rupees(list.budget)}`}</p>
        {!list.closed && !list.staff.length && <p>No open wishes fit your budget right now.</p>}
        {!claimsEnabled && <p>Live claiming isn’t enabled yet.</p>}
        {!list.closed && <div className="stack" ref={cards}>{list.staff.map(staff => (
          <article className="card stack" key={staff.staffId} data-wish-staff>
            <div><h3>{staff.displayName}</h3><p className="muted">{staff.role}</p></div>
            {staff.wishes.map(wish => (
              <div className="row" key={wish.wishId}>
                <span>{wish.title} · <span aria-label={`Approximately ${rupees(wish.price)}`}>~{wish.price.toLocaleString('en-IN')}</span>{wish.note && ` · ${wish.note}`}</span>
                {claimsEnabled && <button className="button button-small" disabled={busy || Boolean(blocked || listError)} onClick={() => {
                  setMessage('');
                  setChoice({ staffId: staff.staffId, name: staff.displayName, ...wish });
                }}>Choose</button>}
              </div>
            ))}
          </article>
        ))}</div>}
        {choice && !invalidChoice && !list.closed && <section className="card stack" aria-labelledby="confirm-live-heading">
          <h3 id="confirm-live-heading">Confirm your gift</h3>
          <p>{choice.title} for {choice.name} at {rupees(choice.price)}.</p>
          <div className="row">
            <button className="button button-primary" disabled={busy || Boolean(blocked || listError)} onClick={confirm}>{busy ? 'Claiming…' : 'Confirm gift'}</button>
            <button className="button" disabled={busy} onClick={() => setChoice(null)}>Cancel</button>
          </div>
        </section>}
      </>}
    </section>
  );
}
