const { setTimeout: sleep } = require('node:timers/promises');
const { withAuthenticatedUser } = require(process.env.LAMBDA_TASK_ROOT
  ? '/opt/nodejs/auth'
  : '../../shared/nodejs/auth');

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

function failure(status, code, message) {
  return reply(status, { error: { code, message } });
}

function temporaryContention(error) {
  if (error.name === 'TransactionConflictException') return true;
  const reasons = error.CancellationReasons;
  return error.name === 'TransactionCanceledException' &&
    reasons?.some(r => r.Code === 'TransactionConflict') &&
    reasons.every(r => ['None', 'TransactionConflict'].includes(r.Code));
}

async function findStaff(send, table, PK, labelCode) {
  let cursor;
  do {
    const page = await send('query', {
      TableName: table, ConsistentRead: true,
      KeyConditionExpression: 'PK = :event AND begins_with(SK, :staff)',
      FilterExpression: 'labelCode = :label',
      ExpressionAttributeValues: { ':event': PK, ':staff': 'STAFF#', ':label': labelCode },
      ExclusiveStartKey: cursor,
    });
    if (page.Items?.length) return page.Items[0];
    cursor = page.LastEvaluatedKey;
  } while (cursor);
}

// Explicitly allowlist both staff and wish fields. Never return contributor or claim details.
function receivedStaff({ staffId, displayName, role, wishes, hasAffordableWish, labelCode, createdAt }) {
  return {
    staffId, displayName, role, status: 'RECEIVED',
    wishes: wishes.map(({ wishId, title, price, note = null }) => ({ wishId, title, price, note })),
    hasAffordableWish, labelCode, createdAt,
  };
}

function receipt(table, PK, organizer, staff) {
  const target = SK => ({ TableName: table, Key: { PK, SK } });
  const conditions = ['#status = :previous', 'labelCode = :label'];
  const values = {
    ':previous': staff.status, ':label': staff.labelCode, ':received': 'RECEIVED',
    ':now': new Date().toISOString(), ':organizer': organizer,
  };
  // Reject a changed assignment even if a matching job kept its label.
  for (const field of ['claimedBy', 'claimedWishId', 'contributors', 'wishes']) {
    if (staff[field] === undefined) conditions.push('attribute_not_exists(' + field + ')');
    else {
      conditions.push(field + ' = :' + field);
      values[':' + field] = staff[field];
    }
  }
  return { TransactItems: [
    { ConditionCheck: {
      ...target('META'),
      ConditionExpression: 'organizerId = :organizer AND #phase IN (:picking, :assigned)',
      ExpressionAttributeNames: { '#phase': 'phase' },
      ExpressionAttributeValues: { ':organizer': organizer, ':picking': 'PICKING', ':assigned': 'ASSIGNED' },
    } },
    { Update: {
      ...target(staff.SK),
      ConditionExpression: conditions.join(' AND '),
      UpdateExpression: 'SET #status = :received, receivedAt = :now, receivedBy = :organizer REMOVE expiresAt',
      ExpressionAttributeNames: { '#status': 'status' },
      ExpressionAttributeValues: values,
    } },
  ] };
}

function createHandler(send, table, log = console.log) {
  const handle = withAuthenticatedUser(async (request, { sub }) => {
    const eventId = request.pathParameters?.eventId;
    const missing = () => failure(404, 'EVENT_NOT_FOUND', 'Event not found.');
    if (!eventId) return missing();
    let body;
    try {
      body = JSON.parse(request.isBase64Encoded
        ? Buffer.from(request.body, 'base64').toString() : request.body ?? '{}');
    } catch {
      return failure(400, 'INVALID_JSON', 'Send a valid JSON body.');
    }
    const label = body?.labelCode;
    const labelCode = typeof label === 'string' ? label.replace(/\s/g, '').toUpperCase() : '';
    if (!Number.isSafeInteger(Number(labelCode.slice(7))) || !/^THANKS-[1-9][0-9]*$/.test(labelCode)) {
      return reply(400, { error: { code: 'VALIDATION_ERROR', message: 'Enter a label like THANKS-12.',
        details: { field: 'labelCode' } } });
    }
    const PK = 'EVENT#' + eventId;
    const conflict = () => failure(409, 'CONFLICT', 'Refresh the dashboard and check the gift again.');
    async function lookup() {
      const { Item: event } = await send('get', {
        TableName: table, Key: { PK, SK: 'META' }, ConsistentRead: true,
      });
      if (!event) return { error: missing() };
      if (event.organizerId !== sub) {
        return { error: failure(403, 'NOT_ORGANIZER', 'Only the organizer can mark gifts received.') };
      }
      const staff = await findStaff(send, table, PK, labelCode);
      if (!staff || staff.status === 'OPEN') {
        return { error: failure(404, 'LABEL_NOT_FOUND', 'Gift label not found.') };
      }
      if (staff.status === 'RECEIVED') {
        return { error: failure(409, 'ALREADY_RECEIVED', 'This gift was already received.') };
      }
      if (!['PICKING', 'ASSIGNED'].includes(event.phase) || !['CLAIMED', 'ASSIGNED'].includes(staff.status)) {
        return { error: conflict() };
      }
      return { staff };
    }

    try {
      const { staff, error } = await lookup();
      if (error) return error;
      const result = receivedStaff(staff);
      // Retry the same conditional write, never a newly discovered assignment.
      const transaction = receipt(table, PK, sub, staff);
      for (let attempt = 0; ; attempt++) {
        try {
          await send('write', transaction);
          return reply(200, { staff: result });
        } catch (err) {
          const temporary = temporaryContention(err);
          if (temporary && attempt < 3) {
            await sleep(Math.random() * 20 * 2 ** attempt);
            continue;
          }
          if (!temporary && (err.name !== 'TransactionCanceledException' ||
              err.CancellationReasons?.some(r => !['None', 'ConditionalCheckFailed', 'TransactionConflict'].includes(r.Code)))) {
            throw err;
          }
          return (await lookup()).error ?? conflict();
        }
      }
    } catch {
      return failure(500, 'INTERNAL', 'Could not mark this gift received. Please try again.');
    }
  });

  return async (request, context) => {
    const response = await handle(request, context);
    const outcome = JSON.parse(response.body).error?.code ?? 'RECEIVED';
    log(JSON.stringify({ action: 'mark-received', status: response.statusCode, outcome }));
    return response;
  };
}

exports.createHandler = createHandler;
exports.handler = createHandler(execute, process.env.TABLE_NAME);
