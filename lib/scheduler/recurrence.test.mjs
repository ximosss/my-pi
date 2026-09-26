import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const { nextScheduledAt, validateScheduleTiming } = await createJiti(import.meta.url).import("./recurrence.ts");

test("daily schedule follows its IANA timezone", () => {
  const next = nextScheduledAt(
    { kind: "daily", time: "08:30", timezone: "Asia/Shanghai" },
    new Date("2026-03-01T00:31:00.000Z"),
  );
  assert.equal(next.toISOString(), "2026-03-02T00:30:00.000Z");
});

test("weekly schedule selects the requested local weekday", () => {
  const next = nextScheduledAt(
    { kind: "weekly", dayOfWeek: 1, time: "09:00", timezone: "America/Los_Angeles" },
    new Date("2026-03-06T20:00:00.000Z"),
  );
  assert.equal(next.toISOString(), "2026-03-09T16:00:00.000Z");
});

test("schedule validation rejects invalid wall-clock values", () => {
  assert.throws(() => validateScheduleTiming({ kind: "daily", time: "25:00", timezone: "UTC" }), /HH:mm/);
  assert.throws(() => validateScheduleTiming({ kind: "weekly", time: "08:00", timezone: "UTC" }), /weekday/);
  assert.throws(() => validateScheduleTiming({ kind: "daily", time: "08:00", timezone: "Mars\/Base" }), /timezone/);
});
