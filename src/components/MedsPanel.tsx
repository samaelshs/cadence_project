"use client";

import { useEffect, useRef, useState } from "react";
import type { ISODate } from "@/domain/types";
import type { AppState } from "@/data/state";
import { dispatch } from "@/data/store";
import {
  MED_DEFAULTS,
  isTimeCritical,
  lastTaken,
  medsForDay,
  trackedOn,
  validateMedication,
  type Medication,
} from "@/data/meds";
import { addDays, parseClock } from "@/engine/time";
import { localToISO } from "@/data/appointments";

const card = "rounded-xl border border-zinc-800 bg-zinc-900/60 p-4";
const h3 = "mb-2 text-sm font-semibold uppercase tracking-wider text-zinc-400";
const input =
  "rounded-lg border border-zinc-700 bg-zinc-950 px-2 py-1.5 text-sm text-zinc-100 focus:border-sky-500 focus:outline-none";
const link = "text-xs text-zinc-400 underline hover:text-zinc-200";
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];

const rid = () =>
  `m-${Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => (b % 36).toString(36)).join("")}`;

/** Medication (ADR 0012): today's doses, when each was taken, the last 7 days, and editing. */
export function MedsPanel({
  state,
  today,
  instant,
  tz,
}: {
  state: AppState;
  today: ISODate;
  instant: string;
  tz: string;
}) {
  const [editing, setEditing] = useState<Medication | "new" | null>(null);
  const [managing, setManaging] = useState(false);
  const ref = useRef<HTMLElement>(null);
  const day = medsForDay(state, today);
  const meds = (state.medications ?? []).filter((m) => !m.archived);
  const nowMin = parseClock(
    new Intl.DateTimeFormat("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
      timeZone: tz,
    }).format(Date.parse(instant)),
  );
  const clock = (iso: string) =>
    new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: tz }).format(
      Date.parse(iso),
    );
  const when = (iso: string) => {
    const d = new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(Date.parse(iso));
    if (d === today) return `today ${clock(iso)}`;
    if (d === addDays(today, -1)) return `yesterday ${clock(iso)}`;
    return `${new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: tz }).format(Date.parse(iso))} ${clock(iso)}`;
  };

  // From a medication notification: ?meds=open
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("meds") === "open")
      ref.current?.scrollIntoView({ block: "center" });
  }, []);

  const take = (ids: string[], at: string | null) => dispatch({ type: "setDoses", ids, date: today, at });

  if (editing) {
    return (
      <section ref={ref} className={card} aria-label="Medication">
        <MedForm
          med={editing === "new" ? undefined : editing}
          today={today}
          onDone={() => setEditing(null)}
        />
      </section>
    );
  }

  const week = Array.from({ length: 7 }, (_, i) => addDays(today, i - 6));

  return (
    <section ref={ref} className={card} aria-label="Medication">
      <div className="flex items-baseline justify-between">
        <h3 className={h3}>
          Medication{" "}
          {day.required > 0 && (
            <span className={day.taken === day.required ? "text-emerald-400" : "text-zinc-500"}>
              {day.taken}/{day.required}
            </span>
          )}
        </h3>
        <span className="flex gap-3">
          {meds.length > 0 && (
            <button onClick={() => setManaging(!managing)} className={link}>
              {managing ? "done" : "manage"}
            </button>
          )}
          <button onClick={() => setEditing("new")} className={link}>
            + add
          </button>
        </span>
      </div>

      {meds.length === 0 && (
        <p className="text-sm text-zinc-500">
          Add what you take and when. The time you took each dose is kept, and any not logged by 20:00 are in the
          evening check. Mark a dose &ldquo;must be taken on time&rdquo; to be reminded at its time.
        </p>
      )}
      {meds.length > 0 && day.items.length === 0 && (
        <p className="text-sm text-zinc-500">Nothing scheduled today.</p>
      )}

      {!managing && (
        <ul className="flex flex-col gap-1.5">
          {day.items.map(({ med: m, takenAt }) => {
            const late = !takenAt && !m.optional && m.time && nowMin >= parseClock(m.time);
            return (
              <li key={m.id} className="flex items-center gap-2">
                <button
                  onClick={() => !takenAt && take([m.id], new Date().toISOString())}
                  role="checkbox"
                  aria-checked={!!takenAt}
                  aria-label={`Taken: ${m.name}`}
                  className={`flex h-6 w-6 shrink-0 items-center justify-center rounded border ${
                    takenAt
                      ? "border-emerald-400 bg-emerald-400 text-zinc-900"
                      : late
                        ? "border-amber-400"
                        : "border-zinc-600 hover:border-emerald-400"
                  }`}
                >
                  {takenAt ? "✓" : ""}
                </button>
                <span className="min-w-0 flex-1 text-sm">
                  <span className={takenAt ? "text-zinc-400" : ""}>{m.name}</span>
                  {m.dose && <span className="text-zinc-500"> · {m.dose}</span>}
                  {m.optional && <span className="ml-1 text-[11px] text-zinc-500">(optional)</span>}
                  {m.focusAnchor && <span className="ml-1 text-[11px] text-sky-400">times your peaks</span>}
                  {m.notes && <span className="block text-xs text-zinc-500">{m.notes}</span>}
                </span>
                <span className="shrink-0 text-right text-xs">
                  {takenAt ? (
                    <>
                      <DoseTime med={m} date={today} takenAt={takenAt} tz={tz} instant={instant} />{" "}
                      <button
                        onClick={() => take([m.id], null)}
                        className="text-zinc-500 underline hover:text-zinc-300"
                      >
                        undo
                      </button>
                    </>
                  ) : (
                    <span className={late ? "text-amber-300" : "text-zinc-500"}>
                      {m.time ?? ""}
                      {late ? " · not yet" : ""}
                    </span>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      )}

      {!managing && day.items.some((x) => !x.med.optional) && (
        <div className="mt-3 border-t border-zinc-800 pt-2">
          <p className="mb-1 text-[11px] uppercase tracking-wider text-zinc-500">Last 7 days</p>
          {meds
            .filter((m) => !m.optional)
            .map((m) => (
              <div key={m.id} className="flex items-center gap-2 text-xs">
                <span className="w-28 truncate text-zinc-400">{m.name}</span>
                <span className="flex gap-1" role="img" aria-label={weekLabel(state, m, week)}>
                  {week.map((d) => {
                    const on = trackedOn(m, d);
                    const t = state.doseLog?.[d]?.[m.id];
                    return (
                      <span
                        key={d}
                        title={`${d}: ${!on ? "not scheduled or not tracked yet" : t ? `taken ${clock(t)}` : d === today ? "not yet" : "missed"}`}
                        className={`flex h-4 w-4 items-center justify-center rounded-sm text-[9px] ${
                          !on
                            ? "bg-zinc-800/40 text-zinc-600"
                            : t
                              ? "bg-emerald-500/80 text-zinc-900"
                              : d === today
                                ? "border border-zinc-600"
                                : "bg-rose-500/70 text-zinc-900"
                        }`}
                      >
                        {!on ? "" : t ? "✓" : d === today ? "" : "✕"}
                      </span>
                    );
                  })}
                </span>
              </div>
            ))}
        </div>
      )}

      {managing && (
        <ul className="flex flex-col divide-y divide-zinc-800">
          {meds.map((m) => {
            const last = lastTaken(state, m.id);
            return (
              <li key={m.id} className="flex items-center gap-2 py-2 text-sm">
                <span className="min-w-0 flex-1">
                  {m.name}
                  {m.dose && <span className="text-zinc-500"> · {m.dose}</span>}
                  <span className="block text-xs text-zinc-500">
                    {schedule(m)}
                    {last ? ` · last taken ${when(last)}` : ""}
                  </span>
                </span>
                <button onClick={() => setEditing(m)} className={link}>
                  edit
                </button>
                <button
                  onClick={() => dispatch({ type: "upsertMedication", medication: { ...m, archived: true } })}
                  className={link}
                >
                  stop taking
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/**
 * "taken 12:10", tappable to correct the time (logged late, or taken earlier
 * than ticked). For the focus medication this moves the day's peaks.
 */
export function DoseTime(props: {
  med: Medication;
  date: ISODate;
  takenAt: string;
  tz: string;
  instant: string;
  label?: string;
}) {
  const fmt = (iso: string) =>
    new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: props.tz }).format(
      Date.parse(iso),
    );
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(fmt(props.takenAt));
  const [error, setError] = useState<string | null>(null);
  if (!editing)
    return (
      <button
        onClick={() => {
          setValue(fmt(props.takenAt));
          setError(null);
          setEditing(true);
        }}
        title="Tap to correct the time"
        className="text-emerald-400 underline decoration-dotted underline-offset-2 hover:text-emerald-300"
      >
        {props.label ?? "taken"} {fmt(props.takenAt)}
      </button>
    );
  return (
    <form
      className="inline-flex items-center gap-1"
      onSubmit={(e) => {
        e.preventDefault();
        if (!/^\d{2}:\d{2}$/.test(value)) return;
        const at = localToISO(props.date, value, props.tz);
        if (Date.parse(at) > Date.parse(props.instant) + 60_000) return setError("not in the future");
        dispatch({ type: "setDoseTime", id: props.med.id, date: props.date, at });
        setEditing(false);
      }}
    >
      <input
        type="time"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        aria-label={`When you took ${props.med.name}`}
        autoFocus
        className="rounded border border-zinc-700 bg-zinc-950 px-1 py-0.5 text-xs text-zinc-100"
      />
      <button className="rounded bg-sky-600 px-2 py-0.5 text-xs text-white">Save</button>
      <button type="button" onClick={() => setEditing(false)} className="text-xs text-zinc-500 underline">
        cancel
      </button>
      {error && <span className="text-xs text-amber-300">{error}</span>}
    </form>
  );
}

function schedule(m: Medication): string {
  const days = !m.days
    ? "every day"
    : m.days.length === 1
      ? `every ${DAYS[m.days[0]]}`
      : WEEK_ORDER.filter((d) => m.days!.includes(d))
          .map((d) => DAYS[d])
          .join(", ");
  if (m.optional) return `${days}${m.time ? ` around ${m.time}` : ""}, optional`;
  const at = `${days}${m.time ? ` at ${m.time}` : ""}`;
  if (m.focusAnchor) return `${at}, reminds until taken`;
  if (!isTimeCritical(m)) return `${at}, evening check at 20:00`;
  return `${at}, reminds every ${m.repeatMinutes ?? MED_DEFAULTS.repeatMinutes} min until taken`;
}

function weekLabel(state: AppState, m: Medication, week: ISODate[]): string {
  const on = week.filter((d) => trackedOn(m, d));
  const taken = on.filter((d) => state.doseLog?.[d]?.[m.id]).length;
  return `${m.name}: taken ${taken} of ${on.length} scheduled days in the last 7`;
}

function MedForm({ med, today, onDone }: { med?: Medication; today: ISODate; onDone: () => void }) {
  const [m, setM] = useState<Medication>(
    med ?? { id: rid(), name: "", time: "", repeatMinutes: MED_DEFAULTS.repeatMinutes, since: today },
  );
  const [touched, setTouched] = useState(false);
  const days = m.days ?? [0, 1, 2, 3, 4, 5, 6];
  const candidate: Medication = { ...m, time: m.time || undefined };
  const errors = validateMedication(candidate);
  // The focus medication has its own nudges, and an optional one none.
  const canBeStrict = !m.optional && !m.focusAnchor;
  const strict = canBeStrict && !!m.strict;
  const set = (patch: Partial<Medication>) => setM((prev) => ({ ...prev, ...patch }));
  const toggleDay = (d: number) =>
    setM((prev) => {
      const cur = prev.days ?? [0, 1, 2, 3, 4, 5, 6];
      const next = cur.includes(d) ? cur.filter((x) => x !== d) : [...cur, d];
      return { ...prev, days: next.length === 7 ? undefined : next };
    });

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        setTouched(true);
        if (errors.length) return;
        dispatch({ type: "upsertMedication", medication: candidate });
        onDone();
      }}
      className="flex flex-col gap-3"
    >
      <h3 className={h3}>{med ? "Edit medication" : "Add medication"}</h3>
      <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,1fr)] gap-2">
        <label className="flex flex-col gap-1 text-xs text-zinc-400">
          Name
          <input className={input} value={m.name} onChange={(e) => set({ name: e.target.value })} autoFocus />
        </label>
        <label className="flex flex-col gap-1 text-xs text-zinc-400">
          Dose (optional)
          <input
            className={input}
            value={m.dose ?? ""}
            onChange={(e) => set({ dose: e.target.value })}
            placeholder="1 capsule"
          />
        </label>
      </div>

      <fieldset className="flex flex-col gap-1">
        <legend className="mb-1 text-xs text-zinc-400">Days</legend>
        <div className="flex flex-wrap gap-1">
          {WEEK_ORDER.map((d) => (
            <button
              type="button"
              key={d}
              onClick={() => toggleDay(d)}
              aria-pressed={days.includes(d)}
              className={`h-9 min-w-11 rounded-lg px-2 text-sm ${
                days.includes(d) ? "bg-sky-600 text-white" : "bg-zinc-800 text-zinc-400"
              }`}
            >
              {DAYS[d]}
            </button>
          ))}
        </div>
      </fieldset>

      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={!!m.optional}
          onChange={(e) => set({ optional: e.target.checked || undefined })}
          className="h-4 w-4"
        />
        Optional: log it when I take it, never remind or count it as missed
      </label>

      {canBeStrict && (
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={strict}
            onChange={(e) => set({ strict: e.target.checked || undefined })}
            className="h-4 w-4 shrink-0"
          />
          Must be taken on time
        </label>
      )}

      <div className="grid grid-cols-3 gap-2">
        <label className="flex flex-col gap-1 text-xs text-zinc-400">
          Time{m.optional ? " (optional)" : ""}
          <input
            type="time"
            className={input}
            value={m.time ?? ""}
            onChange={(e) => set({ time: e.target.value })}
          />
        </label>
        {strict && (
          <>
            <label className="flex flex-col gap-1 text-xs text-zinc-400">
              Remind every
              <select
                className={input}
                value={m.repeatMinutes ?? MED_DEFAULTS.repeatMinutes}
                onChange={(e) => set({ repeatMinutes: Number(e.target.value) })}
              >
                {[30, 45, 60, 90, 120].map((n) => (
                  <option key={n} value={n}>
                    {n} min
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-xs text-zinc-400">
              For up to
              <select
                className={input}
                value={m.untilMinutes ?? MED_DEFAULTS.untilMinutes}
                onChange={(e) => set({ untilMinutes: Number(e.target.value) })}
              >
                {[120, 240, 360, 480, 720].map((n) => (
                  <option key={n} value={n}>
                    {n / 60} h
                  </option>
                ))}
              </select>
            </label>
          </>
        )}
      </div>
      {canBeStrict && (
        <p className="text-[11px] text-zinc-500">
          {strict
            ? m.time
              ? "You get a reminder at this time, and again until you mark it taken."
              : "Set the time to be reminded at."
            : "No reminder at its time: it's counted on the summary notification, and in the evening check at 20:00 if it isn't logged."}
          {m.days?.length === 1 && " Weekly: the summary notification also mentions it the day before."}
        </p>
      )}

      {!m.optional && (
        <div className="flex flex-col gap-1">
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={!!m.focusAnchor}
              onChange={(e) => set({ focusAnchor: e.target.checked || undefined })}
              className="h-4 w-4"
            />
            Times my focus peaks (e.g. Concerta)
          </label>
          {m.focusAnchor && (
            <>
              <label className="flex items-center gap-2 text-xs text-zinc-400">
                Peak 1 starts
                <select
                  className={input}
                  value={m.onsetMinutes ?? 40}
                  onChange={(e) => set({ onsetMinutes: Number(e.target.value) })}
                >
                  {[20, 30, 40, 45, 50, 60, 75, 90].map((n) => (
                    <option key={n} value={n}>
                      {n} min
                    </option>
                  ))}
                </select>
                after taking it
              </label>
              <p className="text-[11px] text-zinc-500">
                Peak 1, the dip and peak 2 follow the time you mark it taken (correct it by tapping the time). Until
                then they assume {m.time || "12:00"}. If it isn&apos;t logged you get a nudge then, 45 min and 2 h
                later.
              </p>
            </>
          )}
        </div>
      )}

      <label className="flex flex-col gap-1 text-xs text-zinc-400">
        Notes (optional)
        <input
          className={input}
          value={m.notes ?? ""}
          onChange={(e) => set({ notes: e.target.value })}
          placeholder="e.g. with food"
        />
      </label>

      {touched && errors.length > 0 && (
        <ul className="text-xs text-amber-300">
          {errors.map((e) => (
            <li key={e}>{e}</li>
          ))}
        </ul>
      )}
      <div className="flex gap-2">
        <button type="submit" className="rounded-lg bg-sky-600 px-3 py-1.5 text-sm text-white">
          Save
        </button>
        <button type="button" onClick={onDone} className="rounded-lg bg-zinc-800 px-3 py-1.5 text-sm">
          Cancel
        </button>
      </div>
    </form>
  );
}
