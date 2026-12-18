import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { api, isMock } from '../api';

export default function Layout() {
  useLocation(); // re-render on navigation so the header reflects the current session
  const navigate = useNavigate();
  const session = api.getSession();

  async function handleSignOut() {
    await api.signOut();
    navigate('/');
  }

  return (
    <div className="app">
      <header className="topbar">
        <div className="topbar-inner">
          <span className="brand">🎁 Thank-You Santa</span>
          <nav className="nav" aria-label="Main navigation">
              {session && (session.role === 'resident' ? (
                <>
                  <NavLink to="/resident" end>Resident home</NavLink>
                </>
              ) : (
                <>
                  <NavLink to="/organizer" end>Dashboard</NavLink>
                  <NavLink to="/organizer/staff/new">Add staff</NavLink>
                  <NavLink to="/organizer/event">Event</NavLink>
                </>
              ))}
              {session && (
                <button className="link-button" onClick={handleSignOut}>
                  Sign out{session.role === 'resident' ? ` (${session.user.name}, ${session.user.flat})` : ''}
                </button>
              )}
            </nav>
        </div>
      </header>

      <main className="container">
        <Outlet />
      </main>

      {isMock && <footer className="footer">Demo mode: data is stored in this browser only.</footer>}
    </div>
  );
}
