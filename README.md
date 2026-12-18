<p align="center">
  <img src="brand/app-icon-1024.png" alt="Health Platform" width="120" />
</p>

<h1 align="center">Health Platform</h1>

<p align="center">
  One app for patients, doctors, secretaries, pharmacies, laboratories and administrators, in Arabic and French.
  <br />
  It runs in the browser on desktop and mobile, and can be installed on a phone's home screen like an app.
  <br />
  Built with <b>TypeScript</b>, <b>NestJS</b>, <b>PostgreSQL</b> and <b>React</b>.
</p>

> ⚠️ **Do not enter real patient data** until every item in [Before the first patient](#before-the-first-patient) is done.

## Table of contents

- [Screenshots](#screenshots)
- [Features](#features)
- [Tech stack](#tech-stack)
- [Project structure](#project-structure)
- [Running locally](#running-locally)
- [Deploying to a real server](#deploying-to-a-real-server)
- [Who sees what](#who-sees-what)
- [Rules to be confirmed by specialists](#rules-to-be-confirmed-by-specialists)
- [Before the first patient](#before-the-first-patient)
- [For developers](#for-developers)

## Screenshots

All screenshots come from the browser demo with fictional data. The dark bar at the top only exists in the demo: it switches between roles and shows the simulated SMS messages.

### Mobile app

| Patient | Patient (Arabic) | Doctor | Pharmacy | Laboratory |
|:---:|:---:|:---:|:---:|:---:|
| <img src="docs/screenshots/mobile-patient.png" width="180" alt="Patient home on mobile" /> | <img src="docs/screenshots/mobile-patient-ar.png" width="180" alt="Patient home on mobile, Arabic" /> | <img src="docs/screenshots/mobile-doctor.png" width="180" alt="Doctor day view on mobile" /> | <img src="docs/screenshots/mobile-pharmacy.png" width="180" alt="Pharmacy prescription check on mobile" /> | <img src="docs/screenshots/mobile-lab.png" width="180" alt="Laboratory view on mobile" /> |

### Dashboard

**Doctor: appointments of the day**

<img src="docs/screenshots/dashboard-doctor.png" alt="Doctor dashboard" />

**Secretary: clinic appointments**

<img src="docs/screenshots/dashboard-secretary.png" alt="Secretary dashboard" />

**Pharmacy: prescription check and dispensing**

<img src="docs/screenshots/dashboard-pharmacy.png" alt="Pharmacy dashboard" />

**Administration: license review, emergency access and audit log**

<img src="docs/screenshots/dashboard-admin.png" alt="Admin dashboard" />

## Features

- **Passwordless login**: one-time code sent by SMS, plus TOTP two-factor authentication for professionals and admins.
- **Role-based access**: patient, doctor, secretary, pharmacy, laboratory and admin. Anything not explicitly allowed is denied.
- **Consent-based record access**: a doctor opens a patient's record only with a code sent to the patient's phone, for 24 hours.
- **Emergency access**: one hour, with a written reason, an SMS to the patient and admin review.
- **Family accounts**: a patient manages the records and appointments of their family members.
- **Appointments**: booking, queue numbers, walk-ins and doctor schedules.
- **Prescriptions and long-term medication**: shares are released on schedule, so missed months never pile up. Reprinting cancels the old number and QR code.
- **Pharmacy**: scan the QR code with the camera, dispense, manage stock.
- **Laboratory**: sees only the tests that were ordered, and returns the results.
- **Record export**: the patient can download their record as PDF.
- **Audit log**: every sensitive action is recorded and cannot be edited or deleted from the application.
- **Bilingual**: Arabic (right-to-left) and French, switchable at any time.
- **Installable (PWA)**: added to the phone's home screen. Only the interface is cached on the phone, never medical data.

## Tech stack

| Layer | Technology |
|---|---|
| Language | TypeScript |
| Backend | NestJS 11 (Express), Swagger / OpenAPI at `/docs` |
| Database | PostgreSQL 16 |
| Frontend | React 18, bundled with esbuild, PWA |
| Security | Helmet, rate limiting, encrypted secrets and PDFs, TOTP |
| Browser demo | PGlite (PostgreSQL in WebAssembly), no server needed |
| Runtime | Node.js 22, Docker Compose, automatic HTTPS in production |

## Project structure

| Folder | Content |
|---|---|
| `server` | Backend: TypeScript, NestJS and PostgreSQL, with tests |
| `web` | Interfaces for every role (React), plus the browser demo in `web/demo` |
| `brand` | Static and animated logo, splash screen and Lottie file |

```
.
├── brand/                  # logo, app icon, splash screen, Lottie animation
├── docs/screenshots/       # images used in this README
├── server/
│   ├── migrations/         # SQL migrations
│   ├── public/             # served files, including the prescription check page (/v)
│   ├── src/                # NestJS application
│   │   └── cli/            # migrate, create-admin, reminders
│   └── test/
├── web/
│   ├── src/                # React app for all roles
│   ├── static/             # index.html, manifest, service worker, icons
│   └── demo/               # build of the serverless browser demo
├── Dockerfile
├── docker-compose.yml      # local
├── docker-compose.prod.yml # production
└── setup.mjs               # generates .env with random secrets
```

## Running locally

You need **Docker Desktop** and **Node.js 22**:

```bash
node setup.mjs
docker compose up --build -d
```

Open http://localhost:3000. The top bar switches between roles, and the **SMS** button shows the simulated SMS messages.

## Deploying to a real server

You need a Linux server with Docker, a domain name pointing to it, and an SMS provider account.

1. Run `node setup.mjs`, then fill in `DOMAIN` and the `TWILIO` settings in `.env`.
2. Start:

   ```bash
   docker compose -f docker-compose.prod.yml up --build -d
   ```

3. Create the admin account, then log in with it right away and enable the authenticator app:

   ```bash
   docker compose -f docker-compose.prod.yml exec app node dist/src/cli/create-admin.js 2XXXXXXX "Admin"
   ```

This includes an automatic HTTPS certificate, a daily reminder at 9:00 UTC, and an encrypted daily backup in `backups`.

For an SMS provider other than Twilio, add it in `server/src/sms.ts`.

### Restoring a backup

```bash
openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass pass:BACKUP_PASSWORD -in health-YYYY-MM-DD.dump.enc -out health.dump
docker compose -f docker-compose.prod.yml exec -T db pg_restore -U health -d health --clean --if-exists < health.dump
```

**Keep the `.env` file somewhere safe, away from the server.** If `DATA_KEY` is lost, old PDF files and prescription codes are lost with it.

## Who sees what

| Role | Can |
|---|---|
| Patient | Their record and their family's: booking, consent, prescriptions, tests, who opened the record, download |
| Doctor | The record after patient consent (24 hours), visits, prescriptions, lab orders, their appointments |
| Secretary | Appointments of their clinic's doctors only. Cannot see records or diagnoses |
| Pharmacy | The prescription, patient name, age and allergies. Cannot see diagnoses |
| Laboratory | Ordered tests only |
| Admin | Licenses, emergency access and the audit log. **Cannot see medical records** |

Permissions live in `server/src/permissions.ts`; anything not listed there is denied.

## Rules to be confirmed by specialists

These are choices made in the code, not official rules:

- A regular prescription is valid for 90 days (`prescriptions.ts`).
- A long-term medication share opens 7 days before its due date and closes when the next one opens (`shares.ts`).
- The allergy warning knows the penicillin family, or an exact name match only (`drugs.ts`). It is **not** a medical reference.
- Emergency access lasts one hour; normal access lasts 24 hours (`access.ts`).

## Before the first patient

- [ ] Independent security review.
- [ ] Authorization from the data protection authority, including where the data may be hosted.
- [ ] Ministry of Health approval of the e-prescription and dispensing rules.
- [ ] A pharmacist replaces the allergy list with an approved drug database.
- [ ] Test restoring a backup.
- [ ] Pilot with two doctors and two pharmacies using fictional data.
- [ ] Privacy policy and terms of use.
- [ ] A person responsible for monitoring and updating the server.

## For developers

```bash
# Frontend (built into server/public)
cd web && npm ci && npm run build

# Backend
cd server && npm ci && npm run build
# The test database is wiped on every run, and its name must contain "test"
TEST_DATABASE_URL=postgres://USER:PASS@localhost:5432/health_test npm test

# Browser demo with no server (build the backend first)
cd web && npm run demo   # output in web/demo-dist
```

- API documentation is served at `/docs` outside production mode.
- The audit log, visits, dispensings and results cannot be edited or deleted from the application. The database owner can, so give the application a restricted database account.
- Rate limiting is kept in server memory. With more than one server, move it to Redis.
- The app needs an internet connection. Only the interface is cached on the phone; no medical data is stored there.
- To publish on Google Play and the App Store, wrap the site with a tool such as Capacitor.
