const { randomBytes } = require('node:crypto');
const { withAuthenticatedUser } = require(process.env.LAMBDA_TASK_ROOT
  ? '/opt/nodejs/auth'
  : '../../shared/nodejs/auth');

const validationPath = process.env.LAMBDA_TASK_ROOT
  ? '/opt/nodejs/wishValidation.mjs'
  : '../../shared/nodejs/wishValidation.mjs';

let client;
async function execute(operation, params) {
  const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
  const { DynamoDBDocumentClient, GetCommand, TransactWriteCommand } = require('@aws-sdk/lib-dynamodb');
  client ??= DynamoDBDocumentClient.from(new DynamoDBClient({}));
  const Command = operation === 'get' ? GetCommand : TransactWriteCommand;
  return client.send(new Command(params));
}

function reply(statusCode, body) {
  return { statusCode, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) };
}

function failure(status, code, message, field) {
  const error = { code, message };
  if (field) error.details = { field };
  return reply(status, { error });
}

function createHandler(send, tableName) {
  return withAuthenticatedUser(async (request, claims) => {
    const { eventId, staffId } = request.pathParameters ?? {};
    if (!eventId) return failure(400, 'VALIDATION_ERROR', 'Specify an event.', 'eventId');
    if (!staffId) return failure(400, 'VALIDATION_ERROR', 'Specify a staff member.', 'staffId');

    let input;
    try {
      const body = request.isBase64Encoded ? Buffer.from(request.body, 'base64').toString() : request.body;
      input = JSON.parse(body ?? '{}');
    } catch {
      return failure(400, 'INVALID_JSON', 'Send a valid JSON body.');
    }

    const PK = 'EVENT#' + eventId;
    const eventKey = { PK, SK: 'META' };
    const staffKey = { PK, SK: 'STAFF#' + staffId };
    const read = Key => send('get', { TableName: tableName, Key, ConsistentRead: true });
    const forbidden = () => failure(403, 'NOT_ORGANIZER', 'Only the event organizer can add wishes.');
    try {
      const { Item: event } = await read(eventKey);
      if (!event) return failure(404, 'EVENT_NOT_FOUND', 'Event not found.');
      if (event.organizerId !== claims.sub) return forbidden();

      const { validateWishes } = await import(validationPath);
      for (let attempt = 0; attempt < 3; attempt++) {
        const { Item: staff } = await read(staffKey);
        if (!staff) return failure(404, 'STAFF_NOT_FOUND', 'Staff member not found.');
        if (staff.status !== 'OPEN') {
          return failure(409, 'CONFLICT', 'Wishes can only be added while the staff member is open.');
        }
        const previous = staff.wishes ?? [];
        const { error, hasAffordableWish } = validateWishes([...previous, input]);
        if (error) {
          // The POST body is one wish, so report its fields relative to that body.
          const prefix = 'wishes[' + previous.length + '].';
          if (error.details.field.startsWith(prefix)) error.details.field = error.details.field.slice(prefix.length);
          return reply(400, { error });
        }
        const wishId = randomBytes(6).toString('base64url');
        if (previous.some(wish => wish.wishId === wishId)) continue;
        const wishes = [...previous, {
          wishId, title: input.title.trim(), price: input.price, note: input.note?.trim() || null,
        }];

        // Recheck ownership and the exact list we validated. Never overwrite a concurrent edit.
        try {
          await send('write', { TransactItems: [
            { ConditionCheck: {
              TableName: tableName, Key: eventKey,
              ConditionExpression: 'organizerId = :user AND attribute_not_exists(matchingUntil)',
              ExpressionAttributeValues: { ':user': claims.sub },
              ReturnValuesOnConditionCheckFailure: 'ALL_OLD',
            } },
            { Update: {
              TableName: tableName, Key: staffKey,
              UpdateExpression: 'SET wishes = :next, hasAffordableWish = :affordable',
              ConditionExpression: '#status = :open AND ' + (staff.wishes === undefined
                ? 'attribute_not_exists(wishes)' : 'wishes = :previous'),
              ExpressionAttributeNames: { '#status': 'status' },
              ExpressionAttributeValues: {
                ':open': 'OPEN', ':next': wishes, ':affordable': hasAffordableWish,
                ...(staff.wishes === undefined ? {} : { ':previous': previous }),
              },
            } },
          ] });
        } catch (err) {
          if (err.name !== 'TransactionCanceledException') throw err;
          const [owner, update] = err.CancellationReasons ?? [];
          const ownerId = owner?.Item?.organizerId;
          if (owner?.Item?.matchingUntil && (ownerId?.S ?? ownerId) === claims.sub) {
            return failure(409, 'CONFLICT', 'Matching is in progress. Please retry this edit shortly.');
          }
          if (owner?.Code === 'TransactionConflict') {
            return failure(409, 'CONFLICT', 'The event is being updated. Please retry shortly.');
          }
          if (owner?.Code === 'ConditionalCheckFailed') return forbidden();
          if (update?.Code === 'ConditionalCheckFailed' || update?.Code === 'TransactionConflict') continue;
          throw err;
        }

        const { displayName, role, status, labelCode = null, createdAt } = staff;
        return reply(201, { staff: {
          staffId, displayName, role, status, wishes, hasAffordableWish, labelCode, createdAt,
        } });
      }
      return failure(409, 'CONFLICT', 'The wish list changed. Please try again.');
    } catch (error) {
      console.error('Add wish failed', error.name);
      return failure(500, 'INTERNAL', 'Could not add the wish. Please try again.');
    }
  });
}

exports.createHandler = createHandler;
exports.handler = createHandler(execute, process.env.TABLE_NAME);
