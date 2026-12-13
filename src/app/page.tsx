import { readFile } from "node:fs/promises";
import path from "node:path";
import { Suspense } from "react";
import { CadenceApp } from "@/components/CadenceApp";
import type { Seed } from "@/domain/types";
// Bundled at build time, so it always exists (also on Vercel).
import example from "../../seed/example.json";

/**
 * Server Component: reads the seed from disk (personal if present,
 * otherwise the public example) and hands it to the client app.
 * The personal seed never ships with the repo; it is git-ignored.
 *
 * With Next 16's cacheComponents, uncached data must be read inside a
 * <Suspense> boundary: the shell is prerendered and the seed streams in.
 * We don't use "use cache" here so edits to the seed show up on reload.
 */
async function loadSeed(): Promise<{ seed: Seed; source: "personal" | "example" }> {
  const dir = path.join(process.cwd(), "seed");
  try {
    const seed = JSON.parse(await readFile(path.join(dir, "personal.json"), "utf8"));
    return { seed, source: "personal" };
  } catch {
    // No personal seed (e.g. on the deployed site): the account's data
    // arrives through sync after sign-in.
    return { seed: example as Seed, source: "example" };
  }
}

async function SeededApp() {
  const { seed, source } = await loadSeed();
  return <CadenceApp seed={seed} source={source} />;
}

export default function Page() {
  return (
    <Suspense fallback={<main className="p-6 text-zinc-500">Loading…</main>}>
      <SeededApp />
    </Suspense>
  );
}
