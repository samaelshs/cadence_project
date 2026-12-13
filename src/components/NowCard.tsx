"use client";

import { useState } from "react";
import type { CantNowReason, Resource } from "@/domain/types";
import type { Suggestion } from "@/engine/dispatch";

const LOAD_LABEL = { heavy: "Heavy", medium: "Medium", light: "Light", physical: "Physical" };

export function SuggestionMeta({ s }: { s: Suggestion }) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400">
      <span className="rounded bg-zinc-800 px-2 py-0.5 text-zinc-200">{s.track.name}</span>
      <span>{s.obligation.title}</span>
      <span>·</span>
      <span>{LOAD_LABEL[s.step.load]}</span>
      <span>·</span>
      <span>{s.step.minutes} min</span>
      {s.due && (
        <>
          <span>·</span>
          <span>due {s.due}</span>
        </>
      )}
    </div>
  );
}

/** The one main suggestion: first action up front, reasons on request. */
export function NowCard(props: {
  s: Suggestion;
  resources: Resource[];
  onStart: (stepId: string) => void;
  onCantNow: (reason: CantNowReason, stepId: string) => void;
}) {
  const { s } = props;
  const [why, setWhy] = useState(false);
  const [cant, setCant] = useState(false);

  return (
    <section className="rounded-2xl border border-zinc-700 bg-zinc-900 p-5 shadow-lg">
      <div className="text-xs uppercase tracking-wider text-zinc-500">Now</div>
      <h2 className="mt-1 text-2xl font-semibold leading-tight">{s.step.title}</h2>
      <div className="mt-2">
        <SuggestionMeta s={s} />
      </div>

      <div className="mt-4 rounded-xl bg-zinc-800/70 p-4">
        <div className="text-xs uppercase tracking-wider text-sky-400">First action</div>
        <p className="mt-1 text-lg">{s.step.firstAction}</p>
        {s.step.breadcrumb && (
          <p className="mt-3 border-t border-zinc-700 pt-3 text-sm text-amber-200">
            Last time: {s.step.breadcrumb}
          </p>
        )}
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        <button
          onClick={() => props.onStart(s.step.id)}
          className="rounded-lg bg-sky-600 px-5 py-2.5 font-semibold text-white hover:bg-sky-500"
        >
          Start
        </button>
        <button
          onClick={() => setCant((v) => !v)}
          className="rounded-lg border border-zinc-600 px-4 py-2.5 text-zinc-200 hover:bg-zinc-800"
        >
          Can&apos;t now
        </button>
        <button
          onClick={() => setWhy((v) => !v)}
          className="rounded-lg px-3 py-2.5 text-sm text-zinc-400 hover:text-zinc-200"
        >
          {why ? "Hide why" : "Why this?"}
        </button>
      </div>

      {why && (
        <ul className="mt-3 space-y-1 text-sm text-zinc-300">
          {s.reasons.map((r) => (
            <li key={r.factor} className="flex gap-2">
              <span className="w-10 shrink-0 text-right font-mono text-zinc-500">+{r.points}</span>
              <span>{r.text}</span>
            </li>
          ))}
          <li className="flex gap-2 border-t border-zinc-800 pt-1">
            <span className="w-10 shrink-0 text-right font-mono text-zinc-400">{s.score}</span>
            <span className="text-zinc-500">total score</span>
          </li>
        </ul>
      )}

      {cant && (
        <CantNowPanel
          s={s}
          resources={props.resources}
          onPick={(r) => {
            setCant(false);
            props.onCantNow(r, s.step.id);
          }}
        />
      )}
    </section>
  );
}

function CantNowPanel(props: {
  s: Suggestion;
  resources: Resource[];
  onPick: (r: CantNowReason) => void;
}) {
  const needed = props.resources.filter((r) => props.s.step.resources.includes(r.id));
  const btn =
    "rounded-lg border border-zinc-700 px-3 py-2 text-left text-sm hover:bg-zinc-800";

  return (
    <div className="mt-4 grid gap-2 sm:grid-cols-2">
      {needed.map((r) => (
        <button
          key={r.id}
          className={btn}
          onClick={() => props.onPick({ kind: "resource_down", resourceId: r.id, forHours: 3 })}
        >
          <b>{r.name} is unavailable</b>
          <div className="text-zinc-400">Hide everything that needs it for 3 h</div>
        </button>
      ))}
      <button className={btn} onClick={() => props.onPick({ kind: "low_energy" })}>
        <b>Low energy</b>
        <div className="text-zinc-400">Only lighter work for the rest of today</div>
      </button>
      <button
        className={btn}
        onClick={() => props.onPick({ kind: "not_this_one", stepId: props.s.step.id, forMinutes: 120 })}
      >
        <b>Not this one</b>
        <div className="text-zinc-400">Snooze it for 2 h, no penalty</div>
      </button>
      <div className={`${btn} hover:bg-transparent`}>
        <b>Short on time</b>
        <div className="mt-1 flex gap-2">
          {[15, 30, 60].map((m) => (
            <button
              key={m}
              onClick={() => props.onPick({ kind: "short_on_time", minutes: m })}
              className="rounded bg-zinc-800 px-2 py-1 hover:bg-zinc-700"
            >
              ≤{m} min
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

/** Backup options, varied across tracks. */
export function Drawer(props: { items: Suggestion[]; onStart: (stepId: string) => void }) {
  const [open, setOpen] = useState(false);
  if (props.items.length === 0) return null;
  return (
    <section>
      <button
        onClick={() => setOpen((v) => !v)}
        className="w-full rounded-lg border border-zinc-800 px-4 py-2 text-left text-sm text-zinc-300 hover:bg-zinc-900"
      >
        {open ? "▾" : "▸"} {props.items.length} other options right now
      </button>
      {open && (
        <ul className="mt-2 space-y-2">
          {props.items.map((s) => (
            <li key={s.step.id} className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-3">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="font-medium">{s.step.title}</div>
                  <div className="mt-1">
                    <SuggestionMeta s={s} />
                  </div>
                  <div className="mt-1 text-xs text-zinc-500">{s.reasons[0]?.text}</div>
                </div>
                <button
                  onClick={() => props.onStart(s.step.id)}
                  className="shrink-0 rounded-lg bg-zinc-700 px-3 py-1.5 text-sm hover:bg-zinc-600"
                >
                  Start
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
