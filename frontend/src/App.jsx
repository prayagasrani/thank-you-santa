import { useState } from 'react';
import { Link, Navigate, Outlet, Route, Routes, useNavigate } from 'react-router-dom';
import { api } from './api';
import Layout from './components/Layout';
import Notice from './components/Notice';
import AddStaff from './pages/organizer/AddStaff';
import EventSettings from './pages/organizer/EventSettings';

function DemoEntry() {
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  async function enter() {
    setBusy(true);
    setError(null);
    try {
      await api.signIn({ role: 'organizer' });
      navigate('/organizer');
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <section className="card stack">
      <h1>Thank-You Santa</h1>
      <p>Try the organizer forms with sample data. Changes are saved in this browser only.</p>
      <Notice type="error">{error}</Notice>
      <div><button type="button" className="button button-primary" disabled={busy} onClick={enter}>
        {busy ? 'Opening…' : 'Continue as demo organizer'}
      </button></div>
    </section>
  );
}

function RequireDemoOrganizer() {
  return api.getSession()?.role === 'organizer' ? <Outlet /> : <Navigate to="/" replace />;
}

function OrganizerHome() {
  return (
    <section className="card stack">
      <h1>Organizer setup</h1>
      <p>Set up the demo event and record gift wishes from staff who have agreed to take part.</p>
      <div className="row">
        <Link className="button" to="/organizer/event">Event settings</Link>
        <Link className="button" to="/organizer/staff/new">Add staff and wishes</Link>
      </div>
    </section>
  );
}

export default function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route path="/" element={<DemoEntry />} />
        <Route element={<RequireDemoOrganizer />}>
          <Route path="/organizer" element={<OrganizerHome />} />
          <Route path="/organizer/event" element={<EventSettings />} />
          <Route path="/organizer/staff/new" element={<AddStaff />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
