const test = require('node:test');
const assert = require('node:assert/strict');
const { createHandler } = require('../functions/mark-received');

function request(eventId = 'winter', sub = 'org') {
  return {
    requestContext: { authorizer: { jwt: { claims: { token_use: 'id', sub } } } },
    pathParameters: { eventId }, body: JSON.stringify({ labelCode: ' thanks -12 ' }),
  };
}
const event = { phase: 'PICKING', organizerId: 'org', labelCounter: 12 };
const staff = {
  SK: 'STAFF#s', staffId: 's', status: 'CLAIMED', labelCode: 'THANKS-12',
  displayName: 'Meena', role: 'Security', createdAt: '2026-01-01T00:00:00.000Z',
  wishes: [{ wishId: 'w', price: 450, title: 'Shawl', privateField: 'private' }],
  hasAffordableWish: true, claimedBy: 'resident', claimedFlat: 'A', claimedWishId: 'w',
  expiresAt: '2000-01-01T00:00:00.000Z',
};

function fixture() {
  const f = { request: request(), event: { ...event }, staff: { ...staff }, calls: [], logs: [] };
  f.run = async intercept => {
    const handler = createHandler(async (op, params) => {
      f.calls.push({ op, params });
      const result = intercept?.(op, params);
      if (result) return result;
      if (op === 'get') return { Item: f.event };
      if (op === 'query') return { Items: f.staff ? [f.staff] : [] };
    }, 'table', line => f.logs.push(JSON.parse(line)));
    const response = await handler(f.request);
    return [response.statusCode, JSON.parse(response.body)];
  };
  return f;
}

test('normalizes base64 labels, follows empty filtered pages and returns only organizer fields', async () => {
  const f = fixture();
  f.event.giftDeadline = '2000-01-01';
  f.request.isBase64Encoded = true;
  f.request.body = Buffer.from(f.request.body).toString('base64');
  const cursor = { PK: 'EVENT#winter', SK: 'STAFF#a' };
  const [status, body] = await f.run((op, params) => {
    if (op === 'query' && !params.ExclusiveStartKey) return { Items: [], LastEvaluatedKey: cursor };
  });
  assert.equal(status, 200);
  assert.deepEqual(body.staff, {
    staffId: 's', status: 'RECEIVED', labelCode: 'THANKS-12', displayName: 'Meena',
    role: 'Security', createdAt: staff.createdAt, hasAffordableWish: true,
    wishes: [{ wishId: 'w', price: 450, title: 'Shawl', note: null }],
  });
  const query = f.calls[2].params;
  assert.deepEqual(query.ExclusiveStartKey, cursor);
  assert.equal(query.ConsistentRead, true);
  assert.equal(query.ExpressionAttributeValues[':label'], 'THANKS-12');
  assert.equal(query.ExpressionAttributeValues[':event'], 'EVENT#winter');
  assert.deepEqual(f.logs, [{ action: 'mark-received', status: 200, outcome: 'RECEIVED' }]);
});

for (const [name, change, status, code] of [
  ['missing auth', f => delete f.request.requestContext, 401, 'UNAUTHORIZED'],
  ['invalid JSON', f => f.request.body = '{', 400, 'INVALID_JSON'],
  ['missing label', f => f.request.body = '{}', 400, 'VALIDATION_ERROR'],
  ['numeric label', f => f.request.body = '{"labelCode":12}', 400, 'VALIDATION_ERROR'],
  ['malformed label', f => f.request.body = '{"labelCode":"THANKS--1"}', 400, 'VALIDATION_ERROR'],
  ['missing event', f => delete f.event, 404, 'EVENT_NOT_FOUND'],
  ['another organizer', f => f.event.organizerId = 'other', 403, 'NOT_ORGANIZER'],
  ['unknown label', f => delete f.staff, 404, 'LABEL_NOT_FOUND'],
  ['open', f => f.staff.status = 'OPEN', 404, 'LABEL_NOT_FOUND'],
  ['duplicate', f => f.staff.status = 'RECEIVED', 409, 'ALREADY_RECEIVED'],
  ['unknown phase', f => f.event.phase = 'CLOSED', 409, 'CONFLICT'],
]) {
  test('rejects ' + name, async () => {
    const f = fixture();
    change(f);
    const [http, body] = await f.run();
    assert.equal(http, status);
    assert.equal(body.error.code, code);
    assert.ok(!f.calls.some(c => c.op === 'write'));
    if (status === 403) assert.equal(f.calls.length, 1);
  });
}

test('temporary conflicts retry the same transaction with a bounded attempt count', async () => {
  const f = fixture();
  let writes = 0;
  const [status, body] = await f.run(op => {
    if (op !== 'write') return;
    writes++;
    throw Object.assign(new Error(), { name: 'TransactionCanceledException',
      CancellationReasons: [{ Code: 'None' }, { Code: 'TransactionConflict' }] });
  });
  assert.equal(writes, 4);
  assert.equal(status, 409);
  assert.equal(body.error.code, 'CONFLICT');
});

test('transient conflict can recover', async () => {
  let first = true;
  const [status] = await fixture().run(op => {
    if (op === 'write' && first) {
      first = false;
      throw Object.assign(new Error(), { name: 'TransactionConflictException' });
    }
  });
  assert.equal(status, 200);
});

test('does not leak database errors', async () => {
  const f = fixture();
  const result = await f.run(() => { throw new Error('private resident data'); });
  assert.equal(result[0], 500);
  assert.doesNotMatch(JSON.stringify([result, f.logs]), /private/);
});

test('receipt transactions against DynamoDB Local', { skip: process.env.TEST_DYNAMODB_LOCAL !== '1' }, async t => {
  const { DynamoDBClient, CreateTableCommand, DeleteTableCommand } = require('@aws-sdk/client-dynamodb');
  const { DynamoDBDocumentClient, PutCommand, GetCommand, QueryCommand, TransactWriteCommand } = require('@aws-sdk/lib-dynamodb');
  const client = DynamoDBDocumentClient.from(new DynamoDBClient({
    endpoint: 'http://127.0.0.1:18931', region: 'ap-south-1',
    credentials: { accessKeyId: 'local', secretAccessKey: 'local' },
  }));
  const TableName = 'receipts-' + require('node:crypto').randomUUID();
  await client.send(new CreateTableCommand({
    TableName, BillingMode: 'PAY_PER_REQUEST',
    AttributeDefinitions: ['PK', 'SK'].map(AttributeName => ({ AttributeName, AttributeType: 'S' })),
    KeySchema: [{ AttributeName: 'PK', KeyType: 'HASH' }, { AttributeName: 'SK', KeyType: 'RANGE' }],
  }));
  t.after(async () => {
    await client.send(new DeleteTableCommand({ TableName }));
    client.destroy();
  });
  const commands = { get: GetCommand, query: QueryCommand, write: TransactWriteCommand };
  const send = (op, params) => client.send(new commands[op](params));
  const mark = createHandler(send, TableName);
  const release = require('../functions/release-claim').createHandler(send, TableName);
  const list = require('../functions/list-wishes').createHandler(send, TableName);

  for (const scenario of ['concurrent', 'late', 'individual', 'group', 'release', 'expiry', 'reclaim', 'ownership', 'reassign']) {
    await t.test(scenario, { timeout: 10000 }, async () => {
      const PK = 'EVENT#' + scenario;
      const put = (SK, item) => client.send(new PutCommand({ TableName, Item: { PK, SK, ...item } }));
      const get = async SK => (await send('get', { TableName, Key: { PK, SK }, ConsistentRead: true })).Item;
      const req = request(scenario);
      const resident = { ...request(scenario, 'resident'), body: '{"labelCode":"THANKS-12"}' };
      const group = ['group', 'reassign'].includes(scenario);
      const meta = { ...event };
      const original = { ...staff };
      if (group || scenario === 'individual') {
        meta.phase = 'ASSIGNED';
        original.status = 'ASSIGNED';
        delete original.expiresAt;
      }
      if (group) {
        original.contributors = [{ userId: 'resident', share: 250 }, { userId: 'other', share: 200 }];
        delete original.claimedBy;
        delete original.claimedFlat;
      }
      if (scenario === 'late') meta.giftDeadline = '2000-01-01';
      await put('META', meta);
      await put(staff.SK, original);
      await put('MEMBER#resident', { flat: 'A', budget: 500, claimedStaffId: 's' });
      await put('FLAT#A', { userId: 'resident', staffId: 's' });

      if (['concurrent', 'late', 'individual', 'group'].includes(scenario)) {
        let success;
        if (scenario === 'concurrent') {
          let ready = 0;
          let unblock;
          const gate = new Promise(resolve => { unblock = resolve; });
          const race = createHandler(async (op, params) => {
            if (op === 'write') {
              if (++ready === 2) unblock();
              await gate;
            }
            return send(op, params);
          }, TableName);
          const results = await Promise.all([race(req), race(req)]);
          assert.deepEqual(results.map(r => r.statusCode).sort(), [200, 409]);
          assert.equal(JSON.parse(results.find(r => r.statusCode === 409).body).error.code, 'ALREADY_RECEIVED');
          success = results.find(r => r.statusCode === 200);
        } else success = await mark(req);
        assert.equal(success.statusCode, 200, success.body);
        assert.doesNotMatch(success.body, /resident|contributors|claimedBy|receivedBy/);
        const saved = await get(staff.SK);
        assert.equal(saved.status, 'RECEIVED');
        assert.equal(saved.receivedBy, 'org');
        assert.ok(Number.isFinite(Date.parse(saved.receivedAt)));
        assert.equal(saved.expiresAt, undefined);
        assert.deepEqual(saved.contributors, original.contributors);
        assert.equal(saved.claimedBy, original.claimedBy);
        assert.equal(JSON.parse((await mark(req)).body).error.code, 'ALREADY_RECEIVED');
        assert.equal((await release(resident)).statusCode, 409);
        assert.equal((await list(resident)).statusCode, 200);
        assert.deepEqual(await get(staff.SK), saved);
        assert.equal((await get('META')).labelCounter, 12);
        assert.equal((await get('MEMBER#resident')).claimedStaffId, 's');
        assert.equal((await get('FLAT#A')).userId, 'resident');
        return;
      }

      // Commit competing changes after the label lookup and before the receipt write.
      const race = createHandler(async (op, params) => {
        if (op === 'write') {
          if (scenario === 'release') assert.equal((await release(resident)).statusCode, 200);
          if (scenario === 'expiry') assert.equal((await list(resident)).statusCode, 200);
          if (scenario === 'reclaim') await put(staff.SK, { ...original, labelCode: 'THANKS-13' });
          if (scenario === 'ownership') await put('META', { ...meta, organizerId: 'other' });
          if (scenario === 'reassign') await put(staff.SK, { ...original, contributors: [{ userId: 'new', share: 450 }] });
        }
        return send(op, params);
      }, TableName);
      const result = await race(req);
      const expected = { ownership: 'NOT_ORGANIZER', reassign: 'CONFLICT' };
      assert.equal(JSON.parse(result.body).error.code, expected[scenario] ?? 'LABEL_NOT_FOUND');
      const saved = await get(staff.SK);
      assert.equal(saved.receivedAt, undefined);
      assert.equal(saved.receivedBy, undefined);
      if (scenario === 'reclaim') assert.equal(saved.labelCode, 'THANKS-13');
    });
  }
});
