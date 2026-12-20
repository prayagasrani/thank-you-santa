import { Link, Navigate, Route, Routes } from 'react-router-dom';
import { api } from './api';
import { rupees } from './utils/format';
import Layout from './components/Layout';
import RequireRole from './components/RequireRole';
import SignIn from './pages/SignIn';
import Dashboard from './pages/organizer/Dashboard';
import AddStaff from './pages/organizer/AddStaff';
import EventSettings from './pages/organizer/EventSettings';
import CreateEvent, { liveEventEnabled } from './pages/organizer/CreateEvent';

import ChristmasVillage from './components/ChristmasVillage';
import WishList from './pages/resident/WishList';
import MyGift from './pages/resident/MyGift';
import MyEvents from './pages/MyEvents';
import JoinEvent from './pages/resident/JoinEvent';
import FlatInvites from './pages/organizer/FlatInvites';
import MarkReceived from './pages/organizer/MarkReceived';
import AddWish from './pages/organizer/AddWish';
import LiveDashboard, { liveDashboardEnabled } from './pages/organizer/LiveDashboard';

function OrganizerHome() {
  return (
    <section className="card winter-banner">
        <ChristmasVillage />
      <h1>Organizer setup</h1>
      <p>{liveEventEnabled ? 'Create a real event on AWS or use an existing event ID to add staff and their initial wishes.' : 'Set up the demo event and record gift wishes from staff who have agreed to take part.'}</p>
      <div className="row">
        <Link className="button" to="/organizer/event">{liveEventEnabled ? 'Create event' : 'Event settings'}</Link>
        <Link className="button" to="/organizer/staff/new">{liveEventEnabled ? 'Add staff and wishes on AWS' : 'Add staff and wishes'}</Link>
        {liveEventEnabled && (
          <>
            <Link className="button" to="/organizer/invites">Issue a flat invite</Link>
            <Link className="button" to="/organizer/received">Mark gift received</Link>
            <Link className="button" to="/organizer/wishes/new">Add another wish</Link>
            {liveDashboardEnabled && <Link className="button" to="/organizer/dashboard">Live dashboard</Link>}
          </>
        )}
      </div>
    </section>
  );
}

function ResidentHome() {
  const { user } = api.getSession();
  return (
    <>
      <section className="card winter-banner">
        <ChristmasVillage />
        <h2>Welcome, {user.name}</h2>
        <p>Flat {user.flat} · Budget {rupees(user.budget)}</p>
      </section>
      <WishList />
    </>
  );
}

export default function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route path="/" element={<SignIn />} />
        <Route path="/events" element={<MyEvents />} />
        <Route path="/join/:eventId" element={<JoinEvent />} />
        <Route path="/resident/my-gift" element={<MyGift />} />
        <Route element={<RequireRole role="resident" />}>
          <Route path="/resident" element={<ResidentHome />} />
        </Route>
        <Route element={<RequireRole role="organizer" />}>
          <Route path="/organizer" element={liveEventEnabled ? <OrganizerHome /> : <Dashboard />} />
          <Route path="/organizer/event" element={liveEventEnabled ? <CreateEvent /> : <EventSettings />} />
          <Route path="/organizer/staff/new" element={<AddStaff />} />
          <Route path="/organizer/wishes/new" element={<AddWish />} />
          <Route path="/organizer/invites" element={<FlatInvites />} />
          <Route path="/organizer/received" element={<MarkReceived />} />
          <Route path="/organizer/dashboard" element={<LiveDashboard />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
