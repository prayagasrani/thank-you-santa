const { withAuthenticatedUser } = require(process.env.LAMBDA_TASK_ROOT
  ? '/opt/nodejs/auth'
  : '../../shared/nodejs/auth');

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

function failure(status, code, message) {
  return reply(status, { error: { code, message } });
}

function createHandler(send, table, log = console.log) {
  const handle = withAuthenticatedUser(async (request, { sub }) => {
    const eventId = request.pathParameters?.eventId;
    const missingEvent = () => failure(404, 'EVENT_NOT_FOUND', 'Event not found.');
    if (!eventId) return missingEvent();
    let body;
    try {
      body = JSON.parse(request.isBase64Encoded
        ? Buffer.from(request.body, 'base64').toString() : request.body ?? '{}');
    } catch {
      return failure(400, 'INVALID_JSON', 'Send a valid JSON body.');
    }
    const labelCode = body?.labelCode;
    if (typeof labelCode !== 'string' || !/^THANKS-[1-9][0-9]*$/.test(labelCode)) {
      return reply(400, { error: {
        code: 'VALIDATION_ERROR', message: 'Send the confirmed gift label.',
        details: { field: 'labelCode' },
      } });
    }
    const changed = () => failure(409, 'CONFLICT', 'Your gift changed. Refresh and confirm again.');
    const PK = 'EVENT#' + eventId;
    const read = async SK => (await send('get', {
      TableName: table, Key: { PK, SK }, ConsistentRead: true,
    })).Item;

    try {
      const layer = process.env.LAMBDA_TASK_ROOT ? '/opt/nodejs' : '../../layers/wish-list/nodejs';
      const { pickingClosed } = await import(layer + '/cards.mjs');
      const { releaseTransaction, releaseConflict } = await import(layer + '/availability.mjs');

      async function currentClaim() {
        const [event, member] = await Promise.all([read('META'), read('MEMBER#' + sub)]);
        if (!event) return { error: missingEvent() };
        if (!member) return { error: failure(403, 'NOT_A_MEMBER', 'Join this event first.') };
        if (!member.claimedStaffId) return { error: failure(409, 'NO_GIFT', 'You have no gift to release.') };
        const staff = await read('STAFF#' + member.claimedStaffId);
        if (event.phase !== 'PICKING' || pickingClosed(event) ||
            staff?.status !== 'CLAIMED' || staff.staffId !== member.claimedStaffId ||
            staff.claimedBy !== sub || !member.flat || staff.claimedFlat !== member.flat ||
            staff.contributors !== undefined || !staff.labelCode || !staff.expiresAt) {
          return { error: failure(409, 'CANNOT_RELEASE', 'This gift cannot be released.') };
        }
        if (staff.labelCode !== labelCode) return { error: changed() };
        return { event, staff };
      }

      const claim = await currentClaim();
      if (claim.error) return claim.error;
      try {
        await send('write', releaseTransaction(table, PK, claim.staff, claim.event));
        return reply(200, { released: true });
      } catch (error) {
        if (!releaseConflict(error)) throw error;
        // Recheck for a receipt or double tap. Never retry against a replacement gift.
        return (await currentClaim()).error ?? changed();
      }
    } catch {
      return failure(500, 'INTERNAL', 'Could not release this gift. Please try again.');
    }
  });

  return async (request, context) => {
    const response = await handle(request, context);
    // Only log fixed outcome codes. SDK exceptions can include item data.
    const outcome = JSON.parse(response.body).error?.code ?? 'RELEASED';
    log(JSON.stringify({ action: 'release-claim', status: response.statusCode, outcome }));
    return response;
  };
}

exports.createHandler = createHandler;
exports.handler = createHandler(execute, process.env.TABLE_NAME);
