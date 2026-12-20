import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { api } from '../api';

// Sends people back to sign-in if they aren't signed in with the right role.
export default function RequireRole({ role }) {
  const location = useLocation();
  const session = api.getSession();
  if (!session || session.role !== role) {
    return <Navigate to="/" replace state={{ returnRole: role, returnPath: location.pathname, returnSearch: location.search }} />;
  }
  return <Outlet />;
}
