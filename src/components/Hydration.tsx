"use client";

import { useEffect, useRef, useState } from "react";
import type { ISODateTime } from "@/domain/types";
import { hydrationOf, waterToday, type HydrationSettings, type WaterEntry } from "@/data/hydration";
import type { AppState } from "@/data/state";
import { dispatch } from "@/data/store";

const card = "rounded-xl border border-zinc-800 bg-zinc-900/60 p-4";
const h3 = "mb-2 text-sm font-semibold uppercase tracking-wider text-zinc-400";
const input =
  "w-full rounded-lg border border-zinc-700 bg-zinc-950 px-2 py-1.5 text-sm text-zinc-100 focus:border-sky-500 focus:outline-none";

const log = (ml: number, reminderKey?: string) =>
  dispatch({
    type: "logWater",
    entry: { id: reminderKey ?? `w-${crypto.randomUUID()}`, at: new Date().toISOString(), ml, reminderKey },
  });

/** Water today: one-tap glass, other amounts, undo, settings. */
export function Hydration({ state, instant }: { state: AppState; instant: ISODateTime }) {
  const h = hydrationOf(state);
  const t = waterToday(state, instant);
  const [other, setOther] = useState("");
  // Links from a water notification: ?water=open&nudge=<key> (tapped the
  // notification itself) or ?water=<ml>&nudge=<key> (offline fallback).
  // Read once; this panel only renders in the browser.
  const [link] = useState(() => {
    const p = new URLSearchParams(window.location.search);
    return { water: p.get("water"), nudge: p.get("nudge") ?? undefined };
  });
  const [nudge, setNudge] = useState(link.water === "open" ? link.nudge : undefined);
  const [editing, setEditing] = useState(false);
  const ref = useRef<HTMLElement>(null);
  const otherRef = useRef<HTMLInputElement>(null);
  const tz = state.settings.timeZone;

  useEffect(() => {
    if (link.water === null) return;
    if (link.water === "open") {
      ref.current?.scrollIntoView({ behavior: "smooth", block: "center" });
      otherRef.current?.focus();
    } else if (/^\d+$/.test(link.water)) {
      log(Number(link.water), link.nudge);
    }
    history.replaceState(null, "", location.pathname);
  }, [link]);

  const pct = Math.min(100, Math.round((t.totalMl / t.targetMl) * 100));
  const add = (ml: number) => {
    log(ml, nudge);
    setNudge(undefined);
  };
  const fmt = (at: string) =>
    new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: tz }).format(Date.parse(at));
  const recent = [...t.entries].reverse().slice(0, 4);

  return (
    <section ref={ref} className={`${card} ${nudge ? "border-sky-600" : ""}`} aria-label="Water">
      <h3 className={h3}>
        Water{" "}
        <span className="text-zinc-500">
          {Number((t.totalMl / 1000).toFixed(2))} / {t.targetMl / 1000} L
        </span>
      </h3>
      <div
        className="mb-3 h-2 overflow-hidden rounded-full bg-zinc-800"
        role="progressbar"
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label="Water today"
      >
        <div className="h-full bg-sky-500 transition-all" style={{ width: `${pct}%` }} />
      </div>

      <div className="flex gap-2">
        <button
          onClick={() => add(h.glassMl)}
          className="rounded-lg bg-sky-500 px-3 py-1.5 text-sm font-medium text-zinc-950 hover:bg-sky-400"
        >
          + {h.glassMl} ml
        </button>
        <form
          className="flex flex-1 gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const ml = Number(other);
            if (ml > 0 && ml <= 3000) {
              add(ml);
              setOther("");
            }
          }}
        >
          <input
            ref={otherRef}
            className={input}
            type="number"
            inputMode="numeric"
            min={1}
            max={3000}
            placeholder="ml"
            aria-label="Other amount in ml"
            value={other}
            onChange={(e) => setOther(e.target.value)}
          />
          <button className="rounded-lg border border-zinc-700 px-3 text-sm hover:bg-zinc-800">Add</button>
        </form>
      </div>

      {nudge && (
        <button onClick={() => add(0)} className="mt-2 text-xs text-zinc-400 underline">
          skip this nudge
        </button>
      )}

      {recent.length > 0 && (
        <ul className="mt-3 space-y-0.5 text-xs text-zinc-400">
          {recent.map((e: WaterEntry) => (
            <li key={e.id} className="flex items-center gap-2">
              <span className="tabular-nums text-zinc-500">{fmt(e.at)}</span>
              <span className="flex-1">{e.ml ? `${e.ml} ml` : "skipped"}</span>
              <button
                onClick={() => dispatch({ type: "removeWater", id: e.id })}
                aria-label={`Remove ${e.ml ? `${e.ml} ml` : "skip"} at ${fmt(e.at)}`}
                className="px-1 text-zinc-600 hover:text-rose-300"
              >
                ✕
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="mt-3 flex items-center justify-between text-xs text-zinc-500">
        <span>
          {h.enabled
            ? `nudge every ${h.intervalMinutes} min · answered: ${t.drank} drank, ${t.skipped} skipped`
            : "nudges off"}
        </span>
        <button onClick={() => setEditing(!editing)} className="underline hover:text-zinc-300">
          {editing ? "close" : "settings"}
        </button>
      </div>
      {editing && <HydrationSettingsForm initial={h} onDone={() => setEditing(false)} />}
    </section>
  );
}

function HydrationSettingsForm({ initial, onDone }: { initial: HydrationSettings; onDone: () => void }) {
  const [s, setS] = useState(initial);
  const set = (patch: Partial<HydrationSettings>) => setS({ ...s, ...patch });
  const label = "flex flex-col gap-1 text-xs text-zinc-400";
  return (
    <form
      className="mt-3 grid grid-cols-2 gap-2 border-t border-zinc-800 pt-3"
      onSubmit={(e) => {
        e.preventDefault();
        dispatch({ type: "setHydration", settings: s });
        onDone();
      }}
    >
      <label className="col-span-2 flex items-center gap-2 text-sm">
        <input type="checkbox" checked={s.enabled} onChange={(e) => set({ enabled: e.target.checked })} />
        Push a nudge when it&apos;s been a while
      </label>
      <label className={label}>
        Every
        <select
          className={input}
          value={s.intervalMinutes}
          onChange={(e) => set({ intervalMinutes: Number(e.target.value) })}
        >
          {[30, 45, 60, 75, 90, 120].map((m) => (
            <option key={m} value={m}>
              {m} min
            </option>
          ))}
        </select>
      </label>
      <label className={label}>
        Glass (ml)
        <input
          className={input}
          type="number"
          min={50}
          step={50}
          value={s.glassMl}
          onChange={(e) => set({ glassMl: Number(e.target.value) })}
        />
      </label>
      <label className={label}>
        Daily target (ml)
        <input
          className={input}
          type="number"
          min={250}
          step={250}
          value={s.targetMl}
          onChange={(e) => set({ targetMl: Number(e.target.value) })}
        />
      </label>
      <label className={label}>
        Day starts at
        <input
          className={input}
          type="time"
          value={s.dayStartsAt}
          onChange={(e) => set({ dayStartsAt: e.target.value })}
        />
      </label>
      <p className="col-span-2 text-xs text-zinc-500">
        Nudges count from your last glass or skip, only in windows where you&apos;re awake. During a focus block
        they arrive silently.
      </p>
      <button className="col-span-2 rounded-lg bg-zinc-800 py-1.5 text-sm hover:bg-zinc-700">Save</button>
    </form>
  );
}
