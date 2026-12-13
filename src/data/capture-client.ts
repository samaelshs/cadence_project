"use client";

import type { CaptureResult, CaptureTurn } from "./capture-schema";
import { getSupabase } from "./supabase";

export interface CaptureUsage {
  monthUsd: number;
  capUsd: number;
}

async function token(): Promise<string | null> {
  return (await getSupabase()?.auth.getSession())?.data.session?.access_token ?? null;
}

/** Whether capture is on for this account, and this month's spend. null when signed out. */
export async function captureStatus(): Promise<({ enabled: boolean } & Partial<CaptureUsage>) | null> {
  const t = await token();
  if (!t) return null;
  const res = await fetch("/api/capture", { headers: { authorization: `Bearer ${t}` } });
  if (!res.ok) return null;
  return res.json();
}

export async function sendCapture(
  text: string,
  context: string,
  history: CaptureTurn[] = [],
): Promise<CaptureResult & { usage: CaptureUsage }> {
  const t = await token();
  if (!t) throw new Error("Sign in first.");
  const res = await fetch("/api/capture", {
    method: "POST",
    headers: { authorization: `Bearer ${t}`, "content-type": "application/json" },
    body: JSON.stringify({ text, context, history }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
  return body;
}
