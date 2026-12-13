"use client";

import { useState } from "react";
import type { ISODate, ISODateTime } from "@/domain/types";
import {
  checkSlot,
  endOf,
  googleCalendarLink,
  localToISO,
  needsFollowUp,
  upcomingAppointments,
  validateDoctor,
  type Appointment,
  type Doctor,
  type SlotCheck,
} from "@/data/appointments";
import type { AppState } from "@/data/state";
import { dispatch } from "@/data/store";
import { toLocal } from "@/engine/time";

const card = "rounded-xl border border-zinc-800 bg-zinc-900/60 p-4";
const h3 = "mb-2 text-sm font-semibold uppercase tracking-wider text-zinc-400";
const input =
  "w-full rounded-lg border border-zinc-700 bg-zinc-950 px-2 py-1.5 text-sm text-zinc-100 focus:border-sky-500 focus:outline-none";
const btn = "rounded-lg bg-zinc-800 px-3 py-1.5 text-sm hover:bg-zinc-700";
const primary = "rounded-lg bg-sky-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-sky-500";

const VERDICT: Record<SlotCheck["verdict"], { color: string; icon: string; label: string }> = {
  ok: { color: "#0aac23", icon: "✓", label: "Free" },
  costly: { color: "#fbb315", icon: "▲", label: "Fits, at a cost" },
  conflict: { color: "#dc3c3d", icon: "⚠", label: "Clash" },
};

const rid = (p: string) =>
  `${p}-${Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => (b % 36).toString(36)).join("")}`;

function useFmt(tz: string) {
  const time = (iso: string) =>
    new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: tz }).format(
      Date.parse(iso),
    );
  const day = (iso: string) =>
    new Intl.DateTimeFormat("en-GB", {
      weekday: "short",
      day: "numeric",
      month: "short",
      timeZone: tz,
    }).format(Date.parse(iso));
  return { time, day, when: (iso: string) => `${day(iso)}, ${time(iso)}` };
}

const doctorOf = (state: AppState, id: string) => state.doctors?.find((d) => d.id === id);

// ================================================================ main view

interface Draft {
  editingId?: string;
  doctorId: string;
  durationMinutes: number;
  travelMinutes: number;
  prep: string;
  notes: string;
  slots: { key: string; date: ISODate; time: string }[];
}

const draftFor = (d: Doctor | undefined, today: ISODate): Draft => ({
  doctorId: d?.id ?? "",
  durationMinutes: d?.durationMinutes ?? 30,
  travelMinutes: d?.travelMinutes ?? 20,
  prep: (d?.prep ?? []).join("\n"),
  notes: "",
  slots: [{ key: rid("slot"), date: today, time: "" }],
});

export function Appointments(props: {
  state: AppState;
  today: ISODate;
  instant: ISODateTime;
  onClose: () => void;
}) {
  const { state, today, instant } = props;
  const doctors = (state.doctors ?? []).filter((d) => !d.archived);
  const [draft, setDraft] = useState<Draft>(() => draftFor(doctors[0], today));
  const [justBooked, setJustBooked] = useState<string | null>(null);
  // A doctor added or archived since the draft was made: fall back to the first one.
  const current = doctors.some((d) => d.id === draft.doctorId)
    ? draft
    : { ...draftFor(doctors[0], today), slots: draft.slots };

  return (
    <section className="flex flex-col gap-4" aria-label="Appointments">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold">Appointments</h2>
        <button onClick={props.onClose} className={btn}>
          Back to now
        </button>
      </div>
      <FollowUps
        state={state}
        instant={instant}
        onBookNext={(doctorId) => setDraft(draftFor(doctorOf(state, doctorId), today))}
      />
      {doctors.length === 0 ? (
        <p className={`${card} text-sm text-zinc-400`}>
          Add a doctor below first, then check the dates they offer.
        </p>
      ) : (
        <SlotChecker
          state={state}
          today={today}
          draft={current}
          setDraft={setDraft}
          onBooked={(id) => {
            setJustBooked(id);
            setDraft(draftFor(doctorOf(state, current.doctorId), today));
          }}
        />
      )}
      <Upcoming
        state={state}
        instant={instant}
        highlight={justBooked}
        onReschedule={(a) => {
          setDraft({
            editingId: a.id,
            doctorId: a.doctorId,
            durationMinutes: a.durationMinutes,
            travelMinutes: a.travelMinutes,
            prep: a.prep.map((p) => p.text).join("\n"),
            notes: a.notes ?? "",
            slots: [{ key: rid("slot"), ...localParts(a.start, state.settings.timeZone) }],
          });
          window.scrollTo({ top: 0, behavior: "smooth" });
        }}
      />
      <Doctors state={state} />
      <History state={state} instant={instant} />
    </section>
  );
}

function localParts(iso: string, tz: string) {
  const l = toLocal(new Date(iso), tz);
  return {
    date: l.date,
    time: `${String(Math.floor(l.minutes / 60)).padStart(2, "0")}:${String(l.minutes % 60).padStart(2, "0")}`,
  };
}

// ================================================================ slot checker

function SlotChecker(props: {
  state: AppState;
  today: ISODate;
  draft: Draft;
  setDraft: (d: Draft) => void;
  onBooked: (id: string) => void;
}) {
  const { state, draft, setDraft } = props;
  const tz = state.settings.timeZone;
  const doctors = (state.doctors ?? []).filter((d) => !d.archived);
  const editing = draft.editingId && state.appointments?.find((a) => a.id === draft.editingId);

  const book = (slot: Draft["slots"][number]) => {
    const old = editing || undefined;
    const prepTexts = draft.prep
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean);
    const appointment: Appointment = {
      id: old?.id ?? rid("a"),
      doctorId: draft.doctorId,
      start: localToISO(slot.date, slot.time, tz),
      durationMinutes: draft.durationMinutes,
      travelMinutes: draft.travelMinutes,
      notes: draft.notes,
      prep: prepTexts.map(
        (text) => old?.prep.find((p) => p.text === text) ?? { id: rid("p"), text, done: false },
      ),
      status: "planned",
      inGoogleCalendar: false,
    };
    dispatch({ type: "upsertAppointment", appointment });
    props.onBooked(appointment.id);
  };

  return (
    <section className={`${card} flex flex-col gap-3`} aria-label="Check a date">
      <h3 className={h3}>{editing ? "Move appointment" : "Check offered dates"}</h3>
      <div className="grid gap-2 sm:grid-cols-[1fr_7rem_7rem]">
        <label className="text-xs text-zinc-400">
          Doctor
          <select
            className={input}
            value={draft.doctorId}
            disabled={!!editing}
            onChange={(e) => {
              const d = doctorOf(state, e.target.value);
              setDraft({ ...draftFor(d, props.today), slots: draft.slots });
            }}
          >
            {doctors.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
                {d.role ? ` · ${d.role}` : ""}
              </option>
            ))}
          </select>
        </label>
        <label className="text-xs text-zinc-400">
          Length (min)
          <input
            type="number"
            min={5}
            max={600}
            className={input}
            value={draft.durationMinutes}
            onChange={(e) => setDraft({ ...draft, durationMinutes: Number(e.target.value) })}
          />
        </label>
        <label className="text-xs text-zinc-400">
          Travel each way
          <input
            type="number"
            min={0}
            max={180}
            className={input}
            value={draft.travelMinutes}
            onChange={(e) => setDraft({ ...draft, travelMinutes: Number(e.target.value) })}
          />
        </label>
      </div>

      <p className="text-xs text-zinc-500">The dates and times they offered. Add a few to compare them.</p>
      <ul className="flex flex-col gap-3">
        {draft.slots.map((slot, i) => {
          const set = (patch: Partial<typeof slot>) =>
            setDraft({
              ...draft,
              slots: draft.slots.map((s) => (s.key === slot.key ? { ...s, ...patch } : s)),
            });
          const ready = /^\d{2}:\d{2}$/.test(slot.time) && /^\d{4}-\d{2}-\d{2}$/.test(slot.date);
          const check = ready
            ? checkSlot(state, {
                start: localToISO(slot.date, slot.time, tz),
                durationMinutes: draft.durationMinutes || 30,
                travelMinutes: draft.travelMinutes || 0,
                ignoreId: draft.editingId,
              })
            : null;
          return (
            <li key={slot.key} className="flex flex-col gap-2 rounded-lg border border-zinc-800 p-3">
              <div className="flex flex-wrap items-end gap-2">
                <label className="text-xs text-zinc-400">
                  Date
                  <input
                    type="date"
                    className={input}
                    value={slot.date}
                    min={props.today}
                    onChange={(e) => set({ date: e.target.value })}
                  />
                </label>
                <label className="text-xs text-zinc-400">
                  Time
                  <input
                    type="time"
                    className={input}
                    value={slot.time}
                    onChange={(e) => set({ time: e.target.value })}
                  />
                </label>
                {draft.slots.length > 1 && (
                  <button
                    onClick={() =>
                      setDraft({ ...draft, slots: draft.slots.filter((s) => s.key !== slot.key) })
                    }
                    className="mb-1 text-xs text-zinc-500 underline hover:text-zinc-300"
                    aria-label={`Remove option ${i + 1}`}
                  >
                    remove
                  </button>
                )}
              </div>
              {check && <SlotResult check={check} tz={tz} />}
              {check && (
                <button
                  className={`${primary} self-start`}
                  onClick={() => book(slot)}
                  disabled={!draft.doctorId}
                >
                  {editing ? "Move it here" : "Book this one"}
                </button>
              )}
            </li>
          );
        })}
      </ul>
      <button
        className={`${btn} self-start`}
        onClick={() =>
          setDraft({
            ...draft,
            slots: [
              ...draft.slots,
              { key: rid("slot"), date: draft.slots.at(-1)?.date ?? props.today, time: "" },
            ],
          })
        }
      >
        + another option
      </button>

      <div className="grid gap-2 sm:grid-cols-2">
        <label className="text-xs text-zinc-400">
          Prep (one per line, ticked off before the visit)
          <textarea
            rows={3}
            className={input}
            value={draft.prep}
            onChange={(e) => setDraft({ ...draft, prep: e.target.value })}
            placeholder="bring bloodwork results"
          />
        </label>
        <label className="text-xs text-zinc-400">
          Notes
          <textarea
            rows={3}
            className={input}
            value={draft.notes}
            onChange={(e) => setDraft({ ...draft, notes: e.target.value })}
            placeholder="body comp scan this day too"
          />
        </label>
      </div>
      {editing && (
        <button
          className={`${btn} self-start`}
          onClick={() => setDraft(draftFor(doctorOf(state, draft.doctorId), props.today))}
        >
          Stop moving it
        </button>
      )}
    </section>
  );
}

function SlotResult({ check, tz }: { check: SlotCheck; tz: string }) {
  const f = useFmt(tz);
  const v = VERDICT[check.verdict];
  const lost = Math.round((check.capacity.before - check.capacity.after) * 10) / 10;
  return (
    <div className="flex flex-col gap-1 text-sm">
      <p className="flex items-center gap-2 font-medium">
        <span style={{ color: v.color }} aria-hidden>
          {v.icon}
        </span>
        {v.label}
        <span className="font-normal text-zinc-400">
          · {f.day(check.start)}, {f.time(check.start)}–{f.time(check.end)}
          {check.leaveAt !== check.start && ` · leave ${f.time(check.leaveAt)}, back ${f.time(check.backAt)}`}
        </span>
      </p>
      <ul className="ml-6 list-disc text-xs text-zinc-300 marker:text-zinc-600">
        {check.conflicts.map((c, i) => (
          <li key={i}>
            Clashes with <b>{c.title}</b> ({f.time(c.start)}–{f.time(c.end)}
            {c.source === "appointment" ? ", appointment in Cadence" : ""})
          </li>
        ))}
        {check.asleep && <li>That&apos;s in your sleep window.</li>}
        {check.windows.length > 0 && (
          <li>
            During {check.windows.map((w) => w.label).join(" and ")}
            {check.windows.some((w) => w.focus) ? " (focus time)" : " (not focus time, so it costs little)"}
          </li>
        )}
        <li>
          {check.capacity.manual
            ? `You set this day's capacity by hand (${check.capacity.before} h); it won't change.`
            : lost > 0
              ? `Plan capacity that day: ${check.capacity.before} h → ${check.capacity.after} h (−${lost} h)`
              : `Plan capacity that day stays ${check.capacity.before} h`}
        </li>
        {check.deadlines.map((d, i) => (
          <li key={`d${i}`}>
            {d.kind} deadline {d.date === check.date ? "that day" : "the next day"}: {d.title}
          </li>
        ))}
        {check.routines.map((r, i) => (
          <li key={`r${i}`}>
            You&apos;ll be out at {r.time}: {r.title}
          </li>
        ))}
        {check.allDay.length > 0 && <li>All day: {check.allDay.join(", ")}</li>}
      </ul>
    </div>
  );
}

// ================================================================ upcoming

function GoogleButton({ a, state }: { a: Appointment; state: AppState }) {
  const mark = () => dispatch({ type: "upsertAppointment", appointment: { ...a, inGoogleCalendar: true } });
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <a
        href={googleCalendarLink(a, doctorOf(state, a.doctorId))}
        target="_blank"
        rel="noopener noreferrer"
        onClick={mark}
        className={a.inGoogleCalendar ? "text-xs text-zinc-500 underline hover:text-zinc-300" : primary}
      >
        {a.inGoogleCalendar ? "In Google Calendar ✓ (open again)" : "Add to Google Calendar"}
      </a>
      {!a.inGoogleCalendar && (
        <button onClick={mark} className="text-xs text-zinc-400 underline hover:text-zinc-200">
          already there
        </button>
      )}
    </span>
  );
}

function PrepList({ a }: { a: Appointment }) {
  if (!a.prep.length) return null;
  return (
    <ul className="flex flex-col gap-1">
      {a.prep.map((p) => (
        <li key={p.id}>
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-1"
              checked={p.done}
              onChange={(e) =>
                dispatch({ type: "setPrepDone", appointmentId: a.id, prepId: p.id, done: e.target.checked })
              }
            />
            <span className={p.done ? "text-zinc-500 line-through" : ""}>{p.text}</span>
          </label>
        </li>
      ))}
    </ul>
  );
}

function NotesField({ a }: { a: Appointment }) {
  const [text, setText] = useState(a.notes ?? "");
  return (
    <textarea
      rows={2}
      className={input}
      value={text}
      placeholder="Notes"
      aria-label="Notes"
      onChange={(e) => setText(e.target.value)}
      onBlur={() =>
        text !== (a.notes ?? "") &&
        dispatch({ type: "upsertAppointment", appointment: { ...a, notes: text } })
      }
    />
  );
}

function Upcoming(props: {
  state: AppState;
  instant: ISODateTime;
  highlight: string | null;
  onReschedule: (a: Appointment) => void;
}) {
  const { state } = props;
  const f = useFmt(state.settings.timeZone);
  const list = upcomingAppointments(state, props.instant, 365);
  return (
    <section className={card} aria-label="Upcoming appointments">
      <h3 className={h3}>Upcoming</h3>
      {list.length === 0 ? (
        <p className="text-sm text-zinc-500">Nothing booked.</p>
      ) : (
        <ul className="flex flex-col gap-4">
          {list.map((a) => {
            const d = doctorOf(state, a.doctorId);
            const leave = new Date(Date.parse(a.start) - a.travelMinutes * 60_000).toISOString();
            return (
              <li
                key={a.id}
                className={`flex flex-col gap-2 rounded-lg p-2 ${props.highlight === a.id ? "ring-1 ring-sky-500" : ""}`}
              >
                <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <span className="font-medium">
                    {f.when(a.start)} · {d?.name ?? "?"}
                    {d?.role && <span className="text-xs font-normal text-zinc-500"> {d.role}</span>}
                  </span>
                  <span className="text-xs text-zinc-400">
                    until {f.time(endOf(a))}
                    {a.travelMinutes > 0 && ` · leave ${f.time(leave)}`}
                    {d?.location && ` · ${d.location}`}
                  </span>
                </div>
                {props.highlight === a.id && !a.inGoogleCalendar && (
                  <p className="text-xs text-sky-300">
                    Booked in Cadence. Last step: add it to Google Calendar and tap Save.
                  </p>
                )}
                <PrepList a={a} />
                <NotesField key={a.notes} a={a} />
                <div className="flex flex-wrap items-center gap-3">
                  <GoogleButton a={a} state={state} />
                  <button
                    className="text-xs text-zinc-400 underline hover:text-zinc-200"
                    onClick={() => props.onReschedule(a)}
                  >
                    move
                  </button>
                  <button
                    className="text-xs text-zinc-400 underline hover:text-zinc-200"
                    onClick={() => {
                      if (
                        confirm(
                          a.inGoogleCalendar
                            ? "Cancel this appointment? Delete it from Google Calendar too."
                            : "Cancel this appointment?",
                        )
                      )
                        dispatch({ type: "upsertAppointment", appointment: { ...a, status: "cancelled" } });
                    }}
                  >
                    cancel
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <p className="mt-3 text-[11px] text-zinc-500">
        Moved an appointment that was already in Google Calendar? Add the new time there, then delete the old
        event.
      </p>
    </section>
  );
}

// ================================================================ follow-ups and history

function FollowUps(props: { state: AppState; instant: ISODateTime; onBookNext: (doctorId: string) => void }) {
  const { state } = props;
  const f = useFmt(state.settings.timeZone);
  const list = needsFollowUp(state, props.instant);
  if (list.length === 0) return null;
  return (
    <section className={`${card} border-sky-900`} aria-label="Past appointments to confirm">
      <h3 className={h3}>How did it go?</h3>
      <ul className="flex flex-col gap-3">
        {list.map((a) => {
          const d = doctorOf(state, a.doctorId);
          return (
            <li key={a.id} className="flex flex-col gap-2">
              <span className="text-sm">
                {d?.name ?? "Appointment"}, {f.when(a.start)}
              </span>
              <NotesField key={a.notes} a={a} />
              <div className="flex flex-wrap gap-2">
                <button
                  className={primary}
                  onClick={() => {
                    dispatch({ type: "upsertAppointment", appointment: { ...a, status: "done" } });
                    props.onBookNext(a.doctorId);
                  }}
                >
                  Went · book the next one
                </button>
                <button
                  className={btn}
                  onClick={() =>
                    dispatch({ type: "upsertAppointment", appointment: { ...a, status: "done" } })
                  }
                >
                  Went
                </button>
                <button
                  className={btn}
                  onClick={() =>
                    dispatch({ type: "upsertAppointment", appointment: { ...a, status: "cancelled" } })
                  }
                >
                  Didn&apos;t happen
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function History({ state, instant }: { state: AppState; instant: ISODateTime }) {
  const f = useFmt(state.settings.timeZone);
  const past = (state.appointments ?? [])
    .filter((a) => a.status === "done" && a.start < instant)
    .sort((a, b) => b.start.localeCompare(a.start));
  if (!past.length) return null;
  return (
    <details className={card}>
      <summary className="cursor-pointer text-sm font-semibold uppercase tracking-wider text-zinc-400">
        Past appointments ({past.length})
      </summary>
      <ul className="mt-3 flex flex-col gap-3">
        {past.map((a) => (
          <li key={a.id} className="flex flex-col gap-1">
            <span className="text-sm">
              {f.when(a.start)} · {doctorOf(state, a.doctorId)?.name ?? "?"}
            </span>
            <NotesField key={a.notes} a={a} />
          </li>
        ))}
      </ul>
    </details>
  );
}

// ================================================================ doctors

const emptyDoctor = (): Doctor => ({
  id: rid("d"),
  name: "",
  role: "",
  location: "",
  durationMinutes: 30,
  travelMinutes: 20,
  prep: [],
});

function Doctors({ state }: { state: AppState }) {
  const [editing, setEditing] = useState<Doctor | null>(null);
  const all = state.doctors ?? [];
  return (
    <section className={card} aria-label="Doctors">
      <div className="flex items-center justify-between">
        <h3 className={h3}>Doctors</h3>
        {!editing && (
          <button className={btn} onClick={() => setEditing(emptyDoctor())}>
            + doctor
          </button>
        )}
      </div>
      {editing && <DoctorForm doctor={editing} onDone={() => setEditing(null)} />}
      <ul className="mt-2 flex flex-col gap-2">
        {all
          .filter((d) => d.id !== editing?.id)
          .map((d) => (
            <li
              key={d.id}
              className={`flex flex-wrap items-baseline justify-between gap-2 ${d.archived ? "opacity-50" : ""}`}
            >
              <span className="text-sm">
                <b>{d.name}</b>
                {d.role && <span className="text-zinc-400"> · {d.role}</span>}
                <span className="block text-xs text-zinc-500">
                  {d.durationMinutes} min · {d.travelMinutes} min travel
                  {d.location && ` · ${d.location}`}
                  {d.prep.length > 0 && ` · prep: ${d.prep.join("; ")}`}
                </span>
              </span>
              <span className="flex gap-3 text-xs">
                <button className="text-zinc-400 underline hover:text-zinc-200" onClick={() => setEditing(d)}>
                  edit
                </button>
                <button
                  className="text-zinc-400 underline hover:text-zinc-200"
                  onClick={() => dispatch({ type: "upsertDoctor", doctor: { ...d, archived: !d.archived } })}
                >
                  {d.archived ? "restore" : "archive"}
                </button>
              </span>
            </li>
          ))}
      </ul>
    </section>
  );
}

function DoctorForm({ doctor, onDone }: { doctor: Doctor; onDone: () => void }) {
  const [d, setD] = useState(doctor);
  const [prep, setPrep] = useState(doctor.prep.join("\n"));
  const full: Doctor = {
    ...d,
    prep: prep
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean),
  };
  const errors = validateDoctor(full);
  return (
    <form
      className="flex flex-col gap-2 rounded-lg border border-zinc-800 p-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (errors.length) return;
        dispatch({ type: "upsertDoctor", doctor: full });
        onDone();
      }}
    >
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="text-xs text-zinc-400">
          Name
          <input
            className={input}
            value={d.name}
            onChange={(e) => setD({ ...d, name: e.target.value })}
            required
          />
        </label>
        <label className="text-xs text-zinc-400">
          What for
          <input
            className={input}
            value={d.role ?? ""}
            placeholder="Nutritionist"
            onChange={(e) => setD({ ...d, role: e.target.value })}
          />
        </label>
        <label className="text-xs text-zinc-400 sm:col-span-2">
          Where
          <input
            className={input}
            value={d.location ?? ""}
            placeholder="Address (goes into the Google Calendar event)"
            onChange={(e) => setD({ ...d, location: e.target.value })}
          />
        </label>
        <label className="text-xs text-zinc-400">
          Usual length (min)
          <input
            type="number"
            min={5}
            max={600}
            className={input}
            value={d.durationMinutes}
            onChange={(e) => setD({ ...d, durationMinutes: Number(e.target.value) })}
          />
        </label>
        <label className="text-xs text-zinc-400">
          Travel each way (min)
          <input
            type="number"
            min={0}
            max={180}
            className={input}
            value={d.travelMinutes}
            onChange={(e) => setD({ ...d, travelMinutes: Number(e.target.value) })}
          />
        </label>
        <label className="text-xs text-zinc-400 sm:col-span-2">
          Prep for every visit (one per line)
          <textarea
            rows={2}
            className={input}
            value={prep}
            placeholder="bring bloodwork results"
            onChange={(e) => setPrep(e.target.value)}
          />
        </label>
      </div>
      {errors.length > 0 && d.name && <p className="text-xs text-rose-300">{errors.join(" · ")}</p>}
      <div className="flex gap-2">
        <button type="submit" className={primary} disabled={errors.length > 0}>
          Save
        </button>
        <button type="button" className={btn} onClick={onDone}>
          Cancel
        </button>
      </div>
    </form>
  );
}

// ================================================================ Now-view panel

/** Side panel on the Now view: the next week's appointments with their prep, and ones to confirm. */
export function AppointmentsPanel(props: { state: AppState; instant: ISODateTime; onOpen: () => void }) {
  const { state, instant } = props;
  const f = useFmt(state.settings.timeZone);
  const soon = upcomingAppointments(state, instant, 7);
  const confirmCount = needsFollowUp(state, instant).length;
  if (!soon.length && !confirmCount) return null;
  return (
    <section className={card} aria-label="Appointments soon">
      <div className="flex items-baseline justify-between">
        <h3 className={h3}>Appointments</h3>
        <button className="text-xs text-zinc-400 underline hover:text-zinc-200" onClick={props.onOpen}>
          open
        </button>
      </div>
      {confirmCount > 0 && (
        <button className="mb-2 text-left text-sm text-sky-300 underline" onClick={props.onOpen}>
          {confirmCount === 1 ? "1 past appointment" : `${confirmCount} past appointments`} to confirm
        </button>
      )}
      <ul className="flex flex-col gap-3">
        {soon.map((a) => {
          const d = doctorOf(state, a.doctorId);
          return (
            <li key={a.id} className="flex flex-col gap-1">
              <span className="text-sm">
                <b>{f.when(a.start)}</b> · {d?.name ?? "?"}
                {a.travelMinutes > 0 && (
                  <span className="text-xs text-zinc-500">
                    {" "}
                    · leave {f.time(new Date(Date.parse(a.start) - a.travelMinutes * 60_000).toISOString())}
                  </span>
                )}
              </span>
              <PrepList a={a} />
              {a.notes && <p className="text-xs text-zinc-400">{a.notes}</p>}
              {!a.inGoogleCalendar && (
                <span>
                  <GoogleButton a={a} state={state} />
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
