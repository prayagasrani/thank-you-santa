const { randomBytes } = require('node:crypto');

const eventDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
});

let client;
async function saveEvent(item) {
  const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
  const { DynamoDBDocumentClient, PutCommand } = require('@aws-sdk/lib-dynamodb');
  client ??= DynamoDBDocumentClient.from(new DynamoDBClient({}));
  await client.send(new PutCommand({
    TableName: process.env.TABLE_NAME,
    Item: item,
    ConditionExpression: 'attribute_not_exists(PK)',
  }));
}

function reply(statusCode, body) {
  return { statusCode, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) };
}

function invalid(field, message) {
  return reply(400, { error: { code: 'VALIDATION_ERROR', message, details: { field } } });
}

function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().startsWith(value);
}

function createHandler(save) {
  return async (request) => {
    const claims = request.requestContext?.authorizer?.jwt?.claims;
    if (!claims?.sub || claims.token_use !== 'id') {
      return reply(401, { error: { code: 'UNAUTHORIZED', message: 'Please sign in.' } });
    }

    let input;
    try {
      const body = request.isBase64Encoded
        ? Buffer.from(request.body, 'base64').toString()
        : request.body;
      input = JSON.parse(body ?? '{}');
    } catch {
      return reply(400, { error: { code: 'INVALID_JSON', message: 'Send a valid JSON body.' } });
    }

    const { name, giftDeadline, handoverDate } = input ?? {};
    if (typeof name !== 'string' || !name.trim()) return invalid('name', 'Enter an event name.');
    const eventName = name.trim();
    if ([...eventName].length > 80) return invalid('name', 'Event name must be 80 characters or fewer.');
    if (!validDate(giftDeadline)) return invalid('giftDeadline', 'Enter a valid deadline in YYYY-MM-DD format.');
    if (!validDate(handoverDate)) return invalid('handoverDate', 'Enter a valid handover date in YYYY-MM-DD format.');
    const now = new Date();
    const today = eventDate.format(now);
    if (giftDeadline < today) return invalid('giftDeadline', 'Gift deadline cannot be in the past.');
    if (handoverDate < today) return invalid('handoverDate', 'Handover date cannot be in the past.');
    if (handoverDate < giftDeadline) return invalid('handoverDate', 'Handover must be on or after the gift deadline.');

    const createdAt = now.toISOString();
    for (let attempt = 0; attempt < 3; attempt++) {
      const eventId = randomBytes(6).toString('base64url');
      const event = {
        eventId, name: eventName, giftDeadline, handoverDate, phase: 'PICKING',
        organizerName: claims.name?.trim() || 'Organizer', createdAt,
      };
      try {
        await save({
          ...event, organizerId: claims.sub, labelCounter: 0,
          PK: 'EVENT#' + eventId, SK: 'META',
          GSI1PK: 'ORG#' + claims.sub, GSI1SK: 'EVENT#' + createdAt,
        });
        return reply(201, { event: { ...event, isOrganizer: true } });
      } catch (error) {
        if (error.name !== 'ConditionalCheckFailedException') {
          console.error('Create event failed', error.name);
          break;
        }
      }
    }
    return reply(500, { error: { code: 'INTERNAL', message: 'Could not create the event. Please try again.' } });
  };
}

exports.createHandler = createHandler;
exports.handler = createHandler(saveEvent);
