import { createHash } from "node:crypto";
import type { Card } from "@/data/card";

/**
 * Which summary card was sent last (ADR 0021): one `reminder_log` row per
 * user, `card:<hash of its text>`, replaced by each new card.
 */
const PREFIX = "card:";

export interface LogRow {
  key: string;
  sent_at: string;
}

export const cardKey = (card: Card) =>
  PREFIX +
  createHash("sha256")
    .update(JSON.stringify([card.title, card.body]))
    .digest("hex")
    .slice(0, 32);

/**
 * The key to log if this card has to be sent, and the card rows it replaces;
 * undefined if it's the card sent last. Only the newest row counts, so A, B, A
 * is sent three times even if an old row was left behind.
 */
export function cardChange(card: Card | undefined, log: LogRow[]): { key: string; old: string[] } | undefined {
  if (!card) return undefined;
  const key = cardKey(card);
  const rows = log
    .filter((r) => r.key.startsWith(PREFIX))
    .sort((a, b) => Date.parse(b.sent_at) - Date.parse(a.sent_at));
  if (rows[0]?.key === key) return undefined;
  return { key, old: rows.map((r) => r.key).filter((k) => k !== key) };
}
