# Database design and access control

## Schema correction

The supplied proposal references BookingID but omits a Booking table, stores booking date/status on BookingService, defines a separate Invoice, and inconsistently claims eight/ten tables. The implementation requirements take precedence. Booking holds booking header and optional invoice header fields. BookingService holds service lines only. Payment references Booking directly. No Invoice or User table is introduced. Employee optionally holds login credentials. Ownership follows Booking → Vehicle → Customer; Booking never duplicates CustomerID.

The initial schema contained four tables. Migrations 002 and 003 now add Booking, BookingService, Payment and Inventory, for exactly **eight** application tables. No library adds session or migration tables. InnoDB, utf8mb4, restrictive foreign keys, unique normalized vehicle registration, DECIMAL money, positive duration and credential consistency CHECK constraints are used. Names and phone are validated by the API; phone is text. Timestamps are stored/read in UTC and rendered in Asia/Karachi. Authentication lasts eight hours and protected requests reload Employee activity and role. Password hashes are deliberately omitted by explicit SELECT projection.

```mermaid
erDiagram
 Customer ||--o{ Vehicle : owns
 Customer { int CustomerID PK }
 Vehicle { int VehicleID PK
 int CustomerID FK
 string RegistrationNo UK }
 Employee { int EmployeeID PK
 string Username UK
 string PasswordHash
 string AccessRole }
 Service { int ServiceID PK
 decimal Price
 int EstimatedDuration }
```

## Final schema — implemented by migrations 001–003

```mermaid
erDiagram
 Customer ||--o{ Vehicle : owns
 Vehicle ||--o{ Booking : receives
 Employee o|--o{ Booking : assigned
 Booking ||--|{ BookingService : includes
 Service ||--o{ BookingService : selected
 Booking ||--o{ Payment : receives
 Inventory { int InventoryID PK
 decimal QuantityAvailable
 decimal ReorderLevel
 decimal UnitCost }
 Booking { int BookingID PK
 int VehicleID FK
 int AssignedEmployeeID FK
 datetime BookingDate
 string Status
 string Notes
 datetime QueuedAt
 string InvoiceNumber UK
 datetime InvoiceDate
 decimal Subtotal
 decimal Discount
 decimal TotalAmount }
 BookingService { int BookingServiceID PK
 int BookingID FK
 int ServiceID FK
 int Quantity
 decimal AgreedPrice }
 Payment { int PaymentID PK
 int BookingID FK
 datetime PaymentDate
 decimal Amount
 string PaymentMethod
 string PaymentStatus
 string ReferenceNo
 string IdempotencyKey UK
 datetime CreatedAt }
```

Master fields are in migration 001. Booking and Inventory also have CreatedAt and UpdatedAt; Inventory has ItemName, Unit and IsActive. BookingService enforces UNIQUE(BookingID,ServiceID), Quantity between 1 and 999 and AgreedPrice >= 0. Booking invoice fields are nullable until issuance. Payment amount must be > 0. Inventory uses DECIMAL(11,3) quantities and nonnegative money and stock. All relationships use restrictive deletion. Operational writes use MySQL transactions and row locks.

## Permission matrix

| Area                                        | Administrator  | Receptionist   | Service Staff            | Cashier | Manager |
| ------------------------------------------- | -------------- | -------------- | ------------------------ | ------- | ------- |
| Customers / vehicles real API               | CRUD + archive | CRUD + archive | denied                   | denied  | denied  |
| Service real API                            | CRUD + archive | read           | denied                   | denied  | read    |
| Employee real API incl salary / credentials | CRUD + archive | denied         | denied                   | denied  | denied  |
| Bookings                                    | manage         | manage         | own assigned jobs/status | denied  | denied  |
| Invoice / payment                           | manage         | denied         | denied                   | manage  | denied  |
| Inventory / reports                         | manage         | denied         | denied                   | denied  | manage  |
| Dashboard                                   | view           | non-financial  | denied                   | billing | view    |
| Waiting queue                               | manage         | manage         | denied                   | denied  | denied  |

Employee password hashes are never returned, including to administrators. Salary and credential management are administrator-only. API staff identity comes from the authenticated Employee record; only assigned jobs are accessible. Role-specific workspace responses supply related display records without employee salary, username or password hash. Demo role switching is clearly labeled and is not authentication. Real server routes enforce roles independently of UI visibility. Administrators cannot edit/archive their own account through these endpoints; use another administrator.

## Historical and monetary rules

Master records are archived, never hard deleted. Active child vehicles block customer archive. Registration remains globally unique even after archive. Service lines snapshot agreed prices, aggregate repeated selections, use integer paisa calculations, and can only be edited while pending. Allowed transitions are Pending → In Progress/Cancelled and In Progress → Completed/Cancelled. An active employee must be assigned to start work. Invoices have one issuance per completed booking, fixed discount and no tax. Paid records are immutable; only Paid reduces balance. Payment idempotency keys suppress repeated submissions. Locking the parent Booking row serializes invoice and payment operations. Inventory adjustments lock their item row to prevent negative stock during concurrent updates. Browser demo localStorage remains independent of MySQL.

The DSA waiting queue uses a singly linked list with head and tail pointers. Each node stores BookingID and next. Explicit enqueue/dequeue operations follow FIFO. Booking.QueuedAt persists queue membership and order in MySQL; the list is rebuilt by QueuedAt and BookingID after refresh. No queue table is added. Direct booking actions remain available, so FIFO applies to Start next job rather than every booking screen.

Reports aggregate lines and payments independently to avoid multiplicative joins. Invoiced revenue and paid collections remain distinct. Date labels identify BookingDate, InvoiceDate, PaymentDate or current-stock snapshot; daily filtering uses Asia/Karachi (UTC+05:00).
