import { Link, Navigate, Route, Routes } from 'react-router-dom';
import Layout from './components/Layout';
import RequireRole from './components/RequireRole';
import SignIn from './pages/SignIn';
import AddStaff from './pages/organizer/AddStaff';
import EventSettings from './pages/organizer/EventSettings';

function ResidentHome() {
  return (
    <section className="card stack">
      <h1>Resident home</h1>
      <p>You’re signed in for the demo. The wish list and gift claims are coming next.</p>
    </section>
  );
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
        <Route path="/" element={<SignIn />} />
        <Route element={<RequireRole role="resident" />}>
          <Route path="/resident" element={<ResidentHome />} />
        </Route>
        <Route element={<RequireRole role="organizer" />}>
          <Route path="/organizer" element={<OrganizerHome />} />
          <Route path="/organizer/event" element={<EventSettings />} />
          <Route path="/organizer/staff/new" element={<AddStaff />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
