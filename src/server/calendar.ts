import type { SupabaseClient } from "@supabase/supabase-js";
import { isAllowedFeedUrl, type CalendarEvent } from "@/data/calendar";
import { parseIcs } from "./ical";
import { applyServerAction } from "./water";

/** How far ahead to read the calendar: enough for exam season. */
const DAYS_AHEAD = 90;
const MAX_BYTES = 5_000_000;
/** Feeds are refreshed by the scheduled tick at most this often. */
export const REFRESH_MINUTES = 60;

async function fetchFeed(url: string): Promise<string> {
  if (!isAllowedFeedUrl(url)) throw new Error("not a Google Calendar secret iCal address");
  const res = await fetch(url, {
    signal: AbortSignal.timeout(8000),
    redirect: "error", // a redirect could lead anywhere
    headers: { accept: "text/calendar" },
  });
  if (res.status === 404) throw new Error("not found: the address may have been reset in Google Calendar");
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const text = await res.text();
  if (text.length > MAX_BYTES) throw new Error("calendar too large");
  if (!text.startsWith("BEGIN:VCALENDAR")) throw new Error("not an iCal file");
  return text;
}

export interface RefreshResult {
  feeds: { label: string; ok: boolean; error?: string }[];
  events: number;
  /** False when a feed failed: the previous events are kept rather than half-replaced. */
  applied: boolean;
}

/**
 * Fetch all of a user's feeds, parse the next 90 days and store the events
 * in the state document (only if they changed). Feed status goes to the
 * feeds table, so a refresh that finds nothing new causes no sync traffic.
 */
export async function refreshCalendar(
  sb: SupabaseClient,
  userId: string,
  now = Date.now(),
): Promise<RefreshResult> {
  const { data: feeds, error } = await sb
    .from("calendar_feeds")
    .select("id, label, url")
    .eq("user_id", userId);
  if (error) throw error;

  if (!feeds?.length) {
    await applyServerAction(sb, userId, { type: "setCalendar", calendar: null });
    return { feeds: [], events: 0, applied: true };
  }

  const from = new Date(now - 86_400_000);
  const to = new Date(now + DAYS_AHEAD * 86_400_000);
  const events: CalendarEvent[] = [];
  const status: RefreshResult["feeds"] = [];

  for (const f of feeds) {
    try {
      events.push(...parseIcs(await fetchFeed(f.url), from, to));
      status.push({ label: f.label, ok: true });
      await sb
        .from("calendar_feeds")
        .update({ last_fetched_at: new Date(now).toISOString(), last_error: null })
        .eq("id", f.id);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      status.push({ label: f.label, ok: false, error: message });
      await sb
        .from("calendar_feeds")
        .update({ last_fetched_at: new Date(now).toISOString(), last_error: message })
        .eq("id", f.id);
    }
  }

  const applied = status.every((s) => s.ok);
  if (applied) {
    events.sort((a, b) => a.start.localeCompare(b.start));
    await applyServerAction(sb, userId, {
      type: "setCalendar",
      calendar: { events, updatedAt: new Date(now).toISOString() },
    });
  }
  return { feeds: status, events: events.length, applied };
}

/** Users whose feeds haven't been fetched in the last hour. */
export async function usersDueForRefresh(sb: SupabaseClient, now = Date.now()): Promise<string[]> {
  const { data, error } = await sb.from("calendar_feeds").select("user_id, last_fetched_at");
  if (error) throw error;
  const cutoff = now - REFRESH_MINUTES * 60_000;
  const due = new Set<string>();
  for (const f of data ?? []) {
    if (!f.last_fetched_at || Date.parse(f.last_fetched_at) < cutoff) due.add(f.user_id);
  }
  return [...due];
}
