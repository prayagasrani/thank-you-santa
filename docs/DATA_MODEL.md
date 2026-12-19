# DynamoDB table design

One table, `thank-you-santa-<stage>`, using a single-table design: everything that
belongs to one event shares a partition key, so one Query loads a whole event.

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
| Flat lock | `EVENT#<eventId>` | `FLAT#<flatNumber>` | – | – |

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

### Staff submission

When supplied, the submission ID reserves one registration per event. Write the marker containing `staffId` and the new staff item in the same transaction, both with conditional inserts. The marker is outside the `STAFF#` query prefix.

### Staff member
| Attribute | Example | Notes |
|---|---|---|
| staffId | `a3f9kq` | |
| displayName | `Meena` | First name or role only |
| role | `Housekeeping` | Required, trimmed text |
| wishes | `[{wishId, title, price, note}]` | 1–3 wishes, at least one ≤ ₹500 |
| status | `OPEN` | `OPEN`, `CLAIMED`, `ASSIGNED`, `RECEIVED` |
| consentAt | ISO timestamp | When the organizer confirmed consent |
| claim fields | `claimedBy`, `claimedFlat`, `claimedWishId`, `claimedAt`, `expiresAt`, `labelCode` | **Never returned to residents or shown on the dashboard** |
| group gift | `contributors: [{userId, share}]` | For expensive wishes |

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
| budget | `300`, `500`, `1000` or `1500` (1500 = "₹1,500+") |
| eventName | copied from the event, for the "my events" list |
| joinedAt, updatedAt | ISO timestamps |

### Flat lock
Written in the same transaction as the claim, with `attribute_not_exists(PK)`. A second
claim from the same flat fails, which enforces **one claim per flat**. Deleted on release or expiry.

## Access patterns

| # | Need | How |
|---|---|---|
| 1 | Get one event | GetItem `EVENT#id` / `META` |
| 2 | All staff of an event (wish list, dashboard) | Query `PK = EVENT#id`, `SK begins_with STAFF#` |
| 3 | All residents of an event (Fill the gaps) | Query `PK = EVENT#id`, `SK begins_with MEMBER#` |
| 4 | My membership in an event | GetItem `EVENT#id` / `MEMBER#userId` |
| 5 | Events I organize | Query GSI1 `GSI1PK = ORG#userId` |
| 6 | Events I joined | Query GSI1 `GSI1PK = USER#userId` |
| 7 | Claim a staff member safely | TransactWrite: update staff `IF status = OPEN` + put flat lock `IF not exists` |
| 8 | Find a gift by label code | Query pattern 2, match `labelCode` (an event has only a handful of staff) |
| 9 | Expired claims | When the list loads, any staff with `status = CLAIMED` and `expiresAt < now` goes back to `OPEN` |
