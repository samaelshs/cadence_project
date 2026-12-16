"use client";

import { useState } from "react";
import type { EnergyWindow, ISODateTime, LoadClass, Obligation } from "@/domain/types";
import { dispatch } from "@/data/store";
import type { ScheduleGate } from "@/data/schedule";
import type { SlackInfo } from "@/engine/slack";
import { currentWindow } from "@/engine/time";
import type { FocusDay } from "@/data/focus";
import type { Medication } from "@/data/meds";
import { DoseTime } from "./MedsPanel";

const rid = () =>
  `b-${Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => (b % 36).toString(36)).join("")}`;

const clockIn = (tz: string) => (iso: string) =>
  new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: tz }).format(Date.parse(iso));

const btn = "rounded-lg border border-zinc-700 px-3 py-1.5 text-sm hover:bg-zinc-800";

/** "I'm busy for X": something came up; no task suggestions until then (reminders still go out). */
export function BusyButton({ instant }: { instant: ISODateTime }) {
  const [open, setOpen] = useState(false);
  const [label, setLabel] = useState("");
  const [custom, setCustom] = useState("");
  const start = (minutes: number) => {
    if (!(minutes > 0 && minutes <= 720)) return;
    const now = Date.parse(instant);
    dispatch({
      type: "upsertBusy",
      block: {
        id: rid(),
        start: new Date(now).toISOString(),
        end: new Date(now + minutes * 60_000).toISOString(),
        ...(label.trim() ? { label: label.trim() } : {}),
      },
    });
    setOpen(false);
    setLabel("");
    setCustom("");
  };

  if (!open)
    return (
      <button
        onClick={() => setOpen(true)}
        className="w-full rounded-lg border border-zinc-800 px-4 py-2 text-left text-sm text-zinc-300 hover:bg-zinc-900"
      >
        ⏸ I&apos;m busy for a while…
      </button>
    );

  return (
    <section className="flex flex-col gap-2 rounded-lg border border-zinc-700 p-3" aria-label="Mark yourself busy">
      <p className="text-sm text-zinc-300">
        No task suggestions until you&apos;re free again. Water, medication and anything set for a specific
        time still come through.
      </p>
      <input
        value={label}
        onChange={(e) => setLabel(e.target.value)}
        maxLength={100}
        placeholder="What came up? (optional, e.g. groceries)"
        aria-label="What came up"
        className="rounded-lg border border-zinc-700 bg-zinc-950 px-2 py-1.5 text-sm text-zinc-100 focus:border-sky-500 focus:outline-none"
      />
      <div className="flex flex-wrap items-center gap-2">
        {[15, 30, 60, 90, 120, 180].map((m) => (
          <button key={m} onClick={() => start(m)} className={btn}>
            {m < 60 ? `${m} min` : `${m / 60} h`}
          </button>
        ))}
        <form
          className="flex items-center gap-1"
          onSubmit={(e) => {
            e.preventDefault();
            start(Number(custom));
          }}
        >
          <input
            type="number"
            inputMode="numeric"
            min={5}
            max={720}
            value={custom}
            onChange={(e) => setCustom(e.target.value)}
            placeholder="min"
            aria-label="Other length in minutes"
            className="w-20 rounded-lg border border-zinc-700 bg-zinc-950 px-2 py-1.5 text-sm text-zinc-100"
          />
          <button disabled={!custom} className={`${btn} disabled:opacity-40`}>
            Set
          </button>
        </form>
        <button onClick={() => setOpen(false)} className="px-2 text-sm text-zinc-400 hover:text-zinc-200">
          Cancel
        </button>
      </div>
    </section>
  );
}

/** Shown instead of a suggestion when the schedule says not now. */
export function PausedCard({ gate, tz }: { gate: ScheduleGate; tz: string }) {
  const clock = clockIn(tz);
  const b = gate.busy;
  if (b?.kind === "busy" && b.block) {
    const block = b.block;
    return (
      <section className="rounded-2xl border border-violet-800 bg-violet-950/30 p-5">
        <div className="text-xs uppercase tracking-wider text-violet-300">Busy</div>
        <h2 className="mt-1 text-2xl font-semibold">
          {block.label ?? "Busy"} until {clock(block.end)}
        </h2>
        <p className="mt-2 text-sm text-zinc-300">No task suggestions meanwhile. Water and timed reminders still come.</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <button
            onClick={() => dispatch({ type: "endBusy", id: block.id, at: new Date().toISOString() })}
            className="rounded-lg bg-violet-600 px-4 py-2 text-sm font-semibold text-white hover:bg-violet-500"
          >
            I&apos;m free now
          </button>
          {[15, 30, 60].map((m) => (
            <button
              key={m}
              onClick={() =>
                dispatch({
                  type: "upsertBusy",
                  block: { ...block, end: new Date(Date.parse(block.end) + m * 60_000).toISOString() },
                })
              }
              className={btn}
            >
              +{m} min
            </button>
          ))}
        </div>
      </section>
    );
  }
  const text =
    b?.kind === "event"
      ? `In your calendar now: ${b.title}, until ${clock(b.until)}.`
      : b?.kind === "leaving"
        ? `Time to head out: ${b.title} at ${clock(b.until)}.`
        : gate.next
          ? `${gate.next.title} at ${clock(gate.next.start)}: leave by ${clock(gate.next.leaveAt)}. Only ${gate.freeMinutes} min until you need to get ready, so nothing new is suggested.`
          : "Not a good moment to start something.";
  return (
    <section className="rounded-2xl border border-sky-900 bg-sky-950/30 p-5">
      <div className="text-xs uppercase tracking-wider text-sky-300">Not now</div>
      <p className="mt-1 text-lg text-zinc-100">{text}</p>
      <p className="mt-2 text-sm text-zinc-400">
        Suggestions come back after that. You can still choose a task yourself below.
      </p>
    </section>
  );
}

/** A one-line note above the suggestion when something is coming up. */
export function NextUp({ gate, tz }: { gate: ScheduleGate; tz: string }) {
  if (!gate.next || gate.freeMinutes === undefined || gate.freeMinutes > 240) return null;
  const clock = clockIn(tz);
  return (
    <div className="rounded-lg border border-sky-900 bg-sky-950/40 px-3 py-2 text-sm text-sky-200">
      Next: <b>{gate.next.title}</b> at {clock(gate.next.start)} (leave {clock(gate.next.leaveAt)}). You have about{" "}
      {gate.freeMinutes} min, so only tasks that fit are suggested.
    </div>
  );
}

// ---------------------------------------------------------------- header explanations

const LOAD_WORD: Record<LoadClass, string> = {
  heavy: "heavy (deep focus)",
  medium: "medium",
  light: "light",
  physical: "physical",
};

function describeWindow(w: EnergyWindow): string {
  if (w.awake) return "Getting going: no tasks suggested; reminders still come.";
  if (w.allowed.length === 0) return "Rest: nothing is suggested and no reminders are sent.";
  const best = w.preferred.map((l) => LOAD_WORD[l]).join(" and ");
  const also = w.allowed.filter((l) => !w.preferred.includes(l)).map((l) => LOAD_WORD[l]);
  return `Best for ${best} work${also.length ? `; ${also.join(", ")} also allowed` : ""}.`;
}

/** The current window's name, tappable to see the whole day's windows and what each is for. */
export function WindowInfo(props: {
  windows: EnergyWindow[];
  minutes: number;
  focus?: FocusDay & { med: Medication };
  tz: string;
  instant: ISODateTime;
}) {
  const { windows, minutes, focus } = props;
  const [open, setOpen] = useState(false);
  const now = currentWindow(windows, minutes);
  // Day order: from waking (the end of sleep) round the clock.
  const sleep = windows.find((w) => w.allowed.length === 0 && !w.awake);
  const wake = sleep?.end ?? "00:00";
  const sorted = [...windows].sort(
    (a, b) => (a.start < wake ? "1" : "0").concat(a.start).localeCompare((b.start < wake ? "1" : "0").concat(b.start)),
  );
  const clock = clockIn(props.tz);
  return (
    <span className="relative">
      <button
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className="font-bold text-zinc-200 underline decoration-dotted underline-offset-4"
      >
        {now ? `${now.label} (${now.start}–${now.end})` : "no window"}
      </button>
      {open && (
        <div className="fixed right-4 top-14 z-30 w-80 max-w-[calc(100vw-2rem)] max-h-[80vh] overflow-y-auto rounded-xl border border-zinc-700 bg-zinc-900 p-3 text-left text-sm shadow-xl">
          <p className="mb-2 text-xs text-zinc-400">
            Your day is split into energy windows. Cadence only suggests work whose load fits the window you&apos;re
            in, and prefers the load the window is best for. The peaks are your highest-energy stretches.
          </p>
          {focus && (
            <p className="mb-2 rounded-lg bg-zinc-800/70 px-2 py-1.5 text-xs text-zinc-300">
              {focus.takenAt ? (
                <>
                  Timed from {focus.med.name}:{" "}
                  <DoseTime med={focus.med} date={focus.day} takenAt={focus.takenAt} tz={props.tz} instant={props.instant} />
                  . Peak 1 from {clock(focus.peakAt)}.
                </>
              ) : (
                <>
                  {focus.med.name} not logged yet: assuming {clock(focus.doseAt)}, so peak 1 from {clock(focus.peakAt)}.
                  Tick it in Medication when you take it.
                </>
              )}
            </p>
          )}
          <ul className="flex flex-col gap-1.5">
            {sorted.map((w) => (
              <li key={w.id} className={w.id === now?.id ? "text-sky-200" : "text-zinc-300"}>
                <b>{w.label}</b>{" "}
                <span className="tabular-nums text-zinc-500">
                  {w.start}–{w.end}
                </span>
                {w.id === now?.id && <span className="text-xs text-sky-400"> · now</span>}
                <span className="block text-xs text-zinc-400">{describeWindow(w)}</span>
              </li>
            ))}
          </ul>
          <button onClick={() => setOpen(false)} className="mt-2 text-xs text-zinc-400 underline">
            close
          </button>
        </div>
      )}
    </span>
  );
}

/** "X h spare" / "over capacity by X h", tappable for what it means. */
export function CapacityInfo({ slack, obligations }: { slack: Map<string, SlackInfo>; obligations: Obligation[] }) {
  const [open, setOpen] = useState(false);
  const all = [...slack.values()];
  if (!all.length) return null;
  const spare = Math.min(...all.map((s) => s.slackHours));
  // The tightest deadline: the latest one with the smallest spare (earlier ones inherit it).
  const tight = all
    .filter((s) => s.slackHours === spare)
    .sort((a, b) => b.deadline.date.localeCompare(a.deadline.date))[0];
  const due = Math.round((tight.availableHours - tight.slackHours) * 10) / 10;
  const title = obligations.find((o) => o.id === tight.obligationId)?.title;
  const h = (x: number) => `${Math.round(x * 10) / 10} h`;

  return (
    <span className="relative">
      <button
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className={`underline decoration-dotted underline-offset-4 ${spare < 0 ? "text-rose-300" : spare < 8 ? "text-amber-300" : ""}`}
      >
        {spare < 0 ? `over capacity by ${h(-spare)}` : `${h(spare)} spare in the plan`}
      </button>
      {open && (
        <div className="fixed right-4 top-14 z-30 w-80 max-w-[calc(100vw-2rem)] max-h-[80vh] overflow-y-auto rounded-xl border border-zinc-700 bg-zinc-900 p-3 text-left text-sm text-zinc-300 shadow-xl">
          <p>
            The tightest point in your plan is <b>{tight.deadline.date}</b>
            {title ? ` (${title})` : ""}. By then you have <b>{h(due)}</b> of estimated work left on everything due on
            or before that date, and <b>{h(tight.availableHours)}</b> of productive time from today (your daily hours,
            minus calendar events, appointments and busy time).
          </p>
          <p className="mt-2">
            {spare < 0 ? (
              <>
                That&apos;s <b className="text-rose-300">{h(-spare)} more work than time</b>: as planned, something won&apos;t
                fit. Options: cut scope, lower an estimate that&apos;s too high, move a soft or personal deadline, or add
                hours on some days (Plan view).
              </>
            ) : (
              <>
                That leaves <b>{h(spare)}</b> to spare: the hours you could lose (a sick day, a long errand) and still
                make every deadline.
              </>
            )}
          </p>
          <p className="mt-2 text-xs text-zinc-500">
            This is about the whole plan. The colours on the track tiles are about pace: how far each part is behind
            an even spread of its work.
          </p>
          <button onClick={() => setOpen(false)} className="mt-2 text-xs text-zinc-400 underline">
            close
          </button>
        </div>
      )}
    </span>
  );
}
