import type { CapacityConfig, EnergyWindow, ISODate } from "@/domain/types";

/**
 * Calendar maths on plain "YYYY-MM-DD" strings.
 * Dates are treated as whole local days; we do the arithmetic in UTC so
 * daylight-saving changes can never shift a day.
 */

const DAY_MS = 86_400_000;

function toUTC(date: ISODate): number {
  const [y, m, d] = date.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
}

function fromUTC(ms: number): ISODate {
  return new Date(ms).toISOString().slice(0, 10);
}

export function addDays(date: ISODate, days: number): ISODate {
  return fromUTC(toUTC(date) + days * DAY_MS);
}

/** Whole days from a to b (b − a). */
export function daysBetween(a: ISODate, b: ISODate): number {
  return Math.round((toUTC(b) - toUTC(a)) / DAY_MS);
}

/** 0 = Sunday … 6 = Saturday. */
export function weekday(date: ISODate): number {
  return new Date(toUTC(date)).getUTCDay();
}

/** Productive hours available on one date. */
export function capacityOn(config: CapacityConfig, date: ISODate): number {
  return config.overrides[date] ?? config.weekday[weekday(date)];
}

/** Productive hours from `from` to `to`, both days included. 0 if to < from. */
export function capacityBetween(
  config: CapacityConfig,
  from: ISODate,
  to: ISODate,
): number {
  let total = 0;
  for (let d = from; d <= to; d = addDays(d, 1)) total += capacityOn(config, d);
  return total;
}

/** "HH:MM" → minutes since midnight. */
export function parseClock(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

/** Sleep / quiet hours: no work allowed and not marked awake. */
export const isSleep = (w: EnergyWindow) => w.allowed.length === 0 && !w.awake;

/** The energy window containing `minutes` (since local midnight), if any. */
export function currentWindow(
  windows: EnergyWindow[],
  minutes: number,
): EnergyWindow | undefined {
  return windows.find((w) => {
    const start = parseClock(w.start);
    const end = parseClock(w.end);
    return start <= end
      ? minutes >= start && minutes < end
      : minutes >= start || minutes < end; // crosses midnight
  });
}

/**
 * Local date and minutes-since-midnight for an instant in a time zone,
 * e.g. toLocal(new Date(), "Europe/Athens").
 */
export function toLocal(
  instant: Date,
  timeZone: string,
): { date: ISODate; minutes: number } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(instant);
  const get = (t: string) => parts.find((p) => p.type === t)!.value;
  return {
    date: `${get("year")}-${get("month")}-${get("day")}`,
    minutes: Number(get("hour")) * 60 + Number(get("minute")),
  };
}
