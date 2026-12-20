import { useRef, useEffect } from 'react';
import { rupees } from '../utils/format';

// One staff member on the resident wish list, with their wishes to choose from.
export default function StaffWishCard({ staff, selectedWishId, onSelect, onClaim, busy, disabled }) {
  const selected = staff.wishes.find(wish => wish.wishId === selectedWishId);
  const dialog = useRef(null);

  useEffect(() => {
    if ((!selected || disabled) && dialog.current.open) dialog.current.close();
  }, [selected, disabled]);

  function confirm() {
    if (!selected || busy || disabled) return;
    dialog.current.close();
    onClaim(selected.wishId);
  }

  return (
    <article className="card">
      <div className="card-head">
        <h3>{staff.displayName}</h3>
      </div>

      <fieldset className="wish-options" disabled={disabled || busy}>
        <legend className="sr-only">Choose a wish for {staff.displayName}</legend>
        {staff.wishes.map((wish) => (
          <label key={wish.wishId} className="wish-option">
            <input
              type="radio"
              name={`wish-${staff.staffId}`}
              value={wish.wishId}
              checked={selectedWishId === wish.wishId}
              onChange={() => onSelect(wish)}
            />
            <span className="wish-item">{wish.title}</span>
            <span className="wish-price">
              <span aria-hidden="true">~{wish.price.toLocaleString('en-IN')}</span>
              <span className="sr-only">About {rupees(wish.price)}</span>
            </span>
          </label>
        ))}
      </fieldset>

      <button className="button button-primary" onClick={() => dialog.current.showModal()} disabled={!selected || disabled || busy}>
        {busy ? 'Claiming…' : 'I’ll get this one'}
      </button>

      <dialog ref={dialog} className="card claim-dialog" aria-labelledby={`confirm-${staff.staffId}`}>
        <h2 id={`confirm-${staff.staffId}`}>Confirm your gift</h2>
        <p><strong>{selected?.title}</strong> for <strong>{staff.displayName}</strong></p>
        {staff.role && <p className="muted">{staff.role}</p>}
        {selected?.note && <p className="muted">{selected.note}</p>}
        {selected && <p>Estimated price: <strong>{rupees(selected.price)}</strong></p>}
        <p>Please drop the gift off at reception within 48 hours.</p>
        <div className="row">
          <button type="button" className="button" onClick={() => dialog.current.close()}>Cancel</button>
          <button type="button" className="button button-primary" onClick={confirm} disabled={!selected || disabled || busy}>Confirm gift</button>
        </div>
      </dialog>
    </article>
  );
}
