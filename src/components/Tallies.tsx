"use client";

import { useEffect, useRef, useState } from "react";
import type { ISODateTime } from "@/domain/types";
import type { AppState } from "@/data/state";
import { dispatch } from "@/data/store";
import { talliesToday, validateTally, type Tally, type TallyNow } from "@/data/tallies";

/**
 * Tallies (ADR 0016): one-tap habit counters, kept low-key. Collapsed to one
 * line with today's counts; open for +1, undo and editing. Feedback stays
 * in this panel: no push, no reminder.
 */

const card = "rounded-xl border border-zinc-800 bg-zinc-900/60 p-4";
const h3 = "text-sm font-semibold uppercase tracking-wider text-zinc-400";
const input =
  "w-full min-w-0 rounded-lg border border-zinc-700 bg-zinc-950 px-2 py-1.5 text-sm text-zinc-100 focus:border-sky-500 focus:outline-none";
const small =
  "rounded-lg border border-zinc-700 px-2 py-1 text-xs text-zinc-300 hover:bg-zinc-800 disabled:opacity-40";

const warns = (t: TallyNow) => t.over || t.streakHit;

/** What to say under a tally, if anything. */
function feedback(t: TallyNow): string[] {
  const out: string[] = [];
  if (t.over) out.push(`${t.count} today, your limit is ${t.tally.dailyLimit}`);
  if (t.streakHit) out.push(`${t.tally.name} ${t.streak} days in a row`);
  return out;
}

export function Tallies({ state, instant }: { state: AppState; instant: ISODateTime }) {
  const list = talliesToday(state, instant);
  // Android shortcut: /?tallies=open opens this panel. Read once; this panel only renders in the browser.
  const [link] = useState(() => new URLSearchParams(window.location.search).get("tallies"));
  const [open, setOpen] = useState(link === "open");
  const [editing, setEditing] = useState(false);
  const ref = useRef<HTMLElement>(null);

  useEffect(() => {
    if (link === null) return;
    if (link === "open") ref.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    history.replaceState(null, "", location.pathname);
  }, [link]);

  const tap = (tallyId: string) =>
    dispatch({
      type: "logTally",
      entry: { id: `t-${crypto.randomUUID()}`, tallyId, at: new Date().toISOString() },
    });

  const anyWarn = list.some(warns);
  return (
    <section ref={ref} className={`${card} ${anyWarn ? "border-amber-700/70" : ""}`} aria-label="Tallies">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className="flex w-full min-w-0 items-baseline gap-2 text-left"
      >
        <span className={h3}>Tallies</span>
        <span className="min-w-0 flex-1 break-words text-xs text-zinc-500">
          {list.length === 0
            ? "none yet"
            : list.map((t, i) => (
                <span key={t.tally.id} className={warns(t) ? "text-amber-400" : ""}>
                  {i > 0 && " · "}
                  {t.tally.name} {t.count}
                </span>
              ))}
        </span>
        <span className="text-xs text-zinc-500" aria-hidden>
          {open ? "▴" : "▾"}
        </span>
      </button>

      {open && (
        <div className="mt-3">
          {editing ? (
            <TallyEditor tallies={state.tallies ?? []} onDone={() => setEditing(false)} />
          ) : (
            <>
              {list.length === 0 ? (
                <p className="text-sm text-zinc-500">
                  Count things you want to keep an eye on, one tap each. Add one under edit.
                </p>
              ) : (
                <ul className="flex flex-col gap-2">
                  {list.map((t) => (
                    <li key={t.tally.id} className="text-sm">
                      <div className="flex items-center gap-2">
                        <span className="min-w-0 flex-1 truncate text-zinc-200">{t.tally.name}</span>
                        <span
                          className={`tabular-nums ${t.over ? "text-amber-400" : "text-zinc-300"}`}
                          aria-label={`${t.count} today`}
                        >
                          {t.count}
                          {t.tally.dailyLimit !== undefined && (
                            <span className="text-zinc-600"> / {t.tally.dailyLimit}</span>
                          )}
                        </span>
                        <button
                          type="button"
                          className={small}
                          disabled={!t.lastTodayId}
                          onClick={() =>
                            t.lastTodayId && dispatch({ type: "removeTallyEntry", id: t.lastTodayId })
                          }
                          aria-label={`Undo the last ${t.tally.name}`}
                        >
                          undo
                        </button>
                        <button
                          type="button"
                          onClick={() => tap(t.tally.id)}
                          className="rounded-lg bg-zinc-800 px-3 py-1 text-sm font-medium text-zinc-100 hover:bg-zinc-700"
                          aria-label={`Add one ${t.tally.name}`}
                        >
                          +1
                        </button>
                      </div>
                      {feedback(t).map((msg) => (
                        <p key={msg} className="mt-0.5 text-xs text-amber-400">
                          {msg}
                        </p>
                      ))}
                    </li>
                  ))}
                </ul>
              )}
              <div className="mt-3 flex justify-end text-xs text-zinc-500">
                <button
                  type="button"
                  onClick={() => setEditing(true)}
                  className="underline hover:text-zinc-300"
                >
                  edit
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------- editing

/** Blank means "no rule". */
const optNumber = (s: string) => (s.trim() === "" ? undefined : Number(s));

function TallyEditor({ tallies, onDone }: { tallies: Tally[]; onDone: () => void }) {
  const move = (i: number, by: number) => {
    const ids = tallies.map((t) => t.id);
    [ids[i], ids[i + by]] = [ids[i + by], ids[i]];
    dispatch({ type: "reorderTallies", ids });
  };
  return (
    <div className="flex flex-col gap-3">
      {tallies.map((t, i) => (
        <TallyForm
          key={t.id}
          initial={t}
          onMove={{
            up: i > 0 ? () => move(i, -1) : undefined,
            down: i < tallies.length - 1 ? () => move(i, 1) : undefined,
          }}
        />
      ))}
      <TallyForm />
      <p className="text-xs text-zinc-500">
        Leave the limit or streak blank for none. Days start with the water day. No reminders: feedback only
        shows here and in the weekly review.
      </p>
      <button
        type="button"
        onClick={onDone}
        className="self-end text-xs text-zinc-500 underline hover:text-zinc-300"
      >
        done
      </button>
    </div>
  );
}

function TallyForm({
  initial,
  onMove,
}: {
  initial?: Tally;
  onMove?: { up?: () => void; down?: () => void };
}) {
  const [name, setName] = useState(initial?.name ?? "");
  const [limit, setLimit] = useState(initial?.dailyLimit?.toString() ?? "");
  const [streak, setStreak] = useState(initial?.streakAt?.toString() ?? "");
  const [errors, setErrors] = useState<string[]>([]);
  const label = "flex min-w-0 flex-col gap-1 text-xs text-zinc-400";

  return (
    <form
      className="grid grid-cols-[minmax(0,1fr)_4.5rem_4.5rem] gap-2 border-b border-zinc-800 pb-3"
      aria-label={initial ? `Edit ${initial.name}` : "Add a tally"}
      onSubmit={(e) => {
        e.preventDefault();
        const tally: Tally = {
          id: initial?.id ?? `tally-${crypto.randomUUID()}`,
          name,
          createdAt: initial?.createdAt ?? new Date().toISOString(),
          ...(optNumber(limit) !== undefined ? { dailyLimit: optNumber(limit) } : {}),
          ...(optNumber(streak) !== undefined ? { streakAt: optNumber(streak) } : {}),
        };
        const errs = validateTally(tally);
        setErrors(errs);
        if (errs.length) return;
        dispatch({ type: "upsertTally", tally });
        if (!initial) {
          setName("");
          setLimit("");
          setStreak("");
        }
      }}
    >
      <label className={label}>
        {initial ? "Name" : "New tally"}
        <input
          className={input}
          value={name}
          maxLength={60}
          placeholder={initial ? undefined : "e.g. Monster"}
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      <label className={label}>
        Limit/day
        <input
          className={input}
          type="number"
          inputMode="numeric"
          min={0}
          step={1}
          value={limit}
          onChange={(e) => setLimit(e.target.value)}
        />
      </label>
      <label className={label}>
        Streak
        <input
          className={input}
          type="number"
          inputMode="numeric"
          min={2}
          step={1}
          value={streak}
          onChange={(e) => setStreak(e.target.value)}
          aria-label="Flag this many days in a row"
        />
      </label>
      {errors.length > 0 && <p className="col-span-3 text-xs text-rose-300">{errors.join(". ")}</p>}
      <div className="col-span-3 flex flex-wrap items-center gap-2">
        <button className="rounded-lg bg-zinc-800 px-3 py-1 text-sm hover:bg-zinc-700">
          {initial ? "Save" : "Add"}
        </button>
        {initial && onMove && (
          <>
            <button
              type="button"
              className={small}
              disabled={!onMove.up}
              onClick={onMove.up}
              aria-label={`Move ${initial.name} up`}
            >
              ↑
            </button>
            <button
              type="button"
              className={small}
              disabled={!onMove.down}
              onClick={onMove.down}
              aria-label={`Move ${initial.name} down`}
            >
              ↓
            </button>
            <button
              type="button"
              className="ml-auto text-xs text-zinc-500 underline hover:text-rose-300"
              onClick={() => {
                if (confirm(`Remove “${initial.name}”? All its entries are deleted too.`))
                  dispatch({ type: "removeTally", id: initial.id });
              }}
            >
              remove
            </button>
          </>
        )}
      </div>
    </form>
  );
}
