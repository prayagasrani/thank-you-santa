import { Outlet } from 'react-router-dom';

export default function Layout() {
  return (
    <div className="app">
      <header className="topbar">
        <div className="topbar-inner">
          <span className="brand">🎁 Thank-You Santa</span>
        </div>
      </header>

      <main className="container">
        <Outlet />
      </main>
    </div>
  );
}
