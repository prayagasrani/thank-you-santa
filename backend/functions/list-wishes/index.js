const { withAuthenticatedUser } = require(process.env.LAMBDA_TASK_ROOT
  ? '/opt/nodejs/auth'
  : '../../shared/nodejs/auth');

let client;
async function execute(operation, params, options) {
  const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
  const { DynamoDBDocumentClient, GetCommand, QueryCommand, TransactWriteCommand } = require('@aws-sdk/lib-dynamodb');
  client ??= DynamoDBDocumentClient.from(new DynamoDBClient({}));
  const Command = { get: GetCommand, query: QueryCommand, write: TransactWriteCommand }[operation];
  return client.send(new Command(params), options);
}

function reply(statusCode, data) {
  return { statusCode, headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) };
}

function failure(status, code, message) {
  return reply(status, { error: { code, message } });
}

function createHandler(send, tableName) {
  return withAuthenticatedUser(async (request, claims, context) => {
    const eventId = request.pathParameters?.eventId;
    if (!eventId) return failure(404, 'EVENT_NOT_FOUND', 'Event not found.');

    const PK = 'EVENT#' + eventId;
    const read = (SK, field) => send('get', {
      TableName: tableName, Key: { PK, SK }, ConsistentRead: true,
      ProjectionExpression: field === 'phase' ? '#field, giftDeadline' : '#field', ExpressionAttributeNames: { '#field': field },
    });
    try {
      const { Item: event } = await read('META', 'phase');
      if (!event) return failure(404, 'EVENT_NOT_FOUND', 'Event not found.');
      const { Item: member } = await read('MEMBER#' + claims.sub, 'budget');
      if (!member) return failure(403, 'NOT_A_MEMBER', 'Join this event to view wishes.');
      const { staffCards, BUDGETS, pickingClosed } = await import(process.env.LAMBDA_TASK_ROOT
        ? '/opt/nodejs/cards.mjs' : '../../layers/wish-list/nodejs/cards.mjs');
      if (!BUDGETS.includes(member.budget)) {
        return failure(500, 'INTERNAL', 'Could not load your budget.');
      }

      const { openStaff } = await import(process.env.LAMBDA_TASK_ROOT
        ? '/opt/nodejs/availability.mjs' : '../../layers/wish-list/nodejs/availability.mjs');
      if (pickingClosed(event)) {
        return reply(200, { phase: event.phase, budget: member.budget, closed: true, staff: [] });
      }
      // Leave time for the final consistent event read and response serialization.
      const cleanupTime = () => (context?.getRemainingTimeInMillis?.() ?? Infinity) - 2000;
      const people = await openStaff(send, tableName, PK, event, cleanupTime);
      const staff = staffCards(people, member.budget);
      const { Item: latest } = await read('META', 'phase');
      if (!latest) return failure(404, 'EVENT_NOT_FOUND', 'Event not found.');
      const closed = pickingClosed(latest);
      return reply(200, { phase: latest.phase, budget: member.budget, closed, staff: closed ? [] : staff });
    } catch (error) {
      console.error('List wishes failed', error.name);
      return failure(500, 'INTERNAL', 'Could not load wishes. Please try again.');
    }
  });
}

exports.createHandler = createHandler;
exports.handler = createHandler(execute, process.env.TABLE_NAME);
