import { adminClient } from "@/server/push";
import { applyServerAction, verifyWaterToken } from "@/server/water";

/**
 * Called by the service worker when a hydration notification's button is
 * tapped. Body: { token, ml }. The token (signed by the server when it sent
 * the nudge) says who and which nudge; ml must be 0 (skip) or the glass size.
 */
export async function POST(request: Request) {
  const secret = process.env.CRON_SECRET;
  const body = (await request.json().catch(() => null)) as { token?: string; ml?: number } | null;
  const t = secret && body?.token ? verifyWaterToken(secret, body.token) : null;
  if (!t) return Response.json({ error: "invalid or expired" }, { status: 401 });
  if (body?.ml !== 0 && body?.ml !== t.g) return Response.json({ error: "bad amount" }, { status: 400 });

  const result = await applyServerAction(adminClient(), t.u, {
    type: "logWater",
    entry: { id: t.k, at: new Date().toISOString(), ml: body.ml, reminderKey: t.k },
  });
  if (result === "no-data") return Response.json({ error: "no data for this account" }, { status: 404 });
  if (result === "conflict") return Response.json({ error: "busy, try again" }, { status: 503 });
  return Response.json({ ok: true });
}
