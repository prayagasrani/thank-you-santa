// A small illustration in the open sky above the dashboard.
export default function Sleigh() {
  return (
    <svg className="sleigh" viewBox="0 0 360 124" aria-hidden="true">
      <defs>
        <g id="flying-deer" fill="#bd926b">
          <path d="M4 0Q-4 -2 -5 -9L5 -5Q13 -10 29 -6Q38 -5 42 -19L38 -24L46 -22Q52 -26 57 -21L66 -19Q66 -12 54 -13L47 3Q42 12 26 7L12 8Z"/>
          <g fill="none" strokeLinecap="round" strokeLinejoin="round">
            <path stroke="#bd926b" strokeWidth="4" d="M8 1L-1 9L-16 10M15 3L8 14L-2 20M38 5L50 8L60 18M43 2L55 2L68 7"/>
            <path stroke="#e3c299" strokeWidth="2" d="M49 -22Q36 -31 33 -40M41 -29L31 -31M44 -27L43 -39M49 -23L54 -36L51 -41M53 -32L60 -37"/>
            <path stroke="#b53940" strokeWidth="4" d="M40 -12L50 -7"/>
          </g>
          <circle cx="49" cy="-5" r="2.5" fill="#ffda83"/>
          <circle cx="55" cy="-19" r="1.3" fill="#162737"/>
        </g>
      </defs>
      <g>
        <path d="M91 55Q139 92 208 56Q249 78 307 55" stroke="#e7ba75" strokeWidth="1.5" fill="none"/>
        <use href="#flying-deer" x="163" y="65"/>
        <use href="#flying-deer" x="262" y="64"/>
        <circle cx="328" cy="45" r="3" fill="#ff6756"/>
        <path d="M35 63Q23 47 48 35L42 26L59 29L54 36Q76 45 64 64" fill="#a0774c"/>
        <path d="M58 65Q56 42 72 38L85 42L100 51L96 57L84 54L95 70Z" fill="#c44046"/>
        <circle cx="78" cy="33" r="10" fill="#efb38b"/>
        <path d="M68 31Q52 32 56 18L67 22Q80 8 87 28Z" fill="#dc5050"/>
        <path d="M67 30L87 27" stroke="#fff3d6" strokeWidth="5" strokeLinecap="round"/>
        <circle cx="55" cy="19" r="3.5" fill="#fff3d6"/>
        <path d="M71 32Q78 41 89 34Q91 44 84 52Q68 46 71 32" fill="#fff3d6"/>
        <path d="M24 54Q79 79 111 56Q109 81 89 81H50Q34 81 24 54" fill="#a52d40" stroke="#edbc70" strokeWidth="2.5"/>
        <path d="M53 81L49 88M92 81L96 88M29 88H103Q123 88 119 76Q116 72 113 77" fill="none" stroke="#edbc70" strokeWidth="3" strokeLinecap="round"/>
      </g>
    </svg>
  );
}

export function Moon() {
  return (
    <svg className="dashboard-moon" viewBox="0 0 360 124" aria-hidden="true">
      <circle cx="265" cy="59" r="56" fill="#ffe6a6" opacity=".06"/>
      <circle cx="265" cy="59" r="46" fill="#ffe6a6" opacity=".12"/>
      <circle cx="265" cy="59" r="38" fill="#efdba9"/>
      {[[18,76],[45,40],[133,48],[225,17],[331,79],[207,103]].map(([x,y]) => (
        <path key={x} transform={`translate(${x} ${y})`} d="M0 -5L1 -1L4 0L1 1L0 5L-1 1L-4 0L-1 -1Z" fill="#ffdb93"/>
      ))}
    </svg>
  );
}
