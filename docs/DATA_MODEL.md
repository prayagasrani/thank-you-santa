# DynamoDB table design

The table `thank-you-santa-<stage>` groups event data under `EVENT#<eventId>`.
Matching reports use a separate partition so event queries skip prior runs.

| Setting | Value |
|---|---|
| Partition key | `PK` (string) |
| Sort key | `SK` (string) |
| Index | `GSI1` on `GSI1PK` / `GSI1SK`, all attributes projected |
| Billing | On-demand (pay per request) |

## Item types

| Item | PK | SK | GSI1PK | GSI1SK |
|---|---|---|---|---|
| Event | `EVENT#<eventId>` | `META` | `ORG#<organizerUserId>` | `EVENT#<createdAt>` |
| Staff submission | `EVENT#<eventId>` | `STAFF_REQUEST#<submissionId>` | – | – |
| Staff member (with wishes) | `EVENT#<eventId>` | `STAFF#<staffId>` | – | – |
| Resident (member) | `EVENT#<eventId>` | `MEMBER#<userId>` | `USER#<userId>` | `EVENT#<joinedAt>` |
| Flat invite | `EVENT#<eventId>` | `FLAT_INVITE#<normalizedFlat>` | – | – |
| Flat membership | `EVENT#<eventId>` | `FLAT_MEMBER#<normalizedFlat>` | – | – |
| Flat lock | `EVENT#<eventId>` | `FLAT#<flatNumber>` | – | – |
| Pending matching run | `MATCH#<eventId>` | `KEY#<Idempotency-Key>` or `DEFAULT` | `MATCHING` | takeover time in epoch milliseconds |
| Completed report | `MATCH#<eventId>` | same key as pending run | – | – |

`userId` is the Cognito `sub` of the signed-in user.

### Event
| Attribute | Example | Notes |
|---|---|---|
| eventId | `k7m2qp9x` | Short id, used in the invite link |
| name | `Sunrise Towers - Winter Thank-You` | |
| giftDeadline | `2026-12-22` | Last day to drop gifts at reception |
| handoverDate | `2026-12-24` | Lobby event |
| phase | `PICKING` | `PICKING` → `ASSIGNED` after Fill the gaps |
| organizerId, organizerName | | Only the organizer can manage the event |
| labelCounter | `12` | Increased atomically to make label codes `THANKS-12` |
| createdAt | ISO timestamp | |

During matching, META holds `matchingRun` (run ID), `matchingRequest` (report
sort key), `matchingUntil` (lease deadline in epoch milliseconds), and the
running counts `matchingAssigned` and `matchingGroups`. Completion keeps
`matchingRun` and sets `latestReport` to the completed report sort key.

### Staff submission

When supplied, the submission ID reserves one registration per event. Write the marker containing `staffId` and the new staff item in the same transaction, both with conditional inserts. The marker is outside the `STAFF#` query prefix.

### Staff member
| Attribute | Example | Notes |
|---|---|---|
| staffId | `a3f9kq` | |
| displayName | `Meena` | First name or role only |
| role | `Housekeeping` | Required, trimmed text |
| wishes | `[{wishId, title, price, note}]` | 1–3 wishes, at least one ≤ ₹500 |
| hasAffordableWish | `true` | Add Staff and Add Wish check that a wish costs ₹500 or less. Only OPEN staff can receive new wishes. |
| status | `OPEN` | `OPEN`, `CLAIMED`, `ASSIGNED`, `RECEIVED` |
| consentAt | ISO timestamp | When the organizer confirmed consent |
| claim fields | `claimedBy`, `claimedFlat`, `claimedWishId`, `claimedAt`, `expiresAt`, `labelCode` | Keep claimant IDs private. My Gift returns the label and applicable expiry. The organizer dashboard includes labels. |
| receipt fields | `receivedAt`, `receivedBy` | UTC timestamp and organizer Cognito ID, stored internally on first receipt. |
| group gift | `contributors: [{userId, share}]` | Group assignments store whole-rupee shares totaling the wish price. Each participant has a flat lock and membership link. Group records omit `claimedBy` and `claimedFlat`. |

Wishes live **inside** the staff item rather than as separate items. That way, claiming a
staff member is one conditional update on one item:
`SET status = CLAIMED ... IF status = OPEN`. If two residents tap at the same moment,
DynamoDB lets exactly one write succeed.

### Resident (member)
| Attribute | Example |
|---|---|
| userId | Cognito sub |
| displayName | `Arjun` |
| flat | `A-101` (stored upper-case, no spaces) |
| budget | Fixed maximum chosen at join, either 300 or a multiple of 500 from 500 to 5000 |
| eventName | copied from the event, for the "my events" list |
| claimedStaffId | Present while this resident has a gift. Remove on release or expiry. |
| joinedAt, updatedAt | ISO timestamps |

### Flat invite
Each `FLAT_INVITE#<normalizedFlat>` item contains its keys and `codeHash`. It neither reserves the flat nor locks a gift. Store only the SHA-256 digest (`codeHash`) of a random 128-bit code. First join and moves delete the matching destination code in the membership transaction. Reissue overwrites the digest. Organizer correction checks event ownership, registration timestamps, flat ownership and absence of a gift before deleting the resident and reservation and issuing a replacement atomically.

### Flat membership
Normalize the flat to uppercase and remove whitespace, hyphens and slashes for this key.
Store the owning `userId`. Join writes this reservation and the resident together, checking the event is still open.
A move requires an unclaimed resident, reserves the destination and deletes the previous reservation only if owned by that resident.
Claim expiry and release leave this record untouched.

Before enabling join for events with pre-existing residents, resolve duplicate normalized flats and backfill one reservation per resident.

### Flat lock
Written in the same transaction as the claim, with `attribute_not_exists(PK)`. A second
claim from the same flat fails, which enforces **one claim per flat**. Contains `staffId` and `userId`. On release or expiry, delete the matching lock and remove the matching membership’s `claimedStaffId` in the same transaction that reopens the staff record.

## Access patterns

| # | Need | How |
|---|---|---|
| 1 | Get one event | GetItem `EVENT#id` / `META` |
| 2 | All staff of an event (wish list, dashboard) | Query `PK = EVENT#id`, `SK begins_with STAFF#` |
| 3 | All residents of an event (Fill the gaps) | Query `PK = EVENT#id`, `SK begins_with MEMBER#` |
| 4 | My membership and gift | Read event and authenticated membership transactionally. Follow `claimedStaffId` and verify the linked staff and any contributor memberships in one snapshot. Return only partner display names. |
| 5 | Events I organize | Query GSI1 `GSI1PK = ORG#userId`, then verify ownership on META |
| 6 | Events I joined | Query GSI1 `GSI1PK = USER#userId`, then batch-read META and the caller’s MEMBER row consistently. Skip deleted records. |
| 7 | Claim a staff member safely | TransactWrite: update OPEN staff with the selected wish, reserve an unclaimed membership and flat, and advance the label counter together |
| 8 | Find a gift by label code | Query pattern 2, match `labelCode` (an event has only a handful of staff) |
| 9 | Expired claims | On an open list or My Gift refresh, atomically reopen `CLAIMED` staff with `expiresAt <= now` and clear the matching membership and flat lock. |
| 10 | Mark received | Query staff by event with a label filter, following all pages until a match. In one transaction verify organizer and phase, then conditionally change the matching claim or assignment to `RECEIVED`, set receipt fields and remove `expiresAt`. Preserve label, contributors, membership and flat locks. Count received staff directly for progress. |

### Fill the gaps

The organizer can start matching in either phase. Before reading the partition,
conditionally set phase to ASSIGNED, matchingRun to a new unique ID and
matchingUntil to the takeover time (epoch milliseconds, 15 seconds later).
This closes self-picking and manual releases. Staff and wish writes must check
that matchingUntil is absent in their transaction. Future membership changes
must use the same guard. Receipts can continue because they preserve locks.

Every matching transaction checks the run ID and active marker. Retain the ID
after completion to reject stale acquisition attempts. An EventBridge schedule
checks for expired leases every minute. A replacement takes ownership atomically
only if the run ID and request key still match. The same request can also retry
after the 15-second lease expires.
The final transaction removes matchingUntil and the temporary matchingAssigned
and matchingGroups counts. The counts travel with each committed batch, so
recovery includes earlier batches without double counting.

After acquiring the event, release expired self-picks
with the original label, expiry, membership and flat conditions. Read the event
again after cleanup. Exclude locked flats and keep the highest eligible budget
per flat. Never pool budgets within a flat.

Maximize coverage with the fewest groups. Every staff member has an option at
₹500 or below, so reserve ₹300 flats for staff with options up to ₹300 and
pair surplus ₹300 flats only when needed. Prioritize harder minimum prices,
then earlier registration and staff ID for shortages. Within that selection,
maximize the total price of fully funded wishes.

An assignment sets status to ASSIGNED, claimedWishId and labelCode, without
an expiry. A single donor uses claimedBy and claimedFlat. A group stores
contributors with whole-rupee shares proportional to budgets. Round down and
allocate remaining rupees by largest fractional remainder, breaking ties by
user ID. Each contributor gets their own membership pointer and flat lock.

Commit the label counter, progress and complete gifts together in batches of up
to 100 DynamoDB actions. Recheck each budget, flat, staff wish list and lock
at commit. A retry preserves completed batches. Counts describe new assignments
in this run, including groups in the assigned total. For uncovered staff, report
the cheapest wish less any remaining spare budget, counting each spare rupee
once. These estimates do not reserve partial contributions.

### Matching reports and recovery

The lease transaction sets matchingRequest on META and indexes a report item
under PK `MATCH#<eventId>`, SK `KEY#<Idempotency-Key>` or `DEFAULT`. This
separates historical reports from the event partition read by the matcher.
Pending reports have GSI1PK `MATCHING` and GSI1SK equal to the 13-digit
takeover timestamp in milliseconds. Recovery queries only overdue markers
and verifies the run against META with a consistent read.

A pending marker carries the same `matchingRun` as META. A reusable default
marker can retain its last outcome during a new run. A completed item stores
its keys and `outcome` with `assigned`, `groupGifts` and `shortfalls`. Each
shortfall records `staffId`, `displayName`, `wishTitle` and `needed` in rupees.

The final transaction replaces the marker with the outcome, removing the
index keys, sets META.latestReport to the report sort key, and releases the
lease. A keyed outcome stays immutable for the life of the event. The default
report is reusable. The dashboard reads only the latest completed result.
