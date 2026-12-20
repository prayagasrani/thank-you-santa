# Architecture

Thank-You Santa is a serverless web app on AWS in the Mumbai region (`ap-south-1`).
The React frontend is hosted on AWS Amplify. Every request goes through API Gateway, which
checks the Cognito sign-in token before an AWS Lambda function reads or writes a single
DynamoDB table.

## Overview

```mermaid
flowchart LR
    subgraph Users["Users (phone or laptop)"]
        R["Resident"]
        O["Organizer / reception"]
    end

    subgraph Hosting["AWS Amplify Hosting"]
        WEB["React app (Vite)<br/>thank-you-santa.amplify.app"]
    end

    COG["Amazon Cognito<br/>user pool<br/>email + password sign-in"]

    subgraph API["Amazon API Gateway (HTTP API)"]
        AUTH["JWT authorizer<br/>checks the Cognito ID token"]
    end

    subgraph Lambda["AWS Lambda (Node.js 22)"]
        direction TB
        ORGF["Organizer<br/>create event · add staff · add wish<br/>flat invites · dashboard<br/>fill the gaps · mark received"]
        RESF["Resident<br/>join · list wishes · claim<br/>release · my gift"]
        BOTH["Everyone<br/>my events"]
        REC["Matching recovery<br/>(scheduled)"]
    end

    SCHED["Amazon EventBridge<br/>every minute"]

    subgraph DB["Amazon DynamoDB"]
        TBL[("Single table<br/>PK / SK + index GSI1<br/>on-demand capacity")]
    end

    R --> WEB
    O --> WEB
    WEB -- "sign in" --> COG
    COG -- "ID token" --> WEB
    WEB -- "HTTPS + Bearer token" --> AUTH
    AUTH --> ORGF
    AUTH --> RESF
    AUTH --> BOTH
    ORGF --> TBL
    RESF --> TBL
    BOTH --> TBL
    SCHED --> REC
    REC --> TBL
```

## How a gift is claimed

Two residents can tap the same staff member at the same moment. The claim is a single DynamoDB
transaction with conditions, so exactly one succeeds and the other is told to pick someone else.

```mermaid
sequenceDiagram
    actor A as Resident A
    actor B as Resident B
    participant W as React app
    participant G as API Gateway + Cognito check
    participant L as Claim function
    participant D as DynamoDB

    A->>W: "I'll get this one" (Meena)
    B->>W: "I'll get this one" (Meena)
    W->>G: POST /events/{id}/claims (A's token)
    W->>G: POST /events/{id}/claims (B's token)
    G->>L: A's request
    G->>L: B's request
    L->>D: Transaction: staff still OPEN, A has no gift, A's flat has no gift
    D-->>L: OK
    L-->>W: 201 gift with label THANKS-1
    L->>D: Same transaction for B
    D-->>L: Condition failed (Meena is taken)
    L-->>W: 409 ALREADY_TAKEN
    W-->>B: "Someone just picked Meena. Choose another."
```

## Deployment

```mermaid
flowchart LR
    DEV["Pull request<br/>reviewed and merged"] --> GH["GitHub<br/>main branch"]
    GH -- "automatic build<br/>(amplify.jsonc)" --> AMP["Amplify Hosting<br/>frontend"]
    GH -- "sam build + sam deploy<br/>(backend/template.yaml)" --> CFN["AWS CloudFormation<br/>stack thank-you-santa-dev"]
    CFN --> RES["Cognito · API Gateway · Lambda<br/>EventBridge · DynamoDB"]
```

- **Frontend:** every merge to `main` rebuilds and publishes the site. The API URL, Cognito IDs
  and feature switches are Amplify environment variables, not files in the repo.
- **Backend:** the whole backend is one AWS SAM template. One person deploys it, so the API URL
  and user pool stay the same for everyone.

## Components

| Component | Service | Role |
|---|---|---|
| Website | AWS Amplify Hosting | Serves the React app over HTTPS. Unknown paths fall back to `index.html` so invite links like `/join/<eventId>` work. |
| Sign-in | Amazon Cognito | Email and password accounts with email verification. The browser gets an ID token. |
| API | Amazon API Gateway (HTTP API) | 13 routes. A JWT authorizer rejects requests without a valid Cognito token. CORS allows only the hosted site and local dev servers. |
| Business logic | AWS Lambda, 13 functions | One function per action, plus a scheduled matching recovery job. Shared code (validation, sign-in checks, wish list rules) lives in two Lambda layers. |
| Scheduler | Amazon EventBridge | Runs matching recovery every minute, so an interrupted Fill the gaps run resumes on its own. |
| Data | Amazon DynamoDB | One table with an extra index (`GSI1`) for "my events" and pending matching runs. On-demand billing. |

## API routes

| Route | Function | Who |
|---|---|---|
| `GET /events` | List events | Anyone signed in (their own events) |
| `POST /events` | Create event | Anyone signed in (becomes organizer) |
| `POST /events/{eventId}/staff` | Add staff | Organizer |
| `POST /events/{eventId}/staff/{staffId}/wishes` | Add wish | Organizer |
| `GET /events/{eventId}/staff` | Dashboard | Organizer |
| `POST /events/{eventId}/flat-invites` | Join event (invites) | Organizer |
| `POST /events/{eventId}/fill-gaps` | Fill the gaps | Organizer |
| `POST /events/{eventId}/received` | Mark received | Organizer |
| `POST /events/{eventId}/join` | Join event | Resident with a flat invite code |
| `GET /events/{eventId}/wishes` | List wishes | Resident |
| `POST /events/{eventId}/claims` | Claim wish | Resident |
| `DELETE /events/{eventId}/claims/mine` | Release claim | Resident |
| `GET /events/{eventId}/me` | My gift | Resident |

Full request and response details are in [API.md](API.md).

## Data

All records live in one DynamoDB table. An event's records share the partition key
`EVENT#<eventId>`, so one query loads a whole event.

| Record | Sort key | Holds |
|---|---|---|
| Event | `META` | Name, dates, phase (`PICKING` or `ASSIGNED`), organizer |
| Staff member | `STAFF#<staffId>` | Name, role, 1–3 wishes, status, gift label, group contributors |
| Resident | `MEMBER#<userId>` | Display name, flat, budget, current gift |
| Flat lock / membership / invite | `FLAT#…`, `FLAT_MEMBER#…`, `FLAT_INVITE#…` | One gift per flat, one resident per flat, single-use invite codes |

The `GSI1` index answers "events I organize" (`ORG#<userId>`), "events I joined"
(`USER#<userId>`) and "matching runs to resume" (`MATCHING`). Full details are in
[DATA_MODEL.md](DATA_MODEL.md).

## Design choices

- **No double gifts.** Claims, releases, assignments and receipts are DynamoDB transactions with
  conditions, so two people can never buy for the same staff member and a flat gets at most one gift.
- **Privacy.** The organizer dashboard shows each staff member's status and label, never who is
  buying. Residents see only their own gift and, for a group gift, their partners' display names.
- **Safe retries.** Fill the gaps accepts an `Idempotency-Key`, so a retry after a lost response
  returns the original result instead of matching twice.
- **Expiry without a timer.** A self-picked gift is held for 48 hours. Expired holds are released
  the next time someone loads the wish list or their gift, so no background job is needed.
- **Fair matching.** Fill the gaps covers the hardest-to-cover staff first, keeps each resident within
  their budget, splits an expensive wish between two residents as a group gift, and records any
  shortfall for the organizer.
- **Low cost.** Every service is serverless and billed per request, so the app costs almost nothing
  while idle.
