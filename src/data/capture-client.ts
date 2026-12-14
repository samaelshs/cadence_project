"use client";

import type { CaptureResult, CaptureTurn } from "./capture-schema";
import { getSupabase } from "./supabase";

export interface CaptureUsage {
  monthUsd: number;
  capUsd: number;
}

async function token(fresh = false): Promise<string | null> {
  const auth = getSupabase()?.auth;
  if (!auth) return null;
  // A tab or phone that slept can hold an expired token that was never
  // renewed; `fresh` forces a renewal with the refresh token.
  const r = fresh ? await auth.refreshSession() : await auth.getSession();
  return r.data.session?.access_token ?? null;
}

const EXPIRED =
  "Your sign-in has expired on this device. Sign out and back in (top of the page), then send again.";

/** Call the capture API; on 401, renew the sign-in once and retry. */
async function call(init: RequestInit = {}): Promise<Response> {
  for (const fresh of [false, true]) {
    const t = await token(fresh).catch(() => null);
    if (!t) continue;
    const res = await fetch("/api/capture", {
      ...init,
      headers: { ...(init.headers ?? {}), authorization: `Bearer ${t}` },
    });
    if (res.status !== 401) return res;
  }
  throw new Error(EXPIRED);
}

/**
 * Is quick capture on for this account? Throws when it can't tell (offline,
 * an expired sign-in, a server hiccup), so the caller can retry instead of
 * treating a failed check as "off".
 */
export async function captureStatus(): Promise<{ enabled: boolean } & Partial<CaptureUsage>> {
  const res = await call();
  if (!res.ok) throw new Error(`status ${res.status}`);
  return res.json();
}

export async function sendCapture(
  text: string,
  context: string,
  history: CaptureTurn[] = [],
): Promise<CaptureResult & { usage: CaptureUsage }> {
  const res = await call({
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text, context, history }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
  return body;
}
