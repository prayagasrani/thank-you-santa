import { Navigate, Outlet } from 'react-router-dom';
import { api } from '../api';

// Sends people back to sign-in if they aren't signed in with the right role.
export default function RequireRole({ role }) {
  const session = api.getSession();
  if (!session || session.role !== role) return <Navigate to="/" replace />;
  return <Outlet />;
}
