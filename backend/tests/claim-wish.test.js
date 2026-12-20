const test = require('node:test');
const assert = require('node:assert/strict');
const { createHandler } = require('../functions/claim-wish');

function request(user = 'a', staffId = 'meena', wishId = 'cap', expectedPrice = wishId === 'mug' ? 500 : 450) {
  return {
    requestContext: { authorizer: { jwt: { claims: { sub: user, token_use: 'id' } } } },
    pathParameters: { eventId: 'winter' }, body: JSON.stringify({ staffId, wishId, expectedPrice }),
  };
}

const rows = {
  META: { labelCounter: 11, phase: 'PICKING' },
  'MEMBER#a': { flat: 'A', budget: 500 },
  'MEMBER#b': { flat: 'B', budget: 500 },
  'MEMBER#c': { flat: 'A', budget: 500 },
};
for (const id of ['meena', 'ramesh']) {
  rows['STAFF#' + id] = {
    staffId: id, displayName: id, role: 'Security', status: 'OPEN',
    wishes: [{ wishId: 'cap', title: 'Cap', price: 450 }, { wishId: 'mug', title: 'Mug', price: 500 }],
  };
}

test('claim binds all writes to the authenticated member and stored price', async () => {
  let items;
  const handler = createHandler((op, params) => {
    if (op === 'get') return { Item: rows[params.Key.SK] };
    items = params.TransactItems;
  }, 'Santa');
  const result = await handler(request());
  assert.equal(result.statusCode, 201);
  const { gift } = JSON.parse(result.body);
  assert.equal(gift.labelCode, 'THANKS-12');
  assert.equal(gift.wish.price, 450);
  const [{ Update: staff }, { Update: member }, { Put: flat }, { Update: counter }] = items;
  assert.match(staff.ConditionExpression, /#status = :open AND wishes = :previous/);
  assert.equal(staff.ExpressionAttributeValues[':open'], 'OPEN');
  assert.equal(Date.parse(gift.expiresAt) - Date.parse(staff.ExpressionAttributeValues[':now']), 48 * 3600000);
  assert.equal(member.Key.SK, 'MEMBER#a');
  assert.match(member.ConditionExpression, /attribute_not_exists\(claimedStaffId\)/);
  assert.equal(flat.Item.SK, 'FLAT#A');
  assert.equal(flat.ConditionExpression, 'attribute_not_exists(PK)');
  assert.match(counter.ConditionExpression, /labelCounter = :previous AND #phase = :picking/);
  assert.equal(counter.ExpressionAttributeValues[':next'], 12);
});

for (const [code, data, req] of [
  ['UNAUTHORIZED', {}, {}],
  ['INVALID_JSON', {}, { ...request(), body: '{' }],
  ['VALIDATION_ERROR', {}, { ...request(), body: '{}' }],
  ['EVENT_NOT_FOUND', { META: undefined }],
  ['NOT_A_MEMBER', {}, request('unknown')],
  ['STAFF_NOT_FOUND', {}, request('a', 'missing')],
  ['WISH_NOT_FOUND', {}, request('a', 'meena', 'missing')],
  ['ALREADY_TAKEN', { 'STAFF#meena': { status: 'CLAIMED' } }],
  ['ALREADY_HAVE_GIFT', { 'MEMBER#a': { flat: 'A', claimedStaffId: 'ramesh' } }],
  ['FLAT_ALREADY_CLAIMED', { 'FLAT#A': { userId: 'c' } }],
  ['PICKING_CLOSED', { META: { phase: 'ASSIGNED' } }],
  ['PICKING_CLOSED', { META: { phase: 'PICKING', giftDeadline: '2020-01-01' } }],
  ['OVER_BUDGET', { 'MEMBER#a': { flat: 'A', budget: 300 } }],
]) {
  test('no writes for ' + code, async () => {
    const handler = createHandler((op, params) => {
      assert.equal(op, 'get');
      return { Item: { ...rows, ...data }[params.Key.SK] };
    });
    assert.equal(JSON.parse((await handler(req ?? request())).body).error.code, code);
  });
}

test('rechecks availability after a transaction conflict', async () => {
  let writes = 0;
  const handler = createHandler((op, params) => {
    if (op === 'get') {
      return { Item: writes && params.Key.SK === 'STAFF#meena' ? { status: 'CLAIMED' } : rows[params.Key.SK] };
    }
    writes++;
    throw Object.assign(new Error(), { name: 'TransactionCanceledException' });
  });
  const result = await handler(request());
  assert.equal(result.statusCode, 409);
  assert.equal(JSON.parse(result.body).error.code, 'ALREADY_TAKEN');
  assert.equal(writes, 1);
});

// Explicit opt-in, loopback endpoint and dummy credentials only.
test('parallel writes against DynamoDB Local', { skip: process.env.TEST_DYNAMODB_LOCAL !== '1' }, async t => {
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
  for (const scenario of ['double release', 'release between reads', 'expiry', 'receipt', 'reclaim', 'wrong lock']) {
    await t.test('release vs ' + scenario, { timeout: 10000 }, async () => {
      const eventId = 'release-' + scenario;
      const PK = 'EVENT#' + eventId;
      const req = { ...request(), pathParameters: { eventId } };
      const commands = { get: GetCommand, query: QueryCommand, write: TransactWriteCommand };
      const send = (op, params) => client.send(new commands[op](params));
      const get = async SK => (await send('get', { TableName, Key: { PK, SK }, ConsistentRead: true })).Item;
      const put = Item => client.send(new PutCommand({ TableName, Item }));
      for (const [SK, row] of Object.entries(rows)) await put({ PK, SK, ...row });
      const claim = createHandler(send, TableName);
      const first = await claim(req);
      assert.equal(first.statusCode, 201, first.body);
      const { labelCode } = JSON.parse(first.body).gift;
      const releaseReq = { ...req, body: JSON.stringify({ labelCode }) };
      const release = require('../functions/release-claim').createHandler;
      const staffKey = 'STAFF#meena';
      const original = await get(staffKey);
      if (scenario === 'expiry') await put({ ...original, expiresAt: new Date(0).toISOString() });
      if (scenario === 'wrong lock') await put({ ...await get('FLAT#A'), userId: 'other' });

      // Force the competing operation during the reads or just before commit.
      let attempted = false;
      const handler = release(async (op, params) => {
        if (scenario === 'release between reads' && op === 'get' && params.Key.SK === staffKey) {
          const winner = await release(send, TableName)(releaseReq);
          assert.equal(winner.statusCode, 200);
        }
        if (op === 'write') {
          attempted = true;
          if (scenario === 'double release') {
            const winner = await release(send, TableName)(releaseReq);
            assert.equal(winner.statusCode, 200);
          } else if (scenario === 'expiry') {
            const list = require('../functions/list-wishes').createHandler(send, TableName);
            assert.equal((await list(req)).statusCode, 200);
          } else if (scenario === 'receipt') {
            await send('write', { TransactItems: [{ Update: {
              TableName, Key: { PK, SK: staffKey },
              ConditionExpression: '#s = :claimed AND labelCode = :label',
              UpdateExpression: 'SET #s = :received',
              ExpressionAttributeNames: { '#s': 'status' },
              ExpressionAttributeValues: { ':claimed': 'CLAIMED', ':received': 'RECEIVED', ':label': labelCode },
            } }] });
          }
        }
        return send(op, params);
      }, TableName);
      const result = await handler(releaseReq);
      assert.equal(attempted, scenario !== 'release between reads');
      if (scenario === 'reclaim') {
        assert.equal(result.statusCode, 200, result.body);
        const next = await claim(req);
        assert.equal(next.statusCode, 201, next.body);
        const newLabel = JSON.parse(next.body).gift.labelCode;
        assert.notEqual(newLabel, labelCode);
        const delayed = await release(send, TableName)(releaseReq);
        assert.equal(JSON.parse(delayed.body).error.code, 'CONFLICT');
        assert.equal((await get(staffKey)).labelCode, newLabel);
      } else {
        assert.equal(result.statusCode, 409, result.body);
        const expected = { receipt: 'CANNOT_RELEASE', 'wrong lock': 'CONFLICT' };
        assert.equal(JSON.parse(result.body).error.code, expected[scenario] ?? 'NO_GIFT');
        assert.equal((await get('META')).labelCounter, 12);
      }
      const staff = await get(staffKey);
      const member = await get('MEMBER#a');
      const lock = await get('FLAT#A');
      if (['double release', 'release between reads', 'expiry'].includes(scenario)) {
        assert.equal(staff.status, 'OPEN');
        assert.equal(staff.labelCode, undefined);
        assert.equal(member.claimedStaffId, undefined);
        assert.equal(lock, undefined);
      } else {
        assert.equal(staff.status, scenario === 'receipt' ? 'RECEIVED' : 'CLAIMED');
        assert.equal(member.claimedStaffId, 'meena');
        assert.equal(lock.userId, scenario === 'wrong lock' ? 'other' : 'a');
        if (scenario === 'wrong lock') assert.deepEqual(staff, original);
      }
    });
  }

  await t.test('simultaneous list refreshes reopen an expired gift and free both locks once', async () => {
    const PK = 'EVENT#expiry';
    const put = Item => client.send(new PutCommand({ TableName, Item }));
    const get = async SK => (await client.send(new GetCommand({
      TableName, Key: { PK, SK }, ConsistentRead: true,
    }))).Item;
    for (const [SK, row] of Object.entries(rows)) await put({ PK, SK, ...row });
    const commands = { get: GetCommand, query: QueryCommand, write: TransactWriteCommand };
    const send = (op, params) => client.send(new commands[op](params));
    const claim = createHandler(send, TableName);
    const list = require('../functions/list-wishes').createHandler(send, TableName);
    const req = { ...request(), pathParameters: { eventId: 'expiry' } };
    assert.equal((await claim(req)).statusCode, 201);
    const original = await get('STAFF#meena');
    assert.equal(JSON.parse((await list(req)).body).staff.length, 1);
    await put({ ...original, expiresAt: new Date(0).toISOString() });
    const responses = await Promise.all([list(req), list(req)]);
    for (const result of responses) assert.equal(result.statusCode, 200, result.body);
    const reopened = await get('STAFF#meena');
    assert.equal(reopened.status, 'OPEN');
    for (const key of ['claimedBy', 'claimedFlat', 'claimedAt', 'claimedWishId', 'labelCode', 'expiresAt']) {
      assert.equal(reopened[key], undefined);
    }
    assert.equal(await get('FLAT#A'), undefined);
    assert.equal((await get('MEMBER#a')).claimedStaffId, undefined);
    assert.equal(JSON.parse((await list(req)).body).staff.length, 2);
    assert.equal((await claim(req)).statusCode, 201);
    assert.notEqual((await get('STAFF#meena')).labelCode, original.labelCode);
  });

  await t.test('higher budgets can see and claim cheaper gifts alongside smaller budgets', async () => {
    const PK = 'EVENT#inclusive';
    const data = { ...rows, 'MEMBER#a': { flat: 'A', budget: 1000 },
      'MEMBER#b': { flat: 'B', budget: 1500 } };
    data['MEMBER#c'] = { flat: 'C', budget: 500 };
    for (const [SK, row] of Object.entries(data)) {
      await client.send(new PutCommand({ TableName, Item: { PK, SK, ...row } }));
    }
    const commands = { get: GetCommand, query: QueryCommand, write: TransactWriteCommand };
    const send = (op, params) => client.send(new commands[op](params));
    const claim = createHandler(send, TableName);
    const list = require('../functions/list-wishes').createHandler(send, TableName);
    const req = (user, staff) => ({ ...request(user, staff), pathParameters: { eventId: 'inclusive' } });
    const visible = async user => JSON.parse((await list(req(user))).body).staff.map(s => s.staffId);
    for (const user of ['a', 'b', 'c']) assert.deepEqual(await visible(user), ['meena', 'ramesh']);
    assert.equal((await claim(req('b'))).statusCode, 201);
    assert.deepEqual(await visible('c'), ['ramesh']);
    assert.equal((await claim(req('a', 'ramesh'))).statusCode, 201);
    assert.deepEqual(await visible('c'), []);
  });

  for (const [id, other, expected] of [
    ['same-person', request('b', 'meena', 'mug'), 'ALREADY_TAKEN'],
    ['same-flat', request('c', 'ramesh'), 'FLAT_ALREADY_CLAIMED'],
    ['same-user', request('a', 'ramesh'), 'ALREADY_HAVE_GIFT'],
    ['independent', request('b', 'ramesh'), null],
    ['duplicate', request(), null],
  ]) {
    await t.test(id, { timeout: 10000 }, async () => {
      const PK = 'EVENT#' + id;
      for (const [SK, row] of Object.entries(rows)) {
        await client.send(new PutCommand({ TableName, Item: { PK, SK, ...row } }));
      }
      // Both requests read OPEN before either transaction can run.
      let ready = 0;
      let release;
      const gate = new Promise(resolve => { release = resolve; });
      const handler = createHandler(async (op, params) => {
        if (op === 'get') return client.send(new GetCommand(params));
        if (++ready === 2) release();
        await gate;
        return client.send(new TransactWriteCommand(params));
      }, TableName);
      const results = await Promise.all([request(), other].map(req => handler({ ...req, pathParameters: { eventId: id } })));
      const wins = id === 'independent' ? 2 : 1;
      assert.equal(results.filter(r => r.statusCode === 201).length, expected ? 1 : 2, JSON.stringify(results));
      if (id === 'duplicate') assert.deepEqual(JSON.parse(results[0].body), JSON.parse(results[1].body));
      if (expected) assert.equal(JSON.parse(results.find(r => r.statusCode === 409).body).error.code, expected);
      const { Items } = await client.send(new ScanCommand({ TableName, ConsistentRead: true }));
      const saved = Items.filter(row => row.PK === PK);
      const claimed = saved.filter(row => row.status === 'CLAIMED');
      assert.equal(claimed.length, wins);
      assert.equal(new Set(claimed.map(row => row.labelCode)).size, wins);
      assert.equal(saved.filter(row => row.SK.startsWith('FLAT#')).length, wins);
      assert.equal(saved.filter(row => row.claimedStaffId).length, wins);
      assert.equal(saved.find(row => row.SK === 'META').labelCounter, 11 + wins);

      const list = require('../functions/list-wishes').createHandler((op, params) =>
        client.send(op === 'get' ? new GetCommand(params) : new QueryCommand(params)), TableName);
      const refreshed = await list({ ...request('b'), pathParameters: { eventId: id } });
      assert.equal(refreshed.statusCode, 200);
      const visible = JSON.parse(refreshed.body).staff.map(person => person.staffId);
      assert.equal(visible.length, 2 - wins);
      assert.ok(claimed.every(row => !visible.includes(row.staffId)));
    });
  }
});

test('only the original resident can replay an active claim for the exact wish', async () => {
  const expiresAt = new Date(Date.now() + 60000).toISOString();
  const staff = { ...rows['STAFF#meena'], status: 'CLAIMED', claimedBy: 'a',
    claimedWishId: 'cap', labelCode: 'THANKS-12', expiresAt };
  let writes = 0;
  const data = { ...rows, 'STAFF#meena': staff };
  const handler = createHandler((op, params) => {
    if (op !== 'get') writes++;
    return { Item: data[params.Key.SK] };
  });
  const replay = await handler(request());
  assert.equal(replay.statusCode, 201);
  const { gift } = JSON.parse(replay.body);
  assert.equal(gift.expiresAt, expiresAt);
  assert.equal(gift.labelCode, staff.labelCode);
  assert.equal(gift.canRelease, true);
  for (const event of [{ phase: 'ASSIGNED' }, { phase: 'PICKING', giftDeadline: '2020-01-01' }]) {
    data.META = event;
    const closed = await handler(request());
    assert.equal(closed.statusCode, 201);
    assert.deepEqual(JSON.parse(closed.body).gift, { ...gift, canRelease: false });
  }
  data.META = rows.META;
  const changed = await handler(request('a', 'meena', 'cap', 449));
  assert.equal(changed.statusCode, 409);
  assert.equal(JSON.parse(changed.body).error.details.field, 'expectedPrice');
  for (const req of [request('a', 'meena', 'mug'), request('b')]) {
    const result = await handler(req);
    assert.equal(result.statusCode, 409);
    assert.doesNotMatch(result.body, /THANKS-12/);
  }
  staff.expiresAt = new Date(0).toISOString();
  assert.equal((await handler(request())).statusCode, 409);
  assert.equal(writes, 0);
});

for (const change of [{ price: 490 }, { title: 'Different gift' }, { note: 'New size' }]) {
  test('rejects a changed wish ' + Object.keys(change)[0] + ' after contention', async () => {
    let writes = 0;
    const handler = createHandler((op, params) => {
      if (op === 'get') {
        const row = rows[params.Key.SK];
        if (writes && params.Key.SK === 'STAFF#meena') {
          return { Item: { ...row, wishes: [{ ...row.wishes[0], ...change }, row.wishes[1]] } };
        }
        return { Item: row };
      }
      writes++;
      throw Object.assign(new Error(), { name: 'TransactionConflictException' });
    });
    const result = await handler(request());
    assert.equal(result.statusCode, 409);
    assert.equal(JSON.parse(result.body).error.code, 'CONFLICT');
    assert.equal(writes, 1);
  });
}

test('a concurrent unrelated wish edit still allows the original selection', async () => {
  let writes = 0;
  const handler = createHandler((op, params) => {
    if (op === 'get') {
      const row = rows[params.Key.SK];
      if (writes && params.Key.SK === 'STAFF#meena') {
        return { Item: { ...row, wishes: [row.wishes[0], { ...row.wishes[1], price: 480 }] } };
      }
      return { Item: row };
    }
    if (++writes === 1) throw Object.assign(new Error(), { name: 'TransactionConflictException' });
  });
  const result = await handler(request());
  assert.equal(result.statusCode, 201);
  assert.equal(JSON.parse(result.body).gift.wish.price, 450);
  assert.equal(writes, 2);
});

test('requires a whole-rupee confirmation price before any database access', async () => {
  for (const expectedPrice of [undefined, null, '450', true, 0, -1, 450.5, 5001]) {
    const body = JSON.stringify({ staffId: 'meena', wishId: 'cap', expectedPrice });
    const result = await createHandler(assert.fail)({ ...request(), body });
    assert.equal(result.statusCode, 400);
    const { error } = JSON.parse(result.body);
    assert.equal(error.code, 'VALIDATION_ERROR');
    assert.equal(error.details.field, 'expectedPrice');
  }
});

test('a price increase or decrease since confirmation requires a new confirmation', async () => {
  const handler = createHandler((op, params) => {
    assert.equal(op, 'get');
    return { Item: rows[params.Key.SK] };
  });
  for (const shown of [400, 500]) {
    const result = await handler(request('a', 'meena', 'cap', shown));
    assert.equal(result.statusCode, 409);
    const { error } = JSON.parse(result.body);
    assert.equal(error.code, 'CONFLICT');
    assert.equal(error.details.field, 'expectedPrice');
  }
});
