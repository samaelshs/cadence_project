import * as z from "zod";

/**
 * What Claude may propose from a quick capture (ADR 0010). Every field is
 * required (null when unknown) so the schema works with structured outputs;
 * ranges and ids are checked in capture.ts, not trusted from here.
 */

const date = z.string().describe("Local date, YYYY-MM-DD");
const time = z.string().describe("Local time, HH:MM (24 h)");
const deadlineKind = z.enum(["official", "hard", "soft", "personal"]);
const load = z.enum(["heavy", "medium", "light", "physical"]);

const stepFields = {
  title: z.string(),
  firstAction: z.string().describe("The first concrete physical action, e.g. 'Open the slides for week 9'"),
  minutes: z.number().describe("Estimated length, 5 to 240"),
  load,
};

export const ChangeSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("add_obligation"),
    trackId: z.string(),
    title: z.string(),
    estimateHours: z.number(),
    deadline: z.object({ date, kind: deadlineKind, label: z.string().nullable() }),
    firstStep: z.object(stepFields).nullable(),
  }),
  z.object({ kind: z.literal("add_step"), obligationId: z.string(), ...stepFields }),
  z.object({
    kind: z.literal("add_deadline"),
    obligationId: z.string(),
    date,
    deadlineKind,
    label: z.string().nullable(),
  }),
  z.object({ kind: z.literal("log_water"), ml: z.number() }),
  z.object({
    kind: z.literal("add_doctor"),
    name: z.string(),
    role: z.string().nullable(),
    durationMinutes: z.number().nullable(),
    travelMinutes: z.number().nullable(),
    prep: z.array(z.string()),
  }),
  z.object({
    kind: z.literal("book_appointment"),
    doctorId: z.string(),
    date,
    time,
    durationMinutes: z.number().nullable(),
    prep: z.array(z.string()).describe("Extra prep for this visit, beyond the doctor's standing prep"),
    notes: z.string().nullable(),
  }),
  z.object({ kind: z.literal("move_appointment"), appointmentId: z.string(), date, time }),
  z.object({ kind: z.literal("cancel_appointment"), appointmentId: z.string() }),
  z.object({
    kind: z.literal("add_appointment_prep"),
    appointmentId: z.string(),
    items: z.array(z.string()),
  }),
  z.object({ kind: z.literal("add_appointment_note"), appointmentId: z.string(), note: z.string() }),
]);

export const CaptureResultSchema = z.object({
  reply: z
    .string()
    .describe(
      "One or two short sentences to the user: what you propose, an answer, or one clarifying question",
    ),
  changes: z.array(ChangeSchema),
});

export type Change = z.infer<typeof ChangeSchema>;
export type CaptureResult = z.infer<typeof CaptureResultSchema>;
