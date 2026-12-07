# Backend API

The server serves the frontend and JSON API on the same origin. API mode now uses MySQL for all modules. Demo mode remains independent browser data. A failed API request displays an error and never falls back to demo records.

## Authentication

POST `/api/auth/login` with `{username,password}` sets an eight-hour signed HttpOnly SameSite=Strict cookie. GET `/api/auth/me` returns `{user,csrf}`. Send the in-memory csrf value as `x-csrf-token` on POST, PUT and DELETE. POST `/api/auth/logout` clears the browser cookie. Every protected request rechecks Employee.IsActive and AccessRole. Production requires a configured AUTH_SECRET and HTTPS. Login is rate limited. GET `/api/health` checks database connectivity without exposing credentials.

## Roles

| Module | Administrator | Receptionist | Service Staff | Cashier | Manager |
|---|---|---|---|---|---|
| Customers / vehicles | Manage | Manage | No | No | No |
| Employees, salary, login settings | Manage | No | No | No | No |
| Service menu | Manage | Read | Context for own jobs | Context for billing | Read |
| Bookings / waiting queue | Manage | Manage | Own jobs and status only | Completed billing context | Reports only |
| Invoice / payment | Manage | No | No | Manage | Reports only |
| Inventory | Manage | No | No | No | Manage |
| Reports | Read | No | No | No | Read |
| Dashboard | All totals | Job counts | No | Billing totals | All totals |

`/api/workspace` returns related booking-display data, with employee identity/designation fields only. It never returns Salary, Username, AccessRole or PasswordHash. Service Staff receive only their assigned bookings and related records; Cashier receives completed billing context. This does not grant access to master-management endpoints.

## Master records

GET/POST `/api/customers`, `/api/vehicles`, `/api/services`, `/api/employees`; GET/PUT/DELETE `/api/{kind}/:id`. DELETE archives a master record. List parameters: search, page, limit (1–100), sort (allowlisted field), direction, archived. Customer archive is blocked while active vehicles remain. Registrations are normalized to uppercase with spaces/hyphens removed and remain unique after archive. Salary and credentials are restricted to administrators. PasswordHash is never returned. Adding login access to an employee requires a new 12–128 character password.

## Bookings and jobs

GET/POST `/api/bookings`; GET/PUT/DELETE `/api/bookings/:id`. DELETE requests cancellation rather than physical deletion. GET `/api/jobs` is scoped to the logged-in Service Staff employee. Lists support pagination, status, search, allowlisted sort and from/to dates.

Booking create/update body:

```json
{"VehicleID":1,"AssignedEmployeeID":3,"BookingDate":"2026-12-07T09:00:00+05:00","Notes":"Check tyre pressure","lines":[{"ServiceID":1,"Quantity":2},{"ServiceID":2,"Quantity":1}]}
```

The server validates active vehicle/customer, services and assigned employee. Repeated services merge quantities. AgreedPrice comes from Service.Price on initial selection; retained lines preserve their historical price on edits. Header and lines are written in one transaction. Only Pending bookings can be edited. Submitted financial totals and AgreedPrice are not trusted.

POST `/api/bookings/:id/status` with `{Status}` enforces Pending → In Progress/Cancelled and In Progress → Completed/Cancelled. Completed and Cancelled are terminal. Starting requires an active assigned employee. Staff can access/update only their own jobs. No physical booking deletion or invoice reversal is supported.

## Invoices and payments

GET `/api/invoices` includes completed jobs awaiting issue. GET `/api/invoices/:id` returns the issued invoice and outstanding amount. POST `/api/bookings/:id/invoice` with `{Discount:"100.00"}` locks the completed booking, calculates exact paisa totals, saves the invoice fields and returns the result. Repeating issuance returns the existing invoice. Issued financial lines/totals are frozen. No tax is configured.

GET/POST `/api/payments`. Payment lists support BookingID, status, search, page, limit and sorting.

```json
{"BookingID":1,"Amount":"500.00","PaymentMethod":"Cash","PaymentStatus":"Paid","ReferenceNo":"optional","IdempotencyKey":"unique-request-key-123"}
```

Methods: Cash, Card, Digital. States: Paid, Pending, Failed. Amount must be positive and no greater than outstanding balance. Only Paid reduces balance. All payment creation and state transitions lock the parent Booking row, so parallel requests cannot overpay. IdempotencyKey is globally unique; retries for the same payment return the existing row, while mismatched amount, booking, method or reference are rejected. A retry does not change a payment's current state.

POST `/api/payments/:id/status` with `{PaymentStatus}` supports Pending/Failed changes and rechecks balance when becoming Paid. Paid history cannot be changed to a different state. PaymentDate records the initial payment-record date; reports filter this date, including when a pending record later becomes Paid. These endpoints record external receipts; there is no gateway, refund or credit-note flow.

## Inventory

GET/POST `/api/inventory`, GET/PUT/DELETE `/api/inventory/:id`. List low=true returns active items at or below reorder level. Creation accepts ItemName, QuantityAvailable, Unit, ReorderLevel and UnitCost. Quantities support three decimal places. PUT updates metadata, reorder level and cost; it does not overwrite stock.

POST `/api/inventory/:id/adjustments` with `{Direction:"receive",Quantity:"0.125"}` or consume locks the item and checks nonnegative stock. Manual adjustment only; no automatic service deduction or movement-history table.

## Linked-list queue

GET/POST `/api/queue`; DELETE `/api/queue/:id`; POST `/api/queue/start`. Enqueue body is `{BookingID}`. QueuedAt is stored in Booking; no ninth table is introduced. Queue order is QueuedAt then BookingID as a deterministic tie breaker. The server and UI reconstruct a LinkedListQueue from IDs in order. Start-next locks waiting rows, dequeues the head and transitions that booking atomically. An invalid head assignment leaves the job waiting. Status changes clear QueuedAt. Removing a queue entry leaves the booking Pending. Queue reads/rebuilds and database work take additional time beyond the O(1) linked-list enqueue/dequeue operations.

## Dashboard and reports

GET `/api/dashboard` returns role-appropriate real aggregates. GET `/api/reports/:type?from=YYYY-MM-DD&to=YYYY-MM-DD&status=...` is Administrator/Manager only.

| Type | Date field / definition |
|---|---|
| bookings, completed | BookingDate; completed filters Completed |
| invoiced, outstanding | InvoiceDate; outstanding uses all currently Paid receipts |
| collections | PaymentDate; Paid only |
| popular | BookingDate; quantities from Completed bookings |
| employee | BookingDate; completed-job counts per employee |
| inventory, low | Current active stock snapshot; dates do not apply |

Dates use inclusive Karachi calendar days, converted to UTC half-open intervals. Payment sums are aggregated before joining invoice rows; service and payment sums are not joined together. Reports return decimal strings and exact financial column totals. Dashboard totals cover all recorded dates and are labeled as such. Print and safe CSV exports use the resulting rows.

## Errors and scale

401 unauthenticated; 403 unauthorized/CSRF; 404 missing record; 409 conflict or forbidden business transition; 422 validation; 503 database unavailable. SQL values are parameterized. Money uses integer paisa calculations with DECIMAL storage. Context/report endpoints currently load their permitted result sets for a single-station university project; larger deployments should add server-side filtering/pagination to these snapshots.
