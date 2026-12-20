const test = require('node:test');
const assert = require('node:assert/strict');
const { createHandler } = require('../functions/list-events');
const request = (token_use = 'id') => ({ requestContext: { authorizer: { jwt: {
  claims: { sub: 'alice', token_use },
} } } });
const event = (id, organizerId = 'alice') => ({
  PK: 'EVENT#' + id, SK: 'META', eventId: id, organizerId, createdAt: id,
  name: 'Winter', matchingRun: 'private', GSI1PK: 'ORG#' + organizerId, GSI1SK: 'EVENT#' + id,
});
const member = id => ({
  PK: 'EVENT#' + id, SK: 'MEMBER#alice', userId: 'alice', joinedAt: id,
  budget: 500, claimedStaffId: 'private', GSI1PK: 'USER#alice', GSI1SK: 'EVENT#' + id,
});

test('list events requires an ID token and skips empty batches', async () => {
  const calls = [];
  const run = createHandler(async (op,p) => {
    calls.push([op,p.ExpressionAttributeValues[':owner']]);
    return {};
  }, 'table');
  for (const req of [{},request('access')]) assert.equal((await run(req)).statusCode,401);
  assert.deepEqual(calls,[]);
  assert.deepEqual(JSON.parse((await run(request())).body),{ organizing:[], joined:[] });
  assert.deepEqual(calls,[['query','ORG#alice'],['query','USER#alice']]);
});

test('list events verifies stale index entries and exposes only public fields', async () => {
  const rows = [event('1','former'),event('2','other'),member('3'),event('4'),member('4')];
  const run = createHandler(async (op,p) => {
    if (op === 'query') {
      if (!p.ExclusiveStartKey) return { Items:[], LastEvaluatedKey:{ PK:'cursor' } };
      return { Items:rows.map(({PK}) => ({PK})) };
    }
    assert.equal(p.RequestItems.table.ConsistentRead,true);
    assert.equal(p.RequestItems.table.Keys.length,8);
    return { Responses:{ table:rows } };
  },'table');
  const res = await run(request());
  assert.match(res.headers['cache-control'],/no-store/);
  const visible = { eventId:'4',name:'Winter',createdAt:'4',isOrganizer:true };
  assert.deepEqual(JSON.parse(res.body),{ organizing:[visible], joined:[
    { event:visible,membership:{ eventId:'4',budget:500,joinedAt:'4' } },
  ] });
});

test('list events chunks reads and retries only unprocessed keys', async () => {
  const rows = Array.from({length:101},(_,i) => event(String(i).padStart(3,'0')));
  const sizes = [];
  const run = createHandler(async (op,p) => {
    if (op === 'query') return { Items:p.ExpressionAttributeValues[':owner'] === 'ORG#alice' ? rows : [] };
    const keys = p.RequestItems.table.Keys;
    sizes.push(keys.length);
    const pending = sizes.length === 1 ? keys.slice(98) : [];
    return { Responses:{ table:keys.filter(k => !pending.includes(k)).map(k => rows[Number(k.PK.slice(6))]) },
      UnprocessedKeys:{ table:{ Keys:pending } } };
  },'table');
  const res = JSON.parse((await run(request())).body);
  assert.deepEqual(sizes,[100,2,1]);
  assert.deepEqual(res.organizing.map(e => e.eventId),rows.map(e => e.eventId).reverse());
});

test('list events never returns partial results on storage failure', async () => {
  const run = createHandler(async op => {
    if (op === 'query') return { Items:[event('1')] };
    throw new Error('private');
  },'table');
  const res = await run(request());
  assert.equal(res.statusCode,500);
  assert.doesNotMatch(res.body,/private/);
});
test('list events reads both roles in DynamoDB Local', {
  skip: process.env.TEST_DYNAMODB_LOCAL !== '1', timeout: 30000,
}, async t => {
  const { DynamoDBClient, CreateTableCommand, DeleteTableCommand } = require('@aws-sdk/client-dynamodb');
  const { DynamoDBDocumentClient, PutCommand, BatchGetCommand, QueryCommand } = require('@aws-sdk/lib-dynamodb');
  const db = DynamoDBDocumentClient.from(new DynamoDBClient({
    endpoint: 'http://127.0.0.1:18931', region: 'ap-south-1', maxAttempts: 1,
    credentials: { accessKeyId:'local', secretAccessKey:'local' },
  }));
  const TableName = 'listing-' + require('node:crypto').randomUUID();
  await db.send(new CreateTableCommand({
    TableName, BillingMode:'PAY_PER_REQUEST',
    AttributeDefinitions:['PK','SK','GSI1PK','GSI1SK'].map(AttributeName => ({ AttributeName, AttributeType:'S' })),
    GlobalSecondaryIndexes:[{IndexName:'GSI1',Projection:{ProjectionType:'ALL'},
      KeySchema:[{AttributeName:'GSI1PK',KeyType:'HASH'},{AttributeName:'GSI1SK',KeyType:'RANGE'}]}],
    KeySchema:[{ AttributeName:'PK',KeyType:'HASH' },{ AttributeName:'SK',KeyType:'RANGE' }],
  }));
  t.after(async () => {
    await db.send(new DeleteTableCommand({TableName}));
    db.destroy();
  });
  const commands = { query:QueryCommand, batch:BatchGetCommand };
  const run = createHandler((op,p) => db.send(new commands[op](p)),TableName);
  for (const Item of [event('1'),event('2','other'),event('3','other'),member('1'),member('2')]) {
    await db.send(new PutCommand({ TableName, Item }));
  }
  const result = JSON.parse((await run(request())).body);
  assert.deepEqual(result.organizing.map(e => e.eventId),['1']);
  assert.deepEqual(result.joined.map(({event:e}) => [e.eventId,e.isOrganizer]),[['2',false],['1',true]]);
});
