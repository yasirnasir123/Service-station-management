import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { createApp } from "../app.js";
import { pool } from "../config/database.js";
import { hashPassword } from "../services/security.js";

test(
  "MySQL integration: transactions, permissions, invoices, payments, stock, reports and queue",
  { skip: process.env.RUN_MYSQL_TESTS !== "1" },
  async () => {
    if (!/^station_test_[a-z0-9_]+$/.test(process.env.DB_NAME || ""))
      throw Error("Use a fresh station_test_ database only");
    let server;
    try {
      const [existing] = await pool.query("SHOW TABLES");
      assert.equal(
        existing.length,
        0,
        "Integration suite requires an empty test database",
      );
      for (let pass = 0; pass < 2; pass++)
        for (const f of (await readdir("database/migrations"))
          .filter((f) => f.endsWith(".sql"))
          .sort()) {
          for (const sql of (await readFile("database/migrations/" + f, "utf8"))
            .split(";")
            .filter((s) => s.trim()))
            await pool.query(sql);
        }
      const [tables] = await pool.query("SHOW TABLES");
      assert.equal(tables.length, 8);
      const password = "IntegrationPassword123!";
      const users = {};
      for (const [name, role] of [
        ["admin", "Administrator"],
        ["reception", "Receptionist"],
        ["staff", "Service Staff"],
        ["cashier", "Cashier"],
        ["manager", "Manager"],
      ]) {
        const [r] = await pool.execute(
          "INSERT INTO Employee (FullName,Phone,JobRole,Salary,Username,PasswordHash,AccessRole) VALUES (?,?,?,?,?,?,?)",
          [
            name,
            "03000000000",
            role,
            "40000",
            name,
            await hashPassword(password),
            role,
          ],
        );
        users[name] = { id: r.insertId };
      }
      server = createApp().listen(0);
      await new Promise((r) => server.once("listening", r));
      const base = "http://127.0.0.1:" + server.address().port;
      async function request(user, path, method = "GET", body, expected = 200) {
        const u = users[user] || {};
        const r = await fetch(base + "/api" + path, {
          method,
          headers: {
            "Content-Type": "application/json",
            ...(u.cookie ? { cookie: u.cookie, "x-csrf-token": u.csrf } : {}),
          },
          ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        });
        const data = await r.json();
        assert.equal(
          r.status,
          expected,
          `${method} ${path}: ${JSON.stringify(data)}`,
        );
        return data;
      }
      for (const name of Object.keys(users)) {
        const r = await fetch(base + "/api/auth/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ username: name, password }),
        });
        assert.equal(r.status, 200);
        users[name].cookie = r.headers.get("set-cookie").split(";")[0];
        const me = await request(name, "/auth/me");
        users[name].csrf = me.csrf;
      }
      await request("nobody", "/bookings", "GET", undefined, 401);
      for (const [u, path] of [
        ["reception", "/payments"],
        ["cashier", "/inventory"],
        ["staff", "/reports/bookings"],
        ["manager", "/employees"],
      ])
        await request(u, path, "GET", undefined, 403);
      const customer = await request(
        "reception",
        "/customers",
        "POST",
        {
          FullName: "Integration Customer",
          Phone: "03001234567",
          Address: "Test",
        },
        201,
      );
      assert.equal(customer.Phone, "03001234567");
      const vehicle = await request(
        "reception",
        "/vehicles",
        "POST",
        {
          CustomerID: customer.CustomerID,
          RegistrationNo: "test-101",
          VehicleType: "Car",
          Brand: "Test",
          Model: "One",
        },
        201,
      );
      await request(
        "admin",
        "/vehicles",
        "POST",
        {
          CustomerID: customer.CustomerID,
          RegistrationNo: "TEST101",
          VehicleType: "Car",
          Brand: "X",
          Model: "X",
        },
        409,
      );
      const worker = await request(
        "admin",
        "/employees",
        "POST",
        {
          FullName: "Temporary Worker",
          Phone: "03000000001",
          JobRole: "Technician",
          Salary: "42000",
        },
        201,
      );
      await request("admin", "/employees/" + worker.EmployeeID, "PUT", {
        FullName: "Updated Worker",
        Phone: "03000000001",
        JobRole: "Technician",
        Salary: "43000",
      });
      await request("admin", "/employees/" + worker.EmployeeID, "DELETE");
      const archived = await request("admin", "/employees?archived=true");
      assert(archived.data.some((e) => e.EmployeeID === worker.EmployeeID));
      await request(
        "admin",
        "/customers/" + customer.CustomerID,
        "DELETE",
        undefined,
        409,
      );
      await request(
        "admin",
        "/services",
        "POST",
        { ServiceName: "Invalid", Price: "-1", EstimatedDuration: 0 },
        422,
      );
      const service = await request(
        "admin",
        "/services",
        "POST",
        { ServiceName: "Test wash", Price: "1200.00", EstimatedDuration: 30 },
        201,
      );
      const second = await request(
        "admin",
        "/services",
        "POST",
        { ServiceName: "Interior", Price: "300.00", EstimatedDuration: 20 },
        201,
      );
      const body = {
        VehicleID: vehicle.VehicleID,
        AssignedEmployeeID: users.staff.id,
        BookingDate: "2026-12-07T09:00:00+05:00",
        Notes: "Test",
        lines: [
          { ServiceID: service.ServiceID, Quantity: 1 },
          { ServiceID: service.ServiceID, Quantity: 1 },
          { ServiceID: second.ServiceID, Quantity: 1 },
        ],
      };
      const b = await request("reception", "/bookings", "POST", body, 201);
      assert.equal(b.lines.length, 2);
      assert.equal(
        b.lines.find((l) => l.ServiceID === service.ServiceID).Quantity,
        2,
      );
      await request("admin", "/services/" + service.ServiceID, "PUT", {
        ServiceName: "Test wash",
        Price: "9000.00",
        EstimatedDuration: 30,
      });
      const edited = await request(
        "reception",
        "/bookings/" + b.BookingID,
        "PUT",
        body,
      );
      assert.equal(
        edited.lines.find((l) => l.ServiceID === service.ServiceID).AgreedPrice,
        "1200.00",
      );
      await request(
        "admin",
        "/bookings/" + b.BookingID,
        "PUT",
        {
          ...body,
          Notes: "MUST ROLLBACK",
          lines: [
            { ServiceID: service.ServiceID, Quantity: 1 },
            { ServiceID: 4294967295, Quantity: 1 },
          ],
        },
        422,
      );
      assert.equal(
        (await request("admin", "/bookings/" + b.BookingID)).Notes,
        "Test",
      );
      const countBefore = (
        await pool.query("SELECT COUNT(*) n FROM Booking")
      )[0][0].n;
      await request(
        "admin",
        "/bookings",
        "POST",
        { ...body, lines: [{ ServiceID: 4294967295, Quantity: 1 }] },
        422,
      );
      assert.equal(
        (await pool.query("SELECT COUNT(*) n FROM Booking"))[0][0].n,
        countBefore,
      );
      const other = await request(
        "admin",
        "/bookings",
        "POST",
        { ...body, AssignedEmployeeID: users.admin.id },
        201,
      );
      await request(
        "staff",
        "/bookings/" + other.BookingID,
        "GET",
        undefined,
        403,
      );
      await request(
        "staff",
        "/bookings/" + other.BookingID + "/status",
        "POST",
        { Status: "In Progress" },
        403,
      );
      const context = await request("staff", "/workspace");
      assert(
        context.bookings.every((x) => x.AssignedEmployeeID === users.staff.id),
      );
      assert(!JSON.stringify(context).includes("Salary"));
      assert(
        !JSON.stringify(await request("admin", "/employees")).includes(
          "PasswordHash",
        ),
      );
      await request("admin", "/queue", "POST", { BookingID: b.BookingID });
      await request("admin", "/queue", "POST", { BookingID: b.BookingID });
      assert.deepEqual((await request("admin", "/queue")).ids, [b.BookingID]);
      await request("admin", "/queue/start", "POST", {});
      assert.equal((await request("admin", "/queue")).length, 0);
      await request("staff", "/bookings/" + b.BookingID + "/status", "POST", {
        Status: "Completed",
      });
      const issued = await Promise.all([
        request("cashier", "/bookings/" + b.BookingID + "/invoice", "POST", {
          Discount: "200",
        }),
        request("cashier", "/bookings/" + b.BookingID + "/invoice", "POST", {
          Discount: "200",
        }),
      ]);
      assert.equal(issued[0].InvoiceNumber, issued[1].InvoiceNumber);
      assert.equal(issued[0].TotalAmount, "2500.00");
      await request("admin", "/bookings/" + b.BookingID, "PUT", body, 409);
      await request(
        "admin",
        "/bookings/" + b.BookingID + "/status",
        "POST",
        { Status: "Cancelled" },
        409,
      );
      const payment = {
        BookingID: b.BookingID,
        Amount: "500.00",
        PaymentMethod: "Cash",
        PaymentStatus: "Paid",
        IdempotencyKey: "integration-payment-one",
      };
      const retries = await Promise.all([
        request("cashier", "/payments", "POST", payment, 201),
        request("cashier", "/payments", "POST", payment, 201),
      ]);
      assert.equal(retries[0].PaymentID, retries[1].PaymentID);
      const pending = await request(
        "cashier",
        "/payments",
        "POST",
        {
          ...payment,
          Amount: "2000",
          PaymentStatus: "Pending",
          IdempotencyKey: "integration-pending",
        },
        201,
      );
      const responses = await Promise.all(
        ["concurrent-one", "concurrent-two"].map(async (key) => {
          const r = await fetch(base + "/api/payments", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              cookie: users.cashier.cookie,
              "x-csrf-token": users.cashier.csrf,
            },
            body: JSON.stringify({
              ...payment,
              Amount: "1500.00",
              IdempotencyKey: key,
            }),
          });
          return r.status;
        }),
      );
      assert.deepEqual(responses.sort(), [201, 409]);
      await request(
        "cashier",
        "/payments/" + pending.PaymentID + "/status",
        "POST",
        { PaymentStatus: "Paid" },
        409,
      );
      await request(
        "cashier",
        "/payments/" + retries[0].PaymentID + "/status",
        "POST",
        { PaymentStatus: "Failed" },
        409,
      );
      await request(
        "cashier",
        "/payments",
        "POST",
        { ...payment, Amount: "500.00", IdempotencyKey: "integration-final" },
        201,
      );
      assert.equal(
        (await request("cashier", "/invoices/" + b.BookingID))
          .OutstandingAmount,
        "0.00",
      );
      const item = await request(
        "manager",
        "/inventory",
        "POST",
        {
          ItemName: "Test shampoo",
          QuantityAvailable: "1.000",
          Unit: "litre",
          ReorderLevel: "0.500",
          UnitCost: "50.00",
        },
        201,
      );
      const stockResults = await Promise.all(
        [1, 2].map(async () => {
          const r = await fetch(
            base + "/api/inventory/" + item.InventoryID + "/adjustments",
            {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                cookie: users.manager.cookie,
                "x-csrf-token": users.manager.csrf,
              },
              body: JSON.stringify({ Direction: "consume", Quantity: "0.750" }),
            },
          );
          return r.status;
        }),
      );
      assert.deepEqual(stockResults.sort(), [200, 409]);
      assert.equal(
        (await request("manager", "/inventory/" + item.InventoryID))
          .QuantityAvailable,
        "0.250",
      );
      await request("manager", "/inventory/" + item.InventoryID, "PUT", {
        ItemName: "Renamed",
        QuantityAvailable: "999",
        Unit: "litre",
        ReorderLevel: "0.500",
        UnitCost: "50.00",
      });
      assert.equal(
        (await request("manager", "/inventory/" + item.InventoryID))
          .QuantityAvailable,
        "0.250",
      );
      const reports = {};
      for (const kind of [
        "bookings",
        "completed",
        "invoiced",
        "collections",
        "outstanding",
        "popular",
        "employee",
        "inventory",
        "low",
      ])
        reports[kind] = await request("manager", "/reports/" + kind);
      assert.equal(reports.invoiced.data[0].InvoicedPKR, "2500.00");
      assert.equal(
        reports.collections.data.reduce(
          (n, p) => n + Number(p.CollectedPKR),
          0,
        ),
        2500,
      );
      assert.equal(reports.outstanding.data.length, 0);
      assert.equal(
        Number(
          reports.popular.data.find((r) => r.Service === "Test wash").Quantity,
        ),
        2,
      );
      await pool.execute("UPDATE Booking SET BookingDate=? WHERE BookingID=?", [
        new Date("2026-12-06T19:00:00Z"),
        b.BookingID,
      ]);
      await pool.execute("UPDATE Booking SET BookingDate=? WHERE BookingID=?", [
        new Date("2026-12-07T19:00:00Z"),
        other.BookingID,
      ]);
      const day = await request(
        "manager",
        "/reports/bookings?from=2026-12-07&to=2026-12-07",
      );
      assert.deepEqual(
        day.data.map((r) => r.Booking),
        [b.BookingID],
      );
      await assert.rejects(() =>
        pool.query(
          "INSERT INTO Service(ServiceName,Price,EstimatedDuration) VALUES ('bad',-1,0)",
        ),
      );
      const dash = await request("admin", "/dashboard");
      assert.equal(dash.invoiced, "2500.00");
      assert.equal(dash.collected, "2500.00");
      assert.equal(dash.outstanding, "0.00");
      const csrf = await fetch(base + "/api/bookings", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          cookie: users.admin.cookie,
        },
        body: JSON.stringify(body),
      });
      assert.equal(csrf.status, 403);
      await request(
        "admin",
        "/customers?search=" +
          encodeURIComponent("'; DROP TABLE Customer; --") +
          "&sort=" +
          encodeURIComponent("DROP TABLE Customer"),
      );
      await request("cashier", "/auth/logout", "POST", {});
      if (process.env.RUN_BROWSER_TESTS === "1")
        await checkDatabaseBrowser(base, password, service.ServiceID);
      console.log(
        "Verified eight tables, real MySQL workflow, race protection, exact report totals, timezone boundaries and least-access roles. Test database retained.",
      );
    } finally {
      if (server) await new Promise((r) => server.close(r));
      await pool.end();
    }
  },
);

async function checkDatabaseBrowser(base, password, serviceId) {
  const { chromium } = await import("@playwright/test");
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  const page = await browser.newPage({
    viewport: { width: 1440, height: 1000 },
  });
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  try {
    await page.goto(base);
    await page.getByLabel("Username", { exact: true }).fill("admin");
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Sign in to API mode" }).click();
    await page
      .getByRole("heading", { name: "Your station, at a glance" })
      .waitFor();
    for (const [route, title] of [
      ["customers", "Customers"],
      ["vehicles", "Vehicles"],
      ["employees", "Employees"],
      ["services", "Service menu"],
      ["bookings", "Bookings"],
      ["invoices", "Invoices"],
      ["payments", "Payments"],
      ["inventory", "Inventory"],
      ["reports", "Reports"],
      ["queue", "Waiting Queue"],
    ]) {
      await page.goto(base + "/#/" + route);
      await page.getByRole("heading", { name: title, exact: true }).waitFor();
      assert.equal(
        await page
          .getByRole("heading", { name: "Unable to load this screen" })
          .count(),
        0,
      );
    }
    await page.goto(base + "/#/bookings");
    await page.getByRole("button", { name: "+ New booking" }).click();
    await page
      .getByLabel("Vehicle", { exact: true })
      .selectOption({ label: "TEST101 · Integration Customer" });
    await page
      .getByLabel("Assigned employee", { exact: true })
      .selectOption({ label: "staff" });
    await page
      .getByLabel("Choose service", { exact: true })
      .selectOption(String(serviceId));
    await page
      .getByRole("button", { name: "Add service", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Save changes", exact: true })
      .click();
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    await page.goto(base + "/#/queue");
    await page
      .getByRole("button", { name: "Add to queue", exact: true })
      .click();
    await page.getByLabel("Pending booking").waitFor();
    const options = await page
      .getByLabel("Pending booking")
      .locator("option")
      .all();
    const lastValue = await options.at(-1).getAttribute("value");
    await page.getByLabel("Pending booking").selectOption(lastValue);
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Add to queue", exact: true })
      .click();
    await page.getByText("Next job", { exact: true }).waitFor();
    await page.reload();
    await page.getByText("Next job", { exact: true }).waitFor();
    await page
      .getByRole("button", { name: "Start next job", exact: true })
      .click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Start job", exact: true })
      .click();
    await page.getByText("No jobs waiting", { exact: true }).waitFor();
    await page.goto(base + "/#/bookings/" + lastValue);
    await page
      .getByRole("button", { name: "Complete job", exact: true })
      .click();
    await page.getByRole("button", { name: "Confirm status" }).click();
    await page.getByText("Job complete.", { exact: false }).waitFor();
    await page.goto(base + "/#/invoices");
    await page
      .getByRole("row")
      .filter({ has: page.getByText("#" + lastValue, { exact: true }) })
      .getByRole("button", { name: "Issue invoice" })
      .click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Issue invoice", exact: true })
      .click();
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    await page.goto(base + "/#/invoices/" + lastValue);
    for (const amount of ["1000", "8000"]) {
      await page
        .getByRole("button", { name: "Record payment", exact: true })
        .click();
      await page.getByLabel("Amount (PKR)").fill(amount);
      await page
        .getByRole("dialog")
        .getByRole("button", { name: "Record payment", exact: true })
        .click();
      await page.getByRole("dialog").waitFor({ state: "hidden" });
    }
    await page.getByText(/Outstanding.*0.00/).waitFor();
    assert.equal(
      await page
        .getByText("DEMO INVOICE · SYNTHETIC DATA", { exact: true })
        .count(),
      0,
    );
    await page.emulateMedia({ media: "print" });
    assert.equal(await page.locator(".sidebar").isVisible(), false);
    await page.emulateMedia({ media: "screen" });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(base + "/#/dashboard");
    await page
      .getByRole("heading", { name: "Your station, at a glance" })
      .waitFor();
    const layout = await page.evaluate(() => ({
      width: innerWidth,
      scrollWidth: document.documentElement.scrollWidth,
      overflowing: [...document.querySelectorAll("main *")]
        .filter((el) => el.getBoundingClientRect().right > innerWidth)
        .map((el) => ({
          tag: el.tagName,
          class: el.className,
          width: el.getBoundingClientRect().width,
        }))
        .slice(0, 15),
    }));
    assert(layout.scrollWidth <= layout.width, JSON.stringify(layout));
    assert.deepEqual(errors, []);
    console.log(
      "PASS: real API Chrome screens, booking, persistent queue, invoice, partial/full payment, print and mobile.",
    );
  } finally {
    await browser.close();
  }
}
