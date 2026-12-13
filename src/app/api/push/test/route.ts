import { adminClient, sendToUser } from "@/server/push";

/**
 * Sends a test notification to the signed-in user's devices.
 * The browser passes its Supabase access token; we verify it server-side.
 */
export async function POST(request: Request) {
  const token = request.headers.get("authorization")?.replace(/^Bearer /, "");
  if (!token) return Response.json({ error: "not signed in" }, { status: 401 });

  const sb = adminClient();
  const { data, error } = await sb.auth.getUser(token);
  if (error || !data.user) return Response.json({ error: "not signed in" }, { status: 401 });

  const result = await sendToUser(sb, data.user.id, {
    title: "Cadence reminders work",
    body: "This is what a nudge looks like. Tap to open the app.",
    tag: "test",
  });
  return Response.json(result);
}
