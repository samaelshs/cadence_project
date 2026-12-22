"use client";

import { useEffect, useState } from "react";
import type { Seed } from "@/domain/types";
import { effectiveCapacity } from "@/data/calendar";
import { scheduleGate } from "@/data/schedule";
import { focusDay, focusMed, liveWindows } from "@/data/focus";
import { checklistFor, nextOrder } from "@/data/checklist";
import { activeConstraints, breakDue, toDispatchInput, type SeedSource } from "@/data/state";
import { dispatch, reset, useCadence } from "@/data/store";
import { companionFor, dispatch as rank } from "@/engine/dispatch";
import { projectObligations } from "@/engine/progress";
import { computeSlack } from "@/engine/slack";
import { capacityOn } from "@/engine/time";
import { AccountBar } from "./AccountBar";
import { ActiveSession } from "./ActiveSession";
import { CalendarPanel } from "./CalendarPanel";
import { Hydration } from "./Hydration";
import { Tallies } from "./Tallies";
import { Drawer, NowCard, PickYourself } from "./NowCard";
import { DownResources, Fillers, Routines, Waiting } from "./Panels";
import { Planner } from "./Planner";
import { Reports } from "./Reports";
import { WeeklyReview } from "./WeeklyReview";
import { YourData } from "./YourData";
import { BlockedBanner, PhoneBlocker, type NextAction } from "./PhoneBlocker";
import { Bathroom } from "./Bathroom";
import { bathroomSteps } from "@/data/bathroom";
import { useBlockerSync } from "@/data/blocker-client";
import { AppointmentsPanel, Appointments } from "./Appointments";
import { CaptureBox } from "./CaptureBox";
import { TodosPanel } from "./TodosPanel";
import { FeedbackPanel } from "./FeedbackPanel";
import { orderedParts } from "@/data/parts";
import { MedsPanel } from "./MedsPanel";
import { TrackRail } from "./TrackRail";
import { BusyButton, CapacityInfo, NextUp, PausedCard, WindowInfo } from "./Schedule";
import { useClock } from "./useClock";
import { useNotificationCleanup } from "./useNotificationCleanup";

const fmtHM = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

type View = "now" | "plan" | "appointments" | "reports" | "review";
const VIEWS: View[] = ["now", "plan", "appointments", "reports", "review"];

export function CadenceApp({ seed, source }: { seed: Seed; source: SeedSource }) {
  const state = useCadence(seed, source);
  const clock = useClock(state?.settings.timeZone);
  // Close notifications about things already done in the app (ADR 0004).
  useNotificationCleanup(state);
  // Tell the phone when a saved change moves the block times (ADR 0018).
  useBlockerSync();
  // MacroDroid opens /?blocked=open when it blocks an app: show the banner.
  const [blocked, setBlocked] = useState(
    () =>
      typeof window !== "undefined" && new URLSearchParams(window.location.search).get("blocked") === "open",
  );
  // The QR code on the bathroom wall opens /?routine=bathroom (ADR 0019).
  const [bathroom, setBathroom] = useState(
    () =>
      typeof window !== "undefined" &&
      new URLSearchParams(window.location.search).get("routine") === "bathroom",
  );
  // From the Sunday notification: ?review=week opens the weekly review.
  const [view, setView] = useState<View>(() =>
    typeof window !== "undefined" && new URLSearchParams(window.location.search).get("review") === "week"
      ? "review"
      : "now",
  );
  // Opened once: drop ?review=week, ?blocked=open or ?routine=bathroom so a reload or reopening the app starts on "now".
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    if (p.has("review") || p.has("blocked") || p.has("routine"))
      history.replaceState(null, "", window.location.pathname);
  }, []);
  if (!state || !clock) {
    return <main className="p-6 text-zinc-500">Loading…</main>;
  }

  const result = rank(toDispatchInput(state, clock));
  const capacity = effectiveCapacity(state);
  const projected = projectObligations(state.obligations, state.steps, state.sessions);
  const slack = computeSlack(projected, capacity, clock.today);
  const constraints = activeConstraints(state, clock.today);
  const tz = state.settings.timeZone;
  const { instant, today } = clock;

  const active = state.active;
  const activeStep = active && state.steps.find((s) => s.id === active.stepId);
  const activeOb = activeStep && state.obligations.find((o) => o.id === activeStep.obligationId);

  const pause = breakDue(state, instant);
  const gate = scheduleGate(state, instant);
  const fd = focusDay(state, instant);
  const fmed = focusMed(state);
  const focus = fd && fmed ? { ...fd, med: fmed } : undefined;
  const start = (stepId: string) => dispatch({ type: "startSession", stepId, instant });

  /** For the blocked banner: what the Now column shows below. */
  const nextAction: NextAction | undefined =
    activeStep && activeOb
      ? { label: "In a focus block", title: activeStep.title, detail: activeStep.firstAction }
      : pause
        ? { label: "Break", title: "Away from the desk: water, a small meal, stand up." }
        : !gate.paused && result.now
          ? {
              label: "Now",
              title: result.now.step.title,
              detail: result.now.step.firstAction,
              start: () => {
                setView("now");
                start(result.now!.step.id);
              },
            }
          : undefined;

  return (
    <main className="mx-auto flex w-full max-w-5xl flex-col gap-4 p-4 sm:p-6">
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="text-xl font-bold tracking-tight">Cadence</h1>
        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-3 text-sm text-zinc-400">
          {/* Phones: the tabs scroll sideways instead of widening the page. */}
          <nav
            className="-mx-1 flex max-w-full gap-1 overflow-x-auto px-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
            aria-label="Views"
          >
            {VIEWS.map((v) => (
              <button
                key={v}
                onClick={(e) => {
                  setView(v);
                  e.currentTarget.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
                }}
                aria-pressed={view === v}
                className={`shrink-0 rounded-lg border px-3 py-1 capitalize ${
                  view === v
                    ? "border-zinc-500 bg-zinc-800 text-zinc-100"
                    : "border-zinc-700 text-zinc-300 hover:bg-zinc-800"
                }`}
              >
                {v}
              </button>
            ))}
          </nav>
          <span>
            {fmtHM(clock.minutes)} · <WindowInfo
              windows={liveWindows(state, instant)}
              minutes={clock.minutes}
              focus={focus}
              tz={tz}
              instant={instant}
            />
          </span>
          <CapacityInfo slack={slack} obligations={projected} />
        </div>
      </header>

      {bathroom && view === "now" && (
        <Bathroom state={state} today={today} instant={instant} onClose={() => setBathroom(false)} />
      )}
      {blocked && (
        <BlockedBanner state={state} instant={instant} next={nextAction} onClose={() => setBlocked(false)} />
      )}
      <AccountBar />
      <CaptureBox state={state} instant={instant} />

      {state.seedSource === "example" && (
        <div className="rounded-lg bg-zinc-800 px-3 py-2 text-sm text-zinc-300">
          Showing example data. Sign in to load your own.
        </div>
      )}

      <TrackRail
        tracks={state.tracks}
        obligations={projected}
        slack={slack}
        capacity={capacity}
        lastTouched={state.lastTouched}
        today={today}
        state={state}
      />

      <DownResources
        resources={state.resources}
        instant={instant}
        timeZone={tz}
        onRestore={(resourceId) => dispatch({ type: "setResourceAvailable", resourceId })}
      />
      {(constraints.loadCeiling || constraints.maxMinutes) && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {constraints.loadCeiling && (
            <span className="rounded-full bg-zinc-800 px-3 py-1">max load: {constraints.loadCeiling}</span>
          )}
          {constraints.maxMinutes && (
            <span className="rounded-full bg-zinc-800 px-3 py-1">≤ {constraints.maxMinutes} min</span>
          )}
          <button onClick={() => dispatch({ type: "clearConstraints" })} className="text-zinc-400 underline">
            clear
          </button>
        </div>
      )}

      {view === "plan" ? (
        <Planner state={state} today={today} onClose={() => setView("now")} />
      ) : view === "appointments" ? (
        <Appointments state={state} today={today} instant={instant} onClose={() => setView("now")} />
      ) : view === "review" ? (
        <WeeklyReview state={state} today={today} instant={instant} onClose={() => setView("now")} />
      ) : view === "reports" ? (
        <Reports state={state} today={today} instant={instant} onClose={() => setView("now")} />
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
          <div className="flex min-w-0 flex-col gap-3">
            {active && activeStep && activeOb ? (
              <ActiveSession
                step={activeStep}
                obligation={activeOb}
                startedAt={active.startedAt}
                timeZone={tz}
                companion={companionFor(activeStep, result.ranked)}
                parts={orderedParts(state, activeOb.id)}
                onEnd={(e) =>
                  dispatch({ type: "endSession", ...e, instant: new Date().toISOString(), today })
                }
                onCancel={() => dispatch({ type: "cancelSession" })}
              />
            ) : pause ? (
              <section className="rounded-2xl border border-emerald-800 bg-emerald-950/30 p-6">
                <div className="text-xs uppercase tracking-wider text-emerald-400">Break</div>
                <h2 className="mt-1 text-2xl font-semibold">
                  Away from the desk until{" "}
                  {new Intl.DateTimeFormat("en-GB", {
                    hour: "2-digit",
                    minute: "2-digit",
                    timeZone: tz,
                  }).format(Date.parse(pause.until))}
                </h2>
                <p className="mt-2 text-zinc-300">
                  {pause.afterMinutes} min block done. Water, a small meal, stand up. No screens needed.
                </p>
                <button
                  onClick={() => dispatch({ type: "skipBreak", endedAt: pause.endedAt })}
                  className="mt-4 rounded-lg px-3 py-2 text-sm text-zinc-400 hover:text-zinc-200"
                >
                  Skip break
                </button>
              </section>
            ) : gate.paused ? (
              <>
                <PausedCard gate={gate} tz={tz} />
                {gate.busy?.kind !== "busy" && <BusyButton instant={instant} />}
                <PickYourself
                  tracks={state.tracks}
                  obligations={state.obligations}
                  steps={state.steps}
                  today={today}
                  onStart={start}
                />
              </>
            ) : result.now ? (
              <>
                <NextUp gate={gate} tz={tz} />
                <NowCard
                  s={result.now}
                  resources={state.resources}
                  onStart={start}
                  onCantNow={(reason, stepId) =>
                    dispatch({ type: "cantNow", reason, instant, today, stepId })
                  }
                />
                <Drawer items={result.alternatives} onStart={start} />
                <BusyButton instant={instant} />
                <PickYourself
                  tracks={state.tracks}
                  obligations={state.obligations}
                  steps={state.steps}
                  today={today}
                  onStart={start}
                />
              </>
            ) : (
              <>
                <section className="rounded-2xl border border-zinc-800 p-6 text-zinc-300">
                  {result.window?.awake && focus
                    ? `${result.window.label}: bathroom, breakfast, the rest of your meds. Peak 1 starts at ${new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: tz }).format(Date.parse(focus.peakAt))}.`
                    : result.window && result.window.allowed.length === 0 && !result.window.awake
                    ? `${result.window.label}: nothing is scheduled now. Rest is part of the plan.`
                    : gate.next && gate.freeMinutes !== undefined
                      ? `About ${gate.freeMinutes} min until you need to get ready for ${gate.next.title}, and nothing open is that short. Take a gap task or choose a task yourself.`
                      : "Nothing fits right now. Take a gap task, clear the filters above, or choose a task yourself."}
                </section>
                <BusyButton instant={instant} />
                <PickYourself
                  tracks={state.tracks}
                  obligations={state.obligations}
                  steps={state.steps}
                  today={today}
                  onStart={start}
                />
              </>
            )}
          </div>

          <aside className="flex min-w-0 flex-col gap-3">
            <CalendarPanel
              state={state}
              today={today}
              instant={instant}
              effectiveToday={capacityOn(capacity, today)}
            />
            <MedsPanel state={state} today={today} instant={instant} tz={tz} />
            <TodosPanel state={state} today={today} />
            <AppointmentsPanel state={state} instant={instant} onOpen={() => setView("appointments")} />
            <Routines
              routines={checklistFor(state, today).filter((r) => !r.group)}
              bathroom={bathroomSteps(state)}
              onOpenBathroom={() => {
                setBathroom(true);
                window.scrollTo({ top: 0, behavior: "smooth" });
              }}
              done={state.routineLog[today] ?? []}
              today={today}
              onSet={(id, done) => dispatch({ type: "setRoutine", id, today, done })}
              onAdd={(r) =>
                dispatch({
                  type: "upsertMyRoutine",
                  routine: {
                    id: `r-${crypto.randomUUID().slice(0, 8)}`,
                    title: r.title,
                    order: nextOrder(state),
                    ...(r.time ? { time: r.time } : {}),
                    ...(r.once ? { date: today } : {}),
                    addedOn: today,
                  },
                })
              }
              onRemove={(id) => dispatch({ type: "removeRoutine", id })}
            />
            <Hydration state={state} instant={instant} />
            <Tallies state={state} instant={instant} />
            <Fillers
              fillers={state.fillers}
              onProgress={(id, progress) => dispatch({ type: "setFillerProgress", id, progress })}
            />
            <Waiting
              items={state.waitingOn}
              today={today}
              onResolve={(id) => dispatch({ type: "setWaitingResolved", id, resolved: true })}
            />
            <FeedbackPanel state={state} />
            <PhoneBlocker state={state} instant={instant} />
          </aside>
        </div>
      )}

      <footer className="mt-6 flex flex-wrap justify-between gap-y-3 text-xs text-zinc-600">
        <span>v0.1 · {state.seedSource} data</span>
        <button
          onClick={() => {
            if (
              confirm("Erase this device's copy? If you're signed in, your account's data downloads again.")
            )
              reset(seed, source);
          }}
          className="underline hover:text-zinc-400"
        >
          reset this device
        </button>
        <YourData timeZone={tz} />
      </footer>
    </main>
  );
}
