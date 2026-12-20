import { useState } from 'react';
import ChristmasVillage from './ChristmasVillage';

export default function Postcard() {
  const [lit, setLit] = useState(true);
  return (
    <section className="postcard" data-lit={lit}>
      <svg className="ornaments" viewBox="0 0 480 92" aria-hidden="true">
        {[35, 65, 415, 445].map((x, i) => (
          <g key={x} transform={`translate(${x} ${[64, 32, 39, 71][i]})`}>
            <path d="M0 -80V-8" stroke="#dcb978" />
            {i === 1 || i === 2 ? (
              <path d="M0 -11Q1 -1 8 0Q1 1 0 11Q-1 1 -8 0Q-1 -1 0 -11" fill="#ffe0a0" />
            ) : (
              <>
                <rect x="-4" y="-15" width="8" height="6" rx="1" fill="#e0b569" />
                <circle r="12" fill="#bd3946" />
                <path d="M-12 0L-8 3 -4 -2 0 3 4 -2 8 3 12 0" stroke="#ffdf97" strokeWidth="2" fill="none" />
                <path d="M-8 -5l3 -2" stroke="#ffb9a6" strokeWidth="2" strokeLinecap="round" />
              </>
            )}
          </g>
        ))}
      </svg>
      <div className="kicker">Community gift exchange</div>
      <h1>A little Christmas <em>thank you.</em></h1>
      <p>Choose a gift from the wish list of someone who keeps your building running.</p>
      <button type="button" className="tree-switch" aria-pressed={lit} aria-label="Town lights"
        onClick={() => setLit(!lit)}>
        <span aria-hidden="true">✦</span> {lit ? 'Turn off the lights' : 'Light up the town'}
      </button>
      <ChristmasVillage />
    </section>
  );
}
