import type { ISODateTime } from "@/domain/types";
import type { AppState } from "./state";

/**
 * Feedback about Cadence itself, noted the moment it's noticed ("the water
 * button is missing", "peak 2 starts too early"). Kept apart from to-dos and
 * the checklist: it isn't something to do today, it's a list to bring to the
 * next round of changes.
 */

export interface FeedbackNote {
  id: string;
  at: ISODateTime;
  text: string;
  /** Dealt with: kept, but shown greyed out and left out of "Copy open". */
  done?: boolean;
}

/** "feedback: …" or "fb: …" (also with a dash) at the start of a Verse note. */
const PREFIX = /^\s*(?:feedback|fb)\s*[:\-–—]\s*/i;

/** The note without its prefix, if it starts with one; otherwise null. */
export function feedbackText(note: string): string | null {
  const m = note.match(PREFIX);
  if (!m) return null;
  const rest = note.slice(m[0].length).trim();
  return rest || null;
}

export function addFeedback(state: AppState, f: FeedbackNote): AppState {
  const text = f.text.trim();
  if (!f.id || !text || text.length > 2000) return state;
  const list = state.feedback ?? [];
  if (list.some((x) => x.id === f.id)) return state;
  return { ...state, feedback: [...list, { ...f, text }] };
}

export function setFeedbackDone(state: AppState, id: string, done: boolean): AppState {
  const list = state.feedback ?? [];
  if (!list.some((x) => x.id === id)) return state;
  return { ...state, feedback: list.map((x) => (x.id === id ? { ...x, done } : x)) };
}

export function deleteFeedback(state: AppState, id: string): AppState {
  const list = state.feedback ?? [];
  if (!list.some((x) => x.id === id)) return state;
  return { ...state, feedback: list.filter((x) => x.id !== id) };
}

/** Open notes as a Markdown list, oldest first, for pasting into a chat or an issue. */
export function feedbackMarkdown(list: FeedbackNote[], timeZone: string): string {
  const day = (iso: string) =>
    new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", timeZone }).format(
      Date.parse(iso),
    );
  return list
    .filter((f) => !f.done)
    .map((f) => `- ${day(f.at)}: ${f.text.replace(/\s*\n\s*/g, " ")}`)
    .join("\n");
}
