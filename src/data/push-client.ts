"use client";

import { getSupabase } from "./supabase";

/** VAPID public key → the byte array PushManager expects. */
function urlBase64ToBytes(base64: string): Uint8Array<ArrayBuffer> {
  const padded = (base64 + "=".repeat((4 - (base64.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(padded);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

export type PushState = "unsupported" | "unconfigured" | "denied" | "off" | "on";

export async function getPushState(): Promise<PushState> {
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window))
    return "unsupported";
  if (!process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY) return "unconfigured";
  if (Notification.permission === "denied") return "denied";
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  return sub && Notification.permission === "granted" ? "on" : "off";
}

/** Ask permission, subscribe this device, and register it with the account. */
export async function enableReminders(): Promise<void> {
  const key = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  const sb = getSupabase();
  if (!key || !sb) throw new Error("Reminders are not configured on this deployment");

  const permission = await Notification.requestPermission();
  if (permission !== "granted") {
    throw new Error("Notifications are blocked. Allow them in the browser's site settings.");
  }

  const reg = await navigator.serviceWorker.ready;
  const sub =
    (await reg.pushManager.getSubscription()) ??
    (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToBytes(key) }));

  const { data: auth } = await sb.auth.getUser();
  if (!auth.user) throw new Error("Sign in first");
  const json = sub.toJSON();
  const { error } = await sb.from("push_subscriptions").upsert(
    {
      endpoint: sub.endpoint,
      user_id: auth.user.id,
      p256dh: json.keys?.p256dh,
      auth: json.keys?.auth,
      user_agent: navigator.userAgent.slice(0, 200),
    },
    { onConflict: "endpoint" },
  );
  if (error) throw error;
}

/** Ask the server to push a test notification to all of this account's devices. */
export async function sendTestPush(): Promise<{ sent: number; devices: number }> {
  const sb = getSupabase();
  const token = (await sb?.auth.getSession())?.data.session?.access_token;
  if (!token) throw new Error("Sign in first");
  const res = await fetch("/api/push/test", { method: "POST", headers: { authorization: `Bearer ${token}` } });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
  return body;
}

/**
 * When the reminder job last reached this account: an ISO time, null if it
 * never has, undefined if it can't be told (signed out, or migration 0005
 * not run yet), in which case nothing is shown.
 */
export async function lastTickRun(): Promise<string | null | undefined> {
  const sb = getSupabase();
  if (!sb) return undefined;
  const { data: session } = await sb.auth.getSession();
  if (!session.session) return undefined;
  const { data, error } = await sb.from("tick_status").select("ran_at").maybeSingle();
  if (error) return undefined;
  return data?.ran_at ?? null;
}
