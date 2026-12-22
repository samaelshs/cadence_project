"use client";

import { useState } from "react";
import type {
  Deadline,
  DeadlineKind,
  ISODate,
  LoadClass,
  Obligation,
  ObligationStatus,
  Step,
  StepStatus,
} from "@/domain/types";
import { newId, validateObligation, validateStep } from "@/data/edit";
import type { AppState } from "@/data/state";
import { dispatch } from "@/data/store";
import { leftText, partsText } from "@/data/reports";
import { automaticMinutes, hoursLeft, projectObligations } from "@/engine/progress";
import { drivingDeadline } from "@/engine/slack";
import { addDays } from "@/engine/time";

const card = "rounded-xl border border-zinc-800 bg-zinc-900/60 p-4";
const input =
  "w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 focus:border-sky-500 focus:outline-none";
const label = "flex flex-col gap-1 text-xs text-zinc-400";
const btn = "rounded-lg px-3 py-2 text-sm";
const KINDS: DeadlineKind[] = ["official", "hard", "soft", "personal"];
const LOADS: LoadClass[] = ["heavy", "medium", "light", "physical"];
const OB_STATUS: ObligationStatus[] = ["active", "paused", "done", "dropped"];
const STEP_STATUS: StepStatus[] = ["todo", "doing", "done"];

type Editing = { kind: "ob"; value: Obligation; isNew: boolean } | { kind: "step"; value: Step; isNew: boolean };

/** Add and edit obligations and steps. Changes sync like everything else. */
export function Planner({ state, today, onClose }: { state: AppState; today: ISODate; onClose: () => void }) {
  const [editing, setEditing] = useState<Editing | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [showClosed, setShowClosed] = useState(false);

  // For display only: edits always start from the stored obligation.
  const projected = new Map(
    projectObligations(state.obligations, state.steps, state.sessions).map((o) => [o.id, o]),
  );
  const tracks = state.tracks.filter((t) => !t.archived).sort((a, b) => a.position - b.position);

  const newObligation = (trackId: string): Obligation => ({
    id: newId("o"),
    trackId,
    title: "",
    deadlines: [{ kind: "personal", date: addDays(today, 14) }],
    estimateHours: 1,
    doneHours: 0,
    status: "active",
    startDate: today,
  });

  const newStep = (obligationId: string): Step => ({
    id: newId("s"),
    obligationId,
    title: "",
    firstAction: "",
    load: "medium",
    minutes: 45,
    status: "todo",
    blockedBy: [],
    resources: [],
  });

  if (editing) {
    return editing.kind === "ob" ? (
      <ObligationForm
        state={state}
        initial={editing.value}
        isNew={editing.isNew}
        onDone={(id) => {
          setEditing(null);
          if (id) setOpen(id);
        }}
      />
    ) : (
      <StepForm state={state} initial={editing.value} isNew={editing.isNew} onDone={() => setEditing(null)} />
    );
  }

  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">Plan</h2>
        <div className="flex items-center gap-3 text-sm">
          <label className="flex items-center gap-2 text-zinc-400">
            <input type="checkbox" checked={showClosed} onChange={(e) => setShowClosed(e.target.checked)} />
            show done &amp; dropped
          </label>
          <button onClick={onClose} className={`${btn} bg-zinc-800 hover:bg-zinc-700`}>
            Back to now
          </button>
        </div>
      </div>

      {tracks.map((t) => {
        const obs = state.obligations.filter(
          (o) => o.trackId === t.id && (showClosed || o.status === "active" || o.status === "paused"),
        );
        return (
          <div key={t.id} className={card}>
            <div className="mb-2 flex items-center justify-between">
              <h3 className="text-sm font-semibold uppercase tracking-wider text-zinc-400">{t.name}</h3>
              <button
                onClick={() => setEditing({ kind: "ob", value: newObligation(t.id), isNew: true })}
                className="text-sm text-sky-400 hover:text-sky-300"
              >
                + obligation
              </button>
            </div>
            {obs.length === 0 && <p className="text-sm text-zinc-500">Nothing here.</p>}
            <ul className="flex flex-col gap-2">
              {obs.map((o) => {
                const steps = state.steps.filter((s) => s.obligationId === o.id);
                const left = steps.filter((s) => s.status !== "done").length;
                const due = drivingDeadline(o);
                const isOpen = open === o.id;
                const p = projected.get(o.id);
                return (
                  <li key={o.id} className="rounded-lg border border-zinc-800 bg-zinc-950/50">
                    <div className="flex items-start gap-2 p-3">
                      <button
                        onClick={() => setOpen(isOpen ? null : o.id)}
                        aria-expanded={isOpen}
                        className="flex-1 text-left"
                      >
                        <div className="font-medium">
                          {o.title}
                          {o.status !== "active" && (
                            <span className="ml-2 rounded bg-zinc-800 px-1.5 py-0.5 text-xs text-zinc-400">
                              {o.status}
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-zinc-500">
                          {p?.parts
                            ? `${partsText(p.parts)}${hoursLeft(p) > 0 ? ` · ${leftText(hoursLeft(p))}` : ""}`
                            : `${o.doneHours}/${o.estimateHours} h`}
                          {due && ` · ${due.kind} ${due.date}`}
                          {!p?.parts && ` · ${left} step${left === 1 ? "" : "s"} left`}
                        </div>
                      </button>
                      <button
                        onClick={() => setEditing({ kind: "ob", value: structuredClone(o), isNew: false })}
                        className="text-sm text-zinc-400 underline hover:text-zinc-200"
                      >
                        edit
                      </button>
                    </div>
                    {isOpen && (
                      <ul className="flex flex-col gap-1 border-t border-zinc-800 p-3">
                        {steps.map((s) => (
                          <li key={s.id} className="flex items-start gap-2 text-sm">
                            <span className={`flex-1 ${s.status === "done" ? "text-zinc-500 line-through" : ""}`}>
                              {s.title}{" "}
                              <span className="text-xs text-zinc-500">
                                {s.load} · {s.minutes} min{s.status === "doing" ? " · in progress" : ""}
                              </span>
                            </span>
                            <button
                              onClick={() => setEditing({ kind: "step", value: structuredClone(s), isNew: false })}
                              className="text-zinc-400 underline hover:text-zinc-200"
                            >
                              edit
                            </button>
                          </li>
                        ))}
                        <li>
                          <button
                            onClick={() => setEditing({ kind: "step", value: newStep(o.id), isNew: true })}
                            className="mt-1 text-sm text-sky-400 hover:text-sky-300"
                          >
                            + step
                          </button>
                        </li>
                      </ul>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
    </section>
  );
}

function Errors({ errors }: { errors: string[] }) {
  if (!errors.length) return null;
  return (
    <ul role="alert" className="rounded-lg bg-rose-950/50 p-3 text-sm text-rose-200">
      {errors.map((e) => (
        <li key={e}>{e}</li>
      ))}
    </ul>
  );
}

const num = (v: string) => (v === "" ? NaN : Number(v));

function ObligationForm(props: {
  state: AppState;
  initial: Obligation;
  isNew: boolean;
  onDone: (openId?: string) => void;
}) {
  const [o, setO] = useState(props.initial);
  const [tried, setTried] = useState(false);
  const errors = validateObligation(props.state, o);
  const set = (patch: Partial<Obligation>) => setO({ ...o, ...patch });
  // Recalculated as the estimate is typed.
  const [projected] = projectObligations([o], props.state.steps, props.state.sessions);
  const parts = projected.parts;
  const setDeadline = (i: number, patch: Partial<Deadline>) =>
    set({ deadlines: o.deadlines.map((d, j) => (j === i ? { ...d, ...patch } : d)) });

  const save = () => {
    setTried(true);
    if (errors.length) return;
    dispatch({ type: "upsertObligation", obligation: o });
    props.onDone(o.id);
  };

  return (
    <section className={`${card} flex flex-col gap-3`}>
      <h2 className="text-lg font-semibold">{props.isNew ? "New obligation" : "Edit obligation"}</h2>
      <label className={label}>
        Title
        <input className={input} value={o.title} onChange={(e) => set({ title: e.target.value })} autoFocus />
      </label>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <label className={label}>
          Track
          <select className={input} value={o.trackId} onChange={(e) => set({ trackId: e.target.value })}>
            {props.state.tracks.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </label>
        <label className={label}>
          Status
          <select
            className={input}
            value={o.status}
            onChange={(e) => set({ status: e.target.value as ObligationStatus })}
          >
            {OB_STATUS.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </label>
        <label className={label}>
          Estimate (h)
          <input
            className={input}
            type="number"
            inputMode="decimal"
            min={0}
            step={0.5}
            value={Number.isNaN(o.estimateHours) ? "" : o.estimateHours}
            onChange={(e) => set({ estimateHours: num(e.target.value) })}
          />
        </label>
        <label className={label}>
          {parts ? "Hours logged" : "Done (h)"}
          <input
            className={input}
            type="number"
            inputMode="decimal"
            min={0}
            step={0.25}
            value={Number.isNaN(o.doneHours) ? "" : o.doneHours}
            onChange={(e) => set({ doneHours: num(e.target.value) })}
          />
        </label>
      </div>
      {parts && (
        <p className="text-xs text-zinc-500">
          Projected total:{" "}
          {Number.isFinite(projected.estimateHours) ? (
            <span className="text-zinc-200">{Math.round(projected.estimateHours * 10) / 10} h</span>
          ) : (
            "–"
          )}
          , calculated from its {parts.total} parts. The estimate is only used for parts without their own
          projected time. Hours logged don&apos;t change the percentage: finished parts do.
        </p>
      )}
      <label className={`${label} sm:w-1/4`}>
        Pacing starts
        <input className={input} type="date" value={o.startDate} onChange={(e) => set({ startDate: e.target.value })} />
      </label>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-xs text-zinc-400">Deadlines (the earliest one drives the plan)</legend>
        {o.deadlines.map((d, i) => (
          <div
            key={i}
            className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)_auto] items-center gap-2 sm:grid-cols-[7rem_9.5rem_minmax(0,1fr)_auto]"
          >
            <select
              aria-label={`Deadline ${i + 1} kind`}
              className={input}
              value={d.kind}
              onChange={(e) => setDeadline(i, { kind: e.target.value as DeadlineKind })}
            >
              {KINDS.map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
            <input
              aria-label={`Deadline ${i + 1} date`}
              className={input}
              type="date"
              value={d.date}
              onChange={(e) => setDeadline(i, { date: e.target.value })}
            />
            <input
              aria-label={`Deadline ${i + 1} label`}
              className={`${input} order-last col-span-3 sm:order-none sm:col-span-1`}
              placeholder="label (optional)"
              value={d.label ?? ""}
              onChange={(e) => setDeadline(i, { label: e.target.value || undefined })}
            />
            <button
              aria-label={`Remove deadline ${i + 1}`}
              onClick={() => set({ deadlines: o.deadlines.filter((_, j) => j !== i) })}
              className="px-2 text-zinc-500 hover:text-rose-300"
            >
              ✕
            </button>
          </div>
        ))}
        <button
          onClick={() => set({ deadlines: [...o.deadlines, { kind: "soft", date: addDays(o.startDate, 14) }] })}
          className="self-start text-sm text-sky-400 hover:text-sky-300"
        >
          + deadline
        </button>
      </fieldset>

      {tried && <Errors errors={errors} />}
      <div className="flex gap-2">
        <button onClick={save} className={`${btn} bg-sky-500 font-medium text-zinc-950 hover:bg-sky-400`}>
          Save
        </button>
        <button onClick={() => props.onDone()} className={`${btn} text-zinc-400 hover:text-zinc-200`}>
          Cancel
        </button>
      </div>
      {!props.isNew && (
        <p className="text-xs text-zinc-500">To remove it, set the status to dropped: its history stays.</p>
      )}
    </section>
  );
}

function StepForm(props: { state: AppState; initial: Step; isNew: boolean; onDone: () => void }) {
  const [s, setS] = useState(props.initial);
  const [tried, setTried] = useState(false);
  const errors = validateStep(props.state, s);
  const set = (patch: Partial<Step>) => setS({ ...s, ...patch });
  const running = props.state.active?.stepId === s.id;
  const ob = props.state.obligations.find((o) => o.id === s.obligationId);
  const all = [...props.state.steps.filter((x) => x.obligationId === s.obligationId && x.id !== s.id), s];
  const automatic = ob ? Math.round(automaticMinutes(s, ob.estimateHours, all)) : NaN;
  const siblings = props.state.steps.filter(
    (x) => x.obligationId === s.obligationId && x.id !== s.id && x.status !== "done",
  );
  const toggle = (list: string[], id: string, on: boolean) => (on ? [...list, id] : list.filter((x) => x !== id));

  const save = () => {
    setTried(true);
    if (errors.length) return;
    dispatch({ type: "upsertStep", step: s });
    props.onDone();
  };

  return (
    <section className={`${card} flex flex-col gap-3`}>
      <h2 className="text-lg font-semibold">
        {props.isNew ? "New step" : "Edit step"}
        <span className="ml-2 text-sm font-normal text-zinc-500">{ob?.title}</span>
      </h2>
      <label className={label}>
        Title
        <input className={input} value={s.title} onChange={(e) => set({ title: e.target.value })} autoFocus />
      </label>
      <label className={label}>
        First action: the very first physical thing to do
        <input
          className={input}
          placeholder="e.g. Open the lab PDF at section 3"
          value={s.firstAction}
          onChange={(e) => set({ firstAction: e.target.value })}
        />
      </label>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <label className={label}>
          Load
          <select className={input} value={s.load} onChange={(e) => set({ load: e.target.value as LoadClass })}>
            {LOADS.map((l) => (
              <option key={l}>{l}</option>
            ))}
          </select>
        </label>
        <label className={label}>
          Block length (min)
          <input
            className={input}
            type="number"
            inputMode="numeric"
            min={5}
            step={5}
            value={Number.isNaN(s.minutes) ? "" : s.minutes}
            onChange={(e) => set({ minutes: num(e.target.value) })}
          />
        </label>
        <label className={label}>
          Projected time (min)
          <input
            className={input}
            type="number"
            inputMode="numeric"
            min={1}
            step="any"
            placeholder={Number.isFinite(automatic) ? `${automatic} (automatic)` : undefined}
            value={s.projectedMinutes === undefined || Number.isNaN(s.projectedMinutes) ? "" : s.projectedMinutes}
            onChange={(e) =>
              set({ projectedMinutes: e.target.value === "" ? undefined : Number(e.target.value) })
            }
          />
        </label>
        <label className={label}>
          Status
          <select
            className={input}
            value={s.status}
            disabled={running}
            onChange={(e) => set({ status: e.target.value as StepStatus })}
          >
            {STEP_STATUS.map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </label>
        <label className={label}>
          Waiting inside (min)
          <input
            className={input}
            type="number"
            inputMode="numeric"
            min={0}
            step={5}
            placeholder="e.g. terraform apply"
            value={s.waitMinutes ?? ""}
            onChange={(e) => set({ waitMinutes: e.target.value === "" ? undefined : Number(e.target.value) })}
          />
        </label>
      </div>

      <p className="text-xs text-zinc-500">
        Projected time is how long the whole step should take; empty means automatic. The block length is
        separate: one sitting, as suggested on the Now card.
        {all.length < 2 && " Used once the obligation has 2 or more steps."}
      </p>

      {props.state.resources.length > 0 && (
        <fieldset className="flex flex-wrap gap-3 text-sm">
          <legend className="mb-1 text-xs text-zinc-400">Needs (hidden while one is down)</legend>
          {props.state.resources.map((r) => (
            <label key={r.id} className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={s.resources.includes(r.id)}
                onChange={(e) => set({ resources: toggle(s.resources, r.id, e.target.checked) })}
              />
              {r.name}
            </label>
          ))}
        </fieldset>
      )}

      {siblings.length > 0 && (
        <fieldset className="flex flex-col gap-1 text-sm">
          <legend className="mb-1 text-xs text-zinc-400">Only after these are done</legend>
          {siblings.map((x) => (
            <label key={x.id} className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={s.blockedBy.includes(x.id)}
                onChange={(e) => set({ blockedBy: toggle(s.blockedBy, x.id, e.target.checked) })}
              />
              {x.title}
            </label>
          ))}
        </fieldset>
      )}

      {s.breadcrumb && (
        <label className={label}>
          Breadcrumb (where you stopped)
          <input className={input} value={s.breadcrumb} onChange={(e) => set({ breadcrumb: e.target.value || undefined })} />
        </label>
      )}

      {tried && <Errors errors={errors} />}
      <div className="flex flex-wrap gap-2">
        <button onClick={save} className={`${btn} bg-sky-500 font-medium text-zinc-950 hover:bg-sky-400`}>
          Save
        </button>
        <button onClick={props.onDone} className={`${btn} text-zinc-400 hover:text-zinc-200`}>
          Cancel
        </button>
        {!props.isNew && (
          <button
            disabled={running}
            title={running ? "End the running block first" : undefined}
            onClick={() => {
              if (confirm(`Delete "${s.title}"? Its logged hours stay on the obligation.`)) {
                dispatch({ type: "deleteStep", id: s.id });
                props.onDone();
              }
            }}
            className={`${btn} ml-auto text-rose-300 hover:text-rose-200 disabled:opacity-40`}
          >
            Delete step
          </button>
        )}
      </div>
    </section>
  );
}
