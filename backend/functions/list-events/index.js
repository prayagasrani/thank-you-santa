const { setTimeout: sleep } = require('node:timers/promises');
const { withAuthenticatedUser } = require(process.env.LAMBDA_TASK_ROOT
  ? '/opt/nodejs/auth' : '../../shared/nodejs/auth');

let client;
async function execute(operation, params) {
  const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
  const { DynamoDBDocumentClient, QueryCommand, BatchGetCommand } = require('@aws-sdk/lib-dynamodb');
  client ??= DynamoDBDocumentClient.from(new DynamoDBClient({}));
  const Command = operation === 'query' ? QueryCommand : BatchGetCommand;
  return client.send(new Command(params));
}

function reply(statusCode, body) {
  return {
    statusCode, headers: { 'content-type': 'application/json', 'cache-control': 'private, no-store' },
    body: JSON.stringify(body),
  };
}

async function eventKeys(send, table, owner) {
  const keys = new Set();
  let cursor;
  do {
    const page = await send('query', {
      TableName: table, IndexName: 'GSI1',
      KeyConditionExpression: 'GSI1PK = :owner AND begins_with(GSI1SK, :prefix)',
      ExpressionAttributeValues: { ':owner': owner, ':prefix': 'EVENT#' },
      ProjectionExpression: 'PK', ExclusiveStartKey: cursor,
    });
    for (const { PK } of page.Items ?? []) keys.add(PK);
    cursor = page.LastEvaluatedKey;
  } while (cursor);
  return keys;
}

// The index can briefly retain a removed registration. Verify current records
// on the table and never build a response from a partial batch.
async function currentRecords(send, table, keys) {
  const events = new Map();
  const members = new Map();
  for (let i = 0; i < keys.length; i += 100) {
    let pending = keys.slice(i, i + 100);
    for (let attempt = 0; pending.length; attempt++) {
      if (attempt === 5) throw new Error('Incomplete event batch');
      if (attempt) await sleep(Math.random() * 25 * 2 ** attempt);
      const page = await send('batch', {
        RequestItems: { [table]: { Keys: pending, ConsistentRead: true } },
      });
      for (const row of page.Responses?.[table] ?? []) {
        if (row.SK === 'META') events.set(row.PK, row);
        else members.set(row.PK, row);
      }
      pending = page.UnprocessedKeys?.[table]?.Keys ?? [];
    }
  }
  return { events, members };
}

function createHandler(send, table) {
  return withAuthenticatedUser(async (_, { sub }) => {
    try {
      const [owned, joinedKeys] = await Promise.all([
        eventKeys(send, table, 'ORG#' + sub), eventKeys(send, table, 'USER#' + sub),
      ]);
      const all = new Set([...owned, ...joinedKeys]);
      const keys = [...all].map(PK => ({ PK, SK: 'META' }));
      for (const PK of joinedKeys) keys.push({ PK, SK: 'MEMBER#' + sub });
      const { events, members } = await currentRecords(send, table, keys);
      const organizing = [];
      const joined = [];
      for (const [PK, row] of events) {
        const { eventId, name, giftDeadline, handoverDate, phase, organizerName, createdAt } = row;
        const isOrganizer = row.organizerId === sub;
        const event = { eventId, name, giftDeadline, handoverDate, phase, organizerName, createdAt, isOrganizer };
        if (isOrganizer) organizing.push(event);
        const member = members.get(PK);
        if (member?.userId === sub && member.SK === 'MEMBER#' + sub) {
          const { displayName, flat, budget, joinedAt } = member;
          joined.push({ event, membership: { eventId, displayName, flat, budget, joinedAt } });
        }
      }
      organizing.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.eventId.localeCompare(b.eventId));
      joined.sort((a, b) => b.membership.joinedAt.localeCompare(a.membership.joinedAt)
        || a.event.eventId.localeCompare(b.event.eventId));
      return reply(200, { organizing, joined });
    } catch (error) {
      console.error('List events failed', error.name);
      return reply(500, { error: { code: 'INTERNAL', message: 'Could not load your events. Please try again.' } });
    }
  });
}

exports.createHandler = createHandler;
exports.handler = createHandler(execute, process.env.TABLE_NAME);
