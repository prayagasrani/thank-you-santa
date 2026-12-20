import test from 'node:test';
import assert from 'node:assert/strict';
import { pendingMatchStore } from '../src/utils/pendingMatch.js';

const origin = 'https://example.invalid/dev';
function fixture() {
  const values = new Map();
  return {
    storage: {
      getItem: key => values.get(key) ?? null,
      setItem: (key, value) => values.set(key, value),
      removeItem: key => values.delete(key),
    },
    values,
  };
}

test('reopening the dashboard reuses the pending key until confirmation', () => {
  const { storage } = fixture();
  const open = () => pendingMatchStore(storage, origin, 'organizer', 'event');
  assert.equal(open().begin(() => 'first-run'), 'first-run');
  const reopened = open();
  assert.equal(reopened.read(), 'first-run');
  assert.equal(reopened.begin(() => assert.fail('Must reuse pending key')), 'first-run');
  reopened.complete('different-run');
  assert.equal(open().read(), 'first-run');
  reopened.complete('first-run');
  assert.equal(open().read(), null);
  assert.equal(open().begin(() => 'second-run'), 'second-run');
});

test('a retry replays the original key after another tab clears it', () => {
  const { storage } = fixture();
  const first = pendingMatchStore(storage, origin, 'organizer', 'event');
  const second = pendingMatchStore(storage, origin, 'organizer', 'event');
  const original = first.begin(() => 'original-run');
  second.complete(original);
  assert.equal(first.retry(original), original);
  assert.equal(second.read(), null);

  second.begin(() => 'new-run');
  assert.equal(first.retry(original), original);
  first.complete(original);
  assert.equal(second.read(), 'new-run');
});

test('pending keys are scoped to API URL, organizer, and event', () => {
  const { storage } = fixture();
  pendingMatchStore(storage, origin, 'organizer', 'event').begin(() => 'first-run');
  assert.equal(pendingMatchStore(storage, origin, 'another-organizer', 'event').read(), null);
  assert.equal(pendingMatchStore(storage, origin, 'organizer', 'another-event').read(), null);
  assert.equal(pendingMatchStore(storage, 'https://example.invalid/prod', 'organizer', 'event').read(), null);
});

test('blocked storage fails before a new run key can be returned', () => {
  const { storage } = fixture();
  storage.setItem = () => { throw new Error('Storage unavailable'); };
  assert.throws(() => pendingMatchStore(storage, origin, 'organizer', 'event').begin(() => 'first-run'), /Storage unavailable/);
});
