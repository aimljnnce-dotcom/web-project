# FindHope – Missing Person Finder

A full-stack prototype built with HTML, CSS, vanilla JavaScript, and Node.js. Citizen accounts, police sessions, missing-person cases, found-person reports, confidential sighting tips, candidate match suggestions, case history, audit logs, and notifications are managed by the backend and persisted in SQLite.

## Run locally
1. Install Node.js 20 or newer.
2. Open PowerShell in the project folder and run:

```powershell
cd C:\Users\HELLO\Desktop\missing_person_finder\missing_person_finder
npm install
npm start
```

3. Open `http://localhost:3000`.

Optional: copy `.env.example` to `.env` to configure the port or SQLite database path:

```powershell
Copy-Item .env.example .env
```

Run the tests with:

```powershell
npm test
```

Do not open `index.html` directly or with Live Server: sign-in and case workflows require the backend API.

## Demo logins
- Citizen account: `citizen@example.com` / `citizen123`

### Police demo accounts

Police sign-in requires the account email, police ID, and password. These are public demo credentials only:

| Email | Police ID | Password |
|---|---|---|
| `police01@example.com` | `FH-POLICE-01` | `police01` |
| `police02@example.com` | `FH-POLICE-02` | `police02` |
| `police03@example.com` | `FH-POLICE-03` | `police03` |
| `police04@example.com` | `FH-POLICE-04` | `police04` |
| `police05@example.com` | `FH-POLICE-05` | `police05` |
| `police06@example.com` | `FH-POLICE-06` | `police06` |
| `police07@example.com` | `FH-POLICE-07` | `police07` |
| `police08@example.com` | `FH-POLICE-08` | `police08` |
| `police09@example.com` | `FH-POLICE-09` | `police09` |
| `police10@example.com` | `FH-POLICE-10` | `police10` |

Citizen registration requires a valid email and mobile number in E.164 format (for example `+919876543210`). Citizen and police passwords are stored as salted scrypt hashes in SQLite, and changed passwords persist across server restarts. On the first run, existing accounts in `data/citizens.json` are imported into the SQLite database.

Police sign-in checks the email, police ID, and password on the server. Password fields are masked by default and have a Show/Hide control. Use Change password to verify the current credentials before saving a new password. Demo accounts and passwords are public examples and must not be used in production.

## Included
- Separate citizen and police login portals with persistent SQLite-backed sessions (stored as SHA-256 token hashes).
- Missing-person report form with image upload, validation, and preview (`FH-YYYY-NNN` IDs).
- Found-person report form persisted in SQLite (`FND-YYYY-NNN` IDs) with police review, safe public summary toggle, and linking to missing-person cases.
- Public sighting / tip submission (`TIP-YYYY-NNN` IDs) on verified missing-person alerts, strictly private to police.
- Automated candidate matching engine scoring active missing cases against open found-person reports by age, gender, height, location, and clothing/appearance keywords.
- Printable Missing-Person Poster / Flyer modal with dedicated print stylesheet (`@media print`).
- Citizen dashboard to search owned cases by Case ID, view status history and assigned officer/station, view submitted found-person reports, and receive case notifications.
- Police case management dashboard with live SQLite metrics, search by Case ID/person/location, verification, state-validated status transitions and remarks, closed case archive, and searchable Audit Log viewer.
- Case timeline covering `Report Submitted`, `Under Verification`, `FIR Registered`, `Investigation Started`, `Person Found`, and `Case Closed`.
- Missing-person reports remain private until police verification; `Person Found` and `Case Closed` updates are visible to the owning citizen in Track My Case and to authorized police, while excluded from the public directory.
- Public report search does not require sign-in.

## Project structure
- `db/schema.sql` — SQLite schema for citizens, police officers, sessions, missing persons, cases, case status history, notifications, audit log, found reports, and case tips.
- `database.js` — Opens SQLite, enables WAL & foreign keys, applies schema, and upgrades legacy tables.
- `server.js` — HTTP server initialization, API routing, static serving, and authentication endpoints.
- `src/utils/` — Request/cookie helpers (`http.js`), input/image validation (`validation.js`), sequential ID generator (`codes.js`), and persistent scrypt/session auth (`auth.js`).
- `src/services/` — Domain logic for cases (`cases.js`), found reports (`foundReports.js`), sighting tips (`tips.js`), candidate matching (`matching.js`), and audit logging (`audit.js`).
- `index.html`, `style.css`, `case-status.css`, `script.js`, and `js/` (`api.js`, `poster.js`, `citizen.js`, `police.js`) — Frontend UI, dark theme + print styles, citizen portal, and police workspace.

### API Overview
- `POST /api/cases` — Authenticated citizen creates a missing-person case (`FH-YYYY-NNN`).
- `GET /api/cases` & `GET /api/cases/:caseId` — Citizens view their own cases; police search/view all cases (including closed cases, tips, and candidate matches).
- `POST /api/cases/:caseId/verify` & `POST /api/cases/:caseId/status` — Police verify reports and record allowed status transitions with remarks.
- `POST /api/found-reports` & `GET /api/found-reports` — Citizens submit and track their found-person reports; police review all found reports.
- `POST /api/found-reports/:reportId/status` & `POST /api/found-reports/:reportId/link` — Police update found-report status/visibility or link to a missing case.
- `POST /api/public/reports/:caseId/tips` — Public/citizen submits a confidential sighting tip on an active verified report.
- `GET /api/tips` & `POST /api/tips/:tipId/status` — Police review and update sighting tips.
- `GET /api/police/dashboard`, `GET /api/police/matches`, `GET /api/audit-log` — Police metrics, automated candidate matches, and audit logs.
- `GET /api/notifications` & `POST /api/notifications/read` — Citizen reads and marks case notifications as read.
- `GET /api/public/reports`, `GET /api/public/reports/:caseId`, `GET /api/public/found-reports`, `GET /api/public/stats` — Public directory endpoints with private contacts, police notes, and closed/found cases excluded.

## Important limitations and deployment requirements
This is an educational prototype, **not an official police complaint portal**. It does not send reports to a police department or verify identities. The included police identities and credentials are demo accounts only.

For public deployment, use HTTPS, a production database and secret manager, stronger operational monitoring and rate limiting, file validation/scanning, consent and retention rules, and an authorized police workflow. Do not publish sensitive complainant contact details, police notes, or vulnerable persons' photographs publicly. Coordinate with the relevant police department and follow applicable Indian law and official reporting procedures. For urgent cases, contact local police directly; this site does not replace an official missing-person complaint.
