import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import example from "../../seed/example.json";
import type { Seed } from "@/domain/types";
import { CARD_TAG } from "@/data/card";
import { initState } from "@/data/state";
import { refreshCard } from "./useNotificationCleanup";

/** A stand-in for the browser's notification tray, shared by the app and the service worker. */
function tray(shown: { title: string; body?: string; tag?: string; data?: unknown }[] = []) {
  const list = shown.map((n) => ({ ...n, close: vi.fn() }));
  return {
    list,
    getNotifications: async (f?: { tag?: string }) => list.filter((n) => !f?.tag || n.tag === f.tag),
    showNotification: vi.fn(async (title: string, options: Record<string, unknown>) => void [title, options]),
  };
}

describe("refreshing the card in the app", () => {
  afterEach(() => vi.unstubAllGlobals());
  const state = initState(example as Seed);
  const use = (reg: ReturnType<typeof tray>) => {
    vi.useFakeTimers({ now: Date.parse("2026-12-14T10:15:00+02:00") });
    vi.stubGlobal("navigator", { serviceWorker: { getRegistration: async () => reg } });
  };
  afterEach(() => vi.useRealTimers());

  it("rewrites one that's showing, silently and in place; an up-to-date one is left alone", async () => {
    const reg = tray([{ title: "old", body: "old", tag: CARD_TAG }]);
    use(reg);
    expect(await refreshCard(state)).toBe(true);
    const [title, options] = reg.showNotification.mock.calls[0];
    expect(title).toBe("peak until 14:00");
    expect(options).toMatchObject({ tag: CARD_TAG, silent: true });
    expect(options.renotify).toBeUndefined();

    const same = tray([{ title, body: options.body as string, tag: CARD_TAG }]);
    use(same);
    expect(await refreshCard(state)).toBe(false);
  });

  it("doesn't bring back one that was swiped away, or write example data", async () => {
    const swiped = tray([{ title: "Water", tag: "water" }]);
    use(swiped);
    expect(await refreshCard(state)).toBe(false);
    const reg = tray([{ title: "old", body: "old", tag: CARD_TAG }]);
    use(reg);
    expect(await refreshCard({ ...state, seedSource: "example" })).toBe(false);
    expect(reg.showNotification).not.toHaveBeenCalled();
  });
});

describe("the service worker", () => {
  /** Runs public/sw.js with a fake `self` and returns a way to fire its events. */
  function worker(reg = tray()) {
    const handlers: Record<string, (e: unknown) => void> = {};
    const openWindow = vi.fn(async () => {});
    const self = {
      addEventListener: (type: string, fn: (e: unknown) => void) => (handlers[type] = fn),
      registration: reg,
      clients: { matchAll: async () => [], openWindow },
      location: { origin: "https://example.test" },
    };
    const fetch = vi.fn(async () => ({ ok: true }));
    new Function("self", "fetch", readFileSync("public/sw.js", "utf8"))(self, fetch);
    const fire = async (type: string, event: object) => {
      let work: Promise<unknown> = Promise.resolve();
      handlers[type]({ ...event, waitUntil: (p: Promise<unknown>) => (work = p) });
      await work;
    };
    return { fire, reg, openWindow, fetch };
  }

  it("shows the card silently under its tag, without alerting again", async () => {
    const { fire, reg } = worker();
    await fire("push", { data: { json: () => ({ title: "T", body: "B", tag: CARD_TAG, silent: true }) } });
    expect(reg.showNotification.mock.calls[0][1]).toMatchObject({ tag: CARD_TAG, silent: true, renotify: false });
  });

  it("opens the app from the card and leaves it up", async () => {
    const { fire, openWindow } = worker();
    const close = vi.fn();
    await fire("notificationclick", { action: "", notification: { tag: CARD_TAG, data: { url: "/" }, close } });
    expect(openWindow).toHaveBeenCalledWith("https://example.test/");
    expect(close).not.toHaveBeenCalled();
  });

  it("Taken on the evening check keeps the appointment, and closes other dose reminders only", async () => {
    const dose = { ids: ["a"], date: "2026-12-14", token: "x" };
    const reg = tray([
      { title: "Medication", data: { dose } },
      { title: "Evening check", data: { dose, rest: "Tomorrow" } },
    ]);
    const { fire, fetch } = worker(reg);
    const notification = { title: "Evening check", tag: "evening", data: { dose, rest: "Tomorrow" }, close: vi.fn() };
    await fire("notificationclick", { action: "taken", notification });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(reg.list.map((n) => n.close.mock.calls.length)).toEqual([1, 0]);
    const [title, options] = reg.showNotification.mock.calls[0];
    expect([title, options.body, options.silent]).toEqual(["Evening check", "Tomorrow", true]);
    expect(options.actions).toBeUndefined();
  });
});
