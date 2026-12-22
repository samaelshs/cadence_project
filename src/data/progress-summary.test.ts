import { describe, expect, it } from "vitest";
import example from "../../seed/example.json";
import type { Obligation, Seed, Step, Track } from "@/domain/types";
import { progressMarkdown } from "./progress-summary";
import { academicReport } from "./reports";
import { initState, type AppState, type SessionLog } from "./state";

// Today is Monday 2026-12-14, Athens (UTC+2).
const T = "2026-12-14";
const ALL = { semester: "all", withinDays: null, showClosed: false };

const track = (id: string, position: number, extra: Partial<Track> = {}): Track => ({
  id,
  name: id.toUpperCase(),
  domain: "academic",
  position,
  quotaPerWeek: 0,
  ...extra,
});
const ob = (id: string, extra: Partial<Obligation> = {}): Obligation => ({
  id,
  trackId: "a",
  title: `Title ${id}`,
  deadlines: [{ kind: "official", date: "2027-01-20" }],
  estimateHours: 10,
  doneHours: 5,
  status: "active",
  startDate: "2026-11-01",
  ...extra,
});
const step = (id: string, obligationId: string, extra: Partial<Step> = {}): Step => ({
  id,
  obligationId,
  title: `Step ${id}`,
  firstAction: "SECRET first action",
  load: "light",
  minutes: 30,
  status: "todo",
  blockedBy: [],
  resources: [],
  ...extra,
});
const session = (date: string, minutes: number, extra: Partial<SessionLog>): SessionLog => ({
  stepId: "gone",
  trackId: "a",
  startedAt: `${date}T10:00:00+02:00`,
  endedAt: `${date}T12:00:00+02:00`,
  minutes,
  finished: false,
  breadcrumb: "SECRET breadcrumb",
  ...extra,
});
const world = (extra: Partial<AppState>): AppState => ({
  ...initState(example as Seed),
  tracks: [track("b", 2), track("a", 1, { semester: "2026-fall" })],
  obligations: [ob("one")],
  steps: [],
  ...extra,
});
const copy = (extra: Partial<AppState>, f = {}) => progressMarkdown(world(extra), T, { ...ALL, ...f });

describe("progress summary", () => {
  it("has a header, then one block per obligation with the report's numbers", () => {
    const s = world({
      obligations: [
        ob("one", { doneHours: 1, deadlines: [{ kind: "official", date: "2027-01-20", label: "exam" }] }),
      ],
      steps: [step("s1", "one", { status: "done" }), step("s2", "one")],
      sessions: [session("2026-12-13", 90, { obligationId: "one" })],
    });
    const [r] = academicReport(s, T, ALL);
    expect(progressMarkdown(s, T, ALL).split("\n")).toEqual([
      "# Progress on 2026-12-14",
      expect.stringMatching(
        /^- Deadlines are marked by kind \(personal, soft, hard, official\)\. .*counts finished parts only/,
      ),
      "## A",
      `- **Title one**: 1/2 parts · 50%, On track, ${r.behindHours} h behind pace`,
      "  - ~5 h left, 1 h logged",
      "  - Next: Step s2",
      `  - Deadline: 2027-01-20, official (exam), 37 days left, ${r.slackHours} h spare`,
      "  - Logged in the last 7 days: 1.5 h",
    ]);
  });

  it("explains work with and without parts, and never compares parts with a time-based percentage", () => {
    const text = copy({
      obligations: [ob("parts", { doneHours: 9 }), ob("plain")],
      steps: ["1", "2", "3", "4"].map((id) => step(id, "parts", { status: id === "1" ? "done" : "todo" })),
    });
    const line = (title: string) => text.split("\n").find((l) => l.includes(title));
    expect(line("Title parts")).toMatch(/: 1\/4 parts · 25%, /);
    expect(line("Title parts")).not.toContain("expected");
    expect(line("Title plain")).toMatch(/: 50% done, \d+% expected by now, /);
    // 3 of 4 equal parts of 10 h; hours logged elsewhere don't count.
    expect(text).toContain("  - ~7.5 h left, 9 h logged");
    expect(text).toContain("  - ~5 h left\n");
  });

  it("groups by track in track order, keeping the report's order inside", () => {
    const text = copy({
      obligations: [
        ob("b1", { trackId: "b", deadlines: [{ kind: "soft", date: "2026-12-20" }] }),
        ob("late"),
        ob("early", { deadlines: [{ kind: "hard", date: "2027-01-05" }] }),
      ],
    });
    expect(text.match(/## \w+|Title \w+/g)).toEqual([
      "## A",
      "Title early",
      "Title late",
      "## B",
      "Title b1",
    ]);
  });

  it("respects the filters and names the active ones", () => {
    const obligations = [
      ob("fall"),
      ob("soon", { trackId: "b", deadlines: [{ kind: "soft", date: "2026-12-20" }] }),
      ob("shut", { status: "done" }),
      ob("cut", { status: "dropped" }),
    ];
    expect(copy({ obligations })).not.toMatch(/Filters|shut|cut/);
    const fall = copy({ obligations }, { semester: "2026-fall" });
    expect(fall).toContain("- Filters: semester 2026-fall.");
    expect(fall).not.toContain("soon");
    const soon = copy({ obligations }, { semester: "none", withinDays: 14 });
    expect(soon).toContain("- Filters: no semester, deadline within 14 days.");
    expect(soon).not.toContain("Title fall");
    const closed = copy({ obligations }, { showClosed: true });
    expect(closed).toContain("- Filters: done and dropped included.");
    expect(closed).toContain("**Title shut**: 50% done, Done\n");
    expect(closed).toContain("**Title cut**: 50% done, Dropped\n");
  });

  it("leaves out what's missing: steps, deadline, slack, estimate", () => {
    const text = copy({
      obligations: [
        ob("bare", { deadlines: [] }),
        ob("frozen", { status: "paused" }),
        ob("vague", { deadlines: [], estimateHours: 0, doneHours: 0 }),
      ],
    });
    const lines = text.split("\n");
    expect(lines).toContain("- **Title bare**: 50% done, On track");
    expect(lines).toContain("- **Title vague**: On track");
    // Paused work has a deadline but no slack.
    expect(lines).toContain("  - Deadline: 2027-01-20, official, 37 days left");
    expect(text).not.toMatch(/Steps|Logged|undefined|null|NaN/);
    expect(lines.every((l) => l.trim())).toBe(true);
  });

  it("says overdue, today and 1 day in words, and when hours are short", () => {
    const due = (date: string, extra = {}) =>
      copy({ obligations: [ob("x", { deadlines: [{ kind: "hard", date }], ...extra })] });
    expect(due("2026-12-11")).toContain("hard, 3 days overdue");
    expect(due(T)).toContain("hard, today");
    expect(due("2026-12-15")).toContain("hard, 1 day left");
    expect(due("2026-12-20", { estimateHours: 900 })).toMatch(/6 days left, [\d.]+ h short/);
    const finished = copy(
      { obligations: [ob("x", { status: "done", deadlines: [{ kind: "hard", date: "2026-12-13" }] })] },
      { showClosed: true },
    );
    expect(finished).toContain("hard, 1 day ago");
  });

  it("next step: one in progress first, never a blocked one", () => {
    const next = (steps: Step[]) => copy({ steps }).match(/(Steps|Next): .*/)?.[0];
    const blocked = step("1", "one", { blockedBy: ["3"] });
    expect(next([blocked, step("2", "one"), step("3", "one")])).toBe("Next: Step 2");
    expect(next([step("2", "one"), step("3", "one", { status: "doing" })])).toBe("Next: Step 3");
    // Blocked although in progress, and nothing else open.
    const stuck = step("1", "one", { status: "doing", blockedBy: ["elsewhere"] });
    expect(next([stuck, step("2", "one", { status: "done" })])).toBeUndefined();
  });

  it("counts the last 7 days' hours, also for older sessions without an obligation", () => {
    const sessions = [
      session("2026-12-07", 500, { obligationId: "one" }), // 8th day back
      session("2026-12-08", 60, { obligationId: "one" }),
      session("2026-12-14", 30, { stepId: "s1" }), // older: found through its step
      session("2026-12-14", 45, { stepId: "s1", obligationId: "two" }), // its own id wins
      session("2026-12-14", 400, {}), // neither: can't be placed
    ];
    const text = copy({ obligations: [ob("one"), ob("two")], steps: [step("s1", "one")], sessions });
    expect(text.match(/Logged.*/g)).toEqual([
      "Logged in the last 7 days: 1.5 h",
      "Logged in the last 7 days: 45 min",
    ]);
  });

  it("never includes health tracks or private data", () => {
    const tracks = [track("a", 1), track("h", 0, { domain: "health", name: "Clinic" })];
    const health = ob("h1", { trackId: "h", title: "Blood test" });
    const orphan = ob("o1", { trackId: "removed", title: "Orphan" });
    const text = copy({
      tracks,
      obligations: [
        ob("one", { scopeGate: { date: "2027-01-01", threshold: 0.5, note: "SECRET note" } }),
        health,
        orphan,
      ],
      steps: [step("s1", "one", { breadcrumb: "SECRET crumb" })],
      sessions: [session(T, 60, { obligationId: "one" })],
      medications: [{ id: "m", name: "SECRET med", dose: "1" }],
      feedback: [{ id: "f", at: `${T}T10:00:00Z`, text: "SECRET feedback" }],
      todos: [{ id: "t", title: "SECRET todo", date: T, done: false }],
    });
    expect(text).toContain("Title one");
    expect(text).not.toMatch(/SECRET|Clinic|Blood|Orphan/);
    // Nothing left to copy: empty, so the button is disabled.
    expect(copy({ tracks, obligations: [health] })).toBe("");
    expect(copy({ obligations: [] })).toBe("");
  });

  it("escapes titles that would break the Markdown", () => {
    const text = copy({
      tracks: [track("a", 1, { name: "# C# & F #" })],
      obligations: [ob("one", { title: "a*b* `c` [d](e) <b>\n\n- f_g_ &lt; ~~h~~ \\ $x$" })],
      steps: [step("s1", "one", { title: "**bold**\n# not a heading" })],
    });
    const lines = text.split("\n");
    expect(lines).toContain("## \\# C# & F \\#");
    expect(text).toContain(
      "- **a\\*b\\* \\`c\\` \\[d\\](e) \\<b> - f\\_g\\_ \\&lt; \\~\\~h\\~\\~ \\\\ \\$x\\$**: ",
    );
    expect(lines).toContain("  - Steps: 0/1 done, next: \\*\\*bold\\*\\* \\# not a heading");
  });
});
