import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { sendNotification, setVapidDetails } from "web-push";

/**
 * Server-only helpers. They use SECRET keys (no NEXT_PUBLIC_ prefix, so
 * Next.js never ships them to the browser). Only import from API routes.
 */

function env(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing environment variable ${name}`);
  return v;
}

/** Supabase client with the secret key: bypasses row-level security. */
export function adminClient(): SupabaseClient {
  return createClient(env("NEXT_PUBLIC_SUPABASE_URL"), env("SUPABASE_SECRET_KEY"), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

let vapidReady = false;
function ensureVapid() {
  if (vapidReady) return;
  setVapidDetails(env("VAPID_SUBJECT"), env("NEXT_PUBLIC_VAPID_PUBLIC_KEY"), env("VAPID_PRIVATE_KEY"));
  vapidReady = true;
}

export interface PushPayload {
  title: string;
  /** The reminder key and when it was sent: the app closes the notification once it's resolved. */
  key?: string;
  sentAt?: string;
  body: string;
  tag?: string;
  url?: string;
  urgent?: boolean;
  /** No sound or vibration. */
  silent?: boolean;
  /** Hydration nudge: the service worker adds "drank" / "skip" buttons. */
  water?: { key: string; glassMl: number; token: string };
  /**
   * Medication reminder: the service worker adds a "Taken" button. The token
   * is what /api/dose trusts; ids and date in plain text are only for
   * closing the notification once those doses are taken.
   */
  dose?: { token: string; ids: string[]; date: string };
  /** Block overrun: the block it's about. */
  overrun?: { startedAt: string };
  /** Deadlines: the obligations it's about. */
  deadlines?: { ids: string[] };
  /** What is left to say once its doses are logged; it then stays open (see Reminder.rest). */
  rest?: string;
}

/**
 * Send one notification to every device the user registered.
 * Subscriptions the push service reports as gone (404/410) are deleted.
 */
export async function sendToUser(
  sb: SupabaseClient,
  userId: string,
  payload: PushPayload,
): Promise<{ sent: number; removed: number; devices: number }> {
  ensureVapid();
  const { data: subs, error } = await sb
    .from("push_subscriptions")
    .select("endpoint, p256dh, auth")
    .eq("user_id", userId);
  if (error) throw error;

  let sent = 0;
  let removed = 0;
  for (const s of subs ?? []) {
    try {
      await sendNotification(
        { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        JSON.stringify(payload),
        { TTL: 60 * 60, urgency: payload.urgent ? "high" : "normal" },
      );
      sent++;
    } catch (e) {
      const status = (e as { statusCode?: number }).statusCode;
      if (status === 404 || status === 410) {
        await sb.from("push_subscriptions").delete().eq("endpoint", s.endpoint);
        removed++;
      } else {
        console.error("push failed", status, (e as Error).message);
      }
    }
  }
  return { sent, removed, devices: subs?.length ?? 0 };
}

/** Constant-time comparison of a bearer token, so timing can't leak the secret. */
export function bearerMatches(header: string | null, secret: string): boolean {
  const given = Buffer.from(header ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  let diff = given.length ^ expected.length;
  for (let i = 0; i < expected.length; i++) diff |= (given[i] ?? 0) ^ expected[i];
  return diff === 0;
}
