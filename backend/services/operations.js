import { pool } from "../config/database.js";
export function fail(message, status = 422) {
  const e = new Error(message);
  e.status = status;
  throw e;
}
export function id(value) {
  if (
    !["string", "number"].includes(typeof value) ||
    !/^\d+$/.test(String(value))
  )
    fail("Invalid record ID");
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 1 || n > 4294967295)
    fail("Invalid record ID");
  return n;
}
export function text(value, max, required = false) {
  if (value == null || value === "") {
    if (required) fail("Required text is missing");
    return null;
  }
  if (typeof value !== "string" || !value.trim() || value.trim().length > max)
    fail("Invalid text value");
  return value.trim();
}
export function amount(value, scale = 2) {
  const s = String(value);
  if (!new RegExp("^\\d{1,8}(\\.\\d{1," + scale + "})?$").test(s))
    fail("Invalid nonnegative decimal amount");
  const [a, b = ""] = s.split(".");
  return Number(a) * 10 ** scale + Number(b.padEnd(scale, "0"));
}
export const decimal = (value, scale = 2) =>
  (value / 10 ** scale).toFixed(scale);
export function total(lines) {
  const sum = lines.reduce((n, l) => n + amount(l.AgreedPrice) * l.Quantity, 0);
  if (!Number.isSafeInteger(sum) || sum > 9999999999)
    fail("Booking total exceeds the supported amount");
  return sum;
}
export function timestamp(value) {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/.test(
      value,
    ) ||
    !Number.isFinite(Date.parse(value))
  )
    fail("Date must be an ISO timestamp with timezone");
  const [year, month, day] = value.slice(0, 10).split("-").map(Number);
  if (
    new Date(Date.UTC(year, month - 1, day)).toISOString().slice(0, 10) !==
    value.slice(0, 10)
  )
    fail("Invalid calendar date");
  const d = new Date(value);
  if (d.getUTCFullYear() < 2000 || d.getUTCFullYear() > 2100)
    fail("Date outside supported range");
  return d;
}
export function dateRange(query) {
  const boundary = (v) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) fail("Use YYYY-MM-DD dates");
    const d = new Date(v + "T00:00:00+05:00");
    if (
      !Number.isFinite(+d) ||
      new Date(+d + 5 * 3600000).toISOString().slice(0, 10) !== v
    )
      fail("Invalid date");
    return d;
  };
  const from = query.from ? boundary(query.from) : null;
  const end = query.to ? boundary(query.to) : null;
  if (from && end && from > end) fail("From date must be before To date");
  return { from, to: end ? new Date(+end + 86400000) : null };
}
export async function transaction(fn) {
  const c = await pool.getConnection();
  try {
    await c.beginTransaction();
    const result = await fn(c);
    await c.commit();
    return result;
  } catch (e) {
    await c.rollback();
    throw e;
  } finally {
    c.release();
  }
}
export async function bookingLock(c, bookingId) {
  const [rows] = await c.execute(
    "SELECT * FROM Booking WHERE BookingID=? FOR UPDATE",
    [id(bookingId)],
  );
  if (!rows[0]) fail("Booking not found", 404);
  return rows[0];
}
export async function balance(c, b) {
  const [rows] = await c.execute(
    "SELECT COALESCE(SUM(Amount),0) PaidAmount FROM Payment WHERE BookingID=? AND PaymentStatus='Paid'",
    [b.BookingID],
  );
  return amount(b.TotalAmount) - amount(rows[0].PaidAmount);
}
export function pageArgs(q, columns, fallback) {
  const page = Math.max(1, Math.min(100000, parseInt(q.page) || 1)),
    limit = Math.max(1, Math.min(100, parseInt(q.limit) || 10));
  const sort = columns.includes(q.sort) ? q.sort : fallback;
  return {
    page,
    limit,
    order: "`" + sort + "` " + (q.direction === "desc" ? "DESC" : "ASC"),
    offset: (page - 1) * limit,
  };
}
