import AppShell from '../components/AppShell';
import Postcard from '../components/Postcard';
import { useState } from 'react';
import { confirmSignUp, resendSignUpCode, signIn, signUp } from 'aws-amplify/auth';
import Notice from '../components/Notice';

const messages = {
  NotAuthorizedException: 'The email or password is incorrect.',
  UserNotFoundException: 'The email or password is incorrect.',
  UsernameExistsException: 'Try signing in with this email. If it isn’t verified yet, you can verify it there.',
  CodeMismatchException: 'That code didn’t match. Check your email and try again.',
  ExpiredCodeException: 'That code expired. Request a new one.',
  LimitExceededException: 'Too many attempts. Please wait and try again.',
  TooManyRequestsException: 'Too many attempts. Please wait and try again.',
  InvalidPasswordException: 'Use at least 8 characters, including a lowercase letter and a number.',
};

export default function AccountAccess({ onSignedIn }) {
  const [mode, setMode] = useState('signin');
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [notice, setNotice] = useState(null);
  const [busy, setBusy] = useState(false);

  const joining = mode === 'signup';
  const verifying = mode === 'verify';

  function changeMode(next) {
    setMode(next);
    setPassword('');
    setCode('');
    setNotice(null);
  }

  async function run(action) {
    setBusy(true);
    setNotice(null);
    try {
      await action();
    } catch (error) {
      setNotice({ type: 'error', text: messages[error.name] || 'Couldn’t complete that request. Please try again.' });
    } finally {
      setBusy(false);
    }
  }

  function verifyEmail(message) {
    changeMode('verify');
    setNotice({ type: 'info', text: message });
  }

  function submit(event) {
    event.preventDefault();
    const username = email.trim();
    run(async () => {
      if (verifying) {
        const result = await confirmSignUp({ username, confirmationCode: code.trim() });
        if (!result.isSignUpComplete) throw new Error('Verification incomplete');
        changeMode('signin');
        setNotice({ type: 'success', text: 'Email verified. Sign in to continue.' });
      } else if (joining) {
        if (!name.trim()) {
          setNotice({ type: 'error', text: 'Enter your name.' });
          return;
        }
        const result = await signUp({ username, password, options: { userAttributes: { email: username, name: name.trim() } } });
        if (result.isSignUpComplete) changeMode('signin');
        else verifyEmail('Enter the verification code sent to your email.');
      } else {
        let result;
        try {
          result = await signIn({ username, password });
        } catch (error) {
          if (error.name !== 'UserNotConfirmedException') throw error;
          verifyEmail('Your email isn’t verified yet. Enter your code or request a new one.');
          return;
        }
        if (result.isSignedIn) await onSignedIn();
        else if (result.nextStep.signInStep === 'CONFIRM_SIGN_UP') {
          verifyEmail('Your email isn’t verified yet. Enter your code or request a new one.');
        } else {
          setNotice({ type: 'error', text: 'This account requires an additional sign-in step. Contact the organizer for help.' });
        }
      }
    });
  }

  return (
    <AppShell landing>
      <div className="welcome">
        <Postcard />
        <form className="card entry form" onSubmit={submit}>
          <h2>{verifying ? 'Verify your email' : joining ? 'Create an account' : 'Sign in'}</h2>
          <Notice type={notice?.type}>{notice?.text}</Notice>
          {joining && <label className="field">Name<input autoComplete="name" required disabled={busy} value={name} onChange={e => setName(e.target.value)} /></label>}
          <label className="field">Email<input type="email" autoComplete="username" required disabled={busy} readOnly={verifying} value={email} onChange={e => setEmail(e.target.value)} /></label>
          {verifying ? (
            <label className="field">Email verification code<input autoComplete="one-time-code" inputMode="numeric" required disabled={busy} value={code} onChange={e => setCode(e.target.value)} /></label>
          ) : (
            <label className="field">Password
              <input type="password" autoComplete={joining ? 'new-password' : 'current-password'} required disabled={busy} value={password} onChange={e => setPassword(e.target.value)} />
              {joining && <span className="hint">At least 8 characters, including a lowercase letter and a number.</span>}
            </label>
          )}
          <button className="button button-primary" disabled={busy}>{busy ? 'Please wait…' : verifying ? 'Verify email' : joining ? 'Create account' : 'Sign in'}</button>
          <div className="row">
            {verifying && <button type="button" className="button" disabled={busy} onClick={() => run(async () => {
              await resendSignUpCode({ username: email.trim() });
              setNotice({ type: 'success', text: 'A new code was sent. Check your email.' });
            })}>Resend code</button>}
            <button type="button" className="link-button" disabled={busy} onClick={() => changeMode(mode === 'signin' ? 'signup' : 'signin')}>
              {mode === 'signin' ? 'Create an account' : 'Back to sign-in'}
            </button>
          </div>
        </form>
      </div>
    </AppShell>
  );
}
