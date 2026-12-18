<p align="center">
  <img src="brand/app-icon-1024.png" alt="Health Platform" width="120" />
</p>

<h1 align="center">Health Platform</h1>

<p align="center">
  Backend for a national health platform: authentication and roles, patient records opened only with patient consent, prescriptions, and long-term medication shares.
  <br />
  Built with <b>TypeScript</b>, <b>NestJS</b> and <b>PostgreSQL</b>.
</p>

> ⚠️ **Do not enter real patient data yet.** See [Before production use](#before-production-use).

## Table of contents

- [Screenshots](#screenshots)
- [Features](#features)
- [Tech stack](#tech-stack)
- [Getting started](#getting-started)
- [Trying the login flow](#trying-the-login-flow)
- [Patient record and consent](#patient-record-and-consent)
- [Prescriptions and shares](#prescriptions-and-shares)
- [Roles and permissions](#roles-and-permissions)
- [Branding and splash screen](#branding-and-splash-screen)
- [Tests](#tests)
- [Before production use](#before-production-use)

## Screenshots

### Mobile app

_Coming soon._

### Dashboard

_Coming soon._

## Features

- **Passwordless login**: one-time code sent by SMS, plus TOTP two-factor authentication for professionals and admins.
- **Role-based access**: patients, doctors, secretaries, pharmacists, laboratories, facility owners and admins. Anything not explicitly allowed is denied.
- **Consent-based record access**: a doctor can open a patient's record only with a code sent to the patient's phone, for 24 hours.
- **Emergency access**: one hour, with a written reason, an SMS to the patient and admin review.
- **Prescriptions and long-term medication**: shares are released on schedule, so missed months never pile up.
- **Single valid copy**: reprinting a prescription cancels the old number and QR code.
- **Unregistered pharmacies**: scanning the paper QR code opens a public page where the dispensing is confirmed with a code sent to the patient.
- **Audit log**: every sensitive action is recorded and protected from the application.

## Tech stack

| Layer | Technology |
|---|---|
| Language | TypeScript |
| Framework | NestJS 11 (Express) |
| Database | PostgreSQL 16 |
| API docs | Swagger / OpenAPI (`/docs`) |
| Security | Helmet, rate limiting (`@nestjs/throttler`), encrypted TOTP secrets |
| Runtime | Node.js 22, Docker Compose |

## Getting started

You need **Node.js 22** and **Docker Desktop**. From this folder:

```bash
node setup.mjs                      # creates .env with random secrets (once)
docker compose up --build -d
docker compose exec server node dist/src/cli/create-admin.js 20000001 "Admin"
```

Then open **http://localhost:3000/docs** to try every endpoint from the browser.

In development, login codes are not sent by real SMS. They are printed in the logs:

```bash
docker compose logs -f server
```

## Trying the login flow

1. `POST /auth/otp/request` with a phone number, then copy the code from the logs.
2. `POST /auth/otp/verify` with the code. Copy the `token` and paste it in the **Authorize** button.
3. Professionals and admins: `POST /auth/totp/enroll`, then add the `secret` to Google Authenticator or a similar app.
4. `POST /auth/totp/verify` with the app code. The verification stays valid for 12 hours.
5. `GET /me` shows your membership ID. Send it as `x-membership-id` with professional requests.

## Patient record and consent

1. Doctor: `POST /access/requests` with the patient's health number. A 4-digit code is sent to the patient's phone.
2. Doctor: `POST /access/requests/:id/unlock` with the code. The record is opened for 24 hours, for this doctor only.
3. `GET /records/:patientId` shows the record and who wrote each visit. Corrections keep the original.
4. Patient: `GET /patients/:id/access` shows who opened their record, and lets them close access at any time.
5. Emergency access lasts one hour, requires a written reason, notifies the patient by SMS and is reviewed by an admin.

## Prescriptions and shares

- `shares: 1` is a regular prescription; more than one means long-term medication. All calculations are in `server/src/shares.ts`.
- A share opens `earlyDays` (7 days) before its due date. Due dates are counted from the start date, not from the pickup date.
- A share closes when the next one opens, so missed months never accumulate.
- Only one valid copy: reprinting (`/prescriptions/:id/reissue`) cancels the old number and QR code; the balance does not change.
- An unregistered pharmacy scans the QR code on the paper, which opens the `/v` page, and records the dispensing with a code sent to the patient.
- A regular prescription is valid for 90 days unless the doctor sets otherwise. Check this value with the Ministry of Health.
- The allergy warning in `server/src/drugs.ts` is a short demo list, **not** a medical reference.

Reminders: run this command once a day from the server scheduler:

```bash
docker compose exec server node dist/src/cli/reminders.js
```

## Roles and permissions

| Role | Permissions |
|---|---|
| Patient | Their own record and their family account records only |
| Doctor | Read and write records, prescriptions, lab orders, appointments |
| Secretary | Appointments only |
| Pharmacist | Dispense prescriptions |
| Laboratory | Lab results |
| Facility owner | Add and suspend staff at their facility |
| Admin | Review licenses and emergency access, suspend accounts, audit log. **Cannot see medical records** |

The table lives in `server/src/permissions.ts`; anything not listed there is denied. Lab and appointment services are built in the next phases.

## Branding and splash screen

The `brand` folder contains the static and animated logo (SVG), the app icon, `splash.html` for the web, and `logo-lottie.json` for the mobile app via Lottie.

## Tests

The test database is **completely wiped** on every run, and its name must contain `test`.

```bash
cd server
npm ci
TEST_DATABASE_URL=postgres://USER:PASSWORD@localhost:5432/health_test npm test
```

## Project structure

```
.
├── brand/               # logo, app icon, splash screen, Lottie animation
├── server/
│   ├── migrations/      # SQL migrations
│   ├── public/          # public prescription verification page (/v)
│   ├── src/             # NestJS application
│   │   └── cli/         # migrate, create-admin, reminders
│   └── test/
├── docker-compose.yml
└── setup.mjs            # generates .env secrets
```

## Before production use

- Connect an SMS provider in `server/src/sms.ts`. The server refuses to start in `production` mode until this is done.
- Run it behind HTTPS and set `NODE_ENV=production`, `PUBLIC_URL`, `WEB_ORIGIN` and `TRUST_PROXY`.
- Keep a safe copy of `DATA_KEY`, stored separately from database backups. If it is lost, every professional must re-enroll their authenticator app.
- Use a database account with limited privileges. The audit log is protected from the application, not from the database owner.
- Enable encrypted backups and test restoring them.
- Rate limiting per IP is kept in server memory. If you run more than one server, move it to Redis.
- Enroll admin and professional accounts in an authenticator app right after creating them. Until then, a phone number is enough to activate them.
- Get an independent security review and approval from the data protection authority.
