import { readFile, readdir } from "node:fs/promises";
import { pool } from "../backend/config/database.js";
try {
  const [versionRows] = await pool.query("SELECT VERSION() version");
  const version = versionRows[0].version;
  const [major, minor, patch] = version.split(".").map(Number);
  if (
    /MariaDB/i.test(version) ||
    major < 8 ||
    (major === 8 && minor === 0 && patch < 16)
  )
    throw Error(
      "MySQL 8.0.16 or later is required; XAMPP/MariaDB is not used.",
    );
  for (const file of (await readdir("database/migrations"))
    .filter((f) => f.endsWith(".sql"))
    .sort()) {
    const sql = await readFile("database/migrations/" + file, "utf8");
    for (const statement of sql.split(";").filter((s) => s.trim()))
      await pool.query(statement);
    console.log("Applied", file);
  }
  const [tables] = await pool.query("SHOW TABLES");
  const names = tables
    .map((row) => String(Object.values(row)[0]).toLowerCase())
    .sort();
  const expected = [
    "Booking",
    "BookingService",
    "Customer",
    "Employee",
    "Inventory",
    "Payment",
    "Service",
    "Vehicle",
  ]
    .map((name) => name.toLowerCase())
    .sort();
  if (JSON.stringify(names) !== JSON.stringify(expected))
    throw Error(
      "Schema must contain exactly the eight application tables. No data was removed.",
    );
  console.log("Verified eight application tables on MySQL " + version);
} finally {
  await pool.end();
}
