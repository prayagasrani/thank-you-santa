import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { api, isMock } from '../api';
import { useAuth } from '../auth/AuthProvider';
import { myEventsEnabled } from '../api/myEvents';
import WinterScene, { SnowControl } from './WinterScene';
import Notice from './Notice';

export default function Layout() {
  const { pathname } = useLocation();
  useEffect(() => { window.scrollTo(0, 0); }, [pathname]);
  const { account, signOut } = useAuth();
  const session = api.getSession();
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  async function handleSignOut() {
    setError(null);
    setBusy(true);
    try {
      await signOut();
    } catch {
      setError('Couldn’t sign out. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="app" data-role={session?.role}>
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
          <nav className="nav" aria-label="Main navigation">
              {account && myEventsEnabled && <NavLink to="/events">My Events</NavLink>}
              {session && !(account && myEventsEnabled) && (session.role === 'resident' ? (
                <>
                  <NavLink to="/resident" end>Wishes</NavLink>
                  <NavLink to="/resident/my-gift">My gift</NavLink>
                </>
              ) : (
                <>
                  <NavLink to="/organizer" end>Dashboard</NavLink>
                  <NavLink to="/organizer/staff/new">Add staff</NavLink>
                  <NavLink to="/organizer/event">Event</NavLink>
                </>
              ))}
              {(account || session) && (
                <button type="button" className="link-button" disabled={busy} onClick={handleSignOut}>
                  {busy ? 'Signing out…' : 'Sign out'}{account ? ` (${account.name})` : session?.role === 'resident' ? ` (${session.user.name}, ${session.user.flat})` : ''}
                </button>
              )}
            </nav>
        </div>
      </header>

      <main className={pathname === '/' ? 'container landing' : 'container'}>
        <Notice type="error" onClose={() => setError(null)}>{error}</Notice>
        <Outlet />
      </main>

      {isMock && <footer className="footer">Demo mode: data is stored in this browser only.</footer>}
    </div>
  );
}
