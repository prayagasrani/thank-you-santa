import { useEffect, useState } from 'react';

export function SnowControl() {
  const [snow, setSnow] = useState(() => {
    try { return localStorage.getItem('tys-snow') !== 'off'; }
    catch { return true; }
  });

  useEffect(() => {
    try { localStorage.setItem('tys-snow', snow ? 'on' : 'off'); }
    catch { /* Keep the preference for this session. */ }
  }, [snow]);

  return (
    <button className="snow-switch" type="button" aria-pressed={snow}
      aria-label="Snow" onClick={() => setSnow(!snow)}>
      <span aria-hidden="true">❄</span>
    </button>
  );
}

export default function WinterScene() {
  return (
    <div className="landscape" aria-hidden="true">
      <svg viewBox="0 0 1440 600" preserveAspectRatio="none">
        <defs>
          <g id="fir">
            <path d="M0 0 -28 70 -17 65 -41 114 -26 108 -54 162H54L26 108 41 114 17 65 28 70Z" />
            <path fill="#f7fcf9" d="M0 0 -22 55 0 40 19 49Z M-17 65 -34 100 0 85 30 96 17 65 0 76Z M-26 108 -46 146 0 130 43 142 26 108 0 121Z" />
          </g>
        </defs>
        <path fill="#b7d6d0" d="M0 144Q335 400 760 232T1440 170V600H0Z" />
        {Array.from({length: 25}, (_, i) => (
          <use key={i} href="#fir" fill="#85b2aa" transform={`translate(${i*60} ${134 + i*53%96}) scale(.95 1.3)`} />
        ))}
        <path fill="#e7f3ef" d="M0 305Q320 425 760 330T1440 308V600H0Z" />
        {[0, 1440].map(x => (
          <g key={x} transform={`translate(${x} 0) scale(${x ? -1 : 1} 1)`}>
            <use href="#fir" fill="#598f85" transform="translate(145 244) scale(1.1 1.4)" />
            <use href="#fir" fill="#356f65" transform="translate(26 94) scale(1.9 2.4)" />
            <use href="#fir" fill="#4a8277" transform="translate(87 325) scale(1.2 1.3)" />
          </g>
        ))}
        <path fill="#fbfcf6" d="M0 452Q355 508 753 461T1440 466V600H0Z" />
        <path fill="#dcedeb" d="M0 509Q480 638 1010 521T1440 542V600H0Z" />
      </svg>
      <svg className="tree-lights" viewBox="0 0 1440 600" preserveAspectRatio="none">
        {[0, 1440].map(edge => (
          <g key={edge} transform={`translate(${edge} 0) scale(${edge ? -1 : 1} 1)`}>
            {[0, 1, 2, 3].map(row => (
              <g key={row} transform={`translate(26 ${189 + row * 74})`}>
                {Array.from({ length: 5 + 2 * row }, (_, i) => {
                  const x = (i - 2 - row) * 15;
                  const y = 17 * Math.cos(x / (20 + 10 * row));
                  return <circle key={i} cx={x} cy={y} r="2.6" fill={['#ffd784', '#f98871', '#fff0ba'][i % 3]} />;
                })}
              </g>
            ))}
          </g>
        ))}
      </svg>
      <div className="flakes">
        {Array.from({length: 104}, (_, i) => (
          <i key={i} style={{
            left: (i * 37 % 101) + '%', top: (i * 61 % 103) + '%',
            width: 2 + i % 5, animationDuration: 12 + i % 11 + 's',
            animationDelay: -((i * 7.37) % (12 + i % 11)) + 's',
          }} />
        ))}
      </div>
    </div>
  );
}
