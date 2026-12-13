import { adminClient } from "@/server/push";
import { refreshCalendar } from "@/server/calendar";

/** "Refresh now" from the app. The browser passes its Supabase access token. */
export async function POST(request: Request) {
  const token = request.headers.get("authorization")?.replace(/^Bearer /, "");
  if (!token) return Response.json({ error: "not signed in" }, { status: 401 });

  const sb = adminClient();
  const { data, error } = await sb.auth.getUser(token);
  if (error || !data.user) return Response.json({ error: "not signed in" }, { status: 401 });

  try {
    return Response.json(await refreshCalendar(sb, data.user.id));
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
