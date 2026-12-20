const test = require('node:test');
const assert = require('node:assert/strict');
const { createHandler } = require('../functions/join-event');

const invite = { codeHash: require('node:crypto').createHash('sha256').update('valid').digest('hex') };
const event = { name: 'Winter', organizerId: 'u', phase: 'PICKING', giftDeadline: '2026-12-22' };
const member = { flat: 'A-101', budget: 500, joinedAt: 'original', updatedAt: 'original', displayName: 'Arjun' };
function setup(records = {}, onWrite, time = '2026-12-22T18:29:59Z') {
  const rows = { META: event, 'FLAT_INVITE#A101': invite, 'FLAT_INVITE#101': invite, ...records };
  const writes = [];
  const handler = createHandler(async (op, params) => {
    if (op === 'get') {
      assert.equal(params.ConsistentRead, true);
      return { Item: rows[params.Key.SK] };
    }
    writes.push(params.TransactItems);
    onWrite?.(rows);
  }, 'santa', () => Date.parse(time));
  async function join(fields = {}, sub = 'u', routeKey) {
    const result = await handler({
      routeKey, requestContext: { authorizer: { jwt: { claims: { token_use: 'id', sub, name: 'Arjun' } } } },
      pathParameters: { eventId: 'e' },
      body: typeof fields === 'string' ? fields : JSON.stringify({ flat: ' a-101 ', budget: 500, inviteCode: 'valid', ...fields }),
    });
    return { status: result.statusCode, ...JSON.parse(result.body) };
  }
  return { join, writes, issue: (fields, sub) => join(fields, sub, 'POST /events/{eventId}/flat-invites') };
}

test('first join reserves the normalized flat and creates indexed membership together', async () => {
  const { join, writes } = setup();
  const result = await join({ userId: 'spoof', claimedStaffId: 'fake' });
  assert.equal(result.status, 200);
  assert.equal(result.event.isOrganizer, true);
  assert.equal(result.event.organizerId, undefined);
  assert.equal(result.membership.flat, 'A-101');
  assert.equal(result.membership.displayName, 'Arjun');
  const [check, lock, resident] = writes[0];
  assert.match(check.ConditionCheck.ConditionExpression, /giftDeadline/);
  assert.deepEqual(lock.Put.Item, { PK: 'EVENT#e', SK: 'FLAT_MEMBER#A101', userId: 'u' });
  assert.match(lock.Put.ConditionExpression, /attribute_not_exists.*OR userId = :owner/);
  assert.equal(resident.Put.ConditionExpression, 'attribute_not_exists(PK)');
  assert.equal(resident.Put.Item.GSI1PK, 'USER#u');
  assert.equal(resident.Put.Item.GSI1SK, 'EVENT#' + result.membership.joinedAt);
  assert.equal(resident.Put.Item.claimedStaffId, undefined);
});

test('equivalent spellings reserve one membership, even without a gift', async () => {
  const { join, writes } = setup({ 'MEMBER#u': member, 'FLAT_MEMBER#A101': { userId: 'u' } });
  for (const flat of ['A-101', 'A101', 'A 101', 'a-101', 'A/101']) {
    assert.equal((await join({ flat })).membership.joinedAt, 'original');
    const duplicate = await join({ flat }, 'other');
    assert.equal(duplicate.status, 409);
    assert.equal(duplicate.error.code, 'FLAT_ALREADY_REGISTERED');
  }
  assert.equal((await join({ budget: 300 })).error.details.field, 'budget');
  assert.equal(writes.length, 0);
});

test('moving to a numeric flat transfers ownership with a claim guard', async () => {
  const { join, writes } = setup({ 'MEMBER#u': member, 'FLAT_MEMBER#A101': { userId: 'u' } });
  assert.equal((await join({ flat: '101' })).membership.joinedAt, 'original');
  const [, lock, resident, old] = writes[0];
  assert.equal(lock.Put.Item.SK, 'FLAT_MEMBER#101');
  assert.match(resident.Update.ConditionExpression, /attribute_not_exists\(claimedStaffId\)/);
  assert.equal(old.Delete.Key.SK, 'FLAT_MEMBER#A101');
  assert.equal(old.Delete.ConditionExpression, 'userId = :owner');
});

test('a resident holding a gift can edit only their name', async () => {
  const { join, writes } = setup({ 'MEMBER#u': { ...member, claimedStaffId: 's' } });
  assert.equal((await join({ flat: '102' })).error.details.field, 'flat');
  assert.equal((await join({ displayName: '  Palak ' })).membership.displayName, 'Palak');
  assert.doesNotMatch(writes[0][2].Update.UpdateExpression, /claimedStaffId/);
});

test('concurrent registration, budget and claim changes are rechecked after cancellation', async () => {
  for (const [change, code] of [
    [{ 'FLAT_MEMBER#A101': { userId: 'other' } }, 'FLAT_ALREADY_REGISTERED'],
    [{ 'MEMBER#u': { ...member, budget: 300 } }, 'VALIDATION_ERROR'],
    [{ 'MEMBER#u': { ...member, flat: '102', claimedStaffId: 's' } }, 'VALIDATION_ERROR'],
    [{ META: { ...event, phase: 'ASSIGNED' } }, 'JOIN_CLOSED'],
  ]) {
    const { join, writes } = setup({}, rows => {
      Object.assign(rows, change);
      throw Object.assign(new Error(), { name: 'TransactionCanceledException' });
    });
    assert.equal((await join()).error.code, code);
    assert.equal(writes.length, 1);
  }
});

test('authentication, validation, missing events and midnight IST cutoff', async () => {
  const { join, writes } = setup();
  assert.equal((await join({}, '')).status, 401);
  assert.equal((await join('{')).error.code, 'INVALID_JSON');
  for (const fields of [{ flat: ' / ' }, { flat: 101 }, { budget: 400 }, { budget: '500' }, { displayName: 1 }]) {
    assert.equal((await join(fields)).error.code, 'VALIDATION_ERROR');
  }
  assert.equal(writes.length, 0);
  assert.equal((await setup({ META: undefined }).join()).status, 404);
  assert.equal((await setup({}, null, '2026-12-22T18:30:00Z').join()).error.code, 'JOIN_CLOSED');
});

test('only organizer can issue a code, and its digest is consumed with the membership', async () => {
  const { issue, writes } = setup();
  assert.equal((await issue({}, 'other')).status, 403);
  assert.equal(writes.length, 0);
  const first = await issue();
  const second = await issue();
  assert.equal(first.status, 201);
  assert.notEqual(first.inviteCode, second.inviteCode);
  assert.ok(!JSON.stringify(writes).includes(second.inviteCode));
  const record = writes[1].at(-1).Put.Item;
  assert.equal(record.SK, 'FLAT_INVITE#A101');
  const resident = setup({ [record.SK]: record });
  for (const inviteCode of [undefined, first.inviteCode, 'wrong']) {
    assert.equal((await resident.join({ inviteCode })).error.code, 'INVALID_INVITE');
  }
  assert.equal((await resident.join({ flat: 'a/101', inviteCode: second.inviteCode })).status, 200);
  const consume = resident.writes[0].at(-1).Delete;
  assert.equal(consume.Key.SK, record.SK);
  assert.equal(consume.ExpressionAttributeValues[':hash'], record.codeHash);
  assert.equal(consume.ConditionExpression, 'codeHash = :hash');
  const used = setup({ [record.SK]: undefined });
  assert.equal((await used.join({ inviteCode: second.inviteCode })).status, 403);
});

test('organizer must review the current registration and cannot remove a gift holder', async () => {
  const rows = { 'MEMBER#r': member, 'FLAT_MEMBER#A101': { userId: 'r' } };
  const { issue, writes } = setup(rows);
  const review = await issue();
  assert.equal(review.status, 409);
  const replaceRegistration = review.error.details.registrationId;
  assert.ok(replaceRegistration);
  assert.equal((await issue({ replaceRegistration: 'stale' })).status, 409);
  assert.equal(writes.length, 0);
  assert.equal((await issue({ replaceRegistration })).status, 201);
  const [eventCheck, resident, reservation, code] = writes[0];
  assert.match(eventCheck.ConditionCheck.ConditionExpression, /organizerId/);
  assert.equal(resident.Delete.Key.SK, 'MEMBER#r');
  assert.match(resident.Delete.ConditionExpression, /attribute_not_exists\(claimedStaffId\)/);
  assert.equal(reservation.Delete.Key.SK, 'FLAT_MEMBER#A101');
  assert.equal(code.Put.Item.SK, 'FLAT_INVITE#A101');
  const active = setup({ ...rows, 'MEMBER#r': { ...member, claimedStaffId: 's' } });
  assert.equal((await active.issue({ replaceRegistration })).error.code, 'GIFT_ACTIVE');
  assert.equal(active.writes.length, 0);
});

test('moves require the destination code but name edits need no code', async () => {
  const { join } = setup({ 'MEMBER#u': member, 'FLAT_MEMBER#A101': { userId: 'u' } });
  assert.equal((await join({ flat: '101', inviteCode: undefined })).status, 403);
  assert.equal((await join({ displayName: 'New', inviteCode: undefined })).status, 200);
});

test('flat validation is shared by organizer and resident', async () => {
  const { join, issue, writes } = setup();
  for (const flat of ['ABC', '000', 'A-000', 'A--12', 'A!1', '12345678901234567']) {
    for (const action of [join, issue]) assert.equal((await action({ flat })).error.details.field, 'flat');
  }
  assert.equal(writes.length, 0);
});
