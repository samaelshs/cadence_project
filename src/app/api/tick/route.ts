import { after } from "next/server";
import { buildCard, CARD_TAG } from "@/data/card";
import { dueReminders } from "@/data/reminders";
import type { AppState } from "@/data/state";
import { cardChange } from "@/server/card";
import { adminClient, bearerMatches, sendToUser } from "@/server/push";
import { refreshCalendar, usersDueForRefresh } from "@/server/calendar";
import { signDoseToken, signWaterToken } from "@/server/water";
import { takeSnapshots } from "@/server/snapshots";
import { syncAllBlockers } from "@/server/blocker";
import { sendLeaveAlarms } from "@/server/leave";

/** Calendar refreshes can take a few seconds per feed. */
export const maxDuration = 60;

/**
 * Called every 15 minutes by Supabase (pg_cron + pg_net, see
 * supabase/schedule.sql). For each user: send the summary card if its text
 * changed, then the reminders that are due, by the same rules the app uses,
 * and log them so each fires once.
 */
export async function POST(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || !bearerMatches(request.headers.get("authorization"), secret)) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }

  try {
    return Response.json(await tick());
  } catch (e) {
    // Readable in Supabase: select content from net._http_response
    return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}

async function tick() {
  const sb = adminClient();
  const instant = new Date().toISOString();
  const { data: docs, error } = await sb.from("app_state").select("user_id, rev, state");
  if (error) throw error;

  // Leave alarms for the phone (ADR 0022), before anything slow. Not awaited:
  // they run alongside the rest and `after` keeps the function alive for them,
  // so they can't delay or fail the tick. Does nothing before migration 0007.
  after(
    sendLeaveAlarms(
      sb,
      (docs ?? []).map((d) => ({ user_id: d.user_id, state: d.state as AppState })),
      instant,
    ),
  );

  // Forget sent reminders after two weeks (an unresolved chase re-fires then).
  await sb
    .from("reminder_log")
    .delete()
    .lt("sent_at", new Date(Date.now() - 14 * 86_400_000).toISOString());

  let sent = 0;
  const ran: { user_id: string; ran_at: string; sent: number }[] = [];
  for (const doc of docs ?? []) {
    let userSent = 0;
    const { data: log } = await sb.from("reminder_log").select("key, sent_at").eq("user_id", doc.user_id);
    const state = doc.state as AppState;
    const due = dueReminders(state, instant, new Set((log ?? []).map((l) => l.key)));

    // The summary card first (ADR 0021): silent, and only when its text changed.
    const card = buildCard(state, instant);
    const change = cardChange(card, log ?? []);
    if (card && change) {
      const result = await sendToUser(sb, doc.user_id, { ...card, sentAt: instant, tag: CARD_TAG, silent: true });
      // Not delivered anywhere: not logged, so the next tick tries again.
      if (result.sent > 0) {
        await sb.from("reminder_log").upsert({ user_id: doc.user_id, key: change.key, sent_at: instant });
        if (change.old.length)
          await sb.from("reminder_log").delete().eq("user_id", doc.user_id).in("key", change.old);
        sent += result.sent;
        userSent += result.sent;
      }
    }

    for (const r of due) {
      const result = await sendToUser(sb, doc.user_id, {
        title: r.title,
        body: r.body,
        key: r.key,
        sentAt: instant, // when the state behind this reminder was read
        tag: r.water ? "water" : (r.tag ?? r.key), // a newer nudge of the same kind replaces the old one
        url: r.url,
        urgent: r.urgent,
        silent: r.silent,
        water: r.water && {
          key: r.key,
          glassMl: r.water.glassMl,
          token: signWaterToken(process.env.CRON_SECRET!, { u: doc.user_id, k: r.key, g: r.water.glassMl }),
        },
        dose: r.dose && {
          token: signDoseToken(process.env.CRON_SECRET!, { u: doc.user_id, ids: r.dose.ids, d: r.dose.date }),
          ids: r.dose.ids,
          date: r.dose.date,
        },
        overrun: r.overrun,
        deadlines: r.deadlines,
        rest: r.rest,
      });
      if (result.devices === 0) break; // nobody to tell: don't log, try again later
      await sb.from("reminder_log").insert({ user_id: doc.user_id, key: r.key });
      sent += result.sent;
      userSent += result.sent;
    }
    ran.push({ user_id: doc.user_id, ran_at: instant, sent: userSent });
  }

  // "Reminders last ran at…" in the app. Never fails the tick (e.g. before
  // migration 0005 has been run).
  if (ran.length) {
    const { error: statusError } = await sb.from("tick_status").upsert(ran);
    if (statusError) console.error("tick status not saved", statusError.message);
  }

  // Block times for the phone (ADR 0018), after the reminders so they never
  // delay them. Never fails the tick; does nothing before migration 0007.
  const blockers = await syncAllBlockers(sb).catch(() => 0);

  // Daily snapshots (ADR 0017), after the reminders so they never delay them.
  // Never fails the tick (e.g. before migration 0006 has been run).
  const snapshots = await takeSnapshots(
    sb,
    (docs ?? []).map((d) => ({ user_id: d.user_id, rev: Number(d.rev), state: d.state as AppState })),
    instant,
  );

  // After the reminders, so they're never delayed by a slow calendar.
  // Never fails the tick (e.g. before migration 0003 has been run).
  let calendars = 0;
  const due = await usersDueForRefresh(sb).catch((e) => {
    console.error("calendar feeds unavailable", (e as Error).message);
    return [] as string[];
  });
  for (const userId of due) {
    try {
      await refreshCalendar(sb, userId);
      calendars++;
    } catch (e) {
      console.error("calendar refresh failed", (e as Error).message);
    }
  }

  return { users: docs?.length ?? 0, sent, blockers, snapshots, calendars, at: instant };
}
