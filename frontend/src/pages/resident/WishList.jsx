import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../../api';
import { captureScrollAnchor } from '../../utils/scrollAnchor';
import { rupees } from '../../utils/format';
import Notice from '../../components/Notice';
import StaffWishCard from '../../components/StaffWishCard';

const REFRESH_MS = 30_000;

function refreshView(previous, data, myGift) {
  const selected = {};
  const unavailable = [];
  for (const [staffId, choice] of Object.entries(previous.selected)) {
    const staff = data.staff.find(person => person.staffId === staffId);
    if (staff?.wishes.some(wish => wish.wishId === choice.wishId)) {
      selected[staffId] = choice;
    } else if (!myGift) {
      unavailable.push(`${choice.title} for ${choice.name}`);
    }
  }
  return {
    data, myGift, selected: myGift ? {} : selected,
    missing: myGift ? [] : [...previous.missing, ...unavailable],
  };
}

export default function WishList() {
  const navigate = useNavigate();
  const [view, setView] = useState({ selected: {}, missing: [] });
  const { data, myGift, selected, missing } = view;
  const [busyId, setBusyId] = useState(null);
  const [notice, setNotice] = useState(null);
  const claiming = useRef(false);
  const cards = useRef(null);
  const restoreScroll = useRef(null);

  useLayoutEffect(() => {
    restoreScroll.current?.();
    restoreScroll.current = null;
  }, [data]);

  useEffect(() => {
    if (busyId !== null) return;
    let timer;
    let pending;

    async function load() {
      if (document.hidden || pending || claiming.current) return;
      const request = {};
      pending = request;
      try {
        const [list, gift] = await Promise.all([api.listWishes(), api.getMyGift()]);
        if (pending !== request || claiming.current) return;
        restoreScroll.current = captureScrollAnchor(cards.current);
        setView(previous => refreshView(previous, list, gift));
        setNotice(previous => previous?.refreshError || gift ? null : previous);
      } catch (e) {
        if (pending === request) setNotice(previous => previous ?? { text: e.message, refreshError: true });
      } finally {
        if (pending === request) pending = null;
      }
    }

    function pause() {
      window.clearInterval(timer);
      pending = null; // Ignore responses started before the tab was hidden.
    }

    function syncVisibility() {
      pause();
      if (!document.hidden) {
        load();
        timer = window.setInterval(load, REFRESH_MS);
      }
    }

    syncVisibility();
    document.addEventListener('visibilitychange', syncVisibility);
    return () => {
      pause();
      document.removeEventListener('visibilitychange', syncVisibility);
    };
  }, [busyId]);

  function select(staff, wish) {
    const choice = { wishId: wish.wishId, title: wish.title, name: staff.displayName };
    setView(previous => ({
      ...previous, missing: [], selected: { ...previous.selected, [staff.staffId]: choice },
    }));
    setNotice(null);
  }

  async function claim(staff, wishId) {
    if (claiming.current || myGift || selected[staff.staffId]?.wishId !== wishId) return;
    claiming.current = true;
    setBusyId(staff.staffId);
    setNotice(null);
    try {
      await api.claimWish(staff.staffId, wishId);
      navigate('/resident/my-gift');
    } catch (e) {
      if (e.code === 'ALREADY_TAKEN') {
        setView(previous => {
          const choices = { ...previous.selected };
          delete choices[staff.staffId];
          return { ...previous, selected: choices };
        });
      }
      const text = e.code === 'ALREADY_TAKEN'
        ? `Someone just picked ${staff.displayName}. Please choose another gift.`
        : e.message;
      setNotice({ text });
      claiming.current = false;
      setBusyId(null);
    }
  }

  if (!data) {
    return notice ? <Notice type="error">{notice.text}</Notice> : <p className="muted">Loading wishes…</p>;
  }

  return (
    <div className="stack">
      <div className="page-head">
        <h1>Who needs a gift</h1>
        {!data.closed && (
          <p role="status">
            <strong>{data.staff.length} staff {data.staff.length === 1 ? 'member' : 'members'} available</strong>
            {' '}within your {rupees(data.budget)} budget.
          </p>
        )}
      </div>

      {myGift && (
        <Notice type="success">
          You’re getting <strong>{myGift.wish.item}</strong> for {myGift.staffName}.{' '}
          <Link to="/resident/my-gift">See drop-off details</Link>
        </Notice>
      )}
      {missing.length > 0 && (
        <Notice type="warn" onClose={() => setView(previous => ({ ...previous, missing: [] }))}>
          No longer available: {missing.join(', ')}. Please choose another gift.
        </Notice>
      )}
      {notice && (
        <Notice type="error" onClose={() => setNotice(null)}>
          {notice.text}
        </Notice>
      )}

      {!myGift && !data.closed && data.staff.length === 0 && (
        <section className="card empty" aria-live="polite">
          <h2>No gifts available within your budget</h2>
          <p>This list refreshes automatically every 30 seconds.</p>
        </section>
      )}
      {data.closed && !myGift && <Notice type="warn">Gift selection has closed.</Notice>}
      {data.staff.length > 0 && (
        <div className="stack" ref={cards}>
          {data.staff.map((s) => (
            <StaffWishCard
              key={s.staffId}
              staff={s}
              selectedWishId={selected[s.staffId]?.wishId}
              onSelect={wish => select(s, wish)}
              onClaim={(wishId) => claim(s, wishId)}
              busy={busyId === s.staffId}
              disabled={Boolean(myGift) || (busyId !== null && busyId !== s.staffId)}
            />
          ))}
        </div>
      )}

    </div>
  );
}
