const { isDeepStrictEqual } = require('node:util');
const { randomUUID } = require('node:crypto');
const { withAuthenticatedUser } = require(process.env.LAMBDA_TASK_ROOT
  ? '/opt/nodejs/auth'
  : '../../shared/nodejs/auth');
const { setTimeout: sleep } = require('node:timers/promises');

let client;
async function execute(operation, params) {
  const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
  const { DynamoDBDocumentClient, GetCommand, QueryCommand, TransactWriteCommand } = require('@aws-sdk/lib-dynamodb');
  client ??= DynamoDBDocumentClient.from(new DynamoDBClient({}));
  const Command = { get: GetCommand, query: QueryCommand, write: TransactWriteCommand }[operation];
  return client.send(new Command(params));
}

function reply(statusCode, data) {
  return { statusCode, headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) };
}

function failure(status, code, message, field) {
  const error = { code, message };
  if (field) error.details = { field };
  return reply(status, { error });
}

const { plan, split } = require('./matching');
const layer = process.env.LAMBDA_TASK_ROOT ? '/opt/nodejs' : '../../layers/wish-list/nodejs';

async function loadEvent(send, table, PK) {
  const items = [];
  let cursor;
  do {
    const page = await send('query', {
      TableName: table, ConsistentRead: true, KeyConditionExpression: 'PK = :pk',
      ExpressionAttributeValues: { ':pk': PK }, ExclusiveStartKey: cursor,
    });
    items.push(...page.Items);
    cursor = page.LastEvaluatedKey;
  } while (cursor);
  return items;
}

function giftWrites(table, PK, { person, wish, members }, number) {
  const { staffId } = person;
  const target = SK => ({ TableName: table, Key: { PK, SK } });
  const group = members.length > 1;
  const writes = [{ Update: {
    ...target(person.SK),
    ConditionExpression: '#status = :open AND wishes = :previous',
    UpdateExpression: 'SET #status = :assigned, claimedWishId = :wish, labelCode = :label, ' +
      (group ? 'contributors = :parts' : 'claimedBy = :user, claimedFlat = :flat'),
    ExpressionAttributeNames: { '#status': 'status' },
    ExpressionAttributeValues: {
      ':open': 'OPEN', ':assigned': 'ASSIGNED', ':previous': person.wishes,
      ':wish': wish.wishId, ':label': 'THANKS-' + number,
      ...(group ? { ':parts': split(wish.price, members) } :
        { ':user': members[0].userId, ':flat': members[0].flat }),
    },
  } }];
  for (const { userId, flat, budget } of members) {
    writes.push({ Update: {
      ...target('MEMBER#' + userId),
      ConditionExpression: '#flat = :flat AND budget = :budget AND attribute_not_exists(claimedStaffId)',
      UpdateExpression: 'SET claimedStaffId = :staff',
      ExpressionAttributeNames: { '#flat': 'flat' },
      ExpressionAttributeValues: { ':flat': flat, ':budget': budget, ':staff': staffId },
    } }, { Put: {
      TableName: table, Item: { PK, SK: 'FLAT#' + flat, userId, staffId },
      ConditionExpression: 'attribute_not_exists(PK)',
    } });
  }
  return writes;
}

const reportKey = (id, key) => ({ PK: 'MATCH#' + id, SK: key });
const get = async (send, TableName, Key) =>
  (await send('get', { TableName, Key, ConsistentRead: true })).Item;

function createHandler(send, table) {
  return withAuthenticatedUser(async (request, { sub }) => {
    const key = Object.entries(request.headers ?? {}).find(([name]) => name.toLowerCase() === 'idempotency-key')?.[1];
    if (key !== undefined && !/^[A-Za-z0-9._-]{1,128}$/.test(key)) {
      return failure(400, 'VALIDATION_ERROR', 'Use 1–128 letters, digits, dots, underscores or hyphens.', 'Idempotency-Key');
    }
    return matchEvent(send, table, request.pathParameters?.eventId, sub, key ? 'KEY#' + key : 'DEFAULT');
  });
}

async function matchEvent(send, table, id, sub, key, recoveryRun) {
  const missing = () => failure(404, 'EVENT_NOT_FOUND', 'Event not found.');
  if (!id) return missing();
  const PK = 'EVENT#' + id;
  const meta = { TableName: table, Key: { PK, SK: 'META' } };
  const run = randomUUID();
  const busy = () => failure(409, 'CONFLICT', 'Matching is in progress. Please retry shortly.');
  let acquired = false;
  let conflicts = 0;
  try {
    const { BUDGETS } = await import(layer + '/cards.mjs');
    const { releaseConflict, releaseTransaction } = await import(layer + '/availability.mjs');
    for (;;) {
      const { Item: event } = await send('get', { ...meta, ConsistentRead: true });
      if (!event) return missing();
      if (recoveryRun) {
        if (!acquired) {
          if (event.matchingRun !== recoveryRun || !event.matchingUntil) return busy();
          sub = event.organizerId;
        }
      }
      if (event.organizerId !== sub) return failure(403, 'NOT_ORGANIZER', 'Only the organizer can assign gifts.');
      if (!['PICKING', 'ASSIGNED'].includes(event.phase)) return failure(409, 'CONFLICT', 'Event is closed.');
      try {
        // Close picking before reading the partition. Claims and releases
        // already condition their writes on PICKING. Retain the run ID after
        // completion to reject delayed acquisitions based on an old read.
        if (!acquired) {
          const now = Date.now();
          if (key !== 'DEFAULT') {
            const prior = await get(send, table, reportKey(id, key));
            if (prior?.outcome) return reply(200, prior.outcome);
          }
          if (event.matchingUntil > now || (event.matchingUntil && (event.matchingRequest ?? 'DEFAULT') !== key)) return busy();
          const previous = event.matchingRun;
          const until = now + 15000;
          // The work marker shares a transaction with the lease. Completed
          // reports drop out of the recovery index without a separate delete.
          await send('write', { TransactItems: [{ Update: {
            TableName: table, Key: reportKey(id, key),
            UpdateExpression: 'SET GSI1PK = :queue, GSI1SK = :due, matchingRun = :run',
            ...(key === 'DEFAULT' ? {} : { ConditionExpression: 'attribute_not_exists(outcome)' }),
            ExpressionAttributeValues: {
              ':queue': 'MATCHING', ':due': String(until), ':run': run,
            },
          } }, { Update: {
            ...meta,
            ConditionExpression: 'organizerId = :org AND #phase = :phase AND ' +
              '(attribute_not_exists(matchingUntil) OR matchingUntil <= :now) AND ' +
              (previous ? 'matchingRun = :previous' : 'attribute_not_exists(matchingRun)'),
            UpdateExpression: 'SET #phase = :assigned, matchingRun = :run, matchingUntil = :until, matchingRequest = :key',
            ExpressionAttributeNames: { '#phase': 'phase' },
            ExpressionAttributeValues: {
              ':org': sub, ':phase': event.phase, ':assigned': 'ASSIGNED', ':run': run,
              ':key': key, ':now': now, ':until': until, ...(previous ? { ':previous': previous } : {}),
            },
          } }] });
          acquired = true;
          continue;
        }
        if (event.matchingRun !== run || !event.matchingUntil) return busy();
        // A replacement worker inherits only fully committed batches.
        const assigned = event.matchingAssigned ?? 0;
        const groupGifts = event.matchingGroups ?? 0;
        const items = await loadEvent(send, table, PK);
        const now = Date.now();
        const expired = items.filter(x => x.SK.startsWith('STAFF#') && x.status === 'CLAIMED' && Date.parse(x.expiresAt) <= now);
        if (expired.length) {
          for (const x of expired) {
            await send('write', releaseTransaction(table, PK, x, event, run));
          }
          continue; // Reread memberships and locks after expiry.
        }
        const { assignments, shortfalls } = plan(items, BUDGETS);
        // DynamoDB allows 100 actions. Never split a gift across transactions.
        const writes = [];
        let count = 0, groups = 0;
        for (const gift of assignments) {
          const actions = giftWrites(table, PK, gift, event.labelCounter + count + 1);
          if (writes.length + actions.length > 99) break;
          writes.push(...actions);
          count++;
          if (gift.members.length > 1) groups++;
        }
        // Reserve one action for META and one for the report. A full
        // 99-action batch saves progress and publishes on the next pass.
        const final = count === assignments.length && writes.length <= 98;
        const totals = { assigned: assigned + count, groupGifts: groupGifts + groups };
        let outcome = { ...totals, shortfalls };
        if (final) {
          // For legacy callers a no-op retry preserves the previous counts.
          if (key === 'DEFAULT' && !totals.assigned && event.latestReport === key) {
            const prior = await get(send, table, reportKey(id, key));
            if (prior?.outcome && isDeepStrictEqual(prior.outcome.shortfalls, shortfalls)) {
              outcome = prior.outcome;
            }
          }
          writes.push({ Put: {
            TableName: table, Item: { ...reportKey(id, key), outcome },
            ConditionExpression: 'matchingRun = :run', ExpressionAttributeValues: { ':run': run },
          } });
        }
        writes.push({ Update: {
          ...meta,
          ConditionExpression: 'organizerId = :org AND #phase = :phase AND labelCounter = :old AND matchingRun = :run AND attribute_exists(matchingUntil)',
          UpdateExpression: 'SET labelCounter = :next' +
            (final ? ', latestReport = :key REMOVE matchingUntil, matchingAssigned, matchingGroups, matchingRequest'
              : ', matchingAssigned = :total, matchingGroups = :groups'),
          ExpressionAttributeNames: { '#phase': 'phase' },
          ExpressionAttributeValues: {
            ':org': sub, ':phase': event.phase, ':run': run,
            ':old': event.labelCounter, ':next': event.labelCounter + count,
            ...(final ? { ':key': key } : { ':total': totals.assigned, ':groups': totals.groupGifts }),
          },
        } });
        await send('write', { TransactItems: writes });
        if (final) return reply(200, outcome);
        conflicts = 0;
      } catch (error) {
        if (!releaseConflict(error)) throw error;
        if (!acquired) return busy();
        if (++conflicts >= 4) return failure(409, 'CONFLICT', 'The event changed. Recovery will retry automatically.');
        await sleep(Math.random() * 10 * 2 ** conflicts);
      }
    }
  } catch (error) {
    console.error('Fill gaps failed', error.name);
    return failure(500, 'INTERNAL', 'Could not finish assigning gifts. Retry with the same request key.');
  }
}

function createRecovery(send, table) {
  return async () => {
    let cursor;
    const due = String(Date.now());
    do {
      const page = await send('query', {
        TableName: table, IndexName: 'GSI1',
        KeyConditionExpression: 'GSI1PK = :queue AND GSI1SK <= :due',
        ExpressionAttributeValues: { ':queue': 'MATCHING', ':due': due },
        ExclusiveStartKey: cursor,
      });
      for (const item of page.Items ?? []) {
        // The index can lag. Only the exact pending run may be resumed.
        if (!item.PK.startsWith('MATCH#') || !item.matchingRun) continue;
        const result = await matchEvent(send, table, item.PK.slice(6), undefined, item.SK, item.matchingRun);
        if (result.statusCode >= 500) console.error('Matching recovery failed');
      }
      cursor = page.LastEvaluatedKey;
    } while (cursor);
  };
}

exports.createRecovery = createRecovery;
exports.recover = createRecovery(execute, process.env.TABLE_NAME);
exports.createHandler = createHandler;
exports.handler = createHandler(execute, process.env.TABLE_NAME);

function createDashboard(send, table) {
  return withAuthenticatedUser(async (request, { sub }) => {
    const id = request.pathParameters?.eventId;
    const PK = 'EVENT#' + id;
    try {
      const readMeta = () => get(send, table, { PK, SK:'META' });
      const event = id && await readMeta();
      if (!event) return failure(404, 'EVENT_NOT_FOUND', 'Event not found.');
      if (event.organizerId !== sub) return failure(403, 'NOT_ORGANIZER', 'Only the organizer can view the dashboard.');
      const staff = [];
      const summary = { total:0, open:0, claimed:0, assigned:0, received:0, missingAffordableWish:0 };
      let cursor;
      do {
        const page = await send('query', {
          TableName:table, ConsistentRead:true, ExclusiveStartKey:cursor,
          KeyConditionExpression:'PK = :pk AND begins_with(SK, :staff)',
          ExpressionAttributeValues:{ ':pk':PK, ':staff':'STAFF#' },
        });
        for (const person of page.Items ?? []) {
          const { staffId, displayName, role, status, wishes, labelCode = null, createdAt } = person;
          const hasAffordableWish = wishes.some(w => w.price <= 500);
          staff.push({ staffId, displayName, role, status, labelCode, createdAt, hasAffordableWish,
            wishes:wishes.map(({wishId,title,price,note = null}) => ({wishId,title,price,note})) });
          summary.total++;
          summary[status.toLowerCase()]++;
          if (!hasAffordableWish) summary.missingAffordableWish++;
        }
        cursor = page.LastEvaluatedKey;
      } while (cursor);
      const report = event.latestReport && await get(send, table, reportKey(id, event.latestReport));
      const latest = await readMeta();
      if (!latest || latest.organizerId !== sub || latest.matchingRun !== event.matchingRun ||
          latest.matchingUntil !== event.matchingUntil || latest.labelCounter !== event.labelCounter) {
        return failure(409, 'CONFLICT', 'The event changed. Refresh the dashboard.');
      }
      return reply(200, { staff, summary, shortfalls:report?.outcome?.shortfalls ?? [] });
    } catch (error) {
      console.error('Dashboard failed', error.name);
      return failure(500, 'INTERNAL', 'Could not load the dashboard.');
    }
  });
}

exports.createDashboard = createDashboard;
exports.dashboard = createDashboard(execute, process.env.TABLE_NAME);
