import { createHmac, timingSafeEqual } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { reduce, type Action } from "@/data/state";
import { supabaseRemote } from "@/data/supabase-remote";
import type { Remote } from "@/data/sync";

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

/** A medication reminder's "Taken" button: which user, which doses, which day. */
export interface DoseToken {
  u: string;
  ids: string[];
  d: string;
  e: number;
}

type Purpose = "water-token" | "dose-token";

function hmac(secret: string, purpose: Purpose, data: string): Buffer {
  // Domain separation: the same secret also authenticates the cron call,
  // and a water token can't be replayed as a dose token (or the reverse).
  return createHmac("sha256", secret).update(`${purpose}:${data}`).digest();
}

function sign<T extends object>(secret: string, purpose: Purpose, t: T, now: number): string {
  const body = Buffer.from(JSON.stringify({ ...t, e: Math.floor(now / 1000) + TOKEN_HOURS * 3600 })).toString(
    "base64url",
  );
  return `${body}.${hmac(secret, purpose, body).toString("base64url")}`;
}

function verify<T extends { e: number }>(
  secret: string,
  purpose: Purpose,
  token: string,
  now: number,
): T | null {
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  const expected = hmac(secret, purpose, body);
  const given = Buffer.from(sig, "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const t = JSON.parse(Buffer.from(body, "base64url").toString()) as T;
    return t.e * 1000 > now ? t : null;
  } catch {
    return null;
  }
}

export const signWaterToken = (secret: string, t: Omit<WaterToken, "e">, now = Date.now()) =>
  sign(secret, "water-token", t, now);
export const verifyWaterToken = (secret: string, token: string, now = Date.now()) =>
  verify<WaterToken>(secret, "water-token", token, now);
export const signDoseToken = (secret: string, t: Omit<DoseToken, "e">, now = Date.now()) =>
  sign(secret, "dose-token", t, now);
export const verifyDoseToken = (secret: string, token: string, now = Date.now()) =>
  verify<DoseToken>(secret, "dose-token", token, now);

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
  return applyAction(supabaseRemote(sb, userId), action);
}

export async function applyAction(remote: Remote, action: Action): Promise<"ok" | "no-data" | "conflict"> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const doc = await remote.load();
    if (!doc) return "no-data";
    const next = reduce(doc.state, action);
    if (next === doc.state) return "ok"; // nothing to change (e.g. already logged)
    if (await remote.save(doc.rev, next)) return "ok";
  }
  return "conflict";
}
