const { randomBytes } = require('node:crypto');
const { withAuthenticatedUser } = require(process.env.LAMBDA_TASK_ROOT
  ? '/opt/nodejs/auth'
  : '../../shared/nodejs/auth');

// Lambda mounts the shared layer under /opt. Local tests use the source tree.
const validationPath = process.env.LAMBDA_TASK_ROOT
  ? '/opt/nodejs/wishValidation.mjs'
  : '../../shared/nodejs/wishValidation.mjs';

let client;
async function transact(items) {
  const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
  const { DynamoDBDocumentClient, TransactWriteCommand } = require('@aws-sdk/lib-dynamodb');
  client ??= DynamoDBDocumentClient.from(new DynamoDBClient({}));
  await client.send(new TransactWriteCommand({ TransactItems: items }));
}

function reply(statusCode, body) {
  return { statusCode, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) };
}

function failure(status, code, message, field) {
  const error = { code, message };
  if (field) error.details = { field };
  return reply(status, { error });
}

function invalid(field, message) {
  return failure(400, 'VALIDATION_ERROR', message, field);
}

function newId() {
  return randomBytes(6).toString('base64url');
}

function createHandler(write, tableName) {
  return withAuthenticatedUser(async (request, claims) => {
    const eventId = request.pathParameters?.eventId;
    if (!eventId) return invalid('eventId', 'Specify an event.');

    let input;
    try {
      const body = request.isBase64Encoded ? Buffer.from(request.body, 'base64').toString() : request.body;
      input = JSON.parse(body ?? '{}');
    } catch {
      return failure(400, 'INVALID_JSON', 'Send a valid JSON body.');
    }
    const { displayName, role, consent, submissionId, wishes = [] } = input ?? {};
    const { validateStaffDetails, validateWishes } = await import(validationPath);
    const problem = validateStaffDetails({ displayName, role, consent });
    if (problem) return reply(400, problem);

    if (submissionId !== undefined && (typeof submissionId !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(submissionId))) {
      return invalid('submissionId', 'Use 1–64 letters, digits, underscores or hyphens.');
    }

    const { error, hasAffordableWish } = validateWishes(wishes);
    if (error) return reply(400, { error });

    const PK = 'EVENT#' + eventId;
    const createdAt = new Date().toISOString();
    const staff = {
      displayName: displayName.trim(), role: role.trim(),
      status: 'OPEN', createdAt, labelCode: null,
      wishes: wishes.map(({ title, price, note }) => ({
        wishId: newId(), title: title.trim(), price, note: note?.trim() || null,
      })),
      hasAffordableWish,
    };

    const checkOwner = { ConditionCheck: {
      TableName: tableName, Key: { PK, SK: 'META' },
      ConditionExpression: 'organizerId = :user AND attribute_not_exists(matchingUntil)',
      ExpressionAttributeValues: { ':user': claims.sub },
      ReturnValuesOnConditionCheckFailure: 'ALL_OLD',
    } };
    const insert = item => ({ Put: {
      TableName: tableName, Item: { PK, ...item },
      ConditionExpression: 'attribute_not_exists(PK)',
    } });

    for (let attempt = 0; attempt < 3; attempt++) {
      const staffId = newId();
      const items = [
        checkOwner,
        insert({ ...staff, staffId, SK: 'STAFF#' + staffId, consentAt: createdAt }),
      ];
      // A collision rolls back both writes. Only a successful save consumes the submission ID.
      if (submissionId) items.push(insert({ SK: 'STAFF_REQUEST#' + submissionId, staffId }));
      try {
        await write(items);
        return reply(201, { staff: { ...staff, staffId } });
      } catch (err) {
        if (err.name === 'TransactionCanceledException') {
          const [owner, record, marker] = err.CancellationReasons ?? [];
          const ownerId = owner?.Item?.organizerId;
          if (owner?.Item?.matchingUntil && (ownerId?.S ?? ownerId) === claims.sub) {
            return failure(409, 'CONFLICT', 'Matching is in progress. Please retry this edit shortly.');
          }
          if (owner?.Code === 'TransactionConflict') {
            return failure(409, 'CONFLICT', 'The event is being updated. Please retry shortly.');
          }
          if (owner?.Code === 'ConditionalCheckFailed') {
            return owner.Item?.PK
              ? failure(403, 'NOT_ORGANIZER', 'Only the event organizer can add staff.')
              : failure(404, 'EVENT_NOT_FOUND', 'Event not found.');
          }
          if (marker?.Code === 'ConditionalCheckFailed') {
            return failure(409, 'CONFLICT', 'This staff submission was already saved.', 'submissionId');
          }
          if (record?.Code === 'ConditionalCheckFailed') continue;
        }
        console.error('Add staff failed', err.name);
        return failure(500, 'INTERNAL', 'Could not add staff. Please try again.');
      }
    }
    return failure(409, 'CONFLICT', 'Could not allocate a staff ID. Please try again.');
  });
}

exports.createHandler = createHandler;
exports.handler = createHandler(transact, process.env.TABLE_NAME);
