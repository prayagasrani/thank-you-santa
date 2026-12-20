import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../../api';
import Notice from '../../components/Notice';
import StaffWishCard from '../../components/StaffWishCard';
import { rupees } from '../../utils/format';

export default function WishList() {
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [myGift, setMyGift] = useState(null);
  const [selected, setSelected] = useState({}); // staffId -> wishId
  const [busyId, setBusyId] = useState(null);
  const [notice, setNotice] = useState(null);

  const load = useCallback(async () => {
    try {
      const [list, gift] = await Promise.all([api.listWishes(), api.getMyGift()]);
      setData(list);
      setMyGift(gift);
    } catch (e) {
      setNotice({ type: 'error', text: e.message });
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function claim(staff) {
    const wishId = selected[staff.id] ?? staff.wishes[0].id;
    setBusyId(staff.id);
    setNotice(null);
    try {
      await api.claimWish(staff.id, wishId);
      navigate('/resident/my-gift');
    } catch (e) {
      setNotice({ type: 'error', text: e.message });
      await load();
      setBusyId(null);
    }
  }

  if (!data) {
    return notice ? <Notice type={notice.type}>{notice.text}</Notice> : <p className="muted">Loading wishes…</p>;
  }

  return (
    <div className="stack">
      <div className="page-head">
        <h1>Staff wish list</h1>
        <p>{myGift ? 'You already have a gift. You can still browse open wishes.' :
          data.budget === 1500 ? 'Choose one gift from any price range.' :
          `Choose one gift up to ${rupees(data.budget)}.`}</p>
      </div>

      {myGift && (
        <Notice type="success">
          {myGift.status === 'received' ? 'Reception has received' : 'You’re getting'} <strong>{myGift.wish.item}</strong> for {myGift.staffName}.{' '}
          <Link to="/resident/my-gift">View my gift</Link>
        </Notice>
      )}
      {notice && (
        <Notice type={notice.type} onClose={() => setNotice(null)}>
          {notice.text}
        </Notice>
      )}

      {data.staff.length === 0 ? (
        <div className="card empty">
          <div className="big">🎉</div>
          <p>{data.hiddenCount > 0 ? 'No open wishes fit your budget right now.' : 'There are no open wishes right now.'}</p>
        </div>
      ) : (
        <div className="wish-grid">
          {data.staff.map((s) => (
            <StaffWishCard
              key={s.id}
              staff={s}
              selectedWishId={selected[s.id] ?? s.wishes[0].id}
              onSelect={(wishId) => setSelected({ ...selected, [s.id]: wishId })}
              onClaim={() => claim(s)}
              busy={busyId === s.id}
              disabled={Boolean(myGift) || (busyId !== null && busyId !== s.id)}
            />
          ))}
        </div>
      )}

      {data.hiddenCount > 0 && (
        <p className="muted">
          {data.hiddenCount} more {data.hiddenCount === 1 ? 'person needs' : 'people need'} a gift above your budget. The
          organizer may group residents together for those.
        </p>
      )}
    </div>
  );
}
