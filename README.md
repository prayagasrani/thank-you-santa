# Thank-You Santa 🎅

> Residents of a building give the staff who work through winter a gift those staff actually asked for.
> The app makes sure everyone gets exactly one gift, even the people with expensive wishes.

## Try the local demo

1. Choose **Maya** on the sign-in screen. Pick a wish and select **I’ll get this one**. **My gift** shows the code to write on the package. You can release an individual gift before reception receives it.
2. Sign out and choose **I’m the organizer** in the same browser. Enter the gift code under **Record a drop-off** and select **Mark received**. The progress bar counts gifts at reception.
3. Choose **Fill the gaps** to assign open wishes. Review the assignment count, group gifts and any funding gaps. Sign back in as a resident to see their gift.

The demo shares event data across tabs in the same browser. Refresh the dashboard to see changes from another tab. The [live app](https://thank-you-santa.amplify.app) runs entirely on AWS, including sign-in, event creation, staff and wish management, joining events, gift claims, Fill the gaps and reception check-in. When AWS isn't configured, the local demo uses sample data in your browser.

## Demo screenshots

![Thank-You Santa homepage with the Christmas village, resident sign-in form and demo profiles](docs/screenshots/homepage.png)

### Resident experience on mobile

| Sign in | Choose a wish | Drop-off label |
| --- | --- | --- |
| ![Sample resident profiles](docs/screenshots/sign-in.png) | ![Maya’s affordable wishes](docs/screenshots/resident.png) | ![Gift label and release controls](docs/screenshots/my-gift.png) |

### Organizer setup

| Organizer sign-in | Event settings |
| --- | --- |
| ![Organizer sign-in](docs/screenshots/welcome.png) | ![Event name, dates and budget](docs/screenshots/event.png) |

![Add a staff member and record up to three wishes](docs/screenshots/staff.png)

### Organizer dashboard

![Organizer dashboard showing reception progress and matching results](docs/screenshots/organizer.png)

## Planned workflow

1. **Setup.** The organizer creates an event (gift deadline and handover date). They talk to each staff member, get their consent and record 1–3 wishes. At least one wish must cost ₹500 or less.
2. **Residents join.** The invite link goes to the building's WhatsApp group. The organizer verifies each flat and privately shares its single-use code. One resident per flat can join each event. Residents sign in, enter their flat number and choose a fixed maximum budget (₹300 or multiples of ₹500 up to ₹5,000).
3. **Self-pick.** Each resident sees only wishes within their budget, with the hardest-to-cover staff first, and taps *"I'll get this one"*. That staff member disappears from everyone's list. If two people tap at once, only one succeeds. Each flat can claim only once.
4. **Dropouts.** A claim with no gift dropped off within 48 hours goes back on the list, and so does one the resident releases. Nobody learns who had claimed it.
5. **Fill the gaps.** The organizer matches the remaining staff with residents who haven't picked, hardest first. Expensive wishes become group gifts. If the budget still falls short, the dashboard shows it (e.g. *"Meena needs ₹300 more"*).
6. **Handover.** Gifts are dropped at reception with a label code (e.g. `THANKS-12`). The organizer marks each one received and the progress bar fills up.

## Architecture

```
React app (AWS Amplify Hosting)
   │  sign-in ───────────────► Amazon Cognito (user pool)
   │  HTTPS + ID token
   ▼
Amazon API Gateway (HTTP API, Cognito JWT authorizer)
   ▼
AWS Lambda (Node.js, one function per action)
   ▼
Amazon DynamoDB (single table)
```

## Repository layout

| Folder | Contents |
|---|---|
| `frontend/` | React app: resident and organizer screens |
| `backend/` | AWS SAM template (`template.yaml`) and Lambda functions |
| `docs/` | API reference and data model |

Key documents:
- [docs/API.md](docs/API.md): every endpoint, its request and its response. Frontend and backend both follow this file.
- [docs/DATA_MODEL.md](docs/DATA_MODEL.md): DynamoDB table design.

## Prerequisites

- Node.js 20 or newer
- An AWS account with the [AWS CLI](https://aws.amazon.com/cli/) configured (`aws configure`)
- [AWS SAM CLI](https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/install-sam-cli.html) for deploying the backend

## Deploying the backend

```bash
cd backend
sam build
sam deploy --guided
```

## Running the frontend

```bash
cd frontend
npm install
npm run dev
```

Open http://localhost:5173. Without Cognito configuration, the app offers **demo sign-in**. Choose **I’m a resident** to enter a name, flat number, and gift budget, or **I’m the organizer** to edit the sample event and add staff wishes.

To use real sign-in, copy `frontend/.env.example` to `frontend/.env`, set `VITE_USER_POOL_ID` and `VITE_USER_POOL_CLIENT_ID` from the AWS stack outputs, and restart Vite. The example also lists `VITE_AWS_REGION` and `VITE_API_URL` for API integration. Never put passwords in these variables. New users create an account, verify their email with a code, and then sign in.

With Cognito and `VITE_API_URL` configured, choose **I’m the organizer → Create event** to save an event to AWS. Choose **Add staff to this event** after creating it, or enter an existing AWS event ID on **Add staff and wishes on AWS**. Staff registration saves the initial wishes to that event and displays the saved staff ID. Resident joining, browsing wishes, and claiming are not connected to AWS yet. Without those settings, the organizer can still edit the sample event in the browser. A failed live submission is not saved to the demo.

## Working on the code

- `main` always holds working code. Work on a feature branch and open a pull request into `main`. A teammate reviews it before merging.
- Push working code at least every 2–3 hours.
- Never commit AWS keys or `.env` files (already in `.gitignore`).
- Changes to [docs/API.md](docs/API.md) need agreement from both frontend and backend before merging.
