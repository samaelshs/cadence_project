@AGENTS.md

# Working on Cadence

Cadence is a personal task dispatcher: Next.js App Router, React, TypeScript, Tailwind (dark only), Vitest, Supabase, web push. The repository is public. Start with `README.md`, `docs/domain-model.md` and the decision records in `docs/decisions/`; read the record for a feature before changing it.

## Workflow

- **The owner makes every commit.** Never commit, push, merge or open a pull request. At the end of each step that is ready to commit, write a commit message (subject line plus short body lines) as PowerShell `git commit -m "…" -m "…"` commands.
- Work happens on a feature branch, merged into `main` by pull request; Vercel deploys `main`.
- Ideas are discussed in a separate planning chat. A development chat may start from a prompt written there: treat it as the brief.
- For every feature or fix, update before handing over:
  - `docs/changes/YYYY-MM-DD-<topic>.md`: what changed, the code touched, what was checked and what wasn't, limits;
  - `docs/learning-log.md`: a dated entry with **Built** / **Fixed** and **Concepts to learn**;
  - `README.md`: the feature list, when a user-visible feature is added;
  - a new `docs/decisions/NNNN-*.md` record for a real design choice;
  - `docs/setup.md` when setup steps change (migrations, environment variables, cron).

## Checks

Run before handing over: `npm run typecheck`, `npm test`, `npm run lint`, `npm run build`.

Formatting: Prettier with `--print-width 110`, only on files you create or on files that were already formatted that way. Never run Prettier on `src/engine/`: those files keep their own formatting, so edit them by hand. Don't reformat lines you didn't change.

## Design rules

- The engine (`src/engine/`) and data rules (`src/data/`) are pure functions with tests. Every state change is an `Action` applied by `reduce` in `src/data/state.ts`. Actions carry their own times, so replaying one gives the same result.
- Rules are deterministic and inspectable. The layout stays fixed. Reminders are few and specific.
- Server-written status (e.g. `tick_status`) goes in its own table, not in the synced `app_state` document, so it never clashes with edits on the phone.
- Phones come first: nothing may widen the page beyond the screen. Check new UI at 360–412 px wide.

## Secrets and private data

- Only the Supabase publishable key may reach the browser. `SUPABASE_SECRET_KEY`, `VAPID_PRIVATE_KEY`, `CRON_SECRET` and `ANTHROPIC_API_KEY` are server-only.
- Never print a secret, never read `.env.local`, and never ask for a secret in chat: the owner pastes keys into Vercel or Supabase themselves. Never ask for the cron job's `command` column unmasked (it contains `CRON_SECRET`); compare length and fingerprint instead.
- Personal data never goes into the repository. `seed/personal*.json` and `.env*` are git-ignored, as is filled-in SQL (`supabase/*.local.sql`).

## Testing in the browser

- Use the dev server from `.claude/launch.json`; if one is already running on port 3000, use that.
- Test signed out, with local data only: never write to the owner's Supabase data. Afterwards, clear `localStorage` key `cadence:v2` and reset any emulated viewport.
- Don't call `/api/tick` with the real secret, and don't make Claude API calls with the owner's key without asking.

## The personal seed

`seed/personal.json` is read only by the local dev server. Changes to it reach the owner's account when they open `http://localhost:3000` signed in (the app merges the seed and syncs); a deploy doesn't carry it. Back it up to a scratch folder before editing, and keep it valid JSON.
