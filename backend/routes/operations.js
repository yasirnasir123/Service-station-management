import { Router } from "express";
import { pool } from "../config/database.js";
import { allow } from "../middleware/auth.js";
import {
  fail,
  id,
  text,
  amount,
  decimal,
  total,
  timestamp,
  transaction,
  bookingLock,
  balance,
  pageArgs,
  dateRange,
} from "../services/operations.js";
import { LinkedListQueue } from "../../frontend/js/utils/linked-list.js";
export const operations = Router();
const manage = allow("Administrator", "Receptionist");
const billing = allow("Administrator", "Cashier");
const stock = allow("Administrator", "Manager");
const readJobs = allow("Administrator", "Receptionist", "Service Staff");
const statuses = ["Pending", "In Progress", "Completed", "Cancelled"];
async function lines(c, bookings) {
  if (!bookings.length) return bookings;
  const keys = bookings.map((b) => b.BookingID);
  const [rows] = await c.query(
    `SELECT bs.*,s.ServiceName FROM BookingService bs JOIN Service s ON s.ServiceID=bs.ServiceID WHERE BookingID IN (?) ORDER BY BookingServiceID`,
    [keys],
  );
  return bookings.map((b) => ({
    ...b,
    lines: rows.filter((l) => l.BookingID === b.BookingID),
  }));
}
async function one(c, bookingId) {
  const [rows] = await c.execute("SELECT * FROM Booking WHERE BookingID=?", [
    id(bookingId),
  ]);
  if (!rows[0]) fail("Booking not found", 404);
  return (await lines(c, rows))[0];
}
function own(user, b) {
  if (
    user.AccessRole === "Service Staff" &&
    b.AssignedEmployeeID !== user.EmployeeID
  )
    fail("This job is not assigned to you", 403);
}
async function activeEmployee(c, value) {
  if (value == null || value === "") return null;
  const n = id(value);
  const [rows] = await c.execute(
    "SELECT EmployeeID FROM Employee WHERE EmployeeID=? AND IsActive=1 FOR SHARE",
    [n],
  );
  if (!rows.length) fail("Choose an active employee");
  return n;
}
async function saveBooking(req, res) {
  const body = req.body || {};
  const vehicle = id(body.VehicleID),
    when = timestamp(body.BookingDate),
    notes = text(body.Notes, 1000);
  if (
    !Array.isArray(body.lines) ||
    body.lines.length < 1 ||
    body.lines.length > 100
  )
    fail("Select 1–100 service lines");
  const grouped = new Map();
  for (const l of body.lines) {
    const service = id(l.ServiceID),
      qty = Number(l.Quantity);
    if (!Number.isInteger(qty) || qty < 1 || qty > 999)
      fail("Quantity must be an integer from 1 to 999");
    const sum = (grouped.get(service) || 0) + qty;
    if (sum > 999) fail("Maximum service quantity is 999");
    grouped.set(service, sum);
  }
  const result = await transaction(async (c) => {
    let b;
    if (req.params.id) {
      b = await bookingLock(c, req.params.id);
      if (b.Status !== "Pending" || b.InvoiceNumber)
        fail("Only pending bookings can be edited", 409);
    }
    const [v] = await c.execute(
      "SELECT v.VehicleID FROM Vehicle v JOIN Customer cu ON cu.CustomerID=v.CustomerID WHERE v.VehicleID=? AND v.IsActive=1 AND cu.IsActive=1 FOR SHARE",
      [vehicle],
    );
    if (!v.length) fail("Choose a vehicle with an active customer");
    const employee = await activeEmployee(c, body.AssignedEmployeeID);
    const previous = b
      ? (
          await c.execute(
            "SELECT ServiceID,AgreedPrice FROM BookingService WHERE BookingID=?",
            [b.BookingID],
          )
        )[0]
      : [];
    const selected = [];
    for (const [sid, qty] of [...grouped].sort((a, b) => a[0] - b[0])) {
      const [s] = await c.execute(
        "SELECT Price FROM Service WHERE ServiceID=? AND IsActive=1 FOR SHARE",
        [sid],
      );
      if (!s.length) fail("Choose active services");
      selected.push({
        ServiceID: sid,
        Quantity: qty,
        AgreedPrice:
          previous.find((p) => p.ServiceID === sid)?.AgreedPrice ?? s[0].Price,
      });
    }
    total(selected);
    let bookingId = b?.BookingID;
    if (b) {
      await c.execute(
        "UPDATE Booking SET VehicleID=?,AssignedEmployeeID=?,BookingDate=?,Notes=? WHERE BookingID=?",
        [vehicle, employee, when, notes, bookingId],
      );
      const [old] = await c.execute(
        "SELECT BookingServiceID,ServiceID FROM BookingService WHERE BookingID=?",
        [bookingId],
      );
      for (const line of old)
        if (!grouped.has(line.ServiceID))
          await c.execute(
            "DELETE FROM BookingService WHERE BookingServiceID=?",
            [line.BookingServiceID],
          );
    } else {
      const [r] = await c.execute(
        "INSERT INTO Booking (VehicleID,AssignedEmployeeID,BookingDate,Notes) VALUES (?,?,?,?)",
        [vehicle, employee, when, notes],
      );
      bookingId = r.insertId;
    }
    for (const l of selected)
      await c.execute(
        "INSERT INTO BookingService (BookingID,ServiceID,Quantity,AgreedPrice) VALUES (?,?,?,?) ON DUPLICATE KEY UPDATE Quantity=VALUES(Quantity)",
        [bookingId, l.ServiceID, l.Quantity, l.AgreedPrice],
      );
    return one(c, bookingId);
  });
  res.status(req.params.id ? 200 : 201).json(result);
}
operations.post("/bookings", manage, saveBooking);
operations.put("/bookings/:id", manage, saveBooking);
async function transition(c, b, status, user) {
  own(user, b);
  if (
    !(
      {
        Pending: ["In Progress", "Cancelled"],
        "In Progress": ["Completed", "Cancelled"],
      }[b.Status] || []
    ).includes(status) ||
    b.InvoiceNumber
  )
    fail("Invalid status transition", 409);
  if (status === "In Progress") {
    if (!b.AssignedEmployeeID) fail("Assign an employee first");
    await activeEmployee(c, b.AssignedEmployeeID);
  }
  await c.execute(
    "UPDATE Booking SET Status=?,QueuedAt=NULL WHERE BookingID=?",
    [status, b.BookingID],
  );
  return one(c, b.BookingID);
}
operations.post("/bookings/:id/status", readJobs, async (req, res) =>
  res.json(
    await transaction(async (c) =>
      transition(
        c,
        await bookingLock(c, req.params.id),
        req.body.Status,
        req.user,
      ),
    ),
  ),
);
operations.delete("/bookings/:id", manage, async (req, res) =>
  res.json(
    await transaction(async (c) =>
      transition(c, await bookingLock(c, req.params.id), "Cancelled", req.user),
    ),
  ),
);
operations.get("/bookings/:id", readJobs, async (req, res) => {
  const b = await one(pool, req.params.id);
  own(req.user, b);
  res.json(b);
});
async function bookingList(req, res, invoice = false) {
  const args = pageArgs(
    req.query,
    ["BookingID", "BookingDate", "Status", "InvoiceDate"],
    "BookingID",
  );
  const where = [],
    values = [];
  if (invoice) where.push("Status='Completed'");
  if (req.user.AccessRole === "Service Staff") {
    where.push("AssignedEmployeeID=?");
    values.push(req.user.EmployeeID);
  }
  if (req.query.status) {
    if (!statuses.includes(req.query.status)) fail("Invalid booking status");
    where.push("Status=?");
    values.push(req.query.status);
  }
  if (req.query.search) {
    where.push(
      "(CAST(BookingID AS CHAR) LIKE ? OR VehicleID IN (SELECT VehicleID FROM Vehicle WHERE RegistrationNo LIKE ?))",
    );
    values.push(
      "%" + String(req.query.search).slice(0, 100) + "%",
      "%" + String(req.query.search).slice(0, 100) + "%",
    );
  }
  const range = dateRange(req.query);
  for (const [operator, d] of [
    [">=", range.from],
    ["<", range.to],
  ])
    if (d) {
      where.push(`BookingDate ${operator} ?`);
      values.push(d);
    }
  const sql = where.length ? " WHERE " + where.join(" AND ") : "";
  const [count] = await pool.execute(
    "SELECT COUNT(*) total FROM Booking" + sql,
    values,
  );
  const [rows] = await pool.execute(
    `SELECT * FROM Booking${sql} ORDER BY ${args.order} LIMIT ${args.limit} OFFSET ${args.offset}`,
    values,
  );
  res.json({
    data: await lines(pool, rows),
    total: count[0].total,
    page: args.page,
    limit: args.limit,
  });
}
operations.get("/bookings", readJobs, (req, res) => bookingList(req, res));
operations.get("/jobs", allow("Service Staff"), (req, res) =>
  bookingList(req, res),
);
operations.get("/invoices", billing, (req, res) => bookingList(req, res, true));
operations.get("/invoices/:id", billing, async (req, res) => {
  const b = await one(pool, req.params.id);
  if (!b.InvoiceNumber) fail("Invoice not issued", 404);
  res.json({ ...b, OutstandingAmount: decimal(await balance(pool, b)) });
});
operations.post("/bookings/:id/invoice", billing, async (req, res) =>
  res.json(
    await transaction(async (c) => {
      const b = await bookingLock(c, req.params.id);
      if (b.InvoiceNumber) return one(c, b.BookingID);
      if (b.Status !== "Completed")
        fail("Complete the job before issuing an invoice", 409);
      const [rows] = await c.execute(
        "SELECT Quantity,AgreedPrice FROM BookingService WHERE BookingID=?",
        [b.BookingID],
      );
      const subtotal = total(rows),
        discount = amount(req.body.Discount ?? "0");
      if (discount > subtotal) fail("Discount exceeds subtotal");
      await c.execute(
        "UPDATE Booking SET InvoiceNumber=?,InvoiceDate=UTC_TIMESTAMP(3),Subtotal=?,Discount=?,TotalAmount=? WHERE BookingID=?",
        [
          "SS-" + String(b.BookingID).padStart(8, "0"),
          decimal(subtotal),
          decimal(discount),
          decimal(subtotal - discount),
          b.BookingID,
        ],
      );
      return one(c, b.BookingID);
    }),
  ),
);
operations.get("/payments", billing, async (req, res) => {
  const a = pageArgs(
    req.query,
    ["PaymentID", "PaymentDate", "Amount", "PaymentStatus"],
    "PaymentID",
  );
  const filters = [],
    params = [];
  if (req.query.BookingID) {
    filters.push("BookingID=?");
    params.push(id(req.query.BookingID));
  }
  if (req.query.status) {
    if (!["Paid", "Pending", "Failed"].includes(req.query.status))
      fail("Invalid payment status");
    filters.push("PaymentStatus=?");
    params.push(req.query.status);
  }
  if (req.query.search) {
    filters.push("(CAST(PaymentID AS CHAR) LIKE ? OR ReferenceNo LIKE ?)");
    params.push(
      "%" + String(req.query.search).slice(0, 100) + "%",
      "%" + String(req.query.search).slice(0, 100) + "%",
    );
  }
  const w = filters.length ? " WHERE " + filters.join(" AND ") : "";
  const [count] = await pool.execute(
    "SELECT COUNT(*) total FROM Payment" + w,
    params,
  );
  const [rows] = await pool.execute(
    `SELECT * FROM Payment${w} ORDER BY ${a.order} LIMIT ${a.limit} OFFSET ${a.offset}`,
    params,
  );
  res.json({ data: rows, total: count[0].total, page: a.page, limit: a.limit });
});
operations.post("/payments", billing, async (req, res) => {
  const body = req.body || {},
    bookingId = id(body.BookingID),
    value = amount(body.Amount),
    key = text(body.IdempotencyKey, 100, true),
    reference = text(body.ReferenceNo, 100);
  if (!/^[A-Za-z0-9_-]{8,100}$/.test(key)) fail("Invalid idempotency key");
  if (value <= 0) fail("Payment must be positive");
  if (
    !["Cash", "Card", "Digital"].includes(body.PaymentMethod) ||
    !["Paid", "Pending", "Failed"].includes(body.PaymentStatus)
  )
    fail("Invalid payment method or status");
  const result = await transaction(async (c) => {
    const b = await bookingLock(c, bookingId);
    const [existing] = await c.execute(
      "SELECT * FROM Payment WHERE IdempotencyKey=?",
      [key],
    );
    if (existing.length) {
      const p = existing[0];
      if (
        p.BookingID !== bookingId ||
        amount(p.Amount) !== value ||
        p.PaymentMethod !== body.PaymentMethod ||
        p.ReferenceNo !== reference
      )
        fail("Idempotency key already used for another payment", 409);
      return p;
    }
    if (!b.InvoiceNumber) fail("Payment requires an issued invoice", 409);
    if (value > (await balance(c, b)))
      fail("Payment exceeds outstanding balance", 409);
    const [r] = await c.execute(
      "INSERT INTO Payment (BookingID,PaymentDate,Amount,PaymentMethod,PaymentStatus,ReferenceNo,IdempotencyKey) VALUES (?,UTC_TIMESTAMP(3),?,?,?,?,?)",
      [
        bookingId,
        decimal(value),
        body.PaymentMethod,
        body.PaymentStatus,
        reference,
        key,
      ],
    );
    return (
      await c.execute("SELECT * FROM Payment WHERE PaymentID=?", [r.insertId])
    )[0][0];
  });
  res.status(201).json(result);
});
operations.post("/payments/:id/status", billing, async (req, res) => {
  const paymentId = id(req.params.id),
    status = req.body.PaymentStatus;
  if (!["Paid", "Pending", "Failed"].includes(status))
    fail("Invalid payment status");
  const [found] = await pool.execute(
    "SELECT BookingID FROM Payment WHERE PaymentID=?",
    [paymentId],
  );
  if (!found.length) fail("Payment not found", 404);
  res.json(
    await transaction(async (c) => {
      const b = await bookingLock(c, found[0].BookingID);
      const [rows] = await c.execute(
        "SELECT * FROM Payment WHERE PaymentID=? FOR UPDATE",
        [paymentId],
      );
      const p = rows[0];
      if (p.PaymentStatus === "Paid") {
        if (status === "Paid") return p;
        fail("Paid financial history is immutable", 409);
      }
      if (status === "Paid" && amount(p.Amount) > (await balance(c, b)))
        fail("Payment exceeds outstanding balance", 409);
      await c.execute("UPDATE Payment SET PaymentStatus=? WHERE PaymentID=?", [
        status,
        paymentId,
      ]);
      return { ...p, PaymentStatus: status };
    }),
  );
});
operations.get("/inventory", stock, async (req, res) => {
  const a = pageArgs(
    req.query,
    ["InventoryID", "ItemName", "QuantityAvailable", "UnitCost"],
    "InventoryID",
  );
  const w =
    "IsActive=? AND ItemName LIKE ?" +
    (req.query.low === "true" ? " AND QuantityAvailable<=ReorderLevel" : "");
  const v = [
    req.query.archived === "true" ? 0 : 1,
    "%" + String(req.query.search || "").slice(0, 100) + "%",
  ];
  const [count] = await pool.execute(
    "SELECT COUNT(*) total FROM Inventory WHERE " + w,
    v,
  );
  const [rows] = await pool.execute(
    `SELECT * FROM Inventory WHERE ${w} ORDER BY ${a.order} LIMIT ${a.limit} OFFSET ${a.offset}`,
    v,
  );
  res.json({ data: rows, total: count[0].total, page: a.page, limit: a.limit });
});
operations.get("/inventory/:id", stock, async (req, res) => {
  const [rows] = await pool.execute(
    "SELECT * FROM Inventory WHERE InventoryID=?",
    [id(req.params.id)],
  );
  if (!rows.length) fail("Item not found", 404);
  res.json(rows[0]);
});
async function inventoryWrite(req, res) {
  const b = req.body || {},
    name = text(b.ItemName, 100, true),
    unit = text(b.Unit, 20, true),
    reorder = decimal(amount(b.ReorderLevel, 3), 3),
    cost = decimal(amount(b.UnitCost));
  const itemId = await transaction(async (c) => {
    if (req.params.id) {
      const n = id(req.params.id);
      const [old] = await c.execute(
        "SELECT IsActive FROM Inventory WHERE InventoryID=? FOR UPDATE",
        [n],
      );
      if (!old.length) fail("Item not found", 404);
      if (!old[0].IsActive) fail("Archived item cannot be edited", 409);
      await c.execute(
        "UPDATE Inventory SET ItemName=?,Unit=?,ReorderLevel=?,UnitCost=? WHERE InventoryID=?",
        [name, unit, reorder, cost, n],
      );
      return n;
    }
    const qty = decimal(amount(b.QuantityAvailable, 3), 3);
    const [r] = await c.execute(
      "INSERT INTO Inventory (ItemName,QuantityAvailable,Unit,ReorderLevel,UnitCost) VALUES (?,?,?,?,?)",
      [name, qty, unit, reorder, cost],
    );
    return r.insertId;
  });
  const [rows] = await pool.execute(
    "SELECT * FROM Inventory WHERE InventoryID=?",
    [itemId],
  );
  res.status(req.params.id ? 200 : 201).json(rows[0]);
}
operations.post("/inventory", stock, inventoryWrite);
operations.put("/inventory/:id", stock, inventoryWrite);
operations.delete("/inventory/:id", stock, async (req, res) => {
  const [r] = await pool.execute(
    "UPDATE Inventory SET IsActive=0 WHERE InventoryID=?",
    [id(req.params.id)],
  );
  if (!r.affectedRows) fail("Item not found", 404);
  res.json({ ok: true });
});
operations.post("/inventory/:id/adjustments", stock, async (req, res) => {
  const n = id(req.params.id),
    qty = amount(req.body.Quantity, 3);
  if (qty <= 0 || !["receive", "consume"].includes(req.body.Direction))
    fail("Choose receive/consume and a positive quantity");
  res.json(
    await transaction(async (c) => {
      const [rows] = await c.execute(
        "SELECT * FROM Inventory WHERE InventoryID=? AND IsActive=1 FOR UPDATE",
        [n],
      );
      if (!rows.length) fail("Active item not found", 404);
      const result =
        amount(rows[0].QuantityAvailable, 3) +
        (req.body.Direction === "receive" ? qty : -qty);
      if (result < 0 || result > 99999999999)
        fail("Adjustment would produce invalid stock", 409);
      await c.execute(
        "UPDATE Inventory SET QuantityAvailable=? WHERE InventoryID=?",
        [decimal(result, 3), n],
      );
      return { ...rows[0], QuantityAvailable: decimal(result, 3) };
    }),
  );
});
operations.get("/queue", manage, async (req, res) => {
  const [rows] = await pool.query(
    "SELECT BookingID FROM Booking WHERE Status='Pending' AND QueuedAt IS NOT NULL ORDER BY QueuedAt,BookingID",
  );
  const queue = new LinkedListQueue();
  for (const b of rows) queue.enqueue(b.BookingID);
  res.json({ ids: [...queue], length: queue.length });
});
operations.post("/queue", manage, async (req, res) =>
  res.json(
    await transaction(async (c) => {
      const b = await bookingLock(c, req.body.BookingID);
      if (b.Status !== "Pending")
        fail("Only pending bookings can join the queue", 409);
      if (!b.QueuedAt)
        await c.execute(
          "UPDATE Booking SET QueuedAt=UTC_TIMESTAMP(6) WHERE BookingID=?",
          [b.BookingID],
        );
      return { ok: true };
    }),
  ),
);
operations.delete("/queue/:id", manage, async (req, res) => {
  await transaction(async (c) => {
    await bookingLock(c, req.params.id);
    await c.execute("UPDATE Booking SET QueuedAt=NULL WHERE BookingID=?", [
      id(req.params.id),
    ]);
  });
  res.json({ ok: true });
});
operations.post("/queue/start", manage, async (req, res) =>
  res.json(
    await transaction(async (c) => {
      const [rows] = await c.query(
        "SELECT * FROM Booking WHERE Status='Pending' AND QueuedAt IS NOT NULL ORDER BY QueuedAt,BookingID FOR UPDATE",
      );
      const queue = new LinkedListQueue();
      for (const b of rows) queue.enqueue(b.BookingID);
      const n = queue.dequeue();
      if (n === null) fail("The waiting queue is empty", 409);
      return transition(
        c,
        rows.find((b) => b.BookingID === n),
        "In Progress",
        req.user,
      );
    }),
  ),
);

// Context contains only fields needed to display the permitted work.
operations.get(
  "/workspace",
  allow("Administrator", "Receptionist", "Service Staff", "Cashier"),
  async (req, res) =>
    res.json(
      await transaction(async (c) => {
        const role = req.user.AccessRole;
        let filter = "",
          params = [];
        if (role === "Service Staff") {
          filter = " WHERE AssignedEmployeeID=?";
          params = [req.user.EmployeeID];
        }
        if (role === "Cashier") filter = " WHERE Status='Completed'";
        const [raw] = await c.execute(
          "SELECT * FROM Booking" + filter + " ORDER BY BookingID",
          params,
        );
        const bookings = await lines(c, raw);
        const allMasters = ["Administrator", "Receptionist"].includes(role);
        const vehicleIds = [...new Set(bookings.map((b) => b.VehicleID))];
        const [vehicles] = allMasters
          ? await c.query("SELECT * FROM Vehicle")
          : vehicleIds.length
            ? await c.query("SELECT * FROM Vehicle WHERE VehicleID IN (?)", [
                vehicleIds,
              ])
            : [[]];
        const customerIds = [...new Set(vehicles.map((v) => v.CustomerID))];
        const [customers] = allMasters
          ? await c.query("SELECT * FROM Customer")
          : customerIds.length
            ? await c.query(
                "SELECT CustomerID,FullName,Phone,Address FROM Customer WHERE CustomerID IN (?)",
                [customerIds],
              )
            : [[]];
        const serviceIds = [
          ...new Set(bookings.flatMap((b) => b.lines.map((l) => l.ServiceID))),
        ];
        const [services] = allMasters
          ? await c.query("SELECT * FROM Service")
          : serviceIds.length
            ? await c.query(
                "SELECT ServiceID,ServiceName,Price,EstimatedDuration,IsActive FROM Service WHERE ServiceID IN (?)",
                [serviceIds],
              )
            : [[]];
        const employeeIds = [
          ...new Set(bookings.map((b) => b.AssignedEmployeeID).filter(Boolean)),
        ];
        const employeeColumns = "EmployeeID,FullName,JobRole,IsActive";
        const [employees] = allMasters
          ? await c.query("SELECT " + employeeColumns + " FROM Employee")
          : employeeIds.length
            ? await c.query(
                "SELECT " +
                  employeeColumns +
                  " FROM Employee WHERE EmployeeID IN (?)",
                [employeeIds],
              )
            : [[]];
        const [payments] = ["Administrator", "Cashier"].includes(role)
          ? await c.query("SELECT * FROM Payment")
          : [[]];
        return {
          bookings,
          customers,
          vehicles,
          services,
          employees,
          payments,
          inventory: [],
        };
      }),
    ),
);
