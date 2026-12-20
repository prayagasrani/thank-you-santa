import { createContext, useContext, useEffect, useState } from 'react';
import { fetchAuthSession, signOut as cognitoSignOut } from 'aws-amplify/auth';
import { useNavigate } from 'react-router-dom';
import { api } from '../api';
import { cognitoEnabled } from './cognito';
import AccountAccess from './AccountAccess';

const AuthContext = createContext(null);
export const useAuth = () => useContext(AuthContext);

async function readAccount() {
  const { tokens } = await fetchAuthSession();
  const profile = tokens?.idToken?.payload;
  if (!profile) return null;
  const name = typeof profile.name === 'string' ? profile.name.trim() : '';
  return { id: typeof profile.sub === 'string' ? profile.sub : null, name: name || (typeof profile.email === 'string' ? profile.email : 'Participant') };
}

export default function AuthProvider({ children }) {
  const [account, setAccount] = useState(undefined);
  const navigate = useNavigate();

  useEffect(() => {
    if (!cognitoEnabled) return;
    let active = true;
    // Choose a mock event role anew on reload; never inherit a demo login.
    async function restore() {
      try {
        await api.signOut();
        const restored = await readAccount();
        if (active) setAccount(restored);
      } catch {
        if (active) setAccount(null);
      }
    }
    restore();
    return () => { active = false; };
  }, []);

  async function signedIn() {
    await api.signOut();
    setAccount(await readAccount());
  }

  async function signOut() {
    if (cognitoEnabled) await cognitoSignOut();
    await api.signOut();
    setAccount(null);
    navigate('/', { replace: true });
  }

  if (cognitoEnabled && account === undefined) return <main className="container" role="status">Checking your sign-in…</main>;
  if (cognitoEnabled && !account) return <AccountAccess onSignedIn={signedIn} />;

  return <AuthContext.Provider value={{ account, signOut }}>{children}</AuthContext.Provider>;
}
