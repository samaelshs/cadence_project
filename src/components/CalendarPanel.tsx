"use client";

import { useCallback, useEffect, useState } from "react";
import type { ISODate, ISODateTime } from "@/domain/types";
import { busyNow, busyShare, DEFAULT_TRAVEL_MINUTES, eventsOn, travelMinutesOf } from "@/data/calendar";
import { addFeed, listFeeds, refreshNow, removeFeed, type FeedRow } from "@/data/calendar-client";
import type { AppState } from "@/data/state";
import { dispatch, syncNow, useSyncStatus } from "@/data/store";
import { capacityOn } from "@/engine/time";
import { eventKey } from "@/data/schedule";
import { LeaveAlarms } from "./LeaveAlarms";

const card = "rounded-xl border border-zinc-800 bg-zinc-900/60 p-4";
const h3 = "mb-2 text-sm font-semibold uppercase tracking-wider text-zinc-400";
const input =
  "w-full rounded-lg border border-zinc-700 bg-zinc-950 px-2 py-1.5 text-sm text-zinc-100 focus:border-sky-500 focus:outline-none";

/** Today's calendar events, how they shrink today's capacity, and feed settings. */
export function CalendarPanel(props: {
  state: AppState;
  today: ISODate;
  instant: ISODateTime;
  effectiveToday: number;
}) {
  const { state, today, instant } = props;
  const sync = useSyncStatus();
  const [open, setOpen] = useState(false);
  const tz = state.settings.timeZone;
  const events = eventsOn(state, today);
  const now = busyNow(state, instant);
  const share = busyShare(state).get(today);
  const base = capacityOn(state.settings.capacity, today);
  const manual = today in state.settings.capacity.overrides;
  const fmt = (iso: string) =>
    new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: tz }).format(
      Date.parse(iso),
    );
  const connected = !!state.calendar;
  if (sync?.mode !== "signed-in" && !connected) return null;

  return (
    <section className={card} aria-label="Calendar">
      <h3 className={h3}>Calendar today</h3>
      {!connected ? (
        <p className="text-sm text-zinc-400">
          Not connected. Busy time from your calendar can lower each day&apos;s capacity.
        </p>
      ) : events.length === 0 ? (
        <p className="text-sm text-zinc-500">Nothing in the calendar today.</p>
      ) : (
        <ul className="space-y-1 text-sm">
          {events.map((e, i) => {
            const past = !e.allDay && Date.parse(e.end) <= Date.parse(instant);
            const key = eventKey(e);
            const mark = state.eventMarks?.[key];
            const set = (m: "done" | "missed" | null) => dispatch({ type: "setEventMark", key, mark: m });
            return (
              <li
                key={i}
                className={`flex items-center gap-2 ${e === now ? "font-medium text-sky-300" : ""} ${
                  mark === "done" ? "text-zinc-500" : past && !mark ? "text-zinc-400" : ""
                }`}
              >
                <span className="w-24 shrink-0 tabular-nums text-zinc-400">
                  {e.allDay ? "all day" : `${fmt(e.start)}–${fmt(e.end)}`}
                </span>
                <span className={`min-w-0 flex-1 truncate ${mark === "done" ? "line-through" : ""}`}>
                  {e.title}
                  {mark === "missed" && <span className="ml-1 text-xs text-amber-300">· not done</span>}
                </span>
                {past && (
                  <span className="flex shrink-0 gap-1" role="group" aria-label={`${e.title}: done or not`}>
                    <button
                      onClick={() => set(mark === "done" ? null : "done")}
                      aria-pressed={mark === "done"}
                      aria-label={`Done: ${e.title}`}
                      title="Done"
                      className={`h-6 w-6 rounded border text-xs ${
                        mark === "done"
                          ? "border-emerald-500 bg-emerald-500 text-zinc-900"
                          : "border-zinc-700 text-zinc-500 hover:border-emerald-400"
                      }`}
                    >
                      ✓
                    </button>
                    <button
                      onClick={() => set(mark === "missed" ? null : "missed")}
                      aria-pressed={mark === "missed"}
                      aria-label={`Not done: ${e.title}`}
                      title="Not done"
                      className={`h-6 w-6 rounded border text-xs ${
                        mark === "missed"
                          ? "border-amber-400 bg-amber-400 text-zinc-900"
                          : "border-zinc-700 text-zinc-500 hover:border-amber-400"
                      }`}
                    >
                      ✕
                    </button>
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {connected && share && (
        <p className="mt-2 text-xs text-zinc-500">
          {manual
            ? `Capacity today: ${props.effectiveToday} h (set by hand, calendar ignored).`
            : `Capacity today: ${base} h → ${props.effectiveToday} h (${Math.round(share.share * 100)}% of focus time busy, incl. travel).`}
        </p>
      )}
      {connected && <LeaveAlarms state={state} instant={instant} />}
      {sync?.mode === "signed-in" && (
        <button
          onClick={() => setOpen(!open)}
          className="mt-2 text-xs text-zinc-500 underline hover:text-zinc-300"
        >
          {open ? "close" : connected ? "calendar settings" : "Connect Google Calendar"}
        </button>
      )}
      {open && <FeedSettings state={state} />}
    </section>
  );
}

function FeedSettings({ state }: { state: AppState }) {
  const [feeds, setFeeds] = useState<FeedRow[] | null>(null);
  const [label, setLabel] = useState("");
  const [url, setUrl] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => listFeeds().then(setFeeds, (e) => setNote(String(e.message ?? e))), []);
  useEffect(() => {
    load();
  }, [load]);

  const run = async (fn: () => Promise<string>) => {
    setBusy(true);
    setNote(null);
    try {
      setNote(await fn());
    } catch (e) {
      setNote(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
      load();
    }
  };

  const refresh = async () => {
    const r = await refreshNow();
    await syncNow();
    const failed = r.feeds.filter((f) => !f.ok);
    return failed.length
      ? `Couldn't read ${failed.map((f) => `${f.label} (${f.error})`).join(", ")}. Kept the previous events.`
      : `Updated: ${r.events} events in the next 90 days.`;
  };

  const travel = travelMinutesOf(state);

  return (
    <div className="mt-3 flex flex-col gap-3 border-t border-zinc-800 pt-3 text-sm">
      {feeds?.length ? (
        <ul className="space-y-1">
          {feeds.map((f) => (
            <li key={f.id} className="flex items-start gap-2">
              <span className="flex-1">
                {f.label}
                <span className="block text-xs text-zinc-500">
                  {f.last_error
                    ? `error: ${f.last_error}`
                    : f.last_fetched_at
                      ? `checked ${new Date(f.last_fetched_at).toLocaleString("en-GB", { dateStyle: "short", timeStyle: "short" })}`
                      : "not checked yet"}
                </span>
              </span>
              <button
                disabled={busy}
                onClick={() =>
                  confirm(`Disconnect "${f.label}"?`) &&
                  run(async () => {
                    await removeFeed(f.id);
                    await refresh();
                    return "Disconnected.";
                  })
                }
                className="text-xs text-rose-300 hover:text-rose-200"
              >
                remove
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      <form
        className="flex flex-col gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          run(async () => {
            await addFeed(label, url);
            setLabel("");
            setUrl("");
            return refresh();
          });
        }}
      >
        <p className="text-xs text-zinc-400">
          Google Calendar on a computer → ⚙ Settings → your calendar under &quot;Settings for my
          calendars&quot; → <b>Integrate calendar</b> → copy <b>Secret address in iCal format</b>. Treat it
          like a password: anyone with it can read that calendar. If it leaks, reset it there.
        </p>
        <input
          className={input}
          placeholder="Name (e.g. University)"
          aria-label="Calendar name"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
        />
        <input
          className={input}
          type="password"
          autoComplete="off"
          placeholder="https://calendar.google.com/calendar/ical/…/basic.ics"
          aria-label="Secret iCal address"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
        />
        <div className="flex gap-2">
          <button
            disabled={busy || !url}
            className="rounded-lg bg-sky-500 px-3 py-1.5 font-medium text-zinc-950 hover:bg-sky-400 disabled:opacity-40"
          >
            Add calendar
          </button>
          {!!feeds?.length && (
            <button
              type="button"
              disabled={busy}
              onClick={() => run(refresh)}
              className="rounded-lg border border-zinc-700 px-3 py-1.5 hover:bg-zinc-800"
            >
              Refresh now
            </button>
          )}
        </div>
      </form>

      <label className="flex items-center gap-2 text-xs text-zinc-400">
        Travel before and after events
        <select
          className="rounded border border-zinc-700 bg-zinc-950 px-1 py-0.5 text-zinc-100"
          value={travel}
          onChange={(e) => dispatch({ type: "setTravelMinutes", minutes: Number(e.target.value) })}
        >
          {[0, 10, 20, 30, 40, 60].map((m) => (
            <option key={m} value={m}>
              {m} min{m === DEFAULT_TRAVEL_MINUTES ? " (default)" : ""}
            </option>
          ))}
        </select>
      </label>

      {note && <p className="text-xs text-zinc-300">{note}</p>}
    </div>
  );
}
