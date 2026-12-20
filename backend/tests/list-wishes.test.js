const test = require('node:test');
const assert = require('node:assert/strict');
const { createHandler } = require('../functions/list-wishes');

function person(name, prices, status = 'OPEN', createdAt = '2026-12-01T00:00:00Z') {
  return {
    SK: 'STAFF#' + name, staffId: name, displayName: name, role: 'Security', status, createdAt, claimedBy: 'private',
    wishes: prices.map((price, i) => ({ wishId: name + i, title: 'Gift', price, extra: 'private' })),
  };
}

const people = [person('Ramesh', [200, 500]), person('Meena', [500, 300]), person('Mahesh', [700, 1000])];
const request = {
  requestContext: { authorizer: { jwt: { claims: { sub: 'user', token_use: 'id' } } } },
  pathParameters: { eventId: 'winter' }, queryStringParameters: { budget: '1500' },
};

async function list(budget, rows = people) {
  const handler = createHandler((op, params) => {
    if (op === 'query') return { Items: rows };
    return { Item: params.Key.SK === 'META' ? { phase: 'PICKING' } : { budget } };
  });
  const result = await handler(request);
  assert.equal(result.statusCode, 200);
  assert.ok(!result.body.includes('private'));
  const data = JSON.parse(result.body);
  assert.equal(data.budget, budget);
  assert.equal(data.phase, 'PICKING');
  return data.staff.map(s => [s.displayName, ...s.wishes.map(w => w.price)]);
}

test('one card per person, highest minimum first, descending wishes within cards', async () => {
  assert.deepEqual(await list(1000), [['Mahesh', 1000, 700], ['Meena', 500, 300], ['Ramesh', 500, 200]]);
});

test('a high maximum does not give an easy-to-cover person priority', async () => {
  assert.deepEqual(await list(1000, [person('A', [1000, 200]), person('B', [600])]),
    [['B', 600], ['A', 1000, 200]]);
});

test('uses membership budget and hides over-budget wishes and empty cards', async () => {
  assert.deepEqual(await list(300), [['Meena', 300], ['Ramesh', 200]]);
  assert.deepEqual(await list(500), [['Meena', 500, 300], ['Ramesh', 500, 200]]);
  assert.deepEqual(await list(300, [person('A', [301])]), []);
});

test('₹1,500 includes ₹1,000 and excludes ₹1,501', async () => {
  assert.deepEqual(await list(1500, [person('A', [1000, 1500, 1501])]), [['A', 1500, 1000]]);
});

test('excludes claimed, assigned and received staff', async () => {
  assert.deepEqual(await list(500, ['CLAIMED', 'ASSIGNED', 'RECEIVED'].map(s => person(s, [400], s))), []);
});

test('breaks ties by registration time and then staff ID', async () => {
  assert.deepEqual(await list(300, [person('B', [200]), person('A', [200]),
    person('C', [200], 'OPEN', '2026-11-30T00:00:00Z')]), [['C', 200], ['A', 200], ['B', 200]]);
});

test('continues after an empty page and returns only public fields', async () => {
  const cursor = { PK: 'EVENT#winter', SK: 'STAFF#a' };
  const calls = [];
  const handler = createHandler((op, params) => {
    calls.push(params);
    if (op === 'get') return { Item: params.Key.SK === 'META' ? { phase: 'PICKING' } : { budget: 500 } };
    return params.ExclusiveStartKey ? { Items: [person('B', [500])] } : { Items: [], LastEvaluatedKey: cursor };
  }, 'Santa');
  const result = await handler(request);
  assert.deepEqual(calls[1].Key, { PK: 'EVENT#winter', SK: 'MEMBER#user' });
  assert.equal(calls.length, 5);
  assert.equal(calls[4].Key.SK, 'META');
  assert.equal(calls[4].ConsistentRead, true);
  for (const page of calls.slice(2, 4)) {
    assert.equal(page.KeyConditionExpression, 'PK = :event AND begins_with(SK, :staff)');
    assert.match(page.FilterExpression, /#status = :claimed AND expiresAt <= :now/);
    const { ':now': now, ...values } = page.ExpressionAttributeValues;
    assert.ok(Number.isFinite(Date.parse(now)));
    assert.deepEqual(values, { ':event': 'EVENT#winter', ':staff': 'STAFF#', ':open': 'OPEN', ':claimed': 'CLAIMED' });
    assert.equal(page.ConsistentRead, true);
  }
  assert.deepEqual(calls[3].ExclusiveStartKey, cursor);
  assert.deepEqual(JSON.parse(result.body).staff, [{ staffId: 'B', displayName: 'B', role: 'Security',
    wishes: [{ wishId: 'B0', title: 'Gift', price: 500, note: null }] }]);
});

test('requires a signed-in member of an existing event before querying staff', async () => {
  assert.equal((await createHandler(assert.fail)({})).statusCode, 401);
  const missing = await createHandler(() => ({}))(request);
  assert.equal(missing.statusCode, 404);
  assert.equal(JSON.parse(missing.body).error.code, 'EVENT_NOT_FOUND');
  const denied = await createHandler((op, params) => {
    assert.equal(op, 'get');
    return params.Key.SK === 'META' ? { Item: { phase: 'PICKING' } } : {};
  })(request);
  assert.equal(denied.statusCode, 403);
  assert.equal(JSON.parse(denied.body).error.code, 'NOT_A_MEMBER');
});

test('one staff query counts each affordable open person once, regardless of wish count', async () => {
  const calls = [];
  const handler = createHandler((op, params) => {
    calls.push(op === 'get' ? params.Key.SK : op);
    if (op === 'query') return { Items: [...people, person('Taken', [200], 'CLAIMED')] };
    return { Item: params.Key.SK === 'META' ? { phase: 'PICKING' } : { budget: 500 } };
  });
  const data = JSON.parse((await handler(request)).body);
  assert.deepEqual(calls, ['META', 'MEMBER#user', 'query', 'META']);
  assert.equal(data.staff.length, 2);
  assert.equal(data.staff.flatMap(person => person.wishes).length, 4);
});

test('a closed event returns no open gifts', async () => {
  const handler = createHandler((op, params) => {
    assert.equal(op, 'get');
    return { Item: params.Key.SK === 'META' ? { phase: 'ASSIGNED' } : { budget: 500 } };
  });
  const data = JSON.parse((await handler(request)).body);
  assert.equal(data.closed, true);
  assert.deepEqual(data.staff, []);
});

test('a concurrent receipt prevents a stale expiry from reopening the gift', async () => {
  const expired = { ...person('A', [400], 'CLAIMED'), claimedBy: 'buyer', claimedFlat: 'B',
    labelCode: 'THANKS-1', expiresAt: new Date(0).toISOString() };
  const operations = [];
  const handler = createHandler((op, params) => {
    operations.push(op);
    if (op === 'query') return { Items: [expired] };
    if (op === 'write') throw Object.assign(new Error(), { name: 'TransactionCanceledException' });
    if (params.Key.SK === 'STAFF#A') return { Item: { ...expired, status: 'RECEIVED' } };
    return { Item: params.Key.SK === 'META' ? { phase: 'PICKING' } : { budget: 500 } };
  });
  const result = await handler(request);
  assert.deepEqual(operations, ['get', 'get', 'query', 'write', 'get', 'get']);
  assert.deepEqual(JSON.parse(result.body).staff, []);
});

for (const [scenario, latest] of [
  ['phase changes', { phase: 'ASSIGNED' }],
  ['deadline moves into the past', { phase: 'PICKING', giftDeadline: '2020-01-01' }],
  ['event is removed', undefined],
]) {
  test('does not return stale cards when ' + scenario + ' during retrieval', async () => {
    let queried = false;
    const handler = createHandler((op, params) => {
      if (op === 'query') {
        queried = true;
        return { Items: people };
      }
      if (params.Key.SK !== 'META') return { Item: { budget: 500 } };
      return { Item: queried ? latest : { phase: 'PICKING' } };
    });
    const response = await handler(request);
    assert.equal(queried, true);
    assert.equal(response.statusCode, latest ? 200 : 404);
    const data = JSON.parse(response.body);
    if (latest) assert.deepEqual(data, { phase: latest.phase, budget: 500, closed: true, staff: [] });
    else assert.equal(data.error.code, 'EVENT_NOT_FOUND');
  });
}

function expiredPeople(count) {
  return Array.from({ length: count }, (_, i) => ({
    ...person(String(i), [400], 'CLAIMED'), claimedBy: 'user' + i, claimedFlat: 'flat' + i,
    expiresAt: new Date(0).toISOString(), labelCode: 'THANKS-' + i,
  }));
}

test('cleanup limits concurrency across pages and does not lose open cards', async () => {
  const expired = expiredPeople(37);
  let active = 0;
  let peak = 0;
  const handler = createHandler(async (op, params) => {
    if (op === 'get') return { Item: params.Key.SK === 'META' ? { phase: 'PICKING' } : { budget: 500 } };
    if (op === 'query') return params.ExclusiveStartKey
      ? { Items: [...expired.slice(10), person('B', [300])] }
      : { Items: expired.slice(0, 10), LastEvaluatedKey: { SK: 'STAFF#9' } };
    peak = Math.max(peak, ++active);
    await new Promise(resolve => setImmediate(resolve));
    active--;
  });
  const result = await handler(request);
  assert.equal(peak, 4);
  const cards = JSON.parse(result.body).staff;
  assert.equal(cards.length, 38);
  assert.equal(new Set(cards.map(p => p.staffId)).size, 38);
});

test('low remaining time defers cleanup, keeps open cards and resumes on refresh', async () => {
  const expired = expiredPeople(10);
  const done = new Set();
  const handler = createHandler((op, params) => {
    if (op === 'get') return { Item: params.Key.SK === 'META' ? { phase: 'PICKING' } : { budget: 500 } };
    if (op === 'query') return { Items: [person('B', [300]), ...expired.map(item =>
      done.has(item.SK) ? { ...item, status: 'OPEN' } : item)] };
    done.add(params.TransactItems[1].Update.Key.SK);
  });
  const first = await handler(request, { getRemainingTimeInMillis: () => done.size >= 4 ? 1500 : 8000 });
  assert.equal(done.size, 4);
  assert.equal(JSON.parse(first.body).staff.length, 5);
  const second = await handler(request);
  assert.equal(done.size, 10);
  assert.equal(JSON.parse(second.body).staff.length, 11);
});

// Explicit opt-in, loopback endpoint and dummy credentials only.
test('List Wishes against DynamoDB Local', { skip: process.env.TEST_DYNAMODB_LOCAL !== '1' }, async t => {
  const { DynamoDBClient, CreateTableCommand, DeleteTableCommand } = require('@aws-sdk/client-dynamodb');
  const { DynamoDBDocumentClient, PutCommand, ScanCommand, GetCommand, QueryCommand, TransactWriteCommand } = require('@aws-sdk/lib-dynamodb');
  const client = DynamoDBDocumentClient.from(new DynamoDBClient({
    endpoint: 'http://127.0.0.1:18931', region: 'ap-south-1',
    credentials: { accessKeyId: 'local', secretAccessKey: 'local' },
  }));
  const TableName = 'claims-' + require('node:crypto').randomUUID();
  await client.send(new CreateTableCommand({
    TableName, BillingMode: 'PAY_PER_REQUEST',
    AttributeDefinitions: ['PK', 'SK'].map(AttributeName => ({ AttributeName, AttributeType: 'S' })),
    KeySchema: [{ AttributeName: 'PK', KeyType: 'HASH' }, { AttributeName: 'SK', KeyType: 'RANGE' }],
  }));
  t.after(async () => {
    await client.send(new DeleteTableCommand({ TableName }));
    client.destroy();
  });
  await t.test('bulk expiry frees independent claims across the same event', async () => {
    const PK = 'EVENT#bulk';
    const put = (SK, data) => client.send(new PutCommand({ TableName, Item: { PK, SK, ...data } }));
    await put('META', { phase: 'PICKING', giftDeadline: '2099-12-31' });
    for (let i = 0; i < 12; i++) {
      const staffId = 'gift' + i;
      const flat = 'flat' + i;
      const userId = i === 0 ? 'user' : 'user' + i;
      await put('STAFF#' + staffId, { ...person(staffId, [450]), status: 'CLAIMED',
        claimedBy: userId, claimedFlat: flat, labelCode: 'THANKS-' + i, expiresAt: new Date(0).toISOString() });
      await put('MEMBER#' + userId, { flat, budget: 500, claimedStaffId: staffId });
      await put('FLAT#' + flat, { userId, staffId });
    }
    const commands = { get: GetCommand, query: QueryCommand, write: TransactWriteCommand };
    const list = require('../functions/list-wishes').createHandler((op, params, options) =>
      client.send(new commands[op](params), options), TableName);
    const result = await list({ ...request, pathParameters: { eventId: 'bulk' } },
      { getRemainingTimeInMillis: () => 9000 });
    assert.equal(result.statusCode, 200, result.body);
    assert.equal(JSON.parse(result.body).staff.length, 12);
    const saved = (await client.send(new ScanCommand({ TableName, ConsistentRead: true }))).Items;
    assert.ok(saved.filter(row => row.PK === PK).every(row => !row.claimedStaffId && !row.SK.startsWith('FLAT#')));
  });
});
