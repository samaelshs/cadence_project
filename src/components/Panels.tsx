"use client";

import { useState } from "react";
import type { FillerTask, ISODate, Resource, Routine, WaitingOn } from "@/domain/types";
import { fillersFor, pickFiller } from "@/engine/dispatch";
import { daysBetween, weekday } from "@/engine/time";

const card = "rounded-xl border border-zinc-800 bg-zinc-900/60 p-4";
const h3 = "mb-2 text-sm font-semibold uppercase tracking-wider text-zinc-400";

/** Daily checklist (morning chain etc.). */
export function Routines(props: {
  routines: Routine[];
  done: string[];
  today: ISODate;
  onSet: (id: string, done: boolean) => void;
}) {
  const day = weekday(props.today);
  const items = props.routines
    .filter((r) => !r.days || r.days.includes(day))
    .sort((a, b) => a.order - b.order);
  const count = items.filter((r) => props.done.includes(r.id)).length;

  return (
    <section className={card}>
      <h3 className={h3}>
        Today&apos;s checklist <span className="text-zinc-500">{count}/{items.length}</span>
      </h3>
      <ul className="space-y-1">
        {items.map((r) => {
          const done = props.done.includes(r.id);
          return (
            <li key={r.id}>
              <button
                onClick={() => props.onSet(r.id, !done)}
                role="checkbox"
                aria-checked={done}
                aria-label={r.title}
                className="flex w-full items-center gap-3 rounded px-1 py-1 text-left hover:bg-zinc-800"
              >
                <span
                  className={`flex h-5 w-5 items-center justify-center rounded border ${
                    done ? "border-emerald-400 bg-emerald-400 text-zinc-900" : "border-zinc-600"
                  }`}
                >
                  {done ? "✓" : ""}
                </span>
                <span className={done ? "text-zinc-500 line-through" : ""}>{r.title}</span>
                {r.time && <span className="ml-auto text-xs text-zinc-500">{r.time}</span>}
              </button>
            </li>
          );
        })}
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
