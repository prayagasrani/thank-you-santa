# API reference

The frontend and backend both follow this file. If something here needs to change,
agree on it first, then update this file in the same pull request as the code.

## Basics

| | |
|---|---|
| Base URL | API Gateway URL, given to the frontend as `VITE_API_URL` (e.g. `https://abc123.execute-api.ap-south-1.amazonaws.com/dev`) |
| Auth | Every request sends `Authorization: Bearer <Cognito ID token>`. Without it API Gateway returns `401 {"message":"Unauthorized"}` |
| Format | JSON in, JSON out. Dates are `YYYY-MM-DD` in India time (IST, `Asia/Kolkata`); timestamps are ISO 8601 UTC |
| Money | Whole rupees as numbers (`450`, not `"₹450"`) |

### Errors

Every error from the app has the same shape:

```json
{ "error": { "code": "VALIDATION_ERROR", "message": "Choose ₹300 or a multiple of ₹500 from ₹500 to ₹5,000.", "details": { "field": "budget" } } }
```

- `message` is written for people and can be shown in the UI as-is.
- `code` is for the frontend to act on (e.g. show "just taken" for `ALREADY_TAKEN`).
- `details.field` is present when one form field is wrong.

| HTTP | Common codes |
|---|---|
| 400 | `VALIDATION_ERROR`, `INVALID_JSON`, `CONSENT_REQUIRED`, `TOO_MANY_WISHES`, `NEEDS_AFFORDABLE_WISH`, `OVER_BUDGET` |
| 401 | `UNAUTHORIZED` |
| 403 | `INVALID_INVITE`, `NOT_ORGANIZER`, `NOT_A_MEMBER` |
| 404 | `EVENT_NOT_FOUND`, `STAFF_NOT_FOUND`, `WISH_NOT_FOUND`, `LABEL_NOT_FOUND` |
| 409 | `GIFT_ACTIVE`, `FLAT_ALREADY_REGISTERED`, `JOIN_CLOSED`, `NO_GIFT`, `ALREADY_TAKEN`, `FLAT_ALREADY_CLAIMED`, `ALREADY_HAVE_GIFT`, `CANNOT_RELEASE`, `ALREADY_RECEIVED`, `CONFLICT` |
| 500 | `INTERNAL` |

### Rules

| Rule | Value |
|---|---|
| Budget choices | ₹300 and every ₹500 from ₹500 through ₹5,000, stored as a fixed maximum |
| Price per wish | ₹1–₹5,000 in whole rupees |
| Wishes per staff member | 1–3 |
| Affordable wish | Every staff member must have at least one wish costing ₹500 or less |
| Claims | One staff member per resident, one claim per flat |
| Claim expiry | 48 hours after claiming, unless the gift is marked received |
| Label codes | `THANKS-<number>`, one per staff member |

## Shared objects

**Event**
```json
{
  "eventId": "k7m2qp9x",
  "name": "Sunrise Towers - Winter Thank-You",
  "giftDeadline": "2026-12-22",
  "handoverDate": "2026-12-24",
  "phase": "PICKING",
  "organizerName": "Asha",
  "isOrganizer": true,
  "createdAt": "2026-12-18T09:30:00.000Z"
}
```
`phase` is `PICKING`, or `ASSIGNED` after Fill the gaps has run.
The invite link only needs the `eventId` (for example `https://<app>/join/k7m2qp9x`).

**Membership**
```json
{ "eventId": "k7m2qp9x", "displayName": "Arjun", "flat": "A-101", "budget": 500, "joinedAt": "2026-12-18T10:00:00.000Z" }
```

**Wish**
```json
{ "wishId": "w8kq2a", "title": "Warm shawl", "price": 450, "note": null }
```

**Staff (organizer view)**
```json
{
  "staffId": "a3f9kq",
  "displayName": "Meena",
  "role": "Housekeeping",
  "status": "OPEN",
  "wishes": [ { "wishId": "w8kq2a", "title": "Warm shawl", "price": 450, "note": null } ],
  "hasAffordableWish": true,
  "labelCode": null,
  "createdAt": "2026-12-18T09:40:00.000Z"
}
```
`status` is `OPEN`, `CLAIMED`, `ASSIGNED` or `RECEIVED`. Nobody, not even the organizer,
can see which resident is buying for which staff member.

**Gift** (what a resident is buying)
```json
{
  "staffId": "a3f9kq",
  "displayName": "Meena",
  "role": "Housekeeping",
  "wish": { "wishId": "w8kq2a", "title": "Warm shawl", "price": 450, "note": null },
  "labelCode": "THANKS-12",
  "status": "CLAIMED",
  "source": "SELF_PICK",
  "expiresAt": "2026-12-20T10:05:00.000Z",
  "canRelease": true,
  "group": null
}
```
- `status`: `CLAIMED` (resident picked), `ASSIGNED` (Fill the gaps matched them) or `RECEIVED`.
- `source`: `SELF_PICK` or `FILL_GAPS`.
- `group` is `null` for a normal gift. For a group gift it looks like this:
  `{ "myShare": 900, "total": 1800, "partners": ["Arjun"] }`, shown as *"You and Arjun are sharing"*.
  Everyone in a group uses the same label code.

---

## Events

### `POST /events`: create an event
Any signed-in user can create one, and that user becomes its organizer.
```json
{ "name": "Sunrise Towers - Winter Thank-You", "giftDeadline": "2026-12-22", "handoverDate": "2026-12-24" }
```
- `name`: required, at most 80 characters after trimming spaces (emoji count as one character).
- `giftDeadline` and `handoverDate`: real calendar dates, not before today in India time (today itself is allowed).
- `handoverDate` must be on or after `giftDeadline` (the same day is allowed).

`201` → `{ "event": Event }`. Save `event.eventId`: event-specific routes use it, and the invite link is built from it.
Errors: `VALIDATION_ERROR` with `details.field` set to `name`, `giftDeadline` or `handoverDate`.

### `GET /events`: my events
`200` →
```json
{ "organizing": [ Event ], "joined": [ { "event": Event, "membership": Membership } ] }
```

No parameters. The signed-in user's organized events appear newest first by
`createdAt`, and memberships newest first by `joinedAt`. Ties use ascending
`eventId`. An organizer who also joined appears in both lists. Empty lists
return as `[]`. A new event or registration may take a moment to appear
while the index updates. Only the caller's membership details are included.

For a known event ID, use `GET /events/{eventId}/me` to load the event,
membership and current gift together.

---

## Staff and wishes (organizer only)

### `POST /events/{eventId}/staff`: add a staff member
```json
{
  "displayName": "Meena",
  "role": "Housekeeping",
  "consent": true,
  "submissionId": "edd7a158-43a7-4ce7-a8a4-96379c1c25ed",
  "wishes": [ { "title": "Warm shawl", "price": 450 }, { "title": "Thermos flask", "price": 800, "note": "Steel" } ]
}
```
- `displayName` is a first name or role only. `role` is required and must be a non-blank string. `wishes` must contain 1–3 wishes, including at least one priced at ₹500 or less.
- After trimming surrounding whitespace, count Unicode code points. Limits are 80 for `displayName`, 50 for `role`, 100 for a wish `title` and 250 for an optional wish `note`.
- Generate a fresh `submissionId` for each registration and reuse it for retries (1–64 ASCII letters, digits, underscores or hyphens). Reusing a saved ID in the same event returns 409 `CONFLICT` with `details.field` set to `submissionId`. Older clients may omit it but have no duplicate protection.
- `consent` must be `true` (a checkbox confirming the staff member agreed).

`201` → `{ "staff": Staff }`
Errors: `NOT_ORGANIZER`, `CONFLICT`, `CONSENT_REQUIRED`, `TOO_MANY_WISHES`, `NEEDS_AFFORDABLE_WISH`, `VALIDATION_ERROR`.

### `POST /events/{eventId}/staff/{staffId}/wishes`: add one wish
```json
{ "title": "Woollen blanket", "price": 1800, "note": "Double bed size" }
```
Only staff with status `OPEN` can receive a new wish. If someone claims the gift during submission, the write fails with `409 CONFLICT`. Refresh the staff record before retrying. The updated list must include at least one wish costing ₹500 or less. An existing wish can satisfy this requirement.

`201` → `{ "staff": Staff }` (with the full updated wish list)
Errors: `NOT_ORGANIZER`, `STAFF_NOT_FOUND`, `CONFLICT`, `TOO_MANY_WISHES`, `NEEDS_AFFORDABLE_WISH`, `VALIDATION_ERROR`.

### `GET /events/{eventId}/staff`: dashboard
`200` →
```json
{
  "staff": [ Staff ],
  "summary": { "total": 5, "open": 1, "claimed": 2, "assigned": 1, "received": 1, "missingAffordableWish": 0 },
  "shortfalls": [ { "staffId": "a3f9kq", "displayName": "Meena", "wishTitle": "Woollen blanket", "needed": 300 } ]
}
```
- Progress bar: `received` of `total` ("1 of 5 gifts ready").
- `shortfalls` comes from the latest completed matching run and is empty before the first run. Show it as *"Meena needs ₹300 more"*.

Errors: `NOT_ORGANIZER`.

---

## Residents

### `POST /events/{eventId}/flat-invites` (organizer only)

Send `{"flat":"A-101"}` during picking. On success (201), privately give the returned `inviteCode` to the verified resident. Anyone holding it can register that flat. Keep it out of group messages, URLs and logs. Issuing again invalidates the previous code. Codes work only during picking and are consumed once.

If occupied, 409 `FLAT_ALREADY_REGISTERED` includes organizer-only `error.details` with `displayName`, `flat` and `registrationId`. Verify the dispute before submitting `{"flat":"A-101","replaceRegistration":"<registrationId>"}`. This permanently removes the reviewed membership and reserves a new code in one transaction. A stale review returns 409 `CONFLICT`. A linked gift blocks removal (409 `GIFT_ACTIVE`). Release or expire a self-pick first. Received gifts remain protected.

### `POST /events/{eventId}/join`: join or update my details
```json
{ "flat": "A-101", "budget": 500, "displayName": "Arjun", "inviteCode": "<private code>" }
```
- New joins and moves require the destination flat’s code (403 `INVALID_INVITE` if missing or invalid). Existing members can retry or edit their name without it.
- Optional `displayName` accepts 1–100 characters after trimming. Omit it to retain the existing name or default to the sign-in name on first join.
- Each event allows one membership per flat. Enter a string of letters or digits with optional spaces, hyphens or slashes (up to 16 characters excluding spaces, including at least one digit from 1 through 9). Numeric flats like `"101"` are valid. `A101`, `a-101`, `A 101` and `A/101` identify the same flat. Alternate spellings preserve the original stored format.
- Registration and edits close when picking ends (including midnight IST after the gift deadline). Unchanged retries still return the existing membership.
- Changing flats transfers the registration atomically. Releasing a gift or letting it expire keeps the flat registered.
- `flat` is stored upper-case without spaces (`" a-101 "` → `"A-101"`).
- The first join fixes the budget for this event. Repeat joins must preserve it. The flat can't change while holding a gift.

`200` → `{ "event": Event, "membership": Membership }`
Errors: `EVENT_NOT_FOUND`, `VALIDATION_ERROR` (flat, budget or displayName), `FLAT_ALREADY_REGISTERED` (409, flat), `JOIN_CLOSED` (409), `CONFLICT` (409, retry).

### `GET /events/{eventId}/me`: my status and my gift
`200` → `{ "event": Event, "membership": Membership | null, "gift": Gift | null }`
`membership: null` means "not joined yet": send the user to the join screen.

Use the signed-in resident’s ID token. No user ID or request body is needed. Load this endpoint when reopening the event and after a claim, release conflict or receipt. Responses are private and must not be cached.

- With no reservation or assignment, `gift` is null. Reading this endpoint never assigns a gift.
- A self-pick has `source: SELF_PICK`. A matching assignment has `source: FILL_GAPS`. Both keep the original label after receipt. Only a current self-pick during picking can have `canRelease: true`.
- For a group assignment, `group` contains `myShare`, the total wish price in `total`, and partner display names in `partners`. Each contributor gets the same label. Individual gifts have `group: null`.
- Assigned and received gifts have `expiresAt: null`. An expired self-pick returns `gift: null`. While picking is open, this read also clears its matching claim and locks atomically.
- A missing event returns `404 EVENT_NOT_FOUND`. If the assignment changes repeatedly or linked records disagree, `409 CONFLICT` means refresh before taking action.

### `GET /events/{eventId}/wishes`: the pick list
Show every open wish with a price at or below the resident’s registered maximum. Other residents’ budgets never hide a wish. Sort each staff member’s wishes from highest to lowest price. Omit staff without an affordable option. Picking closes at midnight after the gift deadline in India or when the event leaves PICKING. Return `closed: true` and an empty list after closing.

During picking, list refreshes release expired 48-hour claims with up to four concurrent transactions per request. Each transaction frees the staff member, resident and flat together. If time runs short, remaining claims stay hidden until a later refresh confirms release. Received gifts stay closed. A final consistent event read checks the phase and deadline again before returning the list.

Display the available staff count using `staff.length`. Each person counts once regardless of how many wishes qualify.

Staff with the fewest matching flats come first. A higher minimum price can only reduce or preserve the number of matching flats and wins ties, so sorting by minimum price descending gives the same order without reading all memberships and flat locks. Break remaining ties by earliest registration and staff ID.

`200` →
```json
{
  "phase": "PICKING",
  "budget": 500,
  "closed": false,
  "staff": [
    { "staffId": "a3f9kq", "displayName": "Meena", "role": "Housekeeping",
      "wishes": [ { "wishId": "w8kq2a", "title": "Warm shawl", "price": 450, "note": null } ] }
  ]
}
```
Errors: `NOT_A_MEMBER` (join first), `EVENT_NOT_FOUND`.

---

## Claiming

### `POST /events/{eventId}/claims`: "I'll get this one"
```json
{ "staffId": "a3f9kq", "wishId": "w8kq2a", "expectedPrice": 450 }
```
`201` → `{ "gift": Gift }`

Send `expectedPrice` as the numeric price shown when the resident confirmed (₹1–₹5,000 in whole rupees). Keep that value on retries. The API compares it with the stored wish price on every attempt. An increase or decrease returns `409 CONFLICT` with `details.field` set to `expectedPrice`. Reload the wish and obtain fresh confirmation before submitting again. Never automatically substitute the latest price.

Retrying the same active self-pick by the same resident returns the existing gift with its original label and expiry. It does not create another claim. If the selected wish’s price, title or note changes during a transaction retry, the API returns `409 CONFLICT`. Reload the list and ask the resident to confirm again.

| Error | HTTP | Show the user |
|---|---|---|
| `VALIDATION_ERROR` | 400 | Check the required staff ID, wish ID and confirmed price. |
| `ALREADY_TAKEN` | 409 | "Someone just picked Meena. Choose another." Then reload the list |
| `FLAT_ALREADY_CLAIMED` | 409 | "Your flat is already buying a gift." |
| `ALREADY_HAVE_GIFT` | 409 | "You're already buying for someone." |
| `CONFLICT` | 409 | Availability changed. Refresh the list. |
| `PICKING_CLOSED` | 409 | Gift selection has closed. |
| `OVER_BUDGET` | 400 | "This wish is above your budget." |
| `NOT_A_MEMBER` | 403 | Send to the join screen |
| `STAFF_NOT_FOUND` / `WISH_NOT_FOUND` | 404 | Reload the list |

### `DELETE /events/{eventId}/claims/mine`: release my gift
```json
{ "labelCode": "THANKS-12" }
```

Send the exact `Gift.labelCode` shown when the resident confirmed release. Keep that label on retries. A different active label returns `409 CONFLICT` even if the resident picked the same wish again.

The signed-in resident can release their own self-picked gift during `PICKING` through the end of the gift deadline in IST. This includes expired claims that have not yet been cleared.

The staff member becomes available to eligible residents again. The resident and flat can claim again immediately, with no limit on releases. The previous label is retired and the claimant stays private.
`200` → `{ "released": true }`

| HTTP | Code | Meaning |
|---|---|---|
| 400 | `INVALID_JSON` | The request body is malformed. |
| 400 | `VALIDATION_ERROR` | Supply `labelCode` in the form `THANKS-12`. |
| 403 | `NOT_A_MEMBER` | Join this event first. |
| 404 | `EVENT_NOT_FOUND` | The event does not exist. |
| 409 | `NO_GIFT` | There is no current gift, including after a successful release. |
| 409 | `CANNOT_RELEASE` | Picking closed or the gift is ineligible, including received, assigned or group gifts. |
| 409 | `CONFLICT` | Refresh and confirm the current gift before trying again. |

After a lost response, refresh the gift. On `NO_GIFT`, clear the old gift view. On `CONFLICT`, never substitute a new label without fresh confirmation.

---

## Organizer actions

### `POST /events/{eventId}/fill-gaps`: match everyone left
No body. Matches the remaining open staff with residents who haven't picked yet, hardest
staff first, best budget fit. Expensive wishes become group gifts. Sets the event `phase` to `ASSIGNED`.
Safe to run again, for example after more claims expire.

Send an optional `Idempotency-Key` header (1–128 ASCII letters, digits, dots,
underscores or hyphens). Generate a new key for each intentional run. Reuse it
after a timeout or lost response to retrieve that event's original result,
even after later runs. A request without a key can run matching again. If it
finds no new assignments and identical shortfalls after an unkeyed run, it
returns the prior counts. Interrupted runs resume automatically after the
15-second lease expires and the scheduled worker next checks (once a minute).
Concurrent runs can return 409 `CONFLICT`. Retry with the same key.

`200` →
```json
{
  "assigned": 3,
  "groupGifts": 1,
  "shortfalls": [ { "staffId": "a3f9kq", "displayName": "Meena", "wishTitle": "Woollen blanket", "needed": 300 } ]
}
```
Errors: `NOT_ORGANIZER`, `EVENT_NOT_FOUND`, `VALIDATION_ERROR`, `CONFLICT`.

### `POST /events/{eventId}/received`: mark a gift received at reception
```json
{ "labelCode": "THANKS-12" }
```
Case and spaces are ignored (`" thanks-12 "` works).
`200` → `{ "staff": Staff }`

Only the event organizer can record a delivery. Enter the label printed on the gift. A `CLAIMED` or `ASSIGNED` gift can be received during either `PICKING` or `ASSIGNED`, including after the deadline or 48-hour expiry if the original label is still attached. Once release or expiry cleanup removes the label, it can no longer be used.

A group uses one label for the complete gift. One receipt counts once toward dashboard progress. Receipt is final, keeps resident and flat locks in place, and prevents release and expiry. Refresh the dashboard after success. The organizer response omits resident identities and contributor details.

| HTTP | Code | Meaning |
|---|---|---|
| 400 | `INVALID_JSON` / `VALIDATION_ERROR` | Send a JSON body with a valid `labelCode`. |
| 403 | `NOT_ORGANIZER` | Only the organizer can record delivery. |
| 404 | `EVENT_NOT_FOUND` / `LABEL_NOT_FOUND` | The event or current label was not found. Check the event and label. |
| 409 | `ALREADY_RECEIVED` | Delivery was already recorded. The original receipt timestamp is unchanged. |
| 409 | `CONFLICT` | Refresh the dashboard and verify the gift before trying again. |

---

## Endpoint summary

| Method | Path | Who |
|---|---|---|
| POST | `/events` | anyone signed in |
| GET | `/events` | anyone signed in |
| POST | `/events/{eventId}/staff` | organizer |
| POST | `/events/{eventId}/staff/{staffId}/wishes` | organizer |
| GET | `/events/{eventId}/staff` | organizer |
| POST | `/events/{eventId}/flat-invites` | organizer |
| POST | `/events/{eventId}/join` | anyone signed in |
| GET | `/events/{eventId}/me` | anyone signed in |
| GET | `/events/{eventId}/wishes` | member |
| POST | `/events/{eventId}/claims` | member |
| DELETE | `/events/{eventId}/claims/mine` | member |
| POST | `/events/{eventId}/fill-gaps` | organizer |
| POST | `/events/{eventId}/received` | organizer |
