import { adminClient } from "@/server/push";
import { restoreForUser, RestoreError, userFromRequest } from "@/server/snapshots";

/**
 * Restore one of the signed-in user's snapshots (ADR 0017). The user is
 * identified by their session token; snapshots are written with the secret
 * key, so clients can't create or forge them.
 * Body: { id } → { rev, state }.
 */
export async function POST(request: Request) {
  const sb = adminClient();
  const user = await userFromRequest(sb, request);
  if (!user)
    return Response.json(
      { error: "Your sign-in wasn't accepted. Sign out and back in, then try again." },
      { status: 401 },
    );

  const body = await request.json().catch(() => null);
  const id = Number(body?.id);
  if (!Number.isSafeInteger(id) || id <= 0)
    return Response.json({ error: "Which snapshot?" }, { status: 400 });

  try {
    return Response.json(await restoreForUser(sb, user.id, id));
  } catch (e) {
    if (e instanceof RestoreError) return Response.json({ error: e.message }, { status: e.status });
    console.error("restore failed", (e as Error).message);
    return Response.json(
      { error: "Restore failed on the server. Your data was not changed." },
      { status: 500 },
    );
  }
}
