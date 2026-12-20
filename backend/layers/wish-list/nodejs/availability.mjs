import { pickingClosed } from './cards.mjs';

const MAX_PARALLEL_RELEASES = 4;

export async function openStaff(send, table, PK, event, cleanupTime) {
  const expired = [];
  const people = [];
  const now = new Date().toISOString();
  let cursor;
  do {
    const page = await send('query', {
      TableName: table, ConsistentRead: true,
      KeyConditionExpression: 'PK = :event AND begins_with(SK, :staff)',
      FilterExpression: '#status = :open OR (#status = :claimed AND expiresAt <= :now)',
      ProjectionExpression: 'staffId, displayName, #role, #status, createdAt, wishes, claimedBy, claimedFlat, expiresAt, labelCode',
      ExpressionAttributeNames: { '#status': 'status', '#role': 'role' },
      ExpressionAttributeValues: { ':event': PK, ':staff': 'STAFF#', ':open': 'OPEN', ':claimed': 'CLAIMED', ':now': now },
      ExclusiveStartKey: cursor,
    });
    for (const item of page.Items ?? []) {
      if (item.status === 'OPEN') people.push(item);
      else if (item.status === 'CLAIMED' && item.expiresAt <= now) {
        expired.push(item);
      }
    }
    cursor = page.LastEvaluatedKey;
  } while (cursor);
  // Finish pagination before spending any time on optional cleanup. Unprocessed
  // claims remain locked and will be picked up by the next refresh.
  let next = 0;
  async function worker() {
    while (next < expired.length && !pickingClosed(event)) {
      const remaining = cleanupTime();
      if (remaining < 250) break;
      const options = Number.isFinite(remaining) ? { abortSignal: AbortSignal.timeout(remaining) } : {};
      const item = expired[next++];
      try {
        const reopened = await releaseExpired(send, table, PK, item, event, options);
        if (reopened?.status === 'OPEN') people.push(reopened);
      } catch (error) {
        // A timed-out transaction may still commit. Never assume it succeeded.
        if (options.abortSignal?.aborted || ['ThrottlingException', 'ProvisionedThroughputExceededException'].includes(error.name)) break;
        throw error;
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(MAX_PARALLEL_RELEASES, expired.length) }, worker));
  return people;
}

// A concurrent receipt, release or replacement claim must keep its own locks.
async function releaseExpired(send, table, PK, item, event, options) {
  const { staffId, claimedBy, claimedFlat, expiresAt, labelCode } = item;
  if (!staffId || !claimedBy || !claimedFlat || !labelCode || !(Date.parse(expiresAt) <= Date.now())) return;
  try {
    await send('write', releaseTransaction(table, PK, item, event), options);
    return { ...item, status: 'OPEN' };
  } catch (error) {
    if (!releaseConflict(error)) throw error;
    // Another refresh may have finished first. Never display a stale claim as open.
    return (await send('get', { TableName: table, Key: { PK, SK: 'STAFF#' + staffId }, ConsistentRead: true }, options)).Item;
  }
}

export function releaseConflict(error) {
  if (error.name === 'TransactionConflictException') return true;
  return error.name === 'TransactionCanceledException' &&
    (!error.CancellationReasons || error.CancellationReasons.every(r =>
      ['None', 'ConditionalCheckFailed', 'TransactionConflict'].includes(r.Code)));
}

// Bind both manual release and expiry to one reservation, even after a reclaim.
export function releaseTransaction(table, PK, item, event, matchingRun) {
  const { staffId, claimedBy, claimedFlat, expiresAt, labelCode } = item;
  const target = SK => ({ TableName: table, Key: { PK, SK } });
  const staff = target('STAFF#' + staffId);
  return { TransactItems: [
    { ConditionCheck: {
      ...target('META'),
      ConditionExpression: (matchingRun
        ? '#phase = :assigned AND matchingRun = :run AND attribute_exists(matchingUntil) AND '
        : '#phase = :picking AND ') +
        (event.giftDeadline ? 'giftDeadline = :deadline' : 'attribute_not_exists(giftDeadline)'),
      ExpressionAttributeNames: { '#phase': 'phase' },
      ExpressionAttributeValues: {
        ...(matchingRun ? { ':assigned': 'ASSIGNED', ':run': matchingRun } : { ':picking': 'PICKING' }), ...(event.giftDeadline ? { ':deadline': event.giftDeadline } : {}),
      },
    } },
    { Update: {
      ...staff,
      ConditionExpression: '#status = :claimed AND claimedBy = :user AND claimedFlat = :flat AND expiresAt = :expiry AND labelCode = :label AND attribute_not_exists(contributors)',
      UpdateExpression: 'SET #status = :open REMOVE claimedBy, claimedFlat, claimedWishId, claimedAt, expiresAt, labelCode',
      ExpressionAttributeNames: { '#status': 'status' },
      ExpressionAttributeValues: {
        ':claimed': 'CLAIMED', ':open': 'OPEN', ':user': claimedBy, ':flat': claimedFlat,
        ':expiry': expiresAt, ':label': labelCode,
      },
    } },
    { Update: {
      ...target('MEMBER#' + claimedBy), ConditionExpression: 'claimedStaffId = :staff',
      UpdateExpression: 'REMOVE claimedStaffId', ExpressionAttributeValues: { ':staff': staffId },
    } },
    { Delete: {
      ...target('FLAT#' + claimedFlat), ConditionExpression: 'staffId = :staff AND userId = :user',
      ExpressionAttributeValues: { ':staff': staffId, ':user': claimedBy },
    } },
  ] };
}
