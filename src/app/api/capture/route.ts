import {
  allowed,
  capUsd,
  CaptureError,
  MAX_CONTEXT,
  MAX_TEXT,
  monthSpend,
  runCapture,
} from "@/server/capture";
import { parseHistory } from "@/data/capture-schema";
import { adminClient } from "@/server/push";

export const maxDuration = 60;

async function user(request: Request) {
  const token = request.headers.get("authorization")?.replace(/^Bearer /, "");
  if (!token) return null;
  const sb = adminClient();
  const { data, error } = await sb.auth.getUser(token);
  if (error || !data.user) {
    // Shows in Vercel's logs: an expired token vs. a server-side problem (e.g. the secret key).
    console.error("capture: sign-in not accepted:", error?.status, error?.message);
    return null;
  }
  return { sb, user: data.user };
}

/** Quick capture: { text, context } → { reply, changes, usage }. Signed-in, allow-listed users only. */
export async function POST(request: Request) {
  const who = await user(request);
  if (!who)
    return Response.json(
      { error: "Your sign-in wasn't accepted. Sign out and back in, then try again." },
      { status: 401 },
    );
  if (!allowed(who.user.email))
    return Response.json({ error: "Quick capture isn't enabled for this account." }, { status: 403 });

  const body = await request.json().catch(() => null);
  const text = typeof body?.text === "string" ? body.text.trim() : "";
  const context = typeof body?.context === "string" ? body.context : "";
  if (!text || text.length > MAX_TEXT || !context || context.length > MAX_CONTEXT)
    return Response.json({ error: `Write something (up to ${MAX_TEXT} characters).` }, { status: 400 });

  try {
    const { result, usage } = await runCapture(
      who.sb,
      who.user.id,
      text,
      context,
      parseHistory(body?.history),
    );
    return Response.json({ ...result, usage });
  } catch (e) {
    if (e instanceof CaptureError) return Response.json({ error: e.message }, { status: e.status });
    console.error("capture failed", e);
    return Response.json({ error: "Capture failed on the server." }, { status: 500 });
  }
}

/** This month's spend, for the meter in the app. */
export async function GET(request: Request) {
  const who = await user(request);
  if (!who)
    return Response.json(
      { error: "Your sign-in wasn't accepted. Sign out and back in, then try again." },
      { status: 401 },
    );
  if (!allowed(who.user.email)) return Response.json({ enabled: false });
  return Response.json({ enabled: true, monthUsd: await monthSpend(who.sb, who.user.id), capUsd: capUsd() });
}
