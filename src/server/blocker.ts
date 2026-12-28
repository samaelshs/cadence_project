import type { SupabaseClient } from "@supabase/supabase-js";
import {
  addBlockPass,
  blockPlan,
  epochSeconds,
  isBlocked,
  maskWebhookUrl,
  NO_BLOCK,
  parseWebhookUrl,
  passEnd,
  passesLeft,
  shouldSend,
  webhookRequestUrl,
  type BlockPlan,
  type SendRecord,
} from "@/data/blocker";
import { supabaseRemote } from "@/data/supabase-remote";
import type { Remote } from "@/data/sync";
import { applyAction } from "./water";

/**
 * Server side of the phone blocker (ADR 0018), with the secret-key client.
 * Only import from API routes. The webhook address is a secret: it never goes
 * into an error, a log or a response.
 */

const TIMEOUT_MS = 5000;

export interface BlockerRow extends SendRecord {
  url: string;
  urlHint: string;
}

/** The user's row in `phone_blocker`. */
export interface BlockerStore {
  load(): Promise<BlockerRow | null>;
  update(patch: Partial<BlockerRow>): Promise<void>;
}

/** Everything the rules below need; tests pass fakes. */
export interface BlockerDeps {
  store: BlockerStore;
  remote: Remote;
  /** Returns why it failed, or null if MacroDroid's server accepted it. */
  send: (url: string, plan: BlockPlan, sentAt: number) => Promise<string | null>;
  now: () => Date;
}

/** What the app shows: never the address itself. */
export interface BlockerStatus {
  urlHint: string;
  enabled: boolean;
  lastSentAt: string | null;
  lastError: string | null;
}

// ---------------------------------------------------------------- the webhook

/**
 * Call the saved webhook address with what `request` adds to it. Only
 * MacroDroid's host, no redirects, short timeout. Returns why it failed, never
 * with the address, or null if MacroDroid's server accepted it.
 */
export async function callWebhook(url: string, request: (webhook: URL) => string): Promise<string | null> {
  const webhook = parseWebhookUrl(url);
  if (!webhook) return "The saved webhook address isn't valid. Paste it again.";
  try {
    const res = await fetch(request(webhook), {
      redirect: "manual", // a redirect could lead anywhere
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    await res.body?.cancel();
    return res.ok ? null : `MacroDroid's server answered ${res.status}.`;
  } catch (e) {
    // The original message isn't passed on: it could contain the address.
    return (e as Error).name === "TimeoutError"
      ? "MacroDroid's server didn't answer in time."
      : "MacroDroid's server couldn't be reached.";
  }
}

export const sendWebhook = (url: string, plan: BlockPlan, sentAt: number) =>
  callWebhook(url, (webhook) => webhookRequestUrl(webhook, plan, sentAt));

/** Send one plan and note how it went. */
async function deliver(d: BlockerDeps, row: BlockerRow, plan: BlockPlan): Promise<string | null> {
  const at = d.now().toISOString();
  const error = await d.send(row.url, plan, epochSeconds(at));
  try {
    await d.store.update(error ? { lastError: error } : { lastPlan: plan, lastSentAt: at, lastError: null });
  } catch (e) {
    // The send itself stands. With the old record still there, the next tick sends again.
    logSkipped(e);
  }
  return error;
}

// ---------------------------------------------------------------- sending the plan

/**
 * Work out the plan from the saved state and send it if it needs sending
 * (`shouldSend`), or always with `force`. Off means all zeros.
 */
export async function syncPlan(
  d: BlockerDeps,
  force = false,
): Promise<{ sent: boolean; error: string | null }> {
  const row = await d.store.load();
  if (!row) return { sent: false, error: null };
  const doc = row.enabled ? await d.remote.load() : null;
  if (row.enabled && !doc) return { sent: false, error: null };
  const now = d.now().toISOString();
  const plan = doc ? blockPlan(doc.state, now) : NO_BLOCK;
  if (!force && !shouldSend(plan, row, epochSeconds(now))) return { sent: false, error: null };
  const error = await deliver(d, row, plan);
  return { sent: !error, error };
}

// ---------------------------------------------------------------- passes

export class BlockerError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** Saving is retried: the phone has already been told. */
const SAVE_ROUNDS = 3;

/**
 * "Ignore block": tell the phone first, and record the pass only once
 * MacroDroid's server accepted it, so a failed send never costs one.
 * The same id twice (a retry, a double tap) spends one pass.
 */
export async function spendPass(d: BlockerDeps, id: string): Promise<{ passUntil: number }> {
  const row = await d.store.load();
  if (!row?.enabled) throw new BlockerError("The phone blocker is off.", 409);
  const doc = await d.remote.load();
  if (!doc) throw new BlockerError("There's no data for this account.", 404);

  const recorded = doc.state.blockPasses?.find((p) => p.id === id);
  if (recorded) return { passUntil: passEnd(recorded.at) };

  const at = d.now().toISOString();
  if (!isBlocked(blockPlan(doc.state, at), epochSeconds(at)))
    throw new BlockerError("Nothing is blocked right now, so no pass was used.", 409);
  if (passesLeft(doc.state, at) === 0) throw new BlockerError("No passes left this week.", 409);
  const next = addBlockPass(doc.state, { id, at });
  if (next === doc.state) throw new BlockerError("That pass couldn't be used.", 409);

  const error = await deliver(d, row, blockPlan(next, at));
  if (error) throw new BlockerError(`${error} The pass was not used.`, 502);

  if (!(await recordPass(d.remote, id, at))) {
    // The phone lifted the block but the pass can't be saved: take it back.
    // If this fails too, the next tick sees the difference and does it.
    await deliver(d, row, blockPlan(doc.state, at));
    throw new BlockerError("The pass couldn't be saved, so it was not used. Try again.", 503);
  }
  // Something may have changed the plan meanwhile (another device, the tick).
  await syncPlan(d).catch(() => {});
  return { passUntil: passEnd(at) };
}

async function recordPass(remote: Remote, id: string, at: string): Promise<boolean> {
  for (let i = 0; i < SAVE_ROUNDS; i++) {
    try {
      // Safe to repeat: the reducer ignores a known id.
      if ((await applyAction(remote, { type: "addBlockPass", pass: { id, at } })) === "ok") return true;
    } catch {
      /* try again */
    }
  }
  return false;
}

// ---------------------------------------------------------------- Supabase

const COLUMNS = "url, url_hint, enabled, last_plan, last_sent_at, last_error";

/** The table doesn't exist: migration 0007 hasn't been run. */
export const isMissingTable = (e: unknown) =>
  ["PGRST205", "42P01"].includes((e as { code?: string } | null)?.code ?? "");

export function supabaseBlockerStore(sb: SupabaseClient, userId: string): BlockerStore {
  return {
    async load() {
      const { data, error } = await sb
        .from("phone_blocker")
        .select(COLUMNS)
        .eq("user_id", userId)
        .maybeSingle();
      if (error) throw error;
      return (
        data && {
          url: data.url,
          urlHint: data.url_hint,
          enabled: data.enabled,
          lastPlan: data.last_plan as BlockPlan | null,
          lastSentAt: data.last_sent_at,
          lastError: data.last_error,
        }
      );
    },
    async update(p) {
      const { error } = await sb
        .from("phone_blocker")
        .update({
          ...(p.enabled !== undefined ? { enabled: p.enabled } : {}),
          ...(p.lastPlan !== undefined ? { last_plan: p.lastPlan } : {}),
          ...(p.lastSentAt !== undefined ? { last_sent_at: p.lastSentAt } : {}),
          ...(p.lastError !== undefined ? { last_error: p.lastError } : {}),
        })
        .eq("user_id", userId);
      if (error) throw error;
    },
  };
}

export const blockerDeps = (sb: SupabaseClient, userId: string): BlockerDeps => ({
  store: supabaseBlockerStore(sb, userId),
  remote: supabaseRemote(sb, userId),
  send: sendWebhook,
  now: () => new Date(),
});

const logSkipped = (e: unknown) => {
  // Quiet until migration 0007 has been run. Only the message: details can quote the row.
  if (!isMissingTable(e)) console.error("phone blocker skipped", (e as { message?: string })?.message);
};

/** After a change on the server (a dose from a notification). Never throws. */
export async function syncBlockerQuietly(sb: SupabaseClient, userId: string): Promise<void> {
  try {
    await syncPlan(blockerDeps(sb, userId));
  } catch (e) {
    logSkipped(e);
  }
}

/** The tick's blocker step: every user with a row. Never throws. Returns how many plans were sent. */
export async function syncAllBlockers(sb: SupabaseClient): Promise<number> {
  const { data, error } = await sb.from("phone_blocker").select("user_id");
  if (error) {
    logSkipped(error);
    return 0;
  }
  const results = await Promise.all(
    // Reads the state again: the tick's own copy may be a few seconds old by now.
    (data ?? []).map((r) =>
      syncPlan(blockerDeps(sb, r.user_id)).catch((e) => {
        logSkipped(e);
        return { sent: false };
      }),
    ),
  );
  return results.filter((r) => r.sent).length;
}

export async function blockerStatus(d: BlockerDeps): Promise<BlockerStatus | null> {
  const row = await d.store.load();
  return (
    row && {
      urlHint: row.urlHint,
      enabled: row.enabled,
      lastSentAt: row.lastSentAt,
      lastError: row.lastError,
    }
  );
}

/**
 * Save the address and/or turn the blocker on or off, and tell the phone at
 * once: the plan when on, all zeros when turned off.
 */
export async function saveSettings(
  sb: SupabaseClient,
  userId: string,
  s: { url?: string; enabled?: boolean },
): Promise<void> {
  const d = blockerDeps(sb, userId);
  if (s.url !== undefined) {
    const url = parseWebhookUrl(s.url);
    if (!url)
      throw new BlockerError(
        "That isn't a MacroDroid webhook address. It looks like https://trigger.macrodroid.com/<device id>/<identifier>.",
        400,
      );
    // A new address has been told nothing yet.
    const { error } = await sb.from("phone_blocker").upsert({
      user_id: userId,
      url: url.toString(),
      url_hint: maskWebhookUrl(url),
      last_plan: null,
      last_sent_at: null,
      last_error: null,
    });
    if (error) throw error;
  }
  const row = await d.store.load();
  if (!row) throw new BlockerError("Save the webhook address first.", 400);
  if (s.enabled !== undefined && s.enabled !== row.enabled) await d.store.update({ enabled: s.enabled });
  if (s.enabled !== undefined || row.enabled) await syncPlan(d, true);
}

/** Shared by the /api/blocker routes: a clear message, never the raw error. */
export function blockerErrorResponse(e: unknown): Response {
  if (e instanceof BlockerError) return Response.json({ error: e.message }, { status: e.status });
  if (isMissingTable(e))
    return Response.json({ error: "Not set up yet: run migration 0007 in Supabase." }, { status: 503 });
  console.error("phone blocker failed", (e as { message?: string })?.message);
  return Response.json({ error: "Something went wrong on the server. Try again." }, { status: 500 });
}
