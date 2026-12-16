"use client";

import { useEffect, useState } from "react";
import { enableReminders, getPushState, lastTickRun, sendTestPush, type PushState } from "@/data/push-client";
import { tickHealth } from "@/data/tick-health";

const hhmm = (iso: string) =>
  new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" }).format(Date.parse(iso));

/**
 * When the server last checked this account for reminders. Amber when the
 * 15-minute job has stopped reaching it: that failure is otherwise silent
 * (no reminders simply arrive).
 */
function LastRun() {
  const [ranAt, setRanAt] = useState<string | null | undefined>(undefined);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    let alive = true;
    const load = () => {
      setNow(Date.now());
      lastTickRun().then(
        (r) => alive && setRanAt(r),
        () => alive && setRanAt(undefined),
      );
    };
    load();
    const id = setInterval(load, 5 * 60_000);
    const onVisible = () => document.visibilityState === "visible" && load();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      alive = false;
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  if (ranAt === undefined) return null;
  const h = tickHealth(ranAt, now);
  if (h.kind === "ok") return <span className="text-zinc-500">last checked {hhmm(h.ranAt)}</span>;
  const why =
    "The 15-minute reminder job isn't reaching your account. Check the cron job in Supabase (setup guide).";
  return (
    <span className="text-amber-300" title={why}>
      {h.kind === "never"
        ? "reminder job hasn't run yet"
        : `reminders last checked ${hhmm(h.ranAt)}, not since`}
    </span>
  );
}

/** Turn push reminders on for this device, and send a test. */
export function RemindersControl() {
  const [state, setState] = useState<PushState | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Some browsers (e.g. Brave with Google push services off) throw here.
  const refresh = () =>
    getPushState().then(setState, (e) => {
      setState("unsupported");
      setNote(
        `push unavailable in this browser (${e instanceof Error ? e.message : String(e)}). Try Chrome.`,
      );
    });

  useEffect(() => {
    refresh();
  }, []);

  if (!state || state === "unconfigured") return null;

  const run = async (fn: () => Promise<string | void>) => {
    setBusy(true);
    setNote(null);
    try {
      const msg = await fn();
      if (msg) setNote(msg);
    } catch (e) {
      setNote(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
      refresh();
    }
  };

  return (
    <span className="flex flex-wrap items-center gap-2">
      <span className="text-zinc-600">·</span>
      {state === "on" ? (
        <>
          <span>reminders on</span>
          <LastRun />
          <button
            disabled={busy}
            onClick={() =>
              run(async () => {
                const r = await sendTestPush();
                return r.sent > 0 ? `test sent to ${r.sent} device(s)` : "no device received it";
              })
            }
            className="text-zinc-500 underline hover:text-zinc-300"
          >
            send test
          </button>
        </>
      ) : state === "unsupported" ? (
        <span>reminders not available in this browser</span>
      ) : state === "denied" ? (
        <span className="text-amber-300">notifications blocked in browser settings</span>
      ) : (
        <button
          disabled={busy}
          onClick={() =>
            run(async () => {
              await enableReminders();
              return "reminders on for this device";
            })
          }
          className="rounded border border-zinc-700 px-2 py-0.5 text-zinc-300 hover:bg-zinc-900"
        >
          Turn on reminders
        </button>
      )}
      {note && <span className="text-zinc-300">{note}</span>}
    </span>
  );
}
