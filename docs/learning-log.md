# Learning log

One entry per piece of work: what was built, and the concepts you'd need to understand it. The learning guide at v1.0 is written from this log.

---

## 2026-12-13 — Foundation: scaffold, domain model, prioritization engine

**Built**
- Next.js app scaffold (`create-next-app`: TypeScript, Tailwind, ESLint, App Router, `src/`).
- `src/domain/types.ts`: the whole domain as TypeScript types.
- `src/engine/`: time and capacity maths, earliest-deadline-first slack, pace lines, sibling lag, the dispatcher (scoring, filters, diversified drawer), "can't now", wait-time companions, filler pool.
- 22 unit tests (Vitest), one Postgres migration with row-level security, ADRs 0001–0002.

**Concepts to learn**
1. **Pure functions and functional core / imperative shell.** The engine never reads the clock or the database; callers pass `now` and the data. That's why it can be tested with fixed dates. Look up: "functional core, imperative shell".
2. **TypeScript structural types, union types and discriminated unions.** `CantNowReason` is a discriminated union on `kind`; `switch (reason.kind)` narrows the type in each branch.
3. **Date handling without timezone bugs.** Calendar dates are strings; arithmetic is done in UTC; `Intl.DateTimeFormat` with `timeZone: "Europe/Athens"` converts real instants to local time.
4. **Earliest Deadline First (EDF) and demand-bound feasibility.** From real-time scheduling: with one worker, all deadlines can be met if, for every deadline, total work due by then ≤ capacity until then. `computeSlack` is that test, reporting the leftover.
5. **Weighted scoring and explainability.** A linear score made of named terms is easy to explain and tune. Compare with learned rankers, which are opaque.
6. **Greedy diversification (MMR-style).** Choosing the drawer one item at a time, penalising tracks already chosen. Look up "Maximal Marginal Relevance".
7. **Unit testing with fixtures.** A small fake world (`engine.test.ts`) where every expected number can be worked out by hand.
8. **Postgres enums, arrays, JSONB and row-level security (RLS).** RLS policies (`user_id = auth.uid()`) are what make a public repo plus a shared database safe.

**Decisions:** ADR 0001 (stack), ADR 0002 (prioritization).

**Mistake worth remembering:** the first weights let a lagging medium-load study block beat heavy thesis work during the peak window. A test caught it, and the fix is recorded in ADR 0002. Tests that encode *intent* ("peak 1 is for heavy work") catch design bugs, not just code bugs.

---

## 2026-12-13 — First usable screen (local-only)

**Built**
- Real seed (`seed/personal.json`, git-ignored) and a fictional public one (`seed/example.json`).
- `src/data/state.ts`: app state plus pure actions (start/end session, can't-now, fillers, routines, waiting-on, breaks) and `mergeSeed`, which applies seed edits without losing progress.
- `src/data/store.ts`: device storage through `useSyncExternalStore`.
- UI: track rail, Now card with "Why this?", can't-now panel, drawer, active session with timer and exit breadcrumb, break card, checklist, filler picker, waiting-on.
- Engine fix: backward slack pass (ADR 0002, second tuning note). 31 tests.

**Concepts to learn**
1. **React Server vs Client Components.** `page.tsx` runs on the server (it reads the seed file); `CadenceApp` is a client component (`"use client"`) because it needs state, timers and localStorage.
2. **Next 16 `cacheComponents` and `<Suspense>`.** Uncached data (the file read) must be inside a Suspense boundary: the shell is prerendered and the data streams in. The first version forgot this and the dev overlay said so.
3. **`useSyncExternalStore`.** The React hook for subscribing to data that lives outside React (localStorage, a clock). It avoids hydration mismatches: the server snapshot is `null`, so nothing time-dependent renders on the server.
4. **Immutable updates and reducers.** Every action returns a new state object (`{ ...state, steps: state.steps.map(...) }`); nothing is mutated. That is what makes the actions trivially testable.
5. **Merging configuration with progress.** `mergeSeed` separates *definition* (from the seed) from *history* (from the state): a pattern that also applies to database migrations.
6. **Validating data with tests.** The "personal seed shape" test checks every reference (step → obligation, blocker, resource) in the real seed, so a typo can't silently hide a task.
7. **Testing with real data before trusting a model.** The engine passed all its fixture tests and still gave a wrong ranking on the real seed. Running it on real data showed the flaw (see ADR 0002).

---

## 2026-12-13 — Sync across devices, installable app

**Built**
- ADR 0003: one JSONB state document per user, replayable actions, optimistic concurrency. The unapplied normalized schema moved to `docs/design/`.
- `Action` + `reduce` in `src/data/state.ts`; actions made replay-safe (`setRoutine` instead of toggle, `skipBreak` names its session).
- `src/data/sync.ts`: the sync protocol against a `Remote` interface, tested with two simulated offline devices (`MemoryRemote`).
- `src/data/supabase.ts`: the Supabase `Remote` (conditional update on `rev`); email-code sign-in; sync status bar.
- PWA: `manifest.ts`, generated icons (`scripts/make-icons.mjs`, no dependencies), service worker ready for push.

**Concepts to learn**
1. **Optimistic concurrency control.** Save with `where rev = expected`; zero rows updated means someone else saved first. Compare with locking (pessimistic).
2. **Event sourcing, lightly.** State changes as data (actions) applied by a reducer. Replaying pending actions on a newer state is the same idea as `git rebase`.
3. **Idempotency.** An action that gives the same result when applied twice ("set done") is safe to replay; "toggle" is not.
4. **Dependency inversion for testing.** The sync engine depends on a `Remote` interface, not on Supabase, so a 20-line in-memory fake can test conflict handling deterministically.
5. **Supabase auth with OTP codes; publishable vs secret keys.** The publishable key is safe in the browser because RLS policies decide what each user can touch. The secret key bypasses RLS and must never reach a client.
6. **Row-level security policies** for `select`, `insert` and `update` separately; `with check` validates the new row.
7. **PWA basics.** Manifest (name, icons, `display: standalone`), maskable icons and the safe zone, service worker lifecycle (`install`, `activate`, `clients.claim`), and why the worker caches nothing here.
8. **The PNG format.** Signature, chunks (IHDR, IDAT, IEND), CRC-32, zlib-compressed scanlines with a filter byte. `make-icons.mjs` writes one by hand.

---

## 2026-12-13 — Push reminders

**Built**
- `src/data/reminders.ts`: reminder rules as a pure function, 7 tests (quiet hours, routines, window start, overrun escalation, daily digest, cap of 3).
- `0002_push.sql`: push subscriptions (RLS per user) and a server-only reminder log.
- `src/server/push.ts`, `/api/tick`, `/api/push/test`; `supabase/schedule.sql` (pg_cron + pg_net).
- Client: "Turn on reminders" and "send test" in the account bar; the service worker shows the notifications.

**Concepts to learn**
1. **Web Push and VAPID.** The browser's push service (Google's, for Chrome) holds a subscription (endpoint + keys). The server signs requests with a VAPID key pair so the push service knows who's sending; the payload is encrypted for the device.
2. **Service worker `push` and `notificationclick` events** (`public/sw.js`), and why push needs `userVisibleOnly: true`.
3. **Scheduling in the database: `pg_cron` + `pg_net`.** A cron job inside Postgres that makes an HTTP call. Compare with platform cron (Vercel's free plan runs daily only).
4. **Idempotency keys.** Each reminder has a key; logging sent keys makes "every 15 minutes" safe.
5. **Secret hygiene in Next.js.** Only `NEXT_PUBLIC_*` variables reach the browser. The service-role key bypasses RLS, so it lives only on the server.
6. **Constant-time comparison** for secrets (`bearerMatches`): a normal `===` can return early and leak, through timing, how many characters matched.
7. **Same rules on client and server.** The tick runs the exact engine the app runs, so a reminder never disagrees with the screen.
8. **ESM vs CommonJS interop.** `web-push` v4 has no default export: `import webpush from` passed tsc and the tests but failed in the real bundler. Calling the real endpoint caught it.

**Incident worth remembering (2026-12-13):** the filled-in `schedule.sql`, with the real cron secret, was committed and pushed to the public repo. Response: **rotate** the secret (new value in `.env.local`, Vercel and the cron job), which makes the leaked one useless. Rewriting git history isn't needed once the secret is dead. Prevention: templates with placeholders are committed; filled-in copies use a git-ignored name (`*.local.sql`). Also: SQL migrations should be idempotent (`if not exists`, `drop policy if exists`), because they get re-run by hand.

---

## 2026-12-13 — Editing tasks in the app

**Built**
- `src/data/edit.ts`: validation, `upsertObligation`, `upsertStep`, `deleteStep`, `newId`; 7 tests, including the seed-merge rules.
- `src/components/Planner.tsx`: the **Plan** view (tracks → obligations → steps, add/edit forms, deadlines, resources, "only after" dependencies).
- `mergeSeed` respects `state.edited` ([ADR 0005](decisions/0005-editing.md)).

**Concepts to learn**
1. **Source of truth and ownership.** Two places can change the same data (seed file, app). Decide per item who wins, write the rule down, test it.
2. **Tombstones.** A deletion must be remembered, or a merge from an older copy resurrects the item. Here the id stays in `edited` after the item is gone.
3. **Upsert + idempotency.** "Set the whole item" actions replay safely; "add 1 h" actions would not.
4. **Client-generated ids.** The id is part of the action, so the same action creates the same item on every device.
5. **One validator, two uses**: the form shows errors; the reducer refuses invalid actions.
6. **Controlled forms with number inputs**: an empty field is `NaN`, not `0`, so it shows as a validation error instead of a silent zero.
7. **Responsive grids**: the deadline row was unusable at 375 px (label field 25 px wide). The fix uses `minmax(0, 1fr)` columns and moves the label to its own row on small screens. Measuring element boxes in the browser caught it; a screenshot didn't.

---

## 2026-12-13 — Hydration

**Built**
- `src/data/hydration.ts`: water day (02:00 boundary), daily totals, the nudge rule, `logWater` / `removeWater` / `setHydration`; 9 tests.
- Notification buttons → `/api/water` with a signed token (`src/server/water.ts`, 2 tests); `public/sw.js` handles the buttons, with an open-the-app fallback.
- `src/components/Hydration.tsx`: the water panel (one tap, other amount, undo, settings).
- `supabaseRemote` moved to `src/data/supabase-remote.ts` so the server can reuse it.

**Concepts to learn**
1. **Notification actions**: `showNotification({ actions })` and `event.action` in `notificationclick`. Android shows at most two buttons.
2. **Signed, expiring tokens (HMAC)**: the server can trust data that went through the phone because it can recompute the signature. Compare with JWTs, which are the same idea plus a standard format.
3. **Domain separation**: one secret, two uses (cron auth and water tokens), so each signature is prefixed with what it's for.
4. **`timingSafeEqual`** from Node's crypto, versus the hand-written constant-time compare in `bearerMatches`.
5. **Server-side writes into a client-synced document**: the server goes through the same `reduce` and the same `rev` check as a device, so devices just see one more change to rebase on.
6. **Day boundaries that aren't midnight**: shift the clock by the boundary, then take the date.
7. **`"use client"` modules can't be called from server code**: the server gets a reference stub, not the function. Shared code goes in modules without the directive.
8. **React: don't `setState` inside an effect** to read the URL; initialise state lazily with `useState(() => …)` and keep the effect for side effects.

---

## 2026-12-13 — Google Calendar sync

**Built**
- `src/server/ical.ts`: `.ics` → concrete events (repeats, exceptions, time zones), tested on a hand-written feed and checked on a real Google export.
- `src/data/calendar.ts`: busy share of focus windows, travel padding, `effectiveCapacity`, `busyNow`, `eventsOn`, feed-address check; 12 tests.
- `0003_calendar.sql`, `src/server/calendar.ts` (fetch, parse, store only on change), `/api/calendar/refresh`, hourly refresh in `/api/tick`.
- Calendar panel (today's events, capacity effect, feeds, travel setting) and the "in your calendar now" banner.

**Concepts to learn**
1. **iCalendar (RFC 5545)**: `VEVENT`, `RRULE` (repeats), `EXDATE` (cancelled occurrence), `RECURRENCE-ID` (moved occurrence), `VTIMEZONE`, `TRANSP` (busy/free), all-day `VALUE=DATE` with exclusive end.
2. **Capability URLs**: a secret address is a password in a URL. Store it like a secret, never in shared state; know how to revoke it.
3. **SSRF (server-side request forgery)**: never let users make your server fetch arbitrary URLs. Allow-list the host, refuse redirects, cap time and size.
4. **Interval arithmetic**: union of overlapping spans, intersection with windows; padding before union is what makes back-to-back classes one trip.
5. **Write only on change**: comparing before writing keeps an hourly job from creating sync conflicts.
6. **Defaults hide data**: Google marks all-day events "free", so a "drop free events" rule silently dropped all holidays. Checking against a real feed caught it.
7. **Extending without touching the core**: calendar busy time enters the engine as capacity overrides, so the tested engine didn't change.

---

## 2026-12-13 — Reports

**Built**
- `src/data/reports.ts`: routine, progress, focus-time and water reports as pure functions; 12 tests.
- `src/components/Reports.tsx`: the Reports view (Now / Plan / Reports switcher in the header).

**Concepts to learn**
1. **Derived data vs stored data**: compute reports from the event log instead of storing totals. One source of truth, no migrations, never out of date.
2. **Missing data is not zero**: "not tracked yet" and "not scheduled" must look different from "missed", or a new user sees a wall of failures.
3. **Chart form follows the question**: a share per day → columns; done/missed per routine per day → a grid; progress vs where you should be → a bar with a marker; this week vs usual → a bar with a tick.
4. **Colour has one job per chart**: one series colour for data; reserved status colours (good/warning/critical) always paired with an icon and a word for colour-blind readers; checked with a contrast/colour-vision validator rather than by eye.
5. **Layering (z-index)**: a reference line drawn under bars vanishes exactly where it matters.
6. **Alignment as meaning**: the grid's columns line up with the bars so you can read down from a bad day to the routine that was missed. Measured, not eyeballed (≤2 px).
7. **Accessible charts**: `role="img"` with a summary, each bar a focusable button with a label, a live readout, and a table view.

---

## 2026-12-13 — Appointments (v0.3 starts)

**Built**
- `src/data/appointments.ts`: doctors, appointments, the slot check, Google Calendar link, reminders; 12 tests.
- `src/components/Appointments.tsx`: the Appointments view and the Now-screen panel.

**Concepts to learn**
1. **Wall-clock time vs instants**: "17:30 in Athens" is a different UTC instant in winter and summer. `localToISO` converts by asking the time-zone database and correcting, instead of hard-coding +2.
2. **Interval overlap**: two spans [s1, e1) and [s2, e2) overlap when `s1 < e2 && s2 < e1`. Padding by travel time is just widening the span first.
3. **Deduplication across sources**: the same appointment can exist in Cadence and in the Google feed. Merging overlapping intervals (a union) means it's counted once without having to match the two exactly.
4. **Deep links instead of APIs**: a documented URL that opens another app with data filled in can replace a whole OAuth integration when a human confirms anyway.
5. **Judging the right thing**: the first version marked every slot "costly" because of a deadline the next day; the deadline is a fact about the day, not the slot. Found by trying it with realistic data, not by the tests.

---

## 2026-12-13 — Quick capture with Claude Haiku

**Built**
- `src/data/capture.ts`, `capture-schema.ts`: the context Claude sees, the allowed change kinds, and turning proposals into checked actions; 6 tests.
- `src/server/capture.ts`, `/api/capture`: the Haiku call, allow-list, monthly cap; `0004_ai_usage.sql`.
- `src/components/CaptureBox.tsx`: the "Tell Cadence…" box with dictation and the confirm list.

**Concepts to learn**
1. **Structured data from a model**: ask for JSON in a described format and validate it with a schema (zod). A discriminated union (`kind`) lets one list hold different change types. The API's "structured outputs" can enforce a schema while generating, but complex schemas hit a size limit ("compiled grammar is too large"), so here the check happens after, in our code.
2. **Never trust model output**: the schema guarantees shape, not truth. Ids, dates and ranges are checked again in code, by the same validators the forms use.
3. **Human in the loop**: proposals, not actions. A wrong guess costs a tap instead of a silent change to the plan.
4. **Prompt injection**: text from outside (calendar titles) ends up in the prompt. Mark it as data, and rely on confirmation, not on the model resisting.
5. **Keys stay on the server**: the browser sends its Supabase token; the server checks it, then calls Anthropic with its own key.
6. **Cost control in layers**: allow-list (who), app cap (how much per month), provider limit (backstop), and a visible meter.
7. **Tokens and pricing**: cost = input tokens × input price + output tokens × output price; reasoning counts as output. Small context = small bill.

---

## 2026-12-13 — Dated to-dos and capture follow-ups

**Built**
- `src/data/todos.ts`, `TodosPanel.tsx`: dated to-dos with reminders; 5 tests.
- Capture: `add_todo`, booking a doctor added in the same note, short threads for follow-up answers, one automatic retry.

**Concepts to learn**
1. **Model the thing, not the workaround**: when an AI keeps forcing input into the wrong shape, the data model is missing a concept.
2. **Stateless APIs and conversation**: each API call knows only what you send. A follow-up needs the earlier turns sent again.
3. **Batching notifications** (digest): one message for many items respects attention better than many messages.
4. **Dependencies between proposals**: validate in order against the state as it would be after the earlier ones; re-check only what the user actually picked.

---

## 2026-12-14 — Medication

**Built**
- `src/data/meds.ts`, `MedsPanel.tsx`, `/api/dose`: doses that remind until taken, a "Taken" button on the notification, a dose log; 7 tests.

**Concepts to learn**
1. **Same data, different rules**: a dose and a checklist item look alike, but their failure costs differ, so their reminder policy differs. Model the policy, not just the list.
2. **Idempotency as a safety feature**: "keep the first time taken" makes a double tap harmless and answers "did I already take it?".
3. **Generalising after the second use**: the signed-token code was written for water; the second user (doses) turned it into one helper with a purpose prefix per use.
4. **Priority under a limit**: when a tick can send at most three notifications, order decides what gets dropped.
5. **Stale closures in React**: `setM({ ...m, ...patch })` reads `m` from the render that created the handler; several quick updates overwrite each other. `setM((prev) => …)` always builds on the latest state.
6. **Missing data is not zero (again)**: days before tracking started must not show as missed.

**Also today: track breakdown** (`trackBreakdown` in `src/data/reports.ts`, `TrackDetail.tsx`)
7. **Aggregates and drill-down**: a summary number earns trust when you can open it and see what it's made of. The tile's total is the parts weighted by hours, so a 30 h build moves it more than a 3 h admin item.
8. **Reuse a calculation instead of copying it**: the breakdown uses the same status rules as the Reports view, so the two can never disagree.

---

## 2026-12-15 — Suggestions you can overrule

**Built**
- Parts aren't suggested before their start date; "Nothing from this track" snoozes a whole track for 2 h; "Choose a task yourself" starts any open task; a part with all steps done counts as 100%. 3 tests (`src/engine/engine.test.ts`).
- Fixed: the 15-minute reminder job had been rejected (401) because its `Authorization` header lacked `Bearer `.

**Concepts to learn**
1. **A recommender must be overrulable**: the person knows things the model doesn't (where they are, which device they have). An escape hatch keeps the tool useful when its picture is incomplete.
2. **Hard filters vs scores**: "can't be done yet" is a filter, not a low score; otherwise urgency maths can push impossible work to the top.
3. **Two measures of progress**: hours logged and work finished are different questions. Derive the display from both instead of overwriting the logged hours.
4. **Silent failure**: the database reported "succeeded" because it only queued the HTTP call; the real status sat in another table. Check the outcome, not that the job ran.

---

## 2026-12-16 — "Reminders last checked"

**Built**
- `supabase/migrations/0005_tick_status.sql`, `src/data/tick-health.ts`: the tick records when it reached each account; the account bar shows it and turns amber after 35 minutes; 3 tests. The setup guide gained the cron check queries.

**Concepts to learn**
1. **Heartbeats**: a job that fails silently needs a "last seen" signal that someone looks at. No output is not evidence of health.
2. **Thresholds with slack**: one missed run (a cold start) is normal; two in a row is a fault. Alert on the second.
3. **Status data stays out of the main document**: writing "last ran" into the synced state would bump its revision every 15 minutes and clash with edits on the phone. A separate table keeps them apart.

## 2026-12-17 — Phone layout and app feedback

**Fixed**
- One long word or link in a card made the main grid wider than the phone. Android then let the page zoom out and enlarged some text blocks, so sizes went uneven below the trackers. The grid columns can now shrink (`minmax(0, 1fr)`, `min-w-0`), long words wrap, and text size adjustment is off.

**Built**
- `src/data/feedback.ts`, `FeedbackPanel`: "feedback: …" in Verse saves to a separate list; Verse's `add_feedback` does the same for natural phrasing; 3 tests.

**Concepts to learn**
1. **Grid and flex items don't shrink below their content by default** (`min-width: auto`). One unbreakable string sets the minimum width of the whole column. `minmax(0, 1fr)` or `min-width: 0` lets it shrink, and `overflow-wrap` lets the text break.
2. **Text autosizing ("font boosting")**: mobile browsers enlarge text in wide blocks when the page is wider than the screen. `text-size-adjust: 100%` turns it off; keeping the page at screen width removes the cause.
3. **A keyword beats a classifier when the user knows the intent**: a "feedback:" prefix is free, instant and never misfiled; the model is only the fallback for natural phrasing.

## 2026-12-17 — Study guides in parts

**Fixed**
- The thesis and SE guides were one repeating "next section" step. Ending one block with "done" ticked the only step, and a guide whose steps are all done counts as fully done, so a 14-hour guide jumped to 100%.

**Built**
- `src/data/parts.ts`: an obligation done in parts, in order (`partsInOrder`, or each step waiting for the one before). Ending a block asks for the last part fully finished; it and every earlier part are marked done, the rest stay open. The guides are now numbered parts (thesis 10, DS 11, CC 8, SE 6); 4 tests.

**Concepts to learn**
1. **Model the real unit of progress**: a placeholder step ("next section") hides how much is left, so any rule built on step counts goes wrong.
2. **Ask for a high-water mark, not a checkbox**: "the last part fully done" is one answer that settles every earlier part, and it's easy to answer honestly when you're halfway through the next one.

## 2026-12-18 — Weekly review

**Built**
- `src/data/weekly.ts`, `WeeklyReview`: a read-only report per Monday–Sunday week, and a Sunday 16:00 notification that opens it ([ADR 0015](decisions/0015-weekly-review.md)). Steps now keep the day they were done (`doneOn`).

**Fixed**
- Blocks were matched to their obligation through their step, so removing a step (the seed change that split the guides into parts) lost that block's time from the review. Blocks now record the obligation themselves, and seed merges fill it in on older blocks first.
- The notification's `?review=week` link stayed in the address and kept reopening the review; it's cleared after use.

**Concepts to learn**
1. **Store the fact you'll report on, not just a pointer to it**: a log entry that only names a step depends on that step existing forever. Copying the obligation id onto the entry (a little denormalisation) keeps history intact when the plan changes.
2. **Migrate before you delete**: when a merge is about to drop records, first copy what other records need from them.
3. **One-shot URL parameters**: a link that triggers something once (open this tab) should be removed with `history.replaceState`, or every reload repeats it.

## 2026-12-20 — Tallies

**Built**
- `src/data/tallies.ts`, `Tallies` panel: one-tap habit counters defined in the app, with an optional daily limit and streak threshold, undo, a weekly review card, a 14-day report and an Android app shortcut ([ADR 0016](decisions/0016-tallies.md)); 15 tests.

**Concepts to learn**
1. **Log events, derive the numbers**: storing each tap (id + time) instead of a count per day keeps undo exact, keeps the time of day, and lets every view (today, week, 14 days, streaks) be a pure function over the same log.
2. **Idempotent actions by id**: a random UUID per entry means a replayed or duplicated `logTally` is recognised and counted once, which is what makes offline sync safe.
3. **Commutative-ish reorders**: `reorderTallies` names the order it wants but keeps anything it doesn't know about at the end, so a reorder replayed after another device added a tally doesn't delete it.
4. **Web app manifest shortcuts**: the long-press menu on an installed PWA comes from `shortcuts` in the manifest. The manifest is static and the same for every user, so per-user items can't go there; a shortcut to a panel plus a one-shot URL parameter can.
5. **Feedback at the moment of action vs. after the fact**: a warning while you tap is useful; a push later only adds noise (ADR 0004).

## 2026-12-20 — Resolved notifications close by themselves

**Fixed**
- Hydration, medication and block-overrun notifications stayed in the Android tray after the thing was done in the app. Each notification now carries the data to judge it; the app closes the resolved ones (`isResolved`, `useNotificationCleanup`), and the service worker closes related ones after "Taken" / "Drank" / "Skip"; 11 tests.

**Concepts to learn**
1. **Notifications belong to the service worker registration**, not the page: `registration.getNotifications()` lists what this origin has in the tray, and `notification.close()` removes one. `notification.data` is where you keep what you'll need later.
2. **Fail closed, not open, when unsure**: a rule that can't tell (old notification, missing fields) leaves the notification alone. A missed cleanup is a small annoyance; a wrongly cleared medication reminder is a real problem.
3. **Signed vs plain fields**: the dose token proves to the server what to record; the plain ids next to it are only hints for the device's own housekeeping, so they don't need to be trusted.
4. **`serviceWorker.ready` never settles without a worker**: `getRegistration()` returns `undefined` instead, which is safer for code that must never hang.
5. **Why not clear by push**: Chrome on Android requires every push to show a notification ("userVisibleOnly"), so a silent "close this" push isn't reliable.

## 2026-12-20 — Daily snapshots, export and restore

**Built**
- Migration 0006 (`state_snapshots`), a snapshot step in the tick, `POST /api/snapshots/restore`, and **Your data** in the footer: download as JSON, the snapshot list, restore ([ADR 0017](decisions/0017-snapshots.md)); 12 tests.

**Concepts to learn**
1. **Replication is not a backup**: syncing copies a mistake to every device as faithfully as it copies good data. A backup is a copy from a point in time that later changes don't touch.
2. **Partial unique indexes**: `unique (user_id, day) where kind = 'daily'` enforces "one daily snapshot a day" without stopping any number of pre-restore ones.
3. **Least privilege for writes**: users can read their snapshots through RLS, but only the server writes them. A client-side insert policy would let anyone store forged "backups".
4. **Content hashing with a canonical form**: sorting object keys before hashing (`stableJson`) makes equal data give equal hashes, so an unchanged day isn't stored twice.
5. **Make a destructive operation undoable**: restore first saves what it is about to replace, so the undo is just another restore.
6. **Races with in-flight work**: a sync that started before the restore could save old actions on top of it. Pausing sync and waiting for the one in flight removes the race instead of hoping it doesn't happen.

## 2026-12-22 — Phone blocker

**Built**
- `src/data/blocker.ts` (block times, passes, days off), `src/server/blocker.ts` and `/api/blocker/*`, a tick step, migration 0007, the **Phone blocker** panel and the `/?blocked=open` banner ([ADR 0018](decisions/0018-phone-blocker.md)); 42 tests.

**Concepts to learn**
1. **Send state, not events**: "here is the whole plan" can be repeated, lost or resent without harm; "now switch off" can't. Look up: level-triggered vs edge-triggered, idempotent messages.
2. **Leases**: a block with an end time expires by itself if the sender disappears, like a lock with a timeout.
3. **Two systems, no shared transaction**: the webhook and the database can't succeed together atomically. Pick the order whose failure is cheaper, make retries safe with an id, and undo what was done if the second step fails (a "compensating action").
4. **Server-side request forgery (SSRF)**: a server that fetches a user-given URL can be pointed at internal addresses. Allow one exact host, only https, and follow no redirects.
5. **"Accepted" is not "delivered"**: a 200 from a relay only says the relay has it. The UI should claim no more than that.
6. **Wall-clock vs elapsed time**: "12:00" is not always 12 hours after midnight. On the day the clocks change, add durations to instants and convert clock times on their own date.
7. **Dependency injection for tests**: the pass logic gets its store, remote, clock and webhook as arguments, so tests can make each one fail.

## 2026-12-22 — Bathroom routine

**Built**
- `/?routine=bathroom`, for a QR code on the wall: big one-tap steps, an editor, and a one-line preview of the first task (`src/data/bathroom.ts`, `src/components/Bathroom.tsx`, [ADR 0019](decisions/0019-bathroom-routine.md)); 17 tests.
- Optional checklist items: they count when done and are never missed.

**Fixed**
- New checklist items counted as missed on days before they existed; they now carry `addedOn`.

**Concepts to learn**
1. **Reuse the model, add a view**: the steps are ordinary checklist items with a label. A new screen rarely needs a new kind of data.
2. **Missing is not zero**: a day before an item existed, or an optional step not done, isn't a failure. Leave it out of the denominator instead of counting it as 0.
3. **Idempotent isn't always enough**: fixed ids prevent duplicates, but replaying "create" could still overwrite later edits. "Create only if there's nothing yet" protects those too.
4. **Immutable fields are the reducer's job**: every screen could send a new `addedOn` by mistake; one rule in the reducer protects it everywhere.
5. **Pure functions can look ahead**: because the dispatcher takes the time as an argument, asking "what would you say at 12:40?" is just another call, with no side effects.
6. **Implementation intentions**: tying an action to a place ("when I stand at the sink, I scan") works better than a reminder at a fixed time.

## 2026-12-22 — Copy progress summary

**Built**
- **Copy summary** in Reports: the Progress section as Markdown (`src/data/progress-summary.ts`); 9 tests.

**Concepts to learn**
1. **One source for the numbers**: the text is built from the same `academicReport` rows as the screen, so the two can't disagree.
2. **Allow-list over block-list**: the text is built from named progress fields, so a new private field in the state can't leak into it by accident.
3. **Escaping depends on where text goes**: a title is harmless on screen (React escapes HTML) but `*` or `<` changes a Markdown document. Escape for the destination, at the moment of writing.
4. **The clipboard can fail**: `navigator.clipboard` exists only on secure pages (https or localhost) and may be refused. A copy button needs a way out for that.

## 2026-12-22 — Progress counts finished parts

**Built**
- For work with 2 or more steps, the percentage is finished parts / all parts, and hours became a projection for time left, pace and spare hours (`src/engine/progress.ts`, [ADR 0020](decisions/0020-progress-by-parts.md)); optional projected time per step in the planner; 29 tests.

**Fixed**
- Quick capture's context showed stored hours, without credit for finished work.

**Concepts to learn**
1. **Measure outcomes and effort separately**: "how much is finished" and "how much time is left" need different numbers. One number for both ends up wrong for one of them.
2. **Don't compare different units**: 40% of the parts and 40% of the time look alike, but only match when all parts are the same size.
3. **Adapt the input, not the algorithm**: slack, pace and ranking read `estimateHours` and `doneHours`. Giving them projected values changed the rule everywhere without touching those functions.
4. **Derived values are never saved**: the projected obligation looks like a stored one, so saving it by mistake would overwrite real data. Edits always start from the stored one.
5. **Optional fields as migrations**: with a missing field that has a good default, old snapshots, seeds and queued actions keep working and nothing has to be rewritten.
6. **Removing a function finds its callers**: deleting `creditFinished` made the type checker list the places to update. It can't find code that never called it, like quick capture, so search for the fields too.

## 2026-12-22 — Clearer track tiles

**Built**
- Tile colour means pace only; a track left past its weekly goal gets "Nd ago" highlighted instead (`src/data/track-tiles.ts`); 7 tests.

**Fixed**
- Dropped obligations counted in a track's percentage, and ones marked done with open steps didn't count as complete.
- A finished item's estimate read as time worked ("40 h of 40 h").
- A track with only paused work left showed "✓ complete".

**Concepts to learn**
1. **One signal, one meaning**: yellow meant both "behind" and "not touched lately", so it couldn't be acted on without opening the tile. Two causes need two signals.
2. **Never colour alone**: the highlight also has an icon and text for screen readers (`aria-hidden` on the short form, `sr-only` for the sentence), so it works without seeing amber.
3. **Move rules out of components**: a rule inside JSX can only be checked by eye. As a pure function it takes a few lines of test per case.
4. **Test the agreement, not only the values**: looping over every pair of statuses and comparing tile with header found the paused case that single examples miss.
5. **A weight is not a measurement**: the same number of hours can say how much something counts or how long it took. Label which one is shown.

## 2026-12-25 — One summary card, fewer pings

**Built**
- A silent summary card that updates in place, and a short list of time-critical pings with one sound per tick at most (`src/data/card.ts`, `src/data/reminders.ts`, [ADR 0021](decisions/0021-summary-card.md)); 25 more tests.
- "Must be taken on time" for medication, a combined deadline ping and a 20:00 evening check.

**Fixed**
- The limit of three per tick didn't reduce notifications, it spread them over the next ticks.
- Peak 1 was announced at its assumed time even when the focus dose wasn't logged.

**Concepts to learn**
1. **Status and events are different**: an event ("leave now") is worth interrupting for once. Status ("3 to-dos") is worth seeing when you look. Sending status as events is what makes a pile.
2. **A rate limit without dropping is a queue**: it changes when things arrive, not how many.
3. **Send on change, not on a schedule**: hashing the content and comparing it with the last hash makes a 15-minute job quiet. It only works if the content has nothing that moves by itself, like "42 min left".
4. **"Already sent" and "sent last" are different questions**: a set of sent keys is right for one-time reminders, but would never send A again after A, B. The card needs only the latest.
5. **Order writes for the failure in between**: the new row is written before the old one is deleted, and the newest wins. If the second step fails, the answer is still right.
6. **Stale data can overwrite fresh data**: a device that just opened may know less than the server, so it refreshes the card only after its state has changed.
7. **Simulate the day, not only the rule**: each rule was fine alone; the overload only showed when all of them ran over the same hour.

## 2026-12-28 — A real alarm when it's time to leave

**Built**
- The phone's Clock app rings 10 minutes before leaving, for appointments with travel and calendar events ticked one by one (`src/data/leave.ts`, `src/server/leave.ts`, [ADR 0022](decisions/0022-leave-alarm.md)); 29 tests.

**Concepts to learn**
1. **At-least-once delivery with an idempotent receiver**: the server can't know whether the phone got a message, so it repeats it, and the phone ignores a time it has already handled. Repeating is safe only because of that second half.
2. **Accepted isn't delivered**: a 200 from a relay says the relay has it. Decide what to do about the last stretch before trusting it.
3. **Copying a rule copies its assumptions**: the 60-day cleanup of calendar marks counts from the event, which works for past events. For events up to 90 days ahead it would have deleted ticks still needed.
4. **Work that must not delay a response**: start it early, don't wait for it, and tell the platform it's still running (`after()`). A serverless function may otherwise be frozen once it has answered.
5. **Shared connection, separate records**: the leave alarm uses the blocker's address but never writes its status, because another rule reads that status to decide what to resend.
6. **Send the least that works**: a request through someone else's server holds times only. A test that searches the address for names keeps it that way.
7. **Natural keys break when the data changes**: start + title identifies an event until either one changes. If the source has no id, make the loss visible.
