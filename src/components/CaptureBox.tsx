"use client";

import { useEffect, useRef, useState } from "react";
import type { ISODateTime } from "@/domain/types";
import { captureContext, toProposals, type Proposal } from "@/data/capture";
import { captureStatus, sendCapture, type CaptureUsage } from "@/data/capture-client";
import { MAX_TURNS, type CaptureTurn } from "@/data/capture-schema";
import { feedbackText } from "@/data/feedback";
import type { AppState } from "@/data/state";
import { dispatch, useSyncStatus } from "@/data/store";

const rid = (p: string) =>
  `${p}-${Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => (b % 36).toString(36)).join("")}`;

/* Browser speech recognition (Chrome, incl. Android). Typed loosely: it isn't in TypeScript's DOM lib. */
type Recognizer = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: (e: {
    resultIndex: number;
    results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }>;
  }) => void;
  onend: () => void;
  onerror: () => void;
  start: () => void;
  stop: () => void;
};
const speechCtor = (): (new () => Recognizer) | undefined =>
  typeof window === "undefined"
    ? undefined
    : (((window as unknown as Record<string, unknown>).SpeechRecognition ??
        (window as unknown as Record<string, unknown>).webkitSpeechRecognition) as
        (new () => Recognizer) | undefined);

/**
 * Verse: type or dictate a note; Claude Haiku proposes changes; nothing is
 * applied until you tick and confirm (ADR 0010). A thread stays open while
 * Verse waits for an answer, until Close, Apply or Discard.
 */
export function CaptureBox({ state, instant }: { state: AppState; instant: ISODateTime }) {
  const sync = useSyncStatus();
  const signedIn = sync?.mode === "signed-in";
  const [status, setStatus] = useState<({ enabled: boolean } & Partial<CaptureUsage>) | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reply, setReply] = useState<string | null>(null);
  const [proposals, setProposals] = useState<Proposal[]>([]);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [listening, setListening] = useState(false);
  /** Words heard so far in this dictation that aren't final yet. */
  const [interim, setInterim] = useState("");
  /** Verse asked something and waits for the answer. */
  const [asking, setAsking] = useState(false);
  /** Dictation stays on until the mic is tapped again (browsers stop after a pause; we restart). */
  const wantMic = useRef(false);
  /** Earlier notes and answers, while you're answering Claude's question. */
  const [thread, setThread] = useState<CaptureTurn[]>([]);
  const rec = useRef<Recognizer | null>(null);

  // A failed check is not "off": retry a few times, and check again whenever
  // the app comes back to the foreground. Only an explicit "enabled: false"
  // from the server hides the box; until then it stays usable (a send
  // reports its own errors).
  useEffect(() => {
    if (!signedIn) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = (attempt = 0) =>
      captureStatus()
        .then((s) => live && setStatus(s))
        .catch(() => {
          if (live && attempt < 4) timer = setTimeout(() => check(attempt + 1), 2000 * 2 ** attempt);
        });
    const onVisible = () => document.visibilityState === "visible" && check();
    check();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      live = false;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [signedIn]);

  if (!signedIn || status?.enabled === false) return null;
  const Speech = speechCtor();

  const submit = async () => {
    const note = text.trim();
    if (!note || busy) return;
    // "feedback: …" goes straight to the feedback list, word for word: no Claude call.
    const fb = asking ? null : feedbackText(note);
    if (fb) {
      dispatch({ type: "addFeedback", note: { id: rid("f"), at: new Date().toISOString(), text: fb } });
      setText("");
      setError(null);
      setProposals([]);
      setPicked(new Set());
      setReply("Saved to app feedback.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const r = await sendCapture(note, captureContext(state, instant), thread);
      setThread([...thread, { note, reply: r.reply, changes: r.changes }].slice(-MAX_TURNS));
      setText("");
      const ps = toProposals(state, r.changes, new Date().toISOString(), rid);
      setReply(r.reply);
      setAsking(ps.length === 0 && !!r.ask);
      setProposals(ps);
      // Possible duplicates start unticked: tick them to add anyway.
      setPicked(new Set(ps.flatMap((p, i) => (p.error || p.duplicate ? [] : [i]))));
      setStatus({ enabled: true, ...r.usage });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const clear = () => {
    setAsking(false);
    setThread([]);
    setReply(null);
    setProposals([]);
    setPicked(new Set());
  };

  const applyPicked = () => {
    // Re-check only what's ticked, against the current state: an unticked
    // proposal (e.g. the new doctor) then shows up as a missing dependency.
    const chosen = proposals.filter((_, i) => picked.has(i)).map((p) => p.change);
    toProposals(state, chosen, new Date().toISOString(), rid).forEach(
      (p) => !p.error && p.actions.forEach(dispatch),
    );
    setText("");
    clear();
  };

  // Tap to start, tap again to stop. Browsers end recognition after a short
  // pause (Android especially), so while the mic is on it is restarted, and
  // only final results are added to the text.
  const dictate = () => {
    if (!Speech) return;
    if (wantMic.current) {
      wantMic.current = false;
      rec.current?.stop();
      return;
    }
    const r = new Speech();
    r.lang = navigator.language || "en-US";
    r.interimResults = true;
    r.continuous = true;
    r.onresult = (e) => {
      let heard = "";
      const final: string[] = [];
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i];
        if (res.isFinal) final.push(res[0].transcript.trim());
        else heard += res[0].transcript;
      }
      if (final.length) {
        const said = final.filter(Boolean).join(" ");
        setText((t) => (t ? `${t} ${said}` : said));
      }
      setInterim(heard);
    };
    let failures = 0;
    r.onerror = () => {
      failures++;
    };
    r.onend = () => {
      setInterim("");
      // Keep listening until the user taps stop; give up after repeated errors (e.g. no mic permission).
      if (wantMic.current && failures < 3) {
        try {
          r.start();
          return;
        } catch {
          /* fall through */
        }
      }
      wantMic.current = false;
      setListening(false);
    };
    rec.current = r;
    wantMic.current = true;
    setListening(true);
    r.start();
  };

  const submitNow = () => {
    if (wantMic.current) {
      wantMic.current = false;
      rec.current?.stop();
    }
    submit();
  };

  return (
    <section className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-3" aria-label="Verse">
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          submitNow();
        }}
      >
        <span className="self-center text-xs font-semibold uppercase tracking-wider text-sky-400">Verse</span>
        <textarea
          rows={1}
          value={text}
          maxLength={2000}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              submitNow();
            }
          }}
          placeholder={
            asking
              ? "Your answer…"
              : listening
                ? "Listening… tap ■ when you're done"
                : "e.g. “Karipidou moved me to Thursday 18:00, bring the food diary”"
          }
          aria-label="Tell Verse"
          className="min-h-9 flex-1 resize-y rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-1.5 text-sm text-zinc-100 focus:border-sky-500 focus:outline-none"
        />
        {Speech && (
          <button
            type="button"
            onClick={dictate}
            aria-pressed={listening}
            aria-label={listening ? "Stop dictation" : "Dictate (tap again to stop)"}
            title={listening ? "Stop" : "Dictate: tap to start, tap again when done"}
            className={`rounded-lg px-3 text-sm ${listening ? "bg-rose-700 text-white" : "bg-zinc-800 hover:bg-zinc-700"}`}
          >
            {listening ? "■" : "🎤"}
          </button>
        )}
        <button
          type="submit"
          disabled={busy || !text.trim()}
          className="rounded-lg bg-sky-600 px-3 text-sm font-medium text-white hover:bg-sky-500 disabled:opacity-50"
        >
          {busy ? "…" : "Send"}
        </button>
      </form>

      {listening && (
        <p className="mt-1 text-xs text-rose-300" aria-live="polite">
          ● Recording until you tap ■{interim ? ` · “${interim}”` : ""}
        </p>
      )}
      {error && <p className="mt-2 text-sm text-rose-300">{error}</p>}

      {reply !== null && (
        <div className="mt-3 flex flex-col gap-2">
          {thread.length > 1 && (
            <p className="text-xs text-zinc-500">
              Continuing:{" "}
              {thread
                .slice(0, -1)
                .map((t) => `“${t.note}”`)
                .join(" → ")}
            </p>
          )}
          <p className="text-sm text-zinc-200">{reply}</p>
          {asking && (
            <p className="text-xs text-sky-300">Verse is waiting for your answer: type or dictate it above.</p>
          )}
          {proposals.length > 0 && (
            <p className="text-xs text-zinc-500">Proposed. Nothing changes until you tap Apply.</p>
          )}
          {proposals.length > 0 && (
            <ul className="flex flex-col gap-1">
              {proposals.map((p, i) => (
                <li key={i}>
                  <label className={`flex items-start gap-2 text-sm ${p.error ? "text-zinc-500" : ""}`}>
                    <input
                      type="checkbox"
                      className="mt-1"
                      disabled={!!p.error}
                      checked={picked.has(i)}
                      onChange={(e) => {
                        const next = new Set(picked);
                        if (e.target.checked) next.add(i);
                        else next.delete(i);
                        setPicked(next);
                      }}
                    />
                    <span>
                      {p.label}
                      {p.error && <span className="text-rose-300"> — can&apos;t apply: {p.error}</span>}
                      {p.warning && (
                        <span className="block text-xs text-amber-300">
                          ⚠ {p.warning}
                          {p.duplicate && !picked.has(i) && " · left unticked: tick to add anyway"}
                        </span>
                      )}
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          )}
          <div className="flex gap-2">
            {proposals.length > 0 && (
              <button
                onClick={applyPicked}
                disabled={picked.size === 0}
                className="rounded-lg bg-sky-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-sky-500 disabled:opacity-50"
              >
                Apply {picked.size}
              </button>
            )}
            <button onClick={clear} className="rounded-lg bg-zinc-800 px-3 py-1.5 text-sm hover:bg-zinc-700">
              {proposals.length ? "Discard" : asking ? "Close" : "OK"}
            </button>
          </div>
        </div>
      )}

      {status?.monthUsd !== undefined && (
        <p className="mt-2 text-right text-[11px] text-zinc-600">
          Claude this month: ${status.monthUsd.toFixed(2)} of ${status.capUsd?.toFixed(2)}
        </p>
      )}
    </section>
  );
}
