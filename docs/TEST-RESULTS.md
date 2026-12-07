# Verification results

Verified on 7 December 2026 on Windows with Node.js 22.13.0, installed Google Chrome through Playwright, and standalone MySQL Community Server **8.4.13**. MySQL listens on 127.0.0.1:3307. The application uses service_station and a restricted station_app account; XAMPP is not used.

## Executed checks

- Default automated suite: **13 passed**, zero failures; the opt-in MySQL integration test is skipped in the default command.
- Separate real MySQL integration suite: **passed**, including its Chrome workflow. It creates a fresh station_test_ database, applies migrations twice and verifies exactly eight tables. The successful run used station_test_1796658227060. Test databases are retained and never replace the application database.
- Database/API checks cover login, role restrictions, CSRF, employee create/edit/archive, duplicate registrations, active-child archive protection, validation, booking quantity aggregation, price snapshots, rollback, staff ownership, queue persistence and state transitions.
- Financial checks cover repeated invoice issuance, partial/full payments, idempotency keys, concurrent overpayment attempts, pending-payment revalidation, paid-history immutability and zero final balance.
- Inventory checks cover fractional stock, concurrent consumption and rejection of negative stock. Editing item metadata cannot replace its quantity.
- All nine report endpoints are exercised. Invoice totals and collections are checked independently to avoid duplicate aggregation. Daily report boundaries are checked against Asia/Karachi dates.
- Real database Chrome checks cover every main admin screen, creating a booking, queue add/reload/start, completing a job, issuing its invoice and recording partial/full payments. Print mode hides navigation; the 390px dashboard fits the viewport without horizontal page scrolling. No uncaught browser errors were found.
- Both standalone browser scripts passed: the demo lifecycle including queue, tablet/mobile and printing, and the HTTP-stub API isolation/error cases.
- On the actual service_station database, station_app successfully inserted and removed booking lines inside a rolled-back transaction. Deleting customer rows was denied by MySQL permissions. Local admin login, session refresh and connected health were verified through Chrome. No verification customer or financial rows were retained in the application database.

## Repeat checks

```powershell
npm test
powershell -ExecutionPolicy Bypass -File scripts/start-mysql.ps1
npm start
```

With the app running, `node scripts/browser-check.js` checks the separate synthetic demo and `node scripts/browser-api-check.js` checks API isolation/error handling using HTTP stubs. These two scripts do not establish database behavior; the opt-in integration suite does. See API-MODE-VERIFICATION.md for the fresh test database configuration and command.

## Practical limits

Tests cover Chrome, not a full cross-browser/accessibility audit or physical printing. The integration database uses an administrative connection for schema setup and tests application role permissions through HTTP. Production hosting, HTTPS, backup scheduling and large-data load testing remain deployment work. The workspace endpoint returns the permitted station records together, which is suitable for a small university demonstration but should be paginated further for a large installation.
