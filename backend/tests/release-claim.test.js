const test = require('node:test');
const assert = require('node:assert/strict');
const { createHandler } = require('../functions/release-claim');

function fixture() {
  const request = {
    requestContext: { authorizer: { jwt: { claims: { token_use: 'id', sub: 'me' } } } },
    pathParameters: { eventId: 'winter' },
    body: JSON.stringify({ labelCode: 'THANKS-12', userId: 'other', staffId: 'other', flat: 'B' }),
  };
  const event = { phase: 'PICKING', giftDeadline: '2099-12-24', labelCounter: 12 };
  const member = { flat: 'A', claimedStaffId: 's' };
  const staff = {
    staffId: 's', status: 'CLAIMED', claimedBy: 'me', claimedFlat: 'A',
    expiresAt: '2099-01-01T00:00:00.000Z', labelCode: 'THANKS-12',
  };
  const rows = { META: event, 'MEMBER#me': member, 'STAFF#s': staff };
  const writes = [], reads = [], logs = [];
  const run = async (onWrite, onRead) => {
    const response = await createHandler(async (op, params) => {
      if (op === 'get') {
        reads.push(params);
        onRead?.(params.Key.SK);
        return { Item: rows[params.Key.SK] };
      }
      writes.push(params.TransactItems);
      await onWrite?.();
    }, 'table', line => logs.push(JSON.parse(line)))(request);
    return [response.statusCode, JSON.parse(response.body)];
  };
  return { request, event, member, staff, rows, writes, reads, logs, run };
}

for (const expired of [false, true]) {
  test('release binds the entire transaction to the signed-in resident, expired=' + expired, async () => {
    const f = fixture();
    if (expired) f.staff.expiresAt = '2000-01-01T00:00:00.000Z';
    assert.deepEqual(await f.run(), [200, { released: true }]);
    assert.ok(f.reads.every(r => r.ConsistentRead && r.Key.PK === 'EVENT#winter'));
    assert.equal(f.writes.length, 1);
    const [{ ConditionCheck: event }, { Update: staff }, { Update: member }, { Delete: flat }] = f.writes[0];
    assert.deepEqual([event, staff, member, flat].map(x => x.Key.SK), ['META','STAFF#s','MEMBER#me','FLAT#A']);
    for (const item of [event, staff, member, flat]) {
      assert.equal(item.Key.PK, 'EVENT#winter');
      assert.equal(item.TableName, 'table');
    }
    assert.equal(event.ExpressionAttributeValues[':deadline'], f.event.giftDeadline);
    assert.equal(event.ExpressionAttributeValues[':picking'], 'PICKING');
    assert.match(staff.ConditionExpression, /attribute_not_exists\(contributors\)/);
    assert.equal(staff.ExpressionAttributeValues[':label'], 'THANKS-12');
    assert.equal(staff.ExpressionAttributeValues[':expiry'], f.staff.expiresAt);
    assert.equal(staff.ExpressionAttributeValues[':open'], 'OPEN');
    assert.equal(staff.UpdateExpression, 'SET #status = :open REMOVE claimedBy, claimedFlat, claimedWishId, claimedAt, expiresAt, labelCode');
    assert.equal(member.UpdateExpression, 'REMOVE claimedStaffId');
    assert.equal(member.ExpressionAttributeValues[':staff'], 's');
    assert.deepEqual(flat.ExpressionAttributeValues, { ':staff': 's', ':user': 'me' });
  });
}

for (const [name, change, status, code] of [
  ['unauthenticated', f => delete f.request.requestContext, 401, 'UNAUTHORIZED'],
  ['missing event', f => delete f.rows.META, 404, 'EVENT_NOT_FOUND'],
  ['nonmember', f => delete f.rows['MEMBER#me'], 403, 'NOT_A_MEMBER'],
  ['second release', f => delete f.member.claimedStaffId, 409, 'NO_GIFT'],
  ['past deadline', f => f.event.giftDeadline = '2000-01-01'],
  ['matching finished', f => f.event.phase = 'ASSIGNED'],
  ['received', f => f.staff.status = 'RECEIVED'],
  ['assigned', f => f.staff.status = 'ASSIGNED'],
  ['group', f => f.staff.contributors = [{ userId: 'me' }]],
  ['another owner', f => f.staff.claimedBy = 'other'],
  ['different flat', f => f.staff.claimedFlat = 'B'],
  ['missing staff', f => delete f.rows['STAFF#s']],
]) {
  test('rejects ' + name + ' without writing', async () => {
    const f = fixture();
    change(f);
    const [http, body] = await f.run();
    assert.equal(http, status ?? 409);
    assert.equal(body.error.code, code ?? 'CANNOT_RELEASE');
    assert.equal(f.writes.length, 0);
  });
}

for (const [name, change, code] of [
  ['receipt', f => f.staff.status = 'RECEIVED', 'CANNOT_RELEASE'],
  ['release', f => delete f.member.claimedStaffId, 'NO_GIFT'],
  ['reclaim', f => f.staff.labelCode = 'THANKS-13', 'CONFLICT'],
]) {
  test('does not retry after concurrent ' + name, async () => {
    const f = fixture();
    const [http, body] = await f.run(() => {
      change(f);
      throw Object.assign(new Error(), { name: 'TransactionCanceledException',
        CancellationReasons: [{ Code: 'ConditionalCheckFailed' }] });
    });
    assert.equal(http, 409);
    assert.equal(body.error.code, code);
    assert.equal(f.writes.length, 1);
  });
}

for (const [body, code] of [
  [undefined, 'VALIDATION_ERROR'], ['{', 'INVALID_JSON'],
  ['{"labelCode":12}', 'VALIDATION_ERROR'], ['{"labelCode":"THANKS-0"}', 'VALIDATION_ERROR'],
]) {
  test('rejects invalid release body ' + body, async () => {
    const f = fixture();
    f.request.body = body;
    const [status, result] = await f.run();
    assert.equal(status, 400);
    assert.equal(result.error.code, code);
    assert.equal(f.reads.length + f.writes.length, 0);
  });
}

test('a delayed request cannot release a replacement gift', async () => {
  const f = fixture();
  f.staff.labelCode = 'THANKS-13';
  const [status, result] = await f.run();
  assert.equal(status, 409);
  assert.equal(result.error.code, 'CONFLICT');
  assert.equal(f.writes.length, 0);
});

test('base64 requests and privacy-safe outcome logs', async () => {
  const f = fixture();
  f.request.isBase64Encoded = true;
  f.request.body = Buffer.from(f.request.body).toString('base64');
  await f.run();
  await f.run(() => { throw new Error('private resident data'); });
  f.staff.labelCode = 'THANKS-13';
  await f.run();
  delete f.request.requestContext;
  await f.run();
  assert.deepEqual(f.logs, [
    { action: 'release-claim', status: 200, outcome: 'RELEASED' },
    { action: 'release-claim', status: 500, outcome: 'INTERNAL' },
    { action: 'release-claim', status: 409, outcome: 'CONFLICT' },
    { action: 'release-claim', status: 401, outcome: 'UNAUTHORIZED' },
  ]);
});

test('release between member and staff reads reports NO_GIFT without a write', async () => {
  const f = fixture();
  const [status, body] = await f.run(undefined, key => {
    if (key === 'STAFF#s') {
      f.rows['MEMBER#me'] = { flat: 'A' };
      f.rows[key] = { staffId: 's', status: 'OPEN' };
    }
  });
  assert.equal(status, 409);
  assert.equal(body.error.code, 'NO_GIFT');
  assert.equal(f.writes.length, 0);
});

function contention(...codes) {
  return Object.assign(new Error(), codes.length ? {
    name: 'TransactionCanceledException', CancellationReasons: codes.map(Code => ({ Code })),
  } : { name: 'TransactionConflictException' });
}

test('retries both forms of temporary transaction contention', async () => {
  const f = fixture();
  const response = await f.run(() => {
    if (f.writes.length === 1) throw contention();
    if (f.writes.length === 2) throw contention('None', 'TransactionConflict');
  });
  assert.deepEqual(response, [200, { released: true }]);
  assert.equal(f.writes.length, 3);
  assert.deepEqual(f.writes[2], f.writes[0]);
});

test('bounds release retries when contention persists', async () => {
  const f = fixture();
  const [status, body] = await f.run(() => { throw contention(); });
  assert.equal(status, 409);
  assert.equal(body.error.code, 'CONFLICT');
  assert.equal(f.writes.length, 4);
});

test('a conditional failure alongside contention prevents retry', async () => {
  const f = fixture();
  const [, body] = await f.run(() => { throw contention('TransactionConflict', 'ConditionalCheckFailed'); });
  assert.equal(body.error.code, 'CONFLICT');
  assert.equal(f.writes.length, 1);
});

for (const [name, change, code] of [
  ['reclaim', f => f.staff.labelCode = 'THANKS-13', 'CONFLICT'],
  ['release', f => delete f.member.claimedStaffId, 'NO_GIFT'],
  ['picking closes', f => f.event.phase = 'ASSIGNED', 'CANNOT_RELEASE'],
]) {
  test('stops retrying after contention when ' + name, async () => {
    const f = fixture();
    const [status, body] = await f.run(() => {
      change(f);
      throw contention();
    });
    assert.equal(status, 409);
    assert.equal(body.error.code, code);
    assert.equal(f.writes.length, 1);
  });
}
