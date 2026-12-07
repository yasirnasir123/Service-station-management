import { chromium } from "@playwright/test";
import assert from "node:assert/strict";
const browser = await chromium.launch({ channel: "chrome", headless: true });
const page = await browser.newPage();
page.setDefaultTimeout(10000);
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
let fail = false;
const data = {
  customers: [
    {
      CustomerID: 901,
      FullName: "API CUSTOMER",
      Phone: "03000000000",
      IsActive: 1,
    },
  ],
  vehicles: [
    { VehicleID: 901, CustomerID: 901, RegistrationNo: "API901", IsActive: 1 },
  ],
  employees: [{ EmployeeID: 901, FullName: "API Staff", IsActive: 1 }],
  services: [
    {
      ServiceID: 901,
      ServiceName: "API Wash",
      Price: "1200.00",
      EstimatedDuration: 30,
      IsActive: 1,
    },
  ],
  bookings: [
    {
      BookingID: 901,
      VehicleID: 901,
      AssignedEmployeeID: 901,
      BookingDate: "2026-12-07T04:00:00Z",
      Status: "Pending",
      lines: [{ ServiceID: 901, Quantity: 1, AgreedPrice: "1200.00" }],
    },
  ],
  payments: [],
  inventory: [],
};
try {
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    let response,
      status = 200;
    if (path === "/api/auth/login") response = { ok: true };
    else if (path === "/api/auth/me")
      response = {
        user: {
          EmployeeID: 901,
          FullName: "API Admin",
          AccessRole: "Administrator",
        },
        csrf: "test-csrf",
      };
    else if (path === "/api/dashboard")
      response = {
        total: 1,
        completed: 0,
        statuses: [{ Status: "Pending", Count: 1 }],
        recent: [],
        invoiced: "0.00",
        collected: "0.00",
        outstanding: "0.00",
        lowStock: [],
      };
    else if (path === "/api/workspace") response = data;
    else if (path === "/api/queue") response = { ids: [901], length: 1 };
    else if (path === "/api/customers")
      response = { data: data.customers, total: 1 };
    else {
      status = 404;
      response = { error: "Not found" };
    }
    if (fail && ["/api/workspace", "/api/customers"].includes(path)) {
      status = 503;
      response = { error: "Test database unavailable" };
    }
    await route.fulfill({
      status,
      contentType: "application/json",
      body: JSON.stringify(response),
    });
  });
  await page.goto("http://localhost:3000");
  await page.getByLabel("Username", { exact: true }).fill("admin");
  await page.getByLabel("Password", { exact: true }).fill("stub-password");
  await page.getByRole("button", { name: "Sign in to API mode" }).click();
  await page
    .getByRole("heading", { name: "Your station, at a glance" })
    .waitFor();
  await page.goto("http://localhost:3000/#/customers");
  await page.getByText("API CUSTOMER", { exact: true }).waitFor();
  assert.equal(await page.getByText("Ahmed Khan", { exact: true }).count(), 0);
  await page.goto("http://localhost:3000/#/bookings");
  await page.getByText("API901", { exact: true }).waitFor();
  assert.equal(await page.getByText("Ahmed Khan", { exact: true }).count(), 0);
  await page.goto("http://localhost:3000/#/queue");
  await page.getByText("API901", { exact: true }).waitFor();
  fail = true;
  await page.goto("http://localhost:3000/#/bookings");
  await page
    .getByRole("heading", { name: "Unable to load this screen" })
    .waitFor();
  assert.equal(await page.getByText("Ahmed Khan", { exact: true }).count(), 0);
  assert.deepEqual(errors, []);
  console.log(
    "PASS: API bookings and queue use database responses; failed API requests do not fall back to demo. HTTP stubs, not MySQL.",
  );
} finally {
  await browser.close();
}
