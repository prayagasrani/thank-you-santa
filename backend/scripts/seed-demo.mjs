#!/usr/bin/env node
// Creates a fresh demo event through the live API: demo sign-ins, 5 staff with wishes,
// 6 residents who have joined, and two gifts already picked. Every run makes a new event.
//
// Usage (from backend/scripts, with AWS credentials for the stack's account):
//   npm ci
//   node seed-demo.mjs              # with the two picks
//   node seed-demo.mjs --no-picks   # everyone still open
// Set DEMO_PASSWORD to choose the demo password; otherwise one is generated and printed.

import { randomBytes, randomUUID } from 'node:crypto';
import { CloudFormationClient, DescribeStacksCommand } from '@aws-sdk/client-cloudformation';
import {
  CognitoIdentityProviderClient, AdminCreateUserCommand, AdminSetUserPasswordCommand, UsernameExistsException,
} from '@aws-sdk/client-cognito-identity-provider';
import cognitoIdentity from 'amazon-cognito-identity-js';

const { AuthenticationDetails, CognitoUser, CognitoUserPool } = cognitoIdentity;

const STACK = process.env.STACK_NAME ?? 'thank-you-santa-dev';
const REGION = process.env.AWS_REGION ?? 'ap-south-1';
const SITE = process.env.SITE_URL ?? 'https://thank-you-santa.amplify.app';
const withPicks = !process.argv.includes('--no-picks');

const ORGANIZER = 'demo.organizer@example.com';

const STAFF = [
  { displayName: 'Meena', role: 'Housekeeping', wishes: [{ title: 'Warm shawl', price: 450 }, { title: 'Woollen blanket', price: 1800 }] },
  { displayName: 'Ramesh', role: 'Security guard', wishes: [{ title: 'Woollen gloves', price: 250 }, { title: 'Thermal jacket', price: 1200 }] },
  { displayName: 'Asha', role: 'Gardener', wishes: [{ title: 'Thermos flask', price: 400 }, { title: 'Rain boots', price: 900 }] },
  { displayName: 'Vikram', role: 'Driver', wishes: [{ title: 'Winter cap and muffler', price: 350 }] },
  { displayName: 'Lakshmi', role: 'Cook', wishes: [{ title: 'Steel lunch box', price: 480 }, { title: 'Pressure cooker', price: 1500 }] },
];

const RESIDENTS = [
  { displayName: 'Arjun', flat: 'A-101', budget: 500 },
  { displayName: 'Priya', flat: 'A-102', budget: 1000 },
  { displayName: 'Rahul', flat: 'B-201', budget: 300 },
  { displayName: 'Sneha', flat: 'B-202', budget: 300 },
  { displayName: 'Kabir', flat: 'C-301', budget: 1500 },
  { displayName: 'Neha', flat: 'C-302', budget: 500 },
].map(r => ({ ...r, email: `demo.${r.displayName.toLowerCase()}@example.com` }));

// Gifts picked before the demo starts: [resident, staff, wish title].
const PICKS = [['Arjun', 'Meena', 'Warm shawl'], ['Priya', 'Asha', 'Rain boots']];

const password = process.env.DEMO_PASSWORD ?? `Demo-${randomBytes(4).toString('hex')}1`;

async function stackOutputs() {
  const cf = new CloudFormationClient({ region: REGION });
  const { Stacks } = await cf.send(new DescribeStacksCommand({ StackName: STACK }));
  return Object.fromEntries(Stacks[0].Outputs.map(o => [o.OutputKey, o.OutputValue]));
}

async function ensureUser(idp, poolId, email) {
  try {
    await idp.send(new AdminCreateUserCommand({
      UserPoolId: poolId, Username: email, MessageAction: 'SUPPRESS',
      UserAttributes: [{ Name: 'email', Value: email }, { Name: 'email_verified', Value: 'true' }],
    }));
  } catch (err) {
    if (!(err instanceof UsernameExistsException)) throw err;
  }
  await idp.send(new AdminSetUserPasswordCommand({ UserPoolId: poolId, Username: email, Password: password, Permanent: true }));
}

function signIn(pool, email) {
  return new Promise((resolve, reject) => {
    new CognitoUser({ Username: email, Pool: pool }).authenticateUser(
      new AuthenticationDetails({ Username: email, Password: password }),
      { onSuccess: s => resolve(s.getIdToken().getJwtToken()), onFailure: reject },
    );
  });
}

function api(base) {
  return async (token, method, path, body, expected) => {
    const res = await fetch(base.replace(/\/+$/, '') + path, {
      method,
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await res.json().catch(() => null);
    if (res.status !== expected) {
      throw new Error(`${method} ${path} returned ${res.status}: ${JSON.stringify(data?.error ?? data)}`);
    }
    return data;
  };
}

// YYYY-MM-DD in India time, n days from today.
const istDay = n => new Date(Date.now() + 5.5 * 3600e3 + n * 864e5).toISOString().slice(0, 10);

async function main() {
  const out = await stackOutputs();
  const call = api(out.ApiUrl);
  const idp = new CognitoIdentityProviderClient({ region: REGION });
  const pool = new CognitoUserPool({ UserPoolId: out.UserPoolId, ClientId: out.UserPoolClientId });

  console.log('Demo sign-ins...');
  for (const email of [ORGANIZER, ...RESIDENTS.map(r => r.email)]) await ensureUser(idp, out.UserPoolId, email);
  const org = await signIn(pool, ORGANIZER);
  for (const r of RESIDENTS) r.token = await signIn(pool, r.email);

  console.log('Event...');
  const { event } = await call(org, 'POST', '/events',
    { name: 'Sunrise Towers: Winter Thank-You', giftDeadline: istDay(2), handoverDate: istDay(4) }, 201);
  const E = encodeURIComponent(event.eventId);

  console.log('Staff and wishes...');
  const staff = {};
  for (const s of STAFF) {
    const { staff: saved } = await call(org, 'POST', `/events/${E}/staff`, { ...s, consent: true, submissionId: randomUUID() }, 201);
    staff[s.displayName] = saved;
  }

  console.log('Residents joining...');
  for (const r of RESIDENTS) {
    const { inviteCode } = await call(org, 'POST', `/events/${E}/flat-invites`, { flat: r.flat }, 201);
    await call(r.token, 'POST', `/events/${E}/join`, { flat: r.flat, budget: r.budget, displayName: r.displayName, inviteCode }, 200);
  }

  const labels = [];
  if (withPicks) {
    console.log('Gifts already picked...');
    for (const [resident, staffName, title] of PICKS) {
      const r = RESIDENTS.find(x => x.displayName === resident);
      const s = staff[staffName];
      const wish = s.wishes.find(w => w.title === title);
      const { gift } = await call(r.token, 'POST', `/events/${E}/claims`, { staffId: s.staffId, wishId: wish.wishId, expectedPrice: wish.price }, 201);
      labels.push(`${resident} -> ${staffName}: ${title} (₹${wish.price}), label ${gift.labelCode}`);
    }
  }

  const { summary } = await call(org, 'GET', `/events/${E}/staff`, undefined, 200);

  console.log(`
Demo event ready: ${event.name}
  Event ID:   ${event.eventId}
  Deadline:   ${event.giftDeadline} (handover ${event.handoverDate})
  Dashboard:  ${SITE}/organizer/dashboard?eventId=${E}
  Residents:  ${SITE}/join/${E}  (already joined, no code needed)
  Progress:   ${JSON.stringify(summary)}
${labels.map(l => `  Picked:     ${l}`).join('\n')}

Sign-ins (password for all: ${password})
  Organizer:  ${ORGANIZER}
${RESIDENTS.map(r => `  ${r.displayName.padEnd(10)}  ${r.email}  flat ${r.flat}, budget ₹${r.budget}`).join('\n')}`);
}

main().catch(err => {
  console.error(`Seeding failed: ${err.message}`);
  process.exit(1);
});
