"use client";

import { useEffect, useState } from "react";
import { enableReminders, getPushState, sendTestPush, type PushState } from "@/data/push-client";

/** Turn push reminders on for this device, and send a test. */
export function RemindersControl() {
  const [state, setState] = useState<PushState | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Some browsers (e.g. Brave with Google push services off) throw here.
  const refresh = () =>
    getPushState().then(setState, (e) => {
      setState("unsupported");
      setNote(`push unavailable in this browser (${e instanceof Error ? e.message : String(e)}). Try Chrome.`);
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
          onClick={() => run(async () => {
            await enableReminders();
            return "reminders on for this device";
          })}
          className="rounded border border-zinc-700 px-2 py-0.5 text-zinc-300 hover:bg-zinc-900"
        >
          Turn on reminders
        </button>
      )}
      {note && <span className="text-zinc-300">{note}</span>}
    </span>
  );
}
