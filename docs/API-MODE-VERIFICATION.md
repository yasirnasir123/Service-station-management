# Standalone MySQL setup and API verification

Use official MySQL Community Server 8.0.16+ (8.4 LTS recommended for this project). XAMPP, Apache, PHP, MariaDB and SQLite are not required or substituted. MySQL Workbench is optional; it is only a database GUI.

## Setup on another computer

1. Install Node.js 22+ and standalone MySQL Community Server from https://dev.mysql.com/downloads/mysql/8.4.html. Start MySQL and note its port and administrator credentials.
2. Restore package.json and package-lock.json from the provided source ZIP if your GitHub clone does not contain them. They were intentionally untracked at the team's request. Run `npm ci`.
3. As MySQL administrator, execute database/setup.sql after replacing the password placeholders. It creates service_station, a migration user, and a restricted runtime user. If the database exists, preserve it and create only the missing users/grants; do not drop existing data.
4. Copy .env.example to .env, set a random AUTH_SECRET (32+ characters), and enter DB_HOST/DB_PORT/DB_NAME. Temporarily use station_migrator credentials and run `npm run migrate`. Migrations run in filename order, use CREATE TABLE IF NOT EXISTS and do not add a migration table. They verify MySQL version and exactly eight application tables. Keep migration records externally; these scripts do not repair manually changed table definitions.
5. Execute database/runtime-grants.sql as the administrator after migration. It grants DELETE only on BookingService so pending lines can be removed. The runtime user cannot delete bookings, invoices/payments or master records and has no schema-changing privileges.
6. Switch .env to station_app credentials. Explicitly bootstrap local login accounts:

```powershell
$env:DEMO_PASSWORD='ChooseALocalPassword123!'
npm run seed:demo
Remove-Item Env:DEMO_PASSWORD
npm start
```

Usernames: admin, reception, staff, cashier, manager. Their password is the value you chose. Existing accounts are not overwritten. Seeding is disabled in production. No production credentials are created automatically.

7. Open http://localhost:3000. Sign in for database mode, or choose Explore interactive demo for independent synthetic browser data. No passwords or auth tokens are stored in localStorage. All API-mode workflows now use MySQL, including the waiting queue.

## This computer

The local setup uses standalone portable MySQL, bound to 127.0.0.1 on port 3307, avoiding any existing XAMPP port. The application .env holds its connection settings. If MYSQL_HOME and MYSQL_DATA are present, `powershell -ExecutionPolicy Bypass -File scripts/start-mysql.ps1` starts that local server. Then run `npm start`. Never commit .env, database files, root credentials or node_modules. A shutdown or reboot requires starting MySQL and the app again.

## Checks

`npm test` runs regular tests and skips the opt-in MySQL integration suite. To run it, create a NEW EMPTY database with a name starting `station_test_`, configure its credentials in environment variables, and use:

```powershell
$env:DB_NAME='station_test_your_unique_name'
$env:RUN_MYSQL_TESTS='1'
$env:RUN_BROWSER_TESTS='1'
node --test backend/tests/mysql.integration.test.js
```

The test user needs schema-creation and CRUD privileges in that dedicated test database only. The suite refuses existing populated databases. It does not drop or clear data; retained test databases can be inspected. Chrome is needed only when RUN_BROWSER_TESTS=1. Unset these environment variables before normal application work.

Verify login/logout, unauthorized roles, active/inactive users, customer/vehicle/service/employee CRUD, duplicate registration, booking snapshots, terminal transitions, repeated invoice issuance, payment retries and concurrency, stock concurrency, exact reports and Karachi date boundaries. Real browser tests use the test database, never the application database. See TEST-RESULTS.md for executed evidence.

## Troubleshooting

- Connection refused: start standalone MySQL and check DB_PORT. Do not start XAMPP as a substitute.
- Access denied: check the MySQL username/password and host grants, not the application login password.
- Tables missing: run migrations with the migration account; switch back to station_app afterward.
- Pending line edit fails: apply database/runtime-grants.sql.
- No bookings in API mode: add real customers, vehicles, services and bookings; demo records are intentionally separate.
- Cannot start queue head: assign an active employee through the pending booking's edit screen.
- Login is rate limited after repeated failures: wait 15 minutes, then use the explicitly seeded credentials.
- Network errors remain errors; no API request is silently converted into demo success.
