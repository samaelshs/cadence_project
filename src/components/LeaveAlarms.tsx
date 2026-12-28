"use client";

import { useState } from "react";
import type { ISODate, ISODateTime } from "@/domain/types";
import { toLocal } from "@/engine/time";
import { travelMinutesOf, type CalendarEvent } from "@/data/calendar";
import { eventRing, lostTicks, upcomingEvents } from "@/data/leave";
import { eventKey, GET_READY_MINUTES } from "@/data/schedule";
import type { AppState } from "@/data/state";
import { dispatch } from "@/data/store";

/**
 * Pick the calendar events the phone rings for (ADR 0022), one by one: online
 * and on-site classes share a title, so a title or a series can't decide.
 */
export function LeaveAlarms({ state, instant }: { state: AppState; instant: ISODateTime }) {
  const [open, setOpen] = useState(false);
  const [tickedOnly, setTickedOnly] = useState(false);
  const tz = state.settings.timeZone;
  const fmt = (options: Intl.DateTimeFormatOptions, ms: number) =>
    new Intl.DateTimeFormat("en-GB", { ...options, timeZone: tz }).format(ms);
  const clock = (ms: number) => fmt({ hour: "2-digit", minute: "2-digit" }, ms);
  const day = (ms: number) => fmt({ weekday: "short", day: "numeric", month: "short" }, ms);

  const events = upcomingEvents(state, instant);
  const ticked = new Set(state.leaveEvents);
  const lost = lostTicks(state, instant);
  const count = events.filter((e) => ticked.has(eventKey(e))).length;

  const byDay = new Map<ISODate, CalendarEvent[]>();
  if (open)
    for (const e of events) {
      if (tickedOnly && !ticked.has(eventKey(e))) continue;
      const date = toLocal(new Date(e.start), tz).date;
      byDay.set(date, [...(byDay.get(date) ?? []), e]);
    }

  const tick = (key: string, on: boolean) =>
    dispatch({ type: "setLeaveEvent", key, on, at: new Date().toISOString() });
  const ringText = (e: CalendarEvent) => {
    const ring = eventRing(state, e);
    if (ring === "appointment") return "rings for the appointment";
    return ring.ringAt > Date.parse(instant) ? `rings ${clock(ring.ringAt)}` : "too late to ring";
  };
  const filter = (on: boolean) =>
    `rounded-lg border px-2 py-1 text-xs ${
      on ? "border-sky-500 text-sky-300" : "border-zinc-700 text-zinc-300 hover:bg-zinc-800"
    }`;

  return (
    <div className="mt-3 border-t border-zinc-800 pt-3 text-sm">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className="flex w-full min-w-0 items-baseline gap-2 text-left"
      >
        <span className="font-medium text-zinc-300">Leave alarms</span>
        <span className="min-w-0 flex-1 text-xs text-zinc-500">
          {count ? `${count} ticked` : "none ticked"}
          {lost.length > 0 && (
            <span className="text-amber-300"> · {lost.length} no longer in the calendar</span>
          )}
        </span>
        <span className="text-xs text-zinc-500" aria-hidden>
          {open ? "▴" : "▾"}
        </span>
      </button>

      {open && (
        <div className="mt-2 flex flex-col gap-2">
          <p className="text-xs text-zinc-500">
            Tick what you have to leave home for. It rings {GET_READY_MINUTES} minutes before leaving (travel:{" "}
            {travelMinutesOf(state)} min). Appointments with travel time ring by themselves. If an event is
            moved or renamed in Google Calendar, tick it again.
          </p>
          {!state.leaveAlarm && (
            <p className="text-xs text-amber-300">
              Nothing rings yet: turn on “Ring when it&apos;s time to leave” in the Phone blocker panel.
            </p>
          )}

          {lost.length > 0 && (
            <div className="rounded-lg border border-amber-400/40 p-2">
              <p className="text-xs text-amber-300">
                No longer in the calendar, so these won&apos;t ring. Moved or renamed? Tick the new one.
              </p>
              <ul className="mt-1 flex flex-col gap-1">
                {lost.map((l) => (
                  <li key={l.key} className="flex items-start gap-2">
                    <span className="min-w-0 flex-1 break-words">
                      {day(Date.parse(l.start))}, {clock(Date.parse(l.start))}: {l.title}
                    </span>
                    <button
                      type="button"
                      onClick={() => tick(l.key, false)}
                      aria-label={`Remove the alarm for ${l.title}`}
                      className={`shrink-0 ${filter(false)}`}
                    >
                      remove
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="flex gap-2" role="group" aria-label="Which events to show">
            <button
              type="button"
              aria-pressed={!tickedOnly}
              onClick={() => setTickedOnly(false)}
              className={filter(!tickedOnly)}
            >
              All upcoming
            </button>
            <button
              type="button"
              aria-pressed={tickedOnly}
              onClick={() => setTickedOnly(true)}
              className={filter(tickedOnly)}
            >
              Ticked ({count})
            </button>
          </div>

          {byDay.size === 0 ? (
            <p className="text-xs text-zinc-500">{tickedOnly ? "Nothing ticked." : "No upcoming events."}</p>
          ) : (
            <div className="flex max-h-96 flex-col gap-3 overflow-y-auto">
              {[...byDay].map(([date, list]) => (
                <div key={date}>
                  <div className="text-xs font-semibold text-zinc-400">{day(Date.parse(list[0].start))}</div>
                  <ul>
                    {list.map((e) => {
                      const key = eventKey(e);
                      const on = ticked.has(key);
                      return (
                        <li key={key}>
                          <label className="flex items-start gap-2 py-1">
                            <input
                              type="checkbox"
                              className="mt-1 shrink-0"
                              checked={on}
                              onChange={(x) => tick(key, x.target.checked)}
                            />
                            <span className="w-11 shrink-0 tabular-nums text-zinc-400">
                              {clock(Date.parse(e.start))}
                            </span>
                            <span className={`min-w-0 flex-1 break-words ${on ? "text-sky-300" : ""}`}>
                              {e.title}
                              {on && <span className="block text-xs text-zinc-400">{ringText(e)}</span>}
                            </span>
                          </label>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
