"use client";

import { useState } from "react";
import type { Obligation, Step } from "@/domain/types";
import type { Suggestion } from "@/engine/dispatch";
import { useElapsedSeconds } from "./useClock";

const fmt = (sec: number) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;

const clockTime = (ms: number, timeZone: string) =>
  new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone }).format(ms);

/**
 * A running focus block: what you're on, a clear end time, what to do
 * during idle waits, and an exit ritual that leaves a breadcrumb.
 */
export function ActiveSession(props: {
  step: Step;
  obligation: Obligation;
  startedAt: string;
  timeZone: string;
  companion?: Suggestion;
  /** Set when the obligation is done in parts, in order (src/data/parts.ts). */
  parts?: Step[] | null;
  onEnd: (e: EndResult) => void;
  onCancel: () => void;
}) {
  const { step } = props;
  const elapsed = useElapsedSeconds(props.startedAt);
  const planned = step.minutes * 60;
  const over = elapsed > planned;
  const endsAt = clockTime(Date.parse(props.startedAt) + planned * 1000, props.timeZone);
  const [ending, setEnding] = useState(false);

  return (
    <section
      className={`rounded-2xl border p-5 shadow-lg ${
        over ? "border-amber-500 bg-amber-950/30" : "border-sky-700 bg-sky-950/30"
      }`}
    >
      <div className="flex items-baseline justify-between gap-3">
        <div className="text-xs uppercase tracking-wider text-sky-400">In a focus block</div>
        <div className="text-sm text-zinc-400">block ends {endsAt}</div>
      </div>
      <h2 className="mt-1 text-2xl font-semibold leading-tight">{step.title}</h2>
      <div className="mt-1 text-sm text-zinc-400">{props.obligation.title}</div>

      <div className={`mt-4 font-mono text-5xl ${over ? "text-amber-300" : "text-zinc-100"}`}>
        {fmt(elapsed)}
        <span className="ml-2 text-lg text-zinc-500">/ {step.minutes}:00</span>
      </div>
      {over && (
        <p className="mt-2 text-amber-200">
          Planned block is over. Close it out: write where you stopped, then take your break.
        </p>
      )}

      <div className="mt-4 rounded-xl bg-zinc-800/70 p-4">
        <div className="text-xs uppercase tracking-wider text-sky-400">First action</div>
        <p className="mt-1">{step.firstAction}</p>
        {step.breadcrumb && <p className="mt-2 text-sm text-amber-200">Last time: {step.breadcrumb}</p>}
      </div>

      {step.waitMinutes && props.companion && (
        <div className="mt-3 rounded-xl border border-zinc-700 p-3 text-sm">
          <span className="text-zinc-400">While waiting (~{step.waitMinutes} min): </span>
          <b>{props.companion.step.title}</b>
          <div className="text-zinc-500">{props.companion.step.firstAction}</div>
        </div>
      )}

      {!ending ? (
        <div className="mt-4 flex gap-2">
          <button
            onClick={() => setEnding(true)}
            className="rounded-lg bg-sky-600 px-5 py-2.5 font-semibold text-white hover:bg-sky-500"
          >
            End block
          </button>
          <button
            onClick={props.onCancel}
            className="rounded-lg px-3 py-2.5 text-sm text-zinc-400 hover:text-zinc-200"
          >
            Started by mistake
          </button>
        </div>
      ) : (
        <EndForm
          defaultMinutes={Math.max(1, Math.round(elapsed / 60))}
          parts={props.parts ?? null}
          activeId={step.id}
          onSubmit={props.onEnd}
          onBack={() => setEnding(false)}
        />
      )}
    </section>
  );
}

type EndResult = { minutes: number; finished: boolean; breadcrumb?: string; reachedStepId?: string | null };

function EndForm(props: {
  defaultMinutes: number;
  parts: Step[] | null;
  activeId: string;
  onSubmit: (e: EndResult) => void;
  onBack: () => void;
}) {
  // Kept as typed: a number state turns an emptied field into 0, and the
  // next digit then lands after it ("045").
  const [minutes, setMinutes] = useState(String(props.defaultMinutes));
  const parsed = Number(minutes);
  const valid = minutes.trim() !== "" && Number.isFinite(parsed) && parsed >= 0;
  const [finishedToggle, setFinished] = useState(false);
  const [crumb, setCrumb] = useState("");
  const parts = props.parts;
  // Parts: start from the last part already done (nothing changes unless you pick a later one).
  const [reached, setReached] = useState(() =>
    parts ? (parts.filter((p) => p.status === "done").at(-1)?.id ?? "") : "",
  );
  const reachedIndex = parts ? parts.findIndex((p) => p.id === reached) : -1;
  const finished = parts ? reachedIndex >= parts.findIndex((p) => p.id === props.activeId) : finishedToggle;

  return (
    <form
      className="mt-4 space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (!valid) return;
        props.onSubmit({
          minutes: parsed,
          finished,
          breadcrumb: crumb,
          ...(parts ? { reachedStepId: reached || null } : {}),
        });
      }}
    >
      <label className="flex items-center gap-3 text-sm">
        Minutes actually worked
        <input
          type="number"
          inputMode="numeric"
          min={0}
          value={minutes}
          onChange={(e) => setMinutes(e.target.value)}
          onFocus={(e) => e.target.select()}
          className="w-24 rounded bg-zinc-800 px-2 py-1"
        />
      </label>
      {parts ? (
        <label className="flex flex-col gap-1 text-sm">
          Last part you fully finished
          <select
            value={reached}
            onChange={(e) => setReached(e.target.value)}
            className="rounded bg-zinc-800 px-2 py-1.5"
          >
            <option value="">None yet</option>
            {parts.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title}
                {p.status === "done" ? " ✓" : ""}
              </option>
            ))}
          </select>
          <span className="text-xs text-zinc-500">
            {reached
              ? `${parts[reachedIndex]?.title} and everything before it are marked done; the rest stay open.`
              : "Nothing is marked done."}
          </span>
        </label>
      ) : (
        <div className="flex gap-2 text-sm">
          <button
            type="button"
            onClick={() => setFinished(false)}
            className={`rounded-lg px-3 py-1.5 ${!finished ? "bg-zinc-200 text-zinc-900" : "bg-zinc-800"}`}
          >
            Not finished yet
          </button>
          <button
            type="button"
            onClick={() => setFinished(true)}
            className={`rounded-lg px-3 py-1.5 ${finished ? "bg-emerald-400 text-zinc-900" : "bg-zinc-800"}`}
          >
            Step is done
          </button>
        </div>
      )}
      {!finished && (
        <textarea
          value={crumb}
          onChange={(e) => setCrumb(e.target.value)}
          rows={2}
          placeholder="Breadcrumb: where you stopped and the very next action"
          className="w-full rounded-lg bg-zinc-800 p-2 text-sm"
        />
      )}
      <div className="flex gap-2">
        <button
          disabled={!valid}
          className="rounded-lg bg-sky-600 px-5 py-2 font-semibold text-white hover:bg-sky-500 disabled:opacity-50"
        >
          Save
        </button>
        <button type="button" onClick={props.onBack} className="px-3 text-sm text-zinc-400">
          Back
        </button>
      </div>
    </form>
  );
}
