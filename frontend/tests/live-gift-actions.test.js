import test from 'node:test';
import assert from 'node:assert/strict';
import { residentApi } from '../src/api/residentGifts.js';
import { addWish } from '../src/api/addWish.js';
import { joinEvent, issueFlatInvite } from '../src/api/joinEvent.js';

const base = 'https://example.invalid/dev';
const token = async () => 'fixture-token';

test('My Gift reads fresh private event state including group shares and empty gifts', async () => {
  const assigned = { labelCode: 'THANKS-12', status: 'ASSIGNED', source: 'FILL_GAPS', canRelease: false,
    expiresAt: null, group: { myShare: 250, total: 500, partners: ['Rahul'] } };
  let gift = assigned;
  const api = residentApi(base, token, 'event-1', async (url, options) => {
    assert.equal(url, `${base}/events/event-1/me`);
    assert.equal(options.method, 'GET');
    assert.equal(options.headers.Authorization, 'Bearer fixture-token');
    assert.equal(options.cache, 'no-store');
    return Response.json({ event: { eventId: 'event-1' }, membership: { flat: 'A-101' }, gift });
  });
  assert.deepEqual((await api.me()).gift, assigned);
  gift = null;
  assert.equal((await api.me()).gift, null);
});

test('release sends the confirmed label in a DELETE body', async () => {
  const api = residentApi(base, token, 'event-1', async (url, options) => {
    assert.equal(url, `${base}/events/event-1/claims/mine`);
    assert.equal(options.method, 'DELETE');
    assert.deepEqual(JSON.parse(options.body), { labelCode: 'THANKS-12' });
    return Response.json({ released: true });
  });
  await api.release('THANKS-12');
});

test('add wish posts to the selected staff record', async () => {
  const wish = { title: 'Scarf', price: 450 };
  const staff = { staffId: 'staff-1', wishes: [wish] };
  const result = await addWish(base, token, 'event-1', 'staff-1', wish, async (url, options) => {
    assert.equal(url, `${base}/events/event-1/staff/staff-1/wishes`);
    assert.equal(options.method, 'POST');
    assert.deepEqual(JSON.parse(options.body), wish);
    return Response.json({ staff }, { status: 201 });
  });
  assert.deepEqual(result, staff);
});

test('membership edits preserve the budget and omit a blank invite code', async t => {
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, `${base}/events/event-1/join`);
    const membership = { flat: 'A-101', budget: 500, displayName: 'Resident' };
    assert.deepEqual(JSON.parse(options.body), membership);
    return Response.json({ event: { eventId: 'event-1' }, membership });
  });
  assert.equal((await joinEvent(base, token, 'event-1', { flat: 'a-101', budget: 500, displayName: ' Resident ' })).membership.budget, 500);
});

test('flat lookup preserves review details and sends replacement only when confirmed', async t => {
  const details = { registrationId: 'review-id', displayName: 'Resident', flat: 'A-101' };
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, `${base}/events/event-1/flat-invites`);
    const body = JSON.parse(options.body);
    if (++calls === 1) {
      assert.deepEqual(body, { flat: 'A-101' });
      return Response.json({ error: { code: 'FLAT_ALREADY_REGISTERED', details } }, { status: 409 });
    }
    assert.deepEqual(body, { flat: 'A-101', replaceRegistration: details.registrationId });
    return Response.json({ flat: 'A-101', inviteCode: 'fixture-code' }, { status: 201 });
  });
  await assert.rejects(issueFlatInvite(base, token, 'event-1', 'A-101'), { code: 'FLAT_ALREADY_REGISTERED', details });
  assert.equal((await issueFlatInvite(base, token, 'event-1', 'A-101', details.registrationId)).inviteCode, 'fixture-code');
});
