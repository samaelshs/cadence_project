"use client";

import { useState } from "react";
import type { ISODate } from "@/domain/types";
import type { AppState } from "@/data/state";
import { dispatch } from "@/data/store";
import { todoBuckets, validateTodo, type Todo } from "@/data/todos";
import { addDays } from "@/engine/time";

const card = "rounded-xl border border-zinc-800 bg-zinc-900/60 p-4";
const h3 = "mb-2 text-sm font-semibold uppercase tracking-wider text-zinc-400";
const input =
  "rounded-lg border border-zinc-700 bg-zinc-950 px-2 py-1.5 text-sm text-zinc-100 focus:border-sky-500 focus:outline-none";

const rid = () =>
  `t-${Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => (b % 36).toString(36)).join("")}`;

/** Dated to-dos: overdue, today, the next 7 days, and a quick add (ADR 0011). */
export function TodosPanel({ state, today }: { state: AppState; today: ISODate }) {
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState("");
  const [date, setDate] = useState(today);
  const [time, setTime] = useState("");
  const b = todoBuckets(state, today, addDays(today, 7));
  const dayName = (d: ISODate) =>
    d === addDays(today, 1)
      ? "tomorrow"
      : new Intl.DateTimeFormat("en-GB", {
          weekday: "short",
          day: "numeric",
          month: "short",
          timeZone: "UTC",
        }).format(new Date(`${d}T12:00:00Z`));
  const empty = !b.overdue.length && !b.today.length && !b.upcoming.length;

  const save = () => {
    const t: Todo = { id: rid(), title, date, ...(time ? { time } : {}), done: false };
    if (validateTodo(t).length) return;
    dispatch({ type: "upsertTodo", todo: t });
    setTitle("");
    setTime("");
    setDate(today);
    setAdding(false);
  };

  const Row = ({ t, when, late }: { t: Todo; when?: string; late?: boolean }) => (
    <li className="flex items-center gap-2">
      <button
        onClick={() => dispatch({ type: "setTodoDone", id: t.id, done: true })}
        role="checkbox"
        aria-checked={false}
        aria-label={`Done: ${t.title}`}
        className="flex h-5 w-5 shrink-0 items-center justify-center rounded border border-zinc-600 hover:border-emerald-400"
      />
      <span className="min-w-0 flex-1 text-sm">
        {t.title}
        {t.notes && <span className="block text-xs text-zinc-500">{t.notes}</span>}
      </span>
      <span className={`shrink-0 text-xs ${late ? "text-amber-300" : "text-zinc-500"}`}>
        {[when, t.time].filter(Boolean).join(" ")}
      </span>
      <button
        onClick={() => dispatch({ type: "deleteTodo", id: t.id })}
        aria-label={`Delete: ${t.title}`}
        className="shrink-0 px-1 text-zinc-600 hover:text-zinc-300"
      >
        ×
      </button>
    </li>
  );

  return (
    <section className={card} aria-label="To-dos">
      <div className="flex items-baseline justify-between">
        <h3 className={h3}>
          To-dos{" "}
          {b.doneToday > 0 && (
            <span className="font-normal normal-case text-zinc-500">· {b.doneToday} done today</span>
          )}
        </h3>
        {!adding && (
          <button
            onClick={() => setAdding(true)}
            className="text-xs text-zinc-400 underline hover:text-zinc-200"
          >
            + add
          </button>
        )}
      </div>

      {adding && (
        <form
          className="mb-3 flex flex-wrap gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <input
            className={`${input} min-w-0 flex-1 basis-full`}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g. Call the nutritionist to reschedule"
            aria-label="To-do"
            autoFocus
          />
          <input
            type="date"
            className={input}
            value={date}
            min={today}
            onChange={(e) => setDate(e.target.value)}
            aria-label="Date"
          />
          <input
            type="time"
            className={input}
            value={time}
            onChange={(e) => setTime(e.target.value)}
            aria-label="Time (optional, for a reminder)"
          />
          <button
            type="submit"
            disabled={!title.trim()}
            className="rounded-lg bg-sky-600 px-3 py-1.5 text-sm text-white disabled:opacity-50"
          >
            Add
          </button>
          <button
            type="button"
            onClick={() => setAdding(false)}
            className="rounded-lg bg-zinc-800 px-3 py-1.5 text-sm"
          >
            Cancel
          </button>
          <p className="basis-full text-[11px] text-zinc-500">
            With a time, you get a reminder then. Without, it&apos;s in one reminder when your first focus
            window starts.
          </p>
        </form>
      )}

      {empty && !adding && <p className="text-sm text-zinc-500">Nothing for the next week.</p>}
      <ul className="flex flex-col gap-1.5">
        {b.overdue.map((t) => (
          <Row key={t.id} t={t} when={`overdue · ${dayName(t.date)}`} late />
        ))}
        {b.today.map((t) => (
          <Row key={t.id} t={t} when={t.time ? "today" : undefined} />
        ))}
      </ul>
      {b.upcoming.length > 0 && (
        <>
          <p className="mt-3 text-xs uppercase tracking-wider text-zinc-500">Coming up</p>
          <ul className="mt-1 flex flex-col gap-1.5">
            {b.upcoming.map((t) => (
              <Row key={t.id} t={t} when={dayName(t.date)} />
            ))}
          </ul>
        </>
      )}
      {b.later > 0 && <p className="mt-2 text-xs text-zinc-500">+{b.later} later</p>}
    </section>
  );
}
