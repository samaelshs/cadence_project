"use client";

import { useState } from "react";
import { feedbackMarkdown } from "@/data/feedback";
import type { AppState } from "@/data/state";
import { dispatch } from "@/data/store";

/**
 * Feedback about the app, noted from Verse ("feedback: …"). Hidden until
 * there's some; "Copy open" puts the open notes on the clipboard as a list.
 */
export function FeedbackPanel({ state }: { state: AppState }) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const list = state.feedback ?? [];
  if (!list.length) return null;
  const tz = state.settings.timeZone;
  const openCount = list.filter((f) => !f.done).length;
  const day = (iso: string) =>
    new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: tz }).format(
      Date.parse(iso),
    );

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(feedbackMarkdown(list, tz));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* clipboard blocked: nothing to do */
    }
  };

  return (
    <section className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-4" aria-label="App feedback">
      <button
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className="flex w-full items-center justify-between text-left text-sm font-medium text-zinc-300"
      >
        <span>{open ? "▾" : "▸"} App feedback</span>
        <span className="text-xs text-zinc-500">{openCount} open</span>
      </button>
      {open && (
        <div className="mt-3 flex flex-col gap-2">
          <ul className="flex flex-col gap-2">
            {[...list].reverse().map((f) => (
              <li key={f.id} className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  className="mt-1"
                  checked={!!f.done}
                  aria-label={f.done ? "Mark as open" : "Mark as dealt with"}
                  onChange={(e) => dispatch({ type: "setFeedbackDone", id: f.id, done: e.target.checked })}
                />
                <span className={`flex-1 ${f.done ? "text-zinc-500 line-through" : "text-zinc-200"}`}>
                  <span className="mr-1 whitespace-nowrap text-xs text-zinc-500">{day(f.at)}</span>
                  {f.text}
                </span>
                <button
                  onClick={() => dispatch({ type: "deleteFeedback", id: f.id })}
                  aria-label="Delete"
                  className="px-1 text-zinc-600 hover:text-rose-300"
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
          <div className="flex items-center gap-3">
            <button
              onClick={copy}
              disabled={!openCount}
              className="rounded-lg bg-zinc-800 px-3 py-1.5 text-sm hover:bg-zinc-700 disabled:opacity-50"
            >
              {copied ? "Copied" : "Copy open"}
            </button>
            <span className="text-xs text-zinc-500">Add more in Verse: “feedback: …”</span>
          </div>
        </div>
      )}
    </section>
  );
}
