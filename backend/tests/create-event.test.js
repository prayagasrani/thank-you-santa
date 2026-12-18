const test = require('node:test');
const assert = require('node:assert/strict');
const { createHandler } = require('../functions/create-event');

const input = { name: ' Sunrise ', giftDeadline: '2026-12-22', handoverDate: '2026-12-24' };
const claims = { sub: 'user1', name: 'Asha', token_use: 'id' };
function request(data, identity = claims) {
  return {
    body: JSON.stringify(data),
    requestContext: { authorizer: { jwt: { claims: identity } } },
  };
}

test('stores organizer and index keys and returns only public event fields', async () => {
  const writes = [];
  const handler = createHandler(item => writes.push(item));
  const result = await handler(request({ ...input, organizerId: 'other', phase: 'ASSIGNED' }));
  assert.equal(result.statusCode, 201);
  const { event } = JSON.parse(result.body);
  assert.match(event.eventId, /^[\w-]{8}$/);
  assert.equal(new Date(event.createdAt).toISOString(), event.createdAt);
  const { isOrganizer, ...fields } = event;
  assert.equal(isOrganizer, true);
  assert.deepEqual(fields, {
    ...input, name: 'Sunrise', eventId: event.eventId, createdAt: event.createdAt,
    phase: 'PICKING', organizerName: 'Asha',
  });
  assert.deepEqual(writes, [{
    ...fields, organizerId: 'user1', labelCounter: 0,
    PK: 'EVENT#' + event.eventId, SK: 'META',
    GSI1PK: 'ORG#user1', GSI1SK: 'EVENT#' + event.createdAt,
  }]);
});

for (const [field, value] of [
  ['name', '  '], ['name', 42], ['giftDeadline', undefined],
  ['giftDeadline', '2026-02-29'], ['handoverDate', '2026-12-21'],
  ['handoverDate', '2026-13-01'], ['handoverDate', '24/12/2026'],
]) {
  test('rejects ' + field + ' = ' + value, async () => {
    const result = await createHandler(assert.fail)(request({ ...input, [field]: value }));
    assert.equal(result.statusCode, 400);
    const { error } = JSON.parse(result.body);
    assert.equal(error.code, 'VALIDATION_ERROR');
    assert.equal(error.details.field, field);
  });
}

test('rejects invalid JSON and missing or wrong tokens', async () => {
  const handler = createHandler(assert.fail);
  const bad = await handler({ ...request(input), body: '{' });
  assert.equal(JSON.parse(bad.body).error.code, 'INVALID_JSON');
  assert.equal((await handler({})).statusCode, 401);
  assert.equal((await handler(request(input, { ...claims, token_use: 'access' }))).statusCode, 401);
});

test('allows same-day handover and retries an ID collision', async () => {
  const ids = [];
  const handler = createHandler(item => {
    ids.push(item.eventId);
    if (ids.length === 1) throw Object.assign(new Error(), { name: 'ConditionalCheckFailedException' });
  });
  const result = await handler(request({ ...input, handoverDate: input.giftDeadline }));
  assert.equal(result.statusCode, 201);
  assert.equal(new Set(ids).size, 2);
});

test('keeps storage errors private', async () => {
  const result = await createHandler(() => { throw new Error('private'); })(request(input));
  assert.equal(result.statusCode, 500);
  assert.equal(JSON.parse(result.body).error.code, 'INTERNAL');
  assert.doesNotMatch(result.body, /private/);
});
