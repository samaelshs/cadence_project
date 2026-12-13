"use client";

import type { Seed } from "@/domain/types";
import {
  activeConstraints,
  breakDue,
  skipBreak,
  cancelSession,
  cantNow,
  clearConstraints,
  endSession,
  setFillerProgress,
  setResourceAvailable,
  setWaitingResolved,
  startSession,
  toDispatchInput,
  toggleRoutine,
} from "@/data/state";
import { reset, update, useCadence } from "@/data/store";
import { companionFor, dispatch } from "@/engine/dispatch";
import { computeSlack } from "@/engine/slack";
import { ActiveSession } from "./ActiveSession";
import { Drawer, NowCard } from "./NowCard";
import { DownResources, Fillers, Routines, Waiting } from "./Panels";
import { TrackRail } from "./TrackRail";
import { useClock } from "./useClock";

const fmtHM = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

export function CadenceApp({ seed, source }: { seed: Seed; source: "personal" | "example" }) {
  const state = useCadence(seed);
  const clock = useClock(state?.settings.timeZone);
  if (!state || !clock) {
    return <main className="p-6 text-zinc-500">Loading…</main>;
  }

  const input = toDispatchInput(state, clock);
  const result = dispatch(input);
  const slack = computeSlack(state.obligations, state.settings.capacity, clock.today);
  const spare = Math.min(...[...slack.values()].map((s) => s.slackHours));
  const constraints = activeConstraints(state, clock.today);
  const tz = state.settings.timeZone;

  const active = state.active;
  const activeStep = active && state.steps.find((s) => s.id === active.stepId);
  const activeOb = activeStep && state.obligations.find((o) => o.id === activeStep.obligationId);

  const pause = breakDue(state, clock.instant);
  const start = (stepId: string) => update((s) => startSession(s, stepId, clock.instant));

  return (
    <main className="mx-auto flex w-full max-w-5xl flex-col gap-4 p-4 sm:p-6">
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="text-xl font-bold tracking-tight">Cadence</h1>
        <div className="flex flex-wrap items-center gap-3 text-sm text-zinc-400">
          <span>
            {fmtHM(clock.minutes)} · <b className="text-zinc-200">{result.window?.label ?? "no window"}</b>
          </span>
          {Number.isFinite(spare) && (
            <span className={spare < 0 ? "text-rose-300" : spare < 8 ? "text-amber-300" : ""}>
              {spare < 0 ? `over capacity by ${(-spare).toFixed(1)} h` : `${spare.toFixed(1)} h spare in the plan`}
            </span>
          )}
        </div>
      </header>

      {source === "example" && (
        <div className="rounded-lg bg-zinc-800 px-3 py-2 text-sm text-zinc-300">
          Showing example data. Add <code>seed/personal.json</code> to use your own.
        </div>
      )}

      <TrackRail
        tracks={state.tracks}
        obligations={state.obligations}
        slack={slack}
        capacity={state.settings.capacity}
        lastTouched={state.lastTouched}
        today={clock.today}
      />

      <DownResources
        resources={state.resources}
        instant={clock.instant}
        timeZone={tz}
        onRestore={(id) => update((s) => setResourceAvailable(s, id))}
      />
      {(constraints.loadCeiling || constraints.maxMinutes) && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {constraints.loadCeiling && (
            <span className="rounded-full bg-zinc-800 px-3 py-1">max load: {constraints.loadCeiling}</span>
          )}
          {constraints.maxMinutes && (
            <span className="rounded-full bg-zinc-800 px-3 py-1">≤ {constraints.maxMinutes} min</span>
          )}
          <button onClick={() => update(clearConstraints)} className="text-zinc-400 underline">
            clear
          </button>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-[1fr_20rem]">
        <div className="flex flex-col gap-3">
          {active && activeStep && activeOb ? (
            <ActiveSession
              step={activeStep}
              obligation={activeOb}
              startedAt={active.startedAt}
              timeZone={tz}
              companion={companionFor(activeStep, result.ranked)}
              onEnd={(e) => update((s) => endSession(s, { ...e, instant: clock.instant, today: clock.today }))}
              onCancel={() => update(cancelSession)}
            />
          ) : pause ? (
            <section className="rounded-2xl border border-emerald-800 bg-emerald-950/30 p-6">
              <div className="text-xs uppercase tracking-wider text-emerald-400">Break</div>
              <h2 className="mt-1 text-2xl font-semibold">
                Away from the desk until{" "}
                {new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: tz }).format(
                  Date.parse(pause.until),
                )}
              </h2>
              <p className="mt-2 text-zinc-300">
                {pause.afterMinutes} min block done. Water, a small meal, stand up. No screens needed.
              </p>
              <button
                onClick={() => update(skipBreak)}
                className="mt-4 rounded-lg px-3 py-2 text-sm text-zinc-400 hover:text-zinc-200"
              >
                Skip break
              </button>
            </section>
          ) : result.now ? (
            <>
              <NowCard
                s={result.now}
                resources={state.resources}
                onStart={start}
                onCantNow={(reason, stepId) =>
                  update((s) => cantNow(s, reason, clock.instant, clock.today, stepId))
                }
              />
              <Drawer items={result.alternatives} onStart={start} />
            </>
          ) : (
            <section className="rounded-2xl border border-zinc-800 p-6 text-zinc-300">
              {result.window && result.window.allowed.length === 0
                ? `${result.window.label}: nothing is scheduled now. Rest is part of the plan.`
                : "Nothing fits right now. Take a gap task, or clear the filters above."}
            </section>
          )}
        </div>

        <aside className="flex flex-col gap-3">
          <Routines
            routines={state.routines}
            done={state.routineLog[clock.today] ?? []}
            today={clock.today}
            onToggle={(id) => update((s) => toggleRoutine(s, id, clock.today))}
          />
          <Fillers
            fillers={state.fillers}
            onProgress={(id, p) => update((s) => setFillerProgress(s, id, p))}
          />
          <Waiting
            items={state.waitingOn}
            today={clock.today}
            onResolve={(id) => update((s) => setWaitingResolved(s, id, true))}
          />
        </aside>
      </div>

      <footer className="mt-6 flex justify-between text-xs text-zinc-600">
        <span>
          v0.1 · data stored on this device · {source} seed
        </span>
        <button
          onClick={() => {
            if (confirm("Erase all progress on this device and reload from the seed?")) reset(seed);
          }}
          className="underline hover:text-zinc-400"
        >
          reset local data
        </button>
      </footer>
    </main>
  );
}
