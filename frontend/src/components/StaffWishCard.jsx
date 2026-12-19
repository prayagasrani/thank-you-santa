import { rupees } from '../utils/format';

// One staff member on the resident wish list, with their wishes to choose from.
export default function StaffWishCard({ staff, selectedWishId, onSelect, onClaim, busy, disabled }) {
  return (
    <article className="card">
      <div className="card-head">
        <span className="avatar" aria-hidden="true">🎅</span>
        <div>
          <h3>{staff.name}</h3>
          <p className="muted">{staff.role}</p>
        </div>
      </div>

      <fieldset className="wish-options" disabled={disabled || busy}>
        <legend className="sr-only">Choose a wish for {staff.name}</legend>
        {staff.wishes.map((wish) => (
          <label key={wish.id} className={`wish-option ${wish.affordable ? '' : 'wish-unaffordable'}`}>
            <input
              type="radio"
              name={`wish-${staff.id}`}
              value={wish.id}
              checked={selectedWishId === wish.id}
              disabled={!wish.affordable}
              onChange={() => onSelect(wish.id)}
            />
            <span className="wish-item">{wish.item}</span>
            <span className="wish-price">{wish.affordable ? `~${rupees(wish.price)}` : 'Above your budget'}</span>
          </label>
        ))}
      </fieldset>

      <button className="button button-primary" onClick={onClaim} disabled={disabled || busy}>
        {busy ? 'Claiming…' : 'I’ll get this one'}
      </button>
    </article>
  );
}
