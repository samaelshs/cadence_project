import type { SupabaseClient } from "@supabase/supabase-js";
import type { AppState } from "./state";
import type { Remote, RemoteDoc } from "./sync";

/**
 * The sync Remote backed by the app_state table. No "use client": the
 * browser uses it with the user's session, the server with the secret key.
 */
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
