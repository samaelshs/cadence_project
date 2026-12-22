"use client";

import { useState } from "react";
import type { ISODate, ISODateTime, Routine } from "@/domain/types";
import { bathroomSteps, firstTask, progressOf, setUpBathroom } from "@/data/bathroom";
import { nextOrder } from "@/data/checklist";
import type { AppState } from "@/data/state";
import { dispatch } from "@/data/store";

/**
 * The bathroom routine (ADR 0019), opened by the QR code on the bathroom
 * wall (/?routine=bathroom) or from the checklist. Used half asleep: big
 * targets, one tap each, nothing to decide.
 */

const input =
  "min-w-0 rounded-lg border border-zinc-700 bg-zinc-950 px-2 py-2 text-base text-zinc-100 focus:border-sky-500 focus:outline-none";
const small =
  "h-10 min-w-10 rounded-lg border border-zinc-700 px-2 text-sm text-zinc-300 hover:bg-zinc-800 disabled:opacity-40";
const big = "w-full rounded-xl bg-sky-600 px-4 py-4 text-lg font-semibold text-white hover:bg-sky-500";

export function Bathroom(props: {
  state: AppState;
  today: ISODate;
  instant: ISODateTime;
  onClose: () => void;
}) {
  const { state, today, instant } = props;
  const [editing, setEditing] = useState(false);
  const steps = bathroomSteps(state);
  const ticked = state.routineLog[today] ?? [];
  const progress = progressOf(steps, ticked);
  const edit = editing && steps.length > 0;

  return (
    <section className="rounded-2xl border border-zinc-600 bg-zinc-900 p-4" aria-label="Bathroom routine">
      <div className="flex items-center gap-3">
        <h2 className="min-w-0 flex-1 text-xl font-semibold">
          Bathroom{" "}
          {progress.total > 0 && (
            <span className="tabular-nums text-zinc-400">
              {progress.done}/{progress.total}
            </span>
          )}
        </h2>
        {steps.length > 0 && (
          <button
            type="button"
            onClick={() => setEditing(!editing)}
            className="px-2 py-2 text-sm text-zinc-400 underline hover:text-zinc-200"
          >
            {edit ? "finish editing" : "edit"}
          </button>
        )}
        <button
          type="button"
          onClick={props.onClose}
          aria-label="Close"
          className="-mr-2 h-11 w-11 shrink-0 text-lg text-zinc-400 hover:text-zinc-200"
        >
          ✕
        </button>
      </div>

      {steps.length === 0 ? (
        <div className="mt-3 flex flex-col gap-3">
          <p className="text-zinc-300">
            {setUpBathroom(state, today)
              .routines.map((r) => (r.optional ? `${r.title} (optional)` : r.title))
              .join(", ")}
            . You can change the steps afterwards.
          </p>
          <button type="button" className={big} onClick={() => dispatch(setUpBathroom(state, today))}>
            Set up
          </button>
        </div>
      ) : edit ? (
        <Editor state={state} steps={steps} today={today} />
      ) : (
        <>
          <ul className="mt-3 flex flex-col gap-2">
            {steps.map((r) => {
              const done = ticked.includes(r.id);
              return (
                <li key={r.id}>
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={done}
                    onClick={() => dispatch({ type: "setRoutine", id: r.id, today, done: !done })}
                    className={`flex min-h-16 w-full items-center gap-4 rounded-xl border px-4 py-3 text-left text-lg ${
                      done ? "border-emerald-800 bg-emerald-950/40" : "border-zinc-700 bg-zinc-800/70"
                    }`}
                  >
                    <span
                      aria-hidden
                      className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border-2 ${
                        done ? "border-emerald-400 bg-emerald-400 text-zinc-900" : "border-zinc-500"
                      }`}
                    >
                      {done ? "✓" : ""}
                    </span>
                    <span className={`min-w-0 flex-1 break-words ${done ? "text-zinc-400" : ""}`}>
                      {r.title}
                    </span>
                    {r.optional && <span className="shrink-0 text-sm text-zinc-400">optional</span>}
                  </button>
                </li>
              );
            })}
          </ul>
          {progress.complete && (
            <div className="mt-4 flex flex-col gap-3">
              <p className="text-center text-xl font-semibold text-emerald-400" role="status">
                Done
              </p>
              <button type="button" className={big} onClick={props.onClose}>
                Close
              </button>
            </div>
          )}
          <Preview state={state} instant={instant} />
        </>
      )}
    </section>
  );
}

/** Read-only: what's likely to come first. Nothing to choose here. */
function Preview({ state, instant }: { state: AppState; instant: ISODateTime }) {
  const first = firstTask(state, instant);
  if (!first) return null;
  const at =
    first.peakAt &&
    new Intl.DateTimeFormat("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
      timeZone: state.settings.timeZone,
    }).format(Date.parse(first.peakAt));
  return (
    <p className="mt-4 break-words text-sm text-zinc-400">
      {at ? `Peak 1 starts at ${at}. Likely first: ${first.title}` : `Now: ${first.title}`}
    </p>
  );
}

// ---------------------------------------------------------------- editing

function Editor({ state, steps, today }: { state: AppState; steps: Routine[]; today: ISODate }) {
  const [title, setTitle] = useState("");
  const move = (i: number, by: number) => {
    const ids = steps.map((r) => r.id);
    [ids[i], ids[i + by]] = [ids[i + by], ids[i]];
    dispatch({ type: "reorderGroup", group: "bathroom", ids });
  };
  return (
    <div className="mt-3 flex flex-col gap-3">
      <ul className="flex flex-col gap-3">
        {steps.map((r, i) => (
          <StepEditor
            // A rename from another device replaces the text being shown.
            key={`${r.id} ${r.title}`}
            step={r}
            onUp={i > 0 ? () => move(i, -1) : undefined}
            onDown={i < steps.length - 1 ? () => move(i, 1) : undefined}
          />
        ))}
      </ul>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (!title.trim()) return;
          dispatch({
            type: "upsertMyRoutine",
            routine: {
              id: `r-${crypto.randomUUID().slice(0, 8)}`,
              title: title.trim(),
              order: nextOrder(state),
              group: "bathroom",
              addedOn: today,
            },
          });
          setTitle("");
        }}
      >
        <input
          className={`${input} flex-1`}
          value={title}
          maxLength={200}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="New step"
          aria-label="New step"
        />
        <button
          className="rounded-lg bg-sky-600 px-4 text-white disabled:opacity-50"
          disabled={!title.trim()}
        >
          Add
        </button>
      </form>
    </div>
  );
}

function StepEditor({ step, onUp, onDown }: { step: Routine; onUp?: () => void; onDown?: () => void }) {
  const [title, setTitle] = useState(step.title);
  const save = (optional = !!step.optional) => {
    const next = title.trim() || step.title; // an emptied name goes back to the old one
    setTitle(next);
    if (next === step.title && optional === !!step.optional) return;
    dispatch({
      type: "upsertMyRoutine",
      routine: { ...step, title: next, optional: optional || undefined },
    });
  };
  return (
    <li className="flex flex-col gap-2 border-b border-zinc-800 pb-3">
      <input
        className={`${input} w-full`}
        value={title}
        maxLength={200}
        aria-label={`Name of ${step.title}`}
        onChange={(e) => setTitle(e.target.value)}
        onBlur={() => save()}
        onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
      />
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className={small}
          disabled={!onUp}
          onClick={onUp}
          aria-label={`Move ${step.title} up`}
        >
          ↑
        </button>
        <button
          type="button"
          className={small}
          disabled={!onDown}
          onClick={onDown}
          aria-label={`Move ${step.title} down`}
        >
          ↓
        </button>
        <label className="flex h-10 items-center gap-2 px-1 text-sm text-zinc-300">
          <input
            type="checkbox"
            className="h-5 w-5"
            checked={!!step.optional}
            onChange={(e) => save(e.target.checked)}
          />
          optional
        </label>
        <button
          type="button"
          className="ml-auto h-10 px-2 text-sm text-zinc-400 underline hover:text-rose-300"
          onClick={() => {
            if (confirm(`Remove “${step.title}” from the bathroom routine?`))
              dispatch({ type: "removeRoutine", id: step.id });
          }}
          aria-label={`Remove ${step.title}`}
        >
          remove
        </button>
      </div>
    </li>
  );
}
