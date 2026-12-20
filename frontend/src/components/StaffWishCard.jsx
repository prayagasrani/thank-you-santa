import { rupees } from '../utils/format';

// One staff member on the resident wish list, with their wishes to choose from.
export default function StaffWishCard({ staff, selectedWishId, onSelect, onClaim, busy, disabled, children }) {
  return (
    <article className="card wish-card" data-wish-staff>
      <div className="card-head">
        <span className="avatar" aria-hidden="true">{staff.name[0]}</span>
        <div>
          <h2>{staff.name}</h2>
          <p className="muted">{staff.role}</p>
        </div>
        <svg className="holly" viewBox="0 0 48 36" aria-hidden="true">
          <path d="M20 25Q18 16 25 13Q23 6 29 1Q31 9 38 9Q32 14 35 20Q27 19 20 25" fill="#216651" />
          <path d="M19 26Q10 28 9 21Q3 21 1 13Q8 16 12 10Q14 17 20 16Z" fill="#48866a" />
          <path d="M6 16L20 26L30 8" fill="none" stroke="#abd1a3" />
          <circle cx="17" cy="28" r="4" fill="#aa2339" />
          <circle cx="25" cy="27" r="4" fill="#c43244" />
          <circle cx="20" cy="21" r="4" fill="#db4952" />
        </svg>
      </div>

      <fieldset className="wish-options" disabled={disabled || busy}>
        <legend className="sr-only">Choose a wish for {staff.name}</legend>
        {staff.wishes.map((wish) => (
          <label key={wish.id} className="wish-option">
            <input
              type="radio"
              name={`wish-${staff.id}`}
              value={wish.id}
              checked={selectedWishId === wish.id}
              onChange={() => onSelect(wish.id)}
            />
            <span className="wish-item">{wish.item}{wish.note && <small className="wish-note">{wish.note}</small>}</span>
            <span className="wish-price">{wish.approximate && "≈ "}{rupees(wish.price)}</span>
          </label>
        ))}
      </fieldset>

      {onClaim ? (
        <button className="button button-primary" onClick={onClaim} disabled={disabled || busy}>
          {busy ? 'Claiming…' : 'I’ll get this one'}
        </button>
      ) : children}
    </article>
  );
}
