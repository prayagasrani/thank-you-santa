const { withAuthenticatedUser } = require(process.env.LAMBDA_TASK_ROOT
  ? '/opt/nodejs/auth'
  : '../../shared/nodejs/auth');
const { setTimeout: sleep } = require('node:timers/promises');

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

function giftFor(staff, wish, labelCode, expiresAt) {
  return {
    staffId: staff.staffId, displayName: staff.displayName, role: staff.role,
    wish: { wishId: wish.wishId, title: wish.title, price: wish.price, note: wish.note ?? null },
    labelCode, status: 'CLAIMED', source: 'SELF_PICK', expiresAt, canRelease: true, group: null,
  };
}

function transaction(table, PK, event, member, staff, userId, gift, claimedAt) {
  const target = SK => ({ TableName: table, Key: { PK, SK } });
  const { staffId, wish } = gift;
  return { TransactItems: [
    // Lock the whole staff member, even if the competing request chose a different wish.
    { Update: {
      ...target('STAFF#' + staffId),
      ConditionExpression: '#status = :open AND wishes = :previous',
      UpdateExpression: 'SET #status = :claimed, claimedBy = :user, claimedFlat = :flat, claimedWishId = :wish, claimedAt = :now, expiresAt = :expires, labelCode = :label',
      ExpressionAttributeNames: { '#status': 'status' },
      ExpressionAttributeValues: {
        ':open': 'OPEN', ':previous': staff.wishes, ':claimed': 'CLAIMED',
        ':user': userId, ':flat': member.flat, ':wish': wish.wishId,
        ':now': claimedAt, ':expires': gift.expiresAt, ':label': gift.labelCode,
      },
    } },
    { Update: {
      ...target('MEMBER#' + userId),
      ConditionExpression: '#flat = :flat AND budget = :budget AND attribute_not_exists(claimedStaffId)',
      UpdateExpression: 'SET claimedStaffId = :staff',
      ExpressionAttributeNames: { '#flat': 'flat' },
      ExpressionAttributeValues: { ':flat': member.flat, ':budget': member.budget, ':staff': staffId },
    } },
    { Put: {
      TableName: table, Item: { PK, SK: 'FLAT#' + member.flat, userId, staffId },
      ConditionExpression: 'attribute_not_exists(PK)',
    } },
    // Allocate the label only if the other three writes can also commit.
    { Update: {
      ...target('META'),
      ConditionExpression: 'labelCounter = :previous AND #phase = :picking' +
        (event.giftDeadline ? ' AND giftDeadline = :deadline' : ' AND attribute_not_exists(giftDeadline)'),
      ExpressionAttributeNames: { '#phase': 'phase' },
      UpdateExpression: 'SET labelCounter = :next',
      ExpressionAttributeValues: {
        ':previous': event.labelCounter, ':next': event.labelCounter + 1, ':picking': 'PICKING',
        ...(event.giftDeadline ? { ':deadline': event.giftDeadline } : {}),
      },
    } },
  ] };
}

function retryable(error) {
  if (error.name === 'TransactionConflictException') return true;
  if (error.name !== 'TransactionCanceledException') return false;
  return !error.CancellationReasons || error.CancellationReasons.every(reason =>
    ['None', 'ConditionalCheckFailed', 'TransactionConflict'].includes(reason.Code));
}

function createHandler(send, table) {
  return withAuthenticatedUser(async (request, claims) => {
    const eventId = request.pathParameters?.eventId;
    if (!eventId) return failure(404, 'EVENT_NOT_FOUND', 'Event not found.');
    let body;
    try {
      body = JSON.parse(request.isBase64Encoded ? Buffer.from(request.body, 'base64').toString() : request.body);
    } catch {
      return failure(400, 'INVALID_JSON', 'Send a valid JSON body.');
    }
    for (const field of ['staffId', 'wishId']) {
      if (typeof body?.[field] !== 'string' || !body[field].trim()) {
        return failure(400, 'VALIDATION_ERROR', 'Select a staff member and a wish.', field);
      }
    }
    const { staffId, wishId, expectedPrice } = body;
    const PK = 'EVENT#' + eventId;
    const read = async SK => (await send('get', {
      TableName: table, Key: { PK, SK }, ConsistentRead: true,
    })).Item;

    try {
      const { MAX_WISH_PRICE } = await import(process.env.LAMBDA_TASK_ROOT
        ? '/opt/nodejs/wishValidation.mjs' : '../../shared/nodejs/wishValidation.mjs');
      if (!Number.isSafeInteger(expectedPrice) || expectedPrice < 1 || expectedPrice > MAX_WISH_PRICE) {
        return failure(400, 'VALIDATION_ERROR', 'Send the confirmed price in whole rupees.', 'expectedPrice');
      }
      const { affordable, pickingClosed, BUDGETS } = await import(process.env.LAMBDA_TASK_ROOT
        ? '/opt/nodejs/cards.mjs' : '../../layers/wish-list/nodejs/cards.mjs');
      let initialWish;
      // Re-read after contention to distinguish a taken gift from a stale label number.
      for (let attempt = 0; ; attempt++) {
        const [event, member] = await Promise.all([read('META'), read('MEMBER#' + claims.sub)]);
        if (!event) return failure(404, 'EVENT_NOT_FOUND', 'Event not found.');
        if (!member?.flat) return failure(403, 'NOT_A_MEMBER', 'Join this event first.');
        const [staff, lock] = await Promise.all([read('STAFF#' + staffId), read('FLAT#' + member.flat)]);
        if (!staff) return failure(404, 'STAFF_NOT_FOUND', 'Staff member not found.');
        // A retry after a lost response must not reserve another label or extend expiry.
        const replay = staff.status === 'CLAIMED' && staff.claimedBy === claims.sub &&
          staff.claimedWishId === wishId && Date.parse(staff.expiresAt) > Date.now();
        if (!replay && staff.status !== 'OPEN') {
          return failure(409, 'ALREADY_TAKEN', 'Someone already picked this person. Choose another.');
        }
        const wish = staff.wishes.find(item => item.wishId === wishId);
        if (!wish) return failure(404, 'WISH_NOT_FOUND', 'Wish not found.');
        if (wish.price !== expectedPrice) {
          return failure(409, 'CONFLICT', 'The price changed. Refresh the list and confirm again.', 'expectedPrice');
        }
        if (replay) {
          const gift = giftFor(staff, wish, staff.labelCode, staff.expiresAt);
          gift.canRelease = event.phase === 'PICKING' && !pickingClosed(event);
          return reply(201, { gift });
        }
        if (member.claimedStaffId || lock?.userId === claims.sub) {
          return failure(409, 'ALREADY_HAVE_GIFT', 'You are already buying a gift.');
        }
        if (lock) return failure(409, 'FLAT_ALREADY_CLAIMED', 'Your flat is already buying a gift.');
        // A retry may allocate a new label, but must not silently change the gift.
        initialWish ??= { title: wish.title, note: wish.note };
        if (wish.title !== initialWish.title || wish.note !== initialWish.note) {
          return failure(409, 'CONFLICT', 'This wish changed. Refresh the list and confirm it again.');
        }
        if (!BUDGETS.includes(member.budget) || !affordable(wish.price, member.budget)) {
          return failure(400, 'OVER_BUDGET', 'This wish is above your budget.');
        }
        const now = Date.now();
        if (pickingClosed(event, now)) return failure(409, 'PICKING_CLOSED', 'Gift selection has closed.');
        if (attempt === 4) return failure(409, 'CONFLICT', 'The list changed. Please try again.');
        const gift = giftFor(staff, wish, 'THANKS-' + (event.labelCounter + 1),
          new Date(now + 48 * 60 * 60 * 1000).toISOString());
        try {
          await send('write', transaction(table, PK, event, member, staff, claims.sub, gift, new Date(now).toISOString()));
          return reply(201, { gift });
        } catch (error) {
          if (!retryable(error)) throw error;
          await sleep(Math.random() * 20 * 2 ** attempt);
        }
      }
    } catch (error) {
      console.error('Claim failed', error.name);
      return failure(500, 'INTERNAL', 'Could not claim this gift. Please try again.');
    }
  });
}

exports.createHandler = createHandler;
exports.handler = createHandler(execute, process.env.TABLE_NAME);
