import test from 'node:test';
import assert from 'node:assert/strict';
import { organizerDashboardApi } from '../src/api/organizerDashboard.js';

const token = async () => 'fixture-id-token';
const base = 'https://example.invalid/dev/';

test('loads live staff progress for the selected event', async () => {
  const result = { staff: [], summary: { total: 0, open: 0, claimed: 0, assigned: 0, received: 0 }, shortfalls: [] };
  const api = organizerDashboardApi(base, token, async (url, options) => {
    assert.equal(url, `${base}events/event-1/staff`);
    assert.equal(options.method, 'GET');
    assert.equal(options.headers.Authorization, 'Bearer fixture-id-token');
    return Response.json(result);
  });
  assert.deepEqual(await api.load('event-1'), result);
});

test('can retry an unconfirmed matching run with the same key and no body', async () => {
  const outcome = { assigned: 2, groupGifts: 1, shortfalls: [] };
  let attempts = 0;
  const api = organizerDashboardApi(base, token, async (url, options) => {
    assert.equal(url, `${base}events/event-1/fill-gaps`);
    assert.equal(options.method, 'POST');
    assert.equal(options.headers['Idempotency-Key'], 'run-1');
    assert.equal(options.body, undefined);
    if (++attempts === 1) return Response.json({ error: { message: 'Matching is in progress.' } }, { status: 409 });
    return Response.json(outcome);
  });
  await assert.rejects(api.fillGaps('event-1', 'run-1'), { status: 409, message: 'Matching is in progress.' });
  assert.deepEqual(await api.fillGaps('event-1', 'run-1'), outcome);
});

test('matching errors carry HTTP status for retry decisions', async () => {
  for (const status of [400, 403, 404, 500]) {
    const api = organizerDashboardApi(base, token, async () =>
      Response.json({ error: { message: 'Request failed' } }, { status }));
    await assert.rejects(api.fillGaps('event-1', 'run-1'), { status, message: 'Request failed' });
  }
});

test('does not request dashboard data without a token', async () => {
  const api = organizerDashboardApi(base, async () => null, async () => assert.fail('Unexpected request'));
  await assert.rejects(api.load('event-1'), /Sign in again/);
});
