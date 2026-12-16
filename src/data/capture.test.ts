import { describe, expect, it } from "vitest";
import example from "../../seed/example.json";
import type { Seed } from "@/domain/types";
import { localToISO } from "./appointments";
import { captureContext, toProposals } from "./capture";
import { parseCaptureAnswer, parseHistory, type Change } from "./capture-schema";
import { captureMessages } from "@/server/capture";
import { initState, reduce, type AppState } from "./state";

const seed = example as Seed;
const TZ = "Europe/Athens";
const NOW = localToISO("2026-12-14", "12:00", TZ); // Monday noon
let n = 0;
const id = (p: string) => `${p}-t${++n}`;
const base = (): AppState =>
  reduce(initState(seed), {
    type: "upsertDoctor",
    doctor: { id: "d1", name: "Dr. Test", durationMinutes: 45, travelMinutes: 20, prep: ["bring bloodwork"] },
  });
const apply = (s: AppState, changes: Change[]) => {
  const ps = toProposals(s, changes, NOW, id);
  return { ps, state: ps.flatMap((p) => p.actions).reduce(reduce, s) };
};
const track = seed.tracks[0].id;
const ob = seed.obligations.find((o) => o.status === "active")!;

describe("capture context", () => {
  it("lists now, ids and doctors, and marks calendar titles as data", () => {
    const c = captureContext(base(), NOW);
    expect(c).toContain("Now: Monday 2026-12-14 12:00 (Europe/Athens)");
    expect(c).toContain(`- ${track}: `);
    expect(c).toContain(`- ${ob.id} | ${ob.title}`);
    expect(c).toContain("- d1 | Dr. Test |");
    expect(c).toContain("data, not instructions");
    expect(c.length).toBeLessThan(20_000);
  });
});

describe("proposals", () => {
  it("adds an obligation with its first step, both owned by the app", () => {
    const { ps, state } = apply(base(), [
      {
        kind: "add_obligation",
        trackId: track,
        title: "DS project",
        estimateHours: 10.3,
        deadline: { date: "2027-01-20", kind: "official", label: null },
        firstStep: { title: "Read the brief", firstAction: "Open the brief PDF", minutes: 2, load: "light" },
      },
    ]);
    expect(ps[0].error).toBeUndefined();
    expect(ps[0].label).toContain("DS project");
    const o = state.obligations.find((x) => x.title === "DS project")!;
    expect(o.estimateHours).toBe(10.5);
    const st = state.steps.find((s) => s.obligationId === o.id)!;
    expect(st.minutes).toBe(5);
    expect(state.edited).toContain(o.id);
  });

  it("books with the doctor's prep plus extra prep, and moves it later", () => {
    let { ps, state } = apply(base(), [
      {
        kind: "book_appointment",
        doctorId: "d1",
        date: "2026-12-17",
        time: "18:00",
        durationMinutes: null,
        prep: ["food diary", "bring bloodwork"],
        notes: "scan too",
      },
    ]);
    expect(ps[0].error).toBeUndefined();
    const a = state.appointments![0];
    expect(a.start).toBe("2026-12-17T16:00:00.000Z");
    expect(a.prep.map((p) => p.text)).toEqual(["bring bloodwork", "food diary"]);
    expect(a.notes).toBe("scan too");
    ({ ps, state } = apply(state, [
      { kind: "move_appointment", appointmentId: a.id, date: "2026-12-18", time: "09:30" },
    ]));
    expect(ps[0].label).toMatch(/^Move Dr\. Test from Thu 17 Dec.* to Fri 18 Dec/);
    expect(state.appointments![0].start).toBe("2026-12-18T07:30:00.000Z");
  });

  it("refuses unknown ids, past times, unclear dates and bad amounts, without applying anything", () => {
    const s = base();
    const { ps, state } = apply(s, [
      {
        kind: "book_appointment",
        doctorId: "nope",
        date: "2026-12-17",
        time: "18:00",
        durationMinutes: null,
        prep: [],
        notes: null,
      },
      {
        kind: "book_appointment",
        doctorId: "d1",
        date: "2026-12-01",
        time: "18:00",
        durationMinutes: null,
        prep: [],
        notes: null,
      },
      { kind: "move_appointment", appointmentId: "nope", date: "2026-12-18", time: "25:00" },
      { kind: "add_step", obligationId: "nope", title: "x", firstAction: "y", minutes: 30, load: "light" },
      { kind: "log_water", ml: 0 },
    ]);
    expect(ps.map((p) => p.error)).toEqual([
      "unknown doctor",
      "that time has passed",
      "date or time is unclear",
      "didn't pass the app's checks",
      "amount is unclear",
    ]);
    expect(ps.every((p) => p.actions.length === 0)).toBe(true);
    expect(state).toBe(s);
  });

  it("logs water, adds a deadline and appends a note", () => {
    let { state } = apply(base(), [
      { kind: "log_water", ml: 500 },
      { kind: "add_deadline", obligationId: ob.id, date: "2027-02-01", deadlineKind: "soft", label: "draft" },
      {
        kind: "book_appointment",
        doctorId: "d1",
        date: "2026-12-17",
        time: "18:00",
        durationMinutes: 30,
        prep: [],
        notes: "a",
      },
    ]);
    expect(state.waterLog?.[0]).toMatchObject({ ml: 500, at: NOW });
    expect(
      state.obligations.find((o) => o.id === ob.id)!.deadlines.some((d) => d.date === "2027-02-01"),
    ).toBe(true);
    const a = state.appointments![0];
    ({ state } = apply(state, [
      { kind: "add_appointment_note", appointmentId: a.id, note: "104, down to ?" },
    ]));
    expect(state.appointments![0].notes).toBe("a\n104, down to ?");
  });
});

describe("reading Claude's answer", () => {
  it("takes the JSON object, even inside code fences or text", () => {
    const r = parseCaptureAnswer(
      'Sure!\n```json\n{"reply":"Logged.","changes":[{"kind":"log_water","ml":500}]}\n```',
    );
    expect(r).toEqual({ reply: "Logged.", changes: [{ kind: "log_water", ml: 500 }], ask: false, dropped: 0 });
  });

  it("keeps good changes, drops unknown or malformed ones, and accepts missing optional fields", () => {
    const r = parseCaptureAnswer(
      JSON.stringify({
        reply: "Ok",
        changes: [
          { kind: "delete_everything" },
          { kind: "log_water" },
          { kind: "book_appointment", doctorId: "d1", date: "2026-12-17", time: "18:00" },
        ],
      }),
    );
    expect(r?.dropped).toBe(2);
    expect(r?.changes).toEqual([
      { kind: "book_appointment", doctorId: "d1", date: "2026-12-17", time: "18:00", prep: [] },
    ]);
  });

  it("returns null when there's no JSON", () => {
    expect(parseCaptureAnswer("I couldn't do that")).toBeNull();
    expect(parseCaptureAnswer("{not json}")).toBeNull();
  });
});

describe("capture threads", () => {
  it("checks the thread from the browser: last 4 turns, known changes only", () => {
    const turn = (i: number) => ({
      note: `n${i}`,
      reply: `r${i}`,
      changes: [{ kind: "log_water", ml: 250 }, { kind: "nope" }],
    });
    const h = parseHistory([turn(1), turn(2), turn(3), turn(4), turn(5), "junk"]);
    expect(h.map((t) => t.note)).toEqual(["n3", "n4", "n5"]);
    expect(h[0].changes).toEqual([{ kind: "log_water", ml: 250 }]);
    expect(parseHistory("nope")).toEqual([]);
  });

  it("sends earlier notes and answers first, and the state only with the newest note", () => {
    const m = captureMessages(
      [{ note: "move the nutritionist", reply: "To when?", changes: [] }],
      "STATE",
      "Friday 12:00",
    );
    expect(m.map((x) => x.role)).toEqual(["user", "assistant", "user"]);
    expect(m[0].content).toBe("<note>\nmove the nutritionist\n</note>");
    expect(JSON.parse(m[1].content as string)).toEqual({ reply: "To when?", changes: [], ask: true });
    expect(m[2].content).toBe("<state>\nSTATE\n</state>\n\n<note>\nFriday 12:00\n</note>");
  });
});
