import { blockerDeps, blockerErrorResponse, blockerStatus, isMissingTable, syncPlan } from "@/server/blocker";
import { adminClient } from "@/server/push";
import { userFromRequest } from "@/server/snapshots";

/**
 * The app saved a change that may alter the block times (ADR 0018): work the
 * plan out from the saved state and send it if it's different.
 * Body: { test: true } sends it in any case ("Send test"). → { status }
 */
export async function POST(request: Request) {
  const sb = adminClient();
  const user = await userFromRequest(sb, request);
  if (!user) return Response.json({ error: "Sign in first." }, { status: 401 });
  const body = (await request.json().catch(() => null)) as { test?: unknown } | null;
  const test = body?.test === true;

  const deps = blockerDeps(sb, user.id);
  try {
    await syncPlan(deps, test);
    return Response.json({ status: await blockerStatus(deps) });
  } catch (e) {
    // Before migration 0007: nothing to do, unless the user asked for a test.
    if (!test && isMissingTable(e)) return Response.json({ status: null });
    return blockerErrorResponse(e);
  }
}
