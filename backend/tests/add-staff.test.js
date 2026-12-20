const test = require('node:test');
const assert = require('node:assert/strict');
const { createHandler } = require('../functions/add-staff');

const staff = { displayName: ' Meena ', role: 'Housekeeping', consent: true, wishes: [{ title: 'Scarf', price: 450 }] };
const wish = { title: ' Shawl ', price: 500 };
const claims = { sub: 'organizer1', token_use: 'id' };

function request(data = staff, identity = claims) {
  return {
    pathParameters: { eventId: 'winter' },
    requestContext: { authorizer: { jwt: { claims: identity } } },
    body: JSON.stringify(data),
  };
}

function checkError(result, status, code, field) {
  assert.equal(result.statusCode, status);
  const { error } = JSON.parse(result.body);
  assert.equal(error.code, code);
  if (field) assert.equal(error.details.field, field);
}

test('checks ownership and saves staff with consent in one transaction', async () => {
  const writes = [];
  const handler = createHandler(items => writes.push(items), 'Santa');
  const result = await handler(request({
    ...staff, organizerId: 'fake', staffId: 'fake', status: 'CLAIMED', role: ' Security ',
    wishes: [wish, { title: 'Thermos', price: 800, note: ' Steel ' }],
  }));
  assert.equal(result.statusCode, 201);
  const saved = JSON.parse(result.body).staff;
  assert.match(saved.staffId, /^[\w-]{8}$/);
  assert.equal(new Date(saved.createdAt).toISOString(), saved.createdAt);
  const [first, second] = saved.wishes;
  assert.ok(first.wishId && second.wishId && first.wishId !== second.wishId);
  assert.deepEqual(saved, {
    staffId: saved.staffId, displayName: 'Meena', role: 'Security', createdAt: saved.createdAt,
    status: 'OPEN', labelCode: null, hasAffordableWish: true,
    wishes: [
      { wishId: first.wishId, title: 'Shawl', price: 500, note: null },
      { wishId: second.wishId, title: 'Thermos', price: 800, note: 'Steel' },
    ],
  });
  assert.deepEqual(writes, [[
    { ConditionCheck: {
      TableName: 'Santa', Key: { PK: 'EVENT#winter', SK: 'META' },
      ConditionExpression: 'organizerId = :user AND attribute_not_exists(matchingUntil)',
      ExpressionAttributeValues: { ':user': claims.sub },
      ReturnValuesOnConditionCheckFailure: 'ALL_OLD',
    } },
    { Put: {
      TableName: 'Santa', ConditionExpression: 'attribute_not_exists(PK)',
      Item: { ...saved, PK: 'EVENT#winter', SK: 'STAFF#' + saved.staffId, consentAt: saved.createdAt },
    } },
  ]]);
});

test('accepts a base64 request with one wish', async () => {
  const req = request();
  req.body = Buffer.from(req.body).toString('base64');
  req.isBase64Encoded = true;
  const result = await createHandler(() => {})(req);
  assert.equal(result.statusCode, 201);
  const { staff } = JSON.parse(result.body);
  assert.equal(staff.role, 'Housekeeping');
  assert.equal(staff.wishes.length, 1);
  assert.equal(staff.wishes[0].title, 'Scarf');
  assert.equal(staff.hasAffordableWish, true);
});

for (const prices of [[501], [501, 700], [501, 700, 900]]) {
  test('rejects prices ' + prices.join(', ') + ' before writing', async () => {
    const wishes = prices.map(price => ({ title: 'Gift ' + price, price }));
    const result = await createHandler(assert.fail)(request({ ...staff, wishes }));
    checkError(result, 400, 'NEEDS_AFFORDABLE_WISH', 'wishes');
  });
}

for (const prices of [[500], [700, 500], [700, 500, 900], [499, 700, 900]]) {
  test('accepts wish prices ' + prices.join(', '), async () => {
    const wishes = prices.map(price => ({ title: 'Gift ' + price, price }));
    const result = await createHandler(() => {})(request({ ...staff, wishes }));
    assert.equal(result.statusCode, 201);
    assert.equal(JSON.parse(result.body).staff.hasAffordableWish, true);
  });
}

for (const [data, field, code = 'VALIDATION_ERROR'] of [
  [{ displayName: '  ' }, 'displayName'],
  ...[undefined, null, '', '   ', 42].map(role => [{ role }, 'role']),
  [{ consent: undefined }, 'consent', 'CONSENT_REQUIRED'],
  [{ consent: false }, 'consent', 'CONSENT_REQUIRED'],
  [{ consent: 'true' }, 'consent', 'CONSENT_REQUIRED'],
  [{ wishes: undefined }, 'wishes'],
  [{ wishes: [] }, 'wishes'],
  [{ wishes: null }, 'wishes'],
  [{ wishes: Array(4).fill(wish) }, 'wishes', 'TOO_MANY_WISHES'],
  [{ wishes: [null] }, 'wishes[0].title'],
  [{ wishes: [wish, { title: ' ', price: 10 }] }, 'wishes[1].title'],
  [{ wishes: [{ ...wish, note: true }] }, 'wishes[0].note'],
  ...[0, -5, 3.5, '500'].map(price => [{ wishes: [{ ...wish, price }] }, 'wishes[0].price']),
]) {
  test('rejects ' + JSON.stringify(data), async () => {
    const result = await createHandler(assert.fail)(request({ ...staff, ...data }));
    checkError(result, 400, code, field);
  });
}

test('rejects unauthenticated requests and access tokens', async () => {
  const handler = createHandler(assert.fail);
  checkError(await handler({}), 401, 'UNAUTHORIZED');
  checkError(await handler(request(staff, { ...claims, token_use: 'access' })), 401, 'UNAUTHORIZED');
});

test('rejects missing event ID and malformed JSON', async () => {
  const handler = createHandler(assert.fail);
  checkError(await handler({ ...request(), pathParameters: {} }), 400, 'VALIDATION_ERROR', 'eventId');
  checkError(await handler({ ...request(), body: '{' }), 400, 'INVALID_JSON');
});

const failed = { Code: 'ConditionalCheckFailed' };
for (const [reasons, status, code] of [
  [[failed], 404, 'EVENT_NOT_FOUND'],
  [[{ ...failed, Item: { PK: 'EVENT#winter', organizerId: 'private' } }], 403, 'NOT_ORGANIZER'],
  [[{ Code: 'None' }, failed], 409, 'CONFLICT'],
  [undefined, 500, 'INTERNAL'],
]) {
  test('returns ' + code + ' without disclosing stored data', async () => {
    const result = await createHandler(() => {
      throw Object.assign(new Error('private'), {
        name: 'TransactionCanceledException', CancellationReasons: reasons,
      });
    })(request());
    checkError(result, status, code);
    assert.doesNotMatch(result.body, /private/);
  });
}

function canceled(...reasons) {
  return Object.assign(new Error(), { name: 'TransactionCanceledException', CancellationReasons: reasons });
}

test('duplicate submissions are blocked per event, even with concurrent requests', async () => {
  const markers = new Set();
  const handler = createHandler(([, record, marker]) => {
    const { PK, SK, staffId } = marker.Put.Item;
    assert.equal(marker.Put.ConditionExpression, 'attribute_not_exists(PK)');
    assert.equal(record.Put.Item.staffId, staffId);
    assert.equal(record.Put.Item.PK, PK);
    const key = PK + '/' + SK;
    if (markers.has(key)) throw canceled({}, {}, failed);
    markers.add(key);
  }, 'Santa');
  const req = request({ ...staff, submissionId: 'save-1' });
  const results = await Promise.all([handler(req), handler(req)]);
  assert.deepEqual(results.map(r => r.statusCode).sort(), [201, 409]);
  checkError(results.find(r => r.statusCode === 409), 409, 'CONFLICT', 'submissionId');
  assert.deepEqual([...markers], ['EVENT#winter/STAFF_REQUEST#save-1']);
  assert.equal((await handler(request({ ...staff, submissionId: 'save-2' }))).statusCode, 201);
  assert.equal((await handler({ ...req, pathParameters: { eventId: 'spring' } })).statusCode, 201);
});

test('staff ID collisions regenerate only the ID and keep the submission key', async () => {
  const writes = [];
  const handler = createHandler(items => {
    writes.push(items);
    if (writes.length < 3) throw canceled({}, failed);
  });
  const result = await handler(request({ ...staff, submissionId: 'save-1' }));
  assert.equal(result.statusCode, 201);
  const stored = writes.map(items => items[1].Put.Item);
  assert.equal(new Set(stored.map(item => item.staffId)).size, 3);
  assert.equal(JSON.parse(result.body).staff.staffId, stored[2].staffId);
  for (const [i, item] of stored.entries()) {
    assert.equal(item.SK, 'STAFF#' + item.staffId);
    assert.deepEqual(item.wishes, stored[0].wishes);
    assert.equal(writes[i][2].Put.Item.SK, 'STAFF_REQUEST#save-1');
  }
});

test('stops after three collisions and never retries a duplicate submission', async () => {
  for (const [reasons, expected] of [[[{}, failed], 3], [[{}, failed, failed], 1]]) {
    let count = 0;
    const handler = createHandler(() => { count++; throw canceled(...reasons); });
    checkError(await handler(request({ ...staff, submissionId: 'save-1' })), 409, 'CONFLICT',
      expected === 1 ? 'submissionId' : undefined);
    assert.equal(count, expected);
  }
});

test('rejects malformed submission IDs before writing', async () => {
  for (const submissionId of [null, 3, '', 'a#b', 'a'.repeat(65)]) {
    const result = await createHandler(assert.fail)(request({ ...staff, submissionId }));
    checkError(result, 400, 'VALIDATION_ERROR', 'submissionId');
  }
});
