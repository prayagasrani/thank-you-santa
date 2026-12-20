const test = require('node:test');
const assert = require('node:assert/strict');
const { createHandler, createDashboard, createRecovery } = require('../functions/fill-gaps');
const { plan, split } = require('../functions/fill-gaps/matching');

const member = (userId, budget, flat = userId) => ({ SK: 'MEMBER#'+userId, userId, budget, flat });
const staff = (staffId, ...prices) => ({
  SK: 'STAFF#'+staffId, staffId, displayName: staffId, status: 'OPEN',
  wishes: prices.map(price => ({ price, title: 'gift', wishId: String(price) })),
});
const match = items => plan(items, [300,500,1000,1500]);

test('proportional contributions sum exactly and never exceed caps', () => {
  const members = [member('a',500), member('b',500), member('c',1000)];
  assert.deepEqual(split(1200,members).map(p => p.share), [300,300,600]);
  for (let price = 1; price <= 2000; price++) {
    const shares = split(price,members);
    assert.equal(shares.reduce((s,p) => s+p.share,0), price);
    for (const p of shares) assert.ok(p.share <= members.find(m => m.userId === p.userId).budget);
  }
  assert.throws(() => split(2001,members), RangeError);
});

test('preserves coverage and saves the large budget for the most valuable upgrade', () => {
  const { assignments } = match([staff('a',500,1000), staff('b',400,1500), staff('c',300),
    member('x',1500), member('y',500), member('z',300)]);
  assert.deepEqual(assignments.map(a => a.wish.price), [500,1500,300]);
});

test('does not use two flats for one gift at the expense of two singles', () => {
  const result = match([staff('a',500),staff('b',300),staff('c',250),member('x',300),member('y',300)]);
  assert.deepEqual(result.assignments.map(a => a.person.staffId), ['b','c']);
  assert.equal(result.shortfalls[0].needed,500);
});

test('excludes taken flats and staff and credits spare funds only once', () => {
  const result = match([staff('a',500),staff('b',400),member('x',300),member('y',300,'x'),
    member('z',500),{ SK:'FLAT#z' },{ ...member('w',500),claimedStaffId:'old' },
    ...['ASSIGNED','CLAIMED','RECEIVED'].map(status => ({...staff(status,300),status}))]);
  assert.equal(result.assignments.length,0);
  assert.deepEqual(result.shortfalls.map(s => s.needed),[200,400]);
});

function fixture(items) {
  const f = { items, writes: [], event: { organizerId:'org',phase:'PICKING',labelCounter:7 } };
  const reports = new Map();
  const handler = createHandler(async (op,p) => {
    if (op === 'get') return { Item:p.Key.SK === 'META' ? f.event : reports.get(p.Key.SK) };
    if (op === 'query') return p.ExclusiveStartKey ? { Items:f.items.slice(1) } :
      { Items:f.items.slice(0,1), LastEvaluatedKey:{SK:'first'} };
    const update = p.TransactItems.at(-1).Update;
    const values = update?.ExpressionAttributeValues;
    if (values?.[':until']) {
      f.event = { ...f.event, phase:'ASSIGNED', matchingRun:values[':run'], matchingUntil:values[':until'] };
      return;
    }
    f.writes.push(p.TransactItems);
    f.onWrite?.();
    if (values?.[':total']) {
      f.event.matchingAssigned = values[':total'];
      f.event.matchingGroups = values[':groups'];
    }
    if (update?.UpdateExpression.includes('REMOVE matchingUntil')) {
      const report = p.TransactItems.at(-2).Put.Item;
      reports.set(report.SK, report);
      f.event.latestReport = report.SK;
      delete f.event.matchingUntil;
      delete f.event.matchingAssigned;
      delete f.event.matchingGroups;
    }
  }, 'table');
  f.run = (sub='org',key) => handler({ headers:key ? {'Idempotency-Key':key} : {}, pathParameters:{eventId:'winter'},
    requestContext:{authorizer:{jwt:{claims:{sub,token_use:'id'}}}} });
  return f;
}

test('only the organizer may run matching', async () => {
  const f = fixture([]);
  assert.equal((await f.run('resident')).statusCode,403);
  assert.equal((await f.run('')).statusCode,401);
  assert.equal(f.writes.length,0);
});

test('one group label, two guarded memberships and two flat locks commit together', async () => {
  const f = fixture([staff('s',499),member('b',300),member('a',300)]);
  assert.deepEqual(JSON.parse((await f.run()).body),{ assigned:1,groupGifts:1,shortfalls:[] });
  const [gift,a,lockA,b,lockB,report,meta] = f.writes[0];
  const values = gift.Update.ExpressionAttributeValues;
  assert.deepEqual(values[':parts'],[{userId:'a',share:250},{userId:'b',share:249}]);
  assert.equal(values[':label'],'THANKS-8');
  for (const m of [a,b]) assert.match(m.Update.ConditionExpression,/budget = :budget/);
  assert.deepEqual([lockA.Put.Item.SK,lockB.Put.Item.SK],['FLAT#a','FLAT#b']);
  assert.equal(meta.Update.ExpressionAttributeValues[':next'],8);
  f.event.phase = 'ASSIGNED';
  f.items[0].status = 'ASSIGNED';
  assert.equal(JSON.parse((await f.run()).body).assigned,1);
  assert.equal(f.writes.length,2);
  assert.equal(f.writes[1].length,2); // report and lock only
});

test('replans after a competing budget change', async () => {
  const f = fixture([staff('s',500),member('a',500)]);
  f.onWrite = () => {
    f.items[1].budget = 300;
    f.onWrite = null;
    throw Object.assign(new Error(),{name:'TransactionConflictException'});
  };
  const result = JSON.parse((await f.run()).body);
  assert.equal(result.assigned,0);
  assert.equal(result.shortfalls[0].needed,200);
  assert.equal(f.writes[1].length,2);
});

test('rerun after picking closes clears expired locks before matching', async () => {
  const f = fixture([{...staff('s',500),status:'CLAIMED',claimedBy:'a',claimedFlat:'a',
    labelCode:'THANKS-1',expiresAt:'2000-01-01T00:00:00.000Z'}]);
  f.event.phase = 'ASSIGNED';
  f.onWrite = () => { f.items = [staff('s',500),member('a',500)]; };
  assert.equal(JSON.parse((await f.run()).body).assigned,1);
  assert.equal(f.writes[0][0].ConditionCheck.ExpressionAttributeValues[':assigned'],'ASSIGNED');
  assert.equal(f.writes[0][3].Delete.Key.SK,'FLAT#a');
});

test('large batches keep gifts whole and resume from remaining records', async () => {
  const f = fixture(Array.from({length:34},(_,i) => [staff(String(i),500),member(String(i),500)]).flat());
  f.onWrite = () => {
    const keys = new Set(f.writes.at(-1).map(w => w.Update?.Key.SK));
    f.items = f.items.filter(x => !keys.has(x.SK));
    f.event = {...f.event,phase:'ASSIGNED',labelCounter:40};
  };
  assert.equal(JSON.parse((await f.run()).body).assigned,34);
  assert.deepEqual(f.writes.map(w => w.length),[100,5]);
});

test('expired run resumes its counts once and clears progress on success', async () => {
  const f = fixture([staff('s',500),member('a',500)]);
  Object.assign(f.event, {phase:'ASSIGNED', matchingUntil:1, matchingRun:'old',
    matchingAssigned:30, matchingGroups:4});
  const response = await f.run();
  assert.deepEqual(JSON.parse(response.body),{assigned:31,groupGifts:4,shortfalls:[]});
  assert.equal(f.event.matchingAssigned,undefined);
  assert.equal(f.event.matchingGroups,undefined);
  assert.notEqual(f.event.matchingRun,'old');
});

test('keyed retries return the original outcome even after another run', async () => {
  const f = fixture([staff('s',500),member('a',500),staff('t',400)]);
  const first = await f.run('org','one');
  f.items = [];
  const next = await f.run('org','two');
  assert.deepEqual(JSON.parse(next.body),{assigned:0,groupGifts:0,shortfalls:[]});
  assert.deepEqual(await f.run('org','one'),first);
  assert.equal((await f.run('resident','one')).statusCode,403);
  assert.equal((await f.run('org','invalid key')).statusCode,400);
  assert.equal(f.writes.length,2);
  assert.equal(f.event.latestReport,'KEY#two');
});

test('matching serializes event writers in DynamoDB Local', {
  skip: process.env.TEST_DYNAMODB_LOCAL !== '1', timeout: 30000,
}, async t => {
  const { DynamoDBClient, CreateTableCommand, DeleteTableCommand } = require('@aws-sdk/client-dynamodb');
  const { DynamoDBDocumentClient, PutCommand, GetCommand, QueryCommand, TransactWriteCommand } = require('@aws-sdk/lib-dynamodb');
  const db = DynamoDBDocumentClient.from(new DynamoDBClient({
    endpoint: 'http://127.0.0.1:18931', region: 'ap-south-1', maxAttempts: 1,
    credentials: { accessKeyId:'local', secretAccessKey:'local' },
  }));
  const TableName = 'matching-' + require('node:crypto').randomUUID();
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
  const commands = { get:GetCommand, query:QueryCommand, write:TransactWriteCommand };
  const send = (op,p) => db.send(new commands[op](p));
  const PK = 'EVENT#winter';
  const put = item => db.send(new PutCommand({ TableName, Item:{PK,...item} }));
  const get = async SK => (await send('get',{TableName, Key:{PK,SK}, ConsistentRead:true})).Item;
  const req = (sub='org',body={}) => ({
    requestContext:{authorizer:{jwt:{claims:{sub,token_use:'id'}}}},
    pathParameters:{eventId:'winter',staffId:'s'}, body:JSON.stringify(body),
  });
  const event = { SK:'META', phase:'PICKING', organizerId:'org', labelCounter:1 };
  const claimed = {...staff('held',500),status:'CLAIMED',claimedBy:'a',claimedFlat:'a',
    labelCode:'THANKS-1',expiresAt:'2099-01-01T00:00:00.000Z'};
  for (const item of [event,claimed,{...member('a',500),claimedStaffId:'held'},
    {SK:'FLAT#a',userId:'a',staffId:'held'},staff('s',499),member('b',300),member('c',300)]) await put(item);

  const {releaseTransaction} = await import('../layers/wish-list/nodejs/availability.mjs');
  const delayedRelease = releaseTransaction(TableName,PK,claimed,event);
  const run = createHandler(send,TableName);
  let checked = false;
  const first = createHandler(async (op,p) => {
    const result = await send(op,p);
    if (op === 'query' && !checked) {
      checked = true;
      await assert.rejects(send('write',delayedRelease), {name:'TransactionCanceledException'});
      assert.equal((await run(req())).statusCode,409);
      const addStaff = require('../functions/add-staff').createHandler(
        TransactItems => send('write',{TransactItems}), TableName);
      const addWish = require('../functions/add-wish').createHandler(send,TableName);
      const wish = {title:'Scarf',price:450};
      assert.equal((await addStaff(req('org',{displayName:'Meena',role:'Cook',consent:true,wishes:[wish]}))).statusCode,409);
      assert.equal((await addWish(req('org',wish))).statusCode,409);
    }
    return result;
  },TableName);
  const response = await first(req());
  assert.equal(response.statusCode,200);
  assert.ok(checked);
  assert.equal((await get('STAFF#held')).status,'CLAIMED');
  assert.equal((await get('STAFF#s')).labelCode,'THANKS-2');
  assert.equal((await get('META')).matchingUntil,undefined);

  // Simulate a timed-out worker resuming after another run took ownership.
  await put({...claimed,expiresAt:'2000-01-01T00:00:00.000Z'});
  let resumed;
  const stale = createHandler(async (op,p) => {
    if (op === 'write' && p.TransactItems[0].ConditionCheck && !resumed) {
      await put({...await get('META'),matchingUntil:1});
      resumed = await run(req());
    }
    return send(op,p);
  },TableName);
  assert.equal((await stale(req())).statusCode,409);
  assert.equal(resumed.statusCode,200);
  assert.equal((await get('STAFF#held')).labelCode,'THANKS-3');
  assert.equal((await get('META')).labelCounter,3);
  assert.equal((await get('META')).matchingUntil,undefined);

  // Force a takeover between the first full transaction and the final gift.
  for (let i = 0; i < 34; i++) {
    await put(staff('more'+i,500));
    await put(member('more'+i,500));
  }
  let recovered;
  const interrupted = createHandler(async (op,p) => {
    if (op === 'write' && p.TransactItems.length === 5 && !recovered) {
      const progress = await get('META');
      assert.equal(progress.matchingAssigned,33);
      await put({...progress,matchingUntil:1});
      recovered = await run(req());
    }
    return send(op,p);
  },TableName);
  assert.equal((await interrupted(req())).statusCode,409);
  assert.deepEqual(JSON.parse(recovered.body),{assigned:34,groupGifts:0,shortfalls:[]});
  const finished = await get('META');
  assert.equal(finished.labelCounter,37);
  assert.equal(finished.matchingAssigned,undefined);
  assert.equal(finished.matchingUntil,undefined);

  // Stop after acquiring the lease and make the work item due for recovery.
  await put(staff('unfunded',450));
  const keyed = {...req(),headers:{'idempotency-key':'retry-1'}};
  const crash = createHandler(async (op,p) => {
    if (op === 'query') throw new Error('simulated interruption');
    return send(op,p);
  },TableName);
  assert.equal((await crash(keyed)).statusCode,500);
  const pending = await get('META');
  await put({...pending, matchingUntil:1});
  const marker = (await send('get',{TableName,ConsistentRead:true,
    Key:{PK:'MATCH#winter',SK:'KEY#retry-1'}})).Item;
  assert.equal(marker.matchingRun,pending.matchingRun);
  assert.equal(marker.GSI1PK,'MATCHING');
  assert.equal(marker.GSI1SK,String(pending.matchingUntil));
  await put({...marker,GSI1SK:'1'});
  await createRecovery(send,TableName)();
  const completed = await get('META');
  assert.equal(completed.matchingUntil,undefined);
  assert.equal(completed.latestReport,marker.SK);
  const stored = (await send('get',{TableName,ConsistentRead:true,
    Key:{PK:marker.PK,SK:marker.SK}})).Item;
  assert.equal(stored.GSI1PK,undefined);
  assert.equal(stored.outcome.shortfalls[0].needed,450);
  const replay = await run(keyed);
  assert.equal((await get('META')).matchingRun,completed.matchingRun);
  const dashboard = createDashboard(send,TableName);
  assert.equal((await dashboard(req('resident'))).statusCode,403);
  const view = JSON.parse((await dashboard(req())).body);
  assert.deepEqual(view.shortfalls,JSON.parse(replay.body).shortfalls);
  assert.equal(view.shortfalls[0].needed,450);
  assert.equal(view.summary.open,1);
  assert.doesNotMatch(JSON.stringify(view),/claimedBy|contributors|claimedFlat|matchingRun/);
  await put(member('last',500));
  await run({...req(),headers:{'idempotency-key':'retry-2'}});
  assert.deepEqual(await run(keyed),replay);
  assert.deepEqual(JSON.parse((await dashboard(req())).body).shortfalls,[]);
  // A stale recovery index entry must not start a new run.
  const before = await get('META');
  await createRecovery(async (op,p) => p.IndexName ? {Items:[marker]} : send(op,p),TableName)();
  assert.deepEqual(await get('META'),before);
});

test('no residents or no free flats reports the cheapest wish in full', async () => {
  for (const pool of [[],[member('a',500),{SK:'FLAT#a'}]]) {
    const f = fixture([staff('Meena',800,300),...pool]);
    const result = JSON.parse((await f.run()).body);
    assert.deepEqual(result,{assigned:0,groupGifts:0,shortfalls:[
      {staffId:'Meena',displayName:'Meena',wishTitle:'gift',needed:300},
    ]});
    assert.equal(f.writes[0].length,2);
  }
});

test('empty and fully covered events complete without creating any gifts', async () => {
  const covered = ['ASSIGNED','RECEIVED','CLAIMED'].map(status =>
    ({...staff(status,300),status,expiresAt:'2099-12-31T00:00:00.000Z'}));
  for (const people of [[],covered]) {
    const f = fixture([...people,member('free',500)]);
    assert.deepEqual(JSON.parse((await f.run()).body),{assigned:0,groupGifts:0,shortfalls:[]});
    assert.equal(f.writes[0].length,2);
  }
});

test('an exact budget covers the wish and a smaller budget reports just the gap', () => {
  assert.equal(match([staff('a',500),member('x',500)]).assignments.length,1);
  assert.equal(match([staff('a',500),member('x',300)]).shortfalls[0].needed,200);
});
