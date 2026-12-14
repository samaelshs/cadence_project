"use client";

import { useState } from "react";
import { sendCode, signOut, useSyncStatus, verifyCode } from "@/data/store";
import { RemindersControl } from "./RemindersControl";

const time = (iso?: string) =>
  iso ? new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" }).format(Date.parse(iso)) : "";

/**
 * Sign-in and sync status. Sign-in is by email: tap the link in the email
 * (on Android, Chrome and the installed app share storage, so signing in
 * through the link in Chrome also signs in the app). If the email template
 * includes a one-time code (needs custom SMTP), it can be typed instead.
 */
export function AccountBar() {
  const status = useSyncStatus();
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!status || status.mode === "local") return null;

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  if (status.mode === "signed-in") {
    const dot =
      status.phase === "error"
        ? "bg-rose-400"
        : status.phase === "offline"
          ? "bg-zinc-500"
          : status.phase === "syncing" || status.pending > 0
            ? "bg-amber-400"
            : "bg-emerald-400";
    const label =
      status.phase === "syncing"
        ? "syncing…"
        : status.phase === "offline"
          ? `offline · ${status.pending} change(s) waiting`
          : status.phase === "error"
            ? "sync error"
            : status.pending > 0
              ? `${status.pending} change(s) waiting`
              : `synced ${time(status.lastSyncedAt)}`;
    return (
      <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400">
        <span className={`h-2 w-2 rounded-full ${dot}`} />
        <span>{label}</span>
        <span className="text-zinc-600">· {status.email}</span>
        <button
          onClick={() => signOut()}
          className="text-zinc-500 underline hover:text-zinc-300"
          title="Signs out this device only; your other devices stay signed in"
        >
          sign out here
        </button>
        <RemindersControl />
        {status.message && <span className="w-full text-amber-300">{status.message}</span>}
      </div>
    );
  }

  if (!open) {
    return (
      <button
        onClick={() => setOpen(true)}
        className="self-start rounded-lg border border-zinc-700 px-3 py-1.5 text-sm text-zinc-300 hover:bg-zinc-900"
      >
        Sign in to sync across devices
      </button>
    );
  }

  return (
    <form
      className="flex flex-wrap items-center gap-2 rounded-lg border border-zinc-800 p-3 text-sm"
      onSubmit={(e) => {
        e.preventDefault();
        if (!sent)
          run(async () => {
            await sendCode(email.trim());
            setSent(true);
          });
        else run(() => verifyCode(email.trim(), code.trim()));
      }}
    >
      {!sent ? (
        <>
          <input
            type="email"
            required
            autoComplete="email"
            placeholder="your email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="min-w-56 flex-1 rounded bg-zinc-800 px-2 py-1.5"
          />
          <button
            disabled={busy}
            className="rounded bg-sky-600 px-3 py-1.5 font-medium text-white disabled:opacity-50"
          >
            Email me a sign-in link
          </button>
        </>
      ) : (
        <>
          <span className="w-full text-zinc-300">
            Email sent to {email}. Open the link on <b>this device</b>. This page signs in by itself.
          </span>
          <input
            inputMode="numeric"
            autoComplete="one-time-code"
            placeholder="or code, if shown"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            className="w-40 rounded bg-zinc-800 px-2 py-1.5 font-mono"
          />
          <button
            disabled={busy}
            className="rounded bg-sky-600 px-3 py-1.5 font-medium text-white disabled:opacity-50"
          >
            Use code
          </button>
          <button type="button" onClick={() => setSent(false)} className="text-zinc-500 underline">
            change email
          </button>
        </>
      )}
      <button type="button" onClick={() => setOpen(false)} className="ml-auto text-zinc-500">
        cancel
      </button>
      {error && <span className="w-full text-rose-300">{error}</span>}
    </form>
  );
}
