# CareerHive — Sprint 3 Database Setup

## MongoDB Atlas

CareerHive uses a shared MongoDB Atlas Free cluster and Mongoose for backend database access.

The shared development database is `careerhive_dev`. Each developer must use a separate test database and database credentials.

| Developer | Test database |
|---|---|
| Tony | `careerhive_test_tony` |
| David | `careerhive_test_david` |
| Myra | `careerhive_test_myra` |
| Abubakar | `careerhive_test_abubakar` |

Development users receive read/write access to the shared development database. Test users receive read/write access only to their assigned test database.

## Local Setup

1. Accept the MongoDB Atlas project invitation.
2. Confirm that your development IP address is on the Atlas IP access list.
3. Obtain your individual development and test database credentials privately.
4. Run `npm install` inside `back-end`.
5. Copy `.env.example` to `.env`.
6. Fill in the following environment variables:

- `MONGODB_URI`
- `MONGODB_DB_NAME`
- `MONGODB_TEST_URI`
- `MONGODB_TEST_DB_NAME`

Never commit `.env`, actual database connection strings, passwords, or tokens.

## Starting the Backend

Run `npm run db:seed` once to populate the sample job catalog, then run `npm start` or `npm run dev`. To try the same setup on your isolated database, run both commands with `NODE_ENV=test`.

Express waits for a successful MongoDB connection before accepting HTTP requests. Failed database connections prevent server startup. Database connections are closed during graceful shutdown.

Feature owners should reuse the shared connection functions exported from `db.js` rather than creating independent connections.

## Database Verification

- `npm run db:check`: verifies connection, test database read/write, permission isolation, cleanup, and disconnection.
- `npm run db:seed-check`: verifies repeatable seed behavior and preservation of existing records.
- `npm test`: runs the existing backend regression tests.

Atlas verification commands require locally configured database credentials.

## Job analysis (#180)

Set `GEMINI_API_KEY` privately in `.env`. `GEMINI_MODEL` selects the model. Use a synthetic saved profile for free-tier rehearsal. Open **See full analysis** on a seeded listing to generate its first analysis. Revisiting it, Home, and Browse read saved analyses without a Gemini call. The score is the percentage of the job's configured skills present in the saved profile. Gemini explains that coverage using stored requirements.

For a local rehearsal without a key, `MATCH_DEMO_MODE=1 npm start` enables labeled demo scores for the unchanged starter profile. Other profiles use their personal analyses. Leave the flag off for live verification.

## Proposed Collection Ownership and Identifiers

| Collection | Responsible feature | Stable identifiers |
|---|---|---|
| accounts |#172 — Tony | Account ID; unique normalized email |
| profiles | Profile persistence | Profile ID; account ID |
| jobs | #174 — Listings and embedded demo match inputs | Existing job ID |
| applications |#175/#176 — David | Application ID; account ID and job ID |
| discussions |#177 — Tony | Post ID; job ID; author account ID |
| resumes | #10 — Resume upload | Resume ID; owner account ID |
| savedMatchResults | Match result persistence | Result ID; account ID; job ID; profile revision |

Application history should remain associated with its application. Private account, application, resume, and saved match records must be scoped to their authenticated owners.

These collection names and identifiers are proposed integration conventions. Feature owners should coordinate their final Mongoose schemas and indexes while preserving the existing frontend API response shapes.

## Seed Convention

`db:seed` reads `data/jobs.json` and `data/matches.json` and upserts the sample listing fields and demo match inputs by their unique job IDs. Rerun it after editing the seed data to refresh those fields. Other jobs and saved applications are preserved.

The shared `seedMissingRecords()` helper is available for other datasets that only insert missing records.

### Reviewed Greenhouse jobs

Run the preview from `back-end/` and review the listed jobs before applying it to the intended database.

```sh
npm run jobs:import-greenhouse
npm run jobs:import-greenhouse -- --apply
```

Edit `data/greenhouse-pilot.json` to change the reviewed posts and skills, grouped by employer board. Optional `jobType`, `location`, and `workArrangement` values replace the defaults. `payUnit` replaces the employer’s pay heading when that heading does not say whether pay is hourly or annual. Add a new employer to `boards` in `greenhouse-import.js`. The importer stores the full public description as plain text, shows dates and pay when available, and quotes explicit work-authorization wording. Repeating an import refreshes the same IDs. Missing posts and posts without a description are reported, and their catalog and Tracker records remain available. Reviewed pay appears only while the employer page still contains its `wording`. When the preview reports unconfirmed pay, check the employer page and update `label` and `wording` together.

Add `--sample` to review ten reproducibly sampled English-language postings from Stripe, Cloudflare, Figma, and Anthropic alongside the pilot. Applying the sample requires the isolated test database. The regular apply command imports only the reviewed jobs.

Tests must use isolated test credentials and databases. Never clear shared development collections or run destructive database resets against shared data.

## Current Access Status

- Tony: Atlas connection and isolated test database access verified.
- David: Pending individual access configuration and verification.
- Myra: Pending individual access configuration and verification.
- Abubakar: Pending individual access configuration and verification.

## Scope

Issue #170 establishes the shared database infrastructure and conventions. Migration of individual feature records, JWT authorization, and feature-specific Mongoose models belong to their respective Sprint 3 tasks.


## Account Persistence and JWT Authentication (#172)

Accounts are persisted in MongoDB with unique normalized email addresses, stable account identities, and salted password hashes.

Authentication uses signed JWTs stored in HttpOnly cookies. Tokens expire after eight hours. Logout revokes the current session, and password changes revoke existing sessions for the affected account.

### JWT Configuration

Generate a strong local secret using `openssl rand -hex 32` and assign it to `JWT_SECRET` in `back-end/.env`.

Never commit or share the signing secret. Keep the same secret across server restarts to preserve valid sessions.

### Verification

Run the following commands from the backend directory:

- `npm test`
- `npm run coverage`
- `npm run db:auth-check`

The authentication integration check uses an isolated test database, verifies account persistence across Express restarts, and removes only the temporary accounts created during the test.

Frontend account switching clears previous application state and rejects stale account-specific responses.

Full profile persistence and server-side Tracker ownership remain the responsibilities of their respective feature issues. Existing demo fixture accounts are available in the automated test environment but are not automatically inserted into the shared development database.



## Discussion Persistence (#177)

Job discussions are persisted in MongoDB using the Discussion model. Posts retain stable identifiers, job associations, authenticated author identities, topics, body content, anonymity settings, and server-generated timestamps.

Public discussion responses never expose internal author account IDs or request identifiers. Anonymous posts are displayed as Anonymous.

### Setup

Run `npm run db:seed` to populate the job catalog, followed by `npm run db:seed-discussions` to insert missing sample discussions.

Use `NODE_ENV=test` for both commands when working with an isolated test database.

Discussion seeding reuses the existing JSON fixtures and does not overwrite existing posts.

### API

- GET `/api/discussions`
- GET `/api/discussions/:jobId`
- Optional `topic` query parameter for both GET endpoints.
- POST `/api/discussions/:jobId`
- PATCH `/api/discussions/:jobId/:postId` (author only)
- DELETE `/api/discussions/:jobId/:postId` (author only)

Posting requires valid JWT authentication. Author identity is determined by the server rather than client input.

The frontend retains failed drafts and reuses request identifiers when retrying an unchanged submission. MongoDB prevents duplicate posts from repeated requests by the same account.

### Verification

- `NODE_ENV=test npm test`
- `NODE_ENV=test npm run coverage`
- `NODE_ENV=test npm run db:discussion-check`

The integration check verifies authenticated posting, anonymous privacy, concurrent retry protection, topic filtering, and persistence across Express restarts. Temporary integration-test records are removed after verification.

After deploying the experience-level filter, run `npm run db:seed` once against the intended database. It updates the sample listings and fills the new level for existing Greenhouse internship and entry-level records while retaining their IDs. The Senior option is represented by a fictional sample.
