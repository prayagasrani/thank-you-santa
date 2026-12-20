import WinterScene, { SnowControl } from './WinterScene';

export default function AppShell({ role, navigation, footer, landing, children }) {
  return (
    <div className="app" data-role={role}>
      <WinterScene />
      <header className="topbar">
        <div className="topbar-inner">
          <span className="brand"><svg width="36" height="36" viewBox="0 0 36 36" aria-hidden="true">
            <path d="M5 15h26v17H5z" fill="#bc3343"/>
            <path d="M3 11h30v7H3z" fill="#de5054"/>
            <path d="M18 11C-1 11 10 -6 18 11C26 -6 37 11 18 11Z" fill="none" stroke="#966220" strokeWidth="2"/>
            <path d="M16 11h4v21h-4z" fill="#ffdb88"/>
          </svg> Thank-You Santa</span>
          <SnowControl />
          {navigation}
        </div>
      </header>

      <main className={landing ? 'container landing' : 'container'}>
        {children}
      </main>
      {footer}
    </div>
  );
}
