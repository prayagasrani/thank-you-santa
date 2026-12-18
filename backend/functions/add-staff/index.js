const { randomBytes } = require('node:crypto');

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

function validate({ displayName, role, consent, wishes }) {
  if (typeof displayName !== 'string' || !displayName.trim()) {
    return invalid('displayName', 'Enter a first name or role.');
  }
  if (typeof role !== 'string' || !role.trim()) return invalid('role', 'Enter the staff member’s role.');
  if (consent !== true) {
    return failure(400, 'CONSENT_REQUIRED', 'Confirm that the staff member agreed to participate.', 'consent');
  }
  if (!Array.isArray(wishes)) return invalid('wishes', 'Send wishes as a list.');
  if (wishes.length > 3) return failure(400, 'TOO_MANY_WISHES', 'Add at most three wishes.', 'wishes');

  for (const [index, wish] of wishes.entries()) {
    const field = 'wishes[' + index + ']';
    if (typeof wish?.title !== 'string' || !wish.title.trim()) {
      return invalid(field + '.title', 'Enter a wish title.');
    }
    if (!Number.isSafeInteger(wish.price) || wish.price <= 0) {
      return invalid(field + '.price', 'Enter a positive price in whole rupees.');
    }
    if (wish.note != null && typeof wish.note !== 'string') {
      return invalid(field + '.note', 'Enter a note as text.');
    }
  }
}

function newId() {
  return randomBytes(6).toString('base64url');
}

function createHandler(write, tableName) {
  return async (request) => {
    const claims = request.requestContext?.authorizer?.jwt?.claims;
    if (!claims?.sub || claims.token_use !== 'id') {
      return failure(401, 'UNAUTHORIZED', 'Please sign in.');
    }
    const eventId = request.pathParameters?.eventId;
    if (!eventId) return invalid('eventId', 'Specify an event.');

    let input;
    try {
      const body = request.isBase64Encoded ? Buffer.from(request.body, 'base64').toString() : request.body;
      input = JSON.parse(body ?? '{}');
    } catch {
      return failure(400, 'INVALID_JSON', 'Send a valid JSON body.');
    }
    const { displayName, role, consent, wishes = [] } = input ?? {};
    const problem = validate({ displayName, role, consent, wishes });
    if (problem) return problem;

    const hasAffordableWish = wishes.some(wish => wish.price <= 500);
    if (wishes.length === 3 && !hasAffordableWish) {
      return failure(400, 'NEEDS_AFFORDABLE_WISH', 'At least one of the three wishes must cost ₹500 or less.', 'wishes');
    }

    const PK = 'EVENT#' + eventId;
    const createdAt = new Date().toISOString();
    const staff = {
      staffId: newId(), displayName: displayName.trim(), role: role.trim(),
      status: 'OPEN', createdAt, labelCode: null,
      wishes: wishes.map(({ title, price, note }) => ({
        wishId: newId(), title: title.trim(), price, note: note?.trim() || null,
      })),
      hasAffordableWish,
    };

    // Check ownership and insert together so a failed check never leaves a staff record.
    try {
      await write([
        { ConditionCheck: {
          TableName: tableName, Key: { PK, SK: 'META' },
          ConditionExpression: 'organizerId = :user',
          ExpressionAttributeValues: { ':user': claims.sub },
          ReturnValuesOnConditionCheckFailure: 'ALL_OLD',
        } },
        { Put: {
          TableName: tableName,
          Item: { ...staff, PK, SK: 'STAFF#' + staff.staffId, consentAt: createdAt },
          ConditionExpression: 'attribute_not_exists(PK)',
        } },
      ]);
      return reply(201, { staff });
    } catch (error) {
      if (error.name === 'TransactionCanceledException') {
        const [eventCheck, insert] = error.CancellationReasons ?? [];
        if (eventCheck?.Code === 'ConditionalCheckFailed') {
          // ALL_OLD returns the existing event only when the key exists.
          return eventCheck.Item?.PK
            ? failure(403, 'NOT_ORGANIZER', 'Only the event organizer can add staff.')
            : failure(404, 'EVENT_NOT_FOUND', 'Event not found.');
        }
        if (insert?.Code === 'ConditionalCheckFailed') {
          return failure(409, 'CONFLICT', 'Staff ID already exists. Please try again.');
        }
      }
      console.error('Add staff failed', error.name);
      return failure(500, 'INTERNAL', 'Could not add staff. Please try again.');
    }
  };
}

exports.createHandler = createHandler;
exports.handler = createHandler(transact, process.env.TABLE_NAME);
