const { withAuthenticatedUser } = require(process.env.LAMBDA_TASK_ROOT
  ? '/opt/nodejs/auth'
  : '../../shared/nodejs/auth');
const { setTimeout: sleep } = require('node:timers/promises');

const { createHash, randomBytes } = require('node:crypto');
const digest = value => createHash('sha256').update(value).digest('hex');
const inviteKey = flat => flatKey(flat).replace('FLAT_MEMBER#', 'FLAT_INVITE#');

let client;
async function execute(operation, params) {
  const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
  const { DynamoDBDocumentClient, GetCommand, TransactWriteCommand } = require('@aws-sdk/lib-dynamodb');
  client ??= DynamoDBDocumentClient.from(new DynamoDBClient({}));
  const Command = { get: GetCommand, write: TransactWriteCommand }[operation];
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
function retryable(error) {
  if (error.name === 'TransactionConflictException') return true;
  if (error.name !== 'TransactionCanceledException') return false;
  return !error.CancellationReasons || error.CancellationReasons.every(reason =>
    ['None', 'ConditionalCheckFailed', 'TransactionConflict'].includes(reason.Code));
}

const flatKey = flat => 'FLAT_MEMBER#' + flat.replace(/[\s/-]/g, '').toUpperCase();

function transaction(TableName, event, previous, membership, userId, now, codeHash) {
  const { eventId, flat, budget, displayName, joinedAt } = membership;
  const PK = 'EVENT#' + eventId;
  const key = SK => ({ TableName, Key: { PK, SK } });
  const moving = previous && previous.flat !== flat;
  const items = [
    { ConditionCheck: {
      ...key('META'),
      ConditionExpression: '#phase = :open AND giftDeadline = :deadline',
      ExpressionAttributeNames: { '#phase': 'phase' },
      ExpressionAttributeValues: { ':open': 'PICKING', ':deadline': event.giftDeadline },
    } },
    { Put: {
      TableName, Item: { PK, SK: flatKey(flat), userId },
      ConditionExpression: 'attribute_not_exists(PK) OR userId = :owner',
      ExpressionAttributeValues: { ':owner': userId },
    } },
  ];
  if (!previous) {
    items.push({ Put: {
      TableName, ConditionExpression: 'attribute_not_exists(PK)',
      Item: { PK, SK: 'MEMBER#' + userId, userId, ...membership, updatedAt: now,
        eventName: event.name, GSI1PK: 'USER#' + userId, GSI1SK: 'EVENT#' + joinedAt },
    } });
  } else {
    // Update only profile fields so concurrent claims and releases are preserved.
    items.push({ Update: {
      ...key('MEMBER#' + userId),
      UpdateExpression: 'SET #flat = :flat, displayName = :name, updatedAt = :now',
      ConditionExpression: '#flat = :old AND budget = :budget' +
        (moving ? ' AND attribute_not_exists(claimedStaffId)' : ''),
      ExpressionAttributeNames: { '#flat': 'flat' },
      ExpressionAttributeValues: { ':old': previous.flat, ':budget': budget,
        ':flat': flat, ':name': displayName, ':now': now },
    } });
    if (moving) items.push({ Delete: {
      ...key(flatKey(previous.flat)), ConditionExpression: 'userId = :owner',
      ExpressionAttributeValues: { ':owner': userId },
    } });
  }
  if (!previous || moving) items.push({ Delete: {
    ...key(inviteKey(flat)),
    ConditionExpression: 'codeHash = :hash',
    ExpressionAttributeValues: { ':hash': codeHash },
  } });
  return { TransactItems: items };
}

function createHandler(send, table, clock = Date.now) {
  return withAuthenticatedUser(async (request, claims) => {
    const eventId = request.pathParameters?.eventId;
    const missing = () => failure(404, 'EVENT_NOT_FOUND', 'Event not found.');
    if (!eventId) return missing();
    let body;
    try {
      body = JSON.parse(request.isBase64Encoded ? Buffer.from(request.body, 'base64').toString() : request.body);
    } catch {
      return failure(400, 'INVALID_JSON', 'Send a valid JSON body.');
    }
    const invalid = (field, message) => failure(400, 'VALIDATION_ERROR', message, field);
    const input = typeof body?.flat === 'string' ? body.flat.replace(/\s/g, '') : '';
    if (!/^[A-Za-z0-9]+(?:[-/][A-Za-z0-9]+)*$/.test(input) || input.length > 16 || !/[1-9]/.test(input)) {
      return invalid('flat', 'Enter a flat number such as A-101 or 101.');
    }
    if (body.displayName !== undefined && (typeof body.displayName !== 'string' ||
        !body.displayName.trim() || [...body.displayName.trim()].length > 100)) {
      return invalid('displayName', 'Enter a name of 1 to 100 characters.');
    }
    const userId = claims.sub;
    const PK = 'EVENT#' + eventId;
    const requested = input.toUpperCase();
    const read = async SK => (await send('get', {
      TableName: table, Key: { PK, SK }, ConsistentRead: true,
    })).Item;
    try {
      const { BUDGETS, pickingClosed } = await import(process.env.LAMBDA_TASK_ROOT
        ? '/opt/nodejs/cards.mjs' : '../../layers/wish-list/nodejs/cards.mjs');
      if (request.requestContext.http?.path?.endsWith('/flat-invites') ||
          request.routeKey === 'POST /events/{eventId}/flat-invites') {
        return await issueInvite({ send, table, read, PK, userId, flat: requested,
          replace: body.replaceRegistration, pickingClosed, clock });
      }
      const { budget } = body;
      if (!BUDGETS.includes(budget)) return invalid('budget', 'Choose ₹300 or a multiple of ₹500 up to ₹5,000.');
      for (let attempt = 0; attempt <= 4; attempt++) {
        const [event, member, owner] = await Promise.all([
          read('META'), read('MEMBER#' + userId), read(flatKey(requested)),
        ]);
        if (!event) return missing();
        if (member && member.budget !== budget) return invalid('budget', 'Your budget is fixed for this event.');
        const sameFlat = member && flatKey(member.flat) === flatKey(requested);
        if (member?.claimedStaffId && !sameFlat) return invalid('flat', 'You cannot move flats while holding a gift.');
        const displayName = body.displayName?.trim() || member?.displayName || claims.name?.trim() || 'Resident';
        const now = clock();
        const timestamp = new Date(now).toISOString();
        const membership = { eventId, displayName, flat: sameFlat ? member.flat : requested,
          budget, joinedAt: member?.joinedAt ?? timestamp };
        const { name, giftDeadline, handoverDate, phase, organizerName, createdAt } = event;
        const success = () => reply(200, { event: { eventId, name, giftDeadline, handoverDate,
          phase, organizerName, createdAt, isOrganizer: event.organizerId === userId }, membership });
        if (sameFlat && owner?.userId === userId && displayName === member.displayName) return success();
        if (pickingClosed(event, now)) return failure(409, 'JOIN_CLOSED', 'Registration has closed.');
        if (owner && owner.userId !== userId) {
          return failure(409, 'FLAT_ALREADY_REGISTERED', 'This flat is already registered.', 'flat');
        }
        let codeHash;
        if (!sameFlat) {
          const code = typeof body.inviteCode === 'string' ? body.inviteCode.trim() : '';
          codeHash = digest(code);
          if (!code || (await read(inviteKey(requested)))?.codeHash !== codeHash) {
            return failure(403, 'INVALID_INVITE', 'Ask the organizer for a valid code for this flat.', 'inviteCode');
          }
        }
        if (attempt === 4) return failure(409, 'CONFLICT', 'Registration changed. Please try again.');
        try {
          await send('write', transaction(table, event, member, membership, userId, timestamp, codeHash));
          return success();
        } catch (error) {
          if (!retryable(error)) throw error;
          await sleep(Math.random() * 20 * 2 ** attempt);
        }
      }
    } catch (error) {
      console.error('Join failed', error.name);
      return failure(500, 'INTERNAL', 'Could not join the event. Please try again.');
    }
  });
}

exports.createHandler = createHandler;
exports.handler = createHandler(execute, process.env.TABLE_NAME);

// A correction must identify the registration the organizer actually reviewed.
async function issueInvite({ send, table, read, PK, userId, flat, replace, pickingClosed, clock }) {
  const event = await read('META');
  if (!event) return failure(404, 'EVENT_NOT_FOUND', 'Event not found.');
  if (event.organizerId !== userId) return failure(403, 'NOT_ORGANIZER', 'Only the organizer can issue codes.');
  if (pickingClosed(event, clock())) return failure(409, 'JOIN_CLOSED', 'Registration has closed.');
  const conflict = () => failure(409, 'CONFLICT', 'Registration changed. Check the flat again.');
  const key = SK => ({ TableName: table, Key: { PK, SK } });
  const items = [{ ConditionCheck: {
    ...key('META'),
    ConditionExpression: 'organizerId = :org AND #phase = :open AND giftDeadline = :deadline',
    ExpressionAttributeNames: { '#phase': 'phase' },
    ExpressionAttributeValues: { ':org': userId, ':open': 'PICKING', ':deadline': event.giftDeadline },
  } }];
  const owner = await read(flatKey(flat));
  if (owner) {
    const sk = 'MEMBER#' + owner.userId;
    const member = await read(sk);
    if (!member?.flat || flatKey(member.flat) !== flatKey(flat)) return conflict();
    if (member.claimedStaffId) return failure(409, 'GIFT_ACTIVE', 'Resolve the existing gift before correcting this flat.');
    const registrationId = digest(JSON.stringify([PK, sk, member.flat, member.joinedAt, member.updatedAt]));
    if (replace === undefined) {
      return reply(409, { error: { code: 'FLAT_ALREADY_REGISTERED', message: 'Review this registration before removal.',
        details: { registrationId, displayName: member.displayName, flat: member.flat } } });
    }
    if (replace !== registrationId) return conflict();
    items.push({ Delete: {
      ...key(sk),
      ConditionExpression: '#flat = :flat AND joinedAt = :joined AND updatedAt = :updated AND attribute_not_exists(claimedStaffId)',
      ExpressionAttributeNames: { '#flat': 'flat' },
      ExpressionAttributeValues: { ':flat': member.flat, ':joined': member.joinedAt, ':updated': member.updatedAt },
    } }, { Delete: {
      ...key(flatKey(flat)), ConditionExpression: 'userId = :owner',
      ExpressionAttributeValues: { ':owner': owner.userId },
    } });
  } else {
    if (replace !== undefined) return conflict();
    items.push({ ConditionCheck: { ...key(flatKey(flat)), ConditionExpression: 'attribute_not_exists(PK)' } });
  }
  const inviteCode = randomBytes(16).toString('base64url');
  items.push({ Put: { TableName: table, Item: { PK, SK: inviteKey(flat), codeHash: digest(inviteCode) } } });
  try {
    await send('write', { TransactItems: items });
    const response = reply(201, { flat, inviteCode });
    response.headers['cache-control'] = 'no-store';
    return response;
  } catch (error) {
    if (retryable(error)) return conflict();
    throw error;
  }
}
