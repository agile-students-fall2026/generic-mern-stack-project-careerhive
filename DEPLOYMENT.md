# CareerHive Deployment Setup

## Overview

CareerHive uses a DigitalOcean Droplet for production hosting and MongoDB Atlas for persistent database storage. The deployment environment is separate from the shared development and individual testing environments.

## Server Infrastructure (#220)

The Droplet was created using the instructor's referral link and the lowest-cost Basic plan.

| Component | Configuration |
|---|---|
| Region | NYC3 |
| Operating system | Ubuntu 24.04 LTS |
| CPU | 1 vCPU |
| RAM | 512 MB |
| Storage | 10 GB SSD |
| Swap | 1 GB |
| Node.js | v24.24.0 |
| npm | 11.21.3 |
| PM2 | 7.1.4 |
| Git | 2.43.0 |
| Monthly server cost | $4 |

The additional swap space supports dependency installation and application builds without requiring a more expensive Droplet.

## Server Access

SSH key authentication is configured for the deployment user. Team members provide their individual SSH public keys rather than sharing private keys or account passwords.

Connect using:

```bash
ssh -i ~/.ssh/id_ed25519 careerhive@DROPLET_IP
```

The repository is available at:

```text
/home/careerhive/careerhive
```

The initial repository checkout was verified at master commit `821a846`.

Application processes should run under the non-root deployment user.

## MongoDB Atlas Configuration (#221)

The existing MongoDB Atlas cluster is reused for deployment. No additional paid database service is required.

The Droplet's public IPv4 address has been added to the Atlas IP access list using a `/32` entry.

The production database is named `careerhive_prod`. A dedicated database user is used for production rather than individual development or testing credentials.

## Environment Variables

Production configuration is stored in `back-end/.env`.

```dotenv
NODE_ENV=production
PORT=3000
MONGODB_URI=YOUR_PRODUCTION_MONGODB_URI
MONGODB_DB_NAME=careerhive_prod
JWT_SECRET=YOUR_GENERATED_SECRET
GEMINI_API_KEY=YOUR_GEMINI_API_KEY
GEMINI_MODEL=gemini-flash-lite-latest
MATCH_DEMO_MODE=0
APP_URL=http://DROPLET_IP:3000
BREVO_API_KEY=YOUR_BREVO_API_KEY
RESET_EMAIL_FROM=YOUR_VERIFIED_BREVO_SENDER
```

The last three values turn on password reset emails. Without all three, **Forgot password?** says recovery is unavailable and the rest of the app works. Emails go through Brevo's HTTPS API because the Droplet blocks outgoing SMTP ports. Links expire after 15 minutes and stop working when Express restarts.

Actual credentials are configured directly on the server and must not be committed to GitHub. The JWT signing secret is generated independently for production.

## Database Initialization

Install the backend production dependencies:

```bash
cd ~/careerhive/back-end
npm install --omit=dev --no-package-lock
```

After confirming that the production database is selected, seed the required sample data:

```bash
NODE_ENV=production npm run db:seed
NODE_ENV=production npm run db:seed-discussions
```

## Verification

The following checks were completed on December 14, 2026:

- Successful SSH connection to the Droplet.
- Successful installation of Node.js 24 and PM2.
- Successful repository clone.
- Atlas IP access list entry confirmed active.
- Successful MongoDB connection through the application's database module.
- Production database read and write access verified.
- Nine sample jobs seeded successfully.
- Four sample discussion posts seeded successfully.
- Database connection closed successfully after verification.
- The production environment file is excluded from Git.

## Deployment Handoff

The server infrastructure and database connection are ready for the remaining deployment tasks.

Public application availability, HTTPS configuration, production process startup, and browser-based acceptance testing are separate deployment steps.

The Droplet should remain available until grading is complete. Monitor the remaining promotional credit and remove paid resources afterward to avoid unnecessary charges.

## Continuous deployment (#225)

The CI workflow deploys the tested commit after both suites pass on a push to `master`. Set repository variables `DROPLET_HOST`, `DROPLET_USER`, `DROPLET_APP_DIR`, and `DROPLET_PM2_NAME` to the Droplet host, SSH account, live checkout path, and existing PM2 process name. `DROPLET_HOST` enables deployment.

Create a `production` GitHub Actions environment restricted to `master`. Set its `DROPLET_SSH_KEY` secret to a dedicated deployment private key and its `DROPLET_KNOWN_HOSTS` secret to the verified Droplet SSH host entry. Add the corresponding public key to the deployment account's `~/.ssh/authorized_keys`. Keep `back-end/.env` on the Droplet.

The server builds before restarting PM2. It restores the previous checkout and build if the new process fails its health or catalog check. Use the existing database seed commands when a release changes the seed data.

## Daily Greenhouse refresh

The **Refresh Greenhouse catalog** workflow runs daily at 10:17 UTC on `master` and can also be run manually from Actions. It uses the existing production deployment variables and SSH secrets. The runner fetches the reviewed postings from the configured boards. The Droplet applies the resulting records using its existing MongoDB connection settings, without rebuilding or restarting the app.

A failed fetch stops the run before the database is written. Missing or empty postings retain their last successful records. If deployment changed the Droplet's commit during the refresh, run it again once deployment finishes.
