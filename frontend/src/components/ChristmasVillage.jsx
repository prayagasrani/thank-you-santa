// A snowy neighbourhood, drawn at the same scale on the welcome and gift cards.
function House({ x, y, colour, levels }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <path d="M19 -20v-25h12v35" fill="#963f36" />
      <path d={`M0 0 42 -38 84 0V${levels * 34}H0Z`} fill={colour} />
      <path d="M-6 2 42 -40 90 2" stroke="#eaf7ee" strokeWidth="9" strokeLinecap="round" strokeLinejoin="round" fill="none" />
      <circle className="window" cx="42" cy="-14" r="6" fill="#ffd17a" />
      <circle cx="42" cy="-14" r="8" fill="none" stroke="#104f3b" strokeWidth="5" strokeDasharray="3 1" />
      <path d="M36 -10L48 -5V-10L36 -5Z" fill="#ed3841" />
      {Array.from({ length: levels }, (_, row) => [10, 35, 60].map((left, col) => (
        <g key={row * 3 + col} transform={`translate(${left} ${row * 34 + 5})`}>
          <rect className="window" width="14" height="21" rx="2" fill={(row + col) % 4 === 3 ? '#204547' : '#ffdc92'} />
          <path d="M0 10h14M7 0v21" stroke={colour} strokeWidth="2" />
          <path d="M-2 21h18" stroke="#fff4df" strokeWidth="3" />
        </g>
      )))}
    </g>
  );
}

export default function ChristmasVillage() {
  return (
    <svg className="village" viewBox="0 0 480 260" aria-hidden="true">
      <defs>
        <g id="pine">
          <path d="M0 0 -25 55h10l-21 36h72L15 55h10Z" fill="#135047" />
          <path d="M0 0 -15 34 0 26 14 32Z" fill="#cae4dd" />
        </g>
      </defs>
      <circle cx="85" cy="53" r="30" fill="#ffedba" />
      <circle cx="85" cy="53" r="40" fill="#ffe7a3" opacity=".09" />
      <path d="M0 137Q100 70 215 128T480 96V260H0Z" fill="#407b70" />
      {[0, 45, 135, 176, 285, 345, 397, 463].map((x,i) => <use key={x} href="#pine" x={x} y={65 + i%3 * 19} />)}
      <House x={-17} y={116} levels={4} colour="#b5493f" />
      <House x={76} y={141} levels={3} colour="#d18748" />
      <House x={353} y={110} levels={4} colour="#c65242" />
      <House x={434} y={145} levels={3} colour="#8e3938" />
      <path d="M0 206Q110 183 249 209T480 197V260H0Z" fill="#c1ded9" />
      <path d="M0 224Q120 250 248 218T480 226V260H0Z" fill="#f7faf0" />
      <g transform="translate(248 0)">
        <path d="M0 36 -51 116 -32 112 -80 170 -57 165 -106 220Q0 241 106 220L57 165 80 170 32 112 51 116Z" fill="#083934" />
        {[0,1,2].map(i => (
          <g key={i} transform={`translate(0 ${i*52}) scale(${1+i*.52} 1)`}>
            <path d="M0 37 -50 112Q0 129 50 112Z" fill={['#25816a','#156455','#0d5045'][i]} />
            <path d="M-33 88Q0 118 33 88" fill="none" stroke="#edbb60" strokeWidth="1.6" />
            {[-28,-14,0,14,28].map((x,j) => <circle className="bulb" key={x} cx={x} cy={105-Math.abs(x)*.4} r={j%2 ? 5 : 3.5} transform={`translate(${x} 0) scale(${1/(1+i*.52)} 1) translate(${-x} 0)`} fill={j%2 ? '#ff6652' : '#ffea98'} />)}
          </g>
        ))}
        <path className="star" d="M0 9 7 26 25 27 11 39 15 56 0 46 -15 56 -11 39 -25 27 -7 26Z" fill="#ffda78" />
      </g>
      {[158,201,298,339].map((x,i) => (
        <g key={x} transform={`translate(${x} ${i%2 ? 214 : 201})`}>
          <rect width="39" height="30" rx="2" fill={i%2 ? '#eaa43e' : '#c13938'} />
          <path d="M-2 4h43M19 0v30" stroke="#ffdf95" strokeWidth="6" />
          <path d="M19 0C-6 -20 2 0 19 0S42 -19 19 0" fill="none" stroke="#ffdf95" strokeWidth="3" />
        </g>
      ))}
      {Array.from({length: 65}, (_,i) => <circle key={i} cx={(i*137)%480} cy={(i*i*13+17*i)%225} r={i%3*.6+1} fill="#fff" opacity=".8" />)}
    </svg>
  );
}
