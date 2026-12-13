import { createHmac, timingSafeEqual } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { reduce, type Action } from "@/data/state";
import { supabaseRemote } from "@/data/supabase-remote";

/**
 * Answering a hydration nudge from the notification, without opening the
 * app. The notification carries a signed token naming the user and the
 * nudge; the service worker posts it back, and the server applies a
 * `logWater` action to the user's state document.
 */

export interface WaterToken {
  /** user id */
  u: string;
  /** nudge key, used as the water entry id (a double tap counts once) */
  k: string;
  /** glass size offered */
  g: number;
  /** expiry, epoch seconds */
  e: number;
}

const TOKEN_HOURS = 12;

function hmac(secret: string, data: string): Buffer {
  // Domain separation: the same secret also authenticates the cron call.
  return createHmac("sha256", secret).update(`water-token:${data}`).digest();
}

export function signWaterToken(secret: string, t: Omit<WaterToken, "e">, now = Date.now()): string {
  const body = Buffer.from(JSON.stringify({ ...t, e: Math.floor(now / 1000) + TOKEN_HOURS * 3600 })).toString(
    "base64url",
  );
  return `${body}.${hmac(secret, body).toString("base64url")}`;
}

export function verifyWaterToken(secret: string, token: string, now = Date.now()): WaterToken | null {
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  const expected = hmac(secret, body);
  const given = Buffer.from(sig, "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const t = JSON.parse(Buffer.from(body, "base64url").toString()) as WaterToken;
    return t.e * 1000 > now ? t : null;
  } catch {
    return null;
  }
}

/**
 * Apply one action to a user's state document on the server, with the same
 * optimistic concurrency the app uses (ADR 0003): devices see the new rev
 * on their next sync and rebase their own pending changes on top.
 */
export async function applyServerAction(
  sb: SupabaseClient,
  userId: string,
  action: Action,
): Promise<"ok" | "no-data" | "conflict"> {
  const remote = supabaseRemote(sb, userId);
  for (let attempt = 0; attempt < 4; attempt++) {
    const doc = await remote.load();
    if (!doc) return "no-data";
    const next = reduce(doc.state, action);
    if (next === doc.state) return "ok"; // nothing to change (e.g. already logged)
    if (await remote.save(doc.rev, next)) return "ok";
  }
  return "conflict";
}
