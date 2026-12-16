import { describe, expect, it } from "vitest";
import { tickHealth } from "./tick-health";

describe("tick health", () => {
  const now = Date.parse("2026-12-16T14:40:00Z");

  it("is fine within two runs", () => {
    expect(tickHealth("2026-12-16T14:30:00Z", now).kind).toBe("ok");
    expect(tickHealth("2026-12-16T14:05:00Z", now).kind).toBe("ok"); // 35 min: one run missed
  });

  it("is late after two missed runs", () => {
    expect(tickHealth("2026-12-16T14:00:00Z", now)).toEqual({
      kind: "late",
      ranAt: "2026-12-16T14:00:00Z",
      minutes: 40,
    });
  });

  it("never ran for this account", () => {
    expect(tickHealth(null, now).kind).toBe("never");
  });
});
