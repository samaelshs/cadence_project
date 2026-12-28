import type { SupabaseClient } from "@supabase/supabase-js";
import type { ISODateTime } from "@/domain/types";
import { leaveRequestUrl, leaveRingToSend, testRing, type LeaveRing } from "@/data/leave";
import type { AppState } from "@/data/state";
import { BlockerError, callWebhook, isMissingTable } from "./blocker";

/**
 * Server side of the leave alarms (ADR 0022). They share the phone blocker's
 * saved webhook address but nothing else: this only ever reads that row. Its
 * `last_error` and `last_plan` decide when block times are sent again, so a
 * leave alarm must not touch them.
 */

/** The user's webhook address, whether or not app blocking is on. Never put it in a log or a response. */
async function webhookAddress(sb: SupabaseClient, userId: string): Promise<string | null> {
  const { data, error } = await sb.from("phone_blocker").select("url").eq("user_id", userId).maybeSingle();
  if (error) throw error;
  return data?.url ?? null;
}

const send = (url: string, ring: LeaveRing, timeZone: string) =>
  callWebhook(url, (webhook) => leaveRequestUrl(webhook, ring, Date.now(), timeZone));

async function sendLeaveAlarm(sb: SupabaseClient, userId: string, state: AppState, instant: ISODateTime) {
  const ring = leaveRingToSend(state, instant);
  if (!ring) return;
  const url = await webhookAddress(sb, userId);
  if (!url) return;
  const error = await send(url, ring, state.settings.timeZone);
  // Nothing to record: the next tick sends it again anyway.
  if (error) console.error("leave alarm not sent:", error);
}

/**
 * The tick's leave step: send each user's next ring if it's at most an hour
 * away. Sent on every tick until it has rung, because MacroDroid's server
 * accepting it doesn't prove the phone got it; the phone ignores a ring it has
 * already handled. Never throws.
 */
export async function sendLeaveAlarms(
  sb: SupabaseClient,
  docs: { user_id: string; state: AppState }[],
  instant: ISODateTime,
): Promise<void> {
  await Promise.all(
    docs.map((d) =>
      sendLeaveAlarm(sb, d.user_id, d.state, instant).catch((e) => {
        // Quiet until migration 0007 has been run. Only the message: details can quote the row.
        if (!isMissingTable(e)) console.error("leave alarm skipped", (e as { message?: string })?.message);
      }),
    ),
  );
}

/** "Test alarm": a ring a few minutes ahead, whatever the settings. Returns when it should ring. */
export async function sendTestAlarm(sb: SupabaseClient, userId: string): Promise<{ ringAt: ISODateTime }> {
  const url = await webhookAddress(sb, userId);
  if (!url) throw new BlockerError("Save the webhook address first.", 400);
  const { data, error } = await sb.from("app_state").select("state").eq("user_id", userId).maybeSingle();
  if (error) throw error;
  if (!data) throw new BlockerError("There's no data for this account.", 404);
  const ring = testRing(new Date().toISOString());
  const failed = await send(url, ring, (data.state as AppState).settings.timeZone);
  if (failed) throw new BlockerError(failed, 502);
  return { ringAt: new Date(ring.ringAt).toISOString() };
}
