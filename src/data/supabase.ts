"use client";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { AppState } from "./state";
import type { Remote, RemoteDoc } from "./sync";

/**
 * Supabase client, created lazily in the browser. Without the two
 * NEXT_PUBLIC_ variables the app runs in local-only mode.
 * The URL and publishable key are public by design: row-level security
 * (supabase/migrations) is what keeps each user's data private.
 */
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

let client: SupabaseClient | null | undefined;

export function getSupabase(): SupabaseClient | null {
  if (client !== undefined) return client;
  client =
    url && key && typeof window !== "undefined"
      ? createClient(url, key, {
          auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: "pkce" },
        })
      : null;
  return client;
}

/** The `Remote` the sync engine uses, backed by the app_state table. */
export function supabaseRemote(sb: SupabaseClient, userId: string): Remote {
  return {
    async load(): Promise<RemoteDoc | null> {
      const { data, error } = await sb
        .from("app_state")
        .select("rev, state")
        .eq("user_id", userId)
        .maybeSingle();
      if (error) throw error;
      return data ? { rev: Number(data.rev), state: data.state as AppState } : null;
    },

    async save(expectedRev: number, state: AppState): Promise<boolean> {
      // Conditional update: matches zero rows if another device saved first.
      const { data, error } = await sb
        .from("app_state")
        .update({ state, rev: expectedRev + 1 })
        .eq("user_id", userId)
        .eq("rev", expectedRev)
        .select("rev");
      if (error) throw error;
      return data.length === 1;
    },

    async create(state: AppState): Promise<boolean> {
      const { error } = await sb.from("app_state").insert({ user_id: userId, state, rev: 1 });
      if (error?.code === "23505") return false; // unique violation: already exists
      if (error) throw error;
      return true;
    },
  };
}
