import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { api, isMock } from '../api';
import { useAuth } from '../auth/AuthProvider';
import { myEventsEnabled } from '../api/myEvents';
import AppShell from './AppShell';
import { cognitoEnabled } from '../auth/cognito';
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
    <AppShell role={session?.role} landing={pathname === '/'} navigation={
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
    } footer={isMock && !cognitoEnabled && <footer className="footer">Demo mode: data is stored in this browser only.</footer>}>
      <Notice type="error" onClose={() => setError(null)}>{error}</Notice>
      <Outlet />
    </AppShell>
  );
}
