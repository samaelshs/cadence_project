"use client";

import { isAllowedFeedUrl } from "./calendar";
import { getSupabase } from "./supabase";

export interface FeedRow {
  id: string;
  label: string;
  last_fetched_at: string | null;
  last_error: string | null;
}

function client() {
  const sb = getSupabase();
  if (!sb) throw new Error("Sync isn't configured on this deployment");
  return sb;
}

/** The user's feeds. The secret address itself isn't fetched back. */
export async function listFeeds(): Promise<FeedRow[]> {
  const { data, error } = await client()
    .from("calendar_feeds")
    .select("id, label, last_fetched_at, last_error")
    .order("created_at");
  if (error) throw error;
  return data ?? [];
}

export async function addFeed(label: string, url: string): Promise<void> {
  if (!isAllowedFeedUrl(url)) {
    throw new Error(
      'Paste the "Secret address in iCal format" from Google Calendar (starts with https://calendar.google.com/calendar/ical/).',
    );
  }
  const { error } = await client()
    .from("calendar_feeds")
    .insert({ label: label.trim() || "Calendar", url: url.trim() });
  if (error) throw error;
}

export async function removeFeed(id: string): Promise<void> {
  const { error } = await client().from("calendar_feeds").delete().eq("id", id);
  if (error) throw error;
}

/** Ask the server to fetch the feeds now. Events arrive with the next sync. */
export async function refreshNow(): Promise<{
  feeds: { label: string; ok: boolean; error?: string }[];
  events: number;
  applied: boolean;
}> {
  const token = (await client().auth.getSession()).data.session?.access_token;
  if (!token) throw new Error("Sign in first");
  const res = await fetch("/api/calendar/refresh", {
    method: "POST",
    headers: { authorization: `Bearer ${token}` },
  });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
  return body;
}
