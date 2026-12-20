const { withAuthenticatedUser } = require(process.env.LAMBDA_TASK_ROOT
  ? '/opt/nodejs/auth' : '../../shared/nodejs/auth');
const { setTimeout: sleep } = require('node:timers/promises');

let client;
async function execute(operation, params) {
  const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
  const { DynamoDBDocumentClient, TransactGetCommand, TransactWriteCommand } = require('@aws-sdk/lib-dynamodb');
  client ??= DynamoDBDocumentClient.from(new DynamoDBClient({}));
  const Command = operation === 'snapshot' ? TransactGetCommand : TransactWriteCommand;
  return client.send(new Command(params));
}

function reply(statusCode, body) {
  return {
    statusCode, headers: { 'content-type': 'application/json', 'cache-control': 'private, no-store' },
    body: JSON.stringify(body),
  };
}

function failure(status, code, message) {
  return reply(status, { error: { code, message } });
}

function publicStatus(eventId, event, member, userId) {
  const { name, giftDeadline, handoverDate, phase, organizerName, createdAt } = event;
  return {
    event: { eventId, name, giftDeadline, handoverDate, phase, organizerName, createdAt,
      isOrganizer: event.organizerId === userId },
    membership: member ? { eventId, displayName: member.displayName, flat: member.flat,
      budget: member.budget, joinedAt: member.joinedAt } : null,
    gift: null,
  };
}

function createHandler(send, table, clock = Date.now) {
  return withAuthenticatedUser(async (request, { sub }) => {
    const eventId = request.pathParameters?.eventId;
    const missing = () => failure(404, 'EVENT_NOT_FOUND', 'Event not found.');
    const changed = () => failure(409, 'CONFLICT', 'Your gift changed. Refresh and try again.');
    if (!eventId) return missing();
    const PK = 'EVENT#' + eventId;
    const get = (SK, projection) => ({ Get: {
      TableName: table, Key: { PK, SK }, ...(projection ? { ProjectionExpression: projection } : {}),
    } });
    try {
      const { pickingClosed } = await import(process.env.LAMBDA_TASK_ROOT
        ? '/opt/nodejs/cards.mjs' : '../../layers/wish-list/nodejs/cards.mjs');
      const { releaseTransaction, releaseConflict } = await import(process.env.LAMBDA_TASK_ROOT
        ? '/opt/nodejs/availability.mjs' : '../../layers/wish-list/nodejs/availability.mjs');

      // Discover related keys from the caller's membership. Re-read all linked
      // records in a single snapshot before returning any private gift details.
      let staffId;
      let partnerIds = [];
      for (let attempt = 0; attempt < 5; attempt++) {
        try {
          const keys = [get('META'), get('MEMBER#' + sub)];
          if (staffId) keys.push(get('STAFF#' + staffId));
          for (const id of partnerIds) keys.push(get('MEMBER#' + id, 'displayName, claimedStaffId'));
          const { Responses } = await send('snapshot', { TransactItems: keys });
          const [event, member, staff, ...partners] = Responses.map(row => row.Item);
          if (!event) return missing();
          const result = publicStatus(eventId, event, member, sub);
          if (!member?.claimedStaffId) return reply(200, result);
          if (staffId !== member.claimedStaffId) {
            staffId = member.claimedStaffId;
            partnerIds = [];
            continue;
          }
          if (staff?.staffId !== staffId || !['CLAIMED', 'ASSIGNED', 'RECEIVED'].includes(staff.status)) {
            return changed();
          }
          const wish = staff.wishes?.find(w => w.wishId === staff.claimedWishId);
          if (!wish || !staff.labelCode) return changed();
          const now = clock();
          const picking = event.phase === 'PICKING' && !pickingClosed(event, now);
          const active = staff.status === 'CLAIMED';
          let group = null;
          if (staff.contributors !== undefined) {
            const parts = staff.contributors;
            if (active || !Array.isArray(parts) || parts.length < 2 || parts.length > 98) return changed();
            const mine = parts.find(p => p.userId === sub);
            if (!mine || new Set(parts.map(p => p.userId)).size !== parts.length) return changed();
            const ids = parts.filter(p => p.userId !== sub).map(p => p.userId);
            if (ids.length !== partnerIds.length || ids.some((id, i) => id !== partnerIds[i])) {
              partnerIds = ids;
              continue;
            }
            if (partners.some(p => p?.claimedStaffId !== staffId)) return changed();
            group = { myShare: mine.share, total: wish.price, partners: partners.map(p => p.displayName) };
          } else {
            if (staff.claimedBy !== sub || staff.claimedFlat !== member.flat) return changed();
            if (active) {
              const expiry = Date.parse(staff.expiresAt);
              if (!Number.isFinite(expiry)) return changed();
              if (expiry <= now) {
                if (picking) await send('write', releaseTransaction(table, PK, staff, event));
                return reply(200, result);
              }
            }
          }
          // Mark Received keeps claimedAt on self-picks. Fill the Gaps never sets it.
          const selfPick = active || (staff.status === 'RECEIVED' && !group && Boolean(staff.claimedAt));
          const { displayName, role, labelCode, status } = staff;
          const { wishId, title, price, note = null } = wish;
          result.gift = {
            staffId, displayName, role, wish: { wishId, title, price, note }, labelCode, status,
            source: selfPick ? 'SELF_PICK' : 'FILL_GAPS', expiresAt: active ? staff.expiresAt : null,
            canRelease: active && picking, group,
          };
          return reply(200, result);
        } catch (error) {
          if (!releaseConflict(error)) throw error;
          await sleep(Math.random() * 10 * 2 ** attempt);
        }
      }
      return changed();
    } catch (error) {
      console.error('My gift failed', error.name);
      return failure(500, 'INTERNAL', 'Could not load your gift. Please try again.');
    }
  });
}

exports.createHandler = createHandler;
exports.handler = createHandler(execute, process.env.TABLE_NAME);
