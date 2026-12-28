import { blockerErrorResponse } from "@/server/blocker";
import { sendTestAlarm } from "@/server/leave";
import { adminClient } from "@/server/push";
import { userFromRequest } from "@/server/snapshots";

/** "Test alarm" (ADR 0022): ask the phone to ring in about 3 minutes. → { ringAt } */
export async function POST(request: Request) {
  const sb = adminClient();
  const user = await userFromRequest(sb, request);
  if (!user) return Response.json({ error: "Sign in first." }, { status: 401 });
  try {
    return Response.json(await sendTestAlarm(sb, user.id));
  } catch (e) {
    return blockerErrorResponse(e);
  }
}
