import { Router } from "express";
import { allow } from "../middleware/auth.js";
import { dateRange, fail, transaction } from "../services/operations.js";
export const reports = Router();
const paidJoin =
  "LEFT JOIN (SELECT BookingID,SUM(Amount) PaidAmount FROM Payment WHERE PaymentStatus='Paid' GROUP BY BookingID) p ON p.BookingID=b.BookingID";
reports.get(
  "/reports/:type",
  allow("Administrator", "Manager"),
  async (req, res) => {
    const type = req.params.type,
      range = dateRange(req.query);
    const params = [];
    function dates(column) {
      let sql = "";
      if (range.from) {
        sql += ` AND ${column}>=?`;
        params.push(range.from);
      }
      if (range.to) {
        sql += ` AND ${column}<?`;
        params.push(range.to);
      }
      return sql;
    }
    let sql, meaning;
    if (["bookings", "completed"].includes(type)) {
      sql =
        "SELECT b.BookingID Booking,b.BookingDate Date,v.RegistrationNo Vehicle,b.Status,COALESCE(e.FullName,'Unassigned') Employee FROM Booking b JOIN Vehicle v ON v.VehicleID=b.VehicleID LEFT JOIN Employee e ON e.EmployeeID=b.AssignedEmployeeID WHERE 1=1" +
        dates("b.BookingDate");
      if (type === "completed") sql += " AND b.Status='Completed'";
      if (req.query.status) {
        if (
          !["Pending", "In Progress", "Completed", "Cancelled"].includes(
            req.query.status,
          )
        )
          fail("Invalid status");
        sql += " AND b.Status=?";
        params.push(req.query.status);
      }
      sql += " ORDER BY b.BookingDate,b.BookingID";
      meaning = "BookingDate in Asia/Karachi";
    } else if (["invoiced", "outstanding"].includes(type)) {
      sql =
        `SELECT b.InvoiceNumber Invoice,b.InvoiceDate Issued,b.TotalAmount InvoicedPKR,(b.TotalAmount-COALESCE(p.PaidAmount,0)) OutstandingPKR FROM Booking b ${paidJoin} WHERE b.InvoiceNumber IS NOT NULL` +
        dates("b.InvoiceDate");
      if (type === "outstanding")
        sql += " AND b.TotalAmount>COALESCE(p.PaidAmount,0)";
      sql += " ORDER BY b.InvoiceDate,b.BookingID";
      meaning = "InvoiceDate in Asia/Karachi; outstanding balance as of now";
    } else if (type === "collections") {
      sql =
        "SELECT PaymentID Payment,PaymentDate Date,PaymentMethod Method,Amount CollectedPKR FROM Payment WHERE PaymentStatus='Paid'" +
        dates("PaymentDate") +
        " ORDER BY PaymentDate,PaymentID";
      meaning = "PaymentDate in Asia/Karachi; Paid records only";
    } else if (type === "popular") {
      sql =
        "SELECT s.ServiceName Service,SUM(bs.Quantity) Quantity FROM Booking b JOIN BookingService bs ON bs.BookingID=b.BookingID JOIN Service s ON s.ServiceID=bs.ServiceID WHERE b.Status='Completed'" +
        dates("b.BookingDate") +
        " GROUP BY s.ServiceID,s.ServiceName ORDER BY Quantity DESC,s.ServiceID";
      meaning = "BookingDate in Asia/Karachi; completed service quantities";
    } else if (type === "employee") {
      sql =
        "SELECT e.FullName Employee,COALESCE(j.CompletedJobs,0) CompletedJobs FROM Employee e LEFT JOIN (SELECT AssignedEmployeeID,COUNT(*) CompletedJobs FROM Booking WHERE Status='Completed'";
      params.length = 0;
      sql +=
        dates("BookingDate") +
        " GROUP BY AssignedEmployeeID) j ON j.AssignedEmployeeID=e.EmployeeID ORDER BY e.EmployeeID";
      meaning = "BookingDate in Asia/Karachi; completed-job counts";
    } else if (["inventory", "low"].includes(type)) {
      sql =
        "SELECT ItemName Item,QuantityAvailable Quantity,Unit,ReorderLevel,UnitCost UnitCostPKR FROM Inventory WHERE IsActive=1" +
        (type === "low" ? " AND QuantityAvailable<=ReorderLevel" : "") +
        " ORDER BY ItemName,InventoryID";
      meaning = "Current inventory snapshot; dates do not apply";
    } else fail("Report not found", 404);
    const result = await transaction(async (c) => {
      const [rows] = await c.execute(sql, params);
      return rows;
    });
    const totals = {};
    for (const field of ["InvoicedPKR", "CollectedPKR", "OutstandingPKR"]) {
      if (!result.some((r) => r[field] !== undefined)) continue;
      const value = result.reduce((sum, r) => {
        const [a, b = ""] = String(r[field] || "0").split(".");
        return sum + BigInt(a) * 100n + BigInt(b.padEnd(2, "0"));
      }, 0n);
      totals[field] =
        (value / 100n).toString() +
        "." +
        (value % 100n).toString().padStart(2, "0");
    }
    res.json({
      data: result,
      totals,
      meaning,
      timeZone: "Asia/Karachi",
      from: req.query.from || null,
      to: req.query.to || null,
    });
  },
);
reports.get(
  "/dashboard",
  allow("Administrator", "Receptionist", "Cashier", "Manager"),
  async (req, res) =>
    res.json(
      await transaction(async (c) => {
        const [counts] = await c.query(
          "SELECT Status,COUNT(*) Count FROM Booking GROUP BY Status",
        );
        const [recent] = await c.query(
          "SELECT b.BookingID,b.BookingDate,b.Status,v.RegistrationNo FROM Booking b JOIN Vehicle v ON v.VehicleID=b.VehicleID ORDER BY b.BookingDate DESC,b.BookingID DESC LIMIT 8",
        );
        const result = {
          statuses: counts,
          recent,
          total: counts.reduce((n, r) => n + Number(r.Count), 0),
          completed: Number(
            counts.find((r) => r.Status === "Completed")?.Count || 0,
          ),
        };
        if (
          ["Administrator", "Manager", "Cashier"].includes(req.user.AccessRole)
        ) {
          const [totals] = await c.query(
            `SELECT COALESCE(SUM(b.TotalAmount),0) invoiced,COALESCE(SUM(COALESCE(p.PaidAmount,0)),0) collected,COALESCE(SUM(b.TotalAmount-COALESCE(p.PaidAmount,0)),0) outstanding FROM Booking b ${paidJoin} WHERE b.InvoiceNumber IS NOT NULL`,
          );
          Object.assign(result, totals[0]);
        }
        if (["Administrator", "Manager"].includes(req.user.AccessRole)) {
          const [items] = await c.query(
            "SELECT InventoryID,ItemName,QuantityAvailable,Unit,ReorderLevel FROM Inventory WHERE IsActive=1 AND QuantityAvailable<=ReorderLevel ORDER BY ItemName",
          );
          result.lowStock = items;
        }
        return result;
      }),
    ),
);
