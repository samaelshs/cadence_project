import { after } from "next/server";
import { syncBlockerQuietly } from "@/server/blocker";
import { adminClient } from "@/server/push";
import { applyServerAction, verifyDoseToken } from "@/server/water";

/**
 * Called by the service worker when "Taken" is tapped on a medication
 * reminder. Body: { token }. The token (signed by the server when it sent
 * the reminder) names the user, the doses and the day; tapping twice
 * changes nothing (the first time taken is kept).
 */
export async function POST(request: Request) {
  const secret = process.env.CRON_SECRET;
  const body = (await request.json().catch(() => null)) as { token?: string } | null;
  const t = secret && body?.token ? verifyDoseToken(secret, body.token) : null;
  if (!t || !Array.isArray(t.ids)) return Response.json({ error: "invalid or expired" }, { status: 401 });

  const sb = adminClient();
  const result = await applyServerAction(sb, t.u, {
    type: "setDoses",
    ids: t.ids,
    date: t.d,
    at: new Date().toISOString(),
  });
  if (result === "no-data") return Response.json({ error: "no data for this account" }, { status: 404 });
  if (result === "conflict") return Response.json({ error: "busy, try again" }, { status: 503 });
  // The focus dose moves peak 1, so the phone may need new block times
  // (ADR 0018). After the response, so it can't delay or fail the dose.
  after(() => syncBlockerQuietly(sb, t.u));
  return Response.json({ ok: true });
}
