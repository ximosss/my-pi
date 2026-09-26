import type { ScheduleTiming } from "./types";

const TIME_PATTERN = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const WEEKDAYS: Record<string, number> = {
  Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6,
};

export function isValidTimeZone(timezone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone }).format();
    return true;
  } catch {
    return false;
  }
}

export function validateScheduleTiming(value: unknown): ScheduleTiming {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Schedule is required");
  const timing = value as Record<string, unknown>;
  if (timing.kind !== "daily" && timing.kind !== "weekly") throw new Error("Repeat must be daily or weekly");
  if (typeof timing.time !== "string" || !TIME_PATTERN.test(timing.time)) throw new Error("Time must use HH:mm");
  if (typeof timing.timezone !== "string" || !isValidTimeZone(timing.timezone)) throw new Error("Invalid timezone");
  if (timing.kind === "weekly" && (!Number.isInteger(timing.dayOfWeek) || Number(timing.dayOfWeek) < 0 || Number(timing.dayOfWeek) > 6)) {
    throw new Error("Weekly schedules require a weekday");
  }
  return {
    kind: timing.kind,
    time: timing.time,
    timezone: timing.timezone,
    ...(timing.kind === "weekly" ? { dayOfWeek: Number(timing.dayOfWeek) } : {}),
  };
}

/**
 * Find the next matching wall-clock minute. Scanning UTC minutes is deliberately
 * simple and makes daylight-saving gaps/offsets follow Intl rather than custom
 * timezone arithmetic. The bounded eight-day scan is tiny for daily/weekly jobs.
 */
export function nextScheduledAt(timing: ScheduleTiming, after: Date): Date {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: timing.timezone,
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
    weekday: "short",
  });
  const [wantedHour, wantedMinute] = timing.time.split(":").map(Number);
  let cursor = Math.floor(after.getTime() / 60_000) * 60_000 + 60_000;
  const end = cursor + 8 * 24 * 60 * 60_000;

  while (cursor <= end) {
    const parts = Object.fromEntries(formatter.formatToParts(new Date(cursor)).map((part) => [part.type, part.value]));
    const hour = Number(parts.hour) % 24;
    const minute = Number(parts.minute);
    const weekday = WEEKDAYS[parts.weekday];
    if (hour === wantedHour && minute === wantedMinute && (timing.kind === "daily" || weekday === timing.dayOfWeek)) {
      return new Date(cursor);
    }
    cursor += 60_000;
  }
  throw new Error("Unable to calculate the next scheduled run");
}

export function describeTiming(timing: ScheduleTiming): string {
  return timing.kind === "daily"
    ? `Daily at ${timing.time}`
    : `Weekly on ${["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][timing.dayOfWeek ?? 0]} at ${timing.time}`;
}
