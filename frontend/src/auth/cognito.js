import { Amplify } from 'aws-amplify';
import { fetchAuthSession } from 'aws-amplify/auth';

const userPoolId = import.meta.env.VITE_USER_POOL_ID?.trim();
const userPoolClientId = import.meta.env.VITE_USER_POOL_CLIENT_ID?.trim();
export const cognitoEnabled = Boolean(userPoolId && userPoolClientId);

if (cognitoEnabled) {
  Amplify.configure({ Auth: { Cognito: { userPoolId, userPoolClientId } } });
}

export async function getIdToken() {
  if (!cognitoEnabled) return null;
  return (await fetchAuthSession()).tokens?.idToken?.toString() ?? null;
}
