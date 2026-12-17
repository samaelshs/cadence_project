import * as z from "zod";

/**
 * What Claude may propose from a quick capture (ADR 0010).
 *
 * The format is described to Claude in plain text (CAPTURE_FORMAT) and the
 * answer is checked here: the API's constrained decoding rejected this many
 * variants ("compiled grammar is too large"). Optional fields may be null or
 * missing. Ranges and ids are checked again in capture.ts.
 */

const date = z.string();
const time = z.string();
const deadlineKind = z.enum(["official", "hard", "soft", "personal"]);
const load = z.enum(["heavy", "medium", "light", "physical"]);
const opt = <T extends z.ZodType>(t: T) => t.nullish();
const list = z
  .array(z.string())
  .nullish()
  .transform((x) => x ?? []);

const stepFields = { title: z.string(), firstAction: z.string(), minutes: z.number(), load };

export const ChangeSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("add_obligation"),
    trackId: z.string(),
    title: z.string(),
    estimateHours: z.number(),
    deadline: z.object({ date, kind: deadlineKind, label: opt(z.string()) }),
    firstStep: opt(z.object(stepFields)),
  }),
  z.object({ kind: z.literal("add_step"), obligationId: z.string(), ...stepFields }),
  z.object({
    kind: z.literal("add_deadline"),
    obligationId: z.string(),
    date,
    deadlineKind,
    label: opt(z.string()),
  }),
  z.object({ kind: z.literal("log_water"), ml: z.number() }),
  z.object({
    kind: z.literal("add_doctor"),
    name: z.string(),
    role: opt(z.string()),
    durationMinutes: opt(z.number()),
    travelMinutes: opt(z.number()),
    prep: list,
  }),
  z.object({
    kind: z.literal("book_appointment"),
    doctorId: z.string(),
    date,
    time,
    durationMinutes: opt(z.number()),
    prep: list,
    notes: opt(z.string()),
  }),
  z.object({ kind: z.literal("move_appointment"), appointmentId: z.string(), date, time }),
  z.object({ kind: z.literal("cancel_appointment"), appointmentId: z.string() }),
  z.object({ kind: z.literal("add_appointment_prep"), appointmentId: z.string(), items: list }),
  z.object({ kind: z.literal("add_appointment_note"), appointmentId: z.string(), note: z.string() }),
  z.object({
    kind: z.literal("add_checklist_item"),
    title: z.string(),
    repeat: z.enum(["once", "daily"]),
    date: opt(date),
    time: opt(time),
  }),
  z.object({
    kind: z.literal("add_todo"),
    title: z.string(),
    date,
    time: opt(z.string()),
    notes: opt(z.string()),
    appointmentId: opt(z.string()),
  }),
  z.object({ kind: z.literal("add_feedback"), text: z.string() }),
]);

export type Change = z.infer<typeof ChangeSchema>;
export interface CaptureResult {
  reply: string;
  changes: Change[];
  /** The reply asks the user something: keep the thread open for the answer. */
  ask?: boolean;
}

/** The answer format, as Claude reads it in the system prompt. */
export const CAPTURE_FORMAT = `Answer with one JSON object and nothing else (no code fences):
{"reply": string, "changes": Change[], "ask": boolean}

reply: one or two short sentences to the user: what you propose, an answer, or one clarifying question.
ask: true when the reply asks the user a question and you're waiting for their answer; otherwise false.

Change is one of (dates "YYYY-MM-DD", times "HH:MM" 24 h, local; "?" = may be null):
{"kind":"add_obligation","trackId":string,"title":string,"estimateHours":number,"deadline":{"date":date,"kind":"official"|"hard"|"soft"|"personal","label":string?},"firstStep":{"title":string,"firstAction":string,"minutes":number,"load":"heavy"|"medium"|"light"|"physical"}?}
{"kind":"add_step","obligationId":string,"title":string,"firstAction":string,"minutes":number,"load":"heavy"|"medium"|"light"|"physical"}
{"kind":"add_deadline","obligationId":string,"date":date,"deadlineKind":"official"|"hard"|"soft"|"personal","label":string?}
{"kind":"log_water","ml":number}
{"kind":"add_doctor","name":string,"role":string?,"durationMinutes":number?,"travelMinutes":number?,"prep":string[]}
{"kind":"book_appointment","doctorId":string (an existing id, or the exact name of a doctor proposed with add_doctor earlier in the same answer),"date":date,"time":time,"durationMinutes":number?,"prep":string[] (extra prep beyond the doctor's standing prep),"notes":string?}
{"kind":"move_appointment","appointmentId":string,"date":date,"time":time}
{"kind":"cancel_appointment","appointmentId":string}
{"kind":"add_appointment_prep","appointmentId":string,"items":string[]}
{"kind":"add_appointment_note","appointmentId":string,"note":string}
{"kind":"add_todo","title":string,"date":date,"time":time?,"notes":string?,"appointmentId":string? (when it's about an appointment)}
{"kind":"add_checklist_item","title":string,"repeat":"once"|"daily","date":date? (for "once": the day, default today),"time":time?}
{"kind":"add_feedback","text":string}`;

/**
 * Read Claude's answer: the JSON object (tolerating code fences or text
 * around it), with each change checked on its own so one bad change doesn't
 * lose the rest. null if there's no usable object at all.
 */
export function parseCaptureAnswer(text: string): (CaptureResult & { dropped: number }) | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
  if (!raw || typeof raw !== "object") return null;
  const { reply, changes, ask } = raw as { reply?: unknown; changes?: unknown; ask?: unknown };
  const items = Array.isArray(changes) ? changes : [];
  const ok = items.flatMap((c) => {
    const r = ChangeSchema.safeParse(c);
    return r.success ? [r.data] : [];
  });
  const said = typeof reply === "string" ? reply : "";
  return {
    reply: said,
    changes: ok,
    // Older answers have no "ask": a reply ending in a question mark is one.
    ask: typeof ask === "boolean" ? ask : ok.length === 0 && /\?\s*$/.test(said),
    dropped: items.length - ok.length,
  };
}

/** One earlier exchange in a capture thread: the note, and Claude's answer to it. */
export interface CaptureTurn {
  note: string;
  reply: string;
  changes: Change[];
}

export const MAX_TURNS = 4;

/** Check a thread sent by the browser: at most MAX_TURNS, short texts, known change kinds. */
export function parseHistory(raw: unknown): CaptureTurn[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(-MAX_TURNS).flatMap((t) => {
    if (!t || typeof t !== "object") return [];
    const { note, reply, changes } = t as Record<string, unknown>;
    if (typeof note !== "string" || typeof reply !== "string" || note.length > 2000 || reply.length > 2000)
      return [];
    const ok = (Array.isArray(changes) ? changes : []).slice(0, 20).flatMap((c) => {
      const r = ChangeSchema.safeParse(c);
      return r.success ? [r.data] : [];
    });
    return [{ note, reply, changes: ok }];
  });
}
