"use client";

import { useState } from "react";
import type { FillerTask, ISODate, Resource, Routine, WaitingOn } from "@/domain/types";
import { progressOf } from "@/data/bathroom";
import { fillersFor, pickFiller } from "@/engine/dispatch";
import { daysBetween } from "@/engine/time";

const card = "rounded-xl border border-zinc-800 bg-zinc-900/60 p-4";
const h3 = "mb-2 text-sm font-semibold uppercase tracking-wider text-zinc-400";

/** Daily checklist (morning chain etc.), with items added in the app: today only or every day. */
export function Routines(props: {
  routines: Routine[];
  /** The bathroom steps, shown as one line that opens their own view. */
  bathroom: Routine[];
  onOpenBathroom: () => void;
  done: string[];
  today: ISODate;
  onSet: (id: string, done: boolean) => void;
  onAdd: (r: { title: string; time?: string; once: boolean }) => void;
  onRemove: (id: string) => void;
}) {
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState("");
  const [time, setTime] = useState("");
  const [once, setOnce] = useState(true);
  const items = props.routines;
  const bathroom = progressOf(props.bathroom, props.done);
  // Each required bathroom step counts, as in the reports.
  const count = items.filter((r) => props.done.includes(r.id)).length + bathroom.done;
  const total = items.length + bathroom.total;
  const input =
    "rounded-lg border border-zinc-700 bg-zinc-950 px-2 py-1.5 text-sm text-zinc-100 focus:border-sky-500 focus:outline-none";

  return (
    <section className={card}>
      <div className="flex items-baseline justify-between">
        <h3 className={h3}>
          Today&apos;s checklist <span className="text-zinc-500">{count}/{total}</span>
        </h3>
        <span className="flex gap-3 text-xs text-zinc-400">
          {items.length > 0 && (
            <button onClick={() => setEditing(!editing)} className="underline hover:text-zinc-200">
              {editing ? "done" : "edit"}
            </button>
          )}
          {!adding && (
            <button onClick={() => setAdding(true)} className="underline hover:text-zinc-200">
              + add
            </button>
          )}
        </span>
      </div>
      {adding && (
        <form
          className="mb-3 flex flex-wrap gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!title.trim()) return;
            props.onAdd({ title: title.trim(), ...(time ? { time } : {}), once });
            setTitle("");
            setTime("");
            setAdding(false);
          }}
        >
          <input
            className={`${input} min-w-0 flex-1 basis-full`}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g. Chop wood"
            aria-label="Checklist item"
            autoFocus
          />
          <div className="flex overflow-hidden rounded-lg border border-zinc-700 text-sm" role="group" aria-label="How often">
            {[
              [true, "Today only"],
              [false, "Every day"],
            ].map(([v, l]) => (
              <button
                key={String(v)}
                type="button"
                aria-pressed={once === v}
                onClick={() => setOnce(v as boolean)}
                className={`px-2 py-1.5 ${once === v ? "bg-zinc-200 text-zinc-900" : "hover:bg-zinc-800"}`}
              >
                {l}
              </button>
            ))}
          </div>
          <input
            type="time"
            className={input}
            value={time}
            onChange={(e) => setTime(e.target.value)}
            aria-label="Time (optional)"
          />
          <button
            type="submit"
            disabled={!title.trim()}
            className="rounded-lg bg-sky-600 px-3 py-1.5 text-sm text-white disabled:opacity-50"
          >
            Add
          </button>
          <button type="button" onClick={() => setAdding(false)} className="rounded-lg bg-zinc-800 px-3 py-1.5 text-sm">
            Cancel
          </button>
          <p className="basis-full text-[11px] text-zinc-500">
            With a time, you get a nudge if it isn&apos;t ticked 15 min later. For another day, add a to-do instead.
          </p>
        </form>
      )}
      <ul className="space-y-1">
        {items.map((r) => {
          const done = props.done.includes(r.id);
          return (
            <li key={r.id} className="flex items-center gap-1">
              <button
                onClick={() => props.onSet(r.id, !done)}
                role="checkbox"
                aria-checked={done}
                aria-label={r.title}
                className="flex min-w-0 flex-1 items-center gap-3 rounded px-1 py-1 text-left hover:bg-zinc-800"
              >
                <span
                  className={`flex h-5 w-5 shrink-0 items-center justify-center rounded border ${
                    done ? "border-emerald-400 bg-emerald-400 text-zinc-900" : "border-zinc-600"
                  }`}
                >
                  {done ? "✓" : ""}
                </span>
                <span className={done ? "text-zinc-500 line-through" : ""}>{r.title}</span>
                {r.date && <span className="text-[10px] uppercase text-zinc-500">today only</span>}
                {r.time && <span className="ml-auto text-xs text-zinc-500">{r.time}</span>}
              </button>
              {editing && (
                <button
                  onClick={() => {
                    if (r.date || confirm(`Remove “${r.title}” from every day's checklist?`)) props.onRemove(r.id);
                  }}
                  aria-label={`Remove: ${r.title}`}
                  className="shrink-0 px-1 text-zinc-500 hover:text-rose-300"
                >
                  ×
                </button>
              )}
            </li>
          );
        })}
        {props.bathroom.length > 0 && (
          <li>
            <button
              onClick={props.onOpenBathroom}
              className="flex w-full items-center gap-3 rounded px-1 py-1 text-left hover:bg-zinc-800"
            >
              <span
                aria-hidden
                className={`flex h-5 w-5 shrink-0 items-center justify-center rounded border ${
                  bathroom.complete ? "border-emerald-400 bg-emerald-400 text-zinc-900" : "border-zinc-600"
                }`}
              >
                {bathroom.complete ? "✓" : ""}
              </span>
              <span className={bathroom.complete ? "text-zinc-500" : ""}>
                Bathroom{bathroom.total > 0 && ` ${bathroom.done}/${bathroom.total}`}
              </span>
              <span className="ml-auto text-zinc-500" aria-hidden>
                ›
              </span>
            </button>
          </li>
        )}
      </ul>
    </section>
  );
}

/** "I have X minutes": filler tasks, kept out of the ranking. */
export function Fillers(props: {
  fillers: FillerTask[];
  onProgress: (id: string, p: FillerTask["progress"]) => void;
}) {
  const [minutes, setMinutes] = useState<number | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const open = props.fillers.filter((f) => f.progress < 100);
  const fit = minutes ? fillersFor(props.fillers, minutes) : [];
  const next = (p: FillerTask["progress"]): FillerTask["progress"] =>
    p === 0 ? 50 : p === 50 ? 100 : 0;

  return (
    <section className={card}>
      <h3 className={h3}>
        Got a gap? <span className="text-zinc-500">{open.length} small tasks</span>
      </h3>
      <div className="flex flex-wrap gap-2">
        {[5, 15, 30, 60].map((m) => (
          <button
            key={m}
            onClick={() => {
              setMinutes(m);
              setPicked(pickFiller(props.fillers, m)?.id ?? null);
            }}
            className={`rounded-lg px-3 py-1.5 text-sm ${
              minutes === m ? "bg-zinc-200 text-zinc-900" : "bg-zinc-800 hover:bg-zinc-700"
            }`}
          >
            {m} min
          </button>
        ))}
      </div>
      {minutes && (
        <ul className="mt-3 space-y-1 text-sm">
          {fit.length === 0 && <li className="text-zinc-500">Nothing that small. Rest instead.</li>}
          {fit.map((f) => (
            <li key={f.id} className="flex items-center gap-2">
              <button
                onClick={() => props.onProgress(f.id, next(f.progress))}
                title="0 → 50 → 100%"
                className="w-12 shrink-0 rounded bg-zinc-800 py-0.5 text-center text-xs hover:bg-zinc-700"
              >
                {f.progress}%
              </button>
              <span className={f.id === picked ? "font-semibold text-sky-300" : ""}>
                {f.id === picked && "→ "}
                {f.title}
              </span>
              <span className="ml-auto text-xs text-zinc-500">{f.sizeMinutes}m</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Things owed by other people, oldest chase date first. */
export function Waiting(props: {
  items: WaitingOn[];
  today: ISODate;
  onResolve: (id: string) => void;
}) {
  const open = props.items
    .filter((w) => !w.resolved)
    .sort((a, b) => a.chaseBy.localeCompare(b.chaseBy));
  if (open.length === 0) return null;

  return (
    <section className={card}>
      <h3 className={h3}>Waiting on</h3>
      <ul className="space-y-2 text-sm">
        {open.map((w) => {
          const d = daysBetween(props.today, w.chaseBy);
          return (
            <li key={w.id} className="flex items-start gap-2">
              <div className="min-w-0 flex-1">
                <div>{w.what}</div>
                <div className={`text-xs ${d <= 0 ? "text-amber-300" : "text-zinc-500"}`}>
                  {w.who} · {d < 0 ? `chase now (${-d}d overdue)` : d === 0 ? "chase today" : `chase in ${d}d`}
                </div>
              </div>
              <button
                onClick={() => props.onResolve(w.id)}
                className="shrink-0 rounded bg-zinc-800 px-2 py-1 text-xs hover:bg-zinc-700"
              >
                Got it
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Resources currently marked unavailable, with a way to bring them back. */
export function DownResources(props: {
  resources: Resource[];
  instant: string;
  timeZone: string;
  onRestore: (id: string) => void;
}) {
  const now = Date.parse(props.instant);
  const down = props.resources.filter(
    (r) => r.unavailableUntil && Date.parse(r.unavailableUntil) > now,
  );
  if (down.length === 0) return null;
  const t = (iso: string) =>
    new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: props.timeZone }).format(
      Date.parse(iso),
    );
  return (
    <div className="flex flex-wrap gap-2">
      {down.map((r) => (
        <span key={r.id} className="flex items-center gap-2 rounded-full bg-rose-950 px-3 py-1 text-xs text-rose-200">
          {r.name} down until {t(r.unavailableUntil!)}
          <button onClick={() => props.onRestore(r.id)} className="underline">
            it&apos;s back
          </button>
        </span>
      ))}
    </div>
  );
}
