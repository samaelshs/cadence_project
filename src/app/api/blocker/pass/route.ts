import { blockerDeps, blockerErrorResponse, spendPass } from "@/server/blocker";
import { adminClient } from "@/server/push";
import { userFromRequest } from "@/server/snapshots";

/**
 * "Ignore block for 90 min" (ADR 0018). Body: { id } → { passUntil }.
 * The id is made by the app and kept for retries, so a pass counts once.
 */
export async function POST(request: Request) {
  const sb = adminClient();
  const user = await userFromRequest(sb, request);
  if (!user) return Response.json({ error: "Sign in to use a pass." }, { status: 401 });

  const body = (await request.json().catch(() => null)) as { id?: unknown } | null;
  if (typeof body?.id !== "string" || !/^[\w-]{8,64}$/.test(body.id))
    return Response.json({ error: "missing id" }, { status: 400 });

  try {
    return Response.json(await spendPass(blockerDeps(sb, user.id), body.id));
  } catch (e) {
    return blockerErrorResponse(e);
  }
}
