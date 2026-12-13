import { describe, expect, it } from "vitest";
import { signWaterToken, verifyWaterToken } from "./water";

describe("water tokens", () => {
  const t = { u: "user-1", k: "water:2026-12-14:360:1", g: 250 };
  const now = Date.parse("2026-12-14T09:00:00Z");

  it("round-trips for 12 hours, then expires", () => {
    const token = signWaterToken("secret", t, now);
    expect(verifyWaterToken("secret", token, now)).toMatchObject(t);
    expect(verifyWaterToken("secret", token, now + 13 * 3600_000)).toBeNull();
  });

  it("rejects a wrong secret or an edited payload", () => {
    const token = signWaterToken("secret", t, now);
    expect(verifyWaterToken("other", token, now)).toBeNull();
    const [, sig] = token.split(".");
    const forged = Buffer.from(JSON.stringify({ ...t, u: "someone-else", e: now / 1000 + 3600 })).toString("base64url");
    expect(verifyWaterToken("secret", `${forged}.${sig}`, now)).toBeNull();
    expect(verifyWaterToken("secret", "garbage", now)).toBeNull();
  });
});
