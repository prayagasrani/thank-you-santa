const test = require('node:test');
const assert = require('node:assert/strict');
const { createHandler } = require('../functions/add-wish');

const claims = { sub: 'organizer', token_use: 'id' };
const wish = { title: ' Scarf ', price: 500, note: ' Blue ' };
const first = { wishId: 'first', title: 'Thermos', price: 900, note: null };
const second = { ...first, wishId: 'second', title: 'Jacket' };
const staff = {
  staffId: 's1', displayName: 'Meena', role: 'Security', status: 'OPEN',
  wishes: [first], createdAt: '2026-12-01T00:00:00Z', claimedBy: 'private',
};

function request(data = wish) {
  return {
    requestContext: { authorizer: { jwt: { claims } } },
    pathParameters: { eventId: 'e1', staffId: 's1' },
    body: JSON.stringify(data),
  };
}

function canceled(owner, update) {
  return Object.assign(new Error(), {
    name: 'TransactionCanceledException', CancellationReasons: [{ Code: owner }, { Code: update }],
  });
}

function setup({ event = { organizerId: claims.sub }, member = staff, write = () => {} } = {}) {
  const writes = [];
  const reads = [];
  const handler = createHandler(async (op, params) => {
    if (op === 'get') {
      reads.push(params);
      return { Item: params.Key.SK === 'META' ? event : member };
    }
    writes.push(params.TransactItems);
    await write(params.TransactItems);
  }, 'Santa');
  return { handler, reads, writes };
}

function check(result, status, code, field) {
  assert.equal(result.statusCode, status);
  const { error } = JSON.parse(result.body);
  assert.equal(error.code, code);
  if (field) assert.equal(error.details.field, field);
}

test('returns the complete public staff record and conditionally updates only wish fields', async () => {
  const { handler, writes, reads } = setup();
  const req = request({ ...wish, wishId: 'injected', claimedBy: 'private' });
  req.isBase64Encoded = true;
  req.body = Buffer.from(req.body).toString('base64');
  const result = await handler(req);
  assert.equal(result.statusCode, 201);
  const saved = JSON.parse(result.body).staff;
  const added = saved.wishes[1];
  assert.match(added.wishId, /^[\w-]{8}$/);
  assert.notEqual(added.wishId, 'injected');
  assert.deepEqual(added, { wishId: added.wishId, title: 'Scarf', price: 500, note: 'Blue' });
  const { claimedBy, ...visible } = staff;
  assert.deepEqual(saved, { ...visible, wishes: [first, added], labelCode: null, hasAffordableWish: true });
  assert.deepEqual(reads.map(r => r.Key), [{ PK: 'EVENT#e1', SK: 'META' }, { PK: 'EVENT#e1', SK: 'STAFF#s1' }]);
  assert.ok(reads.every(r => r.ConsistentRead && r.TableName === 'Santa'));
  const [{ ConditionCheck: owner }, { Update: update }] = writes[0];
  assert.deepEqual(owner.Key, reads[0].Key);
  assert.equal(owner.ConditionExpression, 'organizerId = :user AND attribute_not_exists(matchingUntil)');
  assert.equal(owner.ExpressionAttributeValues[':user'], claims.sub);
  assert.deepEqual(update.Key, reads[1].Key);
  assert.equal(update.ConditionExpression, '#status = :open AND wishes = :previous');
  assert.equal(update.ExpressionAttributeNames['#status'], 'status');
  assert.equal(update.UpdateExpression, 'SET wishes = :next, hasAffordableWish = :affordable');
  assert.deepEqual(update.ExpressionAttributeValues, {
    ':open': 'OPEN', ':previous': [first], ':next': saved.wishes, ':affordable': true,
  });
});

test('requires an ID token, both path IDs and JSON before storage access', async () => {
  const handler = createHandler(assert.fail);
  check(await handler({}), 401, 'UNAUTHORIZED');
  const access = request();
  access.requestContext.authorizer.jwt.claims = { ...claims, token_use: 'access' };
  check(await handler(access), 401, 'UNAUTHORIZED');
  check(await handler({ ...request(), pathParameters: {} }), 400, 'VALIDATION_ERROR', 'eventId');
  check(await handler({ ...request(), pathParameters: { eventId: 'e1' } }), 400, 'VALIDATION_ERROR', 'staffId');
  check(await handler({ ...request(), body: '{' }), 400, 'INVALID_JSON');
});

for (const [options, status, code, count] of [
  [{ event: null }, 404, 'EVENT_NOT_FOUND', 1],
  [{ event: { organizerId: 'other' } }, 403, 'NOT_ORGANIZER', 1],
  [{ member: null }, 404, 'STAFF_NOT_FOUND', 2],
]) {
  test(code, async () => {
    const { handler, reads, writes } = setup(options);
    check(await handler(request()), status, code);
    assert.equal(reads.length, count);
    assert.equal(writes.length, 0);
  });
}

for (const [field, value] of [
  ['title', ' '], ['title', 'a'.repeat(101)], ['price', '500'], ['price', 0],
  ['price', 5001], ['price', 5.5], ['note', 42], ['note', 'a'.repeat(251)],
]) {
  test('rejects invalid ' + field + ' (' + String(value).slice(0, 8) + ')', async () => {
    const { handler, writes } = setup();
    check(await handler(request({ ...wish, [field]: value })), 400, 'VALIDATION_ERROR', field);
    assert.equal(writes.length, 0);
  });
}

for (const wishes of [[], [first], [first, second]]) {
  test('requires an affordable wish when adding wish ' + (wishes.length + 1), async () => {
    const { handler, writes } = setup({ member: { ...staff, wishes } });
    check(await handler(request({ title: 'Coat', price: 501 })), 400, 'NEEDS_AFFORDABLE_WISH', 'wishes');
    assert.equal(writes.length, 0);
    const result = await handler(request({ title: 'Scarf', price: 500 }));
    assert.equal(result.statusCode, 201);
    const saved = JSON.parse(result.body).staff;
    assert.equal(saved.hasAffordableWish, true);
    assert.equal(saved.wishes.at(-1).note, null);
  });
}

test('concurrent additions revalidate after a competing update and cannot add a fourth wish', async () => {
  let member = { ...staff, wishes: [first, second] };
  const handler = createHandler(async (op, params) => {
    if (op === 'get') return { Item: params.Key.SK === 'META' ? { organizerId: claims.sub } : member };
    const values = params.TransactItems[1].Update.ExpressionAttributeValues;
    if (values[':previous'] !== member.wishes) throw canceled('None', 'ConditionalCheckFailed');
    member = { ...member, wishes: values[':next'] };
  });
  const results = await Promise.all([handler(request()), handler(request({ ...wish, title: 'Cap' }))]);
  assert.equal(member.wishes.length, 3);
  assert.deepEqual(results.map(r => r.statusCode).sort(), [201, 400]);
  check(results.find(r => r.statusCode === 400), 400, 'TOO_MANY_WISHES');
});

test('ownership change blocks the write, and repeated conflicts are bounded', async () => {
  const lost = setup({ write() { throw canceled('ConditionalCheckFailed', 'None'); } });
  check(await lost.handler(request()), 403, 'NOT_ORGANIZER');
  const busy = setup({ write() { throw canceled('None', 'TransactionConflict'); } });
  check(await busy.handler(request()), 409, 'CONFLICT');
  assert.equal(busy.writes.length, 3);
});

test('storage errors stay private', async () => {
  const result = await createHandler(() => { throw new Error('private'); })(request());
  check(result, 500, 'INTERNAL');
  assert.doesNotMatch(result.body, /private/);
});

test('Create Event → Add Staff → Add Wish preserves the original wish', async () => {
  const rows = new Map();
  const create = require('../functions/create-event').createHandler(item => rows.set(item.SK, item));
  const add = require('../functions/add-staff').createHandler(items => {
    const row = items[1].Put.Item;
    rows.set(row.SK, row);
  });
  const append = createHandler((op, params) => {
    if (op === 'get') return { Item: rows.get(params.Key.SK) };
    const update = params.TransactItems[1].Update;
    const row = rows.get(update.Key.SK);
    const values = update.ExpressionAttributeValues;
    assert.equal(row.PK, update.Key.PK);
    assert.deepEqual(row.wishes, values[':previous']);
    rows.set(row.SK, { ...row, wishes: values[':next'], hasAffordableWish: values[':affordable'] });
  });
  async function run(handler, body, pathParameters) {
    const result = await handler({ ...request(body), pathParameters });
    assert.equal(result.statusCode, 201);
    return JSON.parse(result.body);
  }
  const { event } = await run(create, {
    name: 'Winter', giftDeadline: '2099-12-20', handoverDate: '2099-12-24',
  });
  const { staff: member } = await run(add, {
    displayName: 'Meena', role: 'Security', consent: true, wishes: [{ title: 'Shawl', price: 450 }],
  }, { eventId: event.eventId });
  const updated = await run(append, { ...wish, price: 800 }, { eventId: event.eventId, staffId: member.staffId });
  assert.equal(updated.staff.hasAffordableWish, true);
  assert.deepEqual(updated.staff.wishes[0], member.wishes[0]);
  assert.deepEqual(updated.staff.wishes.map(w => w.title), ['Shawl', 'Scarf']);
});

test('allows a second wish at the ₹5,000 maximum', async () => {
  const { handler } = setup({ member: { ...staff, wishes: [{ ...first, price: 500 }] } });
  const result = await handler(request({ ...wish, price: 5000 }));
  assert.equal(result.statusCode, 201);
  assert.equal(JSON.parse(result.body).staff.wishes[1].price, 5000);
});

test('all three handlers reject blank subjects and ignore caller-supplied identities', async () => {
  for (const factory of [createHandler, require('../functions/add-staff').createHandler,
    require('../functions/create-event').createHandler]) {
    const handler = factory(assert.fail);
    const req = request({ ...wish, claims });
    req.requestContext.authorizer.jwt.claims = { ...claims, sub: '  ' };
    check(await handler(req), 401, 'UNAUTHORIZED');
  }
});

for (const status of ['CLAIMED', 'ASSIGNED', 'RECEIVED', undefined]) {
  test('cannot add a wish when staff status is ' + status, async () => {
    const { handler, writes } = setup({ member: { ...staff, status } });
    check(await handler(request()), 409, 'CONFLICT');
    assert.equal(writes.length, 0);
  });
}

test('a claim between reading and appending a wish stops the retry', async () => {
  const member = { ...staff };
  const { handler, writes } = setup({ member, write() {
    member.status = 'CLAIMED';
    throw canceled('None', 'ConditionalCheckFailed');
  } });
  check(await handler(request()), 409, 'CONFLICT');
  assert.equal(writes.length, 1);
});
