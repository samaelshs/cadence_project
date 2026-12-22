import { blockerDeps, blockerErrorResponse, blockerStatus, saveSettings } from "@/server/blocker";
import { adminClient } from "@/server/push";
import { userFromRequest } from "@/server/snapshots";

/**
 * Save the phone blocker's webhook address and/or turn it on or off (ADR 0018).
 * Body: { url?, enabled? } → { status }. The address is never sent back.
 */
export async function POST(request: Request) {
  const sb = adminClient();
  const user = await userFromRequest(sb, request);
  if (!user) return Response.json({ error: "Sign in first." }, { status: 401 });

  const body = (await request.json().catch(() => null)) as { url?: unknown; enabled?: unknown } | null;
  const url = typeof body?.url === "string" ? body.url : undefined;
  const enabled = typeof body?.enabled === "boolean" ? body.enabled : undefined;
  if (url === undefined && enabled === undefined)
    return Response.json({ error: "Nothing to save." }, { status: 400 });

  try {
    await saveSettings(sb, user.id, { url, enabled });
    return Response.json({ status: await blockerStatus(blockerDeps(sb, user.id)) });
  } catch (e) {
    return blockerErrorResponse(e);
  }
}
