const test = require('node:test');
const assert = require('node:assert/strict');
const { createHandler } = require('../functions/my-gift');

const now = Date.parse('2026-12-20T12:00:00Z');
const event = { eventId: 'winter', organizerId: 'org', phase: 'PICKING', name: 'Winter',
  giftDeadline: '2026-12-25', organizerName: 'Asha', labelCounter: 4 };
const member = { flat: 'A', userId: 'alice', displayName: 'Alice', budget: 500,
  joinedAt: '2026-12-10T00:00:00Z', claimedStaffId: 's1' };
const wish = { wishId: 'w1', title: 'Shawl', price: 450 };
const staff = { staffId: 's1', displayName: 'Meena', role: 'Security', status: 'CLAIMED',
  claimedBy: 'alice', claimedFlat: 'A', claimedAt: new Date(now - 1000).toISOString(),
  expiresAt: new Date(now + 1000).toISOString(), labelCode: 'THANKS-4', claimedWishId: 'w1',
  wishes: [{ ...wish, internal: 'private' }, { wishId: 'w2', title: 'private', price: 700 }] };
const parts = [{ userId: 'alice', share: 225 }, { userId: 'bob', share: 225 }];
const group = { ...staff, status: 'ASSIGNED', claimedAt: undefined, expiresAt: undefined,
  contributors: parts, claimedBy: undefined, claimedFlat: undefined };
const records = { META: event, 'MEMBER#alice': member, 'STAFF#s1': staff,
  'MEMBER#bob': { userId: 'bob', displayName: 'Bobby', claimedStaffId: 's1', flat: 'B-999' } };

function request(sub = 'alice') {
  return { pathParameters: { eventId: 'winter', userId: 'bob' }, queryStringParameters: { userId: 'bob' },
    requestContext: { authorizer: { jwt: { claims: { token_use: 'id', sub } } } } };
}

function setup(changes = {}, write = assert.fail) {
  const items = { ...records, ...changes };
  const handler = createHandler((op, params) => {
    if (op === 'write') return write(params, items);
    assert.equal(op, 'snapshot');
    return { Responses: params.TransactItems.map(({ Get }) => {
      assert.equal(Get.Key.PK, 'EVENT#winter');
      return { Item: items[Get.Key.SK] };
    }) };
  }, 'Santa', () => now);
  return async (sub, status = 200) => {
    const res = await handler(request(sub));
    assert.equal(res.statusCode, status, res.body);
    assert.match(res.headers['cache-control'], /no-store/);
    assert.doesNotMatch(res.body, /private|organizerId|claimedBy|claimedStaffId|userId|labelCounter/);
    return JSON.parse(res.body);
  };
}

test('requires authentication and handles missing events and nonmembers', async () => {
  assert.equal((await createHandler(assert.fail)({})).statusCode, 401);
  assert.equal((await setup({ META: undefined })('alice', 404)).error.code, 'EVENT_NOT_FOUND');
  const result = await setup()('org');
  assert.equal(result.event.isOrganizer, true);
  assert.equal(result.membership, null);
  assert.equal(result.gift, null);
});

test('a membership alone never creates a default gift', async () => {
  const data = await setup({ 'MEMBER#alice': { ...member, claimedStaffId: undefined } })();
  assert.equal(data.gift, null);
  assert.equal(data.membership.budget, 500);
  assert.equal(data.membership.eventId, 'winter');
});

test('returns only the authenticated resident’s selected wish and current release eligibility', async () => {
  const { gift } = await setup()();
  assert.deepEqual(gift, { staffId: 's1', displayName: 'Meena', role: 'Security', wish: { ...wish, note: null },
    source: 'SELF_PICK', status: 'CLAIMED', expiresAt: staff.expiresAt, labelCode: 'THANKS-4',
    canRelease: true, group: null });
  for (const change of [{ phase: 'ASSIGNED' }, { giftDeadline: '2026-12-19' }]) {
    assert.equal((await setup({ META: { ...event, ...change } })()).gift.canRelease, false);
  }
});

for (const status of ['ASSIGNED', 'RECEIVED']) {
  test('returns personal and group assignments with status ' + status, async () => {
    const single = await setup({ 'STAFF#s1': { ...staff, status, claimedAt: undefined, expiresAt: undefined } })();
    assert.equal(single.gift.source, 'FILL_GAPS');
    assert.equal(single.gift.group, null);
    assert.equal(single.gift.canRelease, false);
    const load = setup({ 'STAFF#s1': { ...group, status } });
    const { gift } = await load();
    assert.deepEqual(gift.group, { myShare: 225, total: 450, partners: ['Bobby'] });
    assert.doesNotMatch(JSON.stringify(gift), /B-999/);
    assert.equal(gift.source, 'FILL_GAPS');
    assert.equal(gift.status, status);
    assert.equal(gift.canRelease, false);
    assert.equal(gift.expiresAt, null);
    assert.equal((await load('bob')).gift.labelCode, gift.labelCode);
  });
}

test('denies mismatched links without revealing another resident’s label', async () => {
  for (const row of [{ ...staff, claimedBy: 'other' }, { ...group, contributors: [parts[1], { userId: 'other', share: 225 }] }]) {
    const body = await setup({ 'STAFF#s1': row })('alice', 409);
    assert.equal(body.error.code, 'CONFLICT');
    assert.equal(body.gift, undefined);
  }
});

test('rereads after a receipt wins the expiry race', async () => {
  const load = setup({ 'STAFF#s1': { ...staff, expiresAt: new Date(now).toISOString() } }, (_, items) => {
    items['STAFF#s1'] = { ...staff, status: 'RECEIVED', expiresAt: undefined };
    throw Object.assign(new Error(), { name: 'TransactionCanceledException' });
  });
  const { gift } = await load();
  assert.equal(gift.status, 'RECEIVED');
  assert.equal(gift.source, 'SELF_PICK');
  assert.equal(gift.canRelease, false);
  assert.equal(gift.expiresAt, null);
});

test('My Gift snapshots and expiry against DynamoDB Local', { skip: process.env.TEST_DYNAMODB_LOCAL !== '1' }, async t => {
  const { DynamoDBClient, CreateTableCommand, DeleteTableCommand } = require('@aws-sdk/client-dynamodb');
  const { DynamoDBDocumentClient, PutCommand, GetCommand, TransactGetCommand, TransactWriteCommand } = require('@aws-sdk/lib-dynamodb');
  const client = DynamoDBDocumentClient.from(new DynamoDBClient({
    endpoint: 'http://127.0.0.1:18931', region: 'ap-south-1', credentials: { accessKeyId: 'local', secretAccessKey: 'local' },
  }), { marshallOptions: { removeUndefinedValues: true } });
  const TableName = 'my-gift-' + require('node:crypto').randomUUID();
  await client.send(new CreateTableCommand({
    TableName, BillingMode: 'PAY_PER_REQUEST',
    AttributeDefinitions: ['PK', 'SK'].map(AttributeName => ({ AttributeName, AttributeType: 'S' })),
    KeySchema: [{ AttributeName: 'PK', KeyType: 'HASH' }, { AttributeName: 'SK', KeyType: 'RANGE' }],
  }));
  t.after(async () => {
    await client.send(new DeleteTableCommand({ TableName }));
    client.destroy();
  });
  const PK = 'EVENT#winter';
  const put = (SK, row) => client.send(new PutCommand({ TableName, Item: { PK, SK, ...row } }));
  const read = async SK => (await client.send(new GetCommand({ TableName, Key: { PK, SK }, ConsistentRead: true }))).Item;
  const handler = createHandler((op, params) => client.send(op === 'snapshot'
    ? new TransactGetCommand(params) : new TransactWriteCommand(params)), TableName, () => now);
  for (const [key, value] of Object.entries(records)) await put(key, value);
  await put('STAFF#s1', group);
  const result = await handler(request());
  assert.equal(result.statusCode, 200, result.body);
  assert.deepEqual(JSON.parse(result.body).gift.group, { myShare: 225, total: 450, partners: ['Bobby'] });
  await put('STAFF#s1', { ...staff, expiresAt: new Date(now).toISOString() });
  await put('FLAT#A', { userId: 'alice', staffId: 's1' });
  assert.equal(JSON.parse((await handler(request())).body).gift, null);
  assert.equal((await read('STAFF#s1')).status, 'OPEN');
  assert.equal((await read('MEMBER#alice')).claimedStaffId, undefined);
  assert.equal(await read('FLAT#A'), undefined);
});
