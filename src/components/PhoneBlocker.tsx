"use client";

import { useState } from "react";
import type { ISODate, ISODateTime } from "@/domain/types";
import { addDays } from "@/engine/time";
import {
  blockDay,
  blockPlan,
  blockStatus,
  dayOffProblem,
  epochSeconds,
  isWeekend,
  PASS_MINUTES,
  PASSES_PER_WEEK,
  passesLeft,
} from "@/data/blocker";
import {
  ignoreBlock,
  loadBlocker,
  saveBlocker,
  sendTest,
  sendTestAlarm,
  useBlocker,
} from "@/data/blocker-client";
import { focusMed } from "@/data/focus";
import { nextLeaveRing } from "@/data/leave";
import { GET_READY_MINUTES } from "@/data/schedule";
import type { AppState } from "@/data/state";
import { dispatch, useSyncStatus } from "@/data/store";

/**
 * Phone blocker (ADR 0018): the settings panel, and the banner the phone
 * opens (/?blocked=open) when MacroDroid blocks an app.
 */

const card = "rounded-xl border border-zinc-800 bg-zinc-900/60 p-4";
const h3 = "text-sm font-semibold uppercase tracking-wider text-zinc-400";
const input =
  "min-w-0 rounded-lg border border-zinc-700 bg-zinc-950 px-2 py-1.5 text-sm text-zinc-100 focus:border-sky-500 focus:outline-none";
const small =
  "rounded-lg border border-zinc-700 px-2 py-1 text-xs text-zinc-300 hover:bg-zinc-800 disabled:opacity-40";

const clock = (ms: number, timeZone: string) =>
  new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone }).format(ms);
const dayName = (day: ISODate) =>
  new Intl.DateTimeFormat("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  }).format(Date.parse(day));

/** Run one request at a time, keeping its error for display. */
function useBusy() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (fn: () => Promise<unknown>) => {
    if (busy) return;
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
  return { busy, error, run };
}

// ---------------------------------------------------------------- the banner

export interface NextAction {
  label: string;
  title: string;
  detail?: string;
  start?: () => void;
}

export function BlockedBanner(props: {
  state: AppState;
  instant: ISODateTime;
  next?: NextAction;
  onClose: () => void;
}) {
  const { state, instant, next } = props;
  const settings = useBlocker();
  const signedIn = useSyncStatus()?.mode === "signed-in";
  const { busy, error, run } = useBusy();
  /** From the server's answer, until the pass itself arrives with the next sync. */
  const [passUntil, setPassUntil] = useState(0);
  const tz = state.settings.timeZone;

  const plan = blockPlan(state, instant);
  const s = blockStatus({ ...plan, passUntil: Math.max(plan.passUntil, passUntil) }, epochSeconds(instant));
  // Only when known to be off: while loading or offline, go by the times.
  const off = settings === null || settings === "missing" || (settings !== undefined && !settings.enabled);
  const left = passesLeft(state, instant);
  const at = (sec: number) => clock(sec * 1000, tz);

  return (
    <section className="rounded-2xl border border-zinc-600 bg-zinc-900 p-4" aria-label="Phone blocker">
      <div className="flex items-start justify-between gap-3">
        <h2 className="text-lg font-semibold" role="status">
          {off
            ? "Nothing is blocked: the phone blocker is off"
            : s.kind === "blocked"
              ? `Blocked until ${at(s.until)}`
              : s.kind === "pass"
                ? `Block lifted until ${at(s.until)}`
                : "Nothing is blocked right now"}
        </h2>
        <button
          type="button"
          onClick={props.onClose}
          aria-label="Close"
          className="shrink-0 px-2 text-zinc-500 hover:text-zinc-200"
        >
          ✕
        </button>
      </div>

      {next && (
        <div className="mt-3 rounded-xl bg-zinc-800/70 p-3">
          <div className="text-xs uppercase tracking-wider text-sky-400">{next.label}</div>
          <p className="mt-1 break-words font-medium">{next.title}</p>
          {next.detail && <p className="mt-1 break-words text-sm text-zinc-300">{next.detail}</p>}
          {next.start && (
            <button
              type="button"
              onClick={next.start}
              className="mt-3 rounded-lg bg-sky-600 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-500"
            >
              Start
            </button>
          )}
        </div>
      )}

      {!off && s.kind === "blocked" && (
        <div className="mt-3 text-sm">
          {signedIn ? (
            <button
              type="button"
              disabled={busy || left === 0}
              onClick={() => run(async () => setPassUntil(await ignoreBlock()))}
              className="rounded-lg border border-zinc-700 px-3 py-2 text-zinc-300 hover:bg-zinc-800 disabled:opacity-40"
            >
              {busy ? "Asking the phone…" : `Ignore block for ${PASS_MINUTES} min (${left} left this week)`}
            </button>
          ) : (
            <span className="text-zinc-500">Sign in to use a pass.</span>
          )}
        </div>
      )}
      {!off && s.kind === "pass" && s.resumes && (
        <p className="mt-2 text-sm text-zinc-400">Blocking resumes by itself then.</p>
      )}
      {error && (
        <p className="mt-2 text-sm text-amber-300" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

// ---------------------------------------------------------------- the panel

export function PhoneBlocker({ state, instant }: { state: AppState; instant: ISODateTime }) {
  const settings = useBlocker();
  const signedIn = useSyncStatus()?.mode === "signed-in";
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const { busy, error, run } = useBusy();
  const tz = state.settings.timeZone;

  const saved = settings && settings !== "missing" ? settings : null;
  const s = blockStatus(blockPlan(state, instant), epochSeconds(instant));
  const at = (sec: number) => clock(sec * 1000, tz);
  const status = !saved?.enabled
    ? "off"
    : s.kind === "blocked"
      ? `blocked until ${at(s.until)}`
      : s.kind === "pass"
        ? `lifted until ${at(s.until)}`
        : s.next
          ? `next block ${at(s.next)}`
          : "nothing blocked";

  return (
    <section className={card} aria-label="Phone blocker settings">
      <button
        type="button"
        onClick={() => {
          if (!open && signedIn) void loadBlocker().catch(() => {});
          setOpen(!open);
        }}
        aria-expanded={open}
        className="flex w-full min-w-0 items-baseline gap-2 text-left"
      >
        <span className={h3}>Phone blocker</span>
        <span className="min-w-0 flex-1 text-xs text-zinc-500">{status}</span>
        <span className="text-xs text-zinc-500" aria-hidden>
          {open ? "▴" : "▾"}
        </span>
      </button>

      {open && (
        <div className="mt-3 flex flex-col gap-3 text-sm text-zinc-300">
          <p className="text-xs text-zinc-500">
            Tells MacroDroid on your phone when to block the apps you chose there: during peak 1, focus blocks
            and the breaks after them.
          </p>

          {!signedIn ? (
            <p className="text-xs text-zinc-500">Sign in to connect your phone.</p>
          ) : settings === "missing" ? (
            <p className="text-xs text-zinc-500">
              Not set up yet: run migration 0007 in Supabase (docs/setup.md, section 11).
            </p>
          ) : settings === undefined ? (
            <p className="text-xs text-zinc-500">Settings not loaded yet.</p>
          ) : (
            <>
              {saved && !editing ? (
                <>
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={saved.enabled}
                      disabled={busy}
                      onChange={(e) => {
                        const enabled = e.target.checked;
                        run(() => saveBlocker({ enabled }));
                      }}
                    />
                    Block apps on my phone
                  </label>
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="min-w-0 break-all text-zinc-500">{saved.urlHint}</span>
                    <button type="button" className={small} disabled={busy} onClick={() => setEditing(true)}>
                      change
                    </button>
                    <button type="button" className={small} disabled={busy} onClick={() => run(sendTest)}>
                      Send test
                    </button>
                  </div>
                  <p className="text-xs text-zinc-500">
                    {saved.lastSentAt
                      ? `Last accepted by MacroDroid's server: ${dayTime(saved.lastSentAt, tz)}. That doesn't confirm the phone received it.`
                      : "Nothing sent yet."}
                  </p>
                  {saved.lastError && (
                    <p className="text-xs text-amber-300">
                      Last send failed: {saved.lastError}
                      {saved.enabled && " It's tried again within 15 minutes."}
                    </p>
                  )}
                </>
              ) : (
                <UrlForm
                  busy={busy}
                  onCancel={saved ? () => setEditing(false) : undefined}
                  onSave={(url) =>
                    run(async () => {
                      await saveBlocker({ url });
                      setEditing(false);
                    })
                  }
                />
              )}
              {error && (
                <p className="text-xs text-amber-300" role="alert">
                  {error}
                </p>
              )}
            </>
          )}

          <LeaveAlarm state={state} instant={instant} connected={!!saved} />

          <p className="border-t border-zinc-800 pt-3 text-xs text-zinc-400">
            Passes: {passesLeft(state, instant)} of {PASSES_PER_WEEK} left this week. Each lifts every block
            for {PASS_MINUTES} minutes.
          </p>
          {focusMed(state) ? (
            <DaysOff state={state} instant={instant} />
          ) : (
            <p className="text-xs text-zinc-500">
              No medication times your focus peaks, so only focus blocks and breaks are blocked.
            </p>
          )}
        </div>
      )}
    </section>
  );
}

const dayTime = (instant: ISODateTime, timeZone: string) =>
  new Intl.DateTimeFormat("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone,
  }).format(Date.parse(instant));

/** The Clock alarm when it's time to leave (ADR 0022): independent of blocking apps. */
function LeaveAlarm(props: { state: AppState; instant: ISODateTime; connected: boolean }) {
  const { state, instant, connected } = props;
  const { busy, error, run } = useBusy();
  const [test, setTest] = useState<string | null>(null);
  const tz = state.settings.timeZone;
  const on = !!state.leaveAlarm;
  const next = on ? nextLeaveRing(state, instant) : undefined;

  return (
    <div className="flex flex-col gap-2 border-t border-zinc-800 pt-3">
      <div className="text-xs font-semibold uppercase tracking-wider text-zinc-400">Leave alarm</div>
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={on}
          // Turning it off always works: it also turns off the pushes for ticked events.
          disabled={!connected && !on}
          onChange={(e) => dispatch({ type: "setLeaveAlarm", on: e.target.checked })}
        />
        Ring when it&apos;s time to leave
      </label>
      {on && (
        <p className="text-xs text-zinc-300">
          {next ? `Next: ${dayTime(new Date(next.ringAt).toISOString(), tz)}` : "Nothing to ring for yet."}
        </p>
      )}
      <p className="text-xs text-zinc-500">
        Rings your phone&apos;s alarm {GET_READY_MINUTES} minutes before you have to leave: for appointments
        with travel time, and for the events you tick under Calendar → Leave alarms.
      </p>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <button
          type="button"
          className={small}
          disabled={!connected || busy}
          onClick={() =>
            run(async () => {
              setTest(null);
              setTest(await sendTestAlarm());
            })
          }
        >
          Test alarm
        </button>
        {!connected && <span className="text-zinc-500">Needs the webhook address saved first.</span>}
      </div>
      {test && (
        <p className="text-xs text-zinc-300" role="status">
          Sent. Your phone should ring at {clock(Date.parse(test), tz)}.
        </p>
      )}
      {error && (
        <p className="text-xs text-amber-300" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

function UrlForm(props: { busy: boolean; onSave: (url: string) => void; onCancel?: () => void }) {
  const [url, setUrl] = useState("");
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (url.trim()) props.onSave(url.trim());
      }}
    >
      <label className="flex flex-col gap-1 text-xs text-zinc-400">
        MacroDroid webhook address
        <input
          className={input}
          type="password"
          autoComplete="off"
          placeholder="https://trigger.macrodroid.com/…"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
        />
      </label>
      <p className="text-xs text-zinc-500">
        Treat it like a password: anyone who has it can send block times.
      </p>
      <div className="flex gap-2">
        <button className={small} disabled={props.busy || !url.trim()}>
          Save
        </button>
        {props.onCancel && (
          <button type="button" className={small} onClick={props.onCancel}>
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}

/** Days without peak blocking: a weekday is set the day before or earlier. */
function DaysOff({ state, instant }: { state: AppState; instant: ISODateTime }) {
  const today = blockDay(state, instant);
  const [day, setDay] = useState("");
  const [error, setError] = useState<string | null>(null);
  const set = Object.keys(state.daysOff ?? {})
    .filter((d) => d >= today)
    .sort();
  const first = isWeekend(today) ? today : addDays(today, 1);

  return (
    <div className="flex flex-col gap-2 border-t border-zinc-800 pt-3">
      <div className="text-xs font-semibold uppercase tracking-wider text-zinc-400">Days off</div>
      <p className="text-xs text-zinc-500">
        No peak blocking that day; focus blocks and breaks still block. Weekdays: set the day before or
        earlier. During peak 1 it takes 10 minutes.
      </p>
      {set.length > 0 && (
        <ul className="flex flex-col gap-1">
          {set.map((d) => (
            <li key={d} className="flex items-center gap-2">
              <span className="min-w-0 flex-1">
                {dayName(d)}
                {d === today && <span className="text-zinc-500"> · today</span>}
              </span>
              <button
                type="button"
                className={small}
                onClick={() => dispatch({ type: "clearDayOff", day: d })}
                aria-label={`Cancel the day off on ${dayName(d)}`}
              >
                cancel
              </button>
            </li>
          ))}
        </ul>
      )}
      <form
        className="flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          const at = new Date().toISOString();
          const problem = dayOffProblem(state, day, at);
          setError(problem);
          if (problem) return;
          dispatch({ type: "setDayOff", day, at });
          setDay("");
        }}
      >
        <input
          className={input}
          type="date"
          min={first}
          aria-label="Day off"
          value={day}
          onChange={(e) => setDay(e.target.value)}
        />
        <button className={small} disabled={!day}>
          Set day off
        </button>
      </form>
      {error && <p className="text-xs text-amber-300">{error}</p>}
    </div>
  );
}
