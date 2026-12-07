import test from "node:test";
import assert from "node:assert/strict";
import {
  amount,
  decimal,
  dateRange,
  timestamp,
  total,
} from "../services/operations.js";
test("operational decimals and Karachi date boundaries", () => {
  assert.equal(amount("0.10") + amount("0.20"), 30);
  assert.equal(decimal(amount("4.125", 3), 3), "4.125");
  for (const v of ["-1", "1e3", "1.234", "Infinity"])
    assert.throws(() => amount(v));
  assert.throws(() => total([{ Quantity: 999, AgreedPrice: "99999999.99" }]));
  const r = dateRange({ from: "2026-12-07", to: "2026-12-07" });
  assert.equal(r.from.toISOString(), "2026-12-06T19:00:00.000Z");
  assert.equal(r.to.toISOString(), "2026-12-07T19:00:00.000Z");
  assert.throws(() => dateRange({ from: "2026-02-30" }));
  assert.throws(() => dateRange({ from: "2026-12-08", to: "2026-12-07" }));
  assert.throws(() => timestamp("2026-12-07T09:00"));
});
